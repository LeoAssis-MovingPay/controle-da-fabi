// Servidor HTTP sem framework: API JSON em /api e as telas (pasta public) no resto.

import { createHmac, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { ErroNegocio, type Servico, type Usuario } from "./servico.ts";

export interface OpcoesServidor {
  segredo: string;
  cookieSeguro: boolean;
  pastaPublica: string;
}

interface Contexto {
  req: IncomingMessage;
  res: ServerResponse;
  params: string[];
  query: URLSearchParams;
  corpo: Record<string, unknown>;
  usuario: Usuario | null;
}

type Acao = (ctx: Contexto) => unknown | Promise<unknown>;

const COOKIE = "bolacha_sessao";
const DURACAO_SESSAO_MS = 30 * 24 * 3600 * 1000;

const TIPOS: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

class RespostaCrua {
  status: number;
  tipo: string;
  corpo: string;
  cabecalhos: Record<string, string>;
  constructor(status: number, tipo: string, corpo: string, cabecalhos: Record<string, string> = {}) {
    this.status = status;
    this.tipo = tipo;
    this.corpo = corpo;
    this.cabecalhos = cabecalhos;
  }
}

export function criarServidor(servico: Servico, opcoes: OpcoesServidor): Server {
  const assinar = (texto: string) => createHmac("sha256", opcoes.segredo).update(texto).digest("base64url");

  function criarToken(id: number): string {
    const corpo = `${id}.${Date.now() + DURACAO_SESSAO_MS}`;
    return `${corpo}.${assinar(corpo)}`;
  }

  function lerToken(token: string | undefined): number | null {
    if (!token) return null;
    const partes = token.split(".");
    if (partes.length !== 3) return null;
    const corpo = `${partes[0]}.${partes[1]}`;
    const esperado = Buffer.from(assinar(corpo));
    const recebido = Buffer.from(partes[2]);
    if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return null;
    if (Number(partes[1]) < Date.now()) return null;
    return Number(partes[0]);
  }

  function cookieSessao(valor: string, maxAge: number): string {
    return `${COOKIE}=${valor}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${opcoes.cookieSeguro ? "; Secure" : ""}`;
  }

  // tentativas de PIN por IP (evita chute de PIN)
  const tentativas = new Map<string, { n: number; ate: number }>();
  function limitarLogin(ip: string): void {
    const agora = Date.now();
    const t = tentativas.get(ip);
    if (t && t.ate > agora && t.n >= 10) throw new ErroNegocio("Muitas tentativas. Espere 5 minutos.", 429);
    if (!t || t.ate <= agora) tentativas.set(ip, { n: 1, ate: agora + 5 * 60_000 });
    else t.n++;
  }

  const exigir = (ctx: Contexto): Usuario => {
    if (!ctx.usuario) throw new ErroNegocio("Entre com seu nome e PIN.", 401);
    return ctx.usuario;
  };
  const id = (ctx: Contexto, i = 0) => Number(ctx.params[i]);

  const rotas: [string, RegExp, Acao][] = [
    ["GET", /^\/api\/status$/, () => ({ ok: true, semana: servico.semanaAtual().numero })],

    // acesso
    [
      "GET",
      /^\/api\/sessao$/,
      (c) => ({ usuario: c.usuario, precisaConfigurar: servico.precisaConfigurar(), pessoas: servico.opcoesDeLogin() }),
    ],
    [
      "POST",
      /^\/api\/configurar$/,
      (c) => {
        const u = servico.configurar(c.corpo.nome, c.corpo.pin);
        return new RespostaCrua(200, "application/json", JSON.stringify({ usuario: u }), {
          "Set-Cookie": cookieSessao(criarToken(u.id), DURACAO_SESSAO_MS / 1000),
        });
      },
    ],
    [
      "POST",
      /^\/api\/entrar$/,
      (c) => {
        limitarLogin(c.req.socket.remoteAddress ?? "?");
        const u = servico.entrar(c.corpo.pessoaId, c.corpo.pin);
        if (!u) throw new ErroNegocio("PIN incorreto.", 401);
        return new RespostaCrua(200, "application/json", JSON.stringify({ usuario: u }), {
          "Set-Cookie": cookieSessao(criarToken(u.id), DURACAO_SESSAO_MS / 1000),
        });
      },
    ],
    [
      "POST",
      /^\/api\/sair$/,
      () => new RespostaCrua(200, "application/json", "{}", { "Set-Cookie": cookieSessao("", 0) }),
    ],
    [
      "POST",
      /^\/api\/meu-pin$/,
      (c) => {
        servico.trocarMeuPin(exigir(c), c.corpo.atual, c.corpo.novo);
        return { ok: true };
      },
    ],

    // painel e lançamentos
    ["GET", /^\/api\/painel$/, (c) => servico.painel(exigir(c), Number(c.query.get("bloco")) || undefined)],
    [
      "GET",
      /^\/api\/resumo\/(\d+)$/,
      (c) => servico.resumoDaPessoa(exigir(c), id(c)),
    ],
    [
      "GET",
      /^\/api\/lancamentos$/,
      (c) => servico.lancamentosDe(exigir(c), Number(c.query.get("pessoa")), Number(c.query.get("semana"))),
    ],
    ["POST", /^\/api\/lancamentos$/, (c) => servico.lancar(exigir(c), c.corpo)],
    ["PUT", /^\/api\/lancamentos\/(\d+)$/, (c) => servico.editarLancamento(exigir(c), id(c), c.corpo.quantidade)],
    ["DELETE", /^\/api\/lancamentos\/(\d+)$/, (c) => servico.apagarLancamento(exigir(c), id(c))],

    // pessoas
    [
      "GET",
      /^\/api\/pessoas$/,
      (c) => {
        const u = exigir(c);
        return u.perfil === "admin" ? servico.pessoas() : servico.pessoas().filter((p) => p.id === u.id);
      },
    ],
    ["POST", /^\/api\/pessoas$/, (c) => servico.criarPessoa(exigir(c), c.corpo)],
    ["PUT", /^\/api\/pessoas\/(\d+)$/, (c) => servico.editarPessoa(exigir(c), id(c), c.corpo)],
    ["POST", /^\/api\/pessoas\/(\d+)\/desativar$/, (c) => servico.desativarPessoa(exigir(c), id(c))],
    ["POST", /^\/api\/pessoas\/(\d+)\/reativar$/, (c) => servico.reativarPessoa(exigir(c), id(c))],

    // configuração, reposição, relatórios
    [
      "GET",
      /^\/api\/configuracao$/,
      (c) => {
        exigir(c);
        return servico.configuracao();
      },
    ],
    ["PUT", /^\/api\/configuracao$/, (c) => servico.salvarConfiguracao(exigir(c), c.corpo)],
    [
      "GET",
      /^\/api\/reposicoes$/,
      (c) => {
        exigir(c);
        const atual = servico.semanaAtual();
        return {
          semanaAtual: atual,
          sugerida: servico.sugestaoDeReposicao(atual.numero),
          estoque: servico.estoque(),
          historico: servico.reposicoes(),
        };
      },
    ],
    ["POST", /^\/api\/reposicoes$/, (c) => servico.registrarReposicao(exigir(c), c.corpo)],
    ["GET", /^\/api\/relatorio$/, (c) => servico.relatorio(exigir(c), String(c.query.get("mes")))],
    [
      "GET",
      /^\/api\/relatorio\.csv$/,
      (c) => {
        const mes = String(c.query.get("mes"));
        return new RespostaCrua(200, "text/csv; charset=utf-8", servico.relatorioCsv(exigir(c), mes), {
          "Content-Disposition": `attachment; filename="bolachas-${mes}.csv"`,
        });
      },
    ],
    ["GET", /^\/api\/auditoria$/, (c) => servico.auditoria(exigir(c))],
  ];

  async function lerCorpo(req: IncomingMessage): Promise<Record<string, unknown>> {
    if (req.method === "GET" || req.method === "HEAD") return {};
    let total = 0;
    const partes: Buffer[] = [];
    for await (const parte of req) {
      total += (parte as Buffer).length;
      if (total > 100_000) throw new ErroNegocio("Requisição grande demais.", 413);
      partes.push(parte as Buffer);
    }
    if (!partes.length) return {};
    try {
      const v = JSON.parse(Buffer.concat(partes).toString("utf8"));
      return v && typeof v === "object" ? v : {};
    } catch {
      throw new ErroNegocio("JSON inválido.");
    }
  }

  function lerCookie(req: IncomingMessage, nome: string): string | undefined {
    for (const parte of (req.headers.cookie ?? "").split(";")) {
      const [k, ...v] = parte.trim().split("=");
      if (k === nome) return v.join("=");
    }
    return undefined;
  }

  function enviar(res: ServerResponse, status: number, tipo: string, corpo: string | Buffer, extra: Record<string, string> = {}) {
    res.writeHead(status, {
      "Content-Type": tipo,
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'",
      ...extra,
    });
    res.end(corpo);
  }

  async function estatico(res: ServerResponse, caminho: string) {
    const relativo = normalize(caminho === "/" ? "/index.html" : caminho).replace(/^(\.\.[/\\])+/, "");
    let arquivo = join(opcoes.pastaPublica, relativo);
    if (!arquivo.startsWith(opcoes.pastaPublica)) return enviar(res, 404, "text/plain", "não encontrado");
    let conteudo: Buffer;
    try {
      conteudo = await readFile(arquivo);
    } catch {
      arquivo = join(opcoes.pastaPublica, "index.html");
      conteudo = await readFile(arquivo);
    }
    const tipo = TIPOS[extname(arquivo)] ?? "application/octet-stream";
    enviar(res, 200, tipo, conteudo, { "Cache-Control": "no-cache" });
  }

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://local");
    try {
      if (!url.pathname.startsWith("/api/")) {
        if (req.method !== "GET" && req.method !== "HEAD") return enviar(res, 405, "text/plain", "método não permitido");
        return await estatico(res, url.pathname);
      }
      servico.sincronizar();
      for (const [metodo, padrao, acao] of rotas) {
        if (metodo !== req.method) continue;
        const m = url.pathname.match(padrao);
        if (!m) continue;
        const idSessao = lerToken(lerCookie(req, COOKIE));
        const ctx: Contexto = {
          req,
          res,
          params: m.slice(1),
          query: url.searchParams,
          corpo: await lerCorpo(req),
          usuario: idSessao === null ? null : servico.usuarioAtivo(idSessao),
        };
        const r = await acao(ctx);
        if (r instanceof RespostaCrua) return enviar(res, r.status, r.tipo, r.corpo, { "Cache-Control": "no-store", ...r.cabecalhos });
        return enviar(res, 200, "application/json; charset=utf-8", JSON.stringify(r ?? null), { "Cache-Control": "no-store" });
      }
      enviar(res, 404, "application/json; charset=utf-8", JSON.stringify({ erro: "Rota não encontrada." }));
    } catch (e) {
      if (e instanceof ErroNegocio) {
        return enviar(res, e.status, "application/json; charset=utf-8", JSON.stringify({ erro: e.message }));
      }
      console.error(new Date().toISOString(), req.method, url.pathname, e);
      enviar(res, 500, "application/json; charset=utf-8", JSON.stringify({ erro: "Erro interno. Tente de novo." }));
    }
  });
}
