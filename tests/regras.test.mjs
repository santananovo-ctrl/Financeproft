// Rode com: npm run test:regras (sobe o emulador do Firestore)
import test from 'node:test';
import assert from 'node:assert/strict';

const base = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/demo-profitfirst/databases/(default)/documents/`;
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
// O emulador aceita token sem assinatura; em produção o Firebase recusa.
const token = uid => `${b64({ alg: 'none' })}.${b64({ sub: uid, user_id: uid, aud: 'demo-profitfirst', iss: 'https://securetoken.google.com/demo-profitfirst', iat: 1, exp: 9999999999 })}.`;
const pede = async (metodo, caminho, uid) => (await fetch(base + caminho, {
  method: metodo, headers: { 'Content-Type': 'application/json', ...(uid && { Authorization: `Bearer ${token(uid)}` }) },
  body: metodo === 'PATCH' ? '{"fields":{"valor":{"integerValue":"1"}}}' : undefined,
})).status;

test('dono lê, grava, lista e apaga o que é dele', async () => {
  for (const c of ['users/ana', ...['transactions', 'goals', 'projects', 'investments', 'debts'].map(x => `users/ana/${x}/1`)]) {
    assert.equal(await pede('PATCH', c, 'ana'), 200, c); assert.equal(await pede('GET', c, 'ana'), 200, c);
  }
  assert.equal(await pede('GET', 'users/ana/transactions', 'ana'), 200);
  assert.equal(await pede('DELETE', 'users/ana/transactions/1', 'ana'), 200);
});
test('outra pessoa e visitante sem login são barrados', async () => {
  for (const quem of ['beto', undefined]) for (const m of ['GET', 'PATCH', 'DELETE']) for (const c of ['users/ana', 'users/ana/debts/1']) assert.equal(await pede(m, c, quem), 403, `${quem} ${m} ${c}`);
  assert.equal(await pede('GET', 'users/ana/debts', 'beto'), 403);
  assert.equal(await pede('GET', 'users', 'ana'), 403);
});
test('fora das coleções conhecidas nada é aceito', async () => {
  for (const c of ['outra/1', 'users/ana/segredos/1', 'users/ana/debts/1/sub/1']) assert.equal(await pede('PATCH', c, 'ana'), 403, c);
});
