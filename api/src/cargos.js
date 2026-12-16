// Cargos do escritório (modelo do Zapflow, server/permissoes.mjs, adaptado ao Rito).
//
// Cada pessoa da equipe pode ter um cargo (Recepcionista, Estagiário, Financeiro...). O cargo tem:
//   - papel_base: advogado | estagiario | secretaria. É o papel que a pessoa passa a ter (a RLS de processos e as
//     travas de "ato de advogado" continuam valendo por ele);
//   - permissoes.modulos: para cada tela, quais ações (ver, criar, editar, apagar);
//   - permissoes.especiais: ver valores em R$, exportar, cadastrar números de WhatsApp, passar conversa, fila sem equipe;
//   - permissoes.alcance: no WhatsApp, só as conversas dela (meus), as das equipes dela (equipe) ou todas (escritorio);
//   - nivel: hierarquia (2 = mais alto, 9 = mais baixo). O responsável (dono) está acima de todos e não tem cargo.
//
// Blindagem: o cargo só RESTRINGE. Toda requisição de quem tem cargo passa por exigirCargo() ANTES das rotas e do
// cache: rota sem regra é recusada (403), ação fora do cargo é recusada, conversa fora do alcance é recusada (404,
// para não confirmar que existe). As respostas passam por filtrarResposta(): sem "ver valores", nenhum campo em
// centavos sai do servidor; listas de conversas saem só com as do alcance.
import { linha, linhas, query } from './db.js';
import { falha, texto, inteiro, opcao } from './http.js';
import { exigirDono } from './auth.js';

export const MODULOS = [
  { id: 'radar', nome: 'Radar', grupo: 'Atendimento' },
  { id: 'whatsapp', nome: 'WhatsApp', grupo: 'Atendimento' },
  { id: 'agenda', nome: 'Agenda e tarefas', grupo: 'Atendimento' },
  { id: 'clientes', nome: 'Clientes e contatos', grupo: 'Atendimento' },
  { id: 'documentos', nome: 'Documentos', grupo: 'Atendimento' },
  { id: 'processos', nome: 'Processos e cronogramas', grupo: 'Jurídico' },
  { id: 'intimacoes', nome: 'Intimações', grupo: 'Jurídico' },
  { id: 'pecas', nome: 'Peças e petições', grupo: 'Jurídico' },
  { id: 'financeiro', nome: 'Financeiro', grupo: 'Gestão' },
  { id: 'relatorios', nome: 'Relatórios', grupo: 'Gestão' },
  { id: 'chat', nome: 'Chat da equipe', grupo: 'Escritório' },
  { id: 'equipe', nome: 'Equipe e auditoria', grupo: 'Escritório' },
  { id: 'configuracoes', nome: 'Configurações', grupo: 'Escritório' },
];
export const ACOES = ['ver', 'criar', 'editar', 'apagar'];
export const ESPECIAIS = [
  { id: 'ver_valores', nome: 'Ver valores em R$', dica: 'Sem isto, honorários, a receber e despesas aparecem sem valor.' },
  { id: 'exportar', nome: 'Exportar dados de cliente', dica: 'Baixar a ficha completa (LGPD).' },
  { id: 'atender_fila', nome: 'Atender a fila sem equipe', dica: 'Conversas que ainda não têm equipe nem responsável.' },
  { id: 'atribuir_conversas', nome: 'Passar conversa para outra pessoa', dica: 'Sem isto, só puxa para si.' },
  { id: 'conectar_whatsapp', nome: 'Cadastrar números de WhatsApp', dica: 'Criar, ligar e desligar números.' },
];
export const ALCANCES = [
  { id: 'meus', nome: 'Só as conversas dela' },
  { id: 'equipe', nome: 'As das equipes dela' },
  { id: 'escritorio', nome: 'Todas do escritório' },
];
const IDS_MODULOS = MODULOS.map((m) => m.id);
const IDS_ESPECIAIS = ESPECIAIS.map((e) => e.id);
const IDS_ALCANCES = ALCANCES.map((a) => a.id);
const TUDO = ['ver', 'criar', 'editar', 'apagar'];

// cargos prontos (o escritório cria a partir deles e ajusta)
export const MODELOS = [
  {
    nome: 'Recepcionista', cor: '#52525b', papel_base: 'secretaria', nivel: 6,
    descricao: 'Atende o WhatsApp das equipes dela, marca agenda e cadastra cliente. Não vê processo por dentro nem valores.',
    permissoes: { modulos: { radar: ['ver'], whatsapp: ['ver', 'criar', 'editar'], agenda: TUDO, clientes: ['ver', 'criar', 'editar'],
      documentos: ['ver', 'criar'], chat: ['ver', 'criar'] }, especiais: ['atender_fila'], alcance: 'equipe' },
  },
  {
    nome: 'Estagiário', cor: '#3f3f46', papel_base: 'estagiario', nivel: 7,
    descricao: 'Acompanha os processos liberados, escreve peças e cumpre o cronograma. Não pratica ato de advogado nem vê valores.',
    permissoes: { modulos: { radar: ['ver'], whatsapp: ['ver', 'criar'], agenda: ['ver', 'criar', 'editar'], clientes: ['ver'],
      documentos: ['ver', 'criar'], processos: ['ver', 'editar'], intimacoes: ['ver', 'editar'], pecas: ['ver', 'criar', 'editar'],
      chat: ['ver', 'criar'] }, especiais: [], alcance: 'meus' },
  },
  {
    nome: 'Advogado associado', cor: '#27272a', papel_base: 'advogado', nivel: 3,
    descricao: 'Trabalha tudo do jurídico e atende as equipes dele. Vê o financeiro, não mexe em configurações.',
    permissoes: { modulos: { radar: ['ver'], whatsapp: TUDO, agenda: TUDO, clientes: TUDO, documentos: TUDO, processos: TUDO,
      intimacoes: TUDO, pecas: TUDO, financeiro: ['ver', 'criar'], relatorios: ['ver'], chat: ['ver', 'criar'] },
      especiais: ['ver_valores', 'atribuir_conversas', 'atender_fila'], alcance: 'equipe' },
  },
  {
    nome: 'Financeiro', cor: '#3f6212', papel_base: 'secretaria', nivel: 5,
    descricao: 'Contratos, recebimentos, despesas e faturas. Não abre WhatsApp nem processos.',
    permissoes: { modulos: { radar: ['ver'], clientes: ['ver'], documentos: ['ver'], financeiro: TUDO, relatorios: ['ver'],
      chat: ['ver', 'criar'] }, especiais: ['ver_valores', 'exportar'], alcance: 'meus' },
  },
];

/** Limpa o que veio da tela: só módulos/ações/especiais conhecidos; criar, editar ou apagar implicam ver. */
export function normalizarPermissoes(p = {}) {
  const modulos = {};
  const entrada = p && typeof p.modulos === 'object' && p.modulos ? p.modulos : {};
  for (const id of IDS_MODULOS) {
    const acoes = Array.isArray(entrada[id]) ? ACOES.filter((a) => entrada[id].includes(a)) : [];
    if (acoes.length && !acoes.includes('ver')) acoes.unshift('ver');
    if (acoes.length) modulos[id] = acoes;
  }
  const especiais = Array.isArray(p.especiais) ? IDS_ESPECIAIS.filter((e) => p.especiais.includes(e)) : [];
  const alcance = IDS_ALCANCES.includes(p.alcance) ? p.alcance : 'meus';
  return { modulos, especiais, alcance };
}

export const pode = (perm, modulo, acao = 'ver') => !!perm?.modulos?.[modulo]?.includes(acao);
export const temEspecial = (perm, id) => !!perm?.especiais?.includes(id);
// quem tem cargo (o dono nunca tem: ele está acima de qualquer cargo)
export const comCargo = (u) => !!u?.cargo && u.papel !== 'dono';

/** Cargo da pessoa (ou null). Lido dentro do escritório dela (a tabela tem RLS). */
export async function cargoDoUsuario(u) {
  if (!u?.cargo_id || u.papel === 'dono') return null;
  const { comConta } = await import('./db.js');
  const c = await comConta(u.conta_id, () => linha('SELECT id, nome, cor, papel_base, nivel, permissoes FROM cargos WHERE id = $1', [u.cargo_id]));
  return c ? { ...c, permissoes: normalizarPermissoes(c.permissoes) } : null;
}

// ---------- rota → módulo ----------
// A primeira regra que casa decide. modulo null = livre para qualquer pessoa logada (a própria rota ainda confere o
// resto). Rota que não casa com nenhuma regra: recusada para quem tem cargo.
const REGRAS = [
  [/^\/api\/(eu|termos)(\/|$)/, null],
  [/^\/api\/mcp(\/|$)/, null], // cada pessoa conecta a própria IA; ligar é só do dono (rotas-mcp.js)
  [/^\/api\/busca$/, null], // a resposta é filtrada por módulo (filtrarResposta)
  [/^\/api\/notificacoes(\/lidas)?$/, null], // são os itens do Radar já recortados pelo cargo (filtrarRadar)
  [/^\/api\/site(\/|$)/, 'configuracoes'], // site do escritório (a escrita é só do responsável)
  [/^\/api\/(equipe|equipes)$/, null, ['GET']], // nomes da equipe para escolher responsável
  [/^\/api\/ajustes$/, null, ['GET']], // fuso e preferências do escritório
  [/^\/api\/radar(\/|$)/, 'radar'],
  [/^\/api\/whatsapp\/numeros(\/|$)/, 'whatsapp'],
  [/^\/api\/whatsapp\/setores(\/|$)/, 'equipe'],
  [/^\/api\/whatsapp\/(ia|equipe)(\/|$)/, 'configuracoes'],
  [/^\/api\/whatsapp(\/|$)/, 'whatsapp'],
  [/^\/api\/(compromissos|tarefas)(\/|$)/, 'agenda'],
  [/^\/api\/(clientes|leads|casos|documentos-pendentes)(\/|$)/, 'clientes'],
  [/^\/api\/(documentos|acervo)(\/|$)/, 'documentos'],
  [/^\/api\/(processos|prazos|movimentacoes|compartilhamentos|tribunais|consultas|monitoramento|coletor|mni)(\/|$)/, 'processos'],
  [/^\/api\/(intimacoes|oabs)(\/|$)/, 'intimacoes'],
  [/^\/api\/(pecas|peticoes|legislacao)(\/|$)/, 'pecas'],
  [/^\/api\/(honorarios|despesas|faturas|apontamentos|financeiro|faturamento|tabelas-honorarios|tipos-despesa|tipos-atividade|categorias-profissionais)(\/|$)/, 'financeiro'],
  [/^\/api\/(relatorios|jurimetria)(\/|$)/, 'relatorios'],
  [/^\/api\/chat(\/|$)/, 'chat'],
  [/^\/api\/(equipe|equipes|auditoria|cargos)(\/|$)/, 'equipe'],
  [/^\/api\/(ajustes|conexoes|integracoes|webhooks|tokens|meta)(\/|$)/, 'configuracoes'],
];
// POST que só lê (perguntar aos autos, consultar a lei) e POST que é edição (puxar/soltar conversa, concluir)
const POST_DE_LEITURA = [/^\/api\/whatsapp\/assistente\/simular$/, /^\/api\/processos\/\d+\/(perguntar|autos\/perguntar|sincronizar)$/, /^\/api\/legislacao\//, /^\/api\/consultas$/];
const POST_DE_EDICAO = [/^\/api\/whatsapp\/inbox\/\d+\/(puxar|soltar)$/, /\/concluir$/, /\/reabrir$/, /\/(ler|lida|vista|vistas|cumprir|adiar)$/];
const DELETE_DA_PROPRIA_AUTORIA = [/^\/api\/chat\/mensagens\/\d+$/];
// rotas que exigem uma ação especial além do módulo
const ESPECIAL_DA_ROTA = [
  [/^\/api\/clientes\/\d+\/exportar$/, 'exportar'],
  [/^\/api\/whatsapp\/numeros(\/|$)/, 'conectar_whatsapp', ['POST', 'PATCH', 'PUT', 'DELETE']],
];

export function moduloDaRota(caminho, metodo) {
  for (const [re, modulo, metodos] of REGRAS) {
    if (!re.test(caminho)) continue;
    if (metodos && !metodos.includes(metodo)) continue;
    return { modulo };
  }
  return null;
}

export function acaoDoMetodo(caminho, metodo) {
  if (metodo === 'GET' || metodo === 'HEAD') return 'ver';
  // apagar a própria mensagem do chat (a rota confere que é de quem pede): conta como escrever, não como apagar
  if (metodo === 'DELETE') return DELETE_DA_PROPRIA_AUTORIA.some((re) => re.test(caminho)) ? 'criar' : 'apagar';
  if (metodo === 'PATCH' || metodo === 'PUT') return 'editar';
  if (POST_DE_LEITURA.some((re) => re.test(caminho))) return 'ver';
  if (POST_DE_EDICAO.some((re) => re.test(caminho))) return 'editar';
  return 'criar';
}

const NOME_ACAO = { ver: 'ver', criar: 'criar', editar: 'editar', apagar: 'apagar' };

// ---------- alcance das conversas ----------
async function setoresDe(u) {
  if (u.__setores) return u.__setores;
  u.__setores = (await linhas('SELECT setor_id FROM equipe_membros WHERE usuario_id = $1', [u.id])).map((r) => r.setor_id);
  return u.__setores;
}
async function numerosDosSetores(u) {
  if (u.__numeros) return u.__numeros;
  const setores = await setoresDe(u);
  u.__numeros = setores.length
    ? (await linhas('SELECT DISTINCT numero_id FROM wa_numero_setores WHERE setor_id = ANY($1::int[])', [setores])).map((r) => r.numero_id)
    : [];
  return u.__numeros;
}

/** A conversa está no alcance do cargo? (conv: { responsavel_id, setor_id, numero_id }) */
export async function conversaNoAlcance(u, conv) {
  if (!comCargo(u)) return true;
  const p = u.cargo.permissoes;
  if (p.alcance === 'escritorio') return true;
  if (conv.responsavel_id === u.id) return true;
  const naFila = conv.responsavel_id == null && conv.setor_id == null;
  if (p.alcance === 'meus') return naFila && temEspecial(p, 'atender_fila') && conv.numero_id == null;
  const setores = await setoresDe(u);
  if (conv.setor_id != null && setores.includes(conv.setor_id)) return true;
  if (conv.numero_id != null) {
    // número de outra equipe: só quem é de uma equipe ligada a ele
    if (!(await numerosDosSetores(u)).includes(conv.numero_id)) return false;
    return conv.setor_id == null; // chegou pelo número da equipe e ainda não foi passada a outra equipe
  }
  return naFila && temEspecial(p, 'atender_fila');
}

const ROTA_CONVERSA = /^\/api\/whatsapp\/(?:inbox|conversas)\/(\d+)(\/|$)/;
const ROTA_MIDIA = /^\/api\/whatsapp\/midias\/(\d+)$/;

/**
 * Confere a requisição de quem tem cargo. Chamada dentro do escritório (comConta), antes das rotas e do cache.
 * Lança 403 (ou 404 para conversa fora do alcance).
 */
export async function exigirCargo(req, caminho, corpo, u) {
  if (!comCargo(u)) return;
  const metodo = req.method;
  const regra = moduloDaRota(caminho, metodo);
  if (!regra) falha(403, 'Seu cargo não dá acesso a isto.');
  const p = u.cargo.permissoes;
  if (regra.modulo) {
    const acao = acaoDoMetodo(caminho, metodo);
    if (!pode(p, regra.modulo, acao)) {
      const nome = MODULOS.find((m) => m.id === regra.modulo)?.nome || regra.modulo;
      falha(403, `Seu cargo (${u.cargo.nome}) não permite ${NOME_ACAO[acao]} em ${nome}.`);
    }
  }
  for (const [re, especial, metodos] of ESPECIAL_DA_ROTA) {
    if (re.test(caminho) && (!metodos || metodos.includes(metodo)) && !temEspecial(p, especial)) {
      falha(403, `Seu cargo (${u.cargo.nome}) não permite: ${ESPECIAIS.find((e) => e.id === especial).nome.toLowerCase()}.`);
    }
  }
  // conversa do WhatsApp: precisa estar no alcance (inclusive mídia, notas, contato, puxar/soltar)
  let conv = null;
  let r = caminho.match(ROTA_CONVERSA);
  if (r) conv = await linha('SELECT id, responsavel_id, setor_id, numero_id FROM wa_conversas WHERE id = $1', [Number(r[1])]);
  else if ((r = caminho.match(ROTA_MIDIA))) {
    conv = await linha(`SELECT c.id, c.responsavel_id, c.setor_id, c.numero_id FROM wa_midias m JOIN wa_conversas c ON c.id = m.conversa_id
      WHERE m.id = $1`, [Number(r[1])]);
  }
  if (r && conv && !(await conversaNoAlcance(u, conv))) falha(404, 'Conversa não encontrada.');
  // passar a conversa para outra pessoa ou equipe: só com a ação especial (puxar para si continua livre)
  if (r && (metodo === 'PATCH') && corpo && typeof corpo === 'object') {
    const outraPessoa = corpo.responsavel_id !== undefined && corpo.responsavel_id !== null && Number(corpo.responsavel_id) !== u.id;
    if ((outraPessoa || corpo.setor_id !== undefined) && !temEspecial(p, 'atribuir_conversas')) {
      falha(403, `Seu cargo (${u.cargo.nome}) não permite passar a conversa para outra pessoa ou equipe.`);
    }
  }
}

// ---------- o que sai na resposta ----------
const CAMPO_DE_VALOR = /(_centavos|^valor(_|$)|^total(_|$))/;
function semValores(v) {
  if (Array.isArray(v)) return v.map(semValores);
  if (!v || typeof v !== 'object' || Buffer.isBuffer(v)) return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (CAMPO_DE_VALOR.test(k) && (typeof x === 'number' || typeof x === 'string' || x === null)) { out[k] = null; continue; }
    out[k] = semValores(x);
  }
  return out;
}

const BUSCA_MODULO = { clientes: 'clientes', leads: 'clientes', contatos: 'clientes', processos: 'processos', prazos: 'processos',
  documentos: 'documentos', pecas: 'pecas', intimacoes: 'intimacoes', compromissos: 'agenda', tarefas: 'agenda', honorarios: 'financeiro' };

/** Ajusta a resposta para o cargo (chamada antes do cache, que é por pessoa). */
export async function filtrarResposta(u, caminho, metodo, resposta) {
  if (!comCargo(u) || !resposta || resposta[0] >= 300) return resposta;
  let corpo = resposta[1];
  if (!corpo || typeof corpo !== 'object' || Buffer.isBuffer(corpo) || corpo.__binario || typeof corpo.__arquivo === 'string') return resposta;
  const p = u.cargo.permissoes;
  // listas de conversas: só as do alcance (e os contadores refeitos a partir delas)
  if (metodo === 'GET' && /^\/api\/whatsapp\/(inbox|conversas)$/.test(caminho) && Array.isArray(corpo.conversas)) {
    const ok = [];
    for (const c of corpo.conversas) if (await conversaNoAlcance(u, c)) ok.push(c);
    corpo = { ...corpo, conversas: ok };
    if (corpo.contadores) {
      const abertas = ok.filter((c) => c.status !== 'resolvida');
      corpo.contadores = {
        abertas: abertas.length,
        aguardando: abertas.filter((c) => c.vez === 'escritorio' || c.aguardando_equipe_desde).length,
        minhas: abertas.filter((c) => c.responsavel_id === u.id).length,
        resolvidas: ok.length - abertas.length,
      };
    }
  }
  // busca global: só os grupos dos módulos que o cargo vê
  if (caminho === '/api/busca' && Array.isArray(corpo.grupos)) {
    corpo = { ...corpo, grupos: corpo.grupos.filter((g) => pode(p, BUSCA_MODULO[g.tipo] || '?', 'ver')) };
  }
  if (!temEspecial(p, 'ver_valores')) corpo = semValores(corpo);
  return [resposta[0], corpo];
}

// ---------- Radar: só os itens dos módulos do cargo; WhatsApp só no alcance ----------
const RADAR_MODULO = { prazo: 'processos', movimentacao: 'processos', compartilhado: 'processos', novo_processo: 'processos', processo: 'processos',
  intimacao: 'intimacoes', tarefa: 'agenda', compromisso: 'agenda', whatsapp: 'whatsapp', lead: 'clientes', documento: 'documentos', faturamento: 'financeiro' };
export async function filtrarRadar(u, radar, { niveis, tipos }) {
  if (!comCargo(u)) return radar;
  const p = u.cargo.permissoes;
  const conv = new Map();
  const idsWa = radar.itens.filter((i) => i.tipo === 'whatsapp').map((i) => Number(String(i.id).split(':')[1])).filter(Boolean);
  if (idsWa.length) {
    for (const c of await linhas('SELECT id, responsavel_id, setor_id, numero_id FROM wa_conversas WHERE id = ANY($1::int[])', [idsWa])) conv.set(c.id, c);
  }
  const itens = [];
  for (const i of radar.itens) {
    if (!pode(p, RADAR_MODULO[i.tipo] || '?', 'ver')) continue;
    if (i.tipo === 'whatsapp') {
      const c = conv.get(Number(String(i.id).split(':')[1]));
      if (!c || !(await conversaNoAlcance(u, c))) continue;
    }
    itens.push(i);
  }
  const contagem = Object.fromEntries(niveis.map((n) => [n, 0]));
  const porTipo = Object.fromEntries(tipos.map((t) => [t, 0]));
  for (const i of itens) { contagem[i.urgencia]++; porTipo[i.tipo]++; }
  return { ...radar, itens, contagem, por_tipo: porTipo };
}

// ---------- rotas: /api/cargos ----------
function dadosCargo(c, parcial = false) {
  const out = {};
  if (!parcial || c.nome !== undefined) out.nome = texto(c.nome, { campo: 'o nome do cargo', max: 60, obrigatorio: true });
  if (!parcial || c.cor !== undefined) {
    const cor = String(c.cor || '#3f3f46');
    if (!/^#[0-9a-fA-F]{6}$/.test(cor)) falha(400, 'Cor inválida.');
    out.cor = cor;
  }
  if (!parcial || c.descricao !== undefined) out.descricao = texto(c.descricao, { campo: 'a descrição', max: 300 }) || null;
  if (!parcial || c.papel_base !== undefined) out.papel_base = opcao(c.papel_base, ['advogado', 'estagiario', 'secretaria'], { campo: 'o papel de base', padrao: 'secretaria' });
  if (!parcial || c.nivel !== undefined) out.nivel = inteiro(c.nivel ?? 5, { campo: 'o nível', min: 2, max: 9 });
  if (!parcial || c.permissoes !== undefined) out.permissoes = normalizarPermissoes(c.permissoes);
  return out;
}

const SELECT_CARGO = `SELECT c.*, (SELECT count(*)::int FROM usuarios u WHERE u.cargo_id = c.id AND u.ativo) AS pessoas FROM cargos c`;

export async function rotasCargos(req, caminho, corpo, u) {
  if (!caminho.startsWith('/api/cargos')) return null;
  const m = req.method;
  let r;
  if (caminho === '/api/cargos' && m === 'GET') {
    const cargos = await linhas(`${SELECT_CARGO} ORDER BY c.nivel, c.nome`);
    return [200, { cargos: cargos.map((c) => ({ ...c, permissoes: normalizarPermissoes(c.permissoes) })),
      catalogo: { modulos: MODULOS, acoes: ACOES, especiais: ESPECIAIS, alcances: ALCANCES }, modelos: MODELOS }];
  }
  // criar, mudar, apagar e dar cargo: só o responsável pelo escritório (e nunca por token de API: server.js)
  exigirDono(u);
  if (caminho === '/api/cargos' && m === 'POST') {
    const d = dadosCargo(corpo);
    const novo = await linha(`INSERT INTO cargos (nome, cor, descricao, papel_base, nivel, permissoes, criado_por)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`, [d.nome, d.cor, d.descricao, d.papel_base, d.nivel, JSON.stringify(d.permissoes), u.id])
      .catch((e) => { if (e.code === '23505') falha(409, 'Já existe um cargo com esse nome.'); throw e; });
    return [201, { cargo: { ...novo, pessoas: 0 } }];
  }
  if ((r = caminho.match(/^\/api\/cargos\/(\d+)$/)) && m === 'PATCH') {
    const id = Number(r[1]);
    const atual = await linha('SELECT * FROM cargos WHERE id = $1', [id]);
    if (!atual) falha(404, 'Cargo não encontrado.');
    const d = dadosCargo(corpo, true);
    const v = { ...atual, ...d };
    await query(`UPDATE cargos SET nome = $2, cor = $3, descricao = $4, papel_base = $5, nivel = $6, permissoes = $7, atualizado_em = now()
      WHERE id = $1`, [id, v.nome, v.cor, v.descricao, v.papel_base, v.nivel, JSON.stringify(normalizarPermissoes(v.permissoes))])
      .catch((e) => { if (e.code === '23505') falha(409, 'Já existe um cargo com esse nome.'); throw e; });
    // o papel de base mudou: quem tem o cargo muda junto (a RLS passa a valer pelo papel novo)
    if (d.papel_base && d.papel_base !== atual.papel_base) {
      await query('UPDATE usuarios SET papel = $2 WHERE cargo_id = $1 AND papel <> \'dono\'', [id, d.papel_base]);
    }
    const cargo = await linha(`${SELECT_CARGO} WHERE c.id = $1`, [id]);
    return [200, { cargo: { ...cargo, permissoes: normalizarPermissoes(cargo.permissoes) } }];
  }
  if ((r = caminho.match(/^\/api\/cargos\/(\d+)$/)) && m === 'DELETE') {
    const id = Number(r[1]);
    const c = await linha(`${SELECT_CARGO} WHERE c.id = $1`, [id]);
    if (!c) falha(404, 'Cargo não encontrado.');
    if (c.pessoas > 0) falha(409, `Tire o cargo das ${c.pessoas} pessoa(s) que o usam antes de apagar.`);
    await query('DELETE FROM cargos WHERE id = $1', [id]);
    return [200, { ok: true }];
  }
  // dar (ou tirar) o cargo de alguém: a pessoa passa a ter o papel de base do cargo
  if (caminho === '/api/cargos/atribuir' && m === 'POST') {
    const usuarioId = inteiro(corpo.usuario_id, { campo: 'a pessoa', obrigatorio: true, min: 1 });
    const alvo = await linha('SELECT id, papel FROM usuarios WHERE id = $1 AND conta_id = $2', [usuarioId, u.conta_id]);
    if (!alvo) falha(404, 'Pessoa não encontrada na equipe.');
    if (alvo.papel === 'dono') falha(400, 'O responsável pelo escritório não tem cargo: ele vê tudo.');
    if (corpo.cargo_id === null) {
      await query('UPDATE usuarios SET cargo_id = NULL WHERE id = $1', [usuarioId]);
      return [200, { ok: true, cargo_id: null }];
    }
    const cargoId = inteiro(corpo.cargo_id, { campo: 'o cargo', obrigatorio: true, min: 1 });
    const c = await linha('SELECT id, papel_base FROM cargos WHERE id = $1', [cargoId]);
    if (!c) falha(404, 'Cargo não encontrado.');
    await query('UPDATE usuarios SET cargo_id = $2, papel = $3 WHERE id = $1', [usuarioId, cargoId, c.papel_base]);
    return [200, { ok: true, cargo_id: cargoId, papel: c.papel_base }];
  }
  return null;
}
