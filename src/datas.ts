// Datas sempre como texto "aaaa-mm-dd" (dia de calendário, sem hora). "Hoje" é no fuso de São Paulo.

const UM_DIA = 86_400_000;

export function paraData(iso: string): Date {
  const [a, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d));
}

export function paraIso(data: Date): string {
  return data.toISOString().slice(0, 10);
}

export function somarDias(iso: string, dias: number): string {
  return paraIso(new Date(paraData(iso).getTime() + dias * UM_DIA));
}

/** 0 = domingo ... 5 = sexta, 6 = sábado */
export function diaDaSemana(iso: string): number {
  return paraData(iso).getUTCDay();
}

export function hojeSaoPaulo(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** O último `dia` da semana (ex.: sexta) igual ou anterior a `iso`. */
export function ultimoDiaAte(iso: string, dia: number): string {
  return somarDias(iso, -((diaDaSemana(iso) - dia + 7) % 7));
}

/** dd/mm */
export function br(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${d}/${m}`;
}

export const NOMES_DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
