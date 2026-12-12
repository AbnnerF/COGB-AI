FROM node:20-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    ffmpeg \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install --omit=dev

COPY . .

RUN mkdir -p /data/cogb-ai-auth /tmp
ENV AUTH_DIR=/data/cogb-ai-auth
ENV TMPDIR=/tmp

CMD ["npm", "start"]
