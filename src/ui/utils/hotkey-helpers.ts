export type HotkeyRecordOutcome =
  | { status: 'cancel' }
  | { status: 'clear' }
  | { status: 'pending'; preview: string }
  | { status: 'invalid'; preview: string; reason: string }
  | { status: 'recorded'; hotkey: string };

export interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
}

const MODIFIER_ONLY_KEYS = new Set([
  'Control',
  'Shift',
  'Alt',
  'AltGraph',
  'Meta',
  'OS',
  'Super',
  'Hyper',
]);

const CODE_TO_TOKEN: Record<string, string> = {
  Space: 'Space',
  Tab: 'Tab',
  Enter: 'Enter',
  NumpadEnter: 'Enter',
  Backquote: 'Backquote',
  Minus: 'Minus',
  Equal: 'Equal',
  BracketLeft: 'BracketLeft',
  BracketRight: 'BracketRight',
  Backslash: 'Backslash',
  Semicolon: 'Semicolon',
  Quote: 'Quote',
  Comma: 'Comma',
  Period: 'Period',
  Slash: 'Slash',
  Insert: 'Insert',
  Delete: 'Delete',
  Backspace: 'Backspace',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
};

const KEY_ALIAS_TO_TOKEN: Record<string, string> = {
  ' ': 'Space',
  SPACE: 'Space',
  SPACEBAR: 'Space',
  TAB: 'Tab',
  ENTER: 'Enter',
  RETURN: 'Enter',
  '`': 'Backquote',
  '~': 'Backquote',
  BACKQUOTE: 'Backquote',
  TILDE: 'Backquote',
  '-': 'Minus',
  _: 'Minus',
  MINUS: 'Minus',
  '=': 'Equal',
  '+': 'Equal',
  EQUAL: 'Equal',
  '[': 'BracketLeft',
  '{': 'BracketLeft',
  BRACKETLEFT: 'BracketLeft',
  ']': 'BracketRight',
  '}': 'BracketRight',
  BRACKETRIGHT: 'BracketRight',
  '\\': 'Backslash',
  '|': 'Backslash',
  BACKSLASH: 'Backslash',
  ';': 'Semicolon',
  ':': 'Semicolon',
  SEMICOLON: 'Semicolon',
  "'": 'Quote',
  '"': 'Quote',
  QUOTE: 'Quote',
  ',': 'Comma',
  '<': 'Comma',
  COMMA: 'Comma',
  '.': 'Period',
  '>': 'Period',
  PERIOD: 'Period',
  '/': 'Slash',
  '?': 'Slash',
  SLASH: 'Slash',
  INSERT: 'Insert',
  INS: 'Insert',
  DELETE: 'Delete',
  DEL: 'Delete',
  BACKSPACE: 'Backspace',
  HOME: 'Home',
  END: 'End',
  PAGEUP: 'PageUp',
  PGUP: 'PageUp',
  PAGEDOWN: 'PageDown',
  PGDN: 'PageDown',
  ARROWUP: 'Up',
  UP: 'Up',
  ARROWDOWN: 'Down',
  DOWN: 'Down',
  ARROWLEFT: 'Left',
  LEFT: 'Left',
  ARROWRIGHT: 'Right',
  RIGHT: 'Right',
};

function isFunctionKeyToken(token: string): boolean {
  if (!token.startsWith('F')) return false;
  const num = Number(token.slice(1));
  return Number.isInteger(num) && num >= 1 && num <= 24;
}

/**
 * Extracts a canonical main key token from a DOM KeyboardEvent.
 * Prefers physical `code` for letters/digits/punctuation so macOS Option dead-keys
 * (e.g. Option+B -> "∫") and Shift+Digit symbols (Shift+1 -> "!") normalize cleanly.
 */
export function extractMainHotkeyToken(code?: string, key?: string): string | null {
  const cleanCode = (code ?? '').trim();
  if (cleanCode) {
    if (/^Key[A-Z]$/.test(cleanCode)) {
      return cleanCode.slice(3);
    }
    if (/^Digit[0-9]$/.test(cleanCode)) {
      return cleanCode.slice(5);
    }
    if (/^Numpad[0-9]$/.test(cleanCode)) {
      return cleanCode.slice(6);
    }
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(cleanCode)) {
      return cleanCode;
    }
    if (cleanCode in CODE_TO_TOKEN) {
      return CODE_TO_TOKEN[cleanCode]!;
    }
  }

  const rawKey = key ?? '';
  if (!rawKey || MODIFIER_ONLY_KEYS.has(rawKey)) return null;
  if (rawKey === ' ') return 'Space';

  const trimmed = rawKey.trim();
  if (trimmed.length === 1) {
    const upper = trimmed.toUpperCase();
    if ((upper >= 'A' && upper <= 'Z') || (upper >= '0' && upper <= '9')) {
      return upper;
    }
    if (upper in KEY_ALIAS_TO_TOKEN) {
      return KEY_ALIAS_TO_TOKEN[upper]!;
    }
  }

  const upperKey = trimmed.toUpperCase();
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(upperKey)) {
    return upperKey;
  }
  return KEY_ALIAS_TO_TOKEN[upperKey] ?? null;
}

function collectModifiers(ev: KeyEventLike): string[] {
  const mods: string[] = [];
  if (ev.ctrlKey) mods.push('Ctrl');
  if (ev.altKey) mods.push('Alt');
  if (ev.shiftKey) mods.push('Shift');
  if (ev.metaKey) mods.push('Meta');
  return mods;
}

/**
 * Normalizes a hotkey spec string (e.g. "cmd + shift + b" -> "Shift+Meta+B").
 * Returns null if missing required modifiers or main key.
 */
export function normalizeHotkeySpec(spec: string): string | null {
  const parts = spec
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;
  let mainKey: string | null = null;

  for (const part of parts) {
    const upper = part.toUpperCase();
    if (upper === 'CTRL' || upper === 'CONTROL') {
      ctrl = true;
    } else if (upper === 'ALT' || upper === 'OPTION' || upper === 'OPT') {
      alt = true;
    } else if (upper === 'SHIFT') {
      shift = true;
    } else if (
      upper === 'META' ||
      upper === 'WIN' ||
      upper === 'WINDOWS' ||
      upper === 'CMD' ||
      upper === 'COMMAND' ||
      upper === 'SUPER'
    ) {
      meta = true;
    } else {
      const token = extractMainHotkeyToken(undefined, part);
      if (!token || mainKey !== null) return null;
      mainKey = token;
    }
  }

  if (!mainKey) return null;
  const hasPrimaryMod = ctrl || alt || meta;
  if (!hasPrimaryMod && !(shift && isFunctionKeyToken(mainKey))) {
    return null;
  }

  const ordered: string[] = [];
  if (ctrl) ordered.push('Ctrl');
  if (alt) ordered.push('Alt');
  if (shift) ordered.push('Shift');
  if (meta) ordered.push('Meta');
  ordered.push(mainKey);
  return ordered.join('+');
}

/**
 * Evaluates a keydown event during interactive global hotkey recording.
 */
export function recordHotkeyFromKeyEvent(ev: KeyEventLike): HotkeyRecordOutcome {
  const mods = collectModifiers(ev);
  const noMods = mods.length === 0;

  if (noMods && ev.key === 'Escape') {
    return { status: 'cancel' };
  }

  if (noMods && (ev.key === 'Backspace' || ev.key === 'Delete')) {
    return { status: 'clear' };
  }

  if (
    MODIFIER_ONLY_KEYS.has(ev.key) ||
    /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/.test(ev.code ?? '')
  ) {
    return {
      status: 'pending',
      preview: mods.length > 0 ? `${mods.join('+')}+…` : '请按下组合键…',
    };
  }

  const mainToken = extractMainHotkeyToken(ev.code, ev.key);
  if (!mainToken) {
    return {
      status: 'invalid',
      preview: mods.length > 0 ? `${mods.join('+')}+?` : '不支持该按键',
      reason: '不支持该按键，请换用字母、数字、F1-F24 或常用符号键',
    };
  }

  const hasPrimaryMod = Boolean(ev.ctrlKey || ev.altKey || ev.metaKey);
  if (!hasPrimaryMod && !(ev.shiftKey && isFunctionKeyToken(mainToken))) {
    return {
      status: 'invalid',
      preview: [...mods, mainToken].join('+'),
      reason: '需包含 Ctrl / Alt / Win(⌘) 修饰键，避免影响日常打字',
    };
  }

  return {
    status: 'recorded',
    hotkey: [...mods, mainToken].join('+'),
  };
}
