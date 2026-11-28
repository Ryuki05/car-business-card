# Node.js 22 が入ったイメージを土台にする
# 追加のライブラリは使わないので、これだけで動く
FROM node:22-bookworm-slim
WORKDIR /app
