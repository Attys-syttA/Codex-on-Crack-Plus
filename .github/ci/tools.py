"""Install the exact release binaries used by hosted CI into RUNNER_TEMP."""
import hashlib
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import zipfile

# Official release checksums and GitHub release asset digests.
TOOLS = {
    "gitleaks": ("gitleaks/gitleaks", "v8.30.1", {
        "linux": ("gitleaks_8.30.1_linux_x64.tar.gz", "gitleaks",
                  "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb"),
        "win32": ("gitleaks_8.30.1_windows_x64.zip", "gitleaks.exe",
                  "d29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e"),
    }),
    "codex": ("openai/codex", "rust-v0.166.0", {
        "linux": ("codex-x86_64-unknown-linux-musl.tar.gz", "codex-x86_64-unknown-linux-musl",
                  "a0bf572d2f93f056c6712a6da348e96078dc84f3885fd7be67807ef389cb3978"),
        "win32": ("codex-x86_64-pc-windows-msvc.exe.tar.gz", "codex-x86_64-pc-windows-msvc.exe",
                  "dafeb48b5a853b2898453a6b5bdae0fa0646bd5d5b73c5dfe74c97d0af4a4a0d"),
    }),
    "actionlint": ("rhysd/actionlint", "v1.7.11", {
        "linux": ("actionlint_1.7.11_linux_amd64.tar.gz", "actionlint",
                  "900919a84f2229bac68ca9cd4103ea297abc35e9689ebb842c6e34a3d1b01b0a"),
    }),
}


def install(tool, root):
    repo, tag, builds = TOOLS[tool]
    asset, member_name, digest = builds[sys.platform]
    # Read the expected file only. Never extract arbitrary archive paths.
    target = root / (tool + (".exe" if sys.platform == "win32" else ""))
    asset_path = root / asset
    subprocess.run([
        "curl", "--fail", "--silent", "--show-error", "--location", "--retry", "2", "--retry-all-errors",
        "--proto", "=https", "--proto-redir", "=https", "--output", asset_path,
        f"https://github.com/{repo}/releases/download/{tag}/{asset}",
    ], check=True, timeout=180)
    with asset_path.open("rb") as archive_file:
        if hashlib.file_digest(archive_file, "sha256").hexdigest() != digest:
            raise SystemExit(f"{tool}: release archive SHA-256 mismatch")
    with target.open("xb") as output:
        if asset.endswith(".zip"):
            with zipfile.ZipFile(asset_path) as archive:
                entries = [item for item in archive.infolist() if Path(item.filename).name == member_name]
                if len(entries) != 1 or entries[0].is_dir() or stat.S_ISLNK(entries[0].external_attr >> 16):
                    raise SystemExit(f"{tool}: unexpected ZIP members")
                with archive.open(entries[0]) as source:
                    shutil.copyfileobj(source, output)
        else:
            with tarfile.open(asset_path, mode="r:gz") as archive:
                entries = [item for item in archive if Path(item.name).name == member_name]
                if len(entries) != 1 or not entries[0].isfile():
                    raise SystemExit(f"{tool}: unexpected TAR members")
                with archive.extractfile(entries[0]) as source:
                    shutil.copyfileobj(source, output)
    asset_path.unlink()
    target.chmod(0o700)
    subprocess.run([target, "--version"], check=True, timeout=30)
    return target


def main():
    root = Path(tempfile.mkdtemp(prefix="coc-ci-tools-", dir=os.environ.get("RUNNER_TEMP")))
    tools = {name: install(name, root) for name in sys.argv[1:]}
    if env_file := os.environ.get("GITHUB_ENV"):
        variables = {"gitleaks": "COC_TEST_GITLEAKS", "codex": "CODEX_BIN", "actionlint": "COC_ACTIONLINT"}
        with Path(env_file).open("a", encoding="utf-8") as output:
            for name, tool in tools.items():
                output.write(f"{variables[name]}={tool}\n")
    else:
        print(root)


if __name__ == "__main__":
    main()
