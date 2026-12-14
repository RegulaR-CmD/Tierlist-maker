"""GitHub Releases update checker and self-contained portable auto-updater."""

from __future__ import annotations

import json
import os
import re
import shutil
import ssl
import subprocess
import sys
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from typing import Any

from app.paths import PortablePaths
from app.version import APP_VERSION, GITHUB_LATEST_RELEASE_API, GITHUB_REPO_URL


def parse_version(version_str: str) -> tuple[int, ...]:
    """Parse semantic version tag like 'v1.2.3' into a comparable integer tuple."""
    cleaned = str(version_str or "").strip().lstrip("vV")
    parts = re.findall(r"\d+", cleaned)
    if not parts:
        return (0,)
    return tuple(int(p) for p in parts)


def is_newer_version(remote_tag: str, current_version: str = APP_VERSION) -> bool:
    """Return True if remote_tag is strictly newer than current_version."""
    r_parts = list(parse_version(remote_tag))
    c_parts = list(parse_version(current_version))
    max_len = max(len(r_parts), len(c_parts))
    r_parts.extend([0] * (max_len - len(r_parts)))
    c_parts.extend([0] * (max_len - len(c_parts)))
    return tuple(r_parts) > tuple(c_parts)


def _ssl_context() -> ssl.SSLContext:
    try:
        import certifi

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def select_platform_asset(
    assets: list[dict[str, Any]],
    platform_name: str | None = None,
) -> dict[str, Any] | None:
    """Select the release zip asset matching the current OS."""
    plat = platform_name or sys.platform
    if plat == "win32":
        suffix = "windows.zip"
    elif plat == "darwin":
        suffix = "macos.zip"
    else:
        return None

    for asset in assets:
        if not isinstance(asset, dict):
            continue
        name = str(asset.get("name") or "").lower()
        url = str(asset.get("browser_download_url") or "")
        if name.endswith(suffix) and url:
            return asset
    return None


def fetch_latest_release(
    api_url: str = GITHUB_LATEST_RELEASE_API,
    timeout: float = 10.0,
) -> dict[str, Any]:
    """Fetch latest published release metadata from GitHub Releases API."""
    req = urllib.request.Request(
        api_url,
        headers={
            "Accept": "application/vnd.github+json",
            "User-Agent": f"TierlistMaker/{APP_VERSION}",
        },
    )
    ctx = _ssl_context()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return {
                "ok": True,
                "hasRelease": False,
                "currentVersion": APP_VERSION,
                "repoUrl": GITHUB_REPO_URL,
                "updateAvailable": False,
                "isFrozen": bool(getattr(sys, "frozen", False)),
                "message": "Опубликованных релизов пока нет",
            }
        return {
            "ok": False,
            "currentVersion": APP_VERSION,
            "repoUrl": GITHUB_REPO_URL,
            "updateAvailable": False,
            "isFrozen": bool(getattr(sys, "frozen", False)),
            "error": f"Ошибка GitHub API ({exc.code})",
        }
    except Exception as exc:
        return {
            "ok": False,
            "currentVersion": APP_VERSION,
            "repoUrl": GITHUB_REPO_URL,
            "updateAvailable": False,
            "isFrozen": bool(getattr(sys, "frozen", False)),
            "error": f"Не удалось проверить обновления: {exc}",
        }

    tag_name = str(data.get("tag_name") or "").strip()
    release_name = str(data.get("name") or tag_name).strip()
    body = str(data.get("body") or "").strip()
    html_url = str(data.get("html_url") or GITHUB_REPO_URL)
    published_at = str(data.get("published_at") or "")
    assets = data.get("assets") if isinstance(data.get("assets"), list) else []
    asset = select_platform_asset(assets)
    newer = bool(tag_name) and is_newer_version(tag_name, APP_VERSION)

    return {
        "ok": True,
        "hasRelease": True,
        "currentVersion": APP_VERSION,
        "latestVersion": tag_name.lstrip("vV") or tag_name,
        "tagName": tag_name,
        "releaseName": release_name,
        "notes": body,
        "htmlUrl": html_url,
        "publishedAt": published_at,
        "repoUrl": GITHUB_REPO_URL,
        "updateAvailable": newer,
        "isFrozen": bool(getattr(sys, "frozen", False)),
        "asset": (
            {
                "name": asset.get("name"),
                "url": asset.get("browser_download_url"),
                "size": asset.get("size", 0),
            }
            if asset
            else None
        ),
    }


def safe_extract_zip(zip_path: Path, target_dir: Path) -> None:
    """Safely extract zip archive preventing zip-slip path traversal."""
    target_resolved = target_dir.resolve()
    target_resolved.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path, "r") as zf:
        bad = zf.testzip()
        if bad is not None:
            raise ValueError(f"Повреждённый файл в архиве обновления: {bad}")
        for member in zf.infolist():
            dest = (target_resolved / member.filename).resolve()
            if dest != target_resolved and target_resolved not in dest.parents:
                raise ValueError(f"Небезопасный путь в архиве: {member.filename}")
        zf.extractall(target_resolved)


def _find_staged_windows_root(staged_dir: Path) -> Path:
    for exe in staged_dir.rglob("Tierlist Maker.exe"):
        return exe.parent
    raise FileNotFoundError("В архиве обновления не найден Tierlist Maker.exe")


def _find_staged_macos_app(staged_dir: Path) -> Path:
    for app_dir in staged_dir.rglob("Tierlist Maker.app"):
        if (app_dir / "Contents" / "MacOS" / "Tierlist Maker").exists():
            return app_dir
    raise FileNotFoundError("В архиве обновления не найден Tierlist Maker.app")


def _download_file(url: str, dest_path: Path, timeout: float = 60.0) -> None:
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(
        url,
        headers={"User-Agent": f"TierlistMaker/{APP_VERSION}"},
    )
    ctx = _ssl_context()
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
        with dest_path.open("wb") as fh:
            shutil.copyfileobj(resp, fh, length=1024 * 128)


def cleanup_stale_updates(paths: PortablePaths) -> None:
    """Remove leftover staged update files inside data/runtime/updates on startup."""
    updates_dir = paths.runtime_dir / "updates"
    if updates_dir.exists():
        shutil.rmtree(updates_dir, ignore_errors=True)


def stage_and_prepare_updater(
    paths: PortablePaths,
    download_url: str,
    validate_url: bool = True,
) -> dict[str, Any]:
    """Download release zip inside app data/runtime/updates, extract, and build swap script."""
    if not getattr(sys, "frozen", False):
        raise RuntimeError(
            "Автообновление работает в собранном билде. Для версии из исходников используйте git pull."
        )
    allowed_prefixes = (
        f"{GITHUB_REPO_URL}/",
        "https://github.com/",
        "https://objects.githubusercontent.com/",
        "https://release-assets.githubusercontent.com/",
    )
    if validate_url and not any(download_url.startswith(p) for p in allowed_prefixes):
        raise ValueError("Недопустимый URL для загрузки обновления")

    updates_dir = paths.runtime_dir / "updates"
    if updates_dir.exists():
        shutil.rmtree(updates_dir, ignore_errors=True)
    updates_dir.mkdir(parents=True, exist_ok=True)

    zip_path = updates_dir / "update.zip"
    staged_dir = updates_dir / "staged"
    _download_file(download_url, zip_path)
    safe_extract_zip(zip_path, staged_dir)

    pid = os.getpid()

    if sys.platform == "win32":
        new_root = _find_staged_windows_root(staged_dir)
        app_root = paths.app_dir
        exe_path = app_root / "Tierlist Maker.exe"
        script_path = updates_dir / "apply_update.cmd"

        script_content = (
            "@echo off\r\n"
            "chcp 65001 >nul\r\n"
            "setlocal EnableDelayedExpansion\r\n"
            f'set "TARGET={app_root}"\r\n'
            f'set "SOURCE={new_root}"\r\n'
            f'set "UPDATES={updates_dir}"\r\n'
            f"set PID={pid}\r\n"
            "set /a TRIES=0\r\n"
            ":waitloop\r\n"
            'tasklist /FI "PID eq %PID%" /NH 2>nul | findstr /R "\\<%PID%\\>" >nul\r\n'
            "if not errorlevel 1 (\r\n"
            "    set /a TRIES+=1\r\n"
            "    if !TRIES! GEQ 20 goto proceed\r\n"
            "    ping -n 2 127.0.0.1 >nul\r\n"
            "    goto waitloop\r\n"
            ")\r\n"
            ":proceed\r\n"
            "ping -n 2 127.0.0.1 >nul\r\n"
            'if exist "%TARGET%\\_internal" rmdir /S /Q "%TARGET%\\_internal"\r\n'
            'if exist "%TARGET%\\Tierlist Maker.exe" del /F /Q "%TARGET%\\Tierlist Maker.exe"\r\n'
            'xcopy "%SOURCE%\\*" "%TARGET%\\" /E /Y /I /Q >nul\r\n'
            'if exist "%UPDATES%\\staged" rmdir /S /Q "%UPDATES%\\staged"\r\n'
            'if exist "%UPDATES%\\update.zip" del /F /Q "%UPDATES%\\update.zip"\r\n'
            f'start "" "{exe_path}"\r\n'
            "exit /b 0\r\n"
        )
        script_path.write_text(script_content, encoding="utf-8")
        return {
            "platform": "win32",
            "scriptPath": str(script_path),
            "newRoot": str(new_root),
        }

    if sys.platform == "darwin":
        new_app = _find_staged_macos_app(staged_dir)
        # paths.app_dir is .../Tierlist Maker.app/Contents/MacOS
        current_exe_dir = paths.app_dir
        old_app = current_exe_dir.parent.parent
        if old_app.suffix != ".app":
            raise RuntimeError("Не удалось определить путь к текущему .app бандлу")

        script_path = updates_dir / "apply_update.sh"
        script_content = (
            "#!/usr/bin/env bash\n"
            "set -e\n"
            f'OLD_APP="{old_app}"\n'
            f'NEW_APP="{new_app}"\n'
            f'OLD_DATA="{current_exe_dir / "data"}"\n'
            f'NEW_DATA="{new_app / "Contents" / "MacOS" / "data"}"\n'
            f'UPDATES_DIR="{updates_dir}"\n'
            f"PID={pid}\n"
            "TRIES=0\n"
            'while kill -0 "$PID" 2>/dev/null; do\n'
            "    TRIES=$((TRIES + 1))\n"
            '    if [ "$TRIES" -ge 30 ]; then break; fi\n'
            "    sleep 0.5\n"
            "done\n"
            'if [ -d "$OLD_DATA" ]; then\n'
            '    mkdir -p "$(dirname "$NEW_DATA")"\n'
            '    cp -R "$OLD_DATA" "$NEW_DATA"\n'
            '    rm -rf "$NEW_DATA/runtime/updates"\n'
            "fi\n"
            'rm -rf "$OLD_APP"\n'
            'mv "$NEW_APP" "$OLD_APP"\n'
            'xattr -cr "$OLD_APP" >/dev/null 2>&1 || true\n'
            'rm -rf "$UPDATES_DIR"\n'
            'open -n "$OLD_APP"\n'
        )
        script_path.write_text(script_content, encoding="utf-8")
        os.chmod(script_path, 0o755)
        return {
            "platform": "darwin",
            "scriptPath": str(script_path),
            "newRoot": str(new_app),
        }

    raise RuntimeError(f"Автообновление не поддерживается на платформе {sys.platform}")


def launch_updater_script(script_info: dict[str, Any]) -> None:
    """Spawn the staged updater script silently in background so the app can exit immediately."""
    script_path = script_info["scriptPath"]
    if sys.platform == "win32":
        create_no_window = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        subprocess.Popen(
            ["cmd", "/c", script_path],
            creationflags=create_no_window,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            close_fds=True,
        )
    else:
        subprocess.Popen(
            ["/usr/bin/env", "bash", script_path],
            start_new_session=True,
            close_fds=True,
        )
