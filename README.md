# 🔮 SBTI 2026 六维人格与玄学大师 Telegram Mini App & Bot

[![Node.js](https://img.shields.io/badge/Node.js-18%2B-brightgreen.svg)](https://nodejs.org/)
[![Python](https://img.shields.io/badge/Python-3.11-blue.svg)](https://www.python.org/)
[![Telegram](https://img.shields.io/badge/Telegram-Mini%20App%20%26%20Bot-blue.svg)](https://core.telegram.org/)
[![Deploy on Render](https://img.shields.io/badge/Deploy%20on-Render-46E3B7.svg)](https://render.com)

本仓库提供 **SBTI 2026 疯狂指数六维人格测试**（Telegram Mini App 纯前端交互）以及**玄学大师 VIP 智能命理分析 Bot**（涵盖八字算命、紫微斗数、姻缘测算、流年大运、吉时查询与起名）。

---

## 📁 架构与目录结构

```text
.
├── public/                # SBTI Telegram Mini App 静态资源（部署目录）
│   ├── index.html         # 核心交互页面与 Telegram WebApp SDK
│   ├── styles.css         # 暗黑赛博风自适应样式与动效
│   ├── questions.js       # 50 道精品题库、主次维度与 7 种 AI 诊断引擎
│   └── app.js             # 前端状态流转、Canvas 结果卡海报导出与系统分享
├── server.js              # Express 静态 Web 服务（支持一键部署至 Render / Cloudflare）
├── xuanvip_SBTI.py        # Python Telegram VIP 综合 Bot（SBTI + 八字/紫微/姻缘全套命理）
├── requirements.txt       # Python 依赖清单（纯净无冲突）
├── Dockerfile             # 生产级 Docker 镜像构建文件
├── .render.yaml           # Render 一键部署蓝图文件
├── .env.example           # 环境变量安全配置示例
└── README.md              # 项目文档说明
```

---

## 🚀 快速开始与本地开发

### 1. 运行 SBTI Mini App (Node.js)

```bash
# 安装依赖
npm install

# 启动本地服务器（默认端口 3000）
npm start
# 或通过开发命令
npm run dev
```

浏览器访问 `http://localhost:3000` 即可预览完整测试流程（Telegram SDK 内置浏览器降级容错，脱离 Telegram 客户端亦可直接调试）。

### 2. 运行玄学大师 & SBTI Telegram Bot (Python)

```bash
# 复制配置模板
cp .env.example .env

# 配置你的 Bot Token
export TELEGRAM_BOT_TOKEN="你的Telegram_Bot_Token"

# 安装依赖并启动
pip install -r requirements.txt
python xuanvip_SBTI.py
```

---

## ☁️ 部署指南

### 方案 A：一键部署到 Render（推荐）

本仓库已内置 `.render.yaml`，进入 [Render Dashboard](https://dashboard.render.com/)：
1. 点击 **Blueprints** -> **New Blueprint Instance** 并关联本 GitHub 仓库；
2. 服务会自动构建并启动 `sbti-miniapp` Web 服务；
3. 健康检查接口：`GET /health`。

### 方案 B：GitHub Pages / Cloudflare Pages（静态部署）

1. 在 GitHub 仓库设置中开启 **Pages**，Source 选择 `main` 分支的 `/` 或 `/public`；
2. 获得 Pages 网址后，在 Telegram 官方 `@BotFather` 中配置 `/setappname` 绑定 Web App 链接即可。

### 方案 C：Docker 容器化部署

```bash
docker build -t sbti-bot:latest .
docker run -d --name sbti-bot -e TELEGRAM_BOT_TOKEN="你的Token" -p 8080:8080 sbti-bot:latest
```

---

## 🛠️ 近期核心优化与特性更新

- ⚡ **修复 SBTI 第 6 题阻断 Bug**：修正结果卡生成时的百分比动态计算逻辑，彻底根除因字符串非法强转导致的流程卡死。
- 🛡️ **安全合规治理**：全局移除硬编码凭据与 API Key，提供规范的 `.gitignore` 与 `.env.example`，杜绝密钥泄露风险。
- 🔮 **传统历法立春边界算法校准**：八字干支纪年精准以「立春」为换岁分界，修正公历 2 月初出生者的立春节气交接判定。
- 📱 **Mini App 与 Bot 视觉体验对齐**：统一六维雷达数据总分条、百分比、疯狂评级与跨产品联动推荐样式。
