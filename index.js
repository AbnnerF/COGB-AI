require('dotenv').config();

const fs = require('fs');
const path = require('path');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const {
  default: makeWASocket,
  Browsers,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  DisconnectReason,
  downloadContentFromMessage,
} = require('@whiskeysockets/baileys');
const { criarFigurinha } = require('./sticker');

const AUTH_DIR = process.env.AUTH_DIR
  ? path.resolve(process.env.AUTH_DIR)
  : '/tmp/cogb-ai-auth';

const BOT_NUMBER = process.env.BOT_NUMBER || '';

process.on('unhandledRejection', (reason) => {
  console.error('⚠️ [UNHANDLED REJECTION]:', reason?.message || reason);
});

process.on('uncaughtException', (err) => {
  console.error('❌ [UNCAUGHT EXCEPTION]:', err?.stack || err);
});

function limparArquivosTmpESessaoAntiga(dir) {
  try {
    if (!fs.existsSync(dir)) return;
    const arquivos = fs.readdirSync(dir);

    for (const nome of arquivos) {
      const fullPath = path.join(dir, nome);
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) continue;
        if (nome.endsWith('.tmp') || nome.endsWith('.log')) {
          fs.unlinkSync(fullPath);
        }
      } catch (_) {}
    }

    const chaves = arquivos.filter((nome) =>
      nome.startsWith('pre-key-') ||
      nome.startsWith('session-') ||
      nome.startsWith('sender-key-')
    );

    if (chaves.length > 200) {
      const ordenados = chaves
        .map((nome) => {
          const fullPath = path.join(dir, nome);
          let mtimeMs = 0;
          try {
            mtimeMs = fs.statSync(fullPath).mtimeMs;
          } catch (_) {}
          return { fullPath, mtimeMs };
        })
        .sort((a, b) => a.mtimeMs - b.mtimeMs);

      const removerQtd = ordenados.length - 120;
      for (let i = 0; i < removerQtd; i++) {
        try {
          fs.unlinkSync(ordenados[i].fullPath);
        } catch (_) {}
      }
    }
  } catch (_) {}
}

async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function extrairTexto(message) {
  if (!message) return '';
  return (
    message.conversation ||
    message.extendedTextMessage?.text ||
    message.imageMessage?.caption ||
    message.videoMessage?.caption ||
    message.ephemeralMessage?.message?.conversation ||
    message.ephemeralMessage?.message?.extendedTextMessage?.text ||
    message.ephemeralMessage?.message?.imageMessage?.caption ||
    message.ephemeralMessage?.message?.videoMessage?.caption ||
    ''
  ).trim();
}

async function baixarMidia(msg) {
  const baseMsg =
    msg.message?.ephemeralMessage?.message || msg.message || {};
  const quoted = baseMsg.extendedTextMessage?.contextInfo?.quotedMessage;

  if (baseMsg.imageMessage) {
    const stream = await downloadContentFromMessage(baseMsg.imageMessage, 'image');
    return { buffer: await streamToBuffer(stream), animada: false };
  }
  if (baseMsg.videoMessage) {
    const stream = await downloadContentFromMessage(baseMsg.videoMessage, 'video');
    return { buffer: await streamToBuffer(stream), animada: true };
  }
  if (quoted?.imageMessage) {
    const stream = await downloadContentFromMessage(quoted.imageMessage, 'image');
    return { buffer: await streamToBuffer(stream), animada: false };
  }
  if (quoted?.videoMessage) {
    const stream = await downloadContentFromMessage(quoted.videoMessage, 'video');
    return { buffer: await streamToBuffer(stream), animada: true };
  }
  return null;
}

const TEXTO_MENU = [
  '🤖 *MENU DO BOT*',
  '',
  '• `/menu` — Mostra este menu',
  '• `/ligado` — Verifica se o bot está online',
  '• `/dado` — Rola um dado de 1 a 6',
  '• `/fig` — Cria figurinha de foto ou vídeo curto (envie ou responda a mídia)',
].join('\n');

async function iniciarBot() {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  limparArquivosTmpESessaoAntiga(AUTH_DIR);

  console.log('📁 Pasta de autenticação ativa:', AUTH_DIR);

  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

  let version;
  try {
    const latest = await fetchLatestBaileysVersion();
    version = latest.version;
  } catch (_) {}

  const sock = makeWASocket({
    auth: state,
    ...(version ? { version } : {}),
    browser: Browsers.ubuntu('Chrome'),
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    markOnlineOnConnect: true,
    syncFullHistory: false,
  });

  sock.ev.on('creds.update', async () => {
    try {
      await saveCreds();
    } catch (err) {
      console.error('⚠️ Erro ao salvar credenciais:', err?.message || err);
    }
  });

  let solicitouCodigo = false;

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (connection === 'connecting' && !state.creds.registered && BOT_NUMBER && !solicitouCodigo) {
      solicitouCodigo = true;
      setTimeout(async () => {
        try {
          const numero = String(BOT_NUMBER).replace(/\D/g, '');
          const codigo = await sock.requestPairingCode(numero);
          console.log('CODIGO DE PAREAMENTO:', codigo);
        } catch (err) {
          console.error('Erro ao pedir código de pareamento:', err?.message || err);
        }
      }, 2000);
    }

    if (qr && !BOT_NUMBER) {
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const msgErro = lastDisconnect?.error?.message || '';
      const bloqueado = /violated/i.test(msgErro) || code === 401 || code === 403 || code === DisconnectReason.loggedOut;
      console.log('Conexão fechada:', code || msgErro);
      if (!bloqueado) {
        setTimeout(() => iniciarBot().catch(console.error), 5000);
      }
    }

    if (connection === 'open') {
      console.log('✅ Bot conectado ao WhatsApp!');
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type && type !== 'notify') return;

    for (const msg of messages || []) {
      if (!msg.message || msg.key?.fromMe) continue;

      const chatId = msg.key.remoteJid;
      if (!chatId || chatId === 'status@broadcast') continue;

      const textoRaw = extrairTexto(msg.message);
      const comando = textoRaw.split(/\s+/)[0].toLowerCase();

      if (!comando.startsWith('/')) continue;

      console.log(`📩 Comando "${comando}" recebido de ${chatId}`);

      try {
        if (comando === '/menu' || comando === '/help' || comando === '/ajuda') {
          await sock.sendMessage(chatId, { text: TEXTO_MENU }, { quoted: msg });
        } else if (comando === '/ligado' || comando === '/ping') {
          await sock.sendMessage(chatId, { text: '🟢 Bot base online e respondendo.' }, { quoted: msg });
        } else if (comando === '/dado') {
          const n = Math.floor(Math.random() * 6) + 1;
          await sock.sendMessage(chatId, { text: `🎲 Deu ${n}!` }, { quoted: msg });
        } else if (comando === '/fig' || comando === '/s' || comando === '/figurinhas') {
          const midia = await baixarMidia(msg);
          if (!midia) {
            await sock.sendMessage(
              chatId,
              { text: 'Envie ou responda uma imagem/vídeo curto com `/fig`.' },
              { quoted: msg }
            );
            continue;
          }
          const webpBuffer = await criarFigurinha(midia.buffer, { animada: midia.animada });
          await sock.sendMessage(chatId, { sticker: webpBuffer }, { quoted: msg });
        }
      } catch (err) {
        console.error(`❌ Erro ao executar ${comando}:`, err?.message || err);
        try {
          await sock.sendMessage(
            chatId,
            { text: 'Deu um erro ao processar esse comando 😕 tenta de novo.' },
            { quoted: msg }
          );
        } catch (_) {}
      }
    }
  });
}

iniciarBot().catch((err) => {
  console.error('Erro fatal ao iniciar:', err?.stack || err);
});
