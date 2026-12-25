// Agente do WhatsApp do Profit First. Roda neste computador, ao lado da ponte do WhatsApp (whatsapp-bridge).
//   node agente/whats.mjs ligar                   faz o pareamento se ainda faltar e fica rodando (é o que "Ligar WhatsApp.cmd" chama)
//   node agente/whats.mjs parear                  só o pareamento: cria o robô, pede sua autorização no app e escolhe a conversa
//   node agente/whats.mjs                         fica rodando: lança o que você manda e responde consultas
//   node agente/whats.mjs frase "mercado 45,90"   mostra como uma frase é entendida, sem gravar nada
//   node agente/whats.mjs desligar                apaga a credencial do robô deste computador
// Lê só a conversa escolhida, e só mensagens posteriores ao pareamento. Nunca movimenta dinheiro.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { randomBytes, randomInt, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import * as c from '../js/core.mjs';
import { SITE } from '../js/config.mjs';
import { lerFrase } from '../js/frase.mjs';
import * as fb from './fb.mjs';
import { criarAgente, MARCA } from './nucleo.mjs';

// Credencial e estado ficam fora do repositório, na pasta do usuário.
const PASTA = process.env.PF_DIR || path.join(os.homedir(), '.profitfirst'), ARQ = path.join(PASTA, 'whats.json');
const leEstado = () => { try { return JSON.parse(fs.readFileSync(ARQ, 'utf8')); } catch { return {}; } };
function salvaEstado(e) {
  fs.mkdirSync(PASTA, { recursive: true }); fs.writeFileSync(`${ARQ}.tmp`, JSON.stringify(e, null, 1));
  try { fs.renameSync(`${ARQ}.tmp`, ARQ); } catch (erro) { fs.rmSync(`${ARQ}.tmp`, { force: true }); throw erro; } // a cópia de trabalho tem a credencial: não fica para trás
}
/** Uma porta local só para garantir um agente por vez; não atende nada. Devolve o servidor que segura a vez, ou false se outro agente está com ela. */
const pegaVez = () => new Promise(ok => { const s = net.createServer(x => x.destroy()); s.once('error', () => ok(false)).listen(Number(process.env.PF_TRAVA) || 8095, '127.0.0.1', () => ok(s)); });
/** Registro sem o texto das mensagens: só o que aconteceu. */
function log(msg) {
  const arq = path.join(PASTA, 'whats.log');
  fs.mkdirSync(PASTA, { recursive: true });
  try { if (fs.statSync(arq).size > 1e6) fs.renameSync(arq, `${arq}.1`); } catch { /* ainda não existe */ }
  fs.appendFileSync(arq, `${new Date().toISOString()} ${msg}\n`); console.log(msg);
}
const dorme = ms => new Promise(r => setTimeout(r, ms));
const fim4 = s => `…${String(s).split('@')[0].split(':')[0].slice(-4)}`;
const usuario = jid => String(jid).split('@')[0].split(':')[0];
/** Código que só esta janela mostra: 5 sorteados e 1 de conferência, para o app recusar erro de digitação antes de gravar. Quem confere o código inteiro é este programa. */
const novoCodigo = uid => { const s = randomBytes(3).toString('hex').slice(0, 5).toUpperCase(); return s + createHash('sha256').update(uid + s).digest('hex')[0].toUpperCase(); };
/** O robô ainda enxerga a conta do dono? Só a recusa do banco vale como "não" (false); sem resposta clara, como sem internet, devolve null. */
const acessa = (banco, dono) => banco.ler(`users/${dono}`).then(() => true, erro => (erro.status === 403 ? false : null));

// ── Ponte do WhatsApp (programa local que guarda as mensagens em SQLite e envia por HTTP) ──
const abrir = arq => { const db = new DatabaseSync(arq, { readOnly: true }); db.exec('PRAGMA busy_timeout = 3000'); return db; };
const quando = ts => new Date(String(ts).replace(' ', 'T')); // horário ilegível vira data inválida, e a mensagem não é lida
const local = url => ['127.0.0.1', 'localhost'].includes(new URL(url).hostname);
const viva = url => fetch(url, { signal: AbortSignal.timeout(3000), redirect: 'error' }).then(() => true, () => false);
async function posta(url, corpo, espera = 30e3) {
  if (!local(url)) throw new Error('A ponte tem de estar neste computador.'); // as respostas têm dados financeiros: só saem para 127.0.0.1
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(espera), redirect: 'error' }); // a ponte nunca redireciona: se redirecionar, não é ela
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) throw new Error(`a ponte recusou (${r.status})`);
  return j;
}
/** Pontes instaladas na pasta do usuário: [{ db, url }]. PF_PONTES="db|url;db|url" substitui a busca (usado nos testes). */
function pontes() {
  if (process.env.PF_PONTES) return process.env.PF_PONTES.split(';').map(x => { const [db, url] = x.split('|'); return { db, url }; });
  const r = [];
  const olha = (dir, nivel) => {
    let l; try { l = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of l) {
      if (!e.isDirectory() || e.name.startsWith('.') || ['node_modules', 'AppData'].includes(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.name === 'whatsapp-bridge' && fs.existsSync(path.join(p, 'store', 'messages.db'))) r.push(p); else if (nivel < 3) olha(p, nivel + 1);
    }
  };
  olha(os.homedir(), 1);
  return r.map(p => {
    let porta; try { porta = /startRESTServer\(client, messageStore, (\d+)\)/.exec(fs.readFileSync(path.join(p, 'main.go'), 'utf8'))?.[1]; } catch { /* sem o código-fonte: pergunta a porta */ }
    return { db: path.join(p, 'store', 'messages.db'), url: porta ? `http://127.0.0.1:${porta}` : '' };
  });
}
/** É a conversa do número com ele mesmo? Compara com o remetente e, na dúvida, com o número da própria ponte. */
function conversaPropria(ponte, m) {
  if (usuario(m.sender) === usuario(m.chat_jid)) return true;
  try {
    const db = abrir(path.join(path.dirname(ponte.db), 'whatsapp.db'));
    try {
      const cols = db.prepare('PRAGMA table_info(whatsmeow_device)').all().map(x => x.name);
      return db.prepare(`SELECT jid${cols.includes('lid') ? ', lid' : ''} FROM whatsmeow_device`).all().flatMap(x => [x.jid, x.lid]).filter(Boolean).map(usuario).includes(usuario(m.chat_jid));
    } finally { db.close(); }
  } catch { return false; }
}
/** Espera a frase do pareamento aparecer em alguma ponte. A busca pelo código é feita no banco: o texto das outras mensagens nem chega aqui. */
async function acharConversa(lista, frase, ate) {
  const alvo = c.norm(frase), inicio = Date.now() - 600e3, codigo = `%${frase.replace(/\D/g, '')}%`; // 10 minutos de folga: o relógio deste computador pode estar adiantado em relação ao do WhatsApp
  const dbs = lista.map(p => { const db = abrir(p.db); return { p, db, n: db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM messages').get().n }; });
  // Mensagem minha em conversa de outra pessoa: com duas pontes neste computador, a outra ponte vê a mesma mensagem chegando. Espera um pouco por ela antes de recusar.
  let alheia = null, voltas = 0;
  try {
    while (Date.now() < ate) {
      for (const x of dbs) for (const m of x.db.prepare('SELECT rowid AS n, id, chat_jid, sender, content, timestamp, is_from_me FROM messages WHERE rowid > ? AND content LIKE ? ORDER BY rowid').all(x.n, codigo)) {
        if (c.norm(m.content) !== alvo || +quando(m.timestamp) < inicio) continue; // sem horário legível também vale: o código acabou de ser sorteado
        if (!m.is_from_me || conversaPropria(x.p, m)) return { ponte: x.p, m };
        alheia ||= { ponte: x.p, m };
      }
      if (alheia && ++voltas > 3) break;
      await dorme(2000);
    }
    return alheia;
  } finally { for (const x of dbs) x.db.close(); }
}
async function ouvir(e, m) {
  const r = await posta(`${e.ponte.url}/api/download`, { message_id: m.id, chat_jid: e.ponte.chat }, 60e3);
  const arq = path.resolve(String(r.path || '')), loja = (path.dirname(e.ponte.db) + path.sep).toLowerCase();
  if (!arq.toLowerCase().startsWith(loja) || fs.statSync(arq).size > 600e3) return ''; // só áudio curto, e só de dentro da pasta da ponte
  const saida = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-voz-'));
  try { // o áudio é transcrito neste computador (Whisper); não sai daqui
    await promisify(execFile)(e.whisper || 'whisper', [arq, '--language', 'pt', '--model', e.modelo || 'small', '--output_format', 'txt', '--output_dir', saida, '--fp16', 'False', '--verbose', 'False'], { timeout: 180e3, windowsHide: true, cwd: saida }); // pasta atual vazia: o Windows procura o programa nela antes do PATH
    return fs.readFileSync(path.join(saida, `${path.parse(arq).name}.txt`), 'utf8').trim();
  } finally { fs.rmSync(saida, { recursive: true, force: true }); }
}

// ── Pareamento ──
/** Liga ou desliga o início junto com o Windows (um atalho .vbs na pasta Inicializar, sem janela). */
function comWindows(liga) {
  const arq = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'profitfirst-whatsapp.vbs');
  if (!liga) return fs.rmSync(arq, { force: true });
  // UTF-16 com marca: o Windows Script Host não lê UTF-8, e o caminho pode ter acento (nome do usuário, pasta do projeto).
  fs.writeFileSync(arq, `\ufeff' Liga o agente do WhatsApp do Profit First sem janela. Para parar de iniciar sozinho, apague este arquivo.\r\nCreateObject("WScript.Shell").Run """${process.execPath}"" --disable-warning=ExperimentalWarning ""${fileURLToPath(import.meta.url)}""", 0, False\r\n`, 'utf16le');
}
async function parear() {
  const rl = readline.createInterface({ input: process.stdin }), linhas = rl[Symbol.asyncIterator]();
  const diz = s => console.log(s), sim = async q => { process.stdout.write(`${q} (s/N) `); return /^s/i.test(((await linhas.next()).value || '').trim()); };
  const texto = async q => { process.stdout.write(`${q} `); return ((await linhas.next()).value || '').trim(); };
  const e = leEstado();
  try {
    diz(`\nAgente do WhatsApp do Profit First\n
O que vai acontecer:
1. Crio uma conta de robô no seu Profit First. Ela lê suas finanças e adiciona lançamentos.
   Não altera nem apaga o que já existe (só o que ela mesma lançou) e nunca mexe em dinheiro.
2. Abro o app para você autorizar o robô. Sem a sua autorização ele não enxerga nada.
3. Você manda um código no WhatsApp, na conversa que quer usar. Passo a ler só essa conversa,
   e só o que chegar a partir de agora. Para achar o código, procuro por ele nas mensagens
   novas, sem ler nem guardar as outras. As respostas saem pela ponte do WhatsApp deste computador.
A credencial do robô fica em ${ARQ}\n`);
    if (!await sim('Continuar?')) return;

    // Robô novo a cada pedido de autorização: a credencial e o código de um pedido antigo, ou de um robô desligado no app, nunca voltam a valer.
    const nova = async () => {
      const email = `pf-robo-${randomBytes(8).toString('hex')}@example.com`, senha = randomBytes(24).toString('base64url'), uid = (await fb.criarConta(email, senha)).localId;
      e.robo = { email, senha, uid, codigo: novoCodigo(uid) }; delete e.dono; delete e.ponte; salvaEstado(e);
    };
    // Regras antigas no banco: o pedido que ficou pelo caminho basta para dar o aviso, sem criar uma conta de robô a cada tentativa.
    if (e.robo && !e.dono) await fb.banco(fb.sessao(e.robo.email, e.robo.senha)).ler(`robos/${e.robo.uid}`).catch(erro => { if (erro.status === 403) throw erro; });
    // false: o robô foi desligado no app, ou a conta passou a apontar para outro. Com o acesso em dia nada é regravado aqui: um agente rodando só para quando o pareamento novo termina.
    if (!e.robo || !e.dono || await acessa(fb.banco(fb.sessao(e.robo.email, e.robo.senha)), e.dono) === false) await nova();
    if (!/^[A-Za-z0-9]{10,128}$/.test(e.robo.uid)) return diz('O identificador do robô está estranho. Rode "node agente/whats.mjs desligar" e comece de novo.'); // ele entra num endereço e numa linha de comando
    if (!e.dono) {
      const banco = fb.banco(fb.sessao(e.robo.email, e.robo.senha)), aut = () => banco.ler(`robos/${e.robo.uid}`);
      let a = await aut(); // com as regras antigas do banco esta leitura já é recusada: o aviso certo sai antes de pedir qualquer coisa
      const url = `${fb.EMULADOR ? 'http://localhost:5173/' : SITE}#robo=${e.robo.uid}`;
      diz(`\nAbra este endereço e entre na sua conta:\n  ${url}\n\nO app vai pedir este código:  ${e.robo.codigo.replace(/(...)(...)/, '$1-$2')}\n`);
      if (process.platform === 'win32' && !process.env.PF_SEM_NAVEGADOR) execFile(process.env.ComSpec || 'cmd.exe', ['/c', 'start', '', url], () => {});
      for (const ate = Date.now() + 10 * 60e3; !a && Date.now() < ate;) { await dorme(3000); a = await aut(); }
      if (!a) return diz('Não recebi a autorização em 10 minutos. Rode de novo quando quiser.');
      // O endereço do pedido não é segredo; o código é. Uma autorização sem ele não foi dada por quem está vendo esta janela, e a conta de outra pessoa não vira a dona deste robô.
      if (a.codigo !== e.robo.codigo) return diz('Chegou uma autorização sem o código desta janela, e eu não vou usar. Rode de novo: crio um pedido novo.');
      e.dono = a.dono; salvaEstado(e);
    }
    diz('Autorizado. Vale até você tocar em "Desligar robô", no app, mesmo que a escolha da conversa não termine.');

    const lista = pontes();
    if (!lista.length) return diz('Não achei nenhuma ponte do WhatsApp (pasta whatsapp-bridge com store/messages.db) neste computador.');
    const frase = `finanças ${randomInt(100000, 999999)}`;
    diz(`\nAgora, no WhatsApp, mande esta mensagem na conversa que você quer usar:\n\n  ${frase}\n
Pode ser a conversa com você mesmo ou a conversa com o outro número ligado a este computador.
A ponte do número que recebe a mensagem precisa estar ligada. Espero 5 minutos.\n`);
    const achou = await acharConversa(lista, frase, Date.now() + 5 * 60e3);
    if (!achou) return diz('Não vi a mensagem chegar. Confira se a ponte do WhatsApp está ligada e rode de novo.');
    const { ponte, m } = achou, deMim = m.is_from_me ? 1 : 0;
    if (String(m.chat_jid).endsWith('@g.us')) return diz('Essa conversa é um grupo: todos veriam as respostas. Use uma conversa só sua.');
    if (deMim && !conversaPropria(ponte, m)) return diz('Essa mensagem foi mandada para outra pessoa. Mande o código na conversa com você mesmo, ou a partir do seu outro número.');
    if (!deMim && !await sim(`Recebi o código do número ${fim4(m.sender)}. É você?`)) return;
    if (!ponte.url) ponte.url = `http://127.0.0.1:${await texto('Em que porta essa ponte atende? (exemplo: 8080)')}`;
    if (!local(ponte.url) || !await viva(ponte.url)) return diz(`A ponte em ${ponte.url} não respondeu. Ligue a ponte e rode de novo.`);
    // A mensagem do código entra como já vista (a ponte pode regravá-la mais tarde), e nada do pareamento anterior vale na conversa nova.
    // "desde" é o horário dela no WhatsApp, não o deste computador: com o relógio daqui adiantado, o que você mandasse logo depois seria tido como antigo.
    Object.assign(e, { ponte: { db: ponte.db, url: ponte.url, chat: m.chat_jid, remetente: m.sender, deMim }, desde: +quando(m.timestamp) || Date.now() - 1000, fila: m.n, filaId: m.id, vistos: [m.id], desfazer: [], pendente: null, confuso: 0 });
    salvaEstado(e);
    await posta(`${ponte.url}/api/send`, { recipient: m.chat_jid, message: `${MARCA} Profit First ligado nesta conversa.\nPara lançar: mercado 45,90\nPara ver tudo o que eu entendo: ajuda\nErrou? Mande: apagar` });
    diz(`Conversa escolhida${deMim ? ' (com você mesmo: fico calado quando não entendo, para não atrapalhar suas anotações)' : ''}.`);

    e.semanal = await sim('Quer receber o resumo da semana toda segunda-feira?'); salvaEstado(e);
    if (process.platform === 'win32') { const liga = await sim('Ligar o agente sozinho quando o Windows iniciar?'); comWindows(liga); if (liga) diz('Combinado. A ponte do WhatsApp também precisa iniciar junto.'); }
    diz('\nPronto. O agente só responde enquanto estiver ligado: deixe esta janela aberta, ou dê dois cliques em "Ligar WhatsApp.cmd" quando quiser usar.');
  } finally { rl.close(); }
}

// ── Execução ──
const CODIGO = /^financas \d{6}$/; // a frase do pareamento nunca é lançamento, nem quando outro pareamento é feito nesta conversa com o agente rodando
/** Hora da última gravação do estado. 0: o arquivo não existe. -1: não deu para olhar agora, e isso não prova nada. */
const carimbo = () => { try { return fs.statSync(ARQ).mtimeMs; } catch (erro) { return erro.code === 'ENOENT' ? 0 : -1; } };
async function rodar(esperaVez = 0) {
  let meu = carimbo();
  const e = leEstado();
  if (!e.robo || !e.dono || !e.ponte) return console.log('Ainda não está ligado. Rode:  node agente/whats.mjs parear');
  if (!local(e.ponte.url)) throw new Error('A ponte tem de estar neste computador.');
  // Depois de um pareamento novo o agente antigo para sozinho em até 5 segundos: espera por ele.
  let vez = await pegaVez();
  for (const ate = Date.now() + esperaVez; !vez && Date.now() < ate;) { await dorme(1000); vez = await pegaVez(); }
  if (!vez) return console.log('O agente já está rodando.');
  // O arquivo de estado mudou sem ser por aqui: outro pareamento, ou "desligar". Este agente para, em vez de regravar por cima o pareamento antigo e a credencial apagada.
  const aindaMeu = () => {
    const agora = carimbo();
    if (agora === -1) return;
    if (meu === -1) meu = agora; // a leitura depois da última gravação falhou: fica com a primeira que der certo
    else if (agora !== meu) { log('O pareamento foi refeito ou apagado em outra janela. Parei.'); process.exit(0); }
  };
  const salvar = () => { aindaMeu(); salvaEstado(e); meu = carimbo(); };
  const banco = fb.banco(fb.sessao(e.robo.email, e.robo.senha)), enviar = t => posta(`${e.ponte.url}/api/send`, { recipient: e.ponte.chat, message: t });
  const agente = criarAgente({
    banco, dono: e.dono, estado: e, salvar, quieto: !!e.ponte.deMim, enviar,
    // O erro do Whisper traz a linha de comando, com o caminho do áudio: só o motivo vai para o registro.
    ouvir: m => ouvir(e, m).catch(erro => { log(`áudio não transcrito: ${erro.cmd ? (erro.killed ? 'tempo esgotado' : `o Whisper falhou (${erro.code})`) : String(erro.code || erro.message).slice(0, 80)}`); return ''; }),
  });
  log(`Agente ligado na conversa ${fim4(e.ponte.chat)}.`);
  const ligado = Date.now();
  for (let db, espera = 5000; ;) {
    try {
      aindaMeu();
      db ||= abrir(e.ponte.db);
      await agente.entregar(); // resposta que a ponte não aceitou na volta anterior
      // A última mensagem lida sumiu ou voltou para trás: o banco da ponte foi recriado (WhatsApp pareado de novo) e a posição guardada não vale mais.
      if (e.filaId && !(db.prepare('SELECT rowid AS n FROM messages WHERE id = ? AND chat_jid = ?').get(e.filaId, e.ponte.chat)?.n >= e.fila)) { log('O banco da ponte foi recriado: volto a ler do começo.'); e.fila = 0; delete e.filaId; }
      // Quando o WhatsApp é pareado de novo, a ponte regrava o histórico da mensagem mais nova para a mais velha. A leva é tratada na ordem em que as mensagens foram mandadas:
      // senão um "apagar" seria obedecido antes do lançamento a que se refere, e o que foi mandado dias antes da mais nova seria tido como antigo.
      // A posição só anda quando a leva termina. Se ela cair no meio, é relida: o que já foi tratado está em "vistos" (os 500 últimos tratados; antiga e repetida não entram na conta).
      const lote = db.prepare('SELECT rowid AS n, id, sender, content, timestamp, is_from_me, media_type FROM messages WHERE chat_jid = ? AND rowid > ? ORDER BY rowid LIMIT 5000').all(e.ponte.chat, e.fila || 0);
      const fim = lote.at(-1);
      for (const m of lote) m.q = quando(m.timestamp);
      lote.sort((a, b) => (+a.q || 0) - (+b.q || 0) || a.n - b.n);
      let respondeu = false;
      for (const m of lote) {
        aindaMeu();
        const q = m.q; // só o remetente do pareamento, e nada anterior a ele
        try {
          if (!!m.is_from_me === !!e.ponte.deMim && (e.ponte.deMim || m.sender === e.ponte.remetente) && +q >= e.desde && !CODIGO.test(c.norm(m.content))
            && await agente.mensagem({ id: m.id, texto: m.content, audio: m.media_type === 'audio', quando: q })) { respondeu = true; log('mensagem respondida'); }
        } catch (erro) { // recusa que não muda se tentar de novo: avisa e segue, para uma mensagem não travar as seguintes
          if (![400, 403].includes(erro.status) || await acessa(banco, e.dono) !== true) throw erro; // sem acesso à conta não é este lançamento que está errado: o laço de fora para o agente
          log(`lançamento recusado pelo banco (${erro.status})`); (e.respostas ||= []).push(Math.min(+q, Date.now())); respondeu = true; // conta para o freio de respostas por hora
          (e.vistos ||= []).push(m.id); // se a leva for relida, esta mensagem não é tentada nem avisada de novo
          await enviar(`${MARCA} Não consegui gravar esse lançamento. Lance pelo app.`).catch(() => {});
        }
      }
      if (fim) { e.fila = fim.n; e.filaId = fim.id; salvar(); }
      const agora = new Date();
      // O resumo espera a fila esvaziar e dois minutos de agente ligado: ligando junto com a ponte, as mensagens do fim de semana ainda estão chegando.
      if (e.semanal && lote.length < 5000 && Date.now() - ligado > 120e3 && (agora.getDay() !== 1 || agora.getHours() >= 8) && await agente.semanal(c.isoLocal(agora))) log('resumo da semana enviado');
      espera = lote.length === 5000 && !respondeu ? 0 : 5000; // leva cheia só de mensagens já vistas (releitura depois de banco recriado): segue sem esperar
    } catch (erro) {
      log(`erro ${erro.status || ''}: ${String(erro.message).slice(0, 150)}`);
      if (erro.status === 403) { log('O banco recusou o robô: ele foi desligado no app, ou as regras do banco ainda não foram publicadas. Parei. Para ligar de novo, abra "Ligar WhatsApp.cmd".'); process.exit(1); }
      try { db?.close(); } catch { /* já fechado */ }
      db = null; espera = Math.min(Math.max(espera, 5000) * 2, 300e3);
    }
    for (let resta = espera; resta > 0; resta -= 5000) { await dorme(Math.min(resta, 5000)); aindaMeu(); } // mesmo esperando muito depois de um erro, para em 5 segundos quando o pareamento muda
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2], pronto = () => { const e = leEstado(); return e.robo && e.dono && e.ponte; };
  // O dono desligou o robô no app: "ligar" pede a autorização de novo. Sem resposta clara do banco (sem internet), segue e deixa o agente tratar.
  const autorizado = async () => { const { robo, dono } = leEstado(); return await acessa(fb.banco(fb.sessao(robo.email, robo.senha)), dono) !== false; };
  try {
    if (cmd === 'ligar') {
      let ok = pronto() && await autorizado(), pareou = false;
      if (!ok) { await parear(); pareou = true; ok = pronto() && await autorizado(); }
      if (ok) await rodar(pareou ? 8000 : 0);
    }
    else if (cmd === 'parear') await parear();
    else if (cmd === 'frase') console.log(JSON.stringify(lerFrase(process.argv.slice(3).join(' ')), null, 1));
    else if (cmd === 'desligar') {
      // Um agente rodando pode gravar o estado no mesmo instante e trazer o arquivo de volta: apaga de novo até ele sair (ele nota em até 5 segundos).
      const apaga = () => { fs.rmSync(ARQ, { force: true }); fs.rmSync(`${ARQ}.tmp`, { force: true }); };
      apaga();
      let livre = await pegaVez();
      for (let i = 0; !livre && i < 20; i++) { await dorme(500); apaga(); livre = await pegaVez(); }
      apaga(); // com a vez na mão nenhum agente está rodando: esta é a definitiva
      if (livre) livre.close();
      if (process.platform === 'win32') comWindows(false);
      console.log('Credencial apagada deste computador. Se o agente estava rodando, ele para em alguns segundos. No app, abra Agente e toque em "Desligar robô" para cancelar a autorização.');
    }
    else if (!cmd) await rodar();
    else console.log('Use: node agente/whats.mjs [ligar | parear | frase "texto" | desligar]');
  } catch (erro) { // quem só deu dois cliques lê uma frase, não uma pilha de erro
    console.log(erro.status === 403 ? 'O banco recusou o acesso: as regras novas do banco de dados (firestore.rules) ainda não foram publicadas. Publique as regras e abra de novo.' : `Não deu certo: ${erro.message === 'fetch failed' ? 'sem conexão com a internet' : String(erro.message).slice(0, 200)}`);
    process.exitCode = 1;
  }
}
