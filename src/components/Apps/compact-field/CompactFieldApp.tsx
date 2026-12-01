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
import { MultiplayerPanel } from './MultiplayerPanel';
import { TacticalMinimap } from './TacticalMinimap';
import { useCompactFieldWebRtc } from './useCompactFieldWebRtc';
import './compactField.css';

const DRIVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);

const STATUS = {
  loading: 'Đang tải chiến trường',
  ready: 'Sẵn sàng chiến đấu',
  'model-error': 'Không tải được dữ liệu trận đấu',
  'webgl-error': 'Trình duyệt chưa chạy được WebGL',
};

const FACTION_CARDS: ReadonlyArray<{
  id: Faction;
  title: string;
  tank: string;
  specs: string;
}> = [
  {
    id: 'soviet',
    title: 'SOVIET',
    tank: 'T-34 (57mm ZiS-4)',
    specs: '56 km/h · Nạp đạn 2.21s · HP 820 · DMG 155 · Căn cứ Tây',
  },
  {
    id: 'germany',
    title: 'GERMANY',
    tank: 'Tiger I (8,8cm Kw.K. 43)',
    specs: '40 km/h · Nạp đạn 7.48s · HP 1150 · DMG 240 · Căn cứ Đông',
  },
];

type MenuScreen = 'main' | 'single' | 'multiplayer' | 'settings' | 'debug';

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

  const rtc = useCompactFieldWebRtc({
    onMatchStarted: ({ slots, myFaction, isHost, myPeerId }) => {
      mpSessionRef.current = {
        networkRole: isHost ? 'host' : 'client',
        peerId: myPeerId,
        slots,
        fullSync: null,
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
    onPeerJoinedInMatch: (peer) => {
      const engine = game.current;
      if (!engine) return null;
      const alreadyIn = engine.exportFullSync().slots.some((s) => s.peerId === peer.peerId);
      const res = engine.replaceAiSlotWithPlayer(peer.peerId, peer.username, peer.team);
      if (!res) return null;
      return { slot: res.slot, fullSync: res.fullSync, replaced: !alreadyIn };
    },
    onPeerLeftInMatch: (peerId) => {
      const engine = game.current;
      if (!engine) return null;
      const reverted = engine.revertHumanSlotToAi(peerId);
      if (!reverted) return null;
      return engine.exportFullSync().slots;
    },
    onFullSync: (packet) => {
      if (game.current) {
        game.current.applyFullSync(packet);
      } else {
        mpSessionRef.current.fullSync = packet;
      }
    },
    onSlotReplaced: (packet) => {
      game.current?.updateSlots(packet.slots, packet.notice);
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
    onClientInput: (peerId, input) => {
      game.current?.applyClientInput(peerId, input);
    },
    onMatchReset: (packet) => {
      game.current?.applyFullSync(packet.fullSync);
    },
    onPingsUpdated: (pings) => {
      game.current?.updatePings(pings);
    },
    onPromotedToHost: (newHostPeerId, activePeerIds) => {
      game.current?.promoteToHost(newHostPeerId, activePeerIds);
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
      onHostWorldState: (packet) => rtcRef.current.sendWorldState(packet),
      onHostShotFired: (packet) => rtcRef.current.sendShotFired(packet),
      onHostHitEvent: (packet) => rtcRef.current.sendHitEvent(packet),
      onHostTreeKnock: (packet) => rtcRef.current.sendTreeKnock(packet),
      onClientInput: (input) => rtcRef.current.sendClientInput(input),
      onStatus: (nextStatus) => {
        loaded = nextStatus === 'ready';
        setStatus(nextStatus);
        if (nextStatus === 'ready' && mpSessionRef.current.fullSync) {
          game.current?.applyFullSync(mpSessionRef.current.fullSync);
          mpSessionRef.current.fullSync = null;
        }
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
      if (canUseDebugMap && (event.code === 'Backquote' || event.code === 'F9') && !event.repeat) {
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
        if (!isMultiplayer) {
          game.current?.reset();
        }
        return;
      }
      if (event.code === 'KeyF' && !event.repeat) {
        event.preventDefault();
        game.current?.toggleRepair();
        return;
      }
      if (event.code === 'KeyC' && !event.repeat) {
        event.preventDefault();
        game.current?.togglePerspective();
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

  const hpPct = hud ? Math.max(0, Math.min(100, (hud.player.hp / hud.player.maxHp) * 100)) : 100;
  const winner = hud?.domination.winner ?? null;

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
                    !isMultiplayer || rtc.isHost || rtc.myPing <= 60
                      ? 'is-good'
                      : rtc.myPing <= 130
                        ? 'is-warn'
                        : 'is-bad'
                  }
                >
                  {isMultiplayer ? (rtc.isHost ? 0 : rtc.myPing) : 0}ms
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
                <b>{rtc.isHost ? 'HOST' : `${rtc.myPing}ms`}</b>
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
          <div className="briefing-overlay">
            {menuScreen === 'main' && (
              <div className="briefing-card main-menu-card">
                <h2>DOMINATION · CHIẾM CỨ ĐIỂM (A · B · C · D)</h2>
                <p className="briefing-sub">4v4 Tank Only · Đồi núi rừng rậm &amp; đường nhựa trung tâm</p>
                <div className="main-menu-options" role="navigation" aria-label="Menu chính">
                  <button
                    type="button"
                    className="main-menu-btn is-primary"
                    onClick={() => setMenuScreen('single')}
                  >
                    <strong>SINGLE PLAYER</strong>
                    <span>Đấu 4v4 với AI · Chọn phe &amp; vào trận</span>
                  </button>
                  <button
                    type="button"
                    className="main-menu-btn"
                    onClick={() => setMenuScreen('multiplayer')}
                  >
                    <strong>MULTIPLAYER</strong>
                    <span>Đấu 6v6 WebRTC · Chọn Team · Bù AI &amp; vào giữa trận</span>
                  </button>
                  <button
                    type="button"
                    className="main-menu-btn"
                    onClick={() => setMenuScreen('settings')}
                  >
                    <strong>SETTINGS</strong>
                    <span>Âm lượng, độ nhạy chuột &amp; điều khiển</span>
                  </button>
                  {canUseDebugMap && (
                    <button
                      type="button"
                      className="main-menu-btn is-debug"
                      onClick={() => setMenuScreen('debug')}
                    >
                      <strong>DEBUG MAP</strong>
                      <span>Test Range · Mục tiêu đứng yên (DEV / SADMIN)</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {menuScreen === 'single' && (
              <div className="briefing-card">
                <h2>SINGLE PLAYER · CHỌN PHE</h2>
                <p className="briefing-sub">4v4 Tank Only · Đồi núi rừng rậm &amp; đường nhựa trung tâm</p>
                <div className="faction-grid">
                  {FACTION_CARDS.map((card) => (
                    <button
                      key={card.id}
                      type="button"
                      className={`faction-card ${card.id}${faction === card.id ? ' selected' : ''}`}
                      onClick={() => setFaction(card.id)}
                    >
                      <span className="fc-tag">{card.title}</span>
                      <strong>{card.tank}</strong>
                      <small>{card.specs}</small>
                    </button>
                  ))}
                </div>
                <div className="briefing-actions">
                  <button
                    type="button"
                    className="menu-back-btn"
                    onClick={() => setMenuScreen('main')}
                  >
                    Quay lại
                  </button>
                  <button
                    type="button"
                    className="start-battle-btn"
                    onClick={() => {
                      mpSessionRef.current = { networkRole: 'offline', peerId: null, slots: [], fullSync: null };
                      setIsMultiplayer(false);
                      setMapMode('domination');
                      setDebugEnemyMode('ai');
                      setDebugConsole(false);
                      setStatus('loading');
                      setStarted(true);
                      lockPointer(viewport.current);
                    }}
                  >
                    VÀO TRẬN
                  </button>
                </div>
              </div>
            )}

            {menuScreen === 'debug' && canUseDebugMap && (
              <div className="briefing-card">
                <h2>DEBUG MAP · TEST RANGE</h2>
                <p className="briefing-sub">
                  Xe tăng địch/đồng minh đứng yên, kèm cây cối, cỏ, cột điện, đá &amp; nhà để test action
                </p>
                <div className="faction-grid">
                  {FACTION_CARDS.map((card) => (
                    <button
                      key={card.id}
                      type="button"
                      className={`faction-card ${card.id}${faction === card.id ? ' selected' : ''}`}
                      onClick={() => setFaction(card.id)}
                    >
                      <span className="fc-tag">{card.title}</span>
                      <strong>{card.tank}</strong>
                      <small>{card.specs}</small>
                    </button>
                  ))}
                </div>
                <div className="briefing-actions">
                  <button
                    type="button"
                    className="menu-back-btn"
                    onClick={() => setMenuScreen('main')}
                  >
                    Quay lại
                  </button>
                  <button
                    type="button"
                    className="start-battle-btn"
                    onClick={() => {
                      mpSessionRef.current = { networkRole: 'offline', peerId: null, slots: [], fullSync: null };
                      setIsMultiplayer(false);
                      setMapMode('debug');
                      setDebugEnemyMode('idle');
                      setDebugConsole(false);
                      setStatus('loading');
                      setStarted(true);
                      lockPointer(viewport.current);
                    }}
                  >
                    VÀO DEBUG MAP
                  </button>
                </div>
              </div>
            )}

            {menuScreen === 'multiplayer' && (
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
            )}

            {menuScreen === 'settings' && (
              <div className="briefing-card menu-subcard settings-card">
                <h2>SETTINGS</h2>
                <p className="briefing-sub">Tùy chỉnh âm thanh, chuột và hiển thị</p>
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
                  <div><span>WASD</span> Di chuyển</div>
                  <div><span>Chuột trái</span> Bắn</div>
                  <div><span>Chuột phải / Cuộn</span> Zoom</div>
                  <div><span>1 / 2</span> Pháo / Súng máy</div>
                  <div><span>C</span> Đổi góc nhìn</div>
                  <div><span>F</span> Sửa xe</div>
                  <div><span>M</span> Phóng to bản đồ</div>
                  <div><span>Tab / R / ESC</span> Điểm / Đặt lại / Tạm dừng</div>
                </div>
                <div className="briefing-actions">
                  <button
                    type="button"
                    className="menu-back-btn"
                    onClick={() => setMenuScreen('main')}
                  >
                    Quay lại
                  </button>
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
                    Đặt lại<span>R</span>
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
                  className="start-battle-btn"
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
              <h3>XE TĂNG ĐÃ BỊ PHÁ HỦY</h3>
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
                        onClick={() => {
                          const fullSync = game.current?.resetMatchNetwork();
                          if (fullSync) rtc.sendMatchReset(fullSync.round, fullSync);
                        }}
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

        {started && canUseDebugMap && (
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
                    <span>HP {hud.player.hp}/{hud.player.maxHp}</span>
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

        {started && (
          <div className="hud mtc-hud">
            <div className="mtc-left-dock">
              {hud && (
                <div className="mtc-team-scores" aria-label="Điểm hai phe">
                  <div className="mtc-team-badge soviet" title="Soviet Tickets">
                    <span className="mtc-flag-tag">SU</span>
                    <b>{hud.domination.sovietTickets}</b>
                  </div>
                  <div className="mtc-team-badge germany" title="Germany Tickets">
                    <span className="mtc-flag-tag">DE</span>
                    <b>{hud.domination.germanyTickets}</b>
                  </div>
                </div>
              )}
              <TacticalMinimap hud={hud} playerFaction={faction} />
            </div>

            <div className="mtc-right-dock">
              {hud && (
                <div className="tank-vitals">
                  {(hud.player.engineDamaged || hud.player.leftTrackDamaged || hud.player.rightTrackDamaged || hud.player.hp < hud.player.maxHp) && (
                    <div className="module-alerts">
                      {hud.player.engineDamaged && <span className="module-alert">ĐỘNG CƠ HỎNG</span>}
                      {hud.player.leftTrackDamaged && <span className="module-alert">XÍCH TRÁI HỎNG</span>}
                      {hud.player.rightTrackDamaged && <span className="module-alert">XÍCH PHẢI HỎNG</span>}
                      {!hud.player.repairing && (
                        <span className="module-alert is-repair-hint">[F] SỬA XE</span>
                      )}
                    </div>
                  )}
                  <div className="vital-box">
                    <span>HP {hud.player.hp}/{hud.player.maxHp}</span>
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
