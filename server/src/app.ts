import express from "express" 
import helmet from "helmet";
import compilerRouter from "./routes/compiler.routes.js"
import cors from "cors"; 
import authRouter from "./routes/auth.routes.js";
import roomRouter from "./routes/room.routes.js";
import cookieParser from "cookie-parser";
import passport from "passport";
import './config/passport.js';

const app = express();

app.set("trust proxy", 1);
app.use(helmet());

app.use(cors({
    origin: (origin, callback) => {
        const allowedOrigins = [
            process.env.FRONTEND_URL,
            "https://hypercodes.adancodes.dev",
            "https://hypercodes.adancodes.dev/",
            "https://hyper-code.vercel.app",
            ...(process.env.NODE_ENV !== "production" ? ["http://localhost:5173"] : [])
        ];

        if (!origin) {
            return callback(null, true);
        }

        const normalizedOrigin = origin.replace(/\/$/, "");
        const isAllowed = allowedOrigins
            .filter(Boolean)
            .some((allowed) => (allowed as string).replace(/\/$/, "") === normalizedOrigin);

        if (isAllowed) {
            callback(null, true);
        } else {
            callback(null, false);
        }
    },
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    credentials: true, 
}));
app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());
app.use(passport.initialize());

// 2. Base Health Check
app.get('/' , (req,res) => { 
    res.send("API Working");
});

app.get('/health', (req,res) => { 
    res.send("API Working");
});

// 3. Mount Routes
app.use("/api/auth", authRouter);
app.use("/api", roomRouter);
app.use("/api", compilerRouter);

// 4. Global Error Handler
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error("Unhandled Server Error:", err);
    const status = err.status || err.statusCode || 500;
    const message = status >= 500 ? "Internal Server Error" : (err.message || "Request failed");
    res.status(status).json({
        success: false,
        message
    });
});

export default app;
