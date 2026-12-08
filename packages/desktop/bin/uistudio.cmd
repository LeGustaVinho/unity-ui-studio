@echo off
setlocal
set "ELECTRON_RUN_AS_NODE=1"
set "UISTUDIO_WEB_DIST_DIR=%~dp0resources\web-editor"
"%~dp0Unity UI Studio.exe" "%~dp0resources\cli\uistudio.cjs" %*
exit /b %ERRORLEVEL%
