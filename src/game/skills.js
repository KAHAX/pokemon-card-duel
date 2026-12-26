// 50 只宝可梦专属技能库（炸弹 / 王炸 / 小王 / 大王触发）
// 每只宝可梦拥有标志性招式名、英文副标、专属 3D 特效原语（kind）、高阶双色 HDR 调色板与元素音效类别。
// kind 原语：
//   bolt    - 高压闪电链 + 落雷等离子电弧（十万伏特 / 伏特攻击）
//   flame   - 螺旋炽焰流 + 烈火冲击柱 + 火星迸射（爆烈燃焰 / 闪焰冲锋）
//   sacred  - 虹彩 / 青白神圣天炎柱 + 星芒十字爆发（神圣之火 / 青焰 / V热焰）
//   hydro   - 高压螺旋水炮 / 飞水手里剑 / 气旋漩涡 + 液面波纹与水珠
//   splash  - 鲤鱼王专属史诗级水溅跃（巨浪冲天 + 虹彩水花）
//   leaf    - 翠绿风暴叶刃漩涡 + 光合星尘（飞叶风暴 / 魔法叶）
//   ice     - 极寒冰晶棱柱 + 寒霜星爆（绝对零度）
//   shadow  - 暗紫虚空能量球 / 次元裂隙斩击 + 幽冥鬼火（暗影球 / 暗影潜袭 / 炼狱魂炎）
//   psychic - 虹彩超能星环 + 宇宙星尘冲击波（创世超新星 / 晨光念力）
//   fairy   - 粉蓝流光月轮 + 魅惑星屑缎带（月亮之力 / 仙子之风 / 魅惑之声）
//   aura    - 苍蓝波导能量球 + 震荡冲击环（波导弹 / 爆裂拳）
//   steel   - 银蓝流星连闪斩击 + 金属火花（彗星拳 / 子弹拳 / 加农光炮）
//   dragon  - 龙焰陨石群斜向坠落 + 炽烈冲击波（流星群 / 龙神俯冲 / 逆鳞龙星）
//   rock    - 岩金裂地冲击波 + 碎晶迸发（尖石攻击 / 终极冲击）

const SKILLS = {
  1:   { name: '飞叶风暴',   en: 'LEAF STORM',        kind: 'leaf',    c1: '#48ee7a', c2: '#d8ff72', sfx: 'skillLeaf' },
  4:   { name: '喷射火焰',   en: 'FLAMETHROWER',      kind: 'flame',   c1: '#ff6e24', c2: '#ffd858', sfx: 'skillFlame' },
  6:   { name: '爆烈燃焰',   en: 'BLAST BURN',        kind: 'flame',   c1: '#ff3c14', c2: '#ffd44a', sfx: 'skillFlame' },
  7:   { name: '水之波动',   en: 'WATER PULSE',       kind: 'hydro',   c1: '#38b8ff', c2: '#baf4ff', sfx: 'skillHydro' },
  9:   { name: '加农水炮',   en: 'HYDRO CANNON',      kind: 'hydro',   c1: '#1884ff', c2: '#9cecff', sfx: 'skillHydro' },
  25:  { name: '十万伏特',   en: 'THUNDERBOLT',       kind: 'bolt',    c1: '#ffe036', c2: '#fff9be', sfx: 'skillBolt' },
  26:  { name: '伏特攻击',   en: 'VOLT TACKLE',       kind: 'bolt',    c1: '#ffba1e', c2: '#fff29c', sfx: 'skillBolt' },
  39:  { name: '魅惑之声',   en: 'DISARMING VOICE',   kind: 'fairy',   c1: '#ff80ca', c2: '#ffe4f6', sfx: 'skillPsychic' },
  59:  { name: '神速闪焰',   en: 'FLARE BLITZ',       kind: 'flame',   c1: '#ff5e1c', c2: '#ffe072', sfx: 'skillFlame' },
  68:  { name: '爆裂拳',     en: 'DYNAMIC PUNCH',     kind: 'aura',    c1: '#ff7a32', c2: '#ffe2a2', sfx: 'skillImpact' },
  94:  { name: '暗影球',     en: 'SHADOW BALL',       kind: 'shadow',  c1: '#9846ff', c2: '#e4a4ff', sfx: 'skillShadow' },
  129: { name: '终极水溅跃', en: 'SUPREME SPLASH',    kind: 'splash',  c1: '#36c8ff', c2: '#ffeb78', sfx: 'skillHydro' },
  131: { name: '绝对零度',   en: 'SHEER COLD',        kind: 'ice',     c1: '#68e8ff', c2: '#eafcff', sfx: 'skillIce' },
  143: { name: '终极冲击',   en: 'GIGA IMPACT',       kind: 'rock',    c1: '#ffba52', c2: '#fff2cc', sfx: 'skillImpact' },
  149: { name: '流星群',     en: 'DRACO METEOR',      kind: 'dragon',  c1: '#ff8a36', c2: '#98e2ff', sfx: 'skillFlame' },
  151: { name: '精神强念',   en: 'PSYCHIC',           kind: 'mewPsychic',  c1: '#ff6ce0', c2: '#88f0ff', sfx: 'skillPsychic' },
  152: { name: '魔法叶',     en: 'MAGICAL LEAF',      kind: 'leaf',    c1: '#68ea64', c2: '#e8ff86', sfx: 'skillLeaf' },
  155: { name: '炼狱喷烟',   en: 'LAVA PLUME',        kind: 'flame',   c1: '#ff5820', c2: '#ffd256', sfx: 'skillFlame' },
  158: { name: '水流喷射',   en: 'AQUA JET',          kind: 'hydro',   c1: '#26b6ff', c2: '#c4f6ff', sfx: 'skillHydro' },
  196: { name: '精神强念',   en: 'PSYCHIC',           kind: 'psychic', c1: '#df74ff', c2: '#ffe69a', sfx: 'skillPsychic' },
  197: { name: '恶之波动',   en: 'DARK PULSE',        kind: 'shadow',  c1: '#5a66ff', c2: '#ffda62', sfx: 'skillShadow' },
  212: { name: '子弹拳',     en: 'BULLET PUNCH',      kind: 'steel',   c1: '#ff4658', c2: '#e6f0ff', sfx: 'skillImpact' },
  248: { name: '尖石攻击',   en: 'STONE EDGE',        kind: 'rock',    c1: '#d8a454', c2: '#ffe6ae', sfx: 'skillImpact' },
  249: { name: '空气斩',     en: 'AIR SLASH',         kind: 'airSlash',    c1: '#6ce2ff', c2: '#f4fbff', sfx: 'skillHydro' },
  250: { name: '神鸟猛击',   en: 'SKY ATTACK',        kind: 'skyAttack',   c1: '#ff6a1e', c2: '#fff080', sfx: 'skillFlame' },
  252: { name: '叶刃斩',     en: 'LEAF BLADE',        kind: 'leaf',    c1: '#46e668', c2: '#d6ff7a', sfx: 'skillLeaf' },
  257: { name: '闪焰踢击',   en: 'BLAZE KICK',        kind: 'flame',   c1: '#ff421c', c2: '#ffde66', sfx: 'skillFlame' },
  258: { name: '水流尾',     en: 'AQUA TAIL',         kind: 'hydro',   c1: '#3ec2ff', c2: '#c8f6ff', sfx: 'skillHydro' },
  260: { name: '浊流震击',   en: 'MUDDY WATER',       kind: 'hydro',   c1: '#249cff', c2: '#98ecff', sfx: 'skillHydro' },
  282: { name: '月亮之力',   en: 'MOONBLAST',         kind: 'fairy',   c1: '#ff8ae0', c2: '#d0f2ff', sfx: 'skillPsychic' },
  359: { name: '暗袭要害',   en: 'NIGHT SLASH',       kind: 'shadow',  c1: '#9878ff', c2: '#eaf4ff', sfx: 'skillShadow' },
  373: { name: '逆鳞龙星',   en: 'OUTRAGE METEOR',    kind: 'dragon',  c1: '#ff4a40', c2: '#64c6ff', sfx: 'skillFlame' },
  376: { name: '彗星拳',     en: 'METEOR MASH',       kind: 'steel',   c1: '#66b8ff', c2: '#ecf6ff', sfx: 'skillImpact' },
  387: { name: '飞叶快刀',   en: 'RAZOR LEAF',        kind: 'leaf',    c1: '#5ae264', c2: '#d8ff7e', sfx: 'skillLeaf' },
  392: { name: '闪焰冲锋',   en: 'FLARE BLITZ',       kind: 'flame',   c1: '#ff501a', c2: '#ffe25e', sfx: 'skillFlame' },
  393: { name: '泡沫光线',   en: 'BUBBLE BEAM',       kind: 'hydro',   c1: '#4ec8ff', c2: '#d8f8ff', sfx: 'skillHydro' },
  395: { name: '加农光炮',   en: 'FLASH CANNON',      kind: 'steel',   c1: '#56b4ff', c2: '#eef8ff', sfx: 'skillImpact' },
  445: { name: '龙神俯冲',   en: 'DRAGON RUSH',       kind: 'dragon',  c1: '#5882ff', c2: '#ff6650', sfx: 'skillImpact' },
  448: { name: '波导弹',     en: 'AURA SPHERE',       kind: 'aura',    c1: '#36b6ff', c2: '#c6f4ff', sfx: 'skillPsychic' },
  487: { name: '龙爪',       en: 'DRAGON CLAW',       kind: 'dragonClaw',  c1: '#ff2a58', c2: '#a838ff', sfx: 'skillShadow' },
  494: { name: '胜利之星',   en: 'VICTORY STAR',      kind: 'victoryStar', c1: '#ff5e18', c2: '#fff06a', sfx: 'skillFlame' },
  495: { name: '青草搅拌器', en: 'LEAF TORNADO',      kind: 'leaf',    c1: '#42e678', c2: '#e4ff82', sfx: 'skillLeaf' },
  571: { name: '暗黑爆破',   en: 'NIGHT DAZE',        kind: 'shadow',  c1: '#e83466', c2: '#8438ff', sfx: 'skillShadow' },
  607: { name: '幽灵鬼火',   en: 'WILL-O-WISP',       kind: 'shadow',  c1: '#7a6cff', c2: '#bcecff', sfx: 'skillShadow' },
  609: { name: '炼狱魂炎',   en: 'INFERNO HEX',       kind: 'shadow',  c1: '#8658ff', c2: '#6cecff', sfx: 'skillShadow' },
  643: { name: '涡轮火焰',   en: 'TURBOBLAZE',        kind: 'turboblaze',  c1: '#3ec6ff', c2: '#ffb844', sfx: 'skillFlame' },
  644: { name: '雷击',       en: 'BOLT STRIKE',       kind: 'boltStrike',  c1: '#1ca6ff', c2: '#b8f0ff', sfx: 'skillBolt' },
  653: { name: '魔法火焰',   en: 'MYSTICAL FIRE',     kind: 'flame',   c1: '#ff6a24', c2: '#ffe46c', sfx: 'skillFlame' },
  656: { name: '水之波动',   en: 'WATER PULSE',       kind: 'hydro',   c1: '#38c0ff', c2: '#caf6ff', sfx: 'skillHydro' },
  658: { name: '飞水手里剑', en: 'WATER SHURIKEN',    kind: 'hydro',   c1: '#2a9cff', c2: '#a8f2ff', sfx: 'skillHydro' },
  700: { name: '仙子之风',   en: 'FAIRY WIND',        kind: 'fairy',   c1: '#ff94dc', c2: '#aaeaff', sfx: 'skillPsychic' },
};

const FALLBACK = { name: '星辉奥义', en: 'STARBURST', kind: 'psychic', c1: '#ffd26a', c2: '#9ee8ff', sfx: 'skillPsychic' };

export function skillOf(id, card = null) {
  const num = Number(id) || 0;
  if (SKILLS[num]) return { id: num, ...SKILLS[num] };
  if (card?.color) {
    return { id: num, ...FALLBACK, c1: card.color, c2: card.color2 || '#fff0b8' };
  }
  return { id: num, ...FALLBACK };
}
