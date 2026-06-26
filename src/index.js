// backend/src/index.js
require('dotenv').config();
const { connectDB } = require('./database');

let app = null;
let isInitialized = false;

async function initialize() {
  if (isInitialized) return;
  
  try {
    console.log('🚀 Initializing Connecta on Vercel...');
    console.log('🔍 NODE_ENV:', process.env.NODE_ENV);
    console.log('🔍 MONGODB_URI exists:', !!process.env.MONGODB_URI);
    
    // Connect to MongoDB
    await connectDB();
    console.log('✅ MongoDB connected');
    
    // Start bot in background
    try {
      const { startBot } = require('./bot');
      startBot().catch(err => console.error('Bot error:', err));
      console.log('✅ Bot starting...');
    } catch (e) {
      console.log('⚠️ Bot not started:', e.message);
    }
    
    // Import admin app
    const adminApp = require('./admin/server');
    app = adminApp;
    
    isInitialized = true;
    console.log('✅ Connecta initialized successfully');
  } catch (error) {
    console.error('❌ Initialization failed:', error);
    throw error;
  }
}

// Vercel serverless handler
module.exports = async (req, res) => {
  try {
    console.log(`📨 ${req.method} ${req.url}`);
    
    if (!isInitialized) {
      await initialize();
    }
    
    return app(req, res);
  } catch (error) {
    console.error('Request error:', error);
    res.status(500).json({ 
      error: 'Internal server error',
      message: error.message 
    });
  }
};

// For local development only
if (require.main === module) {
  const start = async () => {
    try {
      await connectDB();
      console.log('✅ Database connected');
      try {
        await require('./bot').startBot();
        console.log('✅ Bot started');
      } catch (e) {
        console.log('⚠️ Bot not started:', e.message);
      }
      
      const adminApp = require('./admin/server');
      const PORT = process.env.PORT || 3001;
      adminApp.listen(PORT, () => {
        console.log(`✅ Admin server on http://localhost:${PORT}`);
      });
    } catch (error) {
      console.error('❌ Failed to start:', error);
      process.exit(1);
    }
  };
  start();
}