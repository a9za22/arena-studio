@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
  echo [arena-studio] Node.js not found. Install Node.js ^>= 22.13 first.
  exit /b 1
)
node -e "const v=process.versions.node.split('.').map(Number);process.exit((v[0]>22||(v[0]===22&&v[1]>=13))?0:1)"
if errorlevel 1 (
  echo [arena-studio] Node.js ^>= 22.13 is required. Current version:
  node -v
  exit /b 1
)

if not defined DATA_DIR set "DATA_DIR=%CD%\data"
if not defined HOST set "HOST=127.0.0.1"
if not defined PORT set "PORT=3000"
if not exist "%DATA_DIR%" mkdir "%DATA_DIR%"

echo [arena-studio] Project root : %CD%
echo [arena-studio] DATA_DIR     : %DATA_DIR%
echo [arena-studio] Console URL  : http://%HOST%:%PORT%/  (use 127.0.0.1 or LAN IP when HOST=0.0.0.0)
echo [arena-studio] Starting server... (Ctrl+C to stop)

node server/server.mjs
exit /b %ERRORLEVEL%
