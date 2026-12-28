"""Verify the release payload without installing it or reading the signing key."""
from pathlib import Path
import hashlib
import json
import math
import struct
import subprocess
import sys
import zipfile
import zlib

SITE = Path(__file__).resolve().parents[1]
PREFIX = "assets/game/"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def verify(apk):
    with zipfile.ZipFile(apk) as z:
        require(z.testzip() is None, "APK failed CRC test")
        files = z.namelist()
        require(len(files) == len(set(files)), "Duplicate archive entries")
        names = {name.removeprefix(PREFIX) for name in files if name.startswith(PREFIX)}

        def read(name):
            return z.read(PREFIX + name)

        require(not any(k.endswith((".jks", ".key", ".p12", ".pem", ".dpapi", ".py", ".ps1", ".java"))
                        or ".env" in k or k.endswith("/qa.js") for k in files), "Private or debug files")
        require(read("__site_stamp.json") == (SITE / "__site_stamp.json").read_bytes(), "Save stamp changed")
        require({k for k in names if k.endswith(".html")} ==
                {"index.html", "dex/index.html", "vault/index.html"}, "Unexpected app pages")
        require(not any(k.startswith(("mobile/bundles/", "mobile/parts/", "download/"))
                        for k in names), "Desktop model or download bundle included")
        # The two flight paths are used by the mobile game. Actual GLBs must
        # all come from mobile/models/.
        require({k for k in names if k.startswith("assets/models/")} ==
                {"assets/models/0249.fly.json", "assets/models/0250.fly.json"}, "Unexpected model files")
        require(sum(k.endswith(".mp3") for k in names) == 5, "Music assets")
        require(sum(k.endswith(".ttf") for k in names) == 3, "Offline fonts")

        # Check that the verified bundle includes the mobile-specific modules
        # as well as their consumers. The desktop site must never be substituted.
        runtime = SITE / "android" / "runtime"
        for script in runtime.glob("*.js"):
            require(read("native/" + script.name) == script.read_text("utf8").encode("utf8"),
                    "Mismatched Android code: " + script.name)
        for name in ("mobile/frame-budget.js", "mobile/hand.js", "mobile/table.js", "mobile/post.js", "src/game/phone-table.js",
                     "src/lib/collection.js", "src/game/round-state.js", "vault/src/crystal-hud.js",
                     "vault/src/phone-prints.js"):
            require(read(name) == (SITE / name).read_bytes(), "Mismatched mobile code: " + name)
        for name, marker in [("src/game/game.js", b"mobile/hand.js"),
                             ("src/game/scene.js", b"mobile/table.js"),
                             ("vault/src/main.js", b".cropCards(this)"),
                             ("vault/src/card.js", b"/native/layers.js"),
                             ("src/lib/sfx.js", b"/native/sounds.js"),
                             ("src/lib/bgm.js", b"/native/clock.js")]:
            require(marker in read(name), "Missing Android integration: " + name)
        for sheet, file in [("dex/src/styles.css", "dial.css"),
                            ("src/game/styles.css", "table.css"),
                            ("vault/src/styles.css", "vault.css")]:
            require(read(sheet).endswith((runtime / file).read_text("utf8").encode("utf8")),
                    "Mismatched Android CSS: " + file)

        ids = {Path(k).stem for k in names if k.endswith(".glb")}
        require(len(ids) == 51, "Expected 51 characters")
        for folder, ext in [("native/layers", "bin"), ("mobile/thumbs", "webp"),
                            ("mobile/art", "webp"), ("assets/official", "png")]:
            actual = {Path(k).stem for k in names if k.startswith(folder + "/") and k.endswith("." + ext)}
            require(actual == ids, "Character mismatch in " + folder)
        for key in sorted(ids):
            data = read("mobile/models/" + key + ".glb")
            magic, version, length = struct.unpack_from("<4sII", data)
            require(magic == b"glTF" and version == 2 and length == len(data), "Invalid GLB " + key)
            size = struct.unpack_from("<I", data, 12)[0]
            model = json.loads(data[20:20 + size])
            require(model.get("meshes") and model.get("animations"), "Missing model animation " + key)
            layer = zlib.decompress(read("native/layers/" + key + ".bin"))
            sig, res, x, y, w, h = struct.unpack_from("<4sIffff", layer)
            require(sig == b"ART1" and res == 640 and len(layer) == 24 + res * res * 8, "Card data " + key)
            require(all(math.isfinite(v) for v in (x, y, w, h)) and min(w, h) > 1 and
                    min(x, y) >= 0 and max(x + w, y + h) <= res + .01, "Card bounds " + key)
        bank = read("native/effects.bin")
        n = struct.unpack_from("<I", bank)[0]
        meta = json.loads(bank[4:4+n])
        require(len(meta["index"]) == 73 and meta["rate"] == 32000 and {"deal", "pick", "play", "catch", "skillImpact"} <=
                meta["index"].keys(), "Incomplete audio bank")
        offset = 0
        for start, count, scale in meta["index"].values():
            require(start == offset and count > 0 and 0 < scale < 1, "PCM bank index error")
            offset += count
        require(4 + n + n % 2 + offset*2 == len(bank), "PCM bank length error")
        manifest = json.loads((SITE / "mobile/resources.json").read_bytes())
        for f in manifest["files"]:
            name = f["url"].lstrip("/")
            if name.startswith("install/") and not name.endswith(".png"):
                continue
            if name.endswith("/") or not name:
                name += "index.html"
            raw = read(name)
            if not name.endswith((".css", ".js")):
                require(hashlib.sha256(raw).hexdigest() == f["hash"], "Unexpected resource: " + name)
        for name in sorted(names):
            if name.endswith((".js", ".html")) and not name.startswith("vendor/"):
                raw = read(name)
                require(all(k not in raw for k in (b"DUEL_SHOT_", b"qa.js", b"DUEL_SIGN_PASS")),
                        "Test code in " + name)
                if name.endswith(".js"):
                    subprocess.run(["node", "--input-type=module", "--check"], input=raw, check=True)
        print(len(ids), "animated models and print layers,", len(meta["index"]), "sounds,", len(names), "assets")
        print("Verified", apk.name, apk.stat().st_size, "bytes", hashlib.sha256(apk.read_bytes()).hexdigest())


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python android/verify_apk.py path/to/PokeDuel-Offline.apk")
    verify(Path(sys.argv[1]))
