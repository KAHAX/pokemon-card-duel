import { loadCaptures, loadPack } from './collection.js';
import { defaultRank, RANKS } from './data.js';
import { loadMatches } from './util.js?v=43';

// v1 只存物种，无法唯一确定卡面。保留旧档，按背包和牌局里的实际卡面另建记录。
export const ALBUM_KEY = 'pk_ddz_album_v2';

export function legacySpecies() {
  let previous;
  try { previous = JSON.parse(localStorage.getItem('pk_ddz_album_v1')); } catch { /* 旧档不可用 */ }
  const ids = Array.isArray(previous?.lit) ? previous.lit : [];
  return new Set(ids.filter(id => ['string', 'number'].includes(typeof id) && Number.isSafeInteger(+id) && +id > 0).map(Number));
}

// 同一份枚举同时提供背包卡面和进度分母。部分宝可梦只开放 SR、UR。
export function cardVariants(cards) {
  const variants = [];
  for (const card of cards) {
    for (const rarity of card.rarities) {
      for (const rank of RANKS[rarity] || []) {
        variants.push({ card, rarity, rank, shiny: false });
        if (rarity === 3) variants.push({ card, rarity, rank, shiny: true });
      }
    }
  }
  return variants;
}

// 复用背包 owned 和缩略图键。开包与收服的同款卡、重复卡、锁定状态均只计一次。
export function variantKey(entry) {
  const id = entry?.id ?? entry?.card?.id;
  const r = entry?.r ?? entry?.rarity;
  const rank = entry?.rank;
  if (!['number', 'string'].includes(typeof id) || !Number.isSafeInteger(+id) || +id < 1) return '';
  if (!['number', 'string'].includes(typeof r) || !/^[0-3]$/.test(r)) return '';
  if (!['number', 'string'].includes(typeof rank) || !RANKS[r].includes(String(rank))) return '';
  if (entry.shiny != null && typeof entry.shiny !== 'boolean') return '';
  if (entry.shiny && +r !== 3) return '';
  return [+id, +r, rank].join(':') + (entry.shiny ? ':S' : '');
}

function parseKey(key) {
  if (typeof key !== 'string') return '';
  const [id, rarity, rank, flag] = key.split(':');
  return variantKey({ id, rarity, rank, shiny: flag === 'S' }) === key ? key : '';
}

function readAlbum() {
  let data;
  try { data = JSON.parse(localStorage.getItem(ALBUM_KEY)); } catch { /* 本地存储不可用 */ }
  const lit = new Set(Array.isArray(data?.lit) ? data.lit.filter(parseKey) : []);
  const fresh = new Set(Array.isArray(data?.fresh) ? data.fresh.filter(key => lit.has(key)) : []);
  return { lit, fresh };
}

function saveAlbum({ lit, fresh }) {
  try {
    localStorage.setItem(ALBUM_KEY, JSON.stringify({ v: 2, lit: [...lit], fresh: [...fresh] }));
    return true;
  } catch { return false; }
}

export function syncAlbum(cards = []) {
  const album = readAlbum();
  const before = album.lit.size;
  const catalogue = new Map();
  for (const card of cards) if (card?.rarities) catalogue.set(card.id, card);
  const importCard = entry => {
    const key = variantKey(entry);
    if (key) album.lit.add(key);
  };
  // 旧档仍持有的卡，按 loadCollection 实际展示的卡型补录；不改原卡或锁定状态。
  for (const entry of loadPack()) {
    const card = catalogue.get(Number(entry.id));
    const r = entry.r ?? card?.rarity;
    const rank = entry.rank ?? (card && defaultRank(card, r));
    importCard({ ...entry, r, rank });
  }
  for (const cap of loadCaptures()) {
    const rank = cap.rank ?? (catalogue.has(Number(cap.id)) ? '日' : undefined);
    importCard({ ...cap, r: 3, rank });
  }
  // 老对局的收服记录可能只有物种，失卡记录可能没写是否闪光；缺失时不能猜成普通 UR。
  for (const match of loadMatches().list) {
    for (const list of [match.captured, match.looted]) {
      if (!Array.isArray(list)) continue;
      for (const entry of list) {
        const rarity = Number(entry?.r ?? entry?.rarity);
        if (rarity === 2 || (rarity === 3 && typeof entry.shiny === 'boolean')) importCard(entry);
      }
    }
  }
  if (album.lit.size !== before) saveAlbum(album);
  return album;
}

export function unlockAlbum(entry) {
  const key = variantKey(entry);
  if (!key) return false;
  const album = readAlbum();
  if (album.lit.has(key)) return false;
  album.lit.add(key);
  album.fresh.add(key);
  return saveAlbum(album);
}

export function markAlbumSeen(keys) {
  const album = readAlbum();
  const before = album.fresh.size;
  for (const key of keys) album.fresh.delete(key);
  if (album.fresh.size !== before) saveAlbum(album);
}

// 仅影响陈列。保留每款点亮记录；从未获得过的宝可梦只借用普通 UR 日卡作灰色预览。
// 各组分别排序，以免反向排序将未获得的卡排在持有卡或历史卡之前。
export function binderDisplayTiles(tiles, onlyHeld, compare) {
  const earned = tiles.filter(t => t.lit && (!onlyHeld || t.count > 0)).sort(compare);
  if (onlyHeld) return earned;
  const seen = new Set(earned.map(t => t.card.id));
  const previews = [];
  for (const tile of tiles) {
    if (tile.rarity !== 3 || tile.rank !== '日' || tile.shiny || seen.has(tile.card.id)) continue;
    previews.push(tile);
    seen.add(tile.card.id);
  }
  return earned.concat(previews.sort(compare));
}

// 大厅可传完整卡池，背包可传展开后的卡面或键。历史失卡算收集进度，不算当前持有。
export function albumProgress(cards, album = syncAlbum(cards)) {
  const keys = new Set();
  const variants = Array.isArray(cards[0]?.rarities) ? cardVariants(cards) : cards;
  for (const card of variants) {
    const key = typeof card === 'string' ? parseKey(card) : variantKey(card);
    if (key) keys.add(key);
  }
  let count = 0;
  for (const key of album.lit) if (keys.has(key)) count++;
  return { count, total: keys.size };
}
