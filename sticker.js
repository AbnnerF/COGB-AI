const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

// Insira aqui as funções de figurinhas já existentes no seu projeto,
// e certifique-se de atualizar a função de download do YouTube/Áudio abaixo:

async function baixarAudioDoYoutube(url) {
  if (!url) return null;
  
  try {
    const tmpDir = os.tmpdir();
    const outputTemplate = path.join(tmpDir, `audio_${Date.now()}.mp3`);
    const cacheDir = path.join(tmpDir, 'yt-dlp-cache');

    const args = [
      '--extract-audio',
      '--audio-format', 'mp3',
      '--audio-quality', '192',
      '--output', outputTemplate,
      '--cache-dir', cacheDir,
      '--force-ipv4',
      '--no-playlist',
      url
    ];

    if (fs.existsSync('cookies.txt')) {
      args.push('--cookies', 'cookies.txt');
    }

    await execFileAsync('yt-dlp', args, {
      timeout: 90000,
      env: { ...process.env, XDG_CACHE_HOME: tmpDir }
    });

    if (fs.existsSync(outputTemplate)) {
      const buffer = fs.readFileSync(outputTemplate);
      try { fs.unlinkSync(outputTemplate); } catch (_) {}
      return buffer;
    }

    return null;
  } catch (err) {
    console.log('Erro no yt-dlp em sticker.js:', err.message);
    return null;
  }
}

// Certifique-se de exportar todas as funções necessárias no final do arquivo:
module.exports = {
  baixarAudioDoYoutube,
  // ... (mantenha as outras exportações do seu sticker.js atual)
};
