# Node.js 22 が入ったイメージを土台にして、PDFを作るためのものを足す
#   chromium        … 画面のないブラウザ。ページを PDF に印刷する
#   fonts-noto-cjk  … 日本語のフォント。無いと PDF の日本語が □□□ になる
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-noto-cjk \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# ライブラリ（pg：PostgreSQL につなぐもの）を先に入れる
# package.json が変わらなければ、ここは次から作り直さないので速い
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# アプリのファイルを入れる（.dockerignore に書いたものは入れない）
COPY . .

# 管理者ではないユーザーで動かす
USER node

# Render はこのコマンドで起動する。docker compose のときは compose.yml の command が使われる
CMD ["node", "--experimental-sqlite", "server.js"]
