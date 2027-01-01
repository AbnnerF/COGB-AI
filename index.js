require('dotenv').config();
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const pino = require('pino');
const yts = require('yt-search');
const qrcode = require('qrcode-terminal');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadContentFromMessage,
} = require('@whiskeysockets/baileys');

const {
  criarFigurinha,
  extrairAudio,
  verificarImagemQuadrada,
  normalizarModoEnquadramento,
} = require('./sticker');

const execFileAsync = promisify(execFile);

function garantirDiretorioSeguro(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  } catch (_) {
    const fallback = path.join('/tmp', path.basename(dir) || 'chaim_dir');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

const AUTH_DIR = garantirDiretorioSeguro(process.env.AUTH_DIR || '/tmp/auth_info');
const DATA_DIR = garantirDiretorioSeguro(process.env.DATA_DIR || '/tmp/chaim_data');
const ADMIN_FILE = path.join(DATA_DIR, 'criador_admin.json');
const GRUPOS_FILE = path.join(DATA_DIR, 'grupos_controle.json');
const GIPHY_API_KEY = process.env.GIPHY_API_KEY || '';
const PREFIXOS = ['/', '!', '.'];

// Limite de duração para o /play (em segundos). 600 = 10 minutos.
// Se ainda der crash no Deplexo, você pode baixar para 420 (7 min) ou 300 (5 min).
const MAX_PLAY_SECONDS = Number.parseInt(process.env.MAX_PLAY_SECONDS || '600', 10);
const MAX_PLAY_MINUTOS = Math.round(MAX_PLAY_SECONDS / 60);

console.log('📁 AUTH_DIR ativo:', AUTH_DIR);
console.log('📁 DATA_DIR ativo:', DATA_DIR);
console.log(`⏱️ Limite do /play: ${MAX_PLAY_MINUTOS} minutos (${MAX_PLAY_SECONDS}s)`);

// ======================================================
// SESSÕES INTERATIVAS (/create fig E /create pack)
// ======================================================
const sessoesFig = new Map();
const sessoesPack = new Map();

function chaveSessao(chatJid, remetenteJid) {
  return `${chatJid}::${remetenteJid}`;
}

function mensagemEscolhaEnquadramento(motivoTexto = '') {
  const cabecalho = motivoTexto ? `${motivoTexto}\n\n` : '';
  return (
    `${cabecalho}Como você quer esta figurinha?\n\n` +
    `1️⃣ Recortada\n` +
    `2️⃣ Original\n` +
    `3️⃣ Esticada\n\n` +
    `Responda com 1, 2 ou 3.\n\n` +
    `🛑 Para cancelar: /cancel Fig`
  );
}

// ======================================================
// PERSISTÊNCIA DE DADOS (CRIADOR E GRUPOS)
// ======================================================
function lerJsonSeguro(arquivo, padrao) {
  try {
    if (!fs.existsSync(arquivo)) return padrao;
    const raw = fs.readFileSync(arquivo, 'utf8');
    return JSON.parse(raw);
  } catch (_) {
    return padrao;
  }
}

function salvarJsonSeguro(arquivo, dados) {
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  fs.writeFileSync(arquivo, JSON.stringify(dados, null, 2), 'utf8');
}

function normalizarNumero(jid = '') {
  return String(jid).split('@')[0].split(':')[0].replace(/\D/g, '');
}

function obterEstadoAdmin() {
  return lerJsonSeguro(ADMIN_FILE, {
    criadorJid: null,
    criadorNumero: null,
    registradoEm: null,
  });
}

function registrarCriadorUnico(remitenteJid) {
  const atual = obterEstadoAdmin();
  if (atual.criadorJid || atual.criadorNumero) {
    return { registradoAgora: false, estado: atual };
  }
  const novoEstado = {
    criadorJid: remitenteJid,
    criadorNumero: normalizarNumero(remitenteJid),
    registradoEm: new Date().toISOString(),
  };
  salvarJsonSeguro(ADMIN_FILE, novoEstado);
  return { registradoAgora: true, estado: novoEstado };
}

function ehCriador(jid = '') {
  const estado = obterEstadoAdmin();
  if (!estado.criadorJid && !estado.criadorNumero) return false;
  const numEntrada = normalizarNumero(jid);
  return (
    jid === estado.criadorJid ||
    (Boolean(numEntrada) && numEntrada === estado.criadorNumero)
  );
}

function lerGruposControle() {
  return lerJsonSeguro(GRUPOS_FILE, {});
}

function salvarGruposControle(mapa) {
  salvarJsonSeguro(GRUPOS_FILE, mapa);
}

// ======================================================
// FILA POR CHAT E HELPERS DE MÍDIA / ARQUIVOS
// ======================================================
const filasPorChat = new Map();

async function enviarSeguro(sock, jid, conteudo, opcoes = {}) {
  const anterior = filasPorChat.get(jid) || Promise.resolve();
  const proxima = anterior
    .catch(() => {})
    .then(async () => {
      await new Promise((r) => setTimeout(r, 350));
      return sock.sendMessage(jid, conteudo, opcoes);
    });
  filasPorChat.set(jid, proxima);
  return proxima;
}

function criarTempPath(ext) {
  return path.join(
    os.tmpdir(),
    `chaim_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`
  );
}

function apagarTempSeguro(caminho) {
  if (!caminho) return;
  try {
    if (fs.existsSync(caminho)) fs.unlinkSync(caminho);
  } catch (_) {}
}

function limparArquivosPorPrefixo(baseTemp, arquivoExtra = null) {
  apagarTempSeguro(arquivoExtra);
  if (!baseTemp) return;
  try {
    const prefixo = path.basename(baseTemp);
    for (const arq of fs.readdirSync(os.tmpdir())) {
      if (arq.startsWith(prefixo)) {
        apagarTempSeguro(path.join(os.tmpdir(), arq));
      }
    }
  } catch (_) {}
}

function formatarDuracao(segundos) {
  if (!Number.isFinite(segundos) || segundos <= 0) return 'desconhecida';
  const total = Math.floor(segundos);
  const horas = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const segs = total % 60;
  if (horas > 0) {
    return `${horas}h ${String(mins).padStart(2, '0')}m ${String(segs).padStart(2, '0')}s`;
  }
  return `${mins}:${String(segs).padStart(2, '0')}`;
}

async function baixarBufferMidia(url, timeoutMs = 15000, maxBytes = 15 * 1024 * 1024) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
      },
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const arrayBuffer = await resp.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (!buffer.length || buffer.length > maxBytes) {
      throw new Error(`Tamanho de buffer inválido: ${buffer.length}`);
    }
    return buffer;
  } finally {
    clearTimeout(timer);
  }
}

async function normalizarGifParaMp4Buffer(bufferEntrada) {
  const arqEntrada = criarTempPath('.bin');
  const arqSaida = criarTempPath('.mp4');
  fs.writeFileSync(arqEntrada, bufferEntrada);

  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        arqEntrada,
        '-vf',
        'scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=15',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-profile:v',
        'baseline',
        '-level',
        '3.0',
        '-movflags',
        '+faststart',
        '-an',
        arqSaida,
      ],
      { timeout: 30000 }
    );

    const mp4Buf = fs.readFileSync(arqSaida);
    if (!mp4Buf.length) {
      throw new Error('MP4 convertido ficou vazio.');
    }
    return mp4Buf;
  } finally {
    apagarTempSeguro(arqEntrada);
    apagarTempSeguro(arqSaida);
  }
}

function extrairInfoMidia(msg, tipoEsperado) {
  const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
  const alvo = quoted || msg.message;
  if (!alvo) return null;

  if ((!tipoEsperado || tipoEsperado === 'image') && alvo.imageMessage) {
    return {
      tipo: 'image',
      mediaMsg: alvo.imageMessage,
      legenda: (alvo.imageMessage.caption || '').trim(),
    };
  }

  if ((!tipoEsperado || tipoEsperado === 'video') && alvo.videoMessage) {
    return {
      tipo: 'video',
      mediaMsg: alvo.videoMessage,
      legenda: (alvo.videoMessage.caption || '').trim(),
    };
  }

  if ((!tipoEsperado || tipoEsperado === 'audio') && alvo.audioMessage) {
    return {
      tipo: 'audio',
      mediaMsg: alvo.audioMessage,
      legenda: '',
    };
  }

  if ((!tipoEsperado || tipoEsperado === 'sticker') && alvo.stickerMessage) {
    return {
      tipo: 'sticker',
      mediaMsg: alvo.stickerMessage,
      legenda: '',
    };
  }

  return null;
}

async function baixarBufferDeInfoMidia(infoMidia) {
  if (!infoMidia?.mediaMsg || !infoMidia?.tipo) return null;
  const stream = await downloadContentFromMessage(infoMidia.mediaMsg, infoMidia.tipo);
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// ======================================================
// GIPHY (INTERAÇÕES COM MP4 NORMALIZADO + FALLBACK)
// ======================================================
const GIFS_PADRAO = {
  hug: [
    'https://media.giphy.com/media/od5H3PmEG5EVq/giphy.gif',
    'https://media.giphy.com/media/l2QDM9Jnim1YVILXa/giphy.gif',
  ],
  kiss: [
    'https://media.giphy.com/media/G3va31oEEnIkM/giphy.gif',
    'https://media.giphy.com/media/bGm9fPzwwTqSY/giphy.gif',
  ],
  punch: [
    'https://media.giphy.com/media/u9XIyAu4BeTp6/giphy.gif',
    'https://media.giphy.com/media/l1J3G5lf06vi58EIE/giphy.gif',
  ],
};

async function buscarUrlGifGiphy(termo, fallbackLista = []) {
  if (GIPHY_API_KEY) {
    try {
      const url = `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(
        GIPHY_API_KEY
      )}&q=${encodeURIComponent(termo)}&limit=10&rating=pg-13`;
      const resp = await fetch(url);
      if (resp.ok) {
        const data = await resp.json();
        const lista = (data.data || [])
          .map(
            (item) =>
              item?.images?.downsized_medium?.mp4 ||
              item?.images?.original?.mp4 ||
              item?.images?.downsized_medium?.url ||
              item?.images?.original?.url
          )
          .filter(Boolean);
        if (lista.length > 0) {
          return lista[Math.floor(Math.random() * lista.length)];
        }
      }
    } catch (err) {
      console.warn('⚠️ GIPHY falhou, usando fallback:', err.message);
    }
  }
  if (fallbackLista.length > 0) {
    return fallbackLista[Math.floor(Math.random() * fallbackLista.length)];
  }
  return null;
}

async function enviarGifInteracao(sock, chatJid, msg, termoGiphy, legenda, mencoes = [], fallbackLista = []) {
  const urlMidia = await buscarUrlGifGiphy(termoGiphy, fallbackLista);
  if (!urlMidia) {
    await enviarSeguro(sock, chatJid, { text: legenda, mentions: mencoes }, { quoted: msg });
    return;
  }

  let bufferBaixado = null;
  try {
    bufferBaixado = await baixarBufferMidia(urlMidia);
  } catch (err) {
    console.warn(`⚠️ Falha ao baixar GIF (${termoGiphy}):`, err.message);
  }

  if (bufferBaixado) {
    try {
      const mp4Buffer = await normalizarGifParaMp4Buffer(bufferBaixado);
      await enviarSeguro(
        sock,
        chatJid,
        {
          video: mp4Buffer,
          gifPlayback: true,
          mimetype: 'video/mp4',
          caption: legenda,
          mentions: mencoes,
        },
        { quoted: msg }
      );
      return;
    } catch (err) {
      console.warn(`⚠️ Falha ao converter/enviar MP4 de GIF (${termoGiphy}):`, err.message);
    }

    try {
      await enviarSeguro(
        sock,
        chatJid,
        {
          video: bufferBaixado,
          gifPlayback: true,
          mimetype: 'video/mp4',
          caption: legenda,
          mentions: mencoes,
        },
        { quoted: msg }
      );
      return;
    } catch (err) {
      console.warn(`⚠️ Falha ao enviar Buffer bruto de GIF (${termoGiphy}):`, err.message);
    }
  }

  try {
    await enviarSeguro(
      sock,
      chatJid,
      {
        video: { url: urlMidia },
        gifPlayback: true,
        caption: legenda,
        mentions: mencoes,
      },
      { quoted: msg }
    );
  } catch (err) {
    console.error(`❌ Erro ao enviar GIF (${termoGiphy}):`, err.message);
    await enviarSeguro(sock, chatJid, { text: legenda, mentions: mencoes }, { quoted: msg });
  }
}

// ======================================================
// /PLAY COM VERIFICAÇÃO DE DURAÇÃO + YT-DLP LEVE
// ======================================================
async function baixarAudioYoutube(consulta) {
  const busca = await yts(consulta);
  const video = busca?.videos?.[0];
  if (!video || !video.url) {
    throw new Error('Nenhum resultado encontrado no YouTube.');
  }

  // Verifica se o vídeo é maior que o limite antes de baixar/converter
  if (typeof video.seconds === 'number' && video.seconds > MAX_PLAY_SECONDS) {
    const erroDuracao = new Error('VIDEO_MUITO_LONGO');
    erroDuracao.code = 'VIDEO_MUITO_LONGO';
    erroDuracao.titulo = video.title;
    erroDuracao.duracao = video.timestamp || formatarDuracao(video.seconds);
    erroDuracao.segundos = video.seconds;
    throw erroDuracao;
  }

  const baseTemp = criarTempPath('');
  const arquivoSaidaMp3 = `${baseTemp}.mp3`;

  await execFileAsync(
    'yt-dlp',
    [
      '-x',
      '--audio-format',
      'mp3',
      '--audio-quality',
      '7',
      '--no-playlist',
      '--no-part',
      '--concurrent-fragments',
      '1',
      '--no-warnings',
      '--no-check-certificates',
      '-o',
      `${baseTemp}.%(ext)s`,
      video.url,
    ],
    { timeout: 120000 }
  );

  const candidato = fs.existsSync(arquivoSaidaMp3)
    ? arquivoSaidaMp3
    : fs
        .readdirSync(os.tmpdir())
        .map((f) => path.join(os.tmpdir(), f))
        .find((p) => p.startsWith(baseTemp) && fs.existsSync(p));

  if (!candidato) {
    throw new Error('Arquivo de áudio não foi gerado pelo yt-dlp.');
  }

  return {
    titulo: video.title,
    duracao: video.timestamp || '',
    url: video.url,
    caminhoAudio: candidato,
    baseTemp,
  };
}

// ======================================================
// STICKER.LY (/packs <tema>)
// ======================================================
async function buscarPacksStickerLy(tema) {
  const url = `https://api.sticker.ly/v4/stickerPack/search?keyword=${encodeURIComponent(tema)}`;
  const resp = await fetch(url, {
    headers: {
      'User-Agent': 'StickerlyAndroid/3.18.0',
      'X-Stickerly-Client-Id': 'android',
      Accept: 'application/json',
    },
  });

  if (!resp.ok) {
    throw new Error(`Sticker.ly respondeu com status ${resp.status}`);
  }

  const json = await resp.json();
  const packs =
    json?.result?.stickerPacks ||
    json?.stickerPacks ||
    json?.data?.stickerPacks ||
    [];

  return packs.slice(0, 5).map((p, idx) => ({
    indice: idx + 1,
    nome: p.name || p.title || 'Pack sem nome',
    autor: p.author || p.creator?.name || 'Desconhecido',
    total: p.stickers?.length || p.stickerCount || 0,
    link: p.shareUrl || p.url || (p.code ? `https://sticker.ly/s/${p.code}` : ''),
  }));
}

// ======================================================
// ADMINISTRAÇÃO DE GRUPOS E CRIADOR
// ======================================================
async function notificarAdminSobreGrupo(sock, groupMetadata) {
  const estado = obterEstadoAdmin();
  if (!estado.criadorJid && !estado.criadorNumero) return;

  const destinoAdmin = estado.criadorJid || `${estado.criadorNumero}@s.whatsapp.net`;
  const groupJid = groupMetadata.id;
  const codigoCurto = groupJid.split('@')[0].slice(-8);

  const grupos = lerGruposControle();
  grupos[codigoCurto] = {
    groupJid,
    assunto: groupMetadata.subject || 'Grupo sem nome',
    participantes: groupMetadata.participants?.length || 0,
    status: 'pendente',
    atualizadoEm: new Date().toISOString(),
  };
  salvarGruposControle(grupos);

  const textoAviso =
    `🤖 *CHAIM-BOT — NOVO GRUPO*\n\n` +
    `📌 *Nome:* ${grupos[codigoCurto].assunto}\n` +
    `👥 *Membros:* ${grupos[codigoCurto].participantes}\n` +
    `🆔 *ID:* \`${codigoCurto}\`\n\n` +
    `Responda no PV com:\n` +
    `• \`aceitar ${codigoCurto}\`\n` +
    `• \`rejeitar ${codigoCurto}\``;

  await enviarSeguro(sock, destinoAdmin, { text: textoAviso });
}

async function processarDecisaoGrupoAdmin(sock, textoLower, remetenteJid) {
  if (!ehCriador(remetenteJid)) return false;

  const match = textoLower.match(/^(aceitar|rejeitar)\s+([a-z0-9_-]+)$/i);
  if (!match) return false;

  const acao = match[1].toLowerCase();
  const idInformado = match[2].toLowerCase();
  const grupos = lerGruposControle();

  const chaveEncontrada = Object.keys(grupos).find(
    (k) => k.toLowerCase() === idInformado || grupos[k].groupJid.toLowerCase() === idInformado
  );

  if (!chaveEncontrada) {
    await enviarSeguro(sock, remetenteJid, {
      text: `⚠️ Não encontrei nenhum grupo pendente com o ID \`${idInformado}\`.`,
    });
    return true;
  }

  const infoGrupo = grupos[chaveEncontrada];

  if (acao === 'aceitar') {
    infoGrupo.status = 'aceito';
    infoGrupo.atualizadoEm = new Date().toISOString();
    salvarGruposControle(grupos);

    await enviarSeguro(sock, infoGrupo.groupJid, {
      text: '🤖 *CHAIM-BOT* ativado neste grupo!',
    });
    await enviarSeguro(sock, remetenteJid, {
      text: `✅ Grupo *${infoGrupo.assunto}* (\`${chaveEncontrada}\`) aceito.`,
    });
    return true;
  }

  infoGrupo.status = 'rejeitado';
  infoGrupo.atualizadoEm = new Date().toISOString();
  salvarGruposControle(grupos);

  await enviarSeguro(sock, infoGrupo.groupJid, {
    text: '🤖 O criador optou por não manter o *CHAIM-BOT* neste grupo. Saindo...',
  });
  try {
    await sock.groupLeave(infoGrupo.groupJid);
  } catch (err) {
    console.warn('⚠️ Falha ao sair do grupo:', err.message);
  }

  await enviarSeguro(sock, remetenteJid, {
    text: `🚫 Grupo *${infoGrupo.assunto}* (\`${chaveEncontrada}\`) rejeitado e removido.`,
  });
  return true;
}

// ======================================================
// FLUXO INTERATIVO: /create fig E /create pack
// ======================================================
async function processarMidiaParaSessaoFig(sock, chatJid, msg, sessao, infoMidia) {
  const bufferMidia = await baixarBufferDeInfoMidia(infoMidia);
  if (!bufferMidia || !bufferMidia.length) {
    throw new Error('Não foi possível baixar a mídia.');
  }

  const animada = infoMidia.tipo === 'video';
  const nomeDesc = (infoMidia.legenda || '').trim();
  const quadrada = animada ? false : await verificarImagemQuadrada(bufferMidia);

  if (animada || !quadrada) {
    sessao.etapa = 'aguardando_modo';
    sessao.bufferMidia = bufferMidia;
    sessao.animada = animada;
    sessao.nomeDesc = nomeDesc;

    const aviso = animada
      ? '🎬 Recebi seu vídeo! Ele será recortado no formato de figurinha.'
      : 'Essa imagem não é quadrada!';

    await enviarSeguro(
      sock,
      chatJid,
      { text: mensagemEscolhaEnquadramento(aviso) },
      { quoted: msg }
    );
    return;
  }

  const webpBuffer = await criarFigurinha(bufferMidia, { animada: false, modo: 'original' });
  sessoesFig.delete(sessao.chave);
  await enviarSeguro(sock, chatJid, { sticker: webpBuffer }, { quoted: msg });
  if (nomeDesc) {
    await enviarSeguro(sock, chatJid, { text: `📝 Nome anotado: *${nomeDesc}*` }, { quoted: msg });
  }
}

async function processarMidiaParaPack(sock, chatJid, msg, sessao, infoMidia) {
  const bufferMidia = await baixarBufferDeInfoMidia(infoMidia);
  if (!bufferMidia || !bufferMidia.length) {
    await enviarSeguro(
      sock,
      chatJid,
      { text: '⚠️ Não consegui ler essa mídia. Envie novamente.' },
      { quoted: msg }
    );
    return;
  }

  const item = {
    buffer: bufferMidia,
    animada: infoMidia.tipo === 'video',
    nome: (infoMidia.legenda || '').trim(),
  };

  sessao.itensPendentesModo.push(item);

  if (!sessao.perguntandoModoAtual) {
    sessao.perguntandoModoAtual = true;
    const prox = sessao.itensPendentesModo[0];
    const aviso = prox.animada
      ? `🎬 Item ${sessao.itensGerados.length + sessao.itensPendentesModo.length}/${sessao.quantidade}: vídeo detectado (será recortado para figurinha).`
      : `🖼️ Item ${sessao.itensGerados.length + sessao.itensPendentesModo.length}/${sessao.quantidade}: imagem recebida.`;

    await enviarSeguro(
      sock,
      chatJid,
      { text: mensagemEscolhaEnquadramento(aviso) },
      { quoted: msg }
    );
  }
}

async function finalizarPackSeCompleto(sock, chatJid, msg, sessao) {
  if (sessao.itensGerados.length < sessao.quantidade) {
    const atual = sessao.itensGerados.length;
    const total = sessao.quantidade;
    await enviarSeguro(
      sock,
      chatJid,
      {
        text:
          `✅ ${atual}/${total} mídia(s) recebida(s)!\n\n` +
          `Manda a próxima foto ou vídeo. 📸🎬\n\n` +
          `🛑 Para cancelar: /cancel pack`,
      },
      { quoted: msg }
    );
    return;
  }

  sessao.etapa = 'finalizando';
  await enviarSeguro(
    sock,
    chatJid,
    {
      text:
        `⏳ Tudo pronto! Aguarde um pouco que estou montando seu pack *${sessao.nomePack}* ` +
        `com ${sessao.quantidade} figurinha(s)...`,
    },
    { quoted: msg }
  );

  for (const fig of sessao.itensGerados) {
    await enviarSeguro(sock, chatJid, { sticker: fig.webpBuffer });
  }

  sessoesPack.delete(sessao.chave);
  await enviarSeguro(
    sock,
    chatJid,
    { text: `📦 Pack *${sessao.nomePack}* (${sessao.quantidade} figurinhas) enviado!` },
    { quoted: msg }
  );
}

async function tratarRespostaInterativa(sock, chatJid, remetenteJid, msg, texto) {
  const chave = chaveSessao(chatJid, remetenteJid);
  const textoLimpo = texto.trim();
  const textoLower = textoLimpo.toLowerCase();

  if (/^\/?cancel\s+fig$/i.test(textoLimpo)) {
    if (sessoesFig.has(chave)) {
      sessoesFig.delete(chave);
      await enviarSeguro(sock, chatJid, { text: '🛑 Criação de figurinha cancelada.' }, { quoted: msg });
      return true;
    }
  }

  if (/^\/?cancel\s+pack$/i.test(textoLimpo)) {
    if (sessoesPack.has(chave)) {
      const s = sessoesPack.get(chave);
      const recebidas = s.itensGerados.length + s.itensPendentesModo.length;
      sessoesPack.delete(chave);
      await enviarSeguro(
        sock,
        chatJid,
        { text: `🛑 Criação do pack cancelada (${recebidas}/${s.quantidade} mídia(s) recebida(s)).` },
        { quoted: msg }
      );
      return true;
    }
  }

  const sessaoFig = sessoesFig.get(chave);
  if (sessaoFig) {
    if (sessaoFig.etapa === 'aguardando_midia') {
      const infoMidia = extrairInfoMidia(msg);
      if (infoMidia && (infoMidia.tipo === 'image' || infoMidia.tipo === 'video')) {
        await processarMidiaParaSessaoFig(sock, chatJid, msg, sessaoFig, infoMidia);
        return true;
      }
      await enviarSeguro(
        sock,
        chatJid,
        { text: '📸 Mande 1 imagem ou vídeo curto, ou use `/cancel Fig` para cancelar.' },
        { quoted: msg }
      );
      return true;
    }

    if (sessaoFig.etapa === 'aguardando_modo') {
      if (['1', '2', '3'].includes(textoLower)) {
        const modo = normalizarModoEnquadramento(textoLower);
        const webpBuffer = await criarFigurinha(sessaoFig.bufferMidia, {
          animada: sessaoFig.animada,
          modo,
        });
        const nomeDesc = sessaoFig.nomeDesc;
        sessoesFig.delete(chave);
        await enviarSeguro(sock, chatJid, { sticker: webpBuffer }, { quoted: msg });
        if (nomeDesc) {
          await enviarSeguro(sock, chatJid, { text: `📝 Nome anotado: *${nomeDesc}*` }, { quoted: msg });
        }
        return true;
      }
      await enviarSeguro(
        sock,
        chatJid,
        { text: '⚠️ Responda apenas com *1*, *2* ou *3* (ou `/cancel Fig` para cancelar).' },
        { quoted: msg }
      );
      return true;
    }
  }

  const sessaoPack = sessoesPack.get(chave);
  if (sessaoPack) {
    if (sessaoPack.etapa === 'aguardando_quantidade') {
      const qtd = Number.parseInt(textoLimpo, 10);
      if (!Number.isInteger(qtd) || qtd < 1 || qtd > 50) {
        await enviarSeguro(
          sock,
          chatJid,
          { text: '⚠️ Digite um número válido de *1 a 50* (ou `/cancel pack` para cancelar).' },
          { quoted: msg }
        );
        return true;
      }
      sessaoPack.quantidade = qtd;
      sessaoPack.etapa = 'aguardando_nome';
      await enviarSeguro(
        sock,
        chatJid,
        {
          text:
            `✅ Beleza! Vou criar um pack com ${qtd} figurinha(s).\n\n` +
            `Agora escolha o nome do pack e envie somente o nome em uma mensagem. 📦\n\n` +
            `Exemplo: Meu Pack de Memes\n\n` +
            `🛑 Para cancelar: /cancel pack`,
        },
        { quoted: msg }
      );
      return true;
    }

    if (sessaoPack.etapa === 'aguardando_nome') {
      if (!textoLimpo || textoLimpo.startsWith('/')) {
        await enviarSeguro(
          sock,
          chatJid,
          { text: '⚠️ Envie apenas o nome do pack em texto (ou `/cancel pack` para cancelar).' },
          { quoted: msg }
        );
        return true;
      }
      sessaoPack.nomePack = textoLimpo.slice(0, 80);
      sessaoPack.etapa = 'coletando_midias';
      await enviarSeguro(
        sock,
        chatJid,
        {
          text:
            `📦 Nome definido: ${sessaoPack.nomePack}\n\n` +
            `Agora mande as ${sessaoPack.quantidade} fotos ou vídeos, um por vez. 📸🎬\n` +
            `O bot vai transformar todas em figurinhas e montar o pack com esse nome.\n\n` +
            `📊 Progresso: 0/${sessaoPack.quantidade}\n` +
            `🛑 Para cancelar: /cancel pack`,
        },
        { quoted: msg }
      );
      return true;
    }

    if (sessaoPack.etapa === 'coletando_midias') {
      if (sessaoPack.perguntandoModoAtual && sessaoPack.itensPendentesModo.length > 0) {
        if (!['1', '2', '3'].includes(textoLower)) {
          await enviarSeguro(
            sock,
            chatJid,
            { text: '⚠️ Responda com *1*, *2* ou *3* para esta figurinha (ou `/cancel pack`).' },
            { quoted: msg }
          );
          return true;
        }

        const atualItem = sessaoPack.itensPendentesModo.shift();
        const modo = normalizarModoEnquadramento(textoLower);
        const webpBuffer = await criarFigurinha(atualItem.buffer, {
          animada: atualItem.animada,
          modo,
        });

        sessaoPack.itensGerados.push({
          webpBuffer,
          nome: atualItem.nome,
        });

        if (sessaoPack.itensPendentesModo.length > 0) {
          const prox = sessaoPack.itensPendentesModo[0];
          const aviso = prox.animada
            ? `🎬 Próximo item (${sessaoPack.itensGerados.length + 1}/${sessaoPack.quantidade}): vídeo.`
            : `🖼️ Próximo item (${sessaoPack.itensGerados.length + 1}/${sessaoPack.quantidade}): imagem.`;
          await enviarSeguro(
            sock,
            chatJid,
            { text: mensagemEscolhaEnquadramento(aviso) },
            { quoted: msg }
          );
          return true;
        }

        sessaoPack.perguntandoModoAtual = false;
        await finalizarPackSeCompleto(sock, chatJid, msg, sessaoPack);
        return true;
      }

      const infoMidia = extrairInfoMidia(msg);
      if (infoMidia && (infoMidia.tipo === 'image' || infoMidia.tipo === 'video')) {
        await processarMidiaParaPack(sock, chatJid, msg, sessaoPack, infoMidia);
        return true;
      }

      await enviarSeguro(
        sock,
        chatJid,
        {
          text:
            `📸 Mande fotos ou vídeos para o pack (${sessaoPack.itensGerados.length}/${sessaoPack.quantidade}) ` +
            `ou use \`/cancel pack\` para cancelar.`,
        },
        { quoted: msg }
      );
      return true;
    }
  }

  return false;
}

// ======================================================
// COMANDOS DO BOT
// ======================================================
function extrairAlvoMencionado(msg) {
  const ctx = msg.message?.extendedTextMessage?.contextInfo;
  const mencionados = ctx?.mentionedJid || [];
  if (mencionados.length > 0) {
    return { alvoJid: mencionados[0], mencoes: mencionados };
  }
  if (ctx?.participant) {
    return { alvoJid: ctx.participant, mencoes: [ctx.participant] };
  }
  return { alvoJid: null, mencoes: [] };
}

function formatarArroba(jid) {
  return jid ? `@${normalizarNumero(jid)}` : 'alguém';
}

async function tratarMensagem(sock, msg) {
  if (!msg.message || msg.key.fromMe) return;

  const chatJid = msg.key.remoteJid;
  const ehGrupo = chatJid.endsWith('@g.us');
  const remitenteJid = ehGrupo ? msg.key.participant : chatJid;

  const textoBruto =
    msg.message.conversation ||
    msg.message.extendedTextMessage?.text ||
    msg.message.imageMessage?.caption ||
    msg.message.videoMessage?.caption ||
    '';

  const texto = textoBruto.trim();
  const infoMidiaDireta = extrairInfoMidia(msg);

  if (!texto && !infoMidiaDireta) return;

  if (texto) {
    const textoSemBarra = texto.replace(/^[\/!.]+/, '').trim();
    if (/^chaim-bot-admin01$/i.test(textoSemBarra)) {
      const resultado = registrarCriadorUnico(remitenteJid);
      if (resultado.registradoAgora) {
        await enviarSeguro(
          sock,
          chatJid,
          {
            text:
              `👑 *Criador registrado com sucesso!*\n` +
              `Número fixado: \`${resultado.estado.criadorNumero}\`\n` +
              `Este comando de uso único foi bloqueado permanentemente.`,
          },
          { quoted: msg }
        );
      } else {
        await enviarSeguro(
          sock,
          chatJid,
          {
            text: '🔒 O comando `chaim-bot-admin01` já foi utilizado e está bloqueado.',
          },
          { quoted: msg }
        );
      }
      return;
    }

    if (!ehGrupo) {
      const tratadoAdmin = await processarDecisaoGrupoAdmin(sock, texto.toLowerCase(), remitenteJid);
      if (tratadoAdmin) return;
    }
  }

  const prefixoUsado = texto ? PREFIXOS.find((p) => texto.startsWith(p)) : null;

  if (!prefixoUsado) {
    const respondeuInterativo = await tratarRespostaInterativa(
      sock,
      chatJid,
      remitenteJid,
      msg,
      texto || ''
    );
    if (respondeuInterativo) return;
    return;
  }

  const corpo = texto.slice(prefixoUsado.length).trim();
  const partes = corpo.split(/\s+/);
  const comando = (partes[0] || '').toLowerCase();
  const argumentos = corpo.slice(partes[0].length).trim();

  if (comando === 'cancel') {
    await tratarRespostaInterativa(sock, chatJid, remitenteJid, msg, `/${corpo}`);
    return;
  }

  console.log(`📩 Comando "${comando} ${argumentos}".trim() recebido de ${remitenteJid}`);

  switch (comando) {
    case 'menu':
    case 'ajuda':
      await enviarSeguro(
        sock,
        chatJid,
        {
          text:
            `🤖 *CHAIM-BOT — MENU*\n\n` +
            `• \`/menu\` — Exibe este menu\n` +
            `• \`/play <música>\` — Baixa áudio do YouTube (máx. ${MAX_PLAY_MINUTOS} min)\n` +
            `• \`/hug @usuario\` — Abraço com GIF\n` +
            `• \`/kiss @usuario\` — Beijo com GIF\n` +
            `• \`/punch @usuario\` — Soco com GIF\n` +
            `• \`/create fig\` — Cria 1 figurinha (antes ou junto da mídia)\n` +
            `• \`/create pack\` — Cria pack de 1 a 50 figurinhas\n` +
            `• \`/cancel Fig\` ou \`/cancel pack\` — Cancela o fluxo ativo\n` +
            `• \`/packs <tema>\` — Busca packs no Sticker.ly\n` +
            `• \`/figsom\` — Envia figurinha e extrai o áudio`,
        },
        { quoted: msg }
      );
      break;

    case 'play': {
      if (!argumentos) {
        await enviarSeguro(
          sock,
          chatJid,
          { text: '🎵 Digite o nome da música. Exemplo: `/play rap do salsicha`' },
          { quoted: msg }
        );
        return;
      }

      let resultado = null;
      try {
        resultado = await baixarAudioYoutube(argumentos);
        await enviarSeguro(
          sock,
          chatJid,
          {
            audio: { url: resultado.caminhoAudio },
            mimetype: 'audio/mpeg',
            ptt: false,
          },
          { quoted: msg }
        );
      } catch (errPlay) {
        if (errPlay?.code === 'VIDEO_MUITO_LONGO') {
          await enviarSeguro(
            sock,
            chatJid,
            {
              text:
                `⏱️ *Vídeo muito longo!*\n\n` +
                `🎬 *Título:* ${errPlay.titulo}\n` +
                `⌛ *Duração:* ${errPlay.duracao}\n` +
                `⚠️ *Limite do bot:* até *${MAX_PLAY_MINUTOS} minutos*\n\n` +
                `Esse vídeo tem mais do que eu consigo aguentar para converter em áudio sem cair o servidor.\n` +
                `Mande o nome de um vídeo menor para eu transformar em áudio para você!`,
            },
            { quoted: msg }
          );
          return;
        }

        console.error('❌ Erro ao baixar áudio no /play:', errPlay?.stderr || errPlay?.message || errPlay);
        await enviarSeguro(
          sock,
          chatJid,
          {
            text:
              `❌ Não consegui baixar o áudio de *${argumentos}* agora.\n` +
              `💡 Detalhe técnico: ${errPlay?.message || 'falha no downloader'}.`,
          },
          { quoted: msg }
        );
      } finally {
        if (resultado) {
          limparArquivosPorPrefixo(resultado.baseTemp, resultado.caminhoAudio);
        }
      }
      break;
    }

    case 'hug': {
      const { alvoJid, mencoes } = extrairAlvoMencionado(msg);
      const listaMencoes = [remitenteJid, ...mencoes].filter(Boolean);
      const legenda = alvoJid
        ? `🤗 ${formatarArroba(remitenteJid)} deu um abraço em ${formatarArroba(alvoJid)}!`
        : `🤗 ${formatarArroba(remitenteJid)} mandou um abraço!`;
      await enviarGifInteracao(sock, chatJid, msg, 'anime hug', legenda, listaMencoes, GIFS_PADRAO.hug);
      break;
    }

    case 'kiss': {
      const { alvoJid, mencoes } = extrairAlvoMencionado(msg);
      const listaMencoes = [remitenteJid, ...mencoes].filter(Boolean);
      const legenda = alvoJid
        ? `😘 ${formatarArroba(remitenteJid)} deu um beijo em ${formatarArroba(alvoJid)}!`
        : `😘 ${formatarArroba(remitenteJid)} mandou um beijo!`;
      await enviarGifInteracao(sock, chatJid, msg, 'anime kiss', legenda, listaMencoes, GIFS_PADRAO.kiss);
      break;
    }

    case 'punch': {
      const { alvoJid, mencoes } = extrairAlvoMencionado(msg);
      const listaMencoes = [remitenteJid, ...mencoes].filter(Boolean);
      const legenda = alvoJid
        ? `🥊 ${formatarArroba(remitenteJid)} deu um soco em ${formatarArroba(alvoJid)}!`
        : `🥊 ${formatarArroba(remitenteJid)} deu um soco no ar!`;
      await enviarGifInteracao(sock, chatJid, msg, 'anime punch', legenda, listaMencoes, GIFS_PADRAO.punch);
      break;
    }

    case 'create': {
      const sub = argumentos.toLowerCase();

      if (sub === 'pack') {
        const chave = chaveSessao(chatJid, remitenteJid);
        sessoesFig.delete(chave);
        sessoesPack.set(chave, {
          chave,
          etapa: 'aguardando_quantidade',
          quantidade: 0,
          nomePack: '',
          itensPendentesModo: [],
          perguntandoModoAtual: false,
          itensGerados: [],
        });

        await enviarSeguro(
          sock,
          chatJid,
          {
            text:
              `📦 Criar Pack de Figurinhas\n\n` +
              `Quantas figurinhas você quer no pack?\n` +
              `Digite um número de 1 a 50.\n\n` +
              `Para cancelar: /cancel pack`,
          },
          { quoted: msg }
        );
        return;
      }

      if (sub === 'fig' || sub === 'f') {
        const chave = chaveSessao(chatJid, remitenteJid);
        sessoesPack.delete(chave);

        const sessao = {
          chave,
          etapa: 'aguardando_midia',
          bufferMidia: null,
          animada: false,
          nomeDesc: '',
        };
        sessoesFig.set(chave, sessao);

        if (infoMidiaDireta && (infoMidiaDireta.tipo === 'image' || infoMidiaDireta.tipo === 'video')) {
          await processarMidiaParaSessaoFig(sock, chatJid, msg, sessao, infoMidiaDireta);
          return;
        }

        await enviarSeguro(
          sock,
          chatJid,
          {
            text:
              `🖼️ Mande *1 imagem ou vídeo curto* de boas!\n` +
              `💡 Se quiser um nome/descrição na figurinha, escreva o nome no *título/legenda* da foto ou vídeo.\n` +
              `🎬 Se mandar vídeo, ele será recortado certinho no formato de figurinha.\n\n` +
              `🛑 Para cancelar: /cancel Fig`,
          },
          { quoted: msg }
        );
        return;
      }

      await enviarSeguro(
        sock,
        chatJid,
        {
          text:
            `🖼️ Use \`/create fig\` para criar 1 figurinha ou \`/create pack\` para montar um pack de 1 a 50 figurinhas.`,
        },
        { quoted: msg }
      );
      break;
    }

    case 'packs': {
      if (!argumentos) {
        await enviarSeguro(
          sock,
          chatJid,
          { text: '📦 Informe um tema. Exemplo: `/packs memes`' },
          { quoted: msg }
        );
        return;
      }

      try {
        const packs = await buscarPacksStickerLy(argumentos);
        if (!packs.length) {
          await enviarSeguro(
            sock,
            chatJid,
            { text: `🔍 Nenhum pack encontrado para *${argumentos}* no Sticker.ly.` },
            { quoted: msg }
          );
          return;
        }

        const linhas = packs.map(
          (p) =>
            `${p.indice}. *${p.nome}* — autor: ${p.autor} (${p.total} fig.)` +
            (p.link ? `\n   🔗 ${p.link}` : '')
        );

        await enviarSeguro(
          sock,
          chatJid,
          { text: `📦 *Packs encontrados para "${argumentos}":*\n\n${linhas.join('\n\n')}` },
          { quoted: msg }
        );
      } catch (errPacks) {
        console.error('❌ Erro no /packs:', errPacks.message);
        await enviarSeguro(
          sock,
          chatJid,
          { text: '❌ Não consegui consultar o Sticker.ly no momento.' },
          { quoted: msg }
        );
      }
      break;
    }

    case 'figsom': {
      const infoVideo = extrairInfoMidia(msg, 'video');
      if (!infoVideo) {
        await enviarSeguro(
          sock,
          chatJid,
          { text: '🎵 Responda ou envie um vídeo curto com áudio para usar `/figsom`.' },
          { quoted: msg }
        );
        return;
      }

      try {
        const bufferVideo = await baixarBufferDeInfoMidia(infoVideo);
        const [webpBuffer, mp3Buffer] = await Promise.all([
          criarFigurinha(bufferVideo, { animada: true, modo: 'original' }),
          extrairAudio(bufferVideo),
        ]);

        await enviarSeguro(sock, chatJid, { sticker: webpBuffer }, { quoted: msg });
        await enviarSeguro(
          sock,
          chatJid,
          { audio: mp3Buffer, mimetype: 'audio/mpeg', ptt: false },
          { quoted: msg }
        );
      } catch (errFigSom) {
        console.error('❌ Erro no /figsom:', errFigSom.message);
        await enviarSeguro(
          sock,
          chatJid,
          { text: '❌ Não consegui gerar a figurinha e o áudio desse vídeo.' },
          { quoted: msg }
        );
      }
      break;
    }

    default:
      break;
  }
}

// ======================================================
// CONEXÃO BAILEYS (SEM REGERAR QR EM SESSÃO JÁ REGISTRADA)
// ======================================================
let reconectando = false;
let timerReconexao = null;
let jaExibiuQrNestaExecucao = false;

async function iniciarBot() {
  if (timerReconexao) {
    clearTimeout(timerReconexao);
    timerReconexao = null;
  }

  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();
  const sessaoJaRegistrada = Boolean(state?.creds?.registered);

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: ['CHAIM-BOT', 'Desktop', '2.0.0'],
    markOnlineOnConnect: false,
    syncFullHistory: false,
    recentMessageCache: {
      maxMessages: 50,
    },
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      if (sessaoJaRegistrada || reconectando) {
        console.warn(
          '⚠️ QR recebido com sessão já registrada ou em reconexão; ignorando reemissão automática de QR.'
        );
      } else if (!jaExibiuQrNestaExecucao) {
        jaExibiuQrNestaExecucao = true;
        const linkQr = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(qr)}`;
        console.log('📱 Escaneie o QR Code no link abaixo ou no WhatsApp:');
        console.log('🔗 Link do QR Code:', linkQr);
        qrcode.generate(qr, { small: true });
      }
    }

    if (connection === 'open') {
      reconectando = false;
      jaExibiuQrNestaExecucao = false;
      if (timerReconexao) {
        clearTimeout(timerReconexao);
        timerReconexao = null;
      }
      console.log('✅ CHAIM-BOT conectado ao WhatsApp com sucesso!');
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const motivo = DisconnectReason[statusCode] || statusCode || 'desconhecido';
      const deslogado = statusCode === DisconnectReason.loggedOut;

      console.warn(`🔌 Conexão encerrada (${motivo}). Deslogado: ${deslogado}`);

      if (deslogado) {
        reconectando = false;
        jaExibiuQrNestaExecucao = false;
        console.log('⚠️ Sessão encerrada. Limpe o diretório de sessão se precisar parear um novo QR Code.');
        return;
      }

      if (!reconectando) {
        reconectando = true;
        timerReconexao = setTimeout(() => {
          reconectando = false;
          timerReconexao = null;
          iniciarBot().catch((err) => console.error('❌ Falha ao reconectar:', err.message));
        }, 12000);
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      try {
        await tratarMensagem(sock, msg);
      } catch (err) {
        console.error('❌ Erro ao processar mensagem:', err.message);
      }
    }
  });

  sock.ev.on('groups.upsert', async (grupos) => {
    for (const grupo of grupos) {
      try {
        await notificarAdminSobreGrupo(sock, grupo);
      } catch (err) {
        console.error('❌ Erro ao notificar admin em groups.upsert:', err.message);
      }
    }
  });

  sock.ev.on('group-participants.update', async (evento) => {
    if (evento.action !== 'add') return;
    const meId = normalizarNumero(sock.user?.id || '');
    const botEntrou = (evento.participants || []).some(
      (p) => normalizarNumero(p) === meId
    );
    if (!botEntrou) return;

    try {
      const metadata = await sock.groupMetadata(evento.id);
      await notificarAdminSobreGrupo(sock, metadata);
    } catch (err) {
      console.error('❌ Erro ao obter metadados do novo grupo:', err.message);
    }
  });
}

process.on('uncaughtException', (err) => {
  console.error('❌ uncaughtException:', err?.stack || err);
});

process.on('unhandledRejection', (motivo) => {
  console.error('❌ unhandledRejection:', motivo?.stack || motivo);
});

iniciarBot().catch((err) => {
  console.error('❌ Erro fatal ao iniciar o CHAIM-BOT:', err?.stack || err);
  process.exit(1);
});
