import { useCallback, useEffect, useState } from 'react';
import {
  type CompactFieldTeam,
  type RtcPeerInfo,
  type RtcRoomInfo,
  type RtcRoomListItem,
  type RtcRoomStatus,
  type RtcRoomVisibility,
} from '../../../api/rtcApi';
import type { PeerConnectionKind } from './useCompactFieldMultiplayer';
import { TANK_SPECS, type TankId } from './tankActor';
import { PLANE_SPECS, type PlaneId } from './planeActor';
import { getPlaneQuotaForTeamSize, TEAM_SIZE_OPTIONS, type TeamSize } from './compactFieldEngine';

interface MultiplayerPanelProps {
  roomCode: string | null;
  roomName: string;
  visibility: RtcRoomVisibility;
  roomStatus: RtcRoomStatus;
  roomTeamSize: number;
  defaultTeamSize: TeamSize;
  myPeerId: string | null;
  isHost: boolean;
  myTeam: CompactFieldTeam;
  preferredTeam?: CompactFieldTeam;
  selectedTankId: TankId;
  selectedPlaneId: PlaneId | null;
  onSelectTank: (tankId: TankId) => void;
  onSelectPlane: (planeId: PlaneId | null) => void;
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
    teamSize: TeamSize;
  }) => Promise<unknown>;
  onJoinRoom: (roomCode: string, team: CompactFieldTeam) => Promise<unknown>;
  onSwitchTeam: (team: CompactFieldTeam) => Promise<void>;
  onKickPlayer: (targetPeerId: string) => Promise<void>;
  onTransferHost: (targetPeerId: string) => Promise<void>;
  onLeaveRoom: () => Promise<void>;
  onStartMatch: () => Promise<void>;
}

const ALL_TANKS = Object.values(TANK_SPECS);
const ALL_PLANES = Object.values(PLANE_SPECS);

function getRoomMaxTeamPlayers(info: { teamSize?: number; maxPlayers: number }): number {
  return info.teamSize ?? Math.max(1, Math.floor(info.maxPlayers / 2));
}

function TeamTankPicker({
  team,
  selectedTankId,
  selectedPlaneId,
  onSelectTank,
  onSelectPlane,
}: {
  team: CompactFieldTeam;
  selectedTankId: TankId;
  selectedPlaneId: PlaneId | null;
  onSelectTank: (tankId: TankId) => void;
  onSelectPlane: (planeId: PlaneId | null) => void;
}) {
  const teamTanks = ALL_TANKS.filter((spec) => spec.faction === team);
  const teamPlanes = ALL_PLANES.filter((spec) => spec.faction === team);
  return (
    <div className="mp-field">
      <span>Choose your vehicle ({team === 'soviet' ? 'Soviet' : 'Germany'})</span>
      <div className="mp-toggle-row" style={{ flexWrap: 'wrap' }}>
        {teamTanks.map((spec) => (
          <button
            key={spec.id}
            type="button"
            className={!selectedPlaneId && selectedTankId === spec.id ? 'active' : ''}
            onClick={() => {
              onSelectPlane(null);
              onSelectTank(spec.id);
            }}
          >
            {spec.label}
          </button>
        ))}
        {teamPlanes.map((spec) => (
          <button
            key={spec.id}
            type="button"
            className={selectedPlaneId === spec.id ? 'active' : ''}
            onClick={() => onSelectPlane(spec.id)}
          >
            ✈ {spec.label}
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
  roomTeamSize,
  defaultTeamSize,
  myPeerId,
  isHost,
  myTeam,
  preferredTeam,
  selectedTankId,
  selectedPlaneId,
  onSelectTank,
  onSelectPlane,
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
  const [newTeamSize, setNewTeamSize] = useState<TeamSize>(defaultTeamSize);
  const [pendingJoinRoom, setPendingJoinRoom] = useState<RtcRoomInfo | null>(null);
  const [selectedJoinTeam, setSelectedJoinTeam] = useState<CompactFieldTeam>(preferredTeam ?? 'soviet');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setNewTeamSize(defaultTeamSize);
  }, [defaultTeamSize]);

  const ensureTankForTeam = useCallback(
    (team: CompactFieldTeam) => {
      if (selectedPlaneId && PLANE_SPECS[selectedPlaneId]?.faction !== team) {
        const nextPlane = ALL_PLANES.find((spec) => spec.faction === team);
        onSelectPlane(nextPlane ? nextPlane.id : null);
      }
      if (TANK_SPECS[selectedTankId]?.faction !== team) {
        const first = ALL_TANKS.find((spec) => spec.faction === team);
        if (first) onSelectTank(first.id);
      }
    },
    [selectedTankId, selectedPlaneId, onSelectTank, onSelectPlane],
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
    const maxPerTeam = getRoomMaxTeamPlayers(info);
    const suCount = info.teamCounts?.soviet ?? 0;
    const deCount = info.teamCounts?.germany ?? 0;
    const defaultTeam: CompactFieldTeam = suCount <= deCount
      ? (suCount < maxPerTeam ? 'soviet' : 'germany')
      : (deCount < maxPerTeam ? 'germany' : 'soviet');
    const preferredCount = preferredTeam === 'germany' ? deCount : suCount;
    setSelectedJoinTeam(preferredTeam && preferredCount < maxPerTeam ? preferredTeam : defaultTeam);
    setPendingJoinRoom(info);
  };

  if (roomCode) {
    const sovietPeers = peers.filter((p) => p.team !== 'germany');
    const germanyPeers = peers.filter((p) => p.team === 'germany');
    const maxPerTeam = Math.max(1, roomTeamSize);
    const maxTotalPlayers = maxPerTeam * 2;
    const airQuota = getPlaneQuotaForTeamSize(maxPerTeam);
    const tankQuota = Math.max(1, maxPerTeam - airQuota);
    const aiFillCount = Math.max(0, maxTotalPlayers - peers.length);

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
                {maxPerTeam}v{maxPerTeam} · {tankQuota}T + {airQuota}P · {peers.length}/{maxTotalPlayers} · {aiFillCount} AI
              </span>
            </div>
          </div>
        </div>

        {error && <p className="mp-error">{error}</p>}

        <div className="mp-teams-grid">
          {([
            { id: 'soviet' as const, label: 'SOVIET', list: sovietPeers, botPrefix: 'Soviet Bot' },
            { id: 'germany' as const, label: 'GERMANY', list: germanyPeers, botPrefix: 'Germany Bot' },
          ]).map((team) => {
            const canSwitchHere = roomStatus === 'lobby' && myTeam !== team.id && team.list.length < maxPerTeam;
            return (
              <div key={team.id} className={`mp-team-col ${team.id}`}>
                <div className="mp-team-header">
                  <span>{team.label}</span>
                  <b>{team.list.length}/{maxPerTeam} players</b>
                </div>
                <ul className="mp-slot-list">
                  {Array.from({ length: maxPerTeam }, (_, idx) => {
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
          <TeamTankPicker
            team={myTeam}
            selectedTankId={selectedTankId}
            selectedPlaneId={selectedPlaneId}
            onSelectTank={onSelectTank}
            onSelectPlane={onSelectPlane}
          />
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
              START MATCH ({maxPerTeam}v{maxPerTeam} · {aiFillCount} AI)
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
          <h2>MULTIPLAYER ONLINE</h2>
          <p className="briefing-sub">5v5 · 6v6 · 12v12 · 24v24 · 1/5 Air Quota · AI fills empty slots</p>
        </div>
        <button type="button" className="menu-back-btn" onClick={onBack}>
          Back
        </button>
      </div>

      {error && <p className="mp-error">{error}</p>}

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
              const maxPerTeam = getRoomMaxTeamPlayers(pendingJoinRoom);
              const full = t.humans >= maxPerTeam;
              const aiSlots = Math.max(0, maxPerTeam - t.humans);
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
                  <strong>{t.humans}/{maxPerTeam} players · {aiSlots} AI</strong>
                  <small>{full ? 'Team full' : 'Slots available'}</small>
                </button>
              );
            })}
          </div>
          <TeamTankPicker
            team={selectedJoinTeam}
            selectedTankId={selectedTankId}
            selectedPlaneId={selectedPlaneId}
            onSelectTank={onSelectTank}
            onSelectPlane={onSelectPlane}
          />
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
                  ? (pendingJoinRoom.teamCounts?.soviet ?? 0) >= getRoomMaxTeamPlayers(pendingJoinRoom)
                  : (pendingJoinRoom.teamCounts?.germany ?? 0) >= getRoomMaxTeamPlayers(pendingJoinRoom))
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
        <section className="mp-panel mp-rooms-panel">
          <div className="mp-panel-head">
            <div className="mp-panel-title-group">
              <h3>ACTIVE ROOMS</h3>
              <span className="mp-room-count">{rooms.length}</span>
            </div>
            <button
              type="button"
              className="mp-refresh-btn"
              disabled={loadingRooms}
              onClick={() => void refreshRooms()}
            >
              {loadingRooms ? 'Syncing…' : 'Refresh'}
            </button>
          </div>

          <div className="mp-room-list">
            {rooms.length === 0 ? (
              <div className="mp-empty">
                <strong>No active rooms</strong>
                <span>Create a room on the right to deploy an online match.</span>
              </div>
            ) : (
              rooms.map((r, idx) => {
                const maxPerTeam = getRoomMaxTeamPlayers(r);
                const suCount = r.teamCounts?.soviet ?? 0;
                const deCount = r.teamCounts?.germany ?? 0;
                const isFull = r.playerCount >= r.maxPlayers;
                return (
                  <div key={r.roomCode ?? `priv-${idx}`} className="mp-room-row">
                    <div className="mp-room-info">
                      <div className="mp-room-title">
                        <strong>{r.roomName || `${r.hostUsername}'s room`}</strong>
                        <span className="mp-status-pill lobby">{maxPerTeam}v{maxPerTeam}</span>
                        <span className={`mp-status-pill ${r.status === 'playing' ? 'playing' : 'lobby'}`}>
                          {r.status === 'playing' ? 'In progress' : 'In lobby'}
                        </span>
                      </div>
                      <div className="mp-room-meta">
                        <span className="mp-host-label">Host: {r.hostUsername}</span>
                        <span className="mp-team-split">
                          <b className="su">SU {suCount}/{maxPerTeam}</b>
                          <i className="sep">/</i>
                          <b className="de">DE {deCount}/{maxPerTeam}</b>
                        </span>
                      </div>
                    </div>
                    {r.visibility === 'public' && r.roomCode ? (
                      <button
                        type="button"
                        className="mp-action-btn"
                        disabled={isFull || isConnecting}
                        onClick={() => openTeamPickerForRoom({ ...r, roomCode: r.roomCode! })}
                      >
                        {isFull ? 'Full' : r.status === 'playing' ? 'Join Match' : 'Join Room'}
                      </button>
                    ) : (
                      <span className="mp-priv-hint">Private</span>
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

          <div className="mp-field">
            <span>
              Match size ({newTeamSize - getPlaneQuotaForTeamSize(newTeamSize)} Tanks + {getPlaneQuotaForTeamSize(newTeamSize)} Plane{getPlaneQuotaForTeamSize(newTeamSize) > 1 ? 's' : ''} / side)
            </span>
            <div className="mp-toggle-row">
              {TEAM_SIZE_OPTIONS.map((size) => (
                <button
                  key={size}
                  type="button"
                  className={newTeamSize === size ? 'active' : ''}
                  onClick={() => setNewTeamSize(size)}
                >
                  {size}v{size}
                </button>
              ))}
            </div>
          </div>

          <TeamTankPicker
            team={newTeam}
            selectedTankId={selectedTankId}
            selectedPlaneId={selectedPlaneId}
            onSelectTank={onSelectTank}
            onSelectPlane={onSelectPlane}
          />

          <button
            type="button"
            className="start-battle-btn mp-create-submit"
            disabled={isConnecting}
            onClick={() =>
              void onCreateRoom({
                roomName: newRoomName.trim() || undefined,
                visibility: newVisibility,
                team: newTeam,
                teamSize: newTeamSize,
              })
            }
          >
            {isConnecting ? 'CREATING ROOM…' : `CREATE ${newTeamSize}v${newTeamSize} ROOM`}
          </button>
        </section>
      </div>
    </div>
  );
}
