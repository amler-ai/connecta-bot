// backend/src/bot/handlers/start.js
const { Composer } = require('telegraf');
const UserService = require('../services/user');
const keyboard = require('../keyboard');
const { StateManager } = require('../state');
const { 
  sendWithEffect, editOrReply, ack, formatRub,
  safeDeleteLast, setLastMessageId, clearUserMessages,
  getLastMessageId
} = require('../helpers');
const SettingsService = require('../../services/settings');
const path = require('path');
const fs = require('fs');

const composer = new Composer();

// Get the correct path to static/images
const STATIC_IMAGES_PATH = path.join(__dirname, '../../../static/images');

composer.command('start', async (ctx) => {
  const userId  = ctx.from.id;
  const payload = ctx.startPayload;
  const chatId = ctx.chat.id;

  try {
    // FIRST: Delete any existing menu message for this user
    const lastMsgId = getLastMessageId(userId);
    if (lastMsgId) {
      try {
        await ctx.telegram.deleteMessage(chatId, lastMsgId);
        clearUserMessages(userId);
      } catch (_) {}
    }

    // SECOND: Delete the /start command message itself
    try {
      await ctx.deleteMessage();
    } catch (_) {}

    let sourceData = {
      type: 'organic',
      sourceUrl: null, campaign: null, referrer: null,
      utmSource: null, utmMedium: null, utmCampaign: null,
      utmTerm: null, utmContent: null, clickId: null, landingPage: null,
    };

    if (payload?.startsWith('product_')) {
      const productId = payload.replace('product_', '');
      sourceData.type = 'direct_purchase';
      sourceData.campaign = 'inline_purchase';
      await UserService.updateUser(userId, {
        username: ctx.from.username || null,
        firstName: ctx.from.first_name || null,
        lastName: ctx.from.last_name || null,
        lastActive: new Date(),
      });
      const user = await UserService.getUser(userId);
      if (!user.source?.type) await UserService.updateUser(userId, { source: sourceData });
      await handleDirectProductPurchase(ctx, productId);
      return;
    }

    const isReferralCode = payload && /^[a-f0-9]{8}$/i.test(payload);

    if (isReferralCode) {
      sourceData.type = 'referral';
      sourceData.sourceUrl = `https://t.me/${ctx.botInfo?.username || 'connecta_bot'}?start=${payload}`;
    } else if (payload) {
      sourceData.type = 'campaign';
      sourceData.campaign = payload;
      sourceData.sourceUrl = `https://t.me/${ctx.botInfo?.username || 'connecta_bot'}?start=${payload}`;
      try {
        const params = new URLSearchParams(payload);
        sourceData.utmSource   = params.get('utm_source')   || null;
        sourceData.utmMedium   = params.get('utm_medium')   || null;
        sourceData.utmCampaign = params.get('utm_campaign') || null;
        sourceData.utmTerm     = params.get('utm_term')     || null;
        sourceData.utmContent  = params.get('utm_content')  || null;
        sourceData.clickId     = params.get('click_id')     || null;
        if (sourceData.utmCampaign) sourceData.campaign = sourceData.utmCampaign;
      } catch (_) {}
    }

    await UserService.updateUser(userId, {
      username:   ctx.from.username   || null,
      firstName:  ctx.from.first_name || null,
      lastName:   ctx.from.last_name  || null,
      lastActive: new Date(),
    });

    const user = await UserService.getUser(userId);

    if (!user.source?.type) {
      await UserService.updateUser(userId, { source: sourceData });
    }

    if (isReferralCode && !user.referredBy) {
      const referrer = await UserService.getUserByReferralCode(payload);
      if (referrer && referrer.userId !== userId) {
        const bonus = parseInt(process.env.REFERRAL_BONUS_AMOUNT || '1000');
        try {
          await UserService.processReferral(userId, referrer.userId, bonus);

          try {
            const { bot } = require('../../bot');
            const friendName = ctx.from.first_name || ctx.from.username || `Пользователь ${userId}`;
            await bot.telegram.sendMessage(
              referrer.userId,
              `🎉 <b>Ваш друг ${friendName} присоединился к Connecta!</b>\n\n` +
              `Когда он оформит первый тариф, вы получите <b>${formatRub(bonus)}</b> на баланс.\n\n` +
              `Следите за начислением в разделе «Реферальная программа».`,
              {
                parse_mode: 'HTML',
                ...keyboard.makeKeyboard([
                  [keyboard.btn('Реферальная программа', 'referral', { style: 'success', customEmoji: keyboard.EMOJI.GIFT })],
                ])
              }
            );
          } catch (notifyErr) {
            console.warn('Could not notify referrer of join:', notifyErr.message);
          }

          await ctx.reply(
            `👋 Вы зарегистрировались по реферальной ссылке!\n\n` +
            `Оформите первый eSIM — ваш пригласивший получит <b>${formatRub(bonus)}</b> бонус.`,
            { parse_mode: 'HTML' }
          );
        } catch (referralErr) {
          console.warn('Referral processing error:', referralErr.message);
        }
      }
    }

    // Clear all state
    StateManager.clearAll(userId);
    clearUserMessages(userId);
    
    const freshUser = await UserService.getUser(userId);
    await sendHomeMessage(ctx, freshUser);
  } catch (err) {
    console.error('start error:', err);
    await ctx.reply('Произошла ошибка. Попробуйте позже.');
  }
});

/**
 * Get image path and check if it exists
 */
function getImagePath(imageName) {
  const fullPath = path.join(STATIC_IMAGES_PATH, imageName);
  const exists = fs.existsSync(fullPath);
  
  // Debug log
  console.log(`📷 Image: ${imageName}`);
  console.log(`   Path: ${fullPath}`);
  console.log(`   Exists: ${exists}`);
  
  return { path: fullPath, exists };
}

/**
 * Centralized function to send the home menu with image
 * Always cleans up previous messages before sending new one
 */
async function sendHomeMessage(ctx, user) {
  const userId = ctx.from.id || ctx.chat?.id;
  const chatId = ctx.chat?.id || userId;
  
  // Clean up ALL previous messages for this user
  const lastMsgId = getLastMessageId(userId);
  if (lastMsgId) {
    try {
      await ctx.telegram.deleteMessage(chatId, lastMsgId);
      clearUserMessages(userId);
    } catch (_) {}
  }
  
  // Delete current callback message if it exists
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }

  // Also try to delete the /start command message if it's still there
  if (ctx.message?.text === '/start') {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }

  const hasEsims = user?.esims?.length > 0;
  const name = user?.firstName ? `, ${user.firstName}` : '';
  const isDev = await SettingsService.isDevMode();
  const devNote = isDev ? '\n\n⚠️ Режим разработки' : '';

  // Determine which image to use
  const imageName = hasEsims ? 'menu-current.png' : 'menu-first.png';
  const { path: imagePath, exists: hasImage } = getImagePath(imageName);

  let text, keyboardLayout;

  if (hasEsims) {
    const activeCount = user.esims.filter(e => e.status === 'active').length;

    text =
      `<b>👋 С возвращением в Connecta</b>${name}\n\n` +
      `У вас ${activeCount > 0 ? `${activeCount} eSIM` : 'eSIM(ы) в вашем аккаунте'}.\n` +
      `Узнайте остаток трафика в “Мои eSIM”.\n` +
      `Пополняйте трафик и продолжайте пользоваться интернетом без ограничений.\n\n` +
      `💡 Пополнение трафика не требует повторной активации eSIM.` +
      devNote;

    keyboardLayout = keyboard.mainMenu();
  } else {
    text =
      `🌐 <b>Connecta</b> — сервис покупки и управления eSIM для тех, кому нужен стабильный доступ к интернету без ограничений: для работы, общения, ведения социальных сетей и работы с нейросетями.\n\n` +
      `Вы выбираете тариф, подключаете eSIM и используете её как отдельный канал мобильного интернета. Основной номер остаётся с вами.\n\n` +
      `Сервис подходит предпринимателям, digital-специалистам, фрилансерам, активным пользователям социальных сетей и всем, кто хочет оставаться онлайн без ограничений.\n\n` +
      `📲 <b>Выберите тариф и подключите eSIM за 2 минуты.</b>` +
      devNote;

    keyboardLayout = keyboard.welcomeNewUser();
  }

  let sentMessage;

  // Send with image if available
  if (hasImage) {
    try {
      // Read the image file as a buffer
      const imageBuffer = fs.readFileSync(imagePath);
      
      sentMessage = await ctx.replyWithPhoto(
        { source: imageBuffer },
        {
          caption: text,
          parse_mode: 'HTML',
          ...keyboardLayout
        }
      );
      console.log(`✅ Sent message with photo: ${imageName}`);
    } catch (err) {
      console.warn('Could not send photo, falling back to text:', err.message);
      sentMessage = await ctx.reply(text, { parse_mode: 'HTML', ...keyboardLayout });
    }
  } else {
    // Fallback to text if image doesn't exist
    console.log(`📝 Sending text-only message (${imageName} not found)`);
    sentMessage = await ctx.reply(text, { parse_mode: 'HTML', ...keyboardLayout });
  }

  // Store the message ID to clean up later
  if (userId && sentMessage?.message_id) {
    setLastMessageId(userId, sentMessage.message_id);
  }
  
  return sentMessage;
}

/**
 * Alias for backward compatibility
 */
async function showHome(ctx, user) {
  return sendHomeMessage(ctx, user);
}

async function handleDirectProductPurchase(ctx, productId) {
  try {
    const userId  = ctx.from.id;
    const product = await require('../services/mobimatter').getProduct(productId);

    if (!product) {
      await ctx.reply('Тариф не найден. Выберите тариф в меню.', keyboard.welcomeNewUser());
      return;
    }

    const rate      = parseInt(process.env.EXCHANGE_RATE) || 92;
    const dataLimit = product.productDetails?.find(d => d.name === 'PLAN_DATA_LIMIT')?.value || '0';
    const price     = Math.round(product.retailPrice * rate);
    const isDev     = await SettingsService.isDevMode();
    const devPrice  = isDev ? Math.max(1, Math.round(price * 0.1)) : price;

    StateManager.setUserState(userId, {
      productId, product, dataLimit,
      priceRub: devPrice, tariffPrice: devPrice,
      issuanceFee: 0, isFirstEsim: false,
      tariffName: `${dataLimit} ГБ`
    });

    const user = await UserService.getUser(userId);
    const enough = user.balance >= devPrice;

    // Clean up previous messages
    await safeDeleteLast(ctx);
    
    const sent = await ctx.reply(
      `<b>${dataLimit} ГБ</b>  ·  ${devPrice} ₽${isDev ? ' <i>(тест)</i>' : ''}\n\n` +
      `Баланс: ${user.balance} ₽\n` +
      (enough ? '' : `\nНедостаточно средств. Пополните баланс на ${devPrice - user.balance} ₽.`),
      { parse_mode: 'HTML', ...keyboard.orderConfirmation() }
    );
    
    if (sent?.message_id) {
      setLastMessageId(userId, sent.message_id);
    }
  } catch (err) {
    console.error('Direct product purchase error:', err);
    await ctx.reply('Ошибка при загрузке тарифа', keyboard.welcomeNewUser());
  }
}

composer.action('back_main', async (ctx) => {
  await ack(ctx);
  const userId = ctx.from.id;
  StateManager.clearAll(userId);
  clearUserMessages(userId);

  try {
    // Delete the current callback message
    if (ctx.callbackQuery?.message) {
      try {
        await ctx.deleteMessage();
      } catch (_) {}
    }

    const user = await UserService.getUser(userId);
    await sendHomeMessage(ctx, user);
  } catch (err) {
    console.error('back_main error:', err);
    await ctx.reply('Главное меню', keyboard.mainMenu());
  }
});

composer.action('noop', async (ctx) => { await ack(ctx); });

module.exports = composer;