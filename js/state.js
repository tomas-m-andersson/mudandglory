// Local storage for the save game and the settings.

const SAVE_KEY = 'mag-save';
const SET_KEY = 'mag-settings';

export const DEFAULT_SETTINGS = {
  gore: true,
  deaths: true,
  speed: 'normal',
  gh: { owner: 'tomas-m-andersson', repo: 'mudandglory', path: 'save/save.json', token: '' }
};

export function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(SET_KEY)) || {};
    return { ...DEFAULT_SETTINGS, ...s, gh: { ...DEFAULT_SETTINGS.gh, ...(s.gh || {}) } };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(s) {
  localStorage.setItem(SET_KEY, JSON.stringify(s));
}

export function loadGame() {
  try { return JSON.parse(localStorage.getItem(SAVE_KEY)); } catch { return null; }
}

export function saveGame(game) {
  game.savedAt = new Date().toISOString();
  localStorage.setItem(SAVE_KEY, JSON.stringify(game));
}

export function deleteGame() {
  localStorage.removeItem(SAVE_KEY);
}

// Dates as YYYY-MM-DD, time in 24-hour format.
export function fmtDateTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function isValidSave(g) {
  return g && typeof g === 'object' && g.club && Array.isArray(g.players) && typeof g.week === 'number';
}
