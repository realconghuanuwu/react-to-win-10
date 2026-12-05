import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { applyMipmapAndAnisotropy, getKtx2Loader, optimizeObjectTextures } from './textureOptimization';

let dracoLoader: DRACOLoader | null = null;
export function getDracoLoader(): DRACOLoader {
  if (!dracoLoader) {
    dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath(`${import.meta.env.BASE_URL}assets/compact-field/draco/`);
  }
  return dracoLoader;
}

const MODEL_CACHE_NAME = 'compact-field-models-v2';
const inFlightBuffers = new Map<string, Promise<ArrayBuffer>>();

function createAbortError() {
  return new DOMException('Aborted', 'AbortError');
}

function isCacheFresh(cached: Response, head: Response): boolean {
  const cEtag = cached.headers.get('etag');
  const hEtag = head.headers.get('etag');
  if (cEtag && hEtag) return cEtag === hEtag;

  const cMod = cached.headers.get('last-modified');
  const hMod = head.headers.get('last-modified');
  if (cMod && hMod) return cMod === hMod;

  const cLen = cached.headers.get('content-length');
  const hLen = head.headers.get('content-length');
  if (cLen && hLen) return cLen === hLen;

  return false;
}

async function putInCache(cache: Cache, url: string, response: Response): Promise<void> {
  try {
    await cache.put(url, response);
  } catch {
    // Ignore quota / opaque storage errors
  }
}

async function fetchAndCache(cache: Cache, url: string): Promise<ArrayBuffer> {
  const networkRes = await fetch(url, { cache: 'no-store' });
  if (!networkRes.ok) {
    throw new Error(`Model request failed (${networkRes.status}): ${url}`);
  }
  await putInCache(cache, url, networkRes.clone());
  return networkRes.arrayBuffer();
}

async function loadModelBuffer(url: string): Promise<ArrayBuffer> {
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await window.caches.open(MODEL_CACHE_NAME);
      const cached = await cache.match(url);
      if (cached && cached.ok) {
        try {
          const head = await fetch(url, { method: 'HEAD', cache: 'no-store' });
          if (head.ok) {
            if (isCacheFresh(cached, head)) {
              return await cached.arrayBuffer();
            }
            return await fetchAndCache(cache, url);
          }
          if (head.status === 405) {
            const headers: HeadersInit = {};
            const etag = cached.headers.get('etag');
            const lastMod = cached.headers.get('last-modified');
            if (etag) headers['If-None-Match'] = etag;
            if (lastMod) headers['If-Modified-Since'] = lastMod;
            const conditionalRes = await fetch(url, { cache: 'no-store', headers });
            if (conditionalRes.status === 304) {
              return await cached.arrayBuffer();
            }
            if (conditionalRes.ok) {
              await putInCache(cache, url, conditionalRes.clone());
              return await conditionalRes.arrayBuffer();
            }
          }
        } catch {
          // If revalidation fails (e.g. offline), serve cached copy
          return await cached.arrayBuffer();
        }
      }

      return await fetchAndCache(cache, url);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Model request failed')) {
        throw err;
      }
      // Fallback to direct fetch if Cache Storage is blocked or unavailable
    }
  }

  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(`Model request failed (${response.status}): ${url}`);
  }
  return response.arrayBuffer();
}

/**
 * Fetch a binary model (.glb) with browser Cache Storage persistence so models
 * are stored on disk across page reloads, while automatically checking HEAD
 * metadata (ETag / Last-Modified / Content-Length) and reloading Cache Storage
 * whenever a model has been updated.
 */
export function fetchCachedModelBuffer(url: string): Promise<ArrayBuffer> {
  const existing = inFlightBuffers.get(url);
  if (existing) return existing;

  const pending = loadModelBuffer(url).finally(() => {
    inFlightBuffers.delete(url);
  });
  inFlightBuffers.set(url, pending);
  return pending;
}

/**
 * Fetch binary bytes via Cache Storage, then parse a fresh GLTF instance.
 * We intentionally do NOT share parsed THREE.GLTF objects across different
 * WebGLRenderers (Hangar vs Battle), because disposing one renderer's scene
 * calls .dispose() on shared textures/materials and turns models black.
 */
export function loadCachedGltf(
  url: string,
  signal?: AbortSignal,
  renderer?: THREE.WebGLRenderer,
  anisotropy = 4,
): Promise<GLTF> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  const pending = (async () => {
    const data = await fetchCachedModelBuffer(url);
    const loader = new GLTFLoader();
    loader.setDRACOLoader(getDracoLoader());
    if (renderer) {
      loader.setKTX2Loader(getKtx2Loader(renderer));
    }
    const gltf = await loader.parseAsync(data, '');
    optimizeObjectTextures(gltf.scene, renderer, anisotropy);
    return gltf;
  })();

  if (!signal) return pending;

  return new Promise<GLTF>((resolve, reject) => {
    const onAbort = () => reject(createAbortError());
    signal.addEventListener('abort', onAbort, { once: true });
    pending.then(
      (gltf) => {
        signal.removeEventListener('abort', onAbort);
        resolve(gltf);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/**
 * Fetch and hardware-transcode a standalone .ktx2 (Basis Universal) texture with Cache Storage persistence.
 */
export function loadCachedKtx2Texture(
  url: string,
  renderer: THREE.WebGLRenderer,
  signal?: AbortSignal,
  anisotropy = 4,
): Promise<THREE.CompressedTexture> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  const pending = (async () => {
    const data = await fetchCachedModelBuffer(url);
    const ktx2 = getKtx2Loader(renderer);
    const tex = await new Promise<THREE.CompressedTexture>((resolve, reject) => {
      ktx2.parse(data, resolve, reject);
    });
    const hwMax = renderer.capabilities.getMaxAnisotropy();
    applyMipmapAndAnisotropy(tex, Math.max(1, Math.min(anisotropy, hwMax)));
    return tex;
  })();

  if (!signal) return pending;

  return new Promise<THREE.CompressedTexture>((resolve, reject) => {
    const onAbort = () => reject(createAbortError());
    signal.addEventListener('abort', onAbort, { once: true });
    pending.then(
      (tex) => {
        signal.removeEventListener('abort', onAbort);
        resolve(tex);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/**
 * Warm Cache Storage in the background while the player is in the Hangar
 * without holding parsed THREE.GLTF objects across WebGL contexts.
 */
export function prefetchGltfModels(urls: ReadonlyArray<string>): void {
  for (const url of urls) {
    void fetchCachedModelBuffer(url).catch(() => {
      // Ignore background prefetch errors; match init will retry if needed
    });
  }
}
