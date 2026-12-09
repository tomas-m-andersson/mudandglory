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

// ---------- save slots ----------
// Every save lives under its own key. An index keeps a short summary of each, and which one is in play.

const INDEX_KEY = 'mag-saves';
const slotKey = id => `mag-save-${id}`;

function readIndex() {
  let idx = null;
  try { idx = JSON.parse(localStorage.getItem(INDEX_KEY)); } catch { idx = null; }
  if (!idx || !Array.isArray(idx.slots)) {
    idx = { active: null, next: 1, slots: [] };
    // Saves from before slots: the old single save becomes slot 1.
    const old = localStorage.getItem(SAVE_KEY);
    if (old) {
      try {
        const g = JSON.parse(old);
        g.slotId = 's1';
        localStorage.setItem(slotKey('s1'), JSON.stringify(g));
        idx.slots.push(summary(g));
        idx.active = 's1';
        idx.next = 2;
        localStorage.removeItem(SAVE_KEY);
      } catch { /* a broken old save is left where it is */ }
    }
    localStorage.setItem(INDEX_KEY, JSON.stringify(idx));
  }
  return idx;
}

const writeIndex = idx => localStorage.setItem(INDEX_KEY, JSON.stringify(idx));

function summary(g) {
  return {
    id: g.slotId, club: g.club?.name || '?', manager: g.manager || '', season: g.season, date: g.date,
    league: g.league?.name || '', gold: g.gold, savedAt: g.savedAt || g.createdAt || null, createdAt: g.createdAt || null
  };
}

// All saves, most recently played first.
export function listSaves() {
  return [...readIndex().slots].sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
}

export const activeSaveId = () => readIndex().active;

export function newSlotId() {
  const idx = readIndex();
  const id = `s${idx.next++}`;
  writeIndex(idx);
  return id;
}

export function loadSave(id) {
  try {
    const g = JSON.parse(localStorage.getItem(slotKey(id)));
    if (g) g.slotId = id;
    return g;
  } catch { return null; }
}

export function setActiveSave(id) {
  const idx = readIndex();
  idx.active = id;
  writeIndex(idx);
}

export function loadGame() {
  const id = readIndex().active;
  return id ? loadSave(id) : null;
}

// Returns false when the browser storage is full.
// keepTime: store it without marking it as changed (used after syncing with GitHub).
export function saveGame(game, keepTime = false) {
  if (!game.slotId) game.slotId = newSlotId();
  if (!keepTime || !game.savedAt) game.savedAt = new Date().toISOString();
  try {
    localStorage.setItem(slotKey(game.slotId), JSON.stringify(game));
  } catch {
    return false;
  }
  const idx = readIndex();
  const i = idx.slots.findIndex(x => x.id === game.slotId);
  if (i >= 0) idx.slots[i] = summary(game); else idx.slots.push(summary(game));
  idx.active = game.slotId;
  writeIndex(idx);
  return true;
}

export function deleteSave(id) {
  localStorage.removeItem(slotKey(id));
  const idx = readIndex();
  idx.slots = idx.slots.filter(x => x.id !== id);
  if (idx.active === id) idx.active = null;
  writeIndex(idx);
}

export const deleteGame = game => { if (game?.slotId) deleteSave(game.slotId); };

// How much of the browser storage the saves use, in KB.
export function storageUsedKB() {
  let n = 0;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k.startsWith('mag-')) n += (localStorage.getItem(k) || '').length;
  }
  return Math.round(n / 1024);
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
