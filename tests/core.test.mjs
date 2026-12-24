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
