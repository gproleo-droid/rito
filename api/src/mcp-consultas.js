// Ferramentas de consulta do MCP: agenda, tarefas, prazos, Radar, busca e cálculo de prazo. Nenhuma grava.
// Cada item é montado campo a campo (nunca espalhando o que a rota devolveu) e todo texto livre passa pela máscara.
import { somarDias, diasEntre } from './datas.js';
import { falha } from './http.js';
import { ehJuridico } from './auth.js';
import { lerNumeroCnj } from './cnj.js';
import { instanteNoFuso } from './fusos.js';
import { rotuloCliente, rotuloContato, rotuloProcesso, temNumeroLongo } from './mcp-mascara.js';

const MAX_CARACTERES = 42000; // o Claude Code tira da conversa resposta acima de 50 mil; sobra para o envelope
const TETO_AGENDA = 300, TETO_LISTA = 500, TETO_RADAR = 100, TETO_BUSCA = 20; // cortes das rotas
const MAX_DIAS_AGENDA = 60;
const SEM_DONO = 'sem responsável';
const DATA = 'AAAA-MM-DD, no fuso do escritório. Na dúvida sobre que dia é hoje, chame ver_agenda: o campo hoje informa a data e o dia da semana.';

// ---------- datas ----------
export const diaDaSemana = (dia) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'long' }).format(new Date(`${dia}T12:00:00Z`));
const comDiaDaSemana = (dia) => `${dia} (${diaDaSemana(dia)})`;
/** Instante → { data, hora, quando } no relógio do escritório. */
export function noRelogio(instante, fuso) {
  const d = new Date(instante);
  const data = new Intl.DateTimeFormat('en-CA', { timeZone: fuso }).format(d);
  const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  return { data, hora, quando: `${diaDaSemana(data)}, ${data.split('-').reverse().join('/')}, às ${hora}` };
}

// ---------- montagem da resposta ----------
const cheio = (v) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length);
export const semVazios = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => cheio(v)));
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// Corta os itens até a resposta inteira caber na conversa. `montar` recebe os que ficaram e devolve a resposta.
function caber(itens, montar) {
  const limpos = itens.map(semVazios);
  for (let n = limpos.length; ;) {
    const resposta = montar(limpos.slice(0, n));
    const tamanho = JSON.stringify(JSON.stringify(resposta)).length; // vai dentro de outro JSON: as aspas contam em dobro
    if (tamanho <= MAX_CARACTERES || n <= 1) return resposta;
    n = Math.max(1, Math.min(n - 1, Math.floor(n * MAX_CARACTERES / tamanho)));
  }
}
/** Agenda e Radar: sem continuação; `reduzir` diz à IA como ver o resto. */
const lista = (itens, reduzir, avisos, resto) => caber(itens, (cabem) => ({ ...resto, total: itens.length, mostrando: cabem.length, itens: cabem,
  avisos: cabem.length < itens.length ? [...avisos, `Só os primeiros ${cabem.length} de ${itens.length} vieram. ${reduzir}`] : avisos }));
/** Prazos e tarefas: a rota já pulou `pular` itens e leu até 500; o que não couber sai na próxima chamada. */
function listaEmPartes(itens, pular, avisos, resto) {
  const loteCheio = itens.length >= TETO_LISTA;
  const fim = pular + itens.length;
  const total = loteCheio ? `${fim} ou mais` : itens.length || !pular ? fim : null;
  const parcial = loteCheio || (pular && itens.length) ? [`${'vencidos' in resto ? 'vencidos' : 'vencidas'} e sem_responsavel contam só os ${itens.length} itens lidos a partir do ${pular + 1}º, não o total.`] : [];
  if (total === null) avisos = [...avisos, `Não há mais itens depois de pular ${pular}.`];
  return caber(itens, (cabem) => {
    const proximo = `repita a chamada com pular: ${pular + cabem.length}.`;
    const falta = cabem.length < itens.length ? [`Ficaram itens de fora: vieram ${cabem.length}, a partir do ${pular + 1}º, de ${total}. Para ver os próximos, ${proximo}`]
      : loteCheio ? [`Pode haver mais itens: cada chamada lê até ${TETO_LISTA}. Para conferir, ${proximo}`] : [];
    return { ...resto, total, mostrando: cabem.length, itens: cabem, avisos: [...avisos, ...parcial, ...falta] };
  });
}

const clienteDe = (id, nome) => rotuloCliente({ id, nome });

/** Um compromisso como a IA vê. Também usado pela prévia das alterações. */
export function itemCompromisso(c, { fuso, equipe, mascara }) {
  return {
    compromisso: c.id,
    tipo: c.tipo,
    // o título que vem do site e do WhatsApp traz o nome de quem pediu
    titulo: c.lead_id ? 'Reunião com contato' : mascara.texto(c.titulo, { clienteId: c.cliente_id, processoId: c.processo_id }),
    ...noRelogio(c.inicio, fuso),
    situacao: c.situacao,
    modalidade: c.modalidade,
    local: mascara.texto(c.local, { clienteId: c.cliente_id, processoId: c.processo_id, contatoId: c.lead_id }),
    cliente: c.cliente_id ? clienteDe(c.cliente_id, c.cliente_nome) : c.lead_id ? rotuloContato(c.lead_id) : null,
    processo: rotuloProcesso(c.processo_id),
    responsavel: c.responsavel_id ? equipe.get(c.responsavel_id) ?? null : SEM_DONO,
  };
}

// prazos e tarefas: mesma forma
export const itemComVencimento = (chave, x, titulo, { hoje, mascara }) => ({
  [chave]: x.id,
  titulo: mascara.texto(titulo, { clienteId: x.cliente_id, processoId: x.processo_id }),
  vencimento: x.vencimento ? comDiaDaSemana(x.vencimento) : null,
  vencido: x.vencimento && x.vencimento < hoje ? true : null,
  cliente: clienteDe(x.cliente_id, x.cliente_nome),
  processo: rotuloProcesso(x.processo_id),
  responsavel: x.responsavel_id ? x.responsavel_nome : SEM_DONO,
});

// ---------- ferramentas ----------
async function verAgenda(args, amb) {
  const { u, hoje, fuso } = amb;
  const de = args.de ?? (args.ate && args.ate < hoje ? args.ate : hoje);
  const ate = args.ate ?? somarDias(de, 7);
  if (ate < de) falha(400, 'ate precisa ser igual ou depois de de.');
  if (diasEntre(de, ate) > MAX_DIAS_AGENDA) falha(400, 'O período passa de 60 dias. Consulte em partes.');
  // a secretária cuida da agenda de todos; os demais começam pela própria
  const deQuem = args.de_quem ?? (u.papel === 'secretaria' ? 'escritorio' : 'eu');
  const fim = new Date(Date.parse(instanteNoFuso(somarDias(ate, 1), '00:00', fuso)) - 1).toISOString();
  const { compromissos } = await amb.rota('GET', '/api/compromissos', { params: { de: instanteNoFuso(de, '00:00', fuso), ate: fim } });

  const avisos = [];
  if (compromissos.length >= TETO_AGENDA) avisos.push(`O período chegou a ${TETO_AGENDA} compromissos, o máximo por consulta: pode haver outros depois. Reduza o período.`);
  const valem = compromissos.filter((c) => c.situacao !== 'cancelado');
  const meus = deQuem === 'eu' ? valem.filter((c) => c.responsavel_id === u.id) : valem;
  const contexto = { fuso, equipe: await amb.equipe(), mascara: await amb.mascara() };
  return lista(meus.map((c) => itemCompromisso(c, contexto)), 'Reduza o período para ver o resto.', avisos, {
    hoje: comDiaDaSemana(hoje), filtro: { de, ate, de_quem: deQuem },
    sem_responsavel: valem.filter((c) => !c.responsavel_id).length,
    cancelados: compromissos.length - valem.length,
    abrir_no_rito: amb.link('agenda') });
}

async function verTarefas({ ate, de_quem: deQuem = 'eu', pular = 0 }, amb) {
  const { u, hoje } = amb;
  const { tarefas, sem_data: semData } = await amb.rota('GET', '/api/tarefas',
    { params: { ordem: 'hoje', pular: String(pular), ...(ate ? { ate } : {}), ...(deQuem === 'eu' ? { responsavel: 'eu' } : {}) } });
  const avisos = [];
  if (deQuem === 'todas' && !ehJuridico(u)) avisos.push('O cargo desta pessoa mostra só as tarefas dela e as sem responsável.');
  if (semData) avisos.push(`${plural(semData, 'tarefa sem vencimento ficou', 'tarefas sem vencimento ficaram')} de fora. Para ver, consulte sem o ate.`);
  const mascara = await amb.mascara();
  return listaEmPartes(tarefas.map((t) => itemComVencimento('tarefa', t, t.titulo, { hoje, mascara })), pular, avisos, {
    hoje: comDiaDaSemana(hoje), filtro: semVazios({ ate, de_quem: deQuem, pular }),
    vencidas: tarefas.filter((t) => t.vencimento && t.vencimento < hoje).length,
    sem_responsavel: tarefas.filter((t) => !t.responsavel_id).length,
    abrir_no_rito: amb.link('agenda') });
}

async function verPrazos({ ate, de_quem: deQuem = 'eu', pular = 0 }, amb) {
  const { hoje } = amb;
  const fim = ate ?? somarDias(hoje, 30);
  // eu_ou_sem, e não eu: o prazo sem dono sumiria justamente de quem perguntou
  const { prazos } = await amb.rota('GET', '/api/prazos',
    { params: { ordem: 'hoje', pular: String(pular), ate: fim, ...(deQuem === 'eu' ? { responsavel: 'eu_ou_sem' } : {}) } });
  const mascara = await amb.mascara();
  return listaEmPartes(prazos.map((z) => itemComVencimento('prazo', z, z.descricao, { hoje, mascara })), pular, [], {
    hoje: comDiaDaSemana(hoje), filtro: { ate: fim, de_quem: deQuem, pular },
    vencidos: prazos.filter((z) => z.vencimento < hoje).length,
    sem_responsavel: prazos.filter((z) => !z.responsavel_id).length,
    abrir_no_rito: amb.link('prazos') });
}

// "Intimação: Sentença (TJPR)": ao lado do código do processo, a sigla ajudaria a achar o processo público
const semTribunal = (i) => (i.tipo === 'intimacao' ? i.titulo.replace(/ \([A-Z][A-Z0-9-]{1,9}\)(?= · |$)/, '') : i.titulo);
const TIPOS_RADAR = ['prazo', 'intimacao', 'movimentacao', 'tarefa', 'compromisso'];
async function verRadar({ dias = 7, de_quem: deQuem = 'eu' }, amb) {
  const { hoje, fuso } = amb;
  const radar = await amb.rota('GET', '/api/radar', { params: { de: deQuem, dias: String(dias), tipos: TIPOS_RADAR.join(','), ordem: 'hoje' } });
  const avisos = [];
  for (const t of TIPOS_RADAR) if (radar.itens.filter((i) => i.tipo === t).length >= TETO_RADAR) avisos.push(`O tipo ${t} chegou a ${TETO_RADAR} itens, o máximo por consulta: pode haver outros. Abra o Rito para ver todos.`);
  const mascara = await amb.mascara();
  const item = (i) => {
    const clienteId = i.cliente?.id ?? undefined;
    const compromisso = i.tipo === 'compromisso';
    const instante = compromisso ? i.data_compromisso : i.quando;
    const soData = /^\d{4}-\d{2}-\d{2}$/.test(instante);
    const { data, hora } = soData ? { data: instante } : noRelogio(instante, fuso);
    return { tipo: i.tipo,
      titulo: compromisso ? i.titulo.split(':')[0] : mascara.texto(semTribunal(i), { clienteId, processoId: i.processo?.id }), // depois dos dois-pontos vem o nome
      urgencia: i.urgencia, motivo: mascara.texto(i.motivo, { clienteId, processoId: i.processo?.id }), data, hora: compromisso ? hora : null,
      cliente: clienteId ? clienteDe(clienteId, i.cliente.nome) : i.cliente ? 'contato' : null,
      processo: rotuloProcesso(i.processo?.id),
      responsavel: i.responsavel ? i.responsavel.nome : SEM_DONO };
  };
  return lista(radar.itens.map(item), 'Os mais urgentes vêm primeiro; abra o Rito para ver o resto.', avisos,
    { hoje: comDiaDaSemana(hoje), filtro: { dias, de_quem: radar.de }, abrir_no_rito: amb.link('radar') });
}

const RECUSA_BUSCA = 'A busca aceita o nome do cliente ou o número completo do processo (20 dígitos, conferidos). Pedaço de número, CPF, CNPJ e telefone não servem. Busque pelo nome ou pergunte à pessoa o código que aparece no painel do Rito, na página do cliente e do processo. Se já tem o código (o 12 de "cliente 12"), use-o direto: não precisa buscar.';
const SO_NUMERO = /^[^\p{L}]*\d[^\p{L}]*$/u;
const NUMERO_ROTULADO = /\b(?:cpf|cnpj|rg|oab|tel|telefone|fone|celular|whatsapp|cliente|contato|processo|autos)\b[^\p{L}\d]*(?:n[º°o.]*\s*)?\d/iu;
/** Como buscar o que a pessoa disse: { por, q }. Recusa, sem consultar o banco, o número que serviria para adivinhar dado. */
function lerTermo(texto) {
  const termo = texto.trim();
  const t = termo.normalize('NFKC').replace(/\p{Cf}/gu, '');
  const numero = t.replace(/^(?:processo|autos)\s*(?:n[º°o.]*\s*)?/i, '');
  if (SO_NUMERO.test(numero)) {
    const cnj = lerNumeroCnj(numero);
    if (!cnj.erro) return { por: 'processo', q: cnj.limpo };
  }
  if (SO_NUMERO.test(t) || NUMERO_ROTULADO.test(t) || temNumeroLongo(t)) falha(400, RECUSA_BUSCA);
  return { por: 'nome', q: termo };
}
async function buscar({ texto }, amb) {
  const { por, q } = lerTermo(texto);
  const { grupos } = await amb.rota('GET', '/api/busca', { params: { por, q, limite: String(TETO_BUSCA) } });
  const doTipo = (t) => grupos.find((g) => g.tipo === t)?.itens ?? [];
  const clientes = doTipo('clientes'), processos = doTipo('processos');

  const mascara = clientes.length ? await amb.mascara() : null; // lê o cadastro inteiro: só quando há rótulo a conferir
  const avisos = [];
  if (!clientes.length && !processos.length) {
    avisos.push(por === 'processo' ? 'Nada encontrado com esse número entre os processos que esta pessoa vê no Rito. Confira o número ou busque pelo nome do cliente.'
      : 'Nada encontrado. Confira a escrita com a pessoa, com e sem acento: a busca diferencia José de Jose.');
  }
  if (clientes.length > 1 || processos.length > 1) avisos.push('Mais de um resultado: pergunte à pessoa qual é, mostrando os códigos. Se ela não reconhecer, o código aparece no Rito, no topo da página do cliente e do processo.');
  if ([clientes, processos].some((l) => l.length >= TETO_BUSCA)) avisos.push(`A busca mostra até ${TETO_BUSCA} de cada. Peça um nome mais completo.`);
  for (const c of clientes) {
    const iguais = mascara.mesmasIniciais(c.id).filter((id) => !clientes.some((o) => o.id === id)).slice(0, 10);
    if (iguais.length) avisos.push(`${clienteDe(c.id, c.titulo)} tem as mesmas iniciais de ${iguais.map((id) => `cliente ${id}`).join(', ')}. Fale sempre pelo código.`);
  }
  return { clientes: clientes.map((c) => ({ codigo: c.id, cliente: clienteDe(c.id, c.titulo) })),
    processos: processos.map((p) => ({ codigo: p.id, processo: rotuloProcesso(p.id) })), avisos };
}

async function calcularPrazo({ inicio, dias, dias_uteis: uteis = true, tribunal, processo }, amb) {
  const r = await amb.rota('POST', '/api/prazos/calcular', { corpo: semVazios({ inicio, dias, dias_uteis: uteis, tribunal, processo_id: processo }) });
  const sigla = r.tribunal?.toUpperCase();
  const peloProcesso = sigla && !tribunal; // quem perguntou pelo código não disse o tribunal: ele não vai
  return { hoje: comDiaDaSemana(amb.hoje), inicio: comDiaDaSemana(r.inicio), dias: r.dias, dias_uteis: r.dias_uteis, tribunal: peloProcesso ? undefined : sigla,
    vencimento: comDiaDaSemana(r.vencimento), nao_contados: r.nao_contados.map(({ data, motivo }) => ({ data, motivo })),
    avisos: peloProcesso ? r.avisos.map((a) => a.replaceAll(`do ${sigla}`, 'do tribunal do processo')) : r.avisos, observacao: r.observacao };
}

// ---------- o que a IA lê ----------
export const objeto = (properties, required = []) => ({ type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false });
export const dataDe = (oque) => ({ type: 'string', format: 'date', description: `${oque} ${DATA}` });
const deQuem = (valores, description) => ({ type: 'string', enum: valores, description });
const PULAR = { type: 'integer', minimum: 0, description: 'Quantos itens pular, para ver a continuação da lista: pular da chamada anterior + mostrando. Padrão: 0.' };
const ORDEM = 'Ordem: hoje, vencidos na última semana, próximos, vencidos antigos';
const CONTINUA = 'Se o aviso indicar um pular, repita a chamada com ele antes de afirmar que viu tudo.';

export const CONSULTAS = [
  { nome: 'ver_agenda', titulo: 'Ver agenda', executar: verAgenda,
    descricao: 'Mostra compromissos (atendimento, audiência, perícia) de um período. Sem datas, traz de hoje a 7 dias. Não inclui prazos nem tarefas: para falar do dia inteiro, use também ver_prazos e ver_tarefas.',
    entrada: objeto({ de: dataDe('Primeiro dia. Padrão: hoje.'), ate: dataDe('Último dia, incluído. Padrão: 7 dias depois do primeiro; no máximo 60.'),
      de_quem: deQuem(['eu', 'escritorio'], 'eu: só os compromissos da pessoa. escritorio: os de toda a equipe e os sem responsável. Padrão: eu (secretária: escritorio).') }) },
  { nome: 'ver_tarefas', titulo: 'Ver tarefas', executar: verTarefas,
    descricao: `Mostra tarefas abertas. Não inclui compromissos nem prazos processuais. ${ORDEM}, sem data. vencidas e sem_responsavel contam só o que esta chamada leu. ${CONTINUA}`,
    entrada: objeto({ ate: dataDe('Só as que vencem até este dia, inclusive as atrasadas. Sem ele, vêm todas.'),
      de_quem: deQuem(['eu', 'todas'], 'eu: as da pessoa e as sem responsável. todas: as de toda a equipe. Padrão: eu.'), pular: PULAR }) },
  { nome: 'ver_prazos', titulo: 'Ver prazos', executar: verPrazos,
    descricao: `Mostra prazos processuais abertos, inclusive vencidos e sem responsável. Se houver algum vencido ou sem responsável, diga isso primeiro. ${ORDEM}. vencidos e sem_responsavel contam só o que esta chamada leu. ${CONTINUA}`,
    entrada: objeto({ ate: dataDe('Último dia de vencimento, incluído. Padrão: 30 dias depois de hoje.'),
      de_quem: deQuem(['eu', 'todos'], 'eu: os da pessoa e os sem responsável. todos: os de toda a equipe. Padrão: eu.'), pular: PULAR }) },
  { nome: 'ver_radar', titulo: 'Ver o que é urgente', executar: verRadar,
    descricao: 'Mostra o que pede atenção agora, do mais urgente ao menos. Use para "o que é urgente?". Para um período, use ver_agenda ou ver_prazos.',
    entrada: objeto({ dias: { type: 'integer', minimum: 1, maximum: 30, description: 'Quantos dias à frente olhar os prazos, de 1 a 30. Padrão: 7.' },
      de_quem: deQuem(['eu', 'todos'], 'eu: o que é da pessoa e o que está sem responsável. todos: o escritório inteiro. Padrão: eu.') }) },
  { nome: 'buscar', titulo: 'Buscar cliente ou processo', executar: buscar,
    descricao: 'Acha o código de um cliente e dos processos dele pelo nome, ou o de um processo pelo número completo. Pedaço de número, CPF, CNPJ e telefone são recusados. Use quando a pessoa disser um nome e outra ferramenta pedir o código. Com mais de um resultado, pergunte qual é; nunca escolha sozinho.',
    entrada: objeto({ texto: { type: 'string', minLength: 3, maxLength: 100, description: 'Nome do cliente, como a pessoa disse, ou o número completo do processo (20 dígitos).' } }, ['texto']) },
  { nome: 'calcular_prazo', titulo: 'Calcular prazo', executar: calcularPrazo,
    descricao: 'Estima o vencimento de um prazo e lista os dias não contados. Use sempre esta ferramenta, nunca calcule por conta própria, e repasse todos os avisos. Não grava nada.',
    entrada: objeto({ inicio: dataDe('Dia da intimação ou da publicação; a contagem começa no dia seguinte.'),
      dias: { type: 'integer', minimum: 1, maximum: 3650, description: 'Quantidade de dias do prazo.' },
      dias_uteis: { type: 'boolean', description: 'true: dias úteis (padrão, processo civil e trabalhista). false: dias corridos.' },
      tribunal: { type: 'string', maxLength: 12, description: 'Sigla do tribunal, como TJPR ou TRT9, para usar o calendário dele.' },
      processo: { type: 'integer', minimum: 1, description: 'Código do processo no Rito, no lugar do tribunal.' } }, ['inicio', 'dias']) },
];
