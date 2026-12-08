"""Check both distribution archives against the untouched product manifest."""
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import tarfile
import zipfile


def digest(data):
    return hashlib.sha256(data).hexdigest()


def require(condition, label):
    if not condition:
        raise SystemExit(label)


def main():
    version = Path("VERSION").read_text(encoding="utf-8").strip()
    manifest = Path("MANIFEST.sha256").read_bytes()
    expected = {}
    for row in manifest.decode("utf-8").splitlines():
        sha, name = row.split("  ", 1)
        require(name not in expected and not name.lower().startswith(".github/"), "Invalid product manifest path")
        expected[name] = sha
    expected["MANIFEST.sha256"] = digest(manifest)
    prefix = f"codex-on-crack-{version}"
    archives = {suffix: Path("dist") / f"{prefix}.{suffix}" for suffix in ("zip", "tar.gz")}
    with zipfile.ZipFile(archives["zip"]) as archive:
        members = archive.infolist()
        require(len(members) == len(expected) and all(
            not item.is_dir() and not stat.S_ISLNK(item.external_attr >> 16) for item in members
        ), "Wrong ZIP members")
        actual = {item.filename: digest(archive.read(item)) for item in members}
        require(actual == expected, "ZIP differs from the product manifest")
    with tarfile.open(archives["tar.gz"], "r:gz") as archive:
        members = archive.getmembers()
        require(len(members) == len(expected) and all(item.isfile() for item in members), "Wrong TAR members")
        actual = {item.name: digest(archive.extractfile(item).read()) for item in members}
        require(actual == expected, "TAR differs from the product manifest")
    info = {
        "commit": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
        "version": version,
        "runtime": subprocess.check_output(["node", "-p", "JSON.stringify([process.version, process.versions.zlib])"],
                                           text=True).strip(),
        "files": len(expected),
        "manifest": digest(manifest),
        "archive": {suffix: digest(file.read_bytes()) for suffix, file in archives.items()},
    }
    output = Path(os.environ["RUNNER_TEMP"]) / "coc-package.json"
    output.write_text(json.dumps(info, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
    print(output.name)
    print(json.dumps(info, sort_keys=True))


if __name__ == "__main__":
    main()
