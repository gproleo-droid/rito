// O WhatsApp como secretária do escritório: confirma atendimento marcado, manda instruções antes da audiência,
// responde "1/2/SAIR" dos lembretes, avisa o horário de atendimento e diz quais processos cada cliente pode consultar.
//
// Regras dos lembretes (as mesmas de uma secretária cuidadosa):
//   • só para cliente que AUTORIZOU receber pelo WhatsApp (clientes.whatsapp_autorizado; LGPD) e tem telefone;
//   • um lembrete de cada tipo por compromisso, X horas antes (atendimento 24 h, audiência 48 h; ajustável);
//   • só sai dentro do horário permitido (08:00–20:00) e com pausa variável entre mensagens (o WhatsApp bloqueia
//     número que dispara mensagens em sequência), com limite por dia;
//   • antes de enviar, confere de novo: compromisso ainda marcado e cliente ainda autoriza;
//   • "1" confirma, "2" pede para remarcar (vai para a equipe no Radar), "SAIR" tira a autorização e cancela a fila.
//     1 e 2 só valem como resposta a um lembrete ainda sem resposta;
//   • a equipe respondeu na conversa: o assistente fica quieto ali por algumas horas (os lembretes continuam).
import { avisoAindaVale } from './cerebro.js';
import { banco, comConta, linha, linhas, query, transacao, FUSO } from './db.js';
import { falha, texto, inteiro, opcao, booleano } from './http.js';
import { ehJuridico, veTodosProcessos } from './auth.js';
import { jidDoTelefone, provedor } from './whatsapp.js';
import { lerAjustes } from './ajustes.js';

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// ---------- configuração ----------
export const MODELOS_PADRAO = {
  confirmacao: 'Olá, {nome}! Aqui é a secretaria do {escritorio}. Lembrete do seu {tipo} {quando}{com_quem}{onde}.\n\nResponda *1* para confirmar ou *2* se precisar remarcar.\n\n_Para não receber mais lembretes, responda SAIR._',
  instrucoes: 'Olá, {nome}! Aqui é a secretaria do {escritorio}. Sua {tipo}{do_processo} é {quando}{onde}.\n\nAlgumas orientações:\n{instrucoes}\n\nResponda *1* para confirmar que recebeu ou *2* se tiver algum imprevisto.\n\n_Para não receber mais lembretes, responda SAIR._',
  instrucoes_presencial: '• Chegue com 30 minutos de antecedência.\n• Leve documento oficial com foto (RG ou CNH).\n• Use roupa discreta: evite bermuda, chinelo e regata.\n• Se houver testemunhas, elas vão junto, com documento com foto.\n• Não converse sobre o processo com a outra parte sem o seu advogado.',
  instrucoes_online: '• Entre no link 15 minutos antes: {link}\n• Teste antes a câmera, o microfone e a internet; fique num lugar silencioso e iluminado.\n• Tenha à mão um documento oficial com foto.\n• Se houver testemunhas, combine com o escritório como elas vão entrar.\n• Se a conexão cair, entre de novo e avise o escritório.',
  confirmou: 'Obrigada, {nome}! Está confirmado: {tipo} {quando}. ✅',
  remarcar: 'Tudo bem, {nome}! Avisei a equipe e vamos falar com você para combinar um novo horário.',
  remarcar_audiencia: 'Certo, {nome}. Avisei o seu advogado, que vai falar com você ainda hoje. A data da audiência é do juízo: não deixe de ir sem falar com a gente.',
  sair: 'Pronto, {nome}: você não vai mais receber lembretes automáticos por aqui. Se mudar de ideia, é só avisar o escritório.',
  fora_expediente: 'Nosso atendimento é {expediente}. Sua mensagem ficou registrada e respondemos assim que abrirmos.',
};

export const CONFIG_PADRAO = {
  consulta_processos: 'alguns',                 // todos | nenhum | alguns (o advogado libera processo por processo)
  confirmar_atendimento: { ativo: true, horas: 24 },
  instrucoes_audiencia: { ativo: true, horas: 48 },
  janela: { ini: '08:00', fim: '20:00' },       // lembretes só saem nesse horário
  expediente: { dias: [1, 2, 3, 4, 5], ini: '09:00', fim: '18:00' },
  pausa_horas: 12,                              // a equipe respondeu: o assistente fica quieto por esse tempo
  intervalo_s: 20,                              // pausa entre lembretes (varia entre 1x e 2x)
  limite_dia: 150,
  // aviso automático ao cliente quando chega ato relevante no processo dele (src/cerebro.js):
  // automatico (vai pela fila) | revisar (fica esperando o advogado aprovar) | desligado; ia: a IA deixa o texto natural
  atualizar_cliente: { modo: 'automatico', ia: true },
  modelos: MODELOS_PADRAO,
};

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
export function mesclarConfig(salva = {}) {
  const c = structuredClone(CONFIG_PADRAO);
  for (const k of Object.keys(c)) {
    if (salva[k] === undefined) continue;
    c[k] = typeof c[k] === 'object' && !Array.isArray(c[k]) ? { ...c[k], ...salva[k] } : salva[k];
  }
  return c;
}

// fuso: o do escritório (Ajustes; AC/AM não são o horário de Brasília). Não é gravado com a config (vem dos Ajustes).
export async function lerConfig() {
  const cfg = mesclarConfig((await linha('SELECT config FROM wa_conexoes'))?.config || {});
  cfg.fuso = (await lerAjustes()).fuso;
  return cfg;
}

function validarConfig(corpo, atual) {
  const novo = structuredClone(atual);
  if (corpo.consulta_processos !== undefined) novo.consulta_processos = opcao(corpo.consulta_processos, ['todos', 'nenhum', 'alguns'], { campo: 'consulta_processos' });
  for (const k of ['confirmar_atendimento', 'instrucoes_audiencia']) {
    if (!corpo[k]) continue;
    if (corpo[k].ativo !== undefined) novo[k].ativo = booleano(corpo[k].ativo, true);
    if (corpo[k].horas !== undefined) novo[k].horas = inteiro(corpo[k].horas, { campo: `${k}.horas`, min: 1, max: 168 });
  }
  for (const k of ['janela', 'expediente']) {
    if (!corpo[k]) continue;
    for (const h of ['ini', 'fim']) {
      if (corpo[k][h] === undefined) continue;
      if (!HORA.test(corpo[k][h])) falha(400, `${k}.${h} precisa ser HH:MM.`);
      novo[k][h] = corpo[k][h];
    }
  }
  if (corpo.expediente?.dias !== undefined) {
    const d = corpo.expediente.dias;
    if (!Array.isArray(d) || !d.every((x) => Number.isInteger(x) && x >= 0 && x <= 6)) falha(400, 'expediente.dias: lista de 0 (domingo) a 6 (sábado).');
    novo.expediente.dias = [...new Set(d)].sort();
  }
  if (corpo.pausa_horas !== undefined) novo.pausa_horas = inteiro(corpo.pausa_horas, { campo: 'pausa_horas', min: 0, max: 72 }) ?? 0;
  if (corpo.intervalo_s !== undefined) novo.intervalo_s = inteiro(corpo.intervalo_s, { campo: 'intervalo_s', min: 10, max: 600 });
  if (corpo.atualizar_cliente) {
    if (corpo.atualizar_cliente.modo !== undefined) novo.atualizar_cliente.modo = opcao(corpo.atualizar_cliente.modo, ['automatico', 'revisar', 'desligado'], { campo: 'atualizar_cliente.modo' });
    if (corpo.atualizar_cliente.ia !== undefined) novo.atualizar_cliente.ia = booleano(corpo.atualizar_cliente.ia, true);
  }
  if (corpo.limite_dia !== undefined) novo.limite_dia = inteiro(corpo.limite_dia, { campo: 'limite_dia', min: 1, max: 1000 });
  if (corpo.modelos) {
    for (const [k, v] of Object.entries(corpo.modelos)) {
      if (!(k in MODELOS_PADRAO)) falha(400, `Modelo desconhecido: ${k}.`);
      novo.modelos[k] = v === null || v === '' ? MODELOS_PADRAO[k] : texto(v, { campo: `modelo ${k}`, max: 2000, obrigatorio: true });
    }
  }
  return novo;
}

// ---------- datas no fuso do escritório ----------
// fuso: o do escritório (cfg.fuso, de lerConfig); sem ele, o do servidor (APP_TIMEZONE)
const partes = (d, fuso) => Object.fromEntries(new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
  .formatToParts(d).map((x) => [x.type, x.value]));
const diaLocal = (d, fuso) => new Date(d).toLocaleDateString('en-CA', { timeZone: fuso });
const horaTexto = (p) => (p.minute === '00' ? `${Number(p.hour)}h` : `${Number(p.hour)}h${p.minute}`);

// "hoje às 14h30" · "amanhã (sexta, 11/12) às 9h" · "na quarta, 16/12, às 10h"
export function quandoTexto(inicio, agora = new Date(), fuso = FUSO) {
  const d = new Date(inicio);
  const p = partes(d, fuso);
  const dias = Math.round((Date.parse(diaLocal(d, fuso)) - Date.parse(diaLocal(agora, fuso))) / 86400000);
  const semana = p.weekday.replace('-feira', '');
  if (dias === 0) return `hoje às ${horaTexto(p)}`;
  if (dias === 1) return `amanhã (${semana}, ${p.day}/${p.month}) às ${horaTexto(p)}`;
  const artigo = ['sábado', 'domingo'].includes(semana) ? 'no' : 'na';
  return `${artigo} ${semana}, ${p.day}/${p.month}, às ${horaTexto(p)}`;
}

function agoraNoFuso(agora = new Date(), fuso = FUSO) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: fuso, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(agora).map((x) => [x.type, x.value]));
  return { dia: { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday], min: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}
const minutos = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };
export const dentroDaJanela = (cfg, agora) => { const { min } = agoraNoFuso(agora, cfg.fuso || FUSO); return min >= minutos(cfg.janela.ini) && min < minutos(cfg.janela.fim); };
export function foraDoExpediente(cfg, agora) {
  const { dia, min } = agoraNoFuso(agora, cfg.fuso || FUSO);
  return !cfg.expediente.dias.includes(dia) || min < minutos(cfg.expediente.ini) || min >= minutos(cfg.expediente.fim);
}
const NOMES_DIA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
export function expedienteTexto(cfg) {
  const d = cfg.expediente.dias;
  const seguidos = d.length > 1 && d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  const dias = seguidos ? `de ${NOMES_DIA[d[0]]} a ${NOMES_DIA[d.at(-1)]}` : d.map((x) => NOMES_DIA[x]).join(', ');
  const h = (s) => horaTexto({ hour: s.slice(0, 2), minute: s.slice(3) });
  return `${dias}, das ${h(cfg.expediente.ini)} às ${h(cfg.expediente.fim)}`;
}

// ---------- textos ----------
const ROTULO_TIPO = { atendimento: 'atendimento', audiencia: 'audiência', pericia: 'perícia', outro: 'compromisso' };
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';
export const preencher = (modelo, vars) => modelo.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));

async function varsDoCompromisso(c, cfg) {
  const escritorio = (await linha('SELECT nome FROM contas WHERE id = conta_atual()'))?.nome || 'escritório';
  const responsavel = c.responsavel_id ? (await linha('SELECT nome FROM usuarios WHERE id = $1', [c.responsavel_id]))?.nome : null;
  const processo = c.processo_id ? (await linha('SELECT numero_cnj FROM processos WHERE id = $1', [c.processo_id]))?.numero_cnj : null;
  const online = c.modalidade === 'online';
  const vars = {
    nome: primeiroNome(c.cliente_nome), escritorio, tipo: ROTULO_TIPO[c.tipo], quando: quandoTexto(c.inicio, undefined, cfg.fuso),
    com_quem: responsavel ? ` com ${responsavel}` : '',
    onde: c.modalidade === 'telefone' ? ', por telefone' : online ? (c.local ? ', on-line' : ', on-line (o link vai em seguida)') : c.local ? `, em ${c.local}` : '',
    do_processo: processo ? ` (processo ${processo})` : '', link: c.local || '(o escritório envia o link)', processo: processo || '',
  };
  const base = preencher(online ? cfg.modelos.instrucoes_online : cfg.modelos.instrucoes_presencial, vars);
  vars.instrucoes = c.instrucoes ? `${base}\n• ${c.instrucoes}` : base;
  return vars;
}

const TIPO_LEMBRETE = (tipo) => (['audiencia', 'pericia'].includes(tipo) ? 'instrucoes' : 'confirmacao');
export async function textoDoLembrete(c, cfg) {
  const tipo = TIPO_LEMBRETE(c.tipo);
  return { tipo, texto: preencher(cfg.modelos[tipo], await varsDoCompromisso(c, cfg)) };
}

// ---------- fila ----------
const SELECT_COMP = `SELECT c.*, cl.nome AS cliente_nome, cl.telefone, cl.whatsapp_autorizado, cl.ativo AS cliente_ativo
  FROM compromissos c JOIN clientes cl ON cl.id = c.cliente_id`;

// coloca na fila os lembretes que chegaram na hora (dentro da conta)
export async function enfileirarLembretes({ agora = new Date() } = {}) {
  const cfg = await lerConfig();
  const devidos = await linhas(`${SELECT_COMP}
    WHERE c.situacao = 'agendado' AND cl.ativo AND cl.whatsapp_autorizado AND c.inicio > $1
      AND ((c.tipo IN ('audiencia', 'pericia') AND $4 AND c.inicio <= $1::timestamptz + make_interval(hours => $3))
        OR (c.tipo IN ('atendimento', 'outro') AND $5 AND c.inicio <= $1::timestamptz + make_interval(hours => $2)))
      AND NOT EXISTS (SELECT 1 FROM wa_fila f WHERE f.compromisso_id = c.id AND f.tipo IN ('confirmacao', 'instrucoes') AND f.situacao <> 'cancelada')`,
  [agora.toISOString(), cfg.confirmar_atendimento.horas, cfg.instrucoes_audiencia.horas, cfg.instrucoes_audiencia.ativo, cfg.confirmar_atendimento.ativo]);
  let n = 0;
  for (const c of devidos) if (await enfileirar(c, cfg)) n++;
  return n;
}

/**
 * Quando sairia o lembrete de um compromisso, sem pôr nada na fila: 'agora' (já está na antecedência), 'depois' ou null
 * (não sai). As mesmas condições de enfileirarLembretes: mudou lá, muda aqui. Dentro da conta.
 */
export async function quandoSaiLembrete({ clienteId, tipo, inicio }, agora = new Date()) {
  const cfg = await lerConfig();
  const regra = TIPO_LEMBRETE(tipo) === 'instrucoes' ? cfg.instrucoes_audiencia : cfg.confirmar_atendimento;
  const cl = await linha('SELECT telefone, ativo, whatsapp_autorizado FROM clientes WHERE id = $1', [clienteId]);
  const falta = new Date(inicio) - agora;
  if (!regra.ativo || falta <= 0 || !cl?.ativo || !cl.whatsapp_autorizado || !jidDoTelefone(cl.telefone)) return null;
  return falta <= regra.horas * 3600000 ? 'agora' : 'depois';
}

async function enfileirar(c, cfg) {
  const jid = jidDoTelefone(c.telefone);
  if (!jid) return null;
  const { tipo, texto: t } = await textoDoLembrete(c, cfg);
  return linha(`INSERT INTO wa_fila (tipo, cliente_id, compromisso_id, jid, texto) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT DO NOTHING RETURNING *`, [tipo, c.cliente_id, c.id, jid, t]);
}

// manda a próxima mensagem da fila (dentro da conta). Devolve o item tratado ou null.
let enviarFn = null; // injetado por atendimento.js (evita import circular)
export function definirEnvio(fn) { enviarFn = fn; }

export async function enviarProxima(contaId, { agora = new Date(), ignorarJanela = false } = {}) {
  const cfg = await lerConfig();
  if (!ignorarJanela && !dentroDaJanela(cfg, agora)) return null;
  const hoje = Number((await linha(`SELECT count(*) AS n FROM wa_fila WHERE situacao = 'enviada' AND enviada_em > now() - interval '24 hours' AND tipo <> 'resposta'`)).n);
  if (hoje >= cfg.limite_dia) return null;
  // a linha fica travada até o fim do envio: outra rodada (ou o "enviar agora") pula para a próxima
  return transacao(async () => {
    const item = await linha(`SELECT * FROM wa_fila WHERE situacao = 'pendente' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`);
    if (!item) return null;
    const cancelar = (motivo) => linha(`UPDATE wa_fila SET situacao = 'cancelada', erro = $2 WHERE id = $1 RETURNING *`, [item.id, motivo]);
    // aviso de novidade do processo: o cliente ainda está vinculado, autoriza e tem a consulta liberada?
    if (item.tipo === 'atualizacao') {
      const dest = await avisoAindaVale(item, cfg);
      if (!dest) return cancelar('O cliente não pode mais receber avisos deste processo.');
      // telefone corrigido depois do aviso entrar na fila: vai para o número de agora, nunca para o antigo
      const jid = jidDoTelefone(dest.telefone);
      if (!jid) return cancelar('O cliente está sem telefone válido.');
      if (jid !== item.jid) { await query('UPDATE wa_fila SET jid = $2 WHERE id = $1', [item.id, jid]); item.jid = jid; }
    }
    if (item.compromisso_id) {
      // destinatário e texto conferidos AGORA (o compromisso pode ter mudado de cliente, local ou telefone)
      const c = await linha(`${SELECT_COMP} WHERE c.id = $1`, [item.compromisso_id]);
      if (!c || c.situacao !== 'agendado') return cancelar('O compromisso mudou de situação.');
      if (new Date(c.inicio) <= agora) return cancelar('O compromisso já passou.');
      if (c.cliente_id !== item.cliente_id) return cancelar('O compromisso mudou de cliente.');
      if (!c.whatsapp_autorizado || !c.cliente_ativo) return cancelar('O cliente não autoriza mais mensagens.');
      const jid = jidDoTelefone(c.telefone);
      if (!jid) return cancelar('O cliente está sem telefone válido.');
      const { texto: atual } = await textoDoLembrete(c, cfg);
      if (jid !== item.jid || atual !== item.texto) {
        await query('UPDATE wa_fila SET jid = $2, texto = $3 WHERE id = $1', [item.id, jid, atual]);
        Object.assign(item, { jid, texto: atual });
      }
    }
    const r = await enviarFn(contaId, item);
    if (r.erro && r.desconectado) return { ...item, adiada: true }; // tenta de novo depois, sem gastar tentativa
    return linha(`UPDATE wa_fila SET tentativas = tentativas + 1, mensagem_id = $2, erro = $3,
        situacao = CASE WHEN $3::text IS NULL THEN 'enviada' WHEN tentativas + 1 >= 3 THEN 'erro' ELSE 'pendente' END,
        enviada_em = CASE WHEN $3::text IS NULL THEN now() END
      WHERE id = $1 RETURNING *`, [item.id, r.mensagem_id || null, r.erro || null]);
  });
}

// ---------- resposta do cliente a um lembrete ----------
export function interpretarLembrete(t) {
  const s = semAcento(t).replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(sair|parar|pare|stop|descadastrar|nao quero (mais )?receber)\b/.test(s)) return 'sair';
  // "sim, mas preciso remarcar" é remarcar: olha isso antes do "sim"
  if (s.length > 60) return null; // mensagem longa é conversa, não resposta ao lembrete
  if (/^2$/.test(s) || /\b(remarc\w*|desmarc\w*|cancel\w*|nao (vou|posso|consigo)|imprevisto)\b/.test(s)) return 'remarcar';
  if (/^(1|sim|confirm\w*|ok|okay|pode confirmar|estarei la|vou sim|recebi)\b/.test(s) || String(t).trim() === '👍') return 'confirmou';
  return null;
}

// último lembrete enviado ao cliente cujo compromisso ainda está à espera de resposta
export const lembreteSemResposta = (clienteId) => linha(`${SELECT_COMP}
  JOIN wa_fila f ON f.compromisso_id = c.id AND f.situacao = 'enviada' AND f.tipo IN ('confirmacao', 'instrucoes')
  WHERE c.cliente_id = $1 AND c.situacao = 'agendado' AND c.inicio > now() ORDER BY f.enviada_em DESC LIMIT 1`, [clienteId]);

// trata 1/2/SAIR; devolve { texto da resposta, ... } ou null se a mensagem não era sobre lembrete
export async function tratarRespostaLembrete(cliente, mensagem) {
  const acao = interpretarLembrete(mensagem);
  if (!acao) return null;
  const cfg = await lerConfig();
  if (acao === 'sair') {
    if (!cliente.whatsapp_autorizado) return null;
    await query('UPDATE clientes SET whatsapp_autorizado = false, whatsapp_autorizado_em = NULL WHERE id = $1', [cliente.id]);
    await query(`UPDATE wa_fila SET situacao = 'cancelada', erro = 'Cliente pediu para não receber mensagens (SAIR).' WHERE cliente_id = $1 AND situacao = 'pendente'`, [cliente.id]);
    return { acao: 'sair', texto: preencher(cfg.modelos.sair, { nome: primeiroNome(cliente.nome) }) };
  }
  const c = await lembreteSemResposta(cliente.id);
  if (!c) return null; // "1"/"2" sem lembrete pendente: é o menu do assistente
  const vars = await varsDoCompromisso(c, cfg);
  if (acao === 'confirmou') {
    await query(`UPDATE compromissos SET situacao = 'confirmado', confirmado_em = now(), atualizado_em = now() WHERE id = $1`, [c.id]);
    return { acao: 'confirmou', compromisso_id: c.id, texto: preencher(cfg.modelos.confirmou, vars) };
  }
  await query(`UPDATE compromissos SET situacao = 'remarcar', remarcar_em = now(), atualizado_em = now() WHERE id = $1`, [c.id]);
  return { acao: 'remarcar', compromisso_id: c.id, paraEquipe: true,
    texto: preencher(['audiencia', 'pericia'].includes(c.tipo) ? cfg.modelos.remarcar_audiencia : cfg.modelos.remarcar, vars) };
}

// próximos compromissos do cliente, para "3 - meus compromissos"
export async function agendaDoCliente(clienteId, fuso = FUSO) {
  const cs = await linhas(`SELECT * FROM compromissos WHERE cliente_id = $1 AND situacao IN ('agendado', 'confirmado', 'remarcar') AND inicio > now()
    ORDER BY inicio LIMIT 3`, [clienteId]);
  if (!cs.length) return 'Não encontrei compromisso marcado para você. Se quiser marcar um atendimento, responda 2 que a equipe fala com você.';
  return `Seus próximos compromissos:\n${cs.map((c) => `• ${ROTULO_TIPO[c.tipo][0].toUpperCase()}${ROTULO_TIPO[c.tipo].slice(1)} ${quandoTexto(c.inicio, undefined, fuso)}${c.modalidade === 'online' ? ' (on-line)' : c.local ? ` – ${c.local}` : ''}${c.situacao === 'confirmado' ? ' ✅' : c.situacao === 'remarcar' ? ' (remarcação pedida)' : ''}`).join('\n')}`;
}

// processos que o cliente pode consultar pelo WhatsApp, conforme a configuração do escritório
export async function processosConsultaveis(clienteId, cfg) {
  if (cfg.consulta_processos === 'nenhum') return [];
  return linhas(`SELECT p.id FROM processos p JOIN processo_clientes pc ON pc.processo_id = p.id
    WHERE pc.cliente_id = $1 AND p.arquivado_em IS NULL ${cfg.consulta_processos === 'alguns' ? 'AND pc.whatsapp_consulta' : ''}
    ORDER BY p.datajud_atualizado_em DESC NULLS LAST, p.id DESC LIMIT 3`, [clienteId]);
}

// ---------- rotina ----------
const proximoEnvio = new Map();
export async function rodadaSecretaria({ agora = new Date(), semPausa = false, ignorarJanela = false } = {}) {
  // percorre os escritórios ativos (wa_conexoes tem RLS: consultada fora do contexto, falhava com o papel da aplicação)
  const contas = (await banco().query('SELECT id AS conta_id FROM contas WHERE ativo ORDER BY id')).rows;
  const feitos = [];
  for (const { conta_id: id } of contas) {
    try {
      await comConta(id, () => enfileirarLembretes({ agora }));
      if (!semPausa && Date.now() < (proximoEnvio.get(id) || 0)) continue;
      // sem pausa (testes e "enviar agora"): esvazia a fila; com pausa: uma mensagem por vez, com intervalo variável
      for (let i = 0; i < (semPausa ? 50 : 1); i++) {
        const r = await comConta(id, () => enviarProxima(id, { agora, ignorarJanela }));
        if (!r || r.adiada) break;
        feitos.push(r);
        const cfg = await comConta(id, lerConfig);
        proximoEnvio.set(id, Date.now() + cfg.intervalo_s * 1000 * (1 + Math.random()));
      }
    } catch (e) { console.error(`Secretaria (conta ${id}):`, e.message); }
  }
  return feitos;
}
let timer = null;
export function iniciarSecretaria() {
  if (timer || process.env.MONITOR === '0') return;
  let rodando = false; // uma rodada por vez
  timer = setInterval(() => {
    if (rodando) return;
    rodando = true;
    rodadaSecretaria().catch((e) => console.error('Secretaria:', e.message)).finally(() => { rodando = false; });
  }, 60000);
  timer.unref();
}

// ---------- rotas: configuração, agenda e fila ----------
const TIPOS = ['atendimento', 'audiencia', 'pericia', 'outro'];
async function corpoCompromisso(c, parcial) {
  const out = {};
  if (!parcial || c.tipo !== undefined) out.tipo = opcao(c.tipo, TIPOS, { campo: 'tipo', padrao: parcial ? undefined : 'atendimento' });
  if (!parcial || c.cliente_id !== undefined) {
    out.cliente_id = inteiro(c.cliente_id, { campo: 'o cliente', obrigatorio: true });
    if (!(await linha('SELECT 1 FROM clientes WHERE id = $1', [out.cliente_id]))) falha(400, 'Cliente não encontrado.');
  }
  if (c.processo_id !== undefined) {
    out.processo_id = inteiro(c.processo_id, { campo: 'processo' });
    if (out.processo_id && !(await linha('SELECT 1 FROM processos WHERE id = $1', [out.processo_id]))) falha(400, 'Processo não encontrado.');
  }
  if (c.responsavel_id !== undefined) {
    out.responsavel_id = inteiro(c.responsavel_id, { campo: 'responsável' });
    if (out.responsavel_id && !(await linha('SELECT 1 FROM usuarios WHERE id = $1', [out.responsavel_id]))) falha(400, 'Responsável não encontrado.');
  }
  if (!parcial || c.inicio !== undefined) {
    const d = new Date(c.inicio);
    if (!c.inicio || Number.isNaN(d.getTime())) falha(400, 'inicio precisa ser data e hora (ex.: 2026-12-10T14:30:00-03:00).');
    out.inicio = d.toISOString();
  }
  if (c.modalidade !== undefined) out.modalidade = opcao(c.modalidade, ['presencial', 'online', 'telefone'], { campo: 'modalidade' });
  for (const [k, max] of [['titulo', 200], ['local', 500], ['observacoes', 5000], ['instrucoes', 1000]]) if (c[k] !== undefined) out[k] = texto(c[k], { campo: k, max });
  return out;
}

const apresentarComp = (c, fuso) => ({ ...c, quando: quandoTexto(c.inicio, undefined, fuso) });
const fusoDoEscritorio = async () => (await lerAjustes()).fuso;
// data da query string: valor inválido é 400 (antes, new Date('x').toISOString() estourava RangeError e virava 500)
function dataDoParametro(v, padrao, campo) {
  if (!v) return padrao;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) falha(400, `${campo} precisa ser uma data (ex.: 2026-12-10 ou 2026-12-10T14:30:00-03:00).`);
  return d;
}

export async function rotasSecretaria(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;
  if (caminho === '/api/whatsapp/config') {
    if (m === 'GET') return [200, { config: await lerConfig(), padrao: CONFIG_PADRAO }];
    if (m === 'PATCH') {
      if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório muda a configuração do WhatsApp.');
      const novo = validarConfig(corpo, await lerConfig());
      const antes = await lerConfig();
      const { fuso: _fuso, ...gravar } = novo; // o fuso vem dos Ajustes, não é gravado na config do WhatsApp
      await query(`INSERT INTO wa_conexoes (provedor, config) VALUES ($1, $2) ON CONFLICT (conta_id) DO UPDATE SET config = EXCLUDED.config, atualizado_em = now()`, [provedor(), JSON.stringify(gravar)]);
      // quem recebe informação de processo (consulta e aviso automático) é decisão sensível: fica na auditoria
      const { registrarAuditoria } = await import('./auditoria.js');
      const resumo = (c) => ({ consulta_processos: c.consulta_processos, atualizar_cliente: c.atualizar_cliente, janela: c.janela, limite_dia: c.limite_dia });
      await registrarAuditoria({ usuario: u, acao: 'whatsapp.config', entidade: 'wa_conexao', antes: resumo(antes), depois: resumo(novo), req });
      return [200, { config: novo }];
    }
  }
  if (caminho === '/api/whatsapp/fila' && m === 'GET') {
    const lista = await linhas(`SELECT f.*, cl.nome AS cliente_nome FROM wa_fila f LEFT JOIN clientes cl ON cl.id = f.cliente_id ORDER BY f.id DESC LIMIT 100`);
    // resposta e aviso de processo: só a equipe jurídica que vê todos os processos lê o texto (a mesma regra da caixa de entrada)
    const leResumo = ehJuridico(u) && veTodosProcessos(u);
    return [200, { fila: lista.map((f) => (f.tipo === 'atualizacao' && !leResumo ? { ...f, texto: '[aviso de processo ao cliente]', eventos: null }
      : f.tipo === 'resposta' && !ehJuridico(u) ? { ...f, texto: '[resposta]' } : f)) }];
  }
  // "enviar agora" (teste): manda o que está na fila sem esperar a pausa nem o horário permitido
  if (caminho === '/api/whatsapp/fila/enviar' && m === 'POST') {
    if (process.env.NODE_ENV === 'production') falha(404, 'Rota não encontrada.');
    if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório dispara a fila.');
    const feitos = [];
    for (let i = 0; i < 20; i++) { const x = await enviarProxima(u.conta_id, { ignorarJanela: true }); if (!x || x.adiada) break; feitos.push(x); }
    return [200, { tratados: feitos }];
  }

  if (caminho === '/api/compromissos' && m === 'GET') {
    const de = dataDoParametro(params.get('de'), new Date(Date.now() - 86400000), 'de');
    const ate = dataDoParametro(params.get('ate'), new Date(Date.now() + 60 * 86400000), 'ate');
    const cliente = inteiro(params.get('cliente'), { campo: 'cliente' });
    const lista = await linhas(`SELECT c.*, COALESCE(cl.nome, ld.nome, 'Novo contato') AS cliente_nome, cl.whatsapp_autorizado, p.numero_cnj,
        (SELECT situacao FROM wa_fila f WHERE f.compromisso_id = c.id AND f.situacao <> 'cancelada' ORDER BY f.id DESC LIMIT 1) AS lembrete
      FROM compromissos c LEFT JOIN clientes cl ON cl.id = c.cliente_id LEFT JOIN leads ld ON ld.id = c.lead_id LEFT JOIN processos p ON p.id = c.processo_id
      WHERE (c.cliente_id IS NOT NULL OR c.lead_id IS NOT NULL) AND c.inicio BETWEEN $1 AND $2 AND ($3::int IS NULL OR c.cliente_id = $3) ORDER BY c.inicio LIMIT 300`, [de.toISOString(), ate.toISOString(), cliente]);
    const fuso = await fusoDoEscritorio();
    return [200, { compromissos: lista.map((c) => apresentarComp(c, fuso)) }];
  }
  if (caminho === '/api/compromissos' && m === 'POST') {
    const c = await corpoCompromisso(corpo, false);
    if (new Date(c.inicio) < Date.now() - 3600000) falha(400, 'A data já passou.');
    if (c.responsavel_id === undefined) c.responsavel_id = ehJuridico(u) ? u.id : null;
    c.criado_por = u.id;
    const k = Object.keys(c);
    const novo = await linha(`INSERT INTO compromissos (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, k.map((x) => c[x]));
    // se já está dentro da antecedência, o lembrete entra na fila agora
    await enfileirarLembretes();
    return [201, { compromisso: apresentarComp(novo, await fusoDoEscritorio()) }];
  }
  if ((r = caminho.match(/^\/api\/compromissos\/(\d+)$/))) {
    const id = Number(r[1]);
    if (m === 'GET') {
      const c = await linha(`${SELECT_COMP} WHERE c.id = $1`, [id]);
      if (!c) falha(404, 'Compromisso não encontrado.');
      const cfg = await lerConfig();
      return [200, { compromisso: apresentarComp(c, cfg.fuso), previa_lembrete: (await textoDoLembrete(c, cfg)).texto,
        fila: await linhas('SELECT id, tipo, situacao, erro, criado_em, enviada_em FROM wa_fila WHERE compromisso_id = $1 ORDER BY id', [id]) }];
    }
    if (m === 'PATCH') {
      const c = await corpoCompromisso(corpo, true);
      const k = Object.keys(c);
      if (!k.length) falha(400, 'Nada para alterar.');
      const novo = await linha(`UPDATE compromissos SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')}, atualizado_em = now() WHERE id = $1 RETURNING *`, [id, ...k.map((x) => c[x])]);
      if (!novo) falha(404, 'Compromisso não encontrado.');
      // mudou a data: o lembrete antigo perde o sentido (sai de novo na nova antecedência)
      if (c.inicio) {
        await query(`UPDATE wa_fila SET situacao = 'cancelada', erro = 'Compromisso remarcado.' WHERE compromisso_id = $1 AND situacao IN ('pendente', 'enviada', 'erro')`, [id]);
        await query(`UPDATE compromissos SET situacao = 'agendado', confirmado_em = NULL, remarcar_em = NULL WHERE id = $1`, [id]);
        await enfileirarLembretes();
      }
      return [200, { compromisso: apresentarComp(await linha('SELECT * FROM compromissos WHERE id = $1', [id]), await fusoDoEscritorio()) }];
    }
  }
  if ((r = caminho.match(/^\/api\/compromissos\/(\d+)\/(confirmar|cancelar|realizado|reabrir|lembrete)$/)) && m === 'POST') {
    const id = Number(r[1]);
    const c = await linha(`${SELECT_COMP} WHERE c.id = $1`, [id]);
    if (!c) falha(404, 'Compromisso não encontrado.');
    if (r[2] === 'lembrete') {
      // manda o lembrete agora, sem esperar a antecedência (ex.: compromisso marcado de última hora)
      if (c.situacao !== 'agendado') falha(409, 'Só compromisso agendado (ainda sem resposta) recebe lembrete.');
      if (!c.whatsapp_autorizado) falha(409, 'O cliente não autorizou receber mensagens pelo WhatsApp.');
      await query(`UPDATE wa_fila SET situacao = 'cancelada', erro = 'Substituído por um envio manual.' WHERE compromisso_id = $1 AND situacao = 'pendente'`, [id]);
      const item = await enfileirar(c, await lerConfig());
      if (!item) falha(409, 'Este lembrete já foi enviado, ou o telefone do cliente é inválido.');
      return [202, { fila: item, aviso: 'Na fila: sai no próximo envio, dentro do horário permitido.' }];
    }
    const nova = { confirmar: 'confirmado', cancelar: 'cancelado', realizado: 'realizado', reabrir: 'agendado' }[r[2]];
    const novo = await linha(`UPDATE compromissos SET situacao = $2, atualizado_em = now(),
        confirmado_em = CASE WHEN $2 = 'confirmado' THEN now() ELSE confirmado_em END,
        remarcar_em = CASE WHEN $2 = 'agendado' THEN NULL ELSE remarcar_em END
      WHERE id = $1 RETURNING *`, [id, nova]);
    if (nova === 'cancelado') await query(`UPDATE wa_fila SET situacao = 'cancelada', erro = 'Compromisso cancelado.' WHERE compromisso_id = $1 AND situacao = 'pendente'`, [id]);
    return [200, { compromisso: apresentarComp(novo, await fusoDoEscritorio()), saiu_do_radar: true }];
  }
  return null;
}
