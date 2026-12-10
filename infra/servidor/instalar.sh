#!/usr/bin/env bash
# Instala o Controle de Bolacha num servidor Linux com Docker, já com atualização automática pelo GitHub e backup.
# Rode como root (ou com sudo), uma vez só:
#
#   curl -fsSL https://raw.githubusercontent.com/LeoAssis-MovingPay/controle-bolacha/main/infra/servidor/instalar.sh | sudo bash
#
# Variáveis opcionais (antes do "bash"): BOLACHA_DIR, BOLACHA_REPO, BOLACHA_PORTA, BOLACHA_DNS
#   ex.: curl ... | sudo BOLACHA_DIR=/opt/controle-bolacha bash
set -Eeuo pipefail

REPO="${BOLACHA_REPO:-LeoAssis-MovingPay/controle-bolacha}"
DIR="${BOLACHA_DIR:-/home/administrador/docker/controle-bolacha}"
PORTA="${BOLACHA_PORTA:-8090}"
DNS="${BOLACHA_DNS:-bolacha.movingpay.corp}"
BACKUPS=/var/backups/controle-bolacha
UNIDADES=/etc/systemd/system

ok() { echo -e "\e[32m✔\e[0m $*"; }
passo() { echo -e "\n\e[1;33m▶ $*\e[0m"; }
erro() { echo -e "\e[31m✘ $*\e[0m" >&2; exit 1; }

[[ $EUID -eq 0 ]] || erro "Rode como root: ... | sudo bash"

passo "1/7 Conferindo o servidor"
command -v docker >/dev/null || erro "Docker não instalado (curl -fsSL https://get.docker.com | sh)"
docker compose version >/dev/null 2>&1 || erro "Falta o plugin 'docker compose'"
command -v git >/dev/null || apt-get install -y git >/dev/null
command -v curl >/dev/null || apt-get install -y curl >/dev/null
command -v flock >/dev/null || apt-get install -y util-linux >/dev/null
ok "$(docker --version) · $(docker compose version --short)"
if ss -ltn "( sport = :$PORTA )" 2>/dev/null | grep -q LISTEN && [[ ! -d "$DIR/.git" ]]; then
  erro "A porta $PORTA já está em uso neste servidor. Rode de novo com BOLACHA_PORTA=<outra>"
fi

passo "2/7 Baixando o código ($REPO)"
if [[ -d "$DIR/.git" ]]; then
  ok "já clonado em $DIR (só atualizando)"
  git -C "$DIR" fetch --quiet origin main
  git -C "$DIR" -c advice.detachedHead=false checkout --quiet --detach origin/main
elif git ls-remote "https://github.com/$REPO.git" >/dev/null 2>&1; then
  mkdir -p "$(dirname "$DIR")"
  git clone --quiet "https://github.com/$REPO.git" "$DIR"
  ok "clonado (repositório público, sem chave)"
else
  # repositório privado: chave só de leitura
  CHAVE=/root/.ssh/bolacha_deploy
  if [[ ! -f $CHAVE ]]; then
    mkdir -p /root/.ssh && chmod 700 /root/.ssh
    ssh-keygen -q -t ed25519 -N "" -C "bolacha-servidor" -f "$CHAVE"
    grep -q "Host github-bolacha" /root/.ssh/config 2>/dev/null || cat >>/root/.ssh/config <<CFG
Host github-bolacha
  HostName github.com
  User git
  IdentityFile $CHAVE
  IdentitiesOnly yes
  StrictHostKeyChecking accept-new
CFG
  fi
  if ! git ls-remote "github-bolacha:$REPO.git" >/dev/null 2>&1; then
    echo
    echo "O repositório é privado. Cadastre esta chave no GitHub:"
    echo "  github.com/$REPO → Settings → Deploy keys → Add deploy key (SEM 'Allow write access')"
    echo
    cat "$CHAVE.pub"
    echo
    erro "Depois de cadastrar, rode o mesmo comando de novo."
  fi
  mkdir -p "$(dirname "$DIR")"
  git clone --quiet "github-bolacha:$REPO.git" "$DIR"
  ok "clonado com a deploy key"
fi
cd "$DIR"
git config core.fileMode false
chmod +x infra/servidor/*.sh

passo "3/7 Configuração (.env)"
if [[ ! -f .env ]]; then
  cat >.env <<ENV
# Controle de Bolacha no servidor. Este arquivo nunca vai para o Git.
SESSAO_SEGREDO=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
# true só quando $DNS for servido em HTTPS
COOKIE_SEGURO=false
BOLACHA_PORTA=$PORTA
ENV
  chmod 600 .env
  ok ".env criado"
else
  ok ".env já existe (mantido)"
fi

passo "4/7 Testando o código (tipos + testes; primeira vez leva alguns minutos)"
docker build --quiet --target verifica -t controle-bolacha-verifica . >/dev/null || erro "Os testes falharam. Nada foi para o ar."
ok "testes passaram"

passo "5/7 Subindo no Docker"
mkdir -p "$BACKUPS" && chown 1000:1000 "$BACKUPS" && chmod 700 "$BACKUPS"
C=(docker compose -f docker-compose.yml -f infra/servidor/docker-compose.servidor.yml)
"${C[@]}" up -d --build --remove-orphans
for _ in $(seq 1 30); do
  curl -fsS -o /dev/null "http://127.0.0.1:$PORTA/api/status" && break
  sleep 2
done
curl -fsS "http://127.0.0.1:$PORTA/api/status" >/dev/null || { "${C[@]}" logs --tail 40 app; erro "Não respondeu na porta $PORTA"; }
ok "no ar em http://127.0.0.1:$PORTA"
mkdir -p /var/lib/controle-bolacha && git rev-parse HEAD >/var/lib/controle-bolacha/no-ar

passo "6/7 Atualização automática (a cada 5 min) e backup diário (02:40)"
for f in infra/servidor/bolacha-*.service infra/servidor/bolacha-*.timer; do
  sed "s#/opt/controle-bolacha#$DIR#g" "$f" >"$UNIDADES/$(basename "$f")"
done
cat >/etc/default/controle-bolacha <<CFG
BOLACHA_DIR=$DIR
BOLACHA_URL_TESTE=http://127.0.0.1:$PORTA/api/status
CFG
systemctl daemon-reload
systemctl enable --now bolacha-atualizar.timer bolacha-backup.timer >/dev/null
"$DIR/infra/servidor/backup.sh" >/dev/null && ok "primeiro backup em $BACKUPS"
ok "timers: $(systemctl list-timers 'bolacha-*' --no-legend | wc -l) ativos"

passo "7/7 DNS e nginx"
IP=$(hostname -I | awk '{print $1}')
echo "Teste de outra máquina:  http://$IP:$PORTA"
echo
echo "No nginx da empresa (o mesmo que serve o saude.movingpay.corp), crie:"
echo "-------------------------------------------------------------------"
sed -e "s/IP_DO_APP/$IP/" -e "s/:8090;/:$PORTA;/" -e "s/bolacha.movingpay.corp/$DNS/g" infra/nginx-empresa.conf.example | grep -v '^#' | sed '/^$/N;/^\n$/D'
echo "-------------------------------------------------------------------"
echo "e peça ao TI o nome $DNS no DNS apontando para o nginx (igual ao saude)."
echo
ok "Pronto! Cada push na main entra no ar sozinho em até 5 minutos (se passar nos testes)."
echo "   Acompanhar: journalctl -u bolacha-atualizar -f"
