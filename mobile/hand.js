// DOM hand: keep the image and button for each live ID, batch layout reads,
// and never read layout while a finger is sweeping across the cards.
import { setPhoneRank } from '../src/game/phone-table.js?v=48';

function makeCard(game) {
  const node = document.createElement('button');
  node.type = 'button';
  const face = new Image();
  face.alt = '';
  face.draggable = false;
  node.append(face);
  node.addEventListener('click', () => {
    if (performance.now() < game._suppressCardClickUntil) return;
    game.onCardClick(node.dataset.cid);
  });
  return node;
}

function cardMetrics(game) {
  const key = innerWidth + '/' + innerHeight;
  if (game.handMetrics?.key === key) return game.handMetrics;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;height:var(--card-h);width:var(--card-w)';
  game.handEl.append(probe);
  const css = getComputedStyle(probe);
  const height = parseFloat(css.height) || 168;
  const width = parseFloat(css.width) || height*5/7;
  probe.remove();
  return game.handMetrics = {key,width,height};
}

export function drawHand(game, opts) {
  const hand = game.state.players[0]?.hand || [];
  const root = game.handEl, n = hand.length;
  if (!n) { root.replaceChildren(); return; }
  const {width, height} = cardMetrics(game);
  const dealing = opts.dealing ? opts : game.dealing;
  const maxAngle = Math.min(4.2, (n-1)*.28), rad = maxAngle*Math.PI/180;
  const spread = width*.5*Math.cos(rad) + 1.35*height*Math.sin(rad);
  const pad = Math.max(12, Math.round(innerWidth*.012));
  const span = Math.max(width+20, innerWidth-pad*2);
  const available = Math.max(width+20,Math.min(820, Math.round(innerWidth*.72),span+width-2*spread));
  const step = n>1 ? Math.min(width*.5,(available-width)/(n-1)) : 0;
  const drop = Math.max(1.5,4-n*.14);
  const live = new Map(Array.from(root.children, b => [b.dataset.cid,b]));
  // Remove departed cards first so Safari doesn't move every surviving button
  // through the DOM and restart its transform transition.
  if (globalThis.__PK_IOS && !dealing) {
    const keep = new Set(hand.map(c => String(c.id)));
    for (const [id,b] of live) if (!keep.has(id)) { b.remove(); live.delete(id); }
  }
  const arrivals = [];
  for (let i=0;i<n;i++) {
    const c = hand[i], id = String(c.id);
    const b = live.get(id) || makeCard(game);
    live.delete(id);
    const cls = c.rank === 16 ? ' joker-small' : c.rank === 17 ? ' joker-big' : '';
    b.className = 'hcard' + (game.state.selected.has(c.id) ? ' selected' : '') + cls;
    b.dataset.cid = id;
    setPhoneRank(b,c);
    const u = n === 1 ? 0 : 2*i/(n-1)-1;
    b.style.setProperty('--dx',((i-(n-1)*.5)*step).toFixed(2));
    b.style.setProperty('--dy',(u*u*drop-4).toFixed(2));
    b.style.setProperty('--rot',(u*maxAngle).toFixed(2));
    b.style.zIndex = String(i+10);
    b.setAttribute('aria-label', c.label+(c.suitSymbol||''));
    const src = game.faces.get(c.faceKey)?.dataUrl;
    if (src && src !== b._src) {
      b.firstElementChild.src = src;
      b._src = src;
    }
    if (root.children[i] !== b) root.insertBefore(b,root.children[i] || null);
    const back = b.querySelector('.hcard-back');
    if (dealing && i >= (dealing.shown || 0)) {
      b.classList.add('deal-wait');
      if (dealing.from) arrivals.push(b);
      if (game.back?.dataUrl && !back) {
        const cover = document.createElement('span');
        cover.className = 'hcard-back';
        cover.style.backgroundImage = 'url(' + game.back.dataUrl + ')';
        b.append(cover);
      }
    } else back?.remove();
  }
  live.forEach(b => b.remove());
  root.classList.toggle('locked', !game.pendingPlay);
  // All 17 landing positions in one layout instead of 17 forced reflows.
  const bounds = arrivals.map(b => b.getBoundingClientRect());
  arrivals.forEach((b,i) => {
    const r = bounds[i];
    b.style.setProperty('--deal-x',(dealing.from.x - r.left - r.width/2).toFixed(1)+'px');
    b.style.setProperty('--deal-y',(dealing.from.y - r.top - r.height/2).toFixed(1)+'px');
  });
}
