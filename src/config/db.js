import mongoose from "mongoose";

import env from "../config/env.js";
import logger from "../utils/logger.js";

// Serverless-friendly: reuse one connection across invocations of a warm
// function instead of opening a new one per request.
let cached = globalThis.__mongooseCache;
if (!cached) {
  cached = globalThis.__mongooseCache = { conn: null, promise: null };
}

const connectDB = async () => {
  if (cached.conn && mongoose.connection.readyState === 1) return cached.conn;

  if (!cached.promise) {
    cached.promise = mongoose
      .connect(env.MONGO_URI, {
        bufferCommands: false,
        serverSelectionTimeoutMS: 10000,
        maxPoolSize: 5,
      })
      .then((m) => {
        logger.info("MongoDB Connection done.");
        return m;
      })
      .catch((error) => {
        cached.promise = null; // allow retry on next request
        logger.error(error.message);
        throw error;
      });
  }

  cached.conn = await cached.promise;
  return cached.conn;
};

export default connectDB;
