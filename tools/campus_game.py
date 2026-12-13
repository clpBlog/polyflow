"""Export only the public campus game, or preview it on loopback."""

import argparse
import gzip
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import tarfile
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "campus-game"
WEB = ROOT / "web"

# Explicit public file list: never copy the workspace, API, account state or env files.
CAMPUS_MODULES = (
    "campusModel", "campusScene", "campusGeometry", "campusLandmarks", "campusViewport", "campusLandscape",
    "campusDrone", "campusDroneControls", "campusDroneMedia", "campusDroneCamera", "campusDroneAudio",
    "campusWalk", "campusGates", "campusSquare", "campusSquareTrees", "campusTower", "campusHotel",
    "campusShawAmenities", "campusShawHalls",
    "campusArcades", "campusUGarden", "campusCoreLobbies",
    "campusStreet", "campusStationDetails", "campusCourtyard",
    "campusDaylight", "campusFoliage", "campusInnovationGarden",
    "campusPetFocus", "campusPetHand", "campusPetTail",
)
LAWN_MODULES = (
    "campusHelicopterModel", "campusHelicopterRoute",
    "campusPets", "campusPetGroom",
    "campusPetSoftBody", "campusPetFace", "campusCoatTexture", "campusPetFibres", "campusPetAudio",
    "campusToys", "campusChristmas", "campusSantaMesh", "campusChristmasTree", "campusChristmasOrbit",
)
ASSETS = ("polyu-campus.json", "app-icon.svg", "sky-clouds.webp")
# Ship the lawn and close-up resources without making every overview visitor fetch them.
DETAIL_ASSETS = (
    "winter/fir-sprays.png", "winter/campus-santa.webp", "pets/campus-pets.json", "pets/resident-coats.webp",
    "pets/petting-hand.glb", "pets/coat-short.webp",
    "pets/coat-double.webp", "pets/saddle-cat.webp", "pets/saddle-dog.webp",
)
WELCOME_ART = ("assets/welcome-portrait.webp", "assets/welcome-wide.webp")
GUIDE_FONT = "assets/wenkai-ui.woff2"
GUIDE_ART = "assets/tour-prints.svg"
FONT_LICENSE = "assets/wenkai-OFL.txt"
FILES = {name: SITE / name for name in (
    "helicopter.js", "flight-instruments.js", "pilot-controls.js", "assets/flight-title.svg",
    "loader.js", "welcome-sound.js", "game.js", "game.css",
    *WELCOME_ART, GUIDE_FONT, GUIDE_ART, FONT_LICENSE,
)}
FILES.update({f"src/campus/{name}.js": WEB / "src/campus" / f"{name}.js" for name in (*CAMPUS_MODULES, *LAWN_MODULES)})
FILES["styles/campus-sky.css"] = WEB / "styles/campus-sky.css"
FILES["src/utils.js"] = WEB / "src/utils.js"
FILES.update({f"assets/{name}": WEB / "assets" / name for name in (*ASSETS, *DETAIL_ASSETS)})
FILES.update({f"vendor/{name}": WEB / "vendor" / name for name in (
    "three.module.min.js", "gltf-loader.module.min.js", "THREE-LICENSE",
)})
FILES["LICENSE"] = ROOT / "LICENSE"
ON_DEMAND = {
    "helicopter.js", "flight-instruments.js", "pilot-controls.js", "assets/flight-title.svg",
    GUIDE_ART, "vendor/gltf-loader.module.min.js",
    *(f"assets/{name}" for name in DETAIL_ASSETS),
    *(f"src/campus/{name}.js" for name in LAWN_MODULES),
}
SKIP_PRELOAD = {*WELCOME_ART, GUIDE_FONT, FONT_LICENSE, *ON_DEMAND, "LICENSE", "vendor/THREE-LICENSE"}
COMPRESS = {".js", ".json", ".css", ".html", ".svg", ".glb"}


def export_game(directory):
    directory = Path(directory).resolve()
    if directory == ROOT or directory in (SITE, WEB) or ROOT.is_relative_to(directory):
        raise ValueError("Choose a dedicated export directory, such as dist/campus-game")
    content = {name: source.read_bytes() for name, source in FILES.items()}
    template = (SITE / "index.html").read_text()
    digest = hashlib.sha256(template.encode())
    # The load plan is part of the immutable release too.
    digest.update(json.dumps(sorted(SKIP_PRELOAD)).encode())
    for name, data in sorted(content.items()):
        digest.update(name.encode() + b"\0" + data + b"\0")
    release = "r/" + digest.hexdigest()[:20]
    output = directory / release
    rows = []
    for name, data in sorted(content.items()):
        destination = output / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(data)
        compressed = gzip.compress(data, compresslevel=9, mtime=0)
        transfer = len(data)
        if destination.suffix in COMPRESS and len(compressed) < len(data):
            destination.with_name(destination.name + ".gz").write_bytes(compressed)
            transfer = len(compressed)
        rows.append({"path": name, "bytes": len(data), "gzipBytes": transfer})
    # Start the largest transfers first to avoid leaving the biggest download to the last worker.
    startup = [row for row in rows if row["path"] not in SKIP_PRELOAD]
    startup.sort(key=lambda row: row["gzipBytes"], reverse=True)
    manifest = {"release": release, "files": startup}
    manifest_data = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode()
    (output / "manifest.json").write_bytes(manifest_data)
    html = template.replace("__RELEASE__", release).encode()
    index = directory / "index.html"
    staged = directory / ".index.html.next"
    staged.write_bytes(html)
    staged.replace(index)
    welcome_bytes = max(len(content[name]) for name in WELCOME_ART)
    metrics = {
        "release": release, "files": len(rows), "uncompressedBytes": sum(row["bytes"] for row in rows),
        "gzipTransferBytes": (sum(row["gzipBytes"] for row in startup) + len(content[GUIDE_FONT])
                              + welcome_bytes + len(html) + len(manifest_data)),
        "onDemandBytes": sum(row["gzipBytes"] for row in rows if row["path"] in ON_DEMAND),
        "note": "Cold-load estimate with gzip and the larger of the two responsive welcome images; excludes HTTP headers and repeat downloads.",
    }
    (directory / "build-info.json").write_text(json.dumps(metrics, indent=2) + "\n")
    return metrics


def archive_game(directory, destination, release):
    # Archive only this export's known files, even when the folder has older builds.
    with tarfile.open(destination, "w:gz") as archive:
        archive.add(directory / "index.html", arcname="index.html")
        archive.add(directory / "build-info.json", arcname="build-info.json")
        release_root = directory / release
        for name in ("manifest.json", *FILES):
            source = release_root / name
            archive.add(source, arcname=f"{release}/{name}", recursive=False)
            compressed = source.with_name(source.name + ".gz")
            if name != "manifest.json" and compressed.is_file():
                archive.add(compressed, arcname=f"{release}/{name}.gz", recursive=False)


class PreviewHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        versioned = bool(re.match(r"^/r/[0-9a-f]{20}/", self.path))
        self.send_header("Cache-Control", "public, max-age=31536000, immutable" if versioned else "no-cache")
        super().end_headers()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--export", type=Path, metavar="DIRECTORY")
    parser.add_argument("--archive", type=Path, help="also write a static-site tar.gz; requires --export")
    parser.add_argument("--port", type=int, default=4191)
    args = parser.parse_args()
    if args.archive and not args.export:
        parser.error("--archive requires --export")
    if args.export:
        metrics = export_game(args.export)
        if args.archive:
            args.archive.parent.mkdir(parents=True, exist_ok=True)
            archive_game(args.export.resolve(), args.archive, metrics["release"])
        print(json.dumps(metrics, ensure_ascii=False, indent=2))
        return
    with TemporaryDirectory(prefix="polyflow-campus-") as temporary:
        output = Path(temporary)
        export_game(output)
        handler = lambda *a, **kw: PreviewHandler(*a, directory=output, **kw)
        with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
            print(f"Campus game: http://127.0.0.1:{server.server_port}/", flush=True)
            server.serve_forever()


if __name__ == "__main__":
    main()
