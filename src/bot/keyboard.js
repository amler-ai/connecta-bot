// backend/src/bot/keyboard.js
const { Markup } = require('telegraf');

/**
 * Premium Custom Emoji ID Dictionary
 * Mapped to your provided custom emoji IDs.
 */
const PREMIUM_EMOJI = {
  WIFI: '5323804974927359025',
  SIM_CARD: '5325667371531148496',
  RUBLE: '5325592892503268973',
  FORWARD: '5323581018152673745',
  ANDROID: '5325656088652064895',
  APPLE: '5325658360689761184',
  WALLET: '5325995270809362335',
  COPY: '5325620762546053952',
  CIRCLE: '5325770317602264223',
  PROFILE: '5323380541964199627',
  BACKWARD: '5325846042170663277',
  SIM_NORMAL: '5323800164563990825',
  SIM_NO: '5325825383377969547',
  ERROR: '5325567178534069045',
  RENAME: '5325975879032018480',
  GIFT: '5323469237333829767',
  MESSAGE: '5323768257251946164',
  FORWARD_2: '5325885787798015569',
  WALLET_ADD: '5325605751635350537',
  TARIFF_ADD: '5325920508313639429',
  AGAIN: '5326011054814173492',
  INFO: '5323683015036018348',
  FIAT_PAYMENT: '5325762341847998724',
  SETTINGS: '5325784439454734635',
  DONE: '5325840162360433222',
  CARD: '5325929325881496218',
  INVITE: '5325974272714251869',
  SCAN: '5325642782843376684'
};

/**
 * Standard button helper function constructing button payload objects
 * conforming to Bot API 9.4 specifications.
 */
function btn(text, action, options = {}) {
  const button = { text };
  
  if (options.url) {
    button.url = options.url;
  } else if (options.copy_text) {
    button.copy_text = options.copy_text;
  } else if (options.switch_inline_query_current_chat !== undefined) {
    button.switch_inline_query_current_chat = options.switch_inline_query_current_chat;
  } else {
    button.callback_data = action;
  }
  
  // Custom design specs (Bot API 9.4+)
  if (options.style) button.style = options.style; // 'primary' | 'success' | 'danger' | 'default'
  if (options.customEmoji) button.icon_custom_emoji_id = options.customEmoji;
  
  return button;
}

/**
 * Helper to package the raw rows into a standard reply_markup layout structure.
 */
function makeKeyboard(rows) {
  return {
    reply_markup: {
      inline_keyboard: rows
    }
  };
}

class KeyboardManager {
  constructor() {
    this.EMOJI = PREMIUM_EMOJI;
    this.btn = btn;
    this.makeKeyboard = makeKeyboard;
  }

  welcomeNewUser() {
    return makeKeyboard([
      [btn('Выбрать тариф', 'new_esim', { style: 'primary', customEmoji: PREMIUM_EMOJI.TARIFF_ADD })],
      [btn('Пригласить друга · +1000 ₽', 'referral', { style: 'success', customEmoji: PREMIUM_EMOJI.GIFT })],
      [btn('Поддержка', 'support', { style: 'default', customEmoji: PREMIUM_EMOJI.MESSAGE })]
    ]);
  }

  mainMenu() {
    return makeKeyboard([
      [btn('Новый eSIM', 'new_esim', { style: 'primary', customEmoji: PREMIUM_EMOJI.TARIFF_ADD })],
      [
        btn('Мои eSIM', 'my_esims', { style: 'default', customEmoji: PREMIUM_EMOJI.SETTINGS }),
        btn('Баланс', 'balance', { style: 'success', customEmoji: PREMIUM_EMOJI.WALLET })
      ],
      [btn('Пригласить друга · +1000 ₽', 'referral', { style: 'default', customEmoji: PREMIUM_EMOJI.GIFT })]
    ]);
  }

  tariffSelection(products, issuanceFee = 0, isDev = false) {
    if (!products || products.length === 0) {
      return makeKeyboard([
        [btn('— Тарифы временно недоступны —', 'noop', { style: 'default', customEmoji: PREMIUM_EMOJI.ERROR })],
        [btn('\u200B', 'back_main', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]
      ]);
    }

    const sorted = [...products].sort((a, b) =>
      (parseInt(a.dataLimit) || 0) - (parseInt(b.dataLimit) || 0)
    );

    // Use priceRub directly (already real price in dev mode)
    const buttons = sorted.map(p => {
      const price = p.priceRub || Math.round(p.retailPrice || 0);
      const totalPrice = price + (issuanceFee || 0);
      const isTest = p.isTestMode || p.productTitle?.includes('[TEST]');
      const label = `${isTest ? '[TEST] ' : ''}${p.dataLimit} ГБ - ${totalPrice} ₽${isDev ? '' : ''}`;
      
      return [btn(label, `tariff_${p.productId}`, { style: 'primary' })];
    });

    buttons.push([btn('\u200B', 'back_main', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]);
    return makeKeyboard(buttons);
  }

  orderConfirmation(isDev = false) {
    const rows = [
      [btn('Оплатить с баланса', 'pay_confirm', { style: 'success' })],
      [
        btn('СБП', 'pay_sbp', { style: 'default', customEmoji: PREMIUM_EMOJI.FIAT_PAYMENT }),
        btn('Крипто', 'pay_crypto', { style: 'default', customEmoji: PREMIUM_EMOJI.WALLET })
      ],
      [btn('\u200B', 'back_tariffs', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]
    ];
    return makeKeyboard(rows);
  }

  paymentMethods(isDev = false) {
    const rows = [
      [btn('СБП', 'pay_sbp', { style: 'primary', customEmoji: PREMIUM_EMOJI.CARD })],
      [btn('Криптовалюта', 'pay_crypto', { style: 'primary', customEmoji: PREMIUM_EMOJI.FIAT_PAYMENT })],
      [btn('\u200B', 'back_tariffs', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]
    ];
    return makeKeyboard(rows);
  }

  amountSelection(amounts, backAction, isDev = false) {
    const rows = [];
    for (let i = 0; i < amounts.length; i += 2) {
      const row = [btn(`${amounts[i]} ₽`, `amount_${amounts[i]}`, { style: 'default', customEmoji: PREMIUM_EMOJI.RUBLE })];
      if (amounts[i + 1]) {
        row.push(btn(`${amounts[i + 1]} ₽`, `amount_${amounts[i + 1]}`, { style: 'default', customEmoji: PREMIUM_EMOJI.RUBLE }));
      }
      rows.push(row);
    }
    
    rows.push([btn('Своя сумма', 'amount_custom', { style: 'primary', customEmoji: PREMIUM_EMOJI.RENAME })]);
    
    if (isDev) {
      rows.push([btn('Тест-оплата (СБП)', 'sbp_dev_topup_100', { style: 'success', customEmoji: PREMIUM_EMOJI.DONE })]);
    }
    
    rows.push([btn('\u200B', backAction || 'back_balance', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]);
    return makeKeyboard(rows);
  }

  paymentFailed() {
    return makeKeyboard([
      [btn('Повторить', 'retry_payment', { style: 'success', customEmoji: PREMIUM_EMOJI.AGAIN })],
      [btn('Другой способ оплаты', 'other_payment', { style: 'primary', customEmoji: PREMIUM_EMOJI.CARD })],
      [btn('Поддержка', 'support', { style: 'danger', customEmoji: PREMIUM_EMOJI.MESSAGE })]
    ]);
  }

  qrInstructions() {
    return makeKeyboard([
      [
        btn('Инструкция iOS', 'ios_instructions', { style: 'primary', customEmoji: PREMIUM_EMOJI.APPLE }),
        btn('Android', 'android_instructions', { style: 'primary', customEmoji: PREMIUM_EMOJI.ANDROID })
      ],
      [btn('Мои eSIM', 'my_esims', { style: 'default', customEmoji: PREMIUM_EMOJI.SETTINGS })],
      [btn('Поддержка', 'support', { style: 'default', customEmoji: PREMIUM_EMOJI.MESSAGE })]
    ]);
  }

  topupSuccess() {
    return makeKeyboard([
      [btn('Мои eSIM', 'my_esims', { style: 'success', customEmoji: PREMIUM_EMOJI.SETTINGS })],
      [btn('Главное меню', 'back_main', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]
    ]);
  }

  instructionBack() {
    return makeKeyboard([
      [btn('\u200B', 'back_after_instruction', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]
    ]);
  }

  esimManagement(esims, page = 0, perPage = 5) {
    if (!esims || esims.length === 0) {
      return makeKeyboard([
        [btn('Оформить первый eSIM', 'new_esim', { style: 'success', customEmoji: this.EMOJI.TARIFF_ADD })],
        [btn('Назад', 'back_main', { style: 'default', customEmoji: this.EMOJI.BACKWARD })]
      ]);
    }

    const totalPages = Math.ceil(esims.length / perPage);
    const slice = esims.slice(page * perPage, page * perPage + perPage);

    const buttons = slice.map(e => {
      const remaining = e.totalMb
        ? ((e.totalMb - (e.usedMb || 0)) / 1024).toFixed(1)
        : '—';
      const daysLeft = e.expirationDate
        ? Math.ceil((new Date(e.expirationDate) - Date.now()) / 86400000)
        : null;
      const daysStr = daysLeft !== null && daysLeft > 0 ? `${daysLeft} дн` : '—';
      const statusText = e.status === 'active' ? 'активен' : 'неактивен';
      const isTest = e.isTestMode || e.name?.includes('[TEST]');
      
      const label = `${isTest ? '' : ''}${e.name || 'eSIM'} | ${statusText} | ${remaining} ГБ | ${daysStr}`;
      return [btn(label, `esim_${e.orderId}`, { style: 'default', customEmoji: this.EMOJI.SIM_NORMAL })];
    });

    const navRow = [];
    if (page > 0) navRow.push(btn('\u200B', 'esims_prev', { style: 'default', customEmoji: this.EMOJI.BACKWARD }));
    if (totalPages > 1) navRow.push(btn(`${page + 1}/${totalPages}`, 'noop', { style: 'default' }));
    if (page < totalPages - 1) navRow.push(btn('\u200B', 'esims_next', { style: 'default', customEmoji: this.EMOJI.FORWARD }));
    if (navRow.length > 0) buttons.push(navRow);

    buttons.push([
      btn('Новый eSIM', 'new_esim', { style: 'success', customEmoji: this.EMOJI.TARIFF_ADD }),
      btn('Назад', 'back_main', { style: 'default', customEmoji: this.EMOJI.BACKWARD })
    ]);
    return makeKeyboard(buttons);
  }

  esimDetailActions(orderId) {
    return makeKeyboard([
      [btn('Пополнить трафик', `topup_esim_${orderId}`, { style: 'success', customEmoji: PREMIUM_EMOJI.WALLET_ADD })],
      [
        btn('Переименовать', `rename_${orderId}`, { style: 'default', customEmoji: PREMIUM_EMOJI.RENAME }),
        btn('Поддержка', 'support', { style: 'default', customEmoji: PREMIUM_EMOJI.MESSAGE })
      ],
      [btn('\u200B', 'back_esims', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]
    ]);
  }

  esimDetailActionsWithInstall(orderId, lpaCode) {
    const encodedLpa = encodeURIComponent(lpaCode);
    const iosUrl = `https://esimsetup.apple.com/esim_qrcode_provisioning?carddata=${encodedLpa}`;
    const androidUrl = `https://esimsetup.android.com/esim_qrcode_provisioning?carddata=${encodedLpa}`;

    return makeKeyboard([
      [
        btn('Установить на iOS', null, { url: iosUrl, style: 'primary', customEmoji: PREMIUM_EMOJI.APPLE }),
        btn('Android', null, { url: androidUrl, style: 'primary', customEmoji: PREMIUM_EMOJI.ANDROID })
      ],
      [btn('Скопировать LPA-код', null, { copy_text: { text: lpaCode }, style: 'default', customEmoji: PREMIUM_EMOJI.COPY })],
      [btn('Пополнить трафик', `topup_esim_${orderId}`, { style: 'success', customEmoji: PREMIUM_EMOJI.WALLET_ADD })],
      [
        btn('Инструкция iOS', 'ios_instructions', { style: 'default', customEmoji: PREMIUM_EMOJI.APPLE }),
        btn('Android', 'android_instructions', { style: 'default', customEmoji: PREMIUM_EMOJI.ANDROID })
      ],
      [
        btn('Переименовать', `rename_${orderId}`, { style: 'default', customEmoji: PREMIUM_EMOJI.RENAME }),
        btn('Поддержка', 'support', { style: 'default', customEmoji: PREMIUM_EMOJI.MESSAGE })
      ],
      [btn('\u200B', 'back_esims', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]
    ]);
  }

  topupTariffs(products, orderId, isDev = false) {
    if (!products || products.length === 0) {
      return makeKeyboard([
        [btn('— Пакеты недоступны —', 'noop', { style: 'default', customEmoji: PREMIUM_EMOJI.ERROR })],
        [btn('\u200B', `esim_${orderId}`, { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]
      ]);
    }

    const sorted = [...products].sort((a, b) =>
      (parseInt(a.dataLimit) || 0) - (parseInt(b.dataLimit) || 0)
    );

    const buttons = sorted.map(p => {
      const price = p.priceRub || Math.round(p.retailPrice || 0);
      const isTest = p.isTestMode || p.productTitle?.includes('[TEST]');
      const label = `${isTest ? '🧪 ' : ''}${p.dataLimit} ГБ  ·  ${price} ₽${isDev ? ' (тест)' : ''}`;
      
      return [btn(label, `topup_select_${p.productId}`, { style: 'primary', customEmoji: PREMIUM_EMOJI.WIFI })];
    });

    buttons.push([btn('\u200B', `esim_${orderId}`, { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]);
    return makeKeyboard(buttons);
  }

  renameCancel() {
    return makeKeyboard([
      [btn('Отмена', 'cancel_rename', { style: 'danger', customEmoji: PREMIUM_EMOJI.ERROR })]
    ]);
  }

  balanceMenu() {
    return makeKeyboard([
      [
        btn('Пополнить баланс', 'topup_balance', { style: 'success', customEmoji: PREMIUM_EMOJI.WALLET_ADD }),
        btn('История операций', 'transaction_history', { style: 'default' })
      ],
      [btn('\u200B', 'back_main', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]
    ]);
  }

  balanceTopup(isDev = false) {
    const rows = [
      [btn('СБП', 'balance_pay_sbp', { style: 'primary', customEmoji: PREMIUM_EMOJI.CARD })],
      [btn('Криптовалюта', 'balance_pay_crypto', { style: 'primary', customEmoji: PREMIUM_EMOJI.FIAT_PAYMENT })],
      [btn('\u200B', 'back_balance', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]
    ];
    return makeKeyboard(rows);
  }

  transactionHistory(page, totalPages) {
    const nav = [];
    if (page > 0) nav.push(btn('←', 'tx_prev', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD }));
    if (totalPages > 1) nav.push(btn(`${page + 1}/${totalPages}`, 'noop', { style: 'default' }));
    if (page < totalPages - 1) nav.push(btn('→', 'tx_next', { style: 'default', customEmoji: PREMIUM_EMOJI.FORWARD }));

    const rows = [];
    if (nav.length > 0) rows.push(nav);
    rows.push([btn('Баланс', 'back_balance', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]);
    return makeKeyboard(rows);
  }

  referralKeyboard(link, shareUrl) {
    return makeKeyboard([
      [btn('Скопировать ссылку', null, { copy_text: { text: link }, style: 'success', customEmoji: PREMIUM_EMOJI.COPY })],
      [btn('Поделиться', null, { url: shareUrl, style: 'primary', customEmoji: PREMIUM_EMOJI.FORWARD_2 })],
      [btn('\u200B', 'back_main', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]
    ]);
  }

  lpaInstallButtons(lpaCode) {
    const encodedLpa = encodeURIComponent(lpaCode);
    const iosUrl = `https://esimsetup.apple.com/esim_qrcode_provisioning?carddata=${encodedLpa}`;
    const androidUrl = `https://esimsetup.android.com/esim_qrcode_provisioning?carddata=${encodedLpa}`;

    return makeKeyboard([
      [
        btn('Установить на iOS', null, { url: iosUrl, style: 'primary', customEmoji: PREMIUM_EMOJI.APPLE }),
        btn('Android', null, { url: androidUrl, style: 'primary', customEmoji: PREMIUM_EMOJI.ANDROID })
      ],
      [btn('Скопировать LPA-код', null, { copy_text: { text: lpaCode }, style: 'default', customEmoji: PREMIUM_EMOJI.COPY })],
      [
        btn('Инструкция iOS', 'ios_instructions', { style: 'default', customEmoji: PREMIUM_EMOJI.APPLE }),
        btn('Android', 'android_instructions', { style: 'default', customEmoji: PREMIUM_EMOJI.ANDROID })
      ],
      [
        btn('Мои eSIM', 'my_esims', { style: 'default', customEmoji: PREMIUM_EMOJI.SIM_CARD }),
        btn('Поддержка', 'support', { style: 'default', customEmoji: PREMIUM_EMOJI.MESSAGE })
      ]
    ]);
  }

  supportKeyboard() {
    return makeKeyboard([
      [btn('Главное меню', 'back_main', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]
    ]);
  }

  technicalError() {
    return makeKeyboard([
      [btn('Главное меню', 'back_main', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })],
      [btn('Поддержка', 'support', { style: 'danger', customEmoji: PREMIUM_EMOJI.ERROR })]
    ]);
  }

  backToMain() {
    return makeKeyboard([
      [btn('Главное меню', 'back_main', { style: 'default', customEmoji: PREMIUM_EMOJI.BACKWARD })]
    ]);
  }

  inlineProductCard(product, price, botUsername) {
    const countriesStr = (product.countryList || ['Global']).join(', ');
    const dataLimit = product.dataLimit || '0';
    const isTest = product.isTestMode || product.productTitle?.includes('[TEST]');

    return {
      type: 'article',
      id: product.productId,
      title: `${isTest ? '🧪 ' : ''}${dataLimit} ГБ — ${price} ₽`,
      description: countriesStr,
      input_message_content: {
        message_text:
          `${isTest ? '🧪 [TEST MODE] ' : ''}<b>${dataLimit} ГБ  ·  ${price} ₽</b>\n\n` +
          `Страны: ${countriesStr}\n` +
          `Провайдер: ${product.providerName || 'Connecta'}\n\n` +
          `Нажмите кнопку ниже, чтобы оформить.` +
          (isTest ? '\n\n⚠️ Тестовый режим' : ''),
        parse_mode: 'HTML'
      },
      reply_markup: {
        inline_keyboard: [
          [btn(`Оформить ${dataLimit} ГБ за ${price} ₽`, null, { url: `https://t.me/${botUsername}?start=product_${product.productId}`, style: 'primary', customEmoji: PREMIUM_EMOJI.TARIFF_ADD })],
          [btn('Поделиться', null, { switch_inline_query_current_chat: `${isTest ? '🧪 ' : ''}${dataLimit} ГБ eSIM — ${price} ₽\nСтраны: ${countriesStr}\nhttps://t.me/${botUsername}?start=product_${product.productId}`, style: 'default', customEmoji: PREMIUM_EMOJI.FORWARD_2 })]
        ]
      }
    };
  }
}

console.log('✅ Keyboard manager loaded (Premium Emoji Configuration)');
module.exports = new KeyboardManager();