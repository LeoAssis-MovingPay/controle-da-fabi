import assert from "node:assert/strict";
import { test } from "node:test";
import {
  blocoDaSemana,
  CONFIG_PADRAO,
  type Config,
  calcularPessoa,
  ehSemanaDeReposicao,
  fimDaSemana,
  quantidadeSugerida,
  type Semana,
} from "../src/regras.ts";

const semanas: Semana[] = [1, 2, 3, 4].map((n) => ({ numero: n, inicio: "", fim: "", ehReposicao: n % 2 === 1 }));
const sempreAtivo = [{ inicio: 1, fim: null }];
const consumo = (...q: number[]) => new Map(q.map((v, i) => [i + 1, v]));
const sobras = (c: ReturnType<typeof calcularPessoa>) => c.map((x) => x.saldoFinal);

test("exemplo resolvido do documento (direito 2, saldo inicial 0)", () => {
  // Igor: comeu 1, 0, 3, 2 -> sobra 1, 3, 2, 2
  assert.deepEqual(sobras(calcularPessoa(semanas, [CONFIG_PADRAO], sempreAtivo, consumo(1, 0, 3, 2))), [1, 3, 2, 2]);
  // Fabiana: 2, 2, 2, 2 -> 0, 0, 0, 0
  assert.deepEqual(sobras(calcularPessoa(semanas, [CONFIG_PADRAO], sempreAtivo, consumo(2, 2, 2, 2))), [0, 0, 0, 0]);
  // Leo: 0, 0, 0, 5 -> 2, 4, 6, 3
  assert.deepEqual(sobras(calcularPessoa(semanas, [CONFIG_PADRAO], sempreAtivo, consumo(0, 0, 0, 5))), [2, 4, 6, 3]);
  // Breno: 2, 0, 4, 1 -> 0, 2, 0, 1 (na semana 3 tinha 2 guardadas + 2 = 4)
  const breno = calcularPessoa(semanas, [CONFIG_PADRAO], sempreAtivo, consumo(2, 0, 4, 1));
  assert.deepEqual(sobras(breno), [0, 2, 0, 1]);
  assert.equal(breno[2].disponivel, 4);
});

test("pegar mais que o disponível deixa o saldo negativo (o serviço recusa)", () => {
  const breno = calcularPessoa(semanas, [CONFIG_PADRAO], sempreAtivo, consumo(2, 0, 5));
  assert.equal(breno[2].saldoFinal, -1);
});

test("modo na_reposicao credita direito × N só na semana de reposição", () => {
  const cfg: Config = { ...CONFIG_PADRAO, modoCredito: "na_reposicao" };
  const c = calcularPessoa(semanas, [cfg], sempreAtivo, consumo());
  assert.deepEqual(
    c.map((x) => x.credito),
    [4, 0, 4, 0],
  );
});

test("teto de acúmulo limita o que passa para a semana seguinte", () => {
  const cfg: Config = { ...CONFIG_PADRAO, tetoSaldo: 3 };
  const c = calcularPessoa(semanas, [cfg], sempreAtivo, consumo());
  assert.deepEqual(sobras(c), [2, 4, 5, 5]);
  assert.equal(c[2].saldoAnterior, 3);
});

test("pessoa inativa não recebe direito, mas mantém o que tinha guardado", () => {
  const c = calcularPessoa(semanas, [CONFIG_PADRAO], [{ inicio: 1, fim: 2 }], consumo());
  assert.deepEqual(sobras(c), [2, 4, 4, 4]);
});

test("configuração nova vale a partir da semana indicada", () => {
  const nova: Config = { ...CONFIG_PADRAO, direitoPorSemana: 3, vigenteDesdeSemana: 3 };
  const c = calcularPessoa(semanas, [CONFIG_PADRAO, nova], sempreAtivo, consumo());
  assert.deepEqual(
    c.map((x) => x.credito),
    [2, 2, 3, 3],
  );
});

test("semana vai de sexta até quinta", () => {
  assert.equal(fimDaSemana("2027-01-01", 5), "2027-01-07"); // sexta 01/01 -> quinta 07/01
  assert.equal(fimDaSemana("2026-12-04", 5), "2026-12-10");
});

test("reposição quinzenal e sugestão (13 pessoas × 2 × 2 = 52)", () => {
  assert.equal(ehSemanaDeReposicao(1, null, 2), true);
  assert.equal(ehSemanaDeReposicao(2, 1, 2), false);
  assert.equal(ehSemanaDeReposicao(3, 1, 2), true);
  assert.equal(quantidadeSugerida(13, CONFIG_PADRAO), 52);
});

test("blocos de 4 semanas na visão mensal", () => {
  assert.deepEqual(
    [1, 4, 5, 8, 9].map(blocoDaSemana),
    [1, 1, 2, 2, 3],
  );
});
