@echo off
setlocal
cd /d "%~dp0"

".venv\Scripts\python.exe" -c "import webview, PIL" >nul 2>&1
if errorlevel 1 (
    call "%~dp0build.bat"
    if errorlevel 1 exit /b 1
)

if exist ".venv\Scripts\pythonw.exe" (
    start "" ".venv\Scripts\pythonw.exe" main.py
) else (
    ".venv\Scripts\python.exe" main.py
    if errorlevel 1 (
        call "%~dp0build.bat"
        if errorlevel 1 exit /b 1
        ".venv\Scripts\python.exe" main.py
    )
)
