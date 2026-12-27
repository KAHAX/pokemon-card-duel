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
    # Shared mobile renderers are gated by __PK_MOBILE_LANDSCAPE. The offline
    # app always sets it before the first ES module executes.
    for path in ("mobile/hand.js", "mobile/post.js", "mobile/table.js", "src/game/phone-table.js"):
        if path not in payload:
            raise ValueError("Missing mobile runtime: " + path)
    # Keep only the touch hand in the APK.
    game = "src/game/game.js"
    js = text(payload[game])
    change(game, js[js.index("  renderHand(opts = {}) {"):js.index("  renderBottom(cards, reveal = false) {")],
           "  renderHand(opts = {}) { drawHand(this, opts); }\n\n")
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
