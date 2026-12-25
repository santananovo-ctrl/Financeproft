// Cliente mínimo do Firebase por HTTP para o robô: login e Firestore. Sem dependências.
import { FIREBASE } from '../js/config.mjs';

// PF_EMULADOR=1: fala só com o emulador local. Os testes nunca tocam nos dados reais.
export const EMULADOR = process.env.PF_EMULADOR === '1';
const PROJETO = EMULADOR ? 'demo-profitfirst' : FIREBASE.projectId, CHAVE = EMULADOR ? 'teste' : FIREBASE.apiKey;
const AUTH = `${EMULADOR ? 'http://127.0.0.1:9099/' : 'https://'}identitytoolkit.googleapis.com/v1`;
const DOCS = `${EMULADOR ? 'http://127.0.0.1:8080' : 'https://firestore.googleapis.com'}/v1/projects/${PROJETO}/databases/(default)/documents`;

async function pede(url, opt = {}) {
  const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(20000) }), j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error?.message || `HTTP ${r.status}`), { status: r.status });
  return j;
}
const posta = (url, corpo, cab) => pede(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...cab }, body: JSON.stringify(corpo) });

export const criarConta = (email, senha) => posta(`${AUTH}/accounts:signUp?key=${CHAVE}`, { email, password: senha, returnSecureToken: true });
export const entrar = (email, senha) => posta(`${AUTH}/accounts:signInWithPassword?key=${CHAVE}`, { email, password: senha, returnSecureToken: true });
/** Devolve uma função que entrega um token válido, entrando de novo antes de ele vencer (dura 1 hora). */
export function sessao(email, senha) {
  let token, ate = 0;
  return async () => { if (Date.now() > ate) { token = (await entrar(email, senha)).idToken; ate = Date.now() + 50 * 60e3; } return token; };
}

// O Firestore por HTTP quer cada valor com o tipo ao lado.
const paraValor = v => v == null ? { nullValue: null } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : typeof v === 'string' ? { stringValue: v } : Array.isArray(v) ? { arrayValue: { values: v.map(paraValor) } } : { mapValue: { fields: campos(v) } };
const campos = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, paraValor(v)]));
const deValor = v => 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? v.doubleValue : 'booleanValue' in v ? v.booleanValue
  : 'arrayValue' in v ? (v.arrayValue.values || []).map(deValor) : 'mapValue' in v ? deDoc(v.mapValue) : null;
const deDoc = d => Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, deValor(v)]));

/** `token` é uma função que devolve o token da vez. Caminhos sem barra inicial: users/abc/transactions. */
export function banco(token) {
  const cab = async () => ({ Authorization: `Bearer ${await token()}` });
  return {
    async ler(caminho) { try { return deDoc(await pede(`${DOCS}/${caminho}`, { headers: await cab() })); } catch (e) { if (e.status === 404) return null; throw e; } },
    async listar(caminho) {
      const r = []; let pagina = '';
      do {
        const j = await pede(`${DOCS}/${caminho}?pageSize=300${pagina && `&pageToken=${encodeURIComponent(pagina)}`}`, { headers: await cab() });
        r.push(...(j.documents || []).map(d => ({ ...deDoc(d), id: d.name.split('/').pop() }))); pagina = j.nextPageToken;
      } while (pagina);
      return r;
    },
    /** Só cria: se o id já existe, falha com status 409. */
    async criar(caminho, id, dados) { return posta(`${DOCS}/${caminho}?documentId=${encodeURIComponent(id)}`, { fields: campos(dados) }, await cab()); },
    async apagar(caminho) { return pede(`${DOCS}/${caminho}`, { method: 'DELETE', headers: await cab() }); },
  };
}
