"""Tests for portable paths, square image cropping/normalization, and config cache/export/import."""

from __future__ import annotations

import io
import os
from pathlib import Path

from PIL import Image

from app.image_ops import (
    ITEM_MASTER_SIZE,
    center_crop_square_box,
    decode_data_url,
    normalize_item_data_url,
    process_quick_add_bytes,
)
from app.paths import PortablePaths, enforce_portable_environment
from app.storage import PortableStorage, build_config_payload


def _make_png_bytes(width: int, height: int, color=(255, 0, 0, 255)) -> bytes:
    img = Image.new("RGBA", (width, height), color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_portable_paths_stay_inside_base_dir(tmp_path: Path, monkeypatch) -> None:
    app_root = tmp_path / "MyPortableTierApp"
    paths = PortablePaths.create(app_root)

    for p in (
        paths.data_dir,
        paths.cache_dir,
        paths.configs_cache_dir,
        paths.runtime_dir,
        paths.tmp_dir,
        paths.webview_dir,
    ):
        assert p.exists()
        assert app_root.resolve() in p.resolve().parents

    monkeypatch.setenv("TMP", "C:\\Windows\\Temp")
    monkeypatch.setenv("TEMP", "C:\\Windows\\Temp")
    enforce_portable_environment(paths)

    assert Path(os.environ["TMP"]).resolve() == paths.tmp_dir.resolve()
    assert Path(os.environ["TEMP"]).resolve() == paths.tmp_dir.resolve()
    assert Path(os.environ["TMPDIR"]).resolve() == paths.tmp_dir.resolve()
    assert Path(os.environ["WEBVIEW2_USER_DATA_FOLDER"]).resolve() == paths.webview_dir.resolve()


def test_center_crop_square_box_math() -> None:
    assert center_crop_square_box(400, 200) == (100, 0, 300, 200)
    assert center_crop_square_box(150, 300) == (0, 75, 150, 225)
    assert center_crop_square_box(256, 256) == (0, 0, 256, 256)


def test_quick_add_centers_and_normalizes_uniform_size() -> None:
    # Wide image: left/right blue, center 200x200 green
    img = Image.new("RGBA", (400, 200), (0, 0, 255, 255))
    center = Image.new("RGBA", (200, 200), (0, 255, 0, 255))
    img.paste(center, (100, 0))
    buf = io.BytesIO()
    img.save(buf, format="PNG")

    data_url = process_quick_add_bytes(buf.getvalue())
    out_img = Image.open(io.BytesIO(decode_data_url(data_url)))
    assert out_img.size == (ITEM_MASTER_SIZE, ITEM_MASTER_SIZE)
    assert out_img.getpixel((80, 80)) == (0, 255, 0, 255)
    assert out_img.getpixel((0, 0)) == (0, 255, 0, 255)


def test_normalize_item_data_url_enforces_square_size() -> None:
    raw = _make_png_bytes(320, 180, (120, 40, 200, 255))
    import base64

    b64 = base64.b64encode(raw).decode("ascii")
    out_url = normalize_item_data_url(f"data:image/png;base64,{b64}")
    out_img = Image.open(io.BytesIO(decode_data_url(out_url)))
    assert out_img.size == (ITEM_MASTER_SIZE, ITEM_MASTER_SIZE)


def test_config_with_and_without_placements_and_cache(tmp_path: Path) -> None:
    paths = PortablePaths.create(tmp_path / "App")
    storage = PortableStorage(paths)

    item1_url = process_quick_add_bytes(_make_png_bytes(100, 100, (255, 0, 0, 255)))
    item2_url = process_quick_add_bytes(_make_png_bytes(120, 80, (0, 255, 0, 255)))

    ws = {
        "itemsPerRow": 6,
        "tiers": [
            {"id": "t1", "name": "Top", "color": "#FF7F7F", "itemIds": ["i1"]},
            {"id": "t2", "name": "Mid", "color": "#FFBF7F", "itemIds": []},
        ],
        "items": {
            "i1": {"id": "i1", "dataUrl": item1_url},
            "i2": {"id": "i2", "dataUrl": item2_url},
        },
        "unplacedItemIds": ["i2"],
    }

    # Toggle ON: preserve placed items
    with_placements = build_config_payload(ws, "WithPlaced", include_placements=True, config_id="cfg1")
    assert with_placements["includePlacements"] is True
    assert with_placements["tiers"][0]["itemIds"] == ["i1"]
    assert with_placements["unplacedItemIds"] == ["i2"]

    # Toggle OFF: reset placed items into unplaced pool
    without_placements = build_config_payload(ws, "TemplateOnly", include_placements=False, config_id="cfg2")
    assert without_placements["includePlacements"] is False
    assert without_placements["tiers"][0]["itemIds"] == []
    assert set(without_placements["unplacedItemIds"]) == {"i1", "i2"}

    # Cache operations
    storage.save_cached_config(with_placements)
    storage.save_cached_config(without_placements)
    listed = storage.list_cached_configs()
    assert len(listed) == 2

    loaded = storage.load_cached_config("cfg1")
    assert loaded["state"]["tiers"][0]["itemIds"] == ["i1"]
    assert loaded["state"]["itemsPerRow"] == 6

    # Export & import
    export_file = tmp_path / "exported_cfg.json"
    storage.export_config_to_file(without_placements, export_file)
    assert export_file.exists()

    imported = storage.import_config_from_file(export_file)
    assert imported["state"]["tiers"][0]["itemIds"] == []
    assert set(imported["state"]["unplacedItemIds"]) == {"i1", "i2"}

    assert storage.delete_cached_config("cfg1") is True
    assert len(storage.list_cached_configs()) == 1


def test_min_row_length_one_is_supported(tmp_path: Path) -> None:
    paths = PortablePaths.create(tmp_path / "AppMin1")
    storage = PortableStorage(paths)
    saved = storage.save_settings({"theme": "light", "itemsPerRow": 1})
    assert saved["itemsPerRow"] == 1
    assert storage.load_settings()["itemsPerRow"] == 1


def test_frozen_meipass_resolves_ui_separately_from_data(tmp_path: Path, monkeypatch) -> None:
    import sys
    from app.paths import get_app_dir, get_bundle_dir

    exe_dir = tmp_path / "DistApp"
    internal_dir = exe_dir / "_internal"
    (internal_dir / "ui").mkdir(parents=True)
    fake_exe = exe_dir / "Tierlist Maker.exe"
    fake_exe.write_bytes(b"")

    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "_MEIPASS", str(internal_dir), raising=False)
    monkeypatch.setattr(sys, "executable", str(fake_exe))

    assert get_app_dir() == exe_dir.resolve()
    assert get_bundle_dir() == internal_dir.resolve()
    paths = PortablePaths.create()
    assert paths.ui_dir == (internal_dir / "ui").resolve()
    assert paths.data_dir == (exe_dir / "data").resolve()


def test_updater_version_comparison_and_asset_selection() -> None:
    from app.updater import is_newer_version, select_platform_asset
    from app.version import GITHUB_LATEST_RELEASE_API, GITHUB_REPO_URL

    assert GITHUB_REPO_URL == "https://github.com/RegulaR-CmD/Tierlist_maker"
    assert (
        GITHUB_LATEST_RELEASE_API
        == "https://api.github.com/repos/RegulaR-CmD/Tierlist_maker/releases/latest"
    )
    assert is_newer_version("v1.0.1", "1.0.0") is True
    assert is_newer_version("v2.0", "1.9.9") is True
    assert is_newer_version("v1.0.0", "1.0.0") is False
    assert is_newer_version("v0.9.9", "1.0.0") is False

    assets = [
        {"name": "tierlist-maker-v1-windows.zip", "browser_download_url": "https://example.com/win.zip"},
        {"name": "tierlist-maker-v1-macos.zip", "browser_download_url": "https://example.com/mac.zip"},
    ]
    assert select_platform_asset(assets, "win32")["name"] == "tierlist-maker-v1-windows.zip"
    assert select_platform_asset(assets, "darwin")["name"] == "tierlist-maker-v1-macos.zip"
    assert select_platform_asset(assets, "linux") is None

    from build_portable import archive_filename

    assert archive_filename("win32", "1.1.0") == "tierlist-maker-v1.1.0-windows.zip"
    assert archive_filename("darwin", "1.1.0") == "tierlist-maker-v1.1.0-macos.zip"


def test_updater_fetch_and_stage_preserves_data(tmp_path: Path, monkeypatch) -> None:
    import http.server
    import json
    import sys
    import threading
    import zipfile
    from app import updater

    # Build a fake update zip in memory/disk
    fake_zip = tmp_path / "release_win.zip"
    with zipfile.ZipFile(fake_zip, "w") as zf:
        zf.writestr("Tierlist Maker/Tierlist Maker.exe", b"NEW_EXE_BYTES")
        zf.writestr("Tierlist Maker/_internal/new_marker.txt", b"new_v2")

    zip_bytes = fake_zip.read_bytes()
    release_payload = json.dumps({
        "tag_name": "v2.0.0",
        "name": "v2.0.0",
        "body": "Bug fixes",
        "html_url": "https://github.com/RegulaR-CmD/Tierlist_maker/releases/tag/v2.0.0",
        "assets": [
            {
                "name": "tierlist-maker-v2-windows.zip",
                "browser_download_url": "PLACEHOLDER",
                "size": len(zip_bytes),
            }
        ],
    }).encode("utf-8")

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/releases/latest":
                body = release_payload.replace(
                    b"PLACEHOLDER",
                    f"http://127.0.0.1:{self.server.server_port}/win.zip".encode("utf-8"),
                )
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(body)
            elif self.path == "/win.zip":
                self.send_response(200)
                self.send_header("Content-Type", "application/zip")
                self.end_headers()
                self.wfile.write(zip_bytes)
            else:
                self.send_response(404)
                self.end_headers()

        def log_message(self, format, *args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    try:
        api_url = f"http://127.0.0.1:{server.server_port}/releases/latest"
        info = updater.fetch_latest_release(api_url=api_url)
        assert info["ok"] is True
        assert info["updateAvailable"] is True
        assert info["tagName"] == "v2.0.0"

        not_found = updater.fetch_latest_release(
            api_url=f"http://127.0.0.1:{server.server_port}/missing"
        )
        assert not_found["ok"] is True
        assert not_found["hasRelease"] is False
        assert not_found["updateAvailable"] is False

        if sys.platform == "win32":
            app_dir = tmp_path / "InstalledApp"
            (app_dir / "_internal").mkdir(parents=True)
            (app_dir / "_internal" / "old.txt").write_text("old", encoding="utf-8")
            (app_dir / "Tierlist Maker.exe").write_bytes(b"OLD_EXE")
            paths = PortablePaths.create(app_dir)
            (paths.data_dir / "settings.json").write_text('{"theme":"light"}', encoding="utf-8")

            monkeypatch.setattr(sys, "frozen", True, raising=False)
            monkeypatch.setattr(sys, "platform", "win32")

            # Untrusted URL must be rejected
            import pytest
            with pytest.raises(ValueError):
                updater.stage_and_prepare_updater(paths, "https://evil.example.com/bad.zip")

            script_info = updater.stage_and_prepare_updater(
                paths,
                f"http://127.0.0.1:{server.server_port}/win.zip",
                validate_url=False,
            )
            script_path = Path(script_info["scriptPath"])
            assert script_path.exists()
            assert script_path.name == "apply_update.ps1"
            script_text = script_path.read_text(encoding="utf-8-sig")
            assert "Wait-Process -Id" in script_text
            assert "Remove-Item -LiteralPath $internalDir" in script_text
            assert "Copy-Item -LiteralPath $item.FullName -Destination $targetDir" in script_text
            assert "if ($_.Name -eq 'data')" in script_text
            assert "Start-Process -FilePath $exePath" in script_text
            assert (paths.data_dir / "settings.json").exists()

            import subprocess

            parse_cmd = (
                f"$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile("
                f"'{str(script_path).replace(chr(39), chr(39)*2)}', [ref]$null, [ref]$e); "
                f"exit $e.Count"
            )
            syntax_res = subprocess.run(
                ["powershell.exe", "-NoProfile", "-Command", parse_cmd],
                capture_output=True,
                text=True,
            )
            assert syntax_res.returncode == 0, syntax_res.stderr
    finally:
        server.shutdown()


def test_last_selected_directory_persists_and_falls_back(tmp_path: Path) -> None:
    from app.api import TierListApi

    app_dir = tmp_path / "PortableApp"
    paths = PortablePaths.create(app_dir)
    storage = PortableStorage(paths)
    api = TierListApi(paths, storage)

    # Initially falls back to app_dir
    assert Path(api._get_initial_directory()).resolve() == app_dir.resolve()

    # Selecting a file remembers its parent directory
    img_dir = tmp_path / "MyImages"
    img_dir.mkdir()
    sample_file = img_dir / "avatar.png"
    sample_file.write_bytes(b"png")
    api._remember_directory(sample_file)

    assert Path(api._get_initial_directory()).resolve() == img_dir.resolve()

    # Updating theme/itemsPerRow via save_settings does NOT wipe lastDirectory
    storage.save_settings({"theme": "light", "itemsPerRow": 5})
    loaded = storage.load_settings()
    assert loaded["theme"] == "light"
    assert loaded["itemsPerRow"] == 5
    assert Path(loaded["lastDirectory"]).resolve() == img_dir.resolve()

    # If the remembered directory is removed, falls back cleanly to app_dir
    sample_file.unlink()
    img_dir.rmdir()
    assert Path(api._get_initial_directory()).resolve() == app_dir.resolve()


def test_item_descriptions_persist_across_session_cache_and_export(tmp_path: Path) -> None:
    paths = PortablePaths.create(tmp_path / "DescApp")
    storage = PortableStorage(paths)

    item1_url = process_quick_add_bytes(_make_png_bytes(80, 80, (255, 0, 0, 255)))
    item2_url = process_quick_add_bytes(_make_png_bytes(80, 80, (0, 255, 0, 255)))

    ws = {
        "itemsPerRow": 8,
        "tiers": [
            {"id": "t1", "name": "S", "color": "#FF7F7F", "itemIds": ["i1"]},
        ],
        "items": {
            "i1": {"id": "i1", "dataUrl": item1_url, "description": "Сильный персонаж\nТоп выбор"},
            "i2": {"id": "i2", "dataUrl": item2_url},
        },
        "unplacedItemIds": ["i2"],
    }

    # Session save/load
    storage.save_session(ws)
    restored = storage.load_session()
    assert restored["items"]["i1"]["description"] == "Сильный персонаж\nТоп выбор"
    assert "description" not in restored["items"]["i2"]

    # Cache & export/import WITH placements: descriptions must persist
    cfg_with = build_config_payload(ws, "DescWith", include_placements=True, config_id="desc_with")
    storage.save_cached_config(cfg_with)
    cached_with = storage.load_cached_config("desc_with")
    assert cached_with["state"]["items"]["i1"]["description"] == "Сильный персонаж\nТоп выбор"

    export_with = tmp_path / "desc_export_with.json"
    storage.export_config_to_file(cfg_with, export_with)
    imported_with = storage.import_config_from_file(export_with)
    assert imported_with["state"]["items"]["i1"]["description"] == "Сильный персонаж\nТоп выбор"
    assert "description" not in imported_with["state"]["items"]["i2"]

    # Cache & export/import WITHOUT placements: descriptions must NOT be saved
    cfg_without = build_config_payload(
        ws, "DescWithout", include_placements=False, config_id="desc_without"
    )
    assert all("description" not in entry for entry in cfg_without["items"])
    storage.save_cached_config(cfg_without)
    cached_without = storage.load_cached_config("desc_without")
    assert "description" not in cached_without["state"]["items"]["i1"]

    export_without = tmp_path / "desc_export_without.json"
    storage.export_config_to_file(cfg_without, export_without)
    imported_without = storage.import_config_from_file(export_without)
    assert "description" not in imported_without["state"]["items"]["i1"]
    assert "description" not in imported_without["state"]["items"]["i2"]

    # Original workspace / session state must still keep the description intact
    assert ws["items"]["i1"]["description"] == "Сильный персонаж\nТоп выбор"
    assert storage.load_session()["items"]["i1"]["description"] == "Сильный персонаж\nТоп выбор"


def test_web_search_parsing_and_download_with_fallback(tmp_path: Path) -> None:
    import http.server
    import threading
    from app.web_search import (
        download_image_for_editor,
        download_image_for_quick_add,
        parse_bing_images_html,
        search_images,
    )

    sample_html = (
        '<a class="iusc" m="{&quot;murl&quot;:&quot;https://example.com/a.png&quot;,'
        '&quot;turl&quot;:&quot;https://ts1.mm.bing.net/th?id=1&quot;,&quot;t&quot;:&quot;Alpha&quot;}"></a>'
        '<a class="iusc" m="{&quot;murl&quot;:&quot;ftp://bad.example.com/b.png&quot;,'
        '&quot;turl&quot;:&quot;https://ts1.mm.bing.net/th?id=2&quot;,&quot;t&quot;:&quot;Bad&quot;}"></a>'
    )
    parsed = parse_bing_images_html(sample_html)
    assert len(parsed) == 1
    assert parsed[0]["imageUrl"] == "https://example.com/a.png"
    assert parsed[0]["title"] == "Alpha"

    direct = search_images("https://example.com/pic.png")
    assert direct["ok"] is True
    assert len(direct["results"]) == 1
    assert direct["results"][0]["imageUrl"] == "https://example.com/pic.png"

    rejected = download_image_for_editor("file:///C:/Windows/win.ini")
    assert rejected["ok"] is False

    png_bytes = _make_png_bytes(300, 150, (40, 160, 240, 255))

    class ImgHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/thumb.png":
                self.send_response(200)
                self.send_header("Content-Type", "image/png")
                self.end_headers()
                self.wfile.write(png_bytes)
            else:
                self.send_response(403)
                self.end_headers()

        def log_message(self, format, *args):
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), ImgHandler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        base = f"http://127.0.0.1:{srv.server_port}"
        res = download_image_for_editor(f"{base}/blocked.png", fallback_url=f"{base}/thumb.png")
        assert res["ok"] is True
        assert res["usedFallback"] is True
        assert res["image"]["width"] == 300
        assert res["image"]["height"] == 150

        quick_res = download_image_for_quick_add(
            f"{base}/blocked.png", fallback_url=f"{base}/thumb.png"
        )
        assert quick_res["ok"] is True
        assert quick_res["usedFallback"] is True
        quick_img = Image.open(io.BytesIO(decode_data_url(quick_res["dataUrl"])))
        assert quick_img.size == (ITEM_MASTER_SIZE, ITEM_MASTER_SIZE)

        import threading
        ev = threading.Event()
        ev.set()
        cancelled_res = download_image_for_editor(
            f"{base}/thumb.png", fallback_url=f"{base}/thumb.png", cancel_event=ev
        )
        assert cancelled_res["ok"] is False
        assert cancelled_res.get("cancelled") is True

        cancelled_quick = download_image_for_quick_add(
            f"{base}/thumb.png", fallback_url=f"{base}/thumb.png", cancel_event=ev
        )
        assert cancelled_quick["ok"] is False
        assert cancelled_quick.get("cancelled") is True
    finally:
        srv.shutdown()


def test_updater_atom_feed_picks_highest_version_and_canonical_links(
    tmp_path: Path, monkeypatch
) -> None:
    import http.server
    import sys
    import threading
    from app import api as api_mod
    from app import updater

    monkeypatch.setattr(updater, "APP_VERSION", "1.1.1")

    atom_xml = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Release notes</title>
  <entry>
    <id>tag:github.com,2008:Repository/1/v1.1.0</id>
    <updated>2026-12-14T05:00:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/RegulaR-CmD/Tierlist-maker/releases/tag/v1.1.0"/>
    <title>v1.1.0</title>
    <content type="html">&lt;p&gt;Re-released&lt;/p&gt;</content>
  </entry>
  <entry>
    <id>tag:github.com,2008:Repository/1/v1.1.2</id>
    <updated>2026-12-14T04:18:06Z</updated>
    <link rel="alternate" type="text/html" href="/RegulaR-CmD/Tierlist-maker/releases/tag/v1.1.2"/>
    <title>v1.1.2</title>
    <content type="html">&lt;p&gt;Fix update UI&lt;/p&gt;&lt;p&gt;Second line&lt;/p&gt;</content>
  </entry>
  <entry>
    <id>tag:github.com,2008:Repository/1/v1.1.1</id>
    <updated>2026-12-14T04:15:05Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/RegulaR-CmD/Tierlist-maker/releases/tag/v1.1.1"/>
    <title>v1.1.1</title>
    <content type="html">&lt;p&gt;Cleanup&lt;/p&gt;</content>
  </entry>
</feed>
""".encode("utf-8")

    class WebHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            base = f"http://127.0.0.1:{self.server.server_port}"
            if self.path == "/releases.atom":
                body = atom_xml.replace(
                    b"https://github.com/RegulaR-CmD/Tierlist-maker/releases/tag/v1.1.2",
                    f"{base}/releases/tag/v1.1.2".encode("utf-8"),
                ).replace(
                    b"/RegulaR-CmD/Tierlist-maker/releases/tag/v1.1.2",
                    f"{base}/releases/tag/v1.1.2".encode("utf-8"),
                )
                self.send_response(200)
                self.send_header("Content-Type", "application/atom+xml")
                self.end_headers()
                self.wfile.write(body)
            elif self.path == "/releases/expanded_assets/v1.1.2":
                html_body = (
                    '<ul>'
                    '<li class="Box-row"><a href="/RegulaR-CmD/Tierlist-maker/releases/download/v1.1.2/tierlist-maker-v1.1.2-macos.zip">mac</a><span>14.6 MB</span></li>'
                    '<li class="Box-row"><a href="/RegulaR-CmD/Tierlist-maker/releases/download/v1.1.2/tierlist-maker-v1.1.2-windows.zip">win</a><span>18.4 MB</span></li>'
                    '</ul>'
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.end_headers()
                self.wfile.write(html_body)
            else:
                self.send_response(404)
                self.end_headers()

        def log_message(self, format, *args):
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), WebHandler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        base = f"http://127.0.0.1:{srv.server_port}"
        info = updater.fetch_latest_release(repo_url=base)
        assert info["ok"] is True
        assert info["hasRelease"] is True
        assert info["tagName"] == "v1.1.2"
        assert info["latestVersion"] == "1.1.2"
        assert info["updateAvailable"] is True
        assert "Fix update UI" in info["notes"]
        assert "Second line" in info["notes"]
        expected_asset_name = (
            "tierlist-maker-v1.1.2-windows.zip"
            if sys.platform == "win32"
            else "tierlist-maker-v1.1.2-macos.zip"
        )
        assert info["asset"]["name"] == expected_asset_name
        assert info["asset"]["url"].endswith(expected_asset_name)
        assert info["asset"]["size"] > 0

        missing = updater.fetch_latest_release(repo_url=f"{base}/missing-repo")
        assert missing["ok"] is True
        assert missing["hasRelease"] is False

        # Verify open_release_url accepts canonical hyphenated repo URLs from Atom/GitHub
        opened: list[str] = []
        monkeypatch.setattr(api_mod.webbrowser, "open", lambda u: opened.append(u) or True)
        paths = PortablePaths.create(tmp_path / "ApiTest")
        bridge = api_mod.TierListApi(paths, PortableStorage(paths))
        canon_url = "https://github.com/RegulaR-CmD/Tierlist-maker/releases/tag/v1.1.2"
        bridge.open_release_url(canon_url)
        bridge.open_release_url("https://evil.example.com/phish")
        assert opened == [canon_url, updater.GITHUB_REPO_URL]
    finally:
        srv.shutdown()


def test_macos_app_bundle_keeps_data_outside_app_and_patches_plist(
    tmp_path: Path, monkeypatch
) -> None:
    import http.server
    import plistlib
    import sys
    import threading
    import zipfile
    import build_portable
    import main as main_mod
    from app import updater
    from app.paths import get_app_dir, get_bundle_dir

    pkg_dir = tmp_path / "MacPortable" / "Tierlist Maker"
    app_bundle = pkg_dir / "Tierlist Maker.app"
    macos_dir = app_bundle / "Contents" / "MacOS"
    frameworks_dir = app_bundle / "Contents" / "Frameworks"
    (frameworks_dir / "ui").mkdir(parents=True)
    macos_dir.mkdir(parents=True)
    mac_bin = macos_dir / "Tierlist Maker"
    mac_bin.write_bytes(b"BIN")

    plist_path = app_bundle / "Contents" / "Info.plist"
    with plist_path.open("wb") as fh:
        plistlib.dump({"CFBundleIdentifier": "Tierlist Maker", "CFBundleShortVersionString": "0.0.0"}, fh)

    patched = build_portable.patch_macos_info_plist(plist_path, version="1.1.5")
    assert " " not in str(patched["CFBundleIdentifier"])
    assert patched["CFBundleIdentifier"] == build_portable.MACOS_BUNDLE_ID
    assert patched["CFBundleShortVersionString"] == "1.1.5"
    assert plistlib.loads(plist_path.read_bytes())["CFBundleVersion"] == "1.1.5"

    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "_MEIPASS", str(frameworks_dir), raising=False)
    monkeypatch.setattr(sys, "executable", str(mac_bin))

    assert get_app_dir() == pkg_dir.resolve()
    assert get_bundle_dir() == frameworks_dir.resolve()
    paths = PortablePaths.create()
    assert paths.data_dir == (pkg_dir / "data").resolve()
    assert not (macos_dir / "data").exists()
    assert paths.ui_dir == (frameworks_dir / "ui").resolve()

    # Windowed stdio safeguard
    monkeypatch.setattr(sys, "stdout", None)
    main_mod._ensure_stdio()
    assert sys.stdout is not None
    try:
        sys.stdout.write("probe")
    finally:
        sys.stdout.close()

    # macOS updater script should target Tierlist Maker.app while preserving external data/
    mac_zip = tmp_path / "release_mac.zip"
    with zipfile.ZipFile(mac_zip, "w") as zf:
        zf.writestr("Tierlist Maker/Tierlist Maker.app/Contents/MacOS/Tierlist Maker", b"NEW_MAC_BIN")
        zf.writestr("Tierlist Maker/Tierlist Maker.app/Contents/Info.plist", b"plist")
    mac_zip_bytes = mac_zip.read_bytes()

    class ZipHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.end_headers()
            self.wfile.write(mac_zip_bytes)

        def log_message(self, format, *args):
            pass

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), ZipHandler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        script_info = updater.stage_and_prepare_updater(
            paths,
            f"http://127.0.0.1:{srv.server_port}/mac.zip",
            validate_url=False,
        )
        assert script_info["platform"] == "darwin"
        script_text = Path(script_info["scriptPath"]).read_text(encoding="utf-8")
        assert f'OLD_APP="{app_bundle.resolve()}"' in script_text
        assert f'TARGET_DATA="{paths.data_dir}"' in script_text
    finally:
        srv.shutdown()


def test_editor_data_persists_for_item_re_editing(tmp_path: Path) -> None:
    paths = PortablePaths.create(tmp_path / "EditorPersist")
    storage = PortableStorage(paths)

    thumb_url = process_quick_add_bytes(_make_png_bytes(80, 80, (10, 20, 30, 255)))
    src_url = process_quick_add_bytes(_make_png_bytes(160, 160, (200, 100, 50, 255)))
    editor_data = {
        "sourceImage": {"dataUrl": src_url, "width": 320, "height": 240},
        "crop": {"x": 40, "y": 20, "size": 200},
        "bgTransparent": True,
        "bgColor": "#ef4444",
        "text": "BOSS",
        "fontFamily": "Impact, Arial Black, sans-serif",
        "fontSize": 32,
        "bold": True,
        "italic": True,
        "textColor": "#ffff00",
        "strokeColor": "#111111",
        "strokeWidth": 4,
        "textOpacity": 85,
        "textX": 80,
        "textY": 120,
    }

    ws = {
        "itemsPerRow": 8,
        "tiers": [{"id": "t1", "name": "S", "color": "#FF7F7F", "itemIds": ["i1"]}],
        "items": {
            "i1": {
                "id": "i1",
                "dataUrl": thumb_url,
                "description": "Note",
                "editorData": editor_data,
            },
        },
        "unplacedItemIds": [],
    }

    storage.save_session(ws)
    restored = storage.load_session()
    assert restored["items"]["i1"]["editorData"] == editor_data

    cfg_without = build_config_payload(ws, "TemplateEdit", include_placements=False, config_id="ed1")
    storage.save_cached_config(cfg_without)
    cached_without = storage.load_cached_config("ed1")
    assert cached_without["state"]["items"]["i1"]["editorData"] == editor_data
    assert "description" not in cached_without["state"]["items"]["i1"]

    export_file = tmp_path / "ed_cfg.json"
    storage.export_config_to_file(cfg_without, export_file)
    imported = storage.import_config_from_file(export_file)
    assert imported["state"]["items"]["i1"]["editorData"] == editor_data






