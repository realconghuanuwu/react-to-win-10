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

interface MultiplayerPanelProps {
  roomCode: string | null;
  roomName: string;
  visibility: RtcRoomVisibility;
  roomStatus: RtcRoomStatus;
  myPeerId: string | null;
  isHost: boolean;
  myTeam: CompactFieldTeam;
  peers: RtcPeerInfo[];
  connectedMap: Record<string, boolean>;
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
  onLeaveRoom: () => Promise<void>;
  onStartMatch: () => Promise<void>;
}

const MAX_TEAM_PLAYERS = 6;

export function MultiplayerPanel({
  roomCode,
  roomName,
  visibility,
  roomStatus,
  myPeerId,
  isHost,
  myTeam,
  peers,
  connectedMap,
  isConnecting,
  error,
  onBack,
  onListRooms,
  onCreateRoom,
  onJoinRoom,
  onSwitchTeam,
  onKickPlayer,
  onLeaveRoom,
  onStartMatch,
}: MultiplayerPanelProps) {
  const [rooms, setRooms] = useState<RtcRoomListItem[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newVisibility, setNewVisibility] = useState<RtcRoomVisibility>('public');
  const [newTeam, setNewTeam] = useState<CompactFieldTeam>('soviet');
  const [codeInput, setCodeInput] = useState('');
  const [pendingJoinRoom, setPendingJoinRoom] = useState<RtcRoomInfo | null>(null);
  const [selectedJoinTeam, setSelectedJoinTeam] = useState<CompactFieldTeam>('soviet');
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [copied, setCopied] = useState(false);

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
    setSelectedJoinTeam(defaultTeam);
    setPendingJoinRoom(info);
    setLookupError(null);
  };

  const handleLookupCode = async (rawCode: string) => {
    const code = rawCode.trim().toUpperCase();
    if (!code) {
      setLookupError('Vui lòng nhập mã phòng 4 ký tự.');
      return;
    }
    setLookingUp(true);
    setLookupError(null);
    try {
      const info = await getRtcRoomInfo(code);
      if (info.appId && info.appId !== 'compact-field') {
        setLookupError('Mã phòng này không thuộc Compact Field.');
        return;
      }
      openTeamPickerForRoom(info);
    } catch (err) {
      setLookupError(await extractAxiosErrorMessage(err, 'Không tìm thấy phòng hoặc phòng đã hết hạn.'));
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
            <h2>{roomName || `PHÒNG ${roomCode}`}</h2>
            <div className="mp-badges">
              <span className="mp-badge code">MÃ: {roomCode}</span>
              <button
                type="button"
                className="mp-copy-btn"
                onClick={() => {
                  void navigator.clipboard?.writeText(roomCode);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                }}
              >
                {copied ? 'Đã chép' : 'Chép mã'}
              </button>
              <span className={`mp-badge vis-${visibility}`}>
                {visibility === 'public' ? 'PUBLIC' : 'PRIVATE'}
              </span>
              <span className="mp-badge count">
                {peers.length}/12 NGƯỜI · {aiFillCount} AI BÙ SLOT
              </span>
            </div>
          </div>
        </div>

        {(error || lookupError) && <p className="mp-error">{error ?? lookupError}</p>}

        <div className="mp-teams-grid">
          {([
            { id: 'soviet' as const, label: 'SOVIET · T-34', list: sovietPeers, botPrefix: 'T-34 Bot' },
            { id: 'germany' as const, label: 'GERMANY · TIGER I', list: germanyPeers, botPrefix: 'Tiger I Bot' },
          ]).map((team) => {
            const canSwitchHere = roomStatus === 'lobby' && myTeam !== team.id && team.list.length < MAX_TEAM_PLAYERS;
            return (
              <div key={team.id} className={`mp-team-col ${team.id}`}>
                <div className="mp-team-header">
                  <span>{team.label}</span>
                  <b>{team.list.length}/6 người</b>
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
                    return (
                      <li key={occupant.peerId} className={`mp-slot is-human${isMe ? ' is-me' : ''}`}>
                        <span className="mp-slot-name">
                          {occupant.username}
                          {isMe && <em> (Bạn)</em>}
                          {occupant.isHost && <b className="mp-host-tag">HOST</b>}
                        </span>
                        <span className="mp-slot-meta">
                          <small className={ready ? 'is-ready' : 'is-wait'}>
                            {ready ? 'Sẵn sàng' : 'Đang nối'}
                          </small>
                          {isHost && !isMe && (
                            <button
                              type="button"
                              className="mp-kick-btn"
                              onClick={() => void onKickPlayer(occupant.peerId)}
                              title="Mời ra khỏi phòng"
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
                    onClick={() => void onSwitchTeam(team.id)}
                  >
                    Chuyển sang {team.id === 'soviet' ? 'Soviet' : 'Germany'}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="briefing-actions">
          <button
            type="button"
            className="menu-back-btn"
            onClick={() => void onLeaveRoom()}
          >
            Rời phòng
          </button>
          {roomStatus === 'playing' ? (
            <span className="mp-wait-host">Đang kết nối máy chủ trận đấu…</span>
          ) : isHost ? (
            <button
              type="button"
              className="start-battle-btn"
              disabled={isConnecting}
              onClick={() => void onStartMatch()}
            >
              BẮT ĐẦU TRẬN (6v6 · {aiFillCount} AI)
            </button>
          ) : (
            <span className="mp-wait-host">Đang chờ chủ phòng bắt đầu trận...</span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="hangar-modal-card mp-card">
      <div className="mp-browser-header">
        <div>
          <h2>MULTIPLAYER · MÁY CHỦ (6v6)</h2>
          <p className="briefing-sub">Tối đa 12 người/phòng · Thiếu người tự động bù AI · Hỗ trợ vào giữa trận</p>
        </div>
        <button type="button" className="menu-back-btn" onClick={onBack}>
          Quay lại
        </button>
      </div>

      {(error || lookupError) && <p className="mp-error">{error ?? lookupError}</p>}

      {pendingJoinRoom && (
        <div className="mp-join-picker" role="dialog" aria-label="Chọn phe tham chiến">
          <div className="mp-join-picker-head">
            <strong>
              {pendingJoinRoom.roomName || `Phòng ${pendingJoinRoom.roomCode}`} ({pendingJoinRoom.roomCode})
            </strong>
            <span className={`mp-status-pill ${pendingJoinRoom.status === 'playing' ? 'playing' : 'lobby'}`}>
              {pendingJoinRoom.status === 'playing' ? 'Đang chiến đấu (Thế chỗ AI)' : 'Đang chờ'}
            </span>
          </div>
          <div className="faction-grid">
            {([
              {
                id: 'soviet' as const,
                title: 'SOVIET · T-34',
                humans: pendingJoinRoom.teamCounts?.soviet ?? 0,
              },
              {
                id: 'germany' as const,
                title: 'GERMANY · TIGER I',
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
                  onClick={() => setSelectedJoinTeam(t.id)}
                >
                  <span className="fc-tag">{t.title}</span>
                  <strong>{t.humans}/6 người · {aiSlots} AI</strong>
                  <small>{full ? 'Đã đủ người chơi thật' : 'Còn slot thế chỗ'}</small>
                </button>
              );
            })}
          </div>
          <div className="briefing-actions">
            <button
              type="button"
              className="menu-back-btn"
              onClick={() => setPendingJoinRoom(null)}
            >
              Hủy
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
              {pendingJoinRoom.status === 'playing' ? 'THAM CHIẾN NGAY' : 'VÀO PHÒNG'}
            </button>
          </div>
        </div>
      )}

      <div className="mp-browser-grid">
        <section className="mp-panel">
          <div className="mp-panel-head">
            <h3>DANH SÁCH PHÒNG</h3>
            <button
              type="button"
              className="mp-refresh-btn"
              disabled={loadingRooms}
              onClick={() => void refreshRooms()}
            >
              {loadingRooms ? 'Đang tải...' : 'Làm mới'}
            </button>
          </div>

          <div className="mp-code-join-row">
            <input
              type="text"
              maxLength={4}
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
              placeholder="Nhập mã phòng (vd: AB12)"
              aria-label="Mã phòng"
            />
            <button
              type="button"
              className="mp-action-btn"
              disabled={lookingUp || isConnecting}
              onClick={() => void handleLookupCode(codeInput)}
            >
              {lookingUp ? 'Đang tìm...' : 'Vào bằng mã'}
            </button>
          </div>

          <div className="mp-room-list">
            {rooms.length === 0 ? (
              <div className="mp-empty">Chưa có phòng nào. Hãy tạo phòng mới ở bên cạnh!</div>
            ) : (
              rooms.map((r, idx) => {
                const suCount = r.teamCounts?.soviet ?? 0;
                const deCount = r.teamCounts?.germany ?? 0;
                const isFull = r.playerCount >= r.maxPlayers;
                return (
                  <div key={r.roomCode ?? `priv-${idx}`} className="mp-room-row">
                    <div className="mp-room-info">
                      <div className="mp-room-title">
                        <strong>{r.roomName || `Phòng của ${r.hostUsername}`}</strong>
                        <span className={`mp-badge vis-${r.visibility}`}>
                          {r.visibility === 'public' ? (r.roomCode ?? 'PUBLIC') : 'PRIVATE'}
                        </span>
                        <span className={`mp-status-pill ${r.status === 'playing' ? 'playing' : 'lobby'}`}>
                          {r.status === 'playing' ? 'Đang chơi' : 'Đang chờ'}
                        </span>
                      </div>
                      <small>
                        Host: {r.hostUsername} · {r.playerCount}/{r.maxPlayers} người · SU {suCount}/6 · DE {deCount}/6
                      </small>
                    </div>
                    {r.visibility === 'public' && r.roomCode ? (
                      <button
                        type="button"
                        className="mp-action-btn"
                        disabled={isFull || isConnecting}
                        onClick={() => openTeamPickerForRoom({ ...r, roomCode: r.roomCode! })}
                      >
                        {isFull ? 'Đầy' : r.status === 'playing' ? 'Tham chiến' : 'Vào phòng'}
                      </button>
                    ) : (
                      <span className="mp-priv-hint">Cần mã</span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        <section className="mp-panel mp-create-panel">
          <h3>TẠO PHÒNG MỚI</h3>
          <label className="mp-field">
            <span>Tên phòng (tùy chọn)</span>
            <input
              type="text"
              maxLength={40}
              value={newRoomName}
              onChange={(e) => setNewRoomName(e.target.value)}
              placeholder="VD: Chiến trường Đông Tây"
            />
          </label>

          <div className="mp-field">
            <span>Chế độ phòng</span>
            <div className="mp-toggle-row">
              <button
                type="button"
                className={newVisibility === 'public' ? 'active' : ''}
                onClick={() => setNewVisibility('public')}
              >
                Công khai (Public)
              </button>
              <button
                type="button"
                className={newVisibility === 'private' ? 'active' : ''}
                onClick={() => setNewVisibility('private')}
              >
                Riêng tư (Private)
              </button>
            </div>
          </div>

          <div className="mp-field">
            <span>Chọn phe của bạn</span>
            <div className="mp-toggle-row">
              <button
                type="button"
                className={`soviet${newTeam === 'soviet' ? ' active' : ''}`}
                onClick={() => setNewTeam('soviet')}
              >
                Soviet · T-34
              </button>
              <button
                type="button"
                className={`germany${newTeam === 'germany' ? ' active' : ''}`}
                onClick={() => setNewTeam('germany')}
              >
                Germany · Tiger I
              </button>
            </div>
          </div>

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
            {isConnecting ? 'ĐANG TẠO PHÒNG...' : 'TẠO PHÒNG'}
          </button>
        </section>
      </div>
    </div>
  );
}
