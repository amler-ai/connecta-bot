// backend/src/admin/routes/crypto-payments.js
const express = require('express');
const { authenticate } = require('../auth'); // This is correct - goes up to admin/
const PendingPayment = require('../../models/PendingPayment');
const User = require('../../models/User');

const router = express.Router();

// Get Crypto Pay payments
router.get('/', authenticate, async (req, res) => {
  try {
    const { page = 1, limit = 20, status = '', type = '' } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const query = {};
    
    if (status === 'processed') {
      query.processed = true;
    } else if (status === 'waiting') {
      query.processed = false;
    } else if (status === 'finished') {
      query.processed = true;
      query.paidAt = { $exists: true };
    } else if (status === 'expired') {
      query.processed = false;
      query.createdAt = { $lt: new Date(Date.now() - 24 * 60 * 60 * 1000) };
    }

    if (type) {
      query.type = type;
    }

    const payments = await PendingPayment.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .lean();

    const total = await PendingPayment.countDocuments(query);

    const paymentsWithUsers = await Promise.all(payments.map(async (payment) => {
      let userInfo = null;
      if (payment.userId) {
        try {
          const user = await User.findOne({ userId: payment.userId });
          if (user) {
            userInfo = {
              userId: user.userId,
              username: user.username,
              firstName: user.firstName,
              lastName: user.lastName,
              displayName: user.firstName || user.username || `User ${user.userId}`
            };
          }
        } catch (_) {}
      }

      let paymentStatus = 'waiting';
      if (payment.processed) {
        paymentStatus = 'finished';
      } else if (payment.createdAt && new Date(payment.createdAt) < new Date(Date.now() - 24 * 60 * 60 * 1000)) {
        paymentStatus = 'expired';
      }

      return {
        paymentId: payment._id || payment.cryptoPayInvoiceId,
        invoiceId: payment.cryptoPayInvoiceId,
        userId: payment.userId,
        user: userInfo,
        amount: payment.amount,
        currency: 'RUB',
        type: payment.type || 'deposit',
        status: paymentStatus,
        createdAt: payment.createdAt,
        paidAt: payment.paidAt,
        paidAsset: payment.paidAsset,
        paidAmount: payment.paidAmount,
        meta: payment.meta || {}
      };
    }));

    res.json({
      payments: paymentsWithUsers,
      total,
      page: parseInt(page),
      totalPages: Math.ceil(total / parseInt(limit)) || 1
    });
  } catch (error) {
    console.error('Crypto payments error:', error);
    res.status(500).json({ error: 'Failed to load payments: ' + error.message });
  }
});

// Get payment stats
router.get('/stats', authenticate, async (req, res) => {
  try {
    const total = await PendingPayment.countDocuments();
    const processed = await PendingPayment.countDocuments({ processed: true });
    const pending = await PendingPayment.countDocuments({ processed: false });
    
    const volumeResult = await PendingPayment.aggregate([
      { $match: { processed: true } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);
    const totalVolume = volumeResult[0]?.total || 0;

    res.json({
      total,
      processed,
      pending,
      totalVolume
    });
  } catch (error) {
    console.error('Payment stats error:', error);
    res.status(500).json({ error: 'Failed to load stats: ' + error.message });
  }
});

module.exports = router;