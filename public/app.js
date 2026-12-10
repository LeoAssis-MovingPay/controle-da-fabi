// Controle de Bolacha — telas (JavaScript puro, sem build).
"use strict";

const estado = { usuario: null, sessao: null };
const app = document.getElementById("app");
const modal = document.getElementById("modal");

// ---------- utilidades ----------

function h(tag, atributos, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(atributos || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const f of filhos.flat(Infinity)) {
    if (f === null || f === undefined || f === false) continue;
    el.append(f instanceof Node ? f : document.createTextNode(String(f)));
  }
  return el;
}

async function api(metodo, caminho, corpo) {
  const r = await fetch(caminho, {
    method: metodo,
    headers: corpo ? { "Content-Type": "application/json" } : {},
    body: corpo ? JSON.stringify(corpo) : undefined,
    credentials: "same-origin",
  });
  const dados = r.headers.get("content-type")?.includes("json") ? await r.json() : null;
  if (r.status === 401 && estado.usuario) {
    estado.usuario = null;
    iniciar();
  }
  if (!r.ok) throw new Error(dados?.erro || `Erro ${r.status}`);
  return dados;
}

let temporizadorAviso;
function avisar(texto, ruim = false) {
  const el = document.getElementById("aviso");
  el.textContent = texto;
  el.className = `aviso visivel${ruim ? " ruim" : ""}`;
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => (el.className = "aviso"), ruim ? 5000 : 2500);
}

const br = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "—");
const dataHora = (iso) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const ehAdmin = () => estado.usuario?.perfil === "admin";

function abrirModal(...conteudo) {
  modal.replaceChildren(h("div", { class: "corpo" }, ...conteudo));
  modal.showModal();
}
const fecharModal = () => modal.close();
modal.addEventListener("click", (e) => {
  if (e.target === modal) fecharModal();
});

// ---------- início, entrar, configurar ----------

async function iniciar() {
  try {
    estado.sessao = await api("GET", "/api/sessao");
    estado.usuario = estado.sessao.usuario;
  } catch (e) {
    app.replaceChildren(h("div", { class: "carregando" }, `Não consegui falar com o servidor: ${e.message}`));
    return;
  }
  app.className = "";
  if (!estado.usuario) return estado.sessao.precisaConfigurar ? telaConfigurar() : telaEntrar();
  if (!location.hash) location.hash = "#/lancar";
  desenhar();
}

function caixaEntrar(titulo, ...conteudo) {
  app.replaceChildren(
    h(
      "div",
      { class: "tela-entrar" },
      h(
        "div",
        { class: "caixa-entrar" },
        h("header", {}, h("img", { src: "/icone.svg", alt: "" }), h("h2", {}, "Controle de Bolacha"), h("small", {}, titulo)),
        ...conteudo,
      ),
    ),
  );
}

function telaEntrar() {
  const erro = h("div", { class: "erro" });
  const pessoas = estado.sessao.pessoas;
  const seletor = h("select", { id: "pessoa", required: true }, h("option", { value: "" }, "Escolha seu nome"), pessoas.map((p) => h("option", { value: p.id }, p.nome)));
  const ultimo = localStorageSeguro("get", "bolacha_ultimo");
  if (ultimo && pessoas.some((p) => String(p.id) === ultimo)) seletor.value = ultimo;
  const pin = h("input", { id: "pin", type: "password", inputmode: "numeric", autocomplete: "current-password", pattern: "\\d*", maxlength: 8, required: true });
  const form = h(
    "form",
    {
      onsubmit: async (e) => {
        e.preventDefault();
        erro.textContent = "";
        try {
          await api("POST", "/api/entrar", { pessoaId: Number(seletor.value), pin: pin.value });
          localStorageSeguro("set", "bolacha_ultimo", seletor.value);
          location.hash = "#/lancar";
          iniciar();
        } catch (err) {
          erro.textContent = err.message;
          pin.value = "";
          pin.focus();
        }
      },
    },
    h("label", { for: "pessoa" }, "Quem é você?"),
    seletor,
    h("label", { for: "pin" }, "PIN"),
    pin,
    erro,
    h("button", { class: "primario", type: "submit" }, "Entrar"),
    pessoas.length === 0 ? h("p", { class: "dica" }, "Ninguém tem PIN ainda. Peça para um administrador cadastrar o seu.") : null,
    h("p", { class: "dica" }, "Esqueceu o PIN? Um administrador troca para você."),
  );
  caixaEntrar("2 por semana, o que sobra fica guardado", form);
  (seletor.value ? pin : seletor).focus();
}

function telaConfigurar() {
  const erro = h("div", { class: "erro" });
  const nome = h("input", { id: "nome", maxlength: 40, required: true, placeholder: "Seu primeiro nome ou apelido" });
  const pin = h("input", { id: "pin", type: "password", inputmode: "numeric", maxlength: 8, required: true, placeholder: "4 a 8 números" });
  caixaEntrar(
    "Primeiro acesso",
    h(
      "form",
      {
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            await api("POST", "/api/configurar", { nome: nome.value, pin: pin.value });
            location.hash = "#/pessoas";
            iniciar();
          } catch (err) {
            erro.textContent = err.message;
          }
        },
      },
      h("p", {}, "Crie o primeiro administrador. Depois você cadastra as outras pessoas."),
      h("label", { for: "nome" }, "Nome"),
      nome,
      h("label", { for: "pin" }, "PIN"),
      pin,
      erro,
      h("button", { class: "primario", type: "submit" }, "Começar"),
    ),
  );
  nome.focus();
}

function localStorageSeguro(op, chave, valor) {
  try {
    if (op === "get") return localStorage.getItem(chave);
    localStorage.setItem(chave, valor);
  } catch {
    return null;
  }
  return null;
}

// ---------- casca e rotas ----------

const ROTAS = [
  { caminho: "#/lancar", nome: "Lançar", tela: telaLancar },
  { caminho: "#/painel", nome: "Painel do mês", tela: telaPainel },
  { caminho: "#/pessoas", nome: "Pessoas", tela: telaPessoas, admin: true },
  { caminho: "#/reposicao", nome: "Reposição", tela: telaReposicao, admin: true },
  { caminho: "#/configuracoes", nome: "Configurações", tela: telaConfiguracoes, admin: true },
  { caminho: "#/historico", nome: "Histórico", tela: telaHistorico, admin: true },
];

async function sair() {
  await api("POST", "/api/sair");
  estado.usuario = null;
  location.hash = "";
  iniciar();
}

function trocarPin() {
  const atual = h("input", { type: "password", inputmode: "numeric", maxlength: 8 });
  const novo = h("input", { type: "password", inputmode: "numeric", maxlength: 8 });
  const erro = h("div", { class: "erro" });
  abrirModal(
    h("h2", {}, "Trocar meu PIN"),
    h("label", {}, "PIN atual"),
    atual,
    h("label", {}, "PIN novo (4 a 8 números)"),
    novo,
    erro,
    h(
      "div",
      { class: "acoes" },
      h("button", { onclick: fecharModal }, "Cancelar"),
      h(
        "button",
        {
          class: "primario",
          onclick: async () => {
            try {
              await api("POST", "/api/meu-pin", { atual: atual.value, novo: novo.value });
              fecharModal();
              avisar("PIN trocado.");
            } catch (e) {
              erro.textContent = e.message;
            }
          },
        },
        "Salvar",
      ),
    ),
  );
}

async function desenhar() {
  if (!estado.usuario) return;
  const rotas = ROTAS.filter((r) => !r.admin || ehAdmin());
  const rota = rotas.find((r) => location.hash.startsWith(r.caminho)) || rotas[0];
  const links = (classe) => rotas.map((r) => h("a", { href: r.caminho, class: r === rota ? "ativo" : "" }, r.nome));
  const conteudo = h("main", { class: "conteudo" });
  app.replaceChildren(
    h("div", { class: "barra-celular" }, h("b", {}, "Controle de Bolacha"), h("span", {}, h("button", { class: "mini", onclick: trocarPin }, estado.usuario.nome), " ", h("button", { class: "mini", onclick: sair }, "Sair"))),
    h(
      "div",
      { class: "casca" },
      h(
        "nav",
        { class: "lateral" },
        h("div", { class: "marca" }, h("img", { src: "/icone.svg", alt: "" }), h("div", {}, h("b", {}, "Controle de Bolacha"), h("small", {}, "MovingPay · Suporte"))),
        links(),
        h(
          "div",
          { class: "rodape" },
          `Olá, ${estado.usuario.nome}`,
          h("br"),
          h("small", {}, ehAdmin() ? "Administrador" : "Cada pessoa tem direito às suas bolachas da semana"),
          h("button", { class: "mini", onclick: trocarPin }, "Trocar meu PIN"),
          h("button", { class: "mini", onclick: sair }, "Sair"),
        ),
      ),
      conteudo,
    ),
    h("nav", { class: "abas-celular" }, links()),
  );
  conteudo.append(h("div", { class: "carregando" }, "Carregando…"));
  try {
    await rota.tela(conteudo);
  } catch (e) {
    conteudo.replaceChildren(h("div", { class: "cartao" }, h("p", { class: "erro" }, e.message)));
  }
}

window.addEventListener("hashchange", desenhar);

// ---------- Lançar consumo ----------

async function telaLancar(raiz, pessoaEscolhida) {
  const pessoaId = pessoaEscolhida || Number(sessionStorage.getItem("bolacha_pessoa")) || estado.usuario.id;
  let pessoas = [];
  if (ehAdmin()) pessoas = (await api("GET", "/api/pessoas")).filter((p) => p.ativo);
  const id = pessoas.length && !pessoas.some((p) => p.id === pessoaId) ? estado.usuario.id : pessoaId;
  const r = await api("GET", `/api/resumo/${id}`);
  const c = r.celula;
  const restante = c.saldoFinal;
  let escolhido = 0;

  const antesDepois = h("div", { class: "antes-depois" });
  const confirmar = h("button", { class: "primario confirmar", disabled: true }, "Escolha quantas pegou");
  const botoes = [1, 2, 3].map((q) =>
    h(
      "button",
      {
        disabled: q > restante,
        onclick: () => {
          escolhido = q;
          botoes.forEach((b, i) => b.classList.toggle("escolhido", i + 1 === q));
          antesDepois.replaceChildren("Antes: ", h("b", {}, restante), h("span", { class: "seta" }, "→"), "Depois: ", h("b", {}, restante - q));
          confirmar.disabled = false;
          confirmar.textContent = `Confirmar ${plural(q, "bolacha", "bolachas")}`;
        },
      },
      `+${q}`,
    ),
  );
  confirmar.addEventListener("click", async () => {
    confirmar.disabled = true;
    try {
      const res = await api("POST", "/api/lancamentos", { pessoaId: id, quantidade: escolhido });
      avisar(`Lançado! ${r.pessoa.nome} ainda tem ${plural(res.depois.saldoFinal, "bolacha", "bolachas")} nesta semana.`);
      telaLancar(raiz, id);
    } catch (e) {
      avisar(e.message, true);
      confirmar.disabled = false;
    }
  });

  const seletor = ehAdmin()
    ? h(
        "div",
        {},
        h("label", { for: "quem" }, "Lançar para"),
        h(
          "select",
          {
            id: "quem",
            onchange: (e) => {
              sessionStorage.setItem("bolacha_pessoa", e.target.value);
              telaLancar(raiz, Number(e.target.value));
            },
          },
          pessoas.map((p) => h("option", { value: p.id, selected: p.id === id }, p.nome)),
        ),
      )
    : null;

  raiz.replaceChildren(
    h(
      "div",
      { class: "lancar" },
      h("h1", {}, "Lançar consumo"),
      seletor,
      ehAdmin() ? null : h("p", {}, `Olá, ${r.pessoa.nome}`),
      h(
        "div",
        { class: "saldo-grande" },
        h("div", {}, ehAdmin() && id !== estado.usuario.id ? `${r.pessoa.nome} tem` : "Você tem", h("div", { class: "numero" }, restante), `${restante === 1 ? "bolacha disponível" : "bolachas disponíveis"} nesta semana`, h("div", { class: "dica" }, `${br(r.semana.inicio)} a ${br(r.semana.fim)}`)),
        h(
          "div",
          { class: "mini-cartoes" },
          h("div", {}, h("small", {}, "guardado"), h("b", {}, c.saldoAnterior)),
          h("div", {}, h("small", {}, "direito"), h("b", {}, c.credito)),
          h("div", {}, h("small", {}, "já pegou"), h("b", {}, c.consumido)),
        ),
      ),
      h("div", { class: "botoes-mais" }, botoes),
      restante === 0 ? h("p", { class: "dica" }, "Acabou o saldo desta semana. Na próxima semana entra o direito de novo.") : null,
      antesDepois,
      confirmar,
      h(
        "div",
        { class: "cartao", style: null },
        h("h2", {}, ehAdmin() && id !== estado.usuario.id ? `Lançamentos de ${r.pessoa.nome} na semana` : "Seus lançamentos da semana"),
        r.lancamentos.length === 0
          ? h("p", { class: "dica" }, "Nada lançado ainda.")
          : h(
              "ul",
              { class: "lista-simples" },
              r.lancamentos
                .slice()
                .reverse()
                .map((l) =>
                  h(
                    "li",
                    {},
                    h("span", {}, dataHora(l.registradoEm), l.registradoPor && l.registradoPor !== r.pessoa.nome ? h("small", { class: "dica" }, ` · por ${l.registradoPor}`) : null),
                    h(
                      "span",
                      {},
                      h("b", {}, `−${plural(l.quantidade, "bolacha", "bolachas")}`),
                      " ",
                      h(
                        "button",
                        {
                          class: "mini perigo",
                          title: "Desfazer",
                          onclick: async () => {
                            if (!confirm(`Apagar o lançamento de ${l.quantidade}?`)) return;
                            try {
                              await api("DELETE", `/api/lancamentos/${l.id}`);
                              avisar("Lançamento apagado.");
                              telaLancar(raiz, id);
                            } catch (e) {
                              avisar(e.message, true);
                            }
                          },
                        },
                        "desfazer",
                      ),
                    ),
                  ),
                ),
            ),
      ),
    ),
  );
}

// ---------- Painel do mês ----------

let blocoVisto = null;

async function telaPainel(raiz) {
  const p = await api("GET", `/api/painel${blocoVisto ? `?bloco=${blocoVisto}` : ""}`);
  blocoVisto = p.bloco;
  const e = p.estoque;
  const s0 = p.semanas[0];
  const sN = p.semanas[p.semanas.length - 1];
  const ir = (b) => {
    blocoVisto = b;
    telaPainel(raiz);
  };

  const cabecalho = h(
    "div",
    { class: "cabecalho-painel" },
    h("h1", {}, "Painel do mês"),
    h(
      "div",
      { class: "navegacao-bloco" },
      h("button", { disabled: p.bloco <= 1, onclick: () => ir(p.bloco - 1), "aria-label": "Bloco anterior" }, "‹"),
      h("div", {}, h("b", {}, `${br(s0.inicio)} – ${br(sN.fim)}`), h("small", {}, p.bloco === p.blocoAtual ? "bloco atual · 4 semanas" : "bloco de 4 semanas")),
      h("button", { disabled: p.bloco >= p.totalBlocos, onclick: () => ir(p.bloco + 1), "aria-label": "Próximo bloco" }, "›"),
      p.bloco !== p.blocoAtual ? h("button", { class: "mini", onclick: () => ir(p.blocoAtual) }, "Hoje") : null,
    ),
  );

  const indicadores = h(
    "div",
    { class: "grade-cartoes" },
    h("div", { class: "indicador" }, h("small", {}, "Estoque"), h("b", {}, e.emEstoque)),
    h("div", { class: `indicador ${e.cobre ? "ok" : "ruim"}` }, h("small", {}, "Saldo guardado de todos"), h("b", {}, e.saldoGuardado), h("small", {}, e.cobre ? "o estoque cobre" : "o estoque não cobre")),
    h("div", { class: "indicador" }, h("small", {}, "Próxima reposição"), h("b", {}, `${DIAS[new Date(e.proximaReposicao + "T12:00").getDay()]} ${br(e.proximaReposicao)}`)),
  );

  const pendente = e.reposicaoPendente && ehAdmin()
    ? h("div", { class: "cartao creme" }, h("b", {}, "Reposição desta semana ainda não registrada. "), `Sugerido: ${e.reposicaoPendente.sugerida}. `, h("a", { href: "#/reposicao" }, "Registrar agora"))
    : null;

  const cabecalhoTabela = h(
    "tr",
    {},
    h("th", {}, "Pessoa"),
    h("th", { class: "num" }, "Saldo anterior"),
    p.semanas.map((s) => h("th", { class: s.numero === p.semanaAtual ? "atual" : "" }, `Semana ${s.posicao}${s.ehReposicao ? " · reposição" : ""}`, h("br"), h("small", {}, `${br(s.inicio)} a ${br(s.fim)}`))),
  );
  const linhas = p.linhas.map((l) =>
    h(
      "tr",
      {},
      h("td", { class: l.pessoa.ativo ? "" : "pessoa-inativa" }, l.pessoa.nome, l.pessoa.ativo ? "" : " (inativa)"),
      h("td", { class: "num" }, l.saldoAnterior),
      l.celulas.map((c) => {
        const s = p.semanas.find((x) => x.numero === c.semana);
        if (s.futura) return h("td", { class: "celula futura" }, "—");
        const clicavel = ehAdmin() || (l.pessoa.id === estado.usuario.id && !s.fechada);
        return h(
          "td",
          {
            class: `celula${clicavel ? " clicavel" : ""}${c.semana === p.semanaAtual ? " atual" : ""}`,
            title: `direito ${c.credito} · disponível ${c.disponivel}`,
            onclick: clicavel ? () => editarCelula(l.pessoa, s, () => telaPainel(raiz)) : undefined,
          },
          h("b", {}, `comeu ${c.consumido}`),
          h("small", {}, `sobra ${c.saldoFinal}`),
        );
      }),
    ),
  );

  const resumo = p.resumo
    ? h(
        "div",
        {},
        h("h2", {}, `Resumo do estoque (${plural(p.linhas.filter((l) => l.pessoa.ativo).length, "pessoa ativa", "pessoas ativas")})`),
        h(
          "div",
          { class: "tabela-rolagem" },
          h(
            "table",
            {},
            h("tr", {}, ["Semana", "Reposição?", "Repor", "Reposto", "Direito creditado", "Consumido", "Saldo guardado"].map((t, i) => h("th", { class: i > 1 ? "num" : "" }, t))),
            p.resumo.map((r, i) => {
              const s = p.semanas[i];
              return h(
                "tr",
                {},
                h("td", { class: s.numero === p.semanaAtual ? "atual" : "" }, `Semana ${i + 1} (${br(s.inicio)})`),
                h("td", {}, r.ehReposicao ? `Sim (${DIAS[new Date(s.inicio + "T12:00").getDay()]})` : "Não"),
                h("td", { class: "num" }, r.repor ?? "—"),
                h("td", { class: "num" }, r.reposto ?? "—"),
                h("td", { class: "num" }, s.futura ? "—" : r.credito),
                h("td", { class: "num" }, s.futura ? "—" : r.consumido),
                h("td", { class: "num" }, s.futura ? "—" : r.saldoGuardado),
              );
            }),
          ),
        ),
        h("p", { class: "dica" }, "\"Repor\" é a quantidade sugerida para cobrir o direito do ciclo; \"Saldo guardado\" é o total que as pessoas acumularam e ainda podem pegar."),
      )
    : null;

  raiz.replaceChildren(
    ...[cabecalho,
    indicadores,
    pendente,
    h("div", { class: "tabela-rolagem" }, h("table", {}, cabecalhoTabela, linhas)),
    h("p", { class: "dica" }, ehAdmin() ? "Clique numa célula para ver, corrigir ou lançar consumo daquela semana." : "Para lançar, use a tela Lançar."),
    resumo].filter(Boolean),
  );
}

async function editarCelula(pessoa, semana, aoMudar) {
  const lista = await api("GET", `/api/lancamentos?pessoa=${pessoa.id}&semana=${semana.numero}`);
  const erro = h("div", { class: "erro" });
  const executar = async (fn) => {
    try {
      await fn();
      fecharModal();
      avisar("Salvo.");
      aoMudar();
    } catch (e) {
      erro.textContent = e.message;
    }
  };
  const nova = h("input", { type: "number", min: 1, max: 50, value: 1 });
  abrirModal(
    h("h2", {}, `${pessoa.nome} · semana de ${br(semana.inicio)}`),
    semana.fechada ? h("p", { class: "dica" }, "Semana fechada: a correção fica registrada na auditoria e o saldo é recalculado daí para frente.") : null,
    lista.length === 0
      ? h("p", { class: "dica" }, "Nenhum lançamento nesta semana.")
      : h(
          "ul",
          { class: "lista-simples" },
          lista.map((l) => {
            const qtd = h("input", { type: "number", min: 1, max: 50, value: l.quantidade });
            qtd.style.width = "5rem";
            return h(
              "li",
              {},
              h("span", {}, dataHora(l.registradoEm), l.registradoPor ? h("small", { class: "dica" }, ` · ${l.registradoPor}`) : null),
              h(
                "span",
                {},
                qtd,
                " ",
                h("button", { class: "mini", onclick: () => executar(() => api("PUT", `/api/lancamentos/${l.id}`, { quantidade: Number(qtd.value) })) }, "salvar"),
                " ",
                h("button", { class: "mini perigo", onclick: () => executar(() => api("DELETE", `/api/lancamentos/${l.id}`)) }, "apagar"),
              ),
            );
          }),
        ),
    h("label", {}, "Lançar mais nesta semana"),
    h("div", { class: "linha-form" }, nova, h("button", { class: "primario", onclick: () => executar(() => api("POST", "/api/lancamentos", { pessoaId: pessoa.id, semana: semana.numero, quantidade: Number(nova.value) })) }, "Lançar")),
    erro,
    h("div", { class: "acoes" }, h("button", { onclick: fecharModal }, "Fechar")),
  );
}

// ---------- Pessoas ----------

async function telaPessoas(raiz) {
  const pessoas = await api("GET", "/api/pessoas");
  const nome = h("input", { maxlength: 40, placeholder: "Primeiro nome ou apelido" });
  const pin = h("input", { type: "password", inputmode: "numeric", maxlength: 8, placeholder: "opcional" });
  const perfil = h("select", {}, h("option", { value: "comum" }, "Comum"), h("option", { value: "admin" }, "Administrador"));
  const erro = h("div", { class: "erro" });
  const recarregar = () => telaPessoas(raiz);
  const acao = async (fn, msg) => {
    try {
      await fn();
      avisar(msg);
      recarregar();
    } catch (e) {
      avisar(e.message, true);
    }
  };

  raiz.replaceChildren(
    h("h1", {}, "Pessoas"),
    h(
      "div",
      { class: "cartao" },
      h("h2", {}, "Adicionar pessoa"),
      h(
        "form",
        {
          class: "linha-form",
          onsubmit: async (e) => {
            e.preventDefault();
            try {
              await api("POST", "/api/pessoas", { nome: nome.value, perfil: perfil.value, pin: pin.value });
              avisar(`${nome.value} adicionada. Já recebe o direito desta semana.`);
              recarregar();
            } catch (err) {
              erro.textContent = err.message;
            }
          },
        },
        h("div", {}, h("label", {}, "Nome"), nome),
        h("div", {}, h("label", {}, "PIN (para entrar sozinha)"), pin),
        h("div", {}, h("label", {}, "Perfil"), perfil),
        h("button", { class: "primario", type: "submit" }, "Adicionar"),
      ),
      erro,
      h("p", { class: "dica" }, "Só primeiro nome ou apelido (sem CPF, e-mail ou telefone). Sem PIN, a pessoa não entra no sistema, mas um administrador lança por ela."),
    ),
    h(
      "div",
      { class: "tabela-rolagem" },
      h(
        "table",
        {},
        h("tr", {}, h("th", {}, "Nome"), h("th", {}, "Perfil"), h("th", {}, "Situação"), h("th", {}, "PIN"), h("th", {}, "")),
        pessoas.map((p) =>
          h(
            "tr",
            {},
            h("td", { class: p.ativo ? "" : "pessoa-inativa" }, p.nome),
            h("td", {}, h("span", { class: "etiqueta" }, p.perfil === "admin" ? "Admin" : "Comum")),
            h("td", {}, h("span", { class: `etiqueta ${p.ativo ? "verde" : "cinza"}` }, p.ativo ? "Ativa" : "Inativa")),
            h("td", {}, p.temPin ? "sim" : "—"),
            h(
              "td",
              { class: "num" },
              h("button", { class: "mini", onclick: () => editarPessoa(p, recarregar) }, "Editar"),
              " ",
              p.ativo
                ? h("button", { class: "mini perigo", onclick: () => confirm(`Desativar ${p.nome}? O histórico e o saldo ficam guardados.`) && acao(() => api("POST", `/api/pessoas/${p.id}/desativar`), `${p.nome} desativada.`) }, "Desativar")
                : h("button", { class: "mini", onclick: () => acao(() => api("POST", `/api/pessoas/${p.id}/reativar`), `${p.nome} reativada.`) }, "Reativar"),
            ),
          ),
        ),
      ),
    ),
    h("p", { class: "dica" }, "Desativar tira a pessoa do controle a partir da próxima semana, sem apagar histórico nem saldo. Dá para reativar."),
  );
}

function editarPessoa(p, aoMudar) {
  const nome = h("input", { maxlength: 40, value: p.nome });
  const perfil = h("select", {}, h("option", { value: "comum", selected: p.perfil === "comum" }, "Comum"), h("option", { value: "admin", selected: p.perfil === "admin" }, "Administrador"));
  const pin = h("input", { type: "password", inputmode: "numeric", maxlength: 8, placeholder: p.temPin ? "deixe vazio para manter" : "sem PIN" });
  const tirarPin = h("input", { type: "checkbox" });
  tirarPin.style.width = "auto";
  const erro = h("div", { class: "erro" });
  abrirModal(
    h("h2", {}, `Editar ${p.nome}`),
    h("label", {}, "Nome"),
    nome,
    h("label", {}, "Perfil"),
    perfil,
    h("label", {}, "Novo PIN"),
    pin,
    p.temPin ? h("label", {}, tirarPin, " Tirar o PIN (a pessoa não entra mais sozinha)") : null,
    erro,
    h(
      "div",
      { class: "acoes" },
      h("button", { onclick: fecharModal }, "Cancelar"),
      h(
        "button",
        {
          class: "primario",
          onclick: async () => {
            const dados = { nome: nome.value, perfil: perfil.value };
            if (tirarPin.checked) dados.pin = "";
            else if (pin.value) dados.pin = pin.value;
            try {
              await api("PUT", `/api/pessoas/${p.id}`, dados);
              fecharModal();
              avisar("Salvo.");
              aoMudar();
            } catch (e) {
              erro.textContent = e.message;
            }
          },
        },
        "Salvar",
      ),
    ),
  );
}

// ---------- Reposição ----------

async function telaReposicao(raiz) {
  const r = await api("GET", "/api/reposicoes");
  const cfg = (await api("GET", "/api/configuracao")).vigente;
  const s = r.semanaAtual;
  const jaFeita = r.historico.find((x) => x.semana === s.numero);
  const qtd = h("input", { type: "number", min: 0, max: 10000, value: jaFeita ? jaFeita.quantidadeReal : r.sugerida });
  const e = r.estoque;
  const ativos = cfg.direitoPorSemana * cfg.frequenciaReposicao ? r.sugerida / (cfg.direitoPorSemana * cfg.frequenciaReposicao) : 0;

  raiz.replaceChildren(
    h("h1", {}, "Reposição"),
    h(
      "div",
      { class: "cartao creme" },
      h("h2", {}, s.ehReposicao ? `Semana de reposição (${DIAS[new Date(s.inicio + "T12:00").getDay()]} ${br(s.inicio)})` : `Esta semana (${br(s.inicio)}) não é de reposição`),
      s.ehReposicao ? null : h("p", { class: "dica" }, `A próxima é ${br(e.proximaReposicao)}. Dá para registrar mesmo assim se chegou bolacha fora de hora.`),
      h("p", {}, "Quantidade sugerida: ", h("b", {}, r.sugerida), h("span", { class: "dica" }, ` (${plural(ativos, "pessoa ativa", "pessoas ativas")} × ${cfg.direitoPorSemana} × ${plural(cfg.frequenciaReposicao, "semana", "semanas")})`)),
      h(
        "form",
        {
          class: "linha-form",
          onsubmit: async (ev) => {
            ev.preventDefault();
            try {
              await api("POST", "/api/reposicoes", { semana: s.numero, quantidade: Number(qtd.value) });
              avisar("Reposição registrada.");
              telaReposicao(raiz);
            } catch (err) {
              avisar(err.message, true);
            }
          },
        },
        h("div", {}, h("label", {}, "Quantas entraram?"), qtd),
        h("button", { class: "primario", type: "submit" }, jaFeita ? "Corrigir reposição" : "Registrar reposição"),
      ),
      jaFeita ? h("p", { class: "dica" }, `Já registrada: ${jaFeita.quantidadeReal} por ${jaFeita.registradoPor ?? "—"} em ${dataHora(jaFeita.registradoEm)}.`) : null,
    ),
    h(
      "div",
      { class: "grade-cartoes" },
      h("div", { class: "indicador" }, h("small", {}, "Total reposto"), h("b", {}, e.reposto)),
      h("div", { class: "indicador" }, h("small", {}, "Total consumido"), h("b", {}, e.consumido)),
      h("div", { class: "indicador" }, h("small", {}, "Em estoque"), h("b", {}, e.emEstoque)),
      h("div", { class: `indicador ${e.cobre ? "ok" : "ruim"}` }, h("small", {}, "Saldo guardado de todos"), h("b", {}, e.saldoGuardado), h("small", {}, e.cobre ? "o estoque cobre" : "falta bolacha para cobrir")),
    ),
    h("h2", {}, "Histórico de reposições"),
    r.historico.length === 0
      ? h("p", { class: "dica" }, "Nenhuma reposição registrada ainda.")
      : h(
          "div",
          { class: "tabela-rolagem" },
          h(
            "table",
            {},
            h("tr", {}, h("th", {}, "Semana"), h("th", { class: "num" }, "Sugerido"), h("th", { class: "num" }, "Real"), h("th", {}, "Quem registrou"), h("th", {}, "Quando")),
            r.historico.map((x) => h("tr", {}, h("td", {}, br(x.inicio)), h("td", { class: "num" }, x.quantidadeSugerida), h("td", { class: "num" }, x.quantidadeReal), h("td", {}, x.registradoPor ?? "—"), h("td", {}, dataHora(x.registradoEm)))),
          ),
        ),
  );
}

// ---------- Configurações ----------

async function telaConfiguracoes(raiz) {
  const c = await api("GET", "/api/configuracao");
  const base = c.proxima || c.vigente;
  const direito = h("input", { type: "number", min: 1, max: 20, value: base.direitoPorSemana });
  const freq = h("select", {}, [1, 2, 3, 4].map((n) => h("option", { value: n, selected: base.frequenciaReposicao === n }, n === 1 ? "Toda semana" : n === 2 ? "A cada 2 semanas (quinzenal)" : `A cada ${n} semanas`)));
  const dia = h("select", {}, DIAS.map((d, i) => h("option", { value: i, selected: base.diaReposicao === i }, d)));
  const modo = h("select", {}, h("option", { value: "semanal", selected: base.modoCredito === "semanal" }, "Toda semana (padrão)"), h("option", { value: "na_reposicao", selected: base.modoCredito === "na_reposicao" }, "Tudo de uma vez na semana de reposição"));
  const teto = h("input", { type: "number", min: 0, max: 500, value: base.tetoSaldo ?? "", placeholder: "sem limite" });
  const erro = h("div", { class: "erro" });

  const descrever = (x) => `${x.direitoPorSemana} por semana · reposição ${x.frequenciaReposicao === 1 ? "toda semana" : `a cada ${x.frequenciaReposicao} semanas`} na ${DIAS[x.diaReposicao]} · crédito ${x.modoCredito === "semanal" ? "semanal" : "na reposição"} · ${x.tetoSaldo === null ? "sem teto" : `teto ${x.tetoSaldo}`}`;

  raiz.replaceChildren(
    h("h1", {}, "Configurações"),
    h("div", { class: "cartao creme" }, h("b", {}, "Valendo agora: "), descrever(c.vigente), c.proxima ? h("p", {}, h("b", {}, `A partir de ${br(c.valeAPartirDe)}: `), descrever(c.proxima)) : null),
    h(
      "form",
      {
        class: "cartao",
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            await api("PUT", "/api/configuracao", {
              direitoPorSemana: Number(direito.value),
              frequenciaReposicao: Number(freq.value),
              diaReposicao: Number(dia.value),
              modoCredito: modo.value,
              tetoSaldo: teto.value === "" ? null : Number(teto.value),
            });
            avisar("Configuração salva. Vale a partir da próxima semana.");
            telaConfiguracoes(raiz);
          } catch (err) {
            erro.textContent = err.message;
          }
        },
      },
      h("label", {}, "Direito por semana (bolachas)"),
      direito,
      h("label", {}, "Reposição do estoque"),
      freq,
      h("label", {}, "Dia da reposição (a semana começa nesse dia)"),
      dia,
      h("label", {}, "Crédito do direito"),
      modo,
      h("label", {}, "Teto de acúmulo (máximo guardado de uma semana para outra)"),
      teto,
      erro,
      h("p", { class: "dica" }, `Vale a partir da próxima semana (${br(c.valeAPartirDe)}). Semanas já abertas ou fechadas não mudam.`),
      h("button", { class: "primario", type: "submit" }, "Salvar"),
    ),
  );
}

// ---------- Histórico e auditoria ----------

async function telaHistorico(raiz, aba = "relatorio", mesEscolhido) {
  const hoje = new Date();
  const mes = mesEscolhido || `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}`;
  const abas = h(
    "div",
    { class: "abas" },
    h("button", { class: aba === "relatorio" ? "ativo" : "", onclick: () => telaHistorico(raiz, "relatorio", mes) }, "Relatório do mês"),
    h("button", { class: aba === "auditoria" ? "ativo" : "", onclick: () => telaHistorico(raiz, "auditoria", mes) }, "Auditoria"),
  );

  if (aba === "relatorio") {
    const r = await api("GET", `/api/relatorio?mes=${mes}`);
    const campoMes = h("input", { type: "month", value: mes, onchange: (e) => e.target.value && telaHistorico(raiz, "relatorio", e.target.value) });
    campoMes.style.width = "auto";
    raiz.replaceChildren(
      h("h1", {}, "Histórico"),
      abas,
      h("div", { class: "linha-form" }, h("div", {}, h("label", {}, "Mês"), campoMes), h("a", { class: "botao", href: `/api/relatorio.csv?mes=${mes}` }, "Exportar CSV")),
      h("p", { class: "dica" }, `${plural(r.semanas, "semana começou", "semanas começaram")} neste mês.`),
      r.linhas.length === 0
        ? h("p", { class: "dica" }, "Sem dados neste mês.")
        : h(
            "div",
            { class: "tabela-rolagem" },
            h(
              "table",
              {},
              h("tr", {}, h("th", {}, "Pessoa"), h("th", { class: "num" }, "Recebeu"), h("th", { class: "num" }, "Consumiu"), h("th", { class: "num" }, "Saldo no fim do mês")),
              r.linhas.map((l) => h("tr", {}, h("td", { class: l.ativo ? "" : "pessoa-inativa" }, l.pessoa), h("td", { class: "num" }, l.recebeu), h("td", { class: "num" }, l.consumiu), h("td", { class: "num" }, l.saldoFinal))),
            ),
          ),
    );
    return;
  }

  const log = await api("GET", "/api/auditoria");
  const ACOES = { criar: "criou", editar: "editou", apagar: "apagou", desativar: "desativou", reativar: "reativou" };
  const ENTIDADES = { pessoa: "pessoa", lancamento: "lançamento", configuracao: "configuração", reposicao: "reposição" };
  const texto = (v) => (v === null ? "" : JSON.stringify(v).replace(/[{}"]/g, "").replace(/,/g, ", ").replace(/:/g, ": "));
  raiz.replaceChildren(
    h("h1", {}, "Histórico"),
    abas,
    log.length === 0
      ? h("p", { class: "dica" }, "Nada registrado ainda.")
      : h(
          "div",
          { class: "tabela-rolagem" },
          h(
            "table",
            {},
            h("tr", {}, h("th", {}, "Quando"), h("th", {}, "Quem"), h("th", {}, "O quê"), h("th", {}, "Antes"), h("th", {}, "Depois")),
            log.map((a) =>
              h(
                "tr",
                {},
                h("td", {}, dataHora(a.quando)),
                h("td", {}, a.usuario ?? "—"),
                h("td", {}, `${ACOES[a.acao] ?? a.acao} ${ENTIDADES[a.entidade] ?? a.entidade}${a.entidadeId ? ` #${a.entidadeId}` : ""}`),
                h("td", {}, h("pre", { class: "mudanca" }, texto(a.antes))),
                h("td", {}, h("pre", { class: "mudanca" }, texto(a.depois))),
              ),
            ),
          ),
        ),
  );
}

iniciar();
