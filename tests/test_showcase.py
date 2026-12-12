import base64
import gzip
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest
from urllib.parse import urlsplit

from deploy.systemd import package_browser
from tools import showcase


class PageLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = set()

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key in {"href", "src"} and value and value.startswith("./"):
                self.paths.add(urlsplit(value).path)


class ShowcaseTests(unittest.TestCase):
    def test_portable_gallery_uses_only_the_shipped_game_screenshots(self):
        html = (showcase.SITE / "polyulife-pitch.html").read_text()
        images = json.loads(re.search(r'^const photos = (.+);$', html, re.MULTILINE)[1])
        names = {"design": "jcit-tower", "library": "library-plaza",
                 "square": "university-lawn", "tower": "lks-tower"}
        self.assertEqual(set(images), set(names))
        for key, name in names.items():
            with self.subTest(image=name):
                prefix, encoded = images[key].split(",", 1)
                self.assertEqual(prefix, "data:image/jpeg;base64")
                sample = showcase.FILES[f"assets/checkins/{name}.jpg"].read_bytes()
                self.assertTrue(base64.b64decode(encoded, validate=True) == sample)

    def test_portable_pitch_matches_the_shared_campus_model_and_renderer(self):
        html = (showcase.SITE / "polyulife-pitch.html").read_text()
        encoded = re.search(r'<script[^>]+id="portable-campus">([^<]+)</script>', html)
        self.assertIsNotNone(encoded)
        pack = json.loads(gzip.decompress(base64.b64decode(encoded[1], validate=True)))
        sources = {Path(name).name: path for name, path in showcase.FILES.items()
                   if name in showcase.SHARED_FILES and name.endswith(".js")}
        sources["three"] = sources.pop("three.module.min.js")
        loaded = set()
        for name, code in pack["modules"]:
            with self.subTest(module=name):
                self.assertNotIn(name, loaded)
                self.assertTrue(code == sources[name].read_text(), f"Stale portable module: {name}")
                for dependency in re.findall(r'^import .+? from "([^"]+)";', code, re.MULTILINE):
                    self.assertIn(Path(dependency).name, loaded)
                loaded.add(name)
        self.assertTrue({"campusScene.js", "campusModel.js", "campusDrone.js", "campusDroneControls.js",
                         "campusDroneMedia.js", "campusDroneCamera.js", "campusDroneAudio.js", "campusWalk.js"} <= loaded)
        model = json.loads(showcase.FILES["assets/polyu-campus.json"].read_text())
        self.assertTrue(pack["model"] == model, "Stale portable campus model")

    def test_export_contains_all_three_experiences_and_their_linked_assets(self):
        with TemporaryDirectory() as tmp:
            output = Path(tmp)
            showcase.export_site(output)
            pages = ("index.html", "cards.html", "polyu-donors-film.html", "polyulife-pitch.html")
            for name in pages:
                links = PageLinks()
                links.feed((output / name).read_text())
                if name == "index.html":
                    self.assertTrue({"./" + page for page in pages[1:]} <= links.paths)
                for link in links.paths:
                    target = output / link
                    if target.is_dir():
                        target = target / "index.html"
                    self.assertTrue(target.is_file(), f"{name} links to {link}")
            self.assertTrue((output / "src/campus/campusDonors.js").is_file())
            self.assertFalse((output / "src/App.js").exists())
            self.assertFalse((output / "server.mjs").exists())

    def test_main_workspace_and_private_release_exclude_the_showcase(self):
        for name in showcase.SITE_FILES:
            self.assertFalse(package_browser.allowed_path("showcase-site/" + name))
        self.assertFalse((showcase.WEB / "showcase").exists())
        self.assertFalse((showcase.WEB / "src/campus/campusDonors.js").exists())
        self.assertNotIn("campusDonors.js", (showcase.WEB / "sw.js").read_text())
