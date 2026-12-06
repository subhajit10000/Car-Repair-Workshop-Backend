// Vercel serverless entry. Vercel runs the exported Express app as a function;
// vercel.json rewrites every path to it. The DB connection is created lazily
// (and cached) by the middleware in src/app.js.
import app from "../src/app.js";

export default app;
