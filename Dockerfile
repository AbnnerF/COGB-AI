FROM node:20-bookworm-slim

WORKDIR /app

# Instala apenas dependências essenciais do sistema (sem o ffmpeg pesado do apt)
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ca-certificates \
       git \
       python3 \
       python3-pip \
       curl \
       xz-utils \
       webp \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m pip install --break-system-packages --no-cache-dir --upgrade yt-dlp

# Baixa e instala o ffmpeg estático oficial (muito mais leve, rápido e sem travar o build)
RUN curl -L https://www.johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz -o ffmpeg.tar.xz \
    && tar -xf ffmpeg.tar.xz \
    && cp ffmpeg-*-amd64-static/ffmpeg /usr/local/bin/ \
    && cp ffmpeg-*-amd64-static/ffprobe /usr/local/bin/ \
    && rm -rf ffmpeg*

COPY package.json ./
COPY .npmrc ./

# Instala as dependências do Node.js
RUN npm install --omit=dev

COPY . .

RUN ls -la /app && test -f /app/index.js

# Executa o bot
CMD ["node", "index.js"]
