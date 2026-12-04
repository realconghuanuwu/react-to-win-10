import { useEffect, useRef, useState } from 'react';
import type { ChatMessagePacket } from './multiplayerTypes';
import type { Faction } from './worldMap';

export const QUICK_RADIO_LINES = [
  'Enemy spotted!',
  'Need repair!',
  'Attacking objective!',
  'Defend the sector!',
  'Thank you!',
] as const;

interface Props {
  messages: ReadonlyArray<ChatMessagePacket>;
  playerFaction: Faction;
  isOpen: boolean;
  radioOpen: boolean;
  channel: 'team' | 'all';
  onToggleChannel: () => void;
  onSend: (text: string) => void;
  onClose: () => void;
  onQuickRadio: (line: string) => void;
  onCloseRadio: () => void;
}

const FADE_MS = 10_000;

export function TacticalChatHud({
  messages,
  playerFaction,
  isOpen,
  radioOpen,
  channel,
  onToggleChannel,
  onSend,
  onClose,
  onQuickRadio,
  onCloseRadio,
}: Props) {
  const [draft, setDraft] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setDraft('');
      return;
    }
    const id = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(id);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen || messages.length === 0) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isOpen, messages.length]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length, isOpen]);

  const visibleMessages = isOpen
    ? messages.slice(-20)
    : messages.filter((m) => now - m.timestamp < FADE_MS).slice(-6);

  return (
    <div
      className={`tactical-chat-hud${isOpen ? ' is-open' : ''}`}
      aria-label="Tactical chat"
    >
      {visibleMessages.length > 0 && (
        <ul ref={listRef} className="tc-list" aria-live="polite">
          {visibleMessages.map((msg) => {
            const isSystem = msg.channel === 'system';
            const isAlly = msg.senderFaction === playerFaction;
            return (
              <li
                key={msg.id}
                className={`tc-line${isSystem ? ' is-system' : isAlly ? ' is-ally' : ' is-enemy'}`}
              >
                {!isSystem && (
                  <>
                    {msg.channel === 'all' && <em className="tc-chan">[ALL]</em>}
                    <strong className="tc-sender">{msg.sender}:</strong>{' '}
                  </>
                )}
                <span className="tc-text">{msg.text}</span>
              </li>
            );
          })}
        </ul>
      )}

      {radioOpen && !isOpen && (
        <div className="tc-radio-bar" role="menu" aria-label="Quick radio callouts">
          <div className="tc-radio-head">
            <span>QUICK RADIO</span>
            <button type="button" onClick={onCloseRadio} aria-label="Close radio">Esc</button>
          </div>
          <ol className="tc-radio-list">
            {QUICK_RADIO_LINES.map((line, index) => (
              <li key={line}>
                <button type="button" onClick={() => onQuickRadio(line)}>
                  <kbd>{index + 1}</kbd>
                  <span>{line}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}

      {isOpen && (
        <form
          className="tc-input-row"
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = draft.trim();
            if (trimmed) onSend(trimmed);
            setDraft('');
            onClose();
          }}
        >
          <button
            type="button"
            className={`tc-channel-btn is-${channel}`}
            onClick={onToggleChannel}
            title="Press Tab to switch Team / All"
          >
            {channel === 'team' ? 'TEAM' : 'ALL'}
          </button>
          <input
            ref={inputRef}
            type="text"
            value={draft}
            maxLength={140}
            placeholder={channel === 'team' ? 'Team message… (Tab: All)' : 'All message… (Tab: Team)'}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.code === 'Tab') {
                event.preventDefault();
                event.stopPropagation();
                onToggleChannel();
              } else if (event.code === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setDraft('');
                onClose();
              }
            }}
          />
        </form>
      )}
    </div>
  );
}
