require('dotenv').config();

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const ytSearch = require('yt-search');
const {
  default: makeWASocket,
  Browsers,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  DisconnectReason,
  downloadContentFromMessage,
} = require('@whiskeysockets/baileys');
const { criarFigurinha, extrairAudio } = require('./sticker');

let ytdlpExec = null;
try {
  ytdlpExec = require('yt-dlp-exec');
} catch (_) {}

// Sessão persistente na pasta do projeto por padrão para não perder login ao reiniciar
const AUTH_DIR = process.env.AUTH_DIR
  ? path.resolve(process.env.AUTH_DIR)
  : path.resolve(__dirname, 'auth_info');

const DATA_DIR = path.resolve(__dirname, 'chaim_data');
const PACKS_DIR = path.join(DATA_DIR, 'packs');
const AUDIO_TMP_DIR = path.join(DATA_DIR, 'audio_tmp');
const ESTADO_UNICO_FILE = path.join(DATA_DIR, 'comando_unico.json');
const CRIADOR_FILE = path.join(DATA_DIR, 'criador_admin.json');
const GRUPOS_FILE = path.join(DATA_DIR, 'grupos_controle.json');

// Pausa mínima de 1,1s entre envios para evitar "Aguardando mensagem..."
const DELAY_ENVIO_MS = 1100;

// Limite de duração (8 min) para não estourar RAM/CPU em vídeos longos
const MAX_DURACAO_PLAY_SEG = 8 * 60;

// Limite de 1 MB para tentar envio nativo de figurinha com som
const MAX_SOUND_BYTES = 1024 * 1024;

const GIPHY_API_KEY = String(process.env.GIPHY_API_KEY || '').trim();
const ADMIN_NOTIFY_JID = `${String(process.env.ADMIN_NOTIFY_NUMBER || '5565996799870').replace(/\D/g, '')}@s.whatsapp.net`;

const TERMOS_GIPHY = {
  kiss: ['anime kiss', 'cute kiss'],
  hug: ['anime hug', 'warm hug'],
  punch: ['anime punch', 'punch reaction'],
};

const GIFS_BACKUP = {
  kiss: [
    'https://media.tenor.com/m/03B0K0m1q0EAAAAC/anime-kiss.mp4',
    'https://media.tenor.com/m/7C4u0k4Q8yAAAAAC/kiss-anime.mp4',
  ],
  hug: [
    'https://media.tenor.com/m/9e7b1m6R8w4AAAAC/anime-hug.mp4',
    'https://media.tenor.com/m/6u4T2v5X1pIAAAAC/hug-anime.mp4',
  ],
  punch: [
    'https://media.tenor.com/m/4w8T1n2K9mEAAAAC/anime-punch.mp4',
    'https://media.tenor.com/m/8p3L5x7V2qAAAAAC/punch-anime.mp4',
  ],
};

const sessoesPack = new Map();
const jogosForca = new Map();
const filaEnvioPorChat = new Map();
let filaDownloadPlay = Promise.resolve();

const PALAVRAS_FORCA = [
  { palavra: 'JAVASCRIPT', dica: 'Linguagem muito usada em bots e web' },
  { palavra: 'FIGURINHA', dica: 'Sticker do WhatsApp' },
  { palavra: 'POKEMON', dica: 'Criaturas de bolso e batalhas' },
  { palavra: 'TECLADO', dica: 'Periférico para digitar' },
  { palavra: 'AMIZADE', dica: 'Laço entre amigos no grupo' },
  { palavra: 'GALAXIA', dica: 'Conjunto enorme de estrelas' },
];

process.on('unhandledRejection', (reason) => {
  console.error('⚠️ [UNHANDLED REJECTION]:', reason?.message || reason);
});

process.on('uncaughtException', (err) => {
  console.error('❌ [UNCAUGHT EXCEPTION]:', err?.stack || err);
});

function esperar(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Serializa os envios por chat com espera de >= 1,1s para evitar falhas de criptografia/sessão
function enviarSeguro(sock, chatId, conteudo, opcoes = {}) {
  const anterior = filaEnvioPorChat.get(chatId) || Promise.resolve();
  const tarefa = anterior
    .catch(() => {})
    .then(async () => {
      await esperar(DELAY_ENVIO_MS);
      return sock.sendMessage(chatId, conteudo, opcoes);
    });

  const limpa = tarefa.catch(() => {});
  filaEnvioPorChat.set(chatId, limpa);
  return tarefa;
}

// Garante no máximo 1 download de áudio por vez no servidor para não estourar RAM
function enfileirarDownloadPlay(fn) {
  const execucao = filaDownloadPlay.catch(() => {}).then(fn);
  filaDownloadPlay = execucao.catch(() => {});
  return execucao;
}

function carregarEstadoUnico() {
  try {
    if (fs.existsSync(ESTADO_UNICO_FILE)) {
      const raw = fs.readFileSync(ESTADO_UNICO_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      return Boolean(parsed?.usado);
    }
  } catch (_) {}
  return false;
}

function salvarEstadoUnico(usado) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(
      ESTADO_UNICO_FILE,
      JSON.stringify({ usado: Boolean(usado), atualizadoEm: new Date().toISOString() }, null, 2)
    );
  } catch (err) {
    console.error('⚠️ Erro ao salvar estado do comando único:', err?.message || err);
  }
}

function carregarEstadoCriador() {
  try {
    if (fs.existsSync(CRIADOR_FILE)) {
      const data = JSON.parse(fs.readFileSync(CRIADOR_FILE, 'utf8'));
      return {
        criadorJid: data?.criadorJid || null,
        bloqueado: Boolean(data?.bloqueado),
      };
    }
  } catch (_) {}
  return { criadorJid: null, bloqueado: false };
}

function salvarEstadoCriador(estado) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(
      CRIADOR_FILE,
      JSON.stringify(
        {
          criadorJid: estado.criadorJid || null,
          bloqueado: Boolean(estado.bloqueado),
          atualizadoEm: new Date().toISOString(),
        },
        null,
        2
      )
    );
  } catch (err) {
    console.error('⚠️ Erro ao salvar estado do criador:', err?.message || err);
  }
}

function carregarControleGrupos() {
  try {
    if (fs.existsSync(GRUPOS_FILE)) {
      const data = JSON.parse(fs.readFileSync(GRUPOS_FILE, 'utf8'));
      return {
        permitidos: new Set(Array.isArray(data?.permitidos) ? data.permitidos : []),
        pendentes: new Set(Array.isArray(data?.pendentes) ? data.pendentes : []),
      };
    }
  } catch (_) {}
  return { permitidos: new Set(), pendentes: new Set() };
}

function salvarControleGrupos(controle) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(
      GRUPOS_FILE,
      JSON.stringify(
        {
          permitidos: Array.from(controle.permitidos),
          pendentes: Array.from(controle.pendentes),
          atualizadoEm: new Date().toISOString(),
        },
        null,
        2
      )
    );
  } catch (err) {
    console.error('⚠️ Erro ao salvar controle de grupos:', err?.message || err);
  }
}

let comandoUnicoUsado = carregarEstadoUnico();
let estadoCriador = carregarEstadoCriador();
const controleGrupos = carregarControleGrupos();

function obterDestinoNotificacaoAdmin() {
  return estadoCriador.criadorJid || ADMIN_NOTIFY_JID;
}

function mesmoRemetente(jidA, jidB) {
  if (!jidA || !jidB) return false;
  if (jidA === jidB) return true;
  const numA = String(jidA).split('@')[0].split(':')[0].replace(/\D/g, '');
  const numB = String(jidB).split('@')[0].split(':')[0].replace(/\D/g, '');
  return Boolean(numA && numB && numA === numB);
}

function duracaoParaSegundos(video) {
  if (typeof video?.seconds === 'number' && !Number.isNaN(video.seconds)) {
    return video.seconds;
  }
  const ts = String(video?.timestamp || '').trim();
  if (!ts) return 0;
  const partes = ts.split(':').map((n) => parseInt(n, 10));
  if (partes.some((n) => Number.isNaN(n))) return 0;
  return partes.reduce((acc, val) => acc * 60 + val, 0);
}

function detectarMimeAudio(nomeArquivo) {
  const ext = path.extname(nomeArquivo || '').toLowerCase();
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.m4a' || ext === '.mp4' || ext === '.aac') return 'audio/mp4';
  if (ext === '.ogg' || ext === '.opus') return 'audio/ogg; codecs=opus';
  if (ext === '.webm') return 'audio/webm';
  return 'audio/mpeg';
}

function sortearBackup(tipo) {
  const lista = GIFS_BACKUP[tipo] || [];
  if (!lista.length) return null;
  return lista[Math.floor(Math.random() * lista.length)];
}

async function baixarBufferMidia(urlMidia) {
  if (!urlMidia || typeof fetch !== 'function') return null;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(urlMidia, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0',
      },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const arrayBuffer = await resp.arrayBuffer();
    const buf = Buffer.from(arrayBuffer);
    if (!buf.length || buf.length > 15 * 1024 * 1024) return null;
    return buf;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function buscarGifNaGiphy(tipo) {
  const termos = TERMOS_GIPHY[tipo] || [];
  if (!GIPHY_API_KEY || !termos.length || typeof fetch !== 'function') {
    return null;
  }

  const query = termos[Math.floor(Math.random() * termos.length)];
  const url = new URL('https://api.giphy.com/v1/gifs/search');
  url.searchParams.set('api_key', GIPHY_API_KEY);
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '25');
  url.searchParams.set('offset', '0');
  url.searchParams.set('rating', 'g');
  url.searchParams.set('lang', 'en');
  url.searchParams.set('bundle', 'messaging_non_clips');

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 7000);

  try {
    const resp = await fetch(url.toString(), { signal: controller.signal });
    if (!resp.ok) return null;

    const data = await resp.json();
    const candidatos = (data?.data || [])
      .map(
        (item) =>
          item?.images?.mp4?.mp4 ||
          item?.images?.downsized_medium?.url ||
          item?.images?.original?.url
      )
      .filter((u) => typeof u === 'string' && u.startsWith('https://'));

    if (!candidatos.length) return null;
    return candidatos[Math.floor(Math.random() * candidatos.length)];
  } catch (err) {
    console.error(`⚠️ Erro na busca GIPHY (${tipo}):`, err?.message || err);
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function enviarGifInteracao(sock, chatId, msg, tipo, frase, mentions) {
  const urlGiphy = await buscarGifNaGiphy(tipo);
  const urlsParaTentar = [urlGiphy, sortearBackup(tipo)].filter(Boolean);

  for (const urlMidia of urlsParaTentar) {
    const bufferBaixado = await baixarBufferMidia(urlMidia);
    if (bufferBaixado) {
      try {
        await enviarSeguro(
          sock,
          chatId,
          {
            video: bufferBaixado,
            gifPlayback: true,
            caption: frase,
            mentions,
          },
          { quoted: msg }
        );
        return;
      } catch (err) {
        console.error(`⚠️ Falha ao enviar buffer de GIF (${tipo}):`, err?.message || err);
      }
    }

    try {
      await enviarSeguro(
        sock,
        chatId,
        {
          video: { url: urlMidia },
          gifPlayback: true,
          caption: frase,
          mentions,
        },
        { quoted: msg }
      );
      return;
    } catch (err) {
      console.error(`⚠️ Falha ao enviar GIF (${tipo}) de ${urlMidia}:`, err?.message || err);
    }
  }

  await enviarSeguro(sock, chatId, { text: frase, mentions }, { quoted: msg });
}

async function buscarPacksStickerLy(tema) {
  const termo = String(tema || '').trim();
  if (!termo || typeof fetch !== 'function') return [];

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const endpoints = [
      `https://api.sticker.ly/v4/stickerPack/search?keyword=${encodeURIComponent(termo)}&limit=5`,
      `https://sticker.ly/api/search/pack?keyword=${encodeURIComponent(termo)}&page=1&size=5`,
    ];

    for (const endpoint of endpoints) {
      const resp = await fetch(endpoint, {
        method: 'GET',
        headers: {
          'User-Agent': 'StickerLy/2.16.0 (com.snowcorp.stickerly.android; Android 13)',
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      if (!resp.ok) continue;
      const data = await resp.json();
      const lista =
        data?.result?.stickerPacks ||
        data?.result?.packs ||
        data?.data?.stickerPacks ||
        data?.stickerPacks ||
        [];

      if (Array.isArray(lista) && lista.length > 0) {
        return lista.slice(0, 5).map((p, idx) => {
          const titulo = p?.title || p?.name || `Pacote ${idx + 1}`;
          const autor = p?.author?.name || p?.user?.displayName || '';
          const qtd = p?.resourceFiles?.length || p?.stickersCount || p?.stickerCount || '';
          const packId = p?.packId || p?.id || '';
          const link =
            p?.shareUrl ||
            p?.url ||
            (packId
              ? `https://sticker.ly/s/${packId}`
              : `https://sticker.ly/search?q=${encodeURIComponent(termo)}`);

          return { titulo, autor, qtd, link };
        });
      }
    }

    return [];
  } catch (err) {
    console.error('⚠️ Erro na busca do Sticker.ly:', err?.message || err);
    return [];
  } finally {
    clearTimeout(timeoutId);
  }
}

function executarBinario(comando, args) {
  return new Promise((resolve, reject) => {
    execFile(
      comando,
      args,
      { maxBuffer: 1024 * 1024 * 10, timeout: 60000 },
      (err, stdout, stderr) => {
        if (err) {
          err.stderr = stderr;
          return reject(err);
        }
        resolve(stdout);
      }
    );
  });
}

function resolverCaminhoYtdlp() {
  const candidatos = [
    path.join(process.cwd(), 'node_modules', 'yt-dlp-exec', 'bin', 'yt-dlp'),
    path.join(process.cwd(), 'node_modules', 'yt-dlp-exec', 'bin', 'yt-dlp.exe'),
  ];
  for (const p of candidatos) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function baixarAudioDoYoutube(videoUrl) {
  fs.mkdirSync(AUDIO_TMP_DIR, { recursive: true });
  const idBase = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const templateSaida = path.join(AUDIO_TMP_DIR, `${idBase}.%(ext)s`);
  const binLocal = resolverCaminhoYtdlp();

  try {
    if (ytdlpExec && typeof ytdlpExec.exec === 'function' && binLocal) {
      await ytdlpExec.exec(videoUrl, {
        format: 'bestaudio[ext=m4a]/bestaudio/best',
        noPlaylist: true,
        maxFilesize: '25M',
        output: templateSaida,
        noCheckCertificates: true,
        noWarnings: true,
        addHeader: ['referer:youtube.com', 'user-agent:googlebot'],
      });
    } else if (ytdlpExec && !binLocal) {
      await ytdlpExec(videoUrl, {
        format: 'bestaudio[ext=m4a]/bestaudio/best',
        noPlaylist: true,
        maxFilesize: '25M',
        output: templateSaida,
        noCheckCertificates: true,
        noWarnings: true,
        addHeader: ['referer:youtube.com', 'user-agent:googlebot'],
      });
    } else {
      const comando = binLocal || 'yt-dlp';
      await executarBinario(comando, [
        '-f',
        'bestaudio[ext=m4a]/bestaudio/best',
        '--no-playlist',
        '--max-filesize',
        '25M',
        '--no-check-certificates',
        '--no-warnings',
        '--add-header',
        'referer:youtube.com',
        '--add-header',
        'user-agent:googlebot',
        '-o',
        templateSaida,
        videoUrl,
      ]);
    }

    const arquivosGerados = fs
      .readdirSync(AUDIO_TMP_DIR)
      .filter((f) => f.startsWith(`${idBase}.`) && !f.endsWith('.part') && !f.endsWith('.ytdl'));

    if (!arquivosGerados.length) {
      throw new Error('Arquivo de áudio não foi gerado pelo extrator.');
    }

    const nomeArquivo = arquivosGerados[0];
    const caminhoFinal = path.join(AUDIO_TMP_DIR, nomeArquivo);
    const buffer = fs.readFileSync(caminhoFinal);
    const mimetype = detectarMimeAudio(nomeArquivo);
    const ext = path.extname(nomeArquivo) || '.m4a';

    return { buffer, mimetype, ext };
  } finally {
    try {
      const sobras = fs.readdirSync(AUDIO_TMP_DIR).filter((f) => f.startsWith(`${idBase}.`));
      for (const f of sobras) {
        try {
          fs.unlinkSync(path.join(AUDIO_TMP_DIR, f));
        } catch (_) {}
      }
    } catch (_) {}
  }
}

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

    const chaves = arquivos.filter(
      (nome) =>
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

function resetarPastaAuth(dir) {
  try {
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    fs.mkdirSync(dir, { recursive: true });
  } catch (err) {
    console.error('⚠️ Erro ao limpar sessão inválida:', err?.message || err);
  }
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

function extrairAlvo(msg, texto) {
  const baseMsg = msg.message?.ephemeralMessage?.message || msg.message || {};
  const ext = baseMsg.extendedTextMessage;
  const mencionados = ext?.contextInfo?.mentionedJid || [];
  if (mencionados.length > 0) {
    return mencionados[0];
  }
  const participanteCitado = ext?.contextInfo?.participant;
  if (participanteCitado) {
    return participanteCitado;
  }
  const matchNumero = texto.match(/@(\d{7,16})/);
  if (matchNumero) {
    return `${matchNumero[1]}@s.whatsapp.net`;
  }
  return null;
}

function formatarTag(jid) {
  if (!jid) return 'alguém';
  return `@${String(jid).split('@')[0].split(':')[0]}`;
}

async function baixarMidia(msg) {
  const baseMsg = msg.message?.ephemeralMessage?.message || msg.message || {};
  const quoted = baseMsg.extendedTextMessage?.contextInfo?.quotedMessage;

  if (baseMsg.imageMessage) {
    const stream = await downloadContentFromMessage(baseMsg.imageMessage, 'image');
    return { buffer: await streamToBuffer(stream), tipo: 'image', animada: false };
  }
  if (baseMsg.videoMessage) {
    const stream = await downloadContentFromMessage(baseMsg.videoMessage, 'video');
    return { buffer: await streamToBuffer(stream), tipo: 'video', animada: true };
  }
  if (quoted?.imageMessage) {
    const stream = await downloadContentFromMessage(quoted.imageMessage, 'image');
    return { buffer: await streamToBuffer(stream), tipo: 'image', animada: false };
  }
  if (quoted?.videoMessage) {
    const stream = await downloadContentFromMessage(quoted.videoMessage, 'video');
    return { buffer: await streamToBuffer(stream), tipo: 'video', animada: true };
  }
  if (quoted?.stickerMessage) {
    const stream = await downloadContentFromMessage(quoted.stickerMessage, 'sticker');
    return { buffer: await streamToBuffer(stream), tipo: 'sticker', animada: false };
  }
  return null;
}

async function baixarAudioParaFigSom(msg) {
  const baseMsg = msg.message?.ephemeralMessage?.message || msg.message || {};
  const quoted = baseMsg.extendedTextMessage?.contextInfo?.quotedMessage;

  if (quoted?.audioMessage) {
    const stream = await downloadContentFromMessage(quoted.audioMessage, 'audio');
    return {
      buffer: await streamToBuffer(stream),
      mimetype: quoted.audioMessage.mimetype || 'audio/mpeg',
    };
  }

  if (quoted?.videoMessage) {
    const stream = await downloadContentFromMessage(quoted.videoMessage, 'video');
    const videoBuffer = await streamToBuffer(stream);
    return {
      buffer: await extrairAudio(videoBuffer),
      mimetype: 'audio/mpeg',
    };
  }

  return null;
}

const TEXTO_MENU = `╭━━━━━━━━━━━━━━━━━━━━━━━━━━╮
┃       🤖 *CHAIM-BOT*       ┃
┃       ✨ *MENU PRINCIPAL*  ┃
╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯

👋 Olá! Seja bem-vindo ao menu do *CHAIM-BOT*!

🤖 Aqui você encontra jogos, figurinhas, música e muito mais!

━━━━━━━━━━━━━━━━━━━━━━━━━━
🎮 *01 — DIVERSÃO & INTERAÇÕES*
━━━━━━━━━━━━━━━━━━━━━━━━━━

🎯 \`/forca\`
└ Jogo da Forca.

🎲 \`/dado\`
└ Role um dado.

🪙 \`/moeda\`
└ Cara ou coroa.

🤗 \`/hug @pessoa\`
└ Envie um abraço.

👊 \`/punch @pessoa\`
└ Envie uma interação.

💋 \`/kiss @pessoa\`
└ Envie um beijo.

💀 \`/kill @pessoa\`
└ Eliminação fictícia.

━━━━━━━━━━━━━━━━━━━━━━━━━━
🎵 *02 — MÚSICA & ÁUDIO*
━━━━━━━━━━━━━━━━━━━━━━━━━━

🎶 \`/play <música>\`
└ Baixe e envie o áudio da música.

🎧 \`/audio\`
└ Extraia áudio de vídeos.

📞 \`/music call\`
└ Sistema de música em chamada.

━━━━━━━━━━━━━━━━━━━━━━━━━━
🎨 *03 — FIGURINHAS & PACKS*
━━━━━━━━━━━━━━━━━━━━━━━━━━

🖼️ \`/create fig\`
└ Crie uma figurinha.

📦 \`/create pack\`
└ Monte seu próprio pacote de figurinhas.

🎭 \`/pack <tema>\`
└ Receba figurinhas salvas de um tema.

🔎 \`/packs <tema>\`
└ Pesquise pacotes de figurinhas no Sticker.ly.

🔊 \`/figsom\`
└ Envie figurinha com áudio.

━━━━━━━━━━━━━━━━━━━━━━━━━━
⚡ *04 — SISTEMA & CONTROLE*
━━━━━━━━━━━━━━━━━━━━━━━━━━

🎟️ \`/unico\`
└ Comando de uso único global (1 vez para sempre).

🟢 \`/ligado\`
└ Confira o status do bot.

━━━━━━━━━━━━━━━━━━━━━━━━━━

💙 Obrigado por utilizar o *CHAIM-BOT!*`;

const MSG_AUDIO = `━━━━━━━━━━━━━━━━━━━━
🎧 COMANDO /audio
━━━━━━━━━━━━━━━━━━━━
🎵 Conversor de áudio do CHAIM-BOT!
Envie ou responda um vídeo para que eu possa extrair o áudio para você!`;

const MSG_MUSIC = `━━━━━━━━━━━━━━━━━━━━
📞 *COMANDO /music*
━━━━━━━━━━━━━━━━━━━━

🎶 *MÚSICA EM CHAMADA!*

Utilize \`/music call\` para ver as instruções na chamada de voz.`;

const MSG_CREATE_FIG = `━━━━━━━━━━━━━━━━━━━━
🖼️ COMANDO /create fig
━━━━━━━━━━━━━━━━━━━━
🎨 Envie ou responda uma imagem ou vídeo curto para transformar em figurinha!`;

const MSG_CREATE_PACK_QTD = `🎨 *CRIADOR DE FIGURINHAS*

📦 Quantas figurinhas deseja adicionar ao pacote?

🔢 Escolha um número de *1 a 50*.`;

const MSG_CREATE_PACK_IMAGENS = `📸 *ENVIE SUAS IMAGENS!*

Agora envie suas imagens, uma por vez, até completar a quantidade escolhida!

❌ \`/cancel pack\` para cancelar.`;

const MSG_PLAY_VAZIO = `━━━━━━━━━━━━━━━━━━━━
🎵 *COMANDO /play*
━━━━━━━━━━━━━━━━━━━━

Digite o comando acompanhado do nome da música:

\`/play nome da música\``;

const MSG_LIGADO_ADMIN = `🟢 CHAIM-BOT ATIVADO!
O sistema está ativo e pronto para funcionar! 🤖`;

const MSG_LIGADO_MEMBRO = `🚫 ACESSO NEGADO!
Apenas a Administração do Chaim Bot poderá mexer com o /ligado.`;

function normalizarComando(textoRaw) {
  let limpo = textoRaw.trim();
  limpo = limpo.replace(/^\/creat\s+fig\b/i, '/create fig');
  limpo = limpo.replace(/^\/creat\s+pack\b/i, '/create pack');
  limpo = limpo.replace(/^\/paly\b/i, '/play');
  limpo = limpo.replace(/^\/musci\b/i, '/music');
  limpo = limpo.replace(/^\/audo\b/i, '/audio');
  return limpo;
}

function sanitizarNomeArquivo(nome) {
  return String(nome || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 24);
}

function removerAcentos(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

function renderizarForca(jogo) {
  const exibicao = jogo.palavra
    .split('')
    .map((ch) => (jogo.letrasTentadas.has(ch) ? ch : '_'))
    .join(' ');
  const erradas = Array.from(jogo.letrasTentadas).filter((ch) => !jogo.palavra.includes(ch));
  return [
    '🎯 *JOGO DA FORCA*',
    '',
    `💡 *Dica:* ${jogo.dica}`,
    `🔤 *Palavra:* \`${exibicao}\``,
    `❤️ *Vidas restantes:* ${jogo.vidas}`,
    `❌ *Letras erradas:* ${erradas.length ? erradas.join(', ') : 'nenhuma'}`,
    '',
    'Envie uma letra ou digite `/forca <letra>` para jogar! (Ou `/cancel forca` para sair)',
  ].join('\n');
}

async function usuarioEhAdmin(sock, chatId, senderId) {
  if (!chatId || !chatId.endsWith('@g.us')) {
    return true;
  }
  try {
    const metadata = await sock.groupMetadata(chatId);
    const participante = (metadata.participants || []).find(
      (p) => p.id === senderId || p.lid === senderId
    );
    return Boolean(
      participante &&
        (participante.admin === 'admin' || participante.admin === 'superadmin')
    );
  } catch (_) {
    return false;
  }
}

async function notificarAdminSobreGrupo(sock, groupId) {
  const destinoAdmin = obterDestinoNotificacaoAdmin();
  if (!destinoAdmin || !groupId) return;

  let nomeGrupo = groupId;
  let totalParticipantes = '?';
  try {
    const meta = await sock.groupMetadata(groupId);
    if (meta?.subject) nomeGrupo = meta.subject;
    if (Array.isArray(meta?.participants)) totalParticipantes = meta.participants.length;
  } catch (_) {}

  const jaPermitido = controleGrupos.permitidos.has(groupId);
  if (!jaPermitido) {
    controleGrupos.pendentes.add(groupId);
    salvarControleGrupos(controleGrupos);
  }

  const statusTexto = jaPermitido
    ? '✅ *PERMITIDO*: este grupo já está liberado.'
    : '⏳ *AGUARDANDO DECISÃO*: grupo não listado ainda.';

  const aviso = [
    '📢 *NOVO GRUPO — CHAIM-BOT*',
    '',
    `👥 *Grupo:* ${nomeGrupo}`,
    `🆔 *ID:* \`${groupId}\``,
    `👤 *Membros:* ${totalParticipantes}`,
    '',
    statusTexto,
    '',
    'Responda aqui no PV:',
    `• \`aceitar ${groupId}\``,
    `• \`rejeitar ${groupId}\``,
  ].join('\n');

  try {
    await enviarSeguro(sock, destinoAdmin, { text: aviso });
  } catch (err) {
    console.error('⚠️ Falha ao notificar criador no PV sobre grupo:', err?.message || err);
  }
}

async function iniciarBot() {
  let pastaAuthAtiva = AUTH_DIR;
  try {
    fs.mkdirSync(pastaAuthAtiva, { recursive: true });
    const testeGravacao = path.join(pastaAuthAtiva, '.write_test');
    fs.writeFileSync(testeGravacao, 'ok');
    fs.unlinkSync(testeGravacao);
  } catch (err) {
    console.error('⚠️ Falha/disco cheio em AUTH_DIR, usando fallback em chaim_data/auth:', err?.message || err);
    pastaAuthAtiva = path.join(DATA_DIR, 'auth');
    fs.mkdirSync(pastaAuthAtiva, { recursive: true });
  }

  try {
    fs.mkdirSync(PACKS_DIR, { recursive: true });
    fs.mkdirSync(AUDIO_TMP_DIR, { recursive: true });
  } catch (_) {}

  limparArquivosTmpESessaoAntiga(pastaAuthAtiva);

  console.log('📁 Pasta de autenticação ativa:', pastaAuthAtiva);
  console.log('📷 Modo QR Code exclusivo ativado (pareamento por número desativado).');

  if (!GIPHY_API_KEY) {
    console.log('⚠️ GIPHY_API_KEY não definida; usando GIFs de backup.');
  }

  if (!ytdlpExec && !resolverCaminhoYtdlp()) {
    console.log('⚠️ yt-dlp-exec / yt-dlp não encontrado; instale yt-dlp-exec no package.json.');
  }

  const { state, saveCreds } = await useMultiFileAuthState(pastaAuthAtiva);

  let version;
  try {
    const latest = await fetchLatestBaileysVersion();
    version = latest.version;
  } catch (_) {}

  const sock = makeWASocket({
    auth: state,
    ...(version ? { version } : {}),
    browser: Browsers.macOS('Desktop'),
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

  let socketAtivo = true;

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (!socketAtivo) return;

    if (qr) {
      console.log('====================================');
      console.log('🔗 LINK DO QR CODE (abra no navegador para escanear):');
      console.log(`https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(qr)}`);
      console.log('====================================');
      console.log('QR_TEXT:', qr);
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'close') {
      socketAtivo = false;
      const code = lastDisconnect?.error?.output?.statusCode;
      const msgErro = lastDisconnect?.error?.message || '';
      const bloqueado = /violated/i.test(msgErro) || code === 403;
      const sessaoInvalida = code === 401 || code === DisconnectReason.loggedOut;

      console.log('Conexão fechada:', code || msgErro);

      if (sessaoInvalida) {
        console.log('🧹 Sessão desconectada no celular. Limpando pasta para novo QR Code...');
        resetarPastaAuth(pastaAuthAtiva);
      }

      if (!bloqueado) {
        setTimeout(() => iniciarBot().catch(console.error), 5000);
      }
    }

    if (connection === 'open') {
      console.log('✅ Bot conectado ao WhatsApp e sessão salva!');
    }
  });

  sock.ev.on('group-participants.update', async (evento) => {
    try {
      if (evento?.action !== 'add' || !evento?.id) return;
      const meuJid = sock.user?.id ? `${sock.user.id.split(':')[0]}@s.whatsapp.net` : '';
      const meuLid = sock.user?.lid ? `${sock.user.lid.split(':')[0]}@lid` : '';
      const entrouBot = (evento.participants || []).some(
        (p) => p === meuJid || p === meuLid || (meuJid && p.startsWith(meuJid.split('@')[0]))
      );
      if (entrouBot) {
        await notificarAdminSobreGrupo(sock, evento.id);
      }
    } catch (err) {
      console.error('⚠️ Erro no evento de entrada em grupo:', err?.message || err);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type && type !== 'notify') return;

    for (const msg of messages || []) {
      if (!msg.message || msg.key?.fromMe) continue;

      const chatId = msg.key.remoteJid;
      if (!chatId || chatId === 'status@broadcast') continue;

      const senderId = msg.key.participant || chatId;
      const chaveSessao = `${chatId}:${senderId}`;

      const textoOriginal = extrairTexto(msg.message);
      const texto = normalizarComando(textoOriginal);
      const partes = texto.split(/\s+/);
      const cmd1 = (partes[0] || '').toLowerCase();
      const cmd2 = (partes[1] || '').toLowerCase();
      const resto = partes.slice(1).join(' ').trim();

      const textoSemBarra = textoOriginal.trim().replace(/^\//, '').toLowerCase();

      if (textoSemBarra === 'chaim-bot-admin01') {
        if (estadoCriador.bloqueado && estadoCriador.criadorJid) {
          await enviarSeguro(
            sock,
            chatId,
            { text: '🔒 O comando `chaim-bot-admin01` já foi usado e está bloqueado para sempre!' },
            { quoted: msg }
          );
        } else {
          estadoCriador = {
            criadorJid: senderId,
            bloqueado: true,
          };
          salvarEstadoCriador(estadoCriador);
          await enviarSeguro(
            sock,
            chatId,
            {
              text: `👑 Criador registrado com sucesso: ${formatarTag(senderId)}! A partir de agora este número receberá os pedidos de aceitar/rejeitar grupos, e o comando \`chaim-bot-admin01\` nunca mais poderá ser usado.`,
              mentions: [senderId],
            },
            { quoted: msg }
          );
        }
        continue;
      }

      if (
        !chatId.endsWith('@g.us') &&
        estadoCriador.criadorJid &&
        mesmoRemetente(senderId, estadoCriador.criadorJid)
      ) {
        const matchDecisao = textoOriginal.trim().match(/^(aceitar|rejeitar)\s+(\S+@g\.us)$/i);
        if (matchDecisao) {
          const acao = matchDecisao[1].toLowerCase();
          const alvoGrupo = matchDecisao[2].trim();

          if (acao === 'aceitar') {
            controleGrupos.pendentes.delete(alvoGrupo);
            controleGrupos.permitidos.add(alvoGrupo);
            salvarControleGrupos(controleGrupos);
            await enviarSeguro(
              sock,
              chatId,
              { text: `✅ Grupo \`${alvoGrupo}\` ACEITO e salvo na lista de permitidos!` },
              { quoted: msg }
            );
          } else {
            controleGrupos.pendentes.delete(alvoGrupo);
            controleGrupos.permitidos.delete(alvoGrupo);
            salvarControleGrupos(controleGrupos);
            try {
              await sock.groupLeave(alvoGrupo);
            } catch (_) {}
            await enviarSeguro(
              sock,
              chatId,
              { text: `🚫 Grupo \`${alvoGrupo}\` REJEITADO e bot removido do grupo.` },
              { quoted: msg }
            );
          }
          continue;
        }
      }

      if (cmd1 === '/cancel' && cmd2 === 'pack') {
        if (sessoesPack.has(chaveSessao)) {
          sessoesPack.delete(chaveSessao);
          await enviarSeguro(sock, chatId, { text: '❌ Criação de pack cancelada.' }, { quoted: msg });
        } else {
          await enviarSeguro(
            sock,
            chatId,
            { text: 'ℹ️ Você não tem nenhuma criação de pack ativa no momento.' },
            { quoted: msg }
          );
        }
        continue;
      }

      if (cmd1 === '/cancel' && cmd2 === 'forca') {
        if (jogosForca.has(chatId)) {
          jogosForca.delete(chatId);
          await enviarSeguro(sock, chatId, { text: '❌ Jogo da forca cancelado.' }, { quoted: msg });
        } else {
          await enviarSeguro(
            sock,
            chatId,
            { text: 'ℹ️ Não há nenhum jogo da forca ativo neste chat.' },
            { quoted: msg }
          );
        }
        continue;
      }

      if (sessoesPack.has(chaveSessao) && !texto.startsWith('/')) {
        const sessao = sessoesPack.get(chaveSessao);

        if (sessao.etapa === 'quantidade') {
          const qtd = parseInt(texto, 10);
          if (!qtd || qtd < 1 || qtd > 50) {
            await enviarSeguro(
              sock,
              chatId,
              {
                text: '⚠️ Digite um número válido entre *1* e *50* (ou `/cancel pack`).',
              },
              { quoted: msg }
            );
            continue;
          }
          sessao.quantidadeTotal = qtd;
          sessao.etapa = 'enviando';
          sessoesPack.set(chaveSessao, sessao);

          await enviarSeguro(sock, chatId, { text: MSG_CREATE_PACK_IMAGENS }, { quoted: msg });
          continue;
        }

        if (sessao.etapa === 'enviando') {
          const midia = await baixarMidia(msg);
          if (!midia || midia.tipo === 'video') {
            await enviarSeguro(
              sock,
              chatId,
              {
                text: '🖼️ Envie uma *imagem* (ou figurinha) por vez, ou digite `/cancel pack` para cancelar.',
              },
              { quoted: msg }
            );
            continue;
          }

          try {
            const webpBuffer =
              midia.tipo === 'sticker'
                ? midia.buffer
                : await criarFigurinha(midia.buffer, { animada: false });

            const rotuloLimpo =
              textoOriginal.replace(/^\/create\s+pack\b.*$/i, '').trim() ||
              `Figurinha ${sessao.enviadas + 1}`;

            sessao.itens.push({
              buffer: webpBuffer,
              nome: rotuloLimpo,
            });
            sessao.enviadas += 1;

            if (sessao.enviadas >= sessao.quantidadeTotal) {
              sessoesPack.delete(chaveSessao);
              await enviarSeguro(sock, chatId, { text: 'Carregando pacote...' }, { quoted: msg });

              const nomeSlug =
                sanitizarNomeArquivo(sessao.nomePack) ||
                `pack_${senderId.replace(/\D/g, '').slice(-4) || 'user'}`;
              const pastaPack = path.join(PACKS_DIR, nomeSlug);
              fs.mkdirSync(pastaPack, { recursive: true });

              for (let i = 0; i < sessao.itens.length; i++) {
                const item = sessao.itens[i];
                const slugItem = sanitizarNomeArquivo(item.nome) || `fig_${i + 1}`;
                const arquivoFig = path.join(pastaPack, `${Date.now()}_${i + 1}_${slugItem}.webp`);
                fs.writeFileSync(arquivoFig, item.buffer);

                await enviarSeguro(sock, chatId, { sticker: item.buffer });
              }

              await enviarSeguro(sock, chatId, {
                text: `✅ Pacote *${sessao.nomePack}* criado com *${sessao.itens.length}* figurinha(s)!`,
              });
            } else {
              sessoesPack.set(chaveSessao, sessao);
              await enviarSeguro(
                sock,
                chatId,
                {
                  text: `✅ Figurinha *${sessao.enviadas}/${sessao.quantidadeTotal}* recebida! Envie a próxima imagem.`,
                },
                { quoted: msg }
              );
            }
          } catch (err) {
            console.error('❌ Erro ao adicionar figurinha no pack:', err?.message || err);
            await enviarSeguro(
              sock,
              chatId,
              { text: '😕 Não consegui processar essa imagem. Tenta enviar outra!' },
              { quoted: msg }
            );
          }
          continue;
        }
      }

      if (!texto.startsWith('/') && jogosForca.has(chatId) && /^[a-zA-ZÀ-ÿ]$/.test(texto)) {
        const jogo = jogosForca.get(chatId);
        const letra = removerAcentos(texto).slice(0, 1);
        if (jogo.letrasTentadas.has(letra)) {
          await enviarSeguro(
            sock,
            chatId,
            { text: `ℹ️ A letra *${letra}* já foi tentada!` },
            { quoted: msg }
          );
          continue;
        }
        jogo.letrasTentadas.add(letra);
        if (!jogo.palavra.includes(letra)) {
          jogo.vidas -= 1;
        }
        const venceu = jogo.palavra.split('').every((ch) => jogo.letrasTentadas.has(ch));
        if (venceu) {
          jogosForca.delete(chatId);
          await enviarSeguro(
            sock,
            chatId,
            { text: `🎉 Parabéns! Você acertou a palavra *${jogo.palavra}*!` },
            { quoted: msg }
          );
        } else if (jogo.vidas <= 0) {
          jogosForca.delete(chatId);
          await enviarSeguro(
            sock,
            chatId,
            { text: `💀 Fim de jogo! A palavra era *${jogo.palavra}*.` },
            { quoted: msg }
          );
        } else {
          await enviarSeguro(sock, chatId, { text: renderizarForca(jogo) }, { quoted: msg });
        }
        continue;
      }

      if (!texto.startsWith('/')) continue;

      console.log(`📩 Comando "${texto}" recebido de ${chatId}`);

      try {
        if (cmd1 === '/unico') {
          if (comandoUnicoUsado) {
            await enviarSeguro(
              sock,
              chatId,
              { text: '🔒 Este comando já foi utilizado e está desativado para sempre!' },
              { quoted: msg }
            );
            continue;
          }
          comandoUnicoUsado = true;
          salvarEstadoUnico(true);
          await enviarSeguro(
            sock,
            chatId,
            {
              text: `🎟️ Comando ativado com sucesso por ${formatarTag(senderId)}! A partir de agora ninguém mais poderá usá-lo nunca mais.`,
              mentions: [senderId],
            },
            { quoted: msg }
          );
        } else if (cmd1 === '/menu' || cmd1 === '/help' || cmd1 === '/ajuda') {
          await enviarSeguro(sock, chatId, { text: TEXTO_MENU }, { quoted: msg });
        } else if (cmd1 === '/ligado') {
          const ehAdmin = await usuarioEhAdmin(sock, chatId, senderId);
          if (!ehAdmin) {
            await enviarSeguro(sock, chatId, { text: MSG_LIGADO_MEMBRO }, { quoted: msg });
          } else {
            await enviarSeguro(sock, chatId, { text: MSG_LIGADO_ADMIN }, { quoted: msg });
          }
        } else if (cmd1 === '/dado') {
          const n = Math.floor(Math.random() * 6) + 1;
          await enviarSeguro(sock, chatId, { text: `🎲 Deu *${n}*!` }, { quoted: msg });
        } else if (cmd1 === '/moeda') {
          const resultado = Math.random() < 0.5 ? 'Cara' : 'Coroa';
          await enviarSeguro(sock, chatId, { text: `🪙 Deu *${resultado}*!` }, { quoted: msg });
        } else if (cmd1 === '/kiss' || cmd1 === '/hug' || cmd1 === '/punch') {
          const alvo = extrairAlvo(msg, texto);
          const autorTag = formatarTag(senderId);
          const alvoTag = alvo ? formatarTag(alvo) : 'alguém';
          const mentions = alvo ? [senderId, alvo] : [senderId];

          if (cmd1 === '/kiss') {
            await enviarGifInteracao(
              sock,
              chatId,
              msg,
              'kiss',
              `💋 ${autorTag} deu um beijo em ${alvoTag}!`,
              mentions
            );
          } else if (cmd1 === '/hug') {
            await enviarGifInteracao(
              sock,
              chatId,
              msg,
              'hug',
              `🤗 ${autorTag} deu um abraço em ${alvoTag}!`,
              mentions
            );
          } else {
            await enviarGifInteracao(
              sock,
              chatId,
              msg,
              'punch',
              `👊 ${autorTag} deu um soco em ${alvoTag}!`,
              mentions
            );
          }
        } else if (cmd1 === '/kill') {
          const alvo = extrairAlvo(msg, texto);
          const autorTag = formatarTag(senderId);
          const alvoTag = alvo ? formatarTag(alvo) : 'alguém';
          const mentions = alvo ? [senderId, alvo] : [senderId];
          const frase = `💀 ${autorTag} eliminou ${alvoTag} (apenas zoeira no grupo)!`;
          await enviarSeguro(sock, chatId, { text: frase, mentions }, { quoted: msg });
        } else if (cmd1 === '/forca') {
          const palpite = removerAcentos(partes[1] || '').trim();
          if (jogosForca.has(chatId) && palpite.length === 1 && /[A-Z]/.test(palpite)) {
            const jogo = jogosForca.get(chatId);
            if (!jogo.letrasTentadas.has(palpite)) {
              jogo.letrasTentadas.add(palpite);
              if (!jogo.palavra.includes(palpite)) {
                jogo.vidas -= 1;
              }
            }
            const venceu = jogo.palavra.split('').every((ch) => jogo.letrasTentadas.has(ch));
            if (venceu) {
              jogosForca.delete(chatId);
              await enviarSeguro(
                sock,
                chatId,
                { text: `🎉 Parabéns! Você acertou a palavra *${jogo.palavra}*!` },
                { quoted: msg }
              );
            } else if (jogo.vidas <= 0) {
              jogosForca.delete(chatId);
              await enviarSeguro(
                sock,
                chatId,
                { text: `💀 Fim de jogo! A palavra era *${jogo.palavra}*.` },
                { quoted: msg }
              );
            } else {
              await enviarSeguro(sock, chatId, { text: renderizarForca(jogo) }, { quoted: msg });
            }
          } else {
            const sorteada = PALAVRAS_FORCA[Math.floor(Math.random() * PALAVRAS_FORCA.length)];
            const novoJogo = {
              palavra: removerAcentos(sorteada.palavra),
              dica: sorteada.dica,
              vidas: 6,
              letrasTentadas: new Set(),
            };
            jogosForca.set(chatId, novoJogo);
            await enviarSeguro(sock, chatId, { text: renderizarForca(novoJogo) }, { quoted: msg });
          }
        } else if (cmd1 === '/audio') {
          const midia = await baixarMidia(msg);
          if (!midia || midia.tipo !== 'video') {
            await enviarSeguro(sock, chatId, { text: MSG_AUDIO }, { quoted: msg });
            continue;
          }
          await enviarSeguro(sock, chatId, { text: '⏳ Extraindo áudio do vídeo...' }, { quoted: msg });
          const audioBuffer = await extrairAudio(midia.buffer);
          await enviarSeguro(
            sock,
            chatId,
            { audio: audioBuffer, mimetype: 'audio/mpeg', ptt: false },
            { quoted: msg }
          );
        } else if (cmd1 === '/music') {
          if (cmd2 === 'call') {
            await enviarSeguro(
              sock,
              chatId,
              {
                text: [
                  '📞 *CHAMADA DE MÚSICA ATIVADA!*',
                  '',
                  '1️⃣ Entre ou inicie a chamada de voz no grupo.',
                  '2️⃣ Envie ou responda um vídeo com `/audio` para gerar o áudio.',
                  '3️⃣ Use `/play <nome da música>` para baixar e enviar a faixa.',
                ].join('\n'),
              },
              { quoted: msg }
            );
          } else {
            await enviarSeguro(sock, chatId, { text: MSG_MUSIC }, { quoted: msg });
          }
        } else if (cmd1 === '/play') {
          if (!resto) {
            await enviarSeguro(sock, chatId, { text: MSG_PLAY_VAZIO }, { quoted: msg });
            continue;
          }
          await enviarSeguro(
            sock,
            chatId,
            { text: `🔎 Procurando e baixando *"${resto}"*...` },
            { quoted: msg }
          );
          const busca = await ytSearch(resto);
          const video = busca?.videos?.[0];
          if (!video) {
            await enviarSeguro(
              sock,
              chatId,
              { text: `😕 Não encontrei resultados para *"${resto}"*.` },
              { quoted: msg }
            );
            continue;
          }

          const duracaoSeg = duracaoParaSegundos(video);
          if (duracaoSeg > MAX_DURACAO_PLAY_SEG) {
            await enviarSeguro(
              sock,
              chatId,
              {
                text: `⏳ O vídeo *${video.title}* tem *${video.timestamp}* e passa do limite de *8 minutos* para não sobrecarregar o servidor. Tente uma faixa mais curta!`,
              },
              { quoted: msg }
            );
            continue;
          }

          try {
            const { buffer: audioBuffer, mimetype, ext } = await enfileirarDownloadPlay(() =>
              baixarAudioDoYoutube(video.url)
            );
            await enviarSeguro(
              sock,
              chatId,
              {
                audio: audioBuffer,
                mimetype,
                ptt: false,
                fileName: `${video.title}${ext}`,
              },
              { quoted: msg }
            );
          } catch (errPlay) {
            console.error(
              '❌ Erro ao baixar áudio no /play:',
              errPlay?.stderr || errPlay?.message || errPlay
            );
            await enviarSeguro(
              sock,
              chatId,
              {
                text: [
                  `😕 Não consegui baixar o áudio de *${video.title}* agora.`,
                  '💡 Certifique-se de que `yt-dlp-exec` foi instalado (`npm install`).',
                ].join('\n'),
              },
              { quoted: msg }
            );
          }
        } else if (cmd1 === '/create' && cmd2 === 'fig') {
          const midia = await baixarMidia(msg);
          if (!midia || midia.tipo === 'sticker') {
            await enviarSeguro(sock, chatId, { text: MSG_CREATE_FIG }, { quoted: msg });
            continue;
          }
          const webpBuffer = await criarFigurinha(midia.buffer, { animada: midia.animada });
          await enviarSeguro(sock, chatId, { sticker: webpBuffer }, { quoted: msg });
        } else if (cmd1 === '/create' && cmd2 === 'pack') {
          const nomePack =
            partes.slice(2).join(' ').trim() ||
            `pack_${senderId.replace(/\D/g, '').slice(-4) || 'user'}`;
          sessoesPack.set(chaveSessao, {
            nomePack,
            etapa: 'quantidade',
            quantidadeTotal: 0,
            enviadas: 0,
            itens: [],
          });
          await enviarSeguro(sock, chatId, { text: MSG_CREATE_PACK_QTD }, { quoted: msg });
        } else if (cmd1 === '/pack') {
          const nomePack = sanitizarNomeArquivo(partes[1]);
          if (!nomePack) {
            await enviarSeguro(sock, chatId, { text: '🎭 Use `/pack <tema>`.' }, { quoted: msg });
            continue;
          }
          const pastaPack = path.join(PACKS_DIR, nomePack);
          if (!fs.existsSync(pastaPack)) {
            await enviarSeguro(
              sock,
              chatId,
              { text: `❌ Pack *${nomePack}* não encontrado. Crie com \`/create pack\`.` },
              { quoted: msg }
            );
            continue;
          }
          const arquivos = fs
            .readdirSync(pastaPack)
            .filter((f) => f.endsWith('.webp'))
            .slice(0, 50);
          if (arquivos.length === 0) {
            await enviarSeguro(
              sock,
              chatId,
              { text: `📦 O pack *${nomePack}* está vazio.` },
              { quoted: msg }
            );
            continue;
          }
          for (const arq of arquivos) {
            const buf = fs.readFileSync(path.join(pastaPack, arq));
            await enviarSeguro(sock, chatId, { sticker: buf });
          }
        } else if (cmd1 === '/packs') {
          if (!resto) {
            await enviarSeguro(
              sock,
              chatId,
              {
                text: '🔎 Use `/packs <tema>` para buscar pacotes no Sticker.ly!\nExemplo: `/packs anime` ou `/packs meme`',
              },
              { quoted: msg }
            );
            continue;
          }

          await enviarSeguro(
            sock,
            chatId,
            { text: `🔎 Buscando pacotes de *"${resto}"* no Sticker.ly...` },
            { quoted: msg }
          );

          const resultados = await buscarPacksStickerLy(resto);

          if (resultados.length > 0) {
            const linhas = resultados.map((item, i) => {
              const detalhes = [
                item.autor ? `por ${item.autor}` : '',
                item.qtd ? `${item.qtd} figs` : '',
              ]
                .filter(Boolean)
                .join(' • ');

              return `${i + 1}. *${item.titulo}*${detalhes ? ` (${detalhes})` : ''}\n🔗 ${item.link}`;
            });

            await enviarSeguro(
              sock,
              chatId,
              {
                text: `🎭 *Pacotes encontrados para "${resto}":*\n\n${linhas.join('\n\n')}`,
              },
              { quoted: msg }
            );
          } else {
            const linkBusca = `https://sticker.ly/search?q=${encodeURIComponent(resto)}`;
            await enviarSeguro(
              sock,
              chatId,
              {
                text: `😕 Não consegui puxar os pacotes direto agora para *"${resto}"*.\n🔗 Pesquise aqui: ${linkBusca}`,
              },
              { quoted: msg }
            );
          }
        } else if (cmd1 === '/figsom') {
          const midiaVisual = await baixarMidia(msg);
          const audioInfo = await baixarAudioParaFigSom(msg);

          if (!midiaVisual || midiaVisual.tipo === 'video' || !audioInfo?.buffer) {
            await enviarSeguro(
              sock,
              chatId,
              {
                text: [
                  '🔊 *COMANDO /figsom*',
                  '',
                  '1. Envie uma *imagem* com a legenda `/figsom` *respondendo* a um *áudio* ou *vídeo*; ou',
                  '2. *Responda* a uma *imagem/figurinha* com `/figsom` em um *áudio/vídeo*.',
                ].join('\n'),
              },
              { quoted: msg }
            );
            continue;
          }

          const webpBuffer =
            midiaVisual.tipo === 'sticker'
              ? midiaVisual.buffer
              : await criarFigurinha(midiaVisual.buffer, { animada: false });

          let enviouSomEmbutido = false;
          if (audioInfo.buffer.length <= MAX_SOUND_BYTES) {
            try {
              await enviarSeguro(
                sock,
                chatId,
                {
                  sticker: webpBuffer,
                  sound: audioInfo.buffer,
                },
                { quoted: msg }
              );
              enviouSomEmbutido = true;
            } catch (_) {
              enviouSomEmbutido = false;
            }
          }

          if (!enviouSomEmbutido) {
            await enviarSeguro(sock, chatId, { sticker: webpBuffer }, { quoted: msg });
            await enviarSeguro(sock, chatId, {
              audio: audioInfo.buffer,
              mimetype: audioInfo.mimetype,
              ptt: false,
            });
          }
        }
      } catch (err) {
        console.error(`❌ Erro ao executar ${texto}:`, err?.message || err);
        try {
          await enviarSeguro(
            sock,
            chatId,
            { text: '😕 Deu um erro ao executar esse comando. Tenta de novo!' },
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
