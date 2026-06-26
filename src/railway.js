
require("dotenv").config();
const { connectDB } = require("./database");
const { startBot } = require("./bot");

console.log("🚀 Starting Connecta Bot on Railway...");

async function start() {
  try {
    console.log("📡 Connecting to MongoDB...");
    await connectDB();
    console.log("✅ MongoDB connected");

    console.log("🤖 Starting bot...");
    await startBot();
    console.log("✅ Bot is running!");

    // Keep process alive with heartbeat
    setInterval(() => {
      console.log("💓 Bot heartbeat");
    }, 30000);

  } catch (error) {
    console.error("❌ Failed to start:", error);
    process.exit(1);
  }
}

start();

// Handle shutdown
process.on("SIGINT", () => {
  console.log("🛑 Shutting down...");
  process.exit(0);
});
process.on("SIGTERM", () => {
  console.log("🛑 Shutting down...");
  process.exit(0);
});
