@echo off
setlocal
REM Sobe o Controle de Bolacha em http://localhost:8090
REM Com Docker Desktop: roda no Docker. Sem Docker: roda direto com o Node (22.6 ou mais novo).
cd /d "%~dp0..\..\"
echo Iniciado em %DATE% %TIME%
ver
where docker
where node
title Controle de Bolacha
echo [%date% %time%] inicio > subir-passos.log
echo ================================================
echo   Controle de Bolacha - http://localhost:8090
echo ================================================
echo.

where docker >nul 2>&1
if errorlevel 1 goto NODE

docker info >nul 2>&1
if not errorlevel 1 goto DOCKER

echo Docker Desktop esta fechado. Abrindo...
echo [%time%] docker fechado, abrindo >> subir-passos.log
if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
set /a tentativas=0
:ESPERA
timeout /t 3 /nobreak >nul
docker info >nul 2>&1
if not errorlevel 1 goto DOCKER
set /a tentativas+=1
if %tentativas% lss 40 goto ESPERA
echo O Docker nao respondeu em 2 minutos. Tentando com o Node...
goto NODE

:DOCKER
echo [%time%] :DOCKER >> subir-passos.log
echo Subindo no Docker (na primeira vez demora 1-2 minutos)...
docker compose up -d --build 2>&1
if errorlevel 1 goto DOCKERERRO
docker compose ps 2>&1
echo.
echo PRONTO! Abrindo http://localhost:8090
start "" http://localhost:8090
echo (pode fechar esta janela; o sistema continua rodando no Docker)
timeout /t 15
exit /b 0

:DOCKERERRO
echo [%time%] :DOCKERERRO >> subir-passos.log
echo.
echo ERRO ao subir no Docker (detalhes acima).
echo.
echo Tentando com o Node...

:NODE
echo [%time%] :NODE >> subir-passos.log
where node >nul 2>&1
if errorlevel 1 goto SEMNADA
for /f "tokens=1,2 delims=." %%a in ('node -p "process.versions.node"') do (
  set NODEMAIOR=%%a
  set NODEMENOR=%%b
)
if %NODEMAIOR% lss 22 goto NODEVELHO
if %NODEMAIOR% equ 22 if %NODEMENOR% lss 6 goto NODEVELHO
echo Rodando com o Node %NODEMAIOR%.%NODEMENOR%
echo DEIXE ESTA JANELA ABERTA: fechar desliga o sistema.
start "" cmd /c "timeout /t 3 /nobreak >nul & start http://localhost:8090"
node --experimental-strip-types --disable-warning=ExperimentalWarning src\main.ts 2>> subir-node.log
echo [%time%] node terminou com erro %errorlevel% >> subir-passos.log
type subir-node.log
pause
exit /b 0

:NODEVELHO
echo [%time%] :NODEVELHO >> subir-passos.log
echo.
echo Seu Node e o %NODEMAIOR%.%NODEMENOR%; precisa do 22.6 ou mais novo (ou abra o Docker Desktop).
pause
exit /b 1

:SEMNADA
echo [%time%] :SEMNADA >> subir-passos.log
echo.
echo Nao achei nem o Docker nem o Node neste computador.
echo Abra o Docker Desktop e rode este arquivo de novo.
pause
exit /b 1
