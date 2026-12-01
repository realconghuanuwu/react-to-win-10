import type { ReactNode } from 'react';
export type GamePhase = 'menu' | 'ready' | 'playing' | 'gameover' | 'completed';

export type PlayMode = 'short' | 'full';

export type LobbyTab = 'home' | 'profile' | 'leaderboard';

export type SongCategory = 'All' | 'Pop' | 'J-Pop' | 'V-Pop' | 'OST';

export type SongBadge = 'HOT' | 'NEW' | 'CLASSIC';

export type SongDifficulty = 'Easy' | 'Medium' | 'Hard' | 'Super Hard';

export type CoverMotif =
  | 'aurora-girl'
  | 'sunset-cherry'
  | 'night-city'
  | 'starry-bridge'
  | 'neon-idol'
  | 'cyber-stage'
  | 'grand-piano';

export interface MidiTileNote {
  time: number;
  lane: number;
  isHold: boolean;
  duration: number;
  midis: number[];
  vel: number;
}

export interface BackingNote {
  time: number;
  duration: number;
  midi: number;
  vel: number;
}

export interface MidiBeatmap {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  durationSec: number;
  shortDurationSec: number;
  /** Keep the original timing of accompaniment before the first playable note. */
  preserveIntro?: boolean;
  tiles: MidiTileNote[];
  backingNotes: BackingNote[];
}

export interface SongCoverTheme {
  gradientFrom: string;
  gradientVia: string;
  gradientTo: string;
  accent: string;
  motif: CoverMotif;
}

export interface MagicTilesSong extends MidiBeatmap {
  category: Exclude<SongCategory, 'All'>;
  difficulty?: SongDifficulty;
  badge?: SongBadge;
  isFeatured?: boolean;
  coverImage?: string;
  coverTheme: SongCoverTheme;
}

export interface ActiveTile extends MidiTileNote {
  id: number;
  computedHeight: number;
  hit: boolean;
  holding: boolean;
  missed: boolean;
  holdTicks: number;
  holdProgress: number;
  holdCompleted: boolean;
}

export interface HitFeedback {
  id: number;
  text: string;
  lane: number;
  subText?: string;
}

export interface HitRipple {
  id: number;
  lane: number;
  color: string;
}

export interface SongRecord {
  songId: string;
  shortBest: number;
  fullBest: number;
  stars: number; // 0..3
  crowns: number; // 0..3
  playCount: number;
  bestCombo: number;
  lastPlayedAt: number;
}

export interface PlayerProfileStats {
  totalStars: number;
  totalCrowns: number;
  level: number;
  xp: number;
  gamesPlayed: number;
  bestCombo: number;
  records: Record<string, SongRecord>;
}

export interface LeaderboardEntry {
  songId: string;
  songTitle: string;
  artist: string;
  bestScore: number;
  stars: number;
  crowns: number;
  bestCombo: number;
  playCount: number;
}

export interface SaveMatchResultInput {
  song: MagicTilesSong;
  mode: PlayMode;
  score: number;
  maxCombo: number;
  starsEarned: number;
  crownsEarned: number;
}

export interface MagicTilesStorageAdapter {
  loadStats: () => PlayerProfileStats;
  saveMatchResult: (input: SaveMatchResultInput) => PlayerProfileStats;
  getLeaderboard: (stats?: PlayerProfileStats) => LeaderboardEntry[];
  loadVolume: () => number;
  saveVolume: (volume: number) => void;
}

export type PvpPlayerStatus = 'lobby' | 'playing' | 'eliminated' | 'finished' | 'disconnected';

export interface PvpPlayerState {
  peerId: string;
  username: string;
  isHost: boolean;
  connected: boolean;
  iceState?: RTCIceConnectionState;
  score: number;
  combo: number;
  misses: number;
  status: PvpPlayerStatus;
  pickedSongId?: string;
}

export interface PvpMatchConfig {
  songId: string;
  playMode: PlayMode;
}

export interface PvpMatchStart extends PvpMatchConfig {
  drawSongIds?: string[];
}

export type PvpRoomMode = 'static' | 'dynamic';

export type PvpRoomConfig =
  | (PvpMatchConfig & { mode: 'static' })
  | { mode: 'dynamic'; playMode: PlayMode };

export type PvpRoomVisibility = 'public' | 'private';

export interface PvpRoomListItem {
  roomCode: string | null;
  visibility: PvpRoomVisibility;
  hostUsername: string;
  playerCount: number;
  maxPlayers: number;
  createdAt: number;
}

export interface MagicTilesPvpAdapter {
  roomCode: string | null;
  myPeerId: string | null;
  isHost: boolean;
  players: PvpPlayerState[];
  error: string | null;
  isConnecting: boolean;
  username?: string;
  roomConfig: PvpRoomConfig | null;
  incomingMatchStart?: { config: PvpMatchStart; nonce: number } | null;
  clearError: () => void;
  createRoom: (initialConfig: PvpRoomConfig, visibility?: PvpRoomVisibility) => Promise<void>;
  joinRoom: (codeInput: string) => Promise<void>;
  leaveRoom: () => Promise<void>;
  kickPlayer?: (targetPeerId: string) => Promise<void>;
  listRooms?: () => Promise<PvpRoomListItem[]>;
  broadcastConfig: (config: PvpRoomConfig) => void;
  pickSong: (songId: string) => void;
  startMatch: () => void;
  sendScoreUpdate: (
    payload: { score: number; combo: number; misses: number; status: PvpPlayerStatus },
    force?: boolean,
  ) => void;
}

export interface MagicTilesPlayerInfo {
  username: string;
  avatarUrl?: string;
}

export interface MagicTilesGameProps {
  /** Custom song catalog. Defaults to the 7 built-in MIDI songs. */
  songs?: MagicTilesSong[];
  /** Optional player identity displayed in the header and profile tab. */
  player?: MagicTilesPlayerInfo;
  /** Optional multiplayer adapter (e.g. WebRTC/WebSocket). Solo mode works with none. */
  pvpAdapter?: MagicTilesPvpAdapter;
  /** Optional persistence adapter. Defaults to localStorage. */
  storageAdapter?: MagicTilesStorageAdapter;
  progress?: {
    stats: PlayerProfileStats;
    volume: number;
    onChangeVolume: (volume: number) => void;
    profileContent?: ReactNode;
    leaderboardContent?: ReactNode;
  };
  /** Prefix used by the default localStorage adapter. */
  storageKeyPrefix?: string;
  /** Base URL for piano MP3 samples (e.g. '/assets/piano-mp3'). */
  samplesBaseUrl?: string;
  /** Host volume multiplier (0–1), applied in addition to the in-game volume. */
  outputVolume?: number;
  /** Optional extra class name for the outer wrapper. */
  className?: string;
  /** Start a preview of the initial song when the game opens. */
  autoPreviewOnOpen?: boolean;
  /** Allow enabling debug auto-play mode (e.g. for system admins in any environment). */
  allowDebugMode?: boolean;
  /** Callback invoked after finishing or failing a run. */
  onMatchFinish?: (result: {
    songId: string;
    mode: PlayMode;
    score: number;
    maxCombo: number;
    stars: number;
    crowns: number;
    completed: boolean;
  }) => void;
}
