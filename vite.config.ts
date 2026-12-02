import { defineConfig, loadEnv, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { ytDlpPlugin } from './server/ytDlpPlugin';

const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

const DEFAULT_YT_API_PROXY = 'https://react-win-api.dftactics.win';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const devApiProxy = env.VITE_DEV_API_PROXY?.trim();
  const rawYtApiProxy = process.env.YT_API_PROXY?.trim();
  const ytApiProxy = rawYtApiProxy === 'local' ? '' : rawYtApiProxy || DEFAULT_YT_API_PROXY;

  const proxy: Record<string, string | ProxyOptions> | undefined = devApiProxy
    ? {
        '/api': {
          target: devApiProxy,
          changeOrigin: true,
          ws: true,
        },
      }
    : ytApiProxy
      ? {
          '/api/yt': {
            target: ytApiProxy,
            changeOrigin: true,
          },
        }
      : undefined;

  return {
    plugins: [react(), tailwindcss(), ...(devApiProxy || ytApiProxy ? [] : [ytDlpPlugin()])],
    optimizeDeps: {
      include: [
        'monaco-editor',
        '@webcontainer/api',
        '@lipoe/browser-qpdf',
        '@lipoe/browser-qpdf/codecs',
        'exceljs',
        'fflate',
      ],
    },
    server: { headers, proxy },
    preview: { headers, proxy },
  };
});
