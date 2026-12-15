FROM python:3.11-slim

WORKDIR /app

# 安装系统依赖（如需编译依赖）
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    && rm -rf /var/lib/apt/lists/*

# 安装 Python 依赖
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# 复制代码
COPY . .

# 环境变量
ENV PYTHONUNBUFFERED=1
ENV PORT=8080

EXPOSE 8080

# 运行玄学大师与 SBTI 综合 Bot
CMD ["python", "-u", "xuanvip_SBTI.py"]
