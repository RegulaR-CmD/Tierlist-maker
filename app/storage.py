"""Portable JSON storage for settings, auto-cached session, and tier list configurations."""

from __future__ import annotations

import json
import re
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.image_ops import ITEM_MASTER_SIZE, normalize_item_data_url
from app.paths import PortablePaths

DEFAULT_TIERS = [
    {"id": "tier-s", "name": "S", "color": "#FF7F7F", "itemIds": []},
    {"id": "tier-a", "name": "A", "color": "#FFBF7F", "itemIds": []},
    {"id": "tier-b", "name": "B", "color": "#FFDF7F", "itemIds": []},
    {"id": "tier-c", "name": "C", "color": "#FFFF7F", "itemIds": []},
    {"id": "tier-d", "name": "D", "color": "#BFFF7F", "itemIds": []},
]

DEFAULT_SETTINGS = {
    "theme": "dark",
    "itemsPerRow": 8,
    "lastDirectory": "",
}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _safe_id(raw_id: str | None) -> str:
    if raw_id:
        cleaned = re.sub(r"[^a-zA-Z0-9_-]", "", raw_id)
        if cleaned:
            return cleaned
    return f"cfg-{uuid.uuid4().hex[:12]}"


_WRITE_LOCK = threading.Lock()


def _atomic_write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, indent=2)
    with _WRITE_LOCK:
        tmp_path = path.with_name(f"{path.name}.{threading.get_ident()}.tmp")
        tmp_path.write_text(text, encoding="utf-8")
        tmp_path.replace(path)


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def default_workspace_state(items_per_row: int = 8) -> dict[str, Any]:
    return {
        "itemsPerRow": max(1, min(24, int(items_per_row))),
        "tiers": [dict(t, itemIds=[]) for t in DEFAULT_TIERS],
        "items": {},
        "unplacedItemIds": [],
    }


def _clamp_int(val: Any, default: int, lo: int, hi: int) -> int:
    try:
        return max(lo, min(hi, int(round(float(val)))))
    except (TypeError, ValueError):
        return default


def _normalize_editor_data(raw: Any) -> dict[str, Any] | None:
    """Validate and normalize persisted item editor metadata for re-editing."""
    if not isinstance(raw, dict):
        return None

    source_out: dict[str, Any] | None = None
    raw_src = raw.get("sourceImage")
    if isinstance(raw_src, dict):
        src_url = str(raw_src.get("dataUrl") or "").strip()
        if src_url:
            source_out = {
                "dataUrl": src_url,
                "width": _clamp_int(raw_src.get("width"), ITEM_MASTER_SIZE, 1, 10000),
                "height": _clamp_int(raw_src.get("height"), ITEM_MASTER_SIZE, 1, 10000),
            }

    raw_crop = raw.get("crop") if isinstance(raw.get("crop"), dict) else {}
    crop_out = {
        "x": _clamp_int(raw_crop.get("x"), 0, 0, 10000),
        "y": _clamp_int(raw_crop.get("y"), 0, 0, 10000),
        "size": _clamp_int(raw_crop.get("size"), ITEM_MASTER_SIZE, 16, 10000),
    }

    return {
        "sourceImage": source_out,
        "crop": crop_out,
        "bgTransparent": bool(raw.get("bgTransparent", False)),
        "bgColor": str(raw.get("bgColor") or "#1e222e"),
        "text": str(raw.get("text") if raw.get("text") is not None else ""),
        "fontFamily": str(raw.get("fontFamily") or "Inter, Segoe UI, Arial, sans-serif"),
        "fontSize": _clamp_int(raw.get("fontSize"), 24, 8, 96),
        "bold": bool(raw.get("bold", True)),
        "italic": bool(raw.get("italic", False)),
        "textColor": str(raw.get("textColor") or "#ffffff"),
        "strokeColor": str(raw.get("strokeColor") or "#000000"),
        "strokeWidth": _clamp_int(raw.get("strokeWidth"), 3, 0, 30),
        "textOpacity": _clamp_int(raw.get("textOpacity"), 100, 0, 100),
        "textX": _clamp_int(raw.get("textX"), ITEM_MASTER_SIZE // 2, 0, ITEM_MASTER_SIZE),
        "textY": _clamp_int(raw.get("textY"), ITEM_MASTER_SIZE // 2, 0, ITEM_MASTER_SIZE),
    }


def _items_to_dict(items_field: Any, normalize_images: bool = False) -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    if isinstance(items_field, dict):
        iterable = items_field.values()
    elif isinstance(items_field, list):
        iterable = items_field
    else:
        return result

    for entry in iterable:
        if not isinstance(entry, dict):
            continue
        item_id = str(entry.get("id") or "").strip()
        data_url = str(entry.get("dataUrl") or "").strip()
        if not item_id or not data_url:
            continue
        if normalize_images:
            data_url = normalize_item_data_url(data_url, ITEM_MASTER_SIZE)
        item_entry: dict[str, Any] = {
            "id": item_id,
            "dataUrl": data_url,
        }
        description = str(entry.get("description") or "").strip()
        if description:
            item_entry["description"] = description
        editor_data = _normalize_editor_data(entry.get("editorData"))
        if editor_data is not None:
            item_entry["editorData"] = editor_data
        result[item_id] = item_entry
    return result


def normalize_workspace_state(raw: Any, normalize_images: bool = False) -> dict[str, Any]:
    """Validate and normalize a workspace or imported config into live workspace state."""
    if not isinstance(raw, dict):
        return default_workspace_state()

    items_per_row = raw.get("itemsPerRow", 8)
    try:
        items_per_row = max(1, min(24, int(items_per_row)))
    except (TypeError, ValueError):
        items_per_row = 8

    items_map = _items_to_dict(raw.get("items"), normalize_images=normalize_images)

    raw_tiers = raw.get("tiers")
    if not isinstance(raw_tiers, list):
        raw_tiers = [dict(t, itemIds=[]) for t in DEFAULT_TIERS]

    seen_placed: set[str] = set()
    tiers: list[dict[str, Any]] = []
    for idx, t in enumerate(raw_tiers):
        if not isinstance(t, dict):
            continue
        tier_id = str(t.get("id") or f"tier-{idx}-{uuid.uuid4().hex[:6]}")
        name = str(t.get("name") if t.get("name") is not None else f"T{idx + 1}")
        color = str(t.get("color") or "#FF7F7F")
        raw_ids = t.get("itemIds") if isinstance(t.get("itemIds"), list) else []
        valid_ids: list[str] = []
        for item_id in raw_ids:
            sid = str(item_id)
            if sid in items_map and sid not in seen_placed:
                valid_ids.append(sid)
                seen_placed.add(sid)
        tiers.append({
            "id": tier_id,
            "name": name,
            "color": color,
            "itemIds": valid_ids,
        })

    raw_unplaced = raw.get("unplacedItemIds") if isinstance(raw.get("unplacedItemIds"), list) else []
    unplaced_ids: list[str] = []
    seen_unplaced: set[str] = set()
    for item_id in raw_unplaced:
        sid = str(item_id)
        if sid in items_map and sid not in seen_placed and sid not in seen_unplaced:
            unplaced_ids.append(sid)
            seen_unplaced.add(sid)

    for sid in items_map:
        if sid not in seen_placed and sid not in seen_unplaced:
            unplaced_ids.append(sid)
            seen_unplaced.add(sid)

    return {
        "itemsPerRow": items_per_row,
        "tiers": tiers,
        "items": items_map,
        "unplacedItemIds": unplaced_ids,
    }


def build_config_payload(
    state: dict[str, Any],
    name: str,
    include_placements: bool,
    config_id: str | None = None,
) -> dict[str, Any]:
    """Create a portable configuration JSON payload from workspace state."""
    normalized = normalize_workspace_state(state, normalize_images=False)
    clean_name = name.strip() or "Без названия"
    cfg_id = _safe_id(config_id)
    include_placements_bool = bool(include_placements)

    tiers_out: list[dict[str, Any]] = []
    ordered_all_ids: list[str] = []

    for tier in normalized["tiers"]:
        tier_items = list(tier["itemIds"])
        ordered_all_ids.extend(tier_items)
        tiers_out.append({
            "id": tier["id"],
            "name": tier["name"],
            "color": tier["color"],
            "itemIds": tier_items if include_placements_bool else [],
        })

    for uid in normalized["unplacedItemIds"]:
        if uid not in ordered_all_ids:
            ordered_all_ids.append(uid)
    for sid in normalized["items"]:
        if sid not in ordered_all_ids:
            ordered_all_ids.append(sid)

    if include_placements_bool:
        unplaced_out = list(normalized["unplacedItemIds"])
    else:
        unplaced_out = ordered_all_ids

    items_list: list[dict[str, Any]] = []
    for sid in ordered_all_ids:
        item = normalized["items"].get(sid)
        if not item:
            continue
        if include_placements_bool:
            items_list.append(dict(item))
        else:
            bare_item: dict[str, Any] = {"id": item["id"], "dataUrl": item["dataUrl"]}
            if "editorData" in item:
                bare_item["editorData"] = item["editorData"]
            items_list.append(bare_item)

    return {
        "schemaVersion": 1,
        "id": cfg_id,
        "name": clean_name,
        "updatedAt": _utc_now_iso(),
        "includePlacements": include_placements_bool,
        "itemsPerRow": normalized["itemsPerRow"],
        "tiers": tiers_out,
        "items": items_list,
        "unplacedItemIds": unplaced_out,
    }


def config_metadata(payload: dict[str, Any]) -> dict[str, Any]:
    tiers = payload.get("tiers") or []
    items = payload.get("items") or []
    return {
        "id": payload.get("id", ""),
        "name": payload.get("name", "Без названия"),
        "updatedAt": payload.get("updatedAt", ""),
        "includePlacements": bool(payload.get("includePlacements", False)),
        "itemsPerRow": int(payload.get("itemsPerRow", 8)),
        "tierCount": len(tiers),
        "itemCount": len(items) if isinstance(items, (list, dict)) else 0,
        "tierColors": [str(t.get("color", "#FF7F7F")) for t in tiers[:8] if isinstance(t, dict)],
    }


class PortableStorage:
    """Handles all local reading/writing strictly inside PortablePaths."""

    def __init__(self, paths: PortablePaths) -> None:
        self.paths = paths
        self.paths.ensure_dirs()

    def load_settings(self) -> dict[str, Any]:
        if self.paths.settings_file.exists():
            try:
                data = _read_json(self.paths.settings_file)
                if isinstance(data, dict):
                    theme = data.get("theme", "dark")
                    if theme not in ("dark", "light"):
                        theme = "dark"
                    items_per_row = data.get("itemsPerRow", 8)
                    try:
                        items_per_row = max(1, min(24, int(items_per_row)))
                    except (TypeError, ValueError):
                        items_per_row = 8
                    last_dir = str(data.get("lastDirectory") or "")
                    return {
                        "theme": theme,
                        "itemsPerRow": items_per_row,
                        "lastDirectory": last_dir,
                    }
            except Exception:
                pass
        return dict(DEFAULT_SETTINGS)

    def save_settings(self, settings: dict[str, Any]) -> dict[str, Any]:
        existing = self.load_settings() if self.paths.settings_file.exists() else dict(DEFAULT_SETTINGS)
        theme = settings.get("theme", existing.get("theme", "dark"))
        if theme not in ("dark", "light"):
            theme = "dark"
        try:
            items_per_row = max(
                1,
                min(24, int(settings.get("itemsPerRow", existing.get("itemsPerRow", 8)))),
            )
        except (TypeError, ValueError):
            items_per_row = 8
        last_dir = (
            str(settings["lastDirectory"])
            if "lastDirectory" in settings
            else str(existing.get("lastDirectory") or "")
        )
        clean = {
            "theme": theme,
            "itemsPerRow": items_per_row,
            "lastDirectory": last_dir,
        }
        _atomic_write_json(self.paths.settings_file, clean)
        return clean

    def load_session(self) -> dict[str, Any]:
        settings = self.load_settings()
        if self.paths.session_file.exists():
            try:
                raw = _read_json(self.paths.session_file)
                return normalize_workspace_state(raw, normalize_images=False)
            except Exception:
                pass
        return default_workspace_state(settings["itemsPerRow"])

    def save_session(self, state: dict[str, Any]) -> None:
        normalized = normalize_workspace_state(state, normalize_images=False)
        _atomic_write_json(self.paths.session_file, normalized)

    def _config_path(self, config_id: str) -> Path:
        safe = _safe_id(config_id)
        return self.paths.configs_cache_dir / f"{safe}.json"

    def save_cached_config(self, payload: dict[str, Any]) -> dict[str, Any]:
        cfg_id = _safe_id(payload.get("id"))
        payload["id"] = cfg_id
        if not payload.get("updatedAt"):
            payload["updatedAt"] = _utc_now_iso()
        _atomic_write_json(self._config_path(cfg_id), payload)
        return config_metadata(payload)

    def list_cached_configs(self) -> list[dict[str, Any]]:
        configs: list[dict[str, Any]] = []
        if not self.paths.configs_cache_dir.exists():
            return configs
        for file_path in self.paths.configs_cache_dir.glob("*.json"):
            try:
                raw = _read_json(file_path)
                if isinstance(raw, dict):
                    if not raw.get("id"):
                        raw["id"] = file_path.stem
                    configs.append(config_metadata(raw))
            except Exception:
                continue
        configs.sort(key=lambda c: c.get("updatedAt", ""), reverse=True)
        return configs

    def load_cached_config(self, config_id: str) -> dict[str, Any]:
        path = self._config_path(config_id)
        if not path.exists():
            raise FileNotFoundError(f"Cached configuration '{config_id}' not found")
        raw = _read_json(path)
        ws = normalize_workspace_state(raw, normalize_images=False)
        return {
            "meta": config_metadata(raw),
            "state": ws,
        }

    def delete_cached_config(self, config_id: str) -> bool:
        path = self._config_path(config_id)
        if path.exists():
            path.unlink()
            return True
        return False

    def export_config_to_file(self, payload: dict[str, Any], target_path: str | Path) -> Path:
        dest = Path(target_path)
        _atomic_write_json(dest, payload)
        return dest

    def import_config_from_file(self, source_path: str | Path) -> dict[str, Any]:
        src = Path(source_path)
        raw = _read_json(src)
        if not isinstance(raw, dict) or "tiers" not in raw:
            raise ValueError("Некорректный файл конфигурации тирлиста")
        ws = normalize_workspace_state(raw, normalize_images=True)
        include_placements = bool(
            raw.get("includePlacements", any(len(t["itemIds"]) > 0 for t in ws["tiers"]))
        )
        name = str(raw.get("name") or src.stem)
        payload = build_config_payload(
            ws,
            name=name,
            include_placements=include_placements,
            config_id=raw.get("id") or None,
        )
        meta = self.save_cached_config(payload)
        return {
            "meta": meta,
            "state": normalize_workspace_state(payload, normalize_images=False),
        }
