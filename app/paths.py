"""Portable path resolution ensuring all files remain inside the application folder."""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from pathlib import Path


def get_app_dir() -> Path:
    """Return the root folder containing the portable application."""
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        if sys.platform == "darwin":
            # In Foo.app/Contents/MacOS/Foo, store data/ beside Foo.app so
            # sealed _CodeSignature contents inside the .app bundle remain untouched.
            app_bundle = exe_dir.parent.parent
            if app_bundle.suffix == ".app":
                return app_bundle.parent
        return exe_dir
    return Path(__file__).resolve().parent.parent


def get_bundle_dir() -> Path:
    """Return directory containing bundled read-only resources (e.g. ui/)."""
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS).resolve()
    return get_app_dir()


@dataclass(frozen=True)
class PortablePaths:
    """All directories and files used by the application, rooted at app_dir."""

    app_dir: Path
    ui_dir: Path
    data_dir: Path
    settings_file: Path
    cache_dir: Path
    session_file: Path
    configs_cache_dir: Path
    runtime_dir: Path
    tmp_dir: Path
    webview_dir: Path

    @classmethod
    def create(cls, base_dir: Path | None = None) -> "PortablePaths":
        app_dir = (base_dir or get_app_dir()).resolve()
        bundle_dir = (base_dir or get_bundle_dir()).resolve()
        ui_dir = bundle_dir / "ui"
        if not ui_dir.exists():
            ui_dir = app_dir / "ui"
        data_dir = app_dir / "data"
        cache_dir = data_dir / "cache"
        configs_cache_dir = cache_dir / "configs"
        runtime_dir = data_dir / "runtime"
        tmp_dir = runtime_dir / "tmp"
        webview_dir = runtime_dir / "webview"

        instance = cls(
            app_dir=app_dir,
            ui_dir=ui_dir,
            data_dir=data_dir,
            settings_file=data_dir / "settings.json",
            cache_dir=cache_dir,
            session_file=cache_dir / "session.json",
            configs_cache_dir=configs_cache_dir,
            runtime_dir=runtime_dir,
            tmp_dir=tmp_dir,
            webview_dir=webview_dir,
        )
        instance.ensure_dirs()
        return instance

    def ensure_dirs(self) -> None:
        """Create required portable subdirectories inside the app folder."""
        for folder in (
            self.data_dir,
            self.cache_dir,
            self.configs_cache_dir,
            self.runtime_dir,
            self.tmp_dir,
            self.webview_dir,
        ):
            folder.mkdir(parents=True, exist_ok=True)


def enforce_portable_environment(paths: PortablePaths) -> None:
    """Redirect temporary/webview environment variables into the app folder."""
    tmp_str = str(paths.tmp_dir)
    os.environ["TMP"] = tmp_str
    os.environ["TEMP"] = tmp_str
    os.environ["TMPDIR"] = tmp_str
    os.environ["WEBVIEW2_USER_DATA_FOLDER"] = str(paths.webview_dir)
