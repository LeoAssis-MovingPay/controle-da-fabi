#!/usr/bin/env bash
# Backup do banco (cópia SQLite consistente, feita com o sistema no ar). Guarda 30 dias.
#   sudo /opt/controle-bolacha/infra/servidor/backup.sh
# Restaurar: docs/servidor.md, seção "Restaurar um backup".
set -Eeuo pipefail

DIR="${BOLACHA_DIR:-/opt/controle-bolacha}"
DESTINO="${BOLACHA_BACKUPS:-/var/backups/controle-bolacha}"
DIAS="${BOLACHA_BACKUP_DIAS:-30}"
COMPOSE=(docker compose -f docker-compose.yml -f infra/servidor/docker-compose.servidor.yml)

cd "$DIR"
mkdir -p "$DESTINO"
chown 1000:1000 "$DESTINO" # usuário "node" do container
chmod 700 "$DESTINO"

nome="bolacha-$(date +%Y%m%d-%H%M%S).db"
"${COMPOSE[@]}" exec -T app node src/cli/backup.ts "/backups/$nome"

find "$DESTINO" -name 'bolacha-*.db' -mtime +"$DIAS" -delete
