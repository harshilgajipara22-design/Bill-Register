import mysql from 'mysql2/promise';
import { config } from './config.js';

export const pool = mysql.createPool({
  ...config.db,
  connectionLimit: 10,
  // Money comes back as strings so no float rounding ever touches it.
  decimalNumbers: false,
  dateStrings: true,
  timezone: 'Z',
  multipleStatements: false,
  // Never expand a JS object into SQL (`key` = value pairs); treat it as a plain string.
  stringifyObjects: true,
});

export const query = async (sql, params = []) => {
  const [rows] = await pool.query(sql, params);
  return rows;
};

/** Run fn inside one transaction. Everything commits together or nothing does. */
export const withTransaction = async (fn) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const q = async (sql, params = []) => (await conn.query(sql, params))[0];
    const result = await fn(q, conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
};
