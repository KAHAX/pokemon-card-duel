"""Compile a dedicated, offline Android runtime without writing into the web tree.

Inputs are the SHA-256 checked website assets from build.py. Replace only named
integration points and fail the build when the source contract changes.
"""
from pathlib import Path
import subprocess
import tempfile
import zlib

HERE = Path(__file__).resolve().parent
RUNTIME = HERE / "runtime"


def text(body):
    return body.decode("utf8").replace("\r\n", "\n")


def specialize(payload):
    def change(path, old, new, expected=1):
        value = text(payload[path])
        if value.count(old) != expected:
            raise ValueError(f"Update Android adapter for {path}, expected {expected} x {old!r}")
        payload[path] = value.replace(old, new).encode("utf8")

    def adapt(path, cls, module, adapter):
        change(path, f"export class {cls} {{", f"class Shared{cls} {{")
        payload[path] += (f"\nimport {{ {adapter} }} from '/native/{module}.js';\n"
                          f"export const {cls} = {adapter}(Shared{cls});\n").encode()

    for path in RUNTIME.glob("*.js"):
        payload["native/" + path.name] = path.read_text("utf8").encode()
    for page, style in [("dex/src/styles.css", "dial.css"), ("src/game/styles.css", "table.css"),
                        ("vault/src/styles.css", "vault.css")]:
        payload[page] += b"\n" + (RUNTIME / style).read_text("utf8").encode()

    # Bundle the 51 prepared 640px print layers. Build in an isolated temporary
    # directory, never under the public website root.
    with tempfile.TemporaryDirectory(prefix="pokeduel-layers-") as root:
        subprocess.run(["node", str(HERE / "bake-art.mjs"), root], check=True)
        for name in list(payload):
            if name.startswith("assets/official/") and name.endswith(".png"):
                base = Path(name).stem + ".bin"
                data = (Path(root) / base).read_bytes()
                if len(data) != 24 + 640 * 640 * 8 or data[:4] != b"ART1":
                    raise ValueError("Invalid card layer " + base)
                # Transfer compressed bytes across the WebView process boundary.
                # Native streaming inflate writes the final typed arrays.
                payload["native/layers/" + base] = zlib.compress(data, 5)

    payload["native/probe.js"] = subprocess.check_output(["node", str(HERE / "bake-probe.mjs")])
    for path in ("vault/src/card.js", "src/lib/card.js"):
        shader = path.replace("card.js", "cardgl.js")
        payload[shader] = b"import {printFunctions} from '/native/finish.js';\n" + payload[shader]
        payload[path] = b"import {finishUniforms} from '/native/finish.js';\n" + payload[path]
        change(path, "const uniforms = {", "const uniforms = {\n    ...finishUniforms(),")
        change(shader, "${COMMON}", "${COMMON}\n${printFunctions}")
        change(shader, "vec4 fr = texture(tFrame, uFix);",
               "vec4 fr = texture(tFrame, uFix);\n  if (fr.a > .001) {")
        change(shader, "col = mix(col, frameCol, fr.a * inFix);",
               "col = mix(col, frameCol, fr.a * inFix);\n  }")
        # Decoding a packed layer no longer requires a large CPU worker job.
        # Keep at most two reads in flight so a fast swipe can't flood memory.
        card = text(payload[path])
        change(path, card[card.index("  _pump() {"):card.index("  async _run(entry) {")], """  _pump() {
    this.activeLayers ??= 0;
    while (this.activeLayers < 2 && this.queue.length) {
      this.queue.sort((a,b) => a.priority - b.priority);
      const next = this.queue.shift();
      this.activeLayers++;
      this._run(next).finally(() => { this.activeLayers--; this._pump(); });
    }
  }

""")
        # Only 3D models need an independent foreground typography pass.
        change(path, "const uo = this.overlayMaterial.uniforms;",
               "this.overlay.visible = this.mode3d > .001;\n    const uo = this.overlayMaterial.uniforms;")
        change(shader, "  if (uPass > 0.5) {\n    vec4 tx = cardText(uFix, Rf, Hh);",
               "  if (uPass > 0.5) {\n    vec4 tx = cardText(uFix, Rf, Hh);\n"
               "    if (tx.a < .001 && edge < -.035) discard;")
        change(shader, "\n  vec4 tx = cardText(uFix, Rf, Hh);",
               "\n  vec4 tx = uMode > .999 ? vec4(0.) : cardText(uFix, Rf, Hh);")
        change(shader, "col = softClip(col) * uDim;", """col = softClip(col) * uDim;
  if (uMode <= .001 && edge > -.035) {
    float rim = smoothstep(-.035,-.004,edge)*.55;
    vec3 metal = mix(SILVER,GOLD,full)*(.45 + 1.1*env(normalize(Rf+vec3(q*1.5,0.)))*uReflect);
    col = mix(col,softClip(mix(tx.rgb,metal,rim))*uDim,rim);
  }""")
        payload[path] = b"import {readLayer} from '/native/layers.js';\n" + payload[path]
        source = text(payload[path])
        if path.startswith("vault"):
            # Queue only what's needed, instead of starting large bitmap loads
            # for cards that may already have scrolled off screen.
            change(path, source[source.index("    const preview = globalThis.__PK_MOBILE_LANDSCAPE"):
                                source.index("    return this._enqueue(`art:")], "")
        change(path, source[source.index("      const img = await "):source.index("      const tex = makeCharTextures")],
               "      const built = await readLayer(card.id).catch(async () =>\n"
               "        buildCharArtAsync(await loadImage(card.image)));\n")
    change("dex/src/ui.js", "img.loading = 'lazy';", "img.loading = 'eager';")

    # Preserve the synthesis algorithm and the original gain / pitch / panning.
    audio = "src/lib/sfx.js"
    code = text(payload[audio])
    synth = code[code.index("function sample(name)"):code.index("const gaps =")]
    rate = code[code.index("const rate ="):code.index("const samples =")]
    payload["native/effects.bin"] = subprocess.run(
        ["node", str(HERE / "bake-sounds.mjs")], input=(rate + synth).encode("utf8"),
        stdout=subprocess.PIPE, check=True).stdout
    change(audio, rate + "const samples = new Map(), last = new Map();",
           "import { soundBuffer } from '/native/sounds.js';\nconst last = new Map();")
    change(audio, synth, "")
    change(audio, "const buffer = sample(name);", "const buffer = soundBuffer(ctx, name);")
    # A missed animation frame must not queue a burst of paper sounds later.
    change(audio, "deal:0, fan:0, fly:0, land:0", "deal:31, fan:32, fly:28, land:28")
    change(audio, "nextHit.clear();", "")
    change(audio, code[code.index("// Several launches"):code.index("export function sfx(")], "")
    change(audio, code[code.index("const at = ctx.currentTime;"):code.index("playing.add(source);")],
           "const when = ctx.currentTime;\n  ")
    music = "src/lib/bgm.js"
    for name in (audio, music):
        payload[name] = b"import {audioClock} from '/native/clock.js';\n" + payload[name]
    change(audio, "new Audio({ latencyHint: 'interactive' })", "audioClock()")
    change(music, "new AudioCtx({ latencyHint: 'playback' })", "audioClock()")
    change("src/lib/bgm.js", "const CROSSFADE_SEC = 2.1;", "const CROSSFADE_SEC = .36;")
    change("src/lib/bgm.js", "const inDelay = hasPrev ? 0.16 : 0;", "const inDelay = 0;")
    change("src/lib/bgm.js", "restart ? 0.9 : CROSSFADE_SEC", "restart ? .24 : CROSSFADE_SEC")
    change("src/lib/bgm.js", "window.__PK_MOBILE_LANDSCAPE ? 33 : 15", "meterInterval(nowMs)")

    bgm = text(payload[music])
    payload[music] = b"import {drawMeter, meterInterval} from '/native/meter.js';\n" + payload[music]
    # Updating a transformed dot under an animated canvas forces additional
    # layers to be recomposited even when no other HUD element is moving.
    change(music, bgm[bgm.index("        const dot = toggleBtn?.querySelector("):
                      bgm.index("      } else {", bgm.index("        const dot = toggleBtn?.querySelector("))], "")
    change(music, "canvasEl.width = 1200;", "canvasEl.width = 480;")
    change(music, "canvasEl.height = 144;", "canvasEl.height = 64;")
    change(music, "const BAR_COUNT = 96;", "const BAR_COUNT = 72;")
    change(music, "const WAVE_POINTS = 128;", "const WAVE_POINTS = 80;")
    change(music, bgm[bgm.index("  function drawVisualizer() {"):bgm.index("  function tick(nowMs) {")],
           "  function drawVisualizer() { drawMeter(canvasEl, smoothed, ribbon, playing && enabled); }\n")
    # Only the full-screen colour pass reaches the window. Depth, stencil
    # clipping and the card silhouette live on separate off-screen targets.
    for window in ("src/game/scene.js", "vault/src/main.js"):
        change(window, "      stencil: true,", "      depth: false, stencil: false,")
    change("src/lib/post.js", "vec3 halo = texture(tHalo, uv).rgb;", "vec3 halo = bloom;")
    adapt("src/game/scene.js", "GameScene", "table", "phoneScene")
    change("src/game/scene.js", "GameScene.prototype.resize", "SharedGameScene.prototype.resize", 2)
    for path in ("src/lib/post.js", "vault/src/post.js"):
        adapt(path, "PostFX", "post", "phonePost")
    change("src/game/game.js", "Math.min(0.05, Math.max(0, rawDt))",
           "Math.min(.125, Math.max(0, rawDt))")
    change("src/game/scene.js", "__PK_PHONE_RATIO(1.25, 990000)", "__PK_PHONE_RATIO(1.16, 820000)", 2)
    change("src/game/scene.js", "for (const m of seat.fanGroup.children) {",
           "for (const m of seat.fanGroup.children) {\n      if (m.isInstancedMesh) continue;")
    game = "src/game/game.js"
    js = text(payload[game])
    payload[game] = b"import {drawHand} from '/native/hand.js';\n" + payload[game]
    change(game, js[js.index("  renderHand(opts = {}) {"):js.index("  renderBottom(cards, reveal = false) {")],
           "  renderHand(opts = {}) { drawHand(this, opts); }\n\n")
    change(game, "const cards = this.handEl.querySelectorAll('.hcard');\n        for (let i = cards.length - 1;",
           "const cards = sweep?.cards || this.handEl.querySelectorAll('.hcard');\n"
           "        for (let i = cards.length - 1;")
    change(game, "const r = cards[i].getBoundingClientRect();",
           "const r = sweep?.bounds[i] || cards[i].getBoundingClientRect();")
    change(game, "lastIdx: idx,\n          sweeping: false,",
           "lastIdx: idx,\n          bounds: cards.map(c => c.getBoundingClientRect()),\n          sweeping: false,")
    change(game, "if (secEl) secEl.textContent = String(sec);",
           "if (secEl && secEl.textContent !== String(sec)) secEl.textContent = String(sec);")
    change(game, "t.lastSec = sec;\n    this.renderTurnTimer();",
           "if (sec !== t.lastSec || Math.floor(t.left*6) !== t.arcTick) {\n"
           "      t.arcTick = Math.floor(t.left*6); this.renderTurnTimer();\n    }\n    t.lastSec = sec;")
    # Captions are positioned when they appear. Their mobile anchors are
    # fixed CSS panels, so only a viewport change calls for another layout.
    change(game, "this.updateFanBadges();\n        this.updateBubblePositions();",
           """if (!this.nextLabel || now >= this.nextLabel || !this.scene.restCamera) {
          this.updateFanBadges(); this.nextLabel = now + 66;
        }
        if (this.labelW !== innerWidth || this.labelH !== innerHeight) {
          this.labelW = innerWidth; this.labelH = innerHeight;
          this.updateBubblePositions();
        }""")
    change(game, "el.style.left = `${pr.x.toFixed(1)}px`;\n      el.style.top = `${(pr.y - 14).toFixed(1)}px`;",
           """const x = Math.round(pr.x), y = Math.round(pr.y - 14);
      if (el._x !== x) { el._x = x; el.style.left = x + 'px'; }
      if (el._y !== y) { el._y = y; el.style.top = y + 'px'; }""")
    vault = "vault/src/main.js"
    # Follow the finger directly. Keep the original easing on release.
    change(vault, "const k = this.drag ? 26 : 11;", "const k = this.drag ? 96 : 11;")
    change(vault, "if (now - this.lastInput > 140) {",
           "if (!this.drag && now - this.lastInput > 105) {")
    change(vault, "smoothDamp(this.pos, this.target, this.posVel, 0.16, dt)",
           "this.drag?.moved > 8 ? [this.target, 0] : smoothDamp(this.pos, this.target, this.posVel, .115, dt)")
    change(vault, "Math.min(inPack ? .18 : .05, Math.max(0, rawDt))",
           "Math.min(inPack ? .18 : .125, Math.max(0, rawDt))")
    change(vault, "__PK_PHONE_RATIO(1.36, 1150000)", "__PK_PHONE_RATIO(1.14, 820000)")
    change(vault, "__PK_PHONE_RATIO(1.50, 1420000)", "__PK_PHONE_RATIO(1.30, 1090000)")
    change(vault, "__PK_PHONE_RATIO(1.7, 1780000)", "__PK_PHONE_RATIO(1.42, 1280000)")

    # Render the card rectangle at its normal sharp resolution. Outside it,
    # sample the cached sky instead of a high resolution colour/depth buffer.
    vpost = "vault/src/post.js"
    change(vault, "this.post.phoneBackdrop(this.scene, this.bg.material, this.time);",
           "this.post.cropCards(this);\n        this.post.phoneBackdrop(this.scene, this.bg.material, this.time);")
    change(vpost, "uniform sampler2D tScene;", "uniform sampler2D tScene, tSky;\nuniform vec4 uCrop;")
    change(vpost, "  col.r = texture(tScene, uv + off).r;\n  vec4 mid = texture(tScene, uv);\n"
           "  col.g = mid.g;\n  col.b = texture(tScene, uv - off).b;", """
  bool inside = all(greaterThanEqual(uv,uCrop.xy)) && all(lessThanEqual(uv,uCrop.zw));
  vec4 mid;
  if (inside) {
    mid = texture(tScene,uv);
    col = vec3(texture(tScene,uv+off).r,mid.g,texture(tScene,uv-off).b);
  } else {
    mid = texture(tSky,uv);
    col = vec3(texture(tSky,uv+off).r,mid.g,texture(tSky,uv-off).b);
  }""")
    change(vpost, "vec3 bloom = texture(tBloom, uv).rgb;",
           "vec3 bloom = inside ? texture(tBloom, uv).rgb : vec3(0.);")

    # Mask pixels are only used for exterior shading. UVs, clipping and outline
    # widths must continue to use the original scene's pixel coordinates.
    for path in ("src/lib/model3d.js", "vault/src/model3d.js"):
        change(path, "const W = post._W || post.scene.width;",
               "const W = Math.ceil(post.scene.width * .625);")
        change(path, "const H = post._H || post.scene.height;",
               "const H = Math.ceil(post.scene.height * .625);")
        change(path, "1 / rt.width, 1 / rt.height",
               "1 / this.app.post.scene.width, 1 / this.app.post.scene.height")
        change(path, "textureLod(tMask, p, 4.6)", "textureLod(tMask, p, 3.95)")
        change(path, "int i = 0; i < 16; i++", "int i = 0; i < 8; i++")
        change(path, "0.39269908", "0.78539816")
        change(path, "int i = 0; i < 24; i++", "int i = 0; i < 12; i++")
        change(path, "0.26179939", "0.52359878")
