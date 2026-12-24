// Cálculos puros: sem DOM e sem Firebase.

export const TIPOS = ['Receita', 'Despesa', 'Investimento', 'Transferência'];
export const CATS_DESPESA = ['Moradia', 'Contas da casa', 'Alimentação', 'Transporte', 'Saúde', 'Educação', 'Lazer', 'Família', 'Pensão', 'Compras', 'Assinaturas', 'Dívidas e parcelas', 'Impostos', 'Empresa (reembolso)', 'Outros'];
export const CATS_RECEITA = ['Salário', 'Freelance', 'Reembolso', 'Outras entradas'];
export const CONTAS_PF = {
  lucro: 'Lucro', proprietario: 'Proprietário', impostos: 'Impostos', investimentos: 'Investimentos',
  reserva: 'Reserva', operacional: 'Operacional', educacao: 'Educação', lazer: 'Lazer',
};
export const PCTS_PADRAO = { lucro: 5, proprietario: 30, impostos: 15, investimentos: 15, reserva: 10, operacional: 20, educacao: 3, lazer: 2 };

export const cents = v => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
export const soma = (lista, f = x => x.valor) => cents(lista.reduce((a, x) => a + (Number(f(x)) || 0), 0));
export const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function parseValor(s) {
  if (typeof s === 'number') return Number.isFinite(s) ? cents(s) : null;
  let t = String(s ?? '').replace(/[R$\s\u00a0]/g, '').replace(/\u2212/g, '-');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  return /^-?\d+(\.\d+)?$/.test(t) ? cents(t) : null;
}

// ── Datas (sempre AAAA-MM-DD no fuso local) ──
const p2 = n => String(n).padStart(2, '0');
export const isoLocal = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export function dataValida(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s ?? '')) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === s;
}
export function addDias(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function addMeses(mes, n) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
export const inicioSemana = iso => addDias(iso, -((new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7)); // segunda-feira

export const doMes = (txs, mes) => txs.filter(t => (t.data || '').startsWith(mes));
export const receitas = txs => soma(txs.filter(t => t.tipo === 'Receita'));
export const despesas = txs => soma(txs.filter(t => t.tipo === 'Despesa'));
export function porCategoria(txs) {
  const r = Object.create(null);
  for (const t of txs) if (t.tipo === 'Despesa') r[t.cat || 'Outros'] = cents((r[t.cat || 'Outros'] || 0) + t.valor);
  return Object.entries(r).sort((a, b) => b[1] - a[1]);
}

// ── Profit First ──
/** Divide em centavos. Com 100% exatos, as partes somam o valor sem sobra. */
export function distribuir(valor, pcts) {
  const ks = Object.keys(pcts), total = Math.max(0, Math.round(valor * 100));
  const brutos = ks.map(k => total * pcts[k] / 100);
  const partes = brutos.map(Math.floor);
  const soma100 = Math.round(ks.reduce((a, k) => a + pcts[k], 0) * 100) === 10000;
  if (soma100) {
    let falta = total - partes.reduce((a, b) => a + b, 0);
    for (const i of brutos.map((b, i) => [b - partes[i], i]).sort((a, b) => b[0] - a[0]).map(x => x[1])) {
      if (falta-- <= 0) break;
      partes[i]++;
    }
  }
  return Object.fromEntries(ks.map((k, i) => [k, partes[i] / 100]));
}

// ── Dívidas ──
export function pagarParcela(d) {
  const juros = cents(d.saldo * (d.taxa || 0) / 100);
  const pago = Math.min(d.parcela, cents(d.saldo + juros));
  const amort = cents(pago - juros);
  const parcelas = Math.max(0, (d.parcelas || 0) - 1);
  const saldo = Math.max(0, cents(d.saldo - amort));
  const quitada = saldo <= 0 || (d.parcelas > 0 && parcelas === 0);
  return { juros, pago, amort, saldo: quitada ? 0 : saldo, parcelas: quitada ? 0 : parcelas, quitada };
}
/** Pagamento e saldo restante de cada um dos próximos n meses. */
export function projetarDivida(d, n) {
  const r = [];
  let atual = { ...d };
  for (let i = 0; i < n; i++) {
    if (!(atual.saldo > 0) || !(atual.parcela > 0)) { r.push({ pago: 0, saldo: Math.max(0, atual.saldo || 0) }); continue; }
    const p = pagarParcela(atual);
    r.push({ pago: p.pago, saldo: p.saldo });
    atual = { ...atual, saldo: p.saldo, parcelas: p.parcelas };
  }
  return r;
}

/** Média mensal dos meses fechados que têm dados (até 3). */
export function mediasMensais(txs, mesAtual, ignorarDividas) {
  const meses = [1, 2, 3].map(i => doMes(txs, addMeses(mesAtual, -i))).filter(m => m.length);
  const n = meses.length;
  const todas = meses.flat().filter(t => !(ignorarDividas && t.tipo === 'Despesa' && (t.debtId || t.cat === 'Dívidas e parcelas')));
  return {
    meses: n,
    receita: n ? cents(receitas(todas) / n) : 0,
    despesa: n ? cents(despesas(todas) / n) : 0,
    cats: porCategoria(todas).map(([c, v]) => [c, cents(v / n)]),
  };
}

// ── Agente: categorias ──
// Só regras genéricas; nomes de pessoas ficam nas regras do usuário, no banco.
const REGRAS = [
  ['Moradia', /\b(aluguel|imobiliaria|imoveis)\b/],
  ['Impostos', /\b(receita federal|darf|das mei|simples nacional|iptu|ipva|detran|sefaz)\b/],
  ['Dívidas e parcelas', /\b(luiza ?cred|crediario|emprestimo|financiamento|renegociacao)\b/],
  ['Empresa (reembolso)', /\b(anthropic|claude|openai|chatgpt|elevenlabs|facebook|facebk|google ads|railway|vercel)\b/],
  ['Assinaturas', /\b(spotify|netflix|canva|google one|apple|hostgator|disney|youtube|capcut|prime video|hbo|deezer|globoplay)\b/],
  ['Transporte', /\b(uber|99 ?app|99 ?pop|99 tecnologia|brb mobilida(de)?|posto|combustive(l|is)|metro|estacionamento|sem parar|autopeca\w*)\b/],
  ['Contas da casa', /\b(neoenergia|enel|cemig|copel|sabesp|caesb|copasa|claro|vivo|tim|internet|condominio)\b/],
  ['Saúde', /\b(farmacia|drogaria|droga\w*|pharma|gym|academia|odonto\w*|hospital|clinica|laboratorio)\b/],
  ['Lazer', /\b(loterias?|apostas?|bet|cinema|cinemark|ingresso|steam|playstation|sesc)\b/],
  ['Compras', /\b(shopee|mercado ?livre|amazon|magazine|magalu|americanas|aliexpress|shein|kabum)\b/],
  ['Educação', /\b(faculdade|escola|curso|udemy|alura|hotmart|kiwify|livraria)\b/],
  ['Alimentação', /\b(ifood|rappi|supermercados?|minimercado|mercado(?! pago)|atacad\w*|hortifruti|padaria|panificadora|pizz\w*|burg\w*|hamburg\w*|lanch\w*|restaurante|bar|alimentac\w*|alimentos|acai|bebidas|distribuidora|cafe\w*|sushi|churrasc\w*|pastel\w*|sorvet\w*)\b/],
];
const CAT_BANCO = { transporte: 'Transporte', supermercado: 'Alimentação', alimentacao: 'Alimentação', 'lazer e entretenimento': 'Lazer', contas: 'Contas da casa', 'cuidados pessoais': 'Saúde', saude: 'Saúde', educacao: 'Educação', compras: 'Compras' };

const ehMeu = (nome, meus) => { const n = ` ${norm(nome)} `; return meus.some(m => norm(m).length > 4 && n.includes(` ${norm(m)} `)); };

/** Chave de uma regra aprendida: o nome sem o número da parcela. */
export const chaveRegra = desc => norm(String(desc).replace(/\(\d+\/\d+\)/g, ''));

/** Transforma uma linha de extrato (valor com sinal) em lançamento. */
export function classificar(linha, { regras = {}, meusNomes = [] } = {}) {
  const texto = norm(`${linha.tipoBanco || ''} ${linha.desc}`), nome = chaveRegra(linha.desc);
  const base = { desc: linha.desc.slice(0, 120), conta: linha.conta, data: linha.data, obs: (linha.obs || linha.tipoBanco || '').slice(0, 200) };
  const cat = Object.hasOwn(regras, nome) ? regras[nome] : null;
  if (/\b(pagamento de fatura|fatura do cartao|resgate|entre contas proprias)\b/.test(texto) || ehMeu(linha.desc, meusNomes)) return { ...base, tipo: 'Transferência', cat: 'Outros', valor: Math.abs(linha.valor) };
  if (/\b(aplicacao|compra de (rdb|cdb|fii|acoes))\b/.test(texto) && linha.valor < 0) return { ...base, tipo: 'Investimento', cat: 'Outros', valor: Math.abs(linha.valor) };
  const catDespesa = () => (cat && CATS_DESPESA.includes(cat) ? cat : null) || REGRAS.find(([, r]) => r.test(nome))?.[0] || CAT_BANCO[norm(linha.catBanco)] || 'Outros';
  if (linha.valor > 0) {
    if (linha.estorno || /\b(estorno|devolucao|reembolso)\b/.test(norm(linha.tipoBanco))) return { ...base, tipo: 'Despesa', cat: catDespesa(), valor: -linha.valor };
    return { ...base, tipo: 'Receita', cat: CATS_RECEITA.includes(cat) ? cat : 'Outras entradas', valor: linha.valor };
  }
  return { ...base, tipo: 'Despesa', cat: catDespesa(), valor: Math.abs(linha.valor) };
}

/** Marca cada item: 'novo', 'existe' (mesmo id) ou 'suspeito' (parecido com lançamento de outra origem). */
export function marcarDuplicados(novos, existentes) {
  const ids = new Set(existentes.map(t => t.id));
  const origem = t => /^(imp|agt)_/.exec(t.id)?.[1] || 'manual';
  const usados = new Set();
  return novos.map(t => {
    if (ids.has(t.id)) return { ...t, estado: 'existe' };
    ids.add(t.id);
    const par = existentes.find(m => origem(m) !== origem(t) && !usados.has(m.id) && cents(m.valor) === cents(t.valor) && (m.tipo === t.tipo || t.tipo === 'Transferência') &&
      dataValida(m.data) && m.data >= addDias(t.data, -2) && m.data <= addDias(t.data, 2));
    if (par) usados.add(par.id);
    return { ...t, estado: par ? 'suspeito' : 'novo', parecido: par?.desc };
  });
}

// ── Agente: resumo da semana ──
export function resumoSemanal({ txs, tetos = {}, pcts, ini }) {
  const fim = addDias(ini, 6), entre = (a, b) => txs.filter(t => t.data >= a && t.data <= b);
  const sem = entre(ini, fim), ant = entre(addDias(ini, -7), addDias(ini, -1));
  const mes = fim.slice(0, 7), ateFim = doMes(txs, mes).filter(t => t.data <= fim), gastoMes = Object.fromEntries(porCategoria(ateFim));
  const entrou = receitas(sem);
  return {
    ini, fim, mes, entrou, saiu: despesas(sem), saiuAntes: despesas(ant), qtd: sem.length,
    cats: porCategoria(sem).filter(([, v]) => v > 0).slice(0, 5),
    maiores: sem.filter(t => t.tipo === 'Despesa').sort((a, b) => b.valor - a.valor).slice(0, 3),
    tetos: Object.entries(tetos).filter(([, v]) => v > 0).map(([cat, teto]) => ({ cat, teto, gasto: gastoMes[cat] || 0, pct: (gastoMes[cat] || 0) / teto * 100 }))
      .filter(t => t.pct >= 80).sort((a, b) => b.pct - a.pct),
    separar: Object.entries(distribuir(entrou, pcts)).filter(([, v]) => v > 0),
    semCategoria: sem.filter(t => t.tipo === 'Despesa' && t.cat === 'Outros').length,
  };
}

export const brl = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const dm = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '—';
export function textoResumo(r) {
  const l = [`Resumo de ${dm(r.ini)} a ${dm(r.fim)}`, `Entrou ${brl(r.entrou)} · Saiu ${brl(r.saiu)} (semana anterior: ${brl(r.saiuAntes)})`];
  if (r.cats.length) l.push('', 'Para onde foi:', ...r.cats.map(([c, v]) => `- ${c}: ${brl(v)}`));
  if (r.tetos.length) l.push('', 'Tetos do mês:', ...r.tetos.map(t => `- ${t.cat}: ${brl(t.gasto)} de ${brl(t.teto)}${t.pct > 100 ? ' (estourou)' : ''}`));
  if (r.separar.length) l.push('', 'Separar do que entrou:', ...r.separar.map(([k, v]) => `- ${CONTAS_PF[k] || k}: ${brl(v)}`));
  return l.join('\n');
}
