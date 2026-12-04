import { useCallback, useEffect, useState } from 'react';
import { extractAxiosErrorMessage } from '../../../api/http';
import {
  getRtcRoomInfo,
  type CompactFieldTeam,
  type RtcPeerInfo,
  type RtcRoomInfo,
  type RtcRoomListItem,
  type RtcRoomStatus,
  type RtcRoomVisibility,
} from '../../../api/rtcApi';
import type { PeerConnectionKind } from './useCompactFieldMultiplayer';
import { TANK_SPECS, type TankId } from './tankActor';

interface MultiplayerPanelProps {
  roomCode: string | null;
  roomName: string;
  visibility: RtcRoomVisibility;
  roomStatus: RtcRoomStatus;
  myPeerId: string | null;
  isHost: boolean;
  myTeam: CompactFieldTeam;
  preferredTeam?: CompactFieldTeam;
  selectedTankId: TankId;
  onSelectTank: (tankId: TankId) => void;
  peers: RtcPeerInfo[];
  connectedMap: Record<string, boolean>;
  pings: Record<string, number>;
  connectionTypes: Record<string, PeerConnectionKind>;
  isConnecting: boolean;
  error: string | null;
  onBack: () => void;
  onListRooms: () => Promise<RtcRoomListItem[]>;
  onCreateRoom: (opts: {
    roomName?: string;
    visibility: RtcRoomVisibility;
    team: CompactFieldTeam;
  }) => Promise<unknown>;
  onJoinRoom: (roomCode: string, team: CompactFieldTeam) => Promise<unknown>;
  onSwitchTeam: (team: CompactFieldTeam) => Promise<void>;
  onKickPlayer: (targetPeerId: string) => Promise<void>;
  onTransferHost: (targetPeerId: string) => Promise<void>;
  onLeaveRoom: () => Promise<void>;
  onStartMatch: () => Promise<void>;
}

const MAX_TEAM_PLAYERS = 6;
const ALL_TANKS = Object.values(TANK_SPECS);

function TeamTankPicker({
  team,
  selectedTankId,
  onSelectTank,
}: {
  team: CompactFieldTeam;
  selectedTankId: TankId;
  onSelectTank: (tankId: TankId) => void;
}) {
  const teamTanks = ALL_TANKS.filter((spec) => spec.faction === team);
  return (
    <div className="mp-field">
      <span>Choose your tank ({team === 'soviet' ? 'Soviet' : 'Germany'})</span>
      <div className="mp-toggle-row" style={{ flexWrap: 'wrap' }}>
        {teamTanks.map((spec) => (
          <button
            key={spec.id}
            type="button"
            className={selectedTankId === spec.id ? 'active' : ''}
            onClick={() => onSelectTank(spec.id)}
          >
            {spec.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function MultiplayerPanel({
  roomCode,
  roomName,
  visibility,
  roomStatus,
  myPeerId,
  isHost,
  myTeam,
  preferredTeam,
  selectedTankId,
  onSelectTank,
  peers,
  connectedMap,
  pings,
  connectionTypes,
  isConnecting,
  error,
  onBack,
  onListRooms,
  onCreateRoom,
  onJoinRoom,
  onSwitchTeam,
  onKickPlayer,
  onTransferHost,
  onLeaveRoom,
  onStartMatch,
}: MultiplayerPanelProps) {
  const [rooms, setRooms] = useState<RtcRoomListItem[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newVisibility, setNewVisibility] = useState<RtcRoomVisibility>('public');
  const [newTeam, setNewTeam] = useState<CompactFieldTeam>(preferredTeam ?? 'soviet');
  const [codeInput, setCodeInput] = useState('');
  const [pendingJoinRoom, setPendingJoinRoom] = useState<RtcRoomInfo | null>(null);
  const [selectedJoinTeam, setSelectedJoinTeam] = useState<CompactFieldTeam>(preferredTeam ?? 'soviet');
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [copied, setCopied] = useState(false);

  const ensureTankForTeam = useCallback(
    (team: CompactFieldTeam) => {
      if (TANK_SPECS[selectedTankId]?.faction !== team) {
        const first = ALL_TANKS.find((spec) => spec.faction === team);
        if (first) onSelectTank(first.id);
      }
    },
    [selectedTankId, onSelectTank],
  );

  const refreshRooms = useCallback(async () => {
    setLoadingRooms(true);
    try {
      const list = await onListRooms();
      setRooms(list);
    } catch {
      // Keep previous list on transient error
    } finally {
      setLoadingRooms(false);
    }
  }, [onListRooms]);

  useEffect(() => {
    if (roomCode) return;
    void refreshRooms();
    const timer = window.setInterval(() => {
      void refreshRooms();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [refreshRooms, roomCode]);

  const openTeamPickerForRoom = (info: RtcRoomInfo) => {
    const suCount = info.teamCounts?.soviet ?? 0;
    const deCount = info.teamCounts?.germany ?? 0;
    const defaultTeam: CompactFieldTeam = suCount <= deCount
      ? (suCount < MAX_TEAM_PLAYERS ? 'soviet' : 'germany')
      : (deCount < MAX_TEAM_PLAYERS ? 'germany' : 'soviet');
    const preferredCount = preferredTeam === 'germany' ? deCount : suCount;
    setSelectedJoinTeam(preferredTeam && preferredCount < MAX_TEAM_PLAYERS ? preferredTeam : defaultTeam);
    setPendingJoinRoom(info);
    setLookupError(null);
  };

  const handleLookupCode = async (rawCode: string) => {
    const code = rawCode.trim().toUpperCase();
    if (!code) {
      setLookupError('Enter a 4-character room code.');
      return;
    }
    setLookingUp(true);
    setLookupError(null);
    try {
      const info = await getRtcRoomInfo(code);
      if (info.appId && info.appId !== 'compact-field') {
        setLookupError('This room code is for a different game.');
        return;
      }
      openTeamPickerForRoom(info);
    } catch (err) {
      setLookupError(await extractAxiosErrorMessage(err, 'Room not found or expired.'));
    } finally {
      setLookingUp(false);
    }
  };

  if (roomCode) {
    const sovietPeers = peers.filter((p) => p.team !== 'germany');
    const germanyPeers = peers.filter((p) => p.team === 'germany');
    const aiFillCount = Math.max(0, 12 - peers.length);

    return (
      <div className="hangar-modal-card mp-card">
        <div className="mp-lobby-head">
          <div className="mp-lobby-title-wrap">
            <h2>{roomName || `ROOM ${roomCode}`}</h2>
            <div className="mp-badges">
              <span className="mp-badge code">CODE: {roomCode}</span>
              <button
                type="button"
                className="mp-copy-btn"
                onClick={() => {
                  void navigator.clipboard?.writeText(roomCode);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? 'Copied' : 'Copy code'}
              </button>
              <span className={`mp-badge vis-${visibility}`}>
                {visibility === 'public' ? 'PUBLIC' : 'PRIVATE'}
              </span>
              <span className="mp-badge count">
                {peers.length}/12 PLAYERS · {aiFillCount} AI FILL
              </span>
            </div>
          </div>
        </div>

        {(error || lookupError) && <p className="mp-error">{error ?? lookupError}</p>}

        <div className="mp-teams-grid">
          {([
            { id: 'soviet' as const, label: 'SOVIET', list: sovietPeers, botPrefix: 'Soviet Bot' },
            { id: 'germany' as const, label: 'GERMANY', list: germanyPeers, botPrefix: 'Germany Bot' },
          ]).map((team) => {
            const canSwitchHere = roomStatus === 'lobby' && myTeam !== team.id && team.list.length < MAX_TEAM_PLAYERS;
            return (
              <div key={team.id} className={`mp-team-col ${team.id}`}>
                <div className="mp-team-header">
                  <span>{team.label}</span>
                  <b>{team.list.length}/6 players</b>
                </div>
                <ul className="mp-slot-list">
                  {Array.from({ length: MAX_TEAM_PLAYERS }, (_, idx) => {
                    const occupant = team.list[idx];
                    if (!occupant) {
                      return (
                        <li key={`ai-${idx}`} className="mp-slot is-ai">
                          <span>{team.botPrefix} #{idx + 1}</span>
                          <small>AI</small>
                        </li>
                      );
                    }
                    const isMe = occupant.peerId === myPeerId;
                    const ready = connectedMap[occupant.peerId] || isMe;
                    const ping = pings[occupant.peerId];
                    const connKind = connectionTypes[occupant.peerId];
                    return (
                      <li key={occupant.peerId} className={`mp-slot is-human${isMe ? ' is-me' : ''}`}>
                        <span className="mp-slot-name">
                          {occupant.username}
                          {isMe && <em> (You)</em>}
                          {occupant.isHost && <b className="mp-host-tag">HOST</b>}
                        </span>
                        <span className="mp-slot-meta">
                          {ping ? (
                            <small className={`mp-ping-pill ${ping <= 60 ? 'is-good' : ping <= 140 ? 'is-mid' : 'is-bad'}`}>
                              {ping}ms{connKind === 'relay' ? ' · TURN' : connKind === 'direct' ? ' · P2P' : ''}
                            </small>
                          ) : (
                            <small className={ready ? 'is-ready' : 'is-wait'}>
                              {ready ? 'Ready' : 'Connecting'}
                            </small>
                          )}
                          {isHost && !isMe && roomStatus === 'lobby' && (
                            <button
                              type="button"
                              className="mp-host-btn"
                              onClick={() => void onTransferHost(occupant.peerId)}
                              title="Transfer host to this player"
                            >
                              Make Host
                            </button>
                          )}
                          {isHost && !isMe && (
                            <button
                              type="button"
                              className="mp-kick-btn"
                              onClick={() => void onKickPlayer(occupant.peerId)}
                              title="Kick player"
                            >
                              Kick
                            </button>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {canSwitchHere && (
                  <button
                    type="button"
                    className="mp-switch-team-btn"
                    onClick={() => {
                      ensureTankForTeam(team.id);
                      void onSwitchTeam(team.id);
                    }}
                  >
                    Switch to {team.id === 'soviet' ? 'Soviet' : 'Germany'}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {roomStatus === 'lobby' && (
          <TeamTankPicker team={myTeam} selectedTankId={selectedTankId} onSelectTank={onSelectTank} />
        )}

        <div className="briefing-actions">
          <button
            type="button"
            className="menu-back-btn"
            onClick={() => void onLeaveRoom()}
          >
            Leave room
          </button>
          {roomStatus === 'playing' ? (
            <span className="mp-wait-host">Connecting to host…</span>
          ) : isHost ? (
            <button
              type="button"
              className="start-battle-btn"
              disabled={isConnecting}
              onClick={() => void onStartMatch()}
            >
              START MATCH (6v6 · {aiFillCount} AI)
            </button>
          ) : (
            <span className="mp-wait-host">Waiting for the host to start the match…</span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="hangar-modal-card mp-card">
      <div className="mp-browser-header">
        <div>
          <h2>MULTIPLAYER (6v6)</h2>
          <p className="briefing-sub">Up to 12 players · AI fills empty slots · Join in progress</p>
        </div>
        <button type="button" className="menu-back-btn" onClick={onBack}>
          Back
        </button>
      </div>

      {(error || lookupError) && <p className="mp-error">{error ?? lookupError}</p>}

      {pendingJoinRoom && (
        <div className="mp-join-picker" role="dialog" aria-label="Choose a team">
          <div className="mp-join-picker-head">
            <strong>
              {pendingJoinRoom.roomName || `Room ${pendingJoinRoom.roomCode}`} ({pendingJoinRoom.roomCode})
            </strong>
            <span className={`mp-status-pill ${pendingJoinRoom.status === 'playing' ? 'playing' : 'lobby'}`}>
              {pendingJoinRoom.status === 'playing' ? 'In progress (replace AI)' : 'In lobby'}
            </span>
          </div>
          <div className="faction-grid">
            {([
              {
                id: 'soviet' as const,
                title: 'SOVIET',
                humans: pendingJoinRoom.teamCounts?.soviet ?? 0,
              },
              {
                id: 'germany' as const,
                title: 'GERMANY',
                humans: pendingJoinRoom.teamCounts?.germany ?? 0,
              },
            ]).map((t) => {
              const full = t.humans >= MAX_TEAM_PLAYERS;
              const aiSlots = MAX_TEAM_PLAYERS - t.humans;
              return (
                <button
                  key={t.id}
                  type="button"
                  disabled={full}
                  className={`faction-card ${t.id}${selectedJoinTeam === t.id ? ' selected' : ''}`}
                  onClick={() => {
                    setSelectedJoinTeam(t.id);
                    ensureTankForTeam(t.id);
                  }}
                >
                  <span className="fc-tag">{t.title}</span>
                  <strong>{t.humans}/6 players · {aiSlots} AI</strong>
                  <small>{full ? 'Team full' : 'Slots available'}</small>
                </button>
              );
            })}
          </div>
          <TeamTankPicker team={selectedJoinTeam} selectedTankId={selectedTankId} onSelectTank={onSelectTank} />
          <div className="briefing-actions">
            <button
              type="button"
              className="menu-back-btn"
              onClick={() => setPendingJoinRoom(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="start-battle-btn"
              disabled={
                isConnecting ||
                (selectedJoinTeam === 'soviet'
                  ? (pendingJoinRoom.teamCounts?.soviet ?? 0) >= MAX_TEAM_PLAYERS
                  : (pendingJoinRoom.teamCounts?.germany ?? 0) >= MAX_TEAM_PLAYERS)
              }
              onClick={() => {
                const targetCode = pendingJoinRoom.roomCode;
                setPendingJoinRoom(null);
                void onJoinRoom(targetCode, selectedJoinTeam);
              }}
            >
              {pendingJoinRoom.status === 'playing' ? 'JOIN MATCH' : 'JOIN ROOM'}
            </button>
          </div>
        </div>
      )}

      <div className="mp-browser-grid">
        <section className="mp-panel">
          <div className="mp-panel-head">
            <h3>ROOM LIST</h3>
            <button
              type="button"
              className="mp-refresh-btn"
              disabled={loadingRooms}
              onClick={() => void refreshRooms()}
            >
              {loadingRooms ? 'Loading…' : 'Refresh'}
            </button>
          </div>

          <div className="mp-code-join-row">
            <input
              type="text"
              maxLength={4}
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
              placeholder="Enter room code (e.g. AB12)"
              aria-label="Room code"
            />
            <button
              type="button"
              className="mp-action-btn"
              disabled={lookingUp || isConnecting}
              onClick={() => void handleLookupCode(codeInput)}
            >
              {lookingUp ? 'Looking up…' : 'Join by code'}
            </button>
          </div>

          <div className="mp-room-list">
            {rooms.length === 0 ? (
              <div className="mp-empty">No rooms yet. Create a room to get started.</div>
            ) : (
              rooms.map((r, idx) => {
                const suCount = r.teamCounts?.soviet ?? 0;
                const deCount = r.teamCounts?.germany ?? 0;
                const isFull = r.playerCount >= r.maxPlayers;
                return (
                  <div key={r.roomCode ?? `priv-${idx}`} className="mp-room-row">
                    <div className="mp-room-info">
                      <div className="mp-room-title">
                        <strong>{r.roomName || `${r.hostUsername}'s room`}</strong>
                        <span className={`mp-badge vis-${r.visibility}`}>
                          {r.visibility === 'public' ? (r.roomCode ?? 'PUBLIC') : 'PRIVATE'}
                        </span>
                        <span className={`mp-status-pill ${r.status === 'playing' ? 'playing' : 'lobby'}`}>
                          {r.status === 'playing' ? 'In progress' : 'In lobby'}
                        </span>
                      </div>
                      <small>
                        Host: {r.hostUsername} · {r.playerCount}/{r.maxPlayers} players · SU {suCount}/6 · DE {deCount}/6
                      </small>
                    </div>
                    {r.visibility === 'public' && r.roomCode ? (
                      <button
                        type="button"
                        className="mp-action-btn"
                        disabled={isFull || isConnecting}
                        onClick={() => openTeamPickerForRoom({ ...r, roomCode: r.roomCode! })}
                      >
                        {isFull ? 'Full' : r.status === 'playing' ? 'Join match' : 'Join room'}
                      </button>
                    ) : (
                      <span className="mp-priv-hint">Code required</span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        <section className="mp-panel mp-create-panel">
          <h3>CREATE A ROOM</h3>
          <label className="mp-field">
            <span>Room name (optional)</span>
            <input
              type="text"
              maxLength={40}
              value={newRoomName}
              onChange={(e) => setNewRoomName(e.target.value)}
              placeholder="e.g. East-West Front"
            />
          </label>

          <div className="mp-field">
            <span>Room visibility</span>
            <div className="mp-toggle-row">
              <button
                type="button"
                className={newVisibility === 'public' ? 'active' : ''}
                onClick={() => setNewVisibility('public')}
              >
                Public
              </button>
              <button
                type="button"
                className={newVisibility === 'private' ? 'active' : ''}
                onClick={() => setNewVisibility('private')}
              >
                Private
              </button>
            </div>
          </div>

          <div className="mp-field">
            <span>Choose your team</span>
            <div className="mp-toggle-row">
              <button
                type="button"
                className={`soviet${newTeam === 'soviet' ? ' active' : ''}`}
                onClick={() => {
                  setNewTeam('soviet');
                  ensureTankForTeam('soviet');
                }}
              >
                Soviet
              </button>
              <button
                type="button"
                className={`germany${newTeam === 'germany' ? ' active' : ''}`}
                onClick={() => {
                  setNewTeam('germany');
                  ensureTankForTeam('germany');
                }}
              >
                Germany
              </button>
            </div>
          </div>

          <TeamTankPicker team={newTeam} selectedTankId={selectedTankId} onSelectTank={onSelectTank} />

          <button
            type="button"
            className="start-battle-btn mp-create-submit"
            disabled={isConnecting}
            onClick={() =>
              void onCreateRoom({
                roomName: newRoomName.trim() || undefined,
                visibility: newVisibility,
                team: newTeam,
              })
            }
          >
            {isConnecting ? 'CREATING ROOM…' : 'CREATE ROOM'}
          </button>
        </section>
      </div>
    </div>
  );
}
