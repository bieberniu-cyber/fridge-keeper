// pages/detail/detail.js —— 详情 / 多张照片 / 食用计划 / 编辑 / 吃完或扔掉
const store = require('../../utils/store.js');
const speech = require('../../utils/speech.js');
const family = require('../../utils/family.js');
const ai = require('../../utils/ai.js');

Page({
  data: {
    fontClass: 'fz-max',
    food: null,
    cats: store.CATEGORIES,
    healthGroups: store.HEALTH_GROUPS,
    groupKey: '',
    groupBusy: false,
    units: store.UNITS,
    packUnits: store.PACK_UNITS,
    bigUnits: store.BIG_UNITS,
    looseUnits: store.LOOSE_UNITS,
    smallUnits: store.SMALL_UNITS,
    isBigUnit: true,
    locations: store.LOCATIONS,
    locIcons: store.LOCATION_ICONS,
    showModal: false,
    modalText: '',
    todayStr: ''
  },

  onLoad(query) {
    const s = store.getSettings();
    const f = store.getItem(query.id);
    if (!f) { wx.navigateBack(); return; }
    const data = Object.assign({}, f, {
      buyDateCN: store.fmtCN(f.buyDate),
      expireDateCN: store.fmtCN(f.expireDate),
      locationIcon: store.LOCATION_ICONS[f.location],
      images: (f.images && f.images.length) ? f.images : (f.image ? [f.image] : []),
      locations: f.category === 'health' ? store.HEALTH_LOCATIONS : store.LOCATIONS,
      packSizeStr: f.packSize > 0 ? String(f.packSize) : '',
      prodDateCN: store.fmtCN(f.prodDate),
      doseStr: f.dailyDose > 0 ? String(f.dailyDose) : '',
      people: store.peopleOf(f),
      doseSupplyTxt: '',
      planUnit: store.smallUnit(f),
      remainSmall: store.totalSmall(f)
    });
    const gk = f.category === 'health' ? (f.groupKey || store.groupOf(f)) : '';
    if (f.dailyDose > 0) {
      const sd = Math.floor(store.totalSmall(f) / store.dailyDoseTotal(f));
      data.doseSupplyTxt = sd >= 1 ? ('够吃约 ' + sd + ' 天') : '';
    }
    // 每天够吃的提示随数量/规格/人数变化刷新
    this.refreshDoseSupply = () => {
      const f2 = this.data.food;
      let txt = '';
      if (f2.dailyDose > 0) {
        const sd = Math.floor(store.totalSmall(f2) / store.dailyDoseTotal(f2));
        txt = sd >= 1 ? ('够吃约 ' + sd + ' 天') : '';
      }
      this.setData({ doseSupplyTxt: txt, remainSmall: store.totalSmall(f2), planUnit: store.smallUnit(f2) });
    };
    if (store.isPerishable(f.category)) {
      data.status = store.statusOf(f, s.remindDays);
      data.plan = store.planOf(f);
    } else {
      data.stock = store.stockOf(f);
    }

    this.setData({ fontClass: 'fz-' + s.fontSize, todayStr: store.todayStr(), food: data, locations: data.locations, groupKey: gk, isBigUnit: (f.packSize > 0) });

    // 进入详情自动播报
    if (store.isPerishable(f.category)) {
      let text = f.name + '，' + data.buyDateCN + '买的，放在' + f.location + '，' + data.expireDateCN + '到期。' + this.describeVoice(data.status);
      if (data.plan) text += data.plan.needLabel + '。';
      if (data.plan && data.plan.behind) text += '吃得比计划慢，请注意。';
      speech.speak(text);
    } else {
      speech.speak(f.name + '，还有' + (f.quantity || 0) + (f.unit || '') + '。');
    }
  },

  describeVoice(st) {
    if (st.code === 'expired') return '已经过期' + st.days + '天了，请注意。';
    if (st.code === 'soon') return '快到期了，还剩' + st.days + '天。';
    return '还很新鲜，还剩' + st.days + '天。';
  },

  // 看大图（全部照片，从点的哪张开始）
  previewPhoto(e) {
    const urls = this.data.food.images || [];
    if (!urls.length) return;
    wx.previewImage({ urls: urls, current: urls[e.currentTarget.dataset.i] || urls[0] });
  },

  // 补拍 / 添加照片（最多 9 张）
  addPhoto() {
    const f = this.data.food;
    const left = Math.max(1, 9 - (f.images || []).length);
    wx.chooseMedia({
      count: left,
      mediaType: ['image'],
      sourceType: ['camera', 'album'],
      sizeType: ['compressed'],
      success: (res) => {
        const files = (res.tempFiles || []).filter(x => x && x.tempFilePath && x.size <= 20 * 1024 * 1024);
        if (!files.length) { wx.showToast({ title: '照片太大，换一张', icon: 'none' }); return; }
        this.saveNewPhotos(files);
      }
    });
  },

  // 压一下再存本机（本机总配额约 10MB，原图存不了几张）
  compressOne(src) {
    return new Promise((resolve) => {
      let done = false;
      const back = (p) => { if (!done) { done = true; resolve(p); } };
      try {
        wx.compressImage({
          src: src, quality: 62, compressedWidth: 1440,
          success: (r) => back(r.tempFilePath || src),
          fail: () => back(src)
        });
      } catch (e) { back(src); }
    });
  },

  async saveNewPhotos(files) {
    const f = this.data.food;
    const fsm = wx.getFileSystemManager();
    const added = [];
    for (let i = 0; i < files.length; i++) {
      const small = await this.compressOne(files[i].tempFilePath);
      try { added.push(fsm.saveFileSync(small)); } catch (e) { /* 单张失败跳过 */ }
    }
    if (!added.length) { wx.showToast({ title: '照片保存失败，请重试', icon: 'none' }); return; }
    const images = (f.images || []).concat(added).slice(0, 9);
    this.setData({ 'food.images': images, 'food.image': images[0] });
    this.persistPhotos(images);
  },

  // 删除某张照片
  removePhoto(e) {
    const i = e.currentTarget.dataset.i;
    const f = this.data.food;
    const images = (f.images || []).slice();
    images.splice(i, 1);
    const clouds = (f.imagesCloud || []).slice();
    clouds.splice(i, 1);
    this.setData({ 'food.images': images, 'food.image': images[0] || '', 'food.imagesCloud': clouds });
    this.persistPhotos(images, clouds);
    speech.speak('照片已删除。');
  },

  // 保存照片列表并上传云端
  persistPhotos(images, clouds) {
    const f = this.data.food;
    const patch = Object.assign({}, f, {
      images: images || [],
      imagesCloud: clouds || f.imagesCloud || [],
      image: (images && images[0]) || ''
    });
    store.updateItem(patch);
    // 本机新加、且该位置还没有云端副本的照片，按原下标补传（保证 imagesCloud 与 images 对齐）
    const pid = f.id;
    (images || []).forEach((p, i) => {
      if (!p || p.indexOf('http') === 0) return;
      if (patch.imagesCloud[i]) return;
      family.uploadPhotoAt(p, pid, i).then((cloudPath) => {
        if (!cloudPath) return;
        const fresh = store.getItem(pid);
        if (!fresh) return;
        const arr = (fresh.imagesCloud || []).slice();
        while (arr.length < i) arr.push(null);
        arr[i] = cloudPath;
        fresh.imagesCloud = arr;
        store.updateItem(fresh);
      });
    });
  },

  onName(e) { this.setData({ 'food.name': e.detail.value }); },
  onBuy(e) {
    const v = e.detail.value;
    this.setData({ 'food.buyDate': v, 'food.buyDateCN': store.fmtCN(v) });
  },
  onExpire(e) {
    const v = e.detail.value;
    this.setData({ 'food.expireDate': v, 'food.expireDateCN': store.fmtCN(v) });
  },
  // 改生产日期：填了保质期就按生产日期自动重算到期日
  onProd(e) {
    const v = e.detail.value;
    const patch = { 'food.prodDate': v, 'food.prodDateCN': store.fmtCN(v) };
    const exp = store.computeExpire(v, this.data.food.shelfLife);
    if (exp) { patch['food.expireDate'] = exp; patch['food.expireDateCN'] = store.fmtCN(exp); }
    this.setData(patch);
  },
  // 每日用量：改完刷新「够吃多久」
  onDose(e) {
    const v = e.detail.value;
    const n = parseFloat(v);
    this.setData({ 'food.dailyDose': n > 0 ? n : 0, 'food.doseStr': v });
    this.refreshDoseSupply();
  },
  pickLoc(e) {
    const loc = this.data.locations[e.currentTarget.dataset.i];
    this.setData({ 'food.location': loc, 'food.locationIcon': store.LOCATION_ICONS[loc] });
  },

  // 改分类（放错分类不用重录）
  pickCat(e) {
    const k = e.currentTarget.dataset.k;
    const f = this.data.food;
    if (k === f.category) return;
    const patch = { 'food.category': k };
    if (k === 'supply') {
      // 生活用品不看过期：日期字段保留但界面隐藏
    } else {
      const locs = k === 'health' ? store.HEALTH_LOCATIONS : store.LOCATIONS;
      patch.locations = locs;
      if (locs.indexOf(f.location) === -1) {
        const nl = k === 'health' ? '药箱' : '冷藏室';
        patch['food.location'] = nl;
        patch['food.locationIcon'] = store.LOCATION_ICONS[nl];
      }
      // 补上保质期 / 计划基准，避免变成「没到期日」的孤儿
      if (!f.expireDate) {
        const d = new Date();
        d.setDate(d.getDate() + 30);
        const s = store.fmtDate(d);
        patch['food.expireDate'] = s;
        patch['food.expireDateCN'] = store.fmtCN(s);
      }
      if (!f.planStart) patch['food.planStart'] = store.todayStr();
      if (!(f.initialQty > 0)) patch['food.initialQty'] = store.totalSmall(f);
      if (k === 'health') {
        const gk = f.groupKey || store.groupOf({ name: f.name });
        patch['food.groupKey'] = gk;
        patch.groupKey = gk;
      }
    }
    // 状态卡立刻跟着变（不然切到用品时还在读 status）
    const shaped = Object.assign({}, f, { category: k });
    if (patch['food.expireDate']) shaped.expireDate = patch['food.expireDate'];
    if (k === 'supply') {
      patch['food.stock'] = store.stockOf(shaped);
    } else {
      patch['food.status'] = store.statusOf(shaped, store.getSettings().remindDays);
      patch['food.plan'] = store.planOf(shaped);
    }
    this.setData(patch);
    wx.showToast({ title: '已改成' + (k === 'food' ? '食品' : (k === 'health' ? '保健品' : '生活用品')) + '，别忘了保存', icon: 'none' });
  },
  // 改功效分类：同类会排在一起
  pickGroup(e) {
    const k = e.currentTarget.dataset.k;
    this.setData({ 'food.groupKey': k, groupKey: k });
  },
  // 内置 AI 模型重新判断功效分类
  aiGroup() {
    const f = this.data.food;
    if (!f || !f.name || this.data.groupBusy) return;
    this.setData({ groupBusy: true });
    ai.classifyGroup(f.name, (err, k) => {
      this.setData({ groupBusy: false });
      if (err || !k) {
        wx.showToast({ title: 'AI 分组没成功，请稍后再试', icon: 'none' });
        return;
      }
      const g = store.groupMeta(k);
      this.setData({ 'food.groupKey': k, groupKey: k });
      wx.showToast({ title: 'AI 分到：' + g.s, icon: 'none' });
      speech.speak('AI 把它分到了' + g.t + '。');
    });
  },

  // 几个人吃：每人每天 × 人数
  incPeople() {
    this.setData({ 'food.people': Math.min(20, (this.data.food.people || 1) + 1) });
    this.refreshDoseSupply();
  },
  decPeople() {
    this.setData({ 'food.people': Math.max(1, (this.data.food.people || 1) - 1) });
    this.refreshDoseSupply();
  },

  // 数量步进（详情页允许减到 0）
  incQty() { this.setData({ 'food.quantity': Math.min(999, (this.data.food.quantity || 0) + 1) }); this.refreshDoseSupply(); },
  decQty() { this.setData({ 'food.quantity': Math.max(0, (this.data.food.quantity || 0) - 1) }); this.refreshDoseSupply(); },
  pickUnit(e) {
    const u = e.currentTarget.dataset.u;
    const patch = { 'food.unit': u };
    if (u === this.data.food.packUnit) patch['food.packUnit'] = '';
    this.setData(patch);
  },

  // 两级单位选择（食品/保健品）：大包装 × 小单位，或散装
  pickBigUnit(e) {
    this.setData({ 'food.unit': e.currentTarget.dataset.u, isBigUnit: true });
    this.refreshDoseSupply();
  },
  pickLooseUnit(e) {
    this.setData({ 'food.unit': e.currentTarget.dataset.u, isBigUnit: false, 'food.packSize': 0, 'food.packSizeStr': '' });
    this.refreshDoseSupply();
  },
  pickSmallUnit(e) {
    this.setData({ 'food.smallName': e.currentTarget.dataset.u });
    this.refreshDoseSupply();
  },

  /* ---------- 规格（选填） ---------- */
  pickPackUnit(e) {
    const u = e.currentTarget.dataset.u;
    if (u === this.data.food.unit) { wx.showToast({ title: '大包装要和小单位不一样', icon: 'none' }); return; }
    this.setData({ 'food.packUnit': u });
  },
  onPackSize(e) {
    const v = e.detail.value;
    const n = parseInt(v, 10);
    this.setData({ 'food.packSizeStr': v, 'food.packSize': n > 0 ? n : 0 });
    this.refreshDoseSupply();
  },

  save() {
    const f = this.data.food;
    if (!f.name.trim()) { wx.showToast({ title: '名称不能为空', icon: 'none' }); return; }
    const psN = parseInt(f.packSizeStr, 10);
    const patch = {
      id: f.id, category: f.category, name: f.name.trim(),
      quantity: f.quantity, unit: f.unit,
      packSize: psN > 0 ? psN : 0,
      packUnit: '',
      smallName: psN > 0 ? (f.smallName || '小包') : '',
      buyDate: f.buyDate, expireDate: f.expireDate,
      prodDate: f.prodDate || '', shelfLife: f.shelfLife || '',
      dailyDose: parseFloat(f.doseStr, 10) > 0 ? parseFloat(f.doseStr, 10) : 0,
      people: Math.max(1, Math.round(f.people || 1)),
      groupKey: f.category === 'health' ? (f.groupKey || store.groupOf(f)) : '',
      location: f.location, image: f.image || '',
      images: f.images || [], imagesCloud: f.imagesCloud || [],
      createdAt: f.createdAt,
      planStart: f.planStart, initialQty: f.initialQty
    };
    store.updateItem(patch);
    // 计划基准可能被 updateItem 重置，同步回界面
    const fresh = store.getItem(f.id);
    const s = store.getSettings();
    const view = {
      'food.planStart': fresh.planStart,
      'food.initialQty': fresh.initialQty,
      'food.category': fresh.category,
      'food.quantity': fresh.quantity,
      'food.plan': store.planOf(fresh),
      locations: fresh.category === 'health' ? store.HEALTH_LOCATIONS : store.LOCATIONS
    };
    if (store.isPerishable(fresh.category)) {
      view['food.status'] = store.statusOf(fresh, s.remindDays);
      view['food.stock'] = null;
    } else {
      view['food.stock'] = store.stockOf(fresh);
      view['food.status'] = null;
    }
    this.setData(view);
    if (this.refreshDoseSupply) this.refreshDoseSupply();
    speech.speak('修改已保存。');
    wx.showToast({ title: '✓ 已保存', icon: 'success' });
  },

  /* ---------- 吃完了 / 扔掉了 / 删除 ---------- */
  askFinish() {
    const f = this.data.food;
    if (f.category === 'supply') {
      // 用品：用完即删，不留历史
      this.setData({ showModal: true, modalText: '要用完「' + f.name + '」吗？删除后不留记录。' });
      return;
    }
    wx.showActionSheet({
      itemList: ['😋 吃掉了', '🗑 扔掉了（过期 / 坏掉了）', '🗑 扔掉了（不好吃）'],
      success: (res) => {
        if (res.tapIndex === 0) this.doFinish('eaten', '');
        else if (res.tapIndex === 1) this.doFinish('thrown', '过期/坏掉了');
        else if (res.tapIndex === 2) this.doFinish('thrown', '不好吃');
      }
    });
  },
  doFinish(type, reason) {
    const f = this.data.food;
    store.finishItem(f.id, type, reason);
    speech.stop();
    if (type === 'eaten') speech.speak(f.name + '吃完了，已记到历史里。');
    else speech.speak(f.name + '扔掉了，原因是' + reason + '，已记到历史里。');
    wx.showToast({ title: type === 'eaten' ? '已记入历史：吃掉了' : '已记入历史：扔掉了', icon: 'none' });
    setTimeout(() => wx.navigateBack(), 900);
  },
  askDelete() {
    this.setData({ showModal: true, modalText: '要删除「' + this.data.food.name + '」这条记录吗？删除后不留历史。' });
  },
  confirmModal() {
    const f = this.data.food;
    store.removeItem(f.id);
    this.setData({ showModal: false });
    speech.speak(f.name + '的记录已删除。');
    wx.showToast({ title: '已删除', icon: 'none' });
    setTimeout(() => wx.navigateBack(), 700);
  },
  cancelModal() { this.setData({ showModal: false }); },
  noop() {},

  onUnload() { speech.stop(); },
  onHide() { speech.stop(); }
});
