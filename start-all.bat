@echo off
setlocal
title SignAI Velocity - Launcher
color 0A

set "ROOT=%~dp0"

echo.
echo  SignAI Velocity - Starting All Servers
echo  =========================================
echo  Frontend:   http://localhost:5173
echo  Django API: http://localhost:8000
echo  FastAPI WS: http://localhost:8002
echo  API Bridge: http://localhost:3001
echo.

:: Django Backend
echo [1/4] Starting Django Backend...
if exist "%ROOT%backend\venv\Scripts\python.exe" (
    start "SignAI Django" cmd /k "cd /d %ROOT%backend && venv\Scripts\python.exe manage.py runserver 8000"
) else (
    start "SignAI Django" cmd /k "cd /d %ROOT%backend && python manage.py runserver 8000"
)

:: FastAPI WebSocket Server
echo [2/4] Starting FastAPI WebSocket Server...
if exist "%ROOT%sign_translator\venv\Scripts\python.exe" (
    start "SignAI FastAPI" cmd /k "cd /d %ROOT%sign_translator && venv\Scripts\python.exe ws_server.py"
) else (
    start "SignAI FastAPI" cmd /k "cd /d %ROOT%sign_translator && python ws_server.py"
)

:: API Bridge
echo [3/4] Starting API Bridge...
start "SignAI Bridge" cmd /k "cd /d %ROOT%api-server && node server.js"

:: Vite Frontend
echo [4/4] Starting Frontend...
start "SignAI Frontend" cmd /k "cd /d %ROOT%frontend && npm run dev"

echo.
echo Waiting 8 seconds for servers to start...
timeout /t 8 /nobreak

echo Opening browser...
start "" "http://localhost:5173"

echo.
echo Done! All servers are running in separate windows.
echo You can close this window now.
timeout /t 3 /nobreak
