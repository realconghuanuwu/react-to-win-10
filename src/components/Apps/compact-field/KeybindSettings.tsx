import { useState, type KeyboardEvent } from 'react';
import { defaultKeybinds, KEYBIND_GROUPS, KEYBIND_TABS, keyLabel, normalizeKeyCode, validateBinding,
  type KeybindGroup, type Keybinds } from './keybinds';

export function KeybindSettings({ bindings, onChange }: { bindings: Keybinds; onChange: (bindings: Keybinds) => void }) {
  const [group, setGroup] = useState<KeybindGroup>('tank');
  const [capturing, setCapturing] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  function captureKey(event: KeyboardEvent<HTMLButtonElement>, action: string, label: string) {
    if (capturing !== action) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (event.code === 'Escape') {
      setCapturing(null);
      setMessage('');
      return;
    }
    const code = normalizeKeyCode(event.code);
    const error = event.altKey || event.ctrlKey || event.metaKey
      ? 'Press a single key.' : validateBinding(bindings, group, action, code);
    if (error) {
      setMessage(error);
      return;
    }
    onChange({ ...bindings, [group]: { ...bindings[group], [action]: code } });
    setCapturing(null);
    setMessage(`${label} set to ${keyLabel(code)}.`);
  }

  return (
    <details className="keybind-settings" onToggle={(event) => {
      if (!event.currentTarget.open) {
        setCapturing(null);
        setMessage('');
      }
    }}>
      <summary>Keybinds</summary>
      <div className="keybind-body">
        <div className="keybind-toolbar">
          <div className="keybind-groups" role="group" aria-label="Keybind groups">
            {KEYBIND_TABS.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={group === id} onClick={() => {
                setGroup(id);
                setCapturing(null);
                setMessage('');
              }}>{label}</button>
            ))}
          </div>
          <p className="keybind-instructions" role="status">
            {message || (capturing ? 'Press a key. Esc cancels.' : 'Select a binding to change it.')}
          </p>
        </div>
        <ul className="keybind-list">
          {Object.entries(KEYBIND_GROUPS[group]).map(([action, [label]]) => {
            const code = (bindings[group] as Record<string, string>)[action];
            const listening = capturing === action;
            return (
              <li key={action}>
                <span>{label}</span>
                <button type="button" aria-label={`${label}, ${keyLabel(code)}`} aria-pressed={listening}
                  onClick={(event) => {
                    if (!listening) event.currentTarget.focus();
                    setCapturing(listening ? null : action);
                    setMessage('');
                  }}
                  onBlur={() => {
                    if (!listening) return;
                    setCapturing(null);
                    setMessage('');
                  }}
                  onKeyDown={(event) => captureKey(event, action, label)}
                >{listening ? 'Press key…' : keyLabel(code)}</button>
              </li>
            );
          })}
          {group === 'shared' ? <li><span>Pause</span><kbd>Esc</kbd></li> : (
            <>
              <li><span>Fire</span><kbd>Left mouse</kbd></li>
              <li><span>{group === 'tank' ? 'Zoom' : 'Aim'}</span><kbd>Right mouse / Scroll</kbd></li>
            </>
          )}
        </ul>
        <button type="button" className="menu-back-btn" onClick={() => {
          onChange(defaultKeybinds());
          setCapturing(null);
          setMessage('All keybinds restored to defaults.');
        }}>Reset all keybinds</button>
      </div>
    </details>
  );
}
