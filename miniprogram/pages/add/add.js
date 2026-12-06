// pages/add/add.js —— 添加：拍照识别 / 分类 → 名称 → (位置) → 数量 → (到期)
const store = require('../../utils/store.js');
const speech = require('../../utils/speech.js');
const ai = require('../../utils/ai.js');
const family = require('../../utils/family.js');

// 常用食品快捷贴片：n=显示名，p=写入名称，d=建议保质期天数
const QUICK_FOODS = [
  { n: '🥚 鸡蛋', p: '鸡蛋', d: 30 },
  { n: '🥛 牛奶', p: '牛奶', d: 7 },
  { n: '豆腐', p: '豆腐', d: 3 },
  { n: '🥩 猪肉', p: '猪肉', d: 3 },
  { n: '🐟 鱼', p: '鱼', d: 2 },
  { n: '🥬 青菜', p: '青菜', d: 3 },
  { n: '🍎 水果', p: '水果', d: 5 },
  { n: '🍞 面包', p: '面包', d: 5 },
  { n: '🍚 剩菜', p: '剩菜', d: 2 },
  { n: '🧀 酸奶', p: '酸奶', d: 14 }
];
// 常用生活用品快捷贴片：p=名称，u=默认单位
const QUICK_SUPPLIES = [
  { p: '垃圾袋', u: '卷' },
  { p: '抽纸', u: '包' },
  { p: '洗洁精', u: '瓶' },
  { p: '洗衣液', u: '桶' },
  { p: '大米', u: '袋' },
  { p: '食用油', u: '桶' },
  { p: '酱油', u: '瓶' },
  { p: '电池', u: '节' }
];
const DAY_OPTIONS = [3, 7, 15, 30];
// 保健品快捷贴片：p=名称，u=小单位（按「吃/用」计），ps=一大包装里有几小单位，pu=大包装单位，d=建议保质期天数
const QUICK_HEALTHS = [
  { p: '鱼油', u: '粒', ps: 100, pu: '瓶', d: 720 },
  { p: '维生素C', u: '片', ps: 100, pu: '瓶', d: 540 },
  { p: '钙片', u: '片', ps: 60, pu: '瓶', d: 720 },
  { p: '益生菌', u: '包', ps: 30, pu: '盒', d: 365 },
  { p: '蛋白粉', u: '勺', ps: 30, pu: '桶', d: 540 },
  { p: '复合维生素', u: '粒', ps: 60, pu: '瓶', d: 720 },
  { p: '叶黄素', u: '粒', ps: 60, pu: '盒', d: 720 },
  { p: '褪黑素', u: '片', ps: 60, pu: '盒', d: 540 }
];

Page({
  data: {
    fontClass: 'fz-max',
    cats: store.CATEGORIES,
    cat: 'food',
    quickFoods: QUICK_FOODS,
    quickSupplies: QUICK_SUPPLIES,
    quickHealths: QUICK_HEALTHS,
    name: '',
    buyDate: '',
    buyDateCN: '',
    locations: store.LOCATIONS,
    locIcons: store.LOCATION_ICONS,
    location: '冷藏室',
    quantity: 1,
    units: store.UNITS,
    unit: '盒',
    bigUnits: store.BIG_UNITS,
    looseUnits: store.LOOSE_UNITS,
    smallUnits: store.SMALL_UNITS,
    smallName: '小包',
    isBigUnit: true,
    packUnits: store.PACK_UNITS,
    packUnit: '',
    packSize: '',
    dayOptions: DAY_OPTIONS,
    selDays: 7,
    customMode: false,
    expireDate: '',
    expireDateCN: '',
    todayStr: '',
    // 保健品专用：生产日期 + 保质期 → 自动算到期日；每日用量 → 算够吃多久
    prodDate: '',
    prodDateCN: '',
    shelfChips: store.SHELF_CHIPS,
    shelfUnits: store.SHELF_UNITS,
    shelfLife: '',      // 选中的保质期原文（快捷或自定义拼出来）
    shelfCustom: false,
    shelfN: '',
    shelfU: '个月',
    dose: '',           // 每人每天吃/用多少（小单位）
    people: 1,          // 几个人一起吃（每人每天 × 人数 = 每天总消耗）
    supplyTxt: '',      // 「够吃约 N 天」提示
    // 保健品功效分组：同类放一起（默认按名称自动认，也可手点改）
    healthGroups: store.HEALTH_GROUPS,
    groupKey: '',
    groupTouched: false,
    groupBusy: false,
    // 拍照识别（支持多张，第一张用于 AI 识别）
    photos: [],
    recognizing: false,
    aiDone: false
  },

  onLoad(query) {
    const today = store.todayStr();
    const patch = {
      fontClass: 'fz-' + store.getSettings().fontSize,
      buyDate: today,
      buyDateCN: store.fmtCN(today),
      todayStr: today
    };
    // 首页带分类进来（比如在保健品标签下点的添加）
    if (query && query.cat && store.CATEGORIES.some(c => c.k === query.cat)) {
      patch.cat = query.cat;
      if (query.cat === 'health') { patch.locations = store.HEALTH_LOCATIONS; patch.location = '药箱'; }
    }
    this.setData(patch);
    this.applyDays(7);
  },

  /* ---------- 保健品：生产日期 + 保质期 → 到期日；每日用量 → 够吃多久 ---------- */
  onProd(e) {
    const v = e.detail.value;
    this.setData({ prodDate: v, prodDateCN: store.fmtCN(v) });
    this.recalcExpire();
  },
  tapShelf(e) {
    this.setData({ shelfLife: e.currentTarget.dataset.s, shelfCustom: false });
    this.recalcExpire();
  },
  switchShelfCustom() { this.setData({ shelfCustom: true }); },
  onShelfN(e) {
    const v = e.detail.value;
    this.setData({ shelfN: v });
    this.recalcExpire();
  },
  pickShelfU(e) {
    this.setData({ shelfU: store.SHELF_UNITS[+e.detail.value] || '个月' });
    this.recalcExpire();
  },
  // 自定义保质期的原文，如「18个月」「3年」
  shelfText() {
    if (!this.data.shelfCustom) return this.data.shelfLife;
    const n = parseInt(this.data.shelfN, 10);
    return n > 0 ? (n + this.data.shelfU) : '';
  },
  // 生产日期 + 保质期 → 重算到期日（手动改过日期后再填保质期也会覆盖）
  recalcExpire() {
    if (this.data.cat !== 'health') return;
    const exp = store.computeExpire(this.data.prodDate, this.shelfText());
    if (!exp) return;
    this.setData({ expireDate: exp, expireDateCN: store.fmtCN(exp), selDays: -1, customMode: true });
  },
  // 数量/规格/用量/人数变化后，刷新「共几小单位」「够吃多久」提示
  updateSupply() {
    const per = parseFloat(this.data.dose);        // 每人每天
    const ppl = Math.max(1, Math.round(this.data.people || 1));
    const ps = parseInt(this.data.packSize, 10);
    const total = (this.data.quantity || 0) * (ps > 0 ? ps : 1);
    const su = this.data.isBigUnit ? this.data.smallName : this.data.unit;
    const patch = {};
    if (this.data.cat !== 'supply') {
      patch.totalTxt = total > 0 ? ('一共 ' + total + ' ' + su) : '';
    }
    const perDay = per > 0 ? per * ppl : 0;        // 全家每天总消耗
    if (perDay > 0 && total > 0) {
      const days = Math.floor(total / perDay);
      const perDayTxt = Math.round(perDay * 10) / 10;
      const head = ppl > 1
        ? ('每天共吃 ' + perDayTxt + su + '（每人' + (Math.round(per * 10) / 10) + su + ' × ' + ppl + '人），')
        : ('照每天 ' + (Math.round(per * 10) / 10) + su + '吃，');
      patch.supplyTxt = days >= 1 ? (head + '够吃约 ' + days + ' 天') : '填的量比总数还多，请核对';
    } else {
      patch.supplyTxt = '';
    }
    this.setData(patch);
  },
  onDose(e) {
    this.setData({ dose: e.detail.value });
    this.updateSupply();
  },
  incPeople() { this.setData({ people: Math.min(20, (this.data.people || 1) + 1) }); this.updateSupply(); },
  decPeople() { this.setData({ people: Math.max(1, (this.data.people || 1) - 1) }); this.updateSupply(); },
  onPackSize(e) {
    const v = e.detail.value;
    this.setData({ packSize: v });
    this.updateSupply();
  },

  // 两级单位选择：大包装（盒/瓶/罐…）→ 配小单位（小包/片/粒…）；散装（条/斤…）→ 没有规格
  pickBigUnit(e) {
    const u = e.currentTarget.dataset.u;
    this.setData({ unit: u, isBigUnit: true });
    this.updateSupply();
  },
  pickLooseUnit(e) {
    this.setData({ unit: e.currentTarget.dataset.u, isBigUnit: false, packSize: '' });
    this.updateSupply();
  },
  pickSmallUnit(e) {
    this.setData({ smallName: e.currentTarget.dataset.u });
    this.updateSupply();
  },

  // 按「几天后」计算到期日
  applyDays(d) {
    const exp = new Date();
    exp.setDate(exp.getDate() + d);
    const s = store.fmtDate(exp);
    this.setData({ selDays: d, customMode: false, expireDate: s, expireDateCN: store.fmtCN(s) });
  },

  // 切分类：保健品用专用位置（药箱/抽屉），食品用冰箱位置
  switchCat(e) {
    const k = e.currentTarget.dataset.k;
    const patch = { cat: k };
    if (k === 'health') {
      patch.locations = store.HEALTH_LOCATIONS;
      patch.location = (store.HEALTH_LOCATIONS.indexOf(this.data.location) > -1) ? this.data.location : '药箱';
      if (!this.data.groupTouched) patch.groupKey = store.groupOf({ name: this.data.name || '' });
    } else if (k === 'food') {
      patch.locations = store.LOCATIONS;
      patch.location = (store.LOCATIONS.indexOf(this.data.location) > -1) ? this.data.location : '冷藏室';
    }
    this.setData(patch);
  },

  /* ---------- 拍照识别（可拍多张） ---------- */
  // 压一下再存本机：原图一张 3~5MB，本机总配额才 10MB，不压存三张就满
  compressOne(src) {
    return new Promise((resolve) => {
      let done = false;
      const back = (p) => { if (!done) { done = true; resolve(p); } };
      try {
        wx.compressImage({
          src: src,
          quality: 62,
          compressedWidth: 1440,
          success: (r) => back(r.tempFilePath || src),
          fail: () => back(src)
        });
      } catch (e) { back(src); }
    });
  },

  async savePhotos(files, wasEmpty) {
    const fsm = wx.getFileSystemManager();
    const added = [];
    let saveFail = 0;
    for (let i = 0; i < files.length; i++) {
      const small = await this.compressOne(files[i].tempFilePath);
      // 临时文件转本地永久文件，保存后详情页还能看
      try { added.push(fsm.saveFileSync(small)); } catch (e) { saveFail++; }
    }
    if (!added.length) {
      wx.showModal({
        title: '照片存不下',
        content: saveFail
          ? '本机照片空间满了（小程序上限约 10MB）。请到「设置」看看照片备份情况，先把不再需要的东西删掉，再拍一次。'
          : '照片保存失败，请重试。',
        showCancel: false, confirmText: '知道了'
      });
      return;
    }
    if (added.length < files.length) wx.showToast({ title: '有照片没能加上', icon: 'none' });
    const photos = this.data.photos.concat(added).slice(0, 9);
    this.setData({ photos: photos, aiDone: false });
    // 用第一张照片做 AI 识别
    if (wasEmpty) this.autoRecognize(photos[0]);
  },

  takePhoto() {
    const left = Math.max(1, 9 - this.data.photos.length);
    wx.chooseMedia({
      count: left,
      mediaType: ['image'],
      sourceType: ['camera', 'album'],
      sizeType: ['compressed'],
      success: (res) => {
        const files = (res.tempFiles || []).filter(f => f && f.tempFilePath && f.size <= 20 * 1024 * 1024);
        if (!files.length) { wx.showToast({ title: '照片太大，换一张', icon: 'none' }); return; }
        this.savePhotos(files, this.data.photos.length === 0);
      }
    });
  },

  removePhoto(e) {
    const i = e.currentTarget.dataset.i;
    const photos = this.data.photos.slice();
    photos.splice(i, 1);
    this.setData({ photos: photos, aiDone: false });
  },

  previewAdd(e) {
    if (!this.data.photos.length) return;
    wx.previewImage({ urls: this.data.photos, current: this.data.photos[e.currentTarget.dataset.i] });
  },

  // 手动重新识别：把全部照片逐张重跑一遍，识别到的内容合并填表
  reRecognize() {
    if (!this.data.photos.length || this.data.recognizing) return;
    const n = this.data.photos.length;
    wx.showModal({
      title: '重新识别？',
      content: n > 1
        ? ('会逐张重新识别全部 ' + n + ' 张照片，并把识别到的内容填进下面的表单。')
        : '会用这张照片重新识别，并把识别到的内容填进下面的表单。',
      confirmText: '重新识别',
      cancelText: '先不了',
      success: (r) => {
        if (r.confirm) this.reRecognizeAll();
      }
    });
  },

  // 逐张识别全部照片：第一张成功的结果整体填表，后面的照片只补前面缺的字段
  async reRecognizeAll() {
    const photos = this.data.photos;
    this.setData({ recognizing: true, aiDone: false, recognizeProgress: '' });
    let okCount = 0, lastErr = null;
    for (let i = 0; i < photos.length; i++) {
      this.setData({ recognizeProgress: '🤖 正在识别第 ' + (i + 1) + '/' + photos.length + ' 张，请等一等…' });
      const res = await this.recognizeOne(photos[i]);
      if (res.err) { lastErr = res.err; continue; }
      okCount++;
      if (okCount === 1) {
        this.applyResult(res.result, true); // 第一张成功的：整体填表（不出声）
      } else {
        this.mergeFillMissing(res.result);  // 后面的：只补表单里还空着的字段
      }
    }
    this.setData({ recognizing: false, recognizeProgress: '', aiDone: okCount > 0 });
    if (okCount > 0) {
      speech.speak('重新识别完成' + (okCount > 1 ? '，一共认了' + okCount + '张' : '') + '。请核对下面的信息。');
      wx.showToast({ title: '✓ 已重新填好', icon: 'none' });
      if (this.data.cat === 'health') this.aiGroup(true);
    } else {
      wx.showModal({ title: '没识别成功', content: ai.errMsg(lastErr || new Error('FAIL')), showCancel: false, confirmText: '知道了' });
    }
  },

  // 后拍的照片往往拍的是背面（生产日期等）：只补当前表单里缺的字段，不覆盖已填好的
  mergeFillMissing(r) {
    const patch = {};
    if (!this.data.prodDate && r.productionDate) {
      patch.prodDate = r.productionDate;
      patch.prodDateCN = store.fmtCN(r.productionDate);
    }
    if (!this.data.shelfLife && r.shelfLife) {
      const dur = store.parseShelfLife(r.shelfLife);
      if (dur) {
        patch.shelfCustom = false;
        patch.shelfLife = dur.text;
        if (store.SHELF_CHIPS.indexOf(dur.text) === -1) patch.shelfCustom = true;
      }
    }
    if (r.packSize > 0 && !parseInt(this.data.packSize, 10)) {
      patch.packSize = String(r.packSize);
    }
    if (Object.keys(patch).length) this.setData(patch);
    this.recalcExpire();
  },

  // 单张识别：压缩 → 读文件 → 调模型，返回 {err} 或 {result}
  recognizeOne(p) {
    return new Promise((resolve) => {
      const readAndSend = (pp) => {
        let base64 = '';
        try {
          base64 = wx.getFileSystemManager().readFileSync(pp, 'base64');
        } catch (e) {
          resolve({ err: new Error('READ_FAIL') });
          return;
        }
        ai.recognizeFood(base64, (err, result) => resolve(err ? { err } : { result }));
      };
      // 识别前先把照片压到 1080px/质量60：上传和识别都大幅提速
      if (wx.compressImage) {
        wx.compressImage({
          src: p, quality: 60, compressedWidth: 1080,
          success: (r) => readAndSend(r.tempFilePath),
          fail: () => readAndSend(p) // 压缩失败就用原图，不挡流程
        });
      } else {
        readAndSend(p);
      }
    });
  },

  autoRecognize(path) {
    this.setData({ recognizing: true, aiDone: false, recognizeProgress: '🤖 正在识别，请等一等…' });
    this.recognizeOne(path).then((res) => {
      this.setData({ recognizing: false, recognizeProgress: '' });
      if (res.err) {
        if (res.err.message === 'READ_FAIL') {
          wx.showToast({ title: '读取照片失败', icon: 'none' });
        } else {
          wx.showModal({ title: '没识别成功', content: ai.errMsg(res.err), showCancel: false, confirmText: '知道了' });
        }
        return;
      }
      this.applyResult(res.result);
    });
  },

  // 把识别结果回填到表单（两级单位：大包装 × 小单位，或散装）
  // silent=true 时不出声、不弹提示（重新识别逐张调用时用）
  applyResult(r, silent) {
    // 识别到规格时：AI 报的是「小单位总数」，换算成大包装数
    const ps = r.packSize > 0 ? r.packSize : 0;
    let quantity, unit;
    if (r.category === 'supply') {
      quantity = r.quantity;
      unit = r.unit;
    } else if (ps > 0) {
      quantity = Math.max(1, Math.round(r.quantity / ps));
      unit = (r.packUnit && store.BIG_UNITS.indexOf(r.packUnit) > -1) ? r.packUnit
        : (store.BIG_UNITS.indexOf(r.unit) > -1 ? r.unit : '盒');
    } else {
      quantity = r.quantity;
      unit = (store.LOOSE_UNITS.indexOf(r.unit) > -1 || store.BIG_UNITS.indexOf(r.unit) > -1) ? r.unit
        : (store.UNITS.indexOf(r.unit) > -1 ? r.unit : '个');
    }
    const patch = {
      name: r.name,
      cat: r.category,
      quantity: quantity,
      unit: unit,
      isBigUnit: ps > 0,
      packSize: ps > 0 ? String(ps) : '',
      packUnit: '',
      smallName: ps > 0 ? (this.data.smallName || '小包') : this.data.smallName,
      aiDone: true
    };
    if (r.category === 'health' && !this.data.groupTouched) {
      patch.groupKey = store.groupOf({ name: r.name });
    }
    if (r.category !== 'supply') {
      patch.location = (this.data.locations.indexOf(r.location) > -1) ? r.location : this.data.location;
      const days = store.diffDays(store.todayStr(), r.expireDate);
      if (days >= 1 && days <= 90) {
        const exp = new Date();
        exp.setDate(exp.getDate() + days);
        const s = store.fmtDate(exp);
        patch.selDays = days;
        patch.customMode = false;
        patch.expireDate = s;
        patch.expireDateCN = store.fmtCN(s);
      } else {
        // 日期太远或异常：直接写入自定义日期（最早不早于今天）
        const s = store.diffDays(store.todayStr(), r.expireDate) < 0 ? store.todayStr() : r.expireDate;
        patch.selDays = -1;
        patch.customMode = true;
        patch.expireDate = s;
        patch.expireDateCN = store.fmtCN(s);
      }
    } else {
      patch.location = this.data.location;
    }
    // 生产日期 + 保质期原文回填（保健品表单用；到期日已由识别算好，不再重算）
    if (r.productionDate) {
      patch.prodDate = r.productionDate;
      patch.prodDateCN = store.fmtCN(r.productionDate);
    }
    if (r.shelfLife) {
      const dur = store.parseShelfLife(r.shelfLife);
      if (dur && store.SHELF_CHIPS.indexOf(dur.text) > -1) {
        patch.shelfLife = dur.text;
        patch.shelfCustom = false;
      } else if (dur) {
        patch.shelfCustom = true;
        patch.shelfLife = '';
        patch.shelfN = String(dur.unit === 'months' ? dur.n : dur.n);
        patch.shelfU = dur.unit === 'months' ? '个月' : '天';
        patch.shelfLife = dur.text;
      }
    }
    this.setData(patch);
    this.updateSupply();
    if (!silent) {
      speech.speak('识别好了，是' + r.name + '。请核对下面的信息，没问题就点保存。');
      wx.showToast({ title: '✓ 识别好了，请核对', icon: 'none' });
      // 保健品：识别完顺手让内置模型再判一次功效分类（静默，失败了不影响）
      if (r.category === 'health') this.aiGroup(true);
    }
  },

  /* ---------- 表单 ---------- */
  tapQuickFood(e) {
    const q = QUICK_FOODS[e.currentTarget.dataset.i];
    this.setData({ name: q.p });
    this.applyDays(q.d);
  },

  tapQuickHealth(e) {
    const q = QUICK_HEALTHS[e.currentTarget.dataset.i];
    // 两级数量模型：1个大包装 × 每盒ps小包
    const patch = { name: q.p, quantity: 1, unit: q.pu || '盒', packSize: q.ps ? String(q.ps) : '', packUnit: '', smallName: '小包', isBigUnit: true };
    if (!this.data.groupTouched) patch.groupKey = store.groupOf({ name: q.p });
    this.setData(patch);
    this.updateSupply();
    this.applyDays(q.d);
  },

  tapQuickSupply(e) {
    const q = QUICK_SUPPLIES[e.currentTarget.dataset.i];
    this.setData({ name: q.p, unit: q.u, quantity: 1 });
  },

  onName(e) {
    const v = e.detail.value;
    this.setData({ name: v });
    this.autoGroup(v);
  },
  // 名称变了就自动认一次功效分类（用户手点过就不再自动覆盖）
  autoGroup(name) {
    if (this.data.cat !== 'health' || this.data.groupTouched) return;
    const k = store.groupOf({ name: name || this.data.name || '' });
    if (k !== this.data.groupKey) this.setData({ groupKey: k });
  },
  pickGroup(e) {
    this.setData({ groupKey: e.currentTarget.dataset.k, groupTouched: true });
  },
  // 内置 AI 模型自动分组（比关键词准；失败就保留关键词结果，不打扰用户）
  aiGroup(silent) {
    const name = (this.data.name || '').trim();
    if (!name || this.data.groupBusy) return;
    if (!silent && this.data.groupTouched) return; // 用户自己选过就别覆盖
    this.setData({ groupBusy: true });
    ai.classifyGroup(name, (err, k) => {
      this.setData({ groupBusy: false });
      if (err || !k) {
        if (!silent) wx.showToast({ title: 'AI 分组没成功，先用名称猜的', icon: 'none' });
        return;
      }
      const g = store.groupMeta(k);
      const changed = k !== this.data.groupKey;
      this.setData({ groupKey: k, groupTouched: true, groupByAI: true });
      if (!silent && changed) wx.showToast({ title: 'AI 分到：' + g.s, icon: 'none' });
    });
  },
  onBuy(e) {
    const v = e.detail.value;
    this.setData({ buyDate: v, buyDateCN: store.fmtCN(v) });
  },
  // 位置高亮必须和当前列表对齐：保健品显示 HEALTH_LOCATIONS，食品显示 LOCATIONS
  pickLoc(e) { this.setData({ location: this.data.locations[e.currentTarget.dataset.i] }); },

  // 数量步进（添加时至少 1）
  incQty() { this.setData({ quantity: Math.min(999, this.data.quantity + 1) }); this.updateSupply(); },
  decQty() { this.setData({ quantity: Math.max(1, this.data.quantity - 1) }); this.updateSupply(); },
  pickUnit(e) {
    const u = e.currentTarget.dataset.u;
    const patch = { unit: u };
    if (u === this.data.packUnit) patch.packUnit = ''; // 大小单位不能一样
    this.setData(patch);
  },

  tapDay(e) { this.applyDays(+e.currentTarget.dataset.d); },
  switchCustom() { this.setData({ customMode: true }); },
  onCustomExpire(e) {
    const v = e.detail.value;
    this.setData({ expireDate: v, expireDateCN: store.fmtCN(v), selDays: -1 });
  },

  save() {
    const name = (this.data.name || '').trim();
    if (!name) { wx.showToast({ title: '请先填写名称', icon: 'none' }); return; }

    // 清单里已有同名同分类的条目 → 问一下：直接加数量，还是分开记
    const dup = store.getItems().find(x => x.name === name && x.category === this.data.cat);
    if (dup) {
      wx.showModal({
        title: '已经有「' + name + '」了',
        content: '清单里还有' + (dup.quantity || 0) + (dup.unit || '') + '。点「加上去」把这次的数量直接加进去，不用记两条。',
        confirmText: '加上去',
        cancelText: '分开记',
        success: (r) => {
          if (r.confirm) this.mergeInto(dup);
          else this.doSave(name);
        }
      });
      return;
    }
    this.doSave(name);
  },

  // 同名物品：把这次的数量加到已有条目上（新拍的信息顺带更新）
  mergeInto(dup) {
    const addQty = this.data.quantity || 1;
    const merged = Object.assign({}, dup);
    merged.quantity = (dup.quantity || 0) + addQty;
    // 这次拍照读到的新信息更准，有就更新（到期日/生产日期/保质期/规格/每日用量）
    const psN = parseInt(this.data.packSize, 10);
    if (psN > 0) { merged.packSize = psN; merged.packUnit = ''; merged.smallName = this.data.smallName; }
    if (this.data.unit) merged.unit = this.data.unit;
    if (this.data.expireDate) merged.expireDate = this.data.expireDate;
    if (this.data.prodDate) merged.prodDate = this.data.prodDate;
    const shelf = this.shelfText();
    if (shelf) merged.shelfLife = shelf;
    const doseN = parseFloat(this.data.dose);
    if (doseN > 0) { merged.dailyDose = doseN; merged.people = this.data.people || merged.people || 1; }
    if (this.data.cat === 'health' && this.data.groupKey) merged.groupKey = this.data.groupKey;
    // 新拍的照片追加到后面（异步传云端，失败不影响本机）
    const photos = this.data.photos.slice();
    if (photos.length) {
      const start = (dup.images || []).length;   // 新照片在 images 里的起始下标
      merged.images = (dup.images || []).concat(photos).slice(0, 9);
      merged.image = merged.images[0] || '';
      const pid = dup.id;
      family.uploadPhotos(photos, pid + '_' + Date.now()).then((cloudPaths) => {
        if (!(cloudPaths || []).some(Boolean)) return;
        const fresh = store.getItem(pid);
        if (!fresh) return;
        // imagesCloud 必须和 images 一一对应：前面留空位，别让新照片错位
        const base = (fresh.imagesCloud || []).slice();
        while (base.length < start) base.push(null);
        cloudPaths.forEach((p, i) => { if (p) base[start + i] = p; });
        fresh.imagesCloud = base;
        store.updateItem(fresh);
      });
    }
    store.updateItem(merged); // 数量增加时 updateItem 自动重置计划基准
    speech.speak('「' + merged.name + '」又买了' + addQty + (this.data.unit || '') + '，加在一起了，现在共有' + merged.quantity + (merged.unit || '') + '。');
    wx.showToast({ title: '✓ 已加上，共' + merged.quantity + (merged.unit || ''), icon: 'success' });
    setTimeout(() => wx.navigateBack(), 900);
  },

  doSave(name) {

    const psN = parseInt(this.data.packSize, 10);
    const item = {
      id: 'i' + Date.now(),
      category: this.data.cat,
      name,
      quantity: this.data.quantity,
      unit: this.data.unit,
      packSize: psN > 0 ? psN : 0,
      packUnit: '',
      smallName: psN > 0 ? this.data.smallName : '',
      groupKey: this.data.cat === 'health' ? (this.data.groupKey || store.groupOf({ name: name })) : '',
      buyDate: this.data.buyDate,
      image: this.data.photos[0] || '',
      images: this.data.photos.slice(),
      createdAt: Date.now()
    };

    // 照片传云端（失败不影响保存，本机仍可看；家人通过签名地址查看）
    if (this.data.photos.length) {
      const pid = item.id;
      family.uploadPhotos(this.data.photos, pid).then((cloudPaths) => {
        const paths = cloudPaths || [];
        if (!paths.some(Boolean)) return;   // 一张都没成功：已进重试队列，下次启动再传
        const fresh = store.getItem(pid);
        if (fresh) {
          fresh.imagesCloud = paths;        // 与 images 等长、同下标
          store.updateItem(fresh);
        }
      });
    }

    if (store.isPerishable(this.data.cat)) {
      if (!this.data.expireDate) { wx.showToast({ title: '请选择到期时间', icon: 'none' }); return; }
      item.expireDate = this.data.expireDate;
      item.location = this.data.location;
      item.planStart = store.todayStr();
      // 计划基准 = 小包总数
      item.initialQty = item.quantity * (item.packSize > 0 ? item.packSize : 1);
      // 保健品信息搜集：生产日期 / 保质期 / 每日用量（按表格项目）
      if (this.data.prodDate) item.prodDate = this.data.prodDate;
      const shelf = this.shelfText();
      if (shelf) item.shelfLife = shelf;
      const doseN = parseFloat(this.data.dose);
      if (doseN > 0) { item.dailyDose = doseN; item.people = this.data.people || 1; }
      store.addItem(item);
      const when = this.data.selDays > 0 ? this.data.selDays + '天后' : this.data.expireDateCN;
      const su = store.smallUnit(item);
      const specTxt = item.packSize ? '（每' + item.unit + item.packSize + su + '）' : '';
      const shelfTxt = item.shelfLife ? '，保质期' + item.shelfLife : '';
      let supplyTxt = '';
      if (item.dailyDose > 0) {
        const total = store.totalSmall(item);
        const perDay = store.dailyDoseTotal(item);
        const sd = Math.floor(total / perDay);
        const who = store.peopleOf(item) > 1
          ? '每人每天' + item.dailyDose + su + '、' + store.peopleOf(item) + '个人吃'
          : '每天' + item.dailyDose + su;
        supplyTxt = sd >= 1 ? '，' + who + '，够吃' + sd + '天' : '';
      }
      const pace = store.paceText(item.initialQty / Math.max(1, store.diffDays(item.planStart, item.expireDate)) / store.peopleOf(item), su);
      speech.speak('已保存' + name + '，共' + item.quantity + (item.unit || '') + specTxt + '，放在' + item.location + '，' + when + '到期' + shelfTxt + supplyTxt + '，' + pace + '刚好吃完。');
    } else {
      store.addItem(item);
      speech.speak('已保存' + name + '，共' + item.quantity + (item.unit || '') + '。');
    }

    wx.showToast({ title: '✓ 已保存', icon: 'success' });
    setTimeout(() => wx.navigateBack(), 900);
  }
});
