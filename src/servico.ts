// Operações do sistema: valida permissões e regras, grava no banco e registra auditoria.

import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { br, hojeSaoPaulo, somarDias, ultimoDiaAte } from "./datas.ts";
import {
  type Celula,
  type Config,
  type ModoCredito,
  type Periodo,
  type Semana,
  ativoNaSemana,
  blocoDaSemana,
  CONFIG_PADRAO,
  calcularPessoa,
  configDaSemana,
  ehSemanaDeReposicao,
  fimDaSemana,
  quantidadeSugerida,
} from "./regras.ts";

export class ErroNegocio extends Error {
  status: number;
  constructor(mensagem: string, status = 400) {
    super(mensagem);
    this.status = status;
  }
}

export type Perfil = "admin" | "comum";

export interface Usuario {
  id: number;
  nome: string;
  perfil: Perfil;
}

export interface Pessoa {
  id: number;
  nome: string;
  perfil: Perfil;
  ativo: boolean;
  temPin: boolean;
}

type Linha = Record<string, unknown>;

const MAX_POR_LANCAMENTO = 50;

function hashPin(pin: string): string {
  const sal = randomBytes(16);
  return `${sal.toString("hex")}:${scryptSync(pin, sal, 32).toString("hex")}`;
}

function conferePin(pin: string, guardado: string): boolean {
  const [sal, hash] = guardado.split(":");
  const calculado = scryptSync(pin, Buffer.from(sal, "hex"), 32);
  return timingSafeEqual(calculado, Buffer.from(hash, "hex"));
}

function validarPin(pin: string): void {
  if (!/^\d{4,8}$/.test(pin)) throw new ErroNegocio("O PIN precisa ter de 4 a 8 números.");
}

function validarNome(nome: unknown): string {
  const n = String(nome ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (n.length < 1 || n.length > 40) throw new ErroNegocio("Informe um nome de até 40 letras.");
  return n;
}

function inteiro(valor: unknown, nome: string, min: number, max: number): number {
  const n = Number(valor);
  if (!Number.isInteger(n) || n < min || n > max) throw new ErroNegocio(`${nome}: use um número inteiro de ${min} a ${max}.`);
  return n;
}

export class Servico {
  db: DatabaseSync;
  hoje: () => string;

  constructor(db: DatabaseSync, hoje: () => string = hojeSaoPaulo) {
    this.db = db;
    this.hoje = hoje;
    if (!this.db.prepare("select 1 from configuracoes limit 1").get()) {
      this.inserirConfig(CONFIG_PADRAO, null);
    }
    this.sincronizar();
  }

  // ---------- infraestrutura ----------

  private agora(): string {
    return new Date().toISOString();
  }

  private tx<T>(fn: () => T): T {
    this.db.exec("begin immediate");
    try {
      const r = fn();
      this.db.exec("commit");
      return r;
    } catch (e) {
      this.db.exec("rollback");
      throw e;
    }
  }

  private auditar(
    entidade: string,
    entidadeId: number | null,
    acao: string,
    antigo: unknown,
    novo: unknown,
    usuarioId: number | null,
  ): void {
    this.db
      .prepare(
        "insert into auditoria (entidade, entidade_id, acao, valor_antigo, valor_novo, usuario_id, quando) values (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        entidade,
        entidadeId,
        acao,
        antigo === undefined ? null : JSON.stringify(antigo),
        novo === undefined ? null : JSON.stringify(novo),
        usuarioId,
        this.agora(),
      );
  }

  parametro(chave: string, criar: () => string): string {
    const r = this.db.prepare("select valor from parametros where chave = ?").get(chave) as Linha | undefined;
    if (r) return String(r.valor);
    const valor = criar();
    this.db.prepare("insert into parametros (chave, valor) values (?, ?)").run(chave, valor);
    return valor;
  }

  // ---------- leitura básica ----------

  configs(): Config[] {
    return (this.db.prepare("select * from configuracoes order by vigente_desde_semana, id").all() as Linha[]).map((r) => ({
      direitoPorSemana: Number(r.direito_por_semana),
      frequenciaReposicao: Number(r.frequencia_reposicao),
      diaReposicao: Number(r.dia_reposicao),
      modoCredito: r.modo_credito as ModoCredito,
      tetoSaldo: r.teto_saldo === null ? null : Number(r.teto_saldo),
      vigenteDesdeSemana: Number(r.vigente_desde_semana),
    }));
  }

  semanas(): Semana[] {
    return (this.db.prepare("select * from semanas order by numero").all() as Linha[]).map((r) => ({
      numero: Number(r.numero),
      inicio: String(r.inicio),
      fim: String(r.fim),
      ehReposicao: Number(r.eh_reposicao) === 1,
    }));
  }

  private pessoaLinha(id: number): Linha {
    const r = this.db.prepare("select * from pessoas where id = ?").get(id) as Linha | undefined;
    if (!r) throw new ErroNegocio("Pessoa não encontrada.", 404);
    return r;
  }

  private paraPessoa(r: Linha): Pessoa {
    return {
      id: Number(r.id),
      nome: String(r.nome),
      perfil: r.perfil as Perfil,
      ativo: Number(r.ativo) === 1,
      temPin: r.pin_hash !== null,
    };
  }

  pessoas(): Pessoa[] {
    return (this.db.prepare("select * from pessoas order by ativo desc, nome collate nocase").all() as Linha[]).map((r) =>
      this.paraPessoa(r),
    );
  }

  private periodos(): Map<number, Periodo[]> {
    const mapa = new Map<number, Periodo[]>();
    for (const r of this.db.prepare("select * from periodos order by id").all() as Linha[]) {
      const id = Number(r.pessoa_id);
      if (!mapa.has(id)) mapa.set(id, []);
      mapa.get(id)?.push({ inicio: Number(r.semana_inicio), fim: r.semana_fim === null ? null : Number(r.semana_fim) });
    }
    return mapa;
  }

  private consumos(pessoaId?: number): Map<number, Map<number, number>> {
    const sql =
      "select pessoa_id, semana, sum(quantidade) as total from lancamentos" +
      (pessoaId ? " where pessoa_id = ?" : "") +
      " group by pessoa_id, semana";
    const linhas = (pessoaId ? this.db.prepare(sql).all(pessoaId) : this.db.prepare(sql).all()) as Linha[];
    const mapa = new Map<number, Map<number, number>>();
    for (const r of linhas) {
      const id = Number(r.pessoa_id);
      if (!mapa.has(id)) mapa.set(id, new Map());
      mapa.get(id)?.set(Number(r.semana), Number(r.total));
    }
    return mapa;
  }

  // ---------- semanas ----------

  /**
   * Cria as semanas que faltam até a de hoje e completa o bloco de 4 (as futuras aparecem vazias na visão mensal).
   * Chamado no começo de cada requisição: barato e mantém o calendário em dia sem agendador.
   */
  sincronizar(): void {
    const hoje = this.hoje();
    const configs = this.configs();
    const inserir = this.db.prepare("insert into semanas (numero, inicio, fim, eh_reposicao) values (?, ?, ?, ?)");
    let lista = this.semanas();
    if (lista.length === 0) {
      const cfg = configDaSemana(configs, 1);
      const inicio = ultimoDiaAte(hoje, cfg.diaReposicao);
      inserir.run(1, inicio, fimDaSemana(inicio, cfg.diaReposicao), 1);
      lista = this.semanas();
    }
    let ultima = lista[lista.length - 1];
    let ultimaReposicao: number | null = null;
    for (const s of lista) if (s.ehReposicao) ultimaReposicao = s.numero;
    while (ultima.fim < hoje || ultima.numero % 4 !== 0) {
      const numero = ultima.numero + 1;
      const cfg = configDaSemana(configs, numero);
      const inicio = somarDias(ultima.fim, 1);
      const eh = ehSemanaDeReposicao(numero, ultimaReposicao, cfg.frequenciaReposicao);
      const nova: Semana = { numero, inicio, fim: fimDaSemana(inicio, cfg.diaReposicao), ehReposicao: eh };
      inserir.run(nova.numero, nova.inicio, nova.fim, eh ? 1 : 0);
      if (eh) ultimaReposicao = numero;
      ultima = nova;
    }
  }

  semanaAtual(): Semana {
    const hoje = this.hoje();
    const s = this.semanas().find((x) => x.inicio <= hoje && hoje <= x.fim);
    if (!s) throw new Error("semana atual não encontrada");
    return s;
  }

  private semana(numero: number): Semana {
    const s = this.semanas().find((x) => x.numero === numero);
    if (!s) throw new ErroNegocio("Semana não encontrada.", 404);
    return s;
  }

  // ---------- saldo ----------

  celulasDe(pessoaId: number, ajuste?: (consumo: Map<number, number>) => void): Celula[] {
    const consumo = new Map(this.consumos(pessoaId).get(pessoaId) ?? []);
    ajuste?.(consumo);
    return calcularPessoa(this.semanas(), this.configs(), this.periodos().get(pessoaId) ?? [], consumo);
  }

  /** Recalcula com a mudança aplicada; recusa se alguma semana ficar negativa. */
  private validarSaldo(pessoaId: number, semanaAlvo: number, ajuste: (consumo: Map<number, number>) => void): void {
    const celulas = this.celulasDe(pessoaId, ajuste);
    const alvo = celulas.find((c) => c.semana === semanaAlvo);
    if (alvo && alvo.consumido > 0 && !alvo.ativo) {
      throw new ErroNegocio("Essa pessoa não estava ativa nessa semana.");
    }
    const negativa = celulas.find((c) => c.saldoFinal < 0);
    if (!negativa) return;
    const s = this.semana(negativa.semana);
    if (negativa.semana === semanaAlvo) {
      throw new ErroNegocio(
        `Saldo insuficiente: disponível ${negativa.disponivel} na semana de ${br(s.inicio)}, e o total ficaria ${negativa.consumido}.`,
      );
    }
    throw new ErroNegocio(
      `Essa correção deixaria o saldo negativo na semana de ${br(s.inicio)} (disponível ${negativa.disponivel}, consumido ${negativa.consumido}).`,
    );
  }

  // ---------- acesso ----------

  precisaConfigurar(): boolean {
    return !this.db.prepare("select 1 from pessoas where perfil = 'admin' and ativo = 1 limit 1").get();
  }

  /** Primeira execução: cria o primeiro administrador. */
  configurar(nome: unknown, pin: unknown): Usuario {
    if (!this.precisaConfigurar()) throw new ErroNegocio("O sistema já foi configurado.", 409);
    const p = this.criarPessoaInterno(validarNome(nome), "admin", String(pin ?? ""), null);
    return { id: p.id, nome: p.nome, perfil: p.perfil };
  }

  opcoesDeLogin(): { id: number; nome: string }[] {
    return (
      this.db
        .prepare("select id, nome from pessoas where ativo = 1 and pin_hash is not null order by nome collate nocase")
        .all() as Linha[]
    ).map((r) => ({ id: Number(r.id), nome: String(r.nome) }));
  }

  entrar(pessoaId: unknown, pin: unknown): Usuario | null {
    const r = this.db.prepare("select * from pessoas where id = ? and ativo = 1").get(Number(pessoaId)) as Linha | undefined;
    if (!r || r.pin_hash === null || !conferePin(String(pin ?? ""), String(r.pin_hash))) return null;
    return { id: Number(r.id), nome: String(r.nome), perfil: r.perfil as Perfil };
  }

  usuarioAtivo(id: number): Usuario | null {
    const r = this.db.prepare("select * from pessoas where id = ? and ativo = 1").get(id) as Linha | undefined;
    return r ? { id: Number(r.id), nome: String(r.nome), perfil: r.perfil as Perfil } : null;
  }

  trocarMeuPin(u: Usuario, atual: unknown, novo: unknown): void {
    const r = this.pessoaLinha(u.id);
    if (r.pin_hash === null || !conferePin(String(atual ?? ""), String(r.pin_hash))) {
      throw new ErroNegocio("PIN atual incorreto.");
    }
    validarPin(String(novo ?? ""));
    this.db.prepare("update pessoas set pin_hash = ? where id = ?").run(hashPin(String(novo)), u.id);
    this.auditar("pessoa", u.id, "editar", { pin: "***" }, { pin: "novo" }, u.id);
  }

  // ---------- pessoas ----------

  private exigirAdmin(u: Usuario): void {
    if (u.perfil !== "admin") throw new ErroNegocio("Só administradores podem fazer isso.", 403);
  }

  private adminsAtivos(): number {
    const r = this.db.prepare("select count(*) as n from pessoas where perfil = 'admin' and ativo = 1").get() as Linha;
    return Number(r.n);
  }

  private nomeLivre(nome: string, ignorarId: number | null): void {
    const r = this.db
      .prepare("select id from pessoas where ativo = 1 and lower(nome) = lower(?) and id <> ?")
      .get(nome, ignorarId ?? 0);
    if (r) throw new ErroNegocio(`Já existe uma pessoa ativa chamada ${nome}.`, 409);
  }

  private criarPessoaInterno(nome: string, perfil: Perfil, pin: string, por: number | null): Pessoa {
    this.nomeLivre(nome, null);
    if (pin) validarPin(pin);
    const atual = this.semanaAtual();
    return this.tx(() => {
      const r = this.db
        .prepare("insert into pessoas (nome, perfil, pin_hash, ativo, criado_em) values (?, ?, ?, 1, ?)")
        .run(nome, perfil, pin ? hashPin(pin) : null, this.agora());
      const id = Number(r.lastInsertRowid);
      this.db.prepare("insert into periodos (pessoa_id, semana_inicio) values (?, ?)").run(id, atual.numero);
      this.auditar("pessoa", id, "criar", undefined, { nome, perfil, desdeSemana: atual.numero }, por ?? id);
      return this.paraPessoa(this.pessoaLinha(id));
    });
  }

  criarPessoa(u: Usuario, dados: { nome?: unknown; perfil?: unknown; pin?: unknown }): Pessoa {
    this.exigirAdmin(u);
    const perfil: Perfil = dados.perfil === "admin" ? "admin" : "comum";
    return this.criarPessoaInterno(validarNome(dados.nome), perfil, String(dados.pin ?? "").trim(), u.id);
  }

  editarPessoa(u: Usuario, id: number, dados: { nome?: unknown; perfil?: unknown; pin?: unknown }): Pessoa {
    this.exigirAdmin(u);
    const antes = this.paraPessoa(this.pessoaLinha(id));
    const nome = dados.nome === undefined ? antes.nome : validarNome(dados.nome);
    const perfil: Perfil = dados.perfil === undefined ? antes.perfil : dados.perfil === "admin" ? "admin" : "comum";
    if (antes.ativo) this.nomeLivre(nome, id);
    if (antes.perfil === "admin" && perfil === "comum" && antes.ativo && this.adminsAtivos() <= 1) {
      throw new ErroNegocio("Precisa sobrar pelo menos um administrador.");
    }
    return this.tx(() => {
      this.db.prepare("update pessoas set nome = ?, perfil = ? where id = ?").run(nome, perfil, id);
      if (dados.pin !== undefined) {
        const pin = String(dados.pin ?? "").trim();
        if (pin) validarPin(pin);
        this.db.prepare("update pessoas set pin_hash = ? where id = ?").run(pin ? hashPin(pin) : null, id);
      }
      const depois = this.paraPessoa(this.pessoaLinha(id));
      this.auditar("pessoa", id, "editar", antes, { ...depois, pin: dados.pin === undefined ? undefined : "alterado" }, u.id);
      return depois;
    });
  }

  desativarPessoa(u: Usuario, id: number): Pessoa {
    this.exigirAdmin(u);
    const antes = this.paraPessoa(this.pessoaLinha(id));
    if (!antes.ativo) return antes;
    if (antes.perfil === "admin" && this.adminsAtivos() <= 1) throw new ErroNegocio("Precisa sobrar pelo menos um administrador.");
    const atual = this.semanaAtual();
    return this.tx(() => {
      this.db.prepare("update pessoas set ativo = 0, desativado_em = ? where id = ?").run(this.agora(), id);
      // recebe o direito da semana atual (já pode ter usado); a partir da próxima, não recebe mais
      this.db.prepare("update periodos set semana_fim = ? where pessoa_id = ? and semana_fim is null").run(atual.numero, id);
      this.auditar("pessoa", id, "desativar", { ativo: true }, { ativo: false, ateSemana: atual.numero }, u.id);
      return this.paraPessoa(this.pessoaLinha(id));
    });
  }

  reativarPessoa(u: Usuario, id: number): Pessoa {
    this.exigirAdmin(u);
    const antes = this.paraPessoa(this.pessoaLinha(id));
    if (antes.ativo) return antes;
    this.nomeLivre(antes.nome, id);
    const atual = this.semanaAtual();
    return this.tx(() => {
      this.db.prepare("update pessoas set ativo = 1, desativado_em = null where id = ?").run(id);
      const reaberto = this.db
        .prepare("update periodos set semana_fim = null where pessoa_id = ? and semana_fim >= ?")
        .run(id, atual.numero);
      if (Number(reaberto.changes) === 0) {
        this.db.prepare("insert into periodos (pessoa_id, semana_inicio) values (?, ?)").run(id, atual.numero);
      }
      this.auditar("pessoa", id, "reativar", { ativo: false }, { ativo: true, desdeSemana: atual.numero }, u.id);
      return this.paraPessoa(this.pessoaLinha(id));
    });
  }

  // ---------- lançamentos ----------

  /** Comum: só o próprio consumo e só na semana atual. Admin: qualquer pessoa, semana atual ou fechada. */
  private podeMexer(u: Usuario, pessoaId: number, semana: Semana): void {
    const hoje = this.hoje();
    if (semana.inicio > hoje) throw new ErroNegocio("Essa semana ainda não começou.");
    if (u.perfil === "admin") return;
    if (pessoaId !== u.id) throw new ErroNegocio("Você só pode lançar o seu próprio consumo.", 403);
    if (semana.fim < hoje) throw new ErroNegocio("Essa semana já fechou: só um administrador pode corrigir.", 403);
  }

  lancar(u: Usuario, dados: { pessoaId?: unknown; quantidade?: unknown; semana?: unknown }) {
    const pessoaId = Number(dados.pessoaId ?? u.id);
    const quantidade = inteiro(dados.quantidade, "Quantidade", 1, MAX_POR_LANCAMENTO);
    const semana = dados.semana === undefined || dados.semana === null ? this.semanaAtual() : this.semana(Number(dados.semana));
    this.pessoaLinha(pessoaId);
    this.podeMexer(u, pessoaId, semana);
    return this.tx(() => {
      const antes = this.celulasDe(pessoaId).find((c) => c.semana === semana.numero);
      this.validarSaldo(pessoaId, semana.numero, (c) => c.set(semana.numero, (c.get(semana.numero) ?? 0) + quantidade));
      const r = this.db
        .prepare("insert into lancamentos (pessoa_id, semana, quantidade, registrado_por, registrado_em) values (?, ?, ?, ?, ?)")
        .run(pessoaId, semana.numero, quantidade, u.id, this.agora());
      const id = Number(r.lastInsertRowid);
      this.auditar("lancamento", id, "criar", undefined, { pessoaId, semana: semana.numero, quantidade }, u.id);
      const depois = this.celulasDe(pessoaId).find((c) => c.semana === semana.numero);
      return { id, antes, depois };
    });
  }

  private lancamentoLinha(id: number): Linha {
    const r = this.db.prepare("select * from lancamentos where id = ?").get(id) as Linha | undefined;
    if (!r) throw new ErroNegocio("Lançamento não encontrado.", 404);
    return r;
  }

  editarLancamento(u: Usuario, id: number, quantidadeNova: unknown) {
    const l = this.lancamentoLinha(id);
    const pessoaId = Number(l.pessoa_id);
    const semana = this.semana(Number(l.semana));
    const antiga = Number(l.quantidade);
    const quantidade = inteiro(quantidadeNova, "Quantidade", 1, MAX_POR_LANCAMENTO);
    this.podeMexer(u, pessoaId, semana);
    return this.tx(() => {
      this.validarSaldo(pessoaId, semana.numero, (c) => c.set(semana.numero, (c.get(semana.numero) ?? 0) - antiga + quantidade));
      this.db.prepare("update lancamentos set quantidade = ? where id = ?").run(quantidade, id);
      this.auditar("lancamento", id, "editar", { quantidade: antiga }, { quantidade }, u.id);
      return { id, depois: this.celulasDe(pessoaId).find((c) => c.semana === semana.numero) };
    });
  }

  apagarLancamento(u: Usuario, id: number) {
    const l = this.lancamentoLinha(id);
    const pessoaId = Number(l.pessoa_id);
    const semana = this.semana(Number(l.semana));
    this.podeMexer(u, pessoaId, semana);
    return this.tx(() => {
      this.db.prepare("delete from lancamentos where id = ?").run(id);
      this.auditar(
        "lancamento",
        id,
        "apagar",
        { pessoaId, semana: semana.numero, quantidade: Number(l.quantidade) },
        undefined,
        u.id,
      );
      return { id, depois: this.celulasDe(pessoaId).find((c) => c.semana === semana.numero) };
    });
  }

  lancamentosDe(u: Usuario, pessoaId: number, semana: number) {
    if (u.perfil !== "admin" && pessoaId !== u.id) throw new ErroNegocio("Sem permissão.", 403);
    return (
      this.db
        .prepare(
          `select l.id, l.quantidade, l.registrado_em, p.nome as registrado_por
           from lancamentos l left join pessoas p on p.id = l.registrado_por
           where l.pessoa_id = ? and l.semana = ? order by l.id`,
        )
        .all(pessoaId, semana) as Linha[]
    ).map((r) => ({
      id: Number(r.id),
      quantidade: Number(r.quantidade),
      registradoEm: String(r.registrado_em),
      registradoPor: r.registrado_por === null ? null : String(r.registrado_por),
    }));
  }

  /** Tela de lançar: o saldo da semana atual de uma pessoa. */
  resumoDaPessoa(u: Usuario, pessoaId: number) {
    if (u.perfil !== "admin" && pessoaId !== u.id) throw new ErroNegocio("Sem permissão.", 403);
    const pessoa = this.paraPessoa(this.pessoaLinha(pessoaId));
    const atual = this.semanaAtual();
    const celula = this.celulasDe(pessoaId).find((c) => c.semana === atual.numero);
    return { pessoa, semana: atual, celula, lancamentos: this.lancamentosDe(u, pessoaId, atual.numero) };
  }

  // ---------- configuração ----------

  private inserirConfig(c: Config, por: number | null): void {
    this.db
      .prepare(
        `insert into configuracoes (direito_por_semana, frequencia_reposicao, dia_reposicao, modo_credito, teto_saldo,
           vigente_desde_semana, criado_por, criado_em) values (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        c.direitoPorSemana,
        c.frequenciaReposicao,
        c.diaReposicao,
        c.modoCredito,
        c.tetoSaldo,
        c.vigenteDesdeSemana,
        por,
        this.agora(),
      );
  }

  configuracao() {
    const atual = this.semanaAtual();
    const configs = this.configs();
    const vigente = configDaSemana(configs, atual.numero);
    const proxima = configs.filter((c) => c.vigenteDesdeSemana > atual.numero).pop() ?? null;
    const semanaProxima = this.semanas().find((s) => s.numero === atual.numero + 1) ?? null;
    return { vigente, proxima, valeAPartirDe: semanaProxima?.inicio ?? null };
  }

  /** Mudança vale da próxima semana em diante; semanas já abertas ou fechadas não mudam. */
  salvarConfiguracao(u: Usuario, dados: Record<string, unknown>) {
    this.exigirAdmin(u);
    const atual = this.semanaAtual();
    const teto = dados.tetoSaldo === null || dados.tetoSaldo === undefined || dados.tetoSaldo === "" ? null : dados.tetoSaldo;
    const nova: Config = {
      direitoPorSemana: inteiro(dados.direitoPorSemana, "Direito por semana", 1, 20),
      frequenciaReposicao: inteiro(dados.frequenciaReposicao, "Reposição a cada N semanas", 1, 8),
      diaReposicao: inteiro(dados.diaReposicao, "Dia da reposição", 0, 6),
      modoCredito: dados.modoCredito === "na_reposicao" ? "na_reposicao" : "semanal",
      tetoSaldo: teto === null ? null : inteiro(teto, "Teto de acúmulo", 0, 500),
      vigenteDesdeSemana: atual.numero + 1,
    };
    const antes = this.configuracao();
    return this.tx(() => {
      this.db.prepare("delete from configuracoes where vigente_desde_semana > ?").run(atual.numero);
      this.inserirConfig(nova, u.id);
      // semanas futuras (sem lançamentos) são refeitas com a configuração nova
      this.db.prepare("delete from semanas where numero > ?").run(atual.numero);
      this.sincronizar();
      this.auditar("configuracao", null, "editar", antes.proxima ?? antes.vigente, nova, u.id);
      return this.configuracao();
    });
  }

  // ---------- reposição e estoque ----------

  private ativosNaSemana(numero: number): number {
    let n = 0;
    for (const periodos of this.periodos().values()) if (ativoNaSemana(periodos, numero)) n++;
    return n;
  }

  sugestaoDeReposicao(numero: number): number {
    return quantidadeSugerida(this.ativosNaSemana(numero), configDaSemana(this.configs(), numero));
  }

  reposicoes() {
    const sem = new Map(this.semanas().map((s) => [s.numero, s]));
    return (
      this.db
        .prepare(
          `select r.*, p.nome as por from reposicoes r left join pessoas p on p.id = r.registrado_por order by r.semana desc`,
        )
        .all() as Linha[]
    ).map((r) => ({
      id: Number(r.id),
      semana: Number(r.semana),
      inicio: sem.get(Number(r.semana))?.inicio ?? null,
      quantidadeSugerida: Number(r.quantidade_sugerida),
      quantidadeReal: Number(r.quantidade_real),
      registradoPor: r.por === null ? null : String(r.por),
      registradoEm: String(r.registrado_em),
    }));
  }

  registrarReposicao(u: Usuario, dados: { semana?: unknown; quantidade?: unknown }) {
    this.exigirAdmin(u);
    const semana = dados.semana === undefined || dados.semana === null ? this.semanaAtual() : this.semana(Number(dados.semana));
    if (semana.inicio > this.hoje()) throw new ErroNegocio("Essa semana ainda não começou.");
    const quantidade = inteiro(dados.quantidade, "Quantidade que entrou", 0, 10_000);
    const sugerida = this.sugestaoDeReposicao(semana.numero);
    return this.tx(() => {
      const antiga = this.db.prepare("select * from reposicoes where semana = ?").get(semana.numero) as Linha | undefined;
      if (antiga) {
        this.db
          .prepare("update reposicoes set quantidade_real = ?, registrado_por = ?, registrado_em = ? where id = ?")
          .run(quantidade, u.id, this.agora(), Number(antiga.id));
        this.auditar(
          "reposicao",
          Number(antiga.id),
          "editar",
          { quantidade: Number(antiga.quantidade_real) },
          { quantidade },
          u.id,
        );
      } else {
        const r = this.db
          .prepare(
            "insert into reposicoes (semana, quantidade_sugerida, quantidade_real, registrado_por, registrado_em) values (?, ?, ?, ?, ?)",
          )
          .run(semana.numero, sugerida, quantidade, u.id, this.agora());
        this.auditar("reposicao", Number(r.lastInsertRowid), "criar", undefined, { semana: semana.numero, quantidade, sugerida }, u.id);
      }
      return this.estoque();
    });
  }

  estoque() {
    const reposto = Number((this.db.prepare("select coalesce(sum(quantidade_real), 0) as n from reposicoes").get() as Linha).n);
    const consumido = Number((this.db.prepare("select coalesce(sum(quantidade), 0) as n from lancamentos").get() as Linha).n);
    const atual = this.semanaAtual();
    let saldoGuardado = 0;
    for (const p of this.pessoas()) {
      saldoGuardado += this.celulasDe(p.id).find((c) => c.semana === atual.numero)?.saldoFinal ?? 0;
    }
    const emEstoque = reposto - consumido;
    const semanas = this.semanas();
    const pendente =
      atual.ehReposicao && !this.db.prepare("select 1 from reposicoes where semana = ?").get(atual.numero) ? atual : null;
    let proxima = semanas.find((s) => s.ehReposicao && s.numero > atual.numero)?.inicio ?? null;
    if (!proxima) {
      // ainda não criada: projeta a partir da última semana de reposição
      const cfg = configDaSemana(this.configs(), atual.numero + 1);
      const ultima = [...semanas].reverse().find((s) => s.ehReposicao) ?? atual;
      proxima = somarDias(ultima.inicio, 7 * cfg.frequenciaReposicao);
    }
    return {
      reposto,
      consumido,
      emEstoque,
      saldoGuardado,
      cobre: emEstoque >= saldoGuardado,
      reposicaoPendente: pendente ? { semana: pendente.numero, sugerida: this.sugestaoDeReposicao(pendente.numero) } : null,
      proximaReposicao: proxima,
    };
  }

  // ---------- painel, relatório, auditoria ----------

  painel(u: Usuario, blocoPedido?: number) {
    const semanas = this.semanas();
    const atual = this.semanaAtual();
    const totalBlocos = blocoDaSemana(semanas[semanas.length - 1].numero);
    const blocoAtual = blocoDaSemana(atual.numero);
    const bloco = Math.min(Math.max(Number(blocoPedido) || blocoAtual, 1), totalBlocos);
    const doBloco = semanas.filter((s) => blocoDaSemana(s.numero) === bloco);
    const numeros = new Set(doBloco.map((s) => s.numero));
    const configs = this.configs();
    const periodos = this.periodos();
    const consumos = this.consumos();

    const todas = this.pessoas().map((p) => {
      const celulas = calcularPessoa(semanas, configs, periodos.get(p.id) ?? [], consumos.get(p.id) ?? new Map());
      return { pessoa: p, celulas: celulas.filter((c) => numeros.has(c.semana)) };
    });
    const visiveis = todas.filter((x) =>
      u.perfil === "admin" ? x.pessoa.ativo || x.celulas.some((c) => c.ativo || c.consumido > 0) : x.pessoa.id === u.id,
    );

    const reposicoes = new Map(
      (this.db.prepare("select semana, quantidade_real from reposicoes").all() as Linha[]).map((r) => [
        Number(r.semana),
        Number(r.quantidade_real),
      ]),
    );
    const resumo =
      u.perfil !== "admin"
        ? null
        : doBloco.map((s) => {
            const cels = todas.map((x) => x.celulas.find((c) => c.semana === s.numero)).filter((c) => c !== undefined);
            const cfg = configDaSemana(configs, s.numero);
            const ativos = cels.filter((c) => c.ativo).length;
            return {
              semana: s.numero,
              ehReposicao: s.ehReposicao,
              repor: s.ehReposicao ? quantidadeSugerida(ativos, cfg) : null,
              reposto: reposicoes.get(s.numero) ?? null,
              credito: cels.reduce((a, c) => a + c.credito, 0),
              consumido: cels.reduce((a, c) => a + c.consumido, 0),
              saldoGuardado: cels.reduce((a, c) => a + c.saldoFinal, 0),
            };
          });

    return {
      bloco,
      totalBlocos,
      blocoAtual,
      semanaAtual: atual.numero,
      hoje: this.hoje(),
      semanas: doBloco.map((s, i) => ({ ...s, posicao: i + 1, futura: s.inicio > this.hoje(), fechada: s.fim < this.hoje() })),
      linhas: visiveis.map((x) => ({
        pessoa: x.pessoa,
        saldoAnterior: x.celulas[0]?.saldoAnterior ?? 0,
        celulas: x.celulas,
      })),
      resumo,
      estoque: this.estoque(),
      configuracao: configDaSemana(configs, atual.numero),
    };
  }

  relatorio(u: Usuario, mes: string) {
    this.exigirAdmin(u);
    if (!/^\d{4}-\d{2}$/.test(mes)) throw new ErroNegocio("Mês no formato aaaa-mm.");
    const semanas = this.semanas();
    const doMes = new Set(semanas.filter((s) => s.inicio.startsWith(mes) && s.inicio <= this.hoje()).map((s) => s.numero));
    const configs = this.configs();
    const periodos = this.periodos();
    const consumos = this.consumos();
    const linhas = this.pessoas()
      .map((p) => {
        const cels = calcularPessoa(semanas, configs, periodos.get(p.id) ?? [], consumos.get(p.id) ?? new Map()).filter((c) =>
          doMes.has(c.semana),
        );
        return {
          pessoa: p.nome,
          ativo: p.ativo,
          recebeu: cels.reduce((a, c) => a + c.credito, 0),
          consumiu: cels.reduce((a, c) => a + c.consumido, 0),
          saldoFinal: cels.length ? cels[cels.length - 1].saldoFinal : 0,
          participou: cels.some((c) => c.ativo || c.consumido > 0),
        };
      })
      .filter((l) => l.participou);
    return { mes, semanas: doMes.size, linhas };
  }

  relatorioCsv(u: Usuario, mes: string): string {
    const r = this.relatorio(u, mes);
    const esc = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const linhas = [
      "Pessoa;Recebeu;Consumiu;Saldo no fim do mês;Ativa",
      ...r.linhas.map((l) => [esc(l.pessoa), l.recebeu, l.consumiu, l.saldoFinal, l.ativo ? "sim" : "não"].join(";")),
    ];
    return `﻿${linhas.join("\r\n")}\r\n`;
  }

  auditoria(u: Usuario, limite = 200) {
    this.exigirAdmin(u);
    return (
      this.db
        .prepare(
          `select a.*, p.nome as usuario from auditoria a left join pessoas p on p.id = a.usuario_id order by a.id desc limit ?`,
        )
        .all(limite) as Linha[]
    ).map((r) => ({
      id: Number(r.id),
      quando: String(r.quando),
      usuario: r.usuario === null ? null : String(r.usuario),
      entidade: String(r.entidade),
      entidadeId: r.entidade_id === null ? null : Number(r.entidade_id),
      acao: String(r.acao),
      antes: r.valor_antigo === null ? null : JSON.parse(String(r.valor_antigo)),
      depois: r.valor_novo === null ? null : JSON.parse(String(r.valor_novo)),
    }));
  }
}
