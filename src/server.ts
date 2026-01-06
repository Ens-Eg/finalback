// MUST be imported first to load environment variables
import "./env";

import express, { Application } from "express";
import cors from "cors";
import helmet from "helmet";
import path from "path";

import { getPool, closePool } from "./config/database";
import { testEmailConnection } from "./config/email";
import { logger } from "./utils/logger";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { validateJWTSecrets } from "./utils/tokenHelper";
import { CleanupService } from "./services/cleanup.service";
import { ensureUploadDirectories } from "./controllers/upload.controller";
import { startSubscriptionScheduler } from "./services/subscriptionNotificationService";

// Routes
import authRoutes from "./routes/auth.routes";
import publicRoutes from "./routes/public.routes";
import menuRoutes from "./routes/menu.routes";
import menuItemsRoutes from "./routes/menuItems.routes";
import categoryRoutes from "./routes/category.routes";
import userRoutes from "./routes/user.routes";
import adminRoutes from "./routes/admin.routes";
import uploadRoutes from "./routes/upload.routes";
import adsRoutes from "./routes/ads.routes";
import notificationRoutes from "./routes/notification.routes";

// ------------------------------------------------------------------

logger.debug("Environment check:", {
  NODE_ENV: process.env.NODE_ENV,
  PORT: process.env.PORT,
});

// Validate JWT secrets
validateJWTSecrets();

const app: Application = express();
const PORT = Number(process.env.PORT) || 4021;

// ------------------------------------------------------------------
// ✅ REQUIRED for Cloudflare + Coolify
app.set("trust proxy", true);

// ------------------------------------------------------------------
// Security headers
app.use(helmet());

// ------------------------------------------------------------------
// ❌ DO NOT FORCE HTTPS HERE
// Cloudflare already handles HTTPS at the edge
// Forcing redirect here causes infinite redirect loops

// ------------------------------------------------------------------
// ✅ CORS (Cloudflare + subdomains safe)
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow curl / server-to-server
      if (!origin) return callback(null, true);

      try {
        const url = new URL(origin);

        // Allow main domain + subdomains
        if (
          url.hostname === "ensmenu.com" ||
          url.hostname.endsWith(".ensmenu.com")
        ) {
          return callback(null, true);
        }

        // Allow localhost in dev
        if (
          process.env.NODE_ENV !== "production" &&
          (url.hostname === "localhost" || url.hostname === "127.0.0.1")
        ) {
          return callback(null, true);
        }
      } catch {
        return callback(null, false);
      }

      logger.warn(`❌ CORS blocked: ${origin}`);
      return callback(null, false);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

// ------------------------------------------------------------------
// Body parsers
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// ------------------------------------------------------------------
// Static uploads
app.use(
  "/uploads",
  (req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    next();
  },
  express.static(path.join(__dirname, "../uploads"))
);

// ------------------------------------------------------------------
// Request logging
app.use((req, res, next) => {
  logger.info(`${req.method} ${req.originalUrl} - ${req.ip}`);
  next();
});

// ------------------------------------------------------------------
// Health check (Coolify / Cloudflare friendly)
app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

// ------------------------------------------------------------------
// API Routes
app.use("/api/auth", authRoutes);
app.use("/api/public", publicRoutes);
app.use("/api/menus", menuRoutes);
app.use("/api/menus", menuItemsRoutes);
app.use("/api", categoryRoutes);
app.use("/api/user", userRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/upload", uploadRoutes);
app.use("/api", adsRoutes);
app.use("/api/notifications", notificationRoutes);

// ------------------------------------------------------------------
// 404 + Error handlers
app.use(notFoundHandler);
app.use(errorHandler);

// ------------------------------------------------------------------
// Server startup
async function startServer() {
  try {
    await ensureUploadDirectories();
    logger.info("✅ Upload directories ready");

    try {
      await getPool();
      logger.info("✅ Database connected");
    } catch (err) {
      logger.error("❌ Database connection failed:", err);
    }

    testEmailConnection()
      .then(() => logger.info("✅ Email connected"))
      .catch(() => logger.warn("⚠️ Email disabled"));

    CleanupService.start();
    startSubscriptionScheduler();

    app.listen(PORT, "0.0.0.0", () => {
      logger.info(`🚀 Server running on port ${PORT}`);
      logger.info(`🌍 Environment: ${process.env.NODE_ENV}`);
    });
  } catch (err) {
    logger.error("❌ Server failed to start:", err);
    process.exit(1);
  }
}

// ------------------------------------------------------------------
// Graceful shutdown
process.on("SIGTERM", async () => {
  logger.info("SIGTERM received");
  CleanupService.stop();
  await closePool();
  process.exit(0);
});

process.on("SIGINT", async () => {
  logger.info("SIGINT received");
  CleanupService.stop();
  await closePool();
  process.exit(0);
});

process.on("unhandledRejection", (reason) => {
  logger.error("Unhandled Rejection:", reason);
});

// ------------------------------------------------------------------
startServer();

export default app;
sdsadsa