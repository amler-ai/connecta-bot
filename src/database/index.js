// backend/src/database/index.js
const mongoose = require("mongoose");

let isConnected = false;

const connectDB = async () => {
  // Return if already connected
  if (isConnected) {
    console.log("✅ Already connected to MongoDB");
    return;
  }

  try {
    // Get MongoDB URI from environment
    let uri = process.env.MONGODB_URI;
    
    // If not found, use the hardcoded one from your .env
    if (!uri) {
      console.log("⚠️ MONGODB_URI not found, using fallback");
      uri = "mongodb+srv://p22abangah_db_user:ZGmuvTjTLIlmMcxR@cluster0.eb1j4n3.mongodb.net/connecta?retryWrites=true&w=majority";
    }
    
    console.log("📡 Connecting to MongoDB Atlas...");
    
    const opts = {
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
      family: 4, // Use IPv4
    };
    
    await mongoose.connect(uri, opts);
    isConnected = true;
    console.log("✅ MongoDB connected successfully!");
    return true;
  } catch (error) {
    console.error("❌ MongoDB connection error:", error.message);
    // Don't throw - return false so app can continue
    return false;
  }
};

// Export both the connection function and the mongoose instance
module.exports = { connectDB, mongoose };
