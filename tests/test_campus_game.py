import gzip
import json
from pathlib import Path
import re
import tarfile
from tempfile import TemporaryDirectory
import unittest

from tools import campus_game


class CampusGameTests(unittest.TestCase):
    def test_public_export_is_complete_and_excludes_private_workspace(self):
        with TemporaryDirectory() as temporary:
            output = Path(temporary) / "site"
            info = campus_game.export_game(output)
            release = output / info["release"]
            manifest = json.loads((release / "manifest.json").read_text())
            html = (output / "index.html").read_text()
            self.assertNotIn("__RELEASE__", html)
            self.assertIn(info["release"], html)
            names = {row["path"] for row in manifest["files"]}
            for artwork in ("assets/welcome-portrait.webp", "assets/welcome-wide.webp"):
                self.assertTrue((release / artwork).is_file())
                self.assertIn(f'{info["release"]}/{artwork}', html)
                self.assertNotIn(artwork, names)
            # A missing typeface must never prevent the 3D campus from opening.
            self.assertNotIn(campus_game.GUIDE_FONT, names)
            self.assertNotIn(campus_game.FONT_LICENSE, names)
            self.assertIn(campus_game.GUIDE_FONT, (release / "game.css").read_text())
            self.assertIn(campus_game.GUIDE_ART, (release / "game.css").read_text())
            self.assertTrue(names.isdisjoint(campus_game.ON_DEMAND))
            self.assertGreater(info["onDemandBytes"], 0)
            for row in manifest["files"]:
                self.assertEqual((release / row["path"]).stat().st_size, row["bytes"])
            for path in campus_game.FILES:
                with self.subTest(path=path):
                    source = release / path
                    self.assertTrue(source.is_file())
                    zipped = source.with_name(source.name + ".gz")
                    if zipped.exists():
                        self.assertEqual(gzip.decompress(zipped.read_bytes()), source.read_bytes())
                    if source.suffix == ".js":
                        # Resolve both static imports and dynamic import("...") dependencies.
                        dependencies = re.findall(r'(?:from\s+|import\s*\()"([^"]+)"', source.read_text())
                        for dependency in dependencies:
                            if not dependency.startswith("."):
                                continue
                            self.assertTrue((source.parent / dependency).resolve().is_file(), dependency)
                        for asset in re.findall(r'new URL\("([^"]+)",\s*import.meta.url\)', source.read_text()):
                            if asset.startswith("."):
                                self.assertTrue((source.parent / asset).resolve().exists(), asset)
                        if source.stem == "campusCoatTexture":
                            for filename in re.findall(r'"([\w-]+\.webp)"', source.read_text()):
                                self.assertTrue((release / "assets/pets" / filename).is_file(), filename)
            self.assertTrue({"assets/polyu-campus.json", "src/campus/campusScene.js", "game.js"} <= names)
            self.assertTrue({"helicopter.js", "flight-instruments.js", "assets/flight-title.svg",
                             "src/campus/campusHelicopterModel.js", "src/campus/campusHelicopterRoute.js",
                             "assets/pets/campus-pets.json", "src/campus/campusChristmas.js",
                             "assets/pets/petting-hand.glb", "assets/winter/fir-sprays.png",
                             "assets/pets/saddle-cat.webp", "assets/tour-prints.svg"} <= campus_game.ON_DEMAND)
            for private in ("server.mjs", ".env", ".env.local", ".data", "src/store.js", "src/App.js",
                            "src/campus/campusCheckins.js", "src/components/PrivateConnections.js"):
                self.assertFalse((release / private).exists(), private)
            archive = Path(temporary) / "site.tar.gz"
            (release / "private-leftover.env").write_text("must not be shipped")
            campus_game.archive_game(output, archive, info["release"])
            with tarfile.open(archive) as package:
                for asset in (campus_game.GUIDE_FONT, campus_game.FONT_LICENSE, *campus_game.ON_DEMAND):
                    self.assertIn(f'{info["release"]}/{asset}', package.getnames())
                self.assertFalse(any("private-leftover" in name for name in package.getnames()))
                self.assertTrue(all(name in ("index.html", "build-info.json") or
                                    name.startswith(info["release"]) for name in package.getnames()))

    def test_reexport_is_deterministic_and_refuses_source_root(self):
        with TemporaryDirectory() as temporary:
            first = campus_game.export_game(Path(temporary) / "first")
            second = campus_game.export_game(Path(temporary) / "second")
            self.assertEqual(first, second)
        with self.assertRaises(ValueError):
            campus_game.export_game(campus_game.ROOT)
