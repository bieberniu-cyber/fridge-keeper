// utils/speech.js —— 语音播报（基于同声传译插件 WechatSI）
// 插件未添加时自动停用，不影响其他功能。
let plugin = null;
try { plugin = requirePlugin('WechatSI'); } catch (e) { plugin = null; }

let audioCtx = null;
let enabled = true; // 插件是否可用

function available() { return !!plugin && typeof plugin.textToSpeech === 'function' && enabled; }

function speak(text) {
  const store = require('./store.js');
  const settings = store.getSettings();
  if (!settings.voice || !available()) return;
  plugin.textToSpeech({
    lang: 'zh_CN',
    tts: true,
    content: text,
    success(res) {
      try {
        if (!audioCtx) audioCtx = wx.createInnerAudioContext();
        audioCtx.stop();
        audioCtx.src = res.filename;
        audioCtx.play();
      } catch (e) { /* 忽略播放异常 */ }
    },
    fail() { /* 网络/插件异常时静默降级 */ }
  });
}

function stop() { if (audioCtx) audioCtx.stop(); }

function disable() { enabled = false; }

module.exports = { speak, stop, available };
