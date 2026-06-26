// backend/src/admin/routes/sources.js
const express = require('express');
const { authenticate } = require('../auth');
const User = require('../../models/User');
const Order = require('../../models/Order');

const router = express.Router();

// Get sources statistics and data - USER LEVEL VIEW
router.get('/', authenticate, async (req, res) => {
  try {
    console.log('📊 Fetching sources (user view)...');
    const { page = 1, limit = 20, search = '', sourceType = '', campaign = '', view = 'users' } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    // If view is 'sources', return source-level analytics
    if (view === 'sources') {
      return getSourceLevelAnalytics(req, res);
    }

    // USER LEVEL VIEW - existing code
    const query = {};
    if (search) {
      query.$or = [
        { 'source.campaign': { $regex: search, $options: 'i' } },
        { 'source.sourceUrl': { $regex: search, $options: 'i' } },
        { 'source.utmCampaign': { $regex: search, $options: 'i' } },
        { username: { $regex: search, $options: 'i' } },
        { firstName: { $regex: search, $options: 'i' } },
        { lastName: { $regex: search, $options: 'i' } }
      ];
    }
    if (sourceType) {
      query['source.type'] = sourceType;
    }
    if (campaign) {
      query['source.campaign'] = campaign;
    }

    const users = await User.find(query)
      .sort({ 'source.registeredAt': -1, registeredAt: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .lean();

    const total = await User.countDocuments(query);

    const formattedUsers = users.map(user => ({
      ...user,
      displayName: user.firstName || user.username || `User ${user.userId}`,
      source: user.source || { type: 'organic' },
      sourceType: user.source?.type || 'organic',
      campaign: user.source?.campaign || null,
      sourceUrl: user.source?.sourceUrl || null,
      utmCampaign: user.source?.utmCampaign || null,
      utmSource: user.source?.utmSource || null,
      utmMedium: user.source?.utmMedium || null,
      referrer: user.source?.referrer || null,
      clickId: user.source?.clickId || null,
      sourceRegisteredAt: user.source?.registeredAt || user.registeredAt
    }));

    res.json({
      users: formattedUsers,
      total,
      page: parseInt(page),
      totalPages: Math.ceil(total / parseInt(limit)),
      view: 'users'
    });
  } catch (error) {
    console.error('Sources error:', error);
    res.status(500).json({ error: 'Failed to load sources: ' + error.message });
  }
});

// SOURCE LEVEL ANALYTICS VIEW
async function getSourceLevelAnalytics(req, res) {
  try {
    const { page = 1, limit = 20, search = '', sourceType = '', campaign = '' } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Get all users with sources
    const matchQuery = {};
    if (search) {
      matchQuery.$or = [
        { 'source.campaign': { $regex: search, $options: 'i' } },
        { 'source.sourceUrl': { $regex: search, $options: 'i' } },
        { 'source.utmCampaign': { $regex: search, $options: 'i' } },
        { 'source.utmSource': { $regex: search, $options: 'i' } }
      ];
    }
    if (sourceType) {
      matchQuery['source.type'] = sourceType;
    }
    if (campaign) {
      matchQuery['source.campaign'] = campaign;
    }

    // Get all users with source data
    const users = await User.find({ 
      'source.type': { $exists: true },
      ...matchQuery
    }).lean();

    // Group by source identifier
    const sourceMap = new Map();

    users.forEach(user => {
      const source = user.source || { type: 'organic' };
      
      // Create a unique key for this source
      const key = source.campaign || source.sourceUrl || source.utmCampaign || source.utmSource || source.type || 'organic';
      const sourceKey = `${source.type}:${key}`;
      
      if (!sourceMap.has(sourceKey)) {
        sourceMap.set(sourceKey, {
          id: sourceMap.size + 1,
          name: source.campaign || source.utmCampaign || source.utmSource || source.type || 'organic',
          type: source.type || 'organic',
          sourceUrl: source.sourceUrl || null,
          utmSource: source.utmSource || null,
          utmMedium: source.utmMedium || null,
          utmCampaign: source.utmCampaign || null,
          campaign: source.campaign || null,
          users: [],
          totalUsers: 0,
          paidUsers: 0,
          freeUsers: 0,
          totalRevenue: 0,
          paidRevenue: 0,
          orders: 0,
          paidOrders: 0,
          checks: 0,
          paidChecks: 0,
          freeChecks: 0,
          leads: 0,
          conversions: 0,
          firstPurchase: 0
        });
      }

      const sourceData = sourceMap.get(sourceKey);
      sourceData.users.push(user);
      sourceData.totalUsers++;

      // Check if user has made a purchase
      if (user.totalPurchases > 0) {
        sourceData.paidUsers++;
        sourceData.totalRevenue += (user.totalSpent || 0);
        sourceData.paidRevenue += (user.totalSpent || 0);
        sourceData.orders += (user.totalPurchases || 0);
        sourceData.paidOrders += (user.totalPurchases || 0);
        sourceData.firstPurchase++;
      } else {
        sourceData.freeUsers++;
      }

      // Count checks (transactions)
      const txCount = (user.transactions || []).length;
      sourceData.checks += txCount;
      if (user.totalPurchases > 0) {
        sourceData.paidChecks += txCount;
      } else {
        sourceData.freeChecks += txCount;
      }

      // Leads = total users who registered
      sourceData.leads++;
    });

    // Convert map to array and calculate metrics
    let sources = Array.from(sourceMap.values()).map(source => {
      // Calculate CPL (Cost Per Lead) - using average revenue per lead
      const cpl = source.totalUsers > 0 ? source.totalRevenue / source.totalUsers : 0;
      // Calculate CPA (Cost Per Acquisition) - using average revenue per paying user
      const cpa = source.paidUsers > 0 ? source.totalRevenue / source.paidUsers : 0;
      // Conversion rate
      const conversionRate = source.totalUsers > 0 ? (source.paidUsers / source.totalUsers) * 100 : 0;
      
      return {
        ...source,
        cpl: Math.round(cpl * 100) / 100,
        cpa: Math.round(cpa * 100) / 100,
        conversionRate: Math.round(conversionRate * 10) / 10,
        totalRevenue: Math.round(source.totalRevenue * 100) / 100,
        paidRevenue: Math.round(source.paidRevenue * 100) / 100,
        // Paid vs Free ratio
        paidRatio: source.totalUsers > 0 ? (source.paidUsers / source.totalUsers) * 100 : 0,
        // Source tag
        tag: source.campaign || source.utmCampaign || source.utmSource || source.type,
      };
    });

    // Sort by total users (most first)
    sources.sort((a, b) => b.totalUsers - a.totalUsers);

    const total = sources.length;
    const paginated = sources.slice(skip, skip + parseInt(limit));

    // Get overall stats
    const totalUsers = users.length;
    const paidUsers = users.filter(u => u.totalPurchases > 0).length;
    const totalRevenue = users.reduce((sum, u) => sum + (u.totalSpent || 0), 0);

    res.json({
      sources: paginated,
      total,
      page: parseInt(page),
      totalPages: Math.ceil(total / parseInt(limit)),
      view: 'sources',
      summary: {
        totalSources: total,
        totalUsers,
        paidUsers,
        totalRevenue: Math.round(totalRevenue * 100) / 100,
        conversionRate: totalUsers > 0 ? (paidUsers / totalUsers) * 100 : 0
      }
    });
  } catch (error) {
    console.error('Source analytics error:', error);
    res.status(500).json({ error: 'Failed to load source analytics: ' + error.message });
  }
}

// Get sources statistics summary
router.get('/stats', authenticate, async (req, res) => {
  try {
    console.log('📊 Fetching sources stats...');

    const users = await User.find({ 'source.type': { $exists: true } }).lean();

    const sourceTypes = {};
    const campaigns = {};
    const dailyStats = {};

    users.forEach(user => {
      const type = user.source?.type || 'organic';
      sourceTypes[type] = (sourceTypes[type] || 0) + 1;

      const campaign = user.source?.campaign || 'organic';
      if (campaign !== 'organic') {
        campaigns[campaign] = (campaigns[campaign] || 0) + 1;
      }

      const date = user.source?.registeredAt || user.registeredAt;
      if (date) {
        const day = new Date(date).toISOString().split('T')[0];
        dailyStats[day] = (dailyStats[day] || 0) + 1;
      }
    });

    // Get orders per source type
    const ordersBySource = {};
    for (const type of Object.keys(sourceTypes)) {
      const usersWithType = await User.find({ 'source.type': type }).select('userId').lean();
      const userIds = usersWithType.map(u => u.userId);
      const orderCount = await Order.countDocuments({ userId: { $in: userIds } });
      ordersBySource[type] = orderCount;
    }

    const conversionRates = {};
    for (const [type, count] of Object.entries(sourceTypes)) {
      const orders = ordersBySource[type] || 0;
      conversionRates[type] = count > 0 ? ((orders / count) * 100).toFixed(1) : 0;
    }

    const topCampaigns = Object.entries(campaigns)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([name, count]) => ({ name, count }));

    res.json({
      sourceTypes: Object.entries(sourceTypes).map(([name, count]) => ({ name, count })),
      totalUsers: users.length,
      campaigns: topCampaigns,
      conversionRates,
      totalCampaigns: Object.keys(campaigns).length,
      // Additional stats for source view
      paidUsers: users.filter(u => u.totalPurchases > 0).length,
      totalRevenue: users.reduce((sum, u) => sum + (u.totalSpent || 0), 0)
    });
  } catch (error) {
    console.error('Sources stats error:', error);
    res.status(500).json({ error: 'Failed to load sources stats: ' + error.message });
  }
});

// Get campaign performance details
router.get('/campaign/:campaign', authenticate, async (req, res) => {
  try {
    const campaign = req.params.campaign;
    const { page = 1, limit = 20 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const users = await User.find({ 'source.campaign': campaign })
      .sort({ 'source.registeredAt': -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .lean();

    const total = await User.countDocuments({ 'source.campaign': campaign });

    const userIds = users.map(u => u.userId);
    const orders = await Order.find({ userId: { $in: userIds } })
      .select('userId amount status')
      .lean();

    const revenueByUser = {};
    orders.forEach(order => {
      if (order.status === 'completed') {
        revenueByUser[order.userId] = (revenueByUser[order.userId] || 0) + order.amount;
      }
    });

    const formattedUsers = users.map(user => ({
      ...user,
      displayName: user.firstName || user.username || `User ${user.userId}`,
      revenue: revenueByUser[user.userId] || 0,
      orders: orders.filter(o => o.userId === user.userId).length
    }));

    res.json({
      campaign,
      users: formattedUsers,
      total,
      page: parseInt(page),
      totalPages: Math.ceil(total / parseInt(limit))
    });
  } catch (error) {
    console.error('Campaign detail error:', error);
    res.status(500).json({ error: 'Failed to load campaign details: ' + error.message });
  }
});

module.exports = router;