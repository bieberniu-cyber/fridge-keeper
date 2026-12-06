// utils/ai.js —— 拍照识图：走 WorkBuddy 云端大模型网关
// 免密钥：不需要任何人填写 API Key，由云端统一提供。
// 容灾：轻量快速的视觉模型优先，某个模型出错/超时自动切换下一个。
// 核心原则：模型只「读」包装上印的内容（生产日期/保质期时长/到期日），
//          到期日的计算全部由代码完成——LLM 做日期算术不可靠。
const { cloud, ensureSession } = require('./cloud.js');
const store = require('./store.js');

// 识图模型容灾链（用户自选：快而省的在前，准但贵的殿后）
const PREFERRED = ['deepseek-v4.1-flash', 'glm-5.3-flash', 'space-bunny', 'glm-4.6v', 'auto'];
const LAST_GOOD_KEY = 'fridge_ai_model';
const SINGLE_MODEL_TIMEOUT = 25000;

// 模型只报「包装上印了什么」，禁止它自己计算日期
function buildPrompt() {
  return '请识别图片中的食品或生活用品，严格输出一个JSON对象（不要输出任何其他文字，不要用markdown代码块）。'
    + '你只负责「抄写」包装上印的字，禁止自己做任何日期计算。抄写数字时必须逐位看清，'
    + '特别小心形状相近的数字（如1和7、3和8、13和18、5和6），宁可放大细看也不要猜。字段：'
    + '{"name":"商品名称(简短中文,只写是什么东西,如:纯牛奶、钙片,不要带品牌)",'
    + '"brand":"包装上印的品牌/商标名,照抄原文,带系列名一起抄更好(如:伊利金典、蒙牛特仑苏、汤臣倍健);没印、字太小或看不清就写空字符串",'
    + '"category":"food、health或supply(食品用food,维生素鱼油钙片等保健品用health,垃圾袋等日用品用supply)",'
    + '"printedExpire":"包装上印的「保质期至/到期日/最佳赏味期至」后面的日期,按YYYY-MM-DD格式抄写,没印就写空字符串",'
    + '"productionDate":"包装上印的生产日期,按YYYY-MM-DD格式抄写(可能写作20260401或2026/04/01,统一转成YYYY-MM-DD),没印就写空字符串",'
    + '"shelfLife":"包装上印的保质期时长原文,一字不差地抄,如:12个月、7天、18个月、24个月,没印就写空字符串",'
    + '"packUnit":"大包装单位,是盒|瓶|袋|桶|罐之一(比如牛奶按盒卖写盒,钙片按瓶卖写瓶;没有大包装就写空字符串)",'
    + '"packSize":一大包装里有多少小份,数字(如「一盒30包」填30、「一瓶100粒」填100;没有大包装填0),'
    + '"location":"冷藏室|冷冻室|门架|常温 之一(按该食品的保存条件判断)",'
    + '"quantity":小单位的总数量,数字(如一盒30包填30,10盒每盒30包填300;看不清就填1),"unit":"个|盒|袋|瓶|卷|包|桶|斤|节|粒|片|罐|条 之一"}。'
    + 'printedExpire、productionDate、shelfLife 三个字段包装上没印的一律写空字符串，不要编造。';
}

/* ---------- 日期工具（计算全部在这里，代码保证精确） ---------- */
function addDays(dStr, n) {
  const d = store.parseDate(dStr);
  if (!d) return null;
  d.setDate(d.getDate() + n);
  return store.fmtDate(d);
}
// 加 N 个月（月末自动收敛，如 1月31日 + 1个月 = 2月28日）
function addMonths(dStr, n) {
  const d = store.parseDate(dStr);
  if (!d) return null;
  const day = d.getDate();
  d.setMonth(d.getMonth() + n);
  if (d.getDate() !== day) d.setDate(0);
  return store.fmtDate(d);
}
// 解析保质期时长原文："12个月" → {unit:'months',n:12}，"7天" → {unit:'days',n:7}
function parseDuration(text) {
  const t = String(text || '').replace(/\s/g, '');
  let m;
  if ((m = t.match(/(\d+)\s*个?月/))) return { unit: 'months', n: +m[1] };
  if ((m = t.match(/(\d+)\s*年/))) return { unit: 'months', n: (+m[1]) * 12 };
  if ((m = t.match(/(\d+)\s*周/))) return { unit: 'days', n: (+m[1]) * 7 };
  if ((m = t.match(/(\d+)\s*天/))) return { unit: 'days', n: +m[1] };
  return null;
}
// 包装上什么都没印时，按食品名称给常识保质期（天）
const COMMON_DAYS = [
  [/豆腐|豆花/, 3], [/鲜奶|牛奶|酸奶|乳饮品|奶油/, 14], [/面包|蛋糕|糕点|吐司/, 7],
  [/馒头|包子|花卷|水饺|馄饨/, 7], [/鸡蛋|鸭蛋|皮蛋/, 30], [/鲜肉|猪肉|牛肉|肉串|火腿|香肠|熟食|卤味/, 5],
  [/大米|面粉|挂面|面条|米粉|米线/, 180], [/食用油|花生油|菜籽油|调和油|香油/, 540],
  [/酱油|醋|料酒|蚝油|豆瓣酱|调味/, 365], [/盐|白糖|冰糖|红糖/, 730],
  [/奶粉|米粉糊/, 540], [/饮料|矿泉水|果汁|可乐|汽水|茶饮/, 365], [/罐头|午餐肉/, 1095],
  [/洗衣液|洗洁精|纸巾|抽纸|卷纸|垃圾袋/, 1095]
];
function commonSenseExpire(name, today) {
  const n = String(name || '');
  for (let i = 0; i < COMMON_DAYS.length; i++) {
    if (COMMON_DAYS[i][0].test(n)) return addDays(today, COMMON_DAYS[i][1]);
  }
  return addDays(today, 7); // 实在认不出是啥，保守按 7 天
}

// 由模型的「抄写结果」计算到期日（优先级：印的到期日 > 生产日期+时长 > 仅时长 > 常识）
function computeExpire(r, today) {
  if (r.expireDate) return r.expireDate; // sanitize 已验证的印刷到期日
  const dur = parseDuration(r.shelfLife);
  if (r.productionDate && dur) {
    return dur.unit === 'months' ? addMonths(r.productionDate, dur.n) : addDays(r.productionDate, dur.n);
  }
  if (dur) return dur.unit === 'months' ? addMonths(today, dur.n) : addDays(today, dur.n);
  return commonSenseExpire(r.name, today);
}

/* ---------- 抄写结果的清洗校验 ---------- */
// 兼容各种印刷日期格式：2026/04/01、20260401、2026-4-1 → 2026-04-01
function normDateStr(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  return s;
}
function validDate(v) {
  const s = normDateStr(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && store.parseDate(s) ? s : null;
}

function extractJSON(text) {
  if (!text) return null;
  let t = String(text).replace(/```json|```/g, '').trim();
  const m = t.match(/\{[\s\S]*\}/);
  if (m) t = m[0];
  try { return JSON.parse(t); } catch (e) { return null; }
}

// 品牌名清洗：去掉空格、拦掉模型爱写的占位词（「无」「品牌」「看不清」）和超长串
const BRAND_JUNK = /^(无|没有|未知|不详|不清楚|看不清|品牌|商标|品牌名|待定|none|null|n\/a|na|-+|—+|\?+|\/+)$/i;
function cleanBrand(v) {
  let s = String(v || '').replace(/[\s\u3000]+/g, '').replace(/^[「『"'（(]+|[」』"'）)]+$/g, '');
  if (!s || s.length > 12) return '';
  if (BRAND_JUNK.test(s)) return '';
  if (/品牌|商标|logo|LOGO|生产日期|保质期/.test(s)) return '';
  if (/^\d+$/.test(s)) return '';        // 纯数字一定是抄错行了
  return s;
}

function sanitize(data, today) {
  if (!data || !data.name) return null;
  const out = { name: String(data.name).slice(0, 20) };
  // 品牌：模型只抄不算。乱填（「无」「品牌」「看不清」）和超长的都丢掉，宁可不显
  const brand = cleanBrand(data.brand);
  if (brand) {
    out.brand = brand;
    // 名字里已经带了就不重复（「伊利伊利纯牛奶」）
    if (out.name.indexOf(brand) === -1) {
      const room = 20 - brand.length - 1;
      const tail = out.name.length > room ? out.name.slice(0, room) : out.name;
      out.name = brand + ' ' + tail;
    }
  }
  out.category = (data.category === 'supply' || data.category === 'health') ? data.category : 'food';
  // 印刷到期日：合法才用
  const pe = validDate(data.printedExpire || data.expireDate);
  if (pe) out.expireDate = pe;
  // 生产日期：合法且不晚于今天（生产日期不可能是未来；写未来的多半是抄错行）
  const pd = validDate(data.productionDate);
  if (pd && store.diffDays(pd, today) >= 0) out.productionDate = pd;
  // 保质期时长原文：原样保留，计算交给 computeExpire
  const sl = String(data.shelfLife || '').trim();
  if (sl && parseDuration(sl)) out.shelfLife = sl;
  const allLocs = store.LOCATIONS.concat(store.HEALTH_LOCATIONS);
  out.location = allLocs.indexOf(data.location) > -1 ? data.location
    : (out.category === 'health' ? '药箱' : '冷藏室');
  const q = Number(data.quantity);
  out.quantity = (q >= 1 && q <= 999) ? Math.round(q) : 1;
  out.unit = store.UNITS.indexOf(data.unit) > -1 ? data.unit : (out.category === 'food' ? '个' : '件');
  // 规格：模型读到「一大包装=N小份」才收，单位要合法且不与小单位相同
  const psN = Number(data.packSize);
  const pu = String(data.packUnit || '').trim();
  if (psN >= 2 && psN <= 999 && store.PACK_UNITS.indexOf(pu) > -1 && pu !== out.unit) {
    out.packSize = Math.round(psN);
    out.packUnit = pu;
  }
  return out;
}

function creditsOf(m) {
  const c = parseFloat(String(m.credits || '').replace(/[^0-9.]/g, ''));
  return isNaN(c) ? 9 : c;
}
function rank(m) {
  const i = PREFERRED.indexOf(m.id);
  return i > -1 ? i : 100 + creditsOf(m);
}

// 模型目录缓存 5 分钟
let modelCache = null;
let modelCacheAt = 0;
async function pickModels() {
  const now = Date.now();
  if (modelCache && now - modelCacheAt < 5 * 60 * 1000) return modelCache;
  let models = [];
  try { models = await cloud.llm.models.list(); } catch (e) { models = []; }
  const vision = models.filter(m => m.supportsImages === true && m.disabled !== true);
  vision.sort((a, b) => rank(a) - rank(b));
  const lastGood = wx.getStorageSync(LAST_GOOD_KEY);
  // 只有「用户没指定过顺序」的模型（会被上式排到 100 分之后）才让上次成功的插到最前。
  // 链内模型的顺序以用户设定为准，不能被历史记录顶掉。
  if (lastGood && PREFERRED.indexOf(lastGood) === -1) {
    const i = vision.findIndex(m => m.id === lastGood);
    if (i > 0) { const m = vision.splice(i, 1)[0]; vision.unshift(m); }
  }
  modelCache = vision;
  modelCacheAt = now;
  return vision;
}

function withTimeout(promise, ms) {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('TIMEOUT')), ms); })
  ]).finally(() => { if (timer) clearTimeout(timer); });
}

// hasDateInfo：模型是否读到了任何真实的日期信息（印刷到期日/生产日期/保质期时长）
function hasDateInfo(r) {
  return !!(r.expireDate || r.productionDate || r.shelfLife);
}

async function tryModel(model, base64, today, allowGuess) {
  let text = '';
  const run = (async () => {
    for await (const chunk of cloud.llm.chat.completions.create({
      model: model.id,
      messages: [
        { role: 'system', content: '你是冰箱食品识别助手。只输出一个JSON对象，不要输出任何其他文字。' },
        {
          role: 'user',
          content: [
            { type: 'text', text: buildPrompt() },
            { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + base64 } }
          ]
        }
      ],
      stream: true,
      temperature: 0.1
    })) {
      const d = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
      if (d && d.content) text += d.content;
    }
  })();
  await withTimeout(run, SINGLE_MODEL_TIMEOUT);
  const parsed = sanitize(extractJSON(text), today);
  if (!parsed) throw new Error('PARSE_FAIL');
  // 没读到任何日期信息 → 大概率没看清包装，先换下一个模型试试；
  // 只有整条链的最后一次机会才允许按常识兜底，保证老人永远能得到一个结果。
  if (!hasDateInfo(parsed) && !allowGuess) throw new Error('PARSE_FAIL');
  const expire = computeExpire(parsed, today);
  if (!expire) throw new Error('PARSE_FAIL');
  parsed.expireDate = expire;
  return parsed;
}

// base64: 不含 data: 前缀的 jpeg base64；cb(err, result)
function recognizeFood(base64, cb) {
  (async () => {
    const session = await ensureSession();
    if (!session) { cb(new Error('LOGIN')); return; }
    const models = await pickModels();
    if (!models.length) { cb(new Error('NO_MODEL')); return; }
    let lastErr = null;
    const chain = models.slice(0, 6);
    for (let i = 0; i < chain.length; i++) {
      try {
        const allowGuess = (i === chain.length - 1); // 最后一个模型才允许常识兜底
        const result = await tryModel(chain[i], base64, store.todayStr(), allowGuess);
        // last-good 记忆只信强模型（前三个）：弱模型「成功抄错」不该被固定到队首
        const pi = PREFERRED.indexOf(chain[i].id);
        if (pi > -1 && pi <= 2) wx.setStorageSync(LAST_GOOD_KEY, chain[i].id);
        cb(null, result);
        return;
      } catch (e) { lastErr = e; }
    }
    cb(lastErr || new Error('FAIL'));
  })();
}

function errMsg(e) {
  const code = (e && e.message) || '';
  if (code === 'LOGIN') return '还没连上微信账号，请退出小程序重新打开再试';
  if (code === 'NO_MODEL') return '识别引擎暂时不可用，请稍后再试';
  if (code === 'TIMEOUT') return '识别超时了，请再试一次';
  if (code === 'NETWORK') return '网络不通，请检查网络后再试';
  if (code === 'PARSE_FAIL') return '没认出来这张图，请拍得再清楚一点';
  if (code.indexOf('429') > -1 || code.indexOf('quota') > -1) return '识别次数到上限了，请稍后再试';
  return '识别失败了，请再试一次';
}

/* ---------- 保健品功效分类：内置模型自动分组 ---------- */
// 分类用便宜快模型就够，按「快而省」排序
const GROUP_MODELS = ['deepseek-v4.1-flash', 'glm-5.3-flash', 'space-bunny'];
const GROUP_TIMEOUT = 12000;

// 把可选分类拼成提示词（key=说明（举例））
function groupCatalog() {
  return store.HEALTH_GROUPS.map(g => {
    const eg = g.kw.length ? '（如' + g.kw.slice(0, 5).join('/') + '）' : '';
    return g.k + '=' + g.t + eg;
  }).join('；');
}
function groupPrompt(name) {
  return '你是家庭保健品分类助手。把下面这个东西分到最合适的一类，只能从下列 key 中选一个'
    + '（实在判断不出就选 other）：\n' + groupCatalog()
    + '\n\n要分类的名称：「' + name + '」'
    + '\n\n判断依据是它主要补什么/起什么作用，不是它的形态（粉末/胶囊/片剂不算分类依据）。'
    + '\n同样是粉，按用途分：冲糊当早餐/加餐的（藕粉、葛根粉、胚芽、燕麦）归 grain；'
    + '泡水润喉喝的（罗汉果、胖大海、菊花）归 tea；'
    + '主要为了通便补纤维的（菊粉、西芹粉、洋车前）归 fiber；'
    + '出汗后补盐补水的（电解质）归 sport。'
    + '\n例如鱼油、亚麻籽油、亚麻籽粉都补 Omega-3，应归到 omega3。'
    + '\n只输出一个JSON对象，不要任何解释，格式：{"group":"omega3"}';
}

async function pickTextModels() {
  let models = [];
  try { models = await cloud.llm.models.list(); } catch (e) { models = []; }
  const usable = models.filter(m => m.disabled !== true);
  const ordered = [];
  GROUP_MODELS.forEach(id => {
    const m = usable.find(x => x.id === id);
    if (m) ordered.push(m);
  });
  usable.forEach(m => { if (ordered.indexOf(m) === -1) ordered.push(m); });
  return ordered.slice(0, 4);
}

async function askGroup(model, name) {
  let text = '';
  const run = (async () => {
    for await (const chunk of cloud.llm.chat.completions.create({
      model: model.id,
      messages: [
        { role: 'system', content: '你只输出一个JSON对象，不要输出任何其他文字。' },
        { role: 'user', content: groupPrompt(name) }
      ],
      stream: true,
      temperature: 0
    })) {
      const d = chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
      if (d && d.content) text += d.content;
    }
  })();
  await withTimeout(run, GROUP_TIMEOUT);
  const j = extractJSON(text);
  const k = j && (j.group || j.groupKey || j.k || j.category);
  // 只接受我们认识的分类 key，模型乱编一律作废
  return (typeof k === 'string' && store.HEALTH_GROUPS.some(g => g.k === k)) ? k : null;
}

// 按物品名称让模型判断功效分类；cb(err, groupKey)
// 失败时调用方可以继续用关键词兜底，不影响主流程
function classifyGroup(name, cb) {
  (async () => {
    const n = String(name || '').trim();
    if (!n) { cb(new Error('EMPTY')); return; }
    const session = await ensureSession();
    if (!session) { cb(new Error('LOGIN')); return; }
    const models = await pickTextModels();
    if (!models.length) { cb(new Error('NO_MODEL')); return; }
    let lastErr = null;
    for (let i = 0; i < models.length; i++) {
      try {
        const k = await askGroup(models[i], n);
        if (!k) { lastErr = new Error('PARSE_FAIL'); continue; }
        // 模型说「其他」但名称里有明确线索时，按线索分（别把东西扔进垃圾桶分类）
        const kw = store.groupOf({ name: n });
        cb(null, (k === 'other' && kw !== 'other') ? kw : k);
        return;
      } catch (e) { lastErr = e; }
    }
    cb(lastErr || new Error('FAIL'));
  })();
}

module.exports = { recognizeFood, errMsg, extractJSON, sanitize, computeExpire, parseDuration, pickModels, classifyGroup, buildPrompt };
