import { apiClient } from './http';

export type AccountImageKind = 'avatar' | 'wallpaper';
const MAX_IMAGE_BYTES = 3_000_000;

function readImageUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the image.'));
    reader.readAsDataURL(blob);
  });
}

async function compressImage(source: Blob, kind: AccountImageKind): Promise<Blob> {
  if (!source.size || source.size > 30_000_000) {
    throw new Error('Choose an image file up to 30 MB.');
  }
  const bitmap = await createImageBitmap(source).catch(() => {
    throw new Error('This image could not be opened. Try a JPEG, PNG, or WebP file.');
  });
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image compression is unavailable.');
    const maxEdge = kind === 'avatar' ? 768 : 2560;
    let scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));

    for (const quality of [0.88, 0.78, 0.68, 0.58]) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const webp = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
      if (webp?.type !== 'image/webp') throw new Error('This browser cannot create WebP images.');
      if (webp.size <= MAX_IMAGE_BYTES) return webp;
      scale *= 0.8;
    }
    throw new Error('Could not compress this image to 3 MB. Choose a smaller image.');
  } finally {
    bitmap.close();
  }
}

export async function fetchAccountImage(kind: AccountImageKind, signal: AbortSignal) {
  const response = await apiClient.get<Blob>(`/api/profile/images/${kind}`, {
    signal, responseType: 'blob', timeout: 12000,
  });
  if (response.status === 204) return null;
  if (response.data.type !== 'image/webp') throw new Error('The saved image is not WebP.');
  return readImageUrl(response.data);
}

export async function saveAccountImage(kind: AccountImageKind, source: Blob, signal: AbortSignal) {
  const webp = await compressImage(source, kind);
  const url = await readImageUrl(webp);
  await apiClient.put(`/api/profile/images/${kind}`, webp, {
    signal, headers: { 'Content-Type': 'image/webp' }, timeout: 20000,
  });
  return url;
}
