// 卡包与收服记录沿用原存档格式。网站版本、缓存版本和玩家进度彼此独立。
export const CAPTURE_KEY = 'pk_ddz_captures_v1';
export const PACK_KEY = 'cardvault.pack.v1';

function readCopies(key) {
  try {
    const data = JSON.parse(localStorage.getItem(key) || 'null');
    const list = key === PACK_KEY ? data?.collection : data;
    if (!Array.isArray(list)) return [];
    const copies = list.filter(e => e && Number.isFinite(Number(e.id)));
    // 老卡没有 uid。只在内存中补全，下一次修改这组记录时随原数据一起保存。
    const seen = new Set();
    for (let i = 0; i < copies.length; i++) {
      const e = copies[i];
      if (!e.uid || seen.has(e.uid)) {
        let uid = 'v1:' + (e.t || 0) + ':' + e.id + ':' + i;
        while (seen.has(uid)) uid += '+';
        e.uid = uid;
      }
      seen.add(e.uid);
    }
    return copies;
  } catch { return []; }
}

function writeCopies(key, entries) {
  try {
    localStorage.setItem(key, JSON.stringify(key === PACK_KEY ? { v: 1, collection: entries } : entries));
    return true;
  } catch { return false; }
}

export const loadPack = () => readCopies(PACK_KEY);
export const loadCaptures = () => readCopies(CAPTURE_KEY);
export const savePack = entries => writeCopies(PACK_KEY, entries);
export const saveCaptures = entries => writeCopies(CAPTURE_KEY, entries);

export function appendPackCard(entry) {
  const pack = loadPack();
  entry.uid = 'pack:' + (globalThis.crypto?.randomUUID?.() || (entry.t + ':' + Math.random().toString(36).slice(2)));
  pack.push(entry);
  return savePack(pack);
}

export function countLocked(entries) {
  return entries.reduce((n, e) => n + (e.locked === true ? 1 : 0), 0);
}

// 总是重读两种来源。按单张卡的 uid 写回，不把陈旧的整本背包覆盖到新存档上。
export function setCardLock(entry, locked, limit) {
  const pack = loadPack(), caps = loadCaptures();
  const list = entry.captured ? caps : pack;
  const copy = list.find(e => e.uid === entry.uid && Number(e.id) === Number(entry.id));
  if (!copy || (copy.locked === true) !== (entry.locked === true)) return 'stale';
  if (locked && !copy.locked && countLocked(pack) + countLocked(caps) >= limit) return 'full';
  if (locked) copy.locked = true;
  else delete copy.locked;
  if (!writeCopies(entry.captured ? CAPTURE_KEY : PACK_KEY, list)) return 'storage';
  entry.locked = !!locked;
  return 'ok';
}

// index 必须始终指向原始记录，不能用过滤掉锁卡之后的下标删除。
export function lootPool(pack, caps) {
  const pool = [];
  const collect = (src, e, index, rarity) => {
    if (!e || e.locked === true || (rarity !== 2 && rarity !== 3) || !Number.isFinite(Number(e.id))) return;
    pool.push({ src, index, id: Number(e.id), rarity, rank: e.rank ?? null, shiny: !!e.shiny });
  };
  pack.forEach((e, index) => collect('pack', e, index, Number(e?.r)));
  caps.forEach((e, index) => collect('capture', e, index, 3));
  return pool;
}
