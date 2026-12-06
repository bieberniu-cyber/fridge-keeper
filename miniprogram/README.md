# 冰箱管家 · 小程序源码说明

## 语音播报（可选，不配置不影响其他功能）

真机上要启用语音播报，需要在微信公众平台添加「同声传译」插件：

1. 登录 mp.weixin.qq.com → 设置 → 第三方设置 → 插件管理
2. 搜索并添加「同声传译」（提供方appid：wx069ba97219f66d99）
3. 在本文件夹的 `app.json` 中加入：

```json
"plugins": {
  "WechatSI": {
    "version": "0.3.5",
    "provider": "wx069ba97219f66d99"
  }
}
```

未添加插件时语音功能自动停用，其余功能不受影响。

## 云服务（WorkBuddy Cloud）

- SDK 构建产物已内联在 `utils/vendor/workbuddy-cloud-sdk.js`，**无需执行「构建 npm」**。
- 云端配置：endpoint 与 publishableKey 见 `utils/cloud.js`。
- 微信登录需要先完成「小程序绑定授权」（通过 WorkBuddy 应用卡片 → 发布 → 绑定已有小程序），
  未绑定时控制台会出现 `403 小程序未授权给 WorkBuddy`，属于预期现象，本地功能不受影响。
- 真机调试需在 mp.weixin.qq.com → 开发设置 → 服务器域名，把 `https://mp-api.app.workbuddy.host`
  加入 request 和 uploadFile 合法域名（开发者工具中已通过"不校验合法域名"跳过）。
