const express = require("express");
const jwt = require("jsonwebtoken");
const { authenticate } = require("../auth");

const router = express.Router();

// ── Auth ──────────────────────────────────────────────────────
router.post("/login", async (req, res) => {
  console.log("🔐 Login attempt:", req.body?.username);
  try {
    const { username, password } = req.body;
    const adminUsername = process.env.ADMIN_USERNAME || "admin";
    const adminPassword = process.env.ADMIN_PASSWORD || "admin123";
    
    if (username === adminUsername && password === adminPassword) {
      const token = jwt.sign(
        { username, role: "admin" },
        process.env.ADMIN_SECRET_KEY || "secret_key",
        { expiresIn: "24h" }
      );
      console.log("✅ Login successful for:", username);
      res.json({ token, username });
    } else {
      console.log("❌ Login failed for:", username);
      res.status(401).json({ error: "Invalid credentials" });
    }
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ error: "Login failed: " + error.message });
  }
});

// ── Mode ──────────────────────────────────────────────────────
router.get("/mode", authenticate, async (req, res) => {
  try {
    const SettingsService = require("../../services/settings");
    const modeData = await SettingsService.getMode();
    res.json(modeData);
  } catch (error) {
    console.error("Mode error:", error);
    res.status(200).json({ mode: "production", isDev: false, features: {} });
  }
});

router.post("/mode/toggle", authenticate, async (req, res) => {
  try {
    console.log("🔄 Toggling mode...");
    const SettingsService = require("../../services/settings");
    const currentMode = await SettingsService.getMode();
    const newMode = currentMode.mode === "dev" ? "production" : "dev";

    const features = newMode === "dev"
      ? { simulateOrders: true, fakeBalance: 10000, skipQR: false, skipEmail: true }
      : { simulateOrders: false, fakeBalance: 0, skipQR: false, skipEmail: false };

    const updated = await SettingsService.setMode(newMode, features);

    res.json({
      success: true,
      mode: updated,
      message: `Переключено в режим ${newMode.toUpperCase()}`,
      requiresRestart: false
    });
  } catch (error) {
    console.error("Toggle mode error:", error);
    res.status(500).json({ error: "Failed to toggle mode: " + error.message });
  }
});

router.post("/mode/features", authenticate, async (req, res) => {
  try {
    const { features } = req.body;
    const SettingsService = require("../../services/settings");
    const updated = await SettingsService.updateDevFeatures(features);
    res.json({ success: true, features: updated });
  } catch (error) {
    console.error("Update features error:", error);
    res.status(500).json({ error: "Failed to update features: " + error.message });
  }
});

// ── SIM Issuance Fee ──────────────────────────────────────────
router.get("/sim-issuance-fee", authenticate, async (req, res) => {
  try {
    const SettingsService = require("../../services/settings");
    const fee = await SettingsService.getSimIssuanceFee();
    res.json({ fee });
  } catch (error) {
    console.error("Fee error:", error);
    res.json({ fee: 1000 });
  }
});

router.post("/sim-issuance-fee", authenticate, async (req, res) => {
  try {
    const { fee } = req.body;
    if (typeof fee !== "number" || fee < 0) {
      return res.status(400).json({ error: "Invalid fee amount" });
    }
    const SettingsService = require("../../services/settings");
    const updated = await SettingsService.setSimIssuanceFee(fee);
    res.json({ success: true, fee: updated });
  } catch (error) {
    console.error("Update fee error:", error);
    res.status(500).json({ error: "Failed to update fee: " + error.message });
  }
});

// ── Upsell Config ────────────────────────────────────────────
router.get("/upsell-config", authenticate, async (req, res) => {
  try {
    const UpsellService = require("../../services/upsell");
    const config = await UpsellService.getConfig();
    res.json(config);
  } catch (error) {
    console.error("Upsell config error:", error);
    res.json({
      enabled: true,
      stage1GbThreshold: 3,
      stage1DaysThreshold: 3,
      stage2GbThreshold: 1,
      stage2DaysThreshold: 2,
      stage2DelayHours: 24,
      stage3GbThreshold: 0.5,
      stage3DaysThreshold: 1,
      stage3DelayHours: 24,
      stage3DiscountPercent: 20,
      referralBonusAmount: 1000,
      cooldownHours: 12
    });
  }
});

router.post("/upsell-config", authenticate, async (req, res) => {
  try {
    const UpsellService = require("../../services/upsell");
    const updates = req.body;
    const updated = await UpsellService.setConfig(updates);
    res.json({ success: true, config: updated });
  } catch (error) {
    console.error("Update upsell error:", error);
    res.status(500).json({ error: "Failed to update upsell config: " + error.message });
  }
});

// ── Dashboard ────────────────────────────────────────────────
router.get("/dashboard", authenticate, async (req, res) => {
  try {
    const User = require("../../models/User");
    const Order = require("../../models/Order");
    
    let stats = {
      totalUsers: 0,
      activeUsers: 0,
      totalReferrals: 0,
      totalRevenue: 0,
      walletBalance: 0
    };
    let recentOrders = [];
    
    try {
      const totalUsers = await User.countDocuments();
      const activeUsers = await User.countDocuments({
        lastActive: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) }
      });
      
      stats = {
        totalUsers: totalUsers || 0,
        activeUsers: activeUsers || 0,
        totalReferrals: 0,
        totalRevenue: 0,
        walletBalance: 0
      };
      
      recentOrders = await Order.find({})
        .sort({ createdAt: -1 })
        .limit(10)
        .lean();
    } catch (dbError) {
      console.warn("⚠️ DB query failed:", dbError.message);
    }
    
    res.json({
      stats: stats,
      recentOrders: recentOrders || [],
      monthlyOrders: []
    });
  } catch (error) {
    console.error("Dashboard error:", error);
    res.json({
      stats: {
        totalUsers: 0,
        activeUsers: 0,
        totalReferrals: 0,
        totalRevenue: 0,
        walletBalance: 0
      },
      recentOrders: [],
      monthlyOrders: []
    });
  }
});

// ── Stats ────────────────────────────────────────────────────
router.get("/stats", authenticate, async (req, res) => {
  try {
    const Order = require("../../models/Order");
    const env = "production";
    
    let totalOrders = 0;
    let completedOrders = 0;
    let totalRevenue = 0;
    
    try {
      totalOrders = await Order.countDocuments({ env }) || 0;
      completedOrders = await Order.countDocuments({ env, status: "completed" }) || 0;
      const revenueResult = await Order.aggregate([
        { $match: { env, status: "completed" } },
        { $group: { _id: null, total: { $sum: "$amount" } } }
      ]);
      totalRevenue = revenueResult[0]?.total || 0;
    } catch (dbError) {
      console.warn("⚠️ Stats query failed:", dbError.message);
    }
    
    res.json({
      totalOrders,
      completedOrders,
      totalRevenue,
      todayOrders: 0,
      conversionRate: totalOrders > 0 ? Math.round((completedOrders / totalOrders) * 100) : 0
    });
  } catch (error) {
    console.error("Stats error:", error);
    res.json({
      totalOrders: 0,
      completedOrders: 0,
      totalRevenue: 0,
      todayOrders: 0,
      conversionRate: 0
    });
  }
});

module.exports = router;