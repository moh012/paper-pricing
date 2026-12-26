@echo off
rem Starts direct label printing in the background, then opens the app
start "" /min powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0print-helper.ps1"
start "" "%~dp0index.html"
