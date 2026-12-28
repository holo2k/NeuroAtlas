#!/usr/bin/python3 -I
"""Receive a NeuroAtlas ZIP on stdin and publish it into the Caddy volume."""
import fcntl
import re
import shutil
import sys
import tempfile
from pathlib import Path
from zipfile import BadZipFile, ZipFile

SITE = Path("/var/lib/docker/volumes/messenger-server_caddy-data/_data/neuroatlas")
REQUIRED = {
    "index.html", "site.css", "atlas.js", "content.js", "engine.js",
    "geometry-worker.js", "geometry.gz", "onest.woff2",
    "Onest-OFL.txt", "Three-MIT.txt", "README.md", "revision.txt",
}
MAX_UPLOAD = 32 * 1024 * 1024
MAX_FILES_SIZE = 64 * 1024 * 1024


def unpack(upload, dest):
    with ZipFile(upload) as archive:
        members = archive.infolist()
        names = {member.filename for member in members}
        previews = {name for name in names if re.fullmatch(r"previews/[0-9]+\.webp", name)}
        if (len(members) != len(names) or not previews
                or names != REQUIRED | previews
                or sum(member.file_size for member in members) > MAX_FILES_SIZE):
            raise ValueError("invalid release manifest")

        revision_info = archive.getinfo("revision.txt")
        if revision_info.file_size != 41:
            raise ValueError("invalid revision")
        revision = archive.read(revision_info).decode("ascii").strip()
        if not re.fullmatch(r"[0-9a-f]{40}", revision):
            raise ValueError("invalid revision")

        (dest / "previews").mkdir(mode=0o755)
        for member in members:
            # Write only the listed regular files. Archive modes and symlinks are ignored.
            target = dest / member.filename
            with archive.open(member) as source, target.open("xb") as file:
                shutil.copyfileobj(source, file)
            target.chmod(0o644)
        return revision


def main():
    with tempfile.TemporaryFile() as upload:
        remaining = MAX_UPLOAD
        while chunk := sys.stdin.buffer.read(min(remaining + 1, 1024 * 1024)):
            remaining -= len(chunk)
            if remaining < 0:
                raise ValueError("release exceeds the upload limit")
            upload.write(chunk)
        upload.seek(0)

        releases = SITE / "releases"
        with (SITE / ".install.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            with tempfile.TemporaryDirectory(prefix=".staging-", dir=releases) as work:
                stage = Path(work) / "site"
                stage.mkdir(mode=0o755)
                revision = unpack(upload, stage)
                release = releases / f"{revision}-{Path(work).name.removeprefix('.staging-')}"
                stage.rename(release)

                next_link = Path(work) / "current"
                next_link.symlink_to(Path("releases") / release.name)
                next_link.replace(SITE / "current")

            previous = sorted(
                (entry for entry in releases.iterdir()
                 if entry != release and re.fullmatch(r"[0-9a-f]{40}-[a-z0-9_]+", entry.name)),
                key=lambda entry: entry.stat().st_mtime,
                reverse=True,
            )
            for entry in previous[2:]:
                shutil.rmtree(entry)
            print(f"Published {revision}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, BadZipFile) as error:
        sys.exit(f"NeuroAtlas deployment failed: {error}")
