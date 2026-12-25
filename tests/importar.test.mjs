import test from 'node:test';
import assert from 'node:assert/strict';
import * as im from '../js/importar.mjs';
import { marcarDuplicados, porCategoria } from '../js/core.mjs';

// Dados fictícios no formato real de cada banco.
const memo = 'Transferência enviada pelo Pix - LOJA "A" - 00.000.000/0001-00 - BANCO X (0001) Agência: 1 Conta: 1-1';
const csv = `Data,Valor,Identificador,Descrição\n01/11/2026,-24.00,id-1,"${memo.replaceAll('"', '""')}"\n02/11/2026,10.50,id-2,Transferência recebida pelo Pix - FULANA - x\n`;
const ofx = `<OFX><FI><ORG>NU PAGAMENTOS S.A.</FI><BANKID>0260<STMTTRN><DTPOSTED>20261101000000[-3:BRT]</DTPOSTED><TRNAMT>-24.00</TRNAMT><FITID>id-1</FITID><MEMO>${memo}</MEMO></STMTTRN></OFX>`;

test('Nubank: OFX e CSV do mesmo lançamento geram o mesmo id, sem CPF nem conta', async () => {
  const a = await im.prepararExtrato(im.lerCSVBanco(csv), {}), b = await im.prepararExtrato(im.lerOFX(ofx), {});
  assert.equal(a.length, 2); assert.equal(a[0].id, b[0].id);
  assert.equal(a[0].desc, 'LOJA "A"'); assert.doesNotMatch(JSON.stringify(a), /Agência|00\.000/);
});
test('dois gastos idênticos no mesmo dia recebem ids diferentes', async () => {
  const l = { data: '2026-11-01', valor: -5, desc: 'Café' };
  const r = await im.comIds('x', [l, l]); assert.notEqual(r[0].id, r[1].id);
});
test('Inter: lê e acusa saldo que não fecha', () => {
  const h = 'Extrato\nConta ;1\n\nData Lançamento;Histórico;Descrição;Valor;Saldo\n';
  assert.deepEqual(im.lerCSVBanco(h + '02/11/2026;Pix enviado ;Loja;-1.000,00;500,00\n01/11/2026;Pix recebido;Fulana;200,00;1.500,00\n').avisos, []);
  assert.equal(im.lerCSVBanco(h + '02/11/2026;Pix enviado ;Loja;-10,00;500,00\n01/11/2026;Pix recebido;Fulana;200,00;900,00\n').avisos.length, 1);
});
test('fatura do Nubank: compra é gasto e pagamento não', async () => {
  const r = await im.prepararExtrato(im.lerCSVBanco('date,title,amount\n2026-11-01,Uber,12.30\n2026-11-02,Pagamento recebido,-50.00\n2026-11-03,Loja,-5.00\n'), {});
  assert.deepEqual(r.map(t => [t.tipo, t.valor]), [['Despesa', 12.3], ['Transferência', 50], ['Despesa', -5]]);
});
const linhaExt = (y, d, tipo, desc, v) => [[30, y, d], [175, y, tipo], [300, y, desc], [520, y, v]].filter(i => i[2]).map(([x, yy, s]) => ({ x, y: yy, s }));
test('extrato BTG: confere saldo diário e ignora compra não autorizada', () => {
  const p = v => [[{ x: 25, y: 757, s: 'Extrato de conta corrente' }, { x: 1, y: 1, s: 'BTG Pactual' },
    ...linhaExt(500, '01/11/2026 23h59', '', 'Saldo Diário', 'R$ 100,00'), ...linhaExt(485, '02/11/2026 10h00', 'Pix enviado', 'Uber', '-R$ 30,00'),
    ...linhaExt(470, '02/11/2026 11h00', 'Compra no débito não autorizada', 'Bar', '-R$ 9,00'), ...linhaExt(455, '02/11/2026 23h59', '', 'Saldo Diário', v)]];
  const ok = im.lerPdfBTG(p('R$ 70,00')); assert.deepEqual([ok.linhas.length, ok.avisos.length], [1, 0]);
  assert.equal(im.lerPdfBTG(p('R$ 61,00')).avisos.length, 1);
});
test('fatura BTG: parcela antiga, compra em dólar, desconto e virada de ano', () => {
  const l = (y, d, s, v) => [{ x: 39, y, s: d }, { x: 76, y, s }, { x: 236, y, s: v }];
  const pag = [[{ x: 1, y: 900, s: 'fatura do seu cartão BTG Pactual' }, { x: 1, y: 890, s: 'fatura de Janeiro de 2027' }, { x: 1, y: 880, s: 'Período de compras: 07/12 até 07/01' }, { x: 1, y: 870, s: 'Vencimento: 11/01' },
    { x: 400, y: 800, s: 'Total do cartão: R$ 145,00' }, ...l(700, '10 Dez', 'Uber', 'R$ 20,00'), ...l(680, '29 Out', 'Loja (3/6)', 'R$ 50,00'), ...l(660, '02 Jan', 'Railway', 'US$ 15,00'),
    { x: 116, y: 634, s: 'Conversão para Real -' }, { x: 236, y: 634, s: 'R$ 80,00' }, ...l(600, '05 Jan', 'Desconto', '- R$ 5,00'), ...l(580, '06 Jan', 'Pagamento de fatura', '- R$ 99,00')]];
  const r = im.lerPdfBTG(pag);
  assert.deepEqual(r.avisos, []);
  assert.deepEqual(r.linhas.map(x => [x.data, x.valor]), [['2026-12-10', -20], ['2027-01-07', -50], ['2027-01-02', -80], ['2027-01-05', 5]]);
  // "Março" tem cedilha: o mês do título não pode impedir a leitura.
  const marco = im.lerPdfBTG([[{ x: 1, y: 900, s: 'fatura do seu cartão BTG Pactual' }, { x: 1, y: 890, s: 'fatura de Março de 2027' }, { x: 1, y: 880, s: 'Período de compras: 07/02 até 07/03' }, { x: 1, y: 870, s: 'Vencimento: 11/03' },
    { x: 400, y: 800, s: 'Total do cartão: R$ 70,00' }, ...l(700, '10 Fev', 'Uber', 'R$ 20,00'), ...l(680, '02 Mar', 'Loja', 'R$ 50,00')]]);
  assert.deepEqual([marco.avisos, marco.linhas.map(x => [x.data, x.valor])], [[], [['2027-02-10', -20], ['2027-03-02', -50]]]);
});
test('backup: descarta lixo e recusa arquivo estranho', () => {
  const r = im.lerBackup(JSON.stringify({ transactions: [{ tipo: 'Receita', valor: 1, data: '2026-01-01', id: 'a/b' }, { tipo: 'X', valor: 1, data: '2026-01-01' }, null], tetos: { Lazer: 10, Ruim: 'x' } }));
  assert.equal(r.transactions.length, 1); assert.equal(r.transactions[0].id, undefined); assert.deepEqual(r.config.tetos, { Lazer: 10 });
  assert.throws(() => im.lerBackup('{}'));
});
test('agente Pluggy: outro prefixo, e o mesmo gasto vindo do extrato vira suspeito', async () => {
  const lido = im.lerAgente(JSON.stringify({ linhas: [{ data: '2026-11-01', valor: -24, desc: 'LOJA A', conta: 'Nubank', chave: 'z' }, { data: '2026-11-02', valor: 50, desc: 'Pix', tipoBanco: 'Entre contas próprias' }, { data: 'x' }] }));
  const novo = await im.prepararExtrato(lido, {}), antigo = await im.prepararExtrato(im.lerCSVBanco(csv), {});
  assert.equal(lido.avisos.length, 1); assert.match(novo[0].id, /^agt_/); assert.equal(novo[0].conta, 'Nubank'); assert.equal(novo[1].tipo, 'Transferência');
  assert.equal(marcarDuplicados(novo, antigo)[0].estado, 'suspeito'); assert.equal(im.lerAgente('{}'), null);
});

test('backup e extrato hostis não passam', () => {
  const r = im.lerBackup('{"transactions":[{"tipo":"Despesa","valor":1,"data":"2026-01-01","cat":"constructor","parcelasPagas":1}],"tetos":{"__proto__":5,"Lazer":"Infinity","Saúde":10},"regras":{"__proto__":"x","a":"' + 'y'.repeat(61) + '","' + 'k'.repeat(121) + '":"x","ok":"Lazer"}}');
  assert.deepEqual(r.config.tetos, { Saúde: 10 }); assert.deepEqual(r.config.regras, { ok: 'Lazer' });
  assert.equal(r.transactions[0].parcelasPagas, 1);
  assert.deepEqual(porCategoria(r.transactions), [['constructor', 1]]);
  const e = im.lerCSVBanco('Data,Valor,Identificador,Descrição\n99/99/2026,-1.00,a,Compra\n');
  assert.equal(e.linhas.length, 0); assert.equal(e.avisos.length, 1);
});

test('backup leva os recorrentes e o vínculo do lançamento', () => {
  const rec = { id: 'r1', tipo: 'Receita', valor: 50, desc: 'Salário', cat: 'Salário', conta: 'Nubank', inicio: '2026-01-05', fim: '' };
  const r = im.lerBackup(JSON.stringify({ recorrentes: [rec, { ...rec, inicio: 'x' }, { ...rec, valor: -1 }, { ...rec, valor: 1e308 }], transactions: [{ tipo: 'Receita', valor: 1, data: '2026-01-05', id: ['a'], recorrente: ['r1@2026-01'] }, { tipo: 'Receita', valor: 50, data: '2026-01-05', recorrente: 'r1@2026-01' }] }));
  assert.deepEqual(r.recorrentes, [rec]); assert.equal(r.transactions[1].recorrente, 'r1@2026-01');
  assert.ok(!('recorrente' in r.transactions[0]) && !('id' in r.transactions[0]));
});

test('OFX de cartão: pagamento da fatura não é renda, estorno abate o gasto e a parcela guarda o nome da loja', async () => {
  const l = (v, m, i) => `<STMTTRN><DTPOSTED>2026110${i}000000[-3:BRT]</DTPOSTED><TRNAMT>${v}</TRNAMT><FITID>c-${i}</FITID><MEMO>${m}</MEMO></STMTTRN>`;
  const lido = im.lerOFX(`<OFX><FI><ORG>NU PAGAMENTOS S.A.</FI><CREDITCARDMSGSRSV1>${l('-12.30', 'Uber', 1)}${l('3000.00', 'Pagamento recebido', 2)}${l('20.00', 'Loja Xyz', 3)}${l('-50.00', 'Loja Xyz - Parcela 3/10', 4)}</OFX>`);
  const r = await im.prepararExtrato(lido, { regras: { 'loja xyz': 'Compras' } });
  assert.equal(lido.conta, 'Cartão Nubank');
  assert.deepEqual(r.map(t => [t.tipo, t.cat, t.valor, t.desc]), [['Despesa', 'Transporte', 12.3, 'Uber'], ['Transferência', 'Outros', 3000, 'Pagamento recebido'], ['Despesa', 'Compras', -20, 'Loja Xyz'], ['Despesa', 'Compras', 50, 'Loja Xyz - Parcela 3/10']]);
});
test('backup guarda a marca do WhatsApp, e só ela', () => {
  const t = { tipo: 'Despesa', valor: 5, data: '2026-01-05', desc: 'x' };
  const r = im.lerBackup(JSON.stringify({ transactions: [{ ...t, via: 'whatsapp' }, { ...t, via: 'outra coisa' }] }));
  assert.deepEqual(r.transactions.map(x => x.via), ['whatsapp', undefined]);
});
