import rateLimit from "express-rate-limit";
import  ApiError  from "../utils/ApiError.js";


// Chat screens poll the messages endpoints every few seconds. Counting those
// against the 100-requests-per-15-minutes budget locked users out of the whole
// API after ~12 minutes of chatting, so message *reads* are exempt.
const isChatRead = (req) =>
    req.method === "GET" && /\/stakeholder\/(messages\/my|appointments\/[^/]+\/messages)\/?$/.test(req.path);

const apiLimiter = rateLimit({
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_MAX_REQUESTS) || 300,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.method === "OPTIONS" || isChatRead(req),

    message: new ApiError(
        401,
        "Too many requests. Please try again later."
    ),
});

const loginLimiter = rateLimit({
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,

    message: new ApiError(
        401,
        "Too many login requests. Please try again after 15 mins."
    ),
});


const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,

    message: new ApiError(
        401,
        "Too many Registration requests. Please try again later."
    ),
});


const passwordResetLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 3,
    standardHeaders: true,
    legacyHeaders: false,

    message: new ApiError(
        401,
        "Password reset limit exceeds. Please try again later."
    ),
});


export {
    apiLimiter, loginLimiter, registerLimiter, passwordResetLimiter
};

