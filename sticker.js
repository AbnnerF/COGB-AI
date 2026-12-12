const { Sticker, StickerTypes } = require('wa-sticker-formatter');

async function criarFigurinha(buffer, opcoes = {}) {
  try {
    if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new Error('Buffer de mídia vazio ou inválido');
    }

    const sticker = new Sticker(buffer, {
      pack: opcoes.pack || 'Chaim Bot',
      author: opcoes.author || 'Cogb-AI',
      type: opcoes.animada ? StickerTypes.CROPPED : StickerTypes.FULL,
      quality: 65,
    });

    return await sticker.toBuffer();
  } catch (err) {
    console.error('❌ [ERRO FIGURINHA]:', err?.stack || err);
    throw err;
  }
}

module.exports = { criarFigurinha };
