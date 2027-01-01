const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const sharp = require('sharp');

const execFileAsync = promisify(execFile);

function criarArquivoTemp(ext) {
  return path.join(
    os.tmpdir(),
    `chaim_sticker_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`
  );
}

function removerArquivoSeguro(caminho) {
  if (!caminho) return;
  try {
    if (fs.existsSync(caminho)) fs.unlinkSync(caminho);
  } catch (_) {}
}

async function criarFigurinha(bufferMidia, opcoes = {}) {
  const animada = Boolean(opcoes.animada);

  if (!animada) {
    return sharp(bufferMidia, { animated: false })
      .resize(512, 512, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .webp({ quality: 85 })
      .toBuffer();
  }

  const entrada = criarArquivoTemp('.mp4');
  const saidaWebp = criarArquivoTemp('.webp');
  fs.writeFileSync(entrada, bufferMidia);

  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        entrada,
        '-t',
        '6',
        '-vf',
        'scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,fps=12',
        '-c:v',
        'libwebp',
        '-loop',
        '0',
        '-preset',
        'default',
        '-an',
        '-vsync',
        '0',
        saidaWebp,
      ],
      { timeout: 30000 }
    );

    const webpBuf = fs.readFileSync(saidaWebp);
    if (!webpBuf.length) {
      throw new Error('Figurinha animada vazia.');
    }
    return webpBuf;
  } finally {
    removerArquivoSeguro(entrada);
    removerArquivoSeguro(saidaWebp);
  }
}

async function extrairAudio(bufferVideo) {
  const entrada = criarArquivoTemp('.mp4');
  const saidaMp3 = criarArquivoTemp('.mp3');
  fs.writeFileSync(entrada, bufferVideo);

  try {
    await execFileAsync(
      'ffmpeg',
      ['-y', '-i', entrada, '-vn', '-acodec', 'libmp3lame', '-q:a', '4', saidaMp3],
      { timeout: 30000 }
    );

    const mp3Buf = fs.readFileSync(saidaMp3);
    if (!mp3Buf.length) {
      throw new Error('Áudio extraído ficou vazio.');
    }
    return mp3Buf;
  } finally {
    removerArquivoSeguro(entrada);
    removerArquivoSeguro(saidaMp3);
  }
}

module.exports = {
  criarFigurinha,
  extrairAudio,
};
