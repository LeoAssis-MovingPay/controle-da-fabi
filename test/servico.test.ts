import assert from "node:assert/strict";
import { test } from "node:test";
import { somarDias } from "../src/datas.ts";
import { abrirBanco } from "../src/db.ts";
import { ErroNegocio, Servico, type Usuario } from "../src/servico.ts";

/** Sistema novo com relógio controlável. Começa numa quarta (09/12/2026); a semana 1 começa na sexta 04/12. */
function novo() {
  const relogio = { hoje: "2026-12-09" };
  const s = new Servico(abrirBanco(":memory:"), () => relogio.hoje);
  const admin = s.configurar("Leo", "1234");
  const avancar = (dias: number) => {
    relogio.hoje = somarDias(relogio.hoje, dias);
    s.sincronizar();
  };
  return { s, admin, avancar, relogio };
}

const comoUsuario = (p: { id: number; nome: string }): Usuario => ({ id: p.id, nome: p.nome, perfil: "comum" });

test("semana atual começa na sexta e o bloco de 4 semanas já existe", () => {
  const { s } = novo();
  const atual = s.semanaAtual();
  assert.equal(atual.inicio, "2026-12-04");
  assert.equal(atual.fim, "2026-12-10");
  assert.equal(atual.ehReposicao, true);
  assert.equal(s.semanas().length, 4);
});

test("lança e bloqueia o excesso (exemplo do Breno)", () => {
  const { s, admin, avancar } = novo();
  const breno = s.criarPessoa(admin, { nome: "Breno" });
  s.lancar(admin, { pessoaId: breno.id, quantidade: 2 });
  avancar(7);
  avancar(7); // semana 3: tem 0 + 2 + 2 = 4
  assert.throws(() => s.lancar(admin, { pessoaId: breno.id, quantidade: 5 }), /Saldo insuficiente/);
  const r = s.lancar(admin, { pessoaId: breno.id, quantidade: 4 });
  assert.equal(r.antes?.disponivel, 4);
  assert.equal(r.depois?.saldoFinal, 0);
});

test("pessoa comum só lança o próprio consumo e só na semana atual", () => {
  const { s, admin, avancar } = novo();
  const maria = s.criarPessoa(admin, { nome: "Maria", pin: "4321" });
  const igor = s.criarPessoa(admin, { nome: "Igor" });
  const u = comoUsuario(maria);
  assert.throws(() => s.lancar(u, { pessoaId: igor.id, quantidade: 1 }), ErroNegocio);
  const { id } = s.lancar(u, { pessoaId: maria.id, quantidade: 1 });
  avancar(7);
  assert.throws(() => s.editarLancamento(u, id, 2), /fechou/);
  assert.doesNotThrow(() => s.editarLancamento(admin, id, 2));
});

test("correção no passado que deixaria saldo negativo depois é recusada", () => {
  const { s, admin, avancar } = novo();
  const p = s.criarPessoa(admin, { nome: "Wesley" });
  const l1 = s.lancar(admin, { pessoaId: p.id, quantidade: 1 });
  avancar(7);
  s.lancar(admin, { pessoaId: p.id, quantidade: 3 }); // tinha 1 + 2 = 3
  assert.throws(() => s.editarLancamento(admin, l1.id, 2), /negativo/);
  s.apagarLancamento(admin, l1.id);
  assert.equal(s.celulasDe(p.id)[1].saldoFinal, 1);
});

test("configuração nova só vale da próxima semana", () => {
  const { s, admin, avancar } = novo();
  const p = s.criarPessoa(admin, { nome: "Gabriel" });
  s.salvarConfiguracao(admin, {
    direitoPorSemana: 3,
    frequenciaReposicao: 1,
    diaReposicao: 5,
    modoCredito: "semanal",
    tetoSaldo: null,
  });
  assert.equal(s.configuracao().vigente.direitoPorSemana, 2);
  assert.equal(s.configuracao().proxima?.direitoPorSemana, 3);
  avancar(7);
  assert.equal(s.configuracao().vigente.direitoPorSemana, 3);
  const c = s.celulasDe(p.id);
  assert.deepEqual(
    c.slice(0, 2).map((x) => x.credito),
    [2, 3],
  );
  assert.equal(s.semanaAtual().ehReposicao, true); // passou a repor toda semana
});

test("desativar mantém o histórico e o saldo; reativar volta a creditar", () => {
  const { s, admin, avancar } = novo();
  const p = s.criarPessoa(admin, { nome: "Pedrin" });
  s.desativarPessoa(admin, p.id);
  avancar(7);
  assert.equal(s.celulasDe(p.id)[1].saldoFinal, 2);
  assert.throws(() => s.lancar(admin, { pessoaId: p.id, quantidade: 1 }), /não estava ativa/);
  s.reativarPessoa(admin, p.id);
  assert.equal(s.celulasDe(p.id)[1].saldoFinal, 4);
});

test("não deixa remover o último administrador", () => {
  const { s, admin } = novo();
  assert.throws(() => s.desativarPessoa(admin, admin.id), /administrador/);
  assert.throws(() => s.editarPessoa(admin, admin.id, { perfil: "comum" }), /administrador/);
});

test("reposição: sugestão = ativos × direito × N e estoque", () => {
  const { s, admin } = novo();
  for (const nome of ["Igor", "Fabiana", "Breno"]) s.criarPessoa(admin, { nome });
  assert.equal(s.sugestaoDeReposicao(s.semanaAtual().numero), 4 * 2 * 2); // 3 + o admin
  s.registrarReposicao(admin, { quantidade: 16 });
  s.lancar(admin, { pessoaId: admin.id, quantidade: 2 });
  const e = s.estoque();
  assert.equal(e.emEstoque, 14);
  assert.equal(e.saldoGuardado, 6);
  assert.equal(e.reposicaoPendente, null);
});

test("PIN: entra só com o PIN certo", () => {
  const { s, admin } = novo();
  assert.equal(s.entrar(admin.id, "0000"), null);
  assert.equal(s.entrar(admin.id, "1234")?.nome, "Leo");
});

test("tudo que muda fica na auditoria", () => {
  const { s, admin } = novo();
  const p = s.criarPessoa(admin, { nome: "Cardim" });
  const l = s.lancar(admin, { pessoaId: p.id, quantidade: 1 });
  s.editarLancamento(admin, l.id, 2);
  const log = s.auditoria(admin);
  assert.deepEqual(log[0].antes, { quantidade: 1 });
  assert.deepEqual(log[0].depois, { quantidade: 2 });
  assert.equal(log[0].usuario, "Leo");
});

test("relatório do mês e CSV", () => {
  const { s, admin } = novo();
  const p = s.criarPessoa(admin, { nome: "Richael" });
  s.lancar(admin, { pessoaId: p.id, quantidade: 1 });
  const r = s.relatorio(admin, "2026-12");
  const linha = r.linhas.find((l) => l.pessoa === "Richael");
  assert.deepEqual(
    { recebeu: linha?.recebeu, consumiu: linha?.consumiu },
    { recebeu: 2, consumiu: 1 },
  );
  assert.match(s.relatorioCsv(admin, "2026-12"), /Richael;2;1;1;sim/);
});
