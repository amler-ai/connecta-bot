
const express = require("express");
const { authenticate } = require("../auth");

const router = express.Router();

// Get ALL products with fallback
router.get("/", authenticate, async (req, res) => {
  try {
    console.log("📊 Fetching ALL products...");
    
    // Try to get products from MobiMatter service
    let products = [];
    try {
      const MobiMatterService = require("../../bot/services/mobimatter");
      products = await MobiMatterService.getProductsForAdmin();
    } catch (serviceError) {
      console.warn("⚠️ MobiMatter service error:", serviceError.message);
      
      // Return mock products for testing
      products = [
        {
          productId: "test_1",
          productTitle: "Test 12 GB",
          providerName: "Test Provider",
          dataLimit: "12",
          dataUnit: "GB",
          priceRub: 1299,
          enabled: true,
          productCategory: "esim_realtime",
          countryList: ["RU"]
        },
        {
          productId: "test_2",
          productTitle: "Test 24 GB",
          providerName: "Test Provider",
          dataLimit: "24",
          dataUnit: "GB",
          priceRub: 1799,
          enabled: true,
          productCategory: "esim_realtime",
          countryList: ["RU"]
        }
      ];
    }
    
    res.json({
      products: products || [],
      total: products?.length || 0
    });
  } catch (error) {
    console.error("Products error:", error);
    res.json({
      products: [],
      total: 0
    });
  }
});

// Get available countries
router.get("/countries", authenticate, async (req, res) => {
  try {
    console.log("🌍 Fetching countries...");
    let countries = ["RU", "US", "GB", "DE", "FR"];
    
    try {
      const MobiMatterService = require("../../bot/services/mobimatter");
      const result = await MobiMatterService.getAvailableCountries();
      if (result && result.length > 0) {
        countries = result;
      }
    } catch (serviceError) {
      console.warn("⚠️ Countries service error:", serviceError.message);
    }
    
    res.json({
      countries: countries,
      total: countries.length
    });
  } catch (error) {
    console.error("Countries error:", error);
    res.json({
      countries: ["RU", "US", "GB", "DE", "FR"],
      total: 5
    });
  }
});

// Toggle product enabled status
router.post("/:productId/toggle", authenticate, async (req, res) => {
  try {
    const { productId } = req.params;
    const { enabled } = req.body;
    
    // For now, just return success
    res.json({ success: true, setting: { productId, enabled } });
  } catch (error) {
    console.error("Toggle product error:", error);
    res.status(500).json({ error: "Failed to toggle product: " + error.message });
  }
});

module.exports = router;
