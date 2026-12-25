// Teste de ponta a ponta do agente do WhatsApp contra o emulador, com uma ponte de mentira.
// uso (com os emuladores ligados):
//   PF_EMULADOR=1 node tests/e2e/seed.mjs . <seed.json>
//   PF_EMULADOR=1 node tests/e2e/whats.mjs . <modo: proprio|outro|duas|grupo|alheio|intruso> <porta livre> <pasta de trabalho> <seed.json> <audio.ogg> [auto]
// "duas" é o pareamento com duas pontes neste computador (a do número que manda e a do que recebe); usa também a porta seguinte + 1.
// "intruso" é a autorização gravada por quem não viu o código da janela: o programa não pode usar.
// A pasta de trabalho é apagada e recriada: o nome dela precisa ter "e2e".
// O áudio é qualquer .ogg curto dizendo "mercado duzentos e trinta e quatro e cinquenta no cartão nubank" (precisa do Whisper instalado).
// Nada aqui toca no WhatsApp nem nos dados de verdade: a ponte e as mensagens são inventadas, e o banco é o emulador.
// O início com o Windows também não é tocado: pareamento e "desligar" rodam com APPDATA apontando para a pasta de trabalho.
// Sem "auto", a autorização é feita à mão na tela do app (o endereço e o código aparecem na saída).
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';

const [repo, modo, portaTxt, pasta, seedArq, audio, auto] = process.argv.slice(2), porta = Number(portaTxt);
const fb = await import(pathToFileURL(path.join(repo, 'agente/fb.mjs')));
const { idDe } = await import(pathToFileURL(path.join(repo, 'agente/nucleo.mjs')));
assert.ok(fb.EMULADOR, 'só roda contra o emulador');
const seed = JSON.parse(fs.readFileSync(seedArq, 'utf8')), token = fb.sessao(seed.email, seed.senha), dono = fb.banco(token);
/** Grava só o campo `robo` da configuração do dono, como o app faz ao autorizar e ao desligar. */
const apontar = async robo => assert.ok((await fetch(`http://127.0.0.1:8080/v1/projects/demo-profitfirst/databases/(default)/documents/users/${seed.uid}?updateMask.fieldPaths=robo`,
  { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token()}` }, body: JSON.stringify({ fields: { robo: { stringValue: robo } } }) })).ok, 'gravar a configuração do dono');
const dorme = ms => new Promise(r => setTimeout(r, ms)), diz = s => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);

// Ponte de mentira: mesmo esquema de tabelas e mesmas rotas da ponte de verdade.
assert.match(path.basename(path.resolve(pasta)), /e2e/i, 'a pasta de trabalho é apagada: o nome dela precisa ter "e2e"');
fs.rmSync(pasta, { recursive: true, force: true });
const loja = path.join(pasta, 'ponte', 'whatsapp-bridge', 'store'), estadoDir = path.join(pasta, 'estado');
fs.mkdirSync(loja, { recursive: true });
const db = new DatabaseSync(path.join(loja, 'messages.db')); db.exec('PRAGMA busy_timeout = 5000'); // a ponte de verdade também espera quem está lendo
const ESQUEMA = `CREATE TABLE chats (jid TEXT PRIMARY KEY, name TEXT, last_message_time TIMESTAMP);
  CREATE TABLE messages (id TEXT, chat_jid TEXT, sender TEXT, content TEXT, timestamp TIMESTAMP, is_from_me BOOLEAN, media_type TEXT, filename TEXT, url TEXT, media_key BLOB, file_sha256 BLOB, file_enc_sha256 BLOB, file_length INTEGER, PRIMARY KEY (id, chat_jid));`;
db.exec(ESQUEMA);
const aparelho = (pastaLoja, jid, lid) => { const d = new DatabaseSync(path.join(pastaLoja, 'whatsapp.db')); d.exec(`CREATE TABLE whatsmeow_device (jid TEXT PRIMARY KEY, lid TEXT); INSERT INTO whatsmeow_device VALUES ('${jid}', '${lid}')`); d.close(); };
aparelho(loja, '5511900000001:12@s.whatsapp.net', '99000000000001:12@lid');
const EU = '99000000000001', OUTRO = '5511900000002', ESTRANHO = '5511900000003';
const CONVERSA = { proprio: `${EU}@lid`, outro: `${OUTRO}@s.whatsapp.net`, duas: `${OUTRO}@s.whatsapp.net`, grupo: '120363000000000001@g.us', alheio: `${ESTRANHO}@s.whatsapp.net` }[modo];
// Modo "duas": o número que manda o código também tem ponte neste computador, e ela vem primeiro na lista. Para ela a mensagem é "minha, para outra pessoa".
const loja2 = path.join(pasta, 'ponte2', 'whatsapp-bridge', 'store'); let db2;
if (modo === 'duas') { fs.mkdirSync(loja2, { recursive: true }); db2 = new DatabaseSync(path.join(loja2, 'messages.db')); db2.exec(ESQUEMA); aparelho(loja2, `${OUTRO}:3@s.whatsapp.net`, '99000000000002:3@lid'); }
const deMim = modo === 'proprio' || modo === 'alheio' ? 1 : 0, remetente = deMim ? EU : OUTRO;
const hora = (d = new Date()) => { const p = n => String(n).padStart(2, '0'), z = -d.getTimezoneOffset(); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${z < 0 ? '-' : '+'}${p(Math.abs(z) / 60 | 0)}:${p(Math.abs(z) % 60)}`; };
let seq = 0;
function chega(texto, o = {}) {
  const id = o.id || `MSG${modo}${Date.now()}${++seq}`;
  db.prepare('INSERT OR REPLACE INTO messages (id, chat_jid, sender, content, timestamp, is_from_me, media_type) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, o.chat || CONVERSA, o.sender || remetente, texto, hora(o.quando), o.deMim ?? deMim, o.midia || '');
  return id;
}
const enviados = []; let recusar = 0;
const servidor = http.createServer((req, res) => {
  let corpo = ''; req.on('data', x => { corpo += x; }); req.on('end', () => {
    const j = JSON.parse(corpo || '{}'); res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/send') {
      if (recusar-- > 0) { res.statusCode = 500; return res.end(JSON.stringify({ success: false, message: 'fora do ar' })); }
      enviados.push(j); return res.end(JSON.stringify({ success: true, message: 'ok' }));
    }
    if (req.url === '/api/download') {
      const dir = path.join(loja, j.chat_jid.replace(/:/g, '_')), arq = path.join(dir, 'audio_teste.ogg');
      fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(audio, arq);
      return res.end(JSON.stringify({ success: true, message: 'ok', filename: 'audio_teste.ogg', path: arq }));
    }
    res.statusCode = 404; res.end('{}');
  });
}).listen(porta, '127.0.0.1');
const ate = async (cond, ms, oque) => { for (const fim = Date.now() + ms; Date.now() < fim; await dorme(300)) { const v = await cond(); if (v) return v; } throw new Error(`esperei demais: ${oque}`); };
const resposta = (n, ms = 20e3) => ate(() => enviados[n]?.message, ms, `resposta ${n}`);
const limpo = s => String(s).replace(/\u00a0/g, ' ');

const env = { ...process.env, PF_EMULADOR: '1', PF_DIR: estadoDir, PF_PONTES: `${db2 ? `${path.join(loja2, 'messages.db')}|http://127.0.0.1:${porta + 2};` : ''}${path.join(loja, 'messages.db')}|http://127.0.0.1:${porta}`, PF_SEM_NAVEGADOR: '1', PF_TRAVA: String(porta + 1) };
// Só o agente rodando (sem argumentos) fica com o APPDATA de verdade, porque o Whisper pode precisar dele; os comandos que mexem no início com o Windows recebem uma pasta daqui.
const roda = (...args) => spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(repo, 'agente/whats.mjs'), ...args], { env: args.length ? { ...env, APPDATA: path.join(pasta, 'appdata') } : env, stdio: ['pipe', 'pipe', 'pipe'] });
const arqEstado = path.join(estadoDir, 'whats.json'), lerEstado = () => JSON.parse(fs.readFileSync(arqEstado, 'utf8'));
const saiu = proc => new Promise(r => proc.on('exit', r)), linhaDe = id => db.prepare('SELECT rowid AS n FROM messages WHERE id = ?').get(id).n;

/** Responde às perguntas do pareamento como a pessoa faria, e devolve um leitor da saída. `consente`: grava a autorização direto no banco, como dono (com `codigo` no lugar do que a janela mostrou, se vier). */
function conduz(p, { consente, codigo, aoPedir } = {}) {
  let saida = ''; const feito = new Set();
  const uma = (re, f) => { const m = re.exec(saida); if (m && !feito.has(re.source)) { feito.add(re.source); f(m); } };
  p.stderr.on('data', x => process.stderr.write(x));
  p.stdout.on('data', x => {
    saida += x;
    uma(/Continuar\? \(s\/N\)/, () => p.stdin.write('s\n'));
    uma(/(http\S+#robo=(\w+))[^]*pedir este código:\s+(\S+)/, async m => {
      diz(`ABRIR: ${m[1]}  CODIGO: ${m[3]}`); aoPedir?.();
      if (consente) { await apontar(m[2]); await dono.criar('robos', m[2], { dono: seed.uid, criado: Date.now(), codigo: codigo || m[3].replace('-', '') }); diz('autorizado direto no banco, como dono'); }
    });
    uma(/\n\s+(finanças \d{6})\n/, async m => {
      chega(m[1], { chat: `${ESTRANHO}@s.whatsapp.net`, sender: ESTRANHO, deMim: 0, quando: new Date(Date.now() - 3600e3) }); // código velho em outra conversa: não vale
      chega('finanças 000000 nada a ver', { chat: `${ESTRANHO}@s.whatsapp.net`, sender: ESTRANHO, deMim: 0 });
      await dorme(2500);
      if (db2) { db2.prepare('INSERT INTO messages (id, chat_jid, sender, content, timestamp, is_from_me, media_type) VALUES (?, ?, ?, ?, ?, 1, ?)').run('COD2', '5511900000001@s.whatsapp.net', OUTRO, m[1], hora(), ''); await dorme(3000); }
      chega(m[1].toUpperCase()); diz(`código mandado na conversa (${modo})`);
    });
    uma(/É você\? \(s\/N\)/, () => p.stdin.write('s\n'));
    uma(/toda segunda-feira\? \(s\/N\)/, () => p.stdin.write('n\n'));
    uma(/Windows iniciar\? \(s\/N\)/, () => p.stdin.write('n\n'));
  });
  return () => saida;
}

try {
  // ── Pareamento ──
  const p = roda('parear'), saida = conduz(p, { consente: auto || modo === 'intruso', codigo: modo === 'intruso' && 'ZZZZZZ' });
  await Promise.race([saiu(p), dorme(11 * 60e3).then(() => { throw new Error('pareamento não terminou'); })]);
  if (modo === 'intruso') {
    const e = lerEstado();
    assert.match(saida(), /sem o código desta janela/); assert.doesNotMatch(saida(), /Autorizado\./); assert.ok(e.robo && !e.dono && !e.ponte); assert.equal(enviados.length, 0);
    await dono.apagar(`robos/${e.robo.uid}`); await apontar('');
    diz('OK autorização sem o código da janela não é usada'); process.exit(0);
  }
  if (modo === 'grupo') { assert.match(saida(), /é um grupo/); assert.equal(enviados.length, 0); assert.ok(!lerEstado().ponte); diz('OK grupo recusado'); process.exit(0); }
  if (modo === 'alheio') { assert.match(saida(), /mandada para outra pessoa/); assert.equal(enviados.length, 0); assert.ok(!lerEstado().ponte); diz('OK conversa de outra pessoa recusada'); process.exit(0); }
  assert.match(saida(), /Pronto\./, saida().slice(-600));
  const e = lerEstado();
  assert.deepEqual([e.ponte.chat, e.ponte.remetente, e.ponte.deMim, e.dono], [CONVERSA, remetente, deMim, seed.uid]);
  assert.deepEqual([enviados.length, enviados[0].recipient], [1, CONVERSA]); assert.match(enviados[0].message, /^🤖 Profit First ligado/);
  assert.equal((await dono.ler(`robos/${e.robo.uid}`)).dono, seed.uid);
  assert.ok(e.ponte.url.endsWith(`:${porta}`) && e.filaId && e.vistos.length === 1, 'ponte que recebeu a mensagem, com o código marcado como visto');
  diz('OK pareamento');
  if (modo === 'duas') { diz('OK duas pontes neste computador: ficou com a que recebeu a mensagem'); process.exit(0); }

  // ── Agente rodando ──
  let a = roda(); a.stdout.on('data', x => process.stdout.write(`  agente: ${x}`)); a.stderr.on('data', x => process.stderr.write(x));
  const doc = id => dono.ler(`users/${seed.uid}/transactions/${idDe(id)}`);
  await dorme(1500);
  const segundo = roda(); let s2 = ''; segundo.stdout.on('data', x => { s2 += x; }); await new Promise(r => segundo.on('exit', r));
  assert.match(s2, /já está rodando/); diz('OK só um agente por vez');

  // O que não é para ler: outra conversa, outro remetente, mensagem antiga, a própria resposta.
  chega('uber 11', { chat: `${ESTRANHO}@s.whatsapp.net`, sender: ESTRANHO, deMim: 0 });
  chega('uber 12', deMim ? { deMim: 0, sender: ESTRANHO } : { sender: ESTRANHO });
  chega('uber 13', { quando: new Date(Date.now() - 86400e3) });
  chega('🤖 ✔ Despesa de R$ 14,00 · Uber');
  const m1 = chega('mercado 45,90');
  assert.match(limpo(await resposta(1)), /^🤖 ✔ Despesa de R\$ 45,90 · Mercado · Alimentação · hoje/);
  assert.deepEqual((({ tipo, valor, desc, cat, conta, via }) => [tipo, valor, desc, cat, conta, via])(await doc(m1)), ['Despesa', 45.9, 'Mercado', 'Alimentação', 'Nubank', 'whatsapp']);
  diz('OK lançamento por texto, e nada do que devia ser ignorado virou lançamento');

  chega('Quanto gastei com mercado?');
  assert.match(limpo(await resposta(2)), /^🤖 Gasto com “mercado” em .*: \*R\$ [\d.,]+\* em \d+ lançamento/);
  diz(`OK consulta: ${limpo(enviados[2].message).split('\n')[0]}`);

  const m3 = chega('', { midia: 'audio' });
  const r3 = limpo(await resposta(3, 120e3));
  assert.match(r3, /^🤖 Ouvi: “[^”]+”\n✔ Despesa de R\$ 234,50 · Mercado · Alimentação · hoje · Cartão Nubank/);
  assert.equal((await doc(m3)).valor, 234.5); diz('OK áudio transcrito aqui mesmo e lançado');

  chega('apagar');
  assert.match(limpo(await resposta(4)), /^🤖 Apaguei: Mercado −R\$ 234,50$/); assert.equal(await doc(m3), null); assert.ok(await doc(m1));
  diz('OK apagar desfaz só o último do robô');

  chega('lembrar de ligar pro banco');
  if (deMim) { await dorme(8000); assert.equal(enviados.length, 5); diz('OK conversa comigo mesmo: calado no que não entende'); }
  else { assert.match(await resposta(5), /^🤖 Não entendi/); diz('OK outro número: avisa que não entendeu'); }
  const n = enviados.length;

  // Queda logo depois de gravar e antes de anotar: a mensagem é refeita, mas não duplica o lançamento.
  const antes = (await dono.listar(`users/${seed.uid}/transactions`)).length;
  a.kill(); await new Promise(r => a.on('exit', r));
  const est = lerEstado(), linha = db.prepare('SELECT rowid AS n FROM messages WHERE id = ?').get(m1).n;
  fs.writeFileSync(path.join(estadoDir, 'whats.json'), JSON.stringify({ ...est, fila: linha - 1, vistos: est.vistos.filter(x => x !== m1) }));
  a = roda(); a.stdout.on('data', x => process.stdout.write(`  agente: ${x}`));
  assert.match(limpo(await resposta(n)), /^🤖 ✔ Despesa de R\$ 45,90 · Mercado/);
  await dorme(7000); assert.equal(enviados.length, n + 1, 'as outras mensagens já vistas não são respondidas de novo');
  const todos = await dono.listar(`users/${seed.uid}/transactions`);
  assert.equal(todos.length, antes, 'a retomada não gravou nada a mais'); assert.equal(todos.filter(t => t.id === idDe(m1)).length, 1); diz('OK queda e retomada sem duplicar');

  // A ponte recusa um envio: o lançamento fica gravado e a confirmação sai sozinha na volta seguinte, uma vez só.
  recusar = 1; const m5 = chega('padaria 8');
  assert.match(limpo(await resposta(n + 1, 60e3)), /^🤖 ✔ Despesa de R\$ 8,00 · Padaria/); assert.equal((await doc(m5)).valor, 8);
  await dorme(7000); assert.equal(enviados.length, n + 2); diz('OK a ponte recusou o envio e a confirmação saiu depois, uma vez só');

  // Outro pareamento feito nesta conversa com o agente rodando: a frase do código não vira lançamento.
  const m6 = chega('Finanças 123456');
  await ate(() => lerEstado().fila >= linhaDe(m6), 30e3, 'o agente passar pela frase do código');
  assert.equal(await doc(m6), null); assert.equal(enviados.length, n + 2); diz('OK frase de pareamento não vira lançamento');

  // Banco da ponte recriado (WhatsApp pareado de novo): as linhas recomeçam do 1 e o agente volta a ler.
  db.exec('DELETE FROM messages'); const m7 = chega('farmacia 30');
  assert.match(limpo(await resposta(n + 2, 60e3)), /^🤖 ✔ Despesa de R\$ 30,00 · Farmacia/); diz('OK banco da ponte recriado: o agente volta a ler');

  // "desligar" com o agente rodando: ele para sozinho e não regrava a credencial apagada.
  await ate(() => { const s = lerEstado(); return !s.pendente && s.filaId === m7; }, 20e3, 'o estado assentar');
  const guardado = fs.readFileSync(arqEstado), parou = saiu(a);
  await saiu(roda('desligar'));
  assert.equal(await Promise.race([parou, dorme(30e3).then(() => 'não parou')]), 0);
  await dorme(1000); assert.ok(!fs.existsSync(arqEstado), 'a credencial apagada não volta'); diz('OK desligar com o agente rodando: ele para e a credencial não volta');
  fs.writeFileSync(arqEstado, guardado); a = roda(); a.stdout.on('data', x => process.stdout.write(`  agente: ${x}`));

  // Dono desliga o robô: o agente para sozinho.
  await dono.apagar(`robos/${lerEstado().robo.uid}`);
  chega('padaria 7');
  const cod = await Promise.race([saiu(a), dorme(200e3).then(() => 'não parou')]);
  assert.equal(cod, 1); assert.equal(enviados.length, n + 3);
  assert.match(fs.readFileSync(path.join(estadoDir, 'whats.log'), 'utf8'), /Parei\./); diz('OK desligado no app, o agente para e não lança mais');
  const log = fs.readFileSync(path.join(estadoDir, 'whats.log'), 'utf8');
  assert.ok(!/mercado|padaria|farmacia|uber|ligar pro banco|finan[cç]as/i.test(log), 'o registro não guarda o texto das mensagens');
  // Depois disso, "ligar" pede a autorização de novo em vez de parar sempre no mesmo aviso; recusando, o agente não sobe.
  const l = roda('ligar'); let s3 = '', respondido = false;
  l.stdout.on('data', x => { s3 += x; if (!respondido && /Continuar\? \(s\/N\)/.test(s3)) { respondido = true; l.stdin.write('n\n'); } });
  assert.equal(await Promise.race([saiu(l), dorme(60e3).then(() => 'não saiu')]), 0);
  assert.match(s3, /Crio uma conta de robô/); assert.doesNotMatch(s3, /Parei\.|Agente ligado/); diz('OK ligar depois de desligado no app pede a autorização de novo');
  // Aceitando desta vez: o robô desligado não volta. Nasce outro, com outra credencial e outro código, e o agente novo espera o antigo soltar a vez.
  const antigo = lerEstado().robo, k = enviados.length, vez = net.createServer().listen(porta + 1, '127.0.0.1'); // faz o papel do agente antigo, ainda de pé
  let noPedido;
  const l2 = roda('ligar'), s4 = conduz(l2, { consente: true, aoPedir: () => { noPedido = lerEstado(); } });
  await ate(() => /Pronto\./.test(s4()), 4 * 60e3, 'o segundo pareamento terminar'); await dorme(2500); vez.close();
  assert.ok(noPedido?.robo && !noPedido.dono && !noPedido.ponte, 'com o pedido novo na tela a conversa antiga já saiu do estado: pareamento que para no meio não religa o agente nela');
  await ate(() => /Agente ligado/.test(s4()), 20e3, 'o agente novo pegar a vez'); assert.doesNotMatch(s4(), /já está rodando/);
  const novo = lerEstado();
  assert.notEqual(novo.robo.uid, antigo.uid); assert.notEqual(novo.robo.senha, antigo.senha); assert.notEqual(novo.robo.codigo, antigo.codigo); assert.equal(novo.dono, seed.uid);
  await assert.rejects(fb.banco(fb.sessao(antigo.email, antigo.senha)).ler(`users/${seed.uid}`), { status: 403 }, 'a credencial do robô desligado não volta a valer');
  assert.match(enviados[k].message, /^🤖 Profit First ligado/);
  const m8 = chega('padaria 9');
  assert.match(limpo(await resposta(k + 1, 60e3)), /^🤖 ✔ Despesa de R\$ 9,00 · Padaria/); assert.equal((await doc(m8)).valor, 9);
  l2.kill(); await saiu(l2);
  diz('OK ligar de novo depois de desligado: robô novo, o antigo sem acesso, e o agente espera a vez');

  // WhatsApp pareado de novo na ponte: o histórico é gravado da mensagem mais nova para a mais velha, e a leva é tratada na ordem em que foi mandada.
  // Na ordem das linhas, o "apagar" tiraria a padaria, o cinema ficaria e a feira de dois dias atrás seria tida como antiga.
  // A ponte recusa a primeira resposta: a leva para no meio, é relida do começo, e nada se repete.
  const e9 = lerEstado(), t9 = Date.now(), k9 = enviados.length; recusar = 1;
  fs.writeFileSync(path.join(estadoDir, 'whats.json'), JSON.stringify({ ...e9, desde: t9 - 3 * 86400e3, ultima: t9 - 3 * 86400e3 }));
  chega('apagar', { quando: new Date(t9 - 1000) }); const m10 = chega('cinema 35', { quando: new Date(t9 - 61e3) }), m11 = chega('feira 12', { quando: new Date(t9 - 2 * 86400e3) });
  const a9 = roda(); a9.stdout.on('data', x => process.stdout.write(`  agente: ${x}`));
  assert.match(limpo(await resposta(k9, 60e3)), /^🤖 ✔ Despesa de R\$ 12,00 · Feira/); assert.match(limpo(await resposta(k9 + 1)), /^🤖 ✔ Despesa de R\$ 35,00 · Cinema/);
  assert.match(limpo(await resposta(k9 + 2)), /^🤖 Apaguei: Cinema −R\$ 35,00$/);
  await dorme(6000); assert.equal(enviados.length, k9 + 3, 'cada mensagem respondida uma vez só');
  assert.equal(await doc(m10), null); assert.ok(await doc(m8), 'a padaria continua lá'); assert.equal((await doc(m11)).valor, 12);
  assert.doesNotMatch(limpo(enviados[k9].message), /· hoje/, 'a confirmação de uma mensagem de dois dias atrás não diz "hoje"');
  a9.kill(); await saiu(a9); diz('OK histórico gravado do mais novo para o mais velho: tratado na ordem em que foi mandado, uma vez só, mesmo com a leva cortada no meio');
  for (const id of [m1, m5, m7, m8, m11]) await dono.apagar(`users/${seed.uid}/transactions/${idDe(id)}`);
  await dono.apagar(`robos/${novo.robo.uid}`); await apontar('');
  diz(`TUDO OK (${modo}). ${enviados.length} respostas enviadas à ponte de mentira.`);
  process.exit(0);
} catch (erro) { console.error('FALHOU:', erro.message, '\nenviados:', JSON.stringify(enviados.map(x => x.message), null, 1)); process.exit(1); }
finally { servidor.close(); }
