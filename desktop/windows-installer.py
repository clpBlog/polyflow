"""Build a per-user installer from a trusted desktop/build.py Windows release.

Usage: python3 desktop/windows-installer.py dist/PolyFlow-X.Y.Z-Windows-x64.zip
Requires NSIS 3 with makensis on PATH. Does not download tools or sign binaries.
"""
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from build import digest


def build(archive, output):
    version = re.fullmatch(r"PolyFlow-(\d+\.\d+\.\d+)-Windows-x64", archive.stem)
    if not version:
        raise ValueError("Expected a PolyFlow Windows release ZIP")
    output.mkdir(parents=True, exist_ok=True)
    destination = output / (archive.stem + "-Setup.exe")
    with TemporaryDirectory(dir=output) as tmp:
        work = Path(tmp)
        source = work / "release.zip"
        shutil.copyfile(archive, source)
        expected = archive.with_suffix(".zip.sha256").read_text().split()
        if expected != [digest(source), archive.name]:
            raise ValueError("Incorrect ZIP checksum")
        with ZipFile(source) as zipped:
            for name in zipped.namelist():
                if not re.fullmatch(r"PolyFlow/[-a-zA-Z0-9_./+]*", name) or any(
                    part.endswith(".") for part in name.split("/")
                ):
                    raise ValueError("Invalid file name")
            info = json.loads(zipped.read("PolyFlow/resources/app/package.json"))
            if info["version"] != version[1] or "PolyFlow/PolyFlow.exe" not in zipped.namelist():
                raise ValueError("Missing application or wrong version")
            zipped.extractall(work)
        root = work / "PolyFlow"
        with (work / "remove.nsh").open("w") as listing:
            for file in sorted(root.rglob("*"), reverse=True):
                rel = file.relative_to(root).as_posix().replace("/", "\\")
                if rel != "PolyFlow.exe":
                    cmd = "RMDir" if file.is_dir() else "Delete"
                    listing.write(f'{cmd} "$INSTDIR\\{rel}"\n')
        shutil.copyfile(Path(__file__).with_suffix(".nsi"), work / "setup.nsi")
        subprocess.run(["makensis", "-INPUTCHARSET", "UTF8", "-V2",
                        "-DVERSION=" + version[1], "setup.nsi"], check=True, cwd=work)
        (work / destination.name).replace(destination)
    destination.with_suffix(".exe.sha256").write_text(
        f"{digest(destination)}  {destination.name}\n", encoding="ascii")
    print(destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    build(args.archive.resolve(), (args.output or args.archive.parent).resolve())
