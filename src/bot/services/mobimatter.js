// backend/src/bot/services/mobimatter.js
const SettingsService = require('../../services/settings');

// Cache for service instance and mode
let cachedService = null;
let currentMode = null;
let lastCheck = 0;
const CHECK_INTERVAL = 3000; // 3 seconds

async function getService() {
  // Check if we need to refresh
  const now = Date.now();
  if (now - lastCheck > CHECK_INTERVAL || !cachedService) {
    const isDev = await SettingsService.isDevMode();
    const newMode = isDev ? 'dev' : 'prod';
    
    // Only reload if mode changed or service doesn't exist
    if (newMode !== currentMode || !cachedService) {
      console.log(`🔄 Mode changed or initializing: ${newMode.toUpperCase()}`);
      currentMode = newMode;
      
      if (isDev) {
        console.log('🔧 Loading DEV MODE MobiMatter service');
        cachedService = require('./mobimatter.dev');
      } else {
        console.log('🌐 Loading PRODUCTION MobiMatter service');
        cachedService = require('./mobimatter.prod');
      }
    }
    
    lastCheck = now;
  }
  
  return cachedService;
}

// Proxy all methods to the dynamic service
module.exports = new Proxy({}, {
  get(target, prop) {
    return async function(...args) {
      const svc = await getService();
      if (typeof svc[prop] === 'function') {
        return svc[prop](...args);
      }
      return svc[prop];
    };
  }
});