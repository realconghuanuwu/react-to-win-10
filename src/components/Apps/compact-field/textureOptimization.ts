import * as THREE from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

const ktx2Loaders = new WeakMap<THREE.WebGLRenderer, KTX2Loader>();

/**
 * Returns a renderer-bound KTX2Loader (Basis Universal -> ASTC / BC7 / ETC2 / S3TC GPU transcoding).
 * Uses a WeakMap per WebGLRenderer so hardware format detection matches the active GL context
 * without leaking loaders when renderers are disposed.
 */
export function getKtx2Loader(renderer: THREE.WebGLRenderer): KTX2Loader {
  let loader = ktx2Loaders.get(renderer);
  if (!loader) {
    loader = new KTX2Loader();
    loader.setTranscoderPath(`${import.meta.env.BASE_URL}assets/compact-field/basis/`);
    loader.detectSupport(renderer);
    ktx2Loaders.set(renderer, loader);
  }
  return loader;
}

export function disposeKtx2Loader(renderer: THREE.WebGLRenderer): void {
  const loader = ktx2Loaders.get(renderer);
  if (loader) {
    loader.dispose();
    ktx2Loaders.delete(renderer);
  }
}

const TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
  'alphaMap',
  'specularIntensityMap',
  'specularColorMap',
] as const;

/**
 * Configures trilinear mipmapping and hardware-clamped anisotropic filtering across all textures
 * referenced by a loaded GLTF hierarchy (including KTX2/Basis CompressedTextures and standard textures).
 */
export function optimizeObjectTextures(
  root: THREE.Object3D,
  renderer?: THREE.WebGLRenderer,
  desiredAnisotropy = 4,
): void {
  const hwMax = renderer ? renderer.capabilities.getMaxAnisotropy() : 8;
  const anisotropy = Math.max(1, Math.min(desiredAnisotropy, hwMax));
  const visited = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of materials) {
      if (!mat) continue;
      const record = mat as unknown as Record<string, unknown>;
      for (const slot of TEXTURE_SLOTS) {
        const tex = record[slot];
        if (!(tex instanceof THREE.Texture) || visited.has(tex)) continue;
        visited.add(tex);
        applyMipmapAndAnisotropy(tex, anisotropy);
      }
    }
  });
}

export function applyMipmapAndAnisotropy(tex: THREE.Texture, anisotropy = 4): void {
  if (tex instanceof THREE.CompressedTexture) {
    const hasMipChain = Array.isArray(tex.mipmaps) && tex.mipmaps.length > 1;
    tex.minFilter = hasMipChain ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = anisotropy;
    tex.needsUpdate = true;
    return;
  }

  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
}

function packRgb565(r: number, g: number, b: number): number {
  return ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
}

/**
 * Encodes RGBA8 pixel data (already vertically oriented for WebGL UV space) into BC3 / DXT5 blocks
 * (16 bytes per 4x4 texel block = 8-bit interpolated alpha block + 4-bit RGB565 color endpoints/indices,
 * 4:1 VRAM & memory bandwidth reduction vs RGBA8).
 */
function encodeRgbaToDxt5(rgba: Uint8Array, width: number, height: number): Uint8Array<ArrayBuffer> {
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  const out = new Uint8Array(blocksX * blocksY * 16);
  const blockR = new Uint8Array(16);
  const blockG = new Uint8Array(16);
  const blockB = new Uint8Array(16);
  const blockA = new Uint8Array(16);
  let dst = 0;

  for (let by = 0; by < blocksY; by++) {
    const baseY = by * 4;
    for (let bx = 0; bx < blocksX; bx++) {
      const baseX = bx * 4;
      let minA = 255;
      let maxA = 0;
      let minR = 255, minG = 255, minB = 255;
      let maxR = 0, maxG = 0, maxB = 0;
      let minLum = Infinity;
      let maxLum = -Infinity;

      let idx = 0;
      for (let py = 0; py < 4; py++) {
        const sy = Math.min(height - 1, baseY + py);
        const rowOffset = sy * width;
        for (let px = 0; px < 4; px++) {
          const sx = Math.min(width - 1, baseX + px);
          const p = (rowOffset + sx) * 4;
          const r = rgba[p];
          const g = rgba[p + 1];
          const b = rgba[p + 2];
          const a = rgba[p + 3];
          blockR[idx] = r;
          blockG[idx] = g;
          blockB[idx] = b;
          blockA[idx] = a;
          if (a < minA) minA = a;
          if (a > maxA) maxA = a;
          const lum = r * 2 + g * 5 + b;
          if (lum < minLum) {
            minLum = lum;
            minR = r; minG = g; minB = b;
          }
          if (lum > maxLum) {
            maxLum = lum;
            maxR = r; maxG = g; maxB = b;
          }
          idx++;
        }
      }

      // 1. 8-byte DXT5 alpha block (8-alpha interpolation mode when alpha0 > alpha1)
      if (maxA === minA) {
        out[dst] = maxA;
        out[dst + 1] = minA;
        out[dst + 2] = 0;
        out[dst + 3] = 0;
        out[dst + 4] = 0;
        out[dst + 5] = 0;
        out[dst + 6] = 0;
        out[dst + 7] = 0;
      } else {
        out[dst] = maxA;
        out[dst + 1] = minA;
        const range = maxA - minA;
        let alphaBitsLow = 0;
        let alphaBitsHigh = 0;
        for (let i = 0; i < 16; i++) {
          // Map alpha onto 8 levels: 0 -> maxA, 1 -> minA, 2..7 -> 6/7..1/7 interpolated
          const level = Math.round(((maxA - blockA[i]) * 7) / range);
          const code = level === 0 ? 0 : level === 7 ? 1 : level + 1;
          if (i < 8) {
            alphaBitsLow |= code << (i * 3);
          } else {
            alphaBitsHigh |= code << ((i - 8) * 3);
          }
        }
        out[dst + 2] = alphaBitsLow & 0xff;
        out[dst + 3] = (alphaBitsLow >>> 8) & 0xff;
        out[dst + 4] = (alphaBitsLow >>> 16) & 0xff;
        out[dst + 5] = alphaBitsHigh & 0xff;
        out[dst + 6] = (alphaBitsHigh >>> 8) & 0xff;
        out[dst + 7] = (alphaBitsHigh >>> 16) & 0xff;
      }

      // 2. 8-byte DXT1/BC1 color block (4-color mode when c0 > c1)
      let c0 = packRgb565(maxR, maxG, maxB);
      let c1 = packRgb565(minR, minG, minB);
      if (c0 < c1) {
        const tmpC = c0; c0 = c1; c1 = tmpC;
        const tr = maxR; maxR = minR; minR = tr;
        const tg = maxG; maxG = minG; minG = tg;
        const tb = maxB; maxB = minB; minB = tb;
      }

      out[dst + 8] = c0 & 0xff;
      out[dst + 9] = (c0 >>> 8) & 0xff;
      out[dst + 10] = c1 & 0xff;
      out[dst + 11] = (c1 >>> 8) & 0xff;

      if (c0 === c1) {
        out[dst + 12] = 0;
        out[dst + 13] = 0;
        out[dst + 14] = 0;
        out[dst + 15] = 0;
      } else {
        const dr = maxR - minR;
        const dg = maxG - minG;
        const db = maxB - minB;
        const lenSq = Math.max(1, dr * dr + dg * dg + db * db);
        let indices = 0;
        for (let i = 0; i < 16; i++) {
          const proj = ((blockR[i] - minR) * dr + (blockG[i] - minG) * dg + (blockB[i] - minB) * db) / lenSq;
          // DXT color table: 0 -> c0 (max), 1 -> c1 (min), 2 -> 2/3 c0 + 1/3 c1, 3 -> 1/3 c0 + 2/3 c1
          let code: number;
          if (proj >= 5 / 6) code = 0;
          else if (proj >= 0.5) code = 2;
          else if (proj >= 1 / 6) code = 3;
          else code = 1;
          indices |= code << (i * 2);
        }
        out[dst + 12] = indices & 0xff;
        out[dst + 13] = (indices >>> 8) & 0xff;
        out[dst + 14] = (indices >>> 16) & 0xff;
        out[dst + 15] = (indices >>> 24) & 0xff;
      }

      dst += 16;
    }
  }

  return out;
}

function downsampleMipBox(
  src: Uint8Array,
  srcW: number,
  srcH: number,
): { data: Uint8Array<ArrayBuffer>; width: number; height: number } {
  const dstW = Math.max(1, srcW >> 1);
  const dstH = Math.max(1, srcH >> 1);
  const dst = new Uint8Array(dstW * dstH * 4);
  for (let y = 0; y < dstH; y++) {
    const sy0 = Math.min(srcH - 1, y * 2);
    const sy1 = Math.min(srcH - 1, sy0 + 1);
    for (let x = 0; x < dstW; x++) {
      const sx0 = Math.min(srcW - 1, x * 2);
      const sx1 = Math.min(srcW - 1, sx0 + 1);
      const p00 = (sy0 * srcW + sx0) * 4;
      const p10 = (sy0 * srcW + sx1) * 4;
      const p01 = (sy1 * srcW + sx0) * 4;
      const p11 = (sy1 * srcW + sx1) * 4;
      const d = (y * dstW + x) * 4;
      // Alpha-weighted RGB box filter prevents dark fringe bleeding along semi-transparent road edges
      const a00 = src[p00 + 3], a10 = src[p10 + 3], a01 = src[p01 + 3], a11 = src[p11 + 3];
      const aSum = a00 + a10 + a01 + a11;
      if (aSum > 0) {
        dst[d] = Math.round((src[p00] * a00 + src[p10] * a10 + src[p01] * a01 + src[p11] * a11) / aSum);
        dst[d + 1] = Math.round((src[p00 + 1] * a00 + src[p10 + 1] * a10 + src[p01 + 1] * a01 + src[p11 + 1] * a11) / aSum);
        dst[d + 2] = Math.round((src[p00 + 2] * a00 + src[p10 + 2] * a10 + src[p01 + 2] * a01 + src[p11 + 2] * a11) / aSum);
        dst[d + 3] = (aSum + 2) >> 2;
      }
    }
  }
  return { data: dst, width: dstW, height: dstH };
}

/**
 * Converts a procedural HTMLCanvasElement into a GPU block-compressed BC3/DXT5 CompressedTexture
 * with a full mipmap chain down to 1x1 when S3TC (+ sRGB if requested) is supported by the GPU,
 * falling back cleanly to a trilinear-mipmapped CanvasTexture on mobile ASTC/ETC2-only devices.
 */
export function createCompressedMipmapCanvasTexture(
  canvas: HTMLCanvasElement,
  renderer?: THREE.WebGLRenderer,
  srgb = true,
  anisotropy = 4,
): THREE.Texture {
  const hwMax = renderer ? renderer.capabilities.getMaxAnisotropy() : 8;
  const clampedAniso = Math.max(1, Math.min(anisotropy, hwMax));
  const width = canvas.width;
  const height = canvas.height;
  const isPot = (width & (width - 1)) === 0 && (height & (height - 1)) === 0;
  const supportsS3tc = Boolean(
    renderer &&
    isPot &&
    renderer.extensions.has('WEBGL_compressed_texture_s3tc') &&
    (!srgb || renderer.extensions.has('WEBGL_compressed_texture_s3tc_srgb')),
  );

  if (supportsS3tc) {
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const raw = ctx.getImageData(0, 0, width, height).data;
      // CompressedTexture ignores UNPACK_FLIP_Y_WEBGL (flipY = false), so flip rows once to match CanvasTexture UVs
      const rowBytes = width * 4;
      let levelData = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) {
        const srcOff = (height - 1 - y) * rowBytes;
        const dstOff = y * rowBytes;
        levelData.set(raw.subarray(srcOff, srcOff + rowBytes), dstOff);
      }

      const mipmaps: Array<{ data: Uint8Array; width: number; height: number }> = [];
      let mipW = width;
      let mipH = height;
      while (true) {
        mipmaps.push({
          data: encodeRgbaToDxt5(levelData, mipW, mipH),
          width: mipW,
          height: mipH,
        });
        if (mipW === 1 && mipH === 1) break;
        const next = downsampleMipBox(levelData, mipW, mipH);
        levelData = next.data;
        mipW = next.width;
        mipH = next.height;
      }

      const compressed = new THREE.CompressedTexture(
        mipmaps as unknown as ImageData[],
        width,
        height,
        THREE.RGBA_S3TC_DXT5_Format,
      );
      compressed.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      compressed.minFilter = THREE.LinearMipmapLinearFilter;
      compressed.magFilter = THREE.LinearFilter;
      compressed.generateMipmaps = false;
      compressed.anisotropy = clampedAniso;
      compressed.needsUpdate = true;
      return compressed;
    }
  }

  const fallback = new THREE.CanvasTexture(canvas);
  fallback.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  fallback.generateMipmaps = true;
  fallback.minFilter = THREE.LinearMipmapLinearFilter;
  fallback.magFilter = THREE.LinearFilter;
  fallback.anisotropy = clampedAniso;
  fallback.needsUpdate = true;
  return fallback;
}
