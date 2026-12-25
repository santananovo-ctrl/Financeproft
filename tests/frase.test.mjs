import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../js/core.mjs';
import { lerFrase, responder, confirmar, AJUDA } from '../js/frase.mjs';

const HOJE = '2026-12-24'; // quinta-feira
const ler = (s, cfg) => lerFrase(s, { hoje: HOJE, ...cfg });
const lanc = (s, cfg) => { const r = ler(s, cfg); assert.equal(r.o, 'lancar', `${s} → ${JSON.stringify(r)}`); return r.t; };

test('frase vira lançamento: valor, descrição, tipo e categoria', () => {
  for (const [s, tipo, valor, desc, cat] of [
    ['gastei 45,90 no mercado', 'Despesa', 45.9, 'Mercado', 'Alimentação'],
    ['mercado 45,90', 'Despesa', 45.9, 'Mercado', 'Alimentação'],
    ['45,90 mercado', 'Despesa', 45.9, 'Mercado', 'Alimentação'],
    ['Uber 23', 'Despesa', 23, 'Uber', 'Transporte'],
    ['paguei a conta de luz 120', 'Despesa', 120, 'Conta de luz', 'Contas da casa'],
    ['pão de queijo 12', 'Despesa', 12, 'Pão de queijo', 'Alimentação'],
    ['recebi 3000 de salário', 'Receita', 3000, 'Salário', 'Salário'],
    ['+1.200,00 freela site', 'Receita', 1200, 'Site', 'Freelance'],
    ['vendi o sofá 400', 'Receita', 400, 'Vendi o sofá', 'Outras entradas'],
    ['investi 500 no tesouro', 'Investimento', 500, 'Tesouro', 'Outros'],
    ['R$ 80 bar lazer', 'Despesa', 80, 'Bar', 'Lazer'],
    ['presente 120 família', 'Despesa', 120, 'Presente', 'Família'],
    ['lazer 50', 'Despesa', 50, 'Lazer', 'Lazer'],
    ['coisa estranha 10', 'Despesa', 10, 'Coisa estranha', 'Outros'],
    ['Gastei 45 reais e 90 centavos no mercado.', 'Despesa', 45.9, 'Mercado', 'Alimentação'],
    ['gastei 45 com 90 no mercado', 'Despesa', 45.9, 'Mercado', 'Alimentação'],
    ['aluguel 2 mil e 500', 'Despesa', 2500, 'Aluguel', 'Moradia'],
    ['notebook 3,5k', 'Despesa', 3500, 'Notebook', 'Outros'],
    ['2 pizzas 80', 'Despesa', 80, '2 pizzas', 'Alimentação'],
    ['uber 23 2 pessoas', 'Despesa', 23, 'Uber 2 pessoas', 'Transporte'],
  ]) assert.deepEqual((({ tipo, valor, desc, cat }) => [tipo, valor, desc, cat])(lanc(s)), [tipo, valor, desc, cat], s);
});
test('frases como o ditado e o Whisper escrevem o que foi falado', () => {
  for (const [s, tipo, valor, desc, conta, data] of [
    ['Gastei R$ 45,90 no mercado.', 'Despesa', 45.9, 'Mercado', 'Nubank', HOJE],
    ['Recebi R$ 3.000 de salário.', 'Receita', 3000, 'Salário', 'Nubank', HOJE],
    ['Uber 23 reais ontem.', 'Despesa', 23, 'Uber', 'Nubank', '2026-12-23'],
    ['Almoço 35 e 50', 'Despesa', 35.5, 'Almoço', 'Nubank', HOJE],
    ['Almoço 35 reais e 50', 'Despesa', 35.5, 'Almoço', 'Nubank', HOJE],
    ['Paguei 120 de luz dia 10.', 'Despesa', 120, 'Luz', 'Nubank', '2026-12-10'],
    ['Mercado 234 e 50 no Cartão Nubank.', 'Despesa', 234.5, 'Mercado', 'Cartão Nubank', HOJE],
    ['Gasolina 180 em dinheiro.', 'Despesa', 180, 'Gasolina', 'Dinheiro', HOJE],
    ['Farmácia 12,99.', 'Despesa', 12.99, 'Farmácia', 'Nubank', HOJE],
    ['café 5 e 2 pães', 'Despesa', 5, 'Café e 2 pães', 'Nubank', HOJE], // um dígito depois do "e" não é centavo
  ]) assert.deepEqual((({ tipo, valor, desc, conta, data }) => [tipo, valor, desc, conta, data])(lanc(s)), [tipo, valor, desc, conta, data], s);
  assert.deepEqual([ler('Resumo.').q.tipo, ler('Quanto gastei com o mercado esse mês?').q.termo, ler('Apagar.').o, ler('Ajuda.').o], ['resumo', 'mercado', 'apagar', 'ajuda']);
});
test('datas e contas ditas na frase', () => {
  for (const [s, data, conta, desc] of [
    ['almoço 35', HOJE, 'Nubank', 'Almoço'], ['almoço 35 ontem', '2026-12-23', 'Nubank', 'Almoço'], ['antes de ontem uber 20', '2026-12-22', 'Nubank', 'Uber'],
    ['farmácia 60 dia 20', '2026-12-20', 'Nubank', 'Farmácia'], ['farmácia 60 dia 28', '2026-11-28', 'Nubank', 'Farmácia'], ['farmácia 60 10/11', '2026-11-10', 'Nubank', 'Farmácia'],
    ['ifood 40 em 30/12', '2025-12-30', 'Nubank', 'Ifood'], ['ifood 40 05/01/27', '2027-01-05', 'Nubank', 'Ifood'], ['ifood 40 3 de novembro', '2026-11-03', 'Nubank', 'Ifood'],
    ['mercado 80 no cartão nubank', HOJE, 'Cartão Nubank', 'Mercado'], ['gasolina 150 em dinheiro ontem', '2026-12-23', 'Dinheiro', 'Gasolina'], ['internet 99 inter', HOJE, 'Inter', 'Internet'],
  ]) assert.deepEqual((({ data, conta, desc }) => [data, conta, desc])(lanc(s)), [data, conta, desc], s);
  assert.equal(lanc('mercado 80 dia 31/02').valor, 80); // data impossível é ignorada, não vira valor
  // O dia que o mês passado não tem recua até o mês que tem, e o número do dia nunca vira o valor.
  assert.deepEqual((({ valor, data, desc }) => [valor, data, desc])(lanc('café 5 dia 31')), [5, '2026-10-31', 'Café']);
  assert.equal(lanc('ifood 40 29/02').data, '2024-02-29');
  for (const s of ['café 5 3/13', 'café 5 3/0', 'café 5 32/01']) assert.deepEqual((({ valor, data }) => [valor, data])(lanc(s)), [5, HOJE], s); // mês ou dia que não existe não é data
  assert.deepEqual((({ valor, data }) => [valor, data])(lerFrase('café 5 dia 30', { hoje: '2026-03-05' }).t), [5, '2026-01-30']);
});
test('regra aprendida e nome próprio vêm antes do palpite', () => {
  assert.equal(lanc('mercado 50', { regras: { mercado: 'Família' } }).cat, 'Família');
  assert.equal(lanc('bar 50', { regras: { bar: 'Alimentação' } }).cat, 'Alimentação');
  assert.equal(lanc('bar 50 lazer', { regras: { bar: 'Alimentação' } }).cat, 'Lazer'); // a categoria dita na frase vence a regra aprendida
  assert.equal(lanc('pix do cliente 800 freela', { regras: { 'pix cliente': 'Outras entradas' } }).cat, 'Freelance');
  assert.equal(lanc('pix ana teste silva 300', { meusNomes: ['Ana Teste Silva'] }).tipo, 'Transferência');
});
test('o que não é lançamento não vira lançamento', () => {
  for (const s of ['', 'oi tudo bem', 'comprar pão amanhã', '45,90', 'gastei 45', 'reunião\n15h', 'mercado\n45,90', 'ligar 11900000001', 'x'.repeat(201) + ' 10', 'quanto custa 50 reais?'])
    assert.notEqual(ler(s).o, 'lancar', s);
  assert.equal(ler('apagar').o, 'apagar'); assert.equal(ler('Desfazer o último lançamento').o, 'apagar'); assert.equal(ler('ajuda').o, 'ajuda');
  assert.equal(ler('apagar a luz 10').o, 'lancar'); // só apaga com o comando sozinho
});
test('perguntas: tipo, período e termo', () => {
  const q = s => { const r = ler(s); assert.equal(r.o, 'consulta', `${s} → ${JSON.stringify(r)}`); return [r.q.tipo, r.q.per.ini, r.q.per.fim, r.q.termo]; };
  assert.deepEqual(q('resumo'), ['resumo', '2026-12-01', '2026-12-31', '']);
  assert.deepEqual(q('saldo do mês passado'), ['resumo', '2026-11-01', '2026-11-30', '']);
  assert.deepEqual(q('quanto gastei com mercado?'), ['gasto', '2026-12-01', '2026-12-31', 'mercado']);
  assert.deepEqual(q('Quanto gastei em novembro'), ['gasto', '2026-11-01', '2026-11-30', '']);
  assert.deepEqual(q('quanto gastei de uber em fevereiro de 2026'), ['gasto', '2026-02-01', '2026-02-28', 'uber']);
  assert.deepEqual(q('quanto gastei hoje'), ['gasto', HOJE, HOJE, '']);
  assert.deepEqual(q('gastos da semana'), ['gasto', '2026-12-21', HOJE, '']);
  assert.deepEqual(q('quanto gastei em 2026?'), ['gasto', '2026-01-01', '2026-12-31', '']);
  assert.deepEqual(q('quanto recebi esse mês'), ['recebi', '2026-12-01', '2026-12-31', '']);
  assert.deepEqual(q('quanto ainda posso gastar em lazer'), ['tetos', '2026-12-01', '2026-12-31', 'lazer']);
  assert.equal(ler('últimos 10').q.n, 10); assert.equal(ler('ultimos').q.n, 5); assert.equal(ler('últimos 99').q.n, 15);
  for (const [s, t] of [['tetos', 'tetos'], ['falta lançar', 'falta'], ['semana', 'semana'], ['dívidas', 'dividas'], ['patrimônio', 'patrimonio'], ['quanto separar', 'separar']]) assert.equal(ler(s).q.tipo, t, s);
});

const S = {
  transactions: [
    { id: '1', tipo: 'Receita', valor: 5000, desc: 'Salário', cat: 'Salário', conta: 'Nubank', data: '2026-12-05' },
    { id: '2', tipo: 'Despesa', valor: 300, desc: 'Supermercado Bom', cat: 'Alimentação', conta: 'Nubank', data: '2026-12-10' },
    { id: '3', tipo: 'Despesa', valor: 100, desc: 'Mercado', cat: 'Alimentação', conta: 'Nubank', data: '2026-12-24' },
    { id: '4', tipo: 'Despesa', valor: 50, desc: 'Uber', cat: 'Transporte', conta: 'Nubank', data: '2026-11-30' },
    { id: '5', tipo: 'Despesa', valor: 280, desc: 'Cinema', cat: 'Lazer', conta: 'Nubank', data: '2026-12-20' },
  ],
  tetos: { 'Alimentação': 1000, Lazer: 300 }, profitPcts: c.PCTS_PADRAO,
  recorrentes: [{ id: 'r', tipo: 'Despesa', valor: 99, desc: 'Academia', cat: 'Saúde', conta: 'Nubank', inicio: '2026-12-28' }],
  debts: [{ nome: 'Carro', saldo: 1000, parcela: 100, parcelas: 10 }], goals: [{ name: 'Reserva', cat: 'Reserva', current: 500, target: 1000 }], investments: [{ atual: 2000 }],
};
const resp = s => responder(ler(s).q, S, HOJE).replace(/\u00a0/g, ' ');
test('respostas usam os números reais', () => {
  assert.match(resp('resumo'), /^\*Dezembro de 2026\*\nEntrou R\$ 5\.000,00 · Saiu R\$ 680,00\nSobrou R\$ 4\.320,00/);
  assert.match(resp('resumo'), /Tetos em atenção:\n- Lazer: R\$ 280,00 de R\$ 300,00 \(93%\) ⚠ perto/);
  assert.match(resp('resumo'), /Falta lançar:\n- Academia: R\$ 99,00 \(dia 28\/12\)/);
  assert.match(resp('quanto gastei com mercado'), /Gasto com “mercado” em dezembro de 2026: \*R\$ 400,00\* em 2 lançamentos/);
  assert.match(resp('quanto gastei em alimentação'), /Gasto com Alimentação em dezembro de 2026: \*R\$ 400,00\*[^]*Teto: Alimentação: R\$ 400,00 de R\$ 1\.000,00 \(40%\)/);
  assert.match(resp('quanto gastei em novembro'), /em novembro de 2026: \*R\$ 50,00\* em 1 lançamento\./);
  assert.match(resp('quanto gastei com pizza'), /^Nada gasto com “pizza”/);
  assert.match(resp('quanto posso gastar em lazer'), /Ainda pode gastar R\$ 20,00 neste mês/);
  assert.match(resp('falta lançar'), /Academia: −R\$ 99,00 \(previsto para 28\/12\)/);
  assert.match(resp('últimos 2'), /^\*Últimos 2\*\n- 24\/12 Mercado −R\$ 100,00\n- 20\/12 Cinema −R\$ 280,00$/);
  assert.match(resp('dívidas'), /Saldo devedor R\$ 1\.000,00 · parcelas R\$ 100,00 por mês/);
  assert.match(resp('patrimônio'), /Líquido R\$ 1\.500,00/);
  assert.match(resp('quanto separar'), /\(R\$ 5\.000,00\)\n- Lucro: R\$ 250,00/);
  assert.match(resp('semana'), /^Resumo de 21\/12 a 27\/12/);
  assert.equal(responder(ler('tetos').q, { transactions: [] }, HOJE), 'Nenhum teto definido. Defina no app, em Tetos.');
});
test('confirmação mostra o teto e avisa quando falta categoria', () => {
  const t = lanc('cinema 30 lazer'), depois = { ...S, transactions: [...S.transactions, t] };
  assert.equal(confirmar(t, depois, HOJE).replace(/\u00a0/g, ' '), '✔ Despesa de R$ 30,00 · Cinema · Lazer · hoje\n⚠ Passou do teto. Lazer no mês: R$ 310,00 de R$ 300,00 (103%)');
  assert.match(confirmar(lanc('coisa 10 ontem em dinheiro'), S, HOJE), /ontem · Dinheiro\nFicou sem categoria/);
  assert.ok(AJUDA.includes('apagar'));
});
test('frases que enganavam: fatura com banco, gasto com palavra de receita, ano, parcela, mil e centavos', () => {
  for (const [s, tipo, valor, desc, data = HOJE] of [
    ['paguei a fatura do cartão nubank 1500', 'Transferência', 1500, 'Fatura'],
    ['fatura do btg 900', 'Transferência', 900, 'Fatura'],
    ['fatura da luz 180', 'Despesa', 180, 'Fatura da luz'],
    ['fatura de internet 100', 'Despesa', 100, 'Fatura de internet'],
    ['paguei o salário da babá 1500', 'Despesa', 1500, 'Salário da babá'],
    ['gastei 30 na venda', 'Despesa', 30, 'Venda'],
    ['iptu 2026 350', 'Despesa', 350, 'Iptu 2026'],
    ['aluguel 2026', 'Despesa', 2026, 'Aluguel'],
    ['despesa 2000 aluguel', 'Despesa', 2000, 'Despesa aluguel'],
    ['2 pneus 2000', 'Despesa', 2000, '2 pneus'],
    ['ifood 40 3 de novembro de 2025', 'Despesa', 40, 'Ifood', '2025-11-03'],
    ['parcela 3/10 do sofá 250', 'Despesa', 250, 'Parcela 3/10 do sofá'], ['parcela 12/12 do sofá 250', 'Despesa', 250, 'Parcela 12/12 do sofá'],
    ['parcela 15/12/2026 350', 'Despesa', 350, 'Parcela', '2026-12-15'], ['paguei parcela 22/12 199,90', 'Despesa', 199.9, 'Parcela', '2026-12-22'], // com ano, ou "22 de 12", é data mesmo depois de "parcela"
    ['farmácia 60 10/11', 'Despesa', 60, 'Farmácia', '2026-11-10'],
    ['uber 12 05/03/25', 'Despesa', 12, 'Uber', '2025-03-05'],
    ['mercado 45,90 01/01/2100', 'Despesa', 45.9, 'Mercado 01/01/2100'], // ano que o banco recusaria não vira data
    ['uber 12 05/05/0005', 'Despesa', 12, 'Uber 05/05/0005'],
    ['aluguel mil e 500', 'Despesa', 1500, 'Aluguel'],
    ['comprei mil folhas 30', 'Despesa', 30, 'Mil folhas'],
    ['bala 50 centavos', 'Despesa', 0.5, 'Bala'],
  ]) { const t = lanc(s); assert.deepEqual([t.tipo, t.valor, t.desc, t.data], [tipo, valor, desc, data], s); }
  for (const s of ['recebi 3000 de salário', 'freela pago 500', '+30 venda']) assert.equal(lanc(s).tipo, 'Receita', s);
  const ano = ler('resumo de 2025');
  assert.deepEqual([ano.o, ano.q?.per.ini, ano.q?.per.fim], ['consulta', '2025-01-01', '2025-12-31']);
  assert.equal(ler('gastos com uber em 2025').q?.termo, 'uber');
  assert.equal(ler('quanto gastei com contas da casa').q.termo, 'contas da casa');
  assert.equal(ler('quanto da pra gastar em lazer').q.termo, 'lazer');
});
test('número que é nome ou medida não vira o valor: o 99 do app de corrida, 4k, 500 mega, "com 2 amigos"', () => {
  for (const [s, valor, desc, cat] of [
    ['gastei 23 de 99 ontem', 23, '99', 'Transporte'], ['gastei 23 no 99', 23, '99', 'Transporte'], ['99 23', 23, '99', 'Transporte'], ['99 pop 23', 23, '99 pop', 'Transporte'], ['peguei um 99 23', 23, 'Peguei um 99', 'Transporte'],
    ['internet 500 mega 100', 100, 'Internet 500 mega', 'Contas da casa'], ['remédio 500 mg 35', 35, 'Remédio 500 mg', 'Saúde'], ['queijo 1,5 kg 60', 60, 'Queijo 1,5 kg', 'Outros'],
    ['netflix 4k 55,90', 55.9, 'Netflix 4k', 'Assinaturas'], ['tv 4k 2500', 2500, 'Tv 4k', 'Outros'], ['inscrição corrida 10k 120', 120, 'Inscrição corrida 10k', 'Outros'],
    ['gastei 50 com 2 amigos no bar', 50, '2 amigos no bar', 'Alimentação'], ['gastei 50,00 com 20 amigos', 50, '20 amigos', 'Outros'], ['mercado 45 com 90', 45.9, 'Mercado', 'Alimentação'], ['uber 30 com 3 colegas', 30, 'Uber com 3 colegas', 'Transporte'], ['gastei 50 reais e 2 cervejas', 50, '2 cervejas', 'Outros'],
    // quando o número é o preço, continua sendo o valor
    ['comprei 2 camisetas de 99', 99, '2 camisetas', 'Outros'], ['99 2 pizzas', 99, '2 pizzas', 'Alimentação'], ['paguei 99 em 3 parcelas', 99, '3 parcelas', 'Outros'], ['99 de gasolina', 99, 'Gasolina', 'Transporte'], ['mercado 99', 99, 'Mercado', 'Alimentação'],
    ['paguei 2k de aluguel', 2000, 'Aluguel', 'Moradia'], ['recebi 5k em 2 parcelas', 5000, '2 parcelas', 'Outras entradas'], ['recebi 3k nf 123', 3000, 'Nf 123', 'Outras entradas'], ['tv 4k', 4000, 'Tv', 'Outros'], ['gasolina 40 litros', 40, 'Gasolina litros', 'Transporte'],
  ]) { const t = lanc(s); assert.deepEqual([t.valor, t.desc, t.cat], [valor, desc, cat], s); }
});
