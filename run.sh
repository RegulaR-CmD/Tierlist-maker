#!/usr/bin/env bash
set -e
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if ! ".venv/bin/python" -c "import webview, PIL" >/dev/null 2>&1; then
    "$SCRIPT_DIR/build.sh"
fi

if ! ".venv/bin/python" main.py; then
    echo "Launch failed, running build.sh and retrying..."
    "$SCRIPT_DIR/build.sh"
    exec ".venv/bin/python" main.py
fi
