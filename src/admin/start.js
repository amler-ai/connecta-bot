// backend/src/admin/start.js
require('dotenv').config();
const { connectDB } = require('../database');
const app = require('./server');
const SettingsService = require('../services/settings');

const PORT = process.env.ADMIN_PORT || 3001;

const start = async () => {
  try {
    console.log('🚀 Admin server starting...');
    
    // Connect to MongoDB
    await connectDB();
    console.log('✅ MongoDB connected successfully');
    
    // Initialize system settings if they don't exist
    try {
      const currentMode = await SettingsService.getMode();
      console.log(`📋 Current system mode: ${currentMode.mode.toUpperCase()}`);
      
      if (currentMode.mode === 'dev') {
        console.log('🔧 Dev features:', currentMode.features);
      }
    } catch (error) {
      console.warn('Could not load settings, using defaults:', error.message);
      // Initialize with default settings
      await SettingsService.setMode('production', {
        simulateOrders: false,
        fakeBalance: 0,
        skipQR: false,
        skipEmail: false
      });
      console.log('✅ Default settings initialized');
    }
    
    // Start the admin server
    const server = app.listen(PORT, () => {
      console.log(`✅ Admin server running on http://localhost:${PORT}`);
      console.log(`   Username: ${process.env.ADMIN_USERNAME || 'admin'}`);
      console.log(`   Password: ${process.env.ADMIN_PASSWORD || 'admin123'}`);
    });

    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        console.log(`⚠️ Port ${PORT} is busy, trying ${PORT + 1}...`);
        app.listen(PORT + 1, () => {
          console.log(`✅ Admin server running on http://localhost:${PORT + 1}`);
        });
      } else {
        console.error('Server error:', err);
      }
    });

  } catch (error) {
    console.error('❌ Failed to start admin server:', error);
    process.exit(1);
  }
};

start();

process.once('SIGINT', () => {
  console.log('Shutting down admin server...');
  process.exit(0);
});
process.once('SIGTERM', () => {
  console.log('Shutting down admin server...');
  process.exit(0);
});