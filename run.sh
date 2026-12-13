#!/usr/bin/env bash
set -e
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

mkdir -p "$SCRIPT_DIR/data/runtime/tmp"
export TMPDIR="$SCRIPT_DIR/data/runtime/tmp"

if [ ! -x ".venv/bin/python" ]; then
    if command -v python3 >/dev/null 2>&1; then
        SYS_PY=python3
    elif command -v python >/dev/null 2>&1; then
        SYS_PY=python
    else
        echo "Python 3 not found. Please install Python 3 and try again." >&2
        exit 1
    fi

    echo "Creating virtual environment in .venv..."
    "$SYS_PY" -m venv .venv
fi

if ! ".venv/bin/python" -c "import webview, PIL" >/dev/null 2>&1; then
    echo "Installing dependencies into .venv..."
    ".venv/bin/python" -m pip install --no-cache-dir -r requirements.txt
fi

exec ".venv/bin/python" main.py
