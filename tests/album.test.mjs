import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { saveCaptures, savePack } from '../src/lib/collection.js';
import { saveMatches } from '../src/lib/util.js';
import { ALBUM_KEY, syncAlbum, unlockAlbum, markAlbumSeen, albumProgress } from '../src/lib/album.js';

beforeEach(() => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
  };
});

test('首次点亮按物种计数，同种异卡、重抽和重复收服不重复播报', () => {
  assert.deepEqual(albumProgress([{id:1}, {id:250}]), {count:0, total:2});
  savePack([{id:1, r:0}]);
  assert.equal(unlockAlbum(1), true);
  assert.equal(unlockAlbum('1'), false);
  assert.equal(unlockAlbum(250), true);
  assert.deepEqual([...syncAlbum().fresh], [1, 250]);
  markAlbumSeen(['1']);
  assert.deepEqual([...syncAlbum().fresh], [250]);
  saveCaptures([{id:1, r:3, shiny:true}]);
  assert.deepEqual(albumProgress([{id:1}, {num:250}, {id:'1'}]), {count:2, total:2});
  assert.equal(unlockAlbum(1), false);
});

test('旧版开包、收服与历史输牌补录，不点亮仅对战过的宝可梦，不补播首次动画', () => {
  savePack([{id:1, r:0}, {id:'1', r:3}]);
  saveCaptures([{id:6}]);
  saveMatches({count:2, list:[{captured:[{id:4}], opponents:[{id:37}]}, {looted:[{id:25}]}]});
  assert.deepEqual(syncAlbum(), {lit:new Set([1,6,4,25]), fresh:new Set()});
  savePack([]);
  saveCaptures([]);
  saveMatches({count:0, list:[]});
  assert.deepEqual(albumProgress([1,4,6,25,37]), {count:4,total:5});
  assert.equal(unlockAlbum(25), false);
});

test('不在当前卡池的历史数据保留但不影响进度，损坏或无效的条目被忽略', () => {
  localStorage.setItem(ALBUM_KEY, '{');
  savePack([{id:25}, {id:999}]);
  assert.deepEqual(albumProgress([25, 6]), {count:1,total:2});
  for (const id of [0, -1, undefined, null, [], true, 'ABC', 2.3]) assert.equal(unlockAlbum(id), false);
  assert.deepEqual([...syncAlbum().lit], [25, 999]);
  localStorage.setItem(ALBUM_KEY, JSON.stringify({lit:[null,'6'], fresh:[12,'6']}));
  assert.deepEqual(syncAlbum(), {lit:new Set([6,25,999]),fresh:new Set([6])});
});
