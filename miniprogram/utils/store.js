// utils/store.js —— 数据存储与状态计算
// V4：本地缓存（秒开、离线可用）+ 云端同步（家庭共用，改动先进队列异步上云）
// 计算逻辑与 V3 完全一致，页面无需感知同步细节。
const ITEMS_KEY = 'fridge_items_v2';
const HISTORY_KEY = 'fridge_history_v1';
const AI_KEY = 'fridge_ai';
const SETTINGS_KEY = 'fridge_settings';
const QUEUE_KEY = 'fridge_sync_queue';
const OLD_FOODS_KEY = 'fridge_foods'; // V1 旧数据，用于自动迁移

const LOCATIONS = ['冷藏室', '冷冻室', '门架', '常温'];
const LOCATION_ICONS = { '冷藏室': '❄️', '冷冻室': '🧊', '门架': '🚪', '常温': '🌡️', '药箱': '🧰', '抽屉': '🗄️' };
// 保健品常用存放位置
const HEALTH_LOCATIONS = ['药箱', '抽屉', '常温', '冷藏室'];

// 三大类：食品（管过期）/ 保健品（管过期+按天吃）/ 生活用品（管存量）
const CATEGORIES = [
  { k: 'food', t: '食品', icon: '🥬' },
  { k: 'health', t: '保健品', icon: '💊' },
  { k: 'supply', t: '生活用品', icon: '🧻' }
];
const UNITS = ['个', '盒', '袋', '瓶', '粒', '片', '板', '包', '桶', '斤', '节', '卷', '罐'];
// 规格：大包装单位候选（「1盒=30包」里的「盒」）
const PACK_UNITS = ['盒', '瓶', '袋', '桶', '罐'];
// 保质期：快捷选项 + 自定义单位
const SHELF_CHIPS = ['6个月', '9个月', '12个月', '18个月', '24个月', '36个月'];
const SHELF_UNITS = ['天', '周', '个月', '年'];
// 数量两级单位：大包装单位（整盒整瓶买）+ 小单位（按天吃的份）
const BIG_UNITS = PACK_UNITS; // 盒 瓶 袋 桶 罐
const SMALL_UNITS = ['小包', '片', '粒', '条', '根', '个'];
// 散装/小单位直选列表：鱼、肉这类没有大包装的
const LOOSE_UNITS = ['条', '斤', '个', '袋', '块', '份', '片', '根'];

// 保健品功效分组：同类的放一起（s=短名，用于顶部直达条；kw=按名称自动归类）
// 顺序即关键词优先级：「复合维生素」比「维生素C」更具体，所以放前面先匹配
const HEALTH_GROUPS = [
  { k: 'multivit', t: '复合维生素', s: '复合维生素', icon: '💊',
    kw: ['复合维生素', '多维', '善存', '金维他', '21金维'] },
  { k: 'omega3', t: 'Omega-3 护心脑', s: 'Omega-3', icon: '🐟',
    kw: ['鱼油', '亚麻籽', '胡麻籽', '紫苏籽', '深海鱼', '磷虾', 'dha', 'epa', 'omega'] },
  { k: 'bone', t: '补钙壮骨', s: '补钙', icon: '🦴',
    kw: ['钙', '氨糖', '软骨素', '维生素d', '维d', 'vd', '骨胶原'] },
  { k: 'immunity', t: '免疫肠道', s: '免疫肠道', icon: '🛡️',
    kw: ['益生菌', '乳铁', '免疫', '酵素', '维生素c', '维c', '锌', '硒'] },
  { k: 'eye', t: '护眼明目', s: '护眼', icon: '👁️',
    kw: ['叶黄素', '玉米黄', '越橘', '蓝莓', '胡萝卜素', '护眼'] },
  // 谷物冲调放蛋白前面：否则「低蛋白米」会被「蛋白」抢走
  { k: 'grain', t: '谷物冲调', s: '谷物冲调', icon: '🌾',
    kw: ['葛根', '藕粉', '芋头', '胚芽', '燕麦', '麦片', '米糊', '芝麻糊', '椰子粉',
      '山药粉', '薏米', '五谷', '杂粮', '莲子', '玉米糊', '蛋白米'] },
  { k: 'protein', t: '蛋白增肌', s: '蛋白增肌', icon: '💪',
    kw: ['蛋白', '乳清', '肌酸', '氨基酸', '增肌'] },
  { k: 'fiber', t: '膳食纤维通便', s: '膳食纤维', icon: '🥬',
    kw: ['膳食纤维', '纤维', '菊粉', '西芹', '洋车前', '车前子', '低聚果糖', '通便'] },
  { k: 'tea', t: '花草茶饮', s: '花草茶', icon: '🍵',
    kw: ['茶', '罗汉果', '胖大海', '菊花', '决明子', '金银花', '山楂', '大麦'] },
  { k: 'qi', t: '补气养血', s: '补气养血', icon: '🩸',
    kw: ['枸杞', '五红', '红枣', '阿胶', '当归', '补血', '气血', '红参', '桂圆', '补铁', '铁剂'] },
  { k: 'sport', t: '运动补给', s: '运动补给', icon: '⚡',
    kw: ['电解质', '甜菜', '盐丸', '补液', '能量胶', '运动饮'] },
  { k: 'sleep', t: '助眠舒缓', s: '助眠', icon: '🌙',
    kw: ['褪黑素', 'gaba', '助眠', '安神', '镁'] },
  { k: 'other', t: '其他保健品', s: '其他', icon: '🗂️', kw: [] }
];
// 单个物品属于哪一组：手动选过（groupKey）优先，否则按名称关键词自动认
function groupOf(item) {
  const gk = item && item.groupKey;
  if (gk && HEALTH_GROUPS.some(g => g.k === gk)) return gk;
  const n = String((item && item.name) || '').toLowerCase();
  for (let i = 0; i < HEALTH_GROUPS.length; i++) {
    const g = HEALTH_GROUPS[i];
    if (!g.kw.length) continue;
    if (g.kw.some(w => n.indexOf(w) > -1)) return g.k;
  }
  return 'other';
}
function groupMeta(k) {
  for (let i = 0; i < HEALTH_GROUPS.length; i++) if (HEALTH_GROUPS[i].k === k) return HEALTH_GROUPS[i];
  return HEALTH_GROUPS[HEALTH_GROUPS.length - 1];
}

// 有保质期、要按计划吃的类目（食品 + 保健品）
function isPerishable(c) { return c === 'food' || c === 'health'; }

// 扔掉原因
const THROW_REASONS = ['过期/坏掉了', '不好吃', '其他'];
const DEFAULT_SETTINGS = { fontSize: 'max', voice: true, remindDays: 3 };

// 写入后交给 family.js 异步同步上云（延迟合并，失败自动重试）
function cloudPush(op) {
  const q = wx.getStorageSync(QUEUE_KEY) || [];
  q.push(op);
  wx.setStorageSync(QUEUE_KEY, q);
  try {
    const fam = require('./family.js');
    if (fam && fam.flushSoon) fam.flushSoon();
  } catch (e) { /* 云模块不可用时仅本地保存 */ }
}

/* ---------- 条目数据 ---------- */
function getItems() {
  let list = wx.getStorageSync(ITEMS_KEY);
  if (!list) {
    // V1 旧数据迁移：视为食品，数量默认 1
    const old = wx.getStorageSync(OLD_FOODS_KEY);
    if (old && old.length) {
      list = old.map(f => Object.assign({}, f, { category: 'food', quantity: 1, unit: '个' }));
      wx.setStorageSync(ITEMS_KEY, list);
    } else {
      return [];
    }
  }
  // V3 字段补齐（迁移旧条目：计划从今天开始算）
  const today = todayStr();
  let changed = false;
  list = list.map(it => {
    const n = Object.assign({}, it);
    if (n.image === undefined) { n.image = ''; changed = true; }
    // V4.1 多照片：images 数组（第一张即 image，兼容旧数据）
    if (n.images === undefined) { n.images = n.image ? [n.image] : []; changed = true; }
    if (n.image === '' && n.images.length) { n.image = n.images[0]; changed = true; }
    if (isPerishable(n.category) && !n.planStart) {
      n.planStart = today;
      // 计划基准按「小包总数」算：几盒 × 每盒几小包
      n.initialQty = (n.quantity || 1) * (n.packSize > 0 ? n.packSize : 1);
      changed = true;
    }
    return n;
  });
  if (changed) wx.setStorageSync(ITEMS_KEY, list);
  return list;
}
function saveItems(list) { wx.setStorageSync(ITEMS_KEY, list); }
function addItem(item) {
  const l = getItems(); l.push(item); saveItems(l);
  cloudPush({ t: 'up', k: item.id, p: item, f: false });
}
function updateItem(item) {
  const l = getItems();
  const i = l.findIndex(x => x.id === item.id);
  if (i > -1) {
    // 数量增加（又买了）时，重置计划基准（按小单位总数比，别拿盒数比总量）
    if (isPerishable(item.category) && totalSmall(item) > (item.initialQty || 0)) {
      item.initialQty = totalSmall(item);
      item.planStart = todayStr();
    }
    l[i] = item; saveItems(l);
    cloudPush({ t: 'up', k: item.id, p: item, f: false });
  }
}
function removeItem(id) {
  saveItems(getItems().filter(x => x.id !== id));
  cloudPush({ t: 'del', k: id });
}
function getItem(id) { return getItems().find(x => x.id === id); }

/* ---------- 历史记录（吃完 / 扔掉的食品留档） ---------- */
function getHistory() {
  const h = wx.getStorageSync(HISTORY_KEY);
  return (h || []).sort((a, b) => (b.finishedAt || 0) - (a.finishedAt || 0));
}
function finishItem(id, finishType, throwReason) {
  const it = getItem(id);
  if (!it) return null;
  removeItem(id); // 已在 removeItem 里向云端排队删除旧行
  const entry = Object.assign({}, it, {
    finishedAt: Date.now(),
    finishDate: todayStr(),
    finishType: finishType,            // 'eaten' | 'thrown'
    throwReason: throwReason || ''     // '过期/坏掉了' | '不好吃' | '其他'
  });
  const h = wx.getStorageSync(HISTORY_KEY) || [];
  h.push(entry);
  wx.setStorageSync(HISTORY_KEY, h);
  // 云端：同一条记录转为「已成历史」状态
  cloudPush({ t: 'up', k: id, p: entry, f: true });
  return entry;
}
function removeHistory(id) {
  wx.setStorageSync(HISTORY_KEY, getHistory().filter(x => x.id !== id));
  cloudPush({ t: 'del', k: id });
}
function finishLabel(entry) {
  if (entry.finishType === 'eaten') return { text: '✓ 吃掉了', cls: 'eaten' };
  return { text: '🗑 扔掉了·' + (entry.throwReason || '其他'), cls: 'thrown' };
}

/* ---------- 设置 ---------- */
function getSettings() { return Object.assign({}, DEFAULT_SETTINGS, wx.getStorageSync(SETTINGS_KEY) || {}); }
function saveSettings(s) { wx.setStorageSync(SETTINGS_KEY, s); }
function getAI() { return Object.assign({ apiKey: '' }, wx.getStorageSync(AI_KEY) || {}); }
function saveAI(ai) { wx.setStorageSync(AI_KEY, ai); }

/* ---------- 日期与状态（全部按自然日计算） ---------- */
function fmtDate(d) {
  const p = n => (n < 10 ? '0' + n : '' + n);
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function todayStr() { return fmtDate(new Date()); }
function fmtCN(dateStr) {
  const p = (dateStr || '').split('-');
  if (p.length < 3) return dateStr || '';
  return (+p[1]) + '月' + (+p[2]) + '日';
}
function parseDate(s) {
  const p = (s || '').split('-');
  if (p.length < 3) return null;
  return new Date(+p[0], +p[1] - 1, +p[2]);
}
function daysLeft(expireDate) {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((parseDate(expireDate) - t) / 86400000);
}
function diffDays(aStr, bStr) { // b - a（天）
  return Math.round((parseDate(bStr) - parseDate(aStr)) / 86400000);
}

/* ---------- 生产日期 + 保质期 → 到期日 ---------- */
// 把「24个月」「18个月」「7天」「2年」这类原文拆成可计算的结构
function parseShelfLife(str) {
  const t = String(str || '').trim();
  let m;
  if ((m = t.match(/(\d+)\s*个?月/))) return { unit: 'months', n: +m[1], text: m[1] + '个月' };
  if ((m = t.match(/(\d+)\s*年/))) return { unit: 'months', n: (+m[1]) * 12, text: m[1] + '年' };
  if ((m = t.match(/(\d+)\s*周/))) return { unit: 'days', n: (+m[1]) * 7, text: m[1] + '周' };
  if ((m = t.match(/(\d+)\s*天/))) return { unit: 'days', n: +m[1], text: m[1] + '天' };
  return null;
}
function addMonths(dateStr, n) {
  const d = parseDate(dateStr);
  if (!d) return '';
  const day = d.getDate();
  d.setMonth(d.getMonth() + n); // 月末溢出由 Date 自动进位
  if (d.getDate() !== day) d.setDate(0);
  return fmtDate(d);
}
// 到期日 = 生产日期 + 保质期；算不出返回空
function computeExpire(prodDate, shelfLife) {
  const dur = parseShelfLife(shelfLife);
  if (!parseDate(prodDate) || !dur) return '';
  return dur.unit === 'months' ? addMonths(prodDate, dur.n) : fmtDate(new Date(parseDate(prodDate).getTime() + dur.n * 86400000));
}

// 食品：过期状态
function statusOf(item, remindDays) {
  const d = daysLeft(item.expireDate);
  if (d < 0) return { code: 'expired', days: -d, label: '⚠ 已过期 ' + (-d) + ' 天' };
  if (d === 0) return { code: 'soon', days: 0, label: '⏰ 今天到期' };
  if (d <= remindDays) return { code: 'soon', days: d, label: '⏰ 还剩 ' + d + ' 天' };
  return { code: 'safe', days: d, label: '还剩 ' + d + ' 天' };
}

// 生活用品：存量状态（0 = 用完了；1 = 该补货了）
function stockOf(item) {
  const q = item.quantity || 0;
  if (q <= 0) return { code: 'out', label: '⚠ 用完了' };
  if (q <= 1) return { code: 'low', label: '该补货了' };
  return { code: 'ok', label: '还有 ' + q + (item.unit || '') };
}

// 统一数量模型：quantity = 大单位数（盒/瓶/罐…或散装单位），packSize = 一个大单位里有几个小单位
// 小单位名字存在 smallName（默认「小包」）；散装时 packSize=0、unit 本身就是小单位
function totalSmall(item) {
  return (item.quantity || 0) * (item.packSize > 0 ? item.packSize : 1);
}
// 小单位叫法：有大包装按 smallName（默认小包），散装沿用 unit 本身
function smallUnit(item) {
  if (item.packSize > 0) return item.smallName || '小包';
  return item.unit || '';
}
// 几个人一起吃/用（默认 1 人）
function peopleOf(item) {
  const n = Math.round(Number(item && item.people) || 1);
  return n >= 1 ? Math.min(20, n) : 1;
}
// 每人每天的量 → 全家每天总共消耗多少
function dailyDoseTotal(item) {
  const per = Number(item && item.dailyDose) || 0;
  return per > 0 ? per * peopleOf(item) : 0;
}
function round1(n) { return Math.round(n * 10) / 10; }

/* ---------- 食用进度计划 ---------- */
// 把「速率」说成人话：>=1 时「每天吃X」，<1 时「每Y天吃1个」
function paceText(perDay, unit) {
  if (perDay >= 0.95) {
    const v = Math.round(perDay * 10) / 10;
    return '每天吃 ' + v + unit;
  }
  const every = Math.max(2, Math.round(1 / perDay));
  return '每 ' + every + ' 天吃 1' + unit;
}
function planOf(item) {
  if (!isPerishable(item.category) || !item.expireDate) return null;
  const total = diffDays(item.planStart, item.expireDate);
  if (!(item.initialQty > 0) || !(total >= 1)) return null;
  const today = todayStr();
  const elapsed = Math.max(0, Math.min(total, diffDays(item.planStart, today)));
  const perDay = item.initialQty / total;
  const base = totalSmall(item);
  const consumed = Math.max(0, item.initialQty - base);
  const expected = perDay * elapsed;
  const behind = Math.max(0, expected - consumed);
  const remainDays = daysLeft(item.expireDate);
  const remainQty = base;
  const u = smallUnit(item);
  const ppl = peopleOf(item);
  const needPerDay = remainDays > 0 ? remainQty / remainDays : remainQty;
  // 按人算：家里几个人吃，每人每天要分担多少
  const needPerPerson = needPerDay / ppl;
  const perPersonPlan = perDay / ppl;

  const plan = {
    totalDays: total,
    elapsed: elapsed,
    consumed: consumed,
    people: ppl,
    paceLabel: (ppl > 1 ? '每人' : '') + paceText(perPersonPlan, u),
    pct: Math.min(100, Math.round((consumed / item.initialQty) * 100)),
    behind: behind >= 0.8,          // 差不到 1 个不算落后
    behindQty: Math.round(behind * 10) / 10,
    expectedQty: Math.round(expected * 10) / 10
  };
  if (remainDays < 0) {
    plan.needLabel = '已经过期了，请尽快处理';
  } else if (remainDays === 0) {
    plan.needLabel = '今天到期，还剩 ' + remainQty + u + '要吃完';
  } else if (ppl > 1) {
    plan.needLabel = '到到期还有 ' + remainDays + ' 天，每人' + paceText(Math.max(needPerPerson, 0), u) + '刚好吃完';
  } else {
    plan.needLabel = '到到期还有 ' + remainDays + ' 天，' + paceText(Math.max(needPerPerson, 0), u) + '刚好吃完';
  }
  if (plan.behind) {
    plan.warnLabel = '📖 未完成进度：按计划到今天应吃 ' + plan.expectedQty + u + '，还差 ' + plan.behindQty + u;
  }
  return plan;
}

function decorate(item, remindDays) {
  const perish = isPerishable(item.category);
  const u = smallUnit(item);
  const base = Object.assign({}, item, {
    buyCN: fmtCN(item.buyDate),
    expireCN: fmtCN(item.expireDate),
    locationIcon: LOCATION_ICONS[item.location],
    qtyLabel: '×' + (item.quantity || 0) + (item.unit || '')
  });
  // 规格：统一「每个大包装里有几个小单位」
  if (item.packSize > 0) {
    const su = smallUnit(item);
    base.specLabel = '每' + (item.unit || '盒') + item.packSize + su + '，共' + totalSmall(item) + su;
  }
  // 每日用量：每人每天吃多少 + 几个人吃 → 算够吃多久，吃不完会提示
  if (perish && item.dailyDose > 0) {
    const per = round1(item.dailyDose);
    const ppl = peopleOf(item);
    const totalPerDay = round1(dailyDoseTotal(item));
    base.people = ppl;
    base.dosePerPerson = per;
    base.dosePerDay = totalPerDay;
    base.doseLabel = ppl > 1
      ? ('每人每天 ' + per + u + ' × ' + ppl + '人 = ' + totalPerDay + u)
      : ('每天 ' + per + u);
    const supplyDays = Math.floor(totalSmall(item) / totalPerDay);
    base.supplyDays = supplyDays;
    base.supplyLabel = supplyDays >= 1 ? ('够吃/用约 ' + supplyDays + ' 天') : '';
    const left = daysLeft(item.expireDate);
    if (left > 0 && supplyDays > left) {
      // 想在到期前吃完，每人每天至少要吃到多少
      const need = Math.ceil(totalSmall(item) / left / ppl);
      base.doseWarn = '按' + (ppl > 1 ? ppl + '人每人每天' : '每天') + per + u
        + '到期前吃不完，' + (ppl > 1 ? '每人每天得吃' : '得每天吃') + need + u + '才不浪费';
    }
  }
  if (item.category === 'supply') return Object.assign(base, { stock: stockOf(item) });
  return Object.assign(base, {
    status: statusOf(item, remindDays),
    plan: planOf(item)
  });
}

// 排序：有保质期的（食品/保健品）先过期在前；用品存量少在前、新添加在前
function sortedItems(remindDays) {
  return getItems()
    .map(x => decorate(x, remindDays))
    .sort((a, b) => {
      const as = a.category === 'supply' ? 1 : 0;
      const bs = b.category === 'supply' ? 1 : 0;
      if (as !== bs) return as - bs;
      if (as === 0) return a.expireDate < b.expireDate ? -1 : 1;
      return (a.quantity - b.quantity) || ((b.createdAt || 0) - (a.createdAt || 0));
    });
}

/* ---------- 保健品：按功效分组（同类的放一起），组内按到期日由近到远 ---------- */
// 到期排序值：没填到期日的排最后
function expireRank(it) {
  if (!it || !it.expireDate) return 999999;
  const d = daysLeft(it.expireDate);
  return isNaN(d) ? 999999 : d;
}
// 传入已 decorate 的保健品数组，返回按「最早到期」排序的分组区块
function healthSections(list) {
  const buckets = {};
  (list || []).forEach(it => {
    const k = groupOf(it);
    if (!buckets[k]) buckets[k] = [];
    buckets[k].push(it);
  });
  const secs = [];
  HEALTH_GROUPS.forEach((g, gi) => {
    const arr = buckets[g.k];
    if (!arr || !arr.length) return;
    arr.sort((a, b) => (expireRank(a) - expireRank(b)) || ((b.createdAt || 0) - (a.createdAt || 0)));
    const min = expireRank(arr[0]);
    secs.push({
      k: g.k, t: g.t, s: g.s, icon: g.icon,
      items: arr, count: arr.length, order: gi, min: min,
      minLabel: min >= 999999 ? '未填到期日' : (min < 0 ? '已过期' : (min === 0 ? '今天到期' : '最近 ' + min + ' 天到期')),
      meta: g
    });
  });
  // 越紧急的组排越前；一样紧急就按预设顺序
  secs.sort((a, b) => (a.min - b.min) || (a.order - b.order));
  return secs;
}
// 展开成可渲染的行（分组标题行 + 卡片行），首页一个循环就能画完
function sectionRows(secs) {
  const rows = [];
  (secs || []).forEach(sec => {
    rows.push({
      type: 'head', key: 'h_' + sec.k, k: sec.k,
      t: sec.t, icon: sec.icon, count: sec.count, minLabel: sec.minLabel
    });
    sec.items.forEach(it => rows.push(Object.assign({}, it, { type: 'item', key: 'i_' + it.id })));
  });
  return rows;
}

// 落后于计划的食品/保健品列表（横幅 / 提醒中心用）
function behindItems(remindDays) {
  return getItems()
    .map(x => decorate(x, remindDays))
    .filter(x => isPerishable(x.category) && x.plan && x.plan.behind);
}

module.exports = {
  LOCATIONS, HEALTH_LOCATIONS, LOCATION_ICONS, CATEGORIES, UNITS, PACK_UNITS, THROW_REASONS, DEFAULT_SETTINGS,
  SHELF_CHIPS, SHELF_UNITS, BIG_UNITS, SMALL_UNITS, LOOSE_UNITS,
  HEALTH_GROUPS, groupOf, groupMeta, healthSections, sectionRows, expireRank,
  isPerishable, totalSmall, smallUnit, peopleOf, dailyDoseTotal,
  getItems, saveItems, addItem, updateItem, removeItem, getItem,
  getHistory, finishItem, removeHistory, finishLabel,
  getSettings, saveSettings, getAI, saveAI,
  fmtDate, todayStr, fmtCN, daysLeft, diffDays, parseDate, statusOf, stockOf,
  parseShelfLife, addMonths, computeExpire,
  planOf, paceText, decorate, sortedItems, behindItems
};
