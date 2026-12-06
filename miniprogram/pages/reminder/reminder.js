// pages/reminder/reminder.js —— 提醒中心：已过期 / 快到期 / 吃得慢 / 用品补货
const store = require('../../utils/store.js');

Page({
  data: {
    fontClass: 'fz-max',
    expired: [],
    soon: [],
    slow: [],
    low: []
  },

  onShow() {
    const s = store.getSettings();
    const all = store.sortedItems(s.remindDays);
    this.setData({
      fontClass: 'fz-' + s.fontSize,
      expired: all.filter(x => store.isPerishable(x.category) && x.status.code === 'expired'),
      soon: all.filter(x => store.isPerishable(x.category) && x.status.code === 'soon'),
      slow: all.filter(x => store.isPerishable(x.category) && x.plan && x.plan.behind),
      low: all.filter(x => x.category === 'supply' && x.stock.code !== 'ok')
    });
  },

  goDetail(e) {
    wx.navigateTo({ url: '/pages/detail/detail?id=' + e.currentTarget.dataset.id });
  }
});
