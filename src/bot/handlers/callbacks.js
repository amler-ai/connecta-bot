// backend/src/bot/handlers/callbacks.js
const { Composer } = require('telegraf');
const UserService = require('../services/user');
const keyboard    = require('../keyboard');
const { StateManager } = require('../state');
const { 
  ack, editOrReply, 
  safeDeleteLast, setLastMessageId, clearUserMessages 
} = require('../helpers');

const composer = new Composer();

// ── LPA copy fallback ────────────────────────────────────────
composer.action(/^copy_lpa_(.+)$/, async (ctx) => {
  const state  = StateManager.getUserState(ctx.from.id);
  const fullLpa = state?.currentLpa || '';
  if (fullLpa) {
    await ctx.answerCbQuery(`LPA: ${fullLpa.substring(0, 50)}...`, { show_alert: true });
  } else {
    await ctx.answerCbQuery('LPA-код не найден', { show_alert: true });
  }
});

// ── Cancel action ────────────────────────────────────────────
composer.action('cancel_action', async (ctx) => {
  await ack(ctx);
  const userId = ctx.from.id;
  StateManager.clearAll(userId);
  clearUserMessages(userId);
  
  // Clean up and go to main
  await safeDeleteLast(ctx);
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }
  
  const sent = await ctx.reply('Действие отменено', keyboard.mainMenu());
  if (sent?.message_id) setLastMessageId(userId, sent.message_id);
});

// ── Noop ─────────────────────────────────────────────────────
composer.action('noop', async (ctx) => { await ack(ctx); });

module.exports = composer;