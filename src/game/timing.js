export const TURN_SECONDS = Object.freeze([15, 30, 60, 0]);
const STORAGE_KEY = 'pk_ddz_turn_seconds.v1';
const DEFAULT_SECONDS = 30;
let unsavedSeconds;

function normalize(value) {
  // 只有显式的 0 表示不限时，空值和损坏的存档回到默认档。
  const n = typeof value === 'string' && /^(0|[1-9]\d{0,2})$/.test(value) ? Number(value) : value;
  return Number.isInteger(n) && n >= 0 && n <= 300 ? n : DEFAULT_SECONDS;
}

export function loadTurnSeconds() {
  if (unsavedSeconds !== undefined) return unsavedSeconds;
  try {
    return normalize(localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_SECONDS;
  }
}

export function saveTurnSeconds(value) {
  const seconds = normalize(value);
  try {
    localStorage.setItem(STORAGE_KEY, String(seconds));
    unsavedSeconds = undefined;
  } catch {
    // 禁用存储或已满时，本次打开仍保留玩家的选择。
    unsavedSeconds = seconds;
  }
  return seconds;
}

export function createTurnTimer(kind, token, seconds = loadTurnSeconds()) {
  if (seconds === 0) return null;
  return { kind, token, total: seconds, left: seconds, lastSec: seconds };
}
