// backend/src/services/cryptopay.js
const axios = require('axios');
const crypto = require('crypto');

const CRYPTO_PAY_BASE_URL = 'https://pay.crypt.bot/api';

class CryptoPayService {
  constructor() {
    this.apiToken = process.env.CRYPTO_PAY_API_TOKEN;
    if (!this.apiToken) {
      throw new Error('CRYPTO_PAY_API_TOKEN is required');
    }

    this.client = axios.create({
      baseURL: CRYPTO_PAY_BASE_URL,
      headers: {
        'Crypto-Pay-API-Token': this.apiToken,
        'Content-Type': 'application/json',
      },
      timeout: 15000,
    });

    this.client.interceptors.response.use(
      (res) => {
        if (res.data && res.data.ok === false) {
          const error = res.data.error;
          const err = new Error(error?.name || 'Crypto Pay API error');
          err.code = error?.code;
          err.response = res;
          return Promise.reject(err);
        }
        return res;
      },
      (err) => {
        console.error('Crypto Pay API error:', err.response?.status);
        return Promise.reject(err);
      }
    );

    this.ratesCache = null;
    this.ratesCacheTime = null;
    this.ratesCacheDuration = 60000;
  }

  normalizeAcceptedAssets(accepted_assets) {
    if (!accepted_assets) return [];
    if (Array.isArray(accepted_assets)) {
      return accepted_assets.map(s => String(s).trim()).filter(Boolean);
    }
    if (typeof accepted_assets === 'string') {
      return accepted_assets.split(',').map(s => s.trim()).filter(Boolean);
    }
    return [];
  }

  normalizeInvoice(invoice) {
    if (!invoice) return null;
    const normalized = { ...invoice };
    normalized.accepted_assets = this.normalizeAcceptedAssets(invoice.accepted_assets);
    if (invoice.amount) normalized.amount = String(invoice.amount);
    if (invoice.paid_amount) normalized.paid_amount = String(invoice.paid_amount);
    if (invoice.fee_amount) normalized.fee_amount = String(invoice.fee_amount);
    if (invoice.invoice_id) normalized.invoice_id = Number(invoice.invoice_id);
    return normalized;
  }

  async getMe() {
    const res = await this.client.get('/getMe');
    return res.data.result;
  }

  async getBalance() {
    try {
      const res = await this.client.get('/getBalance');
      return res.data.result;
    } catch (error) {
      console.error('Failed to get balance:', error.message);
      return null;
    }
  }

  async createFiatInvoice({
    fiat = 'RUB',
    amount,
    accepted_assets = 'USDT,TON,BTC,ETH,LTC,BNB,TRX,USDC',
    description,
    hidden_message,
    payload,
    expires_in = 3600,
    allow_comments = true,
    allow_anonymous = true,
    paid_btn_name,
    paid_btn_url,
  }) {
    const params = {
      currency_type: 'fiat',
      fiat,
      amount: String(amount),
      accepted_assets,
      description: description || 'Payment',
      allow_comments,
      allow_anonymous,
      expires_in,
    };

    if (hidden_message) params.hidden_message = hidden_message;
    if (payload) params.payload = payload;
    if (paid_btn_name) params.paid_btn_name = paid_btn_name;
    if (paid_btn_url) params.paid_btn_url = paid_btn_url;

    const res = await this.client.post('/createInvoice', params);
    return this.normalizeInvoice(res.data.result);
  }

  async getInvoiceById(invoiceId) {
    const params = { invoice_ids: String(invoiceId) };
    const res = await this.client.get('/getInvoices', { params });
    return res.data.result?.items?.[0] || null;
  }

  async getExchangeRates() {
    const now = Date.now();
    if (this.ratesCache && this.ratesCacheTime && 
        (now - this.ratesCacheTime) < this.ratesCacheDuration) {
      return this.ratesCache;
    }

    try {
      const res = await this.client.get('/getExchangeRates');
      this.ratesCache = res.data.result;
      this.ratesCacheTime = now;
      return this.ratesCache;
    } catch (error) {
      if (this.ratesCache) {
        console.warn('⚠️ Using cached exchange rates');
        return this.ratesCache;
      }
      throw error;
    }
  }

  async getExchangeRate(asset, fiat = 'USD') {
    try {
      const rates = await this.getExchangeRates();
      if (!rates || !Array.isArray(rates)) return null;
      return rates.find(r => r.source === asset && r.target === fiat) || null;
    } catch (error) {
      console.error('Error getting exchange rate:', error.message);
      return null;
    }
  }

  verifyWebhook(rawBody, signature) {
    if (!this.apiToken || !signature) return false;

    const secret = crypto.createHash('sha256').update(this.apiToken).digest();
    const checkString = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody);
    const hmac = crypto.createHmac('sha256', secret).update(checkString).digest('hex');
    
    return hmac === signature;
  }

  isInvoicePaid(invoice) {
    return invoice?.status === 'paid';
  }

  getBotInvoiceUrl(invoice) {
    return invoice?.bot_invoice_url || invoice?.pay_url || null;
  }

  getAcceptedAssets(invoice) {
    return this.normalizeAcceptedAssets(invoice?.accepted_assets);
  }
}

module.exports = new CryptoPayService();