// backend/src/admin/routes/balance.js
const express = require('express');
const { authenticate } = require('../auth');
const CryptoPayService = require('../../services/cryptopay');
const User = require('../../models/User');

const router = express.Router();

// Get Crypto Pay wallet balance
router.get('/', authenticate, async (req, res) => {
  try {
    const balance = await CryptoPayService.getBalance();
    res.json(balance || { balance: 0, currency: 'USD' });
  } catch (error) {
    console.error('Balance error:', error);
    res.status(500).json({ error: 'Failed to load balance: ' + error.message });
  }
});

// Get transaction history
router.get('/transactions', authenticate, async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const users = await User.find(
      { 'transactions.0': { $exists: true } },
      { userId: 1, username: 1, firstName: 1, lastName: 1, transactions: 1 }
    ).lean();

    const allTransactions = [];
    users.forEach(user => {
      (user.transactions || []).forEach(tx => {
        const txObj = typeof tx.toObject === 'function' ? tx.toObject() : tx;
        allTransactions.push({
          ...txObj,
          _id: txObj._id || `tx_${Date.now()}_${Math.random()}`,
          user: {
            userId: user.userId,
            username: user.username || null,
            firstName: user.firstName || null,
            lastName: user.lastName || null,
            displayName: user.firstName || user.username || `User ${user.userId}`
          },
          transactionId: txObj._id?.toString() || `tx_${Date.now()}_${Math.random()}`
        });
      });
    });

    allTransactions.sort((a, b) => {
      const dateA = a.date || a.createdAt || new Date(0);
      const dateB = b.date || b.createdAt || new Date(0);
      return new Date(dateB) - new Date(dateA);
    });

    const total = allTransactions.length;
    const paginated = allTransactions.slice(skip, skip + parseInt(limit));

    res.json({
      transactions: paginated,
      total,
      page: parseInt(page),
      totalPages: Math.ceil(total / parseInt(limit)) || 1
    });
  } catch (error) {
    console.error('Transactions error:', error);
    res.status(500).json({ error: 'Failed to load transactions: ' + error.message });
  }
});

module.exports = router;