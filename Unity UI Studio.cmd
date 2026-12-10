@echo off
setlocal
title Unity UI Studio
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo ====================================================================
  echo  Node.js nao foi encontrado neste computador.
  echo  Instale o Node.js LTS em: https://nodejs.org/
  echo  Depois clique duas vezes em "Unity UI Studio" novamente.
  echo ====================================================================
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\electron\package.json" (
  echo [1/3] Instalando dependencias na primeira execucao...
  call npm install
  if errorlevel 1 (
    echo Falha ao instalar dependencias.
    pause
    exit /b 1
  )
)

if not exist "node_modules\electron\dist\electron.exe" (
  echo [2/3] Baixando runtime desktop do Electron...
  node "node_modules\electron\install.js"
  if errorlevel 1 (
    echo Falha ao baixar o runtime do Electron.
    pause
    exit /b 1
  )
)

if not exist "packages\web-editor\dist\index.html" goto :dobuild
if not exist "packages\bridge-server\dist\server.js" goto :dobuild
if not exist "packages\desktop\dist\main.cjs" goto :dobuild
if not exist "packages\desktop\dist\app-runtime.cjs" goto :dobuild
goto :launch

:dobuild
echo [3/3] Compilando Unity UI Studio...
call npm run build
if errorlevel 1 (
  echo Falha ao compilar o Unity UI Studio.
  pause
  exit /b 1
)

:launch
start "" "node_modules\electron\dist\electron.exe" "packages\desktop"
exit /b 0
