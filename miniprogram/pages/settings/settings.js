// pages/settings/settings.js —— 设置：家庭共用 / 字体 / 语音 / 提醒天数
const store = require('../../utils/store.js');
const speech = require('../../utils/speech.js');
const family = require('../../utils/family.js');

Page({
  data: {
    fontClass: 'fz-max',
    fontSize: 'max',
    voice: true,
    remindDays: 3,
    fontOpts: [
      { v: 'std', t: '标准' },
      { v: 'big', t: '大' },
      { v: 'max', t: '特大' }
    ],
    dayOpts: [1, 2, 3, 5, 7],
    // 家庭共用
    hasFamily: false,
    family: null,
    members: [],
    loginOk: true,
    lastSync: '',
    joinMode: 'none',   // none | create | join
    joinCode: '',
    joinNick: '',
    busy: false,
    syncing: false,
    photoTxt: '',
    photoHint: '',
    photoNeedBackup: false
  },

  onShow() {
    const s = store.getSettings();
    const fam = family.getLocalFamily();
    this.setData({
      fontSize: s.fontSize,
      voice: s.voice,
      remindDays: s.remindDays,
      fontClass: 'fz-' + s.fontSize,
      hasFamily: !!fam,
      family: fam,
      loginOk: family.getLoginState().state !== 'fail',
      lastSync: family.lastSyncText(),
      photoTxt: this.photoText()
    });
    if (fam) this.loadMembers();
  },

  // 照片备份状态：一句话说清「云上有几张 / 本机还有几张没传 / 几张彻底没了」
  photoText() {
    const ps = family.photoStats();
    let t;
    if (!ps.cloud && !ps.local && !ps.lost) t = '还没有照片';
    else if (ps.cloud) t = '云端已备份 ' + ps.cloud + ' 张';
    else t = '还没有照片备份到云端';
    if (ps.local > ps.cloud) t += '，本机还有 ' + (ps.local - ps.cloud) + ' 张没传上去';
    if (ps.lost) t += '，' + ps.lost + ' 张原图在本机已找不到';

    // 一张原图都不在本机、却还有记录 → 说明当年只存了手机本地路径，没传过云
    let hint = '';
    if (!ps.cloud && !ps.local && ps.lost) {
      hint = '这些照片从没传过云，只存在当年拍照的那台手机上。'
        + '回到那台手机（别清微信缓存）打开本小程序，这里会出现「☁️ 把本机照片备份到云端」，点了就能救回来。';
    }
    if (ps.diag && ps.diag.err) t += '（上次失败：' + ps.diag.err + '）';
    this.setData({ photoNeedBackup: ps.local > ps.cloud, photoHint: hint });
    return t;
  },

  // 把报错码翻译成人话（用户看不懂 HTTP_403，但看得懂「云端不让存」）
  errText(code) {
    let c = String(code || '');
    if (!c) return '未知原因';
    if (c.indexOf('FORM_') === 0) c = c.slice(5); // 兜底通道的错误码，含义一样
    if (c === 'NO_SESSION') return '微信登录还没完成';
    if (c === 'NO_TOKEN') return '登录状态过期了，再同步一次就好';
    if (c === 'READ_FILE') return '读不到这张本机照片（可能已被系统清理）';
    if (c === 'EMPTY_FILE') return '这张照片是空的';
    if (c === 'IMAGE_BROKEN') return '照片传上去后打不开（云端存储拒绝了这种格式）';
    if (c.indexOf('HTTP_401') === 0) return '云端说没登录（401）';
    if (c.indexOf('HTTP_403') === 0) return '云端不让这个账号存照片（403）';
    if (c.indexOf('HTTP_413') === 0) return '照片太大，云端不收（413）';
    if (c.indexOf('HTTP_') === 0) return '云端报错 ' + c.replace('HTTP_', '');
    if (c.indexOf('NET_') === 0) return '网络没通（' + c.replace('NET_', '') + '）';
    return c;
  },

  // 一键把本机照片传上云（照片只存本机，迟早会丢）
  backupPhotos() {
    if (this.data.busy) return;
    this.setData({ busy: true });
    wx.showLoading({ title: '正在备份照片…', mask: true });
    family.backupAllPhotos((done, total) => {
      wx.showLoading({ title: '备份中 ' + (done + 1) + '/' + total, mask: true });
    }).then((r) => {
      wx.hideLoading();
      this.setData({ busy: false, photoTxt: this.photoText() });
      if (r.ok && !r.fail) wx.showToast({ title: '✓ 已备份 ' + r.ok + ' 张', icon: 'none' });
      else if (r.ok) wx.showToast({ title: '备份成功 ' + r.ok + ' 张，失败 ' + r.fail + ' 张', icon: 'none' });
      else wx.showModal({
        title: '备份没成功',
        content: '原因：' + this.errText(r.err) + '。这张截图发我，我能直接定位。',
        showCancel: false, confirmText: '知道了'
      });
    });
  },

  loadMembers() {
    family.fetchMembers().then((members) => {
      this.setData({ members });
    });
  },

  /* ---------- 家庭共用 ---------- */
  startCreate() { this.setData({ joinMode: 'create' }); },
  startJoin() { this.setData({ joinMode: 'join', joinCode: '' }); },
  cancelJoin() { this.setData({ joinMode: 'none', joinCode: '', joinNick: '' }); },
  onCodeInput(e) { this.setData({ joinCode: e.detail.value }); },
  onNickInput(e) { this.setData({ joinNick: e.detail.value }); },

  doCreate() {
    if (this.data.busy) return;
    this.setData({ busy: true });
    family.createFamily(this.data.joinNick || '我').then(() => {
      this.setData({ busy: false, joinMode: 'none', hasFamily: true, family: family.getLocalFamily() });
      this.loadMembers();
      speech.speak('家庭创建好了。把这个6位数字告诉家人，他们在设置里输入就能一起用。');
      wx.showToast({ title: '✓ 家庭创建好了', icon: 'success' });
    }).catch((e) => {
      this.setData({ busy: false });
      const msg = e.message === 'LOGIN' ? '微信还没登录成功，请稍后再试' : (e.message || '创建失败，请再试一次');
      wx.showModal({ title: '没创建成功', content: msg, showCancel: false, confirmText: '知道了' });
    });
  },

  doJoin() {
    if (this.data.busy) return;
    this.setData({ busy: true });
    family.joinFamily(this.data.joinCode, this.data.joinNick).then(() => {
      this.setData({ busy: false, joinMode: 'none', hasFamily: true, family: family.getLocalFamily() });
      this.loadMembers();
      speech.speak('加入成功。现在全家人看到的是同一份清单了。');
      wx.showToast({ title: '✓ 加入成功', icon: 'success' });
    }).catch((e) => {
      this.setData({ busy: false });
      const msg = e.message === 'LOGIN' ? '微信还没登录成功，请稍后再试' : (e.message || '加入失败，请再试一次');
      wx.showModal({ title: '没加入成功', content: msg, showCancel: false, confirmText: '知道了' });
    });
  },

  copyCode() {
    if (!this.data.family) return;
    wx.setClipboardData({
      data: this.data.family.code,
      success: () => wx.showToast({ title: '家庭码已复制', icon: 'none' })
    });
  },

  askLeave() {
    wx.showModal({
      title: '退出家庭？',
      content: '退出后将看不到这个家庭的清单，本机记录不会再同步给家人。',
      confirmText: '退出',
      cancelText: '再想想',
      success: (r) => {
        if (!r.confirm) return;
        family.leaveFamily().then(() => {
          this.setData({ hasFamily: false, family: null, members: [] });
          wx.showToast({ title: '已退出', icon: 'none' });
        });
      }
    });
  },

  refreshSync() {
    if (this.data.syncing) return;
    this.setData({ syncing: true });
    family.syncNow().then((ok) => {
      this.setData({
        syncing: false, lastSync: family.lastSyncText(),
        loginOk: family.getLoginState().state !== 'fail',
        photoTxt: this.photoText()
      });
      const fam = family.getLocalFamily();
      this.setData({ hasFamily: !!fam, family: fam });
      if (fam) this.loadMembers();
      wx.showToast({ title: ok ? '✓ 已同步' : '同步没成功，请检查网络', icon: 'none' });
    });
  },

  retryLogin() {
    wx.showLoading({ title: '正在登录…' });
    family.syncNow().then(() => {
      wx.hideLoading();
      this.setData({ loginOk: family.getLoginState().state !== 'fail' });
    });
  },

  /* ---------- 外观与提醒 ---------- */
  setFont(e) {
    const s = store.getSettings();
    s.fontSize = e.currentTarget.dataset.v;
    store.saveSettings(s);
    this.setData({ fontSize: s.fontSize, fontClass: 'fz-' + s.fontSize });
  },

  setVoice(e) {
    const s = store.getSettings();
    s.voice = e.currentTarget.dataset.v === 'on';
    store.saveSettings(s);
    this.setData({ voice: s.voice });
    if (s.voice) speech.speak('语音播报已打开');
  },

  setDays(e) {
    const s = store.getSettings();
    s.remindDays = +e.currentTarget.dataset.v;
    store.saveSettings(s);
    this.setData({ remindDays: s.remindDays });
    speech.speak('提前' + s.remindDays + '天提醒，已经设置好了');
  }
});
