@echo off
REM Duplo clique aqui. Tudo que aparece na janela tambem vai para subir.log (diagnostico).
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "cmd /c '%~dp0infra\windows\subir-interno.cmd' 2>&1 | Tee-Object -FilePath '%~dp0subir.log'"
if errorlevel 1 pause
