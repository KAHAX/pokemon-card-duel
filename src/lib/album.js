import { loadCaptures, loadPack } from './collection.js';
import { loadMatches } from './util.js?v=43';

// 一只宝可梦只有一格，稀有度、闪光、重复张数及锁卡状态均不影响永久记录。
export const ALBUM_KEY = 'pk_ddz_album_v1';

function validId(id) {
  return (typeof id === 'number' || typeof id === 'string') && Number.isSafeInteger(+id) && +id > 0;
}

function readAlbum() {
  let data;
  try { data = JSON.parse(localStorage.getItem(ALBUM_KEY)); } catch { /* 空白或损坏的存档 */ }
  const ids = list => new Set(Array.isArray(list) ? list.filter(validId).map(Number) : []);
  const lit = ids(data?.lit);
  const fresh = ids(data?.fresh);
  for (const id of fresh) if (!lit.has(id)) fresh.delete(id);
  return { lit, fresh };
}

function saveAlbum({ lit, fresh }) {
  try {
    localStorage.setItem(ALBUM_KEY, JSON.stringify({ v: 1, lit: [...lit], fresh: [...fresh] }));
    return true;
  } catch { return false; }
}

// 旧存档除了当前背包，还可以从历史里补回已经输掉的卡。不能将只遇到过的对手计入。
export function syncAlbum() {
  const album = readAlbum();
  const before = album.lit.size;
  const importCards = cards => {
    if (Array.isArray(cards)) {
      for (const card of cards) if (validId(card?.id)) album.lit.add(+card.id);
    }
  };
  importCards(loadPack());
  importCards(loadCaptures());
  for (const match of loadMatches().list) {
    importCards(match.captured);
    importCards(match.looted);
  }
  if (album.lit.size !== before) saveAlbum(album);
  return album;
}

export function unlockAlbum(id) {
  if (!validId(id)) return false;
  const album = readAlbum();
  if (album.lit.has(+id)) return false;
  album.lit.add(+id);
  album.fresh.add(+id);
  return saveAlbum(album);
}

// 展示完才清除本次实际看到的提示。期间在其他标签页新获得的卡保留提示。
export function markAlbumSeen(ids) {
  const album = readAlbum();
  const before = album.fresh.size;
  for (const id of ids) album.fresh.delete(+id);
  if (album.fresh.size !== before) saveAlbum(album);
}

export function albumProgress(cards, album = syncAlbum()) {
  const ids = new Set(cards.map(c => c?.id ?? c?.num ?? c).filter(validId).map(Number));
  let count = 0;
  for (const id of ids) if (album.lit.has(id)) count++;
  return { count, total: ids.size };
}
