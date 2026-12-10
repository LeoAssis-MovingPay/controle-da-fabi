# CLAUDE.md

## Projeto

Controle de Bolacha (time de suporte MovingPay). Node 24 rodando TypeScript direto (type stripping), SQLite
(`node:sqlite`), zero dependência de runtime. Telas em JS puro em `public/`.

## Comandos

- `npm run dev` · `npm run verifica` (typecheck + testes) · `docker compose up -d --build`

## Regras

- Domínio em português (pessoa, semana, lançamento, reposição, saldo).
- Regra de saldo/crédito/reposição só em `src/regras.ts` (puras, com teste). Nunca na API ou nas telas.
- TypeScript só com sintaxe apagável (`erasableSyntaxOnly`): sem enum, namespace ou parameter properties; imports com `.ts`.
- Migrações em `src/db.ts`: nunca edite uma que já rodou; acrescente outra no fim do array.
- Toda alteração de dados passa por `Servico` e grava `auditoria`.
- Datas como texto `aaaa-mm-dd`; "hoje" no fuso America/Sao_Paulo.
- CSP bloqueia estilo inline: nada de `style="..."` no HTML gerado (use classes ou `el.style` via JS).
- Antes de concluir: `npm run verifica`.
