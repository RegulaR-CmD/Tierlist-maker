"""Portable Tier List Maker entry point."""

from __future__ import annotations

import ctypes
import sys

from app.paths import PortablePaths, enforce_portable_environment


def _set_windows_app_id() -> None:
    if sys.platform == "win32":
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(
                "TierListMaker.Portable.App"
            )
        except Exception:
            pass


def main() -> None:
    paths = PortablePaths.create()
    enforce_portable_environment(paths)
    _set_windows_app_id()

    import webview
    from app.api import TierListApi
    from app.storage import PortableStorage
    from app.updater import cleanup_stale_updates

    cleanup_stale_updates(paths)
    storage = PortableStorage(paths)
    api = TierListApi(paths, storage)

    index_file = paths.ui_dir / "index.html"
    if not index_file.exists():
        raise FileNotFoundError(f"UI entrypoint not found: {index_file}")

    icon_name = "icon.ico" if sys.platform == "win32" else "icon.png"
    icon_path = paths.ui_dir / "assets" / icon_name

    # Compute centered geometry on primary screen
    screens = webview.screens
    primary = screens[0] if screens else None
    if primary:
        win_w = min(1220, max(900, primary.width - 80))
        win_h = min(820, max(640, primary.height - 80))
        win_x = primary.x + max(0, (primary.width - win_w) // 2)
        win_y = primary.y + max(0, (primary.height - win_h) // 2)
    else:
        win_w, win_h, win_x, win_y = 1200, 800, None, None

    window = webview.create_window(
        title="Tierlist Maker",
        url=index_file.as_uri(),
        js_api=api,
        width=win_w,
        height=win_h,
        x=win_x,
        y=win_y,
        min_size=(900, 640),
        resizable=True,
        text_select=False,
        screen=primary,
    )
    api.attach_window(window)

    webview.start(
        private_mode=(sys.platform != "win32"),
        storage_path=str(paths.webview_dir),
        icon=str(icon_path) if icon_path.exists() else None,
        debug=False,
    )


if __name__ == "__main__":
    main()
