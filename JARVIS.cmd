@echo off
rem Abre o JARVIS. O atalho da area de trabalho faz o mesmo sem mostrar esta janela.
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0scripts\jarvis.ps1" %*
