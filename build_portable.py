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

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--onedir",
        "--windowed",
        "--name",
        "TierListMaker",
        "--add-data",
        ui_arg,
        str(root / "main.py"),
    ]
    print("Running:", " ".join(cmd))
    subprocess.check_call(cmd, cwd=str(root))
    print(f"Portable build ready in: {root / 'dist' / 'TierListMaker'}")


if __name__ == "__main__":
    main()
