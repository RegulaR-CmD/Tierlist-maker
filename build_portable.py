"""Build a standalone single-folder (--onedir) portable distribution using PyInstaller."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

from app.version import APP_VERSION

APP_NAME = "Tierlist Maker"


def archive_filename(platform_name: str | None = None, version: str = APP_VERSION) -> str:
    """Return release archive filename using the current version (e.g. tierlist-maker-v1.1.0-windows.zip)."""
    plat = platform_name or sys.platform
    ver_tag = f"v{str(version).lstrip('vV')}"
    if plat == "win32":
        return f"tierlist-maker-{ver_tag}-windows.zip"
    if plat == "darwin":
        return f"tierlist-maker-{ver_tag}-macos.zip"
    return f"tierlist-maker-{ver_tag}-{plat}.zip"


def main() -> None:
    root = Path(__file__).resolve().parent
    sep = ";" if os.name == "nt" else ":"
    ui_arg = f"{root / 'ui'}{sep}ui"
    icon_file = root / "ui" / "assets" / ("icon.ico" if os.name == "nt" else "icon.png")

    dist_dir = root / "dist"
    build_dir = root / "build"
    spec_file = root / f"{APP_NAME}.spec"

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onedir",
        "--windowed",
        "--name",
        APP_NAME,
        *(["--icon", str(icon_file)] if icon_file.exists() else []),
        "--add-data",
        ui_arg,
        str(root / "main.py"),
    ]
    print("Running:", " ".join(cmd))
    subprocess.check_call(cmd, cwd=str(root))

    if sys.platform == "win32":
        bundle_root = dist_dir / APP_NAME
        archive_path = root / archive_filename("win32")
        if archive_path.exists():
            archive_path.unlink()
        with zipfile.ZipFile(
            archive_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9
        ) as zf:
            for item in sorted(bundle_root.rglob("*")):
                if item.is_file():
                    rel = item.relative_to(dist_dir)
                    zf.write(item, arcname=str(rel))
        print(f"Windows archive created: {archive_path} ({archive_path.stat().st_size} bytes)")
    elif sys.platform == "darwin":
        app_bundle = dist_dir / f"{APP_NAME}.app"
        archive_path = root / archive_filename("darwin")
        if archive_path.exists():
            archive_path.unlink()
        subprocess.check_call(
            ["ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", str(app_bundle), str(archive_path)],
            cwd=str(root),
        )
        print(f"macOS archive created: {archive_path} ({archive_path.stat().st_size} bytes)")

    # Keep project root clean from intermediate spec/build folders if desired
    if spec_file.exists():
        spec_file.unlink()
    if build_dir.exists():
        shutil.rmtree(build_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
