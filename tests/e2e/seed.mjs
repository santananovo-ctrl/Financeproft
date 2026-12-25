// Conta e dados fictícios no emulador, para os testes de tela e de ponta a ponta. Uso: PF_EMULADOR=1 node tests/e2e/seed.mjs <pasta do repo> <arquivo de saída>
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const [repo, saida] = process.argv.slice(2);
const fb = await import(pathToFileURL(`${repo}/agente/fb.mjs`));
if (!fb.EMULADOR) throw new Error('só no emulador');
const email = `ana.${randomBytes(3).toString('hex')}@example.com`, senha = randomBytes(9).toString('base64url');
const { localId: uid } = await fb.criarConta(email, senha);
const b = fb.banco(async () => 'owner');
await b.criar('users', uid, { tetos: { 'Alimentação': 1234, Transporte: 432, Lazer: 321, Assinaturas: 123 }, regras: { 'padaria modelo': 'Alimentação' }, meusNomes: ['Ana Teste Silva'], profitPcts: { lucro: 5, proprietario: 30, impostos: 15, investimentos: 15, reserva: 10, operacional: 20, educacao: 3, lazer: 2 } });
let n = 0;
const tx = (data, tipo, valor, desc, cat, conta = 'Nubank') => b.criar(`users/${uid}/transactions`, `s${++n}`, { tipo, valor, desc, cat, conta, data, obs: '', _ts: 1 });
const ops = [];
for (const m of ['2026-09', '2026-10', '2026-11', '2026-12']) {
  const k = Number(m.slice(5));
  ops.push(tx(`${m}-05`, 'Receita', 6500, 'Salário Empresa Modelo', 'Salário'), tx(`${m}-10`, 'Despesa', 1800, 'Imobiliária Modelo', 'Moradia'),
    tx(`${m}-03`, 'Despesa', 312.4 + k, 'Supermercado Bom Preço', 'Alimentação'), tx(`${m}-12`, 'Despesa', 287.9, 'Supermercado Bom Preço', 'Alimentação'), tx(`${m}-19`, 'Despesa', 198.35 + k * 3, 'Atacadão', 'Alimentação'),
    tx(`${m}-08`, 'Despesa', 64.9, 'iFood', 'Alimentação', 'Cartão Nubank'), tx(`${m}-14`, 'Despesa', 23.5 + k, 'Uber', 'Transporte', 'Cartão Nubank'), tx(`${m}-21`, 'Despesa', 180, 'Posto Central', 'Transporte'),
    tx(`${m}-15`, 'Despesa', 119.9, 'Internet Fibra', 'Contas da casa'), tx(`${m}-16`, 'Despesa', 55.9, 'Netflix', 'Assinaturas', 'Cartão Nubank'), tx(`${m}-18`, 'Despesa', 92.3, 'Farmácia Popular', 'Saúde'),
    tx(`${m}-22`, 'Despesa', 140 + k * 10, 'Cinema e jantar', 'Lazer', 'Cartão Nubank'), tx(`${m}-20`, 'Investimento', 480, 'Aplicação CDB', 'Outros', 'BTG'));
}
ops.push(tx('2026-11-25', 'Receita', 1200, 'Freelance site', 'Freelance'), tx('2026-12-23', 'Despesa', 310, 'Presentes de Natal', 'Compras', 'Cartão Nubank'), tx('2026-12-22', 'Despesa', 75.5, 'Loja 1234', 'Outros'));
const rec = (id, d) => b.criar(`users/${uid}/recorrentes`, id, { ...d, _ts: 1 });
ops.push(rec('r1', { tipo: 'Receita', valor: 6500, desc: 'Salário Empresa Modelo', cat: 'Salário', conta: 'Nubank', inicio: '2026-09-05', fim: '' }), rec('r2', { tipo: 'Despesa', valor: 1800, desc: 'Imobiliária Modelo', cat: 'Moradia', conta: 'Nubank', inicio: '2026-09-10', fim: '' }),
  rec('r3', { tipo: 'Despesa', valor: 99, desc: 'Academia', cat: 'Saúde', conta: 'Nubank', inicio: '2026-12-28', fim: '' }), rec('r4', { tipo: 'Despesa', valor: 250, desc: 'Plano de saúde', cat: 'Saúde', conta: 'Nubank', inicio: '2026-12-20', fim: '' }),
  b.criar(`users/${uid}/debts`, 'd1', { nome: 'Financiamento do carro', tipo: 'Financiamento', saldo: 18400, parcela: 890, taxa: 1.2, parcelas: 26, parcelasOriginais: 48, _ts: 1 }),
  b.criar(`users/${uid}/goals`, 'g1', { name: 'Reserva de emergência', target: 30000, current: 12500, date: '2027-12-31', cat: 'Reserva', _ts: 1 }),
  b.criar(`users/${uid}/investments`, 'i1', { nome: 'CDB Banco Modelo', classe: 'Renda Fixa', investido: 8000, atual: 8640, div: 0, data: '2026-01-10', _ts: 1 }));
await Promise.all(ops);
writeFileSync(saida, JSON.stringify({ email, senha, uid }));
console.log('ok', n, 'lançamentos, uid com', uid.length, 'letras');
