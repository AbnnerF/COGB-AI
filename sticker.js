const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const webp = require('node-webpmux');

const DURACAO_MAXIMA_FIGURINHA = 10;

function ehDesproporcional(dimensoes) {
if (!dimensoes || !dimensoes.width || !dimensoes.height) return false;
const razao = Math.max(dimensoes.width, dimensoes.height) / Math.min(dimensoes.width, dimensoes.height);
return razao > 2.5;
}

async function obterDimensoes(bufferMidia) {
try {
const tempIn = path.join(os.tmpdir(), dim-${Date.now()}.tmp);
fs.writeFileSync(tempIn, bufferMidia);
const { stdout } = await execFileAsync('ffprobe', [
'-v', 'error',
'-select_streams', 'v:0',
'-show_entries', 'stream=width,height',
'-of', 'json',
tempIn
]);
try { fs.unlinkSync(tempIn); } catch (_) {}
const dados = JSON.parse(stdout);
const stream = dados.streams?.[0];
if (stream && stream.width && stream.height) {
return { width: stream.width, height: stream.height };
}
} catch (err) {
console.log('Erro no ffprobe ao obter dimensões:', err.message);
}
return { width: 512, height: 512 };
}

async function obterDuracao(bufferVideo) {
try {
const tempIn = path.join(os.tmpdir(), dur-${Date.now()}.tmp);
fs.writeFileSync(tempIn, bufferVideo);
const { stdout } = await execFileAsync('ffprobe', [
'-v', 'error',
'-show_entries', 'format=duration',
'-of', 'json',
tempIn
]);
try { fs.unlinkSync(tempIn); } catch (_) {}
const dados = JSON.parse(stdout);
const duracao = Number(dados.format?.duration);
if (!isNaN(duracao)) return duracao;
} catch (err) {
console.log('Erro ao obter duração do vídeo:', err.message);
}
return 0;
}

async function adicionarMetadados(bufferWebp, nomeFigurinha, opcoes = {}) {
try {
const img = new webp.Image();
const dados = {
'sticker-pack-id': opcoes.packId || Date.now().toString(),
'sticker-pack-name': nomeFigurinha || 'Chaim-Bot Pack',
'sticker-pack-publisher': opcoes.publisher || 'COGB-AI',
emojis: opcoes.emojis || ['🙂'],
};
const exifAttr = Buffer.from([
0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57,
0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
]);
const jsonBuffer = Buffer.from(JSON.stringify(dados), 'utf8');
const exif = Buffer.concat([exifAttr, jsonBuffer]);
exif.writeUIntLE(jsonBuffer.length, 14, 4);

await img.load(bufferWebp);
img.exif = exif;
return await img.save(null);


} catch (err) {
console.log('Erro ao adicionar metadados EXIF:', err.message);
return bufferWebp;
}
}

async function converterParaWebp(bufferImagem, modo = 'recortada') {
const tempIn = path.join(os.tmpdir(), in-${Date.now()}.tmp);
const tempOut = path.join(os.tmpdir(), out-${Date.now()}.webp);
fs.writeFileSync(tempIn, bufferImagem);

let filter = 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=transparent';
if (modo === 'recortada') {
filter = 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512';
} else if (modo === 'esticada') {
filter = 'scale=512:512';
}

try {
await execFileAsync('ffmpeg', [
'-y',
'-i', tempIn,
'-vcodec', 'libwebp',
'-vf', filter,
'-loop', '0',
'-preset', 'default',
'-an',
'-vsync', '0',
tempOut
]);
const bufferWebp = fs.readFileSync(tempOut);
try { fs.unlinkSync(tempIn); } catch () {}
try { fs.unlinkSync(tempOut); } catch () {}
return bufferWebp;
} catch (err) {
try { fs.unlinkSync(tempIn); } catch () {}
try { fs.unlinkSync(tempOut); } catch () {}
throw new Error('Falha ao converter imagem para webp: ' + err.message);
}
}

async function converterVideoParaWebp(bufferVideo, modo = 'recortada') {
const tempIn = path.join(os.tmpdir(), vin-${Date.now()}.tmp);
const tempOut = path.join(os.tmpdir(), vout-${Date.now()}.webp);
fs.writeFileSync(tempIn, bufferVideo);

let filter = 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=transparent';
if (modo === 'recortada') {
filter = 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512';
} else if (modo === 'esticada') {
filter = 'scale=512:512';
}

try {
await execFileAsync('ffmpeg', [
'-y',
'-t', String(DURACAO_MAXIMA_FIGURINHA),
'-i', tempIn,
'-vcodec', 'libwebp',
'-vf', ${filter},fps=15,
'-loop', '0',
'-preset', 'default',
'-an',
'-vsync', '0',
'-q:v', '50',
tempOut
]);
const bufferWebp = fs.readFileSync(tempOut);
try { fs.unlinkSync(tempIn); } catch () {}
try { fs.unlinkSync(tempOut); } catch () {}
return bufferWebp;
} catch (err) {
try { fs.unlinkSync(tempIn); } catch () {}
try { fs.unlinkSync(tempOut); } catch () {}
throw new Error('Falha ao converter vídeo para webp animado: ' + err.message);
}
}

async function criarFigurinhaDeImagem(bufferImagem, legenda = '', modo = 'recortada', opcoes = {}) {
try {
const webpBuffer = await converterParaWebp(bufferImagem, modo);
return await adicionarMetadados(webpBuffer, legenda, opcoes);
} catch (err) {
console.log('Erro ao criar figurinha de imagem:', err.message);
return null;
}
}

async function criarFigurinhaAnimada(bufferVideo, legenda = '', modo = 'recortada', opcoes = {}) {
try {
const webpBuffer = await converterVideoParaWebp(bufferVideo, modo);
return await adicionarMetadados(webpBuffer, legenda, opcoes);
} catch (err) {
console.log('Erro ao criar figurinha animada:', err.message);
return null;
}
}

module.exports = {
criarFigurinhaDeImagem,
criarFigurinhaAnimada,
adicionarMetadados,
obterDimensoes,
obterDuracao,
ehDesproporcional,
DURACAO_MAXIMA_FIGURINHA,
};
