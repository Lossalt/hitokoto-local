# syntax=docker/dockerfile:1
#
# 本地一言 · 运行镜像
#   构建：docker build -t hitokoto-local .
#   启动：docker compose up -d --build
#
# 镜像里不跑 npm install（项目零依赖），只带 Node 运行时和源码。

FROM node:22-alpine

# su-exec：容器内以 PUID/PGID 降权运行；tzdata：让 TZ 生效
RUN apk add --no-cache su-exec tzdata

WORKDIR /app

ENV NODE_ENV=production \
    PORT=8787 \
    HOST=0.0.0.0 \
    DATA_FILE=/app/data/hitokoto.json \
    TZ=Asia/Shanghai

COPY package.json ./
COPY server.js cli.js ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts

# 句库随镜像带一份：挂载空目录 / 空数据卷时用它做初始数据
COPY data/hitokoto.json /app/seed/hitokoto.json

COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 0755 /usr/local/bin/entrypoint.sh \
    && mkdir -p /app/data

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8787/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["node", "server.js"]
