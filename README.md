# Backend — deploy on Vercel

1. Vercel → **Add New → Project** → import this folder (set **Root Directory** to the backend folder if it is inside a monorepo). Framework preset: **Other**. No build command needed.
2. **Settings → Environment Variables** (copy from `.env.example`). Required:
   `MONGO_URI`, `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET`, `CRYPTO_SECRET`, `JWT_ISSUER`, `JWT_AUDIENCE`,
   `CLIENT_URL` (your frontend URL, no trailing slash; comma-separate several), `NODE_ENV=production`.
   Optional: Cloudinary (chat/profile images), SMTP (emails), Razorpay.
3. **MongoDB Atlas → Network Access**: allow `0.0.0.0/0` (Vercel has no fixed IPs).
4. Make sure the **database name** is in `MONGO_URI` (`…mongodb.net/<dbname>?…`) or set `MONGO_DB_NAME`.
   Without one Mongoose uses the empty `test` database — the app connects but returns no services/workshops.
   The server logs `MongoDB connected -> db "<name>"` so you can confirm it.
5. Deploy, then open `https://<backend>.vercel.app/api/health` → `{"success":true,"status":"ok"}`.

Local: `npm install && npm run dev` (port 5000).
