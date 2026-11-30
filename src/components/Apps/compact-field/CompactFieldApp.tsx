import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useDesktopStore } from '../../../store/useDesktopStore';
import { createCompactField, type Faction, type MatchHudSnapshot } from './compactFieldEngine';
import { MtcDriverPanel } from './MtcDriverPanel';
import { TacticalMinimap } from './TacticalMinimap';
import { WotReticle } from './WotReticle';
import './compactField.css';

const CONTROL_GROUPS = [
  {
    name: 'Điều khiển xe',
    keys: [
      ['KeyW', 'W', 'Tiến'],
      ['KeyA', 'A', 'Rẽ trái'],
      ['KeyS', 'S', 'Lùi'],
      ['KeyD', 'D', 'Rẽ phải'],
    ],
    directions: [['W / S', 'Tiến / lùi'], ['A / D', 'Rẽ trái / phải']],
  },
  {
    name: 'Điều khiển tháp pháo',
    keys: [
      ['ArrowUp', '↑', 'Nâng nòng'],
      ['ArrowLeft', '←', 'Xoay tháp sang trái'],
      ['ArrowDown', '↓', 'Hạ nòng'],
      ['ArrowRight', '→', 'Xoay tháp sang phải'],
    ],
    directions: [['↑ / ↓', 'Nâng / hạ nòng'], ['← / →', 'Xoay tháp']],
  },
] as const;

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
    specs: '56 km/h · Nạp đạn 2.21s · HP 550 · Căn cứ Tây',
  },
  {
    id: 'germany',
    title: 'GERMANY',
    tank: 'Tiger I (8,8cm Kw.K. 43)',
    specs: '40 km/h · Nạp đạn 7.48s · HP 1150 · Căn cứ Đông',
  },
];

export default function CompactFieldApp({ windowId }: { windowId: string }) {
  const appRoot = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const game = useRef<ReturnType<typeof createCompactField>>(undefined);
  const keyboard = useRef(new Set<string>());
  const pointers = useRef(new Map<number, string>());
  const lastMouse = useRef<{ x: number; y: number } | null>(null);
  const edgeTurn = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const pausedRef = useRef(false);
  const wasLockedRef = useRef(false);

  const [pressed, setPressed] = useState<string[]>([]);
  const [speed, setSpeed] = useState('00');
  const [faction, setFaction] = useState<Faction>('soviet');
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [sniper, setSniper] = useState(false);
  const [pointerPx, setPointerPx] = useState<{ x: number; y: number } | null>(null);
  const [status, setStatus] = useState<keyof typeof STATUS>('loading');
  const [hud, setHud] = useState<MatchHudSnapshot | null>(null);
  const [attempt, setAttempt] = useState(0);

  const ready = status === 'ready';
  const error = status.endsWith('-error');

  const refreshKeys = () => setPressed([...keyboard.current, ...pointers.current.values()]);

  function lockPointer(el: HTMLElement | null) {
    if (!el || document.pointerLockElement === el) return;
    try {
      Promise.resolve(el.requestPointerLock?.()).catch(() => {});
    } catch {
      // Ignore pointer lock errors when blocked by browser/sandbox
    }
  }

  function clearAim() {
    game.current?.clearAim();
    lastMouse.current = null;
    setPointerPx(null);
    if (viewport.current) viewport.current.dataset.aiming = 'false';
  }

  function aimAtPointer(event: MouseEvent<HTMLDivElement>) {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - left;
    const y = event.clientY - top;
    if (!width || !height || !game.current?.aim(2 * x / width - 1, 1 - 2 * y / height)) return;
    event.currentTarget.dataset.aiming = 'true';
    setPointerPx({ x, y });
  }

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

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
    const clearInput = () => {
      clearAim();
      if (!keyboard.current.size && !pointers.current.size) return;
      keyboard.current.clear();
      pointers.current.clear();
      refreshKeys();
    };
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    const keys = new Set<string>(CONTROL_GROUPS.flatMap((group) => group.keys.map(([code]) => code)));
    let loaded = false;

    game.current = createCompactField({
      viewport: viewport.current,
      faction,
      isActive,
      isPressed: (key) => keyboard.current.has(key) || [...pointers.current.values()].includes(key),
      clearInput,
      onSpeed: setSpeed,
      onSniperChange: setSniper,
      onMatchUpdate: setHud,
      onStatus: (nextStatus) => {
        loaded = nextStatus === 'ready';
        setStatus(nextStatus);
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
      if (event.code === 'KeyR' && !event.repeat) game.current?.reset();
      if ((event.code === 'KeyF' || event.code === 'ShiftLeft' || event.code === 'ShiftRight') && !event.repeat) {
        event.preventDefault();
        game.current?.toggleSniper();
        setPointerPx(null);
        return;
      }
      if (!keys.has(event.code)) return;
      event.preventDefault();
      if (!keyboard.current.has(event.code)) {
        if (event.code.startsWith('Arrow')) clearAim();
        keyboard.current.add(event.code);
        refreshKeys();
      }
    }, options);
    window.addEventListener('keyup', (event) => {
      if (keyboard.current.delete(event.code)) refreshKeys();
    }, options);
    window.addEventListener('blur', clearInput, options);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearInput();
    }, options);
    document.addEventListener('pointerlockchange', () => {
      const lockedNow = document.pointerLockElement === viewport.current;
      if (wasLockedRef.current && !lockedNow && loaded) {
        setPaused(true);
      }
      wasLockedRef.current = lockedNow;
    }, options);

    return () => {
      listeners.abort();
      game.current?.dispose();
      game.current = undefined;
    };
  }, [attempt, faction, started, windowId]);

  useEffect(() => {
    if (!started) return;
    let raf = 0;
    const tick = () => {
      if ((edgeTurn.current.x !== 0 || edgeTurn.current.y !== 0) && document.pointerLockElement !== viewport.current) {
        game.current?.orbit(edgeTurn.current.x * 4.5, edgeTurn.current.y * 4.5);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [started]);

  const reloadPct = hud
    ? Math.max(0, Math.min(100, (1 - hud.player.reloadLeft / Math.max(0.01, hud.player.reloadSeconds)) * 100))
    : 100;
  const hpPct = hud ? Math.max(0, Math.min(100, (hud.player.hp / hud.player.maxHp) * 100)) : 100;
  const winner = hud?.domination.winner ?? null;

  return (
    <div ref={appRoot} className="compact-field" lang="vi">
      <header className="masthead">
        <div className="identity">
          <img src="/assets/icons/compact-field.svg" width="44" height="44" alt="" draggable={false} />
          <h1>COMPACT <span>FIELD</span></h1>
        </div>
        <div className="masthead-actions">
          <div className="tank-switcher" role="group" aria-label="Chọn phe">
            <button
              type="button"
              className={`tank-option${faction === 'soviet' ? ' active' : ''}`}
              onClick={() => {
                if (faction === 'soviet') return;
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
                setStatus('loading');
                setHud(null);
                setFaction('germany');
              }}
            >
              Germany · Tiger I
            </button>
          </div>
          {started && (
            <button className="reset" type="button" disabled={!ready} onClick={() => game.current?.reset()}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 11a8 8 0 1 1 2.3 6.7M4 5v6h6" /></svg>
              Đặt lại<span>R</span>
            </button>
          )}
        </div>
      </header>

      <section className="stage" aria-label="Chiến trường Domination">
        <div
          ref={viewport}
          className="viewport"
          data-sniper={sniper ? 'true' : 'false'}
          aria-label="Cảnh 3D xe tăng"
          onContextMenu={(event) => event.preventDefault()}
          onWheel={(event) => {
            if (!started) return;
            game.current?.zoomStep(event.deltaY);
          }}
          onPointerDown={(event) => {
            if (event.button !== 0 || !started) return;
            lockPointer(event.currentTarget);
          }}
          onPointerMove={(event) => {
            if (!started) return;
            const locked = document.pointerLockElement === event.currentTarget;
            if (locked) {
              edgeTurn.current = { x: 0, y: 0 };
              game.current?.orbit(event.movementX, event.movementY);
            } else {
              const rect = event.currentTarget.getBoundingClientRect();
              const relX = rect.width ? (event.clientX - rect.left) / rect.width : 0.5;
              const relY = rect.height ? (event.clientY - rect.top) / rect.height : 0.5;
              edgeTurn.current = {
                x: relX < 0.1 ? -1 : relX > 0.9 ? 1 : 0,
                y: relY < 0.12 ? -1 : relY > 0.88 ? 1 : 0,
              };
              if (lastMouse.current) {
                game.current?.orbit(event.clientX - lastMouse.current.x, event.clientY - lastMouse.current.y);
              }
              lastMouse.current = { x: event.clientX, y: event.clientY };
            }
            if (!sniper) {
              const { width, height } = event.currentTarget.getBoundingClientRect();
              if (width && height && game.current?.aim(0, 0.2)) {
                event.currentTarget.dataset.aiming = 'true';
                setPointerPx({ x: width * 0.5, y: height * 0.4 });
              }
            }
          }}
          onPointerCancel={() => {
            edgeTurn.current = { x: 0, y: 0 };
            lastMouse.current = null;
          }}
          onPointerLeave={() => {
            edgeTurn.current = { x: 0, y: 0 };
            if (document.pointerLockElement !== viewport.current) clearAim();
          }}
          onClick={(event) => {
            if (event.button !== 0 || !started) return;
            lockPointer(event.currentTarget);
            game.current?.fire();
          }}
        >
          {started && hud && <WotReticle hud={hud} pointerPx={pointerPx} />}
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
          <div className="range-label">
            <p className="status" role="status" data-state={error ? 'error' : status}>{STATUS[status]}</p>
            {ready && <p className="aim-hint">F / Cuộn chuột: Góc nhìn thứ nhất (2X-8X) · Di chuyển chuột: Xoay camera · Chuột trái: Bắn</p>}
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
            <div className="briefing-card">
              <h2>DOMINATION · CHIẾM CỨ ĐIỂM (A · B · C · D)</h2>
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
              <button
                type="button"
                className="start-battle-btn"
                onClick={() => {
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
              <h3>TẠM DỪNG</h3>
              <p>Nhấn <b>ESC</b> hoặc click ra ngoài để tiếp tục</p>
              <div className="pause-actions">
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
                    useDesktopStore.getState().closeWindow(windowId);
                  }}
                >
                  Thoát
                </button>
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
                <button type="button" className="start-battle-btn" onClick={() => game.current?.reset()}>
                  Chơi lại
                </button>
              </div>
            </div>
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

            <div className="mtc-center-dock">
              <MtcDriverPanel
                hud={hud}
                onToggleEngine={() => game.current?.toggleEngine()}
                onToggleLights={() => game.current?.toggleLights()}
                onToggleLocks={() => game.current?.toggleLocks()}
              />
            </div>

            <div className="mtc-right-dock">
              {hud && (
                <div className="tank-vitals">
                  <div className="vital-box">
                    <span>HP {hud.player.hp}/{hud.player.maxHp}</span>
                    <div className="vital-bar hp"><i style={{ width: `${hpPct}%` }} /></div>
                  </div>
                  <div className="vital-box">
                    <span>
                      {hud.player.reloadLeft > 0
                        ? `NẠP ĐẠN ${hud.player.reloadLeft.toFixed(1)}s`
                        : 'PHÁO SẴN SÀNG'}
                    </span>
                    <div className="vital-bar reload"><i style={{ width: `${reloadPct}%` }} /></div>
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
