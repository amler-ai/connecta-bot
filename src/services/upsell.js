// backend/src/services/upsell.js
const SettingsService = require('./settings');
const User = require('../models/User');
const MobiMatterService = require('../bot/services/mobimatter');
const keyboard = require('../bot/keyboard');

const DEFAULT_UPSELL_CONFIG = {
  enabled: true,
  stage1GbThreshold: 3,
  stage1DaysThreshold: 3,
  stage2GbThreshold: 1,
  stage2DaysThreshold: 2,
  stage2DelayHours: 24,
  stage3GbThreshold: 0.5,
  stage3DaysThreshold: 1,
  stage3DelayHours: 24,
  stage3DiscountPercent: 20,
  referralBonusAmount: 1000,
  cooldownHours: 12,
};

class UpsellService {
  async getConfig() {
    const config = await SettingsService.get('upsell.config', DEFAULT_UPSELL_CONFIG);
    return { ...DEFAULT_UPSELL_CONFIG, ...config };
  }

  async setConfig(updates) {
    const current = await this.getConfig();
    const updated = { ...current, ...updates };
    await SettingsService.set('upsell.config', updated, 'Upsell notification config');
    return updated;
  }

  async runCheck(bot) {
    const config = await this.getConfig();
    if (!config.enabled) return;

    const users = await User.find({ 'esims.0': { $exists: true } });

    for (const user of users) {
      if (user.isBanned) continue;

      for (const esim of user.esims) {
        if (esim.status !== 'active') continue;
        await this._checkEsim(bot, user, esim, config);
      }
    }
  }

  async _checkEsim(bot, user, esim, config) {
    try {
      let gbRemaining = null;
      let daysRemaining = null;

      try {
        const usage = await MobiMatterService.getUsage(esim.orderId);
        if (usage?.packages?.length) {
          const pkg = usage.packages[0];
          const used = pkg.usedMb || 0;
          const total = pkg.totalAllowanceMb || 0;
          gbRemaining = parseFloat(((total - used) / 1024).toFixed(2));
          daysRemaining = pkg.expirationDate
            ? Math.ceil((new Date(pkg.expirationDate) - Date.now()) / 86400000)
            : null;
        }
      } catch (_) {
        if (esim.totalMb) {
          gbRemaining = parseFloat(((esim.totalMb - (esim.usedMb || 0)) / 1024).toFixed(2));
        }
        if (esim.expirationDate) {
          daysRemaining = Math.ceil((new Date(esim.expirationDate) - Date.now()) / 86400000);
        }
      }

      if (gbRemaining === null && daysRemaining === null) return;

      const notifications = user.upsellNotifications || {};
      const key = esim.orderId;
      const notif = notifications[key] || {};
      const now = Date.now();

      const cooldownMs = config.cooldownHours * 3600000;

      const hitStage3 =
        (gbRemaining !== null && gbRemaining < config.stage3GbThreshold) ||
        (daysRemaining !== null && daysRemaining < config.stage3DaysThreshold);

      const stage3DelayMs = config.stage3DelayHours * 3600000;
      const stage2WasSentAgo = notif.stage2SentAt
        ? now - new Date(notif.stage2SentAt).getTime()
        : null;
      const stage3TriggerByTime = stage2WasSentAgo !== null && stage2WasSentAgo >= stage3DelayMs;

      if (
        (hitStage3 || stage3TriggerByTime) &&
        !notif.stage3SentAt &&
        (!notif.lastNotifiedAt || now - new Date(notif.lastNotifiedAt).getTime() > cooldownMs)
      ) {
        await this._sendStage3(bot, user, esim, config, gbRemaining, daysRemaining);
        await this._markNotif(user, key, { stage3SentAt: new Date(), lastNotifiedAt: new Date() });
        return;
      }

      const hitStage2 =
        (gbRemaining !== null && gbRemaining < config.stage2GbThreshold) ||
        (daysRemaining !== null && daysRemaining < config.stage2DaysThreshold);

      const stage2DelayMs = config.stage2DelayHours * 3600000;
      const stage1WasSentAgo = notif.stage1SentAt
        ? now - new Date(notif.stage1SentAt).getTime()
        : null;
      const stage2TriggerByTime = stage1WasSentAgo !== null && stage1WasSentAgo >= stage2DelayMs;

      if (
        (hitStage2 || stage2TriggerByTime) &&
        !notif.stage2SentAt &&
        (!notif.lastNotifiedAt || now - new Date(notif.lastNotifiedAt).getTime() > cooldownMs)
      ) {
        await this._sendStage2(bot, user, esim, config, gbRemaining, daysRemaining);
        await this._markNotif(user, key, { stage2SentAt: new Date(), lastNotifiedAt: new Date() });
        return;
      }

      if (
        notif.stage1SentAt &&
        !notif.referralSentAt &&
        !notif.stage2SentAt &&
        stage1WasSentAgo !== null &&
        stage1WasSentAgo >= 6 * 3600000
      ) {
        await this._sendReferralNudge(bot, user, config);
        await this._markNotif(user, key, { referralSentAt: new Date() });
        return;
      }

      const hitStage1 =
        (gbRemaining !== null && gbRemaining < config.stage1GbThreshold) ||
        (daysRemaining !== null && daysRemaining < config.stage1DaysThreshold);

      if (
        hitStage1 &&
        !notif.stage1SentAt &&
        (!notif.lastNotifiedAt || now - new Date(notif.lastNotifiedAt).getTime() > cooldownMs)
      ) {
        await this._sendStage1(bot, user, esim, config, gbRemaining, daysRemaining);
        await this._markNotif(user, key, { stage1SentAt: new Date(), lastNotifiedAt: new Date() });
        return;
      }
    } catch (err) {
      console.error(`UpsellService._checkEsim error for ${esim.orderId}:`, err.message);
    }
  }

  async _sendStage1(bot, user, esim, config, gb, days) {
    const esimName = esim.name || 'eSIM';
    const parts = [];
    if (gb !== null && gb < config.stage1GbThreshold) parts.push(`${gb} ГБ трафика`);
    if (days !== null && days < config.stage1DaysThreshold) parts.push(`${days} дней до истечения`);

    const what = parts.join(' и ');

    let products = [];
    try { products = await MobiMatterService.getBotProducts(); } catch (_) {}

    const text =
      `📶 На вашем eSIM «${esimName}» заканчивается ${what}.\n\n` +
      `Пополните пакет, чтобы оставаться онлайн без перебоев.\n\n` +
      `Выберите тариф пополнения:`;

    const rate = parseInt(process.env.EXCHANGE_RATE) || 92;
    const sorted = products
      .slice()
      .sort((a, b) => (parseInt(a.dataLimit) || 0) - (parseInt(b.dataLimit) || 0));

    const buttons = sorted.map(p => {
      const price = Math.round(p.retailPrice * rate);
      return [keyboard.btn(`${p.dataLimit} ГБ — ${price} ₽`, `topup_esim_${esim.orderId}`, { style: 'primary', customEmoji: keyboard.EMOJI.WIFI })];
    });
    buttons.push([keyboard.btn('Мои eSIM', 'my_esims', { style: 'default', customEmoji: keyboard.EMOJI.SETTINGS })]);

    await bot.telegram.sendMessage(user.userId, text, { parse_mode: 'HTML', ...keyboard.makeKeyboard(buttons) });
    console.log(`📨 Upsell stage1 sent to ${user.userId} for ${esim.orderId}`);
  }

  async _sendReferralNudge(bot, user, config) {
    const botUsername = process.env.BOT_USERNAME || 'connecta_bot';
    const link = `https://t.me/${botUsername}?start=${user.referralCode}`;

    const text =
      `🎁 Не хочется тратить свои деньги?\n\n` +
      `Пригласите друга — когда он активирует eSIM, вы получите ${config.referralBonusAmount} ₽ на баланс.\n\n` +
      `Ваша ссылка:\n${link}`;

    await bot.telegram.sendMessage(
      user.userId,
      text,
      {
        parse_mode: 'HTML',
        ...keyboard.makeKeyboard([
          [keyboard.btn('Скопировать ссылку', null, { copy_text: { text: link }, style: 'success', customEmoji: keyboard.EMOJI.COPY })],
          [keyboard.btn('Пополнить трафик', 'my_esims', { style: 'primary', customEmoji: keyboard.EMOJI.WALLET_ADD })]
        ])
      }
    );
    console.log(`📨 Upsell referral nudge sent to ${user.userId}`);
  }

  async _sendStage2(bot, user, esim, config, gb, days) {
    const esimName = esim.name || 'eSIM';
    const parts = [];
    if (gb !== null) parts.push(`${gb} ГБ трафика`);
    if (days !== null) parts.push(`${days} дн`);

    let products = [];
    try { products = await MobiMatterService.getBotProducts(); } catch (_) {}

    const rate = parseInt(process.env.EXCHANGE_RATE) || 92;
    const sorted = products
      .slice()
      .sort((a, b) => (parseInt(a.dataLimit) || 0) - (parseInt(b.dataLimit) || 0));

    const buttons = sorted.map(p => {
      const price = Math.round(p.retailPrice * rate);
      return [keyboard.btn(`${p.dataLimit} ГБ — ${price} ₽`, `topup_esim_${esim.orderId}`, { style: 'primary', customEmoji: keyboard.EMOJI.WIFI })];
    });
    buttons.push([keyboard.btn('Мои eSIM', 'my_esims', { style: 'default', customEmoji: keyboard.EMOJI.SETTINGS })]);

    const text =
      `⚠️ Срочно: на eSIM «${esimName}» осталось совсем мало!\n\n` +
      `Остаток: ${parts.join(' / ')}\n\n` +
      `Пополните прямо сейчас, пока интернет ещё работает:`;

    await bot.telegram.sendMessage(user.userId, text, { parse_mode: 'HTML', ...keyboard.makeKeyboard(buttons) });
    console.log(`📨 Upsell stage2 sent to ${user.userId} for ${esim.orderId}`);
  }

  async _sendStage3(bot, user, esim, config, gb, days) {
    const esimName = esim.name || 'eSIM';
    const discount = config.stage3DiscountPercent;

    let products = [];
    try { products = await MobiMatterService.getBotProducts(); } catch (_) {}

    const rate = parseInt(process.env.EXCHANGE_RATE) || 92;
    const sorted = products
      .slice()
      .sort((a, b) => (parseInt(a.dataLimit) || 0) - (parseInt(b.dataLimit) || 0));

    const discountExpiry = new Date(Date.now() + 24 * 3600000);
    const expiryStr = discountExpiry.toLocaleString('ru-RU', {
      day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'
    });

    const buttons = sorted.map(p => {
      const originalPrice = Math.round(p.retailPrice * rate);
      const discountedPrice = Math.round(originalPrice * (1 - discount / 100));
      return [keyboard.btn(`${p.dataLimit} ГБ — ~~${originalPrice}₽~~ ${discountedPrice} ₽ (-${discount}%)`, `topup_esim_discount_${discount}_${esim.orderId}_${p.productId}`, { style: 'primary', customEmoji: keyboard.EMOJI.GIFT })];
    });
    buttons.push([keyboard.btn('Мои eSIM', 'my_esims', { style: 'default', customEmoji: keyboard.EMOJI.SETTINGS })]);

    const text =
      `🔥 Специальное предложение для eSIM «${esimName}»!\n\n` +
      `Пополните трафик со скидкой ${discount}% — только сегодня до ${expiryStr}.\n\n` +
      `После истечения предложения цены вернутся к стандартным.\n\n` +
      `Выберите тариф со скидкой:`;

    await bot.telegram.sendMessage(user.userId, text, { parse_mode: 'HTML', ...keyboard.makeKeyboard(buttons) });
    console.log(`📨 Upsell stage3 (discount) sent to ${user.userId} for ${esim.orderId}`);
  }

  async resetEsimUpsell(userId, orderId) {
    try {
      const user = await User.findOne({ userId });
      if (!user) return;
      if (!user.upsellNotifications) user.upsellNotifications = {};
      delete user.upsellNotifications[orderId];
      user.markModified('upsellNotifications');
      await user.save();
    } catch (err) {
      console.error('resetEsimUpsell error:', err.message);
    }
  }

  async _markNotif(user, esimOrderId, updates) {
    if (!user.upsellNotifications) user.upsellNotifications = {};
    user.upsellNotifications[esimOrderId] = {
      ...(user.upsellNotifications[esimOrderId] || {}),
      ...updates
    };
    user.markModified('upsellNotifications');
    await user.save();
  }
}

module.exports = new UpsellService();