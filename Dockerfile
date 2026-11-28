# Node.js 22 が入ったイメージを土台にして、PDFを作るためのものを足す
#   chromium        … 画面のないブラウザ。ページを PDF に印刷する
#   fonts-noto-cjk  … 日本語のフォント。無いと PDF の日本語が □□□ になる
# npm のライブラリは使わない
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-noto-cjk \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
