import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';

const MODEL_CACHE_NAME = 'compact-field-models-v2';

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

/**
 * Fetch a binary model (.glb) with browser Cache Storage persistence so models
 * are stored on disk across page reloads, while automatically revalidating
 * against ETag / Last-Modified when assets change.
 */
export async function fetchCachedModelBuffer(url: string): Promise<ArrayBuffer> {
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const cache = await window.caches.open(MODEL_CACHE_NAME);
      const cached = await cache.match(url);
      if (cached && cached.ok) {
        if (import.meta.env.DEV) {
          // In dev, verify asset hasn't been replaced on disk before using cached bytes
          try {
            const head = await fetch(url, { method: 'HEAD', cache: 'no-cache' });
            if (head.ok && isCacheFresh(cached, head)) {
              return await cached.arrayBuffer();
            }
          } catch {
            // If HEAD fails (e.g. offline), still serve cached copy
            return await cached.arrayBuffer();
          }
        } else {
          // In production, return immediately and revalidate in background
          void fetch(url, { method: 'HEAD', cache: 'no-cache' })
            .then(async (head) => {
              if (head.ok && !isCacheFresh(cached, head)) {
                const fresh = await fetch(url, { cache: 'no-cache' });
                if (fresh.ok) {
                  await cache.put(url, fresh);
                }
              }
            })
            .catch(() => {});
          return await cached.arrayBuffer();
        }
      }

      const networkRes = await fetch(url, { cache: 'no-cache' });
      if (!networkRes.ok) {
        throw new Error(`Model request failed (${networkRes.status}): ${url}`);
      }
      void cache.put(url, networkRes.clone()).catch(() => {
        // Ignore quota / opaque storage errors
      });
      return await networkRes.arrayBuffer();
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Model request failed')) {
        throw err;
      }
      // Fallback to direct fetch if Cache Storage is blocked or unavailable
    }
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Model request failed (${response.status}): ${url}`);
  }
  return response.arrayBuffer();
}

/**
 * Fetch binary bytes via Cache Storage, then parse a fresh GLTF instance.
 * We intentionally do NOT share parsed THREE.GLTF objects across different
 * WebGLRenderers (Hangar vs Battle), because disposing one renderer's scene
 * calls .dispose() on shared textures/materials and turns models black.
 */
export function loadCachedGltf(url: string, signal?: AbortSignal): Promise<GLTF> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  const pending = (async () => {
    const data = await fetchCachedModelBuffer(url);
    return new GLTFLoader().parseAsync(data, '');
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
