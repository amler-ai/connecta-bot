
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");
const fs = require("fs");

const app = express();

// Enable trust proxy for Vercel
app.set("trust proxy", 1);

// Log all requests for debugging
app.use((req, res, next) => {
  console.log(`🔍 ${req.method} ${req.url}`);
  next();
});

// Middleware
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors({
  origin: true,
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
}));

app.use(express.json({
  limit: "50mb",
  verify: (req, _res, buf) => {
    req.rawBody = buf;
  },
}));

// Webhook needs raw body
app.use("/api/cryptopay/webhook", express.raw({ 
  type: "application/json",
  limit: "50mb"
}), (req, _res, next) => {
  req.rawBody = req.body.toString("utf8");
  try {
    req.body = JSON.parse(req.body.toString("utf8"));
  } catch (_) {
    req.body = {};
  }
  next();
});

// ✅ CORRECT PATH: public folder is at backend/public, not backend/src/public
const publicPath = path.join(__dirname, "../../public");
console.log("📁 Serving static files from:", publicPath);
console.log("📁 Does public folder exist?", fs.existsSync(publicPath));
console.log("📁 Does index.html exist?", fs.existsSync(path.join(publicPath, "index.html")));

// Serve static files from public directory
app.use(express.static(publicPath));

// Health check - must be before any other routes
app.get("/health", (_req, res) => {
  console.log("💚 Health check");
  res.json({ 
    status: "ok", 
    timestamp: new Date().toISOString() 
  });
});

// Test route
app.get("/api/test", (req, res) => {
  console.log("🧪 Test route called");
  res.json({ 
    message: "API is working!", 
    env: process.env.NODE_ENV,
    hasMongo: !!process.env.MONGODB_URI,
    routes: ["/api/admin/login", "/api/admin/dashboard", "/api/admin/stats"]
  });
});

// Import routes
let adminRoutes, userRoutes, orderRoutes, productRoutes, sourcesRoutes, broadcastRoutes, cryptoPayRoutes, balanceRoutes, cryptoPaymentsRoutes;

try {
  adminRoutes = require("./routes/admin");
  console.log("✅ Loaded admin routes");
} catch (e) {
  console.error("❌ Failed to load admin routes:", e.message);
  adminRoutes = express.Router();
}

try {
  userRoutes = require("./routes/users");
  console.log("✅ Loaded user routes");
} catch (e) {
  console.error("❌ Failed to load user routes:", e.message);
  userRoutes = express.Router();
}

try {
  orderRoutes = require("./routes/orders");
  console.log("✅ Loaded order routes");
} catch (e) {
  console.error("❌ Failed to load order routes:", e.message);
  orderRoutes = express.Router();
}

try {
  productRoutes = require("./routes/products");
  console.log("✅ Loaded product routes");
} catch (e) {
  console.error("❌ Failed to load product routes:", e.message);
  productRoutes = express.Router();
}

try {
  sourcesRoutes = require("./routes/sources");
  console.log("✅ Loaded sources routes");
} catch (e) {
  console.error("❌ Failed to load sources routes:", e.message);
  sourcesRoutes = express.Router();
}

try {
  broadcastRoutes = require("./routes/broadcast");
  console.log("✅ Loaded broadcast routes");
} catch (e) {
  console.error("❌ Failed to load broadcast routes:", e.message);
  broadcastRoutes = express.Router();
}

try {
  cryptoPayRoutes = require("./routes/cryptopay");
  console.log("✅ Loaded cryptopay routes");
} catch (e) {
  console.error("❌ Failed to load cryptopay routes:", e.message);
  cryptoPayRoutes = express.Router();
}

try {
  balanceRoutes = require("./routes/balance");
  console.log("✅ Loaded balance routes");
} catch (e) {
  console.error("❌ Failed to load balance routes:", e.message);
  balanceRoutes = express.Router();
}

try {
  cryptoPaymentsRoutes = require("./routes/crypto-payments");
  console.log("✅ Loaded crypto-payments routes");
} catch (e) {
  console.error("❌ Failed to load crypto-payments routes:", e.message);
  cryptoPaymentsRoutes = express.Router();
}

// Rate limiting with trust proxy enabled
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
  skip: (req) => req.path === "/" || req.path === "/health" || req.path === "/api/admin/login" || req.method === "OPTIONS",
  message: { error: "Too many requests, please try again later." },
  // Fix for proxy
  keyGenerator: (req) => {
    return req.ip || req.connection.remoteAddress;
  }
});

const productLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 200,
  skip: (req) => req.method === "OPTIONS",
  message: { error: "Too many product requests, please try again later." },
  keyGenerator: (req) => {
    return req.ip || req.connection.remoteAddress;
  }
});

app.use("/api", limiter);
app.use("/api/admin/products", productLimiter);

// API routes - MUST come before the catch-all
app.use("/api/admin", adminRoutes);
app.use("/api/admin/users", userRoutes);
app.use("/api/admin/orders", orderRoutes);
app.use("/api/admin/products", productRoutes);
app.use("/api/admin/sources", sourcesRoutes);
app.use("/api/admin/broadcast", broadcastRoutes);
app.use("/api/admin/balance", balanceRoutes);
app.use("/api/admin/crypto", cryptoPaymentsRoutes);
app.use("/api/cryptopay", cryptoPayRoutes);

// Serve index.html for root path
app.get("/", (req, res) => {
  console.log("🏠 Serving index.html");
  const indexPath = path.join(publicPath, "index.html");
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.send(`
      <!DOCTYPE html>
      <html>
      <head><title>Connecta Admin</title></head>
      <body>
        <h1>🚀 Connecta Admin</h1>
        <p>API is running! Use the API endpoints below.</p>
        <ul>
          <li><a href="/health">/health</a> - Health check</li>
          <li><a href="/api/test">/api/test</a> - Test API</li>
          <li><a href="/api/admin/login">/api/admin/login</a> - Login (POST)</li>
        </ul>
      </body>
      </html>
    `);
  }
});

// esim-install page
app.get("/esim-install", (req, res) => {
  const installPath = path.join(publicPath, "esim-install.html");
  if (fs.existsSync(installPath)) {
    res.sendFile(installPath);
  } else {
    res.status(404).send("esim-install.html not found");
  }
});

// Catch-all for SPA - serve index.html for any non-API route
app.get("*", (req, res) => {
  // If it"s an API route that wasn"t caught, return 404
  if (req.path.startsWith("/api/")) {
    console.log(`❌ API not found: ${req.path}`);
    return res.status(404).json({ error: "API endpoint not found", path: req.path });
  }
  // Serve index.html for all other routes
  const indexPath = path.join(publicPath, "index.html");
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.status(404).send("Page not found");
  }
});

// 404 handler - must be last
app.use((req, res) => {
  console.log(`⚠️ 404: ${req.method} ${req.url}`);
  res.status(404).json({ error: "Route not found", path: req.url });
});

// Error handler - catch all errors
app.use((err, _req, res, _next) => {
  console.error("❌ Server error:", err);
  console.error("❌ Stack:", err.stack);
  res.status(500).json({ 
    error: "Internal server error",
    message: err.message
  });
});

// Export for Vercel
module.exports = app;
