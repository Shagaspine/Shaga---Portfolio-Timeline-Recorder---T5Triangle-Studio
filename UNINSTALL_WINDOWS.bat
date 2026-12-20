@echo off
set "DEST_DIR=%APPDATA%\Adobe\CEP\extensions\com.shaga.portfoliorecorder"
if exist "%DEST_DIR%" rmdir /s /q "%DEST_DIR%"
echo Removed Shaga - Portfolio Recorder.
pause
