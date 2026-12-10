// Cópia consistente do banco (funciona com o sistema no ar).
//   node src/cli/backup.ts /backups/bolacha-20270101-023000.db

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const destino = process.argv[2];
if (!destino) {
  console.error("uso: node src/cli/backup.ts <arquivo-destino.db>");
  process.exit(1);
}
const caminho = resolve(destino);
if (existsSync(caminho)) {
  console.error(`já existe: ${caminho}`);
  process.exit(1);
}
const db = new DatabaseSync(resolve(process.env.BANCO ?? "dados/bolacha.db"), { readOnly: true });
db.prepare("vacuum into ?").run(caminho);
db.close();

const copia = new DatabaseSync(caminho, { readOnly: true });
const ok = copia.prepare("pragma integrity_check").get() as { integrity_check: string };
const pessoas = copia.prepare("select count(*) as n from pessoas").get() as { n: number };
copia.close();
if (ok.integrity_check !== "ok") {
  console.error(`backup com problema: ${ok.integrity_check}`);
  process.exit(1);
}
console.log(`backup ok: ${caminho} (${pessoas.n} pessoas)`);
