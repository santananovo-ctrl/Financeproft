import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.7.0/firebase-app.js';
import { initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/12.7.0/firebase-auth.js';
import { getFirestore, connectFirestoreEmulator, doc, collection, getDoc, getDocs, getCount, getAggregate, count, sum, query, where, setDoc, deleteDoc, deleteField, writeBatch, increment } from 'https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore-lite.js';
import * as c from './core.mjs';
import * as im from './importar.mjs';
import { FIREBASE } from './config.mjs';
import { lerFrase, responder, confirmar, rotulo, AJUDA } from './frase.mjs';

const { brl, dm, soma } = c;
// Em localhost o app só conversa com o emulador: testar nunca toca nos dados reais.
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const app = initializeApp(LOCAL ? { apiKey: 'teste', projectId: 'demo-profitfirst' } : FIREBASE);
const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
const db = getFirestore(app);
if (LOCAL) { connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true }); connectFirestoreEmulator(db, '127.0.0.1', 8080); }

// ── HTML com escape automático: tudo que entra em h`` é escapado, menos outro h`` ──
class Html { constructor(s) { this.s = s; } }
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const sai = x => x == null || x === false ? '' : x instanceof Html ? x.s : Array.isArray(x) ? x.map(sai).join('') : String(x).replace(/[&<>"']/g, m => ESC[m]);
const h = (p, ...v) => new Html(p.reduce((a, s, i) => a + s + (i < v.length ? sai(v[i]) : ''), ''));
const $ = id => document.getElementById(id);
const por = (el, html) => { el.innerHTML = sai(html); };
const ico = n => h`<i class="ti ti-${n}" aria-hidden="true"></i>`;

// ── Estado ──
const COLECOES = ['transactions', 'goals', 'projects', 'investments', 'debts', 'recorrentes'];
const vazio = () => ({ user: null, transactions: [], recorrentes: [], goals: [], projects: [], investments: [], debts: [], profitPcts: { ...c.PCTS_PADRAO }, tetos: {}, regras: {}, meusNomes: [], robo: '', copia: '', sim: {}, filtro: { q: '', tipo: '', cat: '' }, revisao: null, meses: 6 });
let S = vazio(), mes = c.isoLocal().slice(0, 7), semana = c.addDias(c.inicioSemana(c.isoLocal()), -7), erroCarga = '', marco = 0; // marco: a criação mais nova que veio na última carga
const hoje = () => c.isoLocal(), esteMes = () => hoje().slice(0, 7);
const nomeMes = m => new Date(m + '-15T12:00:00').toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('. de ', ' ').replace(' de ', ' ');
const pct = v => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
const reserva = () => S.goals.filter(g => g.cat === 'Reserva').reduce((a, g) => ({ atual: a.atual + g.current, meta: a.meta + g.target }), { atual: 0, meta: 0 });
const pagaNoMes = d => S.transactions.some(t => t.debtId === d.id && t.tipo === 'Despesa' && (t.data || '').startsWith(esteMes()));
const ordenar = () => S.transactions.sort((a, b) => (b.data || '').localeCompare(a.data || '') || (b._ts || 0) - (a._ts || 0)); // no mesmo dia, o criado por último vem primeiro

let relogioAviso;
function avisar(msg) {
  const f = $('dialogo').open && $('dialogo').querySelector('form');
  if (f) { // com o diálogo aberto, o aviso de baixo fica atrás dele e fora do alcance do leitor de tela
    let p = f.querySelector('[role=alert]');
    if (!p) { p = document.createElement('p'); p.className = 'ruim'; p.setAttribute('role', 'alert'); f.lastElementChild.before(p); }
    p.textContent = msg; p.scrollIntoView({ block: 'nearest' }); return;
  }
  $('aviso').textContent = msg; $('aviso').classList.add('visivel'); clearTimeout(relogioAviso); relogioAviso = setTimeout(() => $('aviso').classList.remove('visivel'), 4000);
}
const ERROS = {
  'auth/invalid-credential': 'E-mail ou senha incorretos.', 'auth/user-not-found': 'E-mail ou senha incorretos.', 'auth/wrong-password': 'E-mail ou senha incorretos.',
  'auth/email-already-in-use': 'Já existe uma conta com este e-mail.', 'auth/invalid-email': 'E-mail inválido.', 'auth/weak-password': 'Senha fraca. Use pelo menos 6 caracteres.',
  'auth/too-many-requests': 'Muitas tentativas. Espere alguns minutos.', 'auth/network-request-failed': 'Sem conexão com a internet.',
  'permission-denied': 'O banco de dados recusou o acesso. As regras de segurança precisam ser atualizadas.', unavailable: 'Sem conexão com o banco de dados.',
  unknown: 'Sem resposta do banco de dados. Confira a internet e tente de novo.', 'resource-exhausted': 'O limite diário do banco de dados foi atingido. Ele volta a funcionar amanhã de manhã.',
};
const textoErro = e => ERROS[e?.code] || e?.message || 'Algo deu errado.';
let ocupado = 0, toques = 0, feitas = 0, falhas = 0, fila = Promise.resolve(), relogioGiro;
/**
 * Uma operação por vez: toque repetido não grava duas vezes. Com `espera`, a operação aguarda a que está em curso em vez de ser descartada:
 * é o caso dos campos que salvam sozinhos (dois ajustes seguidos gravam os dois), do arquivo escolhido durante uma recarga e da própria recarga.
 * Um toque só é descartado atrás de outro toque: atrás de uma dessas operações ele espera a vez (quem sai de um campo tocando num botão não perde o toque).
 */
function tentar(fn, espera) {
  if (toques && !espera) return;
  if (!espera) toques++;
  ocupado++; feitas++; $('dialogo').setAttribute('aria-busy', 'true'); // o giro fica atrás do diálogo: quem mostra a espera é ele
  relogioGiro ||= setTimeout(() => { $('carregando').hidden = false; }, 250); // gravação rápida não mostra o giro: surgindo entre o apertar e o soltar, ele engolia o toque que tirou a pessoa do campo
  const vez = async () => {
    try { return await fn(); } catch (e) { console.error(e?.code || e); falhas++; avisar(textoErro(e)); }
    finally { if (!espera) toques--; if (!--ocupado) { clearTimeout(relogioGiro); relogioGiro = 0; $('carregando').hidden = true; $('dialogo').removeAttribute('aria-busy'); } }
  };
  return fila = fila.then(vez, vez); // nos dois casos: uma falha fora do previsto na operação anterior não pode travar as seguintes
}

// ── Banco ──
const ref = (col, id) => id ? doc(db, 'users', S.user.uid, col, id) : doc(collection(db, 'users', S.user.uid, col));
const raiz = () => doc(db, 'users', S.user.uid);
/** Regras e tetos vão chave a chave: outro aparelho pode ter gravado outras chaves depois da última carga daqui. */
async function salvarConfig(novo) {
  const dados = { ...novo };
  for (const k of ['regras', 'tetos']) if (novo[k]) {
    const { mudou, saiu } = c.difMapa(S[k], novo[k]);
    dados[k] = { ...mudou, ...Object.fromEntries(saiu.map(x => [x, deleteField()])) };
    if (!Object.keys(dados[k]).length) delete dados[k]; // mapa vazio, na mesclagem, apagaria o campo inteiro
  }
  if (Object.keys(dados).length) await setDoc(raiz(), dados, { merge: true });
  Object.assign(S, novo);
}
async function salvarItem(col, dados, id) {
  const r = ref(col, id);
  const novo = id ? dados : { ...dados, _ts: Date.now() }; // a hora da criação fica também na memória: é por ela que o app sabe o que há de novo no banco
  await setDoc(r, novo, { merge: true });
  if (id) Object.assign(S[col].find(x => x.id === id), dados); else S[col].push({ ...novo, id: r.id });
  ordenar();
  return r.id;
}
async function gravarLote(itens, config) {
  const _ts = Date.now(), ops = itens.map(([col, id, dados]) => l => l.set(ref(col, id), { ...dados, _ts }));
  for (let i = 0; i < ops.length; i += 400) { const l = writeBatch(db); ops.slice(i, i + 400).forEach(f => f(l)); await l.commit(); }
  if (config && Object.keys(config).length) await salvarConfig(config);
  return _ts;
}
function config(d) {
  if (d.profitPcts) S.profitPcts = { ...S.profitPcts, ...d.profitPcts };
  S.tetos = d.tetos || {}; S.regras = d.regras || {}; S.meusNomes = d.meusNomes || []; S.robo = d.robo || ''; S.copia = d.copia || '';
}
// shortcut: lê todos os lançamentos a cada abertura, quando passar de ~5 mil carregar só os últimos 13 meses e buscar o resto sob demanda
async function carregar() {
  erroCarga = '';
  const uid = S.user.uid;
  try {
    const [cfg, ...listas] = await Promise.all([getDoc(raiz()), ...COLECOES.map(n => getDocs(collection(db, 'users', uid, n)))]);
    if (S.user?.uid !== uid) return; // saiu ou trocou de conta durante a carga
    config(cfg.data() || {});
    COLECOES.forEach((n, i) => { S[n] = listas[i].docs.map(x => ({ ...x.data(), id: x.id })); });
    ordenar(); marco = S.transactions.reduce((a, t) => Math.max(a, t._ts || 0), 0);
  } catch (e) { console.error(e?.code || e); erroCarga = textoErro(e); }
}
// Ao voltar para o app, confere se chegou algo por fora (WhatsApp, outro aparelho). Custa três leituras; só recarrega tudo se os lançamentos mudaram:
// a quantidade total, ou a quantidade e a soma das horas de criação dos que nasceram depois da última carga. Apagar e lançar de novo pelo WhatsApp
// mantém a quantidade, e um lançamento feito aqui logo depois fica sendo o mais novo: por isso a soma, e não só o mais novo. O índice automático de
// `_ts` atende a consulta; somar outro campo pediria um índice composto, e o emulador não avisa.
// shortcut: lançamento editado em outro aparelho só aparece ao reabrir o app, trocar por consulta dos alterados se isso incomodar
let conferido = Date.now(), devendo = false; // devendo: um campo não gravou e a tela não pôde ser pintada na hora
async function conferir() {
  if (document.hidden || !S.user || erroCarga || ocupado || $('dialogo').open || S.revisao || Date.now() - conferido < 10e3) return; // 10 s: cabe mandar no WhatsApp e voltar
  conferido = Date.now();
  const uid = S.user.uid, vez = feitas, col = collection(db, 'users', uid, 'transactions');
  const foto = () => JSON.stringify([S.profitPcts, S.tetos, S.regras, S.meusNomes, S.robo, S.copia]), antes = foto();
  let mudou = false;
  try {
    const [cfg, n, novos] = await Promise.all([getDoc(raiz()), getCount(col), getAggregate(query(col, where('_ts', '>', marco)), { novos: count(), soma: sum('_ts') })]);
    if (S.user?.uid !== uid || ocupado || vez !== feitas || $('dialogo').open || S.revisao) return; // a pessoa já começou outra coisa, ou gravou algo depois que esta leitura saiu (o que chegou aqui é mais velho)
    mudou = c.mudouFora(S.transactions, marco, { total: n.data().count, ...novos.data() });
    if (mudou) await tentar(carregar, true); else config(cfg.data() || {}); // a recarga segura as gravações: um lançamento salvo no meio dela sumiria da tela. O toque dado durante ela espera a vez
  } catch (e) { console.error(e?.code || e); } // sem rede na volta: fica com o que já tinha
  erroCarga = '';
  if (!mudou && !devendo && foto() === antes) return; // depois de uma recarga pinta sempre: a troca de um lançamento por outro não muda nenhuma contagem daqui
  const campo = $('frase'), frase = campo?.value, noCampo = campo && document.activeElement === campo, y = scrollY;
  pintar(); scrollTo(0, y);
  if (frase && $('frase')) { $('frase').value = frase; por($('previa'), previa(frase)); }
  if (noCampo) $('frase')?.focus({ preventScroll: true }); // quem ia começar a escrever continua no campo
}
addEventListener('visibilitychange', conferir); addEventListener('focus', conferir);
// O robô do WhatsApp grava alguns segundos depois da mensagem (áudio, uns 20), e o app pode ficar aberto ao lado do celular: além da volta à aba, confere a cada 30 segundos.
// No meio de uma digitação não: pintar a tela de novo tiraria o foco do campo.
const digitando = () => { const a = document.activeElement; return !!a?.matches?.('input, textarea, select') && (a.id !== 'frase' || !!a.value); };
setInterval(() => digitando() || conferir(), 30e3);

// ── Peças de tela ──
const nada = (i, txt, acao) => h`<div class="vazio">${ico(i)}<p>${txt}</p>${acao}</div>`;
const novo = (form, txt) => h`<button class="b" data-a="abrir" data-f="${form}">${ico('plus')}${txt}</button>`;
const cartao = (titulo, corpo, extra) => h`<section class="cartao"><div class="cab"><h2>${titulo}</h2>${extra}</div>${corpo}</section>`;
const numeros = l => h`<dl class="numeros">${l.map(([k, v, nota, cls]) => h`<div><dt>${k}</dt><dd class="${cls || ''}">${v}${nota && h`<small>${nota}</small>`}</dd></div>`)}</dl>`;
const barra = (nome, valor, p, cor = '--s1') => h`<li><div class="rot"><span>${nome}</span><span>${valor}</span></div><div class="trilho"><span style="--w:${Math.max(0, Math.min(100, p)) || 0}%;--c:var(${cor})"></span></div></li>`;
const barras = (l, max = Math.max(...l.map(x => x[1]))) => h`<ul class="barras">${l.map(([n, v]) => barra(n, brl(v), v / max * 100))}</ul>`;
const COR_CONTA = Object.fromEntries(Object.keys(c.CONTAS_PF).map((k, i) => [k, `--s${i + 1}`]));
function divisao(valor) {
  const partes = Object.entries(c.distribuir(valor, S.profitPcts)), total = soma(Object.values(S.profitPcts), v => v);
  return h`<div class="fatias" aria-hidden="true">${partes.filter(([k]) => S.profitPcts[k] > 0).map(([k]) => h`<span style="--c:var(${COR_CONTA[k]});--p:${S.profitPcts[k]}"></span>`)}</div>
    ${total !== 100 && h`<p class="alerta">${ico('alert-triangle')} Os percentuais somam ${pct(total)}. Ajuste para 100%.</p>`}
    <ul class="contas">${partes.map(([k, v]) => h`<li><span class="cor" style="--c:var(${COR_CONTA[k]})"></span>${c.CONTAS_PF[k]} <span class="suave">${pct(S.profitPcts[k])}</span><b>${brl(v)}</b></li>`)}</ul>`;
}
const medidor = (cat, gasto, teto) => {
  const p = gasto / teto * 100;
  return barra(h`${cat} ${p > 100 ? h`<span class="ruim">${ico('alert-circle')} passou ${brl(gasto - teto)}</span>` : p >= 80 ? h`<span class="alerta">${ico('alert-triangle')} perto do teto</span>` : ''}`,
    `${brl(gasto)} de ${brl(teto)}`, p, p > 100 ? '--ruim' : p >= 80 ? '--s4' : '--s1');
};
const usoTetos = m => c.usoTetos(S.transactions, S.tetos, m);
function quadroTetos() {
  const uso = usoTetos(mes);
  return uso.length > 0 && cartao(`Uso em ${nomeMes(mes)}`, h`<ul class="barras">${uso.map(x => medidor(...x))}</ul>`, h`<span class="suave">${brl(soma(uso, x => x[1]))} de ${brl(soma(uso, x => x[2]))}</span>`);
}
const ultimos = (ate, n) => Array.from({ length: n }, (_, i) => c.addMeses(ate, i - n + 1)).map(m => { const t = c.doMes(S.transactions, m); return { m, entrou: c.receitas(t), saiu: c.despesas(t) }; });
const legenda = l => h`<div class="legenda">${l.map(([n, cor]) => h`<span><span class="cor" style="--c:var(${cor})"></span>${n}</span>`)}</div>`;
const tabela = (cab, linhas) => h`<div class="rolavel" tabindex="0" role="region" aria-label="Tabela"><table><thead><tr>${cab.map(x => h`<th scope="col">${x}</th>`)}</tr></thead><tbody>${linhas.map(l => h`<tr>${l.map(x => h`<td>${x}</td>`)}</tr>`)}</tbody></table></div>`;
const dataBR = d => d ? d.split('-').reverse().join('/') : '';

// ── Gráficos ──
let graficos = [];
function cor(v) { const s = document.createElement('span'); s.style.color = `var(${v})`; document.body.append(s); const r = getComputedStyle(s).color; s.remove(); return r; }
const compacto = v => v.toLocaleString('pt-BR', { notation: Math.abs(v) >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 });
function grafico(id, labels, series, tipo = 'bar') {
  if (!$(id) || !globalThis.Chart) return;
  const eixo = cor('--tinta2'), grade = cor('--linha'), sup = cor('--sup');
  graficos.push(new Chart($(id), {
    type: tipo,
    data: { labels, datasets: series.map(([label, data, v, t = tipo]) => ({ label, data, type: t, order: t === 'line' ? 0 : 1, backgroundColor: cor(v), borderColor: cor(v), borderWidth: t === 'line' ? 2 : 0, borderRadius: 4, maxBarThickness: 24, pointRadius: t === 'line' && tipo === 'bar' ? 4 : 0, pointBorderColor: sup, pointBorderWidth: 2, pointHoverRadius: 5, tension: 0 })) },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: x => ` ${x.dataset.label}: ${brl(x.raw)}` } } },
      scales: { x: { grid: { display: false }, ticks: { color: eixo, maxRotation: 0, autoSkipPadding: 12 } }, y: { border: { display: false }, grid: { color: grade }, ticks: { color: eixo, maxTicksLimit: 6, callback: compacto } } },
    },
  }));
}

// ── Lançamentos ──
const itemLanc = t => {
  const sinal = t.tipo === 'Receita' || (t.tipo === 'Despesa' && t.valor < 0) ? '+' : t.tipo === 'Despesa' ? '−' : '';
  return h`<li><button class="lanc" data-a="abrir" data-f="transactions" data-id="${t.id}"><span>${t.desc}</span><b class="${sinal === '+' ? 'bom' : ''}">${sinal}${brl(Math.abs(t.valor))}</b>
    <small>${dataBR(t.data)} · ${t.tipo === 'Despesa' || t.tipo === 'Receita' ? t.cat : t.tipo} · ${t.conta}${t.obs ? ` · ${t.obs}` : ''}${t.via === 'whatsapp' ? ' · WhatsApp' : ''}</small></button></li>`;
};
function listaFiltrada() {
  const { q, tipo, cat } = S.filtro, busca = c.norm(q);
  const l = (busca ? S.transactions : c.doMes(S.transactions, mes)).filter(t => (!tipo || t.tipo === tipo) && (!cat || t.cat === cat) && (!busca || c.norm(`${t.desc} ${t.obs || ''} ${t.conta} ${t.cat} ${Number(t.valor).toFixed(2).replace('.', ',')} ${brl(t.valor)}`).includes(busca))); // o valor entra dos dois jeitos: 1234,50 e 1.234,50
  if (!l.length) return nada('arrows-exchange', busca ? 'Nada encontrado em nenhum mês.' : `Nenhum lançamento em ${nomeMes(mes)}.`, h`<a class="b" href="#agente">Importar extrato</a>`);
  return h`<p class="suave">${l.length} ${l.length === 1 ? 'lançamento' : 'lançamentos'}${busca ? ' em todos os meses' : ''} · entrou ${brl(c.receitas(l))} · saiu ${brl(c.despesas(l))}</p>
    <ul class="lista">${l.slice(0, 300).map(itemLanc)}</ul>${l.length > 300 && h`<p class="suave">Mostrando os 300 mais recentes. Use a busca para achar os outros.</p>`}`;
}

// ── Recorrentes ──
const itemRec = ({ r, data, feito }) => linhaItem('recorrentes', r, r.desc, `${r.tipo === 'Receita' ? '+' : '−'}${brl(r.valor)}`, `todo dia ${Number(String(r.inicio).slice(8))} · ${r.cat} · ${r.conta}${c.dataValida(r.fim) ? ` · até ${dataBR(r.fim)}` : ''}`, null, data && h`<div class="linha" style="padding:0 4px 12px">
  ${feito ? h`<span class="bom">${ico('circle-check')} Lançado em ${dm(feito.data)}${feito.desc !== r.desc && ` como “${feito.desc}”`}: ${brl(feito.valor)}</span>` : h`<span class="${data < hoje() ? 'alerta' : 'suave'}">${data < hoje() ? 'era para' : 'previsto para'} ${dm(data)}</span><button class="b" data-a="lancarRec" data-id="${r.id}">Lançar</button>`}</div>`);

// ── Páginas ──
const P = {
  inicio: { t: 'Início', i: 'home', mes: true, v() {
    const txs = c.doMes(S.transactions, mes), entrou = c.receitas(txs), saiu = c.despesas(txs), saldo = c.cents(entrou - saiu), cats = c.porCategoria(txs).filter(([, v]) => v > 0);
    const inv = soma(S.investments, i => i.atual), div = soma(S.debts, d => d.saldo), r = reserva(), tetos = usoTetos(mes), hist = ultimos(mes, 6), faltam = c.recorrentesDoMes(S.recorrentes, S.transactions, mes).filter(x => !x.feito);
    if (!S.transactions.length) return h`${rapido()}<section class="cartao">${nada('file-import', 'Escreva acima o primeiro gasto, ou traga seus extratos do Nubank e do BTG.', h`<a class="b" href="#agente">Importar extrato</a>`)}</section>`;
    const outros = txs.filter(t => t.tipo === 'Despesa' && t.cat === 'Outros'), avisos = [
      saldo < 0 && ['ruim', 'alert-circle', `Você gastou ${brl(-saldo)} a mais do que entrou.`],
      ...tetos.filter(([, g, t]) => g > t).map(([cat, g, t]) => ['ruim', 'alert-circle', `${cat} passou ${brl(g - t)} do teto.`]),
      outros.length > 2 && ['alerta', 'tag', h`<span>${outros.length} gastos (${brl(soma(outros))}) estão em “Outros”. Corrija a categoria e o agente aprende. <a href="#lancamentos" data-a="verOutros">Ver quais</a></span>`],
      entrou > 0 && saldo / entrou >= .2 && ['bom', 'circle-check', `Sobraram ${pct(saldo / entrou * 100)} da renda, acima da meta de 20%.`],
      S.transactions.length > 30 && !(S.copia > c.addDias(hoje(), -30)) && ['alerta', 'download', h`<span>Faz mais de 30 dias que você não baixa uma cópia dos seus dados. <a href="#relatorios">Baixar cópia</a></span>`],
    ].filter(Boolean);
    return h`<section class="cartao heroi"><p class="suave">${saldo < 0 ? 'Faltou' : 'Sobrou'} em ${nomeMes(mes)}</p><p class="total ${saldo < 0 ? 'ruim' : ''}">${brl(Math.abs(saldo))}</p>
        <div class="linha"><span>Entrou <b>${brl(entrou)}</b></span><span>Saiu <b>${brl(saiu)}</b></span></div></section>
      ${rapido()}
      ${avisos.length > 0 && h`<section class="cartao"><ul class="avisos">${avisos.map(([k, i, t]) => h`<li><span class="${k}">${ico(i)}</span>${t}</li>`)}</ul></section>`}
      ${faltam.length > 0 && cartao('Falta lançar', h`<ul class="lista">${faltam.map(itemRec)}</ul>`, h`<a class="link" href="#recorrentes">Ver recorrentes</a>`)}
      ${cartao('Quanto separar', entrou > 0 ? divisao(entrou) : h`<p class="suave">Nenhuma receita em ${nomeMes(mes)}. Quando entrar dinheiro, a divisão aparece aqui.</p>`, h`<a class="link" href="#divisao">Ajustar</a>`)}
      <div class="grade duas">
        ${cartao('Para onde foi', cats.length ? barras(cats.slice(0, 8)) : h`<p class="suave">Nenhum gasto neste mês.</p>`, h`<a class="link" href="#lancamentos">Ver tudo</a>`)}
        ${cartao('Tetos do mês', tetos.length ? h`<ul class="barras">${tetos.slice(0, 6).map(x => medidor(...x))}</ul>` : h`<p class="suave">Defina um limite por categoria para ser avisado antes de estourar.</p>`, h`<a class="link" href="#tetos">${tetos.length ? 'Ver todos' : 'Definir'}</a>`)}
      </div>
      ${cartao('Últimos 6 meses', h`${legenda([['Entrou', '--s1'], ['Saiu', '--s2']])}<div class="tela"><canvas id="gMeses" role="img" aria-label="Entradas e saídas dos últimos 6 meses. Os valores estão em Relatórios."></canvas></div>`, h`<a class="link" href="#relatorios">Ver números</a>`)}
      ${cartao('Patrimônio', numeros([['Líquido', brl(inv + r.atual - div)], ['Investimentos', brl(inv)], ['Reserva', brl(r.atual), r.meta > 0 && `${pct(r.atual / r.meta * 100)} da meta`], ['Dívidas', brl(div)]]))}${depois(() => grafico('gMeses', hist.map(x => nomeMes(x.m)), [['Entrou', hist.map(x => x.entrou), '--s1'], ['Saiu', hist.map(x => x.saiu), '--s2']]))}`;
  } },
  lancamentos: { t: 'Lançamentos', i: 'arrows-exchange', mes: true, v() {
    const cats = [...new Set([...c.CATS_DESPESA, ...c.CATS_RECEITA, ...S.transactions.map(t => t.cat)])].filter(Boolean);
    return h`<section class="cartao"><div class="filtros"><input type="search" data-m="buscar" value="${S.filtro.q}" placeholder="Buscar nome, categoria ou valor" aria-label="Buscar lançamentos">
      <select data-m="filtrar" data-k="tipo" aria-label="Tipo">${opcoes(['', ...c.TIPOS], S.filtro.tipo, 'Todos os tipos')}</select><select data-m="filtrar" data-k="cat" aria-label="Categoria">${opcoes(['', ...cats], S.filtro.cat, 'Todas as categorias')}</select></div>
      <div id="listaLanc">${listaFiltrada()}</div></section>`;
  } },
  recorrentes: { t: 'Recorrentes', i: 'repeat', mes: true, v() {
    const l = c.recorrentesDoMes(S.recorrentes, S.transactions, mes), fora = S.recorrentes.filter(r => !l.some(x => x.r === r));
    const novas = h`<div class="linha" style="justify-content:flex-start;margin-top:14px">${['Receita', 'Despesa'].map(t => h`<button class="b" data-a="abrir" data-f="recorrentes" data-tipo="${t}">${ico('plus')}Nova ${t.toLowerCase()}</button>`)}</div>`;
    const quadro = (tipo, titulo) => { const x = l.filter(y => y.r.tipo === tipo); return x.length > 0 && cartao(titulo, h`<ul class="lista">${x.map(itemRec)}</ul>`, h`<span class="suave">${brl(soma(x, y => y.r.valor))}</span>`); };
    return h`<section class="cartao">${S.recorrentes.length ? h`<p class="suave">Previsto para ${nomeMes(mes)}. Só entra nas contas depois de lançado ou importado do extrato.</p>` : nada('repeat', 'Cadastre o que se repete todo mês, como salário, aluguel e internet.')}${novas}</section>
      ${quadro('Receita', 'Receitas')}${quadro('Despesa', 'Despesas')}
      ${fora.length > 0 && cartao(`Fora de ${nomeMes(mes)}`, h`<ul class="lista">${fora.map(r => itemRec({ r }))}</ul>`)}
      ${S.debts.length > 0 && h`<p class="suave">As parcelas cadastradas em Dívidas já entram na previsão. Não repita aqui.</p>`}`;
  } },
  agente: { t: 'Agente', i: 'robot', v() {
    if (S.revisao) return revisao();
    const r = c.resumoSemanal({ txs: S.transactions, tetos: S.tetos, pcts: S.profitPcts, ini: semana });
    return h`${cartao('Importar extrato', h`<label class="solta" id="solta">${ico('file-import')}<strong>Escolher arquivos</strong><span class="suave">OFX ou CSV do Nubank, PDF do BTG (extrato e fatura), CSV do Inter ou JSON do agente</span><input type="file" data-m="arquivos" multiple accept=".ofx,.csv,.pdf,.json"></label>
        <p class="suave" style="margin-top:10px">O arquivo é lido aqui no seu aparelho. Só são salvos os lançamentos que você confirmar e as categorias que você escolher na revisão. O agente nunca movimenta dinheiro.</p>`)}
      ${cartaoWhats()}
      ${cartao('Resumo da semana', h`${r.qtd ? h`${numeros([['Entrou', brl(r.entrou)], ['Saiu', brl(r.saiu), `semana anterior: ${brl(r.saiuAntes)}`]])}
          ${r.cats.length > 0 && h`<h2 style="margin:18px 0 10px">Para onde foi</h2>${barras(r.cats)}`}
          ${r.maiores.length > 0 && h`<h2 style="margin:18px 0 4px">Maiores gastos</h2><ul class="lista">${r.maiores.map(itemLanc)}</ul>`}
          ${r.tetos.length > 0 && h`<h2 style="margin:18px 0 10px">Tetos em atenção no mês</h2><ul class="barras">${r.tetos.map(t => medidor(t.cat, t.gasto, t.teto))}</ul>`}
          ${r.entrou > 0 && h`<h2 style="margin:18px 0 10px">Separar do que entrou</h2>${divisao(r.entrou)}`}
          ${r.semCategoria > 0 && h`<p class="alerta" style="margin-top:12px">${ico('tag')} ${r.semCategoria} ${r.semCategoria === 1 ? 'gasto está' : 'gastos estão'} em “Outros”.</p>`}
          <div class="linha" style="margin-top:14px"><button class="b" data-a="copiarResumo">${ico('copy')}Copiar resumo</button></div>` : nada('calendar-off', 'Nenhum lançamento nesta semana.')}`,
        h`<div class="mes"><button data-a="semana" data-v="-7" aria-label="Semana anterior">${ico('chevron-left')}</button><span>${dm(r.ini)} a ${dm(r.fim)}</span><button data-a="semana" data-v="7" aria-label="Próxima semana">${ico('chevron-right')}</button></div>`)}
      ${cartao('O que o agente sabe', h`<label>Meus nomes nos extratos (um por linha). Pix entre eles não conta como gasto.<textarea rows="3" data-m="meusNomes">${S.meusNomes.join('\n')}</textarea></label>
        ${Object.keys(S.regras).length > 0 && h`<details style="margin-top:12px"><summary>Categorias aprendidas: ${Object.keys(S.regras).length}</summary><ul class="lista">${Object.entries(S.regras).sort().map(([k, v]) => h`<li class="linha"><span>${k} <span class="suave">${v}</span></span><button class="icone" data-a="esquecer" data-k="${k}" aria-label="Esquecer ${k}">${ico('x')}</button></li>`)}</ul></details>`}`)}`;
  } },
  divisao: { t: 'Divisão', i: 'chart-pie', mes: true, v() {
    const entrou = c.receitas(c.doMes(S.transactions, mes));
    return h`<section class="cartao heroi"><p class="suave">Renda real de ${nomeMes(mes)}</p><p class="total">${brl(entrou)}</p><div id="divAtual">${divisao(entrou)}</div></section>
      ${cartao('Percentuais', h`<ul class="contas">${Object.keys(c.CONTAS_PF).map(k => h`<li class="ajuste"><span class="cor" style="--c:var(${COR_CONTA[k]})"></span><span>${c.CONTAS_PF[k]}</span><b>${pct(S.profitPcts[k])}</b><input type="range" min="0" max="100" value="${S.profitPcts[k]}" data-m="pct" data-k="${k}" aria-label="${c.CONTAS_PF[k]}"></li>`)}</ul>`)}`;
  } },
  tetos: { t: 'Tetos', i: 'gauge', mes: true, v() {
    return h`<div id="usoTetos">${quadroTetos()}</div>
      ${cartao('Limite por mês', h`<div class="campos">${c.CATS_DESPESA.map(k => h`<label>${k}<input inputmode="decimal" data-m="teto" data-k="${k}" value="${campoValor(S.tetos[k])}" placeholder="sem teto"></label>`)}</div>`)}`;
  } },
  metas: { t: 'Metas', i: 'target', v: () => h`${cartao('Metas', S.goals.length ? h`<ul class="lista">${S.goals.map(g => linhaItem('goals', g, g.name, `${brl(g.current)} de ${brl(g.target)}`, `${g.cat}${g.date ? ` · até ${dataBR(g.date)}` : ''}`, g.target > 0 ? g.current / g.target * 100 : 0))}</ul>` : nada('target', 'Nenhuma meta ainda.'), novo('goals', 'Nova meta'))}` },
  projetos: { t: 'Projetos', i: 'briefcase', v: () => cartao('Projetos', S.projects.length ? h`<ul class="lista">${S.projects.map(p => linhaItem('projects', p, p.name, p.status, `investido ${brl(p.investido)} · receitas ${brl(p.receitas)} · ROI ${p.investido > 0 ? pct((p.receitas - p.investido) / p.investido * 100) : '—'} · orçamento ${brl(p.orcamento)}${p.inicio || p.fim ? ` · ${dataBR(p.inicio) || '—'} a ${dataBR(p.fim) || '—'}` : ''}${p.desc ? ` · ${p.desc}` : ''}`, p.progresso))}</ul>` : nada('briefcase', 'Nenhum projeto ainda.'), novo('projects', 'Novo projeto')) },
  investimentos: { t: 'Investimentos', i: 'trending-up', v() {
    const l = S.investments, inv = soma(l, i => i.investido), at = soma(l, i => i.atual), classes = Object.create(null);
    l.forEach(i => { classes[i.classe] = c.cents((classes[i.classe] || 0) + i.atual); });
    return h`${l.length > 0 && h`<section class="cartao">${numeros([['Valor atual', brl(at)], ['Investido', brl(inv)], ['Ganho', brl(at - inv), inv > 0 && pct((at - inv) / inv * 100), at < inv ? 'ruim' : 'bom'], ['Dividendos', brl(soma(l, i => i.div))]])}</section>${at > 0 && cartao('Por classe', barras(Object.entries(classes).sort((a, b) => b[1] - a[1])))}`}
      ${cartao('Ativos', l.length ? h`<ul class="lista">${l.map(i => linhaItem('investments', i, i.nome, brl(i.atual), `${i.classe} · investido ${brl(i.investido)} · rendimento ${i.investido > 0 ? pct((i.atual - i.investido) / i.investido * 100) : '—'}${i.div ? ` · dividendos ${brl(i.div)}` : ''}`))}</ul>` : nada('trending-up', 'Nenhum ativo ainda.'), novo('investments', 'Novo ativo'))}`;
  } },
  dividas: { t: 'Dívidas', i: 'credit-card', v() {
    const l = S.debts, ativas = l.filter(d => d.saldo > 0), parc = soma(ativas, d => d.parcela), renda = Math.max(c.receitas(c.doMes(S.transactions, esteMes())), c.mediasMensais(S.transactions, esteMes()).receita); // um Pix pequeno no começo do mês não é a renda
    return h`${l.length > 0 && h`<section class="cartao">${numeros([['Saldo devedor', brl(soma(l, d => d.saldo))], ['Parcelas por mês', brl(parc)], ['Peso na renda', renda > 0 ? pct(parc / renda * 100) : '—', renda > 0 && (parc / renda > .3 ? 'acima de 30%, alto' : 'até 30%, saudável')]])}</section>`}
      ${cartao('Dívidas', l.length ? h`<ul class="lista">${l.map(d => {
        const p = d.saldo > 0 && c.pagarParcela(d), feito = d.parcelasOriginais > 0 ? (1 - d.parcelas / d.parcelasOriginais) * 100 : null;
        return h`${linhaItem('debts', d, d.nome, brl(d.saldo), `${d.tipo} · parcela ${brl(d.parcela)}${d.parcelas ? ` · faltam ${d.parcelas}` : ''}${d.taxa ? ` · ${pct(d.taxa)} ao mês` : ''}`, feito, h`<div class="linha" style="padding:0 4px 12px">
          ${!p ? h`<span class="bom">${ico('circle-check')} Quitada</span>` : h`<span class="suave">${p.amort < 0 ? h`<span class="ruim">${ico('alert-circle')} A parcela não cobre os juros de ${brl(p.juros)}</span>` : `próxima: ${brl(p.juros)} de juros, ${brl(p.amort)} abatem o saldo`}</span>${pagaNoMes(d) ? h`<span class="bom">${ico('circle-check')} Paga neste mês</span>` : h`<button class="b" data-a="pagar" data-id="${d.id}">Registrar pagamento</button>`}`}</div>`)}`;
      })}</ul>` : nada('credit-card', 'Nenhuma dívida cadastrada.'), novo('debts', 'Nova dívida'))}`;
  } },
  indicadores: { t: 'Indicadores', i: 'activity', v() {
    // meses fechados; o mês corrente, pela metade, só entra quando é o único que existe
    const fechados = c.mediasMensais(S.transactions, esteMes()), m = fechados.meses ? fechados : c.mediasMensais(S.transactions, c.addMeses(esteMes(), 1)), rec = m.receita, saldo = rec - m.despesa, poup = rec > 0 ? saldo / rec * 100 : 0;
    if (!m.meses) return h`<section class="cartao">${nada('activity', 'Os indicadores aparecem depois dos primeiros lançamentos.')}</section>`;
    const r = reserva(), inv = soma(S.investments, i => i.atual), div = soma(S.debts, d => d.saldo), dti = rec > 0 ? soma(S.debts.filter(d => d.saldo > 0), d => d.parcela) / rec * 100 : 0, cobre = m.despesa > 0 ? r.atual / m.despesa : 0;
    const notas = [['Reserva (6 meses de gasto)', Math.min(cobre / 6, 1) * 20], ['Parcelas abaixo de 30% da renda', rec > 0 ? Math.max(0, 1 - dti / 60) * 20 : 0], ['Poupança de 20% da renda', Math.max(0, Math.min(poup / 20, 1)) * 20], ['Investimentos maiores que dívidas', inv + div > 0 ? inv / (inv + div) * 20 : 0], ['Mês fecha no positivo', saldo >= 0 ? 20 : 0]];
    const total = Math.round(soma(notas, n => n[1]));
    return h`<section class="cartao heroi"><p class="suave">Saúde financeira, média de ${m.meses} ${m.meses === 1 ? 'mês' : 'meses'}</p><p class="total">${total} <span class="suave">de 100</span></p><p>${total >= 80 ? 'Excelente' : total >= 60 ? 'Boa' : total >= 40 ? 'Regular' : 'Precisa de atenção'}</p></section>
      ${cartao('O que compõe a nota', h`<ul class="barras">${notas.map(([n, v]) => barra(n, `${Math.round(v)} de 20`, v * 5))}</ul>`)}
      <section class="cartao">${numeros([['Renda média', brl(rec)], ['Gasto médio', brl(m.despesa)], ['Poupança', rec > 0 ? pct(poup) : '—'], ['Reserva cobre', `${cobre.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} meses`], ['Parcelas/renda', rec > 0 ? pct(dti) : '—'], ['Patrimônio líquido', brl(inv + r.atual - div)]])}</section>`;
  } },
  relatorios: { t: 'Relatórios', i: 'report-analytics', mes: true, v() {
    const l = ultimos(mes, 12).filter(x => x.entrou || x.saiu).reverse(), cats = c.porCategoria(S.transactions.filter(t => t.data > c.addMeses(mes, -12) + '-31' && t.data.slice(0, 7) <= mes)).filter(([, v]) => v > 0);
    return h`${cartao('Mês a mês', l.length ? tabela(['Mês', 'Entrou', 'Saiu', 'Saldo', 'Poupança'], l.map(x => [nomeMes(x.m), brl(x.entrou), brl(x.saiu), brl(x.entrou - x.saiu), x.entrou > 0 ? pct((x.entrou - x.saiu) / x.entrou * 100) : '—'])) : h`<p class="suave">Sem lançamentos nos 12 meses até ${nomeMes(mes)}.</p>`)}
      ${cats.length > 0 && cartao('Gastos por categoria em 12 meses', barras(cats))}
      ${cartao('Seus dados', h`<div class="linha" style="justify-content:flex-start"><button class="b" data-a="exportar">${ico('download')}Baixar cópia</button><label class="b" style="color:var(--tinta);font-size:1rem">${ico('upload')}Restaurar cópia<input type="file" accept=".json" data-m="arquivos"></label></div>
        <p class="suave" style="margin-top:10px">A cópia tem todos os seus lançamentos sem criptografia. Guarde em lugar seguro.</p>`)}`;
  } },
  previsao: { t: 'Previsão', i: 'calendar-stats', v() {
    // o que já é recorrente sai da média, senão contaria duas vezes
    const fora = new Set([1, 2, 3].flatMap(i => c.recorrentesDoMes(S.recorrentes, S.transactions, c.addMeses(esteMes(), -i), true).map(x => x.feito)));
    const n = S.meses, m = c.mediasMensais(S.transactions, esteMes(), true, fora), proj = S.debts.map(d => c.projetarDivida(d, n));
    if (!m.meses && !S.debts.length && !S.recorrentes.length) return h`<section class="cartao">${nada('calendar-stats', 'A previsão usa a média dos últimos 3 meses fechados. Importe seus extratos para ver.')}</section>`;
    const l = Array.from({ length: n }, (_, i) => { const parc = soma(proj, p => p[i].pago), mm = c.addMeses(esteMes(), i + 1), rec = tipo => soma(S.recorrentes.filter(r => r.tipo === tipo && c.dataNoMes(r, mm)));
      const entra = c.cents(m.receita + rec('Receita')), sai = c.cents(m.despesa + rec('Despesa')); return { m: mm, parc, entra, sai, saldo: c.cents(entra - sai - parc), deve: soma(proj, p => p[i].saldo) }; });
    const fim = S.debts.filter(d => d.saldo > 0).map(d => ({ d, i: c.projetarDivida(d, 600).findIndex(p => p.saldo <= 0) }));
    return h`${cartao('Próximos meses', h`${S.recorrentes.length > 0 && h`<p class="suave">Soma os recorrentes de cada mês com a média do resto.</p>`}${m.meses > 0 && h`<p class="suave">Média de ${m.meses} ${m.meses === 1 ? 'mês fechado' : 'meses fechados'}: entra ${brl(m.receita)}, sai ${brl(m.despesa)} sem contar ${S.recorrentes.length > 0 && 'recorrentes, '}dívidas e parcelas.</p>`}${m.cats.some(([k]) => k === 'Outros') && h`<p class="suave">Gastos únicos dos últimos meses também entram nessa média.</p>`}
        ${legenda([['Entrada', '--s1'], ['Saídas', '--s2'], ['Saldo', '--s3']])}<div class="tela"><canvas id="gPrev" role="img" aria-label="Previsão de entrada, saídas e saldo. Os valores estão na tabela abaixo."></canvas></div>
        ${tabela(['Mês', 'Entrada', 'Gastos', 'Parcelas', 'Saldo', 'Dívida restante'], l.map(x => [nomeMes(x.m), brl(x.entra), brl(x.sai), brl(x.parc), brl(x.saldo), brl(x.deve)]))}`,
        h`<select data-m="meses" style="width:auto" aria-label="Período">${opcoes([3, 6, 12], n, '', x => `${x} meses`)}</select>`)}
      ${fim.length > 0 && cartao('Quando cada dívida acaba', h`<ul class="lista">${fim.map(({ d, i }) => h`<li class="linha" style="padding:10px 4px"><span>${d.nome}</span><span>${i < 0 ? h`<span class="ruim">não acaba com esta parcela</span>` : nomeMes(c.addMeses(esteMes(), i + 1))}</span></li>`)}</ul>`)}
      ${depois(() => grafico('gPrev', l.map(x => nomeMes(x.m)), [['Entrada', l.map(x => x.entra), '--s1'], ['Saídas', l.map(x => c.cents(x.sai + x.parc)), '--s2'], ['Saldo', l.map(x => x.saldo), '--s3', 'line']]))}`;
  } },
  simuladores: { t: 'Simuladores', i: 'calculator', v: () => h`<form id="sim" class="grade duas">
      ${cartao('Juros compostos', h`<div class="campos">${campoSim('P', 'Capital inicial', '1000')}${campoSim('ap', 'Aporte por mês', '200')}${campoSim('i', 'Taxa ao mês (%)', '1')}${campoSim('n', 'Meses', '60')}</div><div id="simA" style="margin-top:16px"></div><div class="tela"><canvas id="gSim" role="img" aria-label="Evolução do montante e do total depositado"></canvas></div>`)}
      ${cartao('Independência financeira', h`<div class="campos">${campoSim('fr', 'Renda desejada por mês', '5000')}${campoSim('fp', 'Patrimônio atual', campoValor(soma(S.investments, x => x.atual)) || '0')}${campoSim('fa', 'Aporte por mês', '500')}${campoSim('ft', 'Rendimento real ao ano (%)', '5')}</div><div id="simB" style="margin-top:16px"></div>`)}</form>
      <p class="suave">Contas matemáticas com os valores que você digitou. Não são promessa de rendimento nem recomendação.</p>${depois(simular)}` },
};
const campoSim = (n, r, v) => h`<label>${r}<input name="${n}" inputmode="decimal" value="${S.sim[n] ?? v}" data-m="simular"></label>`;
function simular() {
  if (!$('sim')) return;
  const v = Object.fromEntries([...new FormData($('sim'))].map(([k, x]) => [k, Math.max(0, (['i', 'ft'].includes(k) ? taxa(x) : c.parseValor(x)) || 0)]));
  const n = Math.min(1200, Math.trunc(v.n)), passo = Math.max(1, Math.ceil(n / 24)), pts = []; let ac = v.P;
  for (let m = 0; m <= n; m++) { if (m) ac = ac * (1 + v.i / 100) + v.ap; if (m % passo === 0 || m === n) pts.push([m, ac, v.P + v.ap * m]); }
  const dep = v.P + v.ap * n;
  por($('simA'), h`${numeros([['Montante', brl(ac)], ['Depositado', brl(dep)], ['Rendimento', brl(ac - dep)]])}<div style="margin-top:14px">${legenda([['Montante', '--s1'], ['Depositado', '--s2']])}</div>`);
  limparGraficos(); grafico('gSim', pts.map(p => `${p[0]}m`), [['Montante', pts.map(p => p[1]), '--s1'], ['Depositado', pts.map(p => p[2]), '--s2']], 'line');
  const meta = v.fr * 12 / .04, tm = (1 + v.ft / 100) ** (1 / 12) - 1; let m = 0, pat = v.fp;
  while (pat < meta && m < 1200) { pat = pat * (1 + tm) + v.fa; m++; }
  por($('simB'), h`${numeros([['Patrimônio necessário', brl(meta), 'retirando 4% ao ano'], ['Falta', brl(Math.max(0, meta - v.fp))], ['Tempo', pat < meta ? 'mais de 100 anos' : `${Math.floor(m / 12)} anos e ${m % 12} meses`]])}`);
}

function linhaItem(form, item, titulo, valor, sub, progresso, extra) {
  return h`<li><button class="lanc" data-a="abrir" data-f="${form}" data-id="${item.id}"><span>${titulo}</span><b>${valor}</b><small>${sub}</small></button>${progresso != null && h`<div class="trilho" style="margin:0 4px 12px" role="img" aria-label="${pct(progresso)} concluído"><span style="--w:${Math.max(0, Math.min(100, progresso))}%"></span></div>`}${extra}</li>`;
}

// ── Navegação e pintura ──
const GRUPOS = [['inicio', 'lancamentos', 'recorrentes', 'agente', 'divisao', 'tetos'], ['metas', 'projetos', 'investimentos', 'dividas'], ['indicadores', 'relatorios', 'previsao', 'simuladores']];
const pagina = () => P[location.hash.slice(1)] && Object.hasOwn(P, location.hash.slice(1)) ? location.hash.slice(1) : 'inicio';
let tarefas = [];
const depois = f => { tarefas.push(f); return ''; };
const limparGraficos = () => { graficos.forEach(g => g.destroy()); graficos = []; };
function pintar() {
  if (!S.user) return;
  const k = pagina(), p = P[k], atual = x => x === k ? h`aria-current="page"` : '';
  document.title = `${p.t} · Profit First`;
  por($('lateral'), h`<div class="marca" style="padding:0 12px 14px">Profit<b>First</b></div>${GRUPOS.map((g, i) => h`${i > 0 && h`<p>${['', 'Planejar', 'Analisar'][i]}</p>`}${g.map(x => h`<a href="#${x}" ${atual(x)}>${ico(P[x].i)}${P[x].t}</a>`)}`)}
    <p>${S.user.email}</p><button data-a="tema">${ico('sun-moon')}Tema: ${{ light: 'claro', dark: 'escuro' }[document.documentElement.dataset.theme] || 'automático'}</button><button data-a="sair">${ico('logout')}Sair</button>`);
  por($('rodape'), h`<a href="#inicio" ${atual('inicio')}>${ico('home')}Início</a><a href="#lancamentos" ${atual('lancamentos')}>${ico('arrows-exchange')}Extrato</a><button class="mais" data-a="abrir" data-f="transactions" aria-label="Novo lançamento">${ico('plus')}</button><a href="#agente" ${atual('agente')}>${ico('robot')}Agente</a><button data-a="menu" aria-expanded="${String($('lateral').classList.contains('aberta'))}">${ico('menu-2')}Menu</button>`);
  por($('topo'), h`<h1>${p.t}</h1>${p.mes && h`<div class="mes"><button data-a="mes" data-v="-1" aria-label="Mês anterior">${ico('chevron-left')}</button><button class="rot" data-a="mes" data-v="0" title="Voltar para o mês atual">${nomeMes(mes)}</button><button data-a="mes" data-v="1" aria-label="Próximo mês">${ico('chevron-right')}</button></div>`}<button class="b principal so-largo" data-a="abrir" data-f="transactions">${ico('plus')}Lançar</button>`);
  limparGraficos(); tarefas = []; devendo = false;
  por($('pagina'), erroCarga ? h`<section class="cartao">${nada('cloud-off', h`Não consegui carregar seus dados.<br>${erroCarga}`, h`<button class="b" data-a="recarregar">Tentar de novo</button>`)}</section>` : p.v());
  tarefas.forEach(f => f());
}
addEventListener('hashchange', () => { $('lateral').classList.remove('aberta'); pintar(); scrollTo(0, 0); $('pagina').focus({ preventScroll: true }); if (S.user && pedidoRobo()) pedirRobo(); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', pintar);

// ── Formulários ──
const taxa = s => { const t = String(s).trim().replace(',', '.'); return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null; }; // em taxa o ponto é decimal: "1.835" é 1,835%, não 1835%
const campoValor = v => v ? String(v).replace('.', ',') : '';
const opcoes = (l, atual, vazioTxt, rot = x => x) => l.map(x => h`<option value="${x}" ${String(x) === String(atual ?? '') ? h`selected` : ''}>${x === '' ? vazioTxt : rot(x)}</option>`);
const catsDe = tipo => tipo === 'Receita' ? c.CATS_RECEITA : tipo === 'Despesa' ? c.CATS_DESPESA : ['Outros'];
const { CONTAS } = c;
// A conta do último lançamento feito à mão, pela hora em que foi criado: um lançamento com data adiantada não prende a conta.
// Não contam a parcela de dívida (sempre "Outra") nem o lançamento de uma recorrente (a conta vem do modelo, ninguém escolheu agora).
const ultimaConta = () => S.transactions.reduce((a, t) => (/^(imp|agt|wa)_/.test(t.id) || t.debtId || t.recorrente || !(t._ts > (a?._ts || 0)) ? a : t), null)?.conta || 'Nubank';
// [chave, rótulo, tipo, opções]; tipos: texto, valor, taxa, inteiro, data, lista
const FORMS = {
  transactions: { um: 'lançamento', titulo: 'desc', campos: [['tipo', 'Tipo', 'lista', c.TIPOS], ['valor', 'Valor (R$)', 'valor'], ['desc', 'Descrição', 'texto'], ['cat', 'Categoria', 'lista', []], ['data', 'Data', 'data'], ['conta', 'Conta', 'lista', CONTAS], ['obs', 'Observação', 'texto']], padrao: () => ({ tipo: 'Despesa', data: hoje(), conta: ultimaConta(), cat: 'Alimentação' }) },
  recorrentes: { um: 'recorrente', titulo: 'desc', campos: [['tipo', 'Tipo', 'lista', ['Receita', 'Despesa']], ['valor', 'Valor por mês (R$)', 'valor'], ['desc', 'Descrição', 'texto'], ['cat', 'Categoria', 'lista', []], ['conta', 'Conta', 'lista', CONTAS], ['inicio', 'Primeira data (repete neste dia)', 'data'], ['fim', 'Última data (opcional)', 'data']], padrao: () => ({ tipo: 'Despesa', inicio: hoje(), conta: ultimaConta() }) },
  goals: { um: 'meta', titulo: 'name', campos: [['name', 'Nome', 'texto'], ['target', 'Valor alvo (R$)', 'valor'], ['current', 'Valor atual (R$)', 'valor'], ['date', 'Prazo', 'data'], ['cat', 'Categoria', 'lista', ['Reserva', 'Veículo', 'Imóvel', 'Viagem', 'Aposentadoria', 'Educação', 'Outro']]] },
  projects: { um: 'projeto', titulo: 'name', campos: [['name', 'Nome', 'texto'], ['desc', 'Descrição', 'texto'], ['orcamento', 'Orçamento (R$)', 'valor'], ['status', 'Situação', 'lista', ['Planejando', 'Em andamento', 'Ativo', 'Pausado', 'Concluído']], ['investido', 'Já investido (R$)', 'valor'], ['receitas', 'Receitas (R$)', 'valor'], ['progresso', 'Progresso (%)', 'inteiro'], ['inicio', 'Início', 'data'], ['fim', 'Fim previsto', 'data']] },
  investments: { um: 'ativo', titulo: 'nome', campos: [['nome', 'Nome', 'texto'], ['classe', 'Classe', 'lista', ['Renda Fixa', 'Ações', 'FIIs', 'Cripto', 'Internacional', 'Outros']], ['investido', 'Investido (R$)', 'valor'], ['atual', 'Valor atual (R$)', 'valor'], ['div', 'Dividendos (R$)', 'valor'], ['data', 'Data da compra', 'data']], padrao: () => ({ data: hoje() }) },
  debts: { um: 'dívida', titulo: 'nome', campos: [['nome', 'Nome', 'texto'], ['tipo', 'Tipo', 'lista', ['Financiamento', 'Cartão de Crédito', 'Empréstimo', 'Outros']], ['saldo', 'Saldo devedor (R$)', 'valor'], ['parcela', 'Parcela por mês (R$)', 'valor'], ['taxa', 'Juros ao mês (%)', 'taxa'], ['parcelas', 'Parcelas que faltam', 'inteiro']] },
};
function abrirForm(nome, id, inicial) {
  const f = FORMS[nome], item = id ? S[nome].find(x => x.id === id) : { ...f.padrao?.(), ...inicial };
  if (!item) return;
  const campo = ([k, r, tipo, ops]) => {
    const v = item[k], largo = ['desc', 'name', 'nome', 'obs'].includes(k) ? 'largo' : '';
    if (tipo === 'lista') { const l = k === 'cat' && ['transactions', 'recorrentes'].includes(nome) ? catsDe(item.tipo) : ops; return h`<label class="${largo}">${r}<select name="${k}" ${k === 'tipo' && ['transactions', 'recorrentes'].includes(nome) ? h`data-m="trocarTipo"` : ''}>${opcoes(v && !l.includes(v) ? [v, ...l] : l, v)}</select></label>`; }
    const extra = tipo === 'data' ? h`type="date" min="2000-01-01" max="2100-12-31"` : tipo === 'texto' ? h`maxlength="200"` : h`inputmode="${tipo === 'inteiro' ? 'numeric' : 'decimal'}" placeholder="0"`;
    return h`<label class="${largo}">${r}<input name="${k}" value="${tipo === 'texto' || tipo === 'data' ? v || '' : campoValor(v)}" ${extra} ${k === f.titulo || (k === 'data' && nome === 'transactions') || (k === 'inicio' && nome === 'recorrentes') ? h`required` : ''} ${!id && k === 'valor' ? h`autofocus` : ''} autocomplete="off"></label>`;
  };
  por($('dialogo'), h`<form id="formItem" data-f="${nome}" data-id="${id || ''}" data-rec="${!id && item.recorrente}"><h2 id="dialogoTitulo">${id ? 'Editar' : 'Adicionar'} ${f.um}</h2><div class="campos">${f.campos.map(campo)}</div>
    ${id && nome === 'transactions' && ['Despesa', 'Receita'].includes(item.tipo) && h`<p class="suave" style="margin-top:12px">Se você mudar a categoria, o agente usa a nova nos próximos extratos com este nome.</p>`}
    <div class="linha">${id ? h`<button type="button" class="b perigo" data-a="apagar" data-f="${nome}" data-id="${id}">${ico('trash')}Apagar</button>` : h`<span></span>`}<span class="linha" style="margin:0"><button type="button" class="b" data-a="fechar">Cancelar</button><button class="b principal">Salvar</button></span></div></form>`);
  $('dialogo').showModal();
}
async function salvarForm(form) {
  const nome = form.dataset.f, id = form.dataset.id, f = FORMS[nome], d = {}, antes = id && S[nome].find(x => x.id === id);
  for (const [k, r, tipo] of f.campos) {
    const v = String(new FormData(form).get(k) ?? '').trim();
    if (['valor', 'taxa', 'inteiro'].includes(tipo)) {
      const x = v === '' ? 0 : tipo === 'taxa' ? taxa(v) : c.parseValor(v);
      if (x === null || (x < 0 && !(nome === 'transactions' && form.elements.tipo.value === 'Despesa'))) return avisar(`Confira o campo ${r}.`);
      d[k] = tipo === 'inteiro' ? Math.trunc(x) : tipo === 'valor' ? c.cents(x) : x;
    } else if (tipo === 'data' && v && (!c.dataValida(v) || v < '2000' || v > '2101')) return avisar(`Confira o campo ${r}.`);
    else d[k] = v;
  }
  if (!d[f.titulo]) return avisar('Preencha a descrição.');
  if (nome === 'transactions') {
    if (!d.valor) return avisar('Informe o valor.');
    if (antes?.debtId && (d.valor !== antes.valor || d.tipo !== antes.tipo)) return avisar('Este é o pagamento de uma dívida. Apague e registre de novo para o saldo ficar certo.');
  }
  if (nome === 'recorrentes') {
    if (!d.valor) return avisar('Informe o valor.');
    if (d.fim && d.fim < d.inicio) return avisar('A última data vem antes da primeira.');
  }
  if (form.dataset.rec) d.recorrente = form.dataset.rec;
  if (nome === 'projects') d.progresso = Math.min(100, d.progresso);
  if (nome === 'debts') d.parcelasOriginais = Math.max(antes?.parcelasOriginais || 0, d.parcelas);
  await tentar(async () => {
    const catAntes = antes?.cat, tipoAntes = antes?.tipo;
    const salvo = await salvarItem(nome, d, id);
    if (nome === 'transactions' && id && d.cat !== catAntes && d.tipo === tipoAntes && !antes.debtId) await salvarConfig({ regras: { ...S.regras, ...regraDe(d.desc, d.cat) } });
    $('dialogo').close(); if (nome === 'transactions' && !id) mes = d.data.slice(0, 7);
    pintar(); focar(salvo); avisar('Salvo.');
  });
}
const regraDe = (desc, cat) => { const k = c.chaveRegra(desc); return k ? { [k]: cat } : {}; };
/** Depois de salvar ou apagar pelo diálogo, a pintura recria o botão que o abriu e o foco do teclado cairia no vazio: vai para o item, ou para o começo da página. */
const focar = id => (id && document.querySelector(`[data-a="abrir"][data-id="${CSS.escape(id)}"]`) || $('pagina')).focus({ preventScroll: true });

// ── Lançamento rápido: uma frase escrita ou falada vira lançamento ou resposta ──
const lida = txt => lerFrase(txt, { hoje: hoje(), regras: S.regras, meusNomes: S.meusNomes });
const Voz = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
let escuta = null;
const rapido = () => h`<section class="cartao"><form id="formRapido" class="rapido"><label for="frase">Escreva ou fale o que gastou, recebeu ou quer saber</label>
  <div><input id="frase" name="frase" data-m="frase" maxlength="200" autocomplete="off" enterkeyhint="send" placeholder="mercado 45,90 ontem">
    ${Voz && h`<button type="button" class="icone" data-a="ouvir" aria-label="Falar" aria-pressed="${String(!!escuta)}">${ico('microphone')}</button>`}<button class="icone enviar" aria-label="Enviar">${ico('arrow-up')}</button></div>
  <div id="previa" aria-live="polite"></div></form></section>`;
function previa(txt) {
  const r = lida(txt);
  if (r.o === 'lancar') return h`<p>${confirmar(r.t, { transactions: [...S.transactions, r.t], tetos: S.tetos }, hoje()).replace('✔ ', '')}</p><button type="button" class="link" data-a="ajustar">Ajustar antes de salvar</button>`;
  if (r.o === 'consulta') return h`<p>${responder(r.q, S, hoje()).replace(/\*/g, '')}</p>`;
  const dica = { ajuda: 'Exemplos: mercado 45,90 · recebi 3000 de salário · quanto gastei com uber · tetos · falta lançar', apagar: 'Para apagar, toque no lançamento na lista.' }[r.o]
    || { valor: 'Falta o valor. Exemplo: mercado 45,90', descricao: 'Falta dizer o que foi. Exemplo: mercado 45,90', pergunta: 'Ainda não sei responder isso. Tente: resumo, tetos, quanto gastei com mercado.' }[r.motivo];
  return dica ? h`<p class="suave">${dica}</p>` : '';
}
/** Enviou ou abriu o formulário no meio do ditado: o resto da fala não volta para o campo (viraria um segundo lançamento). */
function calar() {
  if (!escuta) return;
  escuta.onresult = escuta.onend = null; escuta.abort(); escuta = null;
  document.querySelector('[data-a=ouvir]')?.setAttribute('aria-pressed', 'false');
}
async function enviarFrase() {
  calar();
  const r = lida($('frase').value);
  if (r.o !== 'lancar') return por($('previa'), previa($('frase').value));
  await tentar(async () => { await salvarItem('transactions', r.t); mes = r.t.data.slice(0, 7); pintar(); avisar(`Lançado: ${rotulo(r.t)}`); $('frase')?.focus(); });
}
/** Ditado do navegador. Pergunta falada é respondida em voz alta; lançamento é lido de volta e espera o toque em enviar. */
function ouvir() {
  if (escuta) return escuta.stop();
  const r = escuta = new Voz(), botao = () => document.querySelector('[data-a=ouvir]');
  let ouviu = false; // sem fala nenhuma, o que já estava escrito no campo não é lido de volta
  globalThis.speechSynthesis?.cancel(); r.lang = 'pt-BR'; r.interimResults = true;
  r.onresult = e => { ouviu = true; if ($('frase')) { $('frase').value = [...e.results].map(x => x[0].transcript).join(' ').trim(); por($('previa'), previa($('frase').value)); } };
  r.onerror = e => e.error !== 'aborted' && avisar({ 'not-allowed': 'O navegador não deixou usar o microfone.', 'service-not-allowed': 'O navegador não deixou usar o microfone.', 'no-speech': 'Não ouvi nada. Tente de novo.', network: 'O ditado precisa de internet.' }[e.error] || 'Não consegui ouvir.');
  r.onend = () => { escuta = null; botao()?.setAttribute('aria-pressed', 'false'); const q = ouviu && $('frase') && lida($('frase').value); if (q?.o === 'consulta') falar(responder(q.q, S, hoje())); if (q?.o === 'lancar') falar(`${q.t.tipo} de ${brl(q.t.valor)}, ${q.t.desc}. Toque em enviar para salvar.`); };
  botao()?.setAttribute('aria-pressed', 'true'); r.start();
}
function falar(txt) {
  if (!globalThis.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(txt.replace(/[*⚠✔]/g, '').replace(/ · /g, ', ')); u.lang = 'pt-BR';
  speechSynthesis.speak(u);
}

// ── Robô do WhatsApp: o endereço …/#robo=<id> é o pedido de acesso do programa que roda no computador ──
const pedidoRobo = () => /^#robo=([A-Za-z0-9]{20,40})$/.exec(location.hash)?.[1];
/** Último caractere do código da janela: confere os cinco primeiros, para um erro de digitação ser recusado aqui mesmo. */
const digitoRobo = async (rid, cinco) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rid + cinco)))[0].toString(16).padStart(2, '0')[0].toUpperCase();
function cartaoWhats() {
  const l = S.transactions.filter(t => t.via === 'whatsapp');
  return cartao('WhatsApp', S.robo ? h`<p><span class="bom">${ico('circle-check')}</span> Robô autorizado. ${l.length ? `${l.length} ${l.length === 1 ? 'lançamento veio' : 'lançamentos vieram'} por lá, o último em ${dataBR(l[0].data)}.` : 'Ainda não chegou nenhum lançamento por lá.'}</p>
      <details style="margin-top:10px"><summary>O que mandar na conversa</summary><p class="texto">${AJUDA}</p></details>
      <p class="suave" style="margin-top:10px">Ele só responde enquanto o programa estiver ligado no seu computador.</p>
      <div class="linha" style="margin-top:14px;justify-content:flex-start"><button class="b perigo" data-a="desligarRobo">${ico('plug-x')}Desligar robô</button></div>`
    : h`<p>Lance e consulte por mensagem ou áudio: “mercado 45,90”, “quanto gastei com uber”.</p>
      <ol class="passos"><li>No computador que tem o WhatsApp conectado, abra a pasta do projeto e dê dois cliques em <b>agente/Ligar WhatsApp.cmd</b>.</li><li>O app abre aqui pedindo a sua autorização.</li><li>Mande na conversa que quiser usar o código que a janela mostrar.</li></ol>`);
}
function pedirRobo() {
  por($('dialogo'), h`<form id="formRobo"><h2 id="dialogoTitulo">Ligar o robô do WhatsApp?</h2>
    <p>Um programa pediu acesso à sua conta para lançar e consultar pelo WhatsApp.</p>
    <ul class="avisos" style="margin:14px 0"><li>${ico('eye')}Ele lê suas finanças e adiciona lançamentos.</li><li>${ico('lock')}Não altera nem apaga o que já existe. Só apaga o que ele mesmo lançou.</li><li>${ico('shield-check')}Nunca movimenta dinheiro. Você desliga quando quiser, em Agente.</li></ul>
    <p class="alerta">${ico('alert-triangle')} Só continue se foi você que abriu “Ligar WhatsApp” no seu computador agora. Se este link veio de outra pessoa, cancele.</p>
    <label style="margin-top:14px">Código que aparece na janela do computador<input name="codigo" maxlength="9" placeholder="ABC-123" autocomplete="off" autocapitalize="characters" spellcheck="false" required></label>
    <div class="linha"><span></span><span class="linha" style="margin:0"><button type="button" class="b" data-a="fechar" autofocus>Cancelar</button><button class="b principal">Autorizar</button></span></div></form>`);
  $('dialogo').showModal();
}
async function autorizarRobo(form) {
  const rid = pedidoRobo(), codigo = form.codigo.value.replace(/[^a-z0-9]/gi, '').toUpperCase();
  if (!rid) return;
  // O código vai gravado junto: o programa só aceita a autorização que traz o código que ele mostrou. Aqui só dá para pegar erro de digitação.
  if (codigo.length !== 6 || codigo[5] !== await digitoRobo(rid, codigo.slice(0, 5))) return avisar('O código não confere com o da janela do computador.');
  await tentar(async () => {
    const lote = writeBatch(db); // tudo ou nada: a autorização e a configuração que aponta para ela nunca ficam uma sem a outra
    if (S.robo && S.robo !== rid) lote.delete(doc(db, 'robos', S.robo)); // um robô por conta
    lote.set(doc(db, 'robos', rid), { dono: S.user.uid, criado: Date.now(), codigo });
    lote.set(raiz(), { robo: rid }, { merge: true });
    await lote.commit(); S.robo = rid;
    if ($('dialogo').open) $('dialogo').close(); else pintar(); // fechado com Esc no meio da gravação: a tela Agente já tinha sido pintada sem o robô
    avisar('Robô autorizado. Volte para a janela do computador.');
  });
}
// Fechar o pedido por qualquer caminho (Esc, Cancelar ou depois de autorizar) tira o pedido do endereço.
$('dialogo').addEventListener('close', () => { if (pedidoRobo()) { history.replaceState(null, '', `${location.pathname}${location.search}#agente`); pintar(); } });

// ── Agente: revisão antes de salvar ──
const TRANSF = '=transferencia', INVEST = '=investimento';
async function lerArquivos(arquivos) {
  if (S.revisao) return avisar('Salve ou descarte a importação aberta antes de trazer outro arquivo.'); // um segundo arquivo, escolhido enquanto o primeiro era lido, apagaria a revisão do primeiro
  const cfg = { regras: S.regras, meusNomes: S.meusNomes }, novos = [], avisos = [];
  for (const f of arquivos) {
    try {
      if (f.size > 15e6) throw new Error('Arquivo maior que 15 MB.');
      const ext = f.name.split('.').pop().toLowerCase(), bytes = new Uint8Array(await f.arrayBuffer()); let lido;
      if (ext === 'pdf') lido = im.lerPdfBTG(await textoPdf(bytes));
      else if (ext === 'json') { const t = im.decodificar(bytes); lido = im.lerAgente(t); if (!lido) { await restaurar(im.lerBackup(t)); continue; } }
      else if (ext === 'ofx') lido = im.lerOFX(im.decodificar(bytes));
      else if (ext === 'csv') lido = im.lerCSVBanco(im.decodificar(bytes));
      else throw new Error('Formato não aceito.');
      if (!lido.linhas.length) avisos.push(`${f.name}: nenhum lançamento encontrado.`);
      avisos.push(...lido.avisos.map(a => `${f.name}: ${a}`)); novos.push(...await im.prepararExtrato(lido, cfg));
    } catch (e) { avisos.push(`${f.name}: ${e?.name === 'PasswordException' ? 'o PDF tem senha. Salve uma cópia sem senha e tente de novo.' : e.message}`); }
  }
  if (!novos.length) { pintar(); if (avisos.length) avisar(avisos.join(' ')); return; }
  await carregar(); // o que entrou por fora depois da última carga (WhatsApp, outro aparelho) também tem de ser reconhecido como já lançado
  if (erroCarga) { const msg = erroCarga; erroCarga = ''; pintar(); return avisar(msg); } // sem o banco não dá para conferir os repetidos: a tela fica com o que já tinha
  const itens = c.marcarDuplicados(novos, S.transactions), faltam = itens.filter(t => t.estado !== 'existe');
  if (!faltam.length) { pintar(); return avisar(['Nada novo: tudo o que veio já estava importado.', ...avisos].join(' ')); } // revisão vazia prenderia a tela Agente sem nada para salvar
  S.revisao = { itens: faltam.map(t => ({ ...t, usar: t.estado === 'novo' })), repetidos: itens.length - faltam.length, avisos, regras: {}, nomes: [] };
  if (pagina() === 'agente') pintar(); else location.hash = 'agente';
}
async function textoPdf(data) {
  const pdf = await import('../vendor/pdfjs/pdf.min.mjs');
  pdf.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  const d = await pdf.getDocument({ data, isEvalSupported: false }).promise, r = [];
  try {
    if (d.numPages > 100) throw new Error('PDF com mais de 100 páginas.');
    for (let i = 1; i <= d.numPages; i++) r.push((await (await d.getPage(i)).getTextContent()).items.filter(x => x.str?.trim()).map(x => ({ x: x.transform[4], y: x.transform[5], s: x.str.trim() })));
  } finally { await d.loadingTask.destroy(); }
  return r;
}
const catAtual = t => t.tipo === 'Transferência' ? TRANSF : t.tipo === 'Investimento' ? INVEST : t.cat;
function revisao() {
  const R = S.revisao, usar = R.itens.filter(t => t.usar), ordem = t => t.estado === 'suspeito' ? 0 : ['Outros', 'Outras entradas'].includes(catAtual(t)) ? 1 : 2;
  const grupo = (r, l, t) => h`<optgroup label="${r}">${opcoes(l, catAtual(t), '')}</optgroup>`;
  const linhas = R.itens.map((t, i) => [t, i]).sort((a, b) => ordem(a[0]) - ordem(b[0]) || b[0].data.localeCompare(a[0].data));
  return h`${R.avisos.length > 0 && h`<section class="cartao"><ul class="avisos">${R.avisos.map(a => h`<li><span class="alerta">${ico('alert-triangle')}</span>${a}</li>`)}</ul></section>`}
    <section class="cartao"><div class="cab"><h2>Confira antes de salvar</h2><span class="suave">${R.repetidos ? `${R.repetidos} já importados antes foram ignorados` : ''}</span></div>
      <p class="suave">Os sem categoria vêm primeiro. Ao escolher uma, ela vale para todos com o mesmo nome e o agente lembra dela.</p>
      <ul class="lista">${linhas.map(([t, i]) => h`<li class="rev ${t.usar ? '' : 'fora'}"><input type="checkbox" id="usar${i}" data-m="usar" data-i="${i}" ${t.usar ? h`checked` : ''} aria-label="Importar ${t.desc}">
        <label for="usar${i}">${t.desc}<br><small class="suave">${dataBR(t.data)} · ${t.conta}${t.obs ? ` · ${t.obs}` : ''}${t.estado === 'suspeito' ? h`<br><span class="alerta">${ico('copy')} parecido com “${t.parecido}”, já lançado</span>` : ''}</small></label>
        <b class="${t.bruto > 0 ? 'bom' : ''}">${t.bruto > 0 ? '+' : '−'}${brl(Math.abs(t.bruto))}</b>
        <select data-m="catRevisao" data-i="${i}" aria-label="Categoria de ${t.desc}">${t.bruto > 0 ? h`${grupo('Entrada', c.CATS_RECEITA, t)}${grupo('Estorno de', c.CATS_DESPESA, t)}` : grupo('Gasto', c.CATS_DESPESA, t)}<optgroup label="Não é gasto nem renda"><option value="${TRANSF}" ${catAtual(t) === TRANSF ? h`selected` : ''}>Entre minhas contas / fatura</option><option value="${INVEST}" ${catAtual(t) === INVEST ? h`selected` : ''}>Investimento</option></optgroup></select></li>`)}</ul>
      <div class="linha fixa"><button class="b" data-a="cancelarRevisao">Descartar</button><button class="b principal" data-a="salvarRevisao" ${usar.length ? '' : h`disabled`}>Salvar ${usar.length} ${usar.length === 1 ? 'lançamento' : 'lançamentos'}</button></div></section>`;
}
function catRevisao(i, valor) {
  const R = S.revisao, alvo = R.itens[i], k = c.chaveRegra(alvo.desc);
  for (const t of R.itens) {
    if (t !== alvo && (c.chaveRegra(t.desc) !== k || t.bruto > 0 !== alvo.bruto > 0)) continue;
    if (valor === TRANSF || valor === INVEST) Object.assign(t, { tipo: valor === TRANSF ? 'Transferência' : 'Investimento', cat: 'Outros', valor: Math.abs(t.bruto) });
    else if (t.bruto > 0 && c.CATS_RECEITA.includes(valor)) Object.assign(t, { tipo: 'Receita', cat: valor, valor: t.bruto });
    else Object.assign(t, { tipo: 'Despesa', cat: valor, valor: -t.bruto });
  }
  R.nomes = R.nomes.filter(n => n !== alvo.desc); delete R.regras[k];
  if (valor === TRANSF) R.nomes.push(alvo.desc); else if (valor !== INVEST) Object.assign(R.regras, regraDe(alvo.desc, valor));
}
async function salvarRevisao() {
  const R = S.revisao, itens = R.itens.filter(t => t.usar).map(({ id, tipo, desc, cat, conta, data, valor, obs }) => ({ id, tipo, desc, cat, conta, data, valor, obs }));
  const cfg = {};
  if (Object.keys(R.regras).length) cfg.regras = { ...S.regras, ...R.regras };
  if (R.nomes.length) cfg.meusNomes = [...new Set([...S.meusNomes, ...R.nomes])];
  const _ts = await gravarLote(itens.map(({ id, ...d }) => ['transactions', id, d]), cfg);
  S.transactions.push(...itens.map(t => ({ ...t, _ts }))); ordenar(); S.revisao = null;
  mes = itens.map(t => t.data).sort().at(-1).slice(0, 7);
  avisar(`${itens.length} ${itens.length === 1 ? 'lançamento salvo' : 'lançamentos salvos'}.`); location.hash = 'inicio';
}
/** Restaura uma cópia sem sobrescrever o que já existe. */
async function restaurar(b) {
  const ops = COLECOES.flatMap(n => b[n].filter(x => !x.id || !S[n].some(y => y.id === x.id)).map(({ id, ...d }) => [n, id || ref(n).id, d]));
  const { tetos, regras, meusNomes, profitPcts } = b.config, cfg = {};
  if (Object.keys(tetos).length) cfg.tetos = { ...S.tetos, ...Object.fromEntries(Object.entries(tetos).map(([k, v]) => [k, Number(v)])) };
  if (Object.keys(regras).length) cfg.regras = { ...S.regras, ...regras };
  if (meusNomes.length) cfg.meusNomes = [...new Set([...S.meusNomes, ...meusNomes])];
  if (profitPcts) cfg.profitPcts = profitPcts;
  if (!confirm(`Trazer desta cópia?\n\n${ops.length} itens novos\n${Object.keys(tetos).length} tetos, ${Object.keys(regras).length} categorias aprendidas${profitPcts ? '\nPercentuais da divisão' : ''}\n\nO que já existe na conta não é apagado. Tetos e percentuais da cópia substituem os atuais.`)) return;
  const _ts = await gravarLote(ops, cfg);
  ops.forEach(([n, id, d]) => S[n].push({ ...d, id, _ts })); ordenar(); pintar(); avisar('Cópia restaurada.');
}

// ── Ações ──
async function pagar(id) {
  const d = S.debts.find(x => x.id === id);
  if (!d || pagaNoMes(d)) return;
  const p = c.pagarParcela(d);
  if (!(p.pago > 0)) return avisar('Informe o valor da parcela antes de registrar.');
  if (!confirm(`Registrar ${brl(p.pago)} de "${d.nome}"?\n\nJuros: ${brl(p.juros)}\nAbate do saldo: ${brl(p.amort)}\nSaldo depois: ${brl(p.saldo)}`)) return;
  const t = { tipo: 'Despesa', desc: `Parcela: ${d.nome}`, cat: 'Dívidas e parcelas', conta: 'Outra', data: hoje(), valor: p.pago, obs: `Juros ${brl(p.juros)}. Saldo restante ${brl(p.saldo)}`, debtId: id, amort: c.cents(d.saldo - p.saldo), parcelasPagas: d.parcelas - p.parcelas, _ts: Date.now() };
  // shortcut: grava o saldo já calculado, dois aparelhos pagando a mesma dívida no mesmo minuto perdem um abatimento; trocar por increment com arredondamento se acontecer
  const r = ref('transactions'), l = writeBatch(db); // lançamento e saldo juntos: ou grava os dois, ou nenhum
  l.set(r, t); l.update(ref('debts', id), { saldo: p.saldo, parcelas: p.parcelas }); await l.commit();
  S.transactions.push({ ...t, id: r.id }); ordenar(); Object.assign(d, { saldo: p.saldo, parcelas: p.parcelas });
  pintar(); avisar(p.quitada ? 'Dívida quitada!' : 'Pagamento registrado.');
}
async function apagar(nome, id) {
  const item = S[nome].find(x => x.id === id), d = item.debtId && item.amort !== undefined && S.debts.find(x => x.id === item.debtId);
  if (!confirm(`Apagar "${item[FORMS[nome].titulo]}"? Não dá para desfazer.${d ? `\n\nO saldo de "${d.nome}" volta ${brl(item.amort)}.` : ''}`)) return;
  if (d) {
    const l = writeBatch(db), n = item.parcelasPagas || 0;
    l.delete(ref(nome, id)); l.update(ref('debts', d.id), { saldo: increment(item.amort), parcelas: increment(n) }); await l.commit();
    d.saldo = c.cents(d.saldo + item.amort); d.parcelas += n;
  } else await deleteDoc(ref(nome, id));
  S[nome] = S[nome].filter(x => x.id !== id); $('dialogo').close(); pintar(); focar(); avisar('Apagado.');
}
function exportar() {
  const { profitPcts, tetos, regras, meusNomes } = S, dados = Object.fromEntries(COLECOES.map(n => [n, S[n]]));
  const url = URL.createObjectURL(new Blob([JSON.stringify({ ...dados, profitPcts, tetos, regras, meusNomes, exported: new Date().toISOString() }, null, 2)], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: `profitfirst_${hoje()}.json` }).click(); setTimeout(() => URL.revokeObjectURL(url), 60e3); // o Safari pede confirmação antes de baixar
  tentar(() => salvarConfig({ copia: hoje() }));
}
let modo = 'entrar';
function modoEntrada(m) {
  modo = modo === m ? 'entrar' : m;
  const [t, b] = { entrar: ['Entrar', 'Entrar'], nova: ['Criar conta', 'Criar conta'], senha: ['Recuperar senha', 'Enviar link por e-mail'] }[modo];
  $('entradaTitulo').textContent = t; $('entradaBotao').textContent = b;
  $('rotuloSenha').hidden = modo === 'senha'; $('formEntrada').senha.disabled = modo === 'senha'; $('formEntrada').senha.autocomplete = modo === 'nova' ? 'new-password' : 'current-password';
  for (const [v, r] of [['nova', 'Criar conta'], ['senha', 'Esqueci a senha']]) document.querySelector(`[data-a=modoEntrada][data-v=${v}]`).textContent = modo === v ? 'Voltar para entrar' : r;
}
const A = {
  modoEntrada: d => modoEntrada(d.v),
  abrir: d => abrirForm(d.f, d.id, d.tipo && { tipo: d.tipo }),
  lancarRec: d => { const { r, data } = c.recorrentesDoMes(S.recorrentes, S.transactions, mes).find(x => x.r.id === d.id), { tipo, valor, desc, cat, conta } = r; abrirForm('transactions', null, { tipo, valor, desc, cat, conta, data, recorrente: `${r.id}@${mes}` }); },
  fechar: () => $('dialogo').close(), ouvir,
  ajustar: () => { const r = lida($('frase').value); if (r.o === 'lancar') { calar(); abrirForm('transactions', null, r.t); } },
  desligarRobo: () => confirm('Desligar o robô do WhatsApp?\n\nEle perde o acesso na hora. Os lançamentos que ele já fez continuam.') && tentar(async () => {
    const lote = writeBatch(db); lote.delete(doc(db, 'robos', S.robo)); lote.set(raiz(), { robo: '' }, { merge: true });
    await lote.commit(); S.robo = ''; pintar(); avisar('Robô desligado.');
  }),
  apagar: d => tentar(() => apagar(d.f, d.id)), pagar: d => tentar(() => pagar(d.id)),
  mes: d => { mes = Number(d.v) ? c.addMeses(mes, Number(d.v)) : esteMes(); pintar(); }, verOutros: () => { S.filtro = { q: '', tipo: 'Despesa', cat: 'Outros' }; }, semana: d => { semana = c.addDias(semana, Number(d.v)); pintar(); },
  menu: () => { $('lateral').classList.toggle('aberta'); pintar(); }, exportar,
  tema: () => { const r = document.documentElement, t = { undefined: 'light', light: 'dark' }[r.dataset.theme]; if (t) r.dataset.theme = t; else delete r.dataset.theme; try { t ? localStorage.setItem('tema', t) : localStorage.removeItem('tema'); } catch { /* sem armazenamento: vale só nesta visita */ } pintar(); },
  sair: () => tentar(() => signOut(auth)), recarregar: () => tentar(async () => { await carregar(); pintar(); }),
  cancelarRevisao: () => { if (!confirm('Descartar esta importação?\n\nAs categorias que você escolheu aqui se perdem.')) return; S.revisao = null; pintar(); }, salvarRevisao: () => tentar(salvarRevisao),
  esquecer: d => tentar(async () => { const { [d.k]: _, ...regras } = S.regras; await salvarConfig({ regras }); pintar(); }),
  copiarResumo: async () => { try { await navigator.clipboard.writeText(c.textoResumo(c.resumoSemanal({ txs: S.transactions, tetos: S.tetos, pcts: S.profitPcts, ini: semana }))); avisar('Resumo copiado.'); } catch { avisar('O navegador não deixou copiar.'); } },
};
const ultimoPct = {}; // por percentual, o número do último ajuste
/**
 * Campo que salva sozinho. A tela é pintada de novo, com o que ficou gravado, em dois casos: a gravação falhou, ou uma pintura no meio dela
 * (seta do mês ou da semana, menu, tema) recriou o campo com o valor antigo. Com a pessoa escrevendo em outro campo, não: ela perderia o que digita.
 * Nesse caso a pintura fica devendo, e sai na gravação seguinte ou na conferência de 30 segundos.
 * O aviso de sucesso não sai quando uma gravação anterior falhou enquanto esta esperava na fila: o aviso de erro fica na tela.
 */
function gravarCampo(el, fn, feito) {
  const antes = falhas;
  return tentar(async () => {
    let ok;
    try { await fn(); ok = true; if (feito && antes === falhas) avisar(feito); }
    finally { devendo ||= !ok || !el.isConnected; if (devendo && !digitando()) repintarNoLugar(); }
  }, true);
}
const M = {
  arquivos: el => { const l = [...el.files]; el.value = ''; if (l.length) tentar(() => lerArquivos(l), true); },
  filtrar: el => { S.filtro[el.dataset.k] = el.value; por($('listaLanc'), listaFiltrada()); },
  meses: el => { S.meses = Number(el.value); pintar(); },
  usar: el => { S.revisao.itens[el.dataset.i].usar = el.checked; repintarNoLugar(); },
  catRevisao: el => { catRevisao(el.dataset.i, el.value); repintarNoLugar(); },
  trocarTipo: el => por(el.form.elements.cat, opcoes(catsDe(el.value), '')),
  // Seta do teclado segurada manda um ajuste por repetição: da fila, só o último de cada percentual grava. O valor é reposto na hora de gravar: uma recarga no meio traria de volta o do banco.
  pct: el => { const k = el.dataset.k, v = Number(el.value), n = ultimoPct[k] = (ultimoPct[k] || 0) + 1; gravarCampo(el, () => { if (n !== ultimoPct[k]) return; S.profitPcts[k] = v; return salvarConfig({ profitPcts: { ...S.profitPcts } }); }); },
  teto: el => {
    const v = el.value.trim() === '' ? 0 : c.parseValor(el.value), k = el.dataset.k;
    if (v === null || v < 0) return avisar('Valor inválido.');
    gravarCampo(el, async () => { // o mapa é montado na hora de gravar: um teto digitado logo depois de outro não pode apagar o primeiro
      const { [k]: _, ...tetos } = S.tetos; if (v) tetos[k] = v;
      await salvarConfig({ tetos }); if ($('usoTetos')) por($('usoTetos'), quadroTetos());
    }, 'Teto salvo.');
  },
  meusNomes: el => gravarCampo(el, () => salvarConfig({ meusNomes: el.value.split('\n').map(x => x.trim()).filter(Boolean) }), 'Salvo.'),
};
/** O elemento que a pintura pôs no lugar deste: botões e campos são recriados a cada pintura. */
const noLugar = el => { const q = ['a', 'm', 'f', 'id', 'i', 'k', 'v'].filter(x => x in el.dataset).map(x => `[data-${x}="${CSS.escape(el.dataset[x])}"]`).join(''); return q ? document.querySelector(q) : null; };
/** Mantém rolagem e foco: na revisão a pessoa percorre uma lista longa. */
function repintarNoLugar() { const y = scrollY, a = document.activeElement; pintar(); scrollTo(0, y); if (a && !a.isConnected) noLugar(a)?.focus({ preventScroll: true }); }

document.addEventListener('click', e => {
  const el = e.target.closest('[data-a]'), a = e.target.closest('#lateral a');
  if (a?.hash === location.hash && $('lateral').classList.contains('aberta')) { $('lateral').classList.remove('aberta'); pintar(); } // mesma página: não vem hashchange para fechar o menu
  if (!el) return;
  A[el.dataset.a]?.(el.dataset);
  // a pintura recria os botões de mês, semana, menu e tema: o foco volta para o que foi tocado
  if (!el.isConnected) noLugar(el)?.focus({ preventScroll: true });
});
document.addEventListener('change', e => M[e.target.dataset.m]?.(e.target));
document.addEventListener('input', e => {
  const el = e.target, k = el.dataset.k;
  if (el.dataset.m === 'buscar') { S.filtro.q = el.value; por($('listaLanc'), listaFiltrada()); }
  if (el.dataset.m === 'frase') por($('previa'), previa(el.value));
  if (el.dataset.m === 'simular') { S.sim[el.name] = el.value; simular(); }
  if (el.dataset.m === 'pct') { S.profitPcts[k] = Number(el.value); el.previousElementSibling.textContent = pct(S.profitPcts[k]); por($('divAtual'), divisao(c.receitas(c.doMes(S.transactions, mes)))); }
});
document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'formItem') salvarForm(e.target);
  if (e.target.id === 'formRapido') enviarFrase();
  if (e.target.id === 'formRobo') autorizarRobo(e.target);
  if (e.target.id === 'formEntrada') tentar(async () => {
    const f = e.target, email = f.email.value.trim();
    if (modo === 'senha') { await sendPasswordResetEmail(auth, email).catch(x => { if (x.code !== 'auth/user-not-found') throw x; }); modoEntrada('senha'); avisar('Se houver uma conta com este e-mail, o link chega em alguns minutos.'); return; }
    await (modo === 'nova' ? createUserWithEmailAndPassword : signInWithEmailAndPassword)(auth, email, f.senha.value);
    f.reset();
  });
});
for (const t of ['dragover', 'dragleave', 'drop']) document.addEventListener(t, e => {
  const z = e.target.closest?.('#solta'); e.preventDefault(); // soltar fora da área não pode abrir o arquivo no navegador
  if (z) z.classList.toggle('sobre', t === 'dragover');
  if (z && t === 'drop' && e.dataTransfer.files.length) { const l = [...e.dataTransfer.files]; tentar(() => lerArquivos(l), true); } // a lista é copiada já: depois do evento o navegador a esvazia
});
addEventListener('beforeunload', e => { if (S.revisao) e.preventDefault(); });

onAuthStateChanged(auth, async user => {
  S = vazio(); S.user = user;
  $('entrada').hidden = !!user; $('app').hidden = true; $('dialogo').close();
  if (!user) { limparGraficos(); for (const id of ['pagina', 'lateral', 'topo', 'dialogo']) por($(id), ''); return; }
  $('carregando').hidden = false; await tentar(carregar, true); // pela fila: o giro do botão Entrar não some antes de os dados chegarem
  if (S.user?.uid !== user.uid) return;
  $('app').hidden = false; pintar();
  if (pedidoRobo()) pedirRobo();
});
