DROP TABLE IF EXISTS user_sessions;
ALTER TABLE users DROP COLUMN failed_logins, DROP COLUMN locked_until, DROP COLUMN password_changed_at;
