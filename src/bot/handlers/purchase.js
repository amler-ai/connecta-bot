// backend/src/bot/handlers/purchase.js
const { Composer } = require('telegraf');
const MobiMatterService = require('../services/mobimatter');
const UserService       = require('../services/user');
const Order             = require('../../models/Order');
const keyboard          = require('../keyboard');
const { StateManager }  = require('../state');
const SettingsService   = require('../../services/settings');
const UpsellService     = require('../../services/upsell');
const CryptoPayService  = require('../../services/cryptopay');
const PendingPayment    = require('../../models/PendingPayment');
const {
  editOrReply, ack, sendWithEffect, updateProgressMessage,
  formatRub, formatDays, sep,
  safeDeleteLast, setLastMessageId, clearUserMessages
} = require('../helpers');
const path = require('path');
const fs = require('fs');

const composer = new Composer();

/**
 * Apply dev mode price - returns REAL prices in dev mode
 * (no 1% reduction, uses actual RUB prices)
 */
function applyDevPrice(price, isDev) {
  if (!isDev) return price;
  return price;
}

composer.action('new_esim', async (ctx) => {
  await ack(ctx);
  StateManager.clearAll(ctx.from.id);
  clearUserMessages(ctx.from.id);
  await showTariffSelection(ctx);
});

async function showTariffSelection(ctx) {
  try {
    const products = await MobiMatterService.getBotProducts();
    if (!products || products.length === 0) {
      await editOrReply(ctx, 'Тарифы временно недоступны.', keyboard.backToMain());
      return;
    }
    
    const userId = ctx.from.id;
    const isDev = await SettingsService.isDevMode();
    const rawFee = await SettingsService.getSimIssuanceFee();
    const issuanceFee = applyDevPrice(rawFee, isDev);

    StateManager.clearAll(userId);
    StateManager.setUserState(userId, { products, isDev, isAddon: false, topupOrderId: null });

    let text = `ℹ️ Выберите тариф с нужным объемом трафика и получите QR-код для установки eSIM, сразу после оплаты.\n\n 📲 Подключение занимает около 2 минут. \n\n Активация eSIM оплачивается один раз. В дальнейшем вы пополняете только трафик. \n\n 🇷🇺 🇧🇾 Тарифы действуют на территории России и Беларуси \n\n`;
    if (isDev) text += `⚠️ Режим разработки\n`;
    text += `\n`;

    if (issuanceFee > 0) {
      text += `💳 Выпуск eSIM: ${formatRub(issuanceFee)}\n\n`;
    }
    text += `Трафик активируется при первом подключении.`;

    // Clean up previous messages
    await safeDeleteLast(ctx);
    if (ctx.callbackQuery?.message) {
      try {
        await ctx.deleteMessage();
      } catch (_) {}
    }

    // 🔥 FIX: Use fs.readFileSync to read the image as buffer (same as start.js)
    const imagePath = path.join(__dirname, '../../../static/images/tariff.png');
    let hasImage = false;
    let imageBuffer = null;
    
    try {
      if (fs.existsSync(imagePath)) {
        imageBuffer = fs.readFileSync(imagePath);
        hasImage = true;
        console.log('✅ Tariff image found at:', imagePath);
      } else {
        console.log('❌ Tariff image NOT found at:', imagePath);
      }
    } catch (_) {}

    let sent;
    if (hasImage && imageBuffer) {
      try {
        // 🔥 Send with source: imageBuffer (same as start.js)
        sent = await ctx.replyWithPhoto(
          { source: imageBuffer },
          {
            caption: text,
            parse_mode: 'HTML',
            ...keyboard.tariffSelection(products, issuanceFee, isDev)
          }
        );
        console.log('✅ Sent tariff image successfully');
      } catch (err) {
        console.warn('Could not send tariff photo, falling back to text:', err.message);
        sent = await ctx.reply(text, { 
          parse_mode: 'HTML', 
          ...keyboard.tariffSelection(products, issuanceFee, isDev) 
        });
      }
    } else {
      sent = await ctx.reply(text, { 
        parse_mode: 'HTML', 
        ...keyboard.tariffSelection(products, issuanceFee, isDev) 
      });
    }

    if (sent?.message_id) setLastMessageId(userId, sent.message_id);
  } catch (err) {
    console.error('showTariffSelection error:', err);
    await editOrReply(ctx, 'Ошибка при загрузке тарифов.', keyboard.backToMain());
  }
}

composer.action(/^tariff_(.+)$/, async (ctx) => {
  await ack(ctx);
  const productId = ctx.match[1];
  const userId = ctx.from.id;
  try {
    const product = await MobiMatterService.getProduct(productId);
    if (!product) { 
      await editOrReply(ctx, 'Тариф недоступен.', keyboard.backToMain()); 
      return; 
    }

    const isDev = await SettingsService.isDevMode();
    const rate = parseInt(process.env.EXCHANGE_RATE) || 92;
    const dataLimit = product.productDetails?.find(d => d.name === 'PLAN_DATA_LIMIT')?.value || '0';
    const isAddon = ['esim_addon', 'esim_topup'].some(c => (product.productCategory || '').includes(c.replace('esim_', '')));
    
    let rawTariff;
    if (isDev) {
      rawTariff = product.priceRub || product.retailPrice || 0;
    } else {
      rawTariff = Math.round((product.retailPrice || 0) * rate);
    }
    
    const rawFee = isAddon ? 0 : await SettingsService.getSimIssuanceFee();
    const tariffPrice = applyDevPrice(rawTariff, isDev);
    const issuanceFee = applyDevPrice(rawFee, isDev);
    const totalPrice = tariffPrice + issuanceFee;
    const user = await UserService.getUser(userId);

    const currentState = StateManager.getUserState(userId);
    StateManager.setUserState(userId, {
      ...currentState,
      productId, product, tariffPrice, issuanceFee, priceRub: totalPrice,
      dataLimit, tariffName: `${dataLimit} ГБ`,
      isAddon: false,
      topupOrderId: null,
      isDev
    });

    await showOrderPreview(ctx, userId, dataLimit, tariffPrice, issuanceFee, totalPrice, user.balance, false, isDev);
  } catch (err) {
    console.error('tariff selection error:', err);
    await editOrReply(ctx, 'Ошибка при выборе тарифа.', keyboard.backToMain());
  }
});

async function showOrderPreview(ctx, userId, dataLimit, tariffPrice, issuanceFee, totalPrice, balance, isAddon, isDev) {
  let text = `🧾 Ваш заказ ${dataLimit} ГБ\n`;
  if (isDev) text += `⚠️ Режим разработки\n`;
  text += `\nТариф: ${formatRub(tariffPrice)}\n`;
  if (issuanceFee > 0) text += `Выпуск eSIM: ${formatRub(issuanceFee)}\n${sep()}\n`;
  else if (isAddon) text += `Пополнение (без платы за выпуск)\n`;
  text += `Итого: ${formatRub(totalPrice)}\n`;
  text += `Ваш баланс: ${formatRub(balance)}\n`;

  await safeDeleteLast(ctx);
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }

  const sent = await ctx.reply(text, keyboard.orderConfirmation(isDev));
  if (sent?.message_id) setLastMessageId(userId, sent.message_id);
}

composer.action('back_tariffs', async (ctx) => { 
  await ack(ctx); 
  StateManager.clearAll(ctx.from.id);
  clearUserMessages(ctx.from.id);
  await showTariffSelection(ctx); 
});

composer.action('pay_confirm', async (ctx) => {
  await ack(ctx);
  const userId = ctx.from.id;
  const state = StateManager.getUserState(userId);
  if (!state?.productId) { 
    await editOrReply(ctx, 'Сессия истекла.', keyboard.backToMain()); 
    return; 
  }
  
  if (state.isAddon && state.topupOrderId) {
    await ctx.reply('Используйте кнопку пополнения в меню eSIM.', keyboard.backToMain());
    return;
  }
  
  const user = await UserService.getUser(userId);
  if (user.balance < state.priceRub) {
    const isDev = state.isDev || await SettingsService.isDevMode();
    await editOrReply(ctx,
      `Баланс: ${formatRub(user.balance)}\nНедостаточно: ${formatRub(state.priceRub - user.balance)}`,
      keyboard.paymentMethods(isDev)
    );
    return;
  }
  
  await processOrder(ctx, userId, state.productId, state.dataLimit, state.tariffPrice, state.issuanceFee, state.priceRub, 'balance', false, null);
});

composer.action('pay_sbp', async (ctx) => {
  await ack(ctx);
  const isDev = await SettingsService.isDevMode();
  if (isDev) {
    await handleSbpMockup(ctx);
  } else {
    await handleExternalPayment(ctx, 'sbp');
  }
});

async function handleSbpMockup(ctx) {
  const userId = ctx.from.id;
  const state = StateManager.getUserState(userId);
  if (!state?.productId) { 
    await editOrReply(ctx, 'Сессия истекла.', keyboard.backToMain()); 
    return; 
  }

  await safeDeleteLast(ctx);
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }

  const sent = await ctx.reply(
    `🏦 <b>СБП - Robokassa (макет)</b>\n\n` +
    `Сумма: <b>${formatRub(state.priceRub)}</b>\n` +
    `⚠️ Режим разработки · нажмите чтобы симулировать оплату`,
    {
      parse_mode: 'HTML',
      ...keyboard.makeKeyboard([
        [keyboard.btn('Симулировать оплату СБП', 'sbp_mock_confirm', { style: 'success', customEmoji: keyboard.EMOJI.DONE })],
        [keyboard.btn('\u200B', 'back_tariffs', { style: 'default', customEmoji: keyboard.EMOJI.BACKWARD })]
      ])
    }
  );
  if (sent?.message_id) setLastMessageId(userId, sent.message_id);
}

composer.action('sbp_mock_confirm', async (ctx) => {
  await ack(ctx);
  const userId = ctx.from.id;
  const state = StateManager.getUserState(userId);
  if (!state?.productId) { 
    await editOrReply(ctx, 'Сессия истекла.', keyboard.backToMain()); 
    return; 
  }
  await UserService.addToBalance(userId, state.priceRub, `[TEST] СБП пополнение ${formatRub(state.priceRub)}`, 'deposit', 'sbp');
  await processOrder(ctx, userId, state.productId, state.dataLimit, state.tariffPrice, state.issuanceFee, state.priceRub, 'sbp', false, null);
});

async function handleExternalPayment(ctx, method) {
  const userId = ctx.from.id;
  const state = StateManager.getUserState(userId);
  if (!state?.productId) { 
    await editOrReply(ctx, 'Сессия истекла.', keyboard.backToMain()); 
    return; 
  }
  await editOrReply(ctx, '⚠️ СБП оплата временно недоступна.', keyboard.paymentMethods(false));
}

composer.action('pay_crypto', async (ctx) => {
  await ack(ctx);
  const userId = ctx.from.id;
  const state = StateManager.getUserState(userId);
  if (!state?.productId) { 
    await editOrReply(ctx, 'Сессия истекла.', keyboard.backToMain()); 
    return; 
  }
  await handleCryptoPayPurchase(ctx, userId, state);
});

composer.action('pay_crypto_test', async (ctx) => {
  await ack(ctx);
  const userId = ctx.from.id;
  const state = StateManager.getUserState(userId);
  if (!state?.productId) { 
    await editOrReply(ctx, 'Сессия истекла.', keyboard.backToMain()); 
    return; 
  }
  const isDev = await SettingsService.isDevMode();
  if (!isDev) { 
    await ack(ctx, 'Только в dev-режиме'); 
    return; 
  }
  await UserService.addToBalance(userId, state.priceRub, `[TEST] Крипто симуляция ${formatRub(state.priceRub)}`, 'deposit', 'crypto_pay');
  await processOrder(ctx, userId, state.productId, state.dataLimit, state.tariffPrice, state.issuanceFee, state.priceRub, 'crypto_pay', false, null);
});

async function handleCryptoPayPurchase(ctx, userId, state) {
  try {
    const isDev = state.isDev || await SettingsService.isDevMode();
    await editOrReply(ctx, '⏳ Создаём счёт...');
    const apiToken = process.env.CRYPTO_PAY_API_TOKEN;
    if (!apiToken || apiToken.length < 10) {
      if (isDev) {
        await safeDeleteLast(ctx);
        if (ctx.callbackQuery?.message) {
          try {
            await ctx.deleteMessage();
          } catch (_) {}
        }
        
        const sent = await ctx.reply(
          `💳 <b>Crypto Pay</b> (тест-режим)\n\n` +
          `Сумма: <b>${formatRub(state.priceRub)}</b>\n\n` +
          `<i>CRYPTO_PAY_API_TOKEN не настроен — используйте тест-кнопку.</i>`,
          {
            parse_mode: 'HTML',
            ...keyboard.makeKeyboard([
              [keyboard.btn('Симулировать крипто-оплату', 'pay_crypto_test', { style: 'success', customEmoji: keyboard.EMOJI.DONE })],
              [keyboard.btn('\u200B', 'back_tariffs', { style: 'default', customEmoji: keyboard.EMOJI.BACKWARD })]
            ])
          }
        );
        if (sent?.message_id) setLastMessageId(userId, sent.message_id);
        return;
      }
      await editOrReply(ctx, '⚠️ Крипто-оплата недоступна. Выберите другой способ.', keyboard.paymentMethods(isDev));
      return;
    }

    const externalId = `purchase_${userId}_${Date.now()}`;
    const amount = state.priceRub;

    let usdtInfo = '';
    try {
      const rate = await CryptoPayService.getExchangeRate('USDT', 'RUB');
      if (rate?.rate) usdtInfo = `\n≈ ${(amount / parseFloat(rate.rate)).toFixed(2)} USDT`;
    } catch (_) {}

    const invoice = await CryptoPayService.createFiatInvoice({
      fiat: 'RUB', amount,
      description: `${state.isAddon ? 'Пополнение' : 'eSIM'} ${state.dataLimit} ГБ${isDev ? ' [TEST]' : ''}`,
      payload: JSON.stringify({ type: 'esim_purchase', userId, amount, externalId, productId: state.productId, dataLimit: state.dataLimit, isAddon: state.isAddon || false }),
      expires_in: 3600,
    });

    if (!invoice?.bot_invoice_url) throw new Error('No invoice URL');

    await new PendingPayment({
      cryptoPayInvoiceId: String(invoice.invoice_id),
      orderId: String(externalId),
      userId, amount, type: 'esim_purchase',
      meta: { invoiceId: invoice.invoice_id, productId: state.productId, dataLimit: state.dataLimit, tariffPrice: state.tariffPrice, issuanceFee: state.issuanceFee, isAddon: state.isAddon || false }
    }).save();

    const assets = CryptoPayService.getAcceptedAssets(invoice).slice(0, 4).join(', ');

    const keys = [[keyboard.btn('Оплатить в @CryptoBot', null, { url: invoice.bot_invoice_url, style: 'success', customEmoji: keyboard.EMOJI.WALLET })]];
    if (invoice.mini_app_invoice_url) keys.push([keyboard.btn('Mini App', null, { url: invoice.mini_app_invoice_url, style: 'default' })]);
    if (isDev) keys.push([keyboard.btn('Симулировать оплату', 'pay_crypto_test', { style: 'success', customEmoji: keyboard.EMOJI.DONE })]);
    keys.push([keyboard.btn('Проверить оплату', `check_crypto_purchase_${invoice.invoice_id}`, { style: 'default', customEmoji: keyboard.EMOJI.AGAIN })]);
    keys.push([keyboard.btn('\u200B', 'back_tariffs', { style: 'default', customEmoji: keyboard.EMOJI.BACKWARD })]);

    await safeDeleteLast(ctx);
    if (ctx.callbackQuery?.message) {
      try {
        await ctx.deleteMessage();
      } catch (_) {}
    }

    const sent = await ctx.reply(
      `💳 <b>Crypto Pay</b>\n\n${state.dataLimit} ГБ - <b>${formatRub(amount)}</b>${usdtInfo}\n\nВалюты: ${assets}\n\n⏱ Счёт действителен 1 час.`,
      { parse_mode: 'HTML', ...keyboard.makeKeyboard(keys) }
    );
    if (sent?.message_id) setLastMessageId(userId, sent.message_id);
  } catch (err) {
    console.error('handleCryptoPayPurchase error:', err);
    await editOrReply(ctx, '❌ Не удалось создать счёт.', keyboard.paymentFailed());
  }
}

composer.action(/^check_crypto_purchase_(\d+)$/, async (ctx) => {
  await ack(ctx);
  const invoiceId = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  try {
    const pending = await PendingPayment.findOne({ cryptoPayInvoiceId: String(invoiceId), userId });
    if (!pending) { 
      await editOrReply(ctx, 'Счёт не найден.', keyboard.balanceMenu()); 
      return; 
    }
    if (pending.processed) {
      const state = StateManager.getUserState(userId);
      if (state?.productId) await processOrder(ctx, userId, state.productId, state.dataLimit, state.tariffPrice, state.issuanceFee, state.priceRub, 'crypto_pay', false, null);
      return;
    }
    let invoice = null;
    try { invoice = await CryptoPayService.getInvoiceById(invoiceId); } catch (_) {}
    if (invoice && CryptoPayService.isInvoicePaid(invoice)) {
      pending.processed = true; pending.paidAt = new Date();
      pending.paidAsset = invoice.paid_asset || invoice.asset;
      pending.paidAmount = invoice.paid_amount || invoice.amount;
      await pending.save();
      const state = StateManager.getUserState(userId);
      if (state?.productId) await processOrder(ctx, userId, state.productId, state.dataLimit, state.tariffPrice, state.issuanceFee, state.priceRub, 'crypto_pay', false, null);
      return;
    }
    const isDev = await SettingsService.isDevMode();
    const keys = [
      [keyboard.btn('Обновить', `check_crypto_purchase_${invoiceId}`, { style: 'default', customEmoji: keyboard.EMOJI.AGAIN })],
    ];
    if (isDev) keys.push([keyboard.btn('Симулировать (тест)', 'pay_crypto_test', { style: 'success', customEmoji: keyboard.EMOJI.DONE })]);
    keys.push([keyboard.btn('\u200B', 'back_tariffs', { style: 'default', customEmoji: keyboard.EMOJI.BACKWARD })]);
    await editOrReply(ctx, `🔄 Ещё не оплачен.\n\nЕсли оплатили — подождите 1–2 мин.`, { parse_mode: 'HTML', ...keyboard.makeKeyboard(keys) });
  } catch (err) {
    await editOrReply(ctx, 'Ошибка проверки.', keyboard.balanceMenu());
  }
});

composer.action('retry_payment', async (ctx) => {
  await ack(ctx);
  const state = StateManager.getUserState(ctx.from.id);
  if (!state?.productId) { 
    await showTariffSelection(ctx); 
    return; 
  }
  const user = await UserService.getUser(ctx.from.id);
  const isDev = state.isDev || await SettingsService.isDevMode();
  await showOrderPreview(ctx, ctx.from.id, state.dataLimit, state.tariffPrice, state.issuanceFee, state.priceRub, user.balance, state.isAddon || false, isDev);
});

composer.action('other_payment', async (ctx) => {
  await ack(ctx);
  const isDev = await SettingsService.isDevMode();
  await editOrReply(ctx, 'Выберите способ:', keyboard.paymentMethods(isDev));
});

composer.action(/^topup_esim_discount_(\d+)_([^_]+)_(.+)$/, async (ctx) => {
  await ack(ctx);
  const [, discountPct, orderId, productId] = ctx.match;
  const userId = ctx.from.id;
  const isDev = await SettingsService.isDevMode();
  StateManager.setUserState(userId, { topupOrderId: orderId, discountPct: parseInt(discountPct), isAddon: true, isDev });
  await processTopupWithDiscount(ctx, userId, productId, orderId, parseInt(discountPct));
});

async function processTopupWithDiscount(ctx, userId, productId, orderId, discountPct) {
  try {
    const product = await MobiMatterService.getProduct(productId);
    if (!product) { 
      await ctx.reply('Тариф не найден', keyboard.backToMain()); 
      return; 
    }
    const isDev = await SettingsService.isDevMode();
    const rate = parseInt(process.env.EXCHANGE_RATE) || 92;
    const dataLimit = product.productDetails?.find(d => d.name === 'PLAN_DATA_LIMIT')?.value || '0';
    
    let rawOriginal;
    if (isDev) {
      rawOriginal = product.priceRub || product.retailPrice || 0;
    } else {
      rawOriginal = Math.round((product.retailPrice || 0) * rate);
    }
    
    const originalPrice = applyDevPrice(rawOriginal, isDev);
    const priceRub = Math.round(originalPrice * (1 - discountPct / 100));
    const user = await UserService.getUser(userId);
    if (user.balance < priceRub) {
      StateManager.setUserState(userId, { pendingTopupProductId: productId, topupOrderId: orderId, priceRub, dataLimit, discountPct, isAddon: true, isDev });
      await ctx.reply(
        `Пополнение ${dataLimit} ГБ −${discountPct}%\n\n${formatRub(priceRub)}${isDev ? ' <i>(тест)</i>' : ''}\nБаланс: ${formatRub(user.balance)}\nНедостаточно: ${formatRub(priceRub - user.balance)}`,
        { parse_mode: 'HTML', ...keyboard.paymentMethods(isDev) }
      );
      return;
    }
    await ctx.reply('⏳ Пополняем...');
    const orderResult = await MobiMatterService.createOrder(productId, 'esim_addon', orderId);
    if (!orderResult?.orderId) throw new Error('No order id');
    await UserService.deductBalance(userId, priceRub, `Пополнение ${dataLimit} ГБ (−${discountPct}%)`, orderResult.orderId, 'balance');
    const completed = await MobiMatterService.completeOrder(orderResult.orderId);
    if (!completed || completed.orderState !== 'Completed') {
      await UserService.addToBalance(userId, priceRub, 'Возврат за ошибку', 'refund');
      throw new Error('Completion failed');
    }
    const userAfter = await UserService.getUser(userId);
    const esim = userAfter.esims?.find(e => e.orderId === orderId);
    await UserService.updateEsim(userId, orderId, { totalMb: (esim?.totalMb || 0) + parseInt(dataLimit) * 1024, lastChecked: new Date() });
    await UpsellService.resetEsimUpsell(userId, orderId);
    await sendWithEffect(ctx, userId,
      `Трафик пополнен со скидкой ${discountPct}% ✓\n\n+${dataLimit} ГБ на «${esim?.name || 'eSIM'}»\nСэкономили ${formatRub(Math.round(originalPrice * discountPct / 100))}`,
      '🎉', keyboard.topupSuccess()
    );
    StateManager.clearAll(userId);
    clearUserMessages(userId);
  } catch (err) {
    console.error('processTopupWithDiscount error:', err);
    await ctx.reply('Ошибка. Возврат придёт автоматически.', keyboard.technicalError());
  }
}

async function processOrder(ctx, userId, productId, dataLimit, tariffPrice, issuanceFee, totalPrice, method, isAddon = false, parentOrderId = null) {
  let progressMsg = null;
  let orderResult = null;
  
  try {
    await safeDeleteLast(ctx);
    if (ctx.callbackQuery?.message) {
      try {
        await ctx.deleteMessage();
      } catch (_) {}
    }

    progressMsg = await ctx.reply(
      `<b>Оформляем заказ</b>\n\n  Создание заказа\n  Оплата\n  Генерация eSIM\n  QR-код`,
      { parse_mode: 'HTML' }
    );
    if (progressMsg?.message_id) setLastMessageId(userId, progressMsg.message_id);

    const state = StateManager.getUserState(userId);
    const effectiveIsAddon = isAddon || (state?.isAddon || false);
    const effectiveParentOrderId = parentOrderId || state?.topupOrderId || null;
    const env = await SettingsService.getCurrentEnv();
    const isDev = env === 'dev';

    if (effectiveIsAddon) {
      if (!effectiveParentOrderId) throw new Error('No parent order ID');
      orderResult = await MobiMatterService.createOrder(productId, 'esim_addon', effectiveParentOrderId);
    } else {
      orderResult = await MobiMatterService.createOrder(productId, 'esim_realtime');
    }
    if (!orderResult?.orderId) throw new Error('Failed to create order');

    await updateProgressMessage(ctx, progressMsg, [
      { text: 'Создание заказа', status: 'done' },
      { text: 'Оплата', status: 'active' },
      { text: 'Генерация eSIM', status: 'pending' },
      { text: 'QR-код', status: 'pending' }
    ]);

    await UserService.deductBalance(userId, tariffPrice, `${effectiveIsAddon ? 'Пополнение' : 'Покупка'} ${dataLimit} ГБ`, orderResult.orderId, method);
    if (!effectiveIsAddon && issuanceFee > 0) {
      await UserService.deductBalance(userId, issuanceFee, `Выпуск eSIM`, orderResult.orderId, method);
    }

    await updateProgressMessage(ctx, progressMsg, [
      { text: 'Создание заказа', status: 'done' },
      { text: 'Оплата', status: 'done' },
      { text: 'Генерация eSIM', status: 'active' },
      { text: 'QR-код', status: 'pending' }
    ]);

    const completed = await MobiMatterService.completeOrder(orderResult.orderId);
    if (!completed || completed.orderState !== 'Completed') {
      await UserService.addToBalance(userId, totalPrice, 'Возврат: ошибка', 'refund');
      throw new Error('Order completion failed');
    }

    await updateProgressMessage(ctx, progressMsg, [
      { text: 'Создание заказа', status: 'done' },
      { text: 'Оплата', status: 'done' },
      { text: 'Генерация eSIM', status: 'done' },
      { text: 'QR-код', status: 'active' }
    ]);

    const orderDetails = await MobiMatterService.getOrder(orderResult.orderId);
    const lineItem = orderDetails?.orderLineItem;
    const lpa    = lineItem?.lineItemDetails?.find(d => d.name === 'LOCAL_PROFILE_ASSISTANT');
    const qrCode = lineItem?.lineItemDetails?.find(d => d.name === 'QR_CODE');
    const iccid  = lineItem?.lineItemDetails?.find(d => d.name === 'ICCID');
    const expiresAt = new Date(Date.now() + 30 * 86400000);

    if (!effectiveIsAddon) {
      const dbOrder = new Order({
        orderId: orderResult.orderId, userId, productId, env,
        productTitle: `${isDev ? '[TEST] ' : ''}${dataLimit} ГБ`,
        dataAllowance: `${dataLimit} ГБ`, amount: totalPrice, currency: 'RUB',
        status: 'completed', paymentMethod: method, paymentStatus: 'completed',
        esimDetails: { iccid: iccid?.value, lpa: lpa?.value, qrCode: qrCode?.value, oneClickInstall: lineItem?.oneClickInstall },
        usage: { totalMb: parseInt(dataLimit) * 1024, usedMb: 0 },
        completedAt: new Date(), expiresAt,
        metadata: { issuanceFee, tariffPrice }
      });
      await dbOrder.save();

      await UserService.addEsim(userId, {
        orderId: orderResult.orderId,
        name: `${isDev ? '[TEST] ' : ''}${dataLimit} ГБ`,
        iccid: iccid?.value, productId,
        productTitle: `${dataLimit} ГБ`,
        dataAllowance: `${dataLimit} ГБ`,
        activationDate: new Date(), expirationDate: expiresAt,
        status: 'active', qrCode: qrCode?.value, lpa: lpa?.value,
        totalMb: parseInt(dataLimit) * 1024, usedMb: 0, issuanceFee
      });

      await UserService.markReferralPurchase(userId);
    } else {
      const topupOrderId = effectiveParentOrderId;
      if (topupOrderId) {
        const userData = await UserService.getUser(userId);
        const existing = userData.esims?.find(e => e.orderId === topupOrderId);
        await UserService.updateEsim(userId, topupOrderId, {
          totalMb: (existing?.totalMb || 0) + parseInt(dataLimit) * 1024, lastChecked: new Date()
        });
      }
      const dbOrder = new Order({
        orderId: orderResult.orderId, userId, productId, env,
        productTitle: `${isDev ? '[TEST] ' : ''}Пополнение ${dataLimit} ГБ`,
        dataAllowance: `${dataLimit} ГБ`, amount: tariffPrice, currency: 'RUB',
        status: 'completed', paymentMethod: method, paymentStatus: 'completed',
        completedAt: new Date(), expiresAt, isTopup: true, parentOrderId: topupOrderId,
        metadata: { tariffPrice, isAddon: true }
      });
      await dbOrder.save();
      if (topupOrderId) await UpsellService.resetEsimUpsell(userId, topupOrderId);
    }

    await updateProgressMessage(ctx, progressMsg, [
      { text: 'Создание заказа', status: 'done' },
      { text: 'Оплата', status: 'done' },
      { text: 'Генерация eSIM', status: 'done' },
      { text: 'QR-код', status: 'done' }
    ]);

    // ─── SUCCESS MESSAGE ──────────────────────────────────────
    let photoBuffer = null;
    let lpaValue = lpa?.value || null;
    
    // Generate QR code if we have LPA
    if (lpaValue) {
      if (qrCode?.value?.startsWith('data:image')) {
        photoBuffer = Buffer.from(qrCode.value.split(',')[1], 'base64');
      } else {
        const generated = await MobiMatterService.generateQRCode(lpaValue);
        if (generated) {
          // Handle base64 data URL properly
          if (generated.startsWith('data:image')) {
            photoBuffer = Buffer.from(generated.split(',')[1], 'base64');
          } else {
            photoBuffer = Buffer.from(generated, 'base64');
          }
        }
      }
    }

    // Build the success message with order ID
    const successText = 
      `✅ eSIM успешно создана\n\n` +
      `Ваш тариф <b>${dataLimit} ГБ</b> готов к подключению.\n\n` +
      `Заказ: <code>${orderResult.orderId}</code>\n\n` +
      `Автоматически: нажмите на кнопку ниже по установке\n` +
      `или вручную\n\n` +
      `Отсканируйте QR-код или вставьте LPA в Настройки → Сотовая связь → Добавить eSIM.\n` +
      `Установка занимает около 2 минут.\n\n` +
      `Трафик начнёт расходоваться после первого подключения eSIM.\n\n` +
      `💡 Пополнить трафик можно в любой момент в разделе «Мои eSIM». Повторная активация не требуется.` +
      (isDev ? '\n\n⚠️ Режим разработки' : '');

    // Send the success message with QR code
    if (photoBuffer && lpaValue) {
      // 🔥 Send with source: photoBuffer (same as start.js)
      const photoMsg = await ctx.replyWithPhoto(
        { source: photoBuffer },
        { 
          caption: successText,
          parse_mode: 'HTML',
          ...keyboard.lpaInstallButtons(lpaValue)
        }
      );
      if (photoMsg?.message_id) setLastMessageId(userId, photoMsg.message_id);
    } else if (lpaValue) {
      // No QR image, send LPA as text
      const lpaMsg = await ctx.reply(
        successText + `\n\n<b>LPA-код:</b>\n<code>${lpaValue}</code>`,
        { parse_mode: 'HTML', ...keyboard.lpaInstallButtons(lpaValue) }
      );
      if (lpaMsg?.message_id) setLastMessageId(userId, lpaMsg.message_id);
    } else {
      // No LPA at all
      const msg = await ctx.reply(
        successText + `\n\n⚠️ QR-код временно недоступен. Обратитесь в поддержку.`,
        { parse_mode: 'HTML', ...keyboard.qrInstructions() }
      );
      if (msg?.message_id) setLastMessageId(userId, msg.message_id);
    }

    // Store LPA in state for later use
    if (lpaValue) {
      StateManager.setUserState(ctx.from.id, {
        ...StateManager.getUserState(ctx.from.id),
        currentLpa: lpaValue
      });
    }

    StateManager.clearAll(userId);
    clearUserMessages(userId);
  } catch (err) {
    console.error('processOrder error:', err);
    if (progressMsg) {
      try {
        await updateProgressMessage(ctx, progressMsg, [
          { text: 'Создание заказа', status: 'error' },
          { text: 'Оплата', status: 'error' },
          { text: 'Генерация eSIM', status: 'error' },
          { text: 'QR-код', status: 'error' }
        ]);
      } catch (_) {}
    }
    if (err.message !== 'No parent order ID') {
      try {
        const state = StateManager.getUserState(userId);
        if (state?.priceRub) await UserService.addToBalance(userId, state.priceRub, 'Возврат: ошибка', 'refund');
      } catch (_) {}
    }
    await ctx.reply('Ошибка. Возврат придёт автоматически в течение 24 часов.', { parse_mode: 'HTML', ...keyboard.technicalError() });
  }
}

module.exports = { composer, processOrder };