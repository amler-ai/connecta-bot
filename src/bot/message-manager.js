// backend/src/bot/message-manager.js
/**
 * Centralized message management system
 * Ensures clean UI by always deleting previous messages before sending new ones
 * 
 * This module handles the complete lifecycle of bot messages:
 * - Tracking the last message sent to each user
 * - Safely deleting previous messages before sending new ones
 * - Preventing UI stacking and message clutter
 * - Supporting both text and photo messages
 * - Hybrid edit/send strategy for optimal UX
 */

// Simple console logger (no external dependencies)
const logger = {
  debug: (...args) => { if (process.env.DEBUG === 'true') console.debug('[MessageManager]', ...args); },
  info: (...args) => console.info('[MessageManager]', ...args),
  warn: (...args) => console.warn('[MessageManager]', ...args),
  error: (...args) => console.error('[MessageManager]', ...args)
};

// Store last bot message ID per user (in-memory)
// Format: Map<userId, messageId>
const lastMessageMap = new Map();

// Store chat ID per user for cleanup operations
// Format: Map<userId, chatId>
const userChatMap = new Map();

// Store message timestamps to prevent race conditions
// Format: Map<userId, timestamp>
const messageTimestamps = new Map();

// Configuration
const CONFIG = {
  // Time to wait before allowing message deletion (ms)
  // Prevents race conditions on rapid button clicks
  DEBOUNCE_DELAY: 300,
  
  // Max messages to keep in history per user (for debugging)
  MAX_HISTORY: 5,
  
  // Whether to log message operations
  DEBUG: process.env.NODE_ENV === 'development' || process.env.DEBUG === 'true'
};

// Message history for debugging (limited per user)
const messageHistory = new Map();

/**
 * Get the last message ID for a user
 * @param {number|string} userId - Telegram user ID
 * @returns {number|null} The last message ID or null if not found
 */
function getLastMessageId(userId) {
  if (!userId) return null;
  const id = lastMessageMap.get(userId);
  if (CONFIG.DEBUG) {
    logger.debug(`getLastMessageId for ${userId}: ${id || 'none'}`);
  }
  return id || null;
}

/**
 * Set the last message ID for a user
 * @param {number|string} userId - Telegram user ID
 * @param {number} messageId - Telegram message ID
 */
function setLastMessageId(userId, messageId) {
  if (!userId || !messageId) {
    if (CONFIG.DEBUG) {
      logger.warn(`setLastMessageId called with invalid params: userId=${userId}, messageId=${messageId}`);
    }
    return;
  }
  
  const prevId = lastMessageMap.get(userId);
  lastMessageMap.set(userId, messageId);
  messageTimestamps.set(userId, Date.now());
  
  // Store in history for debugging
  if (CONFIG.DEBUG) {
    if (!messageHistory.has(userId)) {
      messageHistory.set(userId, []);
    }
    const history = messageHistory.get(userId);
    history.push({ messageId, timestamp: new Date().toISOString() });
    if (history.length > CONFIG.MAX_HISTORY) {
      history.shift();
    }
  }
  
  if (CONFIG.DEBUG) {
    logger.debug(`setLastMessageId for ${userId}: ${messageId} (was: ${prevId || 'none'})`);
  }
}

/**
 * Clear the last message ID for a user
 * @param {number|string} userId - Telegram user ID
 */
function clearLastMessageId(userId) {
  if (!userId) return;
  lastMessageMap.delete(userId);
  messageTimestamps.delete(userId);
  if (CONFIG.DEBUG) {
    logger.debug(`clearLastMessageId for ${userId}`);
  }
}

/**
 * Get the user's chat ID
 * @param {number|string} userId - Telegram user ID
 * @returns {number|null} The chat ID or null if not found
 */
function getUserChatId(userId) {
  if (!userId) return null;
  return userChatMap.get(userId) || null;
}

/**
 * Set the user's chat ID
 * @param {number|string} userId - Telegram user ID
 * @param {number} chatId - Telegram chat ID
 */
function setUserChatId(userId, chatId) {
  if (!userId || !chatId) return;
  userChatMap.set(userId, chatId);
  if (CONFIG.DEBUG) {
    logger.debug(`setUserChatId for ${userId}: ${chatId}`);
  }
}

/**
 * Check if we should debounce message operations for a user
 * @param {number|string} userId - Telegram user ID
 * @returns {boolean} True if operation should be debounced
 */
function shouldDebounce(userId) {
  if (!userId) return false;
  const lastTime = messageTimestamps.get(userId);
  if (!lastTime) return false;
  return (Date.now() - lastTime) < CONFIG.DEBOUNCE_DELAY;
}

/**
 * Safely delete the last bot message for a user
 * @param {Object} ctx - Telegraf context object
 * @param {Object} options - Options for deletion
 * @param {boolean} options.force - Force deletion even if debounce is active
 * @param {boolean} options.silent - Don't log errors
 * @returns {Promise<boolean>} True if message was deleted, false otherwise
 */
async function safeDeleteLast(ctx, options = {}) {
  const { force = false, silent = false } = options;
  const userId = ctx.from?.id || ctx.chat?.id;
  
  if (!userId) {
    if (CONFIG.DEBUG && !silent) {
      logger.warn('safeDeleteLast called without userId');
    }
    return false;
  }

  // Debounce rapid operations
  if (!force && shouldDebounce(userId)) {
    if (CONFIG.DEBUG) {
      logger.debug(`safeDeleteLast debounced for ${userId}`);
    }
    return false;
  }

  const lastId = lastMessageMap.get(userId);
  if (!lastId) {
    if (CONFIG.DEBUG) {
      logger.debug(`safeDeleteLast: no stored message for ${userId}`);
    }
    return false;
  }

  const chatId = userChatMap.get(userId) || ctx.chat?.id || userId;
  
  try {
    await ctx.telegram.deleteMessage(chatId, lastId);
    lastMessageMap.delete(userId);
    messageTimestamps.delete(userId);
    
    if (CONFIG.DEBUG && !silent) {
      logger.debug(`safeDeleteLast: deleted message ${lastId} for ${userId}`);
    }
    return true;
  } catch (err) {
    // Message already deleted or not found - ignore and clear tracking
    if (err.code === 400) {
      // "Bad Request: message to delete not found" or similar
      lastMessageMap.delete(userId);
      messageTimestamps.delete(userId);
      
      if (CONFIG.DEBUG && !silent) {
        logger.debug(`safeDeleteLast: message ${lastId} already deleted for ${userId}`);
      }
      return true; // It's effectively deleted
    }
    
    // Log other errors but don't throw
    if (!silent) {
      logger.error(`safeDeleteLast error for ${userId}:`, {
        error: err.message,
        code: err.code,
        chatId,
        messageId: lastId
      });
    }
    return false;
  }
}

/**
 * Delete all tracked messages for a user
 * @param {Object} ctx - Telegraf context object
 * @param {Object} options - Options for deletion
 * @param {boolean} options.silent - Don't log errors
 * @returns {Promise<number>} Number of messages deleted
 */
async function deleteAllUserMessages(ctx, options = {}) {
  const { silent = false } = options;
  const userId = ctx.from?.id || ctx.chat?.id;
  
  if (!userId) return 0;
  
  const chatId = userChatMap.get(userId) || ctx.chat?.id || userId;
  const messageIds = [];
  
  // Get all tracked message IDs for this user
  const lastId = lastMessageMap.get(userId);
  if (lastId) {
    messageIds.push(lastId);
  }
  
  // Also check history if available
  if (messageHistory.has(userId)) {
    const history = messageHistory.get(userId);
    for (const entry of history) {
      if (entry.messageId && !messageIds.includes(entry.messageId)) {
        messageIds.push(entry.messageId);
      }
    }
  }
  
  let deleted = 0;
  for (const msgId of messageIds) {
    try {
      await ctx.telegram.deleteMessage(chatId, msgId);
      deleted++;
    } catch (_) {
      // Message already deleted or not found
    }
  }
  
  // Clear all tracking
  clearUserMessages(userId);
  
  if (CONFIG.DEBUG && !silent) {
    logger.debug(`deleteAllUserMessages: deleted ${deleted} messages for ${userId}`);
  }
  
  return deleted;
}

/**
 * Send a message with automatic cleanup of previous messages
 * @param {Object} ctx - Telegraf context object
 * @param {string|Object} content - Message text or photo content
 * @param {Object} extra - Additional options for the message
 * @param {Object} options - Send options
 * @param {boolean} options.skipDelete - Skip deleting previous message
 * @param {boolean} options.deleteCurrent - Delete the current callback message
 * @returns {Promise<Object>} The sent message object
 */
async function sendCleanMessage(ctx, content, extra = {}, options = {}) {
  const { skipDelete = false, deleteCurrent = true } = options;
  const userId = ctx.from?.id || ctx.chat?.id;
  
  if (!userId) {
    // Fallback: send without cleanup
    if (typeof content === 'string') {
      return ctx.reply(content, { parse_mode: 'HTML', ...extra });
    }
    return ctx.replyWithPhoto(content, extra);
  }

  // Store chat ID for future cleanup
  const chatId = ctx.chat?.id || userId;
  setUserChatId(userId, chatId);

  // Delete previous message unless skipped
  if (!skipDelete) {
    await safeDeleteLast(ctx);
  }

  // Delete current callback message if requested
  if (deleteCurrent && ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }

  // Send the new message
  let sentMessage;
  try {
    if (typeof content === 'string') {
      sentMessage = await ctx.reply(content, { parse_mode: 'HTML', ...extra });
    } else {
      // For photo or other media
      sentMessage = await ctx.replyWithPhoto(content, extra);
    }
  } catch (err) {
    logger.error(`sendCleanMessage failed for ${userId}:`, err);
    // Try one more time without extra formatting
    if (typeof content === 'string') {
      sentMessage = await ctx.reply(content);
    } else {
      sentMessage = await ctx.replyWithPhoto(content);
    }
  }

  // Store the new message ID
  if (sentMessage?.message_id) {
    setLastMessageId(userId, sentMessage.message_id);
  }

  return sentMessage;
}

/**
 * Send a photo with automatic cleanup of previous messages
 * @param {Object} ctx - Telegraf context object
 * @param {Object} photo - Photo object (source, url, etc.)
 * @param {Object} extra - Additional options (caption, reply_markup, etc.)
 * @param {Object} options - Send options
 * @param {boolean} options.skipDelete - Skip deleting previous message
 * @param {boolean} options.deleteCurrent - Delete the current callback message
 * @returns {Promise<Object>} The sent message object
 */
async function sendCleanPhoto(ctx, photo, extra = {}, options = {}) {
  const { skipDelete = false, deleteCurrent = true } = options;
  const userId = ctx.from?.id || ctx.chat?.id;
  
  if (!userId) {
    return ctx.replyWithPhoto(photo, extra);
  }

  const chatId = ctx.chat?.id || userId;
  setUserChatId(userId, chatId);

  // Delete previous message unless skipped
  if (!skipDelete) {
    await safeDeleteLast(ctx);
  }

  // Delete current callback message if requested
  if (deleteCurrent && ctx.callbackQuery?.message) {
    try {
      await ctx.deleteMessage();
    } catch (_) {}
  }

  // Send the new photo
  const sentMessage = await ctx.replyWithPhoto(photo, extra);

  // Store the new message ID
  if (sentMessage?.message_id) {
    setLastMessageId(userId, sentMessage.message_id);
  }

  return sentMessage;
}

/**
 * Edit an existing message or send a new one with cleanup
 * This is a hybrid approach - tries to edit first, falls back to delete+send
 * @param {Object} ctx - Telegraf context object
 * @param {string} text - Message text
 * @param {Object} extra - Additional options
 * @param {Object} options - Edit options
 * @param {boolean} options.forceNew - Force sending new message instead of editing
 * @param {boolean} options.keepPrevious - Don't delete previous message on fallback
 * @returns {Promise<Object>} The edited or sent message object
 */
async function editOrSendClean(ctx, text, extra = {}, options = {}) {
  const { forceNew = false, keepPrevious = false } = options;
  const userId = ctx.from?.id || ctx.chat?.id;
  
  if (!userId) {
    return ctx.reply(text, { parse_mode: 'HTML', ...extra });
  }

  const chatId = ctx.chat?.id || userId;
  setUserChatId(userId, chatId);

  // Try to edit existing message first (unless forced new)
  if (!forceNew && ctx.callbackQuery?.message) {
    try {
      const edited = await ctx.editMessageText(text, { parse_mode: 'HTML', ...extra });
      // Update stored message ID
      if (edited?.message_id) {
        setLastMessageId(userId, edited.message_id);
      }
      return edited;
    } catch (err) {
      // If edit fails (message too old, unchanged, etc.), fall through to send new
      if (CONFIG.DEBUG) {
        logger.debug(`editOrSendClean: edit failed for ${userId}, falling back to send`, err.message);
      }
      
      // Delete the old message if it exists and we're not keeping it
      if (!keepPrevious) {
        await safeDeleteLast(ctx);
        try {
          await ctx.deleteMessage();
        } catch (_) {}
      }
    }
  } else {
    // No callback query or forced new - delete previous and send new
    if (!keepPrevious) {
      await safeDeleteLast(ctx);
    }
  }

  // Send new message
  const sentMessage = await ctx.reply(text, { parse_mode: 'HTML', ...extra });
  if (sentMessage?.message_id) {
    setLastMessageId(userId, sentMessage.message_id);
  }
  return sentMessage;
}

/**
 * Edit caption of a photo message, or send a new one with cleanup
 * @param {Object} ctx - Telegraf context object
 * @param {string} text - Caption text
 * @param {Object} extra - Additional options
 * @param {Object} options - Edit options
 * @returns {Promise<Object>} The edited or sent message object
 */
async function editCaptionOrSendClean(ctx, text, extra = {}, options = {}) {
  const userId = ctx.from?.id || ctx.chat?.id;
  
  if (!userId) {
    return ctx.reply(text, { parse_mode: 'HTML', ...extra });
  }

  // Try to edit caption if we have a photo message
  if (ctx.callbackQuery?.message?.photo) {
    try {
      const edited = await ctx.editMessageCaption(text, { parse_mode: 'HTML', ...extra });
      if (edited?.message_id) {
        setLastMessageId(userId, edited.message_id);
      }
      return edited;
    } catch (err) {
      // If edit fails, fall back to send
      if (CONFIG.DEBUG) {
        logger.debug(`editCaptionOrSendClean: edit failed for ${userId}`, err.message);
      }
    }
  }
  
  // Send new message with cleanup
  return sendCleanMessage(ctx, text, extra, options);
}

/**
 * Clear all tracking for a user
 * @param {number|string} userId - Telegram user ID
 */
function clearUserMessages(userId) {
  if (!userId) return;
  lastMessageMap.delete(userId);
  userChatMap.delete(userId);
  messageTimestamps.delete(userId);
  messageHistory.delete(userId);
  
  if (CONFIG.DEBUG) {
    logger.debug(`clearUserMessages for ${userId}`);
  }
}

/**
 * Get message statistics for a user (for debugging)
 * @param {number|string} userId - Telegram user ID
 * @returns {Object} Statistics object
 */
function getUserMessageStats(userId) {
  if (!userId) return null;
  
  return {
    lastMessageId: lastMessageMap.get(userId) || null,
    chatId: userChatMap.get(userId) || null,
    lastTimestamp: messageTimestamps.get(userId) || null,
    history: messageHistory.get(userId) || [],
    hasMessages: lastMessageMap.has(userId) || messageHistory.has(userId)
  };
}

/**
 * Get all tracked user IDs (for debugging)
 * @returns {Array} Array of user IDs
 */
function getAllTrackedUsers() {
  return Array.from(lastMessageMap.keys());
}

/**
 * Clean up old message tracking (prevent memory leaks)
 * @param {number} maxAge - Maximum age in milliseconds (default: 1 hour)
 * @returns {number} Number of entries cleaned up
 */
function cleanupOldTracking(maxAge = 3600000) {
  const now = Date.now();
  let cleaned = 0;
  
  for (const [userId, timestamp] of messageTimestamps) {
    if (now - timestamp > maxAge) {
      clearUserMessages(userId);
      cleaned++;
    }
  }
  
  if (CONFIG.DEBUG && cleaned > 0) {
    logger.debug(`cleanupOldTracking: removed ${cleaned} stale entries`);
  }
  
  return cleaned;
}

// Run cleanup every 10 minutes
setInterval(() => {
  const cleaned = cleanupOldTracking();
  if (cleaned > 0) {
    logger.debug(`Auto-cleanup: removed ${cleaned} stale entries`);
  }
}, 600000); // 10 minutes

module.exports = {
  // Core functions
  getLastMessageId,
  setLastMessageId,
  clearLastMessageId,
  safeDeleteLast,
  deleteAllUserMessages,
  clearUserMessages,
  
  // Chat management
  getUserChatId,
  setUserChatId,
  
  // Send functions
  sendCleanMessage,
  sendCleanPhoto,
  editOrSendClean,
  editCaptionOrSendClean,
  
  // Debug utilities
  getUserMessageStats,
  getAllTrackedUsers,
  cleanupOldTracking,
  shouldDebounce,
  
  // Internal maps (for advanced use)
  lastMessageMap,
  userChatMap,
  messageTimestamps,
  messageHistory,
  
  // Configuration
  CONFIG
};