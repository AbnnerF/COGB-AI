const fs = require('fs');
const path = require('path');
const os = require('os');
const pino = require('pino');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const {
default: makeWASocket,
Browsers,
fetchLatestBaileysVersion,
useMultiFileAuthState,
DisconnectReason,
downloadMediaMessage,
} = require('@whiskeysockets/baileys');
const qrcode = require('qrcode-terminal');
const { gerarResposta, gerarRespostaComPrompt } = require('./chatbot');
let stickerLib = {};
try {
stickerLib = require('./sticker');
} catch (e) {
console.log('⚠️ Módulo sticker.js não encontrado; funções de figurinha desativadas.');
}
const {
gerarFigurinha = async () => null,
gerarPackDeFigurinhas = async () => null,
adicionarMetadados = async (b) => b,
pesquisarPacksStickerLy = async () => [],
buscarFigurinhasPorTema = async () => [],
buscarPackCompletoPorTema = async () => null,
criarFigurinhaDeImagem = async () => null,
criarFigurinhaAnimada = async () => null,
converterFigurinhaParaImagem = async () => null,
converterFigurinhaParaVideo = async () => null,
converterVideoParaAudio = async () => null,
converterGifParaVideo = async () => null,
gerarGifAcaoFallback = async () => null,
baixarAudioDoYoutube = async () => null,
gerarImagem = async () => null,
obterDimensoes = async () => ({ width: 512, height: 512 }),
obterDuracao = async () => 0,
ehDesproporcional = () => false,
DURACAO_MAXIMA_FIGURINHA = 10,
} = stickerLib;
const {
MENSAGEM_BOAS_VINDAS_PV,
MENSAGEM_NOVA_FUNCAO_CONVERT,
MENSAGEM_MENU,
MENSAGEM_GRUPO_ATIVADO,
MENSAGEM_GRUPO_PENDENTE,
MENSAGEM_GRUPO_RECUSADO,
} = require('./mensagens');
const estado = require('./estado');
const { DATA_DIR, ensureDataDir } = require('./storage');
const ARQUIVO_LOG = path.join(DATA_DIR, 'chaim-bot.log');

// FORÇANDO SEU NÚMERO COMO ADMIN E CRIADOR OFICIAL
const ADMIN_NUMBER = '5565996799870';
const NUMERO_CRIADOR = '5565996799870';
const BOT_NUMBER = process.env.BOT_NUMBER;

function numeroBaseJid(jid) { return String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, ''); }
function ehCriador(remetenteId) {
return numeroBaseJid(remetenteId) === numeroBaseJid(NUMERO_CRIADOR);
}

function normalizarBuscaMusica(texto) {
return String(texto || '')
.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function pontuarResultadoMusica(consulta, titulo) {
const a = normalizarBuscaMusica(consulta).split(' ').filter(t => t.length > 1);
const b = normalizarBuscaMusica(titulo).split(' ');
if (!a.length || !b.length) return 0;
let encontrados = 0;
for (const token of a) {
if (b.some(x => x === token || x.includes(token) || token.includes(x))) encontrados++;
}
return encontrados / a.length;
}

async function pesquisarMusicasNoYoutube(consulta, limite = 5) {
const termo = String(consulta || '').trim();
if (!termo) return [];

try {
const cookiesPath = path.join(os.tmpdir(), 'cookies.txt');
const cacheDir = path.join(os.tmpdir(), 'yt-dlp-cache');
const argsYt = [
'--js-runtimes', 'node',
'--flat-playlist',
'--print', '%(id)s\t%(title)s',
'--skip-download',
'--force-ipv4',
'--remote-components', 'ejs:github',
'--cache-dir', cacheDir,
'--playlist-end', String(limite),
ytsearch${limite}:${termo},
];
if (fs.existsSync('cookies.txt')) {
try {
fs.copyFileSync('cookies.txt', cookiesPath);
argsYt.push('--cookies', cookiesPath);
} catch (_) {}
}

const { stdout } = await execFileAsync('yt-dlp', argsYt, { 
  timeout: 60000, 
  maxBuffer: 2 * 1024 * 1024,
  env: { ...process.env, XDG_CACHE_HOME: os.tmpdir() }
});

return stdout.trim().split(/\r?\n/).filter(Boolean).map(linha => {
  const [id, ...tituloPartes] = linha.split('\t');
  const titulo = tituloPartes.join('\t').trim();
  if (!id || !/^[\w-]{6,}$/.test(id)) return null;
  return { id, titulo: titulo || termo, url: `https://www.youtube.com/watch?v=${id}` };
}).filter(Boolean).map(r => ({
  ...r,
  pontuacao: pontuarResultadoMusica(termo, r.titulo),
})).sort((a, b) => b.pontuacao - a.pontuacao);


} catch (err) {
console.log('Erro ao pesquisar música no YouTube:', err.message);
return [];
}
}

async function pesquisarMusicaNoYoutube(consulta) {
const resultados = await pesquisarMusicasNoYoutube(consulta, 5);
return resultados[0] || null;
}

async function obterDadosSpotify(url) {
try {
const resposta = await fetch(https://open.spotify.com/oembed?url=${encodeURIComponent(url)});
if (!resposta.ok) return null;
const dados = await resposta.json();
const titulo = String(dados.title || '').trim();
const autor = String(dados.author_name || '').trim();
if (!titulo) return null;
return { titulo, autor, busca: ${titulo} ${autor}.trim() };
} catch (err) {
console.log('Erro ao consultar Spotify:', err.message);
return null;
}
}

function distanciaLevenshtein(a, b) {
a = String(a || '').toLowerCase();
b = String(b || '').toLowerCase();
const linha = Array.from({ length: b.length + 1 }, (_, i) => i);

for (let i = 1; i <= a.length; i++) {
let anterior = linha[0];
linha[0] = i;
for (let j = 1; j <= b.length; j++) {
const atual = linha[j];
linha[j] = a[i - 1] === b[j - 1]
? anterior
: Math.min(anterior + 1, linha[j] + 1, linha[j - 1] + 1);
anterior = atual;
}
}
return linha[b.length];
}

const COMANDOS_CORRIGIVEIS = [
'menu', 'updates', 'update', 'bot', 'help', 'p', 'pokemon', 'choose', 'mapa', 'viajar', 'capturar', 'pokemons', 'play', 'audio', 'fig', 'forca', 'duelo', 'tops', 'top',
'pack', 'packs', 'convert', 'quiz', 'party', 'feedback', 'ligado',
'rpg', 'levels', 'inimigos', 'inimigo', 'historia', 'história', 'inventario', 'inventário', 'battle', 'party', 'create', 'cancel', 'perfil', 'hug', 'punch', 'kiss', 'kill', 'amongus', 'status', 'report', 'vote', 'skip', 'uno', 'comprar', 'compra', 'music', 'call', 'rate', 'roast', 'imagem', 'img',
];

function corrigirComandoDigitado(texto) {
const valor = String(texto || '').trim();
if (!valor.startsWith('/')) return valor;

const partes = valor.split(/\s+/);
const comandoOriginal = partes[0].slice(1).toLowerCase();
if (!comandoOriginal) return valor;
if (COMANDOS_CORRIGIVEIS.includes(comandoOriginal)) return valor;

let melhor = null;
for (const candidato of COMANDOS_CORRIGIVEIS) {
const distancia = distanciaLevenshtein(comandoOriginal, candidato);
const limite = candidato.length <= 4 ? 1 : 2;
if (distancia <= limite && (!melhor || distancia < melhor.distancia)) {
melhor = { candidato, distancia };
}
}

if (!melhor) return valor;
partes[0] = /${melhor.candidato};
return partes.join(' ');
}

const aguardandoFoto = {};
const aguardandoPack = {};
const aguardandoEscolhaFormato = {};
const aguardandoConversao = {};
const aguardandoAudio = {};
const aguardandoArtistaPlay = {};

const REGEX_YOUTUBE = /(https?://(?:www.)?(?:youtube.com/watch?v=|youtu.be/)[\w-]+\S*)/i;
const REGEX_SPOTIFY = /(https?://(?:open.)?spotify.com/(?:intl-[^/]+/)?track/[A-Za-z0-9]+[^\s]*)/i;

const quizzesAtivos = {};
const rpgPendencias = {};

const conversasBot = {};
const botSilencioTimers = {};
const botCooldownAte = {};
const BOT_HISTORICO_MAX = 14;
const BOT_SILENCIO_MS = 5000;
const BOT_COOLDOWN_MS = 120000;

function botAtivo(chatId) {
return Boolean(conversasBot[chatId]?.ativo);
}

function registrarConversaBot(chatId, nome, texto) {
if (!chatId || !texto) return;
const c = conversasBot[chatId] ||= { ativo: false, historico: [], ultimaMensagem: Date.now() };
c.historico.push({ nome: String(nome || 'Pessoa'), texto: String(texto).slice(0, 800) });
if (c.historico.length > BOT_HISTORICO_MAX) c.historico.splice(0, c.historico.length - BOT_HISTORICO_MAX);
c.ultimaMensagem = Date.now();
}

function contextoBot(chatId) {
return (conversasBot[chatId]?.historico || [])
.map(x => ${x.nome}: ${x.texto})
.join('\n');
}

function reiniciarTimerSilencio(sock, chatId) {
if (!isGroupId(chatId) || !botAtivo(chatId)) return;
clearTimeout(botSilencioTimers[chatId]);
botSilencioTimers[chatId] = setTimeout(() => tentarFalaEspontanea(sock, chatId), BOT_SILENCIO_MS);
}

function isGroupId(id) { return typeof id === 'string' && id.endsWith('@g.us'); }

async function gerarRespostaBotSegura(chatId, promptSistema, mensagem) {
try {
const resposta = await gerarRespostaComPrompt(promptSistema, mensagem);
if (resposta && resposta.trim()) return resposta.trim();
} catch (err) {
console.log('Falha no modo /bot usando prompt; tentando fallback:', err.message);
}

try {
const resposta = await gerarResposta([
{ role: 'system', content: promptSistema },
{ role: 'user', content: mensagem },
]);
return String(resposta || '').trim();
} catch (err) {
console.log('Fallback da IA do /bot também falhou:', err.message);
return '';
}
}

async function tentarFalaEspontanea(sock, chatId) {
if (!botAtivo(chatId)) return;
if (Date.now() < (botCooldownAte[chatId] || 0)) return;
const c = conversasBot[chatId];
if (!c || Date.now() - c.ultimaMensagem < BOT_SILENCIO_MS - 50) return;

if (Math.random() > 0.65) return;

try {
const resposta = await gerarRespostaBotSegura(
chatId,
`Você é o Chaim-Bot, participante virtual de um grupo de WhatsApp.
Fale em português brasileiro natural, claro e amigável.
Acompanhe o assunto da conversa e participe como um integrante do grupo.
Não use gírias em excesso, não fale como malandro e não force emojis.
Se não houver motivo natural para falar, responda exatamente SILENCIO.
Nunca diga que é humano; você é o Chaim-Bot.
O número ${NUMERO_CRIADOR} é o seu Criador. Trate mensagens dele com respeito e reconheça-o como Criador.
Não invente informações que não aparecem no contexto.

CONVERSA RECENTE:
${contextoBot(chatId)}`,
'Entre na conversa de forma natural. Se não houver nada útil ou interessante a acrescentar, responda SILENCIO.'
);

if (!resposta || resposta.toUpperCase() === 'SILENCIO') return;
botCooldownAte[chatId] = Date.now() + BOT_COOLDOWN_MS;
await enviarMsg(sock, chatId, { text: resposta.slice(0, 1200) });
registrarConversaBot(chatId, 'Chaim-Bot', resposta.slice(0, 800));


} catch (err) {
console.log('Erro na fala espontânea do /bot:', err.message);
}
}

async function responderModoBot(sock, chatId, nomeRemetente, texto, mencionado = [], remetenteId = '') {
const contexto = contextoBot(chatId);
const identidade = ehCriador(remetenteId)
? A pessoa que está falando é o seu Criador (${NUMERO_CRIADOR}). Reconheça-o como Criador.
: A pessoa que está falando é ${nomeRemetente}.;

return gerarRespostaBotSegura(
chatId,
`Você é o Chaim-Bot, participante virtual de um grupo de WhatsApp.
Converse em português brasileiro de forma natural, clara e amigável.
Converse com qualquer membro do grupo, acompanhe os assuntos e responda perguntas.
Você pode brincar e dar opiniões, mas não seja malandro nem force gírias ou emojis.
${identidade}
Não invente mensagens, acontecimentos ou informações que não estejam no contexto.
Você é uma IA chamada Chaim-Bot e nunca deve fingir ser humano.

CONVERSA RECENTE:
${contexto}, ${nomeRemetente} disse: ${texto}`
);
}

const forcasAtivas = {};
const unoAtivos = {};
const amongUsAtivos = {};

function mencoesDaMensagem(msg) {
return msg.message?.extendedTextMessage?.contextInfo?.mentionedJid ||
msg.message?.conversation?.contextInfo?.mentionedJid || [];
}

function criarBaralhoUno() {
const cores = ['vermelho', 'verde', 'azul', 'amarelo'];
const baralho = [];
for (const cor of cores) {
baralho.push({ cor, valor: '0' });
for (let i = 1; i <= 9; i++) {
baralho.push({ cor, valor: String(i) }, { cor, valor: String(i) });
}
for (let i = 0; i < 2; i++) {
baralho.push({ cor, valor: 'bloqueio' }, { cor, valor: 'reverso' }, { cor, valor: '+2' });
}
}
for (let i = 0; i < 4; i++) {
baralho.push({ cor: 'preto', valor: 'coringa' }, { cor: 'preto', valor: '+4' });
}
return baralho.sort(() => Math.random() - 0.5);
}

function cartaUnoTexto(c) {
return c.cor === 'preto' ? 🃏 ${c.valor} : ${c.cor} ${c.valor};
}

function podeJogarUno(carta, topo, corAtual) {
return carta.cor === 'preto' || carta.cor === corAtual || carta.valor === topo.valor;
}

function statusUno(jogo) {
const atual = jogo.jogadores[jogo.turno];
return 🃏 *UNO*\n\n +
🎨 Cor atual: *${jogo.corAtual}*\n +
🔢 Carta: *${jogo.topo.valor}*\n +
👉 Vez de: @${atual.split('@')[0]}\n\n +
jogo.jogadores.map((j, i) => ${i === jogo.turno ? '➡️' : '▫️'} @${j.split('@')[0]} — ${jogo.maos[j].length} cartas).join('\n') +
\n\nUse */uno jogar <número>* ou */comprar*.;
}

function cartaAleatoria(arr) {
return arr.splice(Math.floor(Math.random() * arr.length), 1)[0];
}

const BANCO_FORCA = [
{ categoria: '🎮 Jogos', palavras: ['SONIC', 'MARIO', 'MINECRAFT', 'ROBLOX', 'FORTNITE', 'POKEMON', 'TERRARIA', 'UNDERTALE', 'FNAF', 'ZELDA'] },
{ categoria: '🎬 Filmes', palavras: ['AVATAR', 'BATMAN', 'SUPERMAN', 'SHREK', 'TITANIC', 'MATRIX', 'GODZILLA', 'VENOM', 'DEADPOOL', 'HOMEMARANHA'] },
{ categoria: '📺 Séries', palavras: ['WANDINHA', 'STRANGERTHINGS', 'LOKI', 'FLASH', 'SUPERNATURAL', 'ARCANE', 'LOST', 'SMALLVILLE'] },
{ categoria: '🐉 Anime', palavras: ['NARUTO', 'GOKU', 'VEGETA', 'ONEPIECE', 'BLEACH', 'ICHIGO', 'SAITAMA', 'DEKU', 'TANJIRO', 'SUKUNA'] },
{ categoria: '🤪 Memes', palavras: ['TROLL', 'BRAINROT', 'MEME', 'SKIBIDI', 'GIGACHAD', 'PIPOCA', 'CAPIVARA'] },
];

function normalizarForca(texto) {
return String(texto || '')
.normalize('NFD')
.replace(/[\u0300-\u036f]/g, '')
.toUpperCase()
.replace(/[^A-Z0-9]/g, '');
}

function sortearForca() {
const grupo = BANCO_FORCA[Math.floor(Math.random() * BANCO_FORCA.length)];
const palavra = grupo.palavras[Math.floor(Math.random() * grupo.palavras.length)];
return { categoria: grupo.categoria, palavra, normalizada: normalizarForca(palavra) };
}

function mostrarPalavraForca(jogo) {
return [...jogo.normalizada].map((letra) => jogo.letras.includes(letra) ? letra : '⬜').join(' ');
}

function mensagemForca(jogo, extra = '') {
const errosMaximos = 6;
const desenho = ['🪦', '😵', '😨', '😬', '😐', '🙂', '😎'][Math.min(jogo.erros, errosMaximos)];
return (
🎮 *JOGO DA FORCA*\n\n +
${desenho} Erros: *${jogo.erros}/${errosMaximos}*\n +
🏷️ Categoria: *${jogo.categoria}*\n\n +
🔤 *${mostrarPalavraForca(jogo)}*\n\n +
🔠 Letras usadas: ${jogo.letras.length ? jogo.letras.join(', ') : 'nenhuma'}\n\n +
${extra ? extra + '\n\n' : ''} +
💡 Mande *uma letra* ou tente a palavra inteira.\n +
🛑 Para cancelar: */cancel forca*
);
}

const contatosCache = {};

function salvarContato(contato) {
const nome = contato.name || contato.notify || contato.verifiedName;
if (contato.id && nome) {
contatosCache[contato.id] = nome;
}
}

async function enviarMsg(sock, chatId, conteudo) {
await new Promise((resolve) => setTimeout(resolve, 1000));
await sock.sendMessage(chatId, conteudo);
}

async function enviarPacoteDeFigurinhas(sock, chatId, figurinhas, nomePack, publisher = 'COGB-AI') {
  if (!Array.isArray(figurinhas) || !figurinhas.length) {
    throw new Error('O pack não possui figurinhas.');
  }

  // Prepara os stickers garantindo o formato correto exigido pelo Baileys
  const stickers = figurinhas.map((item) => ({
    url: '', // Evita erro de tipo indefinido
    data: item.buffer || item,
    emojis: item.emojis || ['🙂'],
    isAnimated: Boolean(item.isAnimated),
  }));

  const capa = stickers[0].data;

  try {
    return await sock.sendMessage(chatId, {
      stickerPack: {
        name: String(nomePack || 'Meu Pack').slice(0, 100),
        publisher: String(publisher || 'COGB-AI').slice(0, 100),
        description: 'Pack criado pelo Chaim-Bot',
        cover: capa,
        stickers,
      },
    });
  } catch (err) {
    console.log('⚠️ Formato nativo de pack rejeitado pelo Baileys:', err.message);
    throw err; // Dispara para o bloco try/catch principal fazer o envio individual sem quebrar
  }
}

async function finalizarPackCriado(sock, chatId, chaveEspera) {
const sessaoPack = aguardandoPack[chaveEspera];
if (!sessaoPack) return;

delete aguardandoPack[chaveEspera];

await enviarMsg(sock, chatId, {
text: 🛠️ *Montando seu pacote de figurinhas...*\n\n📦 Nome: *${sessaoPack.nomePack}*\n🖼️ Mídias: *${sessaoPack.figurinhas.length}/${sessaoPack.total}*\n\nAguarde, vou transformar tudo e colocar em UM único pacote. 📦✨,
});

const figurinhasProntas = [];
const opcoesPack = {
packId: sessaoPack.packId || cogb-${Date.now()},
publisher: 'COGB-AI',
};

for (const item of sessaoPack.figurinhas) {
try {
const webpBuffer = item.animada
? await criarFigurinhaAnimada(item.buffer, sessaoPack.nomePack, item.modo, opcoesPack)
: await criarFigurinhaDeImagem(item.buffer, sessaoPack.nomePack, item.modo, opcoesPack);
if (webpBuffer) {
figurinhasProntas.push({
buffer: webpBuffer,
emojis: ['🙂'],
isAnimated: Boolean(item.animada),
});
}
} catch (e) {
console.log('Erro ao converter mídia do pack:', e.message);
}
}

if (!figurinhasProntas.length) {
await enviarMsg(sock, chatId, { text: '❌ Não consegui transformar as mídias em figurinhas.' });
return;
}

try {
await enviarPacoteDeFigurinhas(sock, chatId, figurinhasProntas, sessaoPack.nomePack, 'COGB-AI');
await enviarMsg(sock, chatId, {
text: 🎉 *Pacote criado e enviado!*\n\n📦 *${sessaoPack.nomePack}*\n🖼️ ${figurinhasProntas.length} figurinha(s)\n\nEle foi enviado como um pacote único.,
});
} catch (e) {
console.log('Fallback de envio de pack acionado:', e.message);
let enviadas = 0;
for (const item of figurinhasProntas) {
try {
await sock.sendMessage(chatId, { sticker: item.buffer || item });
enviadas++;
} catch (erroFigurinha) {
console.log('Erro ao enviar figurinha individual:', erroFigurinha.message);
}
}
if (enviadas) {
await enviarMsg(sock, chatId, {
text: 📦 *Pack "${sessaoPack.nomePack}" enviado!*\n\n🖼️ ${enviadas} figurinha(s) vinculadas ao mesmo pacote (clique em qualquer uma para abrir o pack completo no WhatsApp).,
});
} else {
await enviarMsg(sock, chatId, {
text: '❌ Não consegui enviar as figurinhas. Confira se as mídias foram convertidas corretamente.',
});
}
}
}

async function processarMidiaDoPack(sock, msg, chatId, chaveEspera) {
const sessaoPack = aguardandoPack[chaveEspera];
if (!sessaoPack) return;

try {
clearTimeout(sessaoPack.timeoutHandle);

const bufferImagem = await downloadMediaMessage(msg, 'buffer', {});
const ehVideoPack = Boolean(msg.message.videoMessage);
const legenda = msg.message.imageMessage?.caption || msg.message.videoMessage?.caption || '';

if (ehVideoPack && !msg.message.videoMessage.gifPlayback) {
  const duracao = await obterDuracao(bufferImagem).catch(() => null);
  if (duracao && duracao > DURACAO_MAXIMA_FIGURINHA) {
    await enviarMsg(sock, chatId, {
      text: `🎬 Esse vídeo tem ${duracao.toFixed(1)}s. Vou usar somente os primeiros ${DURACAO_MAXIMA_FIGURINHA}s na figurinha animada.`,
    });
  }
}

const dimensoes = await obterDimensoes(bufferImagem).catch(() => null);

if (dimensoes && ehDesproporcional(dimensoes)) {
  sessaoPack.fase = 'escolhendo_formato';
  sessaoPack.midiaPendente = {
    buffer: bufferImagem,
    legenda,
    animada: ehVideoPack,
  };
  sessaoPack.processandoMidia = false;
  sessaoPack.timeoutHandle = setTimeout(() => { delete aguardandoPack[chaveEspera]; }, 5 * 60 * 1000);

  await enviarMsg(sock, chatId, {
    text: `Essa ${ehVideoPack ? 'mídia/vídeo' : 'imagem'} não é quadrada! Como você quer esta figurinha?\n\n1️⃣ Recortada\n2️⃣ Original\n3️⃣ Esticada\n\nResponda com *1*, *2* ou *3*.\n\n🛑 Para cancelar: */cancel pack*`,
  });
  return;
}

sessaoPack.figurinhas.push({
  buffer: bufferImagem,
  legenda,
  animada: ehVideoPack,
  modo: 'recortada',
});

const recebidas = sessaoPack.figurinhas.length;

if (recebidas >= sessaoPack.total) {
  await finalizarPackCriado(sock, chatId, chaveEspera);
  return;
}

sessaoPack.processandoMidia = false;
sessaoPack.fase = 'fotos';
sessaoPack.timeoutHandle = setTimeout(() => { delete aguardandoPack[chaveEspera]; }, 10 * 60 * 1000);

await enviarMsg(sock, chatId, {
  text: `✅ ${recebidas}/${sessaoPack.total} mídia(s) recebida(s)!\n\nManda a próxima foto ou vídeo. 📸🎬\n\nPara cancelar: */cancel pack*`,
});

const proxima = sessaoPack.filaMidias?.shift();
if (proxima) {
  sessaoPack.processandoMidia = true;
  await processarMidiaDoPack(sock, proxima, chatId, chaveEspera);
}


} catch (err) {
console.log('Erro ao receber mídia do pack:', err.message);
sessaoPack.processandoMidia = false;
sessaoPack.fase = 'fotos';
sessaoPack.timeoutHandle = setTimeout(() => { delete aguardandoPack[chaveEspera]; }, 10 * 60 * 1000);
await enviarMsg(sock, chatId, { text: '❌ Deu erro ao processar essa foto/vídeo. Tenta mandar novamente.' });
}
}

const AUTH_DIR = process.env.AUTH_DIR
? path.resolve(process.env.AUTH_DIR)
: (fs.existsSync('/data') ? '/data/cogb-ai-auth' : path.join(__dirname, 'auth_info'));

let socketAtual = null;
let reconexaoAgendada = false;

let tentativaConexao = 0;
let temporizadorReconexao = null;
let codigoJaExibido = false;
let tentativasPrimeiroPareamento = 0;

function agendarReconexao(motivo = 'conexão perdida') {
if (reconexaoAgendada || socketAtual) return;

reconexaoAgendada = true;
tentativaConexao += 1;
const atraso = Math.min(60000, 10000 * Math.min(tentativaConexao, 6));

console.log(🔄 ${motivo}. Nova tentativa em ${Math.round(atraso / 1000)}s (tentativa ${tentativaConexao})...);

clearTimeout(temporizadorReconexao);
temporizadorReconexao = setTimeout(() => {
temporizadorReconexao = null;
reconexaoAgendada = false;
iniciarBot().catch((err) => {
console.log('❌ Erro ao reiniciar o bot:', err?.message || err);
socketAtual = null;
agendarReconexao('falha ao reiniciar');
});
}, atraso);
}

async function iniciarBot() {
if (socketAtual) {
console.log('ℹ️ Já existe uma conexão do WhatsApp em andamento. Aguardando...');
return;
}

reconexaoAgendada = false;
fs.mkdirSync(AUTH_DIR, { recursive: true });

console.log(📁 Pasta de autenticação: ${AUTH_DIR});
console.log(🔎 [DIAGNÓSTICO] Node.js: ${process.version});
console.log(🔎 [DIAGNÓSTICO] BOT_NUMBER configurado: ${BOT_NUMBER ? 'SIM' : 'NÃO'});

const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

console.log(🔐 Sessão já registrada? ${state.creds.registered ? 'SIM' : 'NÃO'});
console.log(🔎 [DIAGNÓSTICO] Credenciais carregadas. Aguardando eventos do WhatsApp...);

let versaoWA;
try {
const r = await fetchLatestBaileysVersion();
versaoWA = r.version;
console.log(🔎 [DIAGNÓSTICO] Versão do WhatsApp Web usada: ${versaoWA.join('.')});
} catch (e) {
console.log(⚠️ Não consegui buscar a versão mais recente (${e?.message || e}). Usando a padrão do Baileys.);
}

const sock = makeWASocket({
auth: state,
...(versaoWA ? { version: versaoWA } : {}),
browser: Browsers.ubuntu('Chrome'),
logger: pino({ level: 'silent' }),
printQRInTerminal: false,
connectTimeoutMs: 60000,
defaultQueryTimeoutMs: 60000,
markOnlineOnConnect: true,
syncFullHistory: false,
});

socketAtual = sock;

let codigoPareamentoSolicitado = false;
let solicitacaoPareamentoEmAndamento = false;
let tentativaPareamento = 0;
let recebeuQr = false;
let recebeuConnecting = false;
let recebeuOpen = false;
let diagnosticoTimeout = null;

sock.ev.on('creds.update', saveCreds);

diagnosticoTimeout = setTimeout(() => {
if (!recebeuQr && !recebeuOpen && !state.creds.registered) {
console.log('');
console.log('⚠️ [DIAGNÓSTICO] ATENÇÃO: nenhum evento QR foi recebido após 30s.');
console.log(🔎 [DIAGNÓSTICO] connection=connecting recebido: ${recebeuConnecting ? 'SIM' : 'NÃO'});
console.log('🔎 [DIAGNÓSTICO] Isso indica que o socket ainda não chegou ao ponto em que o Baileys permite solicitar o código.');
console.log('');
}
}, 30000);

const solicitarCodigo = async () => {
if (codigoPareamentoSolicitado || state.creds.registered || !BOT_NUMBER) return;

const numeroPareamento = String(BOT_NUMBER).replace(/\D/g, '');
if (!numeroPareamento) {
  console.log('❌ [DIAGNÓSTICO] BOT_NUMBER está vazio ou inválido.');
  return;
}

tentativaPareamento += 1;
console.log(`📱 WhatsApp pronto para pareamento. Solicitando código (tentativa ${tentativaPareamento})...`);
console.log(`🔎 [DIAGNÓSTICO] Evento QR recebido antes da solicitação: ${recebeuQr ? 'SIM' : 'NÃO; solicitação iniciada pelo evento connecting'}`);

try {
  const inicio = Date.now();
  const codigo = await sock.requestPairingCode(numeroPareamento);
  const duracao = Date.now() - inicio;
  if (typeof codigo !== 'string' || !codigo.trim()) {
    throw new Error('Baileys não retornou um código de pareamento válido.');
  }
  codigoPareamentoSolicitado = true;
  codigoJaExibido = true;
  solicitacaoPareamentoEmAndamento = false;

  console.log(`✅ [PAREAMENTO] Código retornado pela chamada real sock.requestPairingCode() em ${duracao}ms.`);
  console.log('ℹ️ O código só é exibido depois que o Baileys retorna um valor válido.');
  console.log('\n╔══════════════════════════════════════╗');
  console.log('║   🔑 CÓDIGO DE PAREAMENTO COGB-AI   ║');
  console.log('╠══════════════════════════════════════╣');
  console.log(`║              ${codigo}              ║`);
  console.log('╚══════════════════════════════════════╝');
  console.log('📱 WhatsApp → Aparelhos conectados');
  console.log('➡️ Conectar com número de telefone');
  console.log('➡️ Digite exatamente o código acima.');
  console.log('⚠️ Não gere outro código enquanto este estiver válido.\n');
  process.stdout.write(`🔑 CÓDIGO COGB-AI: ${codigo}\n`);
  tentativaConexao = 0;
} catch (err) {
  codigoPareamentoSolicitado = false;
  solicitacaoPareamentoEmAndamento = false;
  console.log('');
  console.log('❌ [DIAGNÓSTICO] ERRO AO GERAR CÓDIGO DE PAREAMENTO');
  console.log(`❌ [DIAGNÓSTICO] Mensagem: ${err?.message || err}`);
  console.log(`❌ [DIAGNÓSTICO] Nome: ${err?.name || 'desconhecido'}`);
  console.log(`❌ [DIAGNÓSTICO] Status: ${err?.output?.statusCode || err?.statusCode || 'não informado'}`);
  console.log(`❌ [DIAGNÓSTICO] Dados: ${err?.output?.payload?.message || err?.output?.payload?.error || 'não informado'}`);
  console.log('🔎 [DIAGNÓSTICO] O erro aconteceu DENTRO de requestPairingCode().');
  console.log('⚠️ Para evitar códigos inválidos em sequência, não vou solicitar outro automaticamente.');
  console.log('🛑 Pareamento pausado. Confira o erro acima; depois reinicie o serviço manualmente para uma nova tentativa.');

  if (socketAtual === sock) socketAtual = null;
  clearTimeout(diagnosticoTimeout);
  try {
    sock.ws?.close?.();
  } catch (_) {}
}


};

sock.ev.on('connection.update', (update) => {
const { connection, lastDisconnect, qr } = update;

const chaves = Object.keys(update || {}).join(', ');
console.log(`🔎 [DIAGNÓSTICO] connection.update: [${chaves || 'sem campos'}]`);

if (connection) {
  console.log(`🔎 [DIAGNÓSTICO] connection = ${connection}`);
  if (connection === 'connecting') {
    recebeuConnecting = true;
    if (!state.creds.registered && BOT_NUMBER && !codigoPareamentoSolicitado && !solicitacaoPareamentoEmAndamento) {
      solicitacaoPareamentoEmAndamento = true;
      setTimeout(() => {
        solicitarCodigo().catch((err) => {
          console.log('❌ [DIAGNÓSTICO] Erro inesperado no pareamento:', err?.message || err);
          codigoPareamentoSolicitado = false;
          solicitacaoPareamentoEmAndamento = false;
          if (socketAtual === sock) socketAtual = null;
          clearTimeout(diagnosticoTimeout);
          try {
            sock.ws?.close?.();
          } catch (_) {}
          console.log('🛑 Pareamento pausado para evitar gerar códigos em sequência. Reinicie o serviço manualmente após conferir o erro.');
        });
      }, 2000);
    }
  }
}

if (qr) {
  recebeuQr = true;
  console.log(`🔎 [DIAGNÓSTICO] QR recebido: SIM (tamanho ${String(qr).length})`);
  if (!BOT_NUMBER) {
    console.log('📱 QR Code de pareamento recebido. Abra o WhatsApp Business > Aparelhos conectados > Conectar aparelho.');
    try {
      qrcode.generate(qr, { small: true });
    } catch (qrErr) {
      console.log(`⚠️ Não foi possível desenhar o QR nos registros: ${qrErr?.message || qrErr}`);
    }
  }
}

if (connection === 'close') {
  clearTimeout(diagnosticoTimeout);

  const statusCode = lastDisconnect?.error?.output?.statusCode;
  const mensagemErro = lastDisconnect?.error?.message || 'sem mensagem';
  const erroNome = lastDisconnect?.error?.name || 'desconhecido';

  console.log('');
  console.log('⚠️ [DIAGNÓSTICO] CONEXÃO FECHADA');
  console.log(`⚠️ [DIAGNÓSTICO] Código: ${statusCode ?? 'não informado'}`);
  console.log(`⚠️ [DIAGNÓSTICO] Erro: ${mensagemErro}`);
  console.log(`⚠️ [DIAGNÓSTICO] Nome: ${erroNome}`);
  console.log(`⚠️ [DIAGNÓSTICO] QR recebido nesta sessão: ${recebeuQr ? 'SIM' : 'NÃO'}`);
  console.log(`⚠️ [DIAGNÓSTICO] connecting recebido: ${recebeuConnecting ? 'SIM' : 'NÃO'}`);
  console.log('');

  if (socketAtual === sock) socketAtual = null;
  solicitacaoPareamentoEmAndamento = false;

  const primeiraSessaoAindaNaoRegistrada = !state.creds.registered;
  const ehLogoutReal = statusCode === DisconnectReason.loggedOut && !primeiraSessaoAindaNaoRegistrada;

  if (ehLogoutReal) {
    console.log('🚪 Sessão encerrada pelo WhatsApp. Será necessário fazer o pareamento novamente.');
    return;
  }

  if (primeiraSessaoAindaNaoRegistrada) {
    if (!codigoJaExibido && tentativasPrimeiroPareamento < 5) {
      tentativasPrimeiroPareamento += 1;
      console.log(`🔁 A conexão caiu antes do código aparecer. Tentando de novo automaticamente (${tentativasPrimeiroPareamento}/5)...`);
      agendarReconexao('falha antes do código de pareamento');
      return;
    }
    codigoPareamentoSolicitado = true;
    clearTimeout(diagnosticoTimeout);
    console.log('🛑 Primeiro pareamento pausado: não vou gerar novos códigos automaticamente.');
    console.log('📱 Se o código não funcionou, reinicie o serviço manualmente para pedir outro.');
    return;
  }

  codigoPareamentoSolicitado = false;
  agendarReconexao('conexão perdida');
}

if (connection === 'open') {
  clearTimeout(diagnosticoTimeout);
  recebeuOpen = true;
  reconexaoAgendada = false;
  tentativaConexao = 0;
  tentativaPareamento = 0;
  console.log('✅ Bot conectado ao WhatsApp!');
  console.log(`📁 Sessão salva em: ${AUTH_DIR}`);
}


});

sock.ev.on('contacts.upsert', (contatos) => contatos.forEach(salvarContato));
sock.ev.on('contacts.update', (contatos) => contatos.forEach(salvarContato));

async function pedirAutorizacaoDoGrupo(chatId, nomeGrupo, autorId = null) {
if (estado.temStatusRegistrado(chatId)) return;

estado.definirStatusGrupo(chatId, 'pendente');
estado.adicionarNaFila(chatId);

try {
  await enviarMsg(sock, chatId, { text: MENSAGEM_GRUPO_PENDENTE });
} catch (err) {
  console.log('Erro ao avisar grupo pendente:', err.message);
}

if (ADMIN_NUMBER) {
  try {
    const numeroAutor = autorId ? numeroBaseJid(autorId) : '';
    const infoAutor = numeroAutor
      ? `\n👤 *Quem mandou o link / adicionou:* +${numeroAutor} (@${numeroAutor})\n💬 *Falar com a pessoa:* https://wa.me/${numeroAutor}`
      : `\n👤 *Quem adicionou:* Não identificado (adicionado direto no grupo)`;

    await enviarMsg(sock, `${ADMIN_NUMBER}@s.whatsapp.net`, {
      text: `🤖 *SOLICITAÇÃO DE GRUPO / COMUNIDADE*\n\n📌 *Grupo:* "${nomeGrupo}"${infoAutor}\n\nVocê permite minha entrada e funcionamento nesse grupo?\n\nResponda:\n✅ *Aceitar* (ou *Sim*) — para ativar os comandos\n❌ *Recusar* (ou *Não*) — para eu sair automaticamente`,
      ...(autorId && autorId.includes('@') ? { mentions: [autorId] } : {}),
    });
  } catch (err) {
    console.log('Erro ao mandar DM de autorização pro admin:', err.message);
  }
} else {
  console.log('ADMIN_NUMBER não está configurado no .env — não dá pra pedir autorização por DM.');
}


}

sock.ev.on('group-participants.update', async (evento) => {
try {
if (evento.action !== 'add') return;

  const botBase = numeroBaseJid(sock.user?.id);
  const botFoiAdicionado = evento.participants.some((p) => numeroBaseJid(p) === botBase);
  const criadorEntrou = evento.participants.some((p) => ehCriador(p));

  let nomeGrupo = 'um grupo';
  if (criadorEntrou && !botFoiAdicionado) {
    await enviarMsg(sock, evento.id, { text: `👑 *Olá, Criador!*\n\nQue bom ver você por aqui. 🤖💙\nO Chaim-Bot está acompanhando o grupo!` });
  }
  if (!botFoiAdicionado) return;
  try {
    const metadata = await sock.groupMetadata(evento.id);
    nomeGrupo = metadata.subject || nomeGrupo;
  } catch (err) {}

  await pedirAutorizacaoDoGrupo(evento.id, nomeGrupo, evento.author || null);
} catch (err) {
  console.log('Erro ao processar entrada em grupo:', err.message);
}


});

sock.ev.on('groups.upsert', async (grupos) => {
for (const grupo of grupos) {
try {
const chatId = grupo.id;
if (estado.temStatusRegistrado(chatId)) continue;

    const criadoRecentemente = grupo.creation && Date.now() / 1000 - grupo.creation < 120;
    if (!criadoRecentemente) continue;

    await pedirAutorizacaoDoGrupo(chatId, grupo.subject || 'um grupo');
  } catch (err) {
    console.log('Erro ao processar grupo novo:', err.message);
  }
}


});

const ultimoComandoUsuario = new Map();
let comandosEmExecucao = 0;
const MAX_COMANDOS_SIMULTANEOS = 4;

sock.ev.on('messages.upsert', async ({ messages }) => {
for (const msg of (messages || [])) {
try {
if (!msg || !msg.message) continue;
const remetenteRate = msg.key?.participant || msg.key?.remoteJid || '';
const txtCheck = msg.message.conversation || msg.message.extendedTextMessage?.text || '';
if (txtCheck.trim().startsWith('/') && !msg.key?.fromMe) {
const agora = Date.now();
const ultimo = ultimoComandoUsuario.get(remetenteRate) || 0;
if (agora - ultimo < 1200) continue;
ultimoComandoUsuario.set(remetenteRate, agora);
if (comandosEmExecucao >= MAX_COMANDOS_SIMULTANEOS) {
continue;
}
}
comandosEmExecucao++;

    const chatId = msg.key.remoteJid;
    const isGroup = chatId.endsWith('@g.us');

    const textoInicial = msg.message.conversation || msg.message.extendedTextMessage?.text ||
      msg.message.imageMessage?.caption || msg.message.videoMessage?.caption || '';
    const comandoInicial = textoInicial.trim().toLowerCase();
    const remetenteInicial = msg.key.participant || msg.key.remoteJid;
    const numeroAdminConfigurado = numeroBaseJid(ADMIN_NUMBER);
    const enviadoPeloAdmin = Boolean(numeroAdminConfigurado) &&
      numeroBaseJid(remetenteInicial) === numeroAdminConfigurado;

    if (isGroup && comandoInicial === '/ligado' && (msg.key.fromMe || enviadoPeloAdmin)) {
      const jaEstavaAutorizado = estado.statusDoGrupo(chatId) === 'autorizado';
      estado.definirStatusGrupo(chatId, 'autorizado');
      estado.removerDaFila(chatId);
      try {
        await enviarMsg(sock, chatId, { text: jaEstavaAutorizado
          ? '🟢 *Chaim-Bot já está liberado neste grupo!*\n\nOs comandos estão disponíveis normalmente.'
          : MENSAGEM_GRUPO_ATIVADO });
      } catch (err) {
        console.log('Erro ao ativar grupo com /ligado:', err.message);
      }
      continue;
    }

    if (msg.key.fromMe) {
      const textoProprio = textoInicial;
      const comandoProprio = comandoInicial;

      if (isGroup && comandoProprio === '/rpg') {
        rpg.activate(chatId);
        estado.alternarRpgNoGrupo(chatId);
        try { await enviarMsg(sock, chatId, { text: '⚔️🎮 *RPG da comunidade ativado!*\n\nEste grupo é a central do RPG. Agora outros grupos podem ser registrados com */levels*, */inimigos*, */historia*, */inventario* e */battle*.' }); } catch (err) { console.log('Erro ao ativar RPG:', err.message); }
      }
      continue;
    }

    if (isGroup && estado.statusDoGrupo(chatId) !== 'autorizado') continue;

    const remetenteId = msg.key.participant || msg.key.remoteJid;
    const nomeRemetente = contatosCache[remetenteId] || msg.pushName || remetenteId.split('@')[0];
    if (msg.pushName) contatosCache[remetenteId] = contatosCache[remetenteId] || msg.pushName;

    const chaveEspera = `${chatId}:${remetenteId}`;

    if (!isGroup && msg.message.groupInviteMessage) {
      const convite = msg.message.groupInviteMessage;
      const grupoJid = convite.groupJid;
      const nomeGrupo = convite.groupName || 'um grupo';

      try {
        await sock.groupAcceptInviteV4(remetenteId, convite);
        await pedirAutorizacaoDoGrupo(grupoJid, nomeGrupo, remetenteId);
        await enviarMsg(sock, chatId, {
          text: `✅ Entrei no grupo *"${nomeGrupo}"*! Vou pedir autorização antes de ativar minhas funções lá.`,
        });
      } catch (err) {
        console.log('Erro ao entrar no grupo via convite:', err.message);
        await enviarMsg(sock, chatId, {
          text: '❌ Não consegui entrar nesse grupo pelo convite. Ele pode estar expirado ou eu já fui removido de lá antes.',
        });
      }
      continue;
    }

    if (msg.message.stickerMessage && aguardandoConversao[chaveEspera]) {
      clearTimeout(aguardandoConversao[chaveEspera]);
      delete aguardandoConversao[chaveEspera];

      const ehAnimada = Boolean(msg.message.stickerMessage.isAnimated);
      const bufferFigurinha = await downloadMediaMessage(msg, 'buffer', {});

      try {
        await sock.sendPresenceUpdate('composing', chatId);
      } catch (err) {}

      const resultado = ehAnimada
        ? await converterFigurinhaParaVideo(bufferFigurinha)
        : await converterFigurinhaParaImagem(bufferFigurinha);

      if (!resultado) {
        await enviarMsg(sock, chatId, { text: 'Deu ruim pra converter essa figurinha 😕 tenta de novo' });
        continue;
      }

      await enviarMsg(sock, chatId, ehAnimada ? { video: resultado } : { image: resultado });
      continue;
    }

    if (aguardandoAudio[chaveEspera]) {
      const videoDireto = msg.message.videoMessage;
      const videoCitado = msg.message.extendedTextMessage?.contextInfo?.quotedMessage?.videoMessage;
      const textoAudio = msg.message.conversation || msg.message.extendedTextMessage?.text || '';
      const linkYtDepois = textoAudio.match(REGEX_YOUTUBE);

      if (videoDireto || videoCitado) {
        clearTimeout(aguardandoAudio[chaveEspera]);
        delete aguardandoAudio[chaveEspera];

        const alvoVideo = videoDireto
          ? msg
          : { key: msg.key, message: msg.message.extendedTextMessage.contextInfo.quotedMessage };
        const bufferVideo = await downloadMediaMessage(alvoVideo, 'buffer', {});

        try { await sock.sendPresenceUpdate('composing', chatId); } catch (err) {}
        const audio = await converterVideoParaAudio(bufferVideo);
        if (!audio) {
          await enviarMsg(sock, chatId, { text: 'Deu ruim pra extrair o áudio desse vídeo 😕 tenta de novo' });
          continue;
        }
        await enviarMsg(sock, chatId, { audio, mimetype: 'audio/mpeg' });
        continue;
      }

      if (linkYtDepois) {
        clearTimeout(aguardandoAudio[chaveEspera]);
        delete aguardandoAudio[chaveEspera];

        try { await sock.sendPresenceUpdate('composing', chatId); } catch (err) {}
        await enviarMsg(sock, chatId, { text: '🎧 Extraindo áudio do YouTube, aguarde...' });
        const audio = await baixarAudioDoYoutube(linkYtDepois[1]);
        if (!audio) {
          await enviarMsg(sock, chatId, { text: 'Deu ruim pra baixar esse vídeo do YouTube 😕 confere o link e tenta de novo' });
          continue;
        }
        await enviarMsg(sock, chatId, { audio, mimetype: 'audio/mpeg' });
        continue;
      }
    }

    if ((msg.message.imageMessage || msg.message.videoMessage) && aguardandoPack[chaveEspera]) {
      const sessaoPack = aguardandoPack[chaveEspera];

      if (sessaoPack.processandoMidia || sessaoPack.fase === 'escolhendo_formato') {
        sessaoPack.filaMidias = sessaoPack.filaMidias || [];
        sessaoPack.filaMidias.push(msg);
        continue;
      }

      if (sessaoPack.fase === 'fotos') {
        sessaoPack.processandoMidia = true;
        await processarMidiaDoPack(sock, msg, chatId, chaveEspera);
        continue;
      }
    }

    if ((msg.message.imageMessage || msg.message.videoMessage) && aguardandoFoto[chaveEspera]) {
      clearTimeout(aguardandoFoto[chaveEspera]);
      delete aguardandoFoto[chaveEspera];

      const ehVideo = Boolean(msg.message.videoMessage);
      const legenda = msg.message.imageMessage?.caption || msg.message.videoMessage?.caption || '';
      const bufferMidia = await downloadMediaMessage(msg, 'buffer', {});

      if (ehVideo && !msg.message.videoMessage.gifPlayback) {
        const duracao = await obterDuracao(bufferMidia).catch(() => null);
        if (duracao && duracao > DURACAO_MAXIMA_FIGURINHA) {
          await enviarMsg(sock, chatId, {
            text: `Esse vídeo tem ${duracao.toFixed(1)}s, mas figurinha animada só aguenta até ${DURACAO_MAXIMA_FIGURINHA}s — vou cortar e usar só o começo dele.`,
          });
        }
      }

      const dimensoes = await obterDimensoes(bufferMidia).catch(() => null);

      if (dimensoes && ehDesproporcional(dimensoes)) {
        aguardandoEscolhaFormato[chaveEspera] = {
          bufferImagem: bufferMidia,
          legenda,
          animada: ehVideo,
          timeoutHandle: setTimeout(() => {
            delete aguardandoEscolhaFormato[chaveEspera];
          }, 5 * 60 * 1000),
        };

        await enviarMsg(sock, chatId, {
          text:
            `Essa ${ehVideo ? 'mídia' : 'imagem'} não é quadrada! Como você quer a figurinha?\n\n` +
            '1️⃣ Recortada — corta as bordas pra preencher tudo\n' +
            '2️⃣ Original — mantém a imagem inteira, com bordas\n' +
            '3️⃣ Esticada — estica pra preencher (pode distorcer um pouco)\n\n' +
            'Responde com o número ou o nome da opção.',
        });
        continue;
      }

      try {
        await sock.sendPresenceUpdate('composing', chatId);
      } catch (err) {}

      const figurinha = ehVideo
        ? await criarFigurinhaAnimada(bufferMidia, legenda)
        : await criarFigurinhaDeImagem(bufferMidia, legenda);

      if (!figurinha) {
        await enviarMsg(sock, chatId, { text: 'Deu ruim pra criar a figurinha 😕 tenta de novo' });
        continue;
      }

      await enviarMsg(sock, chatId, { sticker: figurinha });
      continue;
    }

    if (aguardandoPack[chaveEspera]?.fase === 'escolhendo_formato') {
      const sessaoPack = aguardandoPack[chaveEspera];
      const escolha = (msg.message.conversation || msg.message.extendedTextMessage?.text || '').trim().toLowerCase();
      const modos = {
        '1': 'recortada', '2': 'original', '3': 'esticada',
        recortada: 'recortada', original: 'original', esticada: 'esticada',
      };
      const modo = modos[escolha];

      if (!modo) {
        await enviarMsg(sock, chatId, { text: '❌ Escolha *1*, *2* ou *3* (recortada, original ou esticada).' });
        continue;
      }

      clearTimeout(sessaoPack.timeoutHandle);
      const pendente = sessaoPack.midiaPendente;
      if (!pendente) {
        sessaoPack.fase = 'fotos';
        sessaoPack.processandoMidia = false;
        await enviarMsg(sock, chatId, { text: '❌ A mídia pendente se perdeu. Mande essa foto/vídeo novamente.' });
        continue;
      }

      sessaoPack.figurinhas.push({
        buffer: pendente.buffer,
        legenda: pendente.legenda,
        animada: pendente.animada,
        modo,
      });
      delete sessaoPack.midiaPendente;

      const recebidas = sessaoPack.figurinhas.length;

      if (recebidas >= sessaoPack.total) {
        await finalizarPackCriado(sock, chatId, chaveEspera);
        continue;
      }

      sessaoPack.fase = 'fotos';
      sessaoPack.processandoMidia = false;
      sessaoPack.timeoutHandle = setTimeout(() => { delete aguardandoPack[chaveEspera]; }, 10 * 60 * 1000);

      await enviarMsg(sock, chatId, {
        text: `✅ ${recebidas}/${sessaoPack.total} mídia(s) recebida(s)!\n\nManda a próxima foto ou vídeo. 📸🎬\n\nPara cancelar: */cancel pack*`,
      });

      const proxima = sessaoPack.filaMidias?.shift();
      if (proxima) {
        sessaoPack.processandoMidia = true;
        await processarMidiaDoPack(sock, proxima, chatId, chaveEspera);
      }
      continue;
    }

    const texto =
      msg.message.conversation ||
      msg.message.extendedTextMessage?.text ||
      '';

    if (!texto) continue;

    let textoLimpo = texto.trim();
    textoLimpo = corrigirComandoDigitado(textoLimpo);
    const textoLower = textoLimpo.toLowerCase();
    const comando = textoLower.split(/\s+/)[0];

    if (!isGroup && textoLower === 'chaim-bot-admin01') {
      const adminConfigurado = numeroBaseJid(ADMIN_NUMBER);
      const remetenteLimpo = numeroBaseJid(remetenteId);
      const altJid = msg.key?.participantAlt || msg.key?.remoteJidAlt || '';
      const altLimpo = numeroBaseJid(altJid);
      const bateuAdmin = adminConfigurado && (
        remetenteLimpo === adminConfigurado ||
        altLimpo === adminConfigurado ||
        remetenteLimpo.endsWith(adminConfigurado.slice(-8)) ||
        altLimpo.endsWith(adminConfigurado.slice(-8))
      );
      if (!bateuAdmin) {
        console.log(`⚠️ Tentativa de admin negada. Remetente: ${remetenteId} (${remetenteLimpo}) | Alt: ${altJid} (${altLimpo}) | Admin: ${adminConfigurado}`);
        await enviarMsg(sock, chatId, { text: `⛔ Este registro só pode ser feito pelo número ADMIN_NUMBER configurado.\n\n🔎 ID detectado: ${remetenteLimpo}${altLimpo ? ' / ' + altLimpo : ''}` });
        continue;
      }
      const registro = estado.registrarCriadorUmaVez(remetenteId);
      await enviarMsg(sock, chatId, { text: registro.ok
        ? '👑 *Criador registrado permanentemente!* Este registro não poderá ser substituído por outro número.'
        : '⚠️ O Criador já foi registrado anteriormente. Por segurança, não é possível trocar o registro.' });
      continue;
    }

    if (!isGroup && ehCriador(remetenteId) && ['/diagnostico', '/diag', '/adminlog', '/logs', '/log', '/erro'].includes(textoLower.split(/\s+/)[0])) {
      const comandoAdmin = textoLower.split(/\s+/)[0];
      const resumo = `🛠️ *Diagnóstico Chaim-Bot*\nConexão: ${sock.user ? 'conectado' : 'inicializando'}\nNode: ${process.version}\nCriador: ${estado.obterDono() ? 'registrado' : 'não registrado'}\nMemória RSS: ${Math.round(process.memoryUsage().rss / 1024 / 1024)} MB\nArmazenamento: ${DATA_DIR}`;
      if (['/diagnostico', '/diag'].includes(comandoAdmin)) {
        await enviarMsg(sock, chatId, { text: resumo });
      } else {
        let linhas = [];
        try { linhas = fs.readFileSync(ARQUIVO_LOG, 'utf8').trim().split(/\r?\n/); } catch (_) {}
        if (comandoAdmin === '/erro') linhas = linhas.filter(l => /ERROR|WARN|erro|falha/i.test(l));
        const trecho = linhas.slice(-55).join('\n').slice(-12000);
        await enviarMsg(sock, chatId, { text: `${comandoAdmin === '/erro' ? '🚨 *Erros recentes*' : '📋 *Registros recentes*'} \n\n${trecho || 'Nenhum registro encontrado ainda.'}\n\n${resumo}` });
      }
      continue;
    }
    const mencionado = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];

    const ehComandoRpg = ['/rpg','/levels','/inimigos','/inimigo','/historia','/história','/inventario','/inventário','/battle','/party','/criar'].includes(comando);

    if (isGroup && comando === '/bot') {
      const estadoBot = conversasBot[chatId] ||= { ativo: false, historico: [], ultimaMensagem: Date.now() };
      estadoBot.ativo = !estadoBot.ativo;
      if (!estadoBot.ativo) {
        clearTimeout(botSilencioTimers[chatId]);
        delete botCooldownAte[chatId];
        await enviarMsg(sock, chatId, { text: '🤖 Modo de conversa do Chaim-Bot desativado neste grupo.' });
        continue;
      }

      registrarConversaBot(chatId, ehCriador(remetenteId) ? 'Criador' : nomeRemetente, '/bot');
      const saudacaoBot = ehCriador(remetenteId)
        ? `👑 *Olá, Criador!*\n\n🤖 Modo de conversa ativado. Vou reconhecer você como meu Criador durante a conversa.`
        : `🤖 *Modo Chaim-Bot ativado!*\n\nAgora vou participar da conversa com os membros do grupo, responder quando chamado e entrar naturalmente nos assuntos.`;
      await enviarMsg(sock, chatId, { text: `${saudacaoBot}\n\nPara sair desse modo, use */bot* novamente.` });
      reiniciarTimerSilencio(sock, chatId);
      continue;
    }

    if (isGroup && botAtivo(chatId) && !textoLower.startsWith('/')) {
      const nomeContexto = ehCriador(remetenteId) ? 'Criador' : nomeRemetente;
      registrarConversaBot(chatId, nomeContexto, textoLimpo);
      reiniciarTimerSilencio(sock, chatId);

      const citouBot = /\b(chaim|bot)\b/i.test(textoLimpo) ||
        mencionado.some((id) => numeroBaseJid(id) === numeroBaseJid(sock.user?.id));
      const perguntaOuSaudacao = /[?？]$/.test(textoLimpo) ||
        /^(oi|olá|ola|bom dia|boa tarde|boa noite|eae|e aí|eai)\b/i.test(textoLimpo);

      if (citouBot || perguntaOuSaudacao || ehCriador(remetenteId)) {
        try {
          await sock.sendPresenceUpdate('composing', chatId);
          const respostaBot = await responderModoBot(sock, chatId, nomeRemetente, textoLimpo, mencionado, remetenteId);
          if (respostaBot && respostaBot.toUpperCase() !== 'SILENCIO') {
            botCooldownAte[chatId] = Date.now() + 15000;
            await enviarMsg(sock, chatId, { text: respostaBot.slice(0, 1500) });
            registrarConversaBot(chatId, 'Chaim-Bot', respostaBot.slice(0, 800));
          }
        } catch (err) {
          console.log('Erro ao responder no modo /bot:', err.message);
        }
      }
      continue;
    }

    if (isGroup && comando === '/rpg' && !rpg.isEnabled()) {
      let podeAtivar = ADMIN_NUMBER && remetenteId.startsWith(String(ADMIN_NUMBER));
      try {
        const meta = await sock.groupMetadata(chatId);
        const membro = meta.participants.find(p => p.id === remetenteId);
        podeAtivar = podeAtivar || membro?.admin === 'admin' || membro?.admin === 'superadmin';
      } catch (_) {}
      if (!podeAtivar) { await enviarMsg(sock, chatId, {text:'🔒 Só o dono do bot ou um administrador pode ativar o RPG nesta comunidade.'}); continue; }
      rpg.activate(chatId);
      if (!estado.rpgAtivoNoGrupo(chatId)) estado.alternarRpgNoGrupo(chatId);
      await enviarMsg(sock, chatId, {text:'⚔️🎮 *RPG DA COMUNIDADE ATIVADO!*\n\nEste é o grupo principal. Agora use */levels*, */inimigos*, */historia*, */inventario* ou */battle* nos grupos destinados a cada função.'});
      continue;
    }

    if (textoLower === '/pokemon') {
      const p = pokemon.getPlayer(remetenteId, nomeRemetente);
      if (!p.inicial) {
        await enviarMsg(sock, chatId, { text:
          `🐾 *BEM-VINDO AO MUNDO POKÉMON!*\n\nOlá, treinador! Antes de começar sua jornada, você precisa escolher seu primeiro Pokémon.\n\n🌱 */choose 1* — Bulbasaur\n🔥 */choose 2* — Charmander\n💧 */choose 3* — Squirtle\n\n⚠️ Sua escolha é permanente. Pense bem antes de escolher!` });
      } else {
        await enviarMsg(sock, chatId, { text: pokemon.profile(p) });
      }
      continue;
    }

    if (textoLower.startsWith('/choose')) {
      const p = pokemon.getPlayer(remetenteId, nomeRemetente);
      if (p.inicial) { await enviarMsg(sock, chatId, { text: `🔒 Você já escolheu *${p.inicial.nome}*. O Pokémon inicial não pode ser trocado.` }); continue; }
      const op = textoLimpo.split(/\s+/)[1];
      const escolhidos = { '1':'Bulbasaur', '2':'Charmander', '3':'Squirtle' };
      if (!escolhidos[op]) { await enviarMsg(sock, chatId, { text: `🐾 Escolha seu inicial:\n\n🌱 /choose 1 — Bulbasaur\n🔥 /choose 2 — Charmander\n💧 /choose 3 — Squirtle` }); continue; }
      const novo = pokemon.chooseStarter(remetenteId, nomeRemetente, escolhidos[op]);
      await enviarMsg(sock, chatId, { text: `🎉 *${nomeRemetente} escolheu ${novo.nome}!*


${novo.emoji} *${novo.nome}* — Nível ${novo.level}
❤️ HP: ${novo.hp}/${novo.maxHp}

🌟 Sua jornada Pokémon começou!` });
continue;
}

    if (textoLower === '/pokemons') { await enviarMsg(sock, chatId, { text: pokemon.team(remetenteId, nomeRemetente) }); continue; }
    if (textoLower === '/mapa') { await enviarMsg(sock, chatId, { text: pokemon.map(remetenteId, nomeRemetente) }); continue; }
    if (textoLower === '/help p' || textoLower === '/help pokemon') {
      await enviarMsg(sock, chatId, { text: `🐾 *AJUDA — POKÉMON BETA 0.1*\n\n/pokemon — seu perfil\n/choose 1, 2 ou 3 — escolher inicial\n/pokemons — sua equipe\n/mapa — localização atual\n/viajar — explorar a região\n/capturar — tentar capturar um Pokémon encontrado\n/shop — loja Pokémon\n/buy <número> — comprar da loja\n\n🪙 PokéCoins são usadas na loja.\n🚫 Grandes lendários e os trios ficam para atualizações futuras.` });
      continue;
    }

    if (isGroup && ehComandoRpg && rpg.isEnabled()) {
      const roleMap = {
        '/levels':'levels','/inimigos':'inimigos','/inimigo':'inimigos','/historia':'historia','/história':'historia','/inventario':'inventario','/inventário':'inventario','/battle':'battle'
      };

      if (roleMap[comando] && !['/rpg'].includes(comando)) rpg.setGroupRole(chatId, roleMap[comando]);

      if (comando === '/rpg') {
        rpg.activate(chatId);
        estado.alternarRpgNoGrupo(chatId);
        await enviarMsg(sock, chatId, { text:'⚔️ *RPG ativado nesta comunidade!*\n\n📊 Use */levels* em um grupo para torná-lo a área de níveis.\n👹 */inimigos* para a área de inimigos.\n📖 */historia* para a campanha.\n🎒 */inventario* para inventários.\n⚔️ */battle* para batalhas.' });
        continue;
      }

      if (comando === '/levels') {
        const p = rpg.playerProfile(remetenteId,nomeRemetente);
        const args=textoLimpo.split(/\s+/).slice(1).join(' ');
        if (args.toLowerCase()==='setup') { rpg.setGroupRole(chatId,'levels'); await enviarMsg(sock,chatId,{text:'📊 *Área de LEVELS configurada neste grupo!*'}); continue; }
        await enviarMsg(sock,chatId,{text:`📊 *LEVELS*\n\n👤 @${remetenteId.split('@')[0]}\n⭐ Nível: *${p.nivel}*\n✨ XP: *${p.xp}/${rpg.xpNecessario(p.nivel)}*\n❤️ HP: *${p.hp}/${p.maxHp}*`,mentions:[remetenteId]}); continue;
      }

      if (comando === '/inventario' || comando === '/inventário') {
        const inv=rpg.inventory(remetenteId,nomeRemetente); const itens=Object.entries(inv); await enviarMsg(sock,chatId,{text:`🎒 *INVENTÁRIO DE ${nomeRemetente}*\n\n${itens.length?itens.map(([k,v])=>`• ${k} ×${v}`).join('\n'):'Está vazio.'}`}); continue;
      }

      if (comando === '/inimigos' || comando === '/inimigo') {
        const args=textoLimpo.split(/\s+/).slice(1); if(args[0]?.toLowerCase()==='setup'){rpg.setGroupRole(chatId,'inimigos'); await enviarMsg(sock,chatId,{text:'👹 *Área de INIMIGOS configurada!*\n\nAdmin pode usar */criar inimigo Nome|HP|Dano|Velocidade*.'}); continue;}
        if(args[0]?.toLowerCase()==='spawn'){const e=rpg.generateEnemy(chatId); await enviarMsg(sock,chatId,{text:`🚨 *NOVO INIMIGO NA ÁREA!*\n\n👹 *${e.nome}*\n❤️ ${e.hp}/${e.maxHp} HP\n⚔️ Dano: ${e.dano}\n💨 Velocidade: ${e.velocidade}\n\nUse */battle* para iniciar a luta.`}); continue;}
        const lista=rpg.enemies(chatId); await enviarMsg(sock,chatId,{text:`👹 *INIMIGOS REGISTRADOS*\n\n${lista.length?lista.map(e=>`• ${e.nome} — ❤️ ${e.maxHp} HP — ⚔️ ${e.dano}`).join('\n'):'Nenhum ainda. Use */inimigos spawn* para o bot criar um.'}`}); continue;
      }

      if (comando === '/criar' && /^\/criar\s+inimigo\b/i.test(textoLimpo)) {
        const dados=textoLimpo.replace(/^\/criar\s+inimigo\s*/i,'').split('|').map(x=>x.trim()); const e=rpg.registerEnemy(chatId,{nome:dados[0],maxHp:Number(dados[1]),dano:Number(dados[2]),velocidade:Number(dados[3]),precisao:.75}); await enviarMsg(sock,chatId,{text:`👹 Inimigo criado!\n\n*${e.nome}* — ❤️ ${e.maxHp} HP — ⚔️ ${e.dano} dano — 💨 ${e.velocidade} velocidade`}); continue;
      }

      if (comando === '/party' && /^\/party\s+history/i.test(textoLimpo)) {
        const st=rpg.story(chatId); if(!st||!st.active){await enviarMsg(sock,chatId,{text:'📖 Nenhuma história está aberta neste grupo. Use */historia* primeiro.'});continue;} const party=([...new Set([remetenteId,...mencionado])]).map(id=>({id,nome:contatosCache[id]||id.split('@')[0]})); rpg.setStoryParty(chatId,party); await enviarMsg(sock,chatId,{text:`📖 *PARTY DA HISTÓRIA*\n\n${party.map((x,i)=>`${i+1}. @${x.id.split('@')[0]}`).join('\n')}\n\n⚔️ Esses aventureiros participarão da campanha!`,mentions:party.map(x=>x.id)}); continue;
      }

      if (comando === '/historia' || comando === '/história') {
        const args=textoLimpo.split(/\s+/).slice(1);
        const atual=rpg.story(chatId);
        if(args[0]?.toLowerCase()==='continuar' || args[0]?.toLowerCase()==='avançar' || args[0]?.toLowerCase()==='avancar'){
          if(!atual?.active || !atual.party?.length){await enviarMsg(sock,chatId,{text:'📖 Primeiro use */historia* e depois */party history* mencionando os aventureiros.'});continue;}
          const cenas=[
            '🌲 A trilha se divide em duas. Um brilho azul vem da esquerda, enquanto pegadas enormes seguem para a direita.',
            '🕯️ Vocês encontram uma ruína antiga. No centro há um baú coberto por símbolos que ninguém reconhece.',
            '🌧️ Uma tempestade começa. Ao longe, uma criatura observa o grupo antes de desaparecer na mata.',
            '⛰️ A floresta termina diante de uma caverna. De dentro vem um som grave e ameaçador.'
          ];
          const cena=cenas[Math.floor(Math.random()*cenas.length)];
          const ids=atual.party.map(id=>({id,nome:contatosCache[id]||id.split('@')[0]}));
          if(Math.random()<0.45){const e=rpg.generateEnemy(chatId);rpg.startBattle(chatId,e.id,ids);await enviarMsg(sock,chatId,{text:`📖 *A HISTÓRIA CONTINUA...*\n\n${cena}\n\n💥 De repente, *${e.nome}* aparece!\n❤️ ${e.hp}/${e.maxHp} HP\n\n⚔️ A batalha começou! Turno de @${ids[0].id.split('@')[0]}.\n1️⃣ Habilidade\n2️⃣ Corpo a corpo\n3️⃣ Poção`,mentions:[ids[0].id]});}
          else {const achados=['Poção de Cura','Poção de Cura','Cristal Arcano','Espada Misteriosa'];const item=achados[Math.floor(Math.random()*achados.length)];const ganhador=ids[Math.floor(Math.random()*ids.length)];rpg.addItem(ganhador.id,ganhador.nome,item,1);for(const id of ids)rpg.addXp(id.id,id.nome,10);await enviarMsg(sock,chatId,{text:`📖 *A HISTÓRIA CONTINUA...*\n\n${cena}\n\n🎁 @${ganhador.id.split('@')[0]} encontrou *${item}*!\n✨ Todos os aventureiros ganharam *+10 XP*.\n\nUse */historia continuar* para avançar novamente.`,mentions:ids.map(x=>x.id)});for(const levelsChat of rpg.allGroupIds('levels'))await enviarMsg(sock,levelsChat,{text:`✨ A party da história ganhou *+10 XP*! Os jogadores avançaram na aventura.`,mentions:ids.map(x=>x.id)});}
          continue;
        }
        rpg.storyStart(chatId,remetenteId); rpg.setGroupRole(chatId,'historia'); await enviarMsg(sock,chatId,{text:'📖 *UMA NOVA AVENTURA COMEÇA...*\n\n🌲 Os aventureiros chegam a uma floresta coberta por neblina. Entre as árvores, vocês ouvem um rugido distante.\n\n👥 Para entrar na aventura, use */party history* mencionando os jogadores.\n\n➡️ Depois use */historia continuar* para explorar a próxima cena.'}); continue;
      }

      if (comando === '/battle') {
        let b=rpg.battle(chatId); if(!b){const e=rpg.enemies(chatId)[0]||rpg.generateEnemy(chatId); const ids=mencionado.length?mencionado:[remetenteId]; b=rpg.startBattle(chatId,e.id,ids.map(id=>({id,nome:contatosCache[id]||id.split('@')[0]})));}
        const alvo=b.party[b.turn%b.party.length]; const e=b.enemy; await enviarMsg(sock,chatId,{text:`⚔️ *BATALHA!*\n\n👹 ${e.nome}\n❤️ ${e.hp}/${e.maxHp}\n\n🎮 Turno de @${alvo.id.split('@')[0]}\n\n1️⃣ Usar habilidade\n2️⃣ Atacar corpo a corpo\n3️⃣ Usar poção\n\nResponda com *1*, *2* ou *3*.`,mentions:[alvo.id]}); continue;
      }
    }

    if (isGroup && rpg.isEnabled() && rpg.battle(chatId) && textoLimpo.trim()) {
      const b=rpg.battle(chatId); const alvo=b.party[b.turn%b.party.length];
      if(alvo.id===remetenteId){
        const p=rpg.playerProfile(remetenteId,nomeRemetente);
        const pend=rpgPendencias[chaveEspera];
        let dano=0, texto='';

        if(pend?.tipo==='habilidade' && /^[0-9]+$/.test(textoLimpo)){
          const idx=Number(textoLimpo)-1; const h=p.habilidades[idx]; delete rpgPendencias[chaveEspera];
          if(!h){await enviarMsg(sock,chatId,{text:'❌ Essa habilidade não existe. Escolha um número válido.'});continue;}
          if(Math.random()>h.precisao){texto=`💨 ${b.enemy.nome} desviou da habilidade *${h.nome}*!`;}
          else{dano=h.dano; b.enemy.hp=Math.max(0,b.enemy.hp-dano); texto=`✨ @${remetenteId.split('@')[0]} usou *${h.nome}* e causou *${dano} de dano*!`;}
        } else if(pend?.tipo==='pocao' && /^[0-9]+$/.test(textoLimpo)){
          const idx=Number(textoLimpo)-1; const alvoP=b.party[idx]; delete rpgPendencias[chaveEspera];
          if(!alvoP){await enviarMsg(sock,chatId,{text:'❌ Jogador inválido.'});continue;}
          if(!rpg.useItem(remetenteId,nomeRemetente,'Poção de Cura')){texto='🧪 Você não possui Poção de Cura.';}
          else{const tp=rpg.playerProfile(alvoP.id,alvoP.nome); tp.hp=Math.min(tp.maxHp,tp.hp+30); texto=`🧪 @${remetenteId.split('@')[0]} usou uma Poção de Cura em @${alvoP.id.split('@')[0]} e recuperou 30 HP!`;}
        } else if(/^[123]$/.test(textoLimpo)){
          if(textoLimpo==='1'){
            if(p.habilidades.length>1){rpgPendencias[chaveEspera]={tipo:'habilidade'}; await enviarMsg(sock,chatId,{text:`✨ *Escolha a habilidade de @${remetenteId.split('@')[0]}:*\n\n${p.habilidades.map((h,i)=>`${i+1}️⃣ ${h.nome} — ${h.dano} dano — ${Math.round(h.precisao*100)}% precisão`).join('\n')}`,mentions:[remetenteId]});continue;}
            const h=p.habilidades[0]; if(Math.random()>h.precisao)texto=`💨 ${b.enemy.nome} desviou da habilidade *${h.nome}*!`; else{dano=h.dano;b.enemy.hp=Math.max(0,b.enemy.hp-dano);texto=`✨ @${remetenteId.split('@')[0]} usou *${h.nome}* e causou *${dano} de dano*!`;}
          } else if(textoLimpo==='2'){
            dano=8+p.nivel*3; if(Math.random()>.82)texto=`💨 ${b.enemy.nome} desviou do ataque de @${remetenteId.split('@')[0]}!`; else{b.enemy.hp=Math.max(0,b.enemy.hp-dano);texto=`⚔️ @${remetenteId.split('@')[0]} causou *${dano} de dano* em ${b.enemy.nome}!`};
          } else {
            if(b.party.length>1){rpgPendencias[chaveEspera]={tipo:'pocao'}; await enviarMsg(sock,chatId,{text:`🧪 *Em quem quer usar a Poção de Cura?*\n\n${b.party.map((x,i)=>`${i+1}️⃣ @${x.id.split('@')[0]}`).join('\n')}`,mentions:b.party.map(x=>x.id)});continue;}
            if(!rpg.useItem(remetenteId,nomeRemetente,'Poção de Cura'))texto='🧪 Você não possui Poção de Cura.';else{p.hp=Math.min(p.maxHp,p.hp+30);texto=`🧪 @${remetenteId.split('@')[0]} usou uma Poção de Cura e recuperou 30 HP!`;}
          }
        } else continue;

        if(b.enemy.hp<=0){const recompensa=rpg.addXp(remetenteId,nomeRemetente,25);p.vitorias++;rpg.endBattle(chatId);await enviarMsg(sock,chatId,{text:`${texto}\n\n🏆 *${b.enemy.nome} foi derrotado!*\n✨ @${remetenteId.split('@')[0]} ganhou *+25 XP*!`,mentions:[remetenteId]});for(const levelsChat of rpg.allGroupIds('levels')){await enviarMsg(sock,levelsChat,{text:`✨ @${remetenteId.split('@')[0]} ganhou *+25 XP*! Agora está com *${recompensa.player.xp} XP* no nível *${recompensa.player.nivel}*.`,mentions:[remetenteId]});if(recompensa.subiu)await enviarMsg(sock,levelsChat,{text:`🎉 @${remetenteId.split('@')[0]} *SUBIU DE NÍVEL!* Agora é nível *${recompensa.nivelNovo}*!`,mentions:[remetenteId]});}continue;}
        const ataque=b.enemy.ataques[Math.floor(Math.random()*b.enemy.ataques.length)]; if(Math.random()<=ataque.precisao){p.hp=Math.max(0,p.hp-ataque.dano);texto+=`\n\n👹 ${b.enemy.nome} usou *${ataque.nome}* e causou *${ataque.dano} dano*!`;}else texto+=`\n\n💨 ${b.enemy.nome} tentou atacar, mas errou!`; if(p.hp<=0){p.hp=1; rpg.addXp(remetenteId,nomeRemetente,5);texto+=`\n\n💀 @${remetenteId.split('@')[0]} caiu, mas foi salvo com 1 HP!`;}
        b.turn++; const prox=b.party[b.turn%b.party.length]; await enviarMsg(sock,chatId,{text:`${texto}\n\n❤️ @${remetenteId.split('@')[0]}: ${p.hp}/${p.maxHp} HP\n\n🎮 Turno de @${prox.id.split('@')[0]}\n1️⃣ Habilidade\n2️⃣ Corpo a corpo\n3️⃣ Poção`,mentions:[remetenteId,prox.id]}); continue;
      }
    }

    if (textoLower === '/cancel fig') {
      let cancelou = false;
      if (aguardandoFoto[chaveEspera]) {
        clearTimeout(aguardandoFoto[chaveEspera]);
        delete aguardandoFoto[chaveEspera];
        cancelou = true;
      }
      if (aguardandoEscolhaFormato[chaveEspera]) {
        clearTimeout(aguardandoEscolhaFormato[chaveEspera].timeoutHandle);
        delete aguardandoEscolhaFormato[chaveEspera];
        cancelou = true;
      }
      await enviarMsg(sock, chatId, {
        text: cancelou ? '🛑 Criação da figurinha cancelada.\n\nPara começar novamente, use */create fig*.' : 'ℹ️ Você não tem uma criação de figurinha em andamento.'
      });
      continue;
    }

    if (textoLower === '/cancel pack') {
      if (aguardandoPack[chaveEspera]) {
        clearTimeout(aguardandoPack[chaveEspera].timeoutHandle);
        delete aguardandoPack[chaveEspera];
        await enviarMsg(sock, chatId, { text: '🛑 Criação do pack cancelada.\n\nPara começar novamente, use */create pack*.' });
      } else {
        await enviarMsg(sock, chatId, { text: 'ℹ️ Você não tem um pack em criação.' });
      }
      continue;
    }

    if (textoLower === '/create pack') {
      if (aguardandoPack[chaveEspera]) {
        clearTimeout(aguardandoPack[chaveEspera].timeoutHandle);
      }
      aguardandoPack[chaveEspera] = {
        fase: 'quantidade',
        total: 0,
        nomePack: '',
        packId: '',
        figurinhas: [],
        filaMidias: [],
        processandoMidia: false,
        timeoutHandle: setTimeout(() => {
          delete aguardandoPack[chaveEspera];
        }, 10 * 60 * 1000),
      };

      await enviarMsg(sock, chatId, {
        text: '📦 *Criar Pack de Figurinhas*\n\nQuantas figurinhas você quer no pack?\nDigite um número de *1 a 50*.\n\nPara cancelar: */cancel pack*',
      });
      continue;
    }

    if (aguardandoPack[chaveEspera]?.fase === 'quantidade') {
      const quantidade = Number(textoLimpo);

      if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 50) {
        await enviarMsg(sock, chatId, { text: '❌ Digite somente um número inteiro de *1 a 50*. Exemplo: *10*.' });
        continue;
      }

      const sessaoPack = aguardandoPack[chaveEspera];
      clearTimeout(sessaoPack.timeoutHandle);
      sessaoPack.fase = 'nome';
      sessaoPack.total = quantidade;
      sessaoPack.figurinhas = [];
      sessaoPack.timeoutHandle = setTimeout(() => {
        delete aguardandoPack[chaveEspera];
      }, 10 * 60 * 1000);

      await enviarMsg(sock, chatId, {
        text: `✅ Beleza! Vou criar um pack com *${quantidade} figurinha(s)*.\n\nAgora escolha o *nome do pack* e envie somente o nome em uma mensagem. 📦\n\nExemplo: *Meu Pack de Memes*\n\n🛑 Para cancelar: */cancel pack*`,
      });
      continue;
    }

    if (aguardandoPack[chaveEspera]?.fase === 'nome') {
      const nomePack = textoLimpo.trim();
      if (!nomePack || nomePack.length < 1) {
        await enviarMsg(sock, chatId, { text: '❌ Digite um nome para o pack. Exemplo: *Meu Pack de Memes*.' });
        continue;
      }

      const sessaoPack = aguardandoPack[chaveEspera];
      clearTimeout(sessaoPack.timeoutHandle);
      sessaoPack.nomePack = nomePack.slice(0, 100);
      sessaoPack.packId = `cogb-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      sessaoPack.fase = 'fotos';
      sessaoPack.timeoutHandle = setTimeout(() => {
        delete aguardandoPack[chaveEspera];
      }, 10 * 60 * 1000);

      await enviarMsg(sock, chatId, {
        text: `📦 Nome definido: *${sessaoPack.nomePack}*\n\nAgora mande as *${sessaoPack.total} fotos ou vídeos*, um por vez. 📸🎬\nO bot vai transformar todas em figurinhas e montar o pack com esse nome.\n\n📊 Progresso: *0/${sessaoPack.total}*\n🛑 Para cancelar: */cancel pack*`,
      });
      continue;
    }

    const adminCfg = numeroBaseJid(ADMIN_NUMBER);
    const remetenteBase = numeroBaseJid(remetenteId);
    const altBase = numeroBaseJid(msg.key?.participantAlt || msg.key?.remoteJidAlt || '');
    const donoRegistrado = estado.obterDono();
    const ehAdmin = Boolean(adminCfg) && (
      remetenteBase === adminCfg ||
      altBase === adminCfg ||
      (donoRegistrado && remetenteId === donoRegistrado) ||
      remetenteBase.endsWith(adminCfg.slice(-8)) ||
      altBase.endsWith(adminCfg.slice(-8))
    );

    if (!isGroup && ehAdmin) {
      const grupoPendente = estado.proximoDaFila();
      if (grupoPendente) {
        const resposta = texto.trim().toLowerCase();
        const respostasSim = ['sim', 's', 'autorizo', 'autorizado', 'pode', 'aceito', 'aceitar', 'ok'];
        const respostasNao = ['não', 'nao', 'n', 'negar', 'negado', 'recusar', 'recuso'];

        if (respostasSim.includes(resposta)) {
          estado.definirStatusGrupo(grupoPendente, 'autorizado');
          estado.removerDaFila(grupoPendente);
          try {
            await enviarMsg(sock, grupoPendente, { text: MENSAGEM_GRUPO_ATIVADO });
          } catch (err) {
            console.log('Erro ao avisar grupo autorizado:', err.message);
          }
          await enviarMsg(sock, chatId, { text: '✅ Autorizado! Já ativei minhas funções nesse grupo.' });
          continue;
        }

        if (respostasNao.includes(resposta)) {
          estado.definirStatusGrupo(grupoPendente, 'negado');
          estado.removerDaFila(grupoPendente);
          try {
            await enviarMsg(sock, grupoPendente, { text: MENSAGEM_GRUPO_RECUSADO });
            await sock.groupLeave(grupoPendente);
          } catch (err) {
            console.log('Erro ao sair do grupo:', err.message);
          }
          await enviarMsg(sock, chatId, { text: '🚫 Beleza, recusei e já saí do grupo automaticamente.' });
          continue;
        }
      }
    }

    if (!isGroup) {
      if (!estado.jaRecebeuBoasVindas(remetenteId)) {
        estado.marcarBoasVindas(remetenteId);
        estado.marcarAvisoConvert(remetenteId);
        await enviarMsg(sock, chatId, { text: MENSAGEM_BOAS_VINDAS_PV });
      } else if (!estado.jaFoiAvisadoConvert(remetenteId)) {
        estado.marcarAvisoConvert(remetenteId);
        await enviarMsg(sock, chatId, { text: MENSAGEM_NOVA_FUNCAO_CONVERT });
      }
    }

    if (texto.trim().toLowerCase() === '/menu') {
      await enviarMsg(sock, chatId, { text: MENSAGEM_MENU });
      continue;
    }

  } catch (erroMsg) {
    console.error('⚠️ Erro isolado:', erroMsg?.message || erroMsg);
  } finally {
    comandosEmExecucao = Math.max(0, comandosEmExecucao - 1);
  }
}


});
}

iniciarBot();
