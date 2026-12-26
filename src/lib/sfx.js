// Shared by the table, vault and dex, including when mounted inside a shadow root.
// Build short mono samples lazily. A local noise seed keeps audio out of the game's RNG.
const rate = 32000;
const samples = new Map(), last = new Map();
const muteKey = 'pk.sfx.muted';
let ctx, master, muted = false;
try { muted = localStorage.getItem(muteKey) === '1'; } catch {}
function unlock() {
  if (muted || document.hidden || ctx?.state === 'running') return;
  try {
    if (!ctx) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      ctx = new Audio({ latencyHint: 'interactive' });
      master = ctx.createGain();
      master.gain.value = viewingCards ? 0 : .56;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -14;
      limiter.ratio.value = 5;
      limiter.attack.value = .003;
      limiter.release.value = .16;
      master.connect(limiter).connect(ctx.destination);
    }
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') ctx.resume().catch(() => {});
  } catch { master = null; /* Audio is optional on browsers without a usable output. */ }
}

// Never block the round on an audio permission. Browser gestures retry unlock().
export function startWithSound() {
  unlock();
  if (ctx?.state === 'running') sfx('start');
}

// Silence all control and animation cues, including shared listeners in shadow DOM.
// This temporary state is independent of the user's persistent M preference.
let viewingCards = false;
const playing = new Set();
export function setCardViewing(quiet) {
  if (viewingCards === quiet) return;
  viewingCards = quiet;
  if (!master) return;
  const now = ctx.currentTime;
  master.gain.setTargetAtTime(muted || quiet ? 0 : .56, now, .005);
  if (quiet) {
    for (const voice of playing) voice.stop(now + .025);
    nextHit.clear();
  }
}

function sample(name) {
  if (samples.has(name)) return samples.get(name);
  const data = new Float32Array(rate * 2);
  let end = 0, seed = 10371;
  function layer(at, dur, level, attack, wave) {
    const start = Math.round(at*rate), n = Math.round(dur*rate);
    end = Math.max(end, start + n);
    for (let i=0; i<n; i++) {
      const t = i/rate, u = i/n;
      const env = Math.min(1,t/attack) * Math.exp(-4.7*u) * Math.min(1, (dur-t)*220);
      data[start+i] += level * env * wave(t,u);
    }
  }
  // A pitched body and a quieter overtone. The pitch bend settles within 35 ms.
  function note(at, hz, dur, volume, bend=0) {
    layer(at,dur,volume,.003,(t)=>{
      const phase = 2*Math.PI*hz*(t+bend*.035*(1-Math.exp(-t/.035)));
      return Math.sin(phase)+.15*Math.sin(phase*2.01);
    });
  }
  function rustle(at, dur, volume, bright=.6, rise=.004) {
    let low=0, high=0;
    layer(at,dur,volume,rise,()=>{
      seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
      low += (seed/2147483648-1-low)*bright;
      high += (low-high)*.13;
      return low-high;
    });
  }
  function bells(notes, gap=.067, level=.135, length=.48) {
    notes.forEach((f,i)=>{
      note(i*gap,f,length,level);
      note(i*gap,f*3.002,.143,level*.19);
    });
  }
  // Card stock: clean papery flick, subtle flex, and dry felt-table tap (no harsh white-noise hiss).
  function brush(at, dur, level, cutoff=.38) {
    let lp=0, hp=0, lp2=0;
    layer(at,dur,level,.0025,(_t,u)=>{
      seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
      const n = seed/2147483648-1;
      const c = cutoff * (1 - .48*u);
      lp += (n - lp) * c;
      hp += (lp - hp) * .22;
      const band = lp - hp;
      lp2 += (band - lp2) * .45;
      return lp2 * 1.35;
    });
  }
  function tap(at,level) {
    brush(at,.028,.34*level,.52);
    brush(at+.004,.044,.28*level,.18);
    note(at,138,.048,.085*level,.14);
    note(at+.002,228,.026,.038*level,-.08);
  }
  function paper(at,level) {
    brush(at,.058,.44*level,.42);
    brush(at+.010,.034,.22*level,.56);
    tap(at+.014,.52*level);
  }
  // Smooth pitch travel for scan beams, throws and absorption. The swell
  // and release are independent of frame rate, even on a slow GPU.
  function sweep(at, dur, from, to, level) {
    const start = Math.round(at*rate), n = Math.round(dur*rate);
    end = Math.max(end,start+n);
    let phase = 0;
    for (let i=0; i<n; i++) {
      const u = i/n;
      phase += 2*Math.PI*from*Math.pow(to/from,u)/rate;
      const amp = level*Math.sin(Math.PI*u)**1.45;
      data[start+i] += amp*(Math.sin(phase)+.22*Math.sin(2*phase+.7));
    }
  }
  switch (name) {
    case 'start': bells([330,494,659],.058,.17,.36); break;
    case 'scan':
      sweep(0,.78,104,558,.105); sweep(.15,.64,415,1110,.044);
      rustle(0,.85,.57,.36,.17);
      for (let i=0;i<6;i++) note(.095*i,660*Math.pow(2,i/6),.108,.055);
      break;
    case 'materialize':
      note(0,102,.36,.29,2); rustle(0,.32,.43,.7);
      bells([659,988,1318],.037,.118,.52);break;
    case 'settle': note(0,122,.19,.18,.65);rustle(0,.12,.25,.35);break;
    case 'move': sweep(0,.24,220,94,.085); rustle(0,.29,.51,.37,.045);break;
    case 'turn': note(0,540,.145,.10,.35);note(.06,810,.16,.08);break;
    case 'yourTurn': bells([523,784],.075,.14,.235);break;
    case 'shuffle':
      for (let i=0;i<10;i++) brush(i*.019+.0015*Math.sin(i*1.6),.032,.26,.34+i*.018);
      tap(.198,.68); break;
    case 'fan': tap(0,.28); break;
    case 'land': tap(0,.88); brush(.006,.042,.20,.28); break;
    case 'ballHit':
      rustle(0,.099,.67,.79,.002);note(.004,128,.142,.25,1.15);
      note(.013,299,.083,.104,.28);break;
    case 'fly': brush(0,.068,.18,.30); break;
    case 'run': for(let i=0;i<4;i++) { brush(i*.038,.038,.32,.36+.05*i); tap(i*.038+.008,.36); } break;
    case 'plane': sweep(0,.5,82,412,.12);sweep(.12,.5,485,176,.085);rustle(.04,.69,.7,.4,.1);break;
    case 'clear': rustle(0,.274,.58,.54,.035);rustle(.085,.145,.37,.79);note(.16,122,.12,.13,.42);break;
    case 'multi': bells([784,1175,1568],.056,.136,.33);break;
    case 'alert': note(0,495,.166,.118,.05);note(.158,659,.23,.113,.07);break;
    case 'invalid': note(0,204,.13,.132,.55);note(.055,165,.12,.093);break;
    case 'shine': bells([1047,1568,2093],.061,.085,.49);rustle(0,.44,.3,.47,.044);break;
    case 'surge': sweep(0,.34,101,632,.123);rustle(0,.44,.61,.51,.04);break;
    case 'suction': sweep(0,.59,1180,148,.135);rustle(.025,.59,.73,.54,.096);break;
    case 'clasp': note(0,290,.105,.168,1.25);note(.028,811,.125,.10);rustle(0,.073,.55,.72);break;
    case 'shake': rustle(0,.24,.68,.55,.032);note(.012,165,.174,.173,.32);note(.117,220,.101,.11);break;
    case 'catch': bells([494,622,740,988,1480],.085,.155,.68);note(0,123,.61,.217,.48);break;
    case 'resultWin': rustle(0,.5,.75,.42,.035);bells([523,784,1047,1318,1568],.101,.122,.64);break;
    case 'resultLoss': sweep(0,.63,232,78,.16);rustle(0,.64,.71,.31,.029);break;
    case 'packSpin': for(let i=0;i<7;i++) paper(i*.047+i*i*.009,.48);break;
    case 'packPop': note(0,142,.228,.29,1.88);rustle(0,.16,.5,.61);bells([784,1175],.061,.122,.41);break;
    case 'foil': rustle(0,.182,.42,.77,.018);rustle(.09,.13,.325,.91);break;
    case 'scroll': rustle(0,.114,.24,.56,.009); break;
    case 'edge': brush(0,.028,.11,.42); break;
    case 'hover': note(0,924,.049,.042,.15); break;
    case 'click': note(0,635,.094,.15,.55); rustle(0,.041,.19); break;
    case 'off': note(0,326,.104,.15,.58); break;
    case 'on': bells([665,995],.034,.105,.15); break;
    case 'back': bells([622,415],.047,.115,.18); break;
    case 'open': bells([415,622,831],.04,.109,.24); rustle(0,.19,.24,.43,.025); break;
    case 'hint': bells([740,988],.067,.143,.29); break;
    case 'dial': note(0,678,.066,.093,.25); rustle(0,.043,.17); break;
    case 'rotate': rustle(0,.21,.32,.41,.028); note(0,430,.17,.042,.18); break;
    case 'type': note(0,481,.055,.067,.42); note(0,962,.033,.019); break;
    case 'deal': brush(0,.042,.36,.48); brush(.008,.026,.16,.34); break;
    case 'pick': brush(0,.042,.38,.48); tap(.008,.36); note(.006,295,.032,.028,.18); break;
    case 'drop': brush(0,.036,.24,.34); tap(.008,.52); break;
    case 'flip': paper(0,.62); paper(.044,.48); break;
    case 'focus': paper(0,.56); bells([494,741],.058,.122,.32); break;
    case 'bid': bells([392,587],.074,.175,.25); break;
    case 'landlord': bells([392,494,587,784],.072,.167,.42); break;
    case 'pass': note(0,246,.193,.139,.69); rustle(0,.16,.22,.4); break;
    case 'play': paper(0,.78); break;
    case 'pair': paper(0,.68); paper(.052,.62); break;
    case 'combo': paper(0,.62); paper(.042,.54); paper(.084,.50); break;
    case 'bomb': case 'rocket': {
      const delay = name==='rocket' ? .19 : 0;
      if (delay) { note(0,960,.26,.12,-.85); rustle(0,.32,.57,.57,.12); }
      note(delay,58,.78,.54,3.8); note(delay,113,.41,.22,1.8);
      rustle(delay,.25,.86,.82); rustle(delay,.94,1.33,.19,.012);
      break;
    }
    case 'win': bells([392,494,587,784,988,1175,1568],.092,.184,.79);note(.37,196,.85,.15);break;
    case 'loss': bells([466,392,294,233],.142,.16,.62); break;
    case 'cut': rustle(0,.096,.45,.82); break;
    case 'tear':
      for(let i=0;i<12;i++) rustle(.015*i,.065,.36+.24*Math.sin(i*2.6),.73);
      rustle(.12,.37,.61,.51,.056);note(.21,178,.16,.2,2);break;
    case 'reveal0': paper(0,.88);note(.033,523,.18,.092);break;
    case 'reveal1': paper(0,.88);bells([523,784],.066,.12,.31);break;
    case 'reveal2': paper(0,.95);bells([523,659,784,1047],.061,.15,.55);break;
    case 'reveal3': paper(0,.95);note(.02,131,.65,.21,.38);bells([523,784,988,1175,1568,2093],.061,.147,.78);break;
    case 'collect': for(let i=0;i<5;i++) paper(i*.042,.56);bells([330,494,659],.104,.152,.37);break;
    case 'capture': note(0,740,.36,.18,-.87);note(.17,280,.37,.15,1.7);rustle(0,.52,.51,.48,.074);break;
    case 'levelUp':
      bells([523,659,784,1047,1319,1568],.068,.16,.85);
      note(.34,262,.9,.18);
      break;
    case 'skillBolt':
      for (let i=0;i<6;i++) {
        note(i*.045, 920 + ((i*317)%700), .09, .19, -1.6);
        rustle(i*.04, .08, .55, .95);
      }
      note(.12, 82, .65, .44, 2.4);
      rustle(.1, .42, .65, .86, .01);
      break;
    case 'skillFlame':
      rustle(0, .92, .74, .42, .08);
      note(0, 140, .65, .36, -0.75);
      note(.18, 64, .75, .48, 3.1);
      rustle(.22, .65, .62, .72, .02);
      break;
    case 'skillHydro':
      rustle(0, .86, .66, .52, .06);
      note(0, 320, .38, .22, 1.4);
      note(.16, 180, .58, .32, -0.8);
      bells([587,784,1175], .048, .12, .28);
      break;
    case 'skillShadow':
      note(0, 196, .75, .36, -1.45);
      note(.08, 72, .85, .48, 1.9);
      rustle(.05, .72, .52, .34, .09);
      bells([311,294,233], .09, .18, .34);
      break;
    case 'skillPsychic':
      bells([587,880,1175,1568,1760], .055, .17, .62);
      note(.06, 440, .65, .18, 0.9);
      rustle(.04, .55, .34, .82, .04);
      break;
    case 'skillLeaf':
      for (let i=0;i<7;i++) {
        rustle(i*.055, .12, .45, .88, .015);
        note(i*.06, 620 + i*75, .08, .12, 0.6);
      }
      note(.2, 165, .42, .24, 1.5);
      break;
    case 'skillIce':
      bells([1047,1319,1568,2093,2637], .045, .14, .65);
      rustle(.06, .58, .46, .96, .015);
      note(.18, 128, .5, .28, 2.2);
      break;
    case 'skillImpact':
      note(0, 260, .22, .25, -1.8);
      note(.14, 52, .82, .58, 4.2);
      note(.14, 124, .44, .28, 2.1);
      rustle(.14, .42, .82, .76, .01);
      break;
    default: return null;
  }
  const buf = ctx.createBuffer(1,end,rate);
  buf.copyToChannel(data.subarray(0,end),0);
  samples.set(name,buf);
  return buf;
}
const gaps = {scroll:155, edge:126, hover:98, type:91, dial:62, rotate:170, cut:47, deal:0, fan:0, fly:0, land:0, scan:0, materialize:0, settle:0, flip:62, turn:100, shine:120, foil:90, move:100, surge:230, click:42};
// Several launches can occur in one animation frame. Keep their transients
// distinct on the audio clock, without dropping events or building a backlog.
const spacing = {deal:.024,fan:.019,fly:.024,land:.023};
const nextHit = new Map();
export function sfx(name, pitch=1, pan=0) {
  if (!master || viewingCards || muted || document.hidden || ctx.state === 'closed') return;
  if (ctx.state !== 'running' && !navigator.userActivation?.isActive) return;
  const now = performance.now();
  if (now - (last.get(name) ?? -Infinity) < (gaps[name] ?? 30)) return;
  last.set(name,now);
  const buffer = sample(name);
  if (!buffer) return;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = pitch;
  if (pan && ctx.createStereoPanner) {
    const stereo=ctx.createStereoPanner();
    stereo.pan.value=pan;
    source.connect(stereo).connect(master);
  } else source.connect(master);
  const at = ctx.currentTime;
  const step = spacing[name];
  const when = step ? Math.max(at,Math.min(at+.045,nextHit.get(name)||0)) : at;
  if (step) nextHit.set(name,when+step);
  playing.add(source);
  source.onended = () => playing.delete(source);
  source.start(when);
}
function setMuted(value) {
  muted = value;
  if (!value) unlock();
  if (master) master.gain.setTargetAtTime(value || viewingCards ? 0 : .56, ctx.currentTime,.009);
}
for (const type of ['pointerdown','pointerup','keydown','touchend','click']) {
  window.addEventListener(type,unlock,{capture:true,passive:true});
}
window.addEventListener('storage', e=>{ if (e.key===muteKey) setMuted(e.newValue==='1'); });
let hint, timer;
window.addEventListener('keydown',e=>{
  if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.code!=='KeyM' || e.composedPath()[0]?.isContentEditable) return;
  setMuted(!muted);
  try { localStorage.setItem(muteKey,muted?'1':'0'); } catch {}
  if (!hint) {
    hint=document.createElement('div');
    hint.setAttribute('role','status');
    hint.style.cssText='position:fixed;top:12%;left:50%;transform:translateX(-50%);padding:8px 16px;background:#070a12ef;color:#fff;font:14px monospace;letter-spacing:.12em;z-index:99999;pointer-events:none';
  }
  hint.textContent=muted?'音效已关闭 · M':'音效已开启 · M';
  document.body.append(hint);
  clearTimeout(timer);
  timer=setTimeout(()=>hint.remove(),1200);
  sfx('on');
},true);

// composedPath sees both standalone controls and the shadow DOM of embedded pages.
const control = e=>e.composedPath().find(el=>el.matches?.('button,a[href],[role="button"],[role="menuitem"]'));
const dedicated = new Set(['btnBidCall','btnBidPass','btnBidRob','btnBidNoRob','btnPass','btnPlay','btn3d','btnPanel','btnCollect','btnBack']);
const cues = {
  btnRules:'open',btnMatches:'open',btnMode:'on',btnHint:'hint',btnRestart:'flip',
  btnCloseRules:'back',btnCloseMatches:'back',btnVault:'open',btnDex:'open',
  btnReturnGame:'back',toGame:'back',toVault:'open',btnBinder:'open',binderClose:'back',
  btnAgain:'flip',btnDone:'back',btnSaveParams:'on',btnCap3d:'focus',btnCapVault:'open',
  btnRevealAll:'flip',btnReset:'off',btnContinue:'on',btnCapNext:'on'
};
window.addEventListener('pointerover',e=>{
  if (e.pointerType!=='mouse' || e.buttons) return;
  const el=control(e) || e.composedPath().find(n=>n.matches?.('.bcard'));
  if (!el || el.disabled || el.matches('.hand.locked .hcard,.deal-in,.deal-wait') || el.contains(e.relatedTarget)) return;
  sfx(el.matches('.hcard,.bcard') ? 'edge' : 'hover');
},true);
window.addEventListener('click',e=>{
  const el=control(e);
  if (!el) {
    if(e.composedPath()[0]?.matches?.('#modalRules,#modalMatches')) sfx('back');
    return;
  }
  if(el.disabled || dedicated.has(el.id) || el.matches('.hcard,.binder-tile')) return;
  sfx(cues[el.id] || (el.id==='btnPack' ? 'open' : 'click'));
},true);
export function scrollSound(e) {
  if(e.target.matches?.('.rules-body,#binderMain,#panelBody,.matches-list')) sfx('scroll');
}
document.addEventListener('scroll',scrollSound,{capture:true,passive:true});
window.addEventListener('input',e=>{
  const el=e.composedPath()[0];
  if (el.type==='checkbox') sfx(el.checked?'on':'off');
  if (el.type==='range') sfx('dial',.71+.62*(el.valueAsNumber-Number(el.min))/(Number(el.max)-Number(el.min)||1));
},true);

