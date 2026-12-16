// Rotas do dia a dia do escritório: clientes, prazos, tarefas, leads e documentos pendentes.
// Toda rota roda dentro da conta do escritório (RLS). Prazos são conteúdo jurídico: a secretaria não mexe neles.
import { linha, linhas, query, transacao, comConta, banco } from './db.js';
import { falha, texto, inteiro, opcao, data, booleano } from './http.js';
import { ehJuridico, ehAdvogado, exigirJuridico, exigirAdvogado, exigirMembro, excedeu, ipDe } from './auth.js';
import { calcularVencimento, motivoNaoUtil, somarDias, hoje } from './datas.js';
import { calendarioDoTribunal, anosDoPrazo, avisosDoCalendario } from './calendarios.js';
import { lerAjustes } from './ajustes.js';
import { equipeDoPedido } from './rotas-equipes.js';
import { exigirFaturar } from './rotas-cobranca.js';

// ---------- CPF / CNPJ ----------
function cpfValido(c) {
  if (!/^\d{11}$/.test(c) || /^(\d)\1+$/.test(c)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}
function cnpjValido(c) {
  if (!/^[A-Z0-9]{12}\d{2}$/.test(c) || /^([A-Z0-9])\1+$/.test(c)) return false;
  const dv = (n) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = pesos.reduce((a, p, i) => a + p * (c.charCodeAt(i) - 48), 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}
function documento(v, tipo) {
  if (v === undefined || v === null || v === '') return null;
  const d = tipo === 'PJ' ? String(v).toUpperCase().replace(/[^A-Z0-9]/g, '') : String(v).replace(/\D/g, '');
  if (tipo === 'PJ' ? !cnpjValido(d) : !cpfValido(d)) falha(400, tipo === 'PJ' ? 'CNPJ inválido.' : 'CPF inválido.');
  return d;
}
const escLike = (s) => s.replace(/[%_\\]/g, '\\$&');

// Ordem que o MCP pede (ordem=hoje), para o corte nunca esconder o que vence hoje: hoje; vencidos na última semana;
// próximos; vencidos antigos; sem data. Dentro de cada grupo, o mais perto de hoje primeiro.
const ordemPorHoje = (t, iHoje) => `CASE WHEN ${t}.vencimento = $${iHoje}::date THEN 0
    WHEN ${t}.vencimento BETWEEN $${iHoje}::date - 7 AND $${iHoje}::date THEN 1
    WHEN ${t}.vencimento > $${iHoje}::date THEN 2 WHEN ${t}.vencimento IS NOT NULL THEN 3 ELSE 4 END,
  abs(${t}.vencimento - $${iHoje}::date), ${t}.id`;
const lerOrdem = (params) => opcao(params.get('ordem'), ['hoje'], { campo: 'ordem' });
const lerPular = (params) => inteiro(params.get('pular'), { campo: 'pular', min: 0 }) ?? 0;

// ---------- leitura de corpo de cada entidade ----------
async function corpoCliente(c, u, parcial = false) {
  const tipo = opcao(c.tipo_pessoa, ['PF', 'PJ'], { campo: 'tipo de pessoa', padrao: parcial ? undefined : 'PF' });
  const out = {};
  if (!parcial || c.nome !== undefined) out.nome = texto(c.nome, { campo: 'o nome', max: 200, obrigatorio: true });
  if (tipo !== undefined && tipo !== null) out.tipo_pessoa = tipo;
  if (c.cpf_cnpj !== undefined) out.cpf_cnpj = documento(c.cpf_cnpj, tipo || c.tipo_atual || 'PF');
  for (const [k, max] of [['telefone', 30], ['email', 200], ['endereco', 400], ['observacoes', 5000]]) {
    if (c[k] !== undefined) out[k] = texto(c[k], { campo: k, max });
  }
  if (c.responsavel_id !== undefined) out.responsavel_id = await exigirMembro(inteiro(c.responsavel_id, { campo: 'responsável' }), u.conta_id);
  if (c.ativo !== undefined) out.ativo = booleano(c.ativo, true);
  if (c.whatsapp_autorizado !== undefined) {
    // LGPD: marque só depois de o cliente aceitar receber mensagens pelo WhatsApp
    out.whatsapp_autorizado = booleano(c.whatsapp_autorizado, false);
    out.whatsapp_autorizado_em = out.whatsapp_autorizado ? new Date().toISOString() : null;
  }
  return out;
}

function montarUpdate(tabela, id, campos, extra = '') {
  const chaves = Object.keys(campos);
  if (!chaves.length && !extra) falha(400, 'Nada para alterar.');
  const sets = chaves.map((k, i) => `${k} = $${i + 2}`);
  if (extra) sets.push(extra);
  return [`UPDATE ${tabela} SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, [id, ...chaves.map((k) => campos[k])]];
}

const conflitoCpf = (e) => {
  if (e.code === '23505' && String(e.constraint || e.message).includes('cpf_cnpj')) falha(409, 'Já existe um cliente com este CPF/CNPJ.');
  throw e;
};

export async function rotasEscritorio(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;

  // ======================= CLIENTES =======================
  if (caminho === '/api/clientes' && m === 'GET') {
    const busca = texto(params.get('busca'), { campo: 'busca', max: 100 });
    const situacao = opcao(params.get('situacao'), ['ativos', 'inativos', 'todos'], { campo: 'situação' });
    const filtroSituacao = situacao ?? (booleano(params.get('inativos'), false) ? 'todos' : 'ativos');
    const vals = [];
    let where =
      filtroSituacao === 'inativos' ? 'NOT ativo'
      : filtroSituacao === 'todos' ? 'TRUE'
      : 'ativo';
    if (busca) {
      const dig = busca.replace(/\D/g, '');
      const doc = busca.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const iBusca = vals.push(`%${escLike(busca)}%`);
      const conds = [`nome ILIKE $${iBusca}`, `email ILIKE $${iBusca}`];
      // só procura no documento se o termo tem algum algarismo: "ana" não deve trazer empresa cujo CNPJ contém "ANA"
      if (doc.length >= 3 && dig.length) {
        const iDoc = vals.push(`%${doc}%`);
        conds.push(`cpf_cnpj LIKE $${iDoc}`);
      }
      if (dig.length >= 3) {
        const iDig = vals.push(`%${dig}%`);
        conds.push(`regexp_replace(coalesce(telefone, ''), '\\D', '', 'g') LIKE $${iDig}`);
      }
      where += ` AND (${conds.join(' OR ')})`;
    }
    const limite = inteiro(params.get('limite'), { campo: 'limite', max: 500 }) || 100;
    // números de cada cliente para a lista (processos/prazos só p/ jurídico; valores só p/ quem fatura)
    const jur = ehJuridico(u);
    const fin = await exigirFaturar(u).then(() => true, () => false);
    const hojeSql = hoje();
    // a data de hoje só entra na consulta de quem é do jurídico (prazos atrasados): sem ela, parâmetro sobrando quebra
    const iHoje = jur ? vals.push(hojeSql) : 0;
    const lista = await linhas(`SELECT c.id, c.nome, c.tipo_pessoa, c.cpf_cnpj, c.telefone, c.email, c.responsavel_id, c.ativo, c.criado_em,
        r.nome AS responsavel_nome
        ${jur ? `,
        (SELECT count(*) FROM processo_clientes pc JOIN processos p ON p.id = pc.processo_id
          WHERE pc.cliente_id = c.id AND p.arquivado_em IS NULL)::int AS processos_ativos,
        (SELECT count(*) FROM prazos z WHERE z.situacao = 'aberto' AND (z.cliente_id = c.id
          OR z.processo_id IN (SELECT pc.processo_id FROM processo_clientes pc WHERE pc.cliente_id = c.id)))::int AS prazos_abertos,
        (SELECT count(*) FROM prazos z WHERE z.situacao = 'aberto' AND z.vencimento < $${iHoje}::date AND (z.cliente_id = c.id
          OR z.processo_id IN (SELECT pc.processo_id FROM processo_clientes pc WHERE pc.cliente_id = c.id)))::int AS prazos_atrasados` : ''}
        ${fin ? `,
        (SELECT COALESCE(sum(GREATEST(0, h.valor_total_centavos - COALESCE((SELECT sum(pg.valor_centavos) FROM honorarios_pagamentos pg WHERE pg.honorario_id = h.id), 0))), 0)
          FROM honorarios h WHERE h.cliente_id = c.id AND h.situacao = 'aberto')::bigint AS a_receber_centavos` : ''}
      FROM clientes c LEFT JOIN usuarios r ON r.id = c.responsavel_id
      WHERE ${where.replace(/\b(ativo|nome|email|cpf_cnpj|telefone)\b/g, 'c.$1')} ORDER BY lower(c.nome) LIMIT ${limite}`, vals);
    for (const c of lista) if (c.a_receber_centavos != null) c.a_receber_centavos = Number(c.a_receber_centavos);
    return [200, { clientes: lista }];
  }
  if (caminho === '/api/clientes' && m === 'POST') {
    const c = await corpoCliente(corpo, u);
    const chaves = Object.keys(c);
    try {
      const novo = await linha(`INSERT INTO clientes (${chaves.join(', ')}) VALUES (${chaves.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, chaves.map((k) => c[k]));
      return [201, { cliente: novo }];
    } catch (e) { return conflitoCpf(e); }
  }
  if ((r = caminho.match(/^\/api\/clientes\/(\d+)$/))) {
    const id = Number(r[1]);
    const atual = await linha('SELECT * FROM clientes WHERE id = $1', [id]);
    if (!atual) falha(404, 'Cliente não encontrado.');
    if (m === 'GET') {
      const processos = await linhas(`SELECT p.id, p.numero_cnj, p.tribunal, pc.polo, p.arquivado_em IS NOT NULL AS arquivado
        FROM processo_clientes pc JOIN processos p ON p.id = pc.processo_id WHERE pc.cliente_id = $1 ORDER BY p.criado_em DESC`, [id]);
      const documentos = await linhas(`SELECT id, descricao, ate, situacao, pedido_em FROM documentos_pendentes
        WHERE cliente_id = $1 ORDER BY situacao = 'pendente' DESC, pedido_em DESC LIMIT 50`, [id]);
      const tarefas = await linhas(`SELECT id, titulo, vencimento, situacao FROM tarefas WHERE cliente_id = $1 AND situacao = 'aberta' ORDER BY vencimento NULLS LAST`, [id]);
      return [200, { cliente: atual, processos, documentos_pendentes: documentos, tarefas }];
    }
    if (m === 'PATCH') {
      const c = await corpoCliente({ ...corpo, tipo_atual: corpo.tipo_pessoa || atual.tipo_pessoa }, u, true);
      // Telefone trocado por quem não é advogado (secretaria, estagiário) derruba a autorização do WhatsApp: sem isso,
      // pôr o próprio número num cliente autorizado fazia a IA mandar o andamento dos processos para quem trocou.
      // O advogado responde pela troca e mantém (ou ajusta) a autorização.
      const digitos = (t) => String(t || '').replace(/\D/g, '');
      if (c.telefone !== undefined && digitos(c.telefone) !== digitos(atual.telefone) && atual.whatsapp_autorizado && !ehAdvogado(u)) {
        c.whatsapp_autorizado = false;
        c.whatsapp_autorizado_em = null;
      }
      try {
        const [sql, vals] = montarUpdate('clientes', id, c, 'atualizado_em = now()');
        return [200, { cliente: await linha(sql, vals) }];
      } catch (e) { return conflitoCpf(e); }
    }
  }

  // ======================= PRAZOS =======================
  if (caminho === '/api/prazos/calcular' && m === 'POST') {
    const inicio = data(corpo.inicio, { campo: 'início', obrigatorio: true });
    const dias = inteiro(corpo.dias, { campo: 'dias', max: 3650, obrigatorio: true });
    const uteis = booleano(corpo.dias_uteis, true);
    const { feriados } = await lerAjustes();
    // tribunal (índice do DataJud, ex.: tjes) ou processo_id: usa o calendário forense oficial do tribunal, se houver
    let tribunal = texto(corpo.tribunal, { campo: 'tribunal', max: 12 })?.toLowerCase() || null;
    const processoId = inteiro(corpo.processo_id, { campo: 'processo' });
    if (!tribunal && processoId) tribunal = (await linha('SELECT tribunal FROM processos WHERE id = $1', [processoId]))?.tribunal || null;
    const calendario = tribunal ? await calendarioDoTribunal(tribunal, anosDoPrazo(inicio, dias)) : null;
    const vencimento = calcularVencimento(inicio, dias, { diasUteis: uteis, feriados, calendario });
    // dias que não contaram, com o motivo (para o advogado conferir)
    const extras = new Set(feriados);
    const pulados = [];
    for (let d = somarDias(inicio, 1); d <= vencimento && pulados.length < 120; d = somarDias(d, 1)) {
      const mot = motivoNaoUtil(d, extras, calendario);
      if (mot && !['sábado', 'domingo'].includes(mot)) pulados.push({ data: d, motivo: mot });
    }
    return [200, { inicio, dias, dias_uteis: uteis, vencimento, nao_contados: pulados, tribunal,
      calendario: calendario ? { fonte: calendario.fonte_url, fontes: calendario.fontes, conferido_em: calendario.conferido_em } : null,
      avisos: avisosDoCalendario(calendario, tribunal, inicio, vencimento),
      observacao: 'Vencimento estimado: feriados locais e suspensões de expediente do tribunal podem mudar a data. Confira no tribunal.' }];
  }

  if (caminho === '/api/prazos' && m === 'GET') {
    exigirJuridico(u);
    const situacao = opcao(params.get('situacao'), ['aberto', 'cumprido', 'perdido', 'todos'], { campo: 'situação', padrao: 'aberto' });
    const vals = [];
    const f = [];
    if (situacao !== 'todos') { vals.push(situacao); f.push(`z.situacao = $${vals.length}`); }
    const proc = inteiro(params.get('processo'), { campo: 'processo' });
    if (proc) { vals.push(proc); f.push(`z.processo_id = $${vals.length}`); }
    const equipe = equipeDoPedido(req); // equipe escolhida no painel (X-Rito-Equipe)
    if (equipe) { vals.push(equipe); f.push(`EXISTS (SELECT 1 FROM processos pe WHERE pe.id = z.processo_id AND pe.setor_id = $${vals.length})`); }
    const cli = inteiro(params.get('cliente'), { campo: 'cliente' });
    if (cli) {
      vals.push(cli);
      f.push(`(z.cliente_id = $${vals.length} OR EXISTS (SELECT 1 FROM processo_clientes pc WHERE pc.processo_id = z.processo_id AND pc.cliente_id = $${vals.length}))`);
    }
    if (params.get('responsavel') === 'eu') { vals.push(u.id); f.push(`z.responsavel_id = $${vals.length}`); }
    if (params.get('responsavel') === 'eu_ou_sem') { vals.push(u.id); f.push(`(z.responsavel_id = $${vals.length} OR z.responsavel_id IS NULL)`); }
    const ate = data(params.get('ate'), { campo: 'até' });
    if (ate) { vals.push(ate); f.push(`z.vencimento <= $${vals.length}`); }
    // o corte (LIMIT) vem depois de priorizar: abertos, e entre eles os da última semana em diante. Antes, ordenado só
    // por vencimento, 500 prazos antigos enchiam a lista e os desta semana sumiam do painel sem aviso.
    vals.push(hoje(new Date(), (await lerAjustes()).fuso));
    const iHoje = vals.length;
    return [200, { prazos: await linhas(`SELECT z.*, p.numero_cnj, c.nome AS cliente_nome, r.nome AS responsavel_nome
      FROM prazos z LEFT JOIN processos p ON p.id = z.processo_id LEFT JOIN clientes c ON c.id = z.cliente_id
      LEFT JOIN usuarios r ON r.id = z.responsavel_id
      ${f.length ? `WHERE ${f.join(' AND ')}` : ''}
      ORDER BY z.situacao = 'aberto' DESC, ${lerOrdem(params) ? ordemPorHoje('z', iHoje) : `z.vencimento >= $${iHoje}::date - 7 DESC, z.vencimento`}
      LIMIT 500 OFFSET ${lerPular(params)}`, vals) }];
  }

  if (caminho === '/api/prazos' && m === 'POST') {
    exigirAdvogado(u);
    const descricao = texto(corpo.descricao, { campo: 'a descrição', max: 300, obrigatorio: true });
    const processoId = inteiro(corpo.processo_id, { campo: 'processo' });
    const clienteId = inteiro(corpo.cliente_id, { campo: 'cliente' });
    if (processoId && !(await linha('SELECT 1 FROM processos WHERE id = $1', [processoId]))) falha(400, 'Processo não encontrado.');
    if (clienteId && !(await linha('SELECT 1 FROM clientes WHERE id = $1', [clienteId]))) falha(400, 'Cliente não encontrado.');
    let vencimento = data(corpo.vencimento, { campo: 'vencimento' });
    const inicio = data(corpo.inicio, { campo: 'início' });
    const dias = inteiro(corpo.dias, { campo: 'dias', max: 3650 });
    const uteis = booleano(corpo.dias_uteis, true);
    if (!vencimento) {
      if (!inicio || !dias) falha(400, 'Informe o vencimento, ou o início e a quantidade de dias.');
      const trib = processoId ? (await linha('SELECT tribunal FROM processos WHERE id = $1', [processoId]))?.tribunal : null;
      const calendario = trib ? await calendarioDoTribunal(trib, anosDoPrazo(inicio, dias)) : null;
      vencimento = calcularVencimento(inicio, dias, { diasUteis: uteis, feriados: (await lerAjustes()).feriados, calendario });
    }
    const responsavel = await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }) ?? u.id, u.conta_id);
    const prazo = await linha(`INSERT INTO prazos (processo_id, cliente_id, descricao, inicio, dias, dias_uteis, vencimento, responsavel_id, criado_por)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`, [processoId, clienteId, descricao, inicio, dias, uteis, vencimento, responsavel, u.id]);
    return [201, { prazo }];
  }

  if ((r = caminho.match(/^\/api\/prazos\/(\d+)\/(cumprir|perdido|reabrir|adiar|historico)$/))) {
    if (r[2] === 'historico') exigirJuridico(u); else exigirAdvogado(u);
    const id = Number(r[1]);
    const acao = r[2];
    const z = await linha('SELECT * FROM prazos WHERE id = $1', [id]);
    if (!z) falha(404, 'Prazo não encontrado.');
    if (acao === 'historico' && m === 'GET') {
      return [200, { historico: await linhas(`SELECT h.vencimento_antes, h.vencimento_depois, h.motivo, h.em, us.nome AS usuario
        FROM prazos_historico h LEFT JOIN usuarios us ON us.id = h.usuario_id WHERE h.prazo_id = $1 ORDER BY h.em`, [id]) }];
    }
    if (m !== 'POST') return null;
    if (acao === 'cumprir') {
      await query(`UPDATE prazos SET situacao = 'cumprido', cumprido_em = now(), cumprido_por = $2 WHERE id = $1`, [id, u.id]);
      return [200, { id, situacao: 'cumprido', saiu_do_radar: true }];
    }
    if (acao === 'perdido') {
      await query(`UPDATE prazos SET situacao = 'perdido' WHERE id = $1`, [id]);
      return [200, { id, situacao: 'perdido', saiu_do_radar: true }];
    }
    if (acao === 'reabrir') {
      return [200, { prazo: await linha(`UPDATE prazos SET situacao = 'aberto', cumprido_em = NULL, cumprido_por = NULL WHERE id = $1 RETURNING *`, [id]) }];
    }
    if (acao === 'adiar') {
      const novo = data(corpo.vencimento, { campo: 'o novo vencimento', obrigatorio: true });
      const motivo = texto(corpo.motivo, { campo: 'o motivo', max: 500, obrigatorio: true });
      if (novo === z.vencimento) falha(400, 'O novo vencimento é igual ao atual.');
      const prazo = await transacao(async () => {
        await query(`INSERT INTO prazos_historico (prazo_id, vencimento_antes, vencimento_depois, motivo, usuario_id) VALUES ($1, $2, $3, $4, $5)`,
          [id, z.vencimento, novo, motivo, u.id]);
        return linha('UPDATE prazos SET vencimento = $2 WHERE id = $1 RETURNING *', [id, novo]);
      });
      return [200, { prazo }];
    }
  }

  // ======================= TAREFAS =======================
  if (caminho === '/api/tarefas' && m === 'GET') {
    const situacao = opcao(params.get('situacao'), ['aberta', 'concluida', 'cancelada', 'todas'], { campo: 'situação', padrao: 'aberta' });
    const vals = [];
    const f = [];
    if (situacao !== 'todas') { vals.push(situacao); f.push(`t.situacao = $${vals.length}`); }
    if (params.get('responsavel') === 'eu' || !ehJuridico(u)) { vals.push(u.id); f.push(`(t.responsavel_id = $${vals.length} OR t.responsavel_id IS NULL)`); }
    const ate = data(params.get('ate'), { campo: 'até' });
    // quem corta por data fica sabendo quantas tarefas sem data o corte tirou
    const semData = ate ? (await linha(`SELECT count(*)::int AS n FROM tarefas t WHERE ${[...f, 't.vencimento IS NULL'].join(' AND ')}`, vals)).n : undefined;
    if (ate) { vals.push(ate); f.push(`t.vencimento <= $${vals.length}`); }
    let ordem = 't.vencimento NULLS LAST, t.criado_em';
    if (lerOrdem(params)) { vals.push(hoje(new Date(), (await lerAjustes()).fuso)); ordem = ordemPorHoje('t', vals.length); }
    return [200, { sem_data: semData, tarefas: await linhas(`SELECT t.*, r.nome AS responsavel_nome, c.nome AS cliente_nome, p.numero_cnj
      FROM tarefas t LEFT JOIN usuarios r ON r.id = t.responsavel_id LEFT JOIN clientes c ON c.id = t.cliente_id
      LEFT JOIN processos p ON p.id = t.processo_id ${f.length ? `WHERE ${f.join(' AND ')}` : ''}
      ORDER BY ${ordem} LIMIT 500 OFFSET ${lerPular(params)}`, vals) }];
  }
  async function corpoTarefa(c, parcial) {
    const out = {};
    if (!parcial || c.titulo !== undefined) out.titulo = texto(c.titulo, { campo: 'o título', max: 200, obrigatorio: true });
    if (c.descricao !== undefined) out.descricao = texto(c.descricao, { campo: 'a descrição', max: 5000 });
    if (c.vencimento !== undefined) out.vencimento = data(c.vencimento, { campo: 'o vencimento' });
    if (c.responsavel_id !== undefined) out.responsavel_id = await exigirMembro(inteiro(c.responsavel_id, { campo: 'responsável' }), u.conta_id);
    if (c.cliente_id !== undefined) {
      out.cliente_id = inteiro(c.cliente_id, { campo: 'cliente' });
      if (out.cliente_id && !(await linha('SELECT 1 FROM clientes WHERE id = $1', [out.cliente_id]))) falha(400, 'Cliente não encontrado.');
    }
    if (c.processo_id !== undefined) {
      out.processo_id = inteiro(c.processo_id, { campo: 'processo' });
      if (out.processo_id && !(await linha('SELECT 1 FROM processos WHERE id = $1', [out.processo_id]))) falha(400, 'Processo não encontrado.');
    }
    return out;
  }
  if (caminho === '/api/tarefas' && m === 'POST') {
    const t = await corpoTarefa(corpo, false);
    if (t.responsavel_id === undefined) t.responsavel_id = u.id;
    t.criado_por = u.id;
    const k = Object.keys(t);
    return [201, { tarefa: await linha(`INSERT INTO tarefas (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, k.map((x) => t[x])) }];
  }
  if ((r = caminho.match(/^\/api\/tarefas\/(\d+)(?:\/(concluir|cancelar|reabrir))?$/))) {
    const id = Number(r[1]);
    const t = await linha('SELECT * FROM tarefas WHERE id = $1', [id]);
    if (!t) falha(404, 'Tarefa não encontrada.');
    if (!ehJuridico(u) && t.responsavel_id && t.responsavel_id !== u.id) falha(403, 'Esta tarefa é de outra pessoa da equipe.');
    if (!r[2] && m === 'PATCH') {
      const [sql, vals] = montarUpdate('tarefas', id, await corpoTarefa(corpo, true));
      return [200, { tarefa: await linha(sql, vals) }];
    }
    if (r[2] && m === 'POST') {
      const nova = { concluir: 'concluida', cancelar: 'cancelada', reabrir: 'aberta' }[r[2]];
      const tarefa = await linha(`UPDATE tarefas SET situacao = $2, concluida_em = CASE WHEN $2 = 'concluida' THEN now() END WHERE id = $1 RETURNING *`, [id, nova]);
      return [200, { tarefa, saiu_do_radar: nova !== 'aberta' }];
    }
  }

  // ======================= LEADS =======================
  if (caminho === '/api/leads' && m === 'GET') {
    const situacao = opcao(params.get('situacao'), ['novo', 'em_atendimento', 'virou_cliente', 'arquivado', 'abertos', 'todos'], { campo: 'situação', padrao: 'abertos' });
    const where = situacao === 'todos' ? 'TRUE' : situacao === 'abertos' ? `l.situacao IN ('novo', 'em_atendimento')` : 'l.situacao = $1';
    return [200, { leads: await linhas(`SELECT l.*, r.nome AS responsavel_nome FROM leads l LEFT JOIN usuarios r ON r.id = l.responsavel_id
      WHERE ${where} ORDER BY l.ultima_entrada_em DESC LIMIT 500`, where.includes('$1') ? [situacao] : []) }];
  }
  if (caminho === '/api/leads' && m === 'POST') {
    const l = {
      nome: texto(corpo.nome, { campo: 'o nome', max: 200 }),
      telefone: texto(corpo.telefone, { campo: 'o telefone', max: 30 }),
      email: texto(corpo.email, { campo: 'o e-mail', max: 200 }),
      mensagem: texto(corpo.mensagem, { campo: 'a mensagem', max: 5000 }),
      origem: opcao(corpo.origem, ['site', 'whatsapp', 'indicacao', 'outro'], { campo: 'origem', padrao: 'outro' }),
    };
    if (!l.nome && !l.telefone && !l.email) falha(400, 'Informe ao menos nome, telefone ou e-mail.');
    return [201, { lead: await linha(`INSERT INTO leads (nome, telefone, email, mensagem, origem) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [l.nome, l.telefone, l.email, l.mensagem, l.origem]) }];
  }
  if ((r = caminho.match(/^\/api\/leads\/(\d+)\/(assumir|arquivar|respondido|cliente)$/)) && m === 'POST') {
    const id = Number(r[1]);
    const l = await linha('SELECT * FROM leads WHERE id = $1', [id]);
    if (!l) falha(404, 'Lead não encontrado.');
    if (r[2] === 'assumir') {
      return [200, { lead: await linha(`UPDATE leads SET responsavel_id = $2, situacao = CASE WHEN situacao = 'novo' THEN 'em_atendimento' ELSE situacao END
        WHERE id = $1 RETURNING *`, [id, u.id]) }];
    }
    if (r[2] === 'arquivar') {
      await query(`UPDATE leads SET situacao = 'arquivado', funil = 'perdido' WHERE id = $1`, [id]);
      return [200, { id, saiu_do_radar: true }];
    }
    if (r[2] === 'respondido') {
      // a resposta foi dada fora do Rito (telefone, e-mail): registra para o lead sair do Radar
      return [200, { lead: await linha(`UPDATE leads SET ultima_resposta_em = now(), responsavel_id = COALESCE(responsavel_id, $2),
        situacao = CASE WHEN situacao = 'novo' THEN 'em_atendimento' ELSE situacao END WHERE id = $1 RETURNING *`, [id, u.id]), saiu_do_radar: true }];
    }
    if (r[2] === 'cliente') {
      if (l.cliente_id) falha(409, 'Este lead já virou cliente.', { cliente_id: l.cliente_id });
      const resultado = await transacao(async () => {
        const c = await linha(`INSERT INTO clientes (nome, telefone, email, observacoes, responsavel_id) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [texto(corpo.nome, { campo: 'o nome', max: 200 }) || l.nome || 'Cliente sem nome', l.telefone, l.email,
            l.mensagem ? `Primeiro contato (${l.origem}): ${l.mensagem}`.slice(0, 5000) : null, l.responsavel_id || u.id]);
        await query(`UPDATE leads SET situacao = 'virou_cliente', funil = 'cliente', cliente_id = $2, ultima_resposta_em = COALESCE(ultima_resposta_em, now()) WHERE id = $1`, [id, c.id]);
        return c;
      });
      return [201, { cliente: resultado, saiu_do_radar: true }];
    }
  }

  // ======================= DOCUMENTOS PENDENTES =======================
  if (caminho === '/api/documentos-pendentes' && m === 'GET') {
    const situacao = opcao(params.get('situacao'), ['pendente', 'recebido', 'cancelado', 'todos'], { campo: 'situação', padrao: 'pendente' });
    const vals = [];
    const f = [];
    if (situacao !== 'todos') { vals.push(situacao); f.push(`d.situacao = $${vals.length}`); }
    const cli = inteiro(params.get('cliente'), { campo: 'cliente' });
    if (cli) { vals.push(cli); f.push(`d.cliente_id = $${vals.length}`); }
    return [200, { documentos: await linhas(`SELECT d.*, c.nome AS cliente_nome, p.numero_cnj FROM documentos_pendentes d
      JOIN clientes c ON c.id = d.cliente_id LEFT JOIN processos p ON p.id = d.processo_id
      ${f.length ? `WHERE ${f.join(' AND ')}` : ''} ORDER BY d.ate NULLS LAST, d.pedido_em LIMIT 500`, vals) }];
  }
  if (caminho === '/api/documentos-pendentes' && m === 'POST') {
    const clienteId = inteiro(corpo.cliente_id, { campo: 'o cliente', obrigatorio: true });
    if (!(await linha('SELECT 1 FROM clientes WHERE id = $1', [clienteId]))) falha(400, 'Cliente não encontrado.');
    const processoId = inteiro(corpo.processo_id, { campo: 'processo' });
    if (processoId && !(await linha('SELECT 1 FROM processos WHERE id = $1', [processoId]))) falha(400, 'Processo não encontrado.');
    const prazoId = inteiro(corpo.prazo_id, { campo: 'prazo' });
    if (prazoId && !(await linha('SELECT 1 FROM prazos WHERE id = $1', [prazoId]))) falha(400, 'Prazo não encontrado.');
    const descricoes = Array.isArray(corpo.descricoes) ? corpo.descricoes : [corpo.descricao];
    if (!descricoes.length || descricoes.length > 30) falha(400, 'Informe de 1 a 30 documentos.');
    const ate = data(corpo.ate, { campo: 'a data limite' });
    const criados = [];
    for (const d of descricoes) {
      criados.push(await linha(`INSERT INTO documentos_pendentes (cliente_id, processo_id, prazo_id, descricao, ate, criado_por)
        VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`, [clienteId, processoId, prazoId, texto(d, { campo: 'o documento', max: 200, obrigatorio: true }), ate, u.id]));
    }
    return [201, { documentos: criados }];
  }
  if ((r = caminho.match(/^\/api\/documentos-pendentes\/(\d+)\/(recebido|cancelar|cobrar|reabrir)$/)) && m === 'POST') {
    const id = Number(r[1]);
    const d = await linha(`SELECT d.*, c.nome AS cliente_nome FROM documentos_pendentes d JOIN clientes c ON c.id = d.cliente_id WHERE d.id = $1`, [id]);
    if (!d) falha(404, 'Documento não encontrado.');
    if (r[2] === 'recebido') {
      await query(`UPDATE documentos_pendentes SET situacao = 'recebido', recebido_em = now() WHERE id = $1`, [id]);
      return [200, { id, situacao: 'recebido', saiu_do_radar: true }];
    }
    if (r[2] === 'cancelar') {
      await query(`UPDATE documentos_pendentes SET situacao = 'cancelado' WHERE id = $1`, [id]);
      return [200, { id, situacao: 'cancelado', saiu_do_radar: true }];
    }
    if (r[2] === 'reabrir') {
      return [200, { documento: await linha(`UPDATE documentos_pendentes SET situacao = 'pendente', recebido_em = NULL WHERE id = $1 RETURNING *`, [id]) }];
    }
    if (r[2] === 'cobrar') {
      if (d.situacao !== 'pendente') falha(400, 'Só dá para cobrar documento pendente.');
      // todos os pendentes do mesmo cliente numa mensagem só
      const lista = await linhas(`SELECT descricao, ate FROM documentos_pendentes WHERE cliente_id = $1 AND situacao = 'pendente' ORDER BY ate NULLS LAST`, [d.cliente_id]);
      await query(`UPDATE documentos_pendentes SET cobrado_em = now(), vezes_cobrado = vezes_cobrado + 1 WHERE cliente_id = $1 AND situacao = 'pendente'`, [d.cliente_id]);
      const primeiro = String(d.cliente_nome).split(' ')[0];
      const itens = lista.map((x) => `• ${x.descricao}${x.ate ? ` (até ${x.ate.slice(8, 10)}/${x.ate.slice(5, 7)})` : ''}`).join('\n');
      // o envio pelo WhatsApp/e-mail fica com o módulo de conversas; aqui sai o texto pronto
      return [200, { mensagem_sugerida: `Olá, ${primeiro}! Para seguirmos com o seu atendimento, ainda precisamos de:\n${itens}\nPode nos enviar quando puder? Obrigado.`, cobrados: lista.length }];
    }
  }

  return null;
}

// ---------- formulário de contato da landing do escritório (sem login) ----------
// POST /api/publico/contato/:contaId  { nome, telefone, email, mensagem, consentimento: true, politica_versao?, site }
// ("site" é armadilha para robôs: fica vazio). Sem consentimento não grava; o aceite fica no lead com data e versão da política.
export async function rotaContatoPublico(req, caminho, corpo) {
  const r = caminho.match(/^\/api\/publico\/contato\/(\d+)$/);
  if (!r || req.method !== 'POST') return null;
  if (excedeu(`contato:${ipDe(req)}`, 5, 60)) falha(429, 'Muitas mensagens enviadas. Tente mais tarde.');
  const contaId = Number(r[1]);
  const conta = (await banco().query('SELECT id FROM contas WHERE id = $1 AND ativo', [contaId])).rows[0];
  if (!conta) falha(404, 'Escritório não encontrado.');
  if (corpo.site) return [200, { ok: true }]; // robô: finge que deu certo
  if (corpo.consentimento !== true) falha(400, 'Confirme o consentimento com a Política de Privacidade para enviar.');
  const politica = texto(corpo.politica_versao, { campo: 'a versão da política', max: 20 });
  const l = {
    nome: texto(corpo.nome, { campo: 'seu nome', max: 120, obrigatorio: true }),
    telefone: texto(corpo.telefone, { campo: 'o telefone', max: 30 }),
    email: texto(corpo.email, { campo: 'o e-mail', max: 200 }),
    mensagem: texto(corpo.mensagem, { campo: 'a mensagem', max: 2000, obrigatorio: true }),
  };
  if (!l.telefone && !l.email) falha(400, 'Informe um telefone ou e-mail para o escritório responder.');
  await comConta(contaId, () => query(`INSERT INTO leads (nome, telefone, email, mensagem, origem, consentiu_em, politica_versao)
    VALUES ($1, $2, $3, $4, 'site', now(), $5)`, [l.nome, l.telefone, l.email, l.mensagem, politica]));
  return [201, { ok: true, mensagem: 'Mensagem enviada. O escritório vai responder pelo contato informado.' }];
}

