# Hostinger par Bill Register Pro live karna

Ye guide Hostinger **Business Web Hosting** ke **Node.js Web App** ke liye hai.
Ek hi Node server chalega: wahi API (`/api`) bhi dega aur React wala page bhi.

---

## Step 0: Taiyari (Mac par)

1. **ZIP banao.** Terminal mein project folder kholo aur chalao:
   ```bash
   npm run package
   ```
   Isse `/Volumes/Coding/bill-register-hostinger.zip` ban jaayega. Isme sirf code hai:
   `.env`, `node_modules`, `uploads` aur `db-backup` andar **nahi** jaate (achha hai, password safe rahenge).
   Note: ZIP sirf commit hua code leta hai, isliye pehle saare changes commit hone chahiye.

2. **Database file** ready hai: `db-backup/billpro-for-hostinger-2026-12-10.sql`
   (saare bills, parties, payments, users. Login sessions khaali rakhe hain, isliye wahan pehli baar dobara login karna hoga.)

---

## Step 1: Database banao (hPanel)

1. hPanel → **Websites** → apni website → **Databases** → **Management**.
2. **Create a new MySQL database**:
   - Database name: `billpro` (Hostinger aage `u123456789_` laga dega)
   - Username: `billpro`
   - Password: ek naya strong password (kahin likh lo)
3. Database list mein **Enter phpMyAdmin** dabao.
4. Left side naya database select karo → upar **Import** tab → **Choose file** →
   `billpro-for-hostinger-2026-12-10.sql` → neeche **Import** (Go).
5. Green message aana chahiye. Left side 18 tables dikhne chahiye (`bills`, `parties`, `bill_balances` waghera).

---

## Step 2: Node.js Web App banao

1. hPanel → **Websites** → **Add Website** → **Node.js Web App**.
2. **Upload your website files** chuno aur `bill-register-hostinger.zip` upload karo.
   (Baad mein GitHub connect karoge to yahan GitHub repo bhi chun sakte ho.)
3. **Build settings** mein ye bharo:

| Field | Value |
|---|---|
| Framework preset / Application type | **Express** (na dikhe to **Other**) |
| Root directory | `/` (khaali bhi chalega) |
| Node.js version | **22** (ya 20/24, teeno chalenge) |
| Package manager | **npm** |
| Build command / Build script | **build** (`npm run build`) |
| Output directory | khaali chhodo |
| Entry file | `server.js` |

`npm run build` khud server aur client dono ke packages install karega aur React page bana dega (`client/dist`).

---

## Step 3: Environment variables

Isi screen par (ya baad mein website dashboard → **Environment variables**):

1. Mac par `.env.production.example` ki copy banao, naam `.env.production` rakho.
2. Usme values bharo:
   - `DB_NAME`, `DB_USER`, `DB_PASSWORD`: Step 1 waale (poora naam, `u123456789_billpro` jaisa)
   - `DB_HOST`: `localhost`
   - `JWT_SECRET`: naya random text. Terminal mein ye chala ke jo aaye wo daalo:
     ```bash
     node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
     ```
   - `UPLOAD_DIR`: `/home/u123456789/billpro-uploads` (apna u-number daalo, ye hPanel → File Manager mein upar dikhta hai)
   - SMTP: Gmail App Password ya Hostinger email (file mein dono ka example hai)
3. hPanel mein **Import .env** dabao aur ye file chuno. Ya ek-ek karke type karo.
   - `PORT` mat daalo, Hostinger khud deta hai.
   - hPanel box mein value bina quotes ke likho, jaise `Bill Register <you@gmail.com>`.
4. **Deploy** dabao. Build 2-5 minute leta hai.

> `.env.production` file kabhi commit ya share mat karna. Isme passwords hain.

---

## Step 4: Check karo

1. Deploy hone ke baad apni domain kholo (`https://aapki-domain.com`).
2. Login page aana chahiye. Apne purane email/password se login karo.
3. Dashboard, Bills, Parties check karo ki sab data aa gaya.
4. `https://aapki-domain.com/api/health` kholne par `{"ok":true}` dikhna chahiye.

Kuch gadbad ho to website dashboard → **Deployments** → build log, ya **Runtime logs** dekho.

---

## Zaroori baatein

- **Uploads (bill PDF/photo):** app folder har deploy par naya banta hai, isliye uploads ko
  `UPLOAD_DIR` waale bahar ke folder mein rakha hai. Mac par ek purani file hai
  (`server/uploads/` mein); use File Manager se `billpro-uploads` folder mein upload kar do.
- **Database updates:** `MIGRATE_ON_START=true` hai, to aage koi naya database change aaya
  to app start hote hi khud lag jaayega.
- **Sab log ek saath "Too many attempts" dekhein** to `TRUST_PROXY` ko `1` kar do aur redeploy karo.
- **HTTPS:** hPanel → **Security** → **SSL** mein SSL on rakho. Login cookie sirf https par chalti hai.
- **Naya version daalna:** Mac par change → commit → `npm run package` → hPanel → **Deployments** →
  nayi ZIP upload → Deploy. (GitHub connect karoge to ye automatic ho sakta hai.)
- **Backup:** hPanel → **Databases** → phpMyAdmin → **Export** se kabhi-kabhi backup le lo.

---

## Local (Mac) par pehle jaisa hi chalega

```bash
npm run dev:server
```
```bash
npm run dev:client
```
Production jaisa ek port par test karna ho to: `npm run build`, phir `NODE_ENV=production COOKIE_SECURE=false npm start` (http://localhost:4000).
