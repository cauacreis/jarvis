@echo off
rem Abre o JARVIS. Na primeira vez, e depois de atualizar o codigo, instala antes
rem tudo o que falta, numa janela que mostra cada passo. Depois abre direto.
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0scripts\jarvis.ps1" %*
