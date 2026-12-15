# 🚀 Render 部署参数与配置指南 · 东方玄学 2.0

本文档详细说明如何将「**东方玄学 2.0**（Telegram Mini App & 智能解签机器人）」部署至 [Render 云平台](https://render.com/)。

---

## 一、Render 基础服务参数 (Service Settings)

进入 Render 控制台，点击 **New +** → **Web Service**（或通过 Blueprint 一键构建），连接 GitHub 仓库：
`https://github.com/myspacehub/xuanxuebot-miniapp`

| 配置项 (Setting) | 推荐填写值 (Value) | 说明 (Description) |
| :--- | :--- | :--- |
| **Name** | `xuanxuebot-miniapp` | 您的服务名称，将生成二级域名 `https://<name>.onrender.com` |
| **Region** | `Singapore (Southeast Asia)` | 推荐选择新加坡，亚太地区及 Telegram 连接延迟最低 |
| **Branch** | `main` | 生产部署代码主分支 |
| **Root Directory** | 留空（默认根目录） | 项目代码位于仓库根目录 |
| **Runtime** | `Node` *(默认推荐)* 或 `Python` / `Docker` | 推荐使用 `Node`（极速启动，原生支持 MiniApp 与 Stars 支付） |
| **Build Command** | `npm install` *(Node)* 或 `pip install -r requirements.txt` *(Python)* | 构建安装依赖命令 |
| **Start Command** | `node server.js` *(Node)* 或 `python xuanvip_SBTI.py` *(Python)* | 服务启动主入口命令 |
| **Instance Type** | `Free` (0.1 CPU, 512 MB RAM) | 免费套餐即可平稳流畅运行 |

---

## 二、高级选项参数 (Advanced Settings)

在创建页面底部点击展开 **Advanced**：

| 配置项 | 推荐值 | 说明 |
| :--- | :--- | :--- |
| **Health Check Path** | `/health` | **极重要**！系统内置 `/health` 探针端点，用于 Render 定期健康检查与无损热发布 |
| **Auto-Deploy** | `Yes` | 开启 GitHub 代码提交自动触发重新部署 |

---

## 三、环境变量参数列表 (Environment Variables)

在 Render Web Service 的 **Environment** 标签页中添加以下环境变量：

### 1. 核心与系统运行变量（必选/基础）

| 变量名 (Key) | 默认值 / 建议值 | 是否必填 | 用途说明 |
| :--- | :--- | :---: | :--- |
| `NODE_ENV` | `production` | **必填** | 指定为 Node.js 生产环境优化模式 |
| `PORT` | `10000`（Render自动注入） | 自动 | Render 容器内服务监听端口（服务代码已自动读取） |
| `ADMIN_PASSWORD` | `admin888`（或自定义强密码） | **强烈推荐** | 管理后台 `/admin` 的超级管理员登录口令 |

### 2. Telegram Bot 与 Mini App 联动配置

| 变量名 (Key) | 建议值示例 | 是否必填 | 用途说明 |
| :--- | :--- | :---: | :--- |
| `TELEGRAM_BOT_TOKEN` | `7123456789:AAH...` | **推荐** | 从 `@BotFather` 获取的机器人 Token。用于启动 Telegram Bot 交互与官方 Stars 星币收款发票生成 |
| `WEBAPP_URL` | `https://<你的域名>.onrender.com` | **推荐** | MiniApp 网页公网地址（部署后在 Render 顶部复制），用于 Bot 菜单呼起 MiniApp 界面 |
| `TELEGRAM_ADMIN_IDS` | `12345678,87654321` | 可选 | 管理员 Telegram 数字 User ID 列表（半角逗号分隔），拥有直接访问后台和开通免密权限 |

### 3. 数据永久持久化配置 (PostgreSQL)

> 💡 **重要说明**：Render Free 容器在休眠或重启时，本地磁盘文件会被还原。若要**永久保存用户积分、PRO 会员状态、Stars 充值订单和后台自定义配置**，强烈建议配置外部 PostgreSQL。

| 变量名 (Key) | 建议值示例 | 是否必填 | 用途说明 |
| :--- | :--- | :---: | :--- |
| `DATABASE_URL` | `postgresql://user:pass@ep-xyz.neon.tech/neondb?sslmode=require` | **推荐** | PostgreSQL 连接串。推荐使用 [Neon.tech](https://neon.tech/)（免费免维护），也可使用 Render 自身创建的 PostgreSQL 数据库 |

*注：系统内置了数据库自动建表和数据热迁移机制，一旦配置 `DATABASE_URL`，系统将自动从本地 JSON 迁移至数据库并实现毫秒级双向同步。*

### 4. AI 智能解签大模型配置（可选）

| 变量名 (Key) | 建议值示例 | 是否必填 | 用途说明 |
| :--- | :--- | :---: | :--- |
| `MINIMAX_API_KEY` | `sk-...` | 可选 | MiniMax 大模型接口密钥，用于实时生成更具深度和灵验感的道长批注 |
| `MINIMAX_MODEL` | `MiniMax-Text-01` | 可选 | 默认采用 MiniMax-Text-01 文本模型 |

---

## 四、两种部署方式快速指引

### 方式 A：Render Blueprint 一键导入（最省心）
1. 在 Render 控制台左上角点击 **Blueprints** → **New Blueprint Instance**。
2. 选中仓库 `myspacehub/xuanxuebot-miniapp`。
3. Render 会自动读取仓库中的 `render.yaml`。
4. 页面会弹出提示您填入 `TELEGRAM_BOT_TOKEN`、`WEBAPP_URL` 等参数，填写后点击 **Apply** 即可一键完成全自动部署。

### 方式 B：手动创建 Web Service
1. 在 Render 点击 **New +** → **Web Service**，选择 GitHub 仓库。
2. 参照上述 **第一节、第二节、第三节** 填入表格对应的参数。
3. 点击底部的 **Create Web Service**，等待构建日志显示 `Build successful` 并输出 `🚀 服务就绪`。

---

## 五、部署完成后的验证清单

1. **健康检查端点**：
   访问 `https://<你的域名>.onrender.com/health`，页面应返回：
   ```json
   {"status":"ok"}
   ```
2. **MiniApp 前端界面**：
   访问 `https://<你的域名>.onrender.com/`，应完整展现「☯️ 东方玄学 2.0」八卦星轨圆环主页面，声音默认已就绪，点击灵签可顺畅摇签、出签与掷筊。
3. **独立管理员后台**：
   访问 `https://<你的域名>.onrender.com/admin`，输入管理员口令即可解锁综合控制台，实时调整测算定价与 Stars 礼包。
4. **Telegram Bot 联动**：
   打开 Telegram 向机器人发送 `/start` 或 `/admin`，验证是否正常响应与唤起 MiniApp。
