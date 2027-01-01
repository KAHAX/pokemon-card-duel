import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PACK_KEY, CAPTURE_KEY, appendPackCard, loadPack, loadCaptures, savePack, saveCaptures,
  countLocked, setCardLock, lootPool } from '../src/lib/collection.js';
import { lockLimit, levelInfo, loadTrainer, saveTrainer, MAX_TOTAL_XP } from '../src/lib/trainer.js';
import { loadCrystal, saveCrystal, addCrystalPoints, spendCrystalOrb } from '../src/lib/crystal.js';
import { fateStats, fateWinRate, FATE_WINDOW } from '../src/lib/strength.js';
import { entrance, shouldRedeal } from '../src/game/round-state.js';
import { loadPack as vaultPack, matchStats as vaultStats } from '../vault/src/util.js';
import { loadPack as gamePack, MATCH_KEY, loadMatches, saveMatches, addMatch, patchMatch, matchStats } from '../src/lib/util.js';

beforeEach(() => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
  };
});

test('存档按来源永久保留，旧卡无须重抽，版本戳不触发清空', () => {
  const legacy = {v:1,collection:[{id:609,r:3,rank:'日',t:1}]};
  localStorage.setItem(PACK_KEY, JSON.stringify(legacy));
  localStorage.setItem(CAPTURE_KEY, JSON.stringify([{uid:'old',id:250,rank:'月',shiny:true}]));
  const trainer = saveTrainer(10255);
  saveCrystal({orbs:2,points:9675,totalPoints:29675});
  addCrystalPoints(500);
  localStorage.setItem('cardvault.site-stamp.v1','unrelated-deployment');
  assert.equal(loadCaptures()[0].uid,'old');
  assert.deepEqual(gamePack(),vaultPack());
  assert.equal(vaultPack()[0].id,609);
  assert.deepEqual(loadTrainer(),trainer);
  assert.equal(loadCrystal().orbs,3);
  assert.equal(loadCrystal().points,175);
  spendCrystalOrb();
  assert.equal(loadCrystal().orbs,2);
  assert.equal(loadCrystal().totalPoints,30175);
  for (const f of ['src/lib/util.js','vault/src/util.js','src/game/game.js','vault/src/main.js']) {
    assert.doesNotMatch(readFileSync(new URL('../'+f,import.meta.url),'utf8'),/syncSiteStamp|clearCollection\(/);
  }
});

test('称号边界和传说大师的保护额度', () => {
  assert.deepEqual([1,9,10,24,25,44,45,64,65,84,85,99,100].map(lockLimit),[1,1,2,2,3,3,4,4,5,5,5,5,6]);
  assert.equal(lockLimit(levelInfo(MAX_TOTAL_XP).level),6);
  assert.equal(lockLimit(loadTrainer().level),1);
});

test('同名同编号、同时间的旧卡逐张保护，败局按原下标移除未锁副本', () => {
  const card = {id:609,r:3,rank:'日',t:777,shiny:true};
  savePack([{...card},{...card},{id:25,r:0},{id:25,r:1}]);
  const [one,two] = vaultPack();
  assert.notEqual(one.uid,two.uid);
  assert.equal(setCardLock(two,true,1),'ok');
  assert.equal(setCardLock(one,true,1),'full');
  assert.deepEqual(lootPool(gamePack(),[]).map(e=>e.index),[0]);
  savePack(gamePack().slice(1));
  assert.equal(vaultPack()[0].uid,two.uid);
  assert.equal(vaultPack()[0].locked,true);
  assert.equal(lootPool(loadPack(),[]).length,0);
  assert.equal(setCardLock(one,true,3),'stale');
  assert.equal(setCardLock(two,false,1),'ok');
  assert.equal(lootPool(loadPack(),[])[0].shiny,true);
});

test('收服与开包共用额度，进度下降、追加新卡不会覆盖锁定状态', () => {
  for (let i=0; i<6; i++) assert.ok(appendPackCard({id:25,r:2,rank:'K',t:i}));
  saveCaptures([{uid:'a',id:250,shiny:true},{uid:'b',id:250}]);
  const caps = loadCaptures().map(e=>({...e,captured:true}));
  assert.equal(setCardLock(caps[1],true,6),'ok');
  for (const e of loadPack().slice(0,5)) assert.equal(setCardLock(e,true,6),'ok');
  assert.equal(setCardLock(caps[0],true,6),'full');
  assert.equal(setCardLock(caps[0],true,1),'full');
  assert.equal(countLocked(gamePack())+countLocked(loadCaptures()),6);
  assert.deepEqual(lootPool(gamePack(),loadCaptures()).map(e=>[e.src,e.index]),[['pack',5],['capture',0]]);
  assert.equal(setCardLock(caps[1],false,1),'ok');
  appendPackCard({id:6,r:0,t:101});
  assert.equal(countLocked(gamePack()),5);
  assert.equal(vaultPack().length,7);
});

test('存储失败和跨标签页过时操作不会误报成功', () => {
  savePack([{id:609,r:3}]);
  const e=loadPack()[0], stale=loadPack()[0];
  assert.equal(setCardLock(e,true,1),'ok');
  assert.equal(setCardLock(stale,true,1),'stale');
  localStorage.setItem=()=>{throw Error('quota');};
  assert.equal(setCardLock(e,false,1),'storage');
  assert.equal(e.locked,true);
  assert.equal(loadPack()[0].locked,true);
});

test('随缘与休闲模式下五星强敌跟随横幅切换音乐，保留神兽曲', () => {
  const boss = {id:609,strength:{stars:5}}, normal = {id:25,strength:{stars:3}}, divine={id:250};
  assert.equal(entrance([boss,normal],null,'fate').track,'duel-serious');
  assert.equal(entrance([{id:6}],new Map([[6,5]]),'casual').track,'duel-serious');
  assert.equal(entrance([normal],null,'fate').track,'duel-casual');
  assert.equal(entrance([normal],null,'god').track,'duel-serious');
  const special = entrance([boss,divine],null,'fate');
  assert.deepEqual(special.bosses,[divine]);
  assert.equal(special.track,'duel-boss');
});

test('返回牌桌只重开已结束的对局，保留叫牌、进行中的手牌和未完成的收服', () => {
  for (const phase of ['dealing','bidding','playing']) assert.equal(shouldRedeal({state:{phase,winner:null}}),false);
  for (const state of [{winner:0},{winner:2},{humanWon:false},{phase:'settle'},{phase:'captured'},{capturedList:[{id:609}]}]) {
    assert.equal(shouldRedeal({state}),true);
    assert.equal(shouldRedeal({state,captureBusy:true}),false);
    assert.equal(shouldRedeal({state,pendingCapture:{}}),false);
  }
});

test('随缘前 3 局随机，第 4 至 10 局看累计，第 11 局起只看最近 10 局', () => {
  assert.equal(FATE_WINDOW, 10);
  const outcomes = [false, true, false, true, true, false, true, false, true, true, true, false];
  const rates = [null, null, null, 1/3, 2/4, 3/5, 3/6, 4/7, 4/8, 5/9, 6/10, 7/10, 6/10];
  for (let i = 0; i < rates.length; ++i) {
    const results = fateStats(loadMatches());
    assert.equal(results.total, Math.min(i, 10));
    assert.equal(fateWinRate(results), rates[i], '第 ' + (i + 1) + ' 局匹配');
    if (i < outcomes.length) addMatch({uid: i, mode: i % 2 ? 'casual' : 'fate', win: outcomes[i]});
  }
  assert.deepEqual(matchStats(), { wins: 7, losses: 5, total: 12 });
  patchMatch(0, {win:true});
  assert.equal(fateWinRate(fateStats(loadMatches())), .6);
  patchMatch(11, {win:true});
  assert.equal(fateWinRate(fateStats(loadMatches())), .7);
});

test('近十局跳过未知胜负，跨过列表上限后不混入更早的归档结果', () => {
  const list = [{}, {win:'true'}, {win:1}, {win:null},
    ...Array.from({length:56}, (_, i) => ({win:i<7}))];
  const data = saveMatches({count:106, list, archivedWins:2, archivedLosses:44});
  assert.deepEqual(matchStats(data), { wins:9, losses:93, total:102 });
  assert.deepEqual(fateStats(data), { wins:7, losses:3, total:10 });
  assert.equal(fateWinRate(fateStats(loadMatches())), .7);
  assert.equal(fateWinRate(fateStats({count:200, list:[{}, {win:true}, {win:false}]})), null);
});

test('胜率只统计旧存档里明确的胜负，随缘模式与战绩都跳过未知对局', () => {
  assert.deepEqual(matchStats(), { wins: 0, losses: 0, total: 0 });
  const old = { v: 1, count: 105, list: [
    { win: true }, { win: false }, { win: false }, {}, { win: 0 }, { win: 'false' }, { win: null },
  ] };
  localStorage.setItem(MATCH_KEY, JSON.stringify(old));
  assert.deepEqual(matchStats(), { wins: 1, losses: 2, total: 3 });
  assert.equal(fateWinRate(fateStats(loadMatches())), 1/3);
  assert.equal(localStorage.getItem(MATCH_KEY), JSON.stringify(old));
  const updated = addMatch({ uid: 'now', win: true });
  assert.equal(updated.count, 106);
  assert.deepEqual(matchStats(updated), { wins: 2, losses: 2, total: 4 });
  assert.deepEqual(vaultStats(), matchStats(updated));
});

test('跨过 60 局后胜负继续累积，列表补写、反复存取及更正不会重复计算', () => {
  const list = Array.from({length:60}, (_,i) => ({uid:i, win:i % 3 === 0}));
  localStorage.setItem(MATCH_KEY, JSON.stringify({ v:1, count:100, list }));
  for (let i = 0; i < 70; i++) addMatch({uid:'new' + i, win:i % 2 === 0});
  const data = loadMatches();
  assert.equal(data.count, 170);
  assert.equal(data.list.length, 60);
  assert.equal(data.list[0].uid, 'new69');
  assert.deepEqual(matchStats(data), {wins:55, losses:75, total:130});
  assert.equal(fateWinRate(fateStats(data)), .5);
  assert.equal(patchMatch('new69', {captured:[{id:1}]}), true);
  assert.equal(patchMatch(1, {win:false}), false);
  saveMatches(loadMatches());
  assert.deepEqual(vaultStats(), {wins:55, losses:75, total:130});
  patchMatch('new69', {win:true});
  assert.deepEqual(matchStats(), {wins:56, losses:74, total:130});
});

test('损坏的统计不会覆盖仍可确认的对局，非法存档可重新开始', () => {
  for (const archivedWins of [-1, '3', 1.5, 9]) {
    const data = {count:9, list:[{win:false}], archivedWins, archivedLosses:1};
    assert.deepEqual(matchStats(data), {wins:0, losses:1, total:1});
  }
  localStorage.setItem(MATCH_KEY, '{');
  assert.deepEqual(matchStats(), {wins:0, losses:0, total:0});
  addMatch({win:true});
  assert.deepEqual(matchStats(), {wins:1, losses:0, total:1});
});
