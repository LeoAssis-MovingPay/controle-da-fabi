// Ponto de entrada: abre o banco, cria o servidor e escuta na PORTA.

import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { abrirBanco } from "./db.ts";
import { criarServidor } from "./http.ts";
import { Servico } from "./servico.ts";

const porta = Number(process.env.PORTA ?? 8090);
const caminhoBanco = resolve(process.env.BANCO ?? "dados/bolacha.db");
mkdirSync(dirname(caminhoBanco), { recursive: true });

const db = abrirBanco(caminhoBanco);
const servico = new Servico(db);
// sem SESSAO_SEGREDO no .env, gera um e guarda no banco (as sessões sobrevivem a reinícios)
const segredo = process.env.SESSAO_SEGREDO || servico.parametro("sessao_segredo", () => randomBytes(32).toString("hex"));

const servidor = criarServidor(servico, {
  segredo,
  cookieSeguro: process.env.COOKIE_SEGURO === "true",
  pastaPublica: resolve(import.meta.dirname, "..", "public"),
});

servidor.listen(porta, () => {
  console.log(`Controle de Bolacha no ar em http://localhost:${porta} (banco: ${caminhoBanco})`);
});

function encerrar() {
  servidor.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", encerrar);
process.on("SIGINT", encerrar);
