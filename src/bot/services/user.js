// backend/src/services/user.js
const User = require('../../models/User');
const crypto = require('crypto');
const keyboard = require('../keyboard');

class UserService {
  async getUser(userId) {
    let user = await User.findOne({ userId });
    if (!user) {
      user = await this.createUser(userId);
    }
    return user;
  }

  async createUser(userId, username, firstName, lastName, sourceData = null) {
    const referralCode = this.generateReferralCode(userId);
    const user = new User({
      userId,
      username: username || null,
      firstName: firstName || null,
      lastName: lastName || null,
      referralCode,
      balance: 0,
      registeredAt: new Date(),
      lastActive: new Date(),
      source: sourceData || { type: 'organic', registeredAt: new Date() },
      upsellNotifications: {}
    });
    await user.save();
    return user;
  }

  async updateUser(userId, updateData) {
    const user = await this.getUser(userId);
    Object.assign(user, updateData);
    if (!user.source) {
      user.source = { type: 'organic', registeredAt: new Date() };
    }
    if (!user.upsellNotifications) {
      user.upsellNotifications = {};
    }
    user.lastActive = new Date();
    await user.save();
    return user;
  }

  async addToBalance(userId, amount, description, type, paymentMethod) {
    if (amount <= 0) throw new Error('Amount must be positive');

    const user = await User.findOneAndUpdate(
      { userId },
      {
        $inc: { balance: amount },
        $push: {
          transactions: {
            type: type || 'deposit',
            amount: amount,
            description: description || 'Balance update',
            date: new Date(),
            paymentMethod: paymentMethod || null,
            status: 'completed'
          }
        },
        $set: { lastActive: new Date() }
      },
      { new: true, upsert: false }
    );

    if (!user) throw new Error('User not found');
    return user;
  }

  async deductBalance(userId, amount, description, orderId, paymentMethod) {
    if (amount <= 0) throw new Error('Amount must be positive');

    const user = await User.findOneAndUpdate(
      { userId, balance: { $gte: amount } },
      {
        $inc: { balance: -amount, totalPurchases: 1, totalSpent: amount },
        $push: {
          transactions: {
            type: 'purchase',
            amount: -amount,
            description: description || 'Purchase',
            date: new Date(),
            orderId: orderId || null,
            paymentMethod: paymentMethod || 'balance',
            status: 'completed'
          }
        },
        $set: { lastActive: new Date() }
      },
      { new: true }
    );

    if (!user) throw new Error('Insufficient balance or user not found');
    return user;
  }

  async addEsim(userId, esimData) {
    const user = await User.findOneAndUpdate(
      { userId },
      {
        $push: { esims: esimData },
        $set: { lastActive: new Date() }
      },
      { new: true }
    );
    if (!user) throw new Error('User not found');
    return user;
  }

  async updateEsim(userId, orderId, updateData) {
    const user = await User.findOne({ userId });
    if (!user) throw new Error('User not found');

    const esimIndex = user.esims.findIndex(e => e.orderId === orderId);
    if (esimIndex === -1) throw new Error('eSIM not found');

    user.esims[esimIndex] = Object.assign(user.esims[esimIndex].toObject(), updateData);
    user.lastActive = new Date();
    await user.save();

    return user.esims[esimIndex];
  }

  async getEsims(userId) {
    const user = await this.getUser(userId);
    return user.esims || [];
  }

  async processReferral(referredUserId, referrerUserId, bonusAmount) {
    const referred = await User.findOneAndUpdate(
      { userId: referredUserId, referredBy: { $exists: false } },
      { $set: { referredBy: referrerUserId } },
      { new: true }
    );

    if (!referred) throw new Error('User already has a referrer or not found');

    const referrer = await User.findOneAndUpdate(
      { userId: referrerUserId },
      {
        $push: {
          referrals: {
            userId: referredUserId,
            username: referred.username || null,
            date: new Date(),
            bonus: bonusAmount,
            firstPurchase: false
          }
        }
      },
      { new: true }
    );

    if (!referrer) throw new Error('Referrer not found');

    return { referrer, referred };
  }

  async markReferralPurchase(userId) {
    try {
      const user = await this.getUser(userId);
      if (!user.referredBy) return;

      const referrer = await User.findOne({ userId: user.referredBy });
      if (!referrer) return;

      const referralIndex = referrer.referrals.findIndex(r => r.userId === userId);
      if (referralIndex === -1) return;
      if (referrer.referrals[referralIndex].firstPurchase) return;

      const bonus = referrer.referrals[referralIndex].bonus || parseInt(process.env.REFERRAL_BONUS_AMOUNT || '1000');

      await User.findOneAndUpdate(
        { userId: user.referredBy, [`referrals.${referralIndex}.firstPurchase`]: false },
        {
          $set: { [`referrals.${referralIndex}.firstPurchase`]: true },
          $inc: { balance: bonus, totalSpent: 0 },
          $push: {
            transactions: {
              type: 'referral_bonus',
              amount: bonus,
              description: `Реферальный бонус: ${user.firstName || user.username || `пользователь ${userId}`} оформил eSIM`,
              date: new Date(),
              paymentMethod: 'referral_bonus',
              status: 'completed'
            }
          }
        }
      );

      try {
        const { bot } = require('../../bot');
        const friendName = user.firstName || user.username || `Пользователь ${userId}`;
        await bot.telegram.sendMessage(
          user.referredBy,
          `🎉 <b>Реферальный бонус получен!</b>\n\n` +
          `Ваш друг <b>${friendName}</b> оформил первый eSIM.\n` +
          `Вам начислено <b>${bonus.toLocaleString('ru-RU')} ₽</b> на баланс!\n\n` +
          `Приглашайте ещё друзей — за каждого по ${bonus.toLocaleString('ru-RU')} ₽.`,
          {
            parse_mode: 'HTML',
            ...keyboard.makeKeyboard([
              [keyboard.btn('Мой баланс', 'balance', { style: 'primary', customEmoji: keyboard.EMOJI.WALLET })],
              [keyboard.btn('Реферальная программа', 'referral', { style: 'success', customEmoji: keyboard.EMOJI.GIFT })]
            ])
          }
        );
      } catch (notifyErr) {
        console.warn('Could not notify referrer of purchase:', notifyErr.message);
      }
    } catch (err) {
      console.error('markReferralPurchase error:', err.message);
    }
  }

  generateReferralCode(userId) {
    const hash = crypto.createHash('sha256');
    hash.update(`${userId}_${Date.now()}_${Math.random()}`);
    return hash.digest('hex').substring(0, 8);
  }

  async getUserByReferralCode(code) {
    return User.findOne({ referralCode: code });
  }

  async getTransactions(userId, limit = 50, offset = 0) {
    const user = await this.getUser(userId);
    const start = offset;
    const end = limit + start;
    return (user.transactions || []).slice(-end).reverse().slice(0, limit);
  }

  async getDashboardStats() {
    const [totalUsers, totalBalanceResult, totalReferralsResult, totalRevenueResult, activeUsers] = await Promise.all([
      User.countDocuments(),
      User.aggregate([{ $group: { _id: null, total: { $sum: '$balance' } } }]),
      User.aggregate([{ $unwind: '$referrals' }, { $group: { _id: null, total: { $sum: 1 } } }]),
      User.aggregate([{ $group: { _id: null, total: { $sum: '$totalSpent' } } }]),
      User.countDocuments({
        lastActive: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) }
      })
    ]);

    return {
      totalUsers,
      totalBalance: totalBalanceResult[0]?.total || 0,
      totalReferrals: totalReferralsResult[0]?.total || 0,
      totalRevenue: totalRevenueResult[0]?.total || 0,
      activeUsers
    };
  }

  async getUsers(page = 1, limit = 20, search = '') {
    const query = search ? {
      $or: [
        { username: { $regex: search, $options: 'i' } },
        { firstName: { $regex: search, $options: 'i' } },
        { lastName: { $regex: search, $options: 'i' } },
        { userId: !isNaN(search) ? parseInt(search) : -1 }
      ]
    } : {};

    const skip = (page - 1) * limit;
    const [users, total] = await Promise.all([
      User.find(query).sort({ registeredAt: -1 }).skip(skip).limit(limit),
      User.countDocuments(query)
    ]);

    return { users, total, page, totalPages: Math.ceil(total / limit) };
  }

  async toggleBan(userId) {
    const user = await User.findOne({ userId });
    if (!user) throw new Error('User not found');
    user.isBanned = !user.isBanned;
    await user.save();
    return user;
  }

  async getOrdersByUser(userId, page = 1, limit = 20) {
    const Order = require('../../models/Order');
    const skip = (page - 1) * limit;
    const [orders, total] = await Promise.all([
      Order.find({ userId }).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Order.countDocuments({ userId })
    ]);
    return { orders, total, page, totalPages: Math.ceil(total / limit) };
  }
}

module.exports = new UserService();