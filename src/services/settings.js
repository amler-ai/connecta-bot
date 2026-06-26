
const SystemSetting = require("../models/SystemSetting");

const SIM_ISSUANCE_FEE_DEFAULT = 1000;

class SettingsService {
  constructor() {
    this.cache = new Map();
    this.cacheTimeout = 5000;
  }

  async get(key, defaultValue = null) {
    try {
      const cached = this.cache.get(key);
      if (cached && (Date.now() - cached.timestamp) < this.cacheTimeout) {
        return cached.value;
      }
      
      const setting = await SystemSetting.findOne({ key });
      const value = setting ? setting.value : defaultValue;
      this.cache.set(key, { value, timestamp: Date.now() });
      return value;
    } catch (_) {
      return defaultValue;
    }
  }

  async set(key, value, description = "") {
    try {
      const setting = await SystemSetting.findOneAndUpdate(
        { key },
        { key, value, description },
        { upsert: true, new: true }
      );
      this.cache.set(key, { value, timestamp: Date.now() });
      return setting;
    } catch (_) {
      return { key, value };
    }
  }

  async getMode() {
    const mode = await this.get("system.mode", "production");
    const features = await this.get("system.features", {
      simulateOrders: true,
      fakeBalance: 10000,
      skipQR: false,
      skipEmail: true
    });
    return { mode, isDev: mode === "dev", features };
  }

  async setMode(mode, features = null) {
    await this.set("system.mode", mode, "System operation mode");
    if (features) {
      const current = await this.get("system.features", {});
      await this.set("system.features", { ...current, ...features }, "Dev mode features");
    }
    this.cache.clear();
    return this.getMode();
  }

  async getDevFeatures() {
    return this.get("system.features", {
      simulateOrders: true,
      fakeBalance: 10000,
      skipQR: false,
      skipEmail: true
    });
  }

  async updateDevFeatures(features) {
    const current = await this.getDevFeatures();
    const updated = { ...current, ...features };
    await this.set("system.features", updated, "Dev mode features");
    return updated;
  }

  async isDevMode() {
    const mode = await this.get("system.mode", "production");
    return mode === "dev";
  }

  async getCurrentEnv() {
    const mode = await this.get("system.mode", "production");
    return mode === "dev" ? "dev" : "production";
  }

  async getSimIssuanceFee() {
    const fee = await this.get("sim.issuance_fee", SIM_ISSUANCE_FEE_DEFAULT);
    return typeof fee === "number" ? fee : SIM_ISSUANCE_FEE_DEFAULT;
  }

  async setSimIssuanceFee(amount) {
    await this.set("sim.issuance_fee", amount, "One-time eSIM issuance fee in RUB");
    return amount;
  }
}

module.exports = new SettingsService();
