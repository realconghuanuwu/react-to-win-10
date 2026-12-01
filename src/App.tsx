import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { LoadBoundary } from './components/Boot/LoadBoundary';
import { LoginScreen } from './components/Boot/LoginScreen';
import { monitorSession, useAuthStore } from './store/useAuthStore';

const DesktopSession = lazy(() => import('./components/Desktop/DesktopSession'));

export function App() {
  const authStatus = useAuthStore((state) => state.status);
  const token = useAuthStore((state) => state.token);
  const initializeAuth = useAuthStore((state) => state.initialize);
  const [readyToken, setReadyToken] = useState<string | null>(null);
  const onDesktopReady = useCallback(() => setReadyToken(token), [token]);

  useEffect(() => {
    void initializeAuth();
  }, [initializeAuth]);

  useEffect(() => {
    if (authStatus === 'authenticated' && token) return monitorSession(token);
  }, [authStatus, token]);

  return (
    <main
      aria-label="Windows 10 Online Simulator Desktop"
      className="relative h-screen w-screen overflow-hidden bg-[#0a2342]"
    >
      <h1 className="sr-only">Windows 10 Online Simulator</h1>
      <LoadBoundary fallback={<LoginScreen desktopLoadFailed />}>
        {(authStatus !== 'authenticated' || readyToken !== token) && <LoginScreen />}
        {authStatus === 'authenticated' && (
          <Suspense fallback={null}>
            <DesktopSession onReady={onDesktopReady} />
          </Suspense>
        )}
      </LoadBoundary>
    </main>
  );
}

export default App;
