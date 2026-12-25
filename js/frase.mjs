// Entende frases curtas: "mercado 45,90 ontem", "recebi 3000 de salário", "quanto gastei com uber".
// Puro (sem DOM, sem rede): serve ao lançamento rápido do site e ao agente do WhatsApp.
import * as c from './core.mjs';

const sa = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const p2 = x => String(x).padStart(2, '0');
const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const VERBO = /^(gastei|gastos?|paguei|pago|comprei|recebi|ganhei|entrou|caiu|investi|apliquei|aportei|lancar?|anotar?|registrar?|foi|foram|deu|custou|saiu)$/;
const SOLTA = /^(no|na|nos|nas|em|de|do|da|dos|das|com|pra|pro|para|por|a|o|as|os|um|uma|e|eu)$/;
const MOEDA = /^(reais|real|contos?|pilas?)$/;
const NUMERO = /^([+-])?(r\$)?(\d[\d.]*(?:,\d{1,2})?)(k)?$/;
const RECEITA = /\b(recebi|ganhei|entrou|caiu|salario|freelance|freela|reembolso|vendi|venda|me pagaram|pix recebido)\b/;
const INVESTE = /\b(investi|apliquei|aportei|aporte)\b/;
// Pagar a fatura move dinheiro, não é gasto novo: as compras entram pela fatura. "Fatura da luz" não casa.
const FATURA = /\b(pagamento d[ae] fatura|fatura (d[oe] )?(cartao|nubank|btg|inter))\b/;
const CONTAS_FRASE = c.CONTAS.filter(x => !['Investimentos', 'Reserva', 'Outra'].includes(x)).sort((a, b) => b.length - a.length).map(x => [x, sa(x).split(' ')]);
// Primeira palavra de cada categoria vale como escolha: "presente 120 família", "lazer cinema 50".
const APELIDO = { ...Object.fromEntries([...c.CATS_DESPESA, ...c.CATS_RECEITA].filter(k => !k.startsWith('Outr')).map(k => [c.norm(k).split(' ')[0], k])), freela: 'Freelance' };
// Palavras do dia a dia que os extratos não usam. Só valem quando nada mais definiu a categoria.
const PALAVRAS = [
  ['Dívidas e parcelas', /\b(parcela|prestacao|fatura atrasada)\b/],
  ['Alimentação', /\b(almoco|almocei|jantar|janta|jantei|comida|marmita|lanche|feira|acougue|sacolao|mercadinho|quitanda|pao|cerveja|agua mineral)\b/],
  ['Transporte', /\b(gasolina|etanol|alcool|diesel|onibus|passagem|taxi|pedagio|oficina|mecanico|lavagem do carro)\b|^99\b|\b(um|de|no|pelo|pela) 99\b/], // 99: o app de corrida
  ['Contas da casa', /\b(luz|agua|gas|energia|celular|telefone|wifi)\b/],
  ['Saúde', /\b(remedios?|medic[oa]|consulta|exames?|dentista|psicolog\w*|terapia|plano de saude|otica|oculos)\b/],
  ['Lazer', /\b(show|festa|viagem|passeio|balada|jogo|churrasco)\b/],
  ['Compras', /\b(roupas?|tenis|sapatos?|presentes?|moveis|eletrodomestico\w*)\b/],
  ['Educação', /\b(livros?|mensalidade|material escolar|aulas?)\b/],
  ['Família', /\b(filh[oa]s?|mae|pai|esposa|marido|mesada)\b/],
  ['Moradia', /\b(reforma|conserto da casa|mudanca)\b/],
  ['Impostos', /\b(impostos?|multa)\b/],
];

/** Dia sem mês ou sem ano: a ocorrência mais recente que existe e não está no futuro ("dia 31" dito em 24/12 é 31/10; "29/02" é o do último ano bissexto). */
function montarData(d, m, a, hoje) {
  if (a) { const data = `${a}-${p2(m)}-${p2(d)}`; return c.dataValida(data) ? data : null; }
  for (let i = 0; i < 9; i++) { // 9 voltas: com dia e mês, anos para trás (alcança o 29/02); só com o dia, meses para trás
    const data = `${m ? `${hoje.slice(0, 4) - i}-${p2(m)}` : c.addMeses(hoje.slice(0, 7), -i)}-${p2(d)}`;
    if (data <= hoje && c.dataValida(data)) return data;
  }
  return null;
}
function tirarData(tk, hoje) {
  for (let i = 0; i < tk.length; i++) {
    const t = tk[i].n, n1 = tk[i + 1]?.n, n2 = tk[i + 2]?.n, n3 = tk[i + 3]?.n, dia = s => /^\d{1,2}$/.test(s || '');
    let data, n = 1, m;
    // Depois do mês por extenso pode vir o ano: "3 de novembro de 2025".
    const comMes = (d, mi) => { const a = mi >= 0 && tk[i + n]?.n === 'de' && /^20\d\d$/.test(tk[i + n + 1]?.n || '') ? tk[i + n + 1].n : null; if (a) n += 2; return montarData(d, mi >= 0 && mi + 1, a, hoje); };
    if (t === 'antes' && n1 === 'de' && n2 === 'ontem') { data = c.addDias(hoje, -2); n = 3; }
    else if (t === 'hoje' || t === 'ontem' || t === 'anteontem') data = c.addDias(hoje, -['hoje', 'ontem', 'anteontem'].indexOf(t));
    // "parcela 3/10" é a terceira de dez, não o dia 3 de outubro. Com ano, ou com o primeiro número maior que o segundo ("parcela 22/12"), é data.
    else if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|20\d{2}))?$/.exec(t)) && (m[3] || +m[1] > +m[2] || !/^(parcelas?|prestacao)$/.test(tk[i - 1]?.n))) data = montarData(m[1], m[2], m[3] && (m[3].length === 2 ? `20${m[3]}` : m[3]), hoje);
    else if (t === 'dia' && dia(n1)) { const mi = n2 === 'de' ? MESES.indexOf(n3) : -1; n = mi >= 0 ? 4 : 2; data = comMes(n1, mi); }
    else if (dia(t) && n1 === 'de' && MESES.includes(n2)) { n = 3; data = comMes(t, MESES.indexOf(n2)); }
    if (data) { for (let j = i; j < i + n; j++) tk[j].usado = true; return data; }
  }
  return null;
}
/** Números que podem ser o valor. `marca`: veio com R$, vírgula, "reais" ou "mil". */
function valores(tk) {
  const r = [];
  for (let i = 0; i < tk.length; i++) {
    // "mil" sozinho vale 1000 só com sinal claro de valor depois ("mil e 500", "mil reais"): em "mil folhas 30" é nome.
    const mil = !tk[i].usado && tk[i].n === 'mil' && (MOEDA.test(tk[i + 1]?.n || '') || (tk[i + 1]?.n === 'e' && /^\d{1,3}$/.test(tk[i + 2]?.n || '')));
    const m = mil ? NUMERO.exec('1') : !tk[i].usado && NUMERO.exec(tk[i].n);
    let v = m ? c.parseValor(m[3]) : null, fim = mil ? i - 1 : i;
    if (v === null) continue;
    const antes = tk[i - 1] && !tk[i - 1].usado && tk[i - 1].n === 'r$', prox = d => tk[fim + d]?.n || '';
    let marca = !!m[2] || antes || m[3].includes(',');
    if (m[4]) { v *= 1000; marca = true; }
    if (prox(1) === 'mil') { v *= 1000; fim++; marca = true; if (prox(1) === 'e' && /^\d{1,3}$/.test(prox(2))) { v += Number(prox(2)); fim += 2; } }
    const moeda = MOEDA.test(prox(1));
    if (moeda) { fim++; marca = true; }
    else if (prox(1).startsWith('centavo') && Number.isInteger(v) && v < 100) { v /= 100; fim++; marca = true; } // "bala 50 centavos"
    // Centavos falados: "45 reais e 90", "45 com 90", "45 e 90 centavos" e, como o ditado escreve, "45 e 90". Um dígito só, sem "centavos", é outra coisa: "50 com 2 amigos".
    // Valor que já veio com vírgula tem os centavos dele: em "50,00 com 20 amigos" o 20 não entra.
    const cent = prox(3).startsWith('centavo');
    if (/^(e|com)$/.test(prox(1)) && /^\d{1,2}$/.test(prox(2)) && Number.isInteger(v) && !m[3].includes(',') && (cent || prox(2).length === 2)) { v += Number(prox(2)) / 100; fim += cent ? 3 : 2; marca = true; }
    r.push({ i: antes ? i - 1 : i, fim, v: c.cents(v), marca, mais: m[1] === '+', k: !!m[4] });
    i = fim;
  }
  return r;
}
const MEDIDA = /^(mg|g|gramas?|kg|quilos?|kilos?|ml|l|litros?|megas?|[gmt]b|km|m|metros?|cm|mm|kwh)$/;
/**
 * Escolhe o preço entre os números da frase. Antes tira os que são medida ou nome, desde que sobre outro número:
 * "internet 500 mega 100", "tv 4k 2500" (o "k" só é nome quando o número seguinte fecha a frase) e o 99 do app de corrida ("99 23", "gastei 23 no 99").
 * Depois vale o que veio com sinal de dinheiro (R$, vírgula, "reais", "mil", "k") e, sem sinal, o maior.
 */
function preco(cand, tk) {
  const depois = x => tk.slice(x.fim + 1).filter(t => !t.usado), fecha = x => depois(x).every(t => SOLTA.test(t.n));
  const solto = x => { const p = depois(x)[0]?.n; return !p || SOLTA.test(p) || NUMERO.test(p); }; // depois dele não vem a coisa contada: em "99 2 pizzas" o 2 conta pizzas
  const nome = (x, j) => MEDIDA.test(tk[x.fim + 1]?.n || '')
    || (x.k && cand[j + 1]?.i === x.fim + 1 && fecha(cand[j + 1]))
    || (tk[x.i].n === '99' && !x.marca && (!x.i || /^(no|na|de|do|um|pelo|pela)$/.test(tk[x.i - 1].n) || /^(pop|app|taxi|moto)$/.test(tk[x.i + 1]?.n || '')) && cand.some(y => y !== x && solto(y)));
  const livres = cand.filter((x, j) => !nome(x, j)), l = livres.length ? livres : cand;
  return l.find(x => x.marca) || l.reduce((a, b) => (b.v > a.v ? b : a));
}
function tirarConta(tk) {
  for (const [conta, ps] of CONTAS_FRASE) for (let i = 0; i + ps.length <= tk.length; i++) {
    if (ps.every((w, j) => !tk[i + j].usado && tk[i + j].n === w)) { ps.forEach((_, j) => { tk[i + j].usado = tk[i + j].conta = true; }); return conta; }
  }
  return null;
}

const mesInteiro = (mes, rotulo) => ({ ini: `${mes}-01`, fim: c.addDias(`${c.addMeses(mes, 1)}-01`, -1), rotulo });
const nomeMes = mes => new Date(`${mes}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
function periodo(n, hoje) {
  const mes = hoje.slice(0, 7), ano = /\b(20\d\d)\b/.exec(n)?.[1], mi = MESES.findIndex(m => new RegExp(`\\b${m}\\b`).test(n));
  if (/\bantes de ontem\b|\banteontem\b/.test(n)) return { ini: c.addDias(hoje, -2), fim: c.addDias(hoje, -2), rotulo: 'anteontem' };
  if (/\bontem\b/.test(n)) return { ini: c.addDias(hoje, -1), fim: c.addDias(hoje, -1), rotulo: 'ontem' };
  if (/\bhoje\b/.test(n)) return { ini: hoje, fim: hoje, rotulo: 'hoje' };
  if (/\bsemana passada\b/.test(n)) { const ini = c.addDias(c.inicioSemana(hoje), -7); return { ini, fim: c.addDias(ini, 6), rotulo: 'na semana passada' }; }
  if (/\bsemana\b/.test(n)) return { ini: c.inicioSemana(hoje), fim: hoje, rotulo: 'nesta semana' };
  if (/\bmes passado\b/.test(n)) return mesInteiro(c.addMeses(mes, -1), `em ${nomeMes(c.addMeses(mes, -1))}`);
  if (mi >= 0) { const m = `${ano || hoje.slice(0, 4) - (mi + 1 > Number(mes.slice(5)) ? 1 : 0)}-${p2(mi + 1)}`; return mesInteiro(m, `em ${nomeMes(m)}`); }
  if (ano || /\bano\b/.test(n)) { const a = ano || hoje.slice(0, 4); return { ini: `${a}-01-01`, fim: `${a}-12-31`, rotulo: `em ${a}` }; }
  return mesInteiro(mes, `em ${nomeMes(mes)}`);
}
const PERGUNTAS = [
  ['ultimos', /^ultim[oa]s?\b/],
  ['tetos', /^(tetos?|limites?)\b|\bquanto (eu )?(ainda )?(posso|da pra|da para) gastar\b/],
  ['falta', /^(falta lancar|o que falta|recorrentes?|contas? (do|deste|desse) mes|pendentes?)\b/],
  ['semana', /^(resumo da semana|semana)\b/],
  ['dividas', /^(dividas?|quanto (eu )?devo)\b/],
  ['patrimonio', /^(patrimonio|investimentos?|reserva|metas?)\b/],
  ['separar', /^(separar|quanto separar|divisao|profit first)\b/],
  ['recebi', /\bquanto (eu )?(recebi|ganhei|entrou)\b|^(receitas?|entradas?)\b/],
  ['gasto', /\bquanto (eu )?(gastei|gasto|saiu|foi)\b|^(gastos?|despesas?|gastei quanto)\b/],
  ['resumo', /^(saldo|resumo|como (estou|to|ta|esta|estao)|situacao|balanco|quanto sobrou|sobrou)\b/],
];
const FORA_DO_TERMO = new RegExp(`\\b(quanto|eu|ainda|posso|gastar|gastei|gasto|gastos?|despesas?|saiu|foi|recebi|ganhei|entrou|receitas?|entradas?|tetos?|limites?|hoje|ontem|anteontem|antes|semana|passada|passado|mes|ano|esse|essa|este|esta|nesse|nessa|neste|nesta|ate|agora|20\\d\\d|${MESES.join('|')})\\b`, 'g');
function pergunta(n, hoje) {
  const tipo = PERGUNTAS.find(([, r]) => r.test(n))?.[0];
  if (!tipo) return null;
  const termo = n.replace(FORA_DO_TERMO, ' ').split(' ').filter(Boolean);
  while (termo.length && SOLTA.test(termo[0])) termo.shift();
  while (termo.length && SOLTA.test(termo.at(-1))) termo.pop();
  return { tipo, per: periodo(n, hoje), termo: ['gasto', 'recebi', 'tetos'].includes(tipo) ? termo.join(' ') : '', n: Math.min(15, Number(/\b(\d{1,2})\b/.exec(n)?.[1]) || 5) };
}

/**
 * Lê uma frase. Devolve { o: 'lancar', t } | { o: 'consulta', q } | { o: 'apagar' } | { o: 'ajuda' } | { o: 'nada', motivo }.
 * `hoje` é o dia em que a frase foi dita: "ontem" conta a partir dele.
 */
export function lerFrase(texto, { hoje = c.isoLocal(), regras = {}, meusNomes = [] } = {}) {
  const bruto = String(texto ?? '').trim(), n = c.norm(bruto);
  if (!n || bruto.length > 200 || bruto.includes('\n')) return { o: 'nada', motivo: 'vazio' };
  if (/^(ajuda|help|menu|comandos|oi|ola)$/.test(n)) return { o: 'ajuda' };
  if (/^(apagar?|desfazer|desfaz|cancelar?)( (o|a))?( ultim[oa])?( lancamento)?$/.test(n)) return { o: 'apagar' };

  const tk = bruto.split(/\s+/).map(s => s.replace(/[.,;:!?]+$/, '')).filter(Boolean).map(s => ({ s, n: sa(s), usado: false }));
  const q = pergunta(n, hoje), eh = /^(quanto|qual|quais|como|cade|mostra|lista|ver)\b/.test(n) || bruto.endsWith('?');
  // Ano não é valor: "resumo de 2025" é consulta e "iptu 2026 350" custa 350. Só ano perto de hoje, e nunca o único número de um lançamento ("aluguel 2026").
  const data = tirarData(tk, hoje), todos = valores(tk), dist = x => tk[x.i].n - hoje.slice(0, 4);
  const semAno = todos.filter(x => x.marca || !/^20\d\d$/.test(tk[x.i].n) || dist(x) < -10 || dist(x) > 1), cand = q || semAno.length ? semAno : todos;
  if (q && (eh || !cand.length || q.tipo === 'ultimos')) return { o: 'consulta', q };
  if (eh) return { o: 'nada', motivo: 'pergunta' };
  if (!cand.length) return { o: 'nada', motivo: 'valor' };

  const conta = tirarConta(tk), v = preco(cand, tk); // a conta sai antes: o nome dela não conta como palavra depois do número
  if (!(v.v > 0 && v.v < 1e6)) return { o: 'nada', motivo: 'valor' };
  for (let i = v.i; i <= v.fim; i++) tk[i].usado = true;
  const resto = tk.filter(x => !x.usado || x.conta).map(x => x.n).join(' '); // com as palavras da conta: "fatura do nubank" é pagamento de fatura
  // "paguei o salário da babá" é gasto: o verbo vence a palavra de receita.
  const gasto = !v.mais && /\b(gastei|paguei|comprei)\b/.test(resto);
  const ps = tk.filter(x => !x.usado), fora = x => VERBO.test(x.n) || SOLTA.test(x.n);
  const apara = () => { while (ps.length && fora(ps[0])) ps.shift(); while (ps.length && fora(ps.at(-1))) ps.pop(); };
  apara();
  let escolhida = null;
  for (const i of [ps.length - 1, 0]) if (!escolhida && ps[i] && Object.hasOwn(APELIDO, ps[i].n) && !(gasto && c.CATS_RECEITA.includes(APELIDO[ps[i].n]))) { escolhida = APELIDO[ps[i].n]; if (ps.length > 1) { ps.splice(i, 1); apara(); } }
  if (!ps.length) return { o: 'nada', motivo: 'descricao' };
  const desc = ps.map(x => x.s).join(' ').replace(/^./, x => x.toUpperCase()).slice(0, 120);

  const entrada = v.mais || (!gasto && RECEITA.test(resto)) || c.CATS_RECEITA.includes(escolhida);
  const t = c.classificar({ desc, valor: entrada ? v.v : -v.v, conta: conta || 'Nubank', data: data || hoje }, { regras, meusNomes });
  const aprendida = Object.hasOwn(regras, c.chaveRegra(desc));
  if (INVESTE.test(resto)) Object.assign(t, { tipo: 'Investimento', cat: 'Outros' });
  else if (FATURA.test(resto)) Object.assign(t, { tipo: 'Transferência', cat: 'Outros' });
  // A categoria dita na frase vence a regra aprendida; o palpite pelas palavras, não.
  else if (t.tipo === 'Receita' && c.CATS_RECEITA.includes(escolhida)) t.cat = escolhida;
  else if (t.tipo === 'Despesa') {
    if (c.CATS_DESPESA.includes(escolhida)) t.cat = escolhida;
    else if (!aprendida && t.cat === 'Outros') t.cat = PALAVRAS.find(([, r]) => r.test(c.norm(desc)))?.[0] || 'Outros';
  }
  return { o: 'lancar', t };
}

const quando = (data, hoje) => data === hoje ? 'hoje' : data === c.addDias(hoje, -1) ? 'ontem' : c.dm(data);
const pc = v => `${Math.round(v)}%`;
const lista = l => l.map(x => `- ${x}`).join('\n');
const sinal = t => t.tipo === 'Receita' ? '+' : t.tipo === 'Despesa' ? '−' : '';
export const rotulo = t => `${t.desc} ${sinal(t)}${c.brl(t.valor)}`;

/** Texto que confirma um lançamento, com o teto da categoria quando existe. `S` já inclui o lançamento. */
export function confirmar(t, S, hoje = c.isoLocal()) {
  const l = [`✔ ${t.tipo} de ${c.brl(t.valor)} · ${t.desc} · ${['Despesa', 'Receita'].includes(t.tipo) ? `${t.cat} · ` : ''}${quando(t.data, hoje)}${t.conta !== 'Nubank' ? ` · ${t.conta}` : ''}`];
  const teto = t.tipo === 'Despesa' && c.usoTetos(S.transactions, S.tetos || {}, t.data.slice(0, 7)).find(x => x[0] === t.cat);
  if (teto) l.push(`${teto[1] > teto[2] ? '⚠ Passou do teto. ' : teto[1] >= teto[2] * .8 ? '⚠ Perto do teto. ' : ''}${t.cat} no mês: ${c.brl(teto[1])} de ${c.brl(teto[2])} (${pc(teto[1] / teto[2] * 100)})`);
  if (t.tipo === 'Despesa' && t.cat === 'Outros') l.push('Ficou sem categoria. Ajuste no app e eu aprendo.');
  return l.join('\n');
}

export const AJUDA = `Para lançar, mande:
- mercado 45,90
- gastei 23 de uber ontem
- recebi 3000 de salário
- almoço 35 dia 20 no cartão nubank
- presente 120 família (termine com a categoria para escolher)

Para consultar, mande:
- resumo
- quanto gastei com mercado
- quanto gastei em novembro
- tetos
- falta lançar
- últimos 5
- semana
- dívidas
- quanto separar

Errou? Mande: apagar
Também entendo áudio.`;

/** Responde uma consulta com os dados de `S` (mesmo formato do app). */
export function responder(q, S, hoje = c.isoLocal()) {
  const txs = S.transactions || [], { per, termo } = q, mes = hoje.slice(0, 7), doPer = txs.filter(t => t.data >= per.ini && t.data <= per.fim);
  const cats = l => c.porCategoria(l).filter(([, v]) => v > 0), tetos = m => c.usoTetos(txs, S.tetos || {}, m);
  const linhaTeto = ([k, g, t]) => `${k}: ${c.brl(g)} de ${c.brl(t)} (${pc(g / t * 100)})${g > t ? ' ⚠ passou' : g >= t * .8 ? ' ⚠ perto' : ''}`;
  const cat = termo && [...c.CATS_DESPESA, ...c.CATS_RECEITA].find(k => c.norm(k) === termo || c.norm(k).split(' ')[0] === termo);
  const filtra = l => !termo ? l : cat ? l.filter(t => t.cat === cat) : l.filter(t => c.norm(t.desc).includes(termo));
  switch (q.tipo) {
    case 'resumo': {
      const entrou = c.receitas(doPer), saiu = c.despesas(doPer), saldo = c.cents(entrou - saiu), mesDoPer = per.ini.slice(0, 7), ehMes = per.ini.endsWith('-01') && per.fim.slice(0, 7) === mesDoPer;
      const aperto = ehMes ? tetos(mesDoPer).filter(([, g, t]) => g >= t * .8) : [], falta = ehMes && mesDoPer === mes ? c.recorrentesDoMes(S.recorrentes || [], txs, mes).filter(x => !x.feito) : [];
      return [`*${per.rotulo.replace(/^(em|na|nesta) /, '').replace(/^./, x => x.toUpperCase())}*`, `Entrou ${c.brl(entrou)} · Saiu ${c.brl(saiu)}`, `${saldo < 0 ? 'Faltou' : 'Sobrou'} ${c.brl(Math.abs(saldo))}`,
        cats(doPer).length && `\nPara onde foi:\n${lista(cats(doPer).slice(0, 5).map(([k, v]) => `${k}: ${c.brl(v)}`))}`,
        aperto.length && `\nTetos em atenção:\n${lista(aperto.map(linhaTeto))}`,
        falta.length && `\nFalta lançar:\n${lista(falta.map(x => `${x.r.desc}: ${c.brl(x.r.valor)} (dia ${c.dm(x.data)})`))}`].filter(Boolean).join('\n');
    }
    case 'gasto': case 'recebi': {
      const tipo = q.tipo === 'gasto' ? 'Despesa' : 'Receita', l = filtra(doPer.filter(t => t.tipo === tipo)), total = c.soma(l);
      const teto = cat && q.tipo === 'gasto' && per.ini.slice(0, 7) === mes && tetos(mes).find(x => x[0] === cat);
      if (!l.length) return `Nada ${q.tipo === 'gasto' ? 'gasto' : 'recebido'}${termo ? ` com “${cat || termo}”` : ''} ${per.rotulo}.`;
      return [`${q.tipo === 'gasto' ? 'Gasto' : 'Recebido'}${termo ? ` com ${cat || `“${termo}”`}` : ''} ${per.rotulo}: *${c.brl(total)}* em ${l.length} ${l.length === 1 ? 'lançamento' : 'lançamentos'}.`,
        !termo && q.tipo === 'gasto' && cats(l).length > 1 && lista(cats(l).slice(0, 5).map(([k, v]) => `${k}: ${c.brl(v)}`)),
        termo && l.length > 1 && lista([...l].sort((a, b) => b.valor - a.valor).slice(0, 3).map(t => `${c.dm(t.data)} ${t.desc}: ${c.brl(t.valor)}`)),
        teto && `Teto: ${linhaTeto(teto)}`].filter(Boolean).join('\n');
    }
    case 'tetos': {
      const l = tetos(mes), um = cat && l.find(x => x[0] === cat);
      if (um) return `${linhaTeto(um)}\n${um[1] > um[2] ? `Passou ${c.brl(um[1] - um[2])}.` : `Ainda pode gastar ${c.brl(um[2] - um[1])} neste mês.`}`;
      return l.length ? `*Tetos de ${nomeMes(mes)}*\n${lista(l.map(linhaTeto))}` : 'Nenhum teto definido. Defina no app, em Tetos.';
    }
    case 'falta': {
      const l = c.recorrentesDoMes(S.recorrentes || [], txs, mes).filter(x => !x.feito);
      return l.length ? `*Falta lançar em ${nomeMes(mes)}*\n${lista(l.map(x => `${x.r.desc}: ${x.r.tipo === 'Receita' ? '+' : '−'}${c.brl(x.r.valor)} (${x.data < hoje ? 'era' : 'previsto para'} ${c.dm(x.data)})`))}` : 'Nada pendente: os recorrentes deste mês já foram lançados.';
    }
    case 'ultimos': {
      const l = [...txs].sort((a, b) => (b.data || '').localeCompare(a.data || '') || (b._ts || 0) - (a._ts || 0)).slice(0, q.n);
      return l.length ? `*Últimos ${l.length}*\n${lista(l.map(t => `${c.dm(t.data)} ${rotulo(t)}`))}` : 'Nenhum lançamento ainda.';
    }
    case 'semana': return c.textoResumo(c.resumoSemanal({ txs, tetos: S.tetos || {}, pcts: S.profitPcts || c.PCTS_PADRAO, ini: /passada/.test(per.rotulo) ? per.ini : c.inicioSemana(hoje) }));
    case 'dividas': {
      const l = (S.debts || []).filter(d => d.saldo > 0);
      return l.length ? `*Dívidas*\nSaldo devedor ${c.brl(c.soma(l, d => d.saldo))} · parcelas ${c.brl(c.soma(l, d => d.parcela))} por mês\n${lista(l.map(d => `${d.nome}: ${c.brl(d.saldo)}${d.parcelas ? `, faltam ${d.parcelas} de ${c.brl(d.parcela)}` : ''}`))}` : 'Nenhuma dívida em aberto.';
    }
    case 'patrimonio': {
      const inv = c.soma(S.investments || [], i => i.atual), div = c.soma(S.debts || [], d => d.saldo), res = c.soma((S.goals || []).filter(g => g.cat === 'Reserva'), g => g.current);
      return `*Patrimônio*\nInvestimentos ${c.brl(inv)}\nReserva ${c.brl(res)}\nDívidas ${c.brl(div)}\nLíquido ${c.brl(inv + res - div)}${(S.goals || []).length ? `\n\nMetas:\n${lista(S.goals.map(g => `${g.name}: ${c.brl(g.current)} de ${c.brl(g.target)}`))}` : ''}`;
    }
    case 'separar': {
      const entrou = c.receitas(doPer);
      return entrou > 0 ? `*Separar do que entrou ${per.rotulo}* (${c.brl(entrou)})\n${lista(Object.entries(c.distribuir(entrou, S.profitPcts || c.PCTS_PADRAO)).filter(([, v]) => v > 0).map(([k, v]) => `${c.CONTAS_PF[k] || k}: ${c.brl(v)}`))}` : `Nenhuma receita ${per.rotulo}.`;
    }
    default: return AJUDA;
  }
}
