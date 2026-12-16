// Radar: a tela inicial. Junta prazos, movimentações novas, tarefas atrasadas, leads sem resposta e documentos
// pendentes, classifica a urgência (urgencia.js) e devolve já na ordem.
//
// Filtro "de":   eu    = o que é meu (sou o responsável) ou não tem responsável
//                todos = o escritório inteiro (dono e advogado)
// Secretaria: vê prazos e movimentações SEM o conteúdo (só que existem, de qual processo e cliente), as tarefas dela
// e as sem responsável, e todos os leads e documentos (é o trabalho dela).
import { filtrarRadar } from './cargos.js';
import { linhas } from './db.js';
import { falha, inteiro } from './http.js';
import { ehJuridico } from './auth.js';
import { ordenarRadar, NIVEIS } from './urgencia.js';
import { classificar } from './movimentos.js';
import { hoje as hojeLocal } from './datas.js';
import { lerAjustes } from './ajustes.js';
import { escopoDe } from './rotas-apontamentos.js';
import { permissoesDe } from './rotas-cobranca.js';
import { equipeDoPedido, filtrarRadarPorEquipe } from './rotas-equipes.js';

const TIPOS = ['prazo', 'intimacao', 'movimentacao', 'tarefa', 'whatsapp', 'compromisso', 'compartilhado', 'novo_processo', 'lead', 'documento', 'processo', 'faturamento'];
const ROTULO_TIPO_MOV = {
  intimacao: 'Intimação', citacao: 'Citação', sentenca: 'Sentença', acordao: 'Acórdão', decisao: 'Decisão',
  audiencia: 'Audiência marcada', transito: 'Trânsito em julgado', decurso: 'Decurso de prazo', baixa: 'Baixa definitiva',
};
const LIMITE_POR_FONTE = 100;

// clientes de cada processo (primeiro nome que aparecer, para o cartão)
async function clientesPorProcesso(ids) {
  if (!ids.length) return new Map();
  const rs = await linhas(`SELECT DISTINCT ON (pc.processo_id) pc.processo_id, c.id, c.nome FROM processo_clientes pc
    JOIN clientes c ON c.id = pc.cliente_id WHERE pc.processo_id = ANY($1) ORDER BY pc.processo_id, pc.polo, c.nome`, [ids]);
  return new Map(rs.map((r) => [r.processo_id, { id: r.id, nome: r.nome }]));
}

// Lembretes do faturamento (#58), um cartão por assunto (não um por lançamento):
// - horas e despesas em aberto há mais de REVISAR_APOS_DIAS, para quem pode revisá-las;
// - reembolsos a profissionais aprovados e ainda não pagos, para quem fatura;
// - "não lançou horas no último dia útil", só para quem lança horas (algum lançamento nos últimos 30 dias).
const REVISAR_APOS_DIAS = 3;
function ultimoDiaUtil(hoje) {
  let d = Date.parse(`${hoje}T12:00:00Z`);
  do d -= 86400000; while ([0, 6].includes(new Date(d).getUTCDay()));
  return new Date(d).toISOString().slice(0, 10);
}
async function lembretesFaturamento(u, hoje) {
  const esc = await escopoDe(u);
  const p = await permissoesDe(u);
  const itens = [];
  const corte = new Date(Date.parse(`${hoje}T12:00:00Z`) - REVISAR_APOS_DIAS * 86400000).toISOString().slice(0, 10);
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

  if (esc.aprovaTodos || esc.aprovaResponsavel) {
    // mesma regra da revisão: responsável só pelos casos dele; ninguém revisa o que lançou (exceto o dono)
    const quem = `${esc.aprovaTodos ? '' : 'AND k.responsavel_id = $1'}
      ${esc.dono ? '' : 'AND x.usuario_id <> $1 AND x.criado_por IS DISTINCT FROM $1'}`;
    for (const [tabela, alvo, um, varios] of [
      ['apontamentos', 'horas', 'lançamento de horas espera', 'lançamentos de horas esperam'],
      ['despesas', 'despesas', 'despesa espera', 'despesas esperam'],
    ]) {
      const [r] = await linhas(`SELECT count(*)::int AS n, to_char(min(x.data), 'YYYY-MM-DD') AS desde
        FROM ${tabela} x JOIN casos k ON k.id = x.caso_id
        WHERE x.situacao = 'aberto' AND x.data <= $2 AND ($1::int IS NOT NULL) ${quem}`, [u.id, corte]);
      if (r.n) {
        itens.push({ id: `faturamento:revisar_${alvo}`, tipo: 'faturamento', alvo, destino: 'faturamento', quantidade: r.n, desde: r.desde,
          titulo: `${plural(r.n, um, varios)} sua revisão`, acoes: ['abrir'] });
      }
    }
  }

  if (p.has('faturar')) {
    const [r] = await linhas(`SELECT count(*)::int AS n, to_char(min(d.data), 'YYYY-MM-DD') AS desde, coalesce(sum(d.valor_centavos), 0)::bigint AS total
      FROM despesas d WHERE d.reembolso_situacao = 'pendente' AND d.situacao IN ('aprovado', 'faturado') AND ($1::int IS NOT NULL)`, [u.id]);
    if (r.n) {
      itens.push({ id: 'faturamento:reembolso', tipo: 'faturamento', alvo: 'reembolso', destino: 'despesas', quantidade: r.n, desde: r.desde,
        total_centavos: Number(r.total), titulo: `${plural(r.n, 'despesa aprovada', 'despesas aprovadas')} a reembolsar a profissionais`, acoes: ['abrir'] });
    }
  }

  const dia = ultimoDiaUtil(hoje);
  const [h] = await linhas(`SELECT count(*) FILTER (WHERE data = $2)::int AS no_dia, count(*)::int AS recentes
    FROM apontamentos WHERE usuario_id = $1 AND data >= $3`,
  [u.id, dia, new Date(Date.parse(`${hoje}T12:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10)]);
  if (h.recentes && !h.no_dia) {
    itens.push({ id: 'faturamento:lancar', tipo: 'faturamento', alvo: 'lancar', destino: 'horas', desde: dia,
      titulo: 'Você não lançou horas no último dia útil', acoes: ['abrir'] });
  }
  return itens;
}

// limite: itens por fonte. Com equipe escolhida o recorte é feito DEPOIS (filtrarRadarPorEquipe), então a rota pede mais
// itens por fonte; senão os 100 primeiros do escritório podiam ser todos de outra equipe e a dela sumia do Radar.
// hojePrimeiro (só o MCP pede): o corte de prazos e tarefas segue a urgência (urgencia.js) e, dentro dela, hoje vem
// antes. Entre os vencidos, a última semana vem antes dos esquecidos, como no painel.
export async function montarRadar(u, { de = 'eu', dias = 7, tipos = TIPOS, agora = Date.now(), limite = LIMITE_POR_FONTE, hojePrimeiro = false } = {}) {
  const juridico = ehJuridico(u);
  const meu = de === 'eu';
  const { limites, fuso } = await lerAjustes();
  const fusoEscritorio = fuso;
  const hoje = hojeLocal(new Date(agora), fuso);
  const ate = new Date(Date.parse(`${hoje}T12:00:00Z`) + dias * 86400000).toISOString().slice(0, 10);
  const quer = (t) => tipos.includes(t);
  // filtro "é meu ou de ninguém" (secretaria vê prazos/movimentações de todos, sem conteúdo)
  // ($1 sempre aparece na consulta: o Postgres recusa parâmetro enviado e não usado)
  const filtroResp = (col) => (meu && juridico ? `AND (${col} = $1 OR ${col} IS NULL)` : 'AND ($1::int IS NOT NULL)');
  const itens = [];

  if (quer('prazo')) {
    const rs = await linhas(`SELECT z.id, z.descricao, z.vencimento, z.processo_id, p.numero_cnj, z.cliente_id, c.nome AS cliente_nome,
        z.responsavel_id, r.nome AS responsavel_nome
      FROM prazos z LEFT JOIN processos p ON p.id = z.processo_id LEFT JOIN clientes c ON c.id = z.cliente_id
      LEFT JOIN usuarios r ON r.id = z.responsavel_id
      WHERE z.situacao = 'aberto' AND z.vencimento <= $2 ${filtroResp('z.responsavel_id')}
      ORDER BY ${hojePrimeiro ? 'z.vencimento <= $3::date DESC, z.vencimento = $3::date DESC, ' : ''}(z.vencimento >= $3::date - 7) DESC, z.vencimento${hojePrimeiro ? ', z.id' : ''} LIMIT ${limite}`, [u.id, ate, hoje]);
    // os da última semana e os que vencem logo vêm primeiro: centenas de prazos esquecidos não escondem o de hoje
    for (const z of rs) {
      itens.push({ id: `prazo:${z.id}`, tipo: 'prazo', titulo: juridico ? z.descricao : 'Prazo', vencimento: z.vencimento,
        processo_id: z.processo_id, numero_cnj: z.numero_cnj, cliente: z.cliente_id ? { id: z.cliente_id, nome: z.cliente_nome } : null,
        responsavel: z.responsavel_id ? { id: z.responsavel_id, nome: z.responsavel_nome } : null,
        acoes: juridico ? ['abrir', 'cumprir', 'adiar'] : [] });
    }
  }

  if (quer('intimacao')) {
    // intimação nova do DJEN (pela OAB da equipe ou pelo processo). "Minha": a OAB é minha ou o processo é meu.
    const filtro = meu && juridico
      ? 'AND (o.usuario_id = $1 OR p.responsavel_id = $1 OR (o.usuario_id IS NULL AND p.responsavel_id IS NULL))'
      : 'AND ($1::int IS NOT NULL)';
    const rs = await linhas(`SELECT i.id, i.tipo_comunicacao, i.tipo_documento, i.nome_orgao, i.sigla_tribunal, i.data_publicacao,
        i.criado_em, i.processo_id, coalesce(p.numero_cnj, i.numero_cnj) AS numero_cnj, coalesce(p.responsavel_id, o.usuario_id) AS responsavel_id,
        r.nome AS responsavel_nome,
        EXISTS (SELECT 1 FROM intimacoes c WHERE c.principal_id = i.id AND c.data_disponibilizacao < i.data_disponibilizacao) AS republicada
      FROM intimacoes i LEFT JOIN processos p ON p.id = i.processo_id LEFT JOIN oabs_monitoradas o ON o.id = i.oab_id
      LEFT JOIN usuarios r ON r.id = coalesce(p.responsavel_id, o.usuario_id)
      WHERE i.lida_em IS NULL AND NOT i.cancelada AND i.principal_id IS NULL ${filtro}
      ORDER BY i.criado_em LIMIT ${limite}`, [u.id]);
    const cli = await clientesPorProcesso(rs.filter((x) => x.processo_id).map((x) => x.processo_id));
    for (const i of rs) {
      const tipo = i.tipo_documento || i.tipo_comunicacao || 'Intimação';
      itens.push({ id: `intimacao:${i.id}`, tipo: 'intimacao',
        titulo: juridico ? `${i.tipo_comunicacao || 'Intimação'}: ${i.tipo_documento || ''} (${i.sigla_tribunal || ''})`.replace(': ()', '').replace(' ()', '') + (i.republicada ? ' · republicada' : '') : 'Intimação nova',
        nome_tipo: juridico ? tipo : null, detectada_em: i.criado_em, data_publicacao: i.data_publicacao,
        orgao: juridico ? i.nome_orgao : undefined, processo_cadastrado: !!i.processo_id,
        processo_id: i.processo_id, numero_cnj: i.numero_cnj, cliente: cli.get(i.processo_id) || null,
        responsavel: i.responsavel_id ? { id: i.responsavel_id, nome: i.responsavel_nome } : null,
        acoes: juridico ? ['abrir', 'marcar_lida', 'criar_prazo', ...(i.processo_id ? [] : ['cadastrar_processo'])] : [] });
    }
  }

  if (quer('movimentacao')) {
    // uma linha por processo com novidades (a mais recente), com a contagem: o Radar não vira a lista do DataJud
    // o corte (LIMIT) vem depois de ordenar por importância: relevantes e mais recentes primeiro (antes cortava pelos
    // menores ids de processo, e uma sentença de processo novo podia sumir)
    const rs = await linhas(`SELECT * FROM (SELECT DISTINCT ON (m.processo_id) m.id, m.processo_id, m.nome, m.complementos, m.relevante, m.data_hora,
        m.criado_em, p.numero_cnj, p.responsavel_id, r.nome AS responsavel_nome,
        count(*) OVER (PARTITION BY m.processo_id) AS novas,
        bool_or(m.relevante) OVER (PARTITION BY m.processo_id) AS algum_relevante,
        min(m.criado_em) FILTER (WHERE m.relevante) OVER (PARTITION BY m.processo_id) AS relevante_desde
      FROM movimentacoes m JOIN processos p ON p.id = m.processo_id LEFT JOIN usuarios r ON r.id = p.responsavel_id
      WHERE m.vista_em IS NULL AND p.arquivado_em IS NULL ${filtroResp('p.responsavel_id')}
      ORDER BY m.processo_id, m.relevante DESC, m.data_hora DESC) x
      ORDER BY x.algum_relevante DESC, x.criado_em DESC LIMIT ${limite}`, [u.id]);
    const cli = await clientesPorProcesso(rs.map((x) => x.processo_id));
    for (const mv of rs) {
      const tipoMov = classificar(mv).tipo;
      const rotulo = ROTULO_TIPO_MOV[tipoMov] || null;
      itens.push({ id: `movimentacao:${mv.id}`, tipo: 'movimentacao',
        titulo: juridico ? `${rotulo || mv.nome}${mv.novas > 1 ? ` (+${mv.novas - 1} novas)` : ''}` : 'Movimentação nova',
        relevante: mv.algum_relevante, nome_tipo: juridico ? rotulo : null,
        detectada_em: mv.algum_relevante ? mv.relevante_desde : mv.criado_em,
        data_movimentacao: juridico ? mv.data_hora : undefined,
        novas: mv.novas, processo_id: mv.processo_id, numero_cnj: mv.numero_cnj, cliente: cli.get(mv.processo_id) || null,
        responsavel: mv.responsavel_id ? { id: mv.responsavel_id, nome: mv.responsavel_nome } : null,
        acoes: juridico ? ['abrir', 'marcar_vista', 'criar_prazo'] : [] });
    }
  }

  if (quer('tarefa')) {
    const filtro = juridico ? filtroResp('t.responsavel_id') : 'AND (t.responsavel_id = $1 OR t.responsavel_id IS NULL)';
    // mais de N dias de atraso = crítica; menos = alta; hoje = média (já é a última, então não precisa de critério próprio)
    const ordem = hojePrimeiro ? 't.vencimento < $2::date - $3::int DESC, t.vencimento < $2::date DESC, ' : '';
    const rs = await linhas(`SELECT t.id, t.titulo, t.vencimento, t.cliente_id, c.nome AS cliente_nome, t.processo_id, p.numero_cnj,
        t.responsavel_id, r.nome AS responsavel_nome
      FROM tarefas t LEFT JOIN clientes c ON c.id = t.cliente_id LEFT JOIN processos p ON p.id = t.processo_id
      LEFT JOIN usuarios r ON r.id = t.responsavel_id
      WHERE t.situacao = 'aberta' AND t.vencimento <= $2 ${filtro}
      ORDER BY ${ordem}(t.vencimento >= $2::date - 7) DESC, t.vencimento${hojePrimeiro ? ', t.id' : ''} LIMIT ${limite}`,
    [u.id, hoje, ...(hojePrimeiro ? [limites.tarefa_dias_critica] : [])]);
    for (const t of rs) {
      itens.push({ id: `tarefa:${t.id}`, tipo: 'tarefa', titulo: t.titulo, vencimento: t.vencimento,
        cliente: t.cliente_id ? { id: t.cliente_id, nome: t.cliente_nome } : null, processo_id: t.processo_id, numero_cnj: t.numero_cnj,
        responsavel: t.responsavel_id ? { id: t.responsavel_id, nome: t.responsavel_nome } : null, acoes: ['abrir', 'concluir'] });
    }
  }

  if (quer('lead')) {
    // última mensagem é do lead (sem resposta depois dela)
    const filtro = meu && juridico ? 'AND (l.responsavel_id = $1 OR l.responsavel_id IS NULL)' : '';
    const rs = await linhas(`SELECT l.id, l.nome, l.telefone, l.origem, l.mensagem, l.ultima_entrada_em, l.responsavel_id, r.nome AS responsavel_nome
      FROM leads l LEFT JOIN usuarios r ON r.id = l.responsavel_id
      WHERE l.situacao IN ('novo', 'em_atendimento') AND (l.ultima_resposta_em IS NULL OR l.ultima_resposta_em < l.ultima_entrada_em)
        AND ($1::int IS NOT NULL) ${filtro}
      ORDER BY l.ultima_entrada_em LIMIT ${limite}`, [u.id]);
    for (const l of rs) {
      itens.push({ id: `lead:${l.id}`, tipo: 'lead', titulo: l.nome || l.telefone || 'Contato sem nome', origem: l.origem,
        resumo: l.mensagem ? l.mensagem.slice(0, 140) : null, ultima_entrada_em: l.ultima_entrada_em,
        responsavel: l.responsavel_id ? { id: l.responsavel_id, nome: l.responsavel_nome } : null,
        acoes: ['abrir', 'assumir', 'respondido', 'virar_cliente', 'arquivar'] });
    }
  }

  if (quer('documento')) {
    const filtro = meu && juridico ? 'AND (d.criado_por = $1 OR c.responsavel_id = $1 OR c.responsavel_id IS NULL)' : '';
    const rs = await linhas(`SELECT d.id, d.descricao, d.ate, d.pedido_em, d.cliente_id, c.nome AS cliente_nome, d.processo_id, p.numero_cnj,
        z.vencimento AS prazo_vencimento, d.vezes_cobrado, d.cobrado_em
      FROM documentos_pendentes d JOIN clientes c ON c.id = d.cliente_id LEFT JOIN processos p ON p.id = d.processo_id
      LEFT JOIN prazos z ON z.id = d.prazo_id AND z.situacao = 'aberto'
      WHERE d.situacao = 'pendente' AND ($1::int IS NOT NULL) ${filtro}
      ORDER BY coalesce(z.vencimento, d.ate) NULLS LAST LIMIT ${limite}`, [u.id]);
    for (const d of rs) {
      itens.push({ id: `documento:${d.id}`, tipo: 'documento', titulo: d.descricao, ate: d.ate, pedido_em: d.pedido_em,
        prazo_vencimento: d.prazo_vencimento, cliente: { id: d.cliente_id, nome: d.cliente_nome },
        processo_id: d.processo_id, numero_cnj: d.numero_cnj, vezes_cobrado: d.vezes_cobrado,
        acoes: ['abrir', 'cobrar', 'recebido'] });
    }
  }

  if (quer('whatsapp')) {
    // cliente pediu atendente ou fez pergunta que o assistente não responde (lead sem resposta já entra como 'lead')
    const rs = await linhas(`SELECT w.id, w.cliente_id, c.nome AS cliente_nome, w.aguardando_equipe_desde, w.ia_pausada, c.responsavel_id, r.nome AS responsavel_nome,
        (SELECT texto FROM wa_mensagens m WHERE m.conversa_id = w.id AND m.direcao = 'entrada' ORDER BY m.id DESC LIMIT 1) AS ultima
      FROM wa_conversas w JOIN clientes c ON c.id = w.cliente_id LEFT JOIN usuarios r ON r.id = c.responsavel_id
      WHERE w.aguardando_equipe_desde IS NOT NULL ${filtroResp('c.responsavel_id')}
      ORDER BY w.aguardando_equipe_desde LIMIT ${limite}`, [u.id]);
    for (const w of rs) {
      itens.push({ id: `whatsapp:${w.id}`, tipo: 'whatsapp', titulo: `WhatsApp: ${w.cliente_nome} espera resposta`, desde: w.aguardando_equipe_desde,
        resumo: w.ultima ? w.ultima.slice(0, 140) : null, cliente: { id: w.cliente_id, nome: w.cliente_nome },
        responsavel: w.responsavel_id ? { id: w.responsavel_id, nome: w.responsavel_nome } : null, acoes: ['abrir', 'responder'] });
    }
  }

  if (quer('compromisso')) {
    const rs = await linhas(`SELECT c.id, c.tipo, c.inicio, c.situacao, c.remarcar_em, c.modalidade, c.cliente_id, COALESCE(cl.nome, ld.nome, 'Novo contato') AS cliente_nome,
        c.processo_id, p.numero_cnj, c.responsavel_id, r.nome AS responsavel_nome
      FROM compromissos c LEFT JOIN clientes cl ON cl.id = c.cliente_id LEFT JOIN leads ld ON ld.id = c.lead_id LEFT JOIN processos p ON p.id = c.processo_id
      LEFT JOIN usuarios r ON r.id = c.responsavel_id
      WHERE (c.cliente_id IS NOT NULL OR c.lead_id IS NOT NULL) AND (c.situacao = 'remarcar' OR (c.situacao = 'agendado' AND c.inicio BETWEEN now() AND now() + interval '24 hours'))
        ${filtroResp('c.responsavel_id')}
      ORDER BY c.inicio LIMIT ${limite}`, [u.id]);
    const ROT = { atendimento: 'Atendimento', audiencia: 'Audiência', pericia: 'Perícia', outro: 'Compromisso' };
    for (const c of rs) {
      itens.push({ id: `compromisso:${c.id}`, tipo: 'compromisso', titulo: `${ROT[c.tipo]}: ${c.cliente_nome}${c.modalidade === 'online' ? ' (on-line)' : ''}`,
        inicio: c.inicio, situacao: c.situacao, remarcar_em: c.remarcar_em, data_compromisso: c.inicio,
        processo_id: c.processo_id, numero_cnj: c.numero_cnj, cliente: { id: c.cliente_id, nome: c.cliente_nome },
        responsavel: c.responsavel_id ? { id: c.responsavel_id, nome: c.responsavel_nome } : null,
        acoes: c.situacao === 'remarcar' ? ['abrir', 'reabrir', 'cancelar'] : ['abrir', 'confirmar', 'lembrete'] });
    }
  }

  if (quer('compartilhado') && juridico) {
    // processos que outro advogado compartilhou comigo e eu ainda não abri (é sempre "meu", em qualquer visão)
    const rs = await linhas(`SELECT a.processo_id, a.mensagem, a.criado_em, p.numero_cnj, c.nome AS de_nome
      FROM processo_acessos a JOIN processos p ON p.id = a.processo_id LEFT JOIN usuarios c ON c.id = a.concedido_por
      WHERE a.usuario_id = $1 AND a.origem = 'compartilhado' AND a.visto_em IS NULL ORDER BY a.criado_em LIMIT ${limite}`, [u.id]);
    for (const a of rs) {
      itens.push({ id: `compartilhado:${a.processo_id}`, tipo: 'compartilhado', titulo: `${a.de_nome || 'Um advogado'} compartilhou um processo com você`,
        mensagem: a.mensagem, compartilhado_em: a.criado_em, processo_id: a.processo_id, numero_cnj: a.numero_cnj, acoes: ['abrir', 'visto'] });
    }
  }

  if (quer('novo_processo') && juridico) {
    const rs = await linhas(`SELECT a.id, a.numero_cnj, a.sigla_tribunal, a.polo, a.primeira_data, a.tipo_documento, t.cliente_id, c.nome AS cliente_nome
      FROM termo_aparicoes a JOIN termos_monitorados t ON t.id = a.termo_id JOIN clientes c ON c.id = t.cliente_id
      WHERE a.vista_em IS NULL AND a.processo_id IS NULL AND ($1::int IS NOT NULL) ORDER BY a.primeira_data LIMIT ${limite}`, [u.id]);
    for (const a of rs) {
      itens.push({ id: `novo_processo:${a.id}`, tipo: 'novo_processo', titulo: `${a.cliente_nome} apareceu num processo novo (${a.sigla_tribunal || 'DJEN'})`,
        polo: a.polo, primeira_data: String(a.primeira_data).slice(0, 10), numero_cnj: a.numero_cnj, cliente: { id: a.cliente_id, nome: a.cliente_nome },
        acoes: ['abrir', 'cadastrar', 'ignorar'] });
    }
  }

  if (quer('processo') && juridico) {
    // monitoramento falhando muitas vezes seguidas: avisa o responsável
    const rs = await linhas(`SELECT p.id, p.numero_cnj, p.falhas_seguidas, p.ultimo_erro, p.responsavel_id, r.nome AS responsavel_nome,
        coalesce(p.sincronizado_em, p.criado_em) AS desde
      FROM processos p LEFT JOIN usuarios r ON r.id = p.responsavel_id
      WHERE p.monitorar AND p.arquivado_em IS NULL AND p.falhas_seguidas >= 5 ${filtroResp('p.responsavel_id')}
      LIMIT ${limite}`, [u.id]);
    for (const p of rs) {
      itens.push({ id: `processo:${p.id}`, tipo: 'processo', titulo: 'Não conseguimos atualizar este processo', processo_id: p.id,
        numero_cnj: p.numero_cnj, falhas_seguidas: p.falhas_seguidas, erro: p.ultimo_erro, desde: p.desde,
        responsavel: p.responsavel_id ? { id: p.responsavel_id, nome: p.responsavel_nome } : null, acoes: ['abrir', 'sincronizar'] });
    }
  }

  if (quer('faturamento')) itens.push(...(await lembretesFaturamento(u, hoje)));

  const ordenados = ordenarRadar(itens, { hoje, agora, limites });
  if (hojePrimeiro) ordenados.sort((a, b) => NIVEIS.indexOf(a.urgencia) - NIVEIS.indexOf(b.urgencia) || (b.vencimento === hoje) - (a.vencimento === hoje));
  // campos internos usados só na classificação saem da resposta
  const limpos = ordenados.map(({ primeira_data: _pd, compartilhado_em: _ce, inicio: _inicio, remarcar_em: _rem, situacao: _sit, vencimento, detectada_em, data_publicacao, ultima_entrada_em, ate: _ate, pedido_em, prazo_vencimento, nome_tipo, desde, ...resto }) => ({
    ...resto,
    processo: resto.processo_id || resto.numero_cnj ? { id: resto.processo_id || null, numero_cnj: resto.numero_cnj } : null,
    processo_id: undefined, numero_cnj: undefined,
  }));
  const contagem = Object.fromEntries(NIVEIS.map((n) => [n, 0]));
  const porTipo = Object.fromEntries(TIPOS.map((t) => [t, 0]));
  for (const i of limpos) { contagem[i.urgencia]++; porTipo[i.tipo]++; }
  return { gerado_em: new Date(agora).toISOString(), hoje, fuso: fusoEscritorio, de: meu ? 'eu' : 'todos', dias, contagem, por_tipo: porTipo, itens: limpos };
}

/** o Radar já recortado: equipe escolhida no topo e cargo (só os itens das telas que a pessoa vê; WhatsApp só no alcance) */
export async function radarDe(u, req, { de, dias = 7, tipos = TIPOS, hojePrimeiro = false }) {
  const equipe = equipeDoPedido(req);
  const bruto = await montarRadar(u, { de, dias, tipos, limite: equipe ? 1000 : LIMITE_POR_FONTE, hojePrimeiro });
  return filtrarRadar(u, await filtrarRadarPorEquipe(bruto, equipe, { niveis: NIVEIS, tipos: TIPOS }), { niveis: NIVEIS, tipos: TIPOS });
}

export async function rotasRadar(req, caminho, corpo, u, params) {
  if (req.method !== 'GET' || (caminho !== '/api/radar' && caminho !== '/api/radar/resumo')) return null;
  let de = params.get('de') || 'eu';
  if (!['eu', 'todos'].includes(de)) falha(400, 'de inválido (use: eu, todos).');
  if (!ehJuridico(u)) de = 'todos'; // secretaria: ver regras no topo do arquivo
  const dias = inteiro(params.get('dias'), { campo: 'dias', min: 1, max: 30 }) || 7;
  const tipos = params.get('tipos') ? params.get('tipos').split(',').map((t) => t.trim()) : TIPOS;
  if (!tipos.every((t) => TIPOS.includes(t))) falha(400, `tipos inválido (use: ${TIPOS.join(', ')}).`);
  const radar = await radarDe(u, req, { de, dias, tipos, hojePrimeiro: params.get('ordem') === 'hoje' });
  if (caminho === '/api/radar/resumo') return [200, { contagem: radar.contagem, por_tipo: radar.por_tipo, total: radar.itens.length }];
  return [200, radar];
}
