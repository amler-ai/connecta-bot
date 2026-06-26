// backend/src/bot/services/mobimatter.prod.js
const axios = require('axios');
const qr = require('qrcode');

// In-memory cache for enabled products
let enabledProductIds = new Set();
let productsCache = null;
let productsCacheTime = null;
const CACHE_DURATION = 60000; // 1 minute

class MobiMatterProdService {
  constructor() {
    this.baseURL = process.env.MOBIMATTER_BASE_URL || 'https://api.mobimatter.com/mobimatter';
    this.merchantId = process.env.MOBIMATTER_MERCHANT_ID;
    this.apiKey = process.env.MOBIMATTER_API_KEY;
    
    this.client = axios.create({
      baseURL: this.baseURL,
      headers: {
        'merchantId': this.merchantId,
        'api-key': this.apiKey,
        'Content-Type': 'application/json'
      },
      timeout: 30000
    });
  }

  // ============================================
  // PRODUCT MANAGEMENT
  // ============================================

  async loadEnabledProducts() {
    try {
      const ProductSetting = require('../../models/ProductSetting');
      const settings = await ProductSetting.find({ enabled: true });
      enabledProductIds = new Set(settings.map(s => s.productId));
      console.log(`✅ Loaded ${enabledProductIds.size} enabled products`);
      return enabledProductIds;
    } catch (error) {
      console.error('Error loading enabled products:', error);
      return enabledProductIds;
    }
  }

  isProductEnabled(productId) {
    return enabledProductIds.has(productId);
  }

  async toggleProductEnabled(productId, enabled) {
    try {
      const ProductSetting = require('../../models/ProductSetting');
      
      let setting = await ProductSetting.findOne({ productId });
      if (setting) {
        setting.enabled = enabled;
        await setting.save();
      } else {
        setting = new ProductSetting({
          productId,
          enabled
        });
        await setting.save();
      }
      
      if (enabled) {
        enabledProductIds.add(productId);
      } else {
        enabledProductIds.delete(productId);
      }
      
      productsCache = null;
      productsCacheTime = null;
      
      return setting;
    } catch (error) {
      console.error('Error toggling product:', error);
      throw error;
    }
  }

  // ============================================
  // GET ALL PRODUCTS - No filtering
  // ============================================
  async getProductsForAdmin() {
    try {
      console.log('📊 Fetching ALL products for admin...');
      
      if (productsCache && productsCacheTime && (Date.now() - productsCacheTime) < CACHE_DURATION) {
        console.log('📊 Returning cached products');
        return productsCache;
      }
      
      await this.loadEnabledProducts();
      
      const response = await this.client.get('/api/v2/products');
      const allProducts = response.data.result || [];
      
      console.log(`✅ Found ${allProducts.length} total products`);
      
      const mappedProducts = allProducts.map(p => {
        const details = p.productDetails || [];
        const dataLimit = details.find(d => d.name === 'PLAN_DATA_LIMIT');
        const validity = details.find(d => d.name === 'PLAN_VALIDITY');
        const title = details.find(d => d.name === 'PLAN_TITLE');
        return {
          ...p,
          productCategory: p.productCategory || p.category || 'esim_realtime',
          productTitle: title?.value || p.productFamilyName || p.productName || 'Unknown',
          dataLimit: dataLimit ? dataLimit.value : '0',
          dataUnit: details.find(d => d.name === 'PLAN_DATA_UNIT')?.value || 'GB',
          validity: validity ? `${parseInt(validity.value) / 24} days` : 'N/A',
          priceRub: Math.round(p.retailPrice * (parseInt(process.env.EXCHANGE_RATE) || 92)),
          enabled: this.isProductEnabled(p.productId),
          countryList: p.countries || []
        };
      });
      
      mappedProducts.sort((a, b) => (a.providerName || '').localeCompare(b.providerName || ''));
      
      productsCache = mappedProducts;
      productsCacheTime = Date.now();
      
      console.log(`📊 Returning ${mappedProducts.length} products to frontend`);
      
      return mappedProducts;
    } catch (error) {
      console.error('Error fetching products:', error);
      if (productsCache) {
        console.log('⚠️ Returning stale cached products due to error');
        return productsCache;
      }
      return [];
    }
  }

  // ============================================
  // GET PRODUCTS FOR BOT - FIXED
  // ============================================
  async getBotProducts() {
    try {
      console.log('🤖 Getting ALL products for bot...');
      
      // First, load enabled products from database
      await this.loadEnabledProducts();
      
      // If we have enabled products, fetch fresh from API
      const response = await this.client.get('/api/v2/products');
      const allProducts = response.data.result || [];
      
      console.log(`📦 Total products from API: ${allProducts.length}`);
      console.log(`📦 Enabled product IDs: ${enabledProductIds.size}`);
      
      // Filter enabled products - be lenient with category
      const enabledProducts = allProducts.filter(p => {
        const isEnabled = this.isProductEnabled(p.productId);
        if (!isEnabled) return false;
        
        const category = p.productCategory || p.category || '';
        // Include if it's realtime or category is empty/undefined
        const isValidCategory = category.includes('realtime') || 
                                category === '' || 
                                category === 'esim_realtime' ||
                                category === 'esim' ||
                                category === 'eSIM';
        
        return isValidCategory;
      });
      
      console.log(`🤖 Found ${enabledProducts.length} enabled products for bot`);
      
      // Log each product for debugging
      enabledProducts.forEach(p => {
        console.log(`  Product: ${p.productId} | ${p.productFamilyName || 'Unknown'} | Category: ${p.productCategory || 'unknown'}`);
      });
      
      const mappedProducts = enabledProducts.map(p => {
        const details = p.productDetails || [];
        const dataLimit = details.find(d => d.name === 'PLAN_DATA_LIMIT');
        const validity = details.find(d => d.name === 'PLAN_VALIDITY');
        return {
          ...p,
          dataLimit: dataLimit ? dataLimit.value : '0',
          validity: validity ? `${parseInt(validity.value) / 24} days` : 'N/A',
          priceRub: Math.round(p.retailPrice * (parseInt(process.env.EXCHANGE_RATE) || 92)),
          enabled: this.isProductEnabled(p.productId),
          countryList: p.countries || []
        };
      });
      
      // Sort by data limit
      return mappedProducts.sort((a, b) => parseInt(a.dataLimit) - parseInt(b.dataLimit));
    } catch (error) {
      console.error('Error fetching bot products:', error);
      return [];
    }
  }

  // ============================================
  // LEGACY: Get Russian products (deprecated)
  // ============================================
  async getRussianProducts() {
    console.log('🇷🇺 DEPRECATED: Use getBotProducts() instead');
    return this.getBotProducts();
  }

  async getAvailableCountries() {
    try {
      if (productsCache && productsCacheTime && (Date.now() - productsCacheTime) < CACHE_DURATION) {
        const countries = new Set();
        productsCache.forEach(p => {
          if (p.countryList && Array.isArray(p.countryList)) {
            p.countryList.forEach(c => {
              if (typeof c === 'string' && c.length === 2) {
                countries.add(c.toUpperCase());
              }
            });
          }
        });
        const sortedCountries = Array.from(countries).sort();
        if (sortedCountries.length > 0) {
          console.log(`🌍 Returning ${sortedCountries.length} countries from cache`);
          return sortedCountries;
        }
      }
      
      const response = await this.client.get('/api/v2/products');
      const allProducts = response.data.result || [];
      const countries = new Set();
      
      allProducts.forEach(p => {
        if (p.countries && Array.isArray(p.countries)) {
          p.countries.forEach(c => {
            if (typeof c === 'string' && c.length === 2) {
              countries.add(c.toUpperCase());
            }
          });
        }
      });
      
      const commonCountries = ['RU', 'US', 'GB', 'DE', 'FR', 'IT', 'ES', 'NL', 'BE', 'PL', 'CZ', 'AT', 'CH', 'SE', 'NO', 'DK', 'FI', 'IE', 'PT', 'GR', 'TR', 'AE', 'SA', 'IN', 'CN', 'JP', 'KR', 'SG', 'MY', 'TH', 'VN', 'PH', 'ID', 'AU', 'NZ', 'CA', 'MX', 'BR', 'ZA'];
      commonCountries.forEach(c => countries.add(c));
      
      const sortedCountries = Array.from(countries).sort();
      console.log(`🌍 Available countries: ${sortedCountries.length}`);
      
      return sortedCountries;
    } catch (error) {
      console.error('Error fetching countries:', error);
      return ['RU', 'US', 'GB', 'DE', 'FR'];
    }
  }

  async getProduct(productId) {
    try {
      if (productsCache && productsCacheTime && (Date.now() - productsCacheTime) < CACHE_DURATION) {
        const cachedProduct = productsCache.find(p => p.productId === productId);
        if (cachedProduct) {
          console.log(`📦 Returning cached product ${productId}`);
          return cachedProduct;
        }
      }
      
      const response = await this.client.get('/api/v2/products', { 
        params: { productId } 
      });
      const products = response.data.result || [];
      return products[0] || null;
    } catch (error) {
      console.error('Error fetching product:', error);
      return null;
    }
  }

  // ============================================
  // ORDER MANAGEMENT
  // ============================================

  async createOrder(productId, productCategory = 'esim_realtime', addOnOrderId = null, label = null) {
    try {
      if (!this.isProductEnabled(productId) && productCategory === 'esim_realtime') {
        throw new Error('Product is not available');
      }
      
      const payload = {
        productId,
        productCategory,
        label: label || `user_${Date.now()}`
      };
      if (addOnOrderId) {
        payload.addOnOrderIdentifier = addOnOrderId;
      }
      const response = await this.client.post('/api/v2/order', payload);
      return response.data.result;
    } catch (error) {
      console.error('Error creating order:', error.response?.data || error.message);
      throw error;
    }
  }

  async completeOrder(orderId, notes = '') {
    try {
      const response = await this.client.put('/api/v2/order/complete', {
        orderId,
        notes
      });
      return response.data.result;
    } catch (error) {
      console.error('Error completing order:', error.response?.data || error.message);
      throw error;
    }
  }

  async getOrder(orderId) {
    try {
      const response = await this.client.get(`/api/v2/order/${orderId}`);
      return response.data.result;
    } catch (error) {
      console.error('Error fetching order:', error);
      return null;
    }
  }

  async getUsage(orderId) {
    try {
      const response = await this.client.get(`/api/v2/provider/info/${orderId}`);
      return response.data.result;
    } catch (error) {
      console.error('Error fetching usage:', error);
      return null;
    }
  }

  // ============================================
  // WALLET
  // ============================================

  async getWalletBalance() {
    try {
      const response = await this.client.get('/api/v2/merchant/balance');
      return response.data.result;
    } catch (error) {
      console.error('Error fetching balance:', error);
      return null;
    }
  }

  // ============================================
  // QR CODE
  // ============================================

  async generateQRCode(lpaString) {
    try {
      return await qr.toDataURL(lpaString);
    } catch (error) {
      console.error('Error generating QR code:', error);
      return null;
    }
  }

  // ============================================
  // REFUND
  // ============================================

  async checkRefundEligibility(orderId) {
    try {
      const response = await this.client.get(`/api/v2/order/${orderId}/refund/eligibility`);
      return response.data.result;
    } catch (error) {
      console.error('Error checking refund eligibility:', error);
      return null;
    }
  }

  async refundOrder(orderId) {
    try {
      const response = await this.client.put('/api/v2/order/refund', { orderId });
      return response.data;
    } catch (error) {
      console.error('Error refunding order:', error);
      throw error;
    }
  }

  // ============================================
  // EMAIL
  // ============================================

  async sendOrderEmail(orderId, customer) {
    try {
      const response = await this.client.post('/api/v2/email', {
        orderId,
        customer
      });
      return response.data;
    } catch (error) {
      console.error('Error sending email:', error);
      return null;
    }
  }

  // ============================================
  // DEBUG
  // ============================================
  async debugProducts() {
    try {
      console.log('🐛 DEBUG: Checking product status');
      
      await this.loadEnabledProducts();
      console.log(`🔑 Enabled product IDs: ${Array.from(enabledProductIds).join(', ')}`);
      
      const response = await this.client.get('/api/v2/products');
      const allProducts = response.data.result || [];
      
      console.log(`📦 Total API products: ${allProducts.length}`);
      
      const results = [];
      allProducts.forEach(p => {
        const isEnabled = this.isProductEnabled(p.productId);
        const category = p.productCategory || p.category || 'unknown';
        const isRealtime = category.includes('realtime') || category === '' || category === 'esim_realtime';
        
        results.push({
          id: p.productId,
          name: p.productFamilyName || 'Unknown',
          category: category,
          enabled: isEnabled,
          isRealtime: isRealtime
        });
        
        console.log(`  Product: ${p.productId} | ${p.productFamilyName} | Enabled: ${isEnabled} | Category: ${category} | Realtime: ${isRealtime}`);
      });
      
      const enabledRealtime = results.filter(r => r.enabled && r.isRealtime);
      console.log(`✅ Found ${enabledRealtime.length} enabled realtime products`);
      
      return {
        total: allProducts.length,
        enabledCount: enabledProductIds.size,
        realtimeCount: enabledRealtime.length,
        products: results
      };
    } catch (error) {
      console.error('Debug error:', error);
      return null;
    }
  }
}

module.exports = new MobiMatterProdService();