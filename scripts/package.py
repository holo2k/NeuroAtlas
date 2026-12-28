"""Package the public files for deployment to projectdomain.ru."""
import argparse
import gzip
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
ASSETS = (
    "index.html", "site.css", "atlas.js", "content.js", "engine.js",
    "geometry-worker.js", "geometry.gz", "onest.woff2",
    "Onest-OFL.txt", "Three-MIT.txt", "README.md",
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("revision")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-f0-9]{40}", args.revision):
        parser.error("revision must be a full Git commit hash")

    previews = sorted((ROOT / "previews").glob("*.webp"))
    if not previews or any(not preview.stem.isascii() or not preview.stem.isdecimal()
                           for preview in previews):
        parser.error("previews must use numeric filenames and the .webp extension")

    with gzip.open(ROOT / "geometry.gz", "rb") as geometry:
        while geometry.read(1024 * 1024):
            pass

    args.archive.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(args.archive, "w", ZIP_DEFLATED) as archive:
        for name in ASSETS:
            archive.write(ROOT / name, name)
        for preview in previews:
            archive.write(preview, f"previews/{preview.name}")
        archive.writestr("revision.txt", args.revision + "\n")


if __name__ == "__main__":
    main()
