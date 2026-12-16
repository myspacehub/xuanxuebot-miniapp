FROM node:20-slim

WORKDIR /app

# 安装基础系统依赖与 Python 环境（支持需要调用 Python 算法或脚本的场景）
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    gcc \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

# 安装 Node 生产依赖
COPY package*.json ./
RUN npm install --production

# 安装 Python 依赖
COPY requirements.txt ./
RUN pip3 install --no-cache-dir -r requirements.txt --break-system-packages || true

# 复制代码
COPY . .

# 环境变量
ENV NODE_ENV=production
ENV PYTHONUNBUFFERED=1
ENV PORT=8080

EXPOSE 8080

# 默认以 Node.js 的 Mini App 服务器为主入口（全量托管静态页面、REST API、Telegram Stars充值与管理控制台）
CMD ["node", "server.js"]
