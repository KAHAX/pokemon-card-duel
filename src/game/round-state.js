import { isDivine } from '../lib/strength.js';

// 登场横幅与音乐使用相同的星级、神兽判定和优先级。
export function entrance(opponents, stars, mode) {
  const divines = opponents.filter(m => m && isDivine(m));
  const divine = divines.length > 0;
  const bosses = divine ? divines : opponents.filter(m => m && (m.strength?.stars ?? stars?.get(m.id) ?? 0) >= 5);
  const serious = bosses.length > 0 || mode === 'serious' || mode === 'god';
  return { bosses, divine, track: divine ? 'duel-boss' : serious ? 'duel-serious' : 'duel-casual' };
}

export function shouldRedeal(game) {
  const s = game.state;
  if (!s || game.captureBusy || game.pendingCapture) return false;
  return s.winner != null || s.humanWon === false || s.phase === 'settle' ||
    !!s.capturedList?.length || s.phase === 'captured';
}
