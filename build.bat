@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

if not exist "data\runtime\tmp" mkdir "data\runtime\tmp" >nul 2>&1
set "TMP=%CD%\data\runtime\tmp"
set "TEMP=%CD%\data\runtime\tmp"

set "NEED_VENV=0"
if not exist ".venv\Scripts\python.exe" set "NEED_VENV=1"
if "!NEED_VENV!"=="0" (
    ".venv\Scripts\python.exe" -c "import sys" >nul 2>&1
    if errorlevel 1 set "NEED_VENV=1"
)

if "!NEED_VENV!"=="1" (
    set "SYS_PY="
    python -c "import sys" >nul 2>&1
    if not errorlevel 1 (
        set "SYS_PY=python"
    ) else (
        py -3 -c "import sys" >nul 2>&1
        if not errorlevel 1 (
            set "SYS_PY=py -3"
        )
    )

    if not defined SYS_PY (
        echo Python 3 is not installed or not in PATH.
        echo Install Python 3 from https://www.python.org/ and try again.
        pause
        exit /b 1
    )

    echo Creating virtual environment in .venv...
    !SYS_PY! -m venv --clear .venv
    if errorlevel 1 (
        echo Failed to create virtual environment .venv.
        pause
        exit /b 1
    )
)

echo Installing dependencies into .venv...
".venv\Scripts\python.exe" -m pip install --no-cache-dir -r requirements.txt
if errorlevel 1 (
    echo Failed to install dependencies from requirements.txt.
    pause
    exit /b 1
)

echo Build completed successfully.
exit /b 0
