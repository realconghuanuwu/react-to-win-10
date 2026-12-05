export const KEYBIND_GROUPS = {
  tank: {
    forward: ['Drive forward', 'KeyW'],
    backward: ['Reverse', 'KeyS'],
    left: ['Steer left', 'KeyA'],
    right: ['Steer right', 'KeyD'],
    view: ['Switch camera view', 'KeyC'],
    primary: ['Select main gun', 'Digit1'],
    secondary: ['Select 360° roof / primary MG', 'Digit2'],
    tertiary: ['Select coax / rear MG', 'Digit3'],
    quaternary: ['Select driver / bow MG', 'Digit4'],
    switchAmmo: ['Switch AP/HE (at crate)', 'KeyE'],
    smoke: ['Deploy smoke', 'KeyG'],
    vehicle: ['Exit tank', 'KeyF'],
    repair: ['Repair tank', 'KeyR'],
  },
  infantry: {
    forward: ['Move forward', 'KeyW'],
    backward: ['Move backward', 'KeyS'],
    left: ['Strafe left', 'KeyA'],
    right: ['Strafe right', 'KeyD'],
    sprint: ['Sprint', 'Shift'],
    jump: ['Jump', 'Space'],
    view: ['Crouch', 'KeyC'],
    prone: ['Go prone', 'KeyZ'],
    primary: ['Select rifle', 'Digit1'],
    secondary: ['Select AT4', 'Digit2'],
    vehicle: ['Enter tank', 'KeyF'],
    repair: ['Repair nearby tank', 'KeyR'],
  },
  plane: {
    throttleUp: ['Throttle up / WEP', 'KeyW'],
    throttleDown: ['Throttle down', 'KeyS'],
    rollLeft: ['Roll left', 'KeyA'],
    rollRight: ['Roll right', 'KeyD'],
    view: ['Switch camera view', 'KeyC'],
    primary: ['Select 13mm MG 131', 'Digit1'],
    secondary: ['Select 30/20mm cannons', 'Digit2'],
    reload: ['Reload cannon belt', 'KeyR'],
  },
  shared: {
    map: ['Toggle map', 'KeyM'],
    bomber: ['Carpet bomber', 'Digit9'],
    artillery: ['Artillery strike', 'Digit0'],
    scoreboard: ['Show scoreboard (hold)', 'Tab'],
    chat: ['Open chat', 'Enter'],
    radio: ['Quick radio', 'KeyV'],
  },
} as const;

export type KeybindGroup = keyof typeof KEYBIND_GROUPS;
export type CombatMode = Exclude<KeybindGroup, 'shared'>;
type KeybindAction<G extends KeybindGroup> = keyof (typeof KEYBIND_GROUPS)[G];
export type Keybinds = { [G in KeybindGroup]: Record<KeybindAction<G>, string> };

const GROUP_NAMES: Record<KeybindGroup, string> = { tank: 'Tank', infantry: 'Infantry', plane: 'Aircraft', shared: 'Shared' };
export const KEYBIND_TABS = Object.entries(GROUP_NAMES) as [KeybindGroup, string][];

const STORAGE_KEY = 'compact-field-keybinds';
const ALLOWED_CODE = /^(?:Key[A-Z]|Digit[0-9]|Numpad(?:[0-9]|Add|Subtract|Multiply|Divide|Decimal|Enter)|Arrow(?:Up|Down|Left|Right)|Shift|Space|Tab|Enter|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash)$/;

export function normalizeKeyCode(code: string) {
  return code === 'ShiftLeft' || code === 'ShiftRight' ? 'Shift' : code;
}

export function keyLabel(code: string) {
  return code.replace(/^Key(?=[A-Z]$)|^Digit(?=\d$)/, '')
    .replace(/^Arrow/, '').replace(/^Numpad/, 'Numpad ').replace(/^Page(Up|Down)$/, 'Page $1');
}

export function defaultKeybinds(): Keybinds {
  return Object.fromEntries(KEYBIND_TABS.map(([group]) => [group,
    Object.fromEntries(Object.entries(KEYBIND_GROUPS[group]).map(([action, [, code]]) => [action, code])),
  ])) as Keybinds;
}

export function validateBinding(bindings: Keybinds, group: KeybindGroup, action: string, code: string) {
  if (!ALLOWED_CODE.test(code)) return `${keyLabel(code) || 'This key'} is reserved or unsupported.`;
  for (const [scope, name] of KEYBIND_TABS) {
    if (group !== 'shared' && scope !== 'shared' && scope !== group) continue;
    const conflict = Object.entries(bindings[scope]).find(([id, key]) => key === code && (scope !== group || id !== action));
    if (conflict) {
      const [label] = (KEYBIND_GROUPS[scope] as Record<string, readonly [string, string]>)[conflict[0]];
      return `${keyLabel(code)} is assigned to ${label} (${name}). Choose another key.`;
    }
  }
}

export function loadKeybinds(): Keybinds {
  const defaults = defaultKeybinds();
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null');
    const bindings = defaultKeybinds();
    for (const [group] of KEYBIND_TABS) {
      const keys = bindings[group] as Record<string, string>;
      for (const action of Object.keys(keys)) {
        const code = stored?.[group]?.[action];
        if (typeof code === 'string' && ALLOWED_CODE.test(code)) keys[action] = code;
      }
    }
    return KEYBIND_TABS.some(([group]) => Object.entries(bindings[group]).some(([action, code]) =>
      validateBinding(bindings, group, action, code))) ? defaults : bindings;
  } catch {
    return defaults;
  }
}

export function saveKeybinds(bindings: Keybinds) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    // Bindings still apply for this session.
  }
}
