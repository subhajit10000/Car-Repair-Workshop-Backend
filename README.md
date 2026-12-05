# Backend (Express + MongoDB) — Vercel ready

## Local
```
cp .env.example .env   # fill in values
npm install
npm run dev
```

## Deploy to Vercel
1. Push this folder to a Git repo (or run `vercel` from this folder).
2. Import it as a Vercel project — Framework Preset: **Other**. No build command needed.
3. Add every variable from `.env.example` in Settings > Environment Variables.
   - `CLIENT_URL` = your deployed frontend URL (no trailing slash).
4. In MongoDB Atlas > Network Access, allow `0.0.0.0/0` (Vercel IPs are dynamic).
5. Deploy. Your API is at `https://<project>.vercel.app/api/v1/...`.

How it works: `vercel.json` rewrites every path to `api/index.js`, which reuses a cached
Mongo connection and hands the request to the Express app. `src/server.js` is only for local dev.
