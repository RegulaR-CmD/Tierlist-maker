"""GitHub Releases update checker and self-contained portable auto-updater."""

from __future__ import annotations

import html
import json
import os
import re
import shutil
import ssl
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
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


def _version_sort_key(version_str: str) -> tuple[int, ...]:
    """Return trimmed semantic version tuple so 1.1 and 1.1.0 compare identically."""
    parts = list(parse_version(version_str))
    while len(parts) > 1 and parts[-1] == 0:
        parts.pop()
    return tuple(parts)


def _no_release_result() -> dict[str, Any]:
    return {
        "ok": True,
        "hasRelease": False,
        "currentVersion": APP_VERSION,
        "repoUrl": GITHUB_REPO_URL,
        "updateAvailable": False,
        "isFrozen": bool(getattr(sys, "frozen", False)),
        "message": "Опубликованных релизов пока нет",
    }


def _format_release_result(
    *,
    tag_name: str,
    release_name: str,
    notes: str,
    html_url: str,
    published_at: str,
    assets: list[dict[str, Any]],
) -> dict[str, Any]:
    asset = select_platform_asset(assets)
    newer = bool(tag_name) and is_newer_version(tag_name, APP_VERSION)
    return {
        "ok": True,
        "hasRelease": True,
        "currentVersion": APP_VERSION,
        "latestVersion": tag_name.lstrip("vV") or tag_name,
        "tagName": tag_name,
        "releaseName": release_name or tag_name,
        "notes": notes,
        "htmlUrl": html_url or GITHUB_REPO_URL,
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


def _html_to_plain_text(fragment: str) -> str:
    """Convert GitHub Atom HTML release notes to clean readable plain text."""
    if not fragment:
        return ""
    text = re.sub(r"<br\s*/?>", "\n", fragment, flags=re.IGNORECASE)
    text = re.sub(r"</(?:p|div|li|h[1-6]|tr)>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<li[^>]*>", "- ", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text)
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.splitlines()]
    cleaned = "\n".join(lines)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def _parse_size_to_bytes(text: str) -> int:
    match = re.search(
        r"(\d+(?:\.\d+)?)\s*(B|KB|KiB|MB|MiB|GB|GiB)\b",
        text,
        flags=re.IGNORECASE,
    )
    if not match:
        return 0
    value = float(match.group(1))
    unit = match.group(2).lower()
    multipliers = {
        "b": 1,
        "kb": 1024,
        "kib": 1024,
        "mb": 1024 * 1024,
        "mib": 1024 * 1024,
        "gb": 1024 * 1024 * 1024,
        "gib": 1024 * 1024 * 1024,
    }
    return int(value * multipliers.get(unit, 1))


def parse_releases_atom(xml_text: str, base_url: str = GITHUB_REPO_URL) -> list[dict[str, Any]]:
    """Parse GitHub releases.atom XML and return entries sorted newest version first."""
    root = ET.fromstring(xml_text)
    entries: list[dict[str, Any]] = []
    ns_atom = "{http://www.w3.org/2005/Atom}"

    for elem in root.iter():
        if elem.tag not in (f"{ns_atom}entry", "entry"):
            continue

        def child_text(name: str) -> str:
            node = elem.find(f"{ns_atom}{name}")
            if node is None:
                node = elem.find(name)
            return (node.text or "").strip() if node is not None else ""

        html_url = ""
        for child in elem:
            if child.tag not in (f"{ns_atom}link", "link"):
                continue
            href = (child.attrib.get("href") or "").strip()
            rel = (child.attrib.get("rel") or "").strip()
            if href and (rel == "alternate" or not html_url):
                html_url = urllib.parse.urljoin(base_url, href)

        tag_name = ""
        if "/releases/tag/" in html_url:
            raw_tag = html_url.rsplit("/releases/tag/", 1)[-1].split("?")[0].split("#")[0]
            tag_name = urllib.parse.unquote(raw_tag).strip()
        if not tag_name:
            entry_id = child_text("id")
            if "/" in entry_id:
                tag_name = urllib.parse.unquote(entry_id.rsplit("/", 1)[-1]).strip()

        title = child_text("title")
        if not tag_name:
            tag_name = title
        if not tag_name:
            continue

        entries.append(
            {
                "tag_name": tag_name,
                "name": title or tag_name,
                "body": _html_to_plain_text(child_text("content")),
                "html_url": html_url
                or f"{base_url.rstrip('/')}/releases/tag/{urllib.parse.quote(tag_name, safe='')}",
                "published_at": child_text("updated"),
            }
        )

    entries.sort(
        key=lambda item: (_version_sort_key(item["tag_name"]), item["published_at"]),
        reverse=True,
    )
    return entries


def parse_expanded_assets_html(html_text: str, page_url: str) -> list[dict[str, Any]]:
    """Extract release archive asset metadata from GitHub expanded_assets HTML."""
    assets: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    blocks = re.findall(r"<li\b[\s\S]*?</li>", html_text, flags=re.IGNORECASE)
    if not blocks:
        blocks = [html_text]

    for block in blocks:
        for raw_href in re.findall(
            r'href=["\']([^"\']*/releases/download/[^"\']+)["\']',
            block,
            flags=re.IGNORECASE,
        ):
            abs_url = urllib.parse.urljoin(page_url, html.unescape(raw_href))
            if abs_url in seen_urls:
                continue
            seen_urls.add(abs_url)
            name = urllib.parse.unquote(abs_url.rsplit("/", 1)[-1].split("?")[0]).strip()
            if not name:
                continue
            assets.append(
                {
                    "name": name,
                    "browser_download_url": abs_url,
                    "size": _parse_size_to_bytes(re.sub(r"<[^>]+>", " ", block)),
                }
            )
    return assets


def _fetch_text(url: str, accept: str, timeout: float) -> tuple[str, str]:
    req = urllib.request.Request(
        url,
        headers={
            "Accept": accept,
            "User-Agent": f"TierlistMaker/{APP_VERSION}",
        },
    )
    ctx = _ssl_context()
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
        return resp.read().decode("utf-8", errors="replace"), resp.geturl()


def _fetch_latest_release_via_web(
    repo_url: str = GITHUB_REPO_URL,
    timeout: float = 10.0,
) -> dict[str, Any]:
    """Fetch latest release via rate-limit-free GitHub Atom feed + expanded_assets HTML."""
    atom_url = f"{repo_url.rstrip('/')}/releases.atom"
    atom_xml, final_atom_url = _fetch_text(
        atom_url,
        "application/atom+xml, application/xml;q=0.9, */*;q=0.8",
        timeout,
    )
    entries = parse_releases_atom(atom_xml, base_url=final_atom_url)
    if not entries:
        return _no_release_result()

    top = entries[0]
    html_url = top["html_url"]
    tag_name = top["tag_name"]
    if "/releases/tag/" in html_url:
        assets_url = html_url.replace("/releases/tag/", "/releases/expanded_assets/", 1)
    else:
        assets_url = (
            f"{repo_url.rstrip('/')}/releases/expanded_assets/"
            f"{urllib.parse.quote(tag_name, safe='')}"
        )

    assets: list[dict[str, Any]] = []
    try:
        assets_html, final_assets_url = _fetch_text(assets_url, "text/html, */*;q=0.8", timeout)
        assets = parse_expanded_assets_html(assets_html, final_assets_url)
    except Exception:
        assets = []

    return _format_release_result(
        tag_name=tag_name,
        release_name=top["name"],
        notes=top["body"],
        html_url=html_url,
        published_at=top["published_at"],
        assets=assets,
    )


def _fetch_release_via_json_api(api_url: str, timeout: float = 10.0) -> dict[str, Any]:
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
            return _no_release_result()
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
    return _format_release_result(
        tag_name=tag_name,
        release_name=release_name,
        notes=body,
        html_url=html_url,
        published_at=published_at,
        assets=assets,
    )


def fetch_latest_release(
    api_url: str = GITHUB_LATEST_RELEASE_API,
    timeout: float = 10.0,
    repo_url: str = GITHUB_REPO_URL,
) -> dict[str, Any]:
    """Fetch latest published release metadata, preferring rate-limit-free GitHub feeds."""
    if api_url != GITHUB_LATEST_RELEASE_API:
        return _fetch_release_via_json_api(api_url, timeout=timeout)

    try:
        return _fetch_latest_release_via_web(repo_url=repo_url, timeout=timeout)
    except urllib.error.HTTPError as web_exc:
        if web_exc.code == 404:
            return _no_release_result()
        api_res = _fetch_release_via_json_api(api_url, timeout=timeout)
        if api_res.get("ok"):
            return api_res
        return {
            "ok": False,
            "currentVersion": APP_VERSION,
            "repoUrl": GITHUB_REPO_URL,
            "updateAvailable": False,
            "isFrozen": bool(getattr(sys, "frozen", False)),
            "error": f"Не удалось проверить обновления (HTTP {web_exc.code})",
        }
    except Exception as web_exc:
        api_res = _fetch_release_via_json_api(api_url, timeout=timeout)
        if api_res.get("ok"):
            return api_res
        return {
            "ok": False,
            "currentVersion": APP_VERSION,
            "repoUrl": GITHUB_REPO_URL,
            "updateAvailable": False,
            "isFrozen": bool(getattr(sys, "frozen", False)),
            "error": f"Не удалось проверить обновления: {web_exc}",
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


def _ps_single_quote(value: str | Path) -> str:
    """Wrap a string or path as a PowerShell single-quoted literal."""
    return "'" + str(value).replace("'", "''") + "'"


def _build_windows_updater_script(
    app_root: Path,
    new_root: Path,
    updates_dir: Path,
    log_path: Path,
    pid: int,
) -> str:
    """Build a silent PowerShell self-update script preserving portable user data."""
    return (
        "$ErrorActionPreference = 'Stop'\r\n"
        f"$targetDir = {_ps_single_quote(app_root)}\r\n"
        f"$sourceDir = {_ps_single_quote(new_root)}\r\n"
        f"$updatesDir = {_ps_single_quote(updates_dir)}\r\n"
        f"$logPath = {_ps_single_quote(log_path)}\r\n"
        "$exePath = Join-Path $targetDir 'Tierlist Maker.exe'\r\n"
        f"$oldPid = {pid}\r\n"
        "\r\n"
        "function Write-UpdateLog([string]$Message) {\r\n"
        "    try {\r\n"
        "        $line = '[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message\r\n"
        "        Add-Content -LiteralPath $logPath -Value $line -Encoding UTF8\r\n"
        "    } catch {\r\n"
        "    }\r\n"
        "}\r\n"
        "\r\n"
        "function Invoke-WithRetry([int]$Attempts, [int]$DelayMs, [scriptblock]$Action) {\r\n"
        "    for ($i = 1; $i -le $Attempts; $i++) {\r\n"
        "        try {\r\n"
        "            & $Action\r\n"
        "            return\r\n"
        "        } catch {\r\n"
        "            if ($i -ge $Attempts) {\r\n"
        "                throw\r\n"
        "            }\r\n"
        "            Start-Sleep -Milliseconds $DelayMs\r\n"
        "        }\r\n"
        "    }\r\n"
        "}\r\n"
        "\r\n"
        "try {\r\n"
        "    Set-Content -LiteralPath $logPath -Value ('[{0}] Updater started (PID={1})' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $oldPid) -Encoding UTF8\r\n"
        "} catch {\r\n"
        "}\r\n"
        "\r\n"
        "try {\r\n"
        "    Wait-Process -Id $oldPid -Timeout 25 -ErrorAction SilentlyContinue\r\n"
        "    $stillRunning = Get-Process -Id $oldPid -ErrorAction SilentlyContinue\r\n"
        "    if ($stillRunning) {\r\n"
        "        Write-UpdateLog \"Process $oldPid still running after 25s; forcing termination\"\r\n"
        "        Stop-Process -Id $oldPid -Force -ErrorAction SilentlyContinue\r\n"
        "        Start-Sleep -Milliseconds 600\r\n"
        "    }\r\n"
        "    Start-Sleep -Milliseconds 400\r\n"
        "\r\n"
        "    $stagedExe = Join-Path $sourceDir 'Tierlist Maker.exe'\r\n"
        "    if (-not (Test-Path -LiteralPath $stagedExe)) {\r\n"
        "        throw \"Staged executable not found: $stagedExe\"\r\n"
        "    }\r\n"
        "\r\n"
        "    $internalDir = Join-Path $targetDir '_internal'\r\n"
        "    if (Test-Path -LiteralPath $internalDir) {\r\n"
        "        Invoke-WithRetry 15 400 {\r\n"
        "            if (Test-Path -LiteralPath $internalDir) {\r\n"
        "                Remove-Item -LiteralPath $internalDir -Recurse -Force -ErrorAction Stop\r\n"
        "            }\r\n"
        "        }\r\n"
        "    }\r\n"
        "\r\n"
        "    if (Test-Path -LiteralPath $exePath) {\r\n"
        "        Invoke-WithRetry 15 400 {\r\n"
        "            if (Test-Path -LiteralPath $exePath) {\r\n"
        "                Remove-Item -LiteralPath $exePath -Force -ErrorAction Stop\r\n"
        "            }\r\n"
        "        }\r\n"
        "    }\r\n"
        "\r\n"
        "    Get-ChildItem -LiteralPath $sourceDir -Force | ForEach-Object {\r\n"
        "        if ($_.Name -eq 'data') {\r\n"
        "            return\r\n"
        "        }\r\n"
        "        $item = $_\r\n"
        "        Invoke-WithRetry 5 300 {\r\n"
        "            Copy-Item -LiteralPath $item.FullName -Destination $targetDir -Recurse -Force -ErrorAction Stop\r\n"
        "        }\r\n"
        "    }\r\n"
        "\r\n"
        "    Remove-Item -LiteralPath (Join-Path $updatesDir 'staged') -Recurse -Force -ErrorAction SilentlyContinue\r\n"
        "    Remove-Item -LiteralPath (Join-Path $updatesDir 'update.zip') -Force -ErrorAction SilentlyContinue\r\n"
        "\r\n"
        "    Write-UpdateLog \"Update applied; launching $exePath\"\r\n"
        "    Start-Process -FilePath $exePath -WorkingDirectory $targetDir\r\n"
        "} catch {\r\n"
        "    Write-UpdateLog ('Update failed: ' + $_.Exception.Message)\r\n"
        "    exit 1\r\n"
        "}\r\n"
    )


def _find_windows_powershell() -> str:
    candidate = (
        Path(os.environ.get("SystemRoot", r"C:\Windows"))
        / "System32"
        / "WindowsPowerShell"
        / "v1.0"
        / "powershell.exe"
    )
    return str(candidate) if candidate.exists() else "powershell.exe"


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
        script_path = updates_dir / "apply_update.ps1"
        log_path = paths.runtime_dir / "last_update.log"
        script_content = _build_windows_updater_script(
            app_root=app_root,
            new_root=new_root,
            updates_dir=updates_dir,
            log_path=log_path,
            pid=pid,
        )
        # UTF-8 BOM ensures Windows PowerShell 5.1 decodes non-ASCII paths cleanly.
        script_path.write_text(script_content, encoding="utf-8-sig")
        return {
            "platform": "win32",
            "scriptPath": str(script_path),
            "newRoot": str(new_root),
        }

    if sys.platform == "darwin":
        new_app = _find_staged_macos_app(staged_dir)
        exe_path = Path(sys.executable).resolve()
        old_app = exe_path.parent.parent.parent
        if old_app.suffix != ".app":
            candidate = paths.app_dir / "Tierlist Maker.app"
            if candidate.exists():
                old_app = candidate
            else:
                raise RuntimeError("Не удалось определить путь к текущему .app бандлу")

        legacy_data = old_app / "Contents" / "MacOS" / "data"
        target_data = paths.data_dir
        script_path = updates_dir / "apply_update.sh"
        script_content = (
            "#!/usr/bin/env bash\n"
            "set -e\n"
            f'OLD_APP="{old_app}"\n'
            f'NEW_APP="{new_app}"\n'
            f'LEGACY_DATA="{legacy_data}"\n'
            f'TARGET_DATA="{target_data}"\n'
            f'UPDATES_DIR="{updates_dir}"\n'
            f"PID={pid}\n"
            "TRIES=0\n"
            'while kill -0 "$PID" 2>/dev/null; do\n'
            "    TRIES=$((TRIES + 1))\n"
            '    if [ "$TRIES" -ge 30 ]; then break; fi\n'
            "    sleep 0.5\n"
            "done\n"
            'if [ -d "$LEGACY_DATA" ] && [ "$LEGACY_DATA" != "$TARGET_DATA" ]; then\n'
            '    mkdir -p "$TARGET_DATA"\n'
            '    cp -Rn "$LEGACY_DATA/." "$TARGET_DATA/" 2>/dev/null || true\n'
            '    rm -rf "$TARGET_DATA/runtime/updates"\n'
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
            [
                _find_windows_powershell(),
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-WindowStyle",
                "Hidden",
                "-File",
                script_path,
            ],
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
