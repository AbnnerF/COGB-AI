require('dotenv').config();

const fs = require('fs');
const path = require('path');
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

// Usa /tmp por padrão para evitar ENOSPC nos volumes persistentes cheios
const AUTH_DIR = process.env.AUTH_DIR
  ? path.resolve(process.env.AUTH_DIR)
  : '/tmp/cogb-ai-auth-v3';

const PACKS_DIR = '/tmp/chaim-packs';

// Força modo QR Code ignorando qualquer sobra de BOT_NUMBER no ambiente
const BOT_NUMBER = '';

const sessoesPack = new Map();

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

const TEXTO_MENU = `╭━━━━━━━━━━━━━━━━━━━━━━━━━━╮
┃       🤖 *CHAIM-BOT*       ┃
┃       ✨ *MENU PRINCIPAL*  ┃
╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯

👋 Olá! Seja bem-vindo ao menu do *CHAIM-BOT*!

🤖 Aqui você encontra jogos, inteligência artificial, figurinhas, música e muito mais!

━━━━━━━━━━━━━━━━━━━━━━━━━━
🎮 *01 — DIVERSÃO & INTERAÇÕES*
━━━━━━━━━━━━━━━━━━━━━━━━━━

🎯 \`/forca\`
└ Jogo da Forca.

🧠 \`/quiz\`
└ Crie e participe de quizzes.

⚔️ \`/duelo @pessoa\`
└ Desafie alguém para um duelo.

🏆 \`/tops\`
└ Veja os rankings.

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
🃏 *02 — SISTEMA UNO*
━━━━━━━━━━━━━━━━━━━━━━━━━━

🃏 \`/uno\`
└ Acesse o sistema UNO.

👥 \`/party uno @pessoas\`
└ Convide participantes para uma partida.

💡 Os comandos para jogar aparecem dentro do sistema!

━━━━━━━━━━━━━━━━━━━━━━━━━━
🎵 *03 — MÚSICA & ÁUDIO*
━━━━━━━━━━━━━━━━━━━━━━━━━━

🎶 \`/play <música>\`
└ Procure músicas.

🎧 \`/audio\`
└ Extraia áudio de vídeos ou links compatíveis.

📞 \`/music call\`
└ Sistema de música em chamada.

━━━━━━━━━━━━━━━━━━━━━━━━━━
🎨 *04 — FIGURINHAS & PACKS*
━━━━━━━━━━━━━━━━━━━━━━━━━━

🖼️ \`/create fig\`
└ Crie uma figurinha.

📦 \`/create pack\`
└ Monte seu próprio pacote de figurinhas.

🎭 \`/pack <tema>\`
└ Receba figurinhas de um tema.

🔎 \`/packs <tema>\`
└ Pesquise pacotes de figurinhas.

🔄 \`/convert\`
└ Converta figurinhas e mídias.

━━━━━━━━━━━━━━━━━━━━━━━━━━
🤖 *05 — INTELIGÊNCIA ARTIFICIAL*
━━━━━━━━━━━━━━━━━━━━━━━━━━

💬 \`/bot\`
└ Interaja com o participante virtual.

🧠 \`/ia <texto>\`
└ Converse com a inteligência artificial.

❓ \`/ask <texto>\`
└ Faça perguntas.

🔥 \`/roast @pessoa\`
└ Faça uma zoeira com alguém.

📖 \`/story <tema>\`
└ Crie histórias.

🌎 \`/translate <texto>\`
└ Traduza textos.

📝 \`/resumo <texto>\`
└ Resuma conteúdos.

🎨 \`/imagine <descrição>\`
└ Gere imagens com IA.

⭐ \`/rate @pessoa\`
└ Avalie alguém.

━━━━━━━━━━━━━━━━━━━━━━━━━━
🐾 *06 — SISTEMA POKÉMON*
━━━━━━━━━━━━━━━━━━━━━━━━━━

<badge> BETA 0.1 </badge>

🐾 \`/pokemon\`
└ Acesse o sistema Pokémon.

🎒 \`/choose 1/2/3\`
└ Escolha seu Pokémon inicial.

👥 \`/pokemons\`
└ Veja sua equipe.

🗺️ \`/mapa\`
└ Confira sua localização.

🚶 \`/viajar\`
└ Explore o mundo.

🎯 \`/capturar\`
└ Tente capturar Pokémon.

🛒 \`/shop\`
└ Acesse a loja.

💰 \`/buy <número>\`
└ Compre itens.

📚 \`/help p\`
└ Ajuda do sistema Pokémon.

━━━━━━━━━━━━━━━━━━━━━━━━━━
🚀 *07 — AMONG US*
━━━━━━━━━━━━━━━━━━━━━━━━━━

🚀 \`/amongus\`
└ Acesse o sistema Among Us.

👥 \`/party amongus @pessoas\`
└ Convide participantes para uma partida.

💡 Os comandos de tarefas, reuniões e votação aparecem dentro do sistema!

━━━━━━━━━━━━━━━━━━━━━━━━━━
⚔️ *08 — SISTEMA RPG*
━━━━━━━━━━━━━━━━━━━━━━━━━━

⚔️ \`/rpg\`
└ Acesse o sistema RPG.

📈 \`/levels\`
└ Consulte seus níveis e experiência.

👹 \`/inimigos\`
└ Conheça os inimigos.

📖 \`/historia\`
└ Acesse o modo história.

🎒 \`/inventario\`
└ Confira seu inventário.

⚔️ \`/battle @pessoa\`
└ Batalhas PvP de até 4 contra 4.

👥 \`/party history\`
└ Defina os participantes da história.

━━━━━━━━━━━━━━━━━━━━━━━━━━
📞 *09 — OUTROS & SISTEMA*
━━━━━━━━━━━━━━━━━━━━━━━━━━

📞 \`/call\`
└ Chamada experimental.

🆕 \`/updates\`
└ Confira as novidades do bot.

📝 \`/feedback <texto>\`
└ Informe erros ou envie sugestões.

🟢 \`/ligado\`
└ Confira o status do bot.

━━━━━━━━━━━━━━━━━━━━━━━━━━
🧠 *CORREÇÃO AUTOMÁTICA*
━━━━━━━━━━━━━━━━━━━━━━━━━━

🤖 Digitou um comando errado?

O Chaim-Bot tenta reconhecer pequenos erros de digitação!

❌ \`/creat fig\`
✅ \`/create fig\`

❌ \`/paly\`
✅ \`/play\`

━━━━━━━━━━━━━━━━━━━━━━━━━━

💡 *PRECISA DE AJUDA?*

Utilize os comandos principais de cada sistema para começar.

💙 Obrigado por utilizar o *CHAIM-BOT!*

╭━━━━━━━━━━━━━━━━━━━━━━━━━━╮
┃       🤖 *CHAIM-BOT*       ┃
┃   🎮 Diversão • IA • Jogos ┃
┃       ✨ *BOM USO!*        ┃
╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯`;

const MSG_AUDIO = `━━━━━━━━━━━━━━━━━━━━
🎧 COMANDO /audio
━━━━━━━━━━━━━━━━━━━━
🎵 Conversor de áudio do CHAIM-BOT!
Envie um vídeo ou um link compatível para que eu possa extrair o áudio para você!
📌 Como utilizar:
1. Digite /audio.
2. Envie o vídeo ou link.
3. Aguarde a conversão!
🤖 Deixe o trabalho comigo! 🎶`;

const MSG_MUSIC = `━━━━━━━━━━━━━━━━━━━━
📞 *COMANDO /music*
━━━━━━━━━━━━━━━━━━━━

🎶 *MÚSICA EM CHAMADA!*

Quer ouvir música durante uma chamada?

Utilize:

\`/music call\`

🎧 Prepare-se para curtir música com seus amigos!

⚠️ A disponibilidade depende do funcionamento do sistema de chamadas.`;

const MSG_CREATE_FIG = `━━━━━━━━━━━━━━━━━━━━
🖼️ COMANDO /create fig
━━━━━━━━━━━━━━━━━━━━
🎨 CRIADOR DE FIGURINHAS!
Vamos transformar sua imagem ou vídeo em uma figurinha!
📌 Como utilizar:
1. Digite /create fig.
2. Envie a imagem ou vídeo.
3. Escolha o formato, caso seja solicitado.
4. Aguarde a criação!
🤖 E pronto! Sua figurinha estará preparada para ser compartilhada!
💙 Divirta-se!`;

const MSG_CREATE_PACK_QTD = `🎨 *CRIADOR DE FIGURINHAS*

🤖 Crie seu próprio pacote de figurinhas personalizadas com o CHAIM-BOT!

📦 Quantas figurinhas deseja adicionar ao pacote?

🔢 Escolha um número de *1 a 50*.`;

const MSG_CREATE_PACK_IMAGENS = `📸 *ENVIE SUAS IMAGENS!*

Agora envie suas imagens, uma por vez, até completar a quantidade escolhida!

🤖 Vou transformar cada uma em figurinha!

❌ \`/cancel pack\` para cancelar.`;

const MSG_PLAY_VAZIO = `━━━━━━━━━━━━━━━━━━━━
🎵 *COMANDO /play*
━━━━━━━━━━━━━━━━━━━━

🎶 *REPRODUÇÃO DE MÚSICAS!*

Qual música você deseja ouvir?

📌 *Como utilizar:*

Digite o comando acompanhado do nome da música:

\`/play nome da música\`

🔎 Vou procurar a música solicitada e tentar disponibilizá-la para você!

1. 🎧 Boa diversão!`;

const MSG_LIGADO_ADMIN = `🟢 CHAIM-BOT ATIVADO!
O sistema foi ativado neste grupo por um administrador. Estou pronto para funcionar novamente! 🤖`;

const MSG_LIGADO_MEMBRO = `🚫 ACESSO NEGADO!
Apenas a Administração do Chaim Bot podera mexer com o /ligado.`;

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

async function iniciarBot() {
  let pastaAuthAtiva = AUTH_DIR;
  try {
    fs.mkdirSync(pastaAuthAtiva, { recursive: true });
  } catch (err) {
    console.error('⚠️ Falha ao criar AUTH_DIR, usando /tmp:', err?.message || err);
    pastaAuthAtiva = '/tmp/cogb-ai-auth-fallback';
    fs.mkdirSync(pastaAuthAtiva, { recursive: true });
  }

  try {
    fs.mkdirSync(PACKS_DIR, { recursive: true });
  } catch (_) {}

  limparArquivosTmpESessaoAntiga(pastaAuthAtiva);

  console.log('📁 Pasta de autenticação ativa:', pastaAuthAtiva);
  if (BOT_NUMBER) {
    console.log('📱 Número configurado para pareamento:', BOT_NUMBER);
  } else {
    console.log('📷 Modo QR Code ativado (BOT_NUMBER vazio/removido).');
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

  let solicitouCodigo = false;
  let socketAtivo = true;

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (!socketAtivo) return;

    if (
      (connection === 'connecting' || Boolean(qr)) &&
      !state.creds.registered &&
      BOT_NUMBER &&
      !solicitouCodigo
    ) {
      solicitouCodigo = true;
      setTimeout(async () => {
        if (!socketAtivo || state.creds.registered) return;
        try {
          const codigo = await sock.requestPairingCode(BOT_NUMBER);
          console.log('====================================');
          console.log('CODIGO DE PAREAMENTO:', codigo);
          console.log('====================================');
        } catch (err) {
          console.error('Erro ao pedir código de pareamento:', err?.message || err);
        }
      }, 3000);
    }

    if (qr && !BOT_NUMBER) {
      console.log('====================================');
      console.log('🔗 LINK DO QR CODE (abra no navegador):');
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
        console.log('🧹 Limpando sessão expirada/inválida para gerar pareamento limpo...');
        resetarPastaAuth(pastaAuthAtiva);
      }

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

      const senderId = msg.key.participant || chatId;
      const chaveSessao = `${chatId}:${senderId}`;

      const textoOriginal = extrairTexto(msg.message);
      const texto = normalizarComando(textoOriginal);
      const partes = texto.split(/\s+/);
      const cmd1 = (partes[0] || '').toLowerCase();
      const cmd2 = (partes[1] || '').toLowerCase();
      const resto = partes.slice(1).join(' ').trim();

      if (cmd1 === '/cancel' && cmd2 === 'pack') {
        if (sessoesPack.has(chaveSessao)) {
          sessoesPack.delete(chaveSessao);
          await sock.sendMessage(chatId, { text: '❌ Criação de pack cancelada.' }, { quoted: msg });
        } else {
          await sock.sendMessage(
            chatId,
            { text: 'ℹ️ Você não tem nenhuma criação de pack ativa no momento.' },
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
            await sock.sendMessage(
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

          await sock.sendMessage(chatId, { text: MSG_CREATE_PACK_IMAGENS }, { quoted: msg });
          continue;
        }

        if (sessao.etapa === 'enviando') {
          const midia = await baixarMidia(msg);
          if (!midia || midia.tipo === 'video') {
            await sock.sendMessage(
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
              await sock.sendMessage(chatId, { text: 'Carregando pacote...' }, { quoted: msg });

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

                await sock.sendMessage(chatId, { sticker: item.buffer });
                await sock.sendMessage(chatId, { text: `🏷️ *${item.nome}*` });
              }

              await sock.sendMessage(chatId, {
                text: `✅ Pacote *${sessao.nomePack}* enviado com *${sessao.itens.length}* figurinha(s)!`,
              });
            } else {
              sessoesPack.set(chaveSessao, sessao);
              await sock.sendMessage(
                chatId,
                {
                  text: `✅ Figurinha *${sessao.enviadas}/${sessao.quantidadeTotal}* recebida! Envie a próxima imagem.`,
                },
                { quoted: msg }
              );
            }
          } catch (err) {
            console.error('❌ Erro ao adicionar figurinha no pack:', err?.message || err);
            await sock.sendMessage(
              chatId,
              { text: '😕 Não consegui processar essa imagem. Tenta enviar outra!' },
              { quoted: msg }
            );
          }
          continue;
        }
      }

      if (!texto.startsWith('/')) continue;

      console.log(`📩 Comando "${texto}" recebido de ${chatId}`);

      try {
        if (cmd1 === '/menu' || cmd1 === '/help' || cmd1 === '/ajuda') {
          await sock.sendMessage(chatId, { text: TEXTO_MENU }, { quoted: msg });
        } else if (cmd1 === '/ligado') {
          const ehAdmin = await usuarioEhAdmin(sock, chatId, senderId);
          if (!ehAdmin) {
            await sock.sendMessage(chatId, { text: MSG_LIGADO_MEMBRO }, { quoted: msg });
          } else {
            await sock.sendMessage(chatId, { text: MSG_LIGADO_ADMIN }, { quoted: msg });
          }
        } else if (cmd1 === '/dado') {
          const n = Math.floor(Math.random() * 6) + 1;
          await sock.sendMessage(chatId, { text: `🎲 Deu *${n}*!` }, { quoted: msg });
        } else if (cmd1 === '/audio') {
          const midia = await baixarMidia(msg);
          if (!midia || midia.tipo !== 'video') {
            await sock.sendMessage(chatId, { text: MSG_AUDIO }, { quoted: msg });
            continue;
          }
          await sock.sendMessage(chatId, { text: '⏳ Extraindo áudio do vídeo...' }, { quoted: msg });
          const audioBuffer = await extrairAudio(midia.buffer);
          await sock.sendMessage(
            chatId,
            { audio: audioBuffer, mimetype: 'audio/mpeg', ptt: false },
            { quoted: msg }
          );
        } else if (cmd1 === '/music') {
          if (cmd2 === 'call') {
            await sock.sendMessage(
              chatId,
              {
                text: [
                  '📞 *CHAMADA DE MÚSICA ATIVADA!*',
                  '',
                  '1️⃣ Entre ou inicie a chamada de voz no grupo.',
                  '2️⃣ Envie ou responda um vídeo com `/audio` para gerar o áudio.',
                  '3️⃣ Use `/play <nome da música>` para pesquisar faixas.',
                ].join('\n'),
              },
              { quoted: msg }
            );
          } else {
            await sock.sendMessage(chatId, { text: MSG_MUSIC }, { quoted: msg });
          }
        } else if (cmd1 === '/play') {
          if (!resto) {
            await sock.sendMessage(chatId, { text: MSG_PLAY_VAZIO }, { quoted: msg });
            continue;
          }
          await sock.sendMessage(
            chatId,
            { text: `🔎 Procurando *"${resto}"* no YouTube...` },
            { quoted: msg }
          );
          const busca = await ytSearch(resto);
          const video = busca?.videos?.[0];
          if (!video) {
            await sock.sendMessage(
              chatId,
              { text: `😕 Não encontrei resultados para *"${resto}"*.` },
              { quoted: msg }
            );
            continue;
          }
          await sock.sendMessage(
            chatId,
            {
              text: [
                '🎵 *MÚSICA ENCONTRADA!*',
                '',
                `📌 *Título:* ${video.title}`,
                `⏱️ *Duração:* ${video.timestamp}`,
                `🔗 *Link:* ${video.url}`,
              ].join('\n'),
            },
            { quoted: msg }
          );
        } else if (cmd1 === '/create' && cmd2 === 'fig') {
          const midia = await baixarMidia(msg);
          if (!midia || midia.tipo === 'sticker') {
            await sock.sendMessage(chatId, { text: MSG_CREATE_FIG }, { quoted: msg });
            continue;
          }
          const webpBuffer = await criarFigurinha(midia.buffer, { animada: midia.animada });
          await sock.sendMessage(chatId, { sticker: webpBuffer }, { quoted: msg });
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
          await sock.sendMessage(chatId, { text: MSG_CREATE_PACK_QTD }, { quoted: msg });
        } else if (cmd1 === '/pack') {
          const nomePack = sanitizarNomeArquivo(partes[1]);
          if (!nomePack) {
            await sock.sendMessage(chatId, { text: '🎭 Use `/pack <tema>`.' }, { quoted: msg });
            continue;
          }
          const pastaPack = path.join(PACKS_DIR, nomePack);
          if (!fs.existsSync(pastaPack)) {
            await sock.sendMessage(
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
            await sock.sendMessage(
              chatId,
              { text: `📦 O pack *${nomePack}* está vazio.` },
              { quoted: msg }
            );
            continue;
          }
          for (const arq of arquivos) {
            const buf = fs.readFileSync(path.join(pastaPack, arq));
            await sock.sendMessage(chatId, { sticker: buf });
          }
        } else if (cmd1 === '/packs') {
          const todos = fs.existsSync(PACKS_DIR)
            ? fs
                .readdirSync(PACKS_DIR)
                .filter((d) => fs.statSync(path.join(PACKS_DIR, d)).isDirectory())
            : [];
          if (todos.length === 0) {
            await sock.sendMessage(
              chatId,
              { text: '🔎 Nenhum pack criado ainda. Use `/create pack` para começar!' },
              { quoted: msg }
            );
          } else {
            await sock.sendMessage(
              chatId,
              { text: `🔎 *Packs disponíveis:*\n${todos.map((p) => `• \`/pack ${p}\``).join('\n')}` },
              { quoted: msg }
            );
          }
        }
      } catch (err) {
        console.error(`❌ Erro ao executar ${texto}:`, err?.message || err);
        try {
          await sock.sendMessage(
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
