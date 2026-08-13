# SignAI Velocity - Start All Servers (PowerShell)
# Run this script in PowerShell: .\start.ps1

Write-Host ""
Write-Host "  ╔══════════════════════════════════════════════════╗" -ForegroundColor Cyan
Write-Host "  ║      SignAI Velocity — Starting All Servers      ║" -ForegroundColor Cyan
Write-Host "  ╚══════════════════════════════════════════════════╝" -ForegroundColor Cyan
Write-Host ""

$root = Split-Path -Parent $MyInvocation.MyCommand.Path

# 1) Django Backend (port 8000)
Write-Host "[1/3] Starting Django Backend on port 8000..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\backend'; .\venv\Scripts\python.exe manage.py runserver 8000"

# 2) API Bridge Server (port 3001)
Write-Host "[2/3] Starting API Bridge Server on port 3001..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\api-server'; node server.js"

# 3) Vite Frontend (port 5173)
Write-Host "[3/3] Starting Vite Frontend on port 5173..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\frontend'; npx vite --host"

Write-Host ""
Write-Host "  All 3 servers starting in separate windows!" -ForegroundColor Yellow
Write-Host ""
Write-Host "  Frontend:   http://localhost:5173" -ForegroundColor White
Write-Host "  Backend:    http://localhost:8000" -ForegroundColor White
Write-Host "  API Server: http://localhost:3001" -ForegroundColor White
Write-Host ""
