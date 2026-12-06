// utils/cloud.js —— 云服务客户端：初始化一次，全家共用
// SDK 构建产物已内联到 utils/vendor/，无需在开发者工具里"构建 npm"
const { createMiniProgramWorkBuddyCloud } = require('./vendor/workbuddy-cloud-sdk.js');
const { createDiagnosticWx } = require('./workbuddy-cloud-diagnostics.js');

// WorkBuddy 云服务 publicConfig（开通云服务时返回，可随前端代码分发）
// 真实值放在 miniprogram/config.js（不入库），仓库里只保留 config.example.js 模板
function loadConfig() {
  try {
    return require('../config.js');
  } catch (e) {
    try {
      return require('../config.example.js');
    } catch (e2) {
      return {};
    }
  }
}
const appConfig = loadConfig();

const publicConfig = {
  endpoint: appConfig.cloudEndpoint || 'https://mp-api.app.workbuddy.host',
  publishableKey: appConfig.cloudPublishableKey || ''
};

const cloud = createMiniProgramWorkBuddyCloud({
  endpoint: publicConfig.endpoint,
  publishableKey: publicConfig.publishableKey,
  wx: createDiagnosticWx(wx)
});

// 静默登录：wx.login → 云端换取会话（用户无感知，不需要填任何账号密码）
let sessionPromise = null;
function ensureSession(force) {
  if (sessionPromise && !force) return sessionPromise;
  sessionPromise = new Promise((resolve) => {
    cloud.auth.getSession().then(({ data: session }) => {
      if (session) { resolve(session); return; }
      wx.login({
        success({ code }) {
          let appid = '';
          try { appid = wx.getAccountInfoSync().miniProgram.appId; } catch (e) { appid = ''; }
          cloud.auth.signInWithWechat(code, appid).then(({ data, error }) => {
            if (error || !data) {
              console.error('[WorkBuddy Cloud] login failed', JSON.stringify({
                stage: 'wechat-login-handler',
                message: (error && error.message) || '微信登录失败，请重试'
              }));
              resolve(null);
            } else {
              resolve(data);
            }
          }).catch(() => resolve(null));
        },
        fail(err) {
          console.error('[WorkBuddy Cloud] login failed', JSON.stringify({
            stage: 'wx.login', message: (err && err.errMsg) || ''
          }));
          resolve(null);
        }
      });
    }).catch(() => resolve(null));
  });
  return sessionPromise;
}

module.exports = { cloud, ensureSession, publicConfig };
