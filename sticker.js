const { exec, execFile } = require('child_process');
const { promisify } = require('util');
const fs = require('fs');
const path = require('path');
const os = require('os');
const webp = require('node-webpmux');

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);
const PASTA_TEMP = process.env.COGB_TMP_DIR
  ? path.resolve(process.env.COGB_TMP_DIR)
  : path.join(os.tmpdir(), 'cogb-ai-sticker-tmp');

function garantirPastaTemp() {
  if (!fs.existsSync(PASTA_TEMP)) fs.mkdirSync(PASTA_TEMP, { recursive: true });
}

const FILTROS = {
  recortada: 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512',
  original: 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=white@0',
  esticada: 'scale=512:512',
};

async function obterDimensoes(bufferImagem) {
  garantirPastaTemp();
  const caminho = path.join(PASTA_TEMP, `${Date.now()}-${Math.floor(Math.random() * 10000)}-dim.jpg`);
  try {
    fs.writeFileSync(caminho, bufferImagem);
    const { stdout } = await execAsync(
      `ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0 "${caminho}"`
    );
    const [largura, altura] = stdout.trim().split(',').map(Number);
    return { largura, altura };
  } finally {
    if (fs.existsSync(caminho)) fs.unlinkSync(caminho);
  }
}

function ehDesproporcional({ largura, altura } = {}) {
  if (!largura || !altura) return false;
  const proporcao = largura / altura;
  return Math.abs(proporcao - 1) > 0.02;
}

async function converterParaWebp(bufferImagem, modo = 'recortada') {
  garantirPastaTemp();
  const nomeArquivo = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const caminhoEntrada = path.join(PASTA_TEMP, `${nomeArquivo}.jpg`);
  const caminhoSaida = path.join(PASTA_TEMP, `${nomeArquivo}.webp`);
  const filtro = FILTROS[modo] || FILTROS.recortada;

  try {
    fs.writeFileSync(caminhoEntrada, bufferImagem);
    await execAsync(
      `ffmpeg -y -i "${caminhoEntrada}" -vf "${filtro}" -vcodec libwebp -q:v 60 "${caminhoSaida}"`
    );
    return fs.readFileSync(caminhoSaida);
  } finally {
    if (fs.existsSync(caminhoEntrada)) fs.unlinkSync(caminhoEntrada);
    if (fs.existsSync(caminhoSaida)) fs.unlinkSync(caminhoSaida);
  }
}

async function adicionarMetadados(bufferWebp, nomeFigurinha, opcoes = {}) {
  const img = new webp.Image();
  const dados = {
    'sticker-pack-id': opcoes.packId || Date.now().toString(),
    'sticker-pack-name': nomeFigurinha || 'Figurinha',
    'sticker-pack-publisher': opcoes.publisher || 'Chaim-Bot',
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
  return img.save(null);
}

async function gerarFigurinha(descricao) {
  try {
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(descricao)}?width=512&height=512&nologo=true`;
    const resposta = await fetch(url);
    if (!resposta.ok) return null;
    const bufferImagem = Buffer.from(await resposta.arrayBuffer());
    const webpBuffer = await converterParaWebp(bufferImagem);
    return adicionarMetadados(webpBuffer, descricao);
  } catch (err) {
    console.log('Erro ao gerar figurinha:', err.message);
    return null;
  }
}

async function criarFigurinhaDeImagem(bufferImagem, legenda, modo = 'recortada', opcoes = {}) {
  try {
    const webpBuffer = await converterParaWebp(bufferImagem, modo);
    return adicionarMetadados(webpBuffer, legenda, opcoes);
  } catch (err) {
    console.log('Erro ao criar figurinha da imagem:', err.message);
    return null;
  }
}

const DURACAO_MAXIMA_FIGURINHA = 5;

async function obterDuracao(bufferVideo) {
  garantirPastaTemp();
  const caminho = path.join(PASTA_TEMP, `${Date.now()}-${Math.floor(Math.random() * 10000)}-dur.mp4`);
  try {
    fs.writeFileSync(caminho, bufferVideo);
    const { stdout } = await execAsync(
      `ffprobe -v error -show_entries format=duration -of csv=p=0 "${caminho}"`
    );
    return parseFloat(stdout.trim());
  } finally {
    if (fs.existsSync(caminho)) fs.unlinkSync(caminho);
  }
}

const FILTROS_VIDEO = {
  recortada: 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512,fps=15',
  original: 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=white@0,fps=15',
  esticada: 'scale=512:512,fps=15',
};

async function criarFigurinhaAnimada(bufferVideo, legenda, modo = 'recortada', opcoes = {}) {
  garantirPastaTemp();
  const nomeArquivo = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const caminhoEntrada = path.join(PASTA_TEMP, `${nomeArquivo}.mp4`);
  const caminhoSaida = path.join(PASTA_TEMP, `${nomeArquivo}.webp`);
  const filtro = FILTROS_VIDEO[modo] || FILTROS_VIDEO.recortada;

  try {
    fs.writeFileSync(caminhoEntrada, bufferVideo);
    await execAsync(
      `ffmpeg -y -i "${caminhoEntrada}" -t ${DURACAO_MAXIMA_FIGURINHA} -vf "${filtro}" -loop 0 -an -vsync 0 -vcodec libwebp -q:v 50 -preset default "${caminhoSaida}"`
    );
    const webpBuffer = fs.readFileSync(caminhoSaida);
    return adicionarMetadados(webpBuffer, legenda, opcoes);
  } catch (err) {
    console.log('Erro ao criar figurinha animada:', err.message);
    return null;
  } finally {
    if (fs.existsSync(caminhoEntrada)) fs.unlinkSync(caminhoEntrada);
    if (fs.existsSync(caminhoSaida)) fs.unlinkSync(caminhoSaida);
  }
}

async function converterFigurinhaParaImagem(bufferWebp) {
  garantirPastaTemp();
  const nomeArquivo = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const caminhoEntrada = path.join(PASTA_TEMP, `${nomeArquivo}.webp`);
  const caminhoSaida = path.join(PASTA_TEMP, `${nomeArquivo}.png`);

  try {
    fs.writeFileSync(caminhoEntrada, bufferWebp);
    try {
      await execAsync(`dwebp "${caminhoEntrada}" -o "${caminhoSaida}"`);
    } catch (erroDwebp) {
      const primeiroFrame = path.join(PASTA_TEMP, `${nomeArquivo}-frame.webp`);
      try {
        await execAsync(`webpmux -get frame 1 "${caminhoEntrada}" -o "${primeiroFrame}"`);
        await execAsync(`dwebp "${primeiroFrame}" -o "${caminhoSaida}"`);
      } finally {
        if (fs.existsSync(primeiroFrame)) fs.unlinkSync(primeiroFrame);
      }
    }
    return fs.readFileSync(caminhoSaida);
  } catch (err) {
    console.log('Erro ao converter figurinha em imagem:', err.message);
    return null;
  } finally {
    if (fs.existsSync(caminhoEntrada)) fs.unlinkSync(caminhoEntrada);
    if (fs.existsSync(caminhoSaida)) fs.unlinkSync(caminhoSaida);
  }
}

async function converterFigurinhaParaVideo(bufferWebp) {
  garantirPastaTemp();
  const idPasta = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const pastaFrames = path.join(PASTA_TEMP, `frames-${idPasta}`);
  const caminhoEntrada = path.join(PASTA_TEMP, `${idPasta}.webp`);
  const caminhoSaida = path.join(PASTA_TEMP, `${idPasta}.mp4`);

  try {
    fs.mkdirSync(pastaFrames, { recursive: true });
    fs.writeFileSync(caminhoEntrada, bufferWebp);

    const { stdout: info } = await execAsync(`webpmux -info "${caminhoEntrada}"`);
    const match = info.match(/Number of frames:\s*(\d+)/i);
    const totalQuadros = match ? parseInt(match[1], 10) : 0;

    if (!totalQuadros) return null;

    for (let i = 1; i <= totalQuadros; i++) {
      const quadroWebp = path.join(pastaFrames, `q${i}.webp`);
      const quadroPng = path.join(pastaFrames, `q${String(i).padStart(4, '0')}.png`);
      await execAsync(`webpmux -get frame ${i} "${caminhoEntrada}" -o "${quadroWebp}"`);
      await execAsync(`dwebp "${quadroWebp}" -o "${quadroPng}"`);
    }

    await execAsync(
      `ffmpeg -y -framerate 15 -i "${pastaFrames}/q%04d.png" -movflags faststart -pix_fmt yuv420p ` +
        `-vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" "${caminhoSaida}"`
    );

    return fs.readFileSync(caminhoSaida);
  } catch (err) {
    console.log('Erro ao converter figurinha em vídeo:', err.message);
    return null;
  } finally {
    if (fs.existsSync(caminhoEntrada)) fs.unlinkSync(caminhoEntrada);
    if (fs.existsSync(caminhoSaida)) fs.unlinkSync(caminhoSaida);
    if (fs.existsSync(pastaFrames)) fs.rmSync(pastaFrames, { recursive: true, force: true });
  }
}

async function converterVideoParaAudio(bufferVideo) {
  garantirPastaTemp();
  const nomeArquivo = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const caminhoEntrada = path.join(PASTA_TEMP, `${nomeArquivo}.mp4`);
  const caminhoSaida = path.join(PASTA_TEMP, `${nomeArquivo}.mp3`);

  try {
    fs.writeFileSync(caminhoEntrada, bufferVideo);
    await execAsync(`ffmpeg -y -i "${caminhoEntrada}" -vn -acodec libmp3lame -q:a 2 "${caminhoSaida}"`);
    return fs.readFileSync(caminhoSaida);
  } catch (err) {
    console.log('Erro ao converter vídeo em áudio:', err.message);
    return null;
  } finally {
    if (fs.existsSync(caminhoEntrada)) fs.unlinkSync(caminhoEntrada);
    if (fs.existsSync(caminhoSaida)) fs.unlinkSync(caminhoSaida);
  }
}

async function baixarAudioDoYoutube(url) {
  if (!url) return null;
  garantirPastaTemp();
  const nomeBase = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const caminhoSaida = path.join(PASTA_TEMP, `${nomeBase}.mp3`);
  const modelo = path.join(PASTA_TEMP, `${nomeBase}.%(ext)s`);
  const cacheDir = path.join(os.tmpdir(), 'yt-dlp-cache');

  // Copia cookies.txt para /tmp para evitar erro Read-only file system no /app
  const cookiesOriginal = path.join(__dirname, 'cookies.txt');
  const cookiesTemp = path.join(PASTA_TEMP, `${nomeBase}-cookies.txt`);
  let cookiesArg = [];
  if (fs.existsSync(cookiesOriginal)) {
    try {
      fs.copyFileSync(cookiesOriginal, cookiesTemp);
      cookiesArg = ['--cookies', cookiesTemp];
    } catch (_) {}
  }

  const execEnv = {
    ...process.env,
    XDG_CACHE_HOME: os.tmpdir(),
    HOME: os.tmpdir(),
  };

  try {
    const baseArgs = [
      '--no-warnings',
      '--no-playlist',
      '--extract-audio',
      '--audio-format', 'mp3',
      '--audio-quality', '5',
      '--force-ipv4',
      '--no-check-certificates',
      '--cache-dir', cacheDir,
      ...cookiesArg,
      '--output', modelo,
    ];
    try {
      await execFileAsync('yt-dlp', [...baseArgs, url], {
        timeout: 150000,
        maxBuffer: 4 * 1024 * 1024,
        env: execEnv,
      });
    } catch (primeiroErro) {
      console.log('Primeira tentativa do YouTube falhou; tentando perfil alternativo:', primeiroErro.message);
      const argsAlternativos = [
        '--no-warnings',
        '--no-playlist',
        '--extract-audio',
        '--audio-format', 'mp3',
        '--audio-quality', '5',
        '--force-ipv4',
        '--no-check-certificates',
        '--cache-dir', cacheDir,
        '--extractor-args', 'youtube:player_client=android,ios,web',
        ...cookiesArg,
        '--output', modelo,
        url,
      ];
      await execFileAsync('yt-dlp', argsAlternativos, {
        timeout: 150000,
        maxBuffer: 4 * 1024 * 1024,
        env: execEnv,
      });
    }

    if (!fs.existsSync(caminhoSaida)) return null;
    return fs.readFileSync(caminhoSaida);
  } catch (err) {
    console.log('Erro ao baixar áudio do YouTube:', err.message);
    return null;
  } finally {
    if (fs.existsSync(caminhoSaida)) {
      try { fs.unlinkSync(caminhoSaida); } catch (_) {}
    }
    if (fs.existsSync(cookiesTemp)) {
      try { fs.unlinkSync(cookiesTemp); } catch (_) {}
    }
  }
}

async function converterGifParaVideo(bufferGif) {
  garantirPastaTemp();
  const nomeArquivo = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const caminhoEntrada = path.join(PASTA_TEMP, `${nomeArquivo}.gif`);
  const caminhoSaida = path.join(PASTA_TEMP, `${nomeArquivo}.mp4`);

  try {
    fs.writeFileSync(caminhoEntrada, bufferGif);
    await execAsync(
      `ffmpeg -y -i "${caminhoEntrada}" -movflags faststart -pix_fmt yuv420p -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" "${caminhoSaida}"`
    );
    return fs.readFileSync(caminhoSaida);
  } catch (err) {
    console.log('Erro ao converter gif em vídeo:', err.message);
    return null;
  } finally {
    if (fs.existsSync(caminhoEntrada)) fs.unlinkSync(caminhoEntrada);
    if (fs.existsSync(caminhoSaida)) fs.unlinkSync(caminhoSaida);
  }
}

async function gerarImagem(descricao) {
  try {
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(descricao)}?width=768&height=768&nologo=true`;
    const resposta = await fetch(url);
    if (!resposta.ok) return null;
    return Buffer.from(await resposta.arrayBuffer());
  } catch (err) {
    console.log('Erro ao gerar imagem:', err.message);
    return null;
  }
}

async function gerarGifAcaoFallback(categoria) {
  garantirPastaTemp();
  const nomeArquivo = `${Date.now()}-${Math.floor(Math.random() * 10000)}-acao`;
  const caminhoSaida = path.join(PASTA_TEMP, `${nomeArquivo}.mp4`);

  const cores = {
    hug: '0x2b5876',
    punch: '0x8b0000',
    kiss: '0xad1457',
    kill: '0x212121',
  };
  const cor = cores[categoria] || '0x1e3c72';

  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-f', 'lavfi',
        '-i', `color=c=${cor}:s=480x270:d=2.5`,
        '-vf', "geq=r='clip(r(X,Y)+25*sin(2*PI*T),0,255)':g='clip(g(X,Y)+15*cos(2*PI*T),0,255)':b='b(X,Y)',format=yuv420p",
        '-movflags', 'faststart',
        caminhoSaida,
      ],
      { timeout: 20000 }
    );
    if (!fs.existsSync(caminhoSaida)) return null;
    return fs.readFileSync(caminhoSaida);
  } catch (err) {
    console.log('Erro ao gerar GIF fallback local:', err.message);
    return null;
  } finally {
    if (fs.existsSync(caminhoSaida)) fs.unlinkSync(caminhoSaida);
  }
}

module.exports = {
  gerarGifAcaoFallback,
  gerarFigurinha,
  criarFigurinhaDeImagem,
  criarFigurinhaAnimada,
  converterFigurinhaParaImagem,
  converterFigurinhaParaVideo,
  converterVideoParaAudio,
  converterGifParaVideo,
  baixarAudioDoYoutube,
  gerarImagem,
  obterDimensoes,
  obterDuracao,
  ehDesproporcional,
  DURACAO_MAXIMA_FIGURINHA,
};
Processado e analisado em código
