"""Packaging tests. Use synthetic files only; no downloads or developer settings."""
import io
from fnmatch import fnmatchcase
import json
import plistlib
import tarfile
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile
from unittest.mock import patch

from desktop import build
from deploy.systemd import package_browser


class BuildTests(unittest.TestCase):
    def test_campus_textures_ship_with_all_workspace_builds(self):
        rules = (build.ROOT / ".dockerignore").read_text().splitlines()
        for path in ("web/assets/sky-clouds.webp", "web/assets/pets/resident-coats.webp",
                     "web/assets/winter/campus-santa.webp"):
            with self.subTest(asset=path):
                self.assertIn(path, build.REQUIRED)
                self.assertTrue(package_browser.allowed_path(path))
                parent, name = path.rsplit("/", 1)
                self.assertTrue(any(rule.startswith("!") and rule.rpartition("/")[0] == "!" + parent
                                    and fnmatchcase(name, rule.rpartition("/")[2]) for rule in rules))

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        for path in build.REQUIRED:
            self.make(path)
        self.make("package.json", '{"version":"1.0.0","scripts":{"start":"ignore"}}')

    def make(self, name, data="test"):
        file = self.root / name
        file.parent.mkdir(exist_ok=True, parents=True)
        file.write_text(data, encoding="utf-8")
        return file

    def test_windows_archive_and_whitelist(self):
        for path in (".data/private/token.json", ".env.local", "web/.env",
                     "desktop/private.json", "desktop/.login.cjs", "desktop/tests/main.mjs",
                     "desktop/test_auth.mjs", "server/unit.test.mjs", "web/assets/account.json"):
            self.make(path, "do not distribute")
        self.make("desktop/auth.mjs")
        archive = self.root / "runtime.zip"
        with ZipFile(archive, "w") as zipped:
            zipped.writestr("electron.exe", b"EXE")
            zipped.writestr("resources/default_app.asar", b"DEMO")
        output = self.root / "out"
        with patch.dict(build.TARGETS, {"win32-x64": ("Windows-x64", build.digest(archive))}):
            build.build(self.root, "win32-x64", archive, output)
        package = output / "PolyFlow-1.0.0-Windows-x64.zip"
        self.assertEqual(package.with_suffix(".zip.sha256").read_text().split(),
                         [build.digest(package), package.name])
        with ZipFile(package) as zipped:
            self.assertEqual(zipped.read("PolyFlow/PolyFlow.exe"), b"EXE")
            prefix = "PolyFlow/resources/app/"
            self.assertNotIn("PolyFlow/resources/default_app.asar", zipped.namelist())
            actual = {name[len(prefix):] for name in zipped.namelist()
                      if name.startswith(prefix) and not name.endswith("/")}
            self.assertEqual(actual, set(build.REQUIRED) | {"package.json", "desktop/auth.mjs"})
            manifest = json.loads(zipped.read(prefix + "package.json"))
            self.assertEqual(manifest["main"], "desktop/main.mjs")
            self.assertNotIn("scripts", manifest)

    def test_untrusted_cache_rejected_before_unpacking(self):
        output = self.root / "out"
        with self.assertRaisesRegex(ValueError, "checksum"):
            build.build(self.root, "win32-x64", self.make("bad.zip"), output)
        self.assertEqual(list(output.iterdir()), [])

    def test_cityu_build_has_separate_identity_and_manual_login(self):
        self.make("desktop/school-config.mjs", "export const schoolConfig = {};\n")
        archive = self.root / "runtime.zip"
        with ZipFile(archive, "w") as zipped:
            zipped.writestr("electron.exe", b"EXE")
            zipped.writestr("resources/default_app.asar", b"DEMO")
        output = self.root / "out"
        with patch.dict(build.TARGETS, {"win32-x64": ("Windows-x64", build.digest(archive))}):
            build.build(self.root, "win32-x64", archive, output, school="cityu")
        package = output / "PolyFlow-CityU-1.0.0-Windows-x64.zip"
        with ZipFile(package) as zipped:
            prefix = "PolyFlow-CityU/resources/app/"
            config = zipped.read(prefix + "desktop/school-config.mjs").decode()
            self.assertIn('"canvasOrigin": "https://canvas.cityu.edu.hk"', config)
            self.assertIn('"loginOrigins": ["https://auth.cityu.edu.hk"]', config)
            self.assertIn('"manualOnly": true', config)
            self.assertEqual(json.loads(zipped.read(prefix + "package.json"))["name"], "polyflow-cityu")
            self.assertIn("PolyFlow-CityU/PolyFlow CityU.exe", zipped.namelist())

    def test_cityu_mac_helpers_match_main_application_name(self):
        for name in ("Electron", "Electron Helper", "Electron Helper (Renderer)"):
            bundle = self.root / (name + ".app")
            contents = bundle / "Contents"
            (contents / "MacOS").mkdir(parents=True)
            (contents / "MacOS" / name).write_text("fixture")
            (contents / "Info.plist").write_bytes(plistlib.dumps({}))
            result = build.mac_bundle(bundle, "1.0.0", "test.id", "PolyFlow CityU")
            expected = name.replace("Electron", "PolyFlow CityU", 1)
            self.assertEqual(result.name, expected + ".app")
            self.assertTrue((result / "Contents/MacOS" / expected).exists())

    def test_reader_assets_are_pinned_and_allowlisted(self):
        archive, output = self.root / "pdf.tgz", self.root / "reader"
        with tarfile.open(archive, "w:gz") as bundle:
            for item in ("build/pdf.min.mjs", "build/pdf.worker.min.mjs", "cmaps/test.bcmap",
                         "LICENSE", "wasm/quickjs-eval.js", "../elsewhere.js",
                         "build/pdf.sandbox.min.mjs", "package.json"):
                info = tarfile.TarInfo("package/" + item)
                info.size = 4
                bundle.addfile(info, io.BytesIO(b"test"))
        with self.assertRaisesRegex(ValueError, "checksum"):
            build.install_pdfjs(archive, output)
        with patch.object(build, "PDFJS_SHA256", build.digest(archive)):
            build.install_pdfjs(archive, output)
        self.assertEqual({p.relative_to(output).as_posix() for p in output.rglob("*") if p.is_file()},
                         {"pdf.min.mjs", "pdf.worker.min.mjs", "cmaps/test.bcmap", "LICENSE"})
        self.assertFalse((self.root / "elsewhere.js").exists())

    def test_symlink_rejected(self):
        try:
            (self.root / "desktop/other.mjs").symlink_to(self.make(".env.local"))
        except OSError:
            self.skipTest("Symlinks unavailable")
        with self.assertRaisesRegex(ValueError, "symlink"):
            list(build.sources(self.root))
