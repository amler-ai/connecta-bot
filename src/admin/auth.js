
const jwt = require("jsonwebtoken");

const authenticate = (req, res, next) => {
  const authHeader = req.headers.authorization;
  console.log("🔑 Auth header:", authHeader ? "Present" : "Missing");
  
  const token = authHeader?.split(" ")[1];
  
  if (!token) {
    console.log("❌ No token provided");
    return res.status(401).json({ error: "No token provided" });
  }

  try {
    const secret = process.env.ADMIN_SECRET_KEY;
    if (!secret) {
      console.error("❌ ADMIN_SECRET_KEY not set");
      return res.status(500).json({ error: "Server configuration error" });
    }
    
    const decoded = jwt.verify(token, secret);
    req.user = decoded;
    console.log("✅ Token verified for user:", decoded.username);
    next();
  } catch (error) {
    console.error("❌ Auth error:", error.message);
    return res.status(401).json({ error: "Invalid token" });
  }
};

module.exports = { authenticate };
