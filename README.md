# ☯️ 东方玄学 2.0 · 易道乾坤道场与SBTI六维人格测试 Telegram Mini App & Bot

[![Node.js](https://img.shields.io/badge/Node.js-18%2B-brightgreen.svg)](https://nodejs.org/)
[![Telegram](https://img.shields.io/badge/Telegram-Mini%20App%20%26%20Stars-blue.svg)](https://core.telegram.org/)
[![Deploy on Render](https://img.shields.io/badge/Deploy%20on-Render-46E3B7.svg)](https://render.com)
[![SKILL](https://img.shields.io/badge/SKILL-Telegram%20Fortune%20Bot-gold.svg)](./.agents/skills/telegram-fortune-bot/SKILL.md)

本仓库严格遵循《抽签TG程序开发SKILL》工业级端到端最佳实践，提供高黏性、强沉浸感与强商业转化的 **【🙏 东方灵签】** 与 **【🧬 SBTI 2026 疯狂指数人格测试】** 双核 Telegram Mini App 与命理 Bot 体系。

---

## 🌟 核心功能特性

### 1. 🙏 东方灵签（五步沉浸仪式闭环）
- **八方星轨圆盘 (乾坤星环)**：观音、关帝、财神、月老、黄大仙、土地公、吕祖、车公八大权威签种三维轨道环绕布局。
- **3D 紫檀黑漆签筒**：纯 CSS3 拟真透视签筒，物理重力惯性晃动动效与竹木灵签簇，Web Audio 拟真铜磬与竹筒灵音。
- **出签防遮挡设计**：精细化绝对定位与层级隔离，出签神签稳步跃升，坚决杜绝遮挡上方叩拜求向及操作提示。
- **拟真 3D 圣筊（杯筊）**：基于自然阴阳曲率 SVG 与三维翻滚物理动效，严格遵循周易概率模型（圣筊 50%、笑筊 25%、阴筊 25%）。
- **全屏宇宙玄幻光影推演**：Canvas 2D 原生粒子系统（星系螺旋、流星拖尾、金色太极八卦旋转），DOM 挂载在 `document.body` 彻底杜绝遮罩层叠穿透。
- **古法宣纸画卷防折行排版**：
  - 牌匾横额单行展示（`white-space: nowrap; word-break: keep-all;`），字号随字数动态自适应缩放（14px~17px），坚决杜绝【土地公灵签第25签】折行。
  - 诗词两两对仗垂直居中，字号动态自适应，杜绝孤字掉行。
  - 全画卷文字采用深邃纯墨色（`#0A0502`、`-webkit-text-fill-color: #0A0502`），朱砂红底白字吉凶印章，超高对比度，告别发灰泛白。
- **Telegram Stars 官方星币商业化**：支持用户每日配额扣减、功德积分、Stars 原生收银台发票拉起与即时验单履约。
- **全功能管理控制台**：支持移动端彩蛋/独立网页端 (`/admin`) 后台，支持实时调整配额、套餐价格、AI 模型密钥、签文管理与数据导出。

### 2. 🧬 SBTI 2026 疯狂指数人格测试
- **50 道精选高选题库**：每次测试随机抽取 6 题防背答案。
- **六维人格雷达指标**：躺平指数 (ZZZZ)、自我中心值 (MALO)、疯狂浓度 (FUCK)、卷王系数 (GRND)、氛围感知力 (VIBE)、人设稳定度 (LORE)。
- **AI 动态诊断报告**：根据主次维度生成专属人格称号与综合特质剖析。
- **高清水印海报导出**：集成 `html2canvas` 离线超清生成专属赛博人格画像卡。

### 3. 🛡️ 双模持久化数据引擎
- **PostgreSQL JSONB + 本地 JSON 平滑降级**：配置 `DATABASE_URL` 自动连接云端 PostgreSQL，无数据库时纯本地 `data/*.json` 自动写入，开发即用，生产稳定。

---

## 📁 目录结构

```text
.
├── .agents/skills/telegram-fortune-bot/  # 完整的端到端开发与避坑 SKILL 指南
├── public/                               # 前端静态资源
│   ├── index.html                        # 主入口（双核 Tab 导航与仪式闭环）
│   ├── styles.css                        # 宣纸画卷、宇宙光影、3D签筒与SBTI暗黑赛博样式
│   ├── app.js                            # 前端核心业务控制器与防折行渲染引擎
│   ├── sbti_questions.js                 # SBTI 题库与六维算法
│   ├── fx.js                             # Canvas 宇宙星海与粒子物理引擎
│   ├── sound.js                          # Web Audio 灵音合成器
│   ├── admin.html                        # 独立全功能管理后台
│   └── html2canvas.min.js                # 离线海报截屏库
├── data/
│   ├── config.json                       # 站点、签种、配额与套餐配置
│   ├── fortunes.json                     # 八大签种权威历史签文库
│   ├── users.json                        # 本地持久化用户数据
│   └── orders.json                       # 本地持久化订单数据
├── server.js                             # Express 全栈后端（REST API、AI解签、Stars发票与管理后台）
├── bot.js                                # Telegram Bot 轮询守护与 Stars 支付履约服务
├── db.js                                 # PostgreSQL / 本地文件双模持久化数据层
├── xuanvip_SBTI.py                       # Python Telegram 命理与测试综合机器人
├── package.json                          # Node.js 项目清单
├── .render.yaml                          # Render 云端部署蓝图
└── README.md                             # 本说明文档
```

---

## 🚀 本地开发与启动

```bash
# 1. 安装依赖
npm install

# 2. 启动服务（默认端口 3000）
npm start

# 3. 访问 Mini App
open http://localhost:3000

# 4. 访问管理员后台
open http://localhost:3000/admin
```
