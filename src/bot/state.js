// backend/src/bot/state.js
const userStates = new Map();
const pageStates = new Map();

class StateManager {
  static getUserState(userId) {
    if (!userStates.has(userId)) userStates.set(userId, {});
    return userStates.get(userId);
  }

  static setUserState(userId, data) {
    const cur = this.getUserState(userId);
    Object.assign(cur, data);
    userStates.set(userId, cur);
    return cur;
  }

  static clearUserState(userId) {
    userStates.delete(userId);
  }

  static getPageState(userId) {
    if (!pageStates.has(userId)) pageStates.set(userId, { page: 0 });
    return pageStates.get(userId);
  }

  static setPageState(userId, data) {
    const cur = this.getPageState(userId);
    Object.assign(cur, data);
    pageStates.set(userId, cur);
    return cur;
  }

  static clearPageState(userId) {
    pageStates.delete(userId);
  }

  static clearAll(userId) {
    userStates.delete(userId);
    pageStates.delete(userId);
  }
}

module.exports = { userStates, pageStates, StateManager };