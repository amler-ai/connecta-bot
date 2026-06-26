// backend/src/bot/services/mobimatter.dev.js
const qr = require('qrcode');
const SettingsService = require('../../services/settings');

let devEnabledProductIds = new Set();

// 🔥 REAL RUB PRICES (not USD-based, no conversion needed)
const DEV_PRODUCTS = [
  // ── Main eSIM products (realtime) ──────────────────────────
  {
    productId: 'dev_ru_12gb',
    productTitle: '[TEST] Россия 12 ГБ',
    productFamilyName: '[TEST] Россия',
    providerName: 'TEST Provider RU',
    productCategory: 'esim_realtime',
    retailPrice: 1299,  // REAL price in RUB
    priceRub: 1299,     // REAL price in RUB
    countries: ['RU'], 
    dataLimit: '12', 
    dataUnit: 'GB',
    productDetails: [
      { name: 'PLAN_DATA_LIMIT', value: '12' }, 
      { name: 'PLAN_DATA_UNIT', value: 'GB' },
      { name: 'PLAN_VALIDITY', value: '720' }, 
      { name: 'PLAN_TITLE', value: '[TEST] Россия 12 ГБ' }
    ]
  },
  {
    productId: 'dev_ru_24gb',
    productTitle: '[TEST] Россия 24 ГБ',
    productFamilyName: '[TEST] Россия',
    providerName: 'TEST Provider RU',
    productCategory: 'esim_realtime',
    retailPrice: 1799,
    priceRub: 1799,
    countries: ['RU'], 
    dataLimit: '24', 
    dataUnit: 'GB',
    productDetails: [
      { name: 'PLAN_DATA_LIMIT', value: '24' }, 
      { name: 'PLAN_DATA_UNIT', value: 'GB' },
      { name: 'PLAN_VALIDITY', value: '720' }, 
      { name: 'PLAN_TITLE', value: '[TEST] Россия 24 ГБ' }
    ]
  },
  {
    productId: 'dev_ru_36gb',
    productTitle: '[TEST] Россия 36 ГБ',
    productFamilyName: '[TEST] Россия',
    providerName: 'TEST Provider RU',
    productCategory: 'esim_realtime',
    retailPrice: 2299,
    priceRub: 2299,
    countries: ['RU'], 
    dataLimit: '36', 
    dataUnit: 'GB',
    productDetails: [
      { name: 'PLAN_DATA_LIMIT', value: '36' }, 
      { name: 'PLAN_DATA_UNIT', value: 'GB' },
      { name: 'PLAN_VALIDITY', value: '720' }, 
      { name: 'PLAN_TITLE', value: '[TEST] Россия 36 ГБ' }
    ]
  },
  {
    productId: 'dev_ru_50gb',
    productTitle: '[TEST] Россия 50 ГБ',
    productFamilyName: '[TEST] Россия',
    providerName: 'TEST Provider RU',
    productCategory: 'esim_realtime',
    retailPrice: 3399,
    priceRub: 3399,
    countries: ['RU'], 
    dataLimit: '50', 
    dataUnit: 'GB',
    productDetails: [
      { name: 'PLAN_DATA_LIMIT', value: '50' }, 
      { name: 'PLAN_DATA_UNIT', value: 'GB' },
      { name: 'PLAN_VALIDITY', value: '720' }, 
      { name: 'PLAN_TITLE', value: '[TEST] Россия 50 ГБ' }
    ]
  },
  // ── Add-on / Top-up products ──────────────────────────────
  // These are ONLY shown in top-up flow, NOT in main tariff selection
  {
    productId: 'dev_ru_5gb_addon',
    productTitle: '[TEST] +5 ГБ',
    productFamilyName: '[TEST] Россия Addon',
    providerName: 'TEST Provider RU',
    productCategory: 'esim_addon',
    retailPrice: 699,
    priceRub: 699,
    countries: ['RU'], 
    dataLimit: '5', 
    dataUnit: 'GB',
    productDetails: [
      { name: 'PLAN_DATA_LIMIT', value: '5' }, 
      { name: 'PLAN_DATA_UNIT', value: 'GB' },
      { name: 'PLAN_VALIDITY', value: '360' }, 
      { name: 'PLAN_TITLE', value: '[TEST] +5 ГБ' }
    ]
  },
  {
    productId: 'dev_ru_12gb_addon',
    productTitle: '[TEST] +12 ГБ',
    productFamilyName: '[TEST] Россия Addon',
    providerName: 'TEST Provider RU',
    productCategory: 'esim_addon',
    retailPrice: 1099,
    priceRub: 1099,
    countries: ['RU'], 
    dataLimit: '12', 
    dataUnit: 'GB',
    productDetails: [
      { name: 'PLAN_DATA_LIMIT', value: '12' }, 
      { name: 'PLAN_DATA_UNIT', value: 'GB' },
      { name: 'PLAN_VALIDITY', value: '720' }, 
      { name: 'PLAN_TITLE', value: '[TEST] +12 ГБ' }
    ]
  },
  {
    productId: 'dev_ru_24gb_addon',
    productTitle: '[TEST] +24 ГБ',
    productFamilyName: '[TEST] Россия Addon',
    providerName: 'TEST Provider RU',
    productCategory: 'esim_addon',
    retailPrice: 1599,
    priceRub: 1599,
    countries: ['RU'], 
    dataLimit: '24', 
    dataUnit: 'GB',
    productDetails: [
      { name: 'PLAN_DATA_LIMIT', value: '24' }, 
      { name: 'PLAN_DATA_UNIT', value: 'GB' },
      { name: 'PLAN_VALIDITY', value: '720' }, 
      { name: 'PLAN_TITLE', value: '[TEST] +24 ГБ' }
    ]
  }
];

// Track simulated packages per orderId for realistic FIFO usage display
const orderPackages = new Map();

class MobiMatterDevService {
  constructor() {
    this.simulateOrder = true;
    this.fakeBalance = 10000;
    this.skipEmail = true;
    this.mockProducts = DEV_PRODUCTS;

    this.loadEnabledProducts().catch(() => {
      this.mockProducts.forEach(p => devEnabledProductIds.add(p.productId));
    });
    this.loadSettings();
    console.log('🔧 DEV MODE — реальные цены (тестовые тарифы)');
    console.log('   📊 12 ГБ → 1299 ₽');
    console.log('   📊 24 ГБ → 1799 ₽');
    console.log('   📊 36 ГБ → 2299 ₽');
    console.log('   📊 50 ГБ → 3399 ₽');
    console.log('   📊 +5 ГБ → 699 ₽ (addon)');
    console.log('   📊 +12 ГБ → 1099 ₽ (addon)');
    console.log('   📊 +24 ГБ → 1599 ₽ (addon)');
  }

  async loadSettings() {
    try {
      const features = await SettingsService.getDevFeatures();
      this.simulateOrder = features.simulateOrders !== false;
      this.fakeBalance = features.fakeBalance || 10000;
      this.skipEmail = features.skipEmail !== false;
    } catch (_) {}
  }

  async refreshSettings() {
    await this.loadSettings();
  }

  async loadEnabledProducts() {
    try {
      const ProductSetting = require('../../models/ProductSetting');
      const settings = await ProductSetting.find({ enabled: true });
      devEnabledProductIds = new Set(settings.map(s => s.productId));

      for (const product of this.mockProducts) {
        const exists = await ProductSetting.findOne({ productId: product.productId });
        if (!exists) {
          await ProductSetting.create({ productId: product.productId, enabled: true });
          devEnabledProductIds.add(product.productId);
        }
      }
    } catch (_) {
      this.mockProducts.forEach(p => devEnabledProductIds.add(p.productId));
    }
  }

  isProductEnabled(productId) {
    return devEnabledProductIds.has(productId);
  }

  async toggleProductEnabled(productId, enabled) {
    if (enabled) devEnabledProductIds.add(productId);
    else devEnabledProductIds.delete(productId);

    try {
      const ProductSetting = require('../../models/ProductSetting');
      let s = await ProductSetting.findOne({ productId });
      if (s) { s.enabled = enabled; await s.save(); }
      else { s = await ProductSetting.create({ productId, enabled }); }
      return s;
    } catch (_) {
      return { productId, enabled };
    }
  }

  async getProductsForAdmin() {
    await this.refreshSettings();
    await this.loadEnabledProducts();
    return this.mockProducts.map(p => ({
      ...p,
      priceRub: p.priceRub || p.retailPrice,
      enabled: this.isProductEnabled(p.productId),
      countryList: p.countries || []
    }));
  }

  /**
   * Get products for the bot's main tariff selection menu.
   * ⚠️ IMPORTANT: Only return realtime products, NOT addons!
   * Addons are ONLY shown in the top-up flow.
   */
  async getBotProducts() {
    await this.refreshSettings();
    await this.loadEnabledProducts();
    
    // 🔥 Filter out addon products — only return realtime
    const realtimeProducts = this.mockProducts.filter(p => {
      const category = (p.productCategory || '').toLowerCase();
      // Exclude addon/topup products
      return !category.includes('addon') && !category.includes('topup');
    });

    return realtimeProducts
      .filter(p => this.isProductEnabled(p.productId))
      .map(p => ({
        ...p,
        dataLimit: p.dataLimit,
        priceRub: p.priceRub || p.retailPrice,
        enabled: true,
        countryList: p.countries || []
      }))
      .sort((a, b) => parseInt(a.dataLimit) - parseInt(b.dataLimit));
  }

  /**
   * Get ALL products including addons (for admin panel and top-up flow).
   */
  async getAllProducts() {
    await this.refreshSettings();
    await this.loadEnabledProducts();
    return this.mockProducts
      .filter(p => this.isProductEnabled(p.productId))
      .map(p => ({
        ...p,
        dataLimit: p.dataLimit,
        priceRub: p.priceRub || p.retailPrice,
        enabled: true,
        countryList: p.countries || []
      }))
      .sort((a, b) => parseInt(a.dataLimit) - parseInt(b.dataLimit));
  }

  async getProduct(productId) {
    return this.mockProducts.find(p => p.productId === productId) || null;
  }

  async getAvailableCountries() {
    return ['RU'];
  }

  async createOrder(productId, productCategory = 'esim_realtime', addOnOrderId = null) {
    await this.refreshSettings();
    if (!this.simulateOrder) throw new Error('DEV: симуляция заказов отключена');
    if (!this.isProductEnabled(productId)) throw new Error('Тариф недоступен');

    const orderId = `DEV_${Date.now()}_${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const product = this.mockProducts.find(p => p.productId === productId);
    const dataLimitGb = parseInt(product?.dataLimit || '12');

    // Track package for this order
    const pkg = {
      orderId,
      parentOrderId: addOnOrderId,
      productId,
      totalAllowanceMb: dataLimitGb * 1024,
      usedMb: 0,
      expirationDate: new Date(Date.now() + 30 * 86400000).toISOString(),
      createdAt: new Date().toISOString()
    };

    if (addOnOrderId) {
      // Add package to parent order
      const existing = orderPackages.get(addOnOrderId) || [];
      existing.push(pkg);
      orderPackages.set(addOnOrderId, existing);
    } else {
      orderPackages.set(orderId, [pkg]);
    }

    return {
      orderId, productId, productCategory,
      orderState: 'Created', createdAt: new Date().toISOString()
    };
  }

  async completeOrder(orderId) {
    await this.refreshSettings();
    if (!this.simulateOrder) throw new Error('DEV: симуляция заказов отключена');
    return { orderId, orderState: 'Completed', completedAt: new Date().toISOString() };
  }

  async getOrder(orderId) {
    const lpaValue = `LPA:1$smdp.test.connecta$${orderId.replace('DEV_', '')}`;
    let qrDataUrl = null;
    try {
      qrDataUrl = await qr.toDataURL(lpaValue, { width: 300, margin: 2 });
    } catch (_) {}

    return {
      orderId,
      orderLineItem: {
        oneClickInstall: {
          ios: `https://esimsetup.apple.com/esim_qrcode_provisioning?carddata=${encodeURIComponent(lpaValue)}`,
          android: `https://esimsetup.android.com/esim_qrcode_provisioning?carddata=${encodeURIComponent(lpaValue)}`
        },
        lineItemDetails: [
          { name: 'LOCAL_PROFILE_ASSISTANT', value: lpaValue },
          { name: 'QR_CODE', value: qrDataUrl },
          { name: 'ICCID', value: `8931010000${orderId.slice(-10).replace(/[^0-9]/g, '0')}` },
          { name: 'PROFILE_NAME', value: '[TEST] Connecta eSIM' }
        ]
      }
    };
  }

  async getUsage(orderId) {
    // Return all packages for this order (simulates FIFO multi-package view)
    const packages = orderPackages.get(orderId) || [];

    if (packages.length === 0) {
      // Default if no tracking data
      const totalMb = 12 * 1024;
      const usedMb = Math.floor(Math.random() * totalMb * 0.2); // 0-20% used
      return {
        packages: [{
          totalAllowanceMb: totalMb,
          usedMb,
          expirationDate: new Date(Date.now() + 30 * 86400000).toISOString(),
          status: 'ACTIVE'
        }]
      };
    }

    // Simulate FIFO: slightly consume from earliest-expiry package
    const sorted = [...packages].sort((a, b) => new Date(a.expirationDate) - new Date(b.expirationDate));
    // Add minor random consumption to first package
    if (sorted[0]) {
      sorted[0].usedMb = Math.min(sorted[0].totalAllowanceMb, sorted[0].usedMb + Math.floor(Math.random() * 50));
    }

    return { packages: sorted.map(p => ({ ...p, status: 'ACTIVE' })) };
  }

  async getWalletBalance() {
    await this.refreshSettings();
    return { balance: this.fakeBalance, currency: 'USD', available: this.fakeBalance };
  }

  async checkRefundEligibility(orderId) {
    return { isEligible: true, fee: 0, reason: 'DEV — всегда доступен' };
  }

  async refundOrder(orderId) {
    orderPackages.delete(orderId);
    return { success: true, refundId: `REF_${orderId}` };
  }

  async generateQRCode(lpaString) {
    try {
      return await qr.toDataURL(lpaString, { width: 300, margin: 2 });
    } catch (_) { return null; }
  }

  async sendOrderEmail() {
    return { success: true, skipped: true };
  }
}

module.exports = new MobiMatterDevService();