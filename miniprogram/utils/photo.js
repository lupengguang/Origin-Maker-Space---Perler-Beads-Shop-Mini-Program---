const BYTE_LIMIT = 80 * 1024;

function pickPhoto(wxApi) {
  return new Promise((resolve, reject) => {
    wxApi.chooseMedia({
      count: 1, mediaType: ['image'], sourceType: ['album', 'camera'], sizeType: ['compressed'],
      success: result => resolve(result.tempFiles[0].tempFilePath), fail: reject
    });
  });
}

async function thumbnail(canvas, source) {
  const image = canvas.createImage();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('无法读取这张图片，请选择 JPG 或 PNG 照片。'));
    image.src = source;
  });
  if (!image.width || !image.height) throw new Error('无法识别照片尺寸');
  for (const longest of [640, 480, 320, 200]) {
    const scale = Math.min(1, longest / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/jpeg', 0.78);
    if (!url.startsWith('data:image/jpeg;base64,')) throw new Error('未能生成 JPG 缩略图，请更新微信后重试。');
    const jpeg = url.slice('data:image/jpeg;base64,'.length);
    if (jpeg.length && jpeg.length <= Math.floor(BYTE_LIMIT / 3) * 4) return jpeg;
  }
  throw new Error('照片缩小后仍超出容量，请换一张照片。');
}

module.exports = { pickPhoto, thumbnail };
