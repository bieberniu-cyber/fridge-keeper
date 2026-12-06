// app.js
const family = require('./utils/family.js');

App({
  globalData: {
    // 每次回到前台只播报一次过期/临期概况
    voiceAnnounced: false
  },
  onLaunch() {
    // 静默登录 + 云端同步（家庭共用数据）
    family.bootstrap();
  },
  onShow() {
    this.globalData.voiceAnnounced = false;
    family.bootstrap(); // 回到前台时拉一次家人的最新记录
  }
});
