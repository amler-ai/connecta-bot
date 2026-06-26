
const express = require("express");
const { authenticate } = require("../auth");

const router = express.Router();

// Get users
router.get("/", authenticate, async (req, res) => {
  try {
    console.log("👥 Fetching users...");
    const User = require("../../models/User");
    const { page = 1, limit = 20, search = "" } = req.query;
    
    const query = {};
    if (search) {
      const searchConditions = [];
      if (search.match(/^\d+$/)) {
        searchConditions.push({ userId: parseInt(search) });
      }
      searchConditions.push(
        { username: { $regex: search, $options: "i" } },
        { firstName: { $regex: search, $options: "i" } },
        { lastName: { $regex: search, $options: "i" } }
      );
      query.$or = searchConditions;
    }
    
    const skip = (parseInt(page) - 1) * parseInt(limit);
    
    let users = [];
    let total = 0;
    
    try {
      users = await User.find(query)
        .sort({ registeredAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean();
      
      total = await User.countDocuments(query);
    } catch (dbError) {
      console.warn("⚠️ User query failed:", dbError.message);
    }
    
    const formattedUsers = users.map(user => ({
      ...user,
      displayName: user.firstName || user.username || `User ${user.userId}`,
      fullName: [user.firstName, user.lastName].filter(Boolean).join(" ") || "N/A",
      firstName: user.firstName || null,
      lastName: user.lastName || null,
      username: user.username || null
    }));
    
    console.log(`✅ Found ${formattedUsers.length} users (total: ${total})`);
    
    res.json({
      users: formattedUsers,
      total: total || 0,
      page: parseInt(page),
      totalPages: Math.ceil((total || 0) / parseInt(limit)) || 1
    });
  } catch (error) {
    console.error("Users error:", error);
    res.json({
      users: [],
      total: 0,
      page: 1,
      totalPages: 1
    });
  }
});

module.exports = router;
