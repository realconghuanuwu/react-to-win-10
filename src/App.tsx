import { useEffect, useState } from 'react';
import { FluentProvider } from '@fluentui/react-components';
import { BootScreen } from './components/Boot/BootScreen';
import { LoginScreen } from './components/Boot/LoginScreen';
import { Desktop } from './components/Desktop/Desktop';
import { Taskbar } from './components/Taskbar/Taskbar';
import { WindowManager } from './components/Window/WindowManager';
import { SystemOverlays } from './components/System/SystemOverlays';
import { monitorSession, useAuthStore } from './store/useAuthStore';
import { refreshAccountProgress, startAccountProgress } from './store/useAccountProgress';
import { useDesktopStore } from './store/useDesktopStore';
import { useFileSystemStore } from './store/useFileSystemStore';
import { notify } from './store/useNotificationStore';
import { win10Theme } from './theme/win10Theme';
import { playSound } from './utils/soundManager';

interface UsbDeviceLike {
  productName?: string;
}

interface UsbConnectionEventLike extends Event {
  device?: UsbDeviceLike;
}

interface NavigatorWithUsb extends Navigator {
  usb?: EventTarget;
}

export function App() {
  const authStatus = useAuthStore((s) => s.status);
  const authUser = useAuthStore((s) => s.user);
  const token = useAuthStore((s) => s.token);
  const accountId = authUser?.id;
  const allowedApps = useAuthStore((s) => s.allowedApps);
  const initializeAuth = useAuthStore((s) => s.initialize);
  const syncSessionApps = useDesktopStore((s) => s.syncSessionApps);
  const [readyAccountId, setReadyAccountId] = useState<string>();
  const desktopReady = authStatus === 'authenticated' && accountId !== undefined && readyAccountId === accountId;

  useEffect(() => {
    void initializeAuth();
  }, [initializeAuth]);

  useEffect(() => {
    if (authStatus === 'authenticated' && token) return monitorSession(token);
  }, [authStatus, token]);

  useEffect(() => {
    if (authStatus === 'authenticated' && authUser) {
      syncSessionApps(allowedApps, authUser.userType, authUser.username);
      refreshAccountProgress();
    } else if (authStatus === 'unauthenticated') {
      syncSessionApps([], null);
    }
  }, [authStatus, authUser, allowedApps, syncSessionApps]);

  useEffect(() => {
    if (!accountId) return;
    let stopped = false;
    let progress: ReturnType<typeof startAccountProgress> | undefined;
    void Promise.all([useDesktopStore.getState().hydrate(), useFileSystemStore.getState().hydrate()])
      .then(async () => {
        if (stopped) return;
        progress = startAccountProgress(accountId);
        await progress.ready;
        if (!stopped) setReadyAccountId(accountId);
      });
    return () => {
      stopped = true;
      progress?.stop();
    };
  }, [accountId]);

  useEffect(() => {
    if (!desktopReady) return;
    const preventBrowserSideButtons = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
      }
    };
    window.addEventListener('mousedown', preventBrowserSideButtons);
    window.addEventListener('mouseup', preventBrowserSideButtons);

    // Real browser hardware events (USB / Gamepad / Audio-Video device changes)
    const onGamepadConnected = (e: GamepadEvent) => {
      playSound('usb-insert');
      notify({
        source: 'Device Manager',
        title: 'Controller connected',
        message: e.gamepad?.id || 'USB game controller detected.',
        kind: 'success',
        sound: false,
      });
    };
    const onGamepadDisconnected = (e: GamepadEvent) => {
      playSound('usb-remove');
      notify({
        source: 'Device Manager',
        title: 'Controller disconnected',
        message: e.gamepad?.id || 'Game controller removed.',
        kind: 'success',
        sound: false,
      });
    };
    window.addEventListener('gamepadconnected', onGamepadConnected);
    window.addEventListener('gamepaddisconnected', onGamepadDisconnected);

    const usb = (navigator as NavigatorWithUsb).usb;
    const onUsbConnect = (e: Event) => {
      const ev = e as UsbConnectionEventLike;
      playSound('usb-insert');
      notify({
        source: 'Device Setup',
        title: 'USB device connected',
        message: ev.device?.productName || 'A USB device was plugged in.',
        kind: 'success',
        sound: false,
      });
    };
    const onUsbDisconnect = (e: Event) => {
      const ev = e as UsbConnectionEventLike;
      playSound('usb-remove');
      notify({
        source: 'Device Setup',
        title: 'USB device removed',
        message: ev.device?.productName || 'A USB device was disconnected.',
        kind: 'success',
        sound: false,
      });
    };
    usb?.addEventListener('connect', onUsbConnect);
    usb?.addEventListener('disconnect', onUsbDisconnect);

    let prevMediaDeviceCount: number | null = null;
    if (navigator.mediaDevices?.enumerateDevices) {
      void navigator.mediaDevices
        .enumerateDevices()
        .then((list) => {
          prevMediaDeviceCount = list.length;
        })
        .catch(() => undefined);
    }
    const onMediaDeviceChange = () => {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      void navigator.mediaDevices
        .enumerateDevices()
        .then((list) => {
          const removed = prevMediaDeviceCount !== null && list.length < prevMediaDeviceCount;
          prevMediaDeviceCount = list.length;
          playSound(removed ? 'usb-remove' : 'usb-insert');
        })
        .catch(() => {
          playSound('usb-insert');
        });
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', onMediaDeviceChange);

    return () => {
      window.removeEventListener('mousedown', preventBrowserSideButtons);
      window.removeEventListener('mouseup', preventBrowserSideButtons);
      window.removeEventListener('gamepadconnected', onGamepadConnected);
      window.removeEventListener('gamepaddisconnected', onGamepadDisconnected);
      usb?.removeEventListener('connect', onUsbConnect);
      usb?.removeEventListener('disconnect', onUsbDisconnect);
      navigator.mediaDevices?.removeEventListener?.('devicechange', onMediaDeviceChange);
    };
  }, [desktopReady]);

  return (
    <FluentProvider theme={win10Theme}>
      <main
        aria-label="Windows 10 Online Simulator Desktop"
        className="relative w-screen h-screen overflow-hidden"
      >
        <h1 className="sr-only">Windows 10 Online Simulator</h1>
        {desktopReady ? (
          <>
            <Desktop />
            <WindowManager />
            <Taskbar />
            <SystemOverlays />
            <BootScreen />
          </>
        ) : authStatus === 'authenticated' ? (
          <p role="status" className="grid h-full place-items-center bg-[#0a2342] text-white">Opening your desktop…</p>
        ) : <LoginScreen />}
      </main>
    </FluentProvider>
  );
}

export default App;
