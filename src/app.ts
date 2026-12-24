import type {} from "./types/express.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import morgan from "morgan";
import adminPaymentRoutes from "./routes/admin-payment.routes.js";
import adminInventoryRoutes from "./routes/admin-inventory.routes.js";
import productRoutes from "./routes/product.routes.js";
import authRoutes from "./routes/auth.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import healthRoutes from "./routes/health.routes.js";
import orderRoutes from "./routes/order.routes.js";

import { env } from "./config/env.js";
import { connectDB } from "./config/db.js";
import paymentRoutes from "./routes/payment.routes.js";
import reviewRoutes from "./routes/review.routes.js";
import dashboardRoutes from "./routes/dashboard.routes.js";
import cartRoutes from "./routes/cart.routes.js";
import inventoryRoutes from "./routes/inventory.routes.js";
import shipmentRoutes from "./routes/shipment.routes.js";
import sellerStorefrontRoutes from "./routes/seller-storefront.routes.js";
import sellerFinanceRoutes from "./routes/seller-finance.routes.js";
import adminPayoutRoutes from "./routes/admin-payout.routes.js";
import { notFoundHandler } from "./middleware/notFound.middleware.js";
import { errorHandler } from "./middleware/error.middleware.js";

const app = express();

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(helmet());

app.use(
  cors({
    origin: env.CLIENT_URL,
    credentials: true,
  })
);

app.use(cookieParser());

app.use(express.json({ limit: "10kb" }));

app.use(
  express.urlencoded({
    extended: false,
    limit: "10kb",
  })
);

if (env.NODE_ENV !== "test") {
  app.use(morgan("dev"));
}

app.use(async (_req, _res, next) => {
  if (env.NODE_ENV !== "production") {
    next();
    return;
  }

  try {
    await connectDB();
    next();
  } catch (error) {
    next(error);
  }
});

app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminPaymentRoutes);
app.use("/api/admin/payouts", adminPayoutRoutes);
app.use("/api/admin/inventory", adminInventoryRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/products", productRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api", reviewRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api", inventoryRoutes);
app.use("/api/shipments", shipmentRoutes);
app.use("/api/sellers", sellerFinanceRoutes);
app.use("/api/sellers", sellerStorefrontRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;