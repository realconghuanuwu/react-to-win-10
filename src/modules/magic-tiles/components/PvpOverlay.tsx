import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import type {
  MagicTilesPvpAdapter,
  MagicTilesSong,
  PlayMode,
  PvpRoomListItem,
  PvpRoomVisibility,
} from '../types';
import { CrownIcon } from './Icons';

interface PvpOverlayProps {
  open: boolean;
  pvpAdapter?: MagicTilesPvpAdapter;
  selectedSong: MagicTilesSong;
  playMode: PlayMode;
  isLoadingSamples: boolean;
  onClose: () => void;
}

export function PvpOverlay({
  open,
  pvpAdapter,
  selectedSong,
  playMode,
  isLoadingSamples,
  onClose,
}: PvpOverlayProps) {
  const [joinCode, setJoinCode] = useState('');
  const [visibility, setVisibility] = useState<PvpRoomVisibility>('public');
  const [rooms, setRooms] = useState<PvpRoomListItem[]>([]);
  const [isLoadingRooms, setIsLoadingRooms] = useState(false);
  const [privatePrompt, setPrivatePrompt] = useState<string | null>(null);
  const [guestNameDraft, setGuestNameDraft] = useState(pvpAdapter?.username ?? 'Guest');
  const joinInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (pvpAdapter?.username) {
      setGuestNameDraft(pvpAdapter.username);
    }
  }, [pvpAdapter?.username]);

  const fetchRooms = useCallback(async () => {
    if (!pvpAdapter?.listRooms) return;
    setIsLoadingRooms(true);
    try {
      const list = await pvpAdapter.listRooms();
      setRooms(list);
    } catch {
      // ignore list errors
    } finally {
      setIsLoadingRooms(false);
    }
  }, [pvpAdapter]);

  useEffect(() => {
    if (open && !pvpAdapter?.roomCode) {
      void fetchRooms();
    }
  }, [fetchRooms, open, pvpAdapter?.roomCode]);

  const connectedCount = pvpAdapter?.players.filter((p) => p.connected).length ?? 0;

  return (
    <AnimatePresence>
      {open && (
        <m.div
          key="pvp-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="absolute inset-0 z-40 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3"
          onClick={onClose}
        >
          <m.div
            key="pvp-modal"
            initial={{ opacity: 0, scale: 0.92, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 8 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            className="w-full max-w-[360px] rounded-2xl mt-cosmic-bg border border-fuchsia-300/35 p-4 shadow-2xl space-y-3 text-white"
            onClick={(e) => e.stopPropagation()}
          >
        <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
          <div className="flex items-center gap-2">
            <CrownIcon filled variant="gold" className="w-5 h-5" />
            <div>
              <div className="text-[14px] font-black tracking-wide">PVP BATTLE ARENA</div>
              <div className="text-[10.5px] text-purple-200/70">
                Real-time WebRTC Piano Duel
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 text-[13px] font-bold flex items-center justify-center cursor-pointer"
          >
            ✕
          </button>
        </div>

        {!pvpAdapter ? (
          <div className="rounded-xl bg-black/35 border border-white/10 p-3 text-center text-[12px] text-purple-200/80">
            PvP adapter is not configured in this host environment. Solo mode is fully playable!
          </div>
        ) : !pvpAdapter.roomCode ? (
          <div className="space-y-2.5">
            {pvpAdapter.isGuest && pvpAdapter.onUpdateUsername && (
              <div className="rounded-xl bg-black/35 border border-cyan-400/25 p-2.5 space-y-1.5">
                <div className="text-[9.5px] font-bold uppercase text-cyan-300">
                  Guest Display Name
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={24}
                    placeholder="Your name..."
                    value={guestNameDraft}
                    onChange={(e) => {
                      setGuestNameDraft(e.target.value);
                      pvpAdapter.onUpdateUsername?.(e.target.value);
                    }}
                    className="flex-1 h-8 px-2.5 rounded-lg bg-black/45 border border-white/15 text-[12px] font-semibold outline-none focus:border-cyan-400"
                  />
                </div>
              </div>
            )}

            <div className="rounded-xl bg-black/35 border border-purple-400/20 p-2.5 text-[11px] text-purple-100/85">
              <div className="text-purple-300 font-bold uppercase text-[9.5px]">
                Selected Track
              </div>
              <div className="font-bold truncate mt-0.5">
                {selectedSong.title} ({playMode === 'short' ? 'Short' : 'Full'})
              </div>
            </div>

            <div className="flex items-center gap-1.5 bg-black/35 p-1 rounded-xl border border-white/10">
              {(['public', 'private'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setVisibility(mode)}
                  className={`flex-1 py-1.5 rounded-lg text-[11px] font-bold uppercase transition cursor-pointer ${
                    visibility === mode
                      ? 'bg-purple-500/45 text-white border border-purple-300/40'
                      : 'text-purple-200/65 hover:text-white'
                  }`}
                >
                  {mode === 'public' ? '🌐 Public' : '🔒 Private'}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={pvpAdapter.isConnecting}
              onClick={() =>
                void pvpAdapter.createRoom({ songId: selectedSong.id, playMode }, visibility)
              }
              className="w-full py-2.5 rounded-xl mt-orange-cta font-black text-[12.5px] tracking-wide uppercase cursor-pointer disabled:opacity-60"
            >
              {pvpAdapter.isConnecting
                ? 'Creating Room...'
                : `Create ${visibility === 'private' ? 'Private' : 'Public'} Room`}
            </button>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase text-purple-200/75">
                  Active Rooms ({rooms.length})
                </span>
                <button
                  type="button"
                  disabled={isLoadingRooms}
                  onClick={() => void fetchRooms()}
                  className="text-[10px] font-bold text-cyan-300 hover:text-cyan-200 cursor-pointer disabled:opacity-50"
                >
                  {isLoadingRooms ? 'Refreshing...' : 'Refresh'}
                </button>
              </div>
              <div className="max-h-[110px] overflow-y-auto mt-scroll space-y-1">
                {rooms.length === 0 ? (
                  <div className="rounded-xl bg-black/25 border border-white/10 py-2.5 text-center text-[11px] text-purple-200/60">
                    No active rooms yet
                  </div>
                ) : (
                  rooms.map((r, idx) => (
                    <div
                      key={`${r.roomCode ?? 'private'}-${r.createdAt}-${idx}`}
                      className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 text-[11px]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold truncate">{r.hostUsername}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                              r.visibility === 'private'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-emerald-500/20 text-emerald-300'
                            }`}
                          >
                            {r.visibility === 'private' ? '🔒 Private' : r.roomCode}
                          </span>
                        </div>
                        <div className="text-[9.5px] text-purple-200/60">
                          {r.playerCount}/{r.maxPlayers} players
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={pvpAdapter.isConnecting || r.playerCount >= r.maxPlayers}
                        onClick={() => {
                          pvpAdapter.clearError();
                          if (r.visibility === 'public' && r.roomCode) {
                            setPrivatePrompt(null);
                            void pvpAdapter.joinRoom(r.roomCode);
                          } else {
                            setPrivatePrompt(`Enter code to join ${r.hostUsername}'s private room`);
                            joinInputRef.current?.focus();
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg bg-cyan-500/25 hover:bg-cyan-500/40 text-cyan-200 text-[10.5px] font-bold disabled:opacity-40 cursor-pointer"
                      >
                        Join
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            {privatePrompt && (
              <div className="text-[10.5px] text-amber-300 font-semibold">{privatePrompt}</div>
            )}

            <div className="flex items-center gap-2">
              <input
                ref={joinInputRef}
                type="text"
                maxLength={6}
                placeholder="ENTER CODE"
                value={joinCode}
                onChange={(e) => {
                  pvpAdapter.clearError();
                  setPrivatePrompt(null);
                  setJoinCode(e.target.value.toUpperCase());
                }}
                className="flex-1 h-9 px-3 rounded-xl bg-black/45 border border-purple-300/30 text-[12.5px] font-mono font-bold uppercase tracking-widest outline-none focus:border-cyan-400"
              />
              <button
                type="button"
                disabled={pvpAdapter.isConnecting || !joinCode.trim()}
                onClick={() => void pvpAdapter.joinRoom(joinCode)}
                className="px-4 h-9 rounded-xl mt-cyan-cta font-black text-[12px] uppercase disabled:opacity-50 cursor-pointer"
              >
                Join
              </button>
            </div>

            {pvpAdapter.error && (
              <div className="text-[11px] text-rose-400 font-semibold">{pvpAdapter.error}</div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-xl bg-black/35 border border-purple-400/25 px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="text-[10.5px] text-purple-200/70 font-bold">ROOM</span>
                <span className="px-2 py-0.5 rounded bg-purple-500/30 border border-purple-300/40 font-mono font-black text-[13px] tracking-widest text-cyan-300">
                  {pvpAdapter.roomCode}
                </span>
                <button
                  type="button"
                  onClick={() => void navigator.clipboard?.writeText(pvpAdapter.roomCode ?? '')}
                  className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-bold cursor-pointer"
                >
                  Copy
                </button>
              </div>
              <button
                type="button"
                onClick={() => void pvpAdapter.leaveRoom()}
                className="px-2.5 py-1 rounded-lg bg-rose-500/25 hover:bg-rose-500/40 text-rose-200 text-[11px] font-bold cursor-pointer"
              >
                Leave
              </button>
            </div>

            <div className="space-y-1.5 max-h-[150px] overflow-y-auto mt-scroll">
              {pvpAdapter.players.map((p) => (
                <div
                  key={p.peerId}
                  className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-[11.5px]"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-bold truncate">{p.username}</span>
                    {p.peerId === pvpAdapter.myPeerId && (
                      <span className="text-[10px] text-cyan-300">(You)</span>
                    )}
                    {p.isHost && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-300 text-[9px] font-black">
                        HOST
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-[10.5px] font-bold ${
                        p.connected
                          ? 'text-emerald-400'
                          : p.iceState === 'failed'
                            ? 'text-rose-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {p.connected ? 'Connected' : 'Connecting...'}
                    </span>
                    {pvpAdapter.isHost && p.peerId !== pvpAdapter.myPeerId && pvpAdapter.kickPlayer && (
                      <button
                        type="button"
                        onClick={() => void pvpAdapter.kickPlayer?.(p.peerId)}
                        className="px-2 py-0.5 rounded bg-rose-500/25 hover:bg-rose-500/45 text-rose-200 text-[10px] font-bold cursor-pointer"
                      >
                        Kick
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-xl bg-black/35 border border-purple-400/20 p-2.5 text-[11px]">
              <span className="text-purple-200/70">Match Track: </span>
              <strong className="text-white">{selectedSong.title}</strong>
              <span className="text-cyan-300 ml-1 uppercase">({playMode})</span>
            </div>

            {pvpAdapter.isHost ? (
              <button
                type="button"
                disabled={isLoadingSamples || connectedCount < 2}
                onClick={() => pvpAdapter.startMatch({ songId: selectedSong.id, playMode })}
                className="w-full py-2.5 rounded-xl mt-orange-cta font-black text-[12.5px] tracking-wide uppercase disabled:opacity-60 cursor-pointer"
              >
                {isLoadingSamples
                  ? 'Loading Piano Samples...'
                  : connectedCount < 2
                    ? 'Waiting For Opponent...'
                    : 'Start PvP Match'}
              </button>
            ) : (
              <div className="w-full py-2.5 rounded-xl bg-white/10 border border-white/15 text-center text-[11.5px] font-bold text-purple-200">
                Waiting for Host to start the match...
              </div>
            )}
          </div>
        )}
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
