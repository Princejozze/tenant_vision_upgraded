@echo off
rem Puts Tenant Vision online for someone far away: a Cloudflare quick tunnel to this laptop.
rem Double-click it. It starts the web server (tools\serve_web.mjs, landing/ on port 8086) and opens the tunnel.
rem The link is new every time this starts, and works only while this laptop is on, awake and online.
rem Close this window to take the link offline; the web server started here stops with it.
rem
rem What a visitor gets: the site and web app in landing/, plus the Flutter web build at /flutter/ when built.
rem The data stays in Supabase behind Row Level Security, so a visitor needs an account to see a dashboard.
rem
rem Google sign-in: Supabase sends people back only to addresses on its redirect allow-list, and falls back to
rem site_url (http://localhost:8085) otherwise. tools\tunnel_auth.mjs lists THIS run's exact link while the
rem window is open and takes it off when the tunnel stops; a wildcard would let any other tunnel catch sign-ins.
rem It needs a valid SUPABASE_ACCESS_TOKEN in .env. Password-reset emails still link to site_url.
title Tenant Vision - ONLINE (close this window to turn the link off)
cd /d "%~dp0"
set "PORT=8086"
set "LOCAL=http://127.0.0.1:%PORT%"
set "STARTED="

set "CF=%~dp0tools\cloudflared.exe"
if not exist "%CF%" for %%X in (cloudflared.exe) do set "CF=%%~$PATH:X"
if not defined CF (
  echo cloudflared.exe is missing. Put it in the tools folder of this project:
  echo   https://github.com/cloudflare/cloudflared/releases  ^(cloudflared-windows-amd64.exe, renamed^)
  pause
  exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed or not on PATH. Install Node 22 or newer from https://nodejs.org
  pause
  exit /b 1
)

rem One window at a time. Reusing another window's server looked convenient, but closing that window
rem then left this link with nothing behind it (every page failing) while the window still looked fine.
call :probe 1
if not errorlevel 1 (
  echo Tenant Vision is already being served on port %PORT% by another window.
  echo Close the other Tenant Vision windows first, then start this again.
  pause
  exit /b 1
)
echo Starting the web server on %LOCAL% ...
start "" /b node tools\serve_web.mjs --port=%PORT%
set "STARTED=1"
call :probe 20
if errorlevel 1 (
  echo.
  echo The web server did not start on port %PORT%. Read the messages above;
  echo if another program is using port %PORT%, close it, or change PORT at the top of this file.
  call :stopserver
  pause
  exit /b 1
)

echo.
echo The link appears below in a box: https://....trycloudflare.com
echo Send it privately. Close this window to turn the link off.
echo Keep this laptop awake and online while the visitor is using it.
echo.
rem Watches the log for this run's link and puts it on the Supabase redirect allow-list (see the top).
start "" /b node tools\tunnel_auth.mjs --watch tools\tunnel.log
rem http2 (TCP), not the default QUIC (UDP): on this connection QUIC kept timing out ("no recent network
rem activity") and every request during the reconnect failed with Cloudflare error 530 / 1033.
"%CF%" tunnel --no-autoupdate --protocol http2 --url %LOCAL% --logfile "%~dp0tools\tunnel.log"
echo.
echo The link is off.
node tools\tunnel_auth.mjs --remove
call :stopserver
pause
exit /b 0

rem ---- :probe N  ->  errorlevel 0 once the server answers, trying N times half a second apart.
rem It asks for a Tenant Vision file, so another program on the same port does not pass for the site.
:probe
powershell -NoProfile -Command "for ($i = 0; $i -lt %1; $i++) { try { $null = Invoke-WebRequest -Uri '%LOCAL%/assets/tv-config.js' -UseBasicParsing -TimeoutSec 3; exit 0 } catch { Start-Sleep -Milliseconds 500 } }; exit 1"
exit /b %errorlevel%

rem ---- :stopserver  ->  stops the web server this window started.
:stopserver
if not defined STARTED exit /b 0
for /f "tokens=5" %%P in ('netstat -ano ^| findstr /r /c:"127\.0\.0\.1:%PORT% .*LISTENING"') do taskkill /pid %%P /f >nul 2>nul
exit /b 0
