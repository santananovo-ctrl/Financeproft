// O que o agente faz com cada mensagem. Sem rede nem disco: quem chama entrega banco, envio e áudio.
import { createHash } from 'node:crypto';
import * as c from '../js/core.mjs';
import { lerFrase, responder, confirmar, rotulo, AJUDA } from '../js/frase.mjs';

/** Toda resposta começa com esta marca. Numa conversa consigo mesmo é ela que impede o agente de ler o que ele próprio escreveu. */
export const MARCA = '🤖';
const COLS = ['transactions', 'recorrentes', 'debts', 'goals', 'investments'];
/** Id do lançamento derivado da mensagem: processar a mesma mensagem duas vezes não duplica. */
export const idDe = msgId => `wa_${createHash('sha256').update(String(msgId)).digest('hex').slice(0, 24)}`;

/**
 * banco: { ler, listar, criar, apagar } com caminhos do Firestore. enviar(texto) manda a resposta. ouvir(m) devolve o texto de um áudio.
 * estado: objeto que guarda `vistos` e `desfazer` entre execuções; salvar() grava esse objeto.
 * quieto: não responde ao que não entendeu (para quem usa a conversa consigo mesmo também para anotações).
 * porHora: freio. Passou desse tanto de respostas a mensagens mandadas dentro de uma hora, o que foi mandado até a hora virar não é lido.
 */
export function criarAgente({ banco, dono, enviar, ouvir = async () => '', estado, salvar = () => {}, quieto = false, validade = 120e3, porHora = 30, agora = () => Date.now() }) {
  const base = `users/${dono}`;
  let S, ate = 0;
  /** Depois de 3 seguidas sem entender, cala até entender alguma. Do outro lado pode estar uma resposta automática, e duas máquinas não podem ficar conversando. */
  const naoEntendi = txt => (quieto || (estado.confuso = (estado.confuso || 0) + 1) > 3 ? null : txt);
  /**
   * A resposta fica guardada até a ponte aceitar: se o envio falha, ela sai na volta seguinte (entregar() sem texto).
   * Sem isso o lançamento ficava gravado sem confirmação, e a pessoa mandava de novo. Saindo mais de 10 minutos depois, vai com o aviso de atraso;
   * passada a validade (um dia), é descartada.
   */
  async function entregar(texto, validade = 86400e3) {
    if (texto) { estado.pendente = { texto, de: agora(), ate: agora() + validade }; salvar(); }
    const p = estado.pendente;
    if (!p) return;
    if (agora() < p.ate) await enviar(agora() - p.de > 600e3 ? `${p.texto}\n\n(Mensagem atrasada: a ponte do WhatsApp estava fora do ar.)` : p.texto);
    delete estado.pendente; salvar();
  }
  /** Dados do dono, relidos no máximo a cada 2 minutos. shortcut: lê tudo de uma vez; trocar por consulta do mês quando passar de uns 1.500 lançamentos (o plano grátis do Firestore dá 50 mil leituras por dia). */
  async function dados() {
    if (S && agora() < ate) return S;
    const [cfg, ...l] = await Promise.all([banco.ler(base), ...COLS.map(n => banco.listar(`${base}/${n}`))]);
    S = { tetos: {}, regras: {}, meusNomes: [], ...cfg, profitPcts: { ...c.PCTS_PADRAO, ...cfg?.profitPcts } };
    COLS.forEach((n, i) => { S[n] = l[i]; });
    ate = agora() + validade;
    return S;
  }
  async function agir(texto, hoje, msgId) {
    const d = await dados(), r = lerFrase(texto, { hoje, regras: d.regras, meusNomes: d.meusNomes });
    if (r.o !== 'nada') estado.confuso = 0;
    if (r.o === 'lancar') {
      const id = idDe(msgId), t = { ...r.t, via: 'whatsapp', _ts: agora() }; // a hora vai também para a memória: "últimos" ordena por ela
      try { await banco.criar(`${base}/transactions`, id, t); } catch (e) { if (e.status !== 409) throw e; } // 409: já gravado numa tentativa anterior
      if (!d.transactions.some(x => x.id === id)) d.transactions.push({ ...t, id });
      estado.desfazer = [...(estado.desfazer || []).filter(x => x.id !== id), { id, rotulo: rotulo(t) }].slice(-10);
      return confirmar(t, d, c.isoLocal(new Date(agora()))); // "hoje" e "ontem" contam do dia em que a resposta sai: na fila de vários dias a mensagem foi mandada antes
    }
    if (r.o === 'consulta') return responder(r.q, d, hoje);
    if (r.o === 'ajuda') return AJUDA;
    if (r.o === 'apagar') {
      const u = (estado.desfazer || []).pop();
      if (!u) return 'Não tenho nenhum lançamento meu para apagar.';
      try { await banco.apagar(`${base}/transactions/${u.id}`); } catch (e) {
        if (![403, 404].includes(e.status)) { estado.desfazer.push(u); throw e; }
        return `Não consegui apagar ${u.rotulo}. Talvez já tenha sido apagado no app.`;
      }
      d.transactions = d.transactions.filter(x => x.id !== u.id);
      return `Apaguei: ${u.rotulo}`;
    }
    return naoEntendi(r.motivo === 'descricao' ? 'Faltou dizer o que foi. Exemplo: mercado 45,90' : 'Não entendi. Para lançar: mercado 45,90\nPara ver tudo o que eu entendo: ajuda');
  }
  /**
   * m = { id, texto, audio, quando }. Devolve a resposta enviada, ou null se ficou calado. Erro de banco sobe sem marcar a mensagem: ela é tentada de novo.
   * Erro de envio sobe com a mensagem já marcada e a resposta guardada: quem chama repete entregar() até sair.
   */
  async function mensagem(m) {
    const t = +new Date(m.quando);
    // Repetida, sem horário legível, ou antiga reaparecendo (a ponte regrava o histórico quando reconecta): não é lida de novo.
    if (estado.vistos?.includes(m.id) || !(t >= (estado.ultima || 0) - 86400e3)) return null;
    // O freio conta pelo horário em que as mensagens foram mandadas, não pelo da leitura: uma fila de vários dias, lida de uma vez, entra inteira.
    const tt = Math.min(t, agora()), resp = estado.respostas || [], hora = resp.filter(x => x > tt - 3600e3 && x <= tt).length; // horário adiantado numa mensagem não faz as seguintes parecerem antigas
    let texto = String(m.texto || '').trim(), ouvi = '', resposta = null;
    if (hora < porHora) {
      if (m.audio) { texto = String(await ouvir(m).catch(() => '') || '').replace(/\s+/g, ' ').trim(); ouvi = texto ? `Ouvi: “${texto}”\n` : ''; } // a transcrição vem com uma linha por trecho de fala
      if (m.audio && !texto) resposta = naoEntendi('Não consegui entender o áudio. Tente de novo ou escreva.');
      else if (texto && !texto.startsWith(MARCA)) resposta = await agir(texto, c.isoLocal(new Date(t)), m.id);
    }
    estado.vistos = [...(estado.vistos || []), m.id].slice(-500); estado.ultima = Math.max(estado.ultima || 0, tt);
    if (!resposta) { salvar(); return null; }
    estado.respostas = [...resp, tt].slice(-2 * porHora);
    if (hora + 1 >= porHora) resposta += '\n\nMuitas mensagens em uma hora: fico calado por um tempo. O que chegar até lá não é lançado.';
    await entregar(`${MARCA} ${ouvi}${resposta}`);
    return resposta;
  }
  /** Manda o resumo da semana anterior, uma vez por semana. */
  async function semanal(hoje) {
    const ini = c.inicioSemana(hoje);
    if (estado.semanaEnviada === ini) return false;
    const d = await dados();
    estado.semanaEnviada = ini; // o texto é montado uma vez só: com a ponte fora do ar, repetir a leitura do banco a cada tentativa gastaria a cota
    await entregar(`${MARCA} ${c.textoResumo(c.resumoSemanal({ txs: d.transactions, tetos: d.tetos, pcts: d.profitPcts, ini: c.addDias(ini, -7) }))}`, 5 * 86400e3);
    return true;
  }
  return { mensagem, semanal, entregar };
}
