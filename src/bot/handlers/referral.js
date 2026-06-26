// backend/src/bot/handlers/referral.js
const { Composer } = require('telegraf');
const UserService      = require('../services/user');
const keyboard         = require('../keyboard');
const { StateManager } = require('../state');
const { 
  editOrReply, ack, formatRub,
  safeDeleteLast, setLastMessageId, clearUserMessages
} = require('../helpers');
const path = require('path');
const fs = require('fs');

const composer = new Composer();

composer.action('referral', async (ctx) => {
  await ack(ctx);
  await showReferral(ctx);
});

async function showReferral(ctx) {
  try {
    const userId = ctx.from.id;
    const user = await UserService.getUser(userId);
    const botUsername = ctx.botInfo?.username || 'connecta_bot';
    const link = `https://t.me/${botUsername}?start=${user.referralCode}`;

    StateManager.setUserState(userId, { referralLink: link });

    const earned = (user.referrals || []).reduce((s, r) => s + (r.bonus || 0), 0);
    const count = (user.referrals || []).length;
    const shareText = `Присоединяйся к Connecta — интернет без ограничений!\n\n${link}`;
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(shareText)}`;

    const caption =
      `<b>🎁 Приглашайте друзей</b>\n\n` +
      `Пригласите друга и получите <b>1000 ₽</b> на баланс после его первой покупки.\n\n` +
      `Приглашено: ${count}\n` +
      `Заработано: <b>${formatRub(earned)}</b>\n\n` +
      `Ваша реферальная ссылка:\n` +
      `<a href="tg://copy?text=${encodeURIComponent(link)}">${link}</a>`;

    // Clean up previous messages
    await safeDeleteLast(ctx);
    if (ctx.callbackQuery?.message) {
      try {
        await ctx.deleteMessage();
      } catch (_) {}
    }

    // Path to the referral image
    const imagePath = path.join(__dirname, '../../../static/images/invite.png');
    
    // Check if image exists
    let hasImage = false;
    try {
      if (fs.existsSync(imagePath)) {
        hasImage = true;
      }
    } catch (_) {}

    let sentMessage;

    // Send with image if available
    if (hasImage) {
      try {
        sentMessage = await ctx.replyWithPhoto(
          { source: imagePath },
          {
            caption: caption,
            parse_mode: 'HTML',
            ...keyboard.referralKeyboard(link, shareUrl)
          }
        );
      } catch (err) {
        console.warn('Could not send referral photo, falling back to text:', err.message);
        sentMessage = await ctx.reply(caption, { 
          parse_mode: 'HTML', 
          ...keyboard.referralKeyboard(link, shareUrl) 
        });
      }
    } else {
      // Fallback to text if image doesn't exist
      sentMessage = await ctx.reply(caption, { 
        parse_mode: 'HTML', 
        ...keyboard.referralKeyboard(link, shareUrl) 
      });
    }

    if (sentMessage?.message_id) {
      setLastMessageId(userId, sentMessage.message_id);
    }
  } catch (err) {
    console.error('referral error:', err);
    await editOrReply(ctx, 'Ошибка реферальной системы.', keyboard.backToMain());
  }
}

module.exports = composer;