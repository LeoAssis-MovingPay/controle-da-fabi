# Colocar no servidor e no DNS (bolacha.movingpay.corp)

## Jeito rápido (um comando)

No servidor Linux com Docker (o mesmo do Saúde serve), como root:

```bash
curl -fsSL https://raw.githubusercontent.com/LeoAssis-MovingPay/controle-bolacha/main/infra/servidor/instalar.sh | sudo bash
```

Ele confere o Docker, clona em `/home/administrador/docker/controle-bolacha`, roda os testes, sobe na porta 8090,
liga a atualização automática (a cada 5 min, só se passar nos testes) e o backup diário, e no fim imprime o bloco
pronto para o nginx da empresa. Falta só: colar esse bloco no nginx (`nginx -t && systemctl reload nginx`) e pedir
ao TI o nome `bolacha.movingpay.corp` no DNS, apontando para o nginx (igual ao `saude`).

Outra pasta ou porta: `curl ... | sudo BOLACHA_DIR=/opt/controle-bolacha BOLACHA_PORTA=8091 bash`.
Rodar de novo é seguro (não apaga dados nem o `.env`).

O resto deste documento é o passo a passo manual, caso precise.

---

Mesmo esquema do Painel de Saúde: o container roda num servidor Linux, o nginx da empresa encaminha
`bolacha.movingpay.corp` para ele, e todo push na `main` entra no ar sozinho em até 5 minutos, **só se passar nos
testes**.

## Fase de teste: rodando no DEV06

1. `docker compose up -d --build` na pasta do projeto (fica em `http://localhost:8090`).
2. Liberar a porta no firewall do Windows para o nginx da empresa:
   ```powershell
   New-NetFirewallRule -DisplayName "Controle de Bolacha 8090" -Direction Inbound -Protocol TCP -LocalPort 8090 -Action Allow -Profile Any
   ```
3. Pedir ao TI o nome **bolacha.movingpay.corp** no DNS interno apontando para o servidor nginx (igual ao `saude`).
4. No nginx, usar `infra/nginx-empresa.conf.example` com `IP_DO_APP` = IP do DEV06. `nginx -t && systemctl reload nginx`.

## Servidor definitivo

Comandos como `root`. O servidor precisa de Docker com Compose 2.24+, git e acesso ao GitHub.

### 1. Repositório e chave de leitura

Crie o repositório privado `controle-bolacha` no GitHub e suba o código (no DEV06):

```powershell
git init -b main; git add .; git commit -m "Controle de Bolacha"
git remote add origin git@github.com:LeoAssis-MovingPay/controle-bolacha.git
git push -u origin main
```

No servidor:

```bash
ssh-keygen -t ed25519 -N "" -C "bolacha-servidor" -f /root/.ssh/bolacha_deploy
cat /root/.ssh/bolacha_deploy.pub     # GitHub > repo > Settings > Deploy keys (SEM write access)
cat >> /root/.ssh/config <<'CFG'
Host github-bolacha
  HostName github.com
  User git
  IdentityFile /root/.ssh/bolacha_deploy
  IdentitiesOnly yes
CFG
git clone github-bolacha:LeoAssis-MovingPay/controle-bolacha.git /opt/controle-bolacha
cd /opt/controle-bolacha && chmod +x infra/servidor/*.sh
cp .env.example .env && chmod 600 .env      # COOKIE_SEGURO=true se o endereço for HTTPS
```

### 2. Subir

```bash
C="docker compose -f docker-compose.yml -f infra/servidor/docker-compose.servidor.yml"
docker build --target verifica .            # tipos + testes
mkdir -p /var/backups/controle-bolacha && chown 1000:1000 /var/backups/controle-bolacha
$C up -d --build
curl -s http://127.0.0.1:8090/api/status
```

### 3. Levar os dados do DEV06 (se já estiver em uso)

No DEV06: `docker compose exec app node src/cli/backup.ts /dados/migrar.db` e
`docker compose cp app:/dados/migrar.db .\migrar.db`. Mande o arquivo para o servidor e:

```bash
$C stop app
$C cp migrar.db app:/dados/bolacha.db
$C start app && rm migrar.db
```

### 4. nginx e DNS

No nginx da empresa, troque `IP_DO_APP` do `infra/nginx-empresa.conf.example` pelo IP do servidor. Teste
`http://bolacha.movingpay.corp`.

### 5. Atualização automática e backup diário

```bash
cp infra/servidor/bolacha-*.service infra/servidor/bolacha-*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now bolacha-atualizar.timer bolacha-backup.timer
infra/servidor/backup.sh && ls -lh /var/backups/controle-bolacha/
```

A cada 5 minutos: busca a `main` → testa → backup → sobe → confere `/api/status`; se não responder, volta ao
commit anterior. Backup todo dia às 02:40, guarda 30 dias.

## Dia a dia

| Quero… | Comando (em `/opt/controle-bolacha`) |
|---|---|
| Ver o que está no ar | `cat /var/lib/controle-bolacha/no-ar` |
| Últimas atualizações | `journalctl -u bolacha-atualizar --since today` |
| Atualizar agora | `systemctl start bolacha-atualizar` |
| Logs | `$C logs -f --tail 100 app` |

### Restaurar um backup

```bash
systemctl stop bolacha-atualizar.timer
$C stop app      # ao parar, o app fecha o banco direito (sem arquivo -wal sobrando)
$C cp /var/backups/controle-bolacha/bolacha-AAAAMMDD-HHMMSS.db app:/dados/bolacha.db
$C start app
systemctl start bolacha-atualizar.timer
```

(`$C` = `docker compose -f docker-compose.yml -f infra/servidor/docker-compose.servidor.yml`)
