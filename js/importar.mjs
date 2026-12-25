// Leitura de extratos. Cada leitor devolve { banco, conta, linhas, avisos }; linha.valor tem sinal.
import { parseValor, cents, norm, dataValida, classificar, TIPOS, CONTAS_PF } from './core.mjs';

const MES3 = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const br = s => { const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s); const d = m && `${m[3]}-${m[2]}-${m[1]}`; return d && dataValida(d) ? d : null; };
const limpaNome = s => s.replace(/\s+/g, ' ').replace(/^\d[\d. \/-]{6,}\s*/, '').trim();

export function decodificar(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\ufeff/, ''); }
  catch { return new TextDecoder('windows-1252').decode(bytes); }
}

export function lerCSV(texto, sep) {
  const linhas = []; let campo = '', linha = [], aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) { if (c === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else aspas = false; } else campo += c; }
    else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ''; }
    else if (c === '\n') { linha.push(campo.replace(/\r$/, '')); linhas.push(linha); linha = []; campo = ''; }
    else campo += c;
  }
  if (campo || linha.length) { linha.push(campo.replace(/\r$/, '')); linhas.push(linha); }
  return linhas;
}

/** "Transferência enviada pelo Pix - FULANO - CPF - banco" vira nome + tipo; CPF, agência e conta não são guardados. */
function descNubank(memo) {
  const p = memo.split(' - ').map(s => s.trim());
  const estorno = /^estorno$/i.test(p[0]);
  if (estorno) p.shift();
  const tipo = p[0], nome = p[1] ? limpaNome(p[1].replace(/^(EBW|MP|PAG|IFD)\s?\*\s?/i, '')) : tipo;
  return { desc: nome || tipo, tipoBanco: (estorno ? 'Estorno - ' : '') + (p[1] ? tipo : '') };
}

export function lerOFX(texto) {
  const tag = (b, t) => new RegExp(`<${t}>([^<\\r\\n]*)`, 'i').exec(b)?.[1].trim().replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') ?? '';
  const org = norm(tag(texto, 'ORG')), fid = tag(texto, 'BANKID').replace(/^0+/, '');
  const nubank = fid === '260' || org.includes('nu pagamentos');
  const cartao = /<CREDITCARDMSGSRSV1>/i.test(texto);
  const nome = nubank ? 'Nubank' : fid === '208' || org.includes('btg') ? 'BTG' : fid === '77' || org.includes('inter') ? 'Inter' : (tag(texto, 'ORG') || 'Outra').slice(0, 30);
  const blocos = texto.split(/<STMTTRN>/i).slice(1).map(b => b.split(/<\/STMTTRN>|<\/BANKTRANLIST>/i)[0]);
  const avisos = [], linhas = [];
  for (const b of blocos) {
    const d = tag(b, 'DTPOSTED'), data = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, valor = parseValor(tag(b, 'TRNAMT'));
    const memo = tag(b, 'MEMO') || tag(b, 'NAME');
    if (!dataValida(data) || valor === null || !memo) { avisos.push('Uma linha do OFX não pôde ser lida.'); continue; }
    // No cartão, valor positivo nunca é renda: é pagamento da fatura ou estorno. E o nome da loja fica inteiro ("Loja - Parcela 3/10").
    const nome1 = cartao ? { desc: limpaNome(memo) || memo, estorno: valor > 0, tipoBanco: valor > 0 && /pagamento/i.test(memo) ? 'Pagamento de fatura' : '' } : nubank ? descNubank(memo) : { desc: limpaNome(memo) || memo };
    if (valor) linhas.push({ data, valor, chave: tag(b, 'FITID'), ...nome1 });
  }
  return { banco: norm(nome), conta: cartao ? `Cartão ${nome}` : nome, linhas, avisos };
}

export function lerCSVBanco(texto) {
  const avisos = [], linhas = [];
  if (/^"?data"?,"?valor"?,"?identificador"?,/i.test(texto)) {
    for (const c of lerCSV(texto, ',').slice(1)) {
      if (c.length < 4) continue;
      const data = br(c[0]), valor = parseValor(c[1]);
      if (!data || valor === null) { avisos.push(`Linha não lida: ${c[0]}`); continue; }
      if (valor) linhas.push({ data, valor, chave: c[2], ...descNubank(c.slice(3).join(',')) });
    }
    return { banco: 'nubank', conta: 'Nubank', linhas, avisos };
  }
  if (/^"?date"?,"?title"?,"?amount"?/i.test(texto)) { // fatura do Nubank: compra positiva, estorno e pagamento negativos
    for (const c of lerCSV(texto, ',').slice(1)) {
      if (c.length < 3) continue;
      const valor = parseValor(c[2]);
      if (!dataValida(c[0]) || valor === null) { avisos.push(`Linha não lida: ${c[0]}`); continue; }
      const pag = /pagamento recebido/i.test(c[1]);
      if (valor) linhas.push({ data: c[0], valor: -valor, desc: limpaNome(c[1]) || c[1], tipoBanco: pag ? 'Pagamento de fatura' : '', estorno: valor < 0 });
    }
    return { banco: 'nubank-cartao', conta: 'Cartão Nubank', linhas, avisos };
  }
  if (/Data Lan[çc]amento;Hist[óo]rico;Descri[çc][ãa]o;Valor/i.test(texto)) {
    const todas = lerCSV(texto, ';');
    let saldoAcima = null;
    for (const c of todas.slice(todas.findIndex(l => /^Data Lan/i.test(l[0])) + 1)) {
      if (c.length < 4) continue;
      const data = br(c[0]), valor = parseValor(c[3]), saldo = parseValor(c[4]);
      if (!data || valor === null) { avisos.push(`Linha não lida: ${c[0]}`); continue; }
      if (saldoAcima !== null && saldo !== null && cents(saldoAcima.saldo - saldoAcima.valor) !== saldo) avisos.push(`O saldo não fecha perto de ${c[0]}.`);
      saldoAcima = saldo === null ? null : { saldo, valor };
      if (valor) linhas.push({ data, valor, tipoBanco: c[1].trim(), desc: limpaNome(c[2]) || c[1].trim() });
    }
    return { banco: 'inter', conta: 'Inter', linhas, avisos };
  }
  throw new Error('Não reconheci este CSV. Aceito extrato ou fatura do Nubank e extrato do Inter.');
}

// ── PDF do BTG: recebe as páginas como listas de { x, y, s } ──
const REAL = /^-?\s*R\$\s*[\d.]+,\d{2}$/;

export function lerPdfBTG(paginas) {
  const tudo = paginas.flat().map(i => i.s).join(' ');
  if (/Extrato de conta corrente/.test(tudo) && /BTG Pactual/.test(tudo)) return extratoBTG(paginas);
  if (/fatura do seu cart[ãa]o BTG/i.test(tudo)) return faturaBTG(paginas);
  throw new Error('Não reconheci este PDF. Aceito o extrato e a fatura do BTG.');
}

function extratoBTG(paginas) {
  const linhas = [], avisos = []; let saldo = null, acumulado = 0;
  for (const itens of paginas) {
    const ancoras = itens.filter(i => i.x < 100 && /^\d{2}\/\d{2}\/\d{4} \d{2}h\d{2}$/.test(i.s)).sort((a, b) => b.y - a.y);
    for (const a of ancoras) {
      const col = (x0, x1) => itens.filter(i => i.x >= x0 && i.x < x1 && Math.abs(i.y - a.y) <= 6).sort((p, q) => q.y - p.y).map(i => i.s).join(' ');
      const data = br(a.s), tipoBanco = col(172, 296), desc = col(296, 480);
      const txt = itens.find(i => i.x >= 480 && Math.abs(i.y - a.y) < 1.5 && REAL.test(i.s))?.s, valor = parseValor(txt);
      if (!data || txt === undefined || valor === null) { avisos.push(`Sem valor em ${a.s}.`); continue; }
      if (/^Saldo Di[áa]rio/.test(desc)) {
        // alguns centavos de rendimento entram direto no saldo, sem linha própria
        if (saldo !== null && Math.abs(cents(saldo + acumulado - valor)) > 0.05) avisos.push(`O saldo de ${a.s.slice(0, 10)} não fecha com os lançamentos lidos.`);
        saldo = valor; acumulado = 0; continue;
      }
      if (/n[ãa]o autorizada/i.test(tipoBanco)) continue;
      acumulado = cents(acumulado + valor);
      if (valor) linhas.push({ data, valor, tipoBanco, desc: limpaNome(desc) || tipoBanco, catBanco: col(105, 172), chave: a.s });
    }
  }
  if (!linhas.length) avisos.push('Nenhum lançamento encontrado no PDF.');
  return { banco: 'btg', conta: 'BTG', linhas, avisos };
}

function faturaBTG(paginas) {
  const tudo = paginas.flat().map(i => i.s).join(' ');
  const ano = Number(/fatura de \S+ de (\d{4})/i.exec(tudo)?.[1]);
  const per = /compras: (\d{2})\/(\d{2}) at[ée] (\d{2})\/(\d{2})/.exec(tudo);
  if (!ano || !per) throw new Error('Não achei o período desta fatura.');
  const fechaMes = Number(per[4]), venc = Number(/Vencimento: \d{2}\/(\d{2})/.exec(tudo)?.[1] || fechaMes);
  const anoFecha = fechaMes > venc ? ano - 1 : ano;
  const fecha = `${anoFecha}-${per[4]}-${per[3]}`, abre = `${Number(per[2]) > fechaMes ? anoFecha - 1 : anoFecha}-${per[2]}-${per[1]}`;
  const linhas = [], avisos = []; let impresso = 0;
  for (const itens of paginas) {
    for (const i of itens) { const m = /^Total do cart[ãa]o: (.+)$/.exec(i.s); if (m) impresso = cents(impresso + parseValor(m[1])); }
    const ancoras = itens.filter(i => /^\d{2} [A-Z][a-z]{2}$/.test(i.s) && MES3.includes(i.s.slice(3).toLowerCase()));
    for (const a of ancoras.sort((p, q) => (p.x > 300) - (q.x > 300) || q.y - p.y)) {
      const naLinha = (y, f) => itens.filter(i => i.x > a.x + 10 && i.x < a.x + 262 && Math.abs(i.y - y) < 1.5).sort((p, q) => p.x - q.x).find(f);
      const desc = naLinha(a.y, i => !/^-?\s*(R|US)\$/.test(i.s))?.s;
      let txt = naLinha(a.y, i => REAL.test(i.s))?.s;
      if (!txt) { // compra internacional: o valor em reais vem algumas linhas abaixo
        const conv = itens.filter(i => /^Convers[ãa]o para Real/.test(i.s) && Math.abs(i.x - a.x) < 120 && i.y < a.y && a.y - i.y < 40).sort((p, q) => q.y - p.y)[0];
        if (conv) txt = naLinha(conv.y, i => REAL.test(i.s))?.s;
      }
      const valor = parseValor(txt);
      if (!desc || !txt || valor === null) { avisos.push(`Compra de ${a.s} não lida.`); continue; }
      if (/^Pagamento de fatura/i.test(desc)) continue; // já está no extrato da conta
      const mes = MES3.indexOf(a.s.slice(3).toLowerCase()) + 1;
      const compra = `${mes > fechaMes ? anoFecha - 1 : anoFecha}-${String(mes).padStart(2, '0')}-${a.s.slice(0, 2)}`;
      const antiga = compra < abre;
      linhas.push({ data: antiga ? fecha : compra, valor: -valor, desc, estorno: valor < 0, chave: `${fecha}|${compra}`, obs: antiga ? `Compra de ${compra.slice(8)}/${compra.slice(5, 7)}, na fatura de ${fecha.slice(5, 7)}/${fecha.slice(0, 4)}` : '' });
    }
  }
  const lido = cents(linhas.reduce((s, l) => s - l.valor, 0));
  if (!impresso || lido !== impresso) avisos.push(`A soma lida (${lido}) não bate com o total impresso (${impresso}).`);
  return { banco: 'btg-cartao', conta: 'Cartão BTG', linhas, avisos };
}

// ── Id estável: mesmo conteúdo, mesmo id ──
export async function comIds(banco, linhas, prefixo = 'imp_') {
  const vistos = {};
  return Promise.all(linhas.map(async l => {
    const base = [banco, l.data, l.chave || '', l.valor.toFixed(2), norm(l.desc)].join('|');
    const n = vistos[base] = (vistos[base] || 0) + 1;
    const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${base}|${n}`));
    return { ...l, id: prefixo + [...new Uint8Array(h)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('') };
  }));
}

export async function prepararExtrato(lido, cfg) {
  const linhas = await comIds(lido.banco, lido.linhas, lido.prefixo);
  return linhas.map(l => ({ id: l.id, bruto: l.valor, ...classificar({ ...l, conta: l.conta || lido.conta }, cfg) }));
}

/** Arquivo gerado por `financas.py --exportar` (Pluggy). Devolve null se o JSON for outra coisa. */
export function lerAgente(texto) {
  const j = JSON.parse(texto);
  if (!Array.isArray(j?.linhas)) return null;
  const boas = j.linhas.filter(l => l && dataValida(l.data) && parseValor(l.valor) && l.desc);
  return {
    banco: 'pluggy', conta: 'Outra', prefixo: 'agt_', avisos: boas.length < j.linhas.length ? [`${j.linhas.length - boas.length} linhas inválidas ignoradas.`] : [],
    linhas: boas.map(l => ({ data: l.data, valor: parseValor(l.valor), desc: limpaNome(String(l.desc)) || String(l.desc), conta: String(l.conta || 'Outra').slice(0, 60), chave: String(l.chave || ''), tipoBanco: String(l.tipoBanco || '') })),
  };
}

/** Valida um backup JSON antes de gravar. Descarta o que não tem o formato esperado. */
export function lerBackup(texto) {
  const j = JSON.parse(texto);
  if (!j || typeof j !== 'object') throw new Error('Este JSON não é um backup do Profit First.');
  const str = (v, n = 200) => String(v ?? '').slice(0, n), num = v => (Number.isFinite(cents(v)) ? cents(v) : 0);
  const id = x => (typeof x.id === 'string' && /^[\w-]{1,100}$/.test(x.id) && !/^__/.test(x.id) ? { id: x.id } : {});
  const dia = v => (dataValida(v) ? v : '');
  const lista = k => (Array.isArray(j[k]) ? j[k].filter(x => x && typeof x === 'object') : []);
  const r = {
    transactions: lista('transactions').filter(t => TIPOS.includes(t.tipo) && dataValida(t.data) && num(t.valor)).map(t => ({
      ...id(t), tipo: t.tipo, desc: str(t.desc), cat: str(t.cat || 'Outros', 60), conta: str(t.conta || 'Outra', 60), data: t.data, valor: num(t.valor), obs: str(t.obs),
      ...(typeof t.recorrente === 'string' && /^[\w-]{1,100}@\d{4}-\d{2}$/.test(t.recorrente) ? { recorrente: t.recorrente } : {}), ...(t.via === 'whatsapp' ? { via: 'whatsapp' } : {}), ...(t.debtId ? { debtId: str(t.debtId, 100) } : {}), ...(t.amort !== undefined ? { amort: num(t.amort) } : {}), ...(t.parcelasPagas ? { parcelasPagas: Math.max(0, Math.trunc(num(t.parcelasPagas))) } : {}) })),
    recorrentes: lista('recorrentes').filter(x => ['Receita', 'Despesa'].includes(x.tipo) && dataValida(x.inicio) && num(x.valor) > 0).map(x => ({
      ...id(x), tipo: x.tipo, valor: num(x.valor), desc: str(x.desc), cat: str(x.cat || 'Outros', 60), conta: str(x.conta || 'Outra', 60), inicio: x.inicio, fim: dia(x.fim) })),
    goals: lista('goals').map(g => ({ ...id(g), name: str(g.name), target: num(g.target), current: num(g.current), date: dia(g.date), cat: str(g.cat, 60) })),
    projects: lista('projects').map(p => ({ ...id(p), name: str(p.name), desc: str(p.desc), orcamento: num(p.orcamento), status: str(p.status, 40), inicio: dia(p.inicio), fim: dia(p.fim), investido: num(p.investido), receitas: num(p.receitas), progresso: Math.min(100, Math.max(0, num(p.progresso))) })),
    investments: lista('investments').map(i => ({ ...id(i), nome: str(i.nome), classe: str(i.classe, 60), investido: num(i.investido), atual: num(i.atual), div: num(i.div), data: dia(i.data) })),
    debts: lista('debts').map(d => ({ ...id(d), nome: str(d.nome), tipo: str(d.tipo, 60), saldo: num(d.saldo), parcela: num(d.parcela), taxa: Number(d.taxa) || 0, parcelas: Math.trunc(num(d.parcelas)), parcelasOriginais: Math.trunc(num(d.parcelasOriginais || d.parcelas)) })),
  };
  const mapa = (o, f) => Object.fromEntries(Object.entries(o && typeof o === 'object' && !Array.isArray(o) ? o : {}).filter(([k, v]) => k.trim() && k.length <= 120 && !/^__/.test(k) && f(v)).slice(0, 2000));
  r.config = {
    tetos: mapa(j.tetos, v => Number.isFinite(Number(v)) && Number(v) > 0), regras: mapa(j.regras, v => typeof v === 'string' && v.length <= 60),
    meusNomes: (Array.isArray(j.meusNomes) ? j.meusNomes : []).map(n => str(n, 80)).filter(Boolean),
  };
  const pcts = j.profitPcts;
  if (pcts && Object.keys(CONTAS_PF).every(k => Number(pcts[k]) >= 0 && Number(pcts[k]) <= 100)) r.config.profitPcts = Object.fromEntries(Object.keys(CONTAS_PF).map(k => [k, Number(pcts[k])]));
  if (!Object.values(r).some(v => Array.isArray(v) && v.length) && !Object.values(r.config).some(v => Object.keys(v).length)) throw new Error('Não achei dados do Profit First neste arquivo.');
  return r;
}
