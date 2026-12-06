import mongoose from "mongoose";

import env from "../config/env.js";
import logger from "../utils/logger.js";

// Serverless-friendly connection helper.
//
// On Vercel every cold start runs this module fresh, and warm invocations
// reuse the same Node process. We cache the connection *promise* on `globalThis`
// so concurrent requests during a cold start share one connection attempt
// instead of each opening their own (which exhausts Atlas' connection limit).
//
// Unlike the old version this never calls process.exit(): killing a serverless
// function on a failed connect just produces an opaque 500. We throw instead,
// and the error middleware turns it into a readable JSON response.
const cache = globalThis.__mongooseCache || (globalThis.__mongooseCache = { promise: null });

const connectDB = async () => {
    if (mongoose.connection.readyState === 1) return mongoose.connection;

    if (!cache.promise) {
        cache.promise = mongoose
            .connect(env.MONGO_URI, {
                // Optional: force a specific database. Without it Mongoose uses
                // the db named in MONGO_URI, or silently falls back to "test" if
                // the URI has none — the #1 reason "data isn't coming from my
                // MongoDB" even though the connection succeeds.
                ...(env.MONGO_DB_NAME ? { dbName: env.MONGO_DB_NAME } : {}),
                serverSelectionTimeoutMS: 10000,
                maxPoolSize: 10,
            })
            .then((m) => {
                const { name, host } = m.connection;
                logger.info(`MongoDB connected -> db "${name}" on ${host}`);
                if (name === "test") {
                    logger.warn(
                        'Connected to the default "test" database. If your data lives in another database, ' +
                        "put its name in MONGO_URI (…mongodb.net/<dbname>?…) or set MONGO_DB_NAME."
                    );
                }
                return m.connection;
            })
            .catch((error) => {
                cache.promise = null; // allow a retry on the next request
                logger.error(`MongoDB connection failed: ${error.message}`);
                throw error;
            });
    }

    return cache.promise;
};

export default connectDB;
