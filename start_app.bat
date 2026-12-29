@echo off
title 3DULPIN - 3D Land Cadastre & AI Student Housing
cd /d "%~dp0"
echo ==============================================================
echo   Starting 3DULPIN Server (Python Flask + Three.js + Supabase)
echo ==============================================================
echo.
echo Opening http://127.0.0.1:5000 in your browser...
start "" "http://127.0.0.1:5000"
python app.py
pause
