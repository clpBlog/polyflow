"""Make local test builds of PolyFlow. macOS is required for .app signing."""
import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import re
import shutil
import struct
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
PDFJS = "pdfjs-dist-6.5.438.tgz"
PDFJS_URL = f"https://registry.npmjs.org/pdfjs-dist/-/{PDFJS}"
PDFJS_SHA256 = "7461aefcd27c4ef0dd76f9ca5760f09466eb6b3f934432670c12132e7b3d6faa"
ELECTRON = "45.6.0"
RELEASE = f"https://github.com/electron/electron/releases/download/v{ELECTRON}"
# Pinned from the Electron release's SHASUMS256.txt and GitHub asset digests.
TARGETS = {
    "darwin-arm64": ("macOS-Apple-Silicon", "991f1fd0f39a7583f5699db441b706972b9dc8a7bfebf729f0ce1de8e4f49a41"),
    "darwin-x64": ("macOS-Intel", "46449a1acf41cb4e42a6439007051af20217df58c71db7edd502f2f749ddffa4"),
    "win32-x64": ("Windows-x64", "db3d574a51ccedc5b113002b364a9f5d89def2764dc42f9c3bbcf4fb49759ce9"),
}
REQUIRED = (
    "LICENSE", "server.mjs", "desktop/main.mjs", "web/index.html",
    "web/manifest.webmanifest", "web/sw.js", "web/assets/app-icon.svg",
    "web/assets/icon-192.png", "web/assets/icon-512.png", "web/assets/campus-hero.webp",
    "web/assets/sky-clouds.webp",
    "web/assets/pets/campus-pets.json", "web/assets/pets/petting-hand.glb",
    "web/assets/pets/resident-coats.webp", "web/assets/winter/campus-santa.webp",
    "web/assets/pets/coat-short.webp", "web/assets/pets/coat-double.webp",
    "web/assets/pets/saddle-cat.webp", "web/assets/pets/saddle-dog.webp", "web/assets/winter/fir-sprays.png",
    "web/vendor/gltf-loader.module.min.js", "web/assets/polyu-campus.json", "web/vendor/VUE-LICENSE", "web/vendor/THREE-LICENSE",
    "web/assets/checkins/jcit-tower.jpg", "web/assets/checkins/library-plaza.jpg",
    "web/assets/checkins/lks-tower.jpg", "web/assets/checkins/university-lawn.jpg",
    "web/vendor/vue.esm-browser.prod.js", "web/vendor/three.module.min.js",
    "server/owner-login.html",
)
CODE = ("desktop/*.mjs", "desktop/*.cjs", "server/*.mjs", "web/src/*.js",
        "web/src/components/*.js", "web/src/campus/*.js", "web/src/views/*.js", "web/styles/*.css")


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1 << 20), b""):
            value.update(chunk)
    return value.hexdigest()


def runtime(cache, target, offline):
    name = f"electron-v{ELECTRON}-{target}.zip"
    return cached_download(cache, name, f"{RELEASE}/{name}", TARGETS[target][1], offline)


def cached_download(cache, name, url, expected, offline):
    archive = cache / name
    if not archive.exists():
        if offline:
            raise FileNotFoundError(archive)
        cache.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=cache) as tmp:
            part = Path(tmp) / name
            print("Downloading", name, flush=True)
            with urlopen(url, timeout=90) as response, part.open("wb") as out:
                shutil.copyfileobj(response, out)
            if digest(part) != expected:
                raise ValueError(f"Incorrect checksum for {name}")
            part.replace(archive)
    return archive


def sources(root):
    files = {root / entry for entry in REQUIRED}
    for pattern in CODE:
        for path in root.glob(pattern):
            if path.name.startswith(".") or re.search(r"(^|[._-])(test|spec)([._-]|$)", path.name):
                continue
            files.add(path)
    for path in sorted(files):
        if path.resolve() != path or not path.is_file():
            raise ValueError(f"Missing or symlinked application file: {path}")
        yield path


def install_pdfjs(archive, dest):
    # Only ship local rendering assets. Exclude the scripting sandbox,
    # package scripts, maps, symbolic links and arbitrary archive paths.
    with TemporaryDirectory() as tmp:
        pinned = Path(tmp) / PDFJS
        shutil.copyfile(archive, pinned)
        if digest(pinned) != PDFJS_SHA256:
            raise ValueError("Incorrect PDF.js checksum")
        with tarfile.open(pinned, "r:gz") as package:
            for item in package:
                match = re.fullmatch(
                    r"package/(LICENSE|build/pdf(?:\.worker)?\.min\.mjs|"
                    r"(?:cmaps|standard_fonts|iccs|wasm)/(?:LICENSE[\w-]*|"
                    r"(?!quickjs)[\w-]+\.(?:bcmap|pfb|ttf|icc|wasm|js)))", item.name)
                if match and item.isfile():
                    dst = dest / match[1].removeprefix("build/")
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    with package.extractfile(item) as src, dst.open("wb") as out:
                        shutil.copyfileobj(src, out)


def install_app(root, resources, version, pdfjs, school="polyu"):
    (resources / "default_app.asar").unlink()
    app = resources / "app"
    app.mkdir()
    for src in sources(root):
        dst = app / src.relative_to(root)
        dst.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(src, dst)
    if school == "cityu":
        config = {"id": "cityu", "name": "CityUHK", "canvasOrigin": "https://canvas.cityu.edu.hk",
                  "tenantOrigin": "https://canvas.cityu.edu.hk", "loginOrigins": ["https://auth.cityu.edu.hk"],
                  "manualOnly": True}
        (app / "desktop/school-config.mjs").write_text(
            "export const schoolConfig = Object.freeze(" + json.dumps(config) + ");\n", encoding="utf-8")
    if pdfjs is not None:
        install_pdfjs(pdfjs, app / "web/vendor/pdfjs")
    manifest = {"name": "polyflow-cityu" if school == "cityu" else "polyflow", "productName": "PolyFlow CityU" if school == "cityu" else "PolyFlow", "version": version,
                "type": "module", "main": "desktop/main.mjs"}
    (app / "package.json").write_text(json.dumps(manifest), encoding="utf-8")


def mac_bundle(bundle, version, identifier, product="PolyFlow"):
    name = bundle.stem.replace("Electron", product, 1)
    contents = bundle / "Contents"
    (contents / "MacOS" / bundle.stem).rename(contents / "MacOS" / name)
    plist = contents / "Info.plist"
    info = plistlib.loads(plist.read_bytes())
    info.update(CFBundleIdentifier=identifier, CFBundleExecutable=name,
                CFBundleDisplayName=name, CFBundleName=name,
                CFBundleVersion=version, CFBundleShortVersionString=version)
    if name == product:
        info["LSApplicationCategoryType"] = "public.app-category.education"
        info.pop("ElectronAsarIntegrity", None)
        info.pop("NSAppTransportSecurity", None)
    plist.write_bytes(plistlib.dumps(info))
    return bundle.rename(bundle.with_name(name + ".app"))


def mac_app(root, stage, version, pdfjs, school="polyu"):
    identifier = "io.github.clpblog.polyflow" + (".cityu" if school == "cityu" else "")
    product = "PolyFlow CityU" if school == "cityu" else "PolyFlow"
    bundle = mac_bundle(stage / "Electron.app", version, identifier, product)
    frameworks = bundle / "Contents" / "Frameworks"
    for helper in sorted(frameworks.glob("Electron Helper*.app")):
        role = re.search(r"\((\w+)\)", helper.name)
        suffix = "." + role[1].lower() if role else ""
        mac_bundle(helper, version, identifier + ".helper" + suffix, product)
    resources = bundle / "Contents" / "Resources"
    install_app(root, resources, version, pdfjs, school)
    (stage / "LICENSE").rename(resources / "LICENSE.electron")
    (stage / "LICENSES.chromium.html").rename(resources / "LICENSES.chromium.html")
    # ICNS accepts a PNG payload for the 512 x 512 ic09 representation.
    png = (resources / "app" / "web/assets/icon-512.png").read_bytes()
    (resources / "electron.icns").write_bytes(
        struct.pack(">4sI4sI", b"icns", len(png) + 16, b"ic09", len(png) + 8) + png)
    # Local ad hoc signatures only. Public releases need Developer ID and notarization.
    nested = []
    for pattern in ("*.framework/Versions/A/Libraries/*.dylib",
                    "*.framework/Versions/A/Helpers/*", "*.framework/Versions/A/Resources/ShipIt",
                    "*.framework", "*.app"):
        nested.extend(sorted(frameworks.glob(pattern)))
    for component in [*nested, bundle]:
        subprocess.run(["/usr/bin/codesign", "--force", "--sign", "-", component], check=True)
    subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", bundle], check=True)
    return bundle


def mac_image(bundle, destination):
    """Provide a drag-to-Applications image without installing on the build host."""
    with TemporaryDirectory(dir=destination.parent) as tmp:
        stage = Path(tmp) / "image"
        stage.mkdir()
        subprocess.run(["/usr/bin/ditto", bundle, stage / bundle.name], check=True)
        (stage / "Applications").symlink_to("/Applications", target_is_directory=True)
        result = Path(tmp) / "PolyFlow.dmg"
        subprocess.run(["/usr/bin/hdiutil", "create", "-quiet", "-format", "UDZO",
                        "-volname", "PolyFlow", "-srcfolder", stage, result], check=True)
        subprocess.run(["/usr/bin/hdiutil", "verify", "-quiet", result], check=True)
        checksum = digest(result)
        result.replace(destination)
    destination.with_suffix(".dmg.sha256").write_text(f"{checksum}  {destination.name}\n", encoding="ascii")
    print(destination, flush=True)


def build(root, target, archive, output, pdfjs=None, dmg=False, school="polyu"):
    if school not in ("polyu", "cityu"):
        raise ValueError("Invalid school")
    package = json.loads((root / "package.json").read_text())
    version = package.get("desktopVersion", package["version"])
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("Invalid version")
    label, expected = TARGETS[target]
    output.mkdir(parents=True, exist_ok=True)
    product = "PolyFlow-CityU" if school == "cityu" else "PolyFlow"
    destination = output / f"{product}-{version}-{label}.zip"
    with TemporaryDirectory(dir=output) as temporary:
        scratch = Path(temporary)
        # Verify the private copy that gets unpacked, even if it came from a shared cache.
        pinned = scratch / "runtime.zip"
        shutil.copyfile(archive, pinned)
        if digest(pinned) != expected:
            raise ValueError(f"Incorrect Electron checksum for {archive}")
        stage = scratch / product
        result = scratch / "result.zip"
        if target.startswith("darwin"):
            # Preserve framework symlinks and executable permissions.
            subprocess.run(["/usr/bin/ditto", "-x", "-k", pinned, stage], check=True)
            bundle = mac_app(root, stage, version, pdfjs, school)
            subprocess.run(["/usr/bin/ditto", "-c", "-k", "--norsrc", "--keepParent",
                            bundle, result], check=True)
            if dmg:
                mac_image(bundle, destination.with_suffix(".dmg"))
        else:
            with ZipFile(pinned) as zipped:
                zipped.extractall(stage)
            (stage / "electron.exe").rename(stage / ("PolyFlow CityU.exe" if school == "cityu" else "PolyFlow.exe"))
            install_app(root, stage / "resources", version, pdfjs, school)
            shutil.make_archive(str(result.with_suffix("")), "zip", str(scratch), stage.name)
        checksum = digest(result)
        result.replace(destination)
    destination.with_suffix(".zip.sha256").write_text(f"{checksum}  {destination.name}\n", encoding="ascii")
    print(destination, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", choices=TARGETS, action="append")
    parser.add_argument("--cache", type=Path, default=ROOT / ".runtime" / "electron")
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    parser.add_argument("--offline", action="store_true", help="Use cached runtimes only")
    parser.add_argument("--dmg", action="store_true", help="Also make macOS drag-to-install images")
    parser.add_argument("--school", choices=("polyu", "cityu"), default="polyu", help="Build an isolated school edition")
    args = parser.parse_args()
    targets = args.target or list(TARGETS)
    if sys.platform != "darwin" and any(t.startswith("darwin") for t in targets):
        parser.error("Build macOS packages on macOS or specify --target win32-x64")
    pdfjs = cached_download(args.cache.resolve(), PDFJS, PDFJS_URL, PDFJS_SHA256, args.offline)
    for target in targets:
        archive = runtime(args.cache.resolve(), target, args.offline)
        build(ROOT, target, archive, args.output.resolve(), pdfjs, args.dmg, args.school)


if __name__ == "__main__":
    main()
