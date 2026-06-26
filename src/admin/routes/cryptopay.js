// backend/src/admin/routes/cryptopay.js
const express = require('express');
const router = express.Router();
const CryptoPayService = require('../../services/cryptopay');
const UserService = require('../../bot/services/user');
const PendingPayment = require('../../models/PendingPayment');
const { processOrder } = require('../../bot/handlers/purchase');

router.post('/webhook', async (req, res) => {
  try {
    const signature = req.headers['crypto-pay-api-signature'];
    
    if (!signature) {
      console.warn('⚠️ Missing signature header');
      return res.status(200).json({ ok: false, error: 'missing_signature' });
    }

    const rawBody = req.rawBody || JSON.stringify(req.body);
    const isValid = CryptoPayService.verifyWebhook(rawBody, signature);
    
    if (!isValid) {
      console.warn('⚠️ Invalid webhook signature');
      return res.status(200).json({ ok: false, error: 'invalid_signature' });
    }

    const update = req.body;
    const { update_type, payload } = update;

    if (update_type === 'invoice_paid') {
      const invoice = CryptoPayService.normalizeInvoice(payload);
      const invoiceId = invoice.invoice_id;
      const status = invoice.status;

      if (status !== 'paid') {
        return res.status(200).json({ ok: true });
      }

      let pending = await PendingPayment.findOne({
        cryptoPayInvoiceId: String(invoiceId),
        processed: false,
      });

      if (!pending && invoice.payload) {
        try {
          const payloadData = typeof invoice.payload === 'string' 
            ? JSON.parse(invoice.payload) 
            : invoice.payload;
          pending = await PendingPayment.findOne({
            orderId: String(payloadData.externalId || payloadData.orderId),
            processed: false,
          });
        } catch (_) {}
      }

      if (!pending) {
        console.warn(`No pending record for invoice ${invoiceId}`);
        return res.status(200).json({ ok: true });
      }

      pending.processed = true;
      pending.paidAt = new Date();
      pending.paidAsset = invoice.paid_asset || invoice.asset || 'crypto';
      pending.paidAmount = invoice.paid_amount || invoice.amount || String(pending.amount);
      await pending.save();

      const { userId, amount, type, meta } = pending;

      if (type === 'balance_topup') {
        await UserService.addToBalance(
          userId,
          amount,
          `Пополнение баланса ${amount} ₽ (Crypto Pay)`,
          'deposit',
          'crypto_pay'
        );

        try {
          const { bot } = require('../../bot');
          const { Markup } = require('telegraf');
          const user = await UserService.getUser(userId);
          
          await bot.telegram.sendMessage(
            userId,
            `✅ Оплата получена!\n\nВаш баланс пополнен на <b>${amount.toLocaleString('ru-RU')} ₽</b>.\n` +
            `Текущий баланс: <b>${user.balance.toLocaleString('ru-RU')} ₽</b>`,
            {
              parse_mode: 'HTML',
              ...Markup.inlineKeyboard([
                [Markup.button.callback('💰 Мой баланс', 'balance')],
                [Markup.button.callback('✦ Выбрать тариф', 'new_esim')],
              ]),
            }
          );
        } catch (notifyErr) {
          console.warn('Could not notify user:', notifyErr.message);
        }
      } 
      else if (type === 'esim_purchase') {
        try {
          const productId = meta?.productId;
          const dataLimit = meta?.dataLimit || '0';
          const tariffPrice = meta?.tariffPrice || 0;
          const issuanceFee = meta?.issuanceFee || 0;
          const totalPrice = tariffPrice + issuanceFee;

          const { bot } = require('../../bot');
          const mockCtx = {
            from: { id: userId },
            reply: async (text, extra) => {
              return bot.telegram.sendMessage(userId, text, extra);
            },
            replyWithPhoto: async (photo, extra) => {
              return bot.telegram.sendPhoto(userId, photo, extra);
            }
          };

          await processOrder(mockCtx, userId, productId, dataLimit, 
            tariffPrice, issuanceFee, totalPrice, 'crypto_pay');
        } catch (err) {
          console.error('Failed to process eSIM purchase:', err);
          await UserService.addToBalance(
            userId,
            amount,
            `Возврат за неактивированный eSIM (${amount} ₽)`,
            'refund',
            'crypto_pay'
          );
        }
      }
    }

    return res.status(200).json({ ok: true });

  } catch (err) {
    console.error('Crypto Pay webhook error:', err);
    return res.status(200).json({ ok: false, error: 'server_error' });
  }
});

module.exports = router;