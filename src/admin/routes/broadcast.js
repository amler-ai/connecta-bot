// backend/src/admin/routes/broadcast.js
const express = require('express');
const { authenticate } = require('../auth');
const Broadcast = require('../../models/Broadcast');
const User = require('../../models/User');
const { bot } = require('../../bot');

const router = express.Router();

// FIX: Track scheduled jobs for persistence
const scheduledJobs = new Map();

// FIX: Restore scheduled broadcasts on startup
async function restoreScheduledBroadcasts() {
  try {
    const scheduled = await Broadcast.find({ 
      status: 'scheduled',
      scheduledFor: { $gt: new Date() }
    });
    
    console.log(`📋 Restoring ${scheduled.length} scheduled broadcasts`);
    
    for (const broadcast of scheduled) {
      scheduleBroadcast(broadcast);
    }
  } catch (error) {
    console.error('Failed to restore scheduled broadcasts:', error);
  }
}

// Call this on server startup
if (process.env.NODE_ENV !== 'test') {
  setTimeout(restoreScheduledBroadcasts, 5000);
}

// Get all broadcasts with pagination
router.get('/', authenticate, async (req, res) => {
  try {
    console.log('📡 Fetching broadcasts...');
    const { page = 1, limit = 20, search = '', status = '' } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const query = {};
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { title: { $regex: search, $options: 'i' } },
      ];
    }
    if (status) {
      query.status = status;
    }

    const [broadcasts, total] = await Promise.all([
      Broadcast.find(query).sort({ createdAt: -1 }).skip(skip).limit(parseInt(limit)).lean(),
      Broadcast.countDocuments(query)
    ]);

    res.json({
      broadcasts,
      total,
      page: parseInt(page),
      totalPages: Math.ceil(total / parseInt(limit))
    });
  } catch (error) {
    console.error('Broadcasts error:', error);
    res.status(500).json({ error: 'Failed to load broadcasts: ' + error.message });
  }
});

// Get single broadcast
router.get('/:id', authenticate, async (req, res) => {
  try {
    const broadcast = await Broadcast.findById(req.params.id).lean();
    if (!broadcast) {
      return res.status(404).json({ error: 'Broadcast not found' });
    }
    res.json(broadcast);
  } catch (error) {
    console.error('Broadcast fetch error:', error);
    res.status(500).json({ error: 'Failed to load broadcast: ' + error.message });
  }
});

// Create new broadcast
router.post('/', authenticate, async (req, res) => {
  try {
    const broadcastData = {
      ...req.body,
      createdBy: req.user.username || 'admin',
    };
    
    const broadcast = new Broadcast(broadcastData);
    await broadcast.save();
    
    // If scheduled, start the scheduler
    if (broadcast.status === 'scheduled' && broadcast.scheduledFor) {
      scheduleBroadcast(broadcast);
    }
    
    res.json({ success: true, broadcast });
  } catch (error) {
    console.error('Create broadcast error:', error);
    res.status(500).json({ error: 'Failed to create broadcast: ' + error.message });
  }
});

// Update broadcast
router.put('/:id', authenticate, async (req, res) => {
  try {
    const broadcast = await Broadcast.findById(req.params.id);
    if (!broadcast) {
      return res.status(404).json({ error: 'Broadcast not found' });
    }

    // Don't allow editing if already sent
    if (broadcast.status === 'sent' || broadcast.status === 'sending') {
      return res.status(400).json({ error: 'Cannot edit a sent or sending broadcast' });
    }

    // Cancel existing job if scheduled
    if (scheduledJobs.has(req.params.id)) {
      clearTimeout(scheduledJobs.get(req.params.id));
      scheduledJobs.delete(req.params.id);
    }

    Object.assign(broadcast, req.body);
    broadcast.updatedAt = new Date();
    await broadcast.save();

    // Reschedule if needed
    if (broadcast.status === 'scheduled' && broadcast.scheduledFor) {
      scheduleBroadcast(broadcast);
    }

    res.json({ success: true, broadcast });
  } catch (error) {
    console.error('Update broadcast error:', error);
    res.status(500).json({ error: 'Failed to update broadcast: ' + error.message });
  }
});

// Schedule broadcast
router.post('/:id/schedule', authenticate, async (req, res) => {
  try {
    const { scheduledFor } = req.body;
    const broadcast = await Broadcast.findById(req.params.id);
    
    if (!broadcast) {
      return res.status(404).json({ error: 'Broadcast not found' });
    }

    // Cancel existing job if any
    if (scheduledJobs.has(req.params.id)) {
      clearTimeout(scheduledJobs.get(req.params.id));
      scheduledJobs.delete(req.params.id);
    }

    broadcast.scheduledFor = new Date(scheduledFor);
    broadcast.status = 'scheduled';
    await broadcast.save();

    // Schedule the broadcast
    scheduleBroadcast(broadcast);

    res.json({ success: true, broadcast });
  } catch (error) {
    console.error('Schedule broadcast error:', error);
    res.status(500).json({ error: 'Failed to schedule broadcast: ' + error.message });
  }
});

// Send broadcast immediately
router.post('/:id/send', authenticate, async (req, res) => {
  try {
    const broadcast = await Broadcast.findById(req.params.id);
    if (!broadcast) {
      return res.status(404).json({ error: 'Broadcast not found' });
    }

    if (broadcast.status === 'sending' || broadcast.status === 'sent') {
      return res.status(400).json({ error: 'Broadcast is already being sent or has been sent' });
    }

    // Cancel scheduled job if any
    if (scheduledJobs.has(req.params.id)) {
      clearTimeout(scheduledJobs.get(req.params.id));
      scheduledJobs.delete(req.params.id);
    }

    // Start sending in background
    sendBroadcast(broadcast);

    res.json({ success: true, message: 'Broadcast sending started' });
  } catch (error) {
    console.error('Send broadcast error:', error);
    res.status(500).json({ error: 'Failed to send broadcast: ' + error.message });
  }
});

// Cancel broadcast
router.post('/:id/cancel', authenticate, async (req, res) => {
  try {
    const broadcast = await Broadcast.findById(req.params.id);
    if (!broadcast) {
      return res.status(404).json({ error: 'Broadcast not found' });
    }

    if (broadcast.status === 'sent') {
      return res.status(400).json({ error: 'Cannot cancel a sent broadcast' });
    }

    // Cancel scheduled job
    if (scheduledJobs.has(req.params.id)) {
      clearTimeout(scheduledJobs.get(req.params.id));
      scheduledJobs.delete(req.params.id);
    }

    broadcast.status = 'cancelled';
    await broadcast.save();

    res.json({ success: true, broadcast });
  } catch (error) {
    console.error('Cancel broadcast error:', error);
    res.status(500).json({ error: 'Failed to cancel broadcast: ' + error.message });
  }
});

// Get broadcast statistics
router.get('/:id/stats', authenticate, async (req, res) => {
  try {
    const broadcast = await Broadcast.findById(req.params.id).lean();
    if (!broadcast) {
      return res.status(404).json({ error: 'Broadcast not found' });
    }

    res.json({
      stats: broadcast.stats,
      status: broadcast.status,
      sentAt: broadcast.sentAt,
      scheduledFor: broadcast.scheduledFor,
    });
  } catch (error) {
    console.error('Stats error:', error);
    res.status(500).json({ error: 'Failed to load stats: ' + error.message });
  }
});

// Get target users count based on filters
router.post('/preview/count', authenticate, async (req, res) => {
  try {
    const filters = req.body.filters || {};
    const query = buildUserQuery(filters);
    
    const count = await User.countDocuments(query);
    
    // Get sample users for preview
    const sampleUsers = await User.find(query)
      .limit(5)
      .select('userId username firstName lastName')
      .lean();

    res.json({
      count,
      sampleUsers: sampleUsers.map(u => ({
        userId: u.userId,
        displayName: u.firstName || u.username || `User ${u.userId}`,
        username: u.username,
      }))
    });
  } catch (error) {
    console.error('Preview count error:', error);
    res.status(500).json({ error: 'Failed to get user count: ' + error.message });
  }
});

// Helper: Build user query from filters
function buildUserQuery(filters) {
  const query = {};

  if (filters.sourceTypes && filters.sourceTypes.length > 0) {
    query['source.type'] = { $in: filters.sourceTypes };
  }

  if (filters.campaigns && filters.campaigns.length > 0) {
    query['source.campaign'] = { $in: filters.campaigns };
  }

  if (filters.includeUsers && filters.includeUsers.length > 0) {
    query.userId = { $in: filters.includeUsers };
  }

  if (filters.excludeUsers && filters.excludeUsers.length > 0) {
    query.userId = { $nin: filters.excludeUsers };
  }

  if (filters.registeredFrom || filters.registeredTo) {
    query.registeredAt = {};
    if (filters.registeredFrom) {
      query.registeredAt.$gte = new Date(filters.registeredFrom);
    }
    if (filters.registeredTo) {
      query.registeredAt.$lte = new Date(filters.registeredTo);
    }
  }

  if (filters.hasPurchases) {
    query.totalPurchases = { $gt: 0 };
  }

  if (filters.minPurchases > 0) {
    query.totalPurchases = { $gte: filters.minPurchases };
  }

  if (filters.minSpent > 0) {
    query.totalSpent = { $gte: filters.minSpent };
  }

  if (filters.isActive !== undefined) {
    query.isBanned = !filters.isActive;
  }

  if (filters.hasEsim) {
    query['esims.0'] = { $exists: true };
  }

  return query;
}

// Send broadcast function
async function sendBroadcast(broadcast) {
  try {
    broadcast.status = 'sending';
    await broadcast.save();

    const query = buildUserQuery(broadcast.filters || {});
    const users = await User.find(query).select('userId').lean();
    const total = users.length;

    broadcast.stats.total = total;
    broadcast.stats.pending = total;
    await broadcast.save();

    let sent = 0;
    let failed = 0;

    // Send to each user
    for (const user of users) {
      try {
        await sendMessageToUser(broadcast, user.userId);
        sent++;
        broadcast.stats.sent = sent;
        broadcast.stats.pending = total - sent - failed;
        
        // Add user result
        broadcast.userResults.push({
          userId: user.userId,
          status: 'sent',
          sentAt: new Date(),
        });
      } catch (error) {
        failed++;
        broadcast.stats.failed = failed;
        broadcast.userResults.push({
          userId: user.userId,
          status: 'failed',
          error: error.message,
        });
      }

      // Update every 10 messages
      if ((sent + failed) % 10 === 0) {
        await broadcast.save();
      }
    }

    broadcast.stats.delivered = sent - failed;
    broadcast.status = 'sent';
    broadcast.sentAt = new Date();
    await broadcast.save();

    // Remove from scheduled jobs
    if (scheduledJobs.has(broadcast._id.toString())) {
      scheduledJobs.delete(broadcast._id.toString());
    }

    console.log(`✅ Broadcast ${broadcast._id} sent to ${sent} users (${failed} failed)`);
  } catch (error) {
    console.error('Send broadcast error:', error);
    broadcast.status = 'failed';
    await broadcast.save();
  }
}

// Send message to a single user
async function sendMessageToUser(broadcast, userId) {
  try {
    const message = broadcast.message;
    const buttons = broadcast.buttons || [];
    
    let replyMarkup = null;
    if (buttons.length > 0) {
      const keyboardButtons = buttons.map(btn => {
        const emoji = btn.emoji || '';
        const text = `${emoji} ${btn.text}`.trim();
        return [{
          text,
          url: btn.url,
          callback_data: btn.callbackData,
        }];
      });
      
      replyMarkup = {
        inline_keyboard: keyboardButtons,
      };
    }

    // Send photo if exists
    if (broadcast.image && broadcast.image.fileId) {
      await bot.telegram.sendPhoto(userId, broadcast.image.fileId, {
        caption: message,
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      });
    } 
    // Send sticker if exists
    else if (broadcast.sticker && broadcast.sticker.fileId) {
      await bot.telegram.sendSticker(userId, broadcast.sticker.fileId);
      await bot.telegram.sendMessage(userId, message, {
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      });
    } 
    // Send plain text
    else {
      await bot.telegram.sendMessage(userId, message, {
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      });
    }

    return true;
  } catch (error) {
    console.error(`Failed to send to user ${userId}:`, error.message);
    throw error;
  }
}

// Schedule broadcast with persistence
function scheduleBroadcast(broadcast) {
  const now = Date.now();
  const scheduled = new Date(broadcast.scheduledFor).getTime();
  const delay = scheduled - now;
  
  // Store job ID
  const jobId = broadcast._id.toString();
  
  // Cancel existing job
  if (scheduledJobs.has(jobId)) {
    clearTimeout(scheduledJobs.get(jobId));
    scheduledJobs.delete(jobId);
  }
  
  if (delay > 0) {
    console.log(`⏰ Broadcast ${jobId} scheduled in ${Math.round(delay/60000)} minutes`);
    
    const timeout = setTimeout(async () => {
      try {
        // Refresh broadcast from DB to get latest state
        const freshBroadcast = await Broadcast.findById(jobId);
        if (freshBroadcast && freshBroadcast.status === 'scheduled') {
          await sendBroadcast(freshBroadcast);
        }
      } catch (error) {
        console.error(`Failed to send scheduled broadcast ${jobId}:`, error);
      } finally {
        scheduledJobs.delete(jobId);
      }
    }, delay);
    
    scheduledJobs.set(jobId, timeout);
  } else {
    // Send immediately if scheduled time is in the past
    console.log(`⏰ Broadcast ${jobId} scheduled in the past, sending now`);
    sendBroadcast(broadcast);
  }
}

// FIX: Export only the router
module.exports = router;