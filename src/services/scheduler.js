// backend/src/services/scheduler.js
/**
 * Simple interval-based scheduler.
 * Runs the upsell check every CHECK_INTERVAL_MINUTES minutes.
 */

const UpsellService = require('./upsell');

const CHECK_INTERVAL_MINUTES = parseInt(process.env.UPSELL_CHECK_INTERVAL_MINUTES || '60');

let schedulerInterval = null;

function startScheduler(bot) {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
  }

  console.log(`⏰ Scheduler started — upsell check every ${CHECK_INTERVAL_MINUTES} min`);

  // Run immediately on start, then on interval
  runUpsellCheck(bot);

  schedulerInterval = setInterval(() => {
    runUpsellCheck(bot);
  }, CHECK_INTERVAL_MINUTES * 60 * 1000);
}

async function runUpsellCheck(bot) {
  try {
    console.log('⏰ Running upsell check...');
    await UpsellService.runCheck(bot);
    console.log('✅ Upsell check complete');
  } catch (err) {
    console.error('❌ Upsell check error:', err.message);
  }
}

function stopScheduler() {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
    console.log('⏰ Scheduler stopped');
  }
}

module.exports = { startScheduler, stopScheduler };