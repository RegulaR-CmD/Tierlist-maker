"""Portable Tier List Maker entry point."""

from __future__ import annotations

import sys

from app.paths import PortablePaths, enforce_portable_environment


def main() -> None:
    paths = PortablePaths.create()
    enforce_portable_environment(paths)

    import webview
    from app.api import TierListApi
    from app.storage import PortableStorage

    storage = PortableStorage(paths)
    api = TierListApi(paths, storage)

    index_file = paths.ui_dir / "index.html"
    if not index_file.exists():
        raise FileNotFoundError(f"UI entrypoint not found: {index_file}")

    window = webview.create_window(
        title="Tier List Maker",
        url=index_file.as_uri(),
        js_api=api,
        width=1280,
        height=860,
        min_size=(900, 640),
        resizable=True,
        text_select=False,
    )
    api.attach_window(window)

    webview.start(
        private_mode=(sys.platform != "win32"),
        storage_path=str(paths.webview_dir),
        debug=False,
    )


if __name__ == "__main__":
    main()
