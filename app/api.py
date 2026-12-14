"""PyWebView JS-to-Python API bridge."""

from __future__ import annotations

import base64
import os
import sys
import threading
import uuid
import webbrowser
from pathlib import Path
from typing import Any

import webview

from app.image_ops import (
    ITEM_MASTER_SIZE,
    decode_data_url,
    load_image_file_for_editor,
    load_image_for_editor,
    process_quick_add_bytes,
    process_quick_add_file,
)
from app.paths import PortablePaths
from app.storage import PortableStorage, build_config_payload, default_workspace_state
from app.updater import (
    fetch_latest_release,
    launch_updater_script,
    stage_and_prepare_updater,
)
from app.version import APP_VERSION, GITHUB_OWNER, GITHUB_REPO_URL
from app.web_search import (
    download_image_for_editor,
    download_image_for_quick_add,
    search_images,
)


def _new_item_id() -> str:
    return f"item-{uuid.uuid4().hex[:12]}"


def _normalize_dialog_paths(result: Any) -> list[str]:
    if not result:
        return []
    if isinstance(result, str):
        return [result]
    return [str(p) for p in result if p]


def _decode_raw_payload(payload: str) -> bytes:
    if "," in payload and payload.startswith("data:"):
        return decode_data_url(payload)
    return base64.b64decode(payload)


class TierListApi:
    """Exposed to the frontend as window.pywebview.api."""

    def __init__(self, paths: PortablePaths, storage: PortableStorage) -> None:
        self.paths = paths
        self.storage = storage
        self._window: webview.Window | None = None
        self._web_download_lock = threading.Lock()
        self._web_cancel_event: threading.Event | None = None

    def attach_window(self, window: webview.Window) -> None:
        self._window = window

    def _require_window(self) -> webview.Window:
        if self._window is None:
            raise RuntimeError("Окно приложения ещё не инициализировано")
        return self._window

    def _get_initial_directory(self) -> str:
        settings = self.storage.load_settings()
        last_dir = str(settings.get("lastDirectory") or "").strip()
        if last_dir and Path(last_dir).is_dir():
            return last_dir
        return str(self.paths.app_dir)

    def _remember_directory(self, selected_path: str | Path) -> None:
        try:
            parent = Path(selected_path).resolve().parent
            if parent.is_dir():
                self.storage.save_settings({"lastDirectory": str(parent)})
        except Exception:
            pass

    def get_initial_data(self) -> dict[str, Any]:
        settings = self.storage.load_settings()
        session = self.storage.load_session()
        cached_configs = self.storage.list_cached_configs()
        return {
            "settings": settings,
            "session": session,
            "cachedConfigs": cached_configs,
            "itemMasterSize": ITEM_MASTER_SIZE,
            "appDir": str(self.paths.app_dir),
            "appVersion": APP_VERSION,
            "isFrozen": bool(getattr(sys, "frozen", False)),
            "repoUrl": GITHUB_REPO_URL,
        }

    def save_settings(self, settings: dict[str, Any]) -> dict[str, Any]:
        return self.storage.save_settings(settings)

    def save_session(self, state: dict[str, Any]) -> dict[str, Any]:
        self.storage.save_session(state)
        return {"ok": True}

    def reset_workspace(self) -> dict[str, Any]:
        default_state = default_workspace_state(8)
        self.storage.save_session(default_state)
        settings = self.storage.load_settings()
        settings["itemsPerRow"] = 8
        saved_settings = self.storage.save_settings(settings)
        return {"ok": True, "state": default_state, "settings": saved_settings}

    def pick_and_quick_add_images(self) -> dict[str, Any]:
        win = self._require_window()
        selected = win.create_file_dialog(
            webview.FileDialog.OPEN,
            directory=self._get_initial_directory(),
            allow_multiple=True,
            file_types=("Изображения (*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif)",),
        )
        paths = _normalize_dialog_paths(selected)
        if not paths:
            return {"cancelled": True, "items": [], "errors": []}
        self._remember_directory(paths[0])

        items: list[dict[str, str]] = []
        errors: list[str] = []
        for file_path in paths:
            try:
                data_url = process_quick_add_file(file_path, target_size=ITEM_MASTER_SIZE)
                items.append({"id": _new_item_id(), "dataUrl": data_url})
            except Exception as exc:
                errors.append(f"{Path(file_path).name}: {exc}")

        return {"cancelled": False, "items": items, "errors": errors}

    def quick_add_from_bytes(self, filename: str, payload: str) -> dict[str, Any]:
        try:
            raw_bytes = _decode_raw_payload(payload)
            data_url = process_quick_add_bytes(raw_bytes, target_size=ITEM_MASTER_SIZE)
            return {"ok": True, "item": {"id": _new_item_id(), "dataUrl": data_url}}
        except Exception as exc:
            return {"ok": False, "error": f"{filename}: {exc}"}

    def pick_image_for_editor(self) -> dict[str, Any]:
        win = self._require_window()
        selected = win.create_file_dialog(
            webview.FileDialog.OPEN,
            directory=self._get_initial_directory(),
            allow_multiple=False,
            file_types=("Изображения (*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif)",),
        )
        paths = _normalize_dialog_paths(selected)
        if not paths:
            return {"cancelled": True}
        self._remember_directory(paths[0])
        image_info = load_image_file_for_editor(paths[0])
        return {"cancelled": False, "image": image_info}

    def load_image_bytes_for_editor(self, payload: str) -> dict[str, Any]:
        try:
            raw_bytes = _decode_raw_payload(payload)
            return {"ok": True, "image": load_image_for_editor(raw_bytes)}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def save_config_to_cache(
        self,
        state: dict[str, Any],
        name: str,
        include_placements: bool,
        config_id: str | None = None,
    ) -> dict[str, Any]:
        payload = build_config_payload(
            state=state,
            name=name,
            include_placements=include_placements,
            config_id=config_id,
        )
        meta = self.storage.save_cached_config(payload)
        return {
            "ok": True,
            "meta": meta,
            "cachedConfigs": self.storage.list_cached_configs(),
        }

    def list_cached_configs(self) -> list[dict[str, Any]]:
        return self.storage.list_cached_configs()

    def load_cached_config(self, config_id: str) -> dict[str, Any]:
        loaded = self.storage.load_cached_config(config_id)
        self.storage.save_session(loaded["state"])
        return {"ok": True, **loaded}

    def delete_cached_config(self, config_id: str) -> dict[str, Any]:
        deleted = self.storage.delete_cached_config(config_id)
        return {
            "ok": deleted,
            "cachedConfigs": self.storage.list_cached_configs(),
        }

    def export_config_dialog(
        self,
        state: dict[str, Any],
        name: str,
        include_placements: bool,
    ) -> dict[str, Any]:
        win = self._require_window()
        safe_filename = (name.strip() or "tierlist-config").replace(" ", "_")
        if not safe_filename.lower().endswith(".json"):
            safe_filename += ".json"

        selected = win.create_file_dialog(
            webview.FileDialog.SAVE,
            directory=self._get_initial_directory(),
            save_filename=safe_filename,
            file_types=("Конфигурация тирлиста (*.json)",),
        )
        paths = _normalize_dialog_paths(selected)
        if not paths:
            return {"cancelled": True}

        target_path = Path(paths[0])
        if target_path.suffix.lower() != ".json":
            target_path = target_path.with_suffix(".json")

        payload = build_config_payload(
            state=state,
            name=name,
            include_placements=include_placements,
        )
        saved = self.storage.export_config_to_file(payload, target_path)
        self._remember_directory(saved)
        return {"cancelled": False, "path": str(saved)}

    def export_cached_config_dialog(self, config_id: str) -> dict[str, Any]:
        win = self._require_window()
        cfg_path = self.storage._config_path(config_id)
        if not cfg_path.exists():
            raise FileNotFoundError("Конфигурация не найдена в кэше")
        loaded = self.storage.load_cached_config(config_id)
        raw_payload = self.storage._config_path(config_id).read_text(encoding="utf-8")
        name = loaded["meta"].get("name", "tierlist-config")
        safe_filename = (name.strip() or "tierlist-config").replace(" ", "_") + ".json"

        selected = win.create_file_dialog(
            webview.FileDialog.SAVE,
            directory=self._get_initial_directory(),
            save_filename=safe_filename,
            file_types=("Конфигурация тирлиста (*.json)",),
        )
        paths = _normalize_dialog_paths(selected)
        if not paths:
            return {"cancelled": True}

        target_path = Path(paths[0])
        if target_path.suffix.lower() != ".json":
            target_path = target_path.with_suffix(".json")
        target_path.write_text(raw_payload, encoding="utf-8")
        self._remember_directory(target_path)
        return {"cancelled": False, "path": str(target_path)}

    def import_config_dialog(self) -> dict[str, Any]:
        win = self._require_window()
        selected = win.create_file_dialog(
            webview.FileDialog.OPEN,
            directory=self._get_initial_directory(),
            allow_multiple=False,
            file_types=("Конфигурация тирлиста (*.json)",),
        )
        paths = _normalize_dialog_paths(selected)
        if not paths:
            return {"cancelled": True}

        imported = self.storage.import_config_from_file(paths[0])
        self._remember_directory(paths[0])
        self.storage.save_session(imported["state"])
        return {
            "cancelled": False,
            **imported,
            "cachedConfigs": self.storage.list_cached_configs(),
        }

    def export_png_dialog(self, png_data_url: str) -> dict[str, Any]:
        win = self._require_window()
        selected = win.create_file_dialog(
            webview.FileDialog.SAVE,
            directory=self._get_initial_directory(),
            save_filename="tierlist.png",
            file_types=("PNG изображение (*.png)",),
        )
        paths = _normalize_dialog_paths(selected)
        if not paths:
            return {"cancelled": True}

        target_path = Path(paths[0])
        if target_path.suffix.lower() != ".png":
            target_path = target_path.with_suffix(".png")

        png_bytes = decode_data_url(png_data_url)
        target_path.write_bytes(png_bytes)
        self._remember_directory(target_path)
        return {"cancelled": False, "path": str(target_path)}

    def check_for_updates(self) -> dict[str, Any]:
        return fetch_latest_release()

    def apply_update(self, download_url: str) -> dict[str, Any]:
        win = self._require_window()
        try:
            script_info = stage_and_prepare_updater(self.paths, str(download_url or ""))
            launch_updater_script(script_info)

            def _close_for_update() -> None:
                try:
                    win.destroy()
                except Exception:
                    os._exit(0)

            threading.Timer(0.25, _close_for_update).start()
            return {"ok": True}
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    def open_release_url(self, url: str) -> dict[str, Any]:
        target = str(url or GITHUB_REPO_URL).strip()
        allowed_owner_prefix = f"https://github.com/{GITHUB_OWNER.lower()}/"
        if not target.lower().startswith(allowed_owner_prefix):
            target = GITHUB_REPO_URL
        webbrowser.open(target)
        return {"ok": True}

    def search_web_images(self, query: str, offset: int = 1) -> dict[str, Any]:
        return search_images(query=query, offset=offset)

    def _begin_web_download(self) -> threading.Event:
        with self._web_download_lock:
            if self._web_cancel_event is not None:
                self._web_cancel_event.set()
            ev = threading.Event()
            self._web_cancel_event = ev
            return ev

    def _end_web_download(self, ev: threading.Event) -> None:
        with self._web_download_lock:
            if self._web_cancel_event is ev:
                self._web_cancel_event = None

    def cancel_web_download(self) -> dict[str, Any]:
        with self._web_download_lock:
            if self._web_cancel_event is not None:
                self._web_cancel_event.set()
        return {"ok": True}

    def download_web_image_for_editor(
        self, image_url: str, fallback_url: str = ""
    ) -> dict[str, Any]:
        ev = self._begin_web_download()
        try:
            return download_image_for_editor(
                image_url=image_url, fallback_url=fallback_url, cancel_event=ev
            )
        finally:
            self._end_web_download(ev)

    def quick_add_web_image(
        self, image_url: str, fallback_url: str = ""
    ) -> dict[str, Any]:
        ev = self._begin_web_download()
        try:
            res = download_image_for_quick_add(
                image_url=image_url, fallback_url=fallback_url, cancel_event=ev
            )
            if not res.get("ok"):
                return res
            return {
                "ok": True,
                "item": {"id": _new_item_id(), "dataUrl": res["dataUrl"]},
                "usedFallback": res.get("usedFallback", False),
            }
        finally:
            self._end_web_download(ev)
