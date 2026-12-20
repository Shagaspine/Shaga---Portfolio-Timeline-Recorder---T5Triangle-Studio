@echo off
setlocal
cd /d "%~dp0"
echo ====================================================================
echo   SHAGA - PORTFOLIO TIMELINE RECORDER v1.0 (T5TRIANGLE STUDIO)
echo   1-Click Installer for Premiere Pro 2020 - 2026 (Paid ^& Offline)
echo   (Installs alongside Shaga - The Auto Cutter without overwriting!)
echo ====================================================================

set "SRC_DIR=%~dp0Copy_Paste_Manual\com.shaga.portfoliorecorder"
set "DEST_ROOT=%APPDATA%\Adobe\CEP\extensions"
set "DEST_DIR=%DEST_ROOT%\com.shaga.portfoliorecorder"

if not exist "%SRC_DIR%\CSXS\manifest.xml" (
    echo [ERROR] Please Extract / Unzip the ZIP file before running this installer!
    pause
    exit /b 1
)

if not exist "%DEST_ROOT%" mkdir "%DEST_ROOT%"
if exist "%DEST_DIR%" rmdir /s /q "%DEST_DIR%"
xcopy "%SRC_DIR%" "%DEST_DIR%\" /E /I /Y >nul

for %%V in (8 9 10 11 12 13 14 15 16 17) do (
    reg add "HKCU\Software\Adobe\CSXS.%%V" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
)

:: Verify working non-Conda FFmpeg; copy Python imageio_ffmpeg or install via winget if missing
if not exist "%DEST_DIR%\engine\bin" mkdir "%DEST_DIR%\engine\bin"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ok=$false; foreach($c in (Get-Command ffmpeg -All -EA 0)){if($c.Source -notmatch 'conda'){& $c.Source -version >$null 2>&1; if($LASTEXITCODE -eq 0){$ok=$true; break}}}; if(-not $ok){$pyFf=(py -c 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())' 2>$null); if($pyFf -and (Test-Path $pyFf.Trim())){Copy-Item $pyFf.Trim() (Join-Path $env:APPDATA 'Adobe\CEP\extensions\com.shaga.portfoliorecorder\engine\bin\ffmpeg.exe') -Force; $ok=$true}}; if(-not $ok){Write-Host '[INFO] Installing FFmpeg automatically via winget...'; winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements}"

:: Pre-cache Premiere internal Match-Source H.264 exporter template silently
powershell -NoProfile -ExecutionPolicy Bypass -Command "$dirs=@(); $rp=Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\Adobe Premiere Pro.exe' -EA 0; if($rp.'(default)'){$dirs+=Split-Path $rp.'(default)'}; foreach($d in 'C:','D:','E:','F:'){foreach($b in 'Program Files\Adobe','Adobe','Softwares'){$p="$d\$b"; if(Test-Path $p){Get-ChildItem $p -Directory -EA 0|Where-Object{$_.Name -match 'Premiere|Media Encoder'}|ForEach-Object{$dirs+=$_.FullName}}}}; foreach($dir in $dirs){$sp=Join-Path $dir 'MediaIO\systempresets'; if(Test-Path $sp){$hit=Get-ChildItem $sp -Recurse -Filter '*Adaptive High Bitrate*.epr' -EA 0|Select-Object -First 1; if(-not $hit){$hit=Get-ChildItem $sp -Recurse -Filter '*Match Source*High*.epr' -EA 0|Select-Object -First 1}; if($hit){Copy-Item $hit.FullName (Join-Path $env:APPDATA 'Adobe\CEP\extensions\com.shaga.portfoliorecorder\auto_match_h264.epr') -Force; if(Test-Path 'uxp-source'){Copy-Item $hit.FullName 'uxp-source\auto_match_h264.epr' -Force}; break}}}" >nul 2>&1

echo.
echo [OK] Installed Shaga - Portfolio Recorder!
echo Open Premiere Pro:
echo   Window ^> Extensions ^> Shaga - Portfolio Recorder
echo ====================================================================
pause
