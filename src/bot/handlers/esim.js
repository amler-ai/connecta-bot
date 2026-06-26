// backend/src/bot/handlers/esim.js
const { Composer } = require('telegraf');
const UserService       = require('../services/user');
const MobiMatterService = require('../services/mobimatter');
const keyboard          = require('../keyboard');
const { StateManager }  = require('../state');
const UpsellService     = require('../../services/upsell');
const SettingsService   = require('../../services/settings');
const {
  editOrReply, ack, formatRub, formatGb, formatDays, sep,
  safeDeleteLast, setLastMessageId, clearUserMessages
} = require('../helpers');
const path = require('path');
const fs = require('fs');

const composer = new Composer();
const PER_PAGE = 5;

/**
 * Apply dev mode price - returns REAL prices in dev mode
 * (no 1% reduction, uses actual RUB prices)
 */
function applyDevPrice(price, isDev) {
  if (!isDev) return price;
  // Return real price - no reduction in dev mode
  return price;
}

// ─────────────────────────────────────────────────────────────
// MY eSIMs — list
// ─────────────────────────────────────────────────────────────
composer.action('my_esims', async (ctx) => {
  await ack(ctx);
  StateManager.setPageState(ctx.from.id, { esimPage: 0 });
  await showEsims(ctx);
});

composer.action('esims_prev', async (ctx) => {
  await ack(ctx);
  const ps = StateManager.getPageState(ctx.from.id);
  if (ps.esimPage > 0) ps.esimPage--;
  await showEsims(ctx);
});

composer.action('esims_next', async (ctx) => {
  await ack(ctx);
  const ps = StateManager.getPageState(ctx.from.id);
  ps.esimPage = (ps.esimPage || 0) + 1;
  await showEsims(ctx);
});

async function showEsims(ctx) {
  try {
    const user = await UserService.getUser(ctx.from.id);
    const userId = ctx.from.id;

    // Clean up previous messages
    await safeDeleteLast(ctx);
    if (ctx.callbackQuery?.message) {
      try {
        await ctx.deleteMessage();
      } catch (_) {}
    }

    if (!user.esims || user.esims.length === 0) {
      const sent = await ctx.reply(
        `Управление eSIM\n\nУ вас ещё нет eSIM. Оформите первый тариф — подключение занимает 2 минуты.`,
        keyboard.esimManagement([], 0)
      );
      if (sent?.message_id) setLastMessageId(userId, sent.message_id);
      return;
    }

    // Update usage for all esims
    for (const esim of user.esims) {
      try {
        const usage = await MobiMatterService.getUsage(esim.orderId);
        if (usage?.packages?.length) {
          const pkg = usage.packages[0];
          await UserService.updateEsim(user.userId, esim.orderId, {
            usedMb:         pkg.usedMb          || 0,
            totalMb:        pkg.totalAllowanceMb || 0,
            expirationDate: pkg.expirationDate   || null,
            lastChecked:    new Date()
          });
        }
      } catch (_) {}
    }

    const refreshed = await UserService.getUser(ctx.from.id);
    const page = StateManager.getPageState(ctx.from.id).esimPage || 0;
    const active = refreshed.esims.filter(e => e.status === 'active').length;
    const total  = refreshed.esims.length;

    // Build the caption with the new format
    const caption = 
      `<b>📱 Управление eSIM</b>\n\n` +
      `Нажмите на нужную eSIM, чтобы проверить остаток трафика, пополнить пакет, изменить название или отключить.\n\n` +
      `${active} из ${total} активн${active === 1 ? 'а' : 'ы'}`;

    // Path to the manage image
    const imagePath = path.join(__dirname, '../../../static/images/manage.png');
    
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
            ...keyboard.esimManagement(refreshed.esims, page, PER_PAGE)
          }
        );
      } catch (err) {
        console.warn('Could not send manage photo, falling back to text:', err.message);
        sentMessage = await ctx.reply(caption, { 
          parse_mode: 'HTML', 
          ...keyboard.esimManagement(refreshed.esims, page, PER_PAGE) 
        });
      }
    } else {
      // Fallback to text if image doesn't exist
      sentMessage = await ctx.reply(caption, { 
        parse_mode: 'HTML', 
        ...keyboard.esimManagement(refreshed.esims, page, PER_PAGE) 
      });
    }

    if (sentMessage?.message_id) {
      setLastMessageId(userId, sentMessage.message_id);
    }
  } catch (err) {
    console.error('showEsims error:', err);
    await editOrReply(ctx, 'Ошибка при загрузке eSIM.', keyboard.backToMain());
  }
}

composer.action('back_esims', async (ctx) => {
  await ack(ctx);
  await showEsims(ctx);
});

// ─────────────────────────────────────────────────────────────
// eSIM DETAIL
// ─────────────────────────────────────────────────────────────
composer.action(/^esim_(.+)$/, async (ctx) => {
  await ack(ctx);
  const orderId = ctx.match[1];
  StateManager.setUserState(ctx.from.id, { currentEsim: orderId });
  await showEsimDetail(ctx, ctx.from.id, orderId);
});

async function showEsimDetail(ctx, userId, orderId) {
  try {
    // Clean up previous messages
    await safeDeleteLast(ctx);
    if (ctx.callbackQuery?.message) {
      try {
        await ctx.deleteMessage();
      } catch (_) {}
    }

    let usage = null;
    try { usage = await MobiMatterService.getUsage(orderId); } catch (_) {}

    const user = await UserService.getUser(userId);
    const esim = user.esims.find(e => e.orderId === orderId);

    if (!esim) {
      const sent = await ctx.reply('eSIM не найден.', keyboard.backToMain());
      if (sent?.message_id) setLastMessageId(userId, sent.message_id);
      return;
    }

    let gbRemaining = 0, daysLeft = null, totalGb = 0;

    if (usage?.packages?.length) {
      const pkg = usage.packages[0];
      const used = pkg.usedMb || 0;
      const total = pkg.totalAllowanceMb || 0;
      gbRemaining = (total - used) / 1024;
      totalGb = total / 1024;
      daysLeft = pkg.expirationDate
        ? Math.ceil((new Date(pkg.expirationDate) - Date.now()) / 86400000)
        : null;
      await UserService.updateEsim(userId, orderId, {
        usedMb: used, totalMb: total,
        expirationDate: pkg.expirationDate || null, lastChecked: new Date()
      });
    } else {
      gbRemaining = (esim.totalMb - (esim.usedMb || 0)) / 1024;
      totalGb = esim.totalMb / 1024;
      daysLeft = esim.expirationDate
        ? Math.ceil((new Date(esim.expirationDate) - Date.now()) / 86400000)
        : null;
    }

    const statusLine = esim.status === 'active' ? 'Активна' : 'Отключена';
    const usedGb = totalGb - gbRemaining;
    const pct = totalGb > 0 ? Math.min(100, Math.round((usedGb / totalGb) * 100)) : 0;
    const barFill = Math.round(pct / 10);
    const bar = '█'.repeat(barFill) + '░'.repeat(10 - barFill);

    let msg = `<b>${esim.name || 'eSIM'}</b>  ·  ${statusLine}\n\n`;
    msg += `${bar}  ${pct}%\n\n`;
    msg += `${gbRemaining.toFixed(1)} ГБ осталось из ${totalGb.toFixed(1)} ГБ\n`;
    msg += `Срок действия: ${formatDays(daysLeft)}\n\n`;
    msg += `Пополните трафик, чтобы продолжить пользоваться интернетом без ограничений.\n`;

    if (esim.issuanceFee) {
      msg += `\n💳 Плата за выпуск: ${formatRub(esim.issuanceFee)} (оплачена)\n`;
    }

    let lpaValue = esim.lpa;
    if (!lpaValue) {
      try {
        const orderDetails = await MobiMatterService.getOrder(orderId);
        const lineItem = orderDetails?.orderLineItem;
        const lpaDetail = lineItem?.lineItemDetails?.find(d => d.name === 'LOCAL_PROFILE_ASSISTANT');
        if (lpaDetail?.value) {
          lpaValue = lpaDetail.value;
          await UserService.updateEsim(userId, orderId, { lpa: lpaValue });
        }
      } catch (_) {}
    }

    if (lpaValue) {
      StateManager.setUserState(ctx.from.id, {
        ...StateManager.getUserState(ctx.from.id),
        currentLpa: lpaValue, currentEsim: orderId
      });
    }

    const replyMarkup = lpaValue
      ? keyboard.esimDetailActionsWithInstall(orderId, lpaValue)
      : keyboard.esimDetailActions(orderId);

    const sent = await ctx.reply(msg, { parse_mode: 'HTML', ...replyMarkup });
    if (sent?.message_id) setLastMessageId(userId, sent.message_id);
  } catch (err) {
    console.error('showEsimDetail error:', err);
    await editOrReply(ctx, 'Ошибка при загрузке eSIM.', keyboard.backToMain());
  }
}

composer.action('back_esim_detail', async (ctx) => {
  await ack(ctx);
  const state = StateManager.getUserState(ctx.from.id);
  if (state?.currentEsim) {
    await showEsimDetail(ctx, ctx.from.id, state.currentEsim);
  } else {
    await showEsims(ctx);
  }
});

// ─────────────────────────────────────────────────────────────
// TOPUP TRAFFIC
// ─────────────────────────────────────────────────────────────
composer.action(/^topup_esim_(.+)$/, async (ctx) => {
  await ack(ctx);
  const orderId = ctx.match[1];
  StateManager.setUserState(ctx.from.id, {
    ...StateManager.getUserState(ctx.from.id),
    topupOrderId: orderId,
    isAddon: true
  });
  await showTopupTariffs(ctx, orderId);
});

async function showTopupTariffs(ctx, orderId) {
  try {
    const userId = ctx.from.id;
    const isDev = await SettingsService.isDevMode();
    const user = await UserService.getUser(userId);
    const esim = user.esims.find(e => e.orderId === orderId);

    if (!esim) {
      await editOrReply(ctx, 'eSIM не найден.', keyboard.backToMain());
      return;
    }

    const allProducts = await MobiMatterService.getBotProducts();
    const addonProducts = await getTopupProductsForEsim(esim, allProducts, isDev);

    if (!addonProducts || addonProducts.length === 0) {
      await editOrReply(ctx,
        `<b>Пополнить трафик</b>\n\n` +
        `Для eSIM «${esim.name || 'eSIM'}» нет доступных пакетов пополнения.\n\n` +
        `Пополнения должны использовать тот же продукт и провайдера, что и исходный eSIM.` +
        `Обратитесь в поддержку, если считаете что это ошибка.</i>`,
        keyboard.esimDetailActions(orderId)
      );
      return;
    }

    const esimName = esim.name || 'eSIM';

    let text = `💰 Пополнение трафика\n`;
    text += `eSIM: «${esimName}»\n\n`;
    text += `Выберите пакет трафика для вашей eSIM.\n`;
    text += `Пополнение доступно без повторной активации — вы оплачиваете только новый пакет.\n\n`;
    text += `⚡ Трафик будет доступен сразу после подтверждения оплаты.\n\n`;
    if (isDev) text += `⚠️ Режим разработки\n\n`;
    text += `Выберите объём:`;

    // Clean up previous messages
    await safeDeleteLast(ctx);
    if (ctx.callbackQuery?.message) {
      try {
        await ctx.deleteMessage();
      } catch (_) {}
    }

    const sent = await ctx.reply(text, keyboard.topupTariffs(addonProducts, orderId, isDev));
    if (sent?.message_id) setLastMessageId(userId, sent.message_id);
  } catch (err) {
    console.error('showTopupTariffs error:', err);
    await editOrReply(ctx, 'Ошибка при загрузке тарифов.', keyboard.backToMain());
  }
}

async function getTopupProductsForEsim(esim, allProducts, isDev) {
  const esimProductId = esim.productId || '';
  const rate = parseInt(process.env.EXCHANGE_RATE) || 92;

  const withPrice = allProducts.map(p => ({
    ...p,
    computedPrice: applyDevPrice(Math.round(p.retailPrice * rate), isDev)
  }));

  const addonAll = withPrice.filter(p => {
    const cat = (p.productCategory || '').toLowerCase();
    return cat.includes('addon') || cat.includes('topup');
  });

  const esimProviderName = esim.providerName || '';

  if (esimProviderName) {
    const byProvider = addonAll.filter(p =>
      (p.providerName || '').toLowerCase() === esimProviderName.toLowerCase()
    );
    if (byProvider.length > 0) return byProvider;
  }

  if (esimProductId) {
    const prefix = esimProductId.replace(/_\d+gb$/, '').replace(/_realtime$/, '');
    const byPrefix = addonAll.filter(p =>
      p.productId.startsWith(prefix)
    );
    if (byPrefix.length > 0) return byPrefix;
  }

  if (isDev) {
    const devAddons = addonAll.filter(p => p.productId.startsWith('dev_'));
    if (devAddons.length > 0) return devAddons;
  }

  return addonAll;
}

composer.action(/^topup_select_(.+)$/, async (ctx) => {
  await ack(ctx, '⏳ Обработка...');
  const productId = ctx.match[1];
  const userId    = ctx.from.id;
  const state     = StateManager.getUserState(userId);

  if (!state?.topupOrderId) {
    await editOrReply(ctx, 'Сессия истекла. Начните заново.', keyboard.backToMain());
    return;
  }

  await processTopup(ctx, userId, productId, state.topupOrderId);
});

async function processTopup(ctx, userId, productId, orderId) {
  try {
    const isDev = await SettingsService.isDevMode();
    const product = await MobiMatterService.getProduct(productId);
    if (!product) {
      await editOrReply(ctx, 'Тариф не найден.', keyboard.backToMain());
      return;
    }

    const rate      = parseInt(process.env.EXCHANGE_RATE) || 92;
    const dataLimit = product.productDetails?.find(d => d.name === 'PLAN_DATA_LIMIT')?.value || '0';
    const rawPrice  = Math.round(product.retailPrice * rate);
    const priceRub  = applyDevPrice(rawPrice, isDev);
    const user      = await UserService.getUser(userId);

    if (user.balance < priceRub) {
      const deficit = priceRub - user.balance;
      StateManager.setUserState(userId, {
        ...StateManager.getUserState(userId),
        pendingTopupProductId: productId, priceRub, dataLimit, isAddon: true, isDev
      });
      await editOrReply(ctx,
        `<b>${dataLimit} ГБ</b>  ·  ${formatRub(priceRub)}${isDev ? ' <i>(тест)</i>' : ''}\n\n` +
        `Баланс: ${formatRub(user.balance)}\n` +
        `Недостаточно: ${formatRub(deficit)}\n\n` +
        `💡 Плата за выпуск не взимается при пополнении.`,
        keyboard.paymentMethods(isDev)
      );
      return;
    }

    await editOrReply(ctx, '⏳ Пополняем трафик...');

    const orderResult = await MobiMatterService.createOrder(productId, 'esim_addon', orderId);
    if (!orderResult?.orderId) throw new Error('Failed to create topup order');

    await UserService.deductBalance(
      userId, priceRub,
      `Пополнение ${dataLimit} ГБ (без платы за выпуск)`,
      orderResult.orderId, 'balance'
    );

    const completed = await MobiMatterService.completeOrder(orderResult.orderId);
    if (!completed || completed.orderState !== 'Completed') {
      await UserService.addToBalance(userId, priceRub, 'Возврат: ошибка пополнения', 'refund');
      throw new Error('Topup completion failed');
    }

    const env = await SettingsService.getCurrentEnv();
    const userAfter = await UserService.getUser(userId);
    const esim = userAfter.esims.find(e => e.orderId === orderId);
    const expiresAt = new Date(Date.now() + 30 * 86400000);

    const { Order } = (() => { try { return { Order: require('../../models/Order') }; } catch (_) { return {}; } })();
    if (Order) {
      try {
        await new Order({
          orderId: orderResult.orderId, userId, productId, env,
          productTitle: `${isDev ? '[TEST] ' : ''}Пополнение ${dataLimit} ГБ`,
          dataAllowance: `${dataLimit} ГБ`, amount: priceRub, currency: 'RUB',
          status: 'completed', paymentMethod: 'balance', paymentStatus: 'completed',
          completedAt: new Date(), expiresAt, isTopup: true, parentOrderId: orderId,
          metadata: { tariffPrice: priceRub, isAddon: true, noIssuanceFee: true }
        }).save();
      } catch (_) {}
    }

    await UserService.updateEsim(userId, orderId, {
      totalMb: (esim?.totalMb || 0) + parseInt(dataLimit) * 1024,
      lastChecked: new Date()
    });

    await UpsellService.resetEsimUpsell(userId, orderId);

    let remaining = dataLimit;
    let daysLeft = null;
    try {
      const usage = await MobiMatterService.getUsage(orderId);
      if (usage?.packages?.length) {
        const totalRemaining = usage.packages.reduce((sum, pkg) => {
          return sum + ((pkg.totalAllowanceMb || 0) - (pkg.usedMb || 0));
        }, 0);
        remaining = (totalRemaining / 1024).toFixed(1);
        const nearest = usage.packages
          .filter(pkg => pkg.expirationDate)
          .sort((a, b) => new Date(a.expirationDate) - new Date(b.expirationDate))[0];
        if (nearest?.expirationDate) {
          daysLeft = Math.ceil((new Date(nearest.expirationDate) - Date.now()) / 86400000);
        }
        await UserService.updateEsim(userId, orderId, {
          usedMb: usage.packages[0]?.usedMb || 0,
          totalMb: usage.packages.reduce((s, p) => s + (p.totalAllowanceMb || 0), 0),
          expirationDate: nearest?.expirationDate || null,
          lastChecked: new Date()
        });
      }
    } catch (_) {}

    const updatedUser = await UserService.getUser(userId);
    const updatedEsim = updatedUser.esims.find(e => e.orderId === orderId);

    let successMsg =
      `✅ Трафик пополнен!\n\n` +
      `eSIM «${updatedEsim?.name || 'eSIM'}»\n` +
      `Добавлено: <b>+${dataLimit} ГБ</b>\n` +
      `Доступно сейчас: <b>${remaining} ГБ</b>` +
      (daysLeft ? `  ·  ${formatDays(daysLeft)}` : '') + `\n\n` +
      `📦 <i>Каждое пополнение — отдельный пакет.\n` +
      `Трафик расходуется по сроку истечения (FIFO).\n` +
      `Переустановка eSIM не требуется.</i>`;

    if (isDev) successMsg += `\n\n<i>🔧 тест-режим</i>`;

    await editOrReply(ctx, successMsg, keyboard.topupSuccess());
    StateManager.clearAll(userId);
  } catch (err) {
    console.error('processTopup error:', err);
    await editOrReply(ctx,
      'Что-то пошло не так. Возврат поступит автоматически в течение 24 часов.\n\n' +
      'Если возврат не пришёл — напишите в поддержку.',
      keyboard.technicalError()
    );
    try {
      const state = StateManager.getUserState(userId);
      if (state?.priceRub) await UserService.addToBalance(userId, state.priceRub, 'Возврат средств за ошибку', 'refund');
    } catch (_) {}
  }
}

// ─────────────────────────────────────────────────────────────
// RENAME eSIM
// ─────────────────────────────────────────────────────────────
composer.action(/^rename_(.+)$/, async (ctx) => {
  await ack(ctx);
  const orderId = ctx.match[1];
  const userId  = ctx.from.id;

  try {
    const user = await UserService.getUser(userId);
    const esim = user.esims.find(e => e.orderId === orderId);
    if (!esim) { 
      await editOrReply(ctx, 'eSIM не найден.', keyboard.backToMain()); 
      return; 
    }

    StateManager.setUserState(userId, { action: 'rename', orderId, currentEsim: orderId });

    // Clean up previous messages
    await safeDeleteLast(ctx);
    if (ctx.callbackQuery?.message) {
      try {
        await ctx.deleteMessage();
      } catch (_) {}
    }

    const sent = await ctx.reply(
      `✏️ Переименование eSIM\n\n` +
      `Текущее название: ${esim.name || 'eSIM'}\n` +
      `Например: Рабочая, Поездка, Дача.\n` +
      `Введите новое название (до 20 символов):\n\n` +
      `Название видно только вам и помогает быстрее находить нужную eSIM в разделе «Мои eSIM»`,
      keyboard.renameCancel()
    );
    if (sent?.message_id) setLastMessageId(userId, sent.message_id);
  } catch (err) {
    console.error('rename start error:', err);
    await editOrReply(ctx, 'Ошибка.', keyboard.backToMain());
  }
});

composer.action('cancel_rename', async (ctx) => {
  await ack(ctx);
  const state = StateManager.getUserState(ctx.from.id);
  StateManager.clearUserState(ctx.from.id);
  if (state?.orderId) {
    await showEsimDetail(ctx, ctx.from.id, state.orderId);
  } else {
    await showEsims(ctx);
  }
});

composer.on('text', async (ctx, next) => {
  const userId = ctx.from.id;
  const state  = StateManager.getUserState(userId);
  if (state?.action !== 'rename') return next();

  const newName = ctx.message.text.trim();
  if (newName.length > 20) {
    await ctx.reply('Название слишком длинное. Максимум 20 символов:', keyboard.renameCancel());
    return;
  }

  try {
    await UserService.updateEsim(userId, state.orderId, { name: newName });
    StateManager.clearUserState(userId);
    await ctx.reply(`eSIM переименована в «${newName}»`);
    await ctx.reply(
      'Обновлено — нажмите чтобы открыть:',
      keyboard.esimManagement((await UserService.getUser(userId)).esims, 0, PER_PAGE)
    );
  } catch (err) {
    console.error('rename save error:', err);
    await ctx.reply('Ошибка при переименовании.', keyboard.backToMain());
  }
});

// ─────────────────────────────────────────────────────────────
// INSTRUCTIONS
// ─────────────────────────────────────────────────────────────
composer.action('ios_instructions', async (ctx) => {
  await ack(ctx);
  const userId = ctx.from.id;
  const state  = StateManager.getUserState(userId);
  StateManager.setUserState(userId, { ...state, fromInstruction: true });

  // Clean up previous messages
  await safeDeleteLast(ctx);
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }

  const sent = await ctx.reply(
    `<b>Инструкция для iOS</b>\n\n` +
    `1. Настройки → Сотовая связь\n` +
    `2. Добавить eSIM\n` +
    `3. Выберите «Использовать QR-код» и отсканируйте\n` +
    `   или нажмите «Ввести код вручную» и вставьте LPA-код\n` +
    `4. Нажмите «Продолжить» — дождитесь активации\n\n` +
    `<b>Важно:</b>\n` +
    `· iPhone не привязан к оператору (не залочен)\n` +
    `· Требуется iOS 12.1 и новее\n` +
    `· При двух SIM выберите eSIM для передачи данных`,
    keyboard.instructionBack()
  );
  if (sent?.message_id) setLastMessageId(userId, sent.message_id);
});

composer.action('android_instructions', async (ctx) => {
  await ack(ctx);
  const userId = ctx.from.id;
  const state  = StateManager.getUserState(userId);
  StateManager.setUserState(userId, { ...state, fromInstruction: true });

  // Clean up previous messages
  await safeDeleteLast(ctx);
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }

  const sent = await ctx.reply(
    `<b>Инструкция для Android</b>\n\n` +
    `1. Настройки → Подключения → Менеджер SIM\n` +
    `2. Добавить eSIM или Добавить мобильный план\n` +
    `3. Отсканируйте QR-код\n` +
    `   или нажмите «Ввести код вручную» и вставьте LPA-код\n` +
    `4. Следуйте инструкциям на экране\n\n` +
    `<b>Важно:</b>\n` +
    `· Устройство не привязано к оператору\n` +
    `· Требуется Android 11 и новее\n` +
    `· Название меню может отличаться у разных производителей`,
    keyboard.instructionBack()
  );
  if (sent?.message_id) setLastMessageId(userId, sent.message_id);
});

composer.action('back_after_instruction', async (ctx) => {
  await ack(ctx);
  const userId = ctx.from.id;
  const state  = StateManager.getUserState(userId);
  StateManager.setUserState(userId, { ...state, fromInstruction: false });

  if (state?.currentEsim) {
    await showEsimDetail(ctx, userId, state.currentEsim);
  } else {
    await showEsims(ctx);
  }
});

// ─────────────────────────────────────────────────────────────
// BACK TO MAIN
// ─────────────────────────────────────────────────────────────
composer.action('back_main', async (ctx) => {
  await ack(ctx);
  StateManager.clearAll(ctx.from.id);
  clearUserMessages(ctx.from.id);

  const user = await UserService.getUser(ctx.from.id);
  const hasEsims = user?.esims?.length > 0;

  // Clean up previous messages
  await safeDeleteLast(ctx);
  if (ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }

  let sent;
  if (hasEsims) {
    sent = await ctx.reply('Главное меню', keyboard.mainMenu());
  } else {
    sent = await ctx.reply(
      `Connecta — интернет без ограничений 🌐\n\neSIM подключается за 2 минуты.`,
      keyboard.welcomeNewUser()
    );
  }
  if (sent?.message_id) setLastMessageId(ctx.from.id, sent.message_id);
});

composer.action('noop', async (ctx) => { await ack(ctx); });

module.exports = composer;