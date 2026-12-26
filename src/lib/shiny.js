// 闪光宝可梦与闪光卡牌概率配置（默认各 5%，可在 F12 开发者面板实时调整）
export const SHINY_KEY = 'poke_duel_shiny_v1';
export const DEFAULT_SHINY_POKEMON_RATE = 0.05;
export const DEFAULT_SHINY_CARD_RATE = 0.05;

const clampRate = (v, fallback) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
};

export function loadShinyConfig() {
  try {
    const raw = localStorage.getItem(SHINY_KEY);
    if (!raw) {
      return {
        pokemonRate: DEFAULT_SHINY_POKEMON_RATE,
        cardRate: DEFAULT_SHINY_CARD_RATE,
      };
    }
    const data = JSON.parse(raw);
    return {
      pokemonRate: clampRate(data?.pokemonRate, DEFAULT_SHINY_POKEMON_RATE),
      cardRate: clampRate(data?.cardRate, DEFAULT_SHINY_CARD_RATE),
    };
  } catch {
    return {
      pokemonRate: DEFAULT_SHINY_POKEMON_RATE,
      cardRate: DEFAULT_SHINY_CARD_RATE,
    };
  }
}

export function saveShinyConfig(patch = {}) {
  const prev = loadShinyConfig();
  const next = {
    pokemonRate: patch.pokemonRate !== undefined ? clampRate(patch.pokemonRate, prev.pokemonRate) : prev.pokemonRate,
    cardRate: patch.cardRate !== undefined ? clampRate(patch.cardRate, prev.cardRate) : prev.cardRate,
  };
  try {
    localStorage.setItem(SHINY_KEY, JSON.stringify(next));
  } catch { /* ignore */ }
  try {
    window.dispatchEvent(new CustomEvent('poke:shiny', { detail: next }));
  } catch { /* ignore */ }
  return next;
}

export function setShinyPokemonRate(rate) {
  return saveShinyConfig({ pokemonRate: rate });
}

export function setShinyCardRate(rate) {
  return saveShinyConfig({ cardRate: rate });
}

export function rollShinyPokemon(rand = Math.random) {
  const { pokemonRate } = loadShinyConfig();
  if (pokemonRate <= 0) return false;
  if (pokemonRate >= 1) return true;
  return rand() < pokemonRate;
}

export function rollShinyCard(rand = Math.random) {
  const { cardRate } = loadShinyConfig();
  if (cardRate <= 0) return false;
  if (cardRate >= 1) return true;
  return rand() < cardRate;
}
