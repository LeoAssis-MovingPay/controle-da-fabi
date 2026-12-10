// Regras de negócio puras (sem banco). Tudo que decide saldo, crédito e reposição mora aqui e tem teste.

import { diaDaSemana, somarDias } from "./datas.ts";

export type ModoCredito = "semanal" | "na_reposicao";

export interface Config {
  direitoPorSemana: number;
  /** N: repõe a cada N semanas (1 = toda sexta, 2 = quinzenal) */
  frequenciaReposicao: number;
  /** 0 = domingo ... 5 = sexta */
  diaReposicao: number;
  /** semanal: credita o direito toda semana; na_reposicao: credita direito × N só na semana de reposição */
  modoCredito: ModoCredito;
  /** máximo que pode ficar guardado de uma semana para outra; null = sem limite */
  tetoSaldo: number | null;
  /** número da semana a partir da qual esta configuração vale */
  vigenteDesdeSemana: number;
}

export const CONFIG_PADRAO: Config = {
  direitoPorSemana: 2,
  frequenciaReposicao: 2,
  diaReposicao: 5,
  modoCredito: "semanal",
  tetoSaldo: null,
  vigenteDesdeSemana: 1,
};

export interface Semana {
  numero: number;
  inicio: string;
  fim: string;
  ehReposicao: boolean;
}

/** Semanas em que a pessoa está ativa: [inicio, fim] inclusivo; fim null = ainda ativa. */
export interface Periodo {
  inicio: number;
  fim: number | null;
}

export interface Celula {
  semana: number;
  ativo: boolean;
  saldoAnterior: number;
  credito: number;
  disponivel: number;
  consumido: number;
  saldoFinal: number;
}

/** Configuração que vale para a semana `numero`. `configs` em ordem de vigência (a última cadastrada ganha empate). */
export function configDaSemana(configs: Config[], numero: number): Config {
  let escolhida = configs[0] ?? CONFIG_PADRAO;
  for (const c of configs) if (c.vigenteDesdeSemana <= numero) escolhida = c;
  return escolhida;
}

export function ativoNaSemana(periodos: Periodo[], numero: number): boolean {
  return periodos.some((p) => p.inicio <= numero && (p.fim === null || p.fim >= numero));
}

export function creditoDaSemana(cfg: Config, semana: Semana, ativo: boolean): number {
  if (!ativo) return 0;
  if (cfg.modoCredito === "semanal") return cfg.direitoPorSemana;
  return semana.ehReposicao ? cfg.direitoPorSemana * cfg.frequenciaReposicao : 0;
}

/**
 * Saldo semana a semana de uma pessoa.
 * saldo = saldo anterior (limitado ao teto, se houver) + direito da semana − consumido. Nunca zera na virada do mês.
 * Pessoa inativa não recebe crédito, mas o que tinha guardado fica guardado.
 */
export function calcularPessoa(
  semanas: Semana[],
  configs: Config[],
  periodos: Periodo[],
  consumo: Map<number, number>,
): Celula[] {
  const celulas: Celula[] = [];
  let saldo = 0;
  for (const semana of semanas) {
    const cfg = configDaSemana(configs, semana.numero);
    const ativo = ativoNaSemana(periodos, semana.numero);
    const saldoAnterior = cfg.tetoSaldo === null ? saldo : Math.min(saldo, cfg.tetoSaldo);
    const credito = creditoDaSemana(cfg, semana, ativo);
    const disponivel = saldoAnterior + credito;
    const consumido = consumo.get(semana.numero) ?? 0;
    saldo = disponivel - consumido;
    celulas.push({ semana: semana.numero, ativo, saldoAnterior, credito, disponivel, consumido, saldoFinal: saldo });
  }
  return celulas;
}

/** Última data da semana que começa em `inicio`: a véspera do próximo dia de reposição. */
export function fimDaSemana(inicio: string, diaReposicao: number): string {
  let d = somarDias(inicio, 1);
  while (diaDaSemana(d) !== diaReposicao) d = somarDias(d, 1);
  return somarDias(d, -1);
}

/** A semana é de reposição quando já se passaram N semanas desde a última (a primeira semana sempre é). */
export function ehSemanaDeReposicao(numero: number, ultimaReposicao: number | null, frequencia: number): boolean {
  return ultimaReposicao === null || numero - ultimaReposicao >= frequencia;
}

/** Quantidade sugerida para repor: pessoas ativas × direito × N. */
export function quantidadeSugerida(ativos: number, cfg: Config): number {
  return ativos * cfg.direitoPorSemana * cfg.frequenciaReposicao;
}

/** A visão mensal mostra sempre 4 semanas: semanas 1-4 são o bloco 1, 5-8 o bloco 2 e assim por diante. */
export function blocoDaSemana(numero: number): number {
  return Math.floor((numero - 1) / 4) + 1;
}
