@echo off
REM Libera o Controle de Bolacha para as outras maquinas da rede (porta 8090 no firewall do Windows).
REM Precisa de administrador: o Windows vai perguntar "Deseja permitir...?" -> Sim.
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
  echo Pedindo permissao de administrador...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
set LOG=%~dp0liberar-rede.log
echo Liberando a porta 8090 em %DATE% %TIME% > "%LOG%"

netsh advfirewall firewall delete rule name="Controle de Bolacha 8090" >> "%LOG%" 2>&1
netsh advfirewall firewall add rule name="Controle de Bolacha 8090" dir=in action=allow protocol=TCP localport=8090 profile=any >> "%LOG%" 2>&1
if errorlevel 1 (
  echo ERRO ao criar a regra do firewall. Detalhes em liberar-rede.log
  type "%LOG%"
  pause
  exit /b 1
)

echo. >> "%LOG%"
echo --- quem esta escutando na 8090 --- >> "%LOG%"
netstat -ano | findstr ":8090" | findstr LISTENING >> "%LOG%" 2>&1
echo. >> "%LOG%"
echo --- perfil da rede --- >> "%LOG%"
powershell -NoProfile -Command "Get-NetConnectionProfile | Format-Table InterfaceAlias,NetworkCategory -AutoSize | Out-String" >> "%LOG%" 2>&1
echo --- enderecos deste computador --- >> "%LOG%"
powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notmatch 'vEthernet|WSL|Docker|Loopback' } | ForEach-Object { 'http://' + $_.IPAddress + ':8090   (' + $_.InterfaceAlias + ')' }" > "%~dp0enderecos.txt" 2>&1
type "%~dp0enderecos.txt" >> "%LOG%"

echo.
echo ===============================================
echo  Pronto! A porta 8090 foi liberada.
echo  O pessoal da rede acessa por:
echo.
type "%~dp0enderecos.txt"
echo ===============================================
echo (se aparecer mais de um, use o da placa de rede da empresa: Ethernet ou Wi-Fi)
pause
