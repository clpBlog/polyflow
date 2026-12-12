"""Preview the campus content site on loopback, or export it for static hosting."""

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from shutil import copyfile
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "showcase-site"
WEB = ROOT / "web"

# Only the campus illustrations, model and renderer are shared with the workspace.
SITE_FILES = (
    "index.html", "cards.html", "cards.js", "cards.css", "src/campus/campusDonors.js",
    "polyu-donors-film.html", "polyulife-pitch.html", "POLYULIFE_PROPOSAL.md",
)
SHARED_FILES = (
    "src/utils.js", "src/campus/campusModel.js", "src/campus/campusScene.js",
    "src/campus/campusGeometry.js", "src/campus/campusLandmarks.js", "src/campus/campusViewport.js",
    "src/campus/campusDrone.js", "src/campus/campusDroneControls.js",
    "src/campus/campusDroneMedia.js", "src/campus/campusDroneCamera.js", "src/campus/campusDroneAudio.js", "src/campus/campusWalk.js",
    "src/campus/campusPetFocus.js", "src/campus/campusPetHand.js", "src/campus/campusPetTail.js",
    "src/campus/campusGates.js", "src/campus/campusSquare.js", "src/campus/campusSquareTrees.js", "src/campus/campusTower.js", "src/campus/campusHotel.js",
    "src/campus/campusShawAmenities.js", "src/campus/campusShawHalls.js",
    "src/campus/campusArcades.js", "src/campus/campusUGarden.js", "src/campus/campusCoreLobbies.js",
    "src/campus/campusStreet.js", "src/campus/campusStationDetails.js", "src/campus/campusCourtyard.js",
    "src/campus/campusDaylight.js", "src/campus/campusFoliage.js", "src/campus/campusInnovationGarden.js",
    "vendor/three.module.min.js", "vendor/THREE-LICENSE", "assets/polyu-campus.json",
    "assets/checkins/lks-tower.jpg", "assets/checkins/jcit-tower.jpg",
    "assets/checkins/library-plaza.jpg", "assets/checkins/university-lawn.jpg",
)
FILES = {name: SITE / name for name in SITE_FILES}
FILES.update({name: WEB / name for name in SHARED_FILES})


class ShowcaseHandler(SimpleHTTPRequestHandler):
    def send_head(self):
        path = unquote(urlsplit(self.path).path)
        self.source = FILES.get("index.html" if path == "/" else path[1:])
        if self.source is None or not self.source.is_file():
            self.send_error(404)
            return None
        return super().send_head()

    def translate_path(self, path):
        return str(self.source)


def export_site(directory):
    for name, source in FILES.items():
        destination = directory / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        copyfile(source, destination)
    copyfile(ROOT / "LICENSE", directory / "LICENSE")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4190, help="local preview port")
    parser.add_argument("--export", type=Path, metavar="DIRECTORY", help="write a standalone static site")
    args = parser.parse_args()
    if args.export:
        export_site(args.export)
        print(f"Exported the campus showcase to {args.export.resolve()}")
        return
    with ThreadingHTTPServer(("127.0.0.1", args.port), partial(ShowcaseHandler, directory=SITE)) as server:
        print(f"Campus showcase: http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
