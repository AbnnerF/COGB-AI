const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

async function criarFigurinha(buffer, opcoes = {}) {
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Buffer de mídia vazio ou inválido');
  }

  const tmpDir = os.tmpdir();
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const extEntrada = opcoes.animada ? 'mp4' : 'img';
  const entradaPath = path.join(tmpDir, `fig-in-${id}.${extEntrada}`);
  const saidaPath = path.join(tmpDir, `fig-out-${id}.webp`);

  try {
    await fs.promises.writeFile(entradaPath, buffer);

    const args = opcoes.animada
      ? [
          '-y',
          '-i',
          entradaPath,
          '-t',
          '8',
          '-vf',
          'fps=12,scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
          '-vcodec',
          'libwebp',
          '-lossless',
          '0',
          '-compression_level',
          '4',
          '-q:v',
          '50',
          '-loop',
          '0',
          '-preset',
          'default',
          '-an',
          '-vsync',
          '0',
          saidaPath,
        ]
      : [
          '-y',
          '-i',
          entradaPath,
          '-vf',
          'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
          '-vcodec',
          'libwebp',
          '-lossless',
          '0',
          '-compression_level',
          '4',
          '-q:v',
          '65',
          '-preset',
          'picture',
          saidaPath,
        ];

    await execFileAsync('ffmpeg', args, { timeout: 30000 });
    return await fs.promises.readFile(saidaPath);
  } catch (err) {
    console.error('❌ [ERRO FIGURINHA]:', err?.stack || err);
    throw err;
  } finally {
    for (const arquivo of [entradaPath, saidaPath]) {
      try {
        await fs.promises.unlink(arquivo);
      } catch (_) {}
    }
  }
}

async function extrairAudio(videoBuffer) {
  if (!videoBuffer || !Buffer.isBuffer(videoBuffer) || videoBuffer.length === 0) {
    throw new Error('Buffer de vídeo vazio ou inválido');
  }

  const tmpDir = os.tmpdir();
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const entradaPath = path.join(tmpDir, `vid-in-${id}.mp4`);
  const saidaPath = path.join(tmpDir, `aud-out-${id}.mp3`);

  try {
    await fs.promises.writeFile(entradaPath, videoBuffer);

    const args = [
      '-y',
      '-i',
      entradaPath,
      '-vn',
      '-acodec',
      'libmp3lame',
      '-ab',
      '128k',
      '-ar',
      '44100',
      saidaPath,
    ];

    await execFileAsync('ffmpeg', args, { timeout: 30000 });
    return await fs.promises.readFile(saidaPath);
  } catch (err) {
    console.error('❌ [ERRO EXTRAIR AUDIO]:', err?.stack || err);
    throw err;
  } finally {
    for (const arquivo of [entradaPath, saidaPath]) {
      try {
        await fs.promises.unlink(arquivo);
      } catch (_) {}
    }
  }
}

module.exports = { criarFigurinha, extrairAudio };
