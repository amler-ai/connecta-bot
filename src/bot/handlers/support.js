// backend/src/bot/handlers/support.js
const { Composer } = require('telegraf');
const keyboard = require('../keyboard');
const { 
  editOrReply, ack,
  safeDeleteLast, setLastMessageId, clearUserMessages
} = require('../helpers');

const composer = new Composer();

composer.action('support', async (ctx) => {
  await ack(ctx);
  await showSupport(ctx);
});

composer.action('support_contact', async (ctx) => {
  await ack(ctx);
  await showSupport(ctx);
});

async function showSupport(ctx) {
  const userId = ctx.from.id;
  const supportEmail = 'support@connecta.com';
  const supportTelegram = '@connecta_support';

  // Clean up previous messages
  await safeDeleteLast(ctx);
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }

  const sent = await ctx.reply(
    `Поддержка\n\n` +
    `Telegram: ${supportTelegram}\n` +
    `Email: ${supportEmail}\n\n` +
    `Отвечаем в течение 1–2 часов.`,
    {
      parse_mode: 'HTML',
      ...keyboard.makeKeyboard([
        [
          keyboard.btn('Telegram', null, { copy_text: { text: supportTelegram }, style: 'primary', customEmoji: keyboard.EMOJI.COPY }),
          keyboard.btn('Email', null, { copy_text: { text: supportEmail }, style: 'primary', customEmoji: keyboard.EMOJI.COPY })
        ],
        [keyboard.btn('\u200B', 'back_main', { style: 'default', customEmoji: keyboard.EMOJI.BACKWARD })]
      ])
    }
  );
  
  if (sent?.message_id) {
    setLastMessageId(userId, sent.message_id);
  }
}

module.exports = composer;