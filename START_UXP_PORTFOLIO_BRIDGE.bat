@echo off
cd /d "%~dp0"
echo Starting Shaga Portfolio Recorder Local Bridge for Premiere 25+ UXP (127.0.0.1:17865)...
node "%~dp0Copy_Paste_Manual\com.shaga.portfoliorecorder\engine\portfolio_engine.js" --serve
pause
