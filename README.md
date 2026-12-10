# Controle de Bolacha

Controla as bolachas de cada pessoa, semana a semana: cada pessoa ativa tem direito a **2 por semana**
(configurável), o que não come **fica guardado** para a semana seguinte, ninguém pega mais do que tem, e o estoque é
reposto a cada **N sextas** (hoje quinzenal, editável).

- Semana: de **sexta a quinta** (o dia é configurável).
- Visão mensal: blocos de **4 semanas**; numa 5ª sexta começa o bloco seguinte (o saldo é contínuo, ninguém perde).
- Pessoa comum: entra com nome + PIN, lança o **próprio** consumo da semana atual e vê o próprio saldo.
- Administrador: pessoas, PINs, lançamentos de qualquer semana (correções), reposição, configurações, relatório
  mensal (CSV) e auditoria. Toda alteração fica registrada (quem, quando, antes e depois).

## Rodar (Docker)

```bash
docker compose up -d --build
```

Abra **http://localhost:8090**. No primeiro acesso ele pede para criar o administrador; depois cadastre as pessoas
em **Pessoas** (com PIN para quem vai lançar sozinho).

| Quero… | Comando |
|---|---|
| Ver se está no ar | `docker compose ps` · `curl http://localhost:8090/api/status` |
| Logs | `docker compose logs -f --tail 100 app` |
| Parar | `docker compose stop` (os dados ficam no volume `controle-bolacha_dados`) |
| Atualizar depois de mudar o código | `docker compose up -d --build` |
| Backup na mão | `docker compose exec app node src/cli/backup.ts /dados/backup-$(date +%Y%m%d).db` |

> `docker compose down -v` **apaga o banco**. Sem `-v` é seguro.

## Desenvolver sem Docker

Precisa do Node 24 (roda o TypeScript direto, sem build).

```bash
npm install          # só TypeScript e tipos, para o typecheck
npm run dev          # http://localhost:8090, recarrega sozinho; banco em dados/bolacha.db
npm run verifica     # tipos + testes (o servidor roda isso antes de cada atualização)
```

## Onde está cada coisa

| Arquivo | O quê |
|---|---|
| `src/regras.ts` | Regras de saldo, crédito, reposição e blocos (funções puras, testadas em `test/regras.test.ts`) |
| `src/servico.ts` | Operações: permissões, validação de saldo, gravação e auditoria |
| `src/db.ts` | Banco SQLite e migrações |
| `src/http.ts` | API (`/api/...`) e arquivos das telas |
| `public/` | Telas (HTML/CSS/JS puro) |
| `infra/` | Servidor: atualização automática pelo GitHub, backup, nginx/DNS — ver `docs/servidor.md` |

## Decisões (perguntas em aberto do documento)

Todas podem mudar em **Configurações** ou no código, se o time decidir diferente:

1. Reposição quinzenal: o direito entra **2 por semana** (opção "tudo de uma vez na reposição" existe em Configurações).
2. Mês com 5 sextas: a 5ª **abre o bloco seguinte** de 4 semanas.
3. Teto de acúmulo: **sem limite** (configurável).
4. Quem entra no meio da semana ganha o direito da **semana inteira**.
5. Quem lança: **cada pessoa o próprio** consumo, e o admin lança para qualquer um.
6. Faltou bolacha no estoque: **ninguém perde** saldo (o painel avisa quando o estoque não cobre o saldo guardado).
7. Pessoa desativada **mantém o saldo**, que volta se for reativada (não recebe direito enquanto inativa).

Mudança de configuração vale **da próxima semana em diante**; semanas já abertas não são recalculadas.
