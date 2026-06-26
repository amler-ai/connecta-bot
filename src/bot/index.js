// backend/src/bot/index.js
const { Telegraf, session } = require('telegraf');
const SettingsService = require('../services/settings');
const { startScheduler } = require('../services/scheduler');

console.log('📦 Loading bot...');

let isDevMode = false;

async function checkMode() {
  try {
    isDevMode = await SettingsService.isDevMode();
    if (isDevMode) {
      const features = await SettingsService.getDevFeatures();
      console.log('🔧 DEV MODE ACTIVE');
      console.log(`   Simulate Orders: ${features.simulateOrders}`);
      console.log(`   Fake Balance: $${features.fakeBalance}`);
    }
  } catch (error) {
    console.warn('Could not check mode:', error.message);
  }
}

checkMode();

// Load handlers with proper error handling
let startHandler, purchaseHandler, esimHandler, balanceHandler,
    referralHandler, supportHandler, callbackHandler, inlineHandler;

try { 
  const module = require('./handlers/start');
  startHandler = module.default || module;
  if (typeof startHandler === 'function') {
    console.log('  ✅ startHandler loaded (function)');
  } else if (startHandler && typeof startHandler.use === 'function') {
    console.log('  ✅ startHandler loaded (composer)');
  } else {
    console.log('  ⚠️ startHandler loaded but may not be a valid handler');
  }
} catch (e) { 
  console.error('  ❌ startHandler:', e.message); 
  startHandler = null; 
}

try { 
  const module = require('./handlers/purchase'); 
  purchaseHandler = module.composer || module.default || module;
  if (typeof purchaseHandler === 'function') {
    console.log('  ✅ purchaseHandler loaded (function)');
  } else if (purchaseHandler && typeof purchaseHandler.use === 'function') {
    console.log('  ✅ purchaseHandler loaded (composer)');
  } else {
    console.log('  ⚠️ purchaseHandler loaded but may not be a valid handler');
  }
} catch (e) { 
  console.error('  ❌ purchaseHandler:', e.message); 
  purchaseHandler = null; 
}

try { 
  const module = require('./handlers/esim');
  esimHandler = module.default || module;
  if (typeof esimHandler === 'function') {
    console.log('  ✅ esimHandler loaded (function)');
  } else if (esimHandler && typeof esimHandler.use === 'function') {
    console.log('  ✅ esimHandler loaded (composer)');
  } else {
    console.log('  ⚠️ esimHandler loaded but may not be a valid handler');
  }
} catch (e) { 
  console.error('  ❌ esimHandler:', e.message); 
  esimHandler = null; 
}

try { 
  const module = require('./handlers/balance');
  balanceHandler = module.default || module;
  if (typeof balanceHandler === 'function') {
    console.log('  ✅ balanceHandler loaded (function)');
  } else if (balanceHandler && typeof balanceHandler.use === 'function') {
    console.log('  ✅ balanceHandler loaded (composer)');
  } else {
    console.log('  ⚠️ balanceHandler loaded but may not be a valid handler');
  }
} catch (e) { 
  console.error('  ❌ balanceHandler:', e.message); 
  balanceHandler = null; 
}

try { 
  const module = require('./handlers/referral');
  referralHandler = module.default || module;
  if (typeof referralHandler === 'function') {
    console.log('  ✅ referralHandler loaded (function)');
  } else if (referralHandler && typeof referralHandler.use === 'function') {
    console.log('  ✅ referralHandler loaded (composer)');
  } else {
    console.log('  ⚠️ referralHandler loaded but may not be a valid handler');
  }
} catch (e) { 
  console.error('  ❌ referralHandler:', e.message); 
  referralHandler = null; 
}

try { 
  const module = require('./handlers/support');
  supportHandler = module.default || module;
  if (typeof supportHandler === 'function') {
    console.log('  ✅ supportHandler loaded (function)');
  } else if (supportHandler && typeof supportHandler.use === 'function') {
    console.log('  ✅ supportHandler loaded (composer)');
  } else {
    console.log('  ⚠️ supportHandler loaded but may not be a valid handler');
  }
} catch (e) { 
  console.error('  ❌ supportHandler:', e.message); 
  supportHandler = null; 
}

try { 
  const module = require('./handlers/callbacks');
  callbackHandler = module.default || module;
  if (typeof callbackHandler === 'function') {
    console.log('  ✅ callbackHandler loaded (function)');
  } else if (callbackHandler && typeof callbackHandler.use === 'function') {
    console.log('  ✅ callbackHandler loaded (composer)');
  } else {
    console.log('  ⚠️ callbackHandler loaded but may not be a valid handler');
  }
} catch (e) { 
  console.error('  ❌ callbackHandler:', e.message); 
  callbackHandler = null; 
}

try { 
  const module = require('./handlers/inline');
  inlineHandler = module.default || module;
  if (typeof inlineHandler === 'function') {
    console.log('  ✅ inlineHandler loaded (function)');
  } else if (inlineHandler && typeof inlineHandler.use === 'function') {
    console.log('  ✅ inlineHandler loaded (composer)');
  } else {
    console.log('  ⚠️ inlineHandler loaded but may not be a valid handler');
  }
} catch (e) { 
  console.error('  ❌ inlineHandler:', e.message); 
  inlineHandler = null; 
}

const bot = new Telegraf(process.env.BOT_TOKEN);

bot.use(session());

// Logging middleware
bot.use(async (ctx, next) => {
  if (ctx.message?.text)   console.log(`📨 Msg: "${ctx.message.text}" from ${ctx.from?.id}`);
  if (ctx.callbackQuery)   console.log(`📨 CB: "${ctx.callbackQuery.data}" from ${ctx.from?.id}`);
  if (ctx.inlineQuery)     console.log(`🔍 Inline: "${ctx.inlineQuery.query}" from ${ctx.from?.id}`);
  return next();
});

// Helper to safely register handlers
function safeRegister(handler, name) {
  if (!handler) {
    console.warn(`⚠️ Skipping ${name} - handler is null/undefined`);
    return;
  }
  
  if (typeof handler === 'function') {
    bot.use(handler);
    console.log(`✅ Registered ${name} as function`);
    return;
  }
  
  if (handler && typeof handler.use === 'function') {
    bot.use(handler);
    console.log(`✅ Registered ${name} as composer`);
    return;
  }
  
  console.warn(`⚠️ Cannot register ${name} - invalid handler type: ${typeof handler}`);
  console.warn(`   Handler keys: ${Object.keys(handler || {}).join(', ')}`);
}

// Register handlers - order matters (more specific first)
safeRegister(startHandler, 'startHandler');
safeRegister(purchaseHandler, 'purchaseHandler');
safeRegister(esimHandler, 'esimHandler');
safeRegister(balanceHandler, 'balanceHandler');
safeRegister(referralHandler, 'referralHandler');
safeRegister(supportHandler, 'supportHandler');
safeRegister(callbackHandler, 'callbackHandler');
safeRegister(inlineHandler, 'inlineHandler');

bot.catch((err, ctx) => {
  console.error('❌ Bot error:', err);
  try {
    ctx.reply('Произошла ошибка. Попробуйте позже.').catch(() => {});
  } catch (_) {}
});

const startBot = async () => {
  await bot.launch();
  console.log('🤖 Bot started!');
  await checkMode();
  startScheduler(bot);
  console.log('✅ Scheduler started');
  return bot;
};

module.exports = { bot, startBot };