// pages/history/history.js —— 历史：吃掉的 / 扔掉的都留档
const store = require('../../utils/store.js');
const speech = require('../../utils/speech.js');

Page({
  data: {
    fontClass: 'fz-max',
    records: [],
    eatenCount: 0,
    thrownCount: 0,
    wastedCount: 0,
    showModal: false,
    modalText: '',
    modalId: ''
  },

  onShow() {
    const s = store.getSettings();
    this.setData({ fontClass: 'fz-' + s.fontSize });
    this.refresh(s.voice);
  },

  refresh(voice) {
    const raw = store.getHistory().map(h => {
      const lb = store.finishLabel(h);
      return Object.assign({}, h, {
        badgeText: lb.text,
        badgeCls: lb.cls,
        buyCN: store.fmtCN(h.buyDate),
        finishCN: store.fmtCN(h.finishDate),
        qtyLabel: '×' + (h.quantity || 0) + (h.unit || '')
      });
    });
    const eaten = raw.filter(x => x.finishType === 'eaten').length;
    const thrown = raw.length - eaten;
    const wasted = raw.filter(x => x.finishType === 'thrown' && x.throwReason === '过期/坏掉了').length;
    this.setData({
      records: raw,
      eatenCount: eaten,
      thrownCount: thrown,
      wastedCount: wasted
    });
    if (voice && raw.length && speech.available()) {
      speech.speak('历史记录里，吃掉了' + eaten + '样，扔掉了' + thrown + '样。');
    }
  },

  // 点一条：确认后删除这条历史
  askDelete(e) {
    const id = e.currentTarget.dataset.id;
    const r = this.data.records.find(x => x.id === id);
    if (!r) return;
    this.setData({ showModal: true, modalText: '要删掉「' + r.name + '」这条历史记录吗？', modalId: id });
  },
  confirmDelete() {
    store.removeHistory(this.data.modalId);
    this.setData({ showModal: false, modalId: '' });
    const s = store.getSettings();
    this.refresh(s.voice);
    wx.showToast({ title: '已删除', icon: 'none' });
  },
  cancelModal() { this.setData({ showModal: false, modalId: '' }); },
  noop() {},

  onUnload() { speech.stop(); },
  onHide() { speech.stop(); }
});
