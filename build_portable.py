"""Build a standalone single-folder (--onedir) portable distribution using PyInstaller."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path


def main() -> None:
    root = Path(__file__).resolve().parent
    sep = ";" if os.name == "nt" else ":"
    ui_arg = f"{root / 'ui'}{sep}ui"
    icon_file = root / "ui" / "assets" / ("icon.ico" if os.name == "nt" else "icon.png")

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--onedir",
        "--windowed",
        "--name",
        "TierListMaker",
        *(["--icon", str(icon_file)] if icon_file.exists() else []),
        "--add-data",
        ui_arg,
        str(root / "main.py"),
    ]
    print("Running:", " ".join(cmd))
    subprocess.check_call(cmd, cwd=str(root))
    print(f"Portable build ready in: {root / 'dist' / 'TierListMaker'}")


if __name__ == "__main__":
    main()
