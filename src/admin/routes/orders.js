// backend/src/admin/routes/orders.js
const express = require('express');
const { authenticate } = require('../auth');
const Order = require('../../models/Order');
const UserService = require('../../bot/services/user');
const MobiMatterService = require('../../bot/services/mobimatter');
const SettingsService = require('../../services/settings');

const router = express.Router();

router.get('/', authenticate, async (req, res) => {
  try {
    const { page = 1, limit = 20, status = '' } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const env = await SettingsService.getCurrentEnv();

    const query = { env };
    if (status) query.status = status;

    const orders = await Order.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .lean();

    const ordersWithUsers = await Promise.all(orders.map(async (order) => {
      let userInfo = null;
      if (order.userId) {
        try { userInfo = await UserService.getUser(order.userId); } catch (_) {}
      }
      return {
        ...order,
        userId: userInfo ? {
          userId: userInfo.userId,
          username: userInfo.username,
          firstName: userInfo.firstName,
          displayName: userInfo.firstName || userInfo.username || `User ${userInfo.userId}`
        } : { userId: order.userId, displayName: `User ${order.userId}` }
      };
    }));

    const total = await Order.countDocuments(query);

    res.json({
      orders: ordersWithUsers,
      total,
      page: parseInt(page),
      totalPages: Math.ceil(total / parseInt(limit))
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to load orders: ' + error.message });
  }
});

router.get('/:orderId', authenticate, async (req, res) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId }).lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });

    let userInfo = null;
    if (order.userId) {
      try { userInfo = await UserService.getUser(order.userId); } catch (_) {}
    }

    res.json({
      order: {
        ...order,
        userId: userInfo ? {
          userId: userInfo.userId,
          username: userInfo.username,
          firstName: userInfo.firstName,
          displayName: userInfo.firstName || userInfo.username || `User ${userInfo.userId}`
        } : { userId: order.userId, displayName: `User ${order.userId}` }
      }
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to load order: ' + error.message });
  }
});

router.post('/:orderId/refund', authenticate, async (req, res) => {
  try {
    const { reason } = req.body;
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (order.status !== 'completed') return res.status(400).json({ error: 'Order cannot be refunded' });

    const eligibility = await MobiMatterService.checkRefundEligibility(req.params.orderId);
    if (!eligibility?.isEligible) {
      return res.status(400).json({ error: eligibility?.reason || 'Not eligible for refund' });
    }

    await MobiMatterService.refundOrder(req.params.orderId);
    order.status = 'refunded';
    order.refundReason = reason || 'Admin refund';
    order.refundFee = eligibility.fee || 0;
    await order.save();

    await UserService.addToBalance(order.userId, order.amount, `Возврат за заказ ${order.orderId}`, 'refund');

    const user = await UserService.getUser(order.userId);
    const idx = user.esims?.findIndex(e => e.orderId === req.params.orderId);
    if (idx !== -1 && user.esims) {
      user.esims[idx].status = 'inactive';
      await user.save();
    }

    res.json({ success: true, message: 'Refunded', refundFee: eligibility.fee || 0 });
  } catch (error) {
    res.status(500).json({ error: 'Failed to refund: ' + error.message });
  }
});

router.put('/:orderId/status', authenticate, async (req, res) => {
  try {
    const { status } = req.body;
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    order.status = status;
    if (status === 'completed') order.completedAt = new Date();
    await order.save();
    res.json({ success: true, order });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update status: ' + error.message });
  }
});

module.exports = router;