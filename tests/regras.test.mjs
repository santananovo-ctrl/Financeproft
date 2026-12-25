// Rode com: npm run test:regras (sobe o emulador do Firestore)
import test from 'node:test';
import assert from 'node:assert/strict';

const base = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/demo-profitfirst/databases/(default)/documents/`;
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
// O emulador aceita token sem assinatura; em produção o Firebase recusa.
const token = uid => `${b64({ alg: 'none' })}.${b64({ sub: uid, user_id: uid, aud: 'demo-profitfirst', iss: 'https://securetoken.google.com/demo-profitfirst', iat: 1, exp: 9999999999 })}.`;
const campos = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : { stringValue: v }]));
/** PATCH num documento que não existe é criação; num que existe, alteração. */
const pede = async (metodo, caminho, uid, dados = { valor: 1 }) => (await fetch(base + caminho, {
  method: metodo, headers: { 'Content-Type': 'application/json', ...(uid && { Authorization: `Bearer ${token(uid)}` }) },
  body: metodo === 'PATCH' ? JSON.stringify({ fields: campos(dados) }) : undefined,
})).status;

test('dono lê, grava, lista e apaga o que é dele', async () => {
  for (const c of ['users/ana', ...['transactions', 'goals', 'projects', 'investments', 'debts', 'recorrentes'].map(x => `users/ana/${x}/1`)]) {
    assert.equal(await pede('PATCH', c, 'ana'), 200, c); assert.equal(await pede('GET', c, 'ana'), 200, c);
  }
  assert.equal(await pede('GET', 'users/ana/transactions', 'ana'), 200);
  assert.equal(await pede('DELETE', 'users/ana/transactions/1', 'ana'), 200);
});
test('outra pessoa e visitante sem login são barrados', async () => {
  for (const quem of ['beto', undefined]) for (const m of ['GET', 'PATCH', 'DELETE']) for (const c of ['users/ana', 'users/ana/debts/1', 'users/ana/recorrentes/1']) assert.equal(await pede(m, c, quem), 403, `${quem} ${m} ${c}`);
  assert.equal(await pede('GET', 'users/ana/debts', 'beto'), 403);
  assert.equal(await pede('GET', 'users', 'ana'), 403);
});
test('fora das coleções conhecidas nada é aceito', async () => {
  for (const c of ['outra/1', 'users/ana/segredos/1', 'users/ana/debts/1/sub/1']) assert.equal(await pede('PATCH', c, 'ana'), 403, c);
});

test('robô do WhatsApp: lê tudo do dono, só cria e apaga lançamentos de WhatsApp, e para quando o dono desliga', async () => {
  const r = `robo${Date.now()}`, t = `users/ana/transactions/wa_${String(Date.now()).padStart(24, '0')}`, bom = { tipo: 'Despesa', valor: 45.9, desc: 'Mercado', cat: 'Alimentação', conta: 'Nubank', data: '2026-12-24', obs: '', via: 'whatsapp', _ts: 1 };
  assert.equal(await pede('PATCH', 'users/ana/transactions/manual', 'ana'), 200);
  assert.equal(await pede('GET', 'users/ana', r), 403, 'sem autorização o robô não lê');
  assert.equal(await pede('GET', `robos/${r}`, r), 404, 'o robô consulta a própria autorização antes de ela existir');
  assert.equal(await pede('PATCH', `robos/${r}`, 'beto', { dono: 'ana' }), 403, 'ninguém autoriza um robô em nome de outra pessoa');
  assert.equal(await pede('PATCH', `robos/${r}`, 'ana', { dono: 'ana', extra: 1 }), 403);
  assert.equal(await pede('PATCH', `robos/${r}`, 'ana', { dono: 'ana', criado: 'agora' }), 403);
  assert.equal(await pede('PATCH', `robos/${r}`, 'ana', { dono: 'ana', criado: 1, codigo: 7 }), 403, 'o código da janela é texto');
  assert.equal(await pede('PATCH', `robos/${r}`, 'ana', { dono: 'ana', criado: 1, codigo: 'ABCDEF123' }), 403, 'e curto');
  assert.equal(await pede('PATCH', `robos/${r}`, 'ana', { dono: 'ana', criado: 1, codigo: 'A1B2C3' }), 200);
  assert.equal(await pede('GET', 'users/ana', r), 403, 'a autorização só vale junto com a configuração do dono apontando para o robô');
  assert.equal(await pede('PATCH', 'users/ana', 'ana', { robo: r }), 200);
  for (const [quem, s] of [[r, 200], ['ana', 200], ['beto', 403], [undefined, 403]]) assert.equal(await pede('GET', `robos/${r}`, quem), s, `ler a autorização: ${quem}`);
  assert.equal(await pede('PATCH', `robos/${r}`, 'beto', { dono: 'beto' }), 403, 'não dá para tomar uma autorização que já existe');
  assert.equal(await pede('DELETE', `robos/${r}`, 'beto'), 403);
  assert.equal(await pede('PATCH', `robos/${r}`, 'ana', { dono: 'ana', criado: 2 }), 200, 'o dono pode autorizar de novo o mesmo robô');
  assert.equal(await pede('PATCH', `robos/${r}`, 'ana', { dono: 'beto', criado: 2 }), 403, 'nem o dono passa a autorização para outra conta');
  assert.equal(await pede('DELETE', `robos/nunca${r}`, 'ana'), 200, 'apagar uma autorização que não existe não dá erro');

  for (const c of ['users/ana', 'users/ana/transactions', 'users/ana/debts', 'users/ana/transactions/manual']) assert.equal(await pede('GET', c, r), 200, c);
  for (const c of ['users/beto', 'users/beto/transactions', 'users', 'users/ana/segredos/1']) assert.equal(await pede('GET', c, r), 403, c);
  for (const [nome, ruim] of Object.entries({ 'sem via': { ...bom, via: undefined }, 'via falsa': { ...bom, via: 'site' }, 'campo a mais': { ...bom, debtId: 'x' }, 'valor zero': { ...bom, valor: 0 }, 'valor texto': { ...bom, valor: '45' },
    'valor enorme': { ...bom, valor: 1e6 }, 'tipo inventado': { ...bom, tipo: 'Saque' }, 'data torta': { ...bom, data: 'ontem' }, 'descrição vazia': { ...bom, desc: '' },
    'data impossível': { ...bom, data: '2026-13-45' }, 'observação que não é texto': { ...bom, obs: 5 }, 'observação enorme': { ...bom, obs: 'x'.repeat(201) }, 'hora que não é número': { ...bom, _ts: 'agora' } })) {
    const d = Object.fromEntries(Object.entries(ruim).filter(([, v]) => v !== undefined));
    assert.equal(await pede('PATCH', t, r, d), 403, nome);
  }
  assert.equal(await pede('PATCH', t, r, bom), 200);
  assert.equal(await pede('PATCH', t, r, { ...bom, valor: 1 }), 403, 'o robô não altera, nem o que ele criou');
  for (const c of ['users/ana', 'users/ana/transactions/manual', 'users/ana/transactions/imp_novo', 'users/ana/goals/novo', 'users/ana/recorrentes/novo']) assert.equal(await pede('PATCH', c, r, bom), 403, `gravar em ${c}`);
  assert.equal(await pede('DELETE', 'users/ana/transactions/manual', r), 403, 'o robô não apaga o que não veio do WhatsApp');
  assert.equal(await pede('DELETE', `users/ana/transactions/wa_${'9'.repeat(24)}`, r), 403, 'nem o que não existe: é o que o agente recebe quando o dono já apagou no app');
  assert.equal(await pede('DELETE', t, r), 200);
  assert.equal(await pede('PATCH', t, 'ana', bom), 200); assert.equal(await pede('DELETE', t, 'ana'), 200); // o dono segue podendo tudo

  assert.equal(await pede('PATCH', 'users/ana', 'ana', { robo: 'outro' }), 200);
  assert.equal(await pede('GET', 'users/ana/transactions', r), 403, 'a configuração do dono passou a apontar para outro robô: este perde o acesso');
  assert.equal(await pede('PATCH', t, r, bom), 403);
  assert.equal(await pede('PATCH', 'users/ana', 'ana', { robo: r }), 200); assert.equal(await pede('GET', 'users/ana/transactions', r), 200);
  assert.equal(await pede('DELETE', `robos/${r}`, 'ana'), 200);
  assert.equal(await pede('GET', 'users/ana/transactions', r), 403, 'desligado pelo dono, o robô perde o acesso na hora');
  assert.equal(await pede('PATCH', t, r, bom), 403);
});
