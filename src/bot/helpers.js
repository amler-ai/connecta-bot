// backend/src/bot/helpers.js
const { Markup } = require('telegraf');
const {
  safeDeleteLast,
  setLastMessageId,
  getLastMessageId,
  sendCleanMessage,
  sendCleanPhoto,
  editOrSendClean,
  clearUserMessages
} = require('./message-manager');

// Simple console logger (no external dependencies)
const logger = {
  debug: (...args) => { if (process.env.DEBUG === 'true') console.debug('[Helpers]', ...args); },
  info: (...args) => console.info('[Helpers]', ...args),
  warn: (...args) => console.warn('[Helpers]', ...args),
  error: (...args) => console.error('[Helpers]', ...args)
};

/**
 * Edit an existing message or send a new one with proper cleanup.
 * This is the core of the "no clutter" UX — we edit in place when possible,
 * or delete + send new when needed.
 */
async function editOrReply(ctx, text, extra = {}) {
  const userId = ctx.from?.id || ctx.chat?.id;
  
  // Try to edit if we have a callback query
  if (ctx.callbackQuery?.message) {
    try {
      const edited = await ctx.editMessageText(text, { parse_mode: 'HTML', ...extra });
      // Update stored message ID
      if (edited?.message_id && userId) {
        setLastMessageId(userId, edited.message_id);
      }
      return edited;
    } catch (e) {
      // If edit fails (message too old, unchanged, etc.), delete and send new
      if (userId) {
        await safeDeleteLast(ctx);
        try {
          await ctx.deleteMessage();
        } catch (_) {}
      }
    }
  } else {
    // No callback query - delete previous and send new
    if (userId) {
      await safeDeleteLast(ctx);
    }
  }

  // Send new message
  const sentMessage = await ctx.reply(text, { parse_mode: 'HTML', ...extra });
  if (sentMessage?.message_id && userId) {
    setLastMessageId(userId, sentMessage.message_id);
  }
  return sentMessage;
}

/**
 * Edit caption of a photo message, or reply with text.
 */
async function editCaptionOrReply(ctx, text, extra = {}) {
  const userId = ctx.from?.id || ctx.chat?.id;
  
  try {
    if (ctx.callbackQuery?.message?.photo) {
      const edited = await ctx.editMessageCaption(text, { parse_mode: 'HTML', ...extra });
      if (edited?.message_id && userId) {
        setLastMessageId(userId, edited.message_id);
      }
      return edited;
    } else {
      return editOrReply(ctx, text, extra);
    }
  } catch (e) {
    return editOrReply(ctx, text, extra);
  }
}

/**
 * Delete the triggering message then send a fresh one.
 * Use for hard transitions (e.g. going back to main from deep navigation).
 */
async function replaceMessage(ctx, text, extra = {}) {
  const userId = ctx.from?.id || ctx.chat?.id;
  
  // Clean up all previous messages
  if (userId) {
    await safeDeleteLast(ctx);
  }
  
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }

  const sentMessage = await ctx.reply(text, { parse_mode: 'HTML', ...extra });
  if (sentMessage?.message_id && userId) {
    setLastMessageId(userId, sentMessage.message_id);
  }
  return sentMessage;
}

/**
 * Safe answerCbQuery — never throws.
 */
async function ack(ctx, text = '') {
  try { await ctx.answerCbQuery(text); } catch (_) {}
}

/**
 * Send a message with a message effect (emoji reaction).
 * Falls back gracefully.
 */
async function sendWithEffect(ctx, chatId, text, effect = '🎉', extra = null) {
  // Clean up previous messages for this user
  const userId = ctx.from?.id || chatId;
  if (userId) {
    await safeDeleteLast({ from: { id: userId }, chat: { id: chatId }, telegram: ctx.telegram });
  }

  try {
    const opts = { parse_mode: 'HTML' };
    if (extra?.reply_markup) opts.reply_markup = extra.reply_markup;
    else if (extra) Object.assign(opts, extra);

    const message = await ctx.telegram.sendMessage(chatId, text, opts);
    
    // Store message ID
    if (message?.message_id && userId) {
      setLastMessageId(userId, message.message_id);
    }

    // Send effect emoji as a brief reaction-style follow-up
    try {
      await ctx.telegram.sendMessage(chatId, effect, {
        reply_to_message_id: message.message_id,
        allow_sending_without_reply: true
      });
    } catch (_) {}

    return message;
  } catch (error) {
    logger.error('sendWithEffect error:', error);
    const message = await ctx.telegram.sendMessage(chatId, text, { parse_mode: 'HTML' });
    if (message?.message_id && userId) {
      setLastMessageId(userId, message.message_id);
    }
    return message;
  }
}

/**
 * Update a progress message with step statuses.
 */
async function updateProgressMessage(ctx, progressMsg, steps) {
  const lines = steps.map(step => {
    if (step.status === 'done') return `▸ ${step.text}`;
    if (step.status === 'active') return `⟳ <b>${step.text}</b>`;
    if (step.status === 'error') return `✗ ${step.text}`;
    return `  ${step.text}`;
  });

  const message = `<b>Оформляем заказ</b>\n\n${lines.join('\n')}`;

  try {
    await ctx.telegram.editMessageText(
      progressMsg.chat?.id || ctx.chat?.id,
      progressMsg.message_id,
      null,
      message,
      { parse_mode: 'HTML' }
    );
    // Store the updated message ID (same as before)
    const userId = ctx.from?.id || ctx.chat?.id;
    if (userId && progressMsg.message_id) {
      setLastMessageId(userId, progressMsg.message_id);
    }
  } catch (_) {
    return ctx.reply(message, { parse_mode: 'HTML' });
  }
  return progressMsg;
}

/**
 * Format a rouble amount nicely.
 */
function formatRub(amount) {
  return `${Number(amount).toLocaleString('ru-RU')} ₽`;
}

/**
 * Format GB nicely.
 */
function formatGb(mb) {
  const gb = mb / 1024;
  return gb % 1 === 0 ? `${gb} ГБ` : `${gb.toFixed(1)} ГБ`;
}

/**
 * Format days remaining.
 */
function formatDays(days) {
  if (days === null || days === undefined) return '—';
  if (days <= 0) return 'истёк';
  if (days === 1) return '1 день';
  if (days < 5) return `${days} дня`;
  return `${days} дней`;
}

/**
 * Get flag emoji for country code.
 */
function getFlagEmoji(countryCode) {
  if (!countryCode) return '🌍';
  const flags = {
    'RU': '🇷🇺', 'US': '🇺🇸', 'GB': '🇬🇧', 'DE': '🇩🇪', 'FR': '🇫🇷',
    'IT': '🇮🇹', 'ES': '🇪🇸', 'NL': '🇳🇱', 'BE': '🇧🇪', 'PL': '🇵🇱',
    'CZ': '🇨🇿', 'AT': '🇦🇹', 'CH': '🇨🇭', 'SE': '🇸🇪', 'NO': '🇳🇴',
    'DK': '🇩🇰', 'FI': '🇫🇮', 'IE': '🇮🇪', 'PT': '🇵🇹', 'GR': '🇬🇷',
    'TR': '🇹🇷', 'AE': '🇦🇪', 'SA': '🇸🇦', 'IN': '🇮🇳', 'CN': '🇨🇳',
    'JP': '🇯🇵', 'KR': '🇰🇷', 'SG': '🇸🇬', 'MY': '🇲🇾', 'TH': '🇹🇭',
    'VN': '🇻🇳', 'PH': '🇵🇭', 'ID': '🇮🇩', 'AU': '🇦🇺', 'NZ': '🇳🇿',
    'CA': '🇨🇦', 'MX': '🇲🇽', 'BR': '🇧🇷', 'ZA': '🇿🇦',
    'AR': '🇦🇷', 'CL': '🇨🇱', 'CO': '🇨🇴', 'IL': '🇮🇱', 'QA': '🇶🇦',
    'KW': '🇰🇼', 'TW': '🇹🇼', 'HK': '🇭🇰'
  };
  return flags[countryCode.toUpperCase()] || '🌍';
}

/**
 * Get a short display name for a transaction type.
 */
function txTypeLabel(type, amount) {
  const map = {
    topup: 'Пополнение',
    deposit: 'Пополнение',
    purchase: 'Покупка eSIM',
    sim_issuance: 'Выпуск eSIM',
    refund: 'Возврат',
    referral_bonus: 'Реф. бонус',
    admin: amount > 0 ? 'Зачисление' : 'Списание'
  };
  return map[type] || 'Операция';
}

/**
 * Build a clean separator line.
 */
function sep() { return '─────────────────'; }

module.exports = {
  editOrReply,
  editCaptionOrReply,
  replaceMessage,
  ack,
  sendWithEffect,
  updateProgressMessage,
  formatRub,
  formatGb,
  formatDays,
  getFlagEmoji,
  txTypeLabel,
  sep,
  // Export message manager functions for convenience
  safeDeleteLast,
  setLastMessageId,
  getLastMessageId,
  clearUserMessages,
  sendCleanMessage,
  sendCleanPhoto,
  editOrSendClean
};