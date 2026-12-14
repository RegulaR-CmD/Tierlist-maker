"""Build a standalone single-folder (--onedir) portable distribution using PyInstaller."""

from __future__ import annotations

import os
import plistlib
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

from app.version import APP_VERSION

APP_NAME = "Tierlist Maker"
MACOS_BUNDLE_ID = "com.regularcmd.tierlistmaker"


def patch_macos_info_plist(
    plist_path: Path,
    app_name: str = APP_NAME,
    bundle_id: str = MACOS_BUNDLE_ID,
    version: str = APP_VERSION,
) -> dict[str, object]:
    """Ensure macOS Info.plist uses a valid space-free bundle ID and release version."""
    with plist_path.open("rb") as fh:
        plist_data = plistlib.load(fh)
    plist_data["CFBundleIdentifier"] = bundle_id
    plist_data["CFBundleName"] = app_name
    plist_data["CFBundleDisplayName"] = app_name
    plist_data["CFBundleShortVersionString"] = str(version).lstrip("vV")
    plist_data["CFBundleVersion"] = str(version).lstrip("vV")
    plist_data["NSHighResolutionCapable"] = True
    with plist_path.open("wb") as fh:
        plistlib.dump(plist_data, fh)
    return plist_data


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
        *(
            [
                "--osx-bundle-identifier",
                MACOS_BUNDLE_ID,
                "--hidden-import",
                "webview.platforms.cocoa",
            ]
            if sys.platform == "darwin"
            else []
        ),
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
        plist_path = app_bundle / "Contents" / "Info.plist"
        if plist_path.exists():
            patch_macos_info_plist(plist_path)
        subprocess.run(["xattr", "-cr", str(app_bundle)], check=False)
        subprocess.check_call(["codesign", "--force", "--deep", "--sign", "-", str(app_bundle)])

        pkg_stage = dist_dir / "_macos_pkg"
        if pkg_stage.exists():
            shutil.rmtree(pkg_stage, ignore_errors=True)
        folder_root = pkg_stage / APP_NAME
        folder_root.mkdir(parents=True, exist_ok=True)
        staged_app = folder_root / f"{APP_NAME}.app"
        app_bundle.rename(staged_app)

        archive_path = root / archive_filename("darwin")
        if archive_path.exists():
            archive_path.unlink()
        try:
            subprocess.check_call(
                ["ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", str(folder_root), str(archive_path)],
                cwd=str(root),
            )
        finally:
            if staged_app.exists() and not app_bundle.exists():
                staged_app.rename(app_bundle)
            shutil.rmtree(pkg_stage, ignore_errors=True)
        print(f"macOS archive created: {archive_path} ({archive_path.stat().st_size} bytes)")

    # Keep project root clean from intermediate spec/build folders if desired
    if spec_file.exists():
        spec_file.unlink()
    if build_dir.exists():
        shutil.rmtree(build_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
