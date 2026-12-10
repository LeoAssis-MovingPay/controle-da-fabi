// Banco SQLite (arquivo único). Migrações numeradas: nunca edite uma que já rodou, acrescente outra no fim.

import { DatabaseSync } from "node:sqlite";

const MIGRACOES: string[] = [
  `
  create table pessoas (
    id integer primary key,
    nome text not null,
    perfil text not null default 'comum' check (perfil in ('admin', 'comum')),
    pin_hash text,
    ativo integer not null default 1,
    criado_em text not null,
    desativado_em text
  );
  create table periodos (
    id integer primary key,
    pessoa_id integer not null references pessoas(id),
    semana_inicio integer not null,
    semana_fim integer
  );
  create table configuracoes (
    id integer primary key,
    direito_por_semana integer not null,
    frequencia_reposicao integer not null,
    dia_reposicao integer not null,
    modo_credito text not null check (modo_credito in ('semanal', 'na_reposicao')),
    teto_saldo integer,
    vigente_desde_semana integer not null,
    criado_por integer references pessoas(id),
    criado_em text not null
  );
  create table semanas (
    numero integer primary key,
    inicio text not null unique,
    fim text not null,
    eh_reposicao integer not null
  );
  create table lancamentos (
    id integer primary key,
    pessoa_id integer not null references pessoas(id),
    semana integer not null references semanas(numero),
    quantidade integer not null check (quantidade > 0),
    registrado_por integer references pessoas(id),
    registrado_em text not null
  );
  create index ix_lancamentos_pessoa_semana on lancamentos(pessoa_id, semana);
  create table reposicoes (
    id integer primary key,
    semana integer not null unique references semanas(numero),
    quantidade_sugerida integer not null,
    quantidade_real integer not null,
    registrado_por integer references pessoas(id),
    registrado_em text not null
  );
  create table auditoria (
    id integer primary key,
    entidade text not null,
    entidade_id integer,
    acao text not null,
    valor_antigo text,
    valor_novo text,
    usuario_id integer,
    quando text not null
  );
  create table parametros (
    chave text primary key,
    valor text not null
  );
  `,
];

export function abrirBanco(caminho: string): DatabaseSync {
  const db = new DatabaseSync(caminho);
  db.exec("pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 5000;");
  db.exec("create table if not exists _migracoes (versao integer primary key, aplicada_em text not null)");
  const feitas = new Set(
    (db.prepare("select versao from _migracoes").all() as { versao: number }[]).map((r) => r.versao),
  );
  MIGRACOES.forEach((sql, i) => {
    const versao = i + 1;
    if (feitas.has(versao)) return;
    db.exec("begin");
    try {
      db.exec(sql);
      db.prepare("insert into _migracoes values (?, ?)").run(versao, new Date().toISOString());
      db.exec("commit");
    } catch (e) {
      db.exec("rollback");
      throw e;
    }
  });
  return db;
}
