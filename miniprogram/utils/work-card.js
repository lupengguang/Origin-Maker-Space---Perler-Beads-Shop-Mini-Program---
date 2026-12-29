const { PALETTE, CATEGORIES, STAGES } = require('./maker-ui');
const WIDTH = 680;
const HEIGHT = 866;

function fitTitle(context, title, maxWidth) {
  const characters = Array.from(title);
  if (context.measureText(title).width <= maxWidth) return title;
  while (characters.length && context.measureText(characters.join('') + '…').width > maxWidth) characters.pop();
  return characters.join('') + '…';
}

function loadImage(canvas, source) {
  return new Promise((resolve, reject) => {
    const image = canvas.createImage();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('照片未能载入，请重新生成作品卡。'));
    image.src = source;
  });
}

async function drawCard(canvas, work, nickname, jpeg) {
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext('2d');
  context.fillStyle = '#f8f6ef';
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.fillStyle = '#30483c';
  context.font = '600 23px sans-serif';
  context.fillText('原点创客空间', 48, 53);
  const category = CATEGORIES.find(item => item.id === work.category);
  const stage = STAGES.find(item => item.id === work.stage);
  context.font = '20px sans-serif';
  context.textAlign = 'right';
  context.fillText(category.name, WIDTH - 48, 53);
  context.textAlign = 'left';
  context.fillStyle = '#e6eadd';
  context.fillRect(48, 80, 584, 584);
  if (jpeg) {
    const image = await loadImage(canvas, 'data:image/jpeg;base64,' + jpeg);
    const scale = 584 / Math.max(image.width, image.height);
    const width = Math.round(image.width * scale), height = Math.round(image.height * scale);
    context.drawImage(image, (WIDTH - width) / 2, 80 + (584 - height) / 2, width, height);
  } else {
    const cell = 64;
    for (let index = 0; index < work.pixels.length; index++) {
      context.fillStyle = PALETTE[Number(work.pixels[index])].color;
      context.fillRect(84 + index % 8 * cell, 116 + Math.floor(index / 8) * cell, cell - 2, cell - 2);
    }
  }
  context.fillStyle = '#253b31';
  context.font = 'bold 44px sans-serif';
  context.fillText(fitTitle(context, work.title, WIDTH - 96), 48, 737);
  context.fillStyle = '#4c6257';
  context.font = '24px sans-serif';
  context.fillText(fitTitle(context, nickname || '原点创客', WIDTH - 240), 48, 800);
  context.textAlign = 'right';
  context.fillText(stage.name, WIDTH - 48, 800);
  context.textAlign = 'left';
}

module.exports = { drawCard, WIDTH, HEIGHT };
