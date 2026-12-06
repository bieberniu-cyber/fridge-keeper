# 冰箱管家 · Fridge Keeper

> 给爸妈用的食材保质期管理小程序。拍一下包装上的日期，它替你算到期、按临期排序、在快坏的时候提醒你。
> A WeChat Mini Program for elderly users that turns "what's in my fridge and when does it expire" into one photo. The LLM only transcribes printed dates; all date arithmetic is done in code.

老年用户不擅长手动录入，也记不住保质期——所以这个项目的核心不是"物品清单"，而是**把入库成本压到一次拍照**。

---

## 设计取舍（这是本项目最值得看的部分）

| 决策 | 原因 |
|---|---|
| **拍照即入库** | 输入环节越短，越可能被真正使用。手动填名称/日期/位置，长辈用两次就放弃 |
| **LLM 只「抄字」，不算日期** | 让模型识别包装上印的「生产日期 / 保质期 12 个月」，到期日由 JavaScript 按规则计算。大模型做日期算术不可靠，错一次就是整批数据失效 |
| **模型容灾链** | `deepseek-v4.1-flash → glm-5.3-flash → space-bunny → glm-4.6v → auto`，单个超时 25s 自动切下一个；记住上次成功的模型 |
| **本地缓存优先 + 异步上云** | 打开秒开、断网可用；改动先进同步队列再上云，家庭共享不阻塞主流程 |
| **功能缺失时自动降级** | 未装语音插件 → 语音停用，其余照常；未开通云服务 → 本地模式运行，控制台只报 403 不崩 |

## 功能

| 模块 | 页面 | 说明 |
|---|---|---|
| 清单 | `pages/index` | 食品 / 生活用品两类，按临期程度排序，临期标红 |
| 拍照入库 | `pages/add` | 拍照 → 识别 → 分类 → 名称 → 位置 → 数量 → 到期日，全流程可修改 |
| 详情 | `pages/detail` | 多张照片、食用计划、编辑、标记「吃完 / 扔掉」 |
| 提醒中心 | `pages/reminder` | 已过期 / 快到期 / 吃得慢 / 用品补货四个分区 |
| 历史 | `pages/history` | 吃掉的和扔掉的都留档，可回看浪费情况 |
| 设置 | `pages/settings` | 家庭共用、字体大小、语音播报、提醒提前天数 |

适老化细节：大字号默认、纯文字 Tab、语音播报（微信「同声传译」插件，可选启用）、单页只做一件事。

## 技术栈

- **客户端**：微信小程序原生（WXML / WXSS / JS），26 个业务文件 / 4,468 行
- **服务端**：WorkBuddy Cloud（托管后端，对标 Supabase）——云数据库、文件存储、静默登录（`wx.login` → 云端换会话，用户无感知）
- **AI**：云端大模型网关，**前端零密钥**，不需要任何用户填 API Key
- **数据层**：`utils/store.js` 本地缓存 + 云端同步队列（V4 架构）

## 目录结构

```
冰箱菜品小程序/
├─ miniprogram/
│  ├─ app.js / app.json / app.wxss
│  ├─ pages/
│  │  ├─ index/        # 清单
│  │  ├─ add/          # 拍照入库
│  │  ├─ detail/       # 详情 / 食用计划 / 吃完扔掉
│  │  ├─ reminder/     # 提醒中心
│  │  ├─ history/      # 历史留档
│  │  └─ settings/     # 家庭共用 / 字体 / 语音
│  ├─ config.js       # 云服务接入配置（本地私有，不入库）
│  ├─ config.example.js # 配置模板（复制为 config.js 后填真实 key）
│  ├─ utils/
│  │  ├─ store.js      # 数据存储与状态计算（本地缓存 + 同步队列）
│  │  ├─ ai.js         # 拍照识图（云端模型容灾链）
│  │  ├─ cloud.js      # 云服务客户端 + 静默登录
│  │  ├─ family.js     # 家庭共用
│  │  ├─ speech.js     # 语音播报（插件可选）
│  │  └─ vendor/       # 内联云 SDK 构建产物（无需构建 npm）
│  └─ README.md        # 云服务 / 插件配置细节
├─ assets/             # 图标与品牌资源
├─ 冰箱食品记录小程序-适老化设计方案.html   # 设计方案
└─ 小程序交互原型.html                     # 交互原型
```

## 跑起来

1. `cd miniprogram && cp config.example.js config.js`，把 `cloudPublishableKey` 填成你自己的云服务 key（`config.js` 已被 `.gitignore` 排除，不会提交）
2. 微信开发者工具 → 导入项目 → 选择 `miniprogram/` 目录
3. 直接编译：本地缓存模式下清单、添加、提醒全部可用（云端同步与拍照识别需要云环境）
4. 要启用拍照识别：需在小程序后台绑定 WorkBuddy 云服务（见 `miniprogram/README.md`）
5. 要启用语音播报：小程序后台添加「同声传译」插件，`app.json` 里声明 `plugins`（不配置则自动停用）

## 数据模型

```
item   { id, name, brand, category, location, qty, expireAt, photos[], note }
history{ id, name, action: eaten | thrown, at }
queue  { 待上云的变更，按序 flush，失败重试 }
```

`location` 固定四档：冷藏室 / 冷冻室 / 门架 / 常温（另支持药箱、抽屉）。

## Roadmap

- [ ] 条码扫描兜底（包装磨损、日期印不清时）
- [ ] 家庭成员的库存变更通知
- [ ] 按「吃得慢」自动建议采购量
- [ ] 导出月度浪费统计

## 说明

- 云服务使用 **publishable key**（设计上可随前端分发），但仍单独放在 `config.js` 里不入库，避免被随意取用消耗额度；数据库权限按用户隔离
- 个人学习项目，不做商业化运营
