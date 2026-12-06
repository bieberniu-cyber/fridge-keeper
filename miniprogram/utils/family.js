// utils/family.js —— 家庭共用：静默登录、家庭码、云同步、照片上传
// 数据模型：items 表一行 = 一条记录（payload 存内容，finished 标记是否已成历史）
// 本地存储为缓存（秒开、离线可用），改动先进待同步队列，再异步推上云。
const { cloud, ensureSession, publicConfig } = require('./cloud.js');
const store = require('./store.js');

const FAMILY_KEY = 'fridge_family';
const QUEUE_KEY = 'fridge_sync_queue';
const LAST_SYNC_KEY = 'fridge_last_sync';
const LOGIN_STATE_KEY = 'fridge_login_state';
const DIAG_KEY = 'fridge_photo_diag';       // 最近一次照片上传的结果（排查用）
const PENDING_KEY = 'fridge_photo_pending'; // 上传失败待重试的照片

/* ---------- 本地家庭信息 ---------- */
function getLocalFamily() { return wx.getStorageSync(FAMILY_KEY) || null; }
function setLocalFamily(f) {
  if (f) wx.setStorageSync(FAMILY_KEY, f);
  else wx.removeStorageSync(FAMILY_KEY);
}
function getLoginState() { return wx.getStorageSync(LOGIN_STATE_KEY) || { state: 'none' }; }
function setLoginState(s) { wx.setStorageSync(LOGIN_STATE_KEY, s); }
function lastSyncText() {
  const t = wx.getStorageSync(LAST_SYNC_KEY);
  if (!t) return '还没同步过';
  const d = new Date(t);
  const p = n => (n < 10 ? '0' + n : '' + n);
  return '上次同步 ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/* ---------- 启动：登录 + 同步（app.js 每次到前台调用） ---------- */
// 本机缓存丢了（清缓存、重装、开发版/体验版切换）时，凭登录身份自动找回家庭。
// 同一台手机 openid 不变，云端 family_members 里自己的记录还在，直接恢复即可。
async function restoreMembership(session) {
  const m = await cloud.database.from('family_members')
    .select('family_id').eq('user_id', session.user.id).limit(1);
  if (m.error || !m.data || !m.data.length) return false;
  const f = await cloud.database.from('families')
    .select('id, code, name').eq('id', m.data[0].family_id).limit(1);
  if (f.error || !f.data || !f.data.length) return false;
  const fam = f.data[0];
  setLocalFamily({ id: fam.id, code: fam.code, name: fam.name });
  return true;
}

async function bootstrap() {
  const session = await ensureSession();
  if (!session) { setLoginState({ state: 'fail' }); return false; }
  setLoginState({ state: 'ok' });
  if (!getLocalFamily()) {
    await restoreMembership(session).catch(() => false);
  }
  await flush();
  if (getLocalFamily()) await syncPull();
  // 上次没传上去的照片，趁这次启动补传（失败就留着下次再试）
  await retryPendingPhotos().catch(() => {});
  return true;
}

/* ---------- 家庭的创建与加入 ---------- */
function randomCode() { // 6 位家庭码（去掉易混淆的 0/1）
  const chars = '23456789';
  let c = '';
  for (let i = 0; i < 6; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}

// 首次创建家庭：把本机已有的记录全部搬上云
async function migrateLocalItems(fam) {
  const items = wx.getStorageSync('fridge_items_v2') || [];
  const history = wx.getStorageSync('fridge_history_v1') || [];
  const rows = [];
  items.forEach(it => rows.push({ family_id: fam.id, client_key: it.id, payload: it, finished: false }));
  history.forEach(it => rows.push({ family_id: fam.id, client_key: it.id, payload: it, finished: true }));
  if (rows.length) {
    await cloud.database.from('items').insert(rows);
  }
  wx.setStorageSync(QUEUE_KEY, []); // 现状已整体上云，清掉积压的同步任务
}

async function createFamily(nickname) {
  const session = await ensureSession();
  if (!session) throw new Error('LOGIN');
  for (let i = 0; i < 5; i++) {
    const code = randomCode();
    const { data, error } = await cloud.database.from('families')
      .insert({ code: code, name: '我的家庭' }).select();
    if (error) {
      if (error.code === '23505') continue; // 码重复，换一个再来
      throw new Error(error.message || 'DB');
    }
    const fam = data[0];
    const m = await cloud.database.from('family_members')
      .insert({ family_id: fam.id, nickname: nickname || '我' }).select();
    if (m.error) throw new Error(m.error.message || 'DB');
    setLocalFamily({ id: fam.id, code: fam.code, name: fam.name });
    await migrateLocalItems(fam);
    await syncPull();
    return fam;
  }
  throw new Error('重试多次都没有生成家庭码，请再试一次');
}

async function joinFamily(code, nickname) {
  const session = await ensureSession();
  if (!session) throw new Error('LOGIN');
  const c = (code || '').replace(/\D/g, '');
  if (c.length !== 6) throw new Error('请输入 6 位数字的家庭码');
  const { data, error } = await cloud.database.from('families')
    .select('*').eq('code', c).limit(1);
  if (error) throw new Error(error.message || 'DB');
  if (!data || !data.length) throw new Error('没有找到这个家庭码，请核对后再试');
  const fam = data[0];
  const m = await cloud.database.from('family_members')
    .insert({ family_id: fam.id, nickname: nickname || '家人' }).select();
  if (m.error && m.error.code !== '23505') throw new Error(m.error.message || 'DB');
  // 23505 = 已经是这个家庭的成员，直接继续
  setLocalFamily({ id: fam.id, code: fam.code, name: fam.name });
  await syncPull();
  return fam;
}

async function leaveFamily() {
  const fam = getLocalFamily();
  const session = await ensureSession();
  if (fam && session) {
    await cloud.database.from('family_members').delete()
      .match({ family_id: fam.id, user_id: session.user.id });
  }
  setLocalFamily(null);
}

async function fetchMembers() {
  const fam = getLocalFamily();
  if (!fam) return [];
  const { data, error } = await cloud.database.from('family_members')
    .select('*').eq('family_id', fam.id).order('joined_at', { ascending: true });
  if (error || !data) return [];
  return data.map((m, i) => ({
    id: m.id,
    label: m.nickname || ('成员' + (i + 1)),
    user_id: m.user_id
  }));
}

/* ---------- 云同步：推（队列）+ 拉（全家数据） ---------- */
// 推上云前整理 payload：显示用的签名地址、失效标记都不该落库；
// 关键一条——本机没有原图时，别把云端记着的路径覆盖成空（那是换设备找回照片的唯一线索）。
function payloadForPush(p) {
  if (!p) return p;
  const out = Object.assign({}, p);
  const shown = (Array.isArray(out.images) ? out.images : []).filter(Boolean);
  const origin = (Array.isArray(out.imagesOrigin) ? out.imagesOrigin : []).filter(Boolean);
  out.images = shown.length ? shown : origin;
  out.image = out.images[0] || '';
  delete out.photosLost;
  return out;
}

async function flush() {
  const fam = getLocalFamily();
  if (!fam) return;
  const session = await ensureSession();
  if (!session) return;
  const q = wx.getStorageSync(QUEUE_KEY) || [];
  if (!q.length) { wx.setStorageSync(LAST_SYNC_KEY, Date.now()); return; }
  const rest = [];
  for (let i = 0; i < q.length; i++) {
    const op = q[i];
    let ok = false;
    try {
      if (op.t === 'up') {
        const r = await cloud.database.from('items')
          .upsert({ family_id: fam.id, client_key: op.k, payload: payloadForPush(op.p), finished: !!op.f },
            { onConflict: 'family_id,client_key' });
        ok = !r.error;
      } else if (op.t === 'del') {
        const r = await cloud.database.from('items').delete()
          .match({ family_id: fam.id, client_key: op.k });
        ok = !r.error;
      }
    } catch (e) { ok = false; }
    if (!ok) rest.push(op);
  }
  wx.setStorageSync(QUEUE_KEY, rest);
  wx.setStorageSync(LAST_SYNC_KEY, Date.now());
}

let flushTimer = null;
function flushSoon() { // 写入后延迟合并推送，避免连续点按时请求过多
  if (flushTimer) return;
  flushTimer = setTimeout(() => { flushTimer = null; flush(); }, 1500);
}

function localFileExists(p) {
  if (!p || p.indexOf('http') === 0) return false;
  try { wx.getFileSystemManager().accessSync(p); return true; } catch (e) { return false; }
}

async function syncPull() {
  const fam = getLocalFamily();
  if (!fam) return;
  const session = await ensureSession();
  if (!session) return;
  await flush();
  const { data, error } = await cloud.database.from('items')
    .select('*').eq('family_id', fam.id)
    .order('updated_at', { ascending: true }).limit(1000);
  if (error || !data) return;

  // 家人拍的照片：换成本机可用的签名地址（有效期 1 小时）
  const cloudPaths = [];
  data.forEach(r => {
    const p = r.payload || {};
    if (Array.isArray(p.imagesCloud)) p.imagesCloud.forEach(c => { if (c) cloudPaths.push(c); });
    else if (p.imageCloud) cloudPaths.push(p.imageCloud);
  });
  const urlMap = {};
  if (cloudPaths.length) {
    try {
      const su = await cloud.storage.createSignedUrls(cloudPaths, 3600);
      if (!su.error && su.data) {
        su.data.forEach((x, i) => {
          const u = x && (x.signedUrl || x.signedURL);
          if (u) urlMap[x.path || cloudPaths[i]] = u;
        });
      }
    } catch (e) { /* 照片取不到不影响清单 */ }
  }

  const byKey = {};
  data.forEach(r => { byKey[r.client_key] = r; });
  // 还没推上云的本机改动，以本机为准
  const q = wx.getStorageSync(QUEUE_KEY) || [];
  q.forEach(op => {
    if (op.t === 'up') byKey[op.k] = { client_key: op.k, payload: op.p, finished: !!op.f };
    else if (op.t === 'del') delete byKey[op.k];
  });

  const items = [], history = [];
  Object.keys(byKey).forEach(k => {
    const r = byKey[k];
    const p = Object.assign({}, r.payload, { id: k });
    // 多照片：逐张决定显示地址（本机原图优先，其次云端签名地址）
    const locals = Array.isArray(p.images) ? p.images : (p.image ? [p.image] : []);
    const clouds = Array.isArray(p.imagesCloud) ? p.imagesCloud : (p.imageCloud ? [p.imageCloud] : []);
    const display = [];
    const origin = [];   // 本机原图路径：只在这台设备上有效，是「还能补传云端」的唯一希望
    let lost = 0;
    for (let i = 0; i < Math.max(locals.length, clouds.length); i++) {
      const local = locals[i];
      if (local && localFileExists(local)) { display.push(local); origin.push(local); continue; }
      const cp = clouds[i];
      if (cp && urlMap[cp]) { display.push(urlMap[cp]); continue; }
      // 既没本机文件、也没云端副本：这张真的没了，记一笔让页面能提示
      if (local || cp) lost++;
    }
    p.images = display;
    p.image = display[0] || '';
    // 记下本机原图路径：在没有原图的设备（比如电脑）上编辑条目时，
    // 凭这个字段把云端记住的路径保留住，别让一台空设备把记录清空。
    if (origin.length) p.imagesOrigin = origin; else delete p.imagesOrigin;
    if (lost) p.photosLost = lost; else delete p.photosLost;
    if (r.finished) history.push(p); else items.push(p);
  });
  wx.setStorageSync('fridge_items_v2', items);
  wx.setStorageSync('fridge_history_v1', history);
  wx.setStorageSync(LAST_SYNC_KEY, Date.now());
}

// 手动刷新（设置页用），返回是否成功
async function syncNow() {
  try { await bootstrap(); return true; } catch (e) { return false; }
}

/* ---------- 照片上传 ---------- */
// 原则：本机文件随时可能被清（清缓存/换手机/10MB 上限），云存储才是唯一可靠副本。
// ⚠ 血泪教训：SDK 的小程序网络层只支持字符串 body，传 ArrayBuffer 会在发请求前就抛
//   「暂不支持非字符串 body」，被 catch 吞掉后表现成「上传成功但云上没有」。
//   所以这里绕开 SDK，直接用 wx.request 发二进制（与 SDK 内部同一个接口与头部）。
const STORAGE_OBJ_URL = publicConfig.endpoint + '/.cloud/storage/object/';

function setDiag(d) {
  try { wx.setStorageSync(DIAG_KEY, d); } catch (e) { /* 忽略 */ }
}
function getDiag() { return wx.getStorageSync(DIAG_KEY) || null; }

// 拍照后压缩一张再传：原图 3~5MB，压缩到几十万字节既快又不容易撞请求上限
function shrink(src) {
  return new Promise((resolve) => {
    let done = false;
    const back = (p) => { if (!done) { done = true; resolve(p); } };
    try {
      wx.compressImage({
        src: src,
        quality: 62,
        compressedWidth: 1440,
        success(r) { back(r.tempFilePath || src); },
        fail() { back(src); }
      });
    } catch (e) { back(src); }
  });
}

function postBinary(objectPath, buf, token) {
  return new Promise((resolve) => {
    wx.request({
      url: STORAGE_OBJ_URL + 'runtime/' + objectPath,
      method: 'POST',
      header: {
        'x-wb-webapp-access-key': publicConfig.publishableKey,
        'authorization': 'Bearer ' + token,
        'content-type': 'image/jpeg',
        'cache-control': 'max-age=3600',
        'x-upsert': 'true'
      },
      data: buf,
      responseType: 'text',
      success(res) {
        const code = res.statusCode || 0;
        if (code >= 200 && code < 300) { resolve({ err: '' }); return; }
        let tail = '';
        try {
          const d = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
          tail = d ? ' ' + d.replace(/\s+/g, ' ').slice(0, 50) : '';
        } catch (e) { tail = ''; }
        resolve({ err: 'HTTP_' + code + tail });
      },
      fail(e) { resolve({ err: 'NET_' + ((e && e.errMsg) || 'fail') }); }
    });
  });
}

// 兜底通道：万一 wx.request 发二进制在某些基础库上不认，用 wx.uploadFile（multipart）再试一次。
// 云端存储两种格式都收，哪个通用哪个。
function postForm(objectPath, filePath, token) {
  return new Promise((resolve) => {
    wx.uploadFile({
      url: STORAGE_OBJ_URL + 'runtime/' + objectPath,
      filePath: filePath,
      name: 'file',
      header: {
        'x-wb-webapp-access-key': publicConfig.publishableKey,
        'authorization': 'Bearer ' + token,
        'x-upsert': 'true'
      },
      formData: {},
      success(res) {
        const code = res.statusCode || 0;
        if (code >= 200 && code < 300) { resolve({ err: '' }); return; }
        resolve({ err: 'FORM_HTTP_' + code });
      },
      fail(e) { resolve({ err: 'FORM_NET_' + ((e && e.errMsg) || 'fail') }); }
    });
  });
}

async function uploadOne(localPath, clientKey, idx, session) {
  if (!localPath) return { path: null, err: '' };
  if (localPath.indexOf('http') === 0) return { path: null, err: '' }; // 已经是云端地址
  const token = session && (session.accessToken || session.access_token);
  if (!token) return { path: null, err: 'NO_TOKEN' };
  let sendPath = localPath;
  let buf;
  try {
    sendPath = await shrink(localPath);
    buf = wx.getFileSystemManager().readFileSync(sendPath);
  } catch (e) {
    return { path: null, err: 'READ_FILE' };
  }
  if (!buf || !buf.byteLength) return { path: null, err: 'EMPTY_FILE' };
  let path;
  try {
    path = cloud.storage.sharedPath(session.user.id, 'fridge/' + clientKey + '_' + idx + '.jpg');
  } catch (e) {
    return { path: null, err: 'BAD_PATH' };
  }
  const r = await postBinary(path, buf, token);
  if (!r.err) return { path: path, err: '' };
  const r2 = await postForm(path, sendPath, token);
  if (!r2.err) return { path: path, err: '' };
  return { path: null, err: r2.err || r.err };
}

function photoStats() {
  const all = (wx.getStorageSync('fridge_items_v2') || []).concat(wx.getStorageSync('fridge_history_v1') || []);
  let cloud = 0, local = 0, lost = 0;
  all.forEach(it => {
    cloud += (Array.isArray(it.imagesCloud) ? it.imagesCloud.filter(Boolean).length : 0);
    // 只数真正的本机文件（http 开头的是云端签名地址，不是本机原图）
    const mine = (Array.isArray(it.images) ? it.images : []).filter(v => v && String(v).indexOf('http') !== 0);
    local += mine.length;
    lost += (it.photosLost || 0);
  });
  return { cloud: cloud, local: local, lost: lost, diag: getDiag() };
}

function addPending(list) {
  const q = wx.getStorageSync(PENDING_KEY) || [];
  list.forEach(x => { if (!q.some(y => y.k === x.k && y.i === x.i)) q.push(x); });
  wx.setStorageSync(PENDING_KEY, q.slice(-60));
}

async function retryPendingPhotos() {
  const q = (wx.getStorageSync(PENDING_KEY) || []).slice();
  if (!q.length) return;
  const session = await ensureSession();
  if (!session) return;
  const left = [];
  for (let n = 0; n < q.length; n++) {
    const x = q[n];
    if (!x.p || !localFileExists(x.p)) continue; // 本机文件已经没了，重试也没意义
    const r = await uploadOne(x.p, x.k, x.i, session);
    if (!r.path) { left.push(x); continue; }
    const it = store.getItem(x.k);
    if (!it) continue;
    const arr = (Array.isArray(it.imagesCloud) ? it.imagesCloud : []).slice();
    while (arr.length < x.i) arr.push(null);
    arr[x.i] = r.path;
    it.imagesCloud = arr;   // 保留空位，保证和 images 一一对应
    store.updateItem(it);
  }
  wx.setStorageSync(PENDING_KEY, left);
  setDiag({ at: Date.now(), total: q.length, ok: q.length - left.length, fail: left.length,
    err: left.length ? 'RETRY_PENDING' : '' });
}

async function uploadPhoto(localPath, clientKey) {
  const r = await uploadPhotos([localPath], clientKey);
  return (r && r[0]) || null;
}

// 单张、指定下标上传（详情页补拍时用）：云端文件名固定为 <clientKey>_<idx>.jpg，
// 这样 imagesCloud 和 images 能严格一一对应，失败也进重试队列
async function uploadPhotoAt(localPath, clientKey, idx) {
  if (!localPath || localPath.indexOf('http') === 0) return null;
  const session = await ensureSession();
  if (!session) {
    addPending([{ k: clientKey, p: localPath, i: idx }]);
    setDiag({ at: Date.now(), total: 1, ok: 0, fail: 1, err: 'NO_SESSION' });
    return null;
  }
  const r = await uploadOne(localPath, clientKey, idx, session);
  if (!r.path) addPending([{ k: clientKey, p: localPath, i: idx }]);
  setDiag({ at: Date.now(), total: 1, ok: r.path ? 1 : 0, fail: r.path ? 0 : 1, err: r.err });
  return r.path || null;
}

// 多张照片批量上传：返回与入参等长的云端路径数组（失败的位置为 null）
async function uploadPhotos(localPaths, clientKey) {
  if (!localPaths || !localPaths.length) return [];
  const session = await ensureSession();
  if (!session) {
    setDiag({ at: Date.now(), total: localPaths.length, ok: 0, fail: localPaths.length, err: 'NO_SESSION' });
    return [];
  }
  const out = [];
  const pending = [];
  let lastErr = '';
  for (let i = 0; i < localPaths.length; i++) {
    const r = await uploadOne(localPaths[i], clientKey, i, session);
    out.push(r.path);
    if (!r.path && r.err) { lastErr = r.err; pending.push({ k: clientKey, p: localPaths[i], i: i }); }
  }
  if (pending.length) addPending(pending);
  const ok = out.filter(Boolean).length;
  setDiag({ at: Date.now(), total: localPaths.length, ok: ok, fail: localPaths.length - ok, err: lastErr });
  return out;
}

// 一键把本机还没备份的照片全部传上云（照片只存本机 = 迟早会丢）
// 传完第一张就验证一次「云端拿回来还是不是一张能显示的图」——
// 万一二进制上传被中间层改坏，宁可当场报错，也不要假装备份成功。
async function verifyUpload(objectPath) {
  try {
    const su = await cloud.storage.createSignedUrl(objectPath, 120);
    const url = su && !su.error && su.data && (su.data.signedUrl || su.data.signedURL);
    if (!url) return { ok: false, err: 'SIGN_URL_FAIL' };
    return await new Promise((resolve) => {
      wx.getImageInfo({
        src: url,
        success: () => resolve({ ok: true }),
        fail: () => resolve({ ok: false, err: 'IMAGE_BROKEN' })
      });
    });
  } catch (e) {
    return { ok: false, err: 'VERIFY_THROW' };
  }
}

async function backupAllPhotos(onProgress) {
  const session = await ensureSession();
  if (!session) return { ok: 0, fail: 0, err: 'NO_SESSION' };
  const items = (wx.getStorageSync('fridge_items_v2') || []).slice();
  // 先数一下要传几张，进度条才有分母
  let total = 0;
  items.forEach(it => {
    const imgs = Array.isArray(it.images) ? it.images : [];
    const clouds = Array.isArray(it.imagesCloud) ? it.imagesCloud : [];
    imgs.forEach((p, i) => { if (p && p.indexOf('http') !== 0 && !clouds[i]) total++; });
  });
  let ok = 0, fail = 0, err = '', checked = false, n = 0;
  for (let a = 0; a < items.length; a++) {
    const it = items[a];
    const imgs = Array.isArray(it.images) ? it.images : [];
    if (!imgs.length) continue;
    const clouds = (Array.isArray(it.imagesCloud) ? it.imagesCloud : []).slice();
    let changed = false;
    for (let i = 0; i < imgs.length; i++) {
      const p = imgs[i];
      if (!p || p.indexOf('http') === 0 || clouds[i]) continue;
      if (onProgress) onProgress(n, total);
      n++;
      const r = await uploadOne(p, it.id, i, session);
      if (r.path) {
        if (!checked) {
          checked = true;
          const v = await verifyUpload(r.path);
          if (!v.ok) { setDiag({ at: Date.now(), total: total, ok: ok, fail: fail + 1, err: v.err }); return { ok: ok, fail: fail + 1, err: v.err }; }
        }
        while (clouds.length < i) clouds.push(null);
        clouds[i] = r.path;
        changed = true; ok++;
      } else {
        fail++;
        if (r.err) { err = r.err; addPending([{ k: it.id, p: p, i: i }]); }
      }
    }
    if (changed) {
      const fresh = store.getItem(it.id);
      if (fresh) { fresh.imagesCloud = clouds; store.updateItem(fresh); }
    }
  }
  setDiag({ at: Date.now(), total: total, ok: ok, fail: fail, err: err });
  return { ok: ok, fail: fail, err: err };
}

module.exports = {
  getLocalFamily, getLoginState, lastSyncText,
  bootstrap, createFamily, joinFamily, leaveFamily, fetchMembers,
  flush, flushSoon, syncPull, syncNow, uploadPhoto, uploadPhotos, uploadPhotoAt,
  retryPendingPhotos, photoStats, backupAllPhotos,
  uploadOne, payloadForPush   // 导出给测试用（页面不直接调）
};
