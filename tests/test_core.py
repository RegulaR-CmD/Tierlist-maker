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


