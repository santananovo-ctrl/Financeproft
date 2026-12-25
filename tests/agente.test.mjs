import test from 'node:test';
import assert from 'node:assert/strict';
import { criarAgente, MARCA, idDe } from '../agente/nucleo.mjs';

// Banco de mentira, com as respostas que o robô recebe do Firestore: 409 ao criar o que existe, 403 ao apagar o que não existe (a regra nega o que não está lá).
function montar(opcoes = {}) {
  const docs = { 'users/ana': { tetos: { Lazer: 100 }, regras: { padoca: 'Alimentação' } }, 'users/ana/transactions/m1': { tipo: 'Despesa', valor: 90, desc: 'Cinema', cat: 'Lazer', conta: 'Nubank', data: '2026-12-20' } };
  const enviados = [], estado = {}, erro = status => Object.assign(new Error(String(status)), { status });
  let leituras = 0, falha = 0, semPonte = false;
  const banco = {
    ler: async p => { leituras++; return docs[p] || null; },
    listar: async p => Object.entries(docs).filter(([k]) => k.startsWith(`${p}/`)).map(([k, v]) => ({ ...v, id: k.split('/').pop() })),
    criar: async (p, id, d) => { if (falha) throw erro(falha); if (docs[`${p}/${id}`]) throw erro(409); docs[`${p}/${id}`] = d; },
    apagar: async p => { if (!docs[p]) throw erro(403); delete docs[p]; },
  };
  // Relógio parado no dia das mensagens de teste: a confirmação diz "hoje" contando do dia em que a resposta sai.
  const agente = criarAgente({ banco, dono: 'ana', estado, enviar: async t => { if (semPonte) throw new Error('fetch failed'); enviados.push(t); }, ouvir: async m => m.fala, agora: () => +new Date('2026-12-24T10:00:00-03:00'), ...opcoes });
  const msg = (id, texto, extra) => agente.mensagem({ id, texto, quando: '2026-12-24T10:00:00-03:00', ...extra });
  return { docs, enviados, estado, agente, msg, leituras: () => leituras, falhar: s => { falha = s; }, ponte: ligada => { semPonte = !ligada; } };
}
const limpo = s => s.replace(/\u00a0/g, ' ');

test('mensagem vira lançamento, com confirmação e teto', async () => {
  const a = montar(), r = limpo(await a.msg('A1', 'cinema 30 lazer'));
  assert.equal(r, '✔ Despesa de R$ 30,00 · Cinema · Lazer · hoje\n⚠ Passou do teto. Lazer no mês: R$ 120,00 de R$ 100,00 (120%)');
  const d = a.docs[`users/ana/transactions/${idDe('A1')}`];
  assert.deepEqual({ ...d, _ts: 0 }, { tipo: 'Despesa', valor: 30, desc: 'Cinema', cat: 'Lazer', conta: 'Nubank', data: '2026-12-24', obs: '', via: 'whatsapp', _ts: 0 });
  assert.ok(a.enviados[0].startsWith(`${MARCA} ✔`));
  assert.equal(limpo(await a.msg('A2', 'padoca 12 ontem')), '✔ Despesa de R$ 12,00 · Padoca · Alimentação · ontem'); // regra aprendida no app
});
test('a mesma mensagem nunca lança duas vezes', async () => {
  const a = montar();
  await a.msg('A1', 'mercado 50'); assert.equal(await a.msg('A1', 'mercado 50'), null);
  a.estado.vistos = []; // como se o agente tivesse caído depois de gravar e antes de anotar
  assert.match(await a.msg('A1', 'mercado 50'), /^✔/);
  assert.equal(Object.keys(a.docs).filter(k => k.includes('/wa_')).length, 1); assert.equal(a.enviados.length, 2);
});
test('falha do banco não marca a mensagem: ela é tentada de novo', async () => {
  const a = montar(); a.falhar(503);
  await assert.rejects(a.msg('A1', 'mercado 50')); assert.equal(a.enviados.length, 0);
  a.falhar(0); assert.match(await a.msg('A1', 'mercado 50'), /^✔/);
});
test('consulta, apagar e ajuda', async () => {
  const a = montar();
  assert.match(limpo(await a.msg('B1', 'quanto gastei em lazer')), /Gasto com Lazer em dezembro de 2026: \*R\$ 90,00\* em 1 lançamento/);
  assert.equal(await a.msg('B2', 'apagar'), 'Não tenho nenhum lançamento meu para apagar.');
  await a.msg('B3', 'uber 20'); await a.msg('B4', 'ifood 40');
  assert.equal(limpo(await a.msg('B5', 'apagar')), 'Apaguei: Ifood −R$ 40,00'); assert.equal(a.docs[`users/ana/transactions/${idDe('B4')}`], undefined);
  assert.match(limpo(await a.msg('B6', 'quanto gastei hoje')), /\*R\$ 20,00\* em 1 lançamento/);
  delete a.docs[`users/ana/transactions/${idDe('B3')}`]; // apagado no app
  assert.match(await a.msg('B7', 'desfazer'), /^Não consegui apagar Uber/);
  assert.ok(a.docs['users/ana/transactions/m1'], 'o que não veio do WhatsApp fica intacto');
  assert.match(await a.msg('B8', 'ajuda'), /^Para lançar/);
});
test('áudio é transcrito e tratado como texto', async () => {
  const a = montar();
  assert.equal(limpo(await a.msg('C1', '', { audio: true, fala: 'Gastei 45 reais e 90 centavos no mercado.' })), '✔ Despesa de R$ 45,90 · Mercado · Alimentação · hoje');
  assert.ok(a.enviados[0].includes('Ouvi: “Gastei 45 reais e 90 centavos no mercado.”\n✔'));
  assert.match(await a.msg('C2', '', { audio: true, fala: '' }), /^Não consegui entender o áudio/);
  // O Whisper devolve uma linha por trecho de fala: pausa no meio do áudio não pode perder o lançamento.
  assert.equal(limpo(await a.msg('C3', '', { audio: true, fala: 'Gastei 45 reais\nno mercado ontem.' })), '✔ Despesa de R$ 45,00 · Mercado · Alimentação · ontem');
  assert.ok(a.enviados.at(-1).includes('Ouvi: “Gastei 45 reais no mercado ontem.”\n✔'));
});
test('ignora as próprias respostas; no modo quieto não responde ao que não entende', async () => {
  const a = montar();
  assert.equal(await a.msg('D1', `${MARCA} ✔ Despesa de R$ 30,00 · Cinema`), null);
  assert.match(await a.msg('D2', 'comprar pão amanhã'), /^Não entendi/); assert.match(await a.msg('D3', '45,90'), /^Faltou dizer/);
  const q = montar({ quieto: true });
  for (const [id, s] of [['E1', 'comprar pão amanhã'], ['E2', '45,90'], ['E3', 'lembrar de ligar pro banco']]) assert.equal(await q.msg(id, s), null, s);
  assert.equal(await q.msg('E4', '', { audio: true, fala: 'lembrete qualquer' }), null);
  assert.equal(q.enviados.length, 0); assert.match(await q.msg('E5', 'mercado 10'), /^✔/);
});
test('"hoje" é o dia em que a mensagem foi mandada, e os dados ficam em memória por 2 minutos', async () => {
  let t = 1e12; const a = montar({ agora: () => t });
  await a.agente.mensagem({ id: 'F1', texto: 'mercado 10', quando: '2026-12-20T23:50:00-03:00' });
  assert.equal(a.docs[`users/ana/transactions/${idDe('F1')}`].data, new Date('2026-12-20T23:50:00-03:00').getDate() === 20 ? '2026-12-20' : '2026-12-21');
  await a.msg('F2', 'saldo'); assert.equal(a.leituras(), 1);
  t += 121e3; await a.msg('F3', 'saldo'); assert.equal(a.leituras(), 2);
});
test('resumo semanal sai uma vez por semana', async () => {
  const a = montar();
  assert.equal(await a.agente.semanal('2026-12-28'), true); assert.equal(await a.agente.semanal('2026-12-30'), false); assert.equal(await a.agente.semanal('2027-01-04'), true);
  assert.match(a.enviados[0], /^🤖 Resumo de 21\/12 a 27\/12/); assert.equal(a.enviados.length, 2);
});
test('freio: cala depois de 3 seguidas sem entender e para de ler ao passar do limite de respostas por hora', async () => {
  const a = montar();
  for (const i of [1, 2, 3]) assert.match(await a.msg(`G${i}`, 'resposta automática: volto logo'), /^Não entendi/);
  assert.equal(await a.msg('G4', 'resposta automática: volto logo'), null); assert.equal(await a.msg('G5', '', { audio: true, fala: '' }), null);
  assert.equal(a.enviados.length, 3);
  assert.match(await a.msg('G6', 'mercado 10'), /^✔/); assert.match(await a.msg('G7', 'volto logo'), /^Não entendi/); // entendeu uma: volta a avisar

  let t = 1e12; const b = montar({ agora: () => t, porHora: 3 });
  await b.msg('H1', 'uber 10'); await b.msg('H2', 'saldo');
  assert.match(await b.msg('H3', 'uber 30'), /^✔[^]*Muitas mensagens em uma hora/);
  assert.equal(await b.msg('H4', 'protocolo 123456'), null); assert.equal(b.docs[`users/ana/transactions/${idDe('H4')}`], undefined, 'com o freio puxado nada é lançado');
  assert.equal(b.enviados.length, 3);
  t += 3601e3; assert.match(await b.msg('H5', 'uber 50'), /^✔/); assert.equal(await b.msg('H4', 'protocolo 123456'), null, 'o que chegou durante o freio não volta');
});
test('mensagem antiga que reaparece e mensagem sem horário legível não são lidas', async () => {
  const a = montar({ agora: () => +new Date('2026-12-24T12:00:00-03:00') });
  assert.match(await a.msg('I1', 'uber 10'), /^✔/);
  assert.equal(await a.msg('I2', 'apagar', { quando: '2026-12-22T09:00:00-03:00' }), null, 'dois dias antes da última lida: é histórico regravado pela ponte');
  assert.equal(await a.msg('I3', 'uber 20', { quando: 'sem data' }), null);
  assert.ok(a.docs[`users/ana/transactions/${idDe('I1')}`]); assert.equal(a.enviados.length, 1);
  assert.match(await a.msg('I4', 'uber 30', { quando: '2026-12-24T09:30:00-03:00' }), /^✔/); // meia hora antes da última: atraso normal de entrega
  assert.match(await a.msg('I5', 'uber 40', { quando: '2031-01-01T00:00:00-03:00' }), /^✔/); // relógio adiantado de quem mandou
  assert.match(await a.msg('I6', 'uber 50'), /^✔/, 'a mensagem com horário adiantado não trava as seguintes');
});
test('ponte fora do ar na hora de responder: a resposta fica guardada e sai depois, sem lançar de novo', async () => {
  let t = +new Date('2026-12-24T12:00:00-03:00'); const a = montar({ agora: () => t });
  a.ponte(false);
  await assert.rejects(a.msg('J1', 'mercado 50')); assert.ok(a.docs[`users/ana/transactions/${idDe('J1')}`], 'o lançamento ficou gravado');
  await assert.rejects(a.agente.entregar()); assert.equal(await a.msg('J1', 'mercado 50'), null);
  a.ponte(true); await a.agente.entregar(); await a.agente.entregar();
  assert.match(limpo(a.enviados[0]), /^🤖 ✔ Despesa de R\$ 50,00 · Mercado/); assert.equal(a.enviados.length, 1, 'sai uma vez só');
  // Resumo da semana: mesma coisa, e sem ler o banco de novo a cada tentativa.
  a.ponte(false); await assert.rejects(a.agente.semanal('2026-12-28')); const lidas = a.leituras();
  assert.equal(await a.agente.semanal('2026-12-28'), false); assert.equal(a.leituras(), lidas);
  a.ponte(true); await a.agente.entregar(); assert.match(a.enviados[1], /^🤖 Resumo de 21\/12 a 27\/12/);
  // Saindo mais de 10 minutos depois, a confirmação avisa do atraso; depois de um dia é descartada.
  a.ponte(false); await assert.rejects(a.msg('J2', 'uber 10')); t += 601e3; a.ponte(true); await a.agente.entregar();
  assert.match(limpo(a.enviados[2]), /^🤖 ✔ Despesa de R\$ 10,00 · Uber[^]*\n\n\(Mensagem atrasada: a ponte do WhatsApp estava fora do ar\.\)$/);
  a.ponte(false); await assert.rejects(a.msg('J3', 'uber 11')); t += 86401e3; a.ponte(true); await a.agente.entregar();
  assert.equal(a.enviados.length, 3); assert.equal(a.estado.pendente, undefined);
  assert.ok(a.docs[`users/ana/transactions/${idDe('J3')}`], 'o lançamento continua gravado');
});
test('freio conta pelo horário em que a mensagem foi mandada: fila de vários dias, lida de uma vez, entra inteira', async () => {
  const a = montar({ agora: () => +new Date('2026-12-24T12:00:00-03:00'), porHora: 3 }), em = q => ({ quando: `2026-12-${q}:00-03:00` });
  for (const [i, q] of ['21T09:00', '21T19:00', '22T08:00', '23T13:00', '24T07:00'].entries()) assert.match(await a.msg(`K${i}`, `uber ${i + 1}`, em(q)), /^✔/);
  assert.ok(!a.enviados.some(x => x.includes('Muitas mensagens')));
  // Três mandadas dentro da mesma hora: a terceira avisa, e o que foi mandado até a hora virar não é lido.
  for (const i of [1, 2]) assert.match(await a.msg(`L${i}`, 'uber 9', em(`24T10:0${i}`)), /^✔/);
  assert.match(await a.msg('L3', 'uber 9', em('24T10:03')), /Muitas mensagens em uma hora/);
  assert.equal(await a.msg('L4', 'uber 9', em('24T10:04')), null); assert.equal(a.docs[`users/ana/transactions/${idDe('L4')}`], undefined);
  assert.match(await a.msg('L5', 'uber 9', em('24T11:30')), /^✔/);
});
test('fila de vários dias: a confirmação mostra o dia do lançamento, não "hoje"', async () => {
  const a = montar(); // o relógio do teste está em 24/12
  assert.match(limpo(await a.msg('d1', 'mercado 50', { quando: '2026-12-21T09:00:00-03:00' })), /Mercado · Alimentação · 21\/12$/m);
  assert.equal(a.docs[`users/ana/transactions/${idDe('d1')}`].data, '2026-12-21');
  assert.match(limpo(await a.msg('d2', 'uber 20 ontem', { quando: '2026-12-22T09:00:00-03:00' })), /Uber · Transporte · 21\/12$/m);
  assert.match(limpo(await a.msg('d3', 'padoca 9')), /Padoca · Alimentação · hoje$/m);
});
test('"últimos" já mostra, na ordem certa, o que acabou de ser lançado', async () => {
  let t = +new Date('2026-12-24T10:00:00-03:00'); const a = montar({ agora: () => ++t });
  await a.msg('U1', 'uber 20'); await a.msg('U2', 'ifood 40');
  assert.equal(limpo(await a.msg('U3', 'últimos 2')), '*Últimos 2*\n- 24/12 Ifood −R$ 40,00\n- 24/12 Uber −R$ 20,00');
});
