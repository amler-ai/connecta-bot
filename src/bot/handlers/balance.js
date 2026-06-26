// backend/src/bot/handlers/balance.js
const { Composer } = require('telegraf');
const UserService       = require('../services/user');
const keyboard          = require('../keyboard');
const { StateManager }  = require('../state');
const CryptoPayService  = require('../../services/cryptopay');
const PendingPayment    = require('../../models/PendingPayment');
const SettingsService   = require('../../services/settings');
const {
  editOrReply, ack, formatRub, txTypeLabel, sep,
  safeDeleteLast, setLastMessageId, clearUserMessages
} = require('../helpers');

const composer = new Composer();
const MAX_TOPUP_AMOUNT = 1000000;
const QUICK_AMOUNTS = [300, 500, 1000, 2000, 5000];

composer.action('balance', async (ctx) => { await ack(ctx); await showBalance(ctx); });

async function showBalance(ctx) {
  try {
    const user = await UserService.getUser(ctx.from.id);
    const isDev = await SettingsService.isDevMode();
    
    // Clean up previous messages
    await safeDeleteLast(ctx);
    
    if (ctx.callbackQuery?.message) {
      try {
        await ctx.deleteMessage();
      } catch (_) {}
    }
    
 const sent = await ctx.reply(
  `💰 Ваш баланс\n\n` +
  `Доступно: ${formatRub(user.balance)}\n\n` +
  `Пополните баланс заранее, чтобы быстро покупать новые eSIM и пополнять трафик без повторного ввода платёжных данных.\n\n` +
  `Важно: пополнение баланса не активирует eSIM автоматически. Стоимость тарифа списывается отдельно при покупке или продлении.` +
  (isDev ? '\n\n⚠️ Режим разработки' : ''),
  keyboard.balanceMenu()
);
    
    if (sent?.message_id) {
      setLastMessageId(ctx.from.id, sent.message_id);
    }
  } catch (_) {
    await editOrReply(ctx, 'Ошибка.', keyboard.backToMain());
  }
}

composer.action('back_balance', async (ctx) => {
  await ack(ctx);
  StateManager.clearUserState(ctx.from.id);
  StateManager.clearPageState(ctx.from.id);
  await showBalance(ctx);
});

composer.action('topup_balance', async (ctx) => {
  await ack(ctx);
  const isDev = await SettingsService.isDevMode();
  await editOrReply(ctx, 'Выберите способ оплаты:', keyboard.balanceTopup(isDev));
});

composer.action('balance_pay_sbp', async (ctx) => {
  await ack(ctx);
  const isDev = await SettingsService.isDevMode();
  await askTopupAmount(ctx, isDev ? 'sbp_dev' : 'sbp', isDev);
});

composer.action('balance_pay_crypto', async (ctx) => {
  await ack(ctx);
  const isDev = await SettingsService.isDevMode();
  await askTopupAmount(ctx, 'crypto_pay', isDev);
});

composer.action('balance_crypto_test', async (ctx) => {
  await ack(ctx);
  const isDev = await SettingsService.isDevMode();
  if (!isDev) return;
  await askTopupAmount(ctx, 'crypto_test', true);
});

async function askTopupAmount(ctx, method, isDev = false) {
  const userId = ctx.from.id;
  StateManager.setUserState(userId, { action: 'balance_topup', method, isDev });
  const valid = QUICK_AMOUNTS.filter(a => a <= MAX_TOPUP_AMOUNT);
  let text = `Выберите сумму или введите свою (до ${MAX_TOPUP_AMOUNT.toLocaleString('ru-RU')} ₽):`;
  if (isDev) text += `\n<i>⚠️ Режим разработки</i>`;
  
  // Clean up previous messages
  await safeDeleteLast(ctx);
  
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }
  
  const sent = await ctx.reply(text, keyboard.amountSelection(valid, 'back_balance', isDev));
  if (sent?.message_id) {
    setLastMessageId(userId, sent.message_id);
  }
}

composer.action(/^amount_(\d+)$/, async (ctx) => {
  await ack(ctx);
  const amount = parseInt(ctx.match[1]);
  if (amount > MAX_TOPUP_AMOUNT) {
    await editOrReply(ctx, `Максимум ${MAX_TOPUP_AMOUNT.toLocaleString('ru-RU')} ₽.`, keyboard.balanceMenu());
    return;
  }
  await processBalanceTopup(ctx, amount);
});

composer.action('amount_custom', async (ctx) => {
  await ack(ctx);
  const state = StateManager.getUserState(ctx.from.id);
  StateManager.setUserState(ctx.from.id, { ...state, action: 'balance_topup_custom' });
  
  // Clean up previous messages
  await safeDeleteLast(ctx);
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }
  
  const sent = await ctx.reply(`Введите сумму (от 100 ₽ до ${MAX_TOPUP_AMOUNT.toLocaleString('ru-RU')} ₽):`);
  if (sent?.message_id) {
    setLastMessageId(ctx.from.id, sent.message_id);
  }
});

composer.on('text', async (ctx, next) => {
  const state = StateManager.getUserState(ctx.from.id);
  if (state?.action !== 'balance_topup' && state?.action !== 'balance_topup_custom') return next();
  const amount = parseInt(ctx.message.text.replace(/\s/g, ''));
  if (isNaN(amount) || amount < 100) { 
    await ctx.reply(`Минимум 100 ₽:`); 
    return; 
  }
  if (amount > MAX_TOPUP_AMOUNT) { 
    await ctx.reply(`Максимум ${MAX_TOPUP_AMOUNT.toLocaleString('ru-RU')} ₽.`); 
    return; 
  }
  await processBalanceTopup(ctx, amount);
});

async function processBalanceTopup(ctx, amount) {
  const userId = ctx.from.id;
  const state = StateManager.getUserState(userId);
  const method = state?.method || 'sbp';
  const isDev = state?.isDev || await SettingsService.isDevMode();

  if (method === 'crypto_pay') {
    await handleCryptoPayTopup(ctx, userId, amount, isDev);
  } else if (method === 'sbp_dev') {
    await handleSbpDevTopup(ctx, userId, amount);
  } else if (method === 'crypto_test') {
    StateManager.clearUserState(userId);
    await UserService.addToBalance(userId, amount, `[TEST] Крипто пополнение ${formatRub(amount)}`, 'deposit', 'crypto_pay');
    const user = await UserService.getUser(userId);
    await editOrReply(ctx,
      `✅ Баланс пополнен\n\n+${formatRub(amount)}\nБаланс: <b>${formatRub(user.balance)}</b>\n<i>🔧 тест</i>`,
      keyboard.balanceMenu()
    );
  } else {
    await ctx.reply('⚠️ СБП оплата временно недоступна.', keyboard.balanceMenu());
  }
}

async function handleSbpDevTopup(ctx, userId, amount) {
  StateManager.clearUserState(userId);
  
  // Clean up previous messages
  await safeDeleteLast(ctx);
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }
  
  const sent = await ctx.reply(
    `🏦 <b>СБП - Robokassa [TEST]</b>\n\n` +
    `Сумма: <b>${formatRub(amount)}</b>\n\n` +
    `<i>В продакшне здесь откроется форма оплаты Robokassa.\nВ dev-режиме средства зачисляются автоматически.</i>`,
    {
      parse_mode: 'HTML',
      ...keyboard.makeKeyboard([
        [keyboard.btn('Симулировать СБП', `sbp_dev_topup_${amount}`, { style: 'success', customEmoji: keyboard.EMOJI.DONE })],
        [keyboard.btn('\u200B', 'back_balance', { style: 'default', customEmoji: keyboard.EMOJI.BACKWARD })]
      ])
    }
  );
  
  if (sent?.message_id) {
    setLastMessageId(userId, sent.message_id);
  }
}

composer.action(/^sbp_dev_topup_(\d+)$/, async (ctx) => {
  await ack(ctx);
  const amount = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  await UserService.addToBalance(userId, amount, `[TEST] СБП пополнение ${formatRub(amount)}`, 'deposit', 'sbp');
  StateManager.clearUserState(userId);
  const user = await UserService.getUser(userId);
  await editOrReply(ctx,
    `✅ Баланс пополнен\n\n+${formatRub(amount)}\nБаланс: <b>${formatRub(user.balance)}</b>\n<i>🔧 тест</i>`,
    keyboard.balanceMenu()
  );
});

async function handleCryptoPayTopup(ctx, userId, amount, isDev = false) {
  try {
    await editOrReply(ctx, '⏳ Создаём счёт...');
    const apiToken = process.env.CRYPTO_PAY_API_TOKEN;
    if (!apiToken || apiToken.length < 10) {
      if (isDev) {
        // Clean up previous messages
        await safeDeleteLast(ctx);
        if (ctx.callbackQuery?.message) {
          try {
            await ctx.deleteMessage();
          } catch (_) {}
        }
        
        const sent = await ctx.reply(
          `💳 <b>Crypto Pay</b> \n\nCRYPTO_PAY_API_TOKEN не настроен.\n\nИспользуйте тест-пополнение:`,
          {
            parse_mode: 'HTML',
            ...keyboard.makeKeyboard([
              [keyboard.btn(`Зачислить ${formatRub(amount)} (тест)`, `sbp_dev_topup_${amount}`, { style: 'success', customEmoji: keyboard.EMOJI.DONE })],
              [keyboard.btn('\u200B', 'back_balance', { style: 'default', customEmoji: keyboard.EMOJI.BACKWARD })]
            ])
          }
        );
        if (sent?.message_id) setLastMessageId(userId, sent.message_id);
        return;
      }
      await editOrReply(ctx, '⚠️ Крипто-оплата недоступна. Используйте СБП.', keyboard.balanceTopup(isDev));
      return;
    }

    const externalId = `bal_${userId}_${Date.now()}`;

    let rateDisplay = '';
    try {
      const rate = await CryptoPayService.getExchangeRate('USDT', 'RUB');
      if (rate?.rate) {
        const r = parseFloat(rate.rate);
        rateDisplay = `\n≈ ${(amount / r).toFixed(2)} USDT`;
      }
    } catch (_) {}

    const invoice = await CryptoPayService.createFiatInvoice({
      fiat: 'RUB', amount,
      description: `Пополнение баланса Connecta — ${amount} ₽${isDev ? ' [TEST]' : ''}`,
      payload: JSON.stringify({ type: 'balance_topup', userId, amount, externalId }),
      expires_in: 3600,
    });

    if (!invoice?.bot_invoice_url) throw new Error('No invoice URL');

    let pending = await PendingPayment.findOne({
      $or: [{ cryptoPayInvoiceId: String(invoice.invoice_id) }, { orderId: String(externalId) }]
    });
    if (pending) {
      if (pending.processed) {
        const user = await UserService.getUser(userId);
        await editOrReply(ctx, `✅ Уже зачислено!\n\nБаланс: <b>${formatRub(user.balance)}</b>`, keyboard.balanceMenu());
        return;
      }
      pending.amount = amount;
      await pending.save();
    } else {
      await new PendingPayment({
        cryptoPayInvoiceId: String(invoice.invoice_id),
        orderId: String(externalId), userId, amount, type: 'balance_topup',
        meta: { invoiceId: invoice.invoice_id }
      }).save();
    }

    StateManager.clearUserState(userId);

    const assets = CryptoPayService.getAcceptedAssets(invoice).slice(0, 4).join(', ');

    const keys = [[keyboard.btn('Оплатить в @CryptoBot', null, { url: invoice.bot_invoice_url, style: 'success', customEmoji: keyboard.EMOJI.WALLET })]];
    if (invoice.mini_app_invoice_url) keys.push([keyboard.btn('Mini App', null, { url: invoice.mini_app_invoice_url, style: 'default' })]);
    if (isDev) keys.push([keyboard.btn('Симулировать оплату', `sbp_dev_topup_${amount}`, { style: 'success', customEmoji: keyboard.EMOJI.DONE })]);
    keys.push([keyboard.btn('Проверить', `check_crypto_${invoice.invoice_id}`, { style: 'default', customEmoji: keyboard.EMOJI.AGAIN })]);
    keys.push([keyboard.btn('\u200B', 'back_balance', { style: 'default', customEmoji: keyboard.EMOJI.BACKWARD })]);

    // Clean up previous messages
    await safeDeleteLast(ctx);
    if (ctx.callbackQuery?.message) {
      try {
        await ctx.deleteMessage();
      } catch (_) {}
    }

    const sent = await ctx.reply(
      `💳 <b>Crypto Pay</b>${isDev ? ' <i>(тест)</i>' : ''}\n\n${formatRub(amount)}${rateDisplay}\n\nВалюты: ${assets}\n\n⏱ Счёт действителен 1 час.`,
      { parse_mode: 'HTML', ...keyboard.makeKeyboard(keys) }
    );
    
    if (sent?.message_id) {
      setLastMessageId(userId, sent.message_id);
    }
  } catch (err) {
    console.error('handleCryptoPayTopup error:', err);
    if (err.code === 11000) {
      await editOrReply(ctx, '⏳ Счёт уже создан.', { parse_mode: 'HTML', ...keyboard.makeKeyboard([[keyboard.btn('\u200B', 'back_balance', { style: 'default', customEmoji: keyboard.EMOJI.BACKWARD })]]) });
      return;
    }
    await editOrReply(ctx, '❌ Не удалось создать счёт.', keyboard.paymentFailed());
  }
}

composer.action(/^check_crypto_(\d+)$/, async (ctx) => {
  await ack(ctx);
  const invoiceId = parseInt(ctx.match[1]);
  const userId = ctx.from.id;
  const isDev = await SettingsService.isDevMode();
  try {
    const pending = await PendingPayment.findOne({ cryptoPayInvoiceId: String(invoiceId), userId });
    if (!pending) { await editOrReply(ctx, 'Счёт не найден.', keyboard.balanceMenu()); return; }
    if (pending.processed) {
      const user = await UserService.getUser(userId);
      await editOrReply(ctx, `✅ Зачислено!\n\nБаланс: <b>${formatRub(user.balance)}</b>`, keyboard.balanceMenu());
      return;
    }
    let invoice = null;
    try { invoice = await CryptoPayService.getInvoiceById(invoiceId); } catch (_) {}
    if (invoice && CryptoPayService.isInvoicePaid(invoice)) {
      pending.processed = true; pending.paidAt = new Date();
      pending.paidAsset = invoice.paid_asset || invoice.asset;
      pending.paidAmount = invoice.paid_amount || invoice.amount;
      await pending.save();
      await UserService.addToBalance(userId, pending.amount, `Пополнение ${pending.amount} ₽ (Crypto Pay)`, 'deposit', 'crypto_pay');
      const user = await UserService.getUser(userId);
      await editOrReply(ctx, `✅ Подтверждено!\n\n+${formatRub(pending.amount)}\nБаланс: <b>${formatRub(user.balance)}</b>`, keyboard.balanceMenu());
      return;
    }
    if (invoice?.status === 'expired') {
      pending.processed = true; await pending.save();
      await editOrReply(ctx, `⏰ Счёт истёк. Создайте новый.`, keyboard.balanceMenu());
      return;
    }
    const keys = [
      [keyboard.btn('Обновить', `check_crypto_${invoiceId}`, { style: 'default', customEmoji: keyboard.EMOJI.AGAIN })],
    ];
    if (isDev) keys.push([keyboard.btn('Симулировать (тест)', `sbp_dev_topup_${pending.amount}`, { style: 'success', customEmoji: keyboard.EMOJI.DONE })]);
    keys.push([keyboard.btn('\u200B', 'back_balance', { style: 'default', customEmoji: keyboard.EMOJI.BACKWARD })]);
    await editOrReply(ctx, `🔄 Ещё не оплачен.\n\nЕсли оплатили — подождите 1–2 мин.`, { parse_mode: 'HTML', ...keyboard.makeKeyboard(keys) });
  } catch (_) {
    await editOrReply(ctx, 'Ошибка проверки.', keyboard.balanceMenu());
  }
});

const TX_PER_PAGE = 5;

composer.action('transaction_history', async (ctx) => {
  await ack(ctx);
  StateManager.setPageState(ctx.from.id, { txPage: 0 });
  await showHistory(ctx, 0);
});

composer.action('tx_prev', async (ctx) => {
  await ack(ctx);
  const ps = StateManager.getPageState(ctx.from.id);
  if (ps.txPage > 0) ps.txPage--;
  await showHistory(ctx, ps.txPage);
});

composer.action('tx_next', async (ctx) => {
  await ack(ctx);
  const ps = StateManager.getPageState(ctx.from.id);
  ps.txPage++;
  await showHistory(ctx, ps.txPage);
});

async function showHistory(ctx, page) {
  try {
    const user = await UserService.getUser(ctx.from.id);
    const all = [...user.transactions].reverse();
    if (!all.length) { 
      await editOrReply(ctx, 'История операций\n\nПусто.', keyboard.balanceMenu()); 
      return; 
    }
    const totalPages = Math.ceil(all.length / TX_PER_PAGE);
    const slice = all.slice(page * TX_PER_PAGE, page * TX_PER_PAGE + TX_PER_PAGE);
    let text = `История операций\n\n`
    +
    `Все пополнения и списания по вашему аккаунту.\n\nВсего: ${all.length}`;
    
    const buttons = [];
    slice.forEach(t => {
      const txId = t._id?.toString() || `tx_${Date.now()}`;
      const date = new Date(t.date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
      const sign = t.amount > 0 ? '+' : '−';
      const label = txTypeLabel(t.type, t.amount);
      
      // Determine button style based on transaction type
      let style = 'primary';
      
      // Purchases/spending = red (danger)
      if (t.type === 'purchase' || t.type === 'sim_issuance' || t.type === 'topup') {
        style = 'danger';
      }
      // Deposits/income = green (success)
      else if (t.type === 'deposit' || t.type === 'refund' || t.type === 'referral_bonus' || t.type === 'admin') {
        style = 'success';
      }
      // If amount is negative and not categorized, treat as spending
      else if (t.amount < 0) {
        style = 'danger';
      }
      // If amount is positive and not categorized, treat as income
      else if (t.amount > 0) {
        style = 'success';
      }
      
      buttons.push([keyboard.btn(
        `${sign}${Math.abs(t.amount)} ₽ · ${label} · ${date}`, 
        `tx_detail_${txId}`, 
        { style}
      )]);
    });
    const nav = [];
    if (page > 0) nav.push(keyboard.btn('\u200B', 'tx_prev', { style: 'default', customEmoji: keyboard.EMOJI.BACKWARD }));
    if (totalPages > 1) nav.push(keyboard.btn(`${page + 1}/${totalPages}`, 'noop', { style: 'default' }));
    if (page < totalPages - 1) nav.push(keyboard.btn('\u200B', 'tx_next', { style: 'default', customEmoji: keyboard.EMOJI.FORWARD }));
    if (nav.length) buttons.push(nav);
    buttons.push([keyboard.btn('Назад', 'back_balance', { style: 'default', customEmoji: keyboard.EMOJI.BACKWARD })]);
    
    // Clean up previous messages
    await safeDeleteLast(ctx);
    if (ctx.callbackQuery?.message) {
      try {
        await ctx.deleteMessage();
      } catch (_) {}
    }
    
    const sent = await ctx.reply(text, { parse_mode: 'HTML', ...keyboard.makeKeyboard(buttons) });
    if (sent?.message_id) setLastMessageId(ctx.from.id, sent.message_id);
  } catch (_) {
    await editOrReply(ctx, 'Ошибка.', keyboard.balanceMenu());
  }
}

composer.action(/^tx_detail_(.+)$/, async (ctx) => {
  await ack(ctx);
  const fullTxId = ctx.match[1];
  try {
    const user = await UserService.getUser(ctx.from.id);
    const tx = user.transactions.find(t => t._id?.toString() === fullTxId);
    if (!tx) { await ack(ctx, 'Не найдено'); return; }
    
    const date = new Date(tx.date).toLocaleString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const sign = tx.amount > 0 ? '+' : '−';
    const label = txTypeLabel(tx.type, tx.amount);
    const methodMap = { sbp: 'СБП', crypto_pay: 'Crypto Pay', balance: 'Баланс', referral_bonus: 'Реферал', refund: 'Возврат', deposit: 'Пополнение', admin: 'Администратор' };
    
    // Use emoji for color indication (Telegram doesn't support span styling)
    const colorEmoji = tx.amount > 0 ? '🟢' : '🔴';
    let msg = `<b>Операция</b>\n\n`;
    msg += `${colorEmoji} <b>${sign} ${Math.abs(tx.amount)} ₽</b>\n`;
    msg += `${label}\n${sep()}\nДата: ${date}\n`;
    if (tx.paymentMethod) msg += `Способ: ${methodMap[tx.paymentMethod] || tx.paymentMethod}\n`;
    if (tx.description) msg += `Описание: ${tx.description}\n`;
    if (tx.orderId) msg += `Заказ: <code>${tx.orderId}</code>\n`;
    msg += `${sep()}\nID: <code>${fullTxId.substring(0, 16)}</code>`;
    
    // Build buttons with Telegram native colors based on transaction type
    const btns = [];
    
    // Determine button style for the eSIM button
    let esimButtonStyle = 'primary';
    
    // If this is a purchase transaction (has orderId), add a button to view the eSIM
    if (tx.orderId && (tx.type === 'purchase' || tx.type === 'sim_issuance' || tx.type === 'topup')) {
      // Check if the orderId exists in user's esims
      const esim = user.esims?.find(e => e.orderId === tx.orderId);
      if (esim) {
        // For purchases, use danger (red) to indicate spending
        esimButtonStyle = 'default';
        btns.push([keyboard.btn(
          'Посмотреть eSIM', 
          `esim_${tx.orderId}`, 
          { style: esimButtonStyle, customEmoji: keyboard.EMOJI.SIM_CARD }
        )]);
      } else {
        // If not found in esims, still try to go to it
        esimButtonStyle = 'default';
        btns.push([keyboard.btn(
          'Открыть eSIM', 
          `esim_${tx.orderId}`, 
          { style: esimButtonStyle, customEmoji: keyboard.EMOJI.SIM_NORMAL }
        )]);
      }
    }
    
    // Add copy buttons with Telegram native colors
    if (tx.orderId) {
      btns.push([keyboard.btn('ID заказа', null, { 
        copy_text: { text: tx.orderId }, 
        style: 'default', 
        customEmoji: keyboard.EMOJI.COPY 
      })]);
    }
    btns.push([keyboard.btn('ID операции', null, { 
      copy_text: { text: fullTxId }, 
      style: 'default', 
      customEmoji: keyboard.EMOJI.COPY 
    })]);
    btns.push([keyboard.btn('\u200B', 'back_to_history', { 
      style: 'default', 
      customEmoji: keyboard.EMOJI.BACKWARD 
    })]);
    
    await editOrReply(ctx, msg, { parse_mode: 'HTML', ...keyboard.makeKeyboard(btns) });
  } catch (err) {
    console.error('Transaction detail error:', err);
    await editOrReply(ctx, 'Ошибка при загрузке деталей.', keyboard.balanceMenu());
  }
});

composer.action('back_to_history', async (ctx) => {
  await ack(ctx);
  const ps = StateManager.getPageState(ctx.from.id);
  await showHistory(ctx, ps.txPage || 0);
});

module.exports = composer;