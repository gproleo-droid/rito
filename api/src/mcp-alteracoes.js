// Ferramentas do MCP que alteram a agenda e as tarefas. Só para acesso de escrita.
// Criar, alterar e cancelar compromisso têm prévia (mcp-previa.js): mudam a agenda de outra pessoa ou disparam WhatsApp.
// Confirmar presença e tarefas gravam na hora: são da própria pessoa e se desfazem com um clique no painel.
import { linha } from './db.js';
import { ErroHttp, falha } from './http.js';
import { ehJuridico } from './auth.js';
import { instanteNoFuso } from './fusos.js';
import { quandoSaiLembrete } from './secretaria.js';
import { rotuloCliente, temMarcador } from './mcp-mascara.js';
import { gerarCodigo, usarCodigo, liberarCodigo } from './mcp-previa.js';
import { dataDe, itemCompromisso, itemComVencimento, objeto, semVazios } from './mcp-consultas.js';

// ---------- prévia ----------
const RECUSAS = {
  vencido: 'A prévia anterior venceu (vale 10 minutos): nada foi gravado. Mostre esta à pessoa.',
  diferente: 'Os dados ou a agenda mudaram desde a prévia anterior: nada foi gravado agora. Mostre esta à pessoa.',
  usado: 'Este codigo_previa já foi usado: a gravação anterior valeu e nada foi gravado agora.',
};
/** Sem código: devolve a prévia. Com o código desta mesma prévia: grava. Ela é refeita nos dois casos. */
async function comPrevia(ferramenta, { codigo_previa: codigo, ...args }, amb, { previa, avisos, gravar }) {
  const conteudo = { tokenId: amb.u.token_id, ferramenta, args, previa, avisos };
  const veredito = codigo ? usarCodigo(codigo, conteudo) : null;
  if (veredito === 'ok') {
    try { return await gravar(); } catch (e) { liberarCodigo(codigo); throw e; }
  }
  return { gravado: false, previa, avisos: veredito ? [RECUSAS[veredito], ...avisos] : avisos, codigo_previa: gerarCodigo(conteudo),
    proximo_passo: 'Mostre a prévia e os avisos à pessoa. Depois do sim, repita a chamada com os mesmos dados e este codigo_previa.' };
}

// ---------- conferências ----------
// a IA só conhece a pessoa pelo código: se ele for para o título, o escritório passa a ler "cliente 12" na agenda
function semMarcador(args, nomeCliente) {
  for (const campo of ['titulo', 'local', 'observacoes']) {
    if (temMarcador(args[campo], { nomeCliente })) falha(400, `${campo}: não escreva código, iniciais nem marcador como [CPF_1]. O Rito já mostra o cliente e o processo.`);
  }
}
const acharCliente = async (amb, id) => (await amb.noBanco(() => linha('SELECT id, nome FROM clientes WHERE id = $1', [id])))
  ?? falha(404, 'Cliente não encontrado. Use buscar para achar o código.');
const acharProcesso = async (amb, id) => (await amb.noBanco(() => linha('SELECT id FROM processos WHERE id = $1', [id])))
  ?? falha(404, 'Processo não encontrado. Use buscar para achar o código.');

async function acharCompromisso(amb, id) {
  let c;
  try { ({ compromisso: c } = await amb.rota('GET', `/api/compromissos/${id}`)); } catch (e) {
    if (!(e instanceof ErroHttp) || e.status !== 404) throw e;
    falha(404, 'Compromisso não encontrado. Confira o código com ver_agenda. Se for de um contato ainda sem cadastro de cliente, mude no painel do Rito.');
  }
  return c;
}
const apresentar = async (amb, c) => semVazios(itemCompromisso(c, { fuso: amb.fuso, equipe: await amb.equipe(), mascara: await amb.mascara() }));

function inicioFuturo(amb, data, hora) {
  const inicio = instanteNoFuso(data, hora, amb.fuso);
  if (Date.parse(inicio) < Date.now()) falha(400, `A data já passou. Hoje é ${amb.hoje}.`);
  return inicio;
}

// ---------- avisos ----------
async function avisoDeLembrete(amb, { clienteId, tipo, inicio }) {
  const quando = await amb.noBanco(() => quandoSaiLembrete({ clienteId, tipo, inicio }));
  if (quando === 'agora') return 'Ao gravar, o lembrete de WhatsApp para o cliente entra na fila agora e sai no próximo horário permitido.';
  if (quando === 'depois') return 'O Rito manda o lembrete de WhatsApp ao cliente sozinho, mais perto da data.';
  return 'O Rito não vai mandar lembrete ao cliente (sem autorização, sem telefone válido ou com o lembrete desligado): avise-o por fora.';
}
async function avisosDeHorario(amb, { id, clienteId, responsavelId, inicio }) {
  const { compromissos } = await amb.rota('GET', '/api/compromissos', { params: { de: inicio, ate: inicio } });
  const outros = compromissos.filter((c) => c.id !== id && c.situacao !== 'cancelado');
  return outros.flatMap((c) => (c.cliente_id === clienteId ? [`Já existe compromisso deste cliente nesse horário (compromisso ${c.id}).`]
    : responsavelId && c.responsavel_id === responsavelId ? [`Quem atende já tem outro compromisso nesse horário (compromisso ${c.id}).`] : []));
}

// ---------- compromissos ----------
async function criarCompromisso(args, amb) {
  const { u } = amb;
  const cliente = await acharCliente(amb, args.cliente);
  const processo = args.processo ? await acharProcesso(amb, args.processo) : null;
  semMarcador(args, cliente.nome);
  const inicio = inicioFuturo(amb, args.data, args.hora);
  const { tipo = 'atendimento', modalidade = 'presencial' } = args;
  const responsavelId = ehJuridico(u) ? u.id : null; // a mesma regra da rota
  const mascara = await amb.mascara();
  const { situacao: _s, compromisso: _c, ...previa } = await apresentar(amb, { ...args, tipo, modalidade, inicio, cliente_id: cliente.id, cliente_nome: cliente.nome,
    processo_id: processo?.id, responsavel_id: responsavelId });
  if (args.observacoes) previa.observacoes = mascara.texto(args.observacoes, { clienteId: cliente.id, processoId: processo?.id });

  const lembrete = await avisoDeLembrete(amb, { clienteId: cliente.id, tipo, inicio });
  const avisos = [lembrete, ...await avisosDeHorario(amb, { clienteId: cliente.id, responsavelId, inicio })];
  const iguais = mascara.mesmasIniciais(cliente.id).slice(0, 10);
  if (iguais.length) avisos.push(`Outros clientes têm as mesmas iniciais: ${iguais.map((id) => `cliente ${id}`).join(', ')}. Peça para conferir na ficha do cliente, no Rito, se o código ${cliente.id} é o certo.`);
  if (processo && !(await amb.noBanco(() => linha('SELECT 1 FROM processo_clientes WHERE processo_id = $1 AND cliente_id = $2', [processo.id, cliente.id])))) {
    avisos.push(`O processo ${processo.id} não está ligado a este cliente no Rito. Confirme com a pessoa.`);
  }
  return comPrevia('criar_compromisso', args, amb, { previa, avisos, gravar: async () => {
    const id = await amb.gravar('criar_compromisso', 'compromisso', async () => (await amb.rota('POST', '/api/compromissos', { corpo: semVazios({ cliente_id: cliente.id, processo_id: processo?.id,
      inicio, tipo, modalidade, titulo: args.titulo, local: args.local, observacoes: args.observacoes }) })).compromisso.id);
    return { gravado: true, compromisso: id, resumo: previa, avisos: [lembrete] };
  } });
}

async function alterarCompromisso(args, amb) {
  const c = await acharCompromisso(amb, args.compromisso);
  semMarcador(args, c.cliente_nome);
  if (!args.data !== !args.hora) falha(400, 'Envie data e hora juntas, mesmo que só uma mude.');
  const mudancas = {};
  for (const k of ['titulo', 'local', 'modalidade']) if (args[k] !== undefined && args[k] !== c[k]) mudancas[k] = args[k];
  // só manda o início se ele muda: a rota refaz os lembretes e desfaz a confirmação
  const inicio = args.data ? instanteNoFuso(args.data, args.hora, amb.fuso) : null;
  if (inicio && Date.parse(inicio) !== Date.parse(c.inicio)) mudancas.inicio = inicioFuturo(amb, args.data, args.hora);
  if (!Object.keys(mudancas).length) falha(400, 'Nada para alterar: o compromisso já está assim.');

  const avisos = [];
  let lembrete = null;
  if (mudancas.inicio) {
    if (c.situacao === 'confirmado') avisos.push('A confirmação do cliente será desfeita, porque valia para o horário antigo.');
    if (c.situacao === 'cancelado') avisos.push('Este compromisso está cancelado e, com a data nova, volta para a agenda.');
    if (c.situacao === 'realizado') avisos.push('Este compromisso está como realizado e, com a data nova, volta a ficar agendado.');
    lembrete = await avisoDeLembrete(amb, { clienteId: c.cliente_id, tipo: c.tipo, inicio });
    avisos.push(lembrete, ...await avisosDeHorario(amb, { id: c.id, clienteId: c.cliente_id, responsavelId: c.responsavel_id, inicio }));
  } else {
    if (c.situacao === 'cancelado') avisos.push('Este compromisso está cancelado e continua cancelado.');
    if (mudancas.local || mudancas.modalidade) avisos.push('O cliente não é avisado desta mudança, mesmo que já tenha recebido o endereço.');
  }
  const antes = await apresentar(amb, c);
  const depois = await apresentar(amb, { ...c, ...mudancas, situacao: mudancas.inicio ? 'agendado' : c.situacao });
  return comPrevia('alterar_compromisso', args, amb, { previa: { antes, depois }, avisos, gravar: async () => {
    await amb.gravar('alterar_compromisso', 'compromisso', async () => { await amb.rota('PATCH', `/api/compromissos/${c.id}`, { corpo: mudancas }); return c.id; });
    return { gravado: true, compromisso: c.id, resumo: depois, avisos: lembrete ? [lembrete] : [] };
  } });
}

async function confirmarCompromisso({ compromisso }, amb) {
  const c = await acharCompromisso(amb, compromisso);
  if (c.situacao === 'cancelado') falha(409, 'Este compromisso está cancelado. Para voltar com ele, marque data e hora com alterar_compromisso.');
  if (c.situacao === 'confirmado') falha(409, 'A presença neste compromisso já está confirmada.');
  await amb.gravar('confirmar_compromisso', 'compromisso', async () => { await amb.rota('POST', `/api/compromissos/${c.id}/confirmar`); return c.id; });
  return { gravado: true, compromisso: c.id, resumo: await apresentar(amb, { ...c, situacao: 'confirmado' }) };
}

async function cancelarCompromisso(args, amb) {
  const c = await acharCompromisso(amb, args.compromisso);
  if (c.situacao === 'cancelado') falha(409, 'Este compromisso já está cancelado.');
  const avisos = ['O cliente não é avisado do cancelamento: alguém precisa falar com ele.'];
  if (Date.parse(c.inicio) < Date.now()) avisos.push('Este compromisso já passou.');
  return comPrevia('cancelar_compromisso', args, amb, { previa: await apresentar(amb, c), avisos, gravar: async () => {
    await amb.gravar('cancelar_compromisso', 'compromisso', async () => { await amb.rota('POST', `/api/compromissos/${c.id}/cancelar`); return c.id; });
    return { gravado: true, compromisso: c.id, resumo: await apresentar(amb, { ...c, situacao: 'cancelado' }), avisos: avisos.slice(0, 1) };
  } });
}

// ---------- tarefas ----------
async function criarTarefa(args, amb) {
  const { u, hoje } = amb;
  const cliente = args.cliente ? await acharCliente(amb, args.cliente) : null;
  const processo = args.processo ? await acharProcesso(amb, args.processo) : null;
  semMarcador(args, cliente?.nome);
  const titulo = args.titulo.trim();
  const { tarefa: _t, ...resumo } = semVazios(itemComVencimento('tarefa', { vencimento: args.vencimento, cliente_id: cliente?.id, cliente_nome: cliente?.nome,
    processo_id: processo?.id, responsavel_id: u.id, responsavel_nome: u.nome }, titulo, { hoje, mascara: await amb.mascara() }));
  const igual = await amb.noBanco(() => linha(`SELECT id FROM tarefas WHERE situacao = 'aberta' AND responsavel_id = $1 AND titulo = $2
    AND vencimento IS NOT DISTINCT FROM $3::date AND cliente_id IS NOT DISTINCT FROM $4::int AND processo_id IS NOT DISTINCT FROM $5::int`,
  [u.id, titulo, args.vencimento ?? null, cliente?.id ?? null, processo?.id ?? null]));
  if (igual) return { gravado: false, tarefa: igual.id, resumo, avisos: ['A pessoa já tem esta tarefa aberta: nada foi gravado.'] };
  const id = await amb.gravar('criar_tarefa', 'tarefa', async () => (await amb.rota('POST', '/api/tarefas', { corpo: semVazios({ titulo, vencimento: args.vencimento,
    cliente_id: cliente?.id, processo_id: processo?.id }) })).tarefa.id);
  return { gravado: true, tarefa: id, resumo, avisos: args.vencimento && args.vencimento < hoje ? ['O vencimento já passou.'] : [] };
}

async function concluirTarefa({ tarefa: id }, amb) {
  const t = await amb.noBanco(() => linha(`SELECT t.*, c.nome AS cliente_nome, r.nome AS responsavel_nome FROM tarefas t
    LEFT JOIN clientes c ON c.id = t.cliente_id LEFT JOIN usuarios r ON r.id = t.responsavel_id WHERE t.id = $1`, [id]));
  if (!t) falha(404, 'Tarefa não encontrada. Confira o código com ver_tarefas.');
  if (t.situacao !== 'aberta') falha(409, `Esta tarefa já está ${t.situacao === 'concluida' ? 'concluída' : 'cancelada'}.`);
  await amb.gravar('concluir_tarefa', 'tarefa', async () => { await amb.rota('POST', `/api/tarefas/${id}/concluir`); return id; });
  return { gravado: true, resumo: semVazios(itemComVencimento('tarefa', t, t.titulo, { hoje: amb.hoje, mascara: await amb.mascara() })) };
}

// ---------- o que a IA lê ----------
const codigo = (oque, origem) => ({ type: 'integer', minimum: 1, description: `Código do ${oque} (só o número), que vem de ${origem}.` });
const COMPROMISSO = codigo('compromisso', 'ver_agenda');
const HORA = { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', description: 'Use HH:MM, de 00:00 a 23:59, no fuso do escritório.' };
const PREVIA = { type: 'string', maxLength: 60, description: 'O codigo_previa que veio na prévia. Só envie depois que a pessoa disser sim a ela.' };
const texto = (maxLength, description) => ({ type: 'string', minLength: 2, maxLength, description });
const TITULO = texto(200, 'Assunto curto, sem nome, iniciais nem código do cliente.');
const LOCAL = texto(200, 'Endereço, sala ou link da reunião. O cliente recebe este texto no lembrete.');
const MODALIDADE = { type: 'string', enum: ['presencial', 'online', 'telefone'], description: 'Como será o encontro.' };

export const ALTERACOES = [
  { nome: 'criar_compromisso', titulo: 'Marcar compromisso', destrutiva: false, executar: criarCompromisso,
    descricao: 'Marca compromisso de cliente já cadastrado. Sem codigo_previa não grava: devolve a prévia. Mostre-a à pessoa e, depois do sim, repita os mesmos dados com o codigo_previa. Não escreva nome, iniciais nem código do cliente no título: o Rito já mostra o cliente.',
    entrada: objeto({ cliente: codigo('cliente', 'buscar'), data: dataDe('Dia do compromisso.'), hora: HORA,
      tipo: { type: 'string', enum: ['atendimento', 'audiencia', 'pericia', 'outro'], description: 'Reunião com cliente é atendimento (padrão).' },
      titulo: TITULO, processo: codigo('processo', 'buscar'), modalidade: { ...MODALIDADE, description: 'Como será o encontro. Padrão: presencial.' }, local: LOCAL,
      observacoes: texto(1000, 'Anotação interna da equipe; o cliente não vê.'), codigo_previa: PREVIA }, ['cliente', 'data', 'hora']) },
  { nome: 'alterar_compromisso', titulo: 'Remarcar ou alterar compromisso', destrutiva: true, executar: alterarCompromisso,
    descricao: 'Remarca ou muda título, local ou modalidade. Data e hora vão sempre juntas. Sem codigo_previa não grava: devolve a prévia com o antes e o depois. Depois do sim, repita com o codigo_previa.',
    entrada: objeto({ compromisso: COMPROMISSO, data: dataDe('Novo dia; envie junto com a hora.'), hora: HORA, titulo: TITULO, local: LOCAL, modalidade: MODALIDADE, codigo_previa: PREVIA }, ['compromisso']) },
  { nome: 'confirmar_compromisso', titulo: 'Confirmar presença do cliente', destrutiva: false, executar: confirmarCompromisso,
    descricao: 'Registra que o cliente confirmou presença. Grava na hora. Não serve para aprovar uma prévia: para isso, repita a chamada anterior com o codigo_previa.',
    entrada: objeto({ compromisso: COMPROMISSO }, ['compromisso']) },
  { nome: 'cancelar_compromisso', titulo: 'Cancelar compromisso', destrutiva: true, executar: cancelarCompromisso,
    descricao: 'Cancela um compromisso, sem apagar. O cliente não é avisado. Sem codigo_previa não grava: devolve a prévia. Cancele um por vez, e só o que a pessoa pediu.',
    entrada: objeto({ compromisso: COMPROMISSO, codigo_previa: PREVIA }, ['compromisso']) },
  { nome: 'criar_tarefa', titulo: 'Criar tarefa', destrutiva: false, executar: criarTarefa,
    descricao: 'Cria uma tarefa para a própria pessoa. Grava na hora, sem prévia: use só quando ela pedir.',
    entrada: objeto({ titulo: { ...TITULO, description: 'O que fazer, sem nome, iniciais nem código do cliente.' }, vencimento: dataDe('Dia em que vence; sem ele, a tarefa fica sem data.'),
      cliente: codigo('cliente', 'buscar'), processo: codigo('processo', 'buscar') }, ['titulo']) },
  { nome: 'concluir_tarefa', titulo: 'Concluir tarefa', destrutiva: false, executar: concluirTarefa,
    descricao: 'Marca uma tarefa como concluída. Grava na hora: use só quando a pessoa disser qual.',
    entrada: objeto({ tarefa: codigo('tarefa', 'ver_tarefas') }, ['tarefa']) },
];
