FROM node:20-bookworm-slim

WORKDIR /app

# Instala apenas o essencial via apt (sem pip, sem git e sem o ffmpeg pesado)
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ca-certificates \
       curl \
       xz-utils \
       python3 \
       webp \
    && rm -rf /var/lib/apt/lists/*

# Baixa o binário estático oficial do FFmpeg (muito mais leve e rápido)
RUN curl -L https://www.johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz -o ffmpeg.tar.xz \
    && tar -xf ffmpeg.tar.xz \
    && cp ffmpeg-*-amd64-static/ffmpeg /usr/local/bin/ \
    && cp ffmpeg-*-amd64-static/ffprobe /usr/local/bin/ \
    && rm -rf ffmpeg*

# Baixa o binário standalone do yt-dlp (evita python3-pip e dependências gigantescas)
RUN curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
    && chmod a+rx /usr/local/bin/yt-dlp

COPY package.json ./
COPY .npmrc ./

# Instala as dependências do Node.js
RUN npm install --omit=dev

COPY . .

RUN ls -la /app && test -f /app/index.js

# Inicia o bot
CMD ["node", "index.js"]
