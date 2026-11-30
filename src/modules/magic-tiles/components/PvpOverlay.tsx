import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import type {
  MagicTilesPvpAdapter,
  MagicTilesSong,
  PlayMode,
  PvpRoomConfig,
  PvpRoomListItem,
  PvpRoomMode,
  PvpRoomVisibility,
} from '../types';
import { CrownIcon } from './Icons';

interface PvpOverlayProps {
  open: boolean;
  pvpAdapter?: MagicTilesPvpAdapter;
  songs: MagicTilesSong[];
  isLoadingSamples: boolean;
  onClose: () => void;
}

const selectClassName =
  'min-w-0 w-full h-9 rounded-lg border border-purple-300/30 bg-[#211339] px-2 text-xs text-white focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:opacity-60';

function SongPicker({ songs, value, onChange, disabled }: {
  songs: MagicTilesSong[];
  value: string;
  onChange: (songId: string) => void;
  disabled?: boolean;
}) {
  const id = useId();

  return (
    <div className="min-w-0 grow space-y-1 text-[11px] font-semibold text-purple-200">
      <label htmlFor={id}>Song</label>
      <select id={id} className={selectClassName} value={value} disabled={disabled}
        onChange={(e) => onChange(e.target.value)}>
        <option value="" disabled>Choose a song</option>
        {songs.map((song) => (
          <option value={song.id} key={song.id}>{song.title}</option>
        ))}
      </select>
    </div>
  );
}

function TrackLengthPicker({ value, onChange, disabled }: {
  value: PlayMode;
  onChange: (value: PlayMode) => void;
  disabled?: boolean;
}) {
  const id = useId();

  return (
    <div className="shrink-0 space-y-1 text-[11px] font-semibold text-purple-200">
      <label htmlFor={id}>Track length</label>
      <select id={id} className={selectClassName} value={value} disabled={disabled}
        onChange={(e) => onChange(e.target.value === 'full' ? 'full' : 'short')}>
        <option value="short">Short</option>
        <option value="full">Full</option>
      </select>
    </div>
  );
}

function DynamicSongPick({ songs, onPick }: {
  songs: MagicTilesSong[];
  onPick: (songId: string) => void;
}) {
  const [songId, setSongId] = useState('');

  return (
    <div className="flex items-end gap-2">
      <SongPicker songs={songs} value={songId} onChange={setSongId} />
      <button
        type="button"
        disabled={!songId}
        onClick={() => onPick(songId)}
        className="h-9 shrink-0 rounded-lg bg-cyan-500/25 px-3 text-xs font-bold text-cyan-100 hover:bg-cyan-500/40 disabled:opacity-50"
      >
        Lock Pick
      </button>
    </div>
  );
}

export function PvpOverlay({
  open,
  pvpAdapter,
  songs,
  isLoadingSamples,
  onClose,
}: PvpOverlayProps) {
  const [joinCode, setJoinCode] = useState('');
  const [visibility, setVisibility] = useState<PvpRoomVisibility>('public');
  const [roomMode, setRoomMode] = useState<PvpRoomMode>('static');
  const [staticSongId, setStaticSongId] = useState('');
  const [trackLength, setTrackLength] = useState<PlayMode>('short');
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

  const listRooms = pvpAdapter?.listRooms;
  const fetchRooms = useCallback(async () => {
    if (!listRooms) return;
    setIsLoadingRooms(true);
    try {
      const list = await listRooms();
      setRooms(list);
    } catch {
      // ignore list errors
    } finally {
      setIsLoadingRooms(false);
    }
  }, [listRooms]);

  useEffect(() => {
    if (open && !pvpAdapter?.roomCode) {
      void fetchRooms();
    }
  }, [fetchRooms, open, pvpAdapter?.roomCode]);

  const connectedCount = pvpAdapter?.players.filter((p) => p.connected).length ?? 0;
  const pickCount = pvpAdapter?.players.filter((p) => p.connected && p.pickedSongId).length ?? 0;
  const playerCount = pvpAdapter?.players.length ?? 0;
  const room = pvpAdapter?.roomConfig;
  const isPlaying = pvpAdapter?.players.some((p) => p.status === 'playing');
  const hostConnected = pvpAdapter?.players.some((p) => p.isHost && p.connected);
  const myPick = pvpAdapter?.players.find((p) => p.peerId === pvpAdapter.myPeerId)?.pickedSongId;
  const startingMatch = isLoadingSamples ? pvpAdapter?.incomingMatchStart?.config : undefined;
  const songTitle = (songId: string) => songs.find((song) => song.id === songId)?.title ?? songId;
  const canStart = !!room && connectedCount >= 2 && !isLoadingSamples && !isPlaying
    && (room.mode === 'static' || pickCount === playerCount);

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
            role="dialog"
            aria-modal="true"
            aria-label="PvP Battle Arena"
            className="w-full max-w-[360px] max-h-full overflow-y-auto mt-scroll rounded-2xl mt-cosmic-bg border border-fuchsia-300/35 p-4 shadow-2xl space-y-3 text-white"
            onClick={(e) => e.stopPropagation()}
          >
        <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
          <div className="flex items-center gap-2">
            <CrownIcon filled variant="gold" className="w-5 h-5" />
            <div>
              <div className="text-[14px] font-black tracking-wide">PVP BATTLE ARENA</div>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close PvP"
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

            <fieldset className="space-y-2 rounded-xl bg-black/35 border border-purple-400/20 p-2.5">
              <legend className="px-1 text-[11px] font-bold text-purple-200">Match mode</legend>
              <div className="flex gap-1.5">
                {(['static', 'dynamic'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={roomMode === mode}
                    onClick={() => setRoomMode(mode)}
                    className={`flex-1 rounded-lg border px-2 py-1.5 text-xs font-bold capitalize ${roomMode === mode
                      ? 'border-purple-300/50 bg-purple-500/40 text-white'
                      : 'border-white/10 bg-white/5 text-purple-200 hover:bg-white/10'}`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-purple-200">
                {roomMode === 'static' ? 'The host chooses the match song.' : 'Everyone picks a song. One pick is drawn for the match.'}
              </p>
              <div className="flex gap-2">
                {roomMode === 'static' && <SongPicker songs={songs} value={staticSongId} onChange={setStaticSongId} />}
                <TrackLengthPicker value={trackLength} onChange={setTrackLength} />
              </div>
            </fieldset>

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
              disabled={pvpAdapter.isConnecting || (roomMode === 'static' && !staticSongId)}
              onClick={() => {
                const config: PvpRoomConfig = roomMode === 'static'
                  ? { mode: 'static', songId: staticSongId, playMode: trackLength }
                  : { mode: 'dynamic', playMode: trackLength };
                void pvpAdapter.createRoom(config, visibility);
              }}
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
                className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-black/45 border border-purple-300/30 text-[12.5px] font-mono font-bold uppercase tracking-widest outline-none focus:border-cyan-400"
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

            <div className={`space-y-1.5 overflow-y-auto mt-scroll ${room?.mode === 'dynamic' ? 'max-h-68' : 'max-h-[150px]'}`}>
              {pvpAdapter.players.map((p) => (
                <div
                  key={p.peerId}
                  className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-[11.5px]"
                >
                  <div className="min-w-0 pr-2">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-bold">{p.username}</span>
                      {p.peerId === pvpAdapter.myPeerId && (
                        <span className="shrink-0 text-[10px] text-cyan-300">(You)</span>
                      )}
                      {p.isHost && (
                        <span className="shrink-0 rounded bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-black text-amber-300">
                          HOST
                        </span>
                      )}
                    </div>
                    {room?.mode === 'dynamic' && !isPlaying && (
                      <div className="truncate text-[10.5px] text-purple-200">
                        {p.pickedSongId ? songTitle(p.pickedSongId) : 'Picking a song…'}
                      </div>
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

            <div className="space-y-2 rounded-xl bg-black/35 border border-purple-400/20 p-2.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <strong className="capitalize">{room ? `${room.mode} mode` : 'Getting match settings…'}</strong>
                {room?.mode === 'dynamic' && !isPlaying && (
                  <span className="text-purple-200" aria-live="polite">{pickCount}/{playerCount} picked</span>
                )}
              </div>
              {startingMatch ? (
                <div role="status" className="text-purple-200">
                  {room?.mode === 'dynamic' ? 'Drawn song' : 'Match song'}
                  {' · '}<strong className="text-white">{songTitle(startingMatch.songId)}</strong>
                </div>
              ) : room?.mode === 'static' ? (
                pvpAdapter.isHost ? (
                  <div className="flex gap-2">
                    <SongPicker songs={songs} value={room.songId} disabled={isPlaying}
                      onChange={(songId) => pvpAdapter.broadcastConfig({ ...room, songId })} />
                    <TrackLengthPicker value={room.playMode} disabled={isPlaying}
                      onChange={(playMode) => pvpAdapter.broadcastConfig({ ...room, playMode })} />
                  </div>
                ) : (
                  <div className="text-purple-200">
                    {songTitle(room.songId)} <span className="uppercase text-cyan-300">{room.playMode}</span>
                  </div>
                )
              ) : room?.mode === 'dynamic' && !isPlaying && (
                <>
                  {pvpAdapter.isHost ? (
                    <TrackLengthPicker value={room.playMode}
                      onChange={(playMode) => pvpAdapter.broadcastConfig({ ...room, playMode })} />
                  ) : (
                    <p className="capitalize text-purple-200">{room.playMode} track</p>
                  )}
                  {myPick ? (
                    <p className="text-emerald-300">Your pick is locked.</p>
                  ) : hostConnected && (
                    <DynamicSongPick key={pvpAdapter.roomCode} songs={songs} onPick={pvpAdapter.pickSong} />
                  )}
                </>
              )}
            </div>

            {pvpAdapter.error && (
              <div role="alert" className="text-[11px] font-semibold text-rose-400">{pvpAdapter.error}</div>
            )}
            {pvpAdapter.isHost ? (
              <button
                type="button"
                disabled={!canStart}
                onClick={pvpAdapter.startMatch}
                className="w-full py-2.5 rounded-xl mt-orange-cta font-black text-[12.5px] tracking-wide uppercase disabled:opacity-60 cursor-pointer"
              >
                {isLoadingSamples
                  ? 'Loading Piano Samples...'
                  : isPlaying ? 'Match In Progress'
                    : connectedCount < 2 ? 'Waiting For Opponent…'
                      : room?.mode === 'dynamic' && connectedCount < playerCount ? 'Waiting For Players To Connect…'
                        : room?.mode === 'dynamic' && !canStart ? 'Waiting For Song Picks…'
                          : room?.mode === 'dynamic' ? 'Draw Song & Start' : 'Start PvP Match'}
              </button>
            ) : (
              <div className="w-full py-2.5 rounded-xl bg-white/10 border border-white/15 text-center text-[11.5px] font-bold text-purple-200">
                {isLoadingSamples ? 'Loading Piano Samples…'
                  : isPlaying ? 'Match in progress'
                    : room?.mode === 'dynamic' && !myPick ? 'Pick a song to join the draw'
                      : 'Waiting for host to start the match…'}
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
