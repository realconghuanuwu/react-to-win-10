import { useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../../../store/useAuthStore';
import { useDesktopStore } from '../../../store/useDesktopStore';
import {
  createCompactField,
  type BattleSlot,
  type DebugEnemyMode,
  type Faction,
  type FullSyncPacket,
  type MapMode,
  type MatchHudSnapshot,
  type NetworkRole,
  type ViewMode,
} from './compactFieldEngine';
import { DeltaForceReticle } from './DeltaForceReticle';
import { HangarScene } from './HangarScene';
import { MultiplayerPanel } from './MultiplayerPanel';
import { TacticalMinimap } from './TacticalMinimap';
import { useCompactFieldMultiplayer } from './useCompactFieldMultiplayer';
import './compactField.css';

const DRIVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight']);

function canUseDebugConsole(state: ReturnType<typeof useAuthStore.getState>) {
  return import.meta.env.DEV && state.user?.userType === 'sadmin';
}

const STATUS = {
  loading: 'Đang tải chiến trường',
  ready: 'Sẵn sàng chiến đấu',
  'model-error': 'Không tải được dữ liệu trận đấu',
  'webgl-error': 'Trình duyệt chưa chạy được WebGL',
};

const FACTION_CARDS: ReadonlyArray<{
  id: Faction;
  title: string;
  tier: string;
  tank: string;
  gun: string;
  specs: string;
  stats: {
    firepower: number;
    hp: number;
    hpLabel: string;
    dmgLabel: string;
    speed: number;
    speedLabel: string;
    reload: number;
    reloadLabel: string;
  };
}> = [
  {
    id: 'soviet',
    title: 'SOVIET',
    tier: 'V',
    tank: 'T-34',
    gun: '76mm F-34 · Căn cứ Tây',
    specs: '51.1 km/h · Nạp đạn 7.0s · HP 820 · DMG 195',
    stats: {
      firepower: 72,
      hp: 68,
      hpLabel: '820',
      dmgLabel: '195',
      speed: 88,
      speedLabel: '51.1 km/h',
      reload: 82,
      reloadLabel: '7.0s',
    },
  },
  {
    id: 'germany',
    title: 'GERMANY',
    tier: 'VII',
    tank: 'Tiger I',
    gun: '88mm KwK36 · Căn cứ Đông',
    specs: '38.0 km/h · Nạp đạn 7.84s · HP 1150 · DMG 250',
    stats: {
      firepower: 92,
      hp: 95,
      hpLabel: '1150',
      dmgLabel: '250',
      speed: 62,
      speedLabel: '38.0 km/h',
      reload: 74,
      reloadLabel: '7.84s',
    },
  },
];

type MenuScreen = 'main' | 'single' | 'multiplayer' | 'settings' | 'debug';
type HangarMode = 'single' | 'multiplayer' | 'debug';

const SENSITIVITY_STORAGE_KEY = 'compact-field-mouse-sensitivity';

function loadMouseSensitivity(): number {
  try {
    const raw = window.localStorage.getItem(SENSITIVITY_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= 0.4 && parsed <= 2) {
      return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return 1;
}

export default function CompactFieldApp({ windowId }: { windowId: string }) {
  const appRoot = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const game = useRef<ReturnType<typeof createCompactField>>(undefined);
  const keyboard = useRef(new Set<string>());
  const lastMouse = useRef<{ x: number; y: number } | null>(null);
  const pausedRef = useRef(false);
  const debugConsoleOpenRef = useRef(false);
  const wasLockedRef = useRef(false);

  const [menuScreen, setMenuScreen] = useState<MenuScreen>('main');
  const [hangarMode, setHangarMode] = useState<HangarMode>('single');
  const [mapMode, setMapMode] = useState<MapMode>('domination');
  const [isMultiplayer, setIsMultiplayer] = useState(false);
  const [debugConsoleOpen, setDebugConsoleOpen] = useState(false);
  const [debugEnemyMode, setDebugEnemyMode] = useState<DebugEnemyMode>('idle');
  const [mouseSensitivity, setMouseSensitivity] = useState<number>(loadMouseSensitivity);
  const [faction, setFaction] = useState<Faction>('soviet');
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [showScoreboard, setShowScoreboard] = useState(false);
  const [showLargeMap, setShowLargeMap] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('3p');
  const [zoomed, setZoomed] = useState(false);
  const [status, setStatus] = useState<keyof typeof STATUS>('loading');
  const [hud, setHud] = useState<MatchHudSnapshot | null>(null);
  const [attempt, setAttempt] = useState(0);

  const mpSessionRef = useRef<{
    networkRole: NetworkRole;
    peerId: string | null;
    slots: BattleSlot[];
    fullSync: FullSyncPacket | null;
  }>({
    networkRole: 'offline',
    peerId: null,
    slots: [],
    fullSync: null,
  });

  const rtc = useCompactFieldMultiplayer({
    onMatchStarted: (snapshot, myPeerId, myFaction) => {
      mpSessionRef.current = {
        networkRole: 'client',
        peerId: myPeerId,
        slots: snapshot.slots,
        fullSync: snapshot,
      };
      setFaction(myFaction);
      setMapMode('domination');
      setDebugEnemyMode('ai');
      setDebugConsoleOpen(false);
      debugConsoleOpenRef.current = false;
      setIsMultiplayer(true);
      setPaused(false);
      setStatus('loading');
      setHud(null);
      setStarted(true);
      lockPointer(viewport.current);
    },
    onFullSync: (packet) => {
      mpSessionRef.current.fullSync = packet;
      mpSessionRef.current.slots = packet.slots;
      game.current?.applyFullSync(packet);
    },
    onSlotReplaced: (packet) => {
      game.current?.updateSlots(packet.slots, packet.notice);
      const session = mpSessionRef.current;
      session.slots = packet.slots;
      if (session.fullSync) session.fullSync = { ...session.fullSync, slots: packet.slots };
    },
    onWorldState: (packet) => {
      game.current?.applyWorldState(packet);
    },
    onShotFired: (packet) => {
      game.current?.applyRemoteShot(packet);
    },
    onHitEvent: (packet) => {
      game.current?.applyRemoteHit(packet);
    },
    onTreeKnock: (packet) => {
      game.current?.applyRemoteTreeKnock(packet);
    },
    onPingsUpdated: (pings) => {
      game.current?.updatePings(pings);
    },
    onRoomExited: () => {
      if (document.pointerLockElement === viewport.current) {
        document.exitPointerLock?.();
      }
      mpSessionRef.current = { networkRole: 'offline', peerId: null, slots: [], fullSync: null };
      setStarted(false);
      setIsMultiplayer(false);
      setPaused(false);
      setHud(null);
      setMenuScreen('multiplayer');
    },
  });

  const rtcRef = useRef(rtc);
  rtcRef.current = rtc;

  const isSadmin = useAuthStore((state) => state.user?.userType === 'sadmin');
  const canUseDebugMap = import.meta.env.DEV || isSadmin;
  const debugConsoleAllowed = useAuthStore(canUseDebugConsole);

  const appVolume = useDesktopStore((state) => state.appVolumes['compact-field'] ?? 100);
  const setAppVolume = useDesktopStore((state) => state.setAppVolume);

  const ready = status === 'ready';
  const error = status.endsWith('-error');

  function lockPointer(el: HTMLElement | null) {
    if (!el || document.pointerLockElement === el) return;
    try {
      Promise.resolve(el.requestPointerLock?.()).catch(() => {});
    } catch {
      // Ignore pointer lock errors when blocked by browser/sandbox
    }
  }

  function clearInputState() {
    lastMouse.current = null;
    keyboard.current.clear();
    game.current?.setFireHeld(false);
  }

  function setDebugConsole(open: boolean) {
    if (open && !canUseDebugConsole(useAuthStore.getState())) return;
    debugConsoleOpenRef.current = open;
    setDebugConsoleOpen(open);
    if (open) {
      clearInputState();
      if (document.pointerLockElement === viewport.current) {
        document.exitPointerLock?.();
      }
    } else if (started && !pausedRef.current) {
      lockPointer(viewport.current);
    }
  }

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    if (!debugConsoleAllowed && debugConsoleOpenRef.current) {
      debugConsoleOpenRef.current = false;
      setDebugConsoleOpen(false);
    }
  }, [debugConsoleAllowed]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SENSITIVITY_STORAGE_KEY, String(mouseSensitivity));
    } catch {
      // Ignore storage errors
    }
  }, [mouseSensitivity]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(document.fullscreenElement === appRoot.current);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!started || !viewport.current) return;
    const isActive = () => {
      if (pausedRef.current) return false;
      const desktop = useDesktopStore.getState();
      return desktop.activeAppId === windowId && !desktop.isStartMenuOpen &&
        !desktop.isTaskViewOpen && !desktop.isSearchOpen && !desktop.isRunDialogOpen &&
        !desktop.isLockScreenOpen && !desktop.isPeekingDesktop;
    };
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let loaded = false;

    const mp = mpSessionRef.current;
    game.current = createCompactField({
      viewport: viewport.current,
      faction,
      mapMode,
      networkRole: mp.networkRole,
      myPeerId: mp.peerId,
      initialSlots: mp.slots.length > 0 ? mp.slots : undefined,
      initialFullSync: mp.fullSync,
      isActive,
      isPressed: (key) => keyboard.current.has(key),
      clearInput: clearInputState,
      onViewChange: (nextView, nextZoomed) => {
        setViewMode(nextView);
        setZoomed(nextZoomed);
      },
      onMatchUpdate: setHud,
      onClientInput: (input) => rtcRef.current.sendClientInput(input),
      onStatus: (nextStatus) => {
        loaded = nextStatus === 'ready';
        setStatus(nextStatus);
        if (nextStatus === 'ready' && mp.networkRole === 'client') rtcRef.current.requestSync();
      },
    });

    window.addEventListener('keydown', (event) => {
      const target = event.target;
      if (!loaded || event.altKey || event.ctrlKey || event.metaKey ||
        (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)))) return;
      if (event.code === 'Escape' && !event.repeat) {
        const desktop = useDesktopStore.getState();
        if (desktop.activeAppId === windowId) {
          event.preventDefault();
          game.current?.setFireHeld(false);
          setPaused((prev) => {
            const next = !prev;
            if (next && document.pointerLockElement === viewport.current) {
              document.exitPointerLock?.();
            }
            return next;
          });
        }
        return;
      }
      if (!isActive() || event.defaultPrevented) return;
      if ((event.code === 'Backquote' || event.code === 'F9') && !event.repeat &&
        canUseDebugConsole(useAuthStore.getState())) {
        event.preventDefault();
        setDebugConsole(!debugConsoleOpenRef.current);
        return;
      }
      if (event.code === 'Tab') {
        event.preventDefault();
        setShowScoreboard(true);
        return;
      }
      if (event.code === 'KeyM' && !event.repeat) {
        event.preventDefault();
        setShowLargeMap((prev) => !prev);
        return;
      }
      if (event.code === 'KeyR' && !event.repeat) {
        event.preventDefault();
        game.current?.toggleRepair();
        return;
      }
      if (event.code === 'KeyF' && !event.repeat) {
        event.preventDefault();
        game.current?.toggleEnterExitVehicle();
        return;
      }
      if (event.code === 'KeyC' && !event.repeat) {
        event.preventDefault();
        game.current?.togglePerspective();
        return;
      }
      if (event.code === 'KeyZ' && !event.repeat) {
        event.preventDefault();
        game.current?.toggleProne();
        return;
      }
      if (event.code === 'Space' && !event.repeat) {
        event.preventDefault();
        game.current?.jumpInfantry();
        return;
      }
      if (event.code === 'Digit1' && !event.repeat) {
        event.preventDefault();
        game.current?.setWeapon('cannon');
        return;
      }
      if (event.code === 'Digit2' && !event.repeat) {
        event.preventDefault();
        game.current?.setWeapon('coax');
        return;
      }
      if (!DRIVE_KEYS.has(event.code)) return;
      event.preventDefault();
      keyboard.current.add(event.code);
    }, options);

    window.addEventListener('keyup', (event) => {
      if (event.code === 'Tab') {
        setShowScoreboard(false);
      }
      keyboard.current.delete(event.code);
    }, options);

    window.addEventListener('pointerup', (event) => {
      if (event.button === 0) game.current?.setFireHeld(false);
    }, options);

    window.addEventListener('blur', clearInputState, options);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearInputState();
    }, options);
    document.addEventListener('pointerlockchange', () => {
      const lockedNow = document.pointerLockElement === viewport.current;
      if (wasLockedRef.current && !lockedNow && loaded && !debugConsoleOpenRef.current) {
        game.current?.setFireHeld(false);
        setPaused(true);
      }
      wasLockedRef.current = lockedNow;
    }, options);

    return () => {
      listeners.abort();
      game.current?.dispose();
      game.current = undefined;
    };
  }, [attempt, faction, mapMode, started, windowId]);

  const isInfantryMode = hud?.player.mode === 'infantry';
  const hpPct = hud
    ? isInfantryMode
      ? Math.max(0, Math.min(100, (hud.player.infantryHp / hud.player.infantryMaxHp) * 100))
      : Math.max(0, Math.min(100, (hud.player.hp / hud.player.maxHp) * 100))
    : 100;
  const winner = hud?.domination.winner ?? null;
  const activeFactionCard = FACTION_CARDS.find((card) => card.id === faction) ?? FACTION_CARDS[0];

  function handleHangarBattleClick() {
    if (hangarMode === 'multiplayer') {
      setMenuScreen('multiplayer');
      return;
    }
    mpSessionRef.current = { networkRole: 'offline', peerId: null, slots: [], fullSync: null };
    setIsMultiplayer(false);
    setMapMode(hangarMode === 'debug' && canUseDebugMap ? 'debug' : 'domination');
    setDebugEnemyMode(hangarMode === 'debug' && canUseDebugMap ? 'idle' : 'ai');
    setDebugConsole(false);
    setStatus('loading');
    setStarted(true);
    lockPointer(viewport.current);
  }

  return (
    <div ref={appRoot} className="compact-field" lang="vi">
      <section className="stage" aria-label="Chiến trường Domination">
        <div
          ref={viewport}
          className="viewport"
          data-aiming={started && !paused && !debugConsoleOpen ? 'true' : 'false'}
          data-sniper={viewMode === '1p' || zoomed ? 'true' : 'false'}
          aria-label="Cảnh 3D xe tăng"
          onContextMenu={(event) => event.preventDefault()}
          onWheel={(event) => {
            if (!started || paused || debugConsoleOpen) return;
            game.current?.zoomStep(event.deltaY);
          }}
          onPointerDown={(event) => {
            if (!started || paused || debugConsoleOpen) return;
            lockPointer(event.currentTarget);
            if (event.button === 0) {
              game.current?.setFireHeld(true);
            } else if (event.button === 2) {
              game.current?.toggleZoom();
            }
          }}
          onPointerUp={(event) => {
            if (event.button === 0) {
              game.current?.setFireHeld(false);
            }
          }}
          onPointerMove={(event) => {
            if (!started || paused || debugConsoleOpen) return;
            const locked = document.pointerLockElement === event.currentTarget;
            if (locked) {
              game.current?.orbit(event.movementX * mouseSensitivity, event.movementY * mouseSensitivity);
            } else {
              if (lastMouse.current) {
                game.current?.orbit(
                  (event.clientX - lastMouse.current.x) * mouseSensitivity,
                  (event.clientY - lastMouse.current.y) * mouseSensitivity,
                );
              }
              lastMouse.current = { x: event.clientX, y: event.clientY };
            }
          }}
          onPointerCancel={() => {
            lastMouse.current = null;
            game.current?.setFireHeld(false);
          }}
          onPointerLeave={() => {
            lastMouse.current = null;
            if (document.pointerLockElement !== viewport.current) {
              game.current?.setFireHeld(false);
            }
          }}
        >
          {started && hud && <DeltaForceReticle hud={hud} />}

          {started && hud && (hud.damagePopups ?? []).length > 0 && (
            <div className="damage-popups" aria-hidden="true">
              {hud.damagePopups.map((p) => (
                <span
                  key={p.id}
                  className={`damage-popup zone-${p.zone}${p.killed ? ' is-kill' : ''}`}
                  style={{ left: `${p.x}%`, top: `${p.y}%` }}
                >
                  -{p.amount}
                  {p.zone === 'engine' && <small> ENGINE!</small>}
                  {p.zone === 'tracks' && <small> TRACK!</small>}
                  {p.zone === 'front' && <small> FRONT</small>}
                </span>
              ))}
            </div>
          )}
        </div>

        {started && hud && (
          <div className="battle-topbar">
            <div className="topbar-team soviet" title="Soviet Tickets">
              <span className="topbar-team-tag">SU</span>
              <b>{hud.domination.sovietTickets}</b>
              <div className="topbar-ticket-track">
                <i style={{ width: `${Math.max(0, Math.min(100, (hud.domination.sovietTickets / 1000) * 100))}%` }} />
              </div>
            </div>

            <div className="capture-strip" aria-label="Trạng thái 4 cứ điểm">
              {hud.domination.zones.map((z) => (
                <div
                  key={z.id}
                  className={`cap-badge owner-${z.owner}${z.contested ? ' contested' : ''}`}
                  title={`Cứ điểm ${z.id}: ${z.owner}`}
                >
                  <span>{z.id}</span>
                  <div className="cap-progress">
                    <i style={{ width: `${Math.abs(z.progress)}%` }} />
                  </div>
                </div>
              ))}
            </div>

            <div className="topbar-team germany" title="Germany Tickets">
              <div className="topbar-ticket-track">
                <i style={{ width: `${Math.max(0, Math.min(100, (hud.domination.germanyTickets / 1000) * 100))}%` }} />
              </div>
              <b>{hud.domination.germanyTickets}</b>
              <span className="topbar-team-tag">DE</span>
            </div>

            {hud.player.inSafezone && (
              <div className="safezone-pill" role="status">
                SAFEZONE
              </div>
            )}
          </div>
        )}

        {started && hud && hud.killfeed.length > 0 && (
          <ul className="killfeed" aria-label="Nhật ký hạ gục">
            {hud.killfeed.map((k) => (
              <li key={k.id} className={`kf-${k.killerFaction}`}>
                <b>{k.killer}</b> <span>✕</span> {k.victim}
              </li>
            ))}
          </ul>
        )}

        {started && (
          <div className="top-left-hud">
            <div className="perf-hud-pill" aria-label="Thông số hiệu năng và mạng">
              <span>
                FPS{' '}
                <b className={(hud?.fps ?? 60) >= 50 ? 'is-good' : (hud?.fps ?? 60) >= 30 ? 'is-warn' : 'is-bad'}>
                  {hud?.fps ?? 0}
                </b>
              </span>
              <span>
                PING{' '}
                <b
                  className={
                    !isMultiplayer || rtc.myPing <= 60
                      ? 'is-good'
                      : rtc.myPing <= 130
                        ? 'is-warn'
                        : 'is-bad'
                  }
                >
                  {isMultiplayer && (rtc.gameConnection !== 'connected' || !rtc.myPing) ? '—' : `${rtc.myPing}ms`}
                </b>
              </span>
              <span>
                LOSS{' '}
                <b
                  className={
                    (hud?.packetLoss ?? 0) === 0
                      ? 'is-good'
                      : (hud?.packetLoss ?? 0) <= 3
                        ? 'is-warn'
                        : 'is-bad'
                  }
                >
                  {hud?.packetLoss ?? 0}%
                </b>
              </span>
            </div>
            {isMultiplayer && rtc.roomCode && (
              <div className="mp-hud-pill" aria-label="Thông tin phòng trực tuyến">
                <span>PHÒNG {rtc.roomCode}</span>
                <b>{rtc.gameConnection === 'connected' ? 'MÁY CHỦ' : 'ĐANG KẾT NỐI'}</b>
                <span>{rtc.peers.length}/12 NGƯỜI</span>
              </div>
            )}
          </div>
        )}

        {started && !ready && (
          <div className="range-label">
            <p className="status" role="status" data-state={error ? 'error' : status}>{STATUS[status]}</p>
            {error && (
              <button className="retry" type="button" onClick={() => {
                setStatus('loading');
                setAttempt((value) => value + 1);
              }}>
                Tải lại
              </button>
            )}
          </div>
        )}

        {!started && (
          <div className="hangar-shell">
            <HangarScene faction={faction} />

            {/* Top Action & Mode Bar */}
            <header className="hangar-topbar">
              <div className="hangar-brand">
                <div className="hangar-brand-mark" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 14h14l4-3h-5l-2-4H7L5 11H3z" />
                    <rect x="4" y="14" width="16" height="4" rx="2" />
                  </svg>
                </div>
                <div className="hangar-brand-text">
                  <strong>COMPACT FIELD</strong>
                  <span>DOMINATION · 4 CỨ ĐIỂM</span>
                </div>
              </div>

              <div className="hangar-battle-group">
                <button
                  type="button"
                  className="hangar-battle-btn"
                  onClick={handleHangarBattleClick}
                >
                  {hangarMode === 'multiplayer' ? 'PHÒNG ĐẤU' : 'VÀO TRẬN!'}
                </button>
                <div className="hangar-mode-switch" role="group" aria-label="Chế độ chơi">
                  <button
                    type="button"
                    className={`hangar-mode-btn${hangarMode === 'single' ? ' active' : ''}`}
                    onClick={() => {
                      setHangarMode('single');
                      setMenuScreen('main');
                    }}
                  >
                    4v4 AI
                  </button>
                  <button
                    type="button"
                    className={`hangar-mode-btn${hangarMode === 'multiplayer' ? ' active' : ''}`}
                    onClick={() => {
                      setHangarMode('multiplayer');
                      setMenuScreen('multiplayer');
                    }}
                  >
                    6v6 ONLINE
                  </button>
                  {canUseDebugMap && (
                    <button
                      type="button"
                      className={`hangar-mode-btn is-debug${hangarMode === 'debug' ? ' active' : ''}`}
                      onClick={() => {
                        setHangarMode('debug');
                        setMenuScreen('main');
                      }}
                    >
                      TEST RANGE
                    </button>
                  )}
                </div>
              </div>

              <div className="hangar-top-actions">
                <button
                  type="button"
                  className={`hangar-icon-btn${menuScreen === 'settings' ? ' active' : ''}`}
                  title="Cài đặt & Điều khiển"
                  aria-label="Cài đặt & Điều khiển"
                  onClick={() => setMenuScreen((prev) => (prev === 'settings' ? 'main' : 'settings'))}
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={`hangar-icon-btn${isFullscreen ? ' active' : ''}`}
                  title={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
                  aria-label="Toàn màn hình"
                  onClick={() => {
                    if (document.fullscreenElement) {
                      void document.exitFullscreen?.();
                    } else {
                      void appRoot.current?.requestFullscreen?.();
                    }
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
                  </svg>
                </button>
              </div>
            </header>

            {/* Left Vertical Icon Rail */}
            <nav className="hangar-rail" aria-label="Điều hướng Hangar">
              <button
                type="button"
                className={`hangar-rail-btn${menuScreen === 'main' && hangarMode !== 'debug' ? ' active' : ''}`}
                title="Hangar · Chơi đơn 4v4"
                aria-label="Hangar · Chơi đơn 4v4"
                onClick={() => {
                  setHangarMode('single');
                  setMenuScreen('main');
                }}
              >
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
                </svg>
              </button>
              <button
                type="button"
                className={`hangar-rail-btn${menuScreen === 'multiplayer' || (menuScreen === 'main' && hangarMode === 'multiplayer') ? ' active' : ''}`}
                title="Multiplayer · Phòng đấu 6v6"
                aria-label="Multiplayer · Phòng đấu 6v6"
                onClick={() => {
                  setHangarMode('multiplayer');
                  setMenuScreen('multiplayer');
                }}
              >
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
              </button>
              <button
                type="button"
                className={`hangar-rail-btn${menuScreen === 'settings' ? ' active' : ''}`}
                title="Cài đặt & Điều khiển"
                aria-label="Cài đặt & Điều khiển"
                onClick={() => setMenuScreen((prev) => (prev === 'settings' ? 'main' : 'settings'))}
              >
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="4" y1="21" x2="4" y2="14" />
                  <line x1="4" y1="10" x2="4" y2="3" />
                  <line x1="12" y1="21" x2="12" y2="12" />
                  <line x1="12" y1="8" x2="12" y2="3" />
                  <line x1="20" y1="21" x2="20" y2="16" />
                  <line x1="20" y1="12" x2="20" y2="3" />
                  <line x1="1" y1="14" x2="7" y2="14" />
                  <line x1="9" y1="8" x2="15" y2="8" />
                  <line x1="17" y1="16" x2="23" y2="16" />
                </svg>
              </button>
              {canUseDebugMap && (
                <button
                  type="button"
                  className={`hangar-rail-btn${hangarMode === 'debug' && menuScreen === 'main' ? ' active' : ''}`}
                  title="Debug Map · Test Range"
                  aria-label="Debug Map · Test Range"
                  onClick={() => {
                    setHangarMode('debug');
                    setMenuScreen('main');
                  }}
                >
                  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" />
                    <circle cx="12" cy="12" r="3" />
                    <line x1="12" y1="1" x2="12" y2="5" />
                    <line x1="12" y1="19" x2="12" y2="23" />
                    <line x1="1" y1="12" x2="5" y2="12" />
                    <line x1="19" y1="12" x2="23" y2="12" />
                  </svg>
                </button>
              )}
            </nav>

            {/* Right Compact Tank Spec Strip */}
            <aside className="hangar-spec-panel" aria-label="Thông số xe tăng">
              <div className="hangar-spec-head">
                <strong>{activeFactionCard.tank}</strong>
                <span className={`hangar-spec-nation ${activeFactionCard.id}`}>
                  {activeFactionCard.title}
                </span>
              </div>
              <div className="hangar-spec-gun">{activeFactionCard.gun}</div>
              <div className="hangar-stat-list">
                <div className="hangar-stat-row">
                  <div className="hangar-stat-label"><span>Hỏa lực</span><b>{activeFactionCard.stats.dmgLabel} DMG</b></div>
                  <div className="hangar-stat-track"><i style={{ width: `${activeFactionCard.stats.firepower}%` }} /></div>
                </div>
                <div className="hangar-stat-row">
                  <div className="hangar-stat-label"><span>Sinh tồn</span><b>{activeFactionCard.stats.hpLabel} HP</b></div>
                  <div className="hangar-stat-track"><i style={{ width: `${activeFactionCard.stats.hp}%` }} /></div>
                </div>
                <div className="hangar-stat-row">
                  <div className="hangar-stat-label"><span>Tốc độ</span><b>{activeFactionCard.stats.speedLabel}</b></div>
                  <div className="hangar-stat-track"><i style={{ width: `${activeFactionCard.stats.speed}%` }} /></div>
                </div>
                <div className="hangar-stat-row">
                  <div className="hangar-stat-label"><span>Nạp đạn</span><b>{activeFactionCard.stats.reloadLabel}</b></div>
                  <div className="hangar-stat-track"><i style={{ width: `${activeFactionCard.stats.reload}%` }} /></div>
                </div>
              </div>
              <div className="hangar-orbit-hint">Kéo chuột để xoay · Cuộn để zoom</div>
            </aside>

            {/* Bottom Horizontal Tank Carousel */}
            <div className="hangar-carousel" role="group" aria-label="Chọn xe tăng">
              {FACTION_CARDS.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  className={`hangar-tank-card${faction === card.id ? ' selected' : ''}`}
                  onClick={() => setFaction(card.id)}
                >
                  <span className="hangar-tank-tier">TIER {card.tier}</span>
                  <div className="hangar-tank-flag" aria-hidden="true">
                    {card.id === 'soviet' ? (
                      <svg viewBox="0 0 38 26" width="38" height="26">
                        <rect width="38" height="26" fill="#9c2420" />
                        <polygon points="10,4.5 11.4,8.6 15.7,8.6 12.2,11.1 13.5,15.2 10,12.7 6.5,15.2 7.8,11.1 4.3,8.6 8.6,8.6" fill="#f5c542" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 38 26" width="38" height="26">
                        <rect width="38" height="26" fill="#232830" />
                        <rect y="9" width="38" height="8" fill="#a8322a" />
                        <rect x="15" width="8" height="26" fill="#a8322a" />
                        <rect x="17" y="2" width="4" height="22" fill="#eef2f6" />
                        <rect x="7" y="11" width="24" height="4" fill="#eef2f6" />
                      </svg>
                    )}
                  </div>
                  <div className="hangar-tank-meta">
                    <strong>{card.tank}</strong>
                    <span>{card.title} · {card.stats.hpLabel} HP</span>
                  </div>
                </button>
              ))}
            </div>

            {/* Multiplayer Modal Drawer */}
            {menuScreen === 'multiplayer' && (
              <div
                className="hangar-modal-backdrop"
                onClick={(e) => {
                  if (e.target === e.currentTarget && !rtc.roomCode) {
                    setMenuScreen('main');
                  }
                }}
              >
                <MultiplayerPanel
                  roomCode={rtc.roomCode}
                  roomName={rtc.roomName}
                  visibility={rtc.visibility}
                  roomStatus={rtc.roomStatus}
                  myPeerId={rtc.myPeerId}
                  isHost={rtc.isHost}
                  myTeam={rtc.myTeam}
                  peers={rtc.peers}
                  connectedMap={rtc.connectedMap}
                  isConnecting={rtc.isConnecting}
                  error={rtc.error}
                  onBack={() => setMenuScreen('main')}
                  onListRooms={rtc.listRooms}
                  onCreateRoom={rtc.createRoom}
                  onJoinRoom={rtc.joinRoom}
                  onSwitchTeam={rtc.switchTeam}
                  onKickPlayer={rtc.kickPlayer}
                  onLeaveRoom={rtc.leaveRoom}
                  onStartMatch={rtc.startMatch}
                />
              </div>
            )}

            {/* Settings Modal Drawer */}
            {menuScreen === 'settings' && (
              <div
                className="hangar-modal-backdrop"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setMenuScreen('main');
                }}
              >
                <div className="hangar-modal-card">
                  <div className="hangar-modal-head">
                    <div>
                      <h2>CÀI ĐẶT &amp; ĐIỀU KHIỂN</h2>
                      <p className="briefing-sub">Tùy chỉnh âm thanh, độ nhạy chuột và hiển thị</p>
                    </div>
                    <button
                      type="button"
                      className="menu-back-btn"
                      onClick={() => setMenuScreen('main')}
                    >
                      Đóng
                    </button>
                  </div>
                  <div className="settings-list">
                    <label className="setting-row">
                      <div className="setting-label">
                        <span>Âm lượng trò chơi</span>
                        <b>{appVolume}%</b>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={appVolume}
                        onChange={(e) => setAppVolume('compact-field', Number(e.target.value))}
                      />
                    </label>
                    <label className="setting-row">
                      <div className="setting-label">
                        <span>Độ nhạy chuột</span>
                        <b>{mouseSensitivity.toFixed(1)}x</b>
                      </div>
                      <input
                        type="range"
                        min={0.4}
                        max={2}
                        step={0.1}
                        value={mouseSensitivity}
                        onChange={(e) => setMouseSensitivity(Number(e.target.value))}
                      />
                    </label>
                    <div className="setting-row setting-inline">
                      <div className="setting-label">
                        <span>Chế độ toàn màn hình</span>
                        <b>{isFullscreen ? 'Bật' : 'Tắt'}</b>
                      </div>
                      <button
                        type="button"
                        className="menu-back-btn"
                        onClick={() => {
                          if (document.fullscreenElement) {
                            void document.exitFullscreen?.();
                          } else {
                            void appRoot.current?.requestFullscreen?.();
                          }
                        }}
                      >
                        {isFullscreen ? 'Thoát Fullscreen' : 'Bật Fullscreen'}
                      </button>
                    </div>
                  </div>
                  <div className="controls-hint-grid" aria-label="Hướng dẫn phím">
                    <div><span>WASD / Shift</span> Đi bộ / Chạy</div>
                    <div><span>Space / C / Z</span> Nhảy / Ngồi / Nằm</div>
                    <div><span>Chuột trái</span> Bắn</div>
                    <div><span>Chuột phải / Cuộn</span> Zoom</div>
                    <div><span>1 / 2</span> Pháo / Súng máy</div>
                    <div><span>C</span> Đổi góc nhìn (Trong xe)</div>
                    <div><span>F</span> Lên / Xuống xe</div>
                    <div><span>R</span> Sửa xe (Ngoài xe nhanh ×4)</div>
                    <div><span>M</span> Phóng to bản đồ</div>
                    <div><span>Tab / ESC</span> Điểm / Tạm dừng</div>
                  </div>
                  <p className="asset-credit">
                    Cây và bụi từ{' '}
                    <a href="https://sketchfab.com/3d-models/gravel-rally-tree-pack-27-trees-3-seasons-65da19fc1a4449a988f8dbaf2513ae59" target="_blank" rel="noreferrer">
                      Gravel Rally Tree Pack
                    </a>{' '}
                    của deni_spa · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a> ·
                    Đã lọc biến thể mùa xuân và chỉnh kích thước cho game.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {started && paused && !winner && (
          <div
            className="respawn-overlay pause-overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setPaused(false);
                lockPointer(viewport.current);
              }
            }}
          >
            <div className="respawn-card pause-card">
              <h3>{isMultiplayer ? `TRẬN ĐẤU · PHÒNG ${rtc.roomCode ?? ''}` : 'TẠM DỪNG'}</h3>
              <p>Nhấn <b>ESC</b> hoặc click ra ngoài để tiếp tục</p>
              {!isMultiplayer && (
                <div className="tank-switcher" role="group" aria-label="Chọn phe">
                  <button
                    type="button"
                    className={`tank-option${faction === 'soviet' ? ' active' : ''}`}
                    onClick={() => {
                      if (faction === 'soviet') return;
                      setPaused(false);
                      setStatus('loading');
                      setHud(null);
                      setFaction('soviet');
                    }}
                  >
                    Soviet · T-34
                  </button>
                  <button
                    type="button"
                    className={`tank-option${faction === 'germany' ? ' active' : ''}`}
                    onClick={() => {
                      if (faction === 'germany') return;
                      setPaused(false);
                      setStatus('loading');
                      setHud(null);
                      setFaction('germany');
                    }}
                  >
                    Germany · Tiger I
                  </button>
                </div>
              )}
              <div className="pause-actions">
                <button
                  type="button"
                  className="start-battle-btn"
                  onClick={() => {
                    setPaused(false);
                    lockPointer(viewport.current);
                  }}
                >
                  Tiếp tục
                </button>
                {!isMultiplayer && (
                  <button
                    className="reset"
                    type="button"
                    disabled={!ready}
                    onClick={() => {
                      game.current?.reset();
                      setPaused(false);
                      lockPointer(viewport.current);
                    }}
                  >
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 11a8 8 0 1 1 2.3 6.7M4 5v6h6" /></svg>
                    Đặt lại
                  </button>
                )}
                {isMultiplayer && (
                  <button
                    type="button"
                    className="menu-back-btn"
                    onClick={() => {
                      if (document.fullscreenElement) {
                        void document.exitFullscreen?.();
                      }
                      void rtc.leaveRoom();
                      mpSessionRef.current = { networkRole: 'offline', peerId: null, slots: [], fullSync: null };
                      setStarted(false);
                      setIsMultiplayer(false);
                      setPaused(false);
                      setHud(null);
                      setMenuScreen('multiplayer');
                    }}
                  >
                    Rời phòng (AI sẽ thế chỗ)
                  </button>
                )}
                <button
                  type="button"
                  className="menu-back-btn"
                  onClick={() => {
                    if (document.fullscreenElement) {
                      void document.exitFullscreen?.();
                    } else {
                      void appRoot.current?.requestFullscreen?.();
                    }
                  }}
                >
                  {isFullscreen ? 'Thoát Fullscreen' : 'Fullscreen'}
                </button>
                <button
                  type="button"
                  className="pause-exit-btn"
                  onClick={() => {
                    if (document.fullscreenElement) {
                      void document.exitFullscreen?.();
                    }
                    void rtc.leaveRoom();
                    useDesktopStore.getState().closeWindow(windowId);
                  }}
                >
                  Thoát
                </button>
              </div>
            </div>
          </div>
        )}

        {started && showLargeMap && !paused && hud && (
          <div className="large-map-overlay" aria-label="Bản đồ chiến thuật phóng to">
            <div className="large-map-card">
              <div className="large-map-header">
                <span>BẢN ĐỒ CHIẾN THUẬT</span>
                <small>Nhấn M để đóng</small>
              </div>
              <TacticalMinimap hud={hud} playerFaction={faction} size={460} expanded />
            </div>
          </div>
        )}

        {started && showScoreboard && !paused && hud && (
          <div className="scoreboard-overlay" aria-label="Bảng điểm">
            <div className="scoreboard-card">
              <div className="scoreboard-header">
                <span>BẢNG ĐIỂM TRẬN ĐẤU</span>
                <small>Giữ TAB để xem</small>
              </div>
              <div className="scoreboard-teams">
                {(['soviet', 'germany'] as const).map((teamFaction) => {
                  const teamEntries = (hud.scoreboard ?? [])
                    .filter((entry) => entry.faction === teamFaction)
                    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
                  const teamTickets = teamFaction === 'soviet'
                    ? hud.domination.sovietTickets
                    : hud.domination.germanyTickets;
                  return (
                    <div key={teamFaction} className={`scoreboard-team ${teamFaction}`}>
                      <div className="scoreboard-team-title">
                        <span>{teamFaction === 'soviet' ? 'SOVIET · T-34' : 'GERMANY · TIGER I'}</span>
                        <span>{teamTickets}</span>
                      </div>
                      <table className="scoreboard-table">
                        <thead>
                          <tr>
                            <th>Người chơi</th>
                            <th>K</th>
                            <th>D</th>
                            <th>A</th>
                            <th>Ping</th>
                          </tr>
                        </thead>
                        <tbody>
                          {teamEntries.map((entry) => (
                            <tr
                              key={entry.id}
                              className={`${entry.isPlayer ? 'is-player' : ''}${!entry.alive ? ' is-dead' : ''}`}
                            >
                              <td>{entry.name}</td>
                              <td>{entry.kills}</td>
                              <td>{entry.deaths}</td>
                              <td>{entry.assists}</td>
                              <td>{entry.isHuman ? `${entry.ping}ms` : 'AI'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {started && hud && !hud.player.alive && !winner && (
          <div className="respawn-overlay">
            <div className="respawn-card">
              <h3>{isInfantryMode ? 'BỘ BINH ĐÃ HY SINH' : 'XE TĂNG ĐÃ BỊ PHÁ HỦY'}</h3>
              <p>Hồi sinh tại căn cứ sau <b>{Math.ceil(hud.player.respawnTimer)}s</b></p>
            </div>
          </div>
        )}

        {started && winner && (
          <div className="respawn-overlay">
            <div className="respawn-card victory">
              <h3>{winner === faction ? 'CHIẾN THẮNG!' : 'THẤT BẠI'}</h3>
              <p>
                Phe <b>{winner === 'soviet' ? 'Soviet' : 'Germany'}</b> đã giành quyền kiểm soát chiến trường · Hạ gục: <b>{hud?.player.kills ?? 0}</b>
              </p>
              <div className="victory-actions">
                {!isMultiplayer ? (
                  <button type="button" className="start-battle-btn" onClick={() => game.current?.reset()}>
                    Chơi lại
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="menu-back-btn"
                      onClick={() => {
                        void rtc.leaveRoom();
                        mpSessionRef.current = { networkRole: 'offline', peerId: null, slots: [], fullSync: null };
                        setStarted(false);
                        setIsMultiplayer(false);
                        setPaused(false);
                        setHud(null);
                        setMenuScreen('multiplayer');
                      }}
                    >
                      Rời phòng
                    </button>
                    {rtc.isHost ? (
                      <button
                        type="button"
                        className="start-battle-btn"
                        onClick={rtc.resetMatch}
                      >
                        Chơi lại (Toàn phòng)
                      </button>
                    ) : (
                      <span className="mp-wait-host">Đang chờ chủ phòng bắt đầu ván mới...</span>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {started && hud && hud.player.alive && hud.player.repairing && (
          <div className="repair-overlay" aria-live="polite" aria-label="Đang sửa xe">
            <div className="repair-ring-wrap">
              <svg className="repair-ring-svg" viewBox="0 0 84 84" width="84" height="84" aria-hidden="true">
                <circle className="repair-ring-track" cx="42" cy="42" r="34" />
                <circle
                  className="repair-ring-fill"
                  cx="42"
                  cy="42"
                  r="34"
                  strokeDasharray={2 * Math.PI * 34}
                  strokeDashoffset={(2 * Math.PI * 34) * (1 - hud.player.repairProgress)}
                />
              </svg>
              <span className="repair-ring-time">{hud.player.repairRemaining.toFixed(1)}s</span>
            </div>
            <div className="repair-ring-label">ĐANG SỬA · {hud.player.repairLabel}</div>
          </div>
        )}

        {started && debugConsoleAllowed && (
          <div className="debug-console-dock">
            {!debugConsoleOpen ? (
              <button
                type="button"
                className="debug-toggle-pill"
                onClick={() => setDebugConsole(true)}
                title="Mở Debug Console (~ hoặc F9)"
              >
                [~ / F9] DEBUG CONSOLE
              </button>
            ) : (
              <div className="debug-console-panel" role="dialog" aria-label="Debug Console">
                <div className="debug-console-header">
                  <strong>DEBUG CONSOLE</strong>
                  <button
                    type="button"
                    className="debug-close-btn"
                    onClick={() => setDebugConsole(false)}
                  >
                    Đóng [~]
                  </button>
                </div>

                {hud && (
                  <div className="debug-telemetry">
                    <span>{isInfantryMode ? `BỘ BINH (${hud.player.infantryId.toUpperCase()})` : 'TRONG XE TĂNG'}</span>
                    <span>
                      {isInfantryMode
                        ? `Bộ binh HP ${hud.player.infantryHp}/${hud.player.infantryMaxHp} · Tank HP ${hud.player.hp}/${hud.player.maxHp}`
                        : `HP ${hud.player.hp}/${hud.player.maxHp}`}
                    </span>
                    <span>{Math.round(hud.player.speedKmh)} km/h</span>
                    <span>
                      {hud.player.engineDamaged ? 'Động cơ: HỎNG' : 'Động cơ: OK'} ·{' '}
                      {hud.player.leftTrackDamaged ? 'Xích T: HỎNG' : 'Xích T: OK'} ·{' '}
                      {hud.player.rightTrackDamaged ? 'Xích P: HỎNG' : 'Xích P: OK'}
                    </span>
                  </div>
                )}

                <div className="debug-section">
                  <span className="debug-section-title">Tự gây sát thương (Tank của bạn)</span>
                  <div className="debug-btn-grid">
                    <button type="button" onClick={() => game.current?.debugDamagePlayer('hp')}>
                      -100 HP
                    </button>
                    <button type="button" onClick={() => game.current?.debugDamagePlayer('engine')}>
                      Hư Động cơ
                    </button>
                    <button type="button" onClick={() => game.current?.debugDamagePlayer('leftTrack')}>
                      Hư Xích trái
                    </button>
                    <button type="button" onClick={() => game.current?.debugDamagePlayer('rightTrack')}>
                      Hư Xích phải
                    </button>
                    <button type="button" className="is-good" onClick={() => game.current?.debugFullRestorePlayer()}>
                      Hồi đầy &amp; Sửa hết
                    </button>
                    <button type="button" className="is-danger" onClick={() => game.current?.debugDamagePlayer('kill')}>
                      Tự hủy xe
                    </button>
                  </div>
                </div>

                {mapMode === 'debug' && (
                  <div className="debug-section">
                    <span className="debug-section-title">Hành vi Tank địch</span>
                    <div className="debug-mode-row">
                      {([
                        ['idle', 'Đứng yên'],
                        ['patrol', 'Tuần tra'],
                        ['ai', 'AI chiến đấu'],
                      ] as const).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          className={debugEnemyMode === mode ? 'active' : ''}
                          onClick={() => {
                            setDebugEnemyMode(mode);
                            game.current?.debugSetEnemyMode(mode);
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="debug-section">
                  <span className="debug-section-title">Reset &amp; Môi trường</span>
                  <div className="debug-btn-grid">
                    <button type="button" onClick={() => game.current?.debugRespawnEnemies()}>
                      Hồi sinh địch
                    </button>
                    <button type="button" onClick={() => game.current?.debugResetTrees()}>
                      Reset cây &amp; cột
                    </button>
                    <button type="button" onClick={() => game.current?.debugClearWrecks()}>
                      Xóa xác xe
                    </button>
                    <button type="button" className="is-accent" onClick={() => game.current?.reset()}>
                      Reset toàn bộ
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {started && hud && hud.player.alive && !hud.player.repairing && !winner && (
          <div className="interaction-prompt-dock" aria-live="polite">
            {isInfantryMode ? (
              <>
                {hud.player.nearbyEnterTankLabel && (
                  <span className="interaction-pill is-enter">[F] Lên xe · {hud.player.nearbyEnterTankLabel}</span>
                )}
                {hud.player.nearbyRepairTankLabel && (
                  <span className="interaction-pill is-repair">[R] Sửa xe · {hud.player.nearbyRepairTankLabel} (1×)</span>
                )}
              </>
            ) : (
              <span className="interaction-pill is-exit">[F] Xuống xe</span>
            )}
          </div>
        )}

        {started && (
          <div className="hud mtc-hud">
            <div className="mtc-left-dock">
              <TacticalMinimap hud={hud} playerFaction={faction} />
            </div>

            <div className="mtc-right-dock">
              {hud && (
                <div className="tank-vitals">
                  {!isInfantryMode && (hud.player.engineDamaged || hud.player.leftTrackDamaged || hud.player.rightTrackDamaged || hud.player.hp < hud.player.maxHp) && (
                    <div className="module-alerts">
                      {hud.player.engineDamaged && <span className="module-alert">ĐỘNG CƠ HỎNG</span>}
                      {hud.player.leftTrackDamaged && <span className="module-alert">XÍCH TRÁI HỎNG</span>}
                      {hud.player.rightTrackDamaged && <span className="module-alert">XÍCH PHẢI HỎNG</span>}
                      {!hud.player.repairing && (
                        <span className="module-alert is-repair-hint">[R] SỬA TRONG XE (×4 CHẬM)</span>
                      )}
                    </div>
                  )}
                  <div className="vital-box">
                    <span>
                      {isInfantryMode
                        ? `${hud.player.infantryId === 'azusa' ? 'AZUSA' : 'KOHARU'} (${hud.player.infantryStance === 'prone' ? 'NẰM' : hud.player.infantryStance === 'crouch' ? 'NGỒI' : 'ĐỨNG'}) · HP ${hud.player.infantryHp}/${hud.player.infantryMaxHp}`
                        : `HP ${hud.player.hp}/${hud.player.maxHp}`}
                    </span>
                    <div className="vital-bar hp"><i style={{ width: `${hpPct}%` }} /></div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
