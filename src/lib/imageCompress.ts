/** Shrinks a screenshot in the browser so it fits the free storage budget (<= ~550 KB, max 1600 px wide). */
export const SCREENSHOT_TARGET_BYTES = 550 * 1024;

export async function compressImage(file: File): Promise<{ mime: string; data: string }> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Choose a PNG, JPEG or WebP image.');
  const bitmap = await createImageBitmap(file);
  let width = Math.min(1600, bitmap.width);
  let quality = 0.82;
  for (let attempt = 0; attempt < 8; attempt++) {
    const height = Math.round((bitmap.height * width) / bitmap.width);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot process images.');
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
    if (blob && blob.size <= SCREENSHOT_TARGET_BYTES) {
      return { mime: 'image/webp', data: await blobToBase64(blob) };
    }
    quality = Math.max(0.5, quality - 0.1);
    if (quality <= 0.5) width = Math.round(width * 0.8);
  }
  throw new Error('This image is too detailed to shrink enough. Crop it and try again.');
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error('Could not read the image.'));
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.readAsDataURL(blob);
  });
}
