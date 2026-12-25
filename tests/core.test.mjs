import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../js/core.mjs';

test('parseValor aceita formatos brasileiros', () => {
  for (const [e, s] of [['1.234,56', 1234.56], ['12.5', 12.5], ['R$ 30', 30], ['-R$ 1.000,00', -1000], ['- R$ 5,10', -5.1], ['1.234', 1234], ['abc', null], ['', null], ['1e5', null]]) assert.equal(c.parseValor(e), s, e);
});
test('datas: fuso local, virada de ano e semana começando na segunda', () => {
  assert.equal(c.isoLocal(new Date(2026, 11, 24, 23, 30)), '2026-12-24');
  assert.equal(c.addMeses('2026-12', 1), '2027-01'); assert.equal(c.addMeses('2026-01', -1), '2025-12');
  assert.equal(c.inicioSemana('2026-12-27'), '2026-12-21'); assert.equal(c.inicioSemana('2026-12-21'), '2026-12-21');
  assert.equal(c.dataValida('2026-02-30'), false);
});
test('distribuir fecha nos centavos', () => {
  const r = c.distribuir(1000.01, c.PCTS_PADRAO);
  assert.equal(c.cents(Object.values(r).reduce((a, b) => a + b)), 1000.01);
  assert.equal(c.distribuir(100, { a: 10 }).a, 10);
  assert.equal(c.distribuir(-50, { a: 100 }).a, 0);
});
test('parcela separa juros de amortização', () => {
  assert.deepEqual(c.pagarParcela({ saldo: 1000, parcela: 200, taxa: 2, parcelas: 6 }), { juros: 20, pago: 200, amort: 180, saldo: 820, parcelas: 5, quitada: false });
  assert.equal(c.pagarParcela({ saldo: 100, parcela: 100, taxa: 0, parcelas: 1 }).quitada, true);
});
test('dívida sem prazo não é dada como quitada, e juros maiores que a parcela aumentam o saldo', () => {
  assert.equal(c.pagarParcela({ saldo: 1000, parcela: 100, taxa: 0, parcelas: 0 }).quitada, false);
  assert.equal(c.pagarParcela({ saldo: 1000, parcela: 10, taxa: 5, parcelas: 0 }).saldo, 1040);
});
test('projeção para de cobrar depois da última parcela', () => {
  assert.deepEqual(c.projetarDivida({ saldo: 200, parcela: 100, parcelas: 2 }, 3).map(x => x.pago), [100, 100, 0]);
});
test('médias dividem só pelos meses com dados e ignoram dívidas', () => {
  const t = [{ tipo: 'Receita', valor: 900, data: '2026-11-05' }, { tipo: 'Despesa', cat: 'Lazer', valor: 100, data: '2026-11-06' }, { tipo: 'Despesa', cat: 'Dívidas e parcelas', valor: 50, data: '2026-11-06' }];
  const m = c.mediasMensais(t, '2026-12', true);
  assert.deepEqual([m.meses, m.receita, m.despesa], [1, 900, 100]);
});
test('classificar: próprio, fatura, estorno, regra aprendida e genérica', () => {
  const cfg = { regras: { 'fulana de tal': 'Família' }, meusNomes: ['Beltrano da Silva'] };
  const k = (desc, valor, x = {}) => { const r = c.classificar({ desc, valor, conta: 'X', data: '2026-11-01', ...x }, cfg); return [r.tipo, r.cat, r.valor]; };
  assert.deepEqual(k('BELTRANO DA SILVA', -50), ['Transferência', 'Outros', 50]);
  assert.deepEqual(k('Fatura do cartão BTG Pactual', -900), ['Transferência', 'Outros', 900]);
  assert.deepEqual(k('Uber', 7.94, { tipoBanco: 'Devolução de Pix recebida' }), ['Despesa', 'Transporte', -7.94]);
  assert.deepEqual(k('Fulana de Tal', -10), ['Despesa', 'Família', 10]);
  assert.deepEqual(k('Fulana de Tal', 10), ['Receita', 'Outras entradas', 10]);
  assert.deepEqual(k('Loja Qualquer', -10, { catBanco: 'Supermercado' }), ['Despesa', 'Alimentação', 10]);
  assert.deepEqual(k('MERCADO PAGO', -10), ['Despesa', 'Outros', 10]);
  assert.deepEqual(k('constructor', -10), ['Despesa', 'Outros', 10]);
});
test('duplicados: mesmo id, parecido com manual e dois gastos iguais', () => {
  const ex = [{ id: 'imp_a', valor: 5, tipo: 'Despesa', data: '2026-11-01' }, { id: 'm1', desc: 'manual', valor: 20, tipo: 'Despesa', data: '2026-11-02' }];
  const n = [{ id: 'imp_a', valor: 5 }, { id: 'imp_b', valor: 20 }, { id: 'imp_c', valor: 20 }].map(x => ({ tipo: 'Despesa', data: '2026-11-01', ...x }));
  assert.deepEqual(c.marcarDuplicados(n, ex).map(x => x.estado), ['existe', 'suspeito', 'novo']);
});
test('resumo semanal soma a semana, avisa teto e divide a entrada', () => {
  const txs = [
    { tipo: 'Receita', valor: 1000, data: '2026-12-21' }, { tipo: 'Despesa', cat: 'Lazer', desc: 'x', valor: 90, data: '2026-12-22' },
    { tipo: 'Despesa', cat: 'Lazer', desc: 'antes', valor: 30, data: '2026-12-16' }, { tipo: 'Transferência', cat: 'Outros', valor: 500, data: '2026-12-22' }];
  const r = c.resumoSemanal({ txs, tetos: { Lazer: 100, Saúde: 50 }, pcts: c.PCTS_PADRAO, ini: '2026-12-21' });
  assert.deepEqual([r.entrou, r.saiu, r.saiuAntes], [1000, 90, 30]);
  assert.deepEqual(r.tetos.map(t => [t.cat, t.gasto]), [['Lazer', 120]]);
  assert.equal(r.separar.find(([k]) => k === 'lucro')[1], 50);
  assert.match(c.textoResumo(r), /Lazer: R\$\s120,00 de R\$\s100,00 \(estourou\)/);
});
test('recorrentes: dia 31, período, e o que já foi lançado', () => {
  const r = { id: 'r1', tipo: 'Despesa', valor: 100, desc: 'Aluguel', inicio: '2026-01-31', fim: '2026-04-30' };
  assert.deepEqual(['2025-12', '2026-01', '2026-02', '2026-04', '2026-05'].map(m => c.dataNoMes(r, m)), [null, '2026-01-31', '2026-02-28', '2026-04-30', null]);
  assert.equal(c.dataNoMes(r, '2025-12', true), '2025-12-31');
  const feito = (...txs) => c.recorrentesDoMes([r], txs.map(t => ({ tipo: 'Despesa', valor: 1, desc: 'x', data: '2026-02-10', ...t })), '2026-02')[0].feito?.id;
  assert.equal(feito({ id: 'nome', desc: 'ALUGUEL' }), 'nome');
  assert.equal(feito({ id: 'valor', valor: 100, data: '2026-02-26' }), 'valor');
  assert.equal(feito({ id: 'longe', valor: 100 }), undefined);
  assert.equal(feito({ id: 'tipo', desc: 'Aluguel', tipo: 'Receita' }), undefined);
  assert.equal(feito({ id: 'outroMes', data: '2026-03-02', recorrente: 'r1@2026-02' }), 'outroMes');
  assert.equal(feito({ id: 'deOutro', desc: 'Aluguel', recorrente: 'r1@2026-01' }), undefined);
  assert.equal(c.dataNoMes({ inicio: '20266-01-05' }, '2026-02', true), null);
  assert.equal(c.recorrentesDoMes([{ ...r, desc: '***' }], [{ tipo: 'Despesa', valor: 1, desc: '!', data: '2026-02-10' }], '2026-02')[0].feito, undefined);
  const dois = c.recorrentesDoMes([r, { ...r, id: 'r2', desc: 'Outro' }], [{ id: 't', tipo: 'Despesa', valor: 100, desc: 'z', data: '2026-02-28' }], '2026-02');
  assert.equal(dois.filter(x => x.feito).length, 1);
});
test('média da previsão deixa de fora o que é recorrente sem perder o mês', () => {
  const a = { tipo: 'Despesa', cat: 'Moradia', valor: 100, data: '2026-11-05' }, b = { tipo: 'Despesa', cat: 'Lazer', valor: 30, data: '2026-10-05' };
  assert.deepEqual([c.mediasMensais([a, b], '2026-12').despesa, c.mediasMensais([a, b], '2026-12', true, new Set([a])).despesa], [65, 15]);
});
test('recorrente pago até 3 dias fora do mês conta para o mês certo; o nome só vale dentro do mês', () => {
  const sal = { id: 's', tipo: 'Receita', valor: 3000, desc: 'Salário', inicio: '2026-01-30' };
  const feito = (mes, ...txs) => c.recorrentesDoMes([sal], txs.map(t => ({ tipo: 'Receita', valor: 3000, desc: 'Pix recebido', ...t })), mes)[0].feito?.id;
  assert.equal(feito('2026-11', { id: 'virada', data: '2026-12-01' }), 'virada');
  assert.equal(feito('2026-12', { id: 'virada', data: '2026-12-01' }), undefined);
  assert.equal(feito('2026-11', { id: 'longe', data: '2026-12-04' }), undefined);
  assert.equal(feito('2026-11', { id: 'nome', desc: 'Salário', valor: 1, data: '2026-12-02' }), undefined);
  // O mesmo lançamento não cumpre dois meses: com o nome certo ele continua sendo de novembro, e dezembro fica pendente.
  assert.equal(feito('2026-11', { id: 'virada', desc: 'Salário', data: '2026-12-01' }), 'virada');
  assert.equal(feito('2026-12', { id: 'virada', desc: 'Salário', data: '2026-12-01' }), undefined);
  assert.equal(feito('2026-12', { id: 'virada', desc: 'Salário', data: '2026-12-01' }, { id: 'dezembro', desc: 'Salário', data: '2026-12-30' }), 'dezembro');
  assert.equal(feito('2026-12', { id: 'outroValor', desc: 'Salário', valor: 3100, data: '2026-12-01' }), 'outroValor');
});
test('a parcela do cartão aprende uma categoria só, e o débito de uma dívida já registrada vira suspeito no mês todo', () => {
  assert.equal(c.chaveRegra('Loja Xyz - Parcela 3/10'), 'loja xyz'); assert.equal(c.chaveRegra('Loja Xyz (4/10)'), 'loja xyz'); assert.equal(c.chaveRegra('Parcela: Carro'), 'parcela carro');
  const novo = [{ id: 'imp_x', tipo: 'Despesa', valor: 1200, data: '2026-11-05' }];
  const manual = x => [{ id: 'm', desc: 'Parcela: Carro', tipo: 'Despesa', valor: 1200, data: '2026-11-10', ...x }];
  assert.deepEqual([{}, { debtId: 'd1' }, { recorrente: 'r1@2026-11' }, { debtId: 'd1', data: '2026-12-10' }].map(x => c.marcarDuplicados(novo, manual(x))[0].estado), ['novo', 'suspeito', 'suspeito', 'novo']);
});
test('difMapa diz só o que mudou e o que saiu', () => {
  assert.deepEqual(c.difMapa({ a: 1, b: 2, c: 3 }, { a: 1, b: 5, d: 4 }), { mudou: { b: 5, d: 4 }, saiu: ['c'] });
  assert.deepEqual(c.difMapa(undefined, { a: 1 }), { mudou: { a: 1 }, saiu: [] });
});
test('mudouFora percebe a troca feita por fora mesmo com um lançamento daqui por cima', () => {
  const carga = [{ id: 'a', _ts: 1 }, { id: 'x', _ts: 2 }, { id: 'antigo' }], z = { id: 'z', _ts: 4 }; // marco 2: a criação mais nova da última carga
  const banco = l => ({ total: l.length, novos: l.filter(t => t._ts > 2).length, soma: l.filter(t => t._ts > 2).reduce((a, t) => a + t._ts, 0) });
  assert.equal(c.mudouFora([...carga, z], 2, banco([...carga, z])), false, 'só o que foi lançado aqui');
  assert.equal(c.mudouFora([...carga, z], 2, banco([carga[0], { id: 'y', _ts: 3 }, carga[2], z])), true, 'o robô apagou o x e lançou o y; o z daqui é mais novo que os dois');
  assert.equal(c.mudouFora([...carga, z], 2, banco([...carga, { id: 'y', _ts: 5 }])), true, 'outro aparelho trocou o z pelo y: mesma quantidade, outra soma');
  assert.equal(c.mudouFora(carga, 2, banco(carga.slice(1))), true, 'um a menos');
});
test('categoria do banco com nome herdado de objeto cai em Outros', () => {
  for (const catBanco of ['constructor', 'toString', '__proto__']) assert.equal(c.classificar({ desc: 'Loja Qualquer', valor: -10, conta: 'Nubank', data: '2026-12-01', catBanco }).cat, 'Outros', catBanco);
});
