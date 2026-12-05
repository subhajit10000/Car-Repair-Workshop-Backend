// Vercel serverless entry point. All requests are rewritten here (see vercel.json).
import App from "../src/app.js";
import connectDB from "../src/config/db.js";

export default async function handler(req, res) {
  try {
    await connectDB(); // cached across warm invocations
  } catch (err) {
    console.error("MongoDB connection failed:", err.message);
    return res
      .status(503)
      .json({ success: false, message: "Database unavailable" });
  }
  return App(req, res);
}
