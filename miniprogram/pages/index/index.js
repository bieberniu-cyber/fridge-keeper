// pages/index/index.js —— 首页 · 清单（食品 / 生活用品）
const store = require('../../utils/store.js');
const speech = require('../../utils/speech.js');

Page({
  data: {
    fontClass: 'fz-max',
    cats: store.CATEGORIES,
    cat: 'food',
    locTabs: ['全部', '冷藏室', '冷冻室', '门架', '常温'],
    activeLoc: 0,
    banner: { cls: 'none', text: '👍 都妥妥的' },
    items: [],
    rows: [],            // 保健品：分组标题 + 卡片，一起循环渲染
    sections: [],        // 保健品功效分组（顶部直达条用）
    activeSection: '',
    emptyText: '',
    voiceOn: true,
    showModal: false,
    modalItem: null,
    modalText: '',
    modalOk: ''
  },

  onShow() {
    const s = store.getSettings();
    this.setData({ fontClass: 'fz-' + s.fontSize, voiceOn: s.voice });
    this.refresh();
    this.maybeAnnounce(s);
  },

  refresh() {
    const s = store.getSettings();
    const all = store.sortedItems(s.remindDays);
    const perish = all.filter(x => store.isPerishable(x.category)); // 食品 + 保健品
    const sups = all.filter(x => x.category === 'supply');

    const exp = perish.filter(x => x.status.code === 'expired').length;
    const soon = perish.filter(x => x.status.code === 'soon').length;
    const slow = perish.filter(x => x.plan && x.plan.behind).length;
    const low = sups.filter(x => x.stock.code !== 'ok');

    // 横幅：过期 > 临期 > 吃得慢 > 补货，逐条拼出
    let banner;
    if (exp || soon || slow || low.length) {
      const parts = [];
      if (soon) parts.push('⏰ ' + soon + ' 样快到期');
      if (exp) parts.push('⚠ ' + exp + ' 样已过期');
      if (slow) parts.push('📖 ' + slow + ' 样吃得比计划慢');
      if (low.length) parts.push('🧻 ' + low.length + ' 样用品要补货');
      banner = { cls: exp ? 'danger' : 'warn', text: parts.join('，') };
    } else {
      banner = { cls: 'none', text: '👍 都妥妥的' };
    }

    let items, rows = [], sections = [];
    if (this.data.cat === 'supply') {
      items = sups;
      rows = items.map(it => Object.assign({}, it, { key: 'i_' + it.id }));
    } else if (this.data.cat === 'health') {
      // 保健品：按功效分组（同类放一起），组内按到期日由近到远
      items = perish.filter(x => x.category === 'health');
      sections = store.healthSections(items);
      rows = store.sectionRows(sections);
    } else {
      const loc = this.data.locTabs[this.data.activeLoc];
      items = perish.filter(x => x.category === 'food' && (loc === '全部' || x.location === loc));
      rows = items.map(it => Object.assign({}, it, { key: 'i_' + it.id }));
    }

    const emptyText = this.data.cat === 'supply'
      ? '还没有生活用品记录'
      : (this.data.cat === 'health'
        ? '还没有保健品记录'
        : (this.data.activeLoc === 0 ? '这里还没有食品' : '这个位置还没有食品'));
    const activeSection = sections.length && sections.some(s => s.k === this.data.activeSection)
      ? this.data.activeSection : (sections.length ? sections[0].k : '');
    this.setData({ banner, items, rows, sections, activeSection, emptyText });
  },

  // 点顶部功效分类，直接滚到该组
  jumpGroup(e) {
    const k = e.currentTarget.dataset.k;
    this.setData({ activeSection: k });
    wx.pageScrollTo({ selector: '#grp-' + k, duration: 260, offsetTop: -56 });
  },

  // 进入小程序时语音播报概况（每次前台会话只播一次）
  maybeAnnounce(s) {
    if (!s.voice || !speech.available()) return;
    const app = getApp();
    if (app.globalData.voiceAnnounced) return;
    const all = store.sortedItems(s.remindDays);
    const foods = all.filter(x => store.isPerishable(x.category));
    const exp = foods.filter(x => x.status.code === 'expired');
    const soon = foods.filter(x => x.status.code === 'soon');
    const slow = store.behindItems(s.remindDays);
    const low = all.filter(x => x.category === 'supply' && x.stock.code !== 'ok');
    if (!exp.length && !soon.length && !low.length && !slow.length) return;

    let text = '';
    if (soon.length || exp.length) {
      text = '您有';
      if (soon.length) text += soon.length + '样快到期';
      if (exp.length) text += (soon.length ? '，' : '') + exp.length + '样已经过期，请注意';
      text += '。';
    }
    if (slow.length) text += '另外，' + slow[0].name + '吃得比计划慢，' + slow[0].plan.needLabel + '。';
    if (low.length) text += '生活用品里，' + low[0].name + '该补货了。';
    app.globalData.voiceAnnounced = true;
    speech.speak(text);
  },

  switchCat(e) {
    // 必须走 setData，否则 wxml 里的选中高亮（cat === item.k ? 'on' : ''）不会更新
    this.setData({ cat: e.currentTarget.dataset.k, activeLoc: 0, activeSection: '' });
    this.refresh();
  },

  switchLoc(e) {
    this.setData({ activeLoc: +e.currentTarget.dataset.i });
    this.refresh();
  },

  // 卡片上快速「－1」：吃掉/用掉一个；食品减到 0 时记入历史
  quickMinus(e) {
    const it = store.getItem(e.currentTarget.dataset.id);
    if (!it) return;
    it.quantity = Math.max(0, (it.quantity || 1) - 1);
    if (it.quantity === 0) {
      if (store.isPerishable(it.category)) {
        // 食品吃完：问一下是吃掉还是扔掉，然后记入历史
        wx.showActionSheet({
          itemList: ['😋 吃掉了', '🗑 扔掉了（过期 / 坏掉了）', '🗑 扔掉了（不好吃）'],
          success: (res) => {
            if (res.tapIndex === 0) this.finishFromList(it, 'eaten', '');
            else if (res.tapIndex === 1) this.finishFromList(it, 'thrown', '过期/坏掉了');
            else if (res.tapIndex === 2) this.finishFromList(it, 'thrown', '不好吃');
          },
          fail: () => { store.updateItem(it); this.refresh(); }
        });
        return;
      }
      // 用品用完：保留在清单里显示「⚠ 用完了」
      store.updateItem(it);
      this.refresh();
      speech.speak(it.name + '用完了，该买新的了。');
      return;
    }
    store.updateItem(it);
    this.refresh();
    wx.showToast({ title: it.name + ' 还剩 ' + it.quantity + (it.unit === '盒' ? '盒' : (it.unit || '')), icon: 'none' });
  },

  // 卡片上快速「＋1」：又买了，直接加一盒（计划基准自动重置）
  quickPlus(e) {
    const it = store.getItem(e.currentTarget.dataset.id);
    if (!it) return;
    it.quantity = Math.min(999, (it.quantity || 0) + 1);
    store.updateItem(it);
    this.refresh();
    const unitTxt = it.unit === '盒' ? '盒' : (it.unit || '');
    wx.showToast({ title: it.name + ' 现在共 ' + it.quantity + unitTxt, icon: 'none' });
  },

  finishFromList(it, type, reason) {
    store.finishItem(it.id, type, reason);
    if (type === 'eaten') speech.speak(it.name + '吃完了，已记到历史里。');
    else speech.speak(it.name + '扔掉了，原因是' + reason + '，已记到历史里。');
    wx.showToast({ title: type === 'eaten' ? '已记入历史：吃掉了' : '已记入历史：扔掉了', icon: 'none' });
    this.refresh();
  },

  goAdd() { wx.navigateTo({ url: '/pages/add/add?cat=' + this.data.cat }); },
  goReminder() { wx.switchTab({ url: '/pages/reminder/reminder' }); },
  openDetail(e) { wx.navigateTo({ url: '/pages/detail/detail?id=' + e.currentTarget.dataset.id }); },

  // 「吃完了」按钮：食品/保健品三选一记入历史；用品确认后删除
  askRemove(e) {
    const it = store.getItem(e.currentTarget.dataset.id);
    if (!it) return;
    if (store.isPerishable(it.category)) {
      wx.showActionSheet({
        itemList: ['😋 吃掉了', '🗑 扔掉了（过期 / 坏掉了）', '🗑 扔掉了（不好吃）'],
        success: (res) => {
          if (res.tapIndex === 0) this.finishFromList(it, 'eaten', '');
          else if (res.tapIndex === 1) this.finishFromList(it, 'thrown', '过期/坏掉了');
          else if (res.tapIndex === 2) this.finishFromList(it, 'thrown', '不好吃');
        }
      });
      return;
    }
    this.setData({
      showModal: true,
      modalItem: it,
      modalText: '要把「' + it.name + '」删掉吗？',
      modalOk: '🗑 确定删除'
    });
  },
  confirmRemove() {
    const it = this.data.modalItem;
    if (!it) return;
    store.removeItem(it.id);
    this.setData({ showModal: false, modalItem: null });
    this.refresh();
    wx.showToast({ title: '已删除', icon: 'none' });
    speech.speak(it.name + '已删除。');
  },
  cancelModal() { this.setData({ showModal: false, modalItem: null }); },
  noop() {},

  // 首页一键开关语音
  toggleVoice() {
    const s = store.getSettings();
    s.voice = !s.voice;
    store.saveSettings(s);
    this.setData({ voiceOn: s.voice });
    if (s.voice) speech.speak('语音播报已打开');
  },

  onUnload() { speech.stop(); },
  onHide() { speech.stop(); }
});
