@echo off
rem ML Process Lab - Windows launcher (ASCII only: cmd.exe misreads UTF-8 Japanese)
setlocal
set ROOT=%~dp0
where uv >nul 2>nul || (echo [ERROR] uv not found. See README.md & pause & exit /b 1)
where npm >nul 2>nul || (echo [ERROR] Node.js not found. See README.md & pause & exit /b 1)
pushd "%ROOT%backend" & uv sync -q & popd
rem npm install only on first run or when package.json gained new packages
pushd "%ROOT%frontend" & (call npm ls --depth=0 >nul 2>nul || call npm install) & popd
start "ML Process Lab - backend (close to stop)" /d "%ROOT%backend" cmd /k uv run uvicorn server:app --host 127.0.0.1 --port 8100
echo [wait] Starting backend ...
for /l %%i in (1,1,60) do (
  curl -s -o nul http://127.0.0.1:8100/api/health && goto ready
  ping -n 2 127.0.0.1 >nul
)
echo [ERROR] Backend did not start. Check the backend window.
pause & exit /b 1
:ready
start "" http://localhost:5180
start "ML Process Lab - frontend (close to stop)" /d "%ROOT%frontend" cmd /k npx vite --port 5180
