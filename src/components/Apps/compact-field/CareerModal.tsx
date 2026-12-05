import { useEffect, useState } from 'react';
import { PLANE_SPECS, isPlaneId } from './planeActor';
import { TANK_SPECS } from './tankActor';
import {
  fetchCompactFieldHistory,
  fetchCompactFieldLeaderboard,
  type CompactFieldCareerSummary,
  type CompactFieldLeaderboardPlayer,
  type CompactFieldMatchRecord,
} from '../../../api/progressApi';
import {
  formatKdaRatio,
  rankIconUrl,
  resolveValorantRank,
  VALORANT_LADDER_GROUPS,
} from './rankSystem';

type CareerTab = 'overview' | 'history' | 'leaderboard';

interface Props {
  summary: CompactFieldCareerSummary;
  matches: CompactFieldMatchRecord[];
  nextCursor: string | null;
  syncedFromServer: boolean;
  currentUsername: string | null;
  initialTab?: CareerTab;
  onAppendMatches: (more: CompactFieldMatchRecord[], nextCursor: string | null) => void;
  onClose: () => void;
}

function formatDuration(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatPlayedAt(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const d = new Date(timestamp);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function CareerModal({
  summary,
  matches,
  nextCursor,
  syncedFromServer,
  currentUsername,
  initialTab = 'overview',
  onAppendMatches,
  onClose,
}: Props) {
  const [tab, setTab] = useState<CareerTab>(initialTab);
  const [loadingMore, setLoadingMore] = useState(false);
  const [leaderboard, setLeaderboard] = useState<CompactFieldLeaderboardPlayer[]>([]);
  const [leaderboardState, setLeaderboardState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');

  const currentRank = resolveValorantRank(summary.rating, summary.matchesPlayed);
  const peakRank = resolveValorantRank(summary.peakRating, summary.matchesPlayed);

  useEffect(() => {
    if (tab !== 'leaderboard') return;
    if (!syncedFromServer) {
      setLeaderboardState('error');
      return;
    }
    const controller = new AbortController();
    setLeaderboardState('loading');
    fetchCompactFieldLeaderboard(controller.signal)
      .then((players) => {
        if (controller.signal.aborted) return;
        setLeaderboard(players);
        setLeaderboardState('ready');
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setLeaderboardState('error');
      });
    return () => controller.abort();
  }, [tab, syncedFromServer]);

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const controller = new AbortController();
      const page = await fetchCompactFieldHistory(controller.signal, nextCursor);
      onAppendMatches(page.matches, page.nextCursor);
    } catch {
      // Keep current list on network failure
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="hangar-modal-card is-career" role="dialog" aria-label="Career, Match History and Ranked">
      <div className="hangar-modal-head">
        <div className="career-head-title">
          <h2>CAREER &amp; RANKED</h2>
          <span className="career-sync-tag">
            {syncedFromServer ? 'CLOUD SYNCED' : 'LOCAL PROFILE'}
          </span>
        </div>
        <button type="button" className="menu-back-btn" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="career-tabs" role="tablist" aria-label="Career views">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'overview'}
          className={`career-tab${tab === 'overview' ? ' active' : ''}`}
          onClick={() => setTab('overview')}
        >
          Rank &amp; KDA
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'history'}
          className={`career-tab${tab === 'history' ? ' active' : ''}`}
          onClick={() => setTab('history')}
        >
          Match History ({summary.matchesPlayed})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'leaderboard'}
          className={`career-tab${tab === 'leaderboard' ? ' active' : ''}`}
          onClick={() => setTab('leaderboard')}
        >
          Leaderboard
        </button>
      </div>

      {tab === 'overview' && (
        <div className="career-overview">
          <div
            className="career-rank-hero"
            style={{ '--rank-color': currentRank.tier.color, '--rank-glow': currentRank.tier.glow } as React.CSSProperties}
          >
            <div className="career-rank-emblem">
              <img src={currentRank.iconUrl} alt={currentRank.tier.name} width={76} height={76} />
            </div>
            <div className="career-rank-meta">
              <div className="career-rank-heading">
                <span className="career-rank-label">ACT RANK</span>
                <strong style={{ color: currentRank.tier.color }}>
                  {currentRank.tier.name.toUpperCase()}
                </strong>
              </div>
              <div className="career-rr-row">
                {currentRank.isUnranked ? (
                  <span>Play 1 match to earn your competitive rank</span>
                ) : currentRank.isRadiant ? (
                  <span><b>{currentRank.rrInTier} RR</b> · Radiant Rating ({currentRank.rating} pts)</span>
                ) : (
                  <>
                    <span>Rank Rating</span>
                    <b>{currentRank.rrInTier} / {currentRank.rrMax} RR</b>
                  </>
                )}
              </div>
              <div className="career-rr-track">
                <i style={{ width: `${currentRank.progressPct}%`, background: currentRank.tier.color }} />
              </div>
            </div>
            {!peakRank.isUnranked && (
              <div className="career-peak-box" title={`Peak rating: ${summary.peakRating} RR`}>
                <span className="career-peak-label">PEAK</span>
                <img src={peakRank.iconUrl} alt={peakRank.tier.name} width={36} height={36} />
                <strong style={{ color: peakRank.tier.color }}>{peakRank.tier.name}</strong>
              </div>
            )}
          </div>

          <div className="career-kpi-grid">
            <div className="career-kpi-card">
              <span className="career-kpi-label">KDA RATIO</span>
              <strong>{summary.kdaRatio.toFixed(2)}</strong>
              <small>{summary.kills}K / {summary.deaths}D / {summary.assists}A</small>
            </div>
            <div className="career-kpi-card">
              <span className="career-kpi-label">WIN RATE</span>
              <strong>{summary.winRate.toFixed(1)}%</strong>
              <small>{summary.wins}W – {summary.losses}L</small>
            </div>
            <div className="career-kpi-card">
              <span className="career-kpi-label">AVG DAMAGE</span>
              <strong>{summary.avgDamage.toLocaleString('en-US')}</strong>
              <small>Total {summary.totalDamage.toLocaleString('en-US')}</small>
            </div>
            <div className="career-kpi-card">
              <span className="career-kpi-label">VEHICLES</span>
              <strong>{summary.matchesPlayed}</strong>
              <small>T-34: {summary.t34Matches} · Tiger I: {summary.tiger1Matches}</small>
            </div>
          </div>

          <div className="career-ladder-block">
            <div className="career-section-title">RANK TIERS</div>
            <div className="career-ladder-strip">
              {VALORANT_LADDER_GROUPS.map((group) => {
                const isCurrent = !currentRank.isUnranked && currentRank.tier.division === group.division;
                return (
                  <div
                    key={group.division}
                    className={`career-ladder-item${isCurrent ? ' is-current' : ''}`}
                    style={{ '--rank-color': group.color } as React.CSSProperties}
                    title={`${group.division} (${group.minRating}+ RR)`}
                  >
                    <img src={rankIconUrl(group.sampleSlug)} alt={group.division} width={28} height={28} />
                    <span>{group.division}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="career-history">
          {matches.length === 0 ? (
            <div className="career-empty">
              <strong>No matches recorded yet</strong>
              <p>Complete a 4v4 AI or 6v6 Online domination battle to track your KDA, match history, and rank rating.</p>
            </div>
          ) : (
            <>
              <div className="match-history-list">
                {matches.map((match) => {
                  const rankAfter = resolveValorantRank(match.ratingAfter, 1);
                  const myScore = match.faction === 'soviet' ? match.sovietScore : match.germanyScore;
                  const enemyScore = match.faction === 'soviet' ? match.germanyScore : match.sovietScore;
                  const isWin = match.result === 'victory';
                  return (
                    <div key={match.id} className={`mh-row ${isWin ? 'is-win' : 'is-loss'}`}>
                      <div className="mh-rank">
                        <img
                          src={rankAfter.iconUrl}
                          alt={rankAfter.tier.name}
                          title={`${rankAfter.tier.name} (${rankAfter.rrInTier} RR)`}
                          width={34}
                          height={34}
                        />
                        <span className={`mh-rr ${match.rrDelta >= 0 ? 'is-pos' : 'is-neg'}`}>
                          {match.rrDelta >= 0 ? `+${match.rrDelta}` : match.rrDelta} RR
                        </span>
                      </div>

                      <div className="mh-result">
                        <strong className={isWin ? 'is-win' : 'is-loss'}>
                          {isWin ? 'VICTORY' : 'DEFEAT'}
                        </strong>
                        <span className="mh-score">
                          {myScore.toLocaleString('en-US')} – {enemyScore.toLocaleString('en-US')}
                        </span>
                        <div className="mh-tags">
                          <span className={`mh-tag faction-${match.faction}`}>
                            {isPlaneId(match.tankId) ? PLANE_SPECS[match.tankId].label : (TANK_SPECS[match.tankId]?.label ?? match.tankId)}
                          </span>
                          <span className="mh-tag">
                            {match.mode === 'multiplayer' ? '6v6 ONLINE' : '4v4 AI'}
                          </span>
                        </div>
                      </div>

                      <div className="mh-kda">
                        <div className="mh-kda-nums">
                          <b>{match.kills}</b> / <span>{match.deaths}</span> / <b>{match.assists}</b>
                        </div>
                        <small>
                          {formatKdaRatio(match.kills, match.deaths, match.assists)} KDA · {match.damageDealt.toLocaleString('en-US')} DMG
                        </small>
                      </div>

                      <div className="mh-time">
                        <strong>{formatDuration(match.durationSeconds)}</strong>
                        <small>{formatPlayedAt(match.playedAt)}</small>
                      </div>
                    </div>
                  );
                })}
              </div>

              {nextCursor && (
                <button
                  type="button"
                  className="menu-back-btn career-load-more"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMore()}
                >
                  {loadingMore ? 'Loading...' : 'Load older matches'}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {tab === 'leaderboard' && (
        <div className="career-leaderboard">
          {leaderboardState === 'loading' && (
            <div className="career-empty"><p>Loading ranked leaderboard...</p></div>
          )}
          {leaderboardState === 'error' && (
            <div className="career-empty">
              <strong>Leaderboard unavailable</strong>
              <p>{syncedFromServer ? 'Could not load rankings right now.' : 'Sign in with an account to view the global ranked leaderboard.'}</p>
            </div>
          )}
          {leaderboardState === 'ready' && leaderboard.length === 0 && (
            <div className="career-empty">
              <strong>No ranked commanders yet</strong>
              <p>Finish a match to claim the #1 spot on the leaderboard.</p>
            </div>
          )}
          {leaderboardState === 'ready' && leaderboard.length > 0 && (
            <div className="career-lb-list">
              {leaderboard.map((entry, idx) => {
                const rank = resolveValorantRank(entry.rating, entry.matchesPlayed);
                const isMe = currentUsername !== null && entry.username === currentUsername;
                return (
                  <div key={entry.username} className={`lb-row${isMe ? ' is-me' : ''}`}>
                    <span className={`lb-pos${idx < 3 ? ` is-top-${idx + 1}` : ''}`}>#{idx + 1}</span>
                    <div className="lb-player">
                      {entry.avatarUrl ? (
                        <img className="lb-avatar" src={entry.avatarUrl} alt="" width={26} height={26} />
                      ) : (
                        <span className="lb-avatar-fallback">{entry.username.slice(0, 1).toUpperCase()}</span>
                      )}
                      <div>
                        <strong>{entry.username}</strong>
                        <small>{entry.wins}W – {entry.losses}L ({entry.winRate.toFixed(0)}%)</small>
                      </div>
                    </div>
                    <div className="lb-rank">
                      <img src={rank.iconUrl} alt={rank.tier.name} width={28} height={28} />
                      <div>
                        <strong style={{ color: rank.tier.color }}>{rank.tier.name}</strong>
                        <small>{rank.isRadiant ? `${rank.rrInTier} RR` : `${rank.rrInTier}/100 RR`}</small>
                      </div>
                    </div>
                    <div className="lb-kda">
                      <strong>{entry.kdaRatio.toFixed(2)} KDA</strong>
                      <small>{entry.kills}/{entry.deaths}/{entry.assists}</small>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
