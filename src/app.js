import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import compression from "compression";
import morgan from "morgan";
import env from "../src/config/env.js";
import authRouter from "./routes/auth.route.js";
// import userRouter from "./routes/user.routes.js"
import { apiLimiter } from "./middlewares/rateLimiter.js";
import errorHandler from "./middlewares/error.middleware.js"
import serviceRouter from "./routes/service.route.js";
import workshopRouter from "./routes/workshop.route.js"
import appointmentRoute from "./routes/appointment.route.js";
import vehicleRoute from "./routes/vehicle.route.js";
import inventoryRoute from "./routes/inventory.route.js";
import userRoute from "./routes/user.route.js";
import stakeholderRoute from "./routes/stakeholder.route.js";
import managerRoute from "./routes/manager.route.js";
import analyticsRoute from "./routes/analytics.route.js";
import connectDB from "./config/db.js";
const App = express();
// Behind Vercel/Render/Nginx the real client IP is in X-Forwarded-For. Without
// this every user shares the proxy's IP (and one rate-limit bucket).
App.set("trust proxy", 1);
App.use(helmet()); // security

App.use(
    cors({
        // Allow-list from CLIENT_URL (comma separated). If it isn't set, reflect
        // the request's own origin — "*" can't be combined with credentials.
        origin: env.CLIENT_ORIGINS.length ? env.CLIENT_ORIGINS : true,
        credentials: true,
    })
);
App.use(apiLimiter);
App.use(express.json({ limit: '50kb' }));
App.use(express.urlencoded({ extended: true }))

App.use(cookieParser());
App.use(compression());

if (env.NODE_ENV === "development") {
    App.use(morgan("dev"));
}
App.get('/', (req, res) => {
    res.send('Authentication API running')
})

// Make sure MongoDB is connected before any /api route runs. Locally this is a
// no-op after the first call; on Vercel it reuses the cached connection between
// warm invocations (see config/db.js).
App.use("/api", async (req, res, next) => {
    try {
        await connectDB();
        next();
    } catch (error) {
        next(error);
    }
});

App.get('/api/health', (req, res) => {
    res.json({ success: true, status: "ok" });
});
App.use("/api/v1/auth", authRouter);
App.use("/api/v1/services", serviceRouter);
App.use("/api/v1/workshops", workshopRouter);

App.use("/api/v1/appointments", appointmentRoute);
App.use("/api/v1/vehicles", vehicleRoute);
App.use("/api/v1/users", userRoute);
App.use("/api/v1/stakeholder", stakeholderRoute);
App.use("/api/v1/manager", managerRoute);
App.use("/api/v1/analytics", analyticsRoute);
App.use("/api/v1", inventoryRoute);

App.use((req, res) => {
    res.status(404).json({
        success: false,
        message: "Route not found"
    })
})

App.use(errorHandler);
export default App;
