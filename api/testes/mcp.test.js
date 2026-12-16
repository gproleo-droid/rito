// MCP do Rito (migração 058): a IA consulta e mexe na agenda da pessoa sem receber a identidade dos clientes.
//   - o miolo da API é um só: a chamada interna tem as mesmas regras de cargo, RLS e auditoria do HTTP
//   - o switch é do escritório, nasce desligado, só o dono muda e corta o acesso na chamada seguinte
//   - token do MCP só abre /api/mcp, e nenhum outro token abre /api/mcp
//   - nome, documento, contato e número de processo não saem em nenhuma resposta
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco;

function sessao() {
  let cookie = null;
  const chamar = async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null) };
  };
  return Object.assign(chamar, { cookie: () => cookie });
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1',
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1',
    MONITOR: '0',
    WHATSAPP_PROVEDOR: 'simulador',
    IA_PROVEDOR: 'nenhum',
    RITO_CHAVE_SEGREDOS: 'chave-de-teste-do-mcp-0123456789abc',
    MCP_LIMITE_MIN: '100000', // só o teste do limite volta ao padrão
  });
  delete process.env.DATAJUD_API_KEY;
  const db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
  await montarEscritorios();
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
});

const A = sessao();   // dona do escritório Alfa
const ADV = sessao(); // advogado sem cargo
const SEC = sessao(); // secretária sem cargo
const REC = sessao(); // cargo Recepcionista: agenda sim, processos não
const EST = sessao(); // cargo Estagiário, acesso "selecionados"
const B = sessao();   // dono de outro escritório
const ctx = {};

async function montarEscritorios() {
  const senha = 'SenhaForte123';
  const a = await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@mcp.test', senha });
  assert.equal(a.status, 201, JSON.stringify(a.corpo));
  ctx.dona = a.corpo.usuario.id;
  ctx.contaA = a.corpo.conta.id;
  const b = await B('POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@mcp.test', senha });
  ctx.donaB = b.corpo.usuario.id;
  const modelos = (await A('GET', '/api/cargos')).corpo.modelos;
  for (const [s, chave, papel, modelo] of [[ADV, 'adv', 'advogado'], [SEC, 'sec', 'secretaria'], [REC, 'rec', 'secretaria', 'Recepcionista'], [EST, 'est', 'estagiario', 'Estagiário']]) {
    const r = await A('POST', '/api/equipe', { nome: `Pessoa ${chave}`, email: `${chave}@mcp.test`, papel });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    ctx[chave] = r.corpo.usuario.id;
    if (modelo) {
      const cargo = await A('POST', '/api/cargos', modelos.find((m) => m.nome === modelo));
      assert.equal(cargo.status, 201, JSON.stringify(cargo.corpo));
      assert.equal((await A('POST', '/api/cargos/atribuir', { usuario_id: ctx[chave], cargo_id: cargo.corpo.cargo.id })).status, 200);
    }
    assert.equal((await s('POST', '/api/auth/entrar', { email: `${chave}@mcp.test`, senha: r.corpo.senha_provisoria })).status, 200);
  }
  const cliente = await A('POST', '/api/clientes', { nome: 'Maria da Silva Souza' });
  assert.equal(cliente.status, 201, JSON.stringify(cliente.corpo));
  ctx.clienteId = cliente.corpo.cliente.id;
}

const usuarioDoBanco = async (id) => (await pglite.query(`SELECT u.id, u.conta_id, u.nome, u.email, u.papel, u.oab, u.acesso_processos,
  u.permissoes_extras, u.cargo_id FROM usuarios u WHERE u.id = $1`, [id])).rows[0];

test('miolo: chamarRota devolve o mesmo que a API por HTTP e respeita o cargo', async () => {
  const { chamarRota } = await import('../server.js');
  const req = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };
  const dona = await usuarioDoBanco(ctx.dona);
  assert.equal((await A('POST', '/api/tarefas', { titulo: 'Conferir pasta', vencimento: '2026-12-20' })).status, 201);
  const [status, corpo] = await chamarRota(dona, { metodo: 'GET', caminho: '/api/tarefas', req });
  assert.equal(status, 200);
  assert.equal(corpo.tarefas.length, 1);
  // o miolo devolve Date onde o HTTP devolve texto: comparar já em JSON
  assert.deepEqual(JSON.parse(JSON.stringify(corpo)), (await A('GET', '/api/tarefas')).corpo);
  assert.equal((await chamarRota(dona, { metodo: 'GET', caminho: '/api/nao-existe', req }))[0], 404);
  const recepcao = await usuarioDoBanco(ctx.rec);
  await assert.rejects(chamarRota(recepcao, { metodo: 'GET', caminho: '/api/processos', req }), (e) => e.status === 403);
});

test('miolo: a equipe escolhida no painel e a credencial de quem chama não passam para a rota', async () => {
  const { chamarRota } = await import('../server.js');
  const dona = await usuarioDoBanco(ctx.dona);
  const prazo = await A('POST', '/api/prazos', { cliente_id: ctx.clienteId, descricao: 'Juntar documento', vencimento: '2026-12-20' });
  assert.equal(prazo.status, 201, JSON.stringify(prazo.corpo));
  const req = { headers: { 'x-rito-equipe': '999999', authorization: 'Bearer x', 'user-agent': 'teste' }, socket: { remoteAddress: '127.0.0.1' } };
  const [status, corpo] = await chamarRota(dona, { metodo: 'GET', caminho: '/api/prazos', req });
  assert.equal(status, 200);
  assert.equal(corpo.prazos.length, 1, 'a equipe 999999 do cabeçalho esconderia o prazo');
});

const comToken = (token) => async (metodo, caminho, corpo) => {
  const res = await fetch(`${base}${caminho}`, { method: metodo, body: corpo === undefined ? undefined : JSON.stringify(corpo),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
  return { status: res.status, corpo: await res.json().catch(() => null) };
};

test('switch: nasce desligado, só o dono muda, e a mudança é auditada', async () => {
  const r = await A('GET', '/api/mcp/config');
  assert.equal(r.status, 200);
  assert.equal(r.corpo.ligado, false);
  assert.equal(r.corpo.pode_mudar, true);
  assert.equal((await REC('GET', '/api/mcp/config')).corpo.pode_mudar, false);
  assert.equal((await A('POST', '/api/mcp/tokens', { nome: 'x' })).status, 409, 'desligado não cria acesso');
  for (const s of [ADV, REC]) assert.equal((await s('PUT', '/api/mcp/config', { ligado: true })).status, 403);
  assert.equal((await A('PUT', '/api/mcp/config', { ligado: 'sim' })).status, 400);
  assert.equal((await A('PUT', '/api/mcp/config', { ligado: true })).corpo.ligado, true);
  assert.equal((await B('GET', '/api/mcp/config')).corpo.ligado, false, 'outro escritório não muda');
  const acoes = (await A('GET', '/api/auditoria')).corpo.registros.map((x) => x.acao);
  assert.ok(acoes.includes('mcp.ligar'));
  assert.equal((await A('PUT', '/api/ajustes', { feriados: ['2026-12-24'] })).status, 200);
  assert.equal((await A('GET', '/api/mcp/config')).corpo.ligado, true, 'salvar ajustes não apaga o switch');
});

test('switch: o endereço vem de RITO_URL_PUBLICA, ou fica para o painel decidir', async () => {
  const antes = process.env.RITO_URL_PUBLICA;
  try {
    delete process.env.RITO_URL_PUBLICA;
    assert.equal((await A('GET', '/api/mcp/config')).corpo.endereco, null);
    process.env.RITO_URL_PUBLICA = 'https://rito.exemplo.test/';
    assert.equal((await A('GET', '/api/mcp/config')).corpo.endereco, 'https://rito.exemplo.test/api/mcp');
  } finally { if (antes === undefined) delete process.env.RITO_URL_PUBLICA; else process.env.RITO_URL_PUBLICA = antes; }
});

test('tokens do MCP: cada cargo cria o seu, e ele não abre o resto da API', async () => {
  const r = await REC('POST', '/api/mcp/tokens', { nome: 'Celular' }); // cargo sem Configurações
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.equal(r.corpo.dados.escopo, 'mcp_leitura');
  for (const c of ['/api/eu', '/api/compromissos', '/api/honorarios', '/api/mcp/config', '/api/mcp/tokens', '/api/tokens']) {
    assert.equal((await comToken(r.corpo.token)('GET', c)).status, 403, c);
  }
  assert.equal((await comToken(r.corpo.token)('POST', '/api/tarefas', { titulo: 'x' })).status, 403);
  const daDona = await A('POST', '/api/mcp/tokens', { escopo: 'mcp_escrita', dias: 7 });
  assert.equal(daDona.status, 201);
  assert.equal((await A('POST', '/api/mcp/tokens', { escopo: 'escrita' })).status, 400);
  assert.equal((await A('POST', '/api/mcp/tokens', { dias: 366 })).status, 400);
  assert.equal((await A('POST', '/api/tokens', { escopo: 'mcp_escrita' })).status, 400);
  const listaMcp = (await A('GET', '/api/mcp/tokens')).corpo.tokens;
  assert.deepEqual(listaMcp.map((t) => t.id), [daDona.corpo.dados.id]);
  assert.ok(!JSON.stringify(listaMcp).includes(daDona.corpo.token), 'o token inteiro só aparece ao criar');
  assert.ok(!(await A('GET', '/api/tokens')).corpo.tokens.some((t) => t.escopo.startsWith('mcp_')));
  assert.equal((await REC('DELETE', `/api/mcp/tokens/${daDona.corpo.dados.id}`)).status, 404, 'não revoga o de outra pessoa');
  const comum = await A('POST', '/api/tokens', { escopo: 'leitura' });
  assert.equal((await comToken(comum.corpo.token)('GET', '/api/mcp/tokens')).status, 403, 'token comum não administra o MCP');
  assert.equal((await comToken(comum.corpo.token)('PUT', '/api/mcp/config', { ligado: false })).status, 403);
  assert.equal((await A('DELETE', `/api/mcp/tokens/${comum.corpo.dados.id}`)).status, 404, 'token comum não é do MCP');
  assert.equal((await A('PUT', '/api/mcp/config', { ligado: false })).status, 200);
  assert.equal((await A('DELETE', `/api/mcp/tokens/${daDona.corpo.dados.id}`)).status, 200, 'revoga mesmo desligado');
  assert.equal((await A('PUT', '/api/mcp/config', { ligado: true })).status, 200);
  const acoes = (await A('GET', '/api/auditoria')).corpo.registros.map((x) => x.acao);
  for (const a of ['mcp.desligar', 'mcp.token_criar', 'mcp.token_revogar']) assert.ok(acoes.includes(a), a);
});

// ---------- entrada /api/mcp ----------
const NOVA = '2026-07-28';
async function mcp(token, method, params = {}, cabecalhos = {}) {
  const res = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': NOVA, 'Mcp-Method': method,
      ...(params.name ? { 'Mcp-Name': params.name } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...cabecalhos },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': NOVA } } }),
  });
  const bruto = await res.text();
  return { status: res.status, cabecalhos: res.headers, bruto, corpo: bruto ? JSON.parse(bruto) : null };
}
const novoAcesso = async (s, dados = {}) => {
  const r = await s('POST', '/api/mcp/tokens', dados);
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  return r.corpo;
};

test('entrada: só token do MCP, switch ligado, POST e origem conhecida', async () => {
  ctx.leitura = (await novoAcesso(A)).token;
  const comum = (await A('POST', '/api/tokens', { escopo: 'escrita' })).corpo.token;
  const semToken = await mcp(null, 'tools/list');
  assert.equal(semToken.status, 401);
  assert.equal(semToken.cabecalhos.get('www-authenticate'), 'Bearer');
  assert.equal((await mcp(`ritopat_1_${'x'.repeat(43)}`, 'tools/list')).status, 401);
  assert.equal((await mcp(comum, 'tools/list')).status, 403);
  await pglite.query("UPDATE tokens_api SET escopo = 'coletor' WHERE id = $1", [Number(comum.split('_')[1])]);
  assert.equal((await mcp(comum, 'tools/list')).status, 403, 'token do coletor');
  const r = await mcp(ctx.leitura, 'tools/list');
  assert.equal(r.status, 200, r.bruto);
  assert.ok(Array.isArray(r.corpo.result.tools));
  assert.equal((await mcp(ctx.leitura, 'tools/list', {}, { Origin: 'https://mal.example' })).status, 403);
  assert.equal((await mcp(ctx.leitura, 'tools/list', {}, { Origin: 'null' })).status, 403);
  // a origem igual ao Host não basta: é o que o ataque de DNS rebinding falsifica
  assert.equal((await mcp(ctx.leitura, 'tools/list', {}, { Origin: 'http://rebind.example', Host: 'rebind.example' })).status, 403);
  assert.equal((await mcp(ctx.leitura, 'tools/list', {}, { Origin: 'http://localhost:6274' })).status, 200);
  const get = await fetch(`${base}/api/mcp`, { headers: { Authorization: `Bearer ${ctx.leitura}` } });
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('allow'), 'POST');
  assert.equal((await A('PUT', '/api/mcp/config', { ligado: false })).status, 200);
  assert.equal((await mcp(ctx.leitura, 'tools/list')).status, 403, 'desligou, cortou na hora');
  assert.equal((await A('PUT', '/api/mcp/config', { ligado: true })).status, 200);
  assert.equal((await mcp(ctx.leitura, 'tools/list')).status, 200);
});

test('entrada: a sessão do painel (cookie) não serve, e corpo torto não derruba', async () => {
  assert.equal((await A('POST', '/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401);
  const cru = (body, tipo = 'application/json') => fetch(`${base}/api/mcp`, { method: 'POST', body, headers: { 'Content-Type': tipo, Authorization: `Bearer ${ctx.leitura}` } });
  assert.equal((await cru('{')).status, 400);
  assert.equal((await cru('[]')).status, 400);
  assert.equal((await cru('{}', 'text/plain')).status, 415);
  assert.equal((await cru(JSON.stringify({ x: 'a'.repeat(300 * 1024) }))).status, 413);
});

test('entrada: vencido, revogado, pessoa desativada e acima de 60 por minuto', async () => {
  const vencido = await novoAcesso(A);
  await pglite.query("UPDATE tokens_api SET expira_em = now() - interval '1 day' WHERE id = $1", [vencido.dados.id]);
  assert.equal((await mcp(vencido.token, 'ping')).status, 401);
  const revogado = await novoAcesso(A);
  assert.equal((await mcp(revogado.token, 'ping')).status, 200);
  await A('DELETE', `/api/mcp/tokens/${revogado.dados.id}`);
  assert.equal((await mcp(revogado.token, 'ping')).status, 401);
  const deFora = await novoAcesso(ADV);
  await pglite.query('UPDATE usuarios SET ativo = false WHERE id = $1', [ctx.adv]);
  assert.equal((await mcp(deFora.token, 'ping')).status, 401);
  await pglite.query('UPDATE usuarios SET ativo = true WHERE id = $1', [ctx.adv]);

  const limitado = await novoAcesso(A);
  process.env.MCP_LIMITE_MIN = '';
  try {
    for (let i = 0; i < 60; i++) assert.equal((await mcp(limitado.token, 'ping')).status, 200, `chamada ${i + 1}`);
    assert.equal((await mcp(limitado.token, 'ping')).status, 429);
  } finally { process.env.MCP_LIMITE_MIN = '100000'; }
});

// ---------- ferramentas de consulta ----------
async function ferramenta(token, nome, args = {}) {
  const r = await mcp(token, 'tools/call', { name: nome, arguments: args });
  const res = r.corpo?.result;
  const texto = res?.content?.[0]?.text ?? null;
  return { status: r.status, bruto: r.bruto, codigo: r.corpo?.error?.code ?? null, erro: res?.isError === true ? texto : null, dados: res && !res.isError ? JSON.parse(texto) : null };
}
// prepara dados que a API não deixa criar (compromisso de contato, data passada), sem o papel da aplicação
async function comoServidor(sql, params = []) {
  await pglite.exec('RESET ROLE');
  try { return await pglite.query(sql, params); } finally { await pglite.exec('SET ROLE rito_app'); }
}
const DIA = 86400000;
const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const dia = (n) => new Date(Date.parse(`${hojeSP()}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10);
const emSP = (n, hora) => new Date(`${dia(n)}T${hora}:00-03:00`).toISOString();
const inserir = async (tabela, campos) => {
  const k = Object.keys(campos);
  return (await comoServidor(`INSERT INTO ${tabela} (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, Object.values(campos))).rows[0].id;
};
const compromisso = (campos) => inserir('compromissos', { conta_id: ctx.contaA, tipo: 'atendimento', inicio: emSP(1, '15:00'), responsavel_id: ctx.dona, cliente_id: ctx.clienteId, ...campos });
const limparAgenda = () => (async () => { for (const t of ['wa_fila', 'compromissos', 'tarefas', 'prazos']) await comoServidor(`DELETE FROM ${t}`); })();

// tudo isto está plantado no escritório e não pode aparecer em nenhuma resposta
const PLANTADOS = ['Maria', 'Souza', '529.982', '52998224725', '98765', '4321', 'maria@', 'exemplo.test', 'Rua das Acácias', 'Carla', 'Nunes', 'Joana',
  'SEGREDO', '0001567-66', '00015676620248160014', '.8.16.0014'];
const semPlantados = (r, rotulo) => { for (const d of PLANTADOS) assert.ok(!r.bruto.toLowerCase().includes(d.toLowerCase()), `${rotulo} vazou ${d}: ${r.bruto.slice(0, 600)}`); };
const CNJ = '0001567-66.2024.8.16.0014';

test('cenário: cliente, processo, contato e agenda com dados plantados', async () => {
  await limparAgenda();
  const ed = await A('PATCH', `/api/clientes/${ctx.clienteId}`, { cpf_cnpj: '529.982.247-25', telefone: '(41) 98765-4321', email: 'maria@exemplo.test',
    endereco: 'Rua das Acácias, 10', observacoes: 'SEGREDO da cliente' });
  assert.equal(ed.status, 200, JSON.stringify(ed.corpo));
  const p = await A('POST', '/api/processos', { numero_cnj: CNJ, cliente_ids: [ctx.clienteId] });
  assert.equal(p.status, 201, JSON.stringify(p.corpo));
  ctx.processoId = p.corpo.processo.id;
  ctx.leadId = (await A('POST', '/api/leads', { nome: 'Carla Nunes', telefone: '(41) 98765-4321', mensagem: 'SEGREDO do contato' })).corpo.lead.id;
  ctx.compDona = await compromisso({ processo_id: ctx.processoId, titulo: `Reunião com MARIA, CPF 529.982.247-25, autos ${CNJ}`, local: 'Sala 2, maria@exemplo.test',
    observacoes: 'SEGREDO', instrucoes: 'SEGREDO' });
  ctx.compLead = await compromisso({ cliente_id: null, lead_id: ctx.leadId, responsavel_id: null, titulo: 'Reunião inicial: Joana (Trabalhista)', observacoes: 'SEGREDO', inicio: emSP(2, '10:00') });
  await compromisso({ responsavel_id: ctx.adv, tipo: 'audiencia', titulo: null, inicio: emSP(3, '09:00') });
  await inserir('tarefas', { conta_id: ctx.contaA, titulo: 'Ligar para Maria da Silva Souza', descricao: 'SEGREDO', vencimento: hojeSP(), responsavel_id: ctx.dona, cliente_id: ctx.clienteId });
  await inserir('prazos', { conta_id: ctx.contaA, processo_id: ctx.processoId, cliente_id: ctx.clienteId, descricao: 'Contestação da Maria', vencimento: dia(2), responsavel_id: ctx.dona });
  await inserir('movimentacoes', { conta_id: ctx.contaA, processo_id: ctx.processoId, data_hora: new Date(Date.now() - DIA), nome: 'Sentença', relevante: true, impressao: 'mcp1' });
});

test('consulta: nada identificável sai, em nenhuma ferramenta', async () => {
  const chamadas = [['ver_agenda', { de_quem: 'escritorio' }], ['ver_tarefas', { de_quem: 'todas' }], ['ver_prazos', { de_quem: 'todos' }],
    ['ver_radar', { de_quem: 'todos' }], ['buscar', { texto: 'Maria' }], ['buscar', { texto: CNJ }], ['calcular_prazo', { inicio: '2026-12-15', dias: 15, processo: ctx.processoId }]];
  for (const [nome, args] of chamadas) {
    const r = await ferramenta(ctx.leitura, nome, args);
    assert.equal(r.erro, null, nome);
    assert.ok(r.dados, `${nome}: ${r.bruto}`);
    semPlantados(r, nome);
    assert.doesNotMatch(r.bruto, /TJPR|final 567/i, `${nome}: pedaço do número do processo`);
  }
  const b = (await ferramenta(ctx.leitura, 'buscar', { texto: 'Maria' })).dados;
  assert.deepEqual(b.clientes, [{ codigo: ctx.clienteId, cliente: `M. S. S. (cliente ${ctx.clienteId})` }]);
  assert.deepEqual(b.processos, [{ codigo: ctx.processoId, processo: `processo ${ctx.processoId}` }]);
});

test('máscara: prazo ligado só ao processo também esconde o nome dos clientes dele', async () => {
  const outro = (await A('POST', '/api/clientes', { nome: 'Benedito Farias' })).corpo.cliente.id;
  await comoServidor('INSERT INTO processo_clientes (conta_id, processo_id, cliente_id) VALUES ($1, $2, $3)', [ctx.contaA, ctx.processoId, outro]);
  const campos = { conta_id: ctx.contaA, processo_id: ctx.processoId, vencimento: dia(1), responsavel_id: ctx.dona };
  const prazo = await inserir('prazos', { ...campos, descricao: 'Ligar para Maria 41 9 8765 4321' });
  const tarefa = await inserir('tarefas', { ...campos, titulo: 'Documentos do Benedito' });
  const comp = await compromisso({ cliente_id: ctx.clienteId, processo_id: ctx.processoId, titulo: 'Ouvir Farias', local: 'Casa do Benedito' });
  const doContato = await compromisso({ cliente_id: null, lead_id: ctx.leadId, local: 'Casa da Carla' });
  const itens = async (nome, args) => (await ferramenta(ctx.leitura, nome, args)).dados.itens;
  assert.equal((await itens('ver_prazos')).find((i) => i.prazo === prazo).titulo, 'Ligar para [NOME] [TELEFONE]');
  assert.equal((await itens('ver_tarefas')).find((i) => i.tarefa === tarefa).titulo, 'Documentos do [NOME]');
  const agenda = await itens('ver_agenda');
  const { titulo, local } = agenda.find((i) => i.compromisso === comp);
  assert.deepEqual([titulo, local], ['Ouvir [NOME]', 'Casa do [NOME]']);
  assert.equal(agenda.find((i) => i.compromisso === doContato).local, 'Casa da [NOME]');
  const radar = await ferramenta(ctx.leitura, 'ver_radar');
  semPlantados(radar, 'ver_radar');
  assert.doesNotMatch(radar.bruto, /Benedito|Farias/);
  const escrita = (await novoAcesso(A, { escopo: 'mcp_escrita' })).token;
  const previa = await ferramenta(escrita, 'criar_compromisso', { cliente: ctx.clienteId, processo: ctx.processoId, data: dia(6), hora: '15:00', observacoes: 'Levar o Benedito' });
  assert.equal(previa.dados.previa.observacoes, 'Levar o [NOME]');
  await comoServidor('DELETE FROM prazos WHERE id = $1', [prazo]);
  await comoServidor('DELETE FROM tarefas WHERE id = $1', [tarefa]);
  await comoServidor('DELETE FROM compromissos WHERE id = ANY($1)', [[comp, doContato]]);
  await comoServidor('DELETE FROM processo_clientes WHERE cliente_id = $1', [outro]);
  await comoServidor('DELETE FROM clientes WHERE id = $1', [outro]);
});

test('agenda: "eu" filtra e avisa dos sem responsável; o item traz data e hora do escritório', async () => {
  const eu = (await ferramenta(ctx.leitura, 'ver_agenda')).dados;
  assert.equal(eu.total, 1);
  assert.equal(eu.sem_responsavel, 1);
  assert.match(eu.hoje, new RegExp(`^${hojeSP()} \\((segunda|terça|quarta|quinta|sexta)-feira|sábado|domingo\\)$`));
  assert.deepEqual(eu.filtro, { de: dia(0), ate: dia(7), de_quem: 'eu' });
  const [item] = eu.itens;
  assert.equal(item.compromisso, ctx.compDona);
  assert.equal(item.data, dia(1));
  assert.equal(item.hora, '15:00');
  assert.match(item.quando, /^(segunda|terça|quarta|quinta|sexta|sábado|domingo).*, \d\d\/\d\d\/\d{4}, às 15:00$/);
  assert.equal(item.cliente, `M. S. S. (cliente ${ctx.clienteId})`);
  assert.equal(item.processo, `processo ${ctx.processoId}`);
  assert.equal(item.responsavel, 'Ana Dona');
  const todos = (await ferramenta(ctx.leitura, 'ver_agenda', { de_quem: 'escritorio' })).dados;
  assert.equal(todos.total, 3);
  assert.ok(!JSON.stringify(todos).includes('null'), 'campo vazio não vai');
});

test('agenda: contato não manda o nome nem o título que veio de fora', async () => {
  const item = (await ferramenta(ctx.leitura, 'ver_agenda', { de_quem: 'escritorio' })).dados.itens.find((i) => i.compromisso === ctx.compLead);
  assert.equal(item.cliente, `Contato ${ctx.leadId}`);
  assert.equal(item.titulo, 'Reunião com contato');
  assert.equal(item.responsavel, 'sem responsável');
  await comoServidor('UPDATE compromissos SET inicio = now() + interval \'2 hours\' WHERE id = $1', [ctx.compLead]);
  const radar = await ferramenta(ctx.leitura, 'ver_radar', { de_quem: 'todos' });
  semPlantados(radar, 'ver_radar');
  assert.ok(radar.dados.itens.some((i) => i.tipo === 'compromisso' && i.titulo === 'Atendimento'), radar.bruto);
  await comoServidor('UPDATE compromissos SET inicio = $2 WHERE id = $1', [ctx.compLead, emSP(2, '10:00')]);
});

test('agenda: secretária vê o escritório por padrão', async () => {
  ctx.leituraSec = (await novoAcesso(SEC)).token;
  const r = (await ferramenta(ctx.leituraSec, 'ver_agenda')).dados;
  assert.equal(r.filtro.de_quem, 'escritorio');
  assert.equal(r.total, 3);
});

test('agenda: período, cancelado e datas tortas', async () => {
  const c7 = await compromisso({ inicio: emSP(7, '23:30') }), c8 = await compromisso({ inicio: emSP(8, '00:00') });
  const cancelado = await compromisso({ situacao: 'cancelado', inicio: emSP(1, '08:00') });
  const r = (await ferramenta(ctx.leitura, 'ver_agenda')).dados;
  const ids = r.itens.map((i) => i.compromisso);
  assert.ok(ids.includes(c7) && !ids.includes(c8) && !ids.includes(cancelado));
  assert.equal(r.cancelados, 1);
  const so8 = (await ferramenta(ctx.leitura, 'ver_agenda', { de: dia(8), ate: dia(8) })).dados;
  assert.deepEqual(so8.itens.map((i) => i.compromisso), [c8]);
  const vazio = (await ferramenta(ctx.leitura, 'ver_agenda', { de: dia(40), ate: dia(41) })).dados;
  assert.deepEqual([vazio.total, vazio.filtro.de, vazio.filtro.ate], [0, dia(40), dia(41)]);
  assert.match((await ferramenta(ctx.leitura, 'ver_agenda', { de: dia(0), ate: dia(61) })).erro, /60 dias/);
  assert.match((await ferramenta(ctx.leitura, 'ver_agenda', { de: dia(2), ate: dia(1) })).erro, /depois/);
  assert.match((await ferramenta(ctx.leitura, 'ver_agenda', { de: 'amanhã' })).erro, /AAAA-MM-DD/);
  assert.match((await ferramenta(ctx.leitura, 'ver_agenda', { quando: 'hoje' })).erro, /quando/);
  assert.match((await ferramenta(ctx.leitura, 'ver_agenda', { de_quem: 'vizinho' })).erro, /eu, escritorio/);
  await comoServidor('DELETE FROM compromissos WHERE id = ANY($1)', [[c7, c8, cancelado]]);
});

test('listas: 300 compromissos não estouram a conversa da IA', async () => {
  await comoServidor(`INSERT INTO compromissos (conta_id, tipo, cliente_id, responsavel_id, inicio, titulo, local)
    SELECT $1, 'atendimento', $2, $3, $4::timestamptz + make_interval(mins => g), repeat('Reunião longa ', 14), repeat('Sala ', 60) FROM generate_series(1, 300) g`,
  [ctx.contaA, ctx.clienteId, ctx.dona, emSP(20, '08:00')]);
  const r = await ferramenta(ctx.leitura, 'ver_agenda', { de: dia(20), ate: dia(21) });
  assert.ok(r.dados.mostrando > 40 && r.dados.mostrando < 300, String(r.dados.mostrando));
  assert.equal(r.dados.itens.length, r.dados.mostrando);
  assert.match(r.dados.avisos.join(' '), /[Rr]eduza o período/);
  assert.ok(r.bruto.length < 50000, `${r.bruto.length} caracteres`);
  await comoServidor('DELETE FROM compromissos WHERE inicio >= $1', [emSP(20, '00:00')]);
});

test('agenda: fuso do Acre', async () => {
  assert.equal((await A('PUT', '/api/ajustes', { uf: 'AC' })).status, 200);
  const id = await compromisso({ inicio: `${dia(5)}T20:00:00.000Z` });
  const r = (await ferramenta(ctx.leitura, 'ver_agenda')).dados;
  assert.equal(r.itens.find((i) => i.compromisso === id).hora, '15:00');
  await comoServidor('DELETE FROM compromissos WHERE id = $1', [id]);
  assert.equal((await A('PUT', '/api/ajustes', { uf: null })).status, 200);
});

test('prazos: nada some do "eu"', async () => {
  const p = (campos) => inserir('prazos', { conta_id: ctx.contaA, cliente_id: ctx.clienteId, descricao: 'Prazo', vencimento: dia(3), ...campos });
  const ids = [await p({ responsavel_id: ctx.adv }), await p({ responsavel_id: null }), await p({ responsavel_id: ctx.dona, vencimento: dia(-40) }), await p({ responsavel_id: ctx.dona, vencimento: dia(45) })];
  const r = (await ferramenta(ctx.leitura, 'ver_prazos')).dados;
  assert.equal(r.total, 3, 'meu, vencido meu e sem responsável');
  assert.equal(r.sem_responsavel, 1);
  assert.equal(r.vencidos, 1);
  assert.equal(r.itens.at(-1).prazo, ids[2], 'vencido há mais de uma semana vem depois dos próximos');
  assert.equal(r.itens.at(-1).vencido, true);
  assert.ok(r.itens.some((i) => i.prazo === ids[1] && i.responsavel === 'sem responsável'));
  assert.equal(r.filtro.ate, dia(30));
  assert.equal((await ferramenta(ctx.leitura, 'ver_prazos', { de_quem: 'todos', ate: dia(60) })).dados.total, 5);
  await comoServidor('DELETE FROM prazos WHERE id = ANY($1)', [ids]);
});

test('tarefas: minhas e sem responsável, com corte por data', async () => {
  const t = (campos) => inserir('tarefas', { conta_id: ctx.contaA, titulo: 'Tarefa', ...campos });
  const ids = [await t({ responsavel_id: null, vencimento: dia(1) }), await t({ responsavel_id: ctx.adv }), await t({ responsavel_id: ctx.dona }), await t({ responsavel_id: ctx.dona, vencimento: dia(-2) })];
  const r = (await ferramenta(ctx.leitura, 'ver_tarefas')).dados;
  assert.equal(r.total, 4);
  assert.equal(r.sem_responsavel, 1);
  assert.equal(r.vencidas, 1);
  const ate = (await ferramenta(ctx.leitura, 'ver_tarefas', { ate: dia(0) })).dados;
  assert.equal(ate.total, 2);
  assert.match(ate.avisos.join(' '), /1 tarefa sem vencimento/);
  assert.equal((await ferramenta(ctx.leitura, 'ver_tarefas', { de_quem: 'todas' })).dados.total, 5);
  await comoServidor('DELETE FROM tarefas WHERE id = ANY($1)', [ids]);
});

const codigos = async (texto, token = ctx.leitura) => {
  const r = await ferramenta(token, 'buscar', { texto });
  assert.equal(r.erro, null, r.bruto);
  semPlantados(r, 'buscar');
  return [r.dados.clientes.map((c) => c.codigo), r.dados.processos.map((p) => p.codigo)];
};
// válido no dígito verificador, mas de nenhum processo do escritório
const CNJ_LIVRE = '0009999-74.2024.8.16.0014';

test('busca: por nome acha o cliente e os processos dele', async () => {
  for (const texto of ['Maria', 'maria da silva', 'Souza']) assert.deepEqual(await codigos(texto), [[ctx.clienteId], [ctx.processoId]], texto);
  const posto = (await A('POST', '/api/clientes', { nome: 'Posto 3 Irmãos' })).corpo.cliente.id;
  assert.deepEqual(await codigos('Posto 3'), [[posto], []], 'número que faz parte do nome');
  const outra = (await A('POST', '/api/clientes', { nome: 'Maria da Silva Souza' })).corpo.cliente.id;
  const homonimas = await ferramenta(ctx.leitura, 'buscar', { texto: 'Maria da Silva Souza' });
  assert.deepEqual(homonimas.dados.clientes.map((c) => c.codigo).sort((a, b) => a - b), [ctx.clienteId, outra]);
  assert.match(homonimas.dados.avisos.join(' '), /Mais de um resultado/);
  await comoServidor('DELETE FROM clientes WHERE id = ANY($1)', [[posto, outra]]);
  assert.match((await ferramenta(ctx.leitura, 'buscar', { texto: 'ab' })).erro, /3/);
  assert.match((await ferramenta(ctx.leitura, 'buscar', {})).erro, /texto/);
  assert.match((await ferramenta(ctx.leitura, 'buscar', { texto: 'Inexistente' })).dados.avisos.join(' '), /acento/);
});

test('busca: só o nome é comparado, e curinga é texto', async () => {
  await comoServidor("UPDATE processos SET classe = 'Ação Trabalhista' WHERE id = $1", [ctx.processoId]);
  for (const texto of ['Trabalhista', 'TJPR', 'exemplo.test', 'maria@exemplo', '%%%', '___', 'M%a', 'Mar_a']) assert.deepEqual(await codigos(texto), [[], []], texto);
  await comoServidor('UPDATE processos SET classe = NULL WHERE id = $1', [ctx.processoId]);
});

test('busca: o número completo do processo acha só aquele processo', async () => {
  const limpo = CNJ.replace(/\D/g, '');
  for (const texto of [CNJ, limpo, ` ${CNJ} `, CNJ.replace(/[-.]/g, ' '), `processo ${CNJ}`, `Processo nº ${CNJ}`]) assert.deepEqual(await codigos(texto), [[], [ctx.processoId]], texto);
  assert.deepEqual(await codigos(CNJ_LIVRE), [[], []]);
});

test('busca: pedaço de número, documento e telefone são recusados, sempre com a mesma resposta', async () => {
  const recusa = (await ferramenta(ctx.leitura, 'buscar', { texto: '000' })).erro;
  for (const oque of [/nome/, /número completo do processo/, /código/, /painel/]) assert.match(recusa, oque);
  // inteiro, pedaço, existente ou não: a mesma resposta, para não servir de pista
  const limpo = CNJ.replace(/\D/g, '');
  for (const texto of ['529', '529982', '52998224725', '529.982.247-25', '529 982 247 25', '11.222.333/0001-81', '5541987654321', '554198', '(41) 98765-4321', 'tel 98765-4321', 'Maria 98765-4321', 'CPF 529',
    'cliente 12', 'processo 45', 'processo 0001567', '0001567-66.2024', limpo.slice(0, 19), `${limpo}1`, CNJ.replace('-66.', '-67.'), `Maria ${CNJ}`, '８.16.0014', '529\u200b982']) {
    assert.equal((await ferramenta(ctx.leitura, 'buscar', { texto })).erro, recusa, texto);
  }
});

test('busca: documento escrito dentro do nome não é descoberto aos pedaços', async () => {
  const mei = (await A('POST', '/api/clientes', { nome: 'Otto Prado 52998224725' })).corpo.cliente.id;
  assert.deepEqual(await codigos('Otto Prado'), [[mei], []]);
  for (const texto of ['Otto Prado 5', 'Otto Prado 529', 'Prado 52']) assert.deepEqual(await codigos(texto), [[], []], texto);
  // vale para o cliente e para os processos dele, e para qualquer contato
  await comoServidor('INSERT INTO processo_clientes (conta_id, processo_id, cliente_id) VALUES ($1, $2, $3)', [ctx.contaA, ctx.processoId, mei]);
  let antes;
  for (const contato of ['otto@exemplo.test', 'zeca@outro.test', '(41) 9_8765_4321', '(11) 9 1111 2222']) {
    await comoServidor('UPDATE clientes SET nome = $2 WHERE id = $1', [mei, `Otto Prado ${contato}`]);
    const r = (await ferramenta(ctx.leitura, 'buscar', { texto: 'Otto Prado' })).dados;
    assert.deepEqual([r.clientes[0].cliente, r.processos.map((p) => p.codigo)], [`O. P. (cliente ${mei})`, [ctx.processoId]]);
    assert.deepEqual(r, antes ??= r, 'mudar só o contato não muda a resposta');
    for (const texto of ['Otto Prado o', 'otto@', 'zeca@', 'Prado (4', 'Prado 41', 'Prado 11', '.test']) assert.deepEqual(await codigos(texto), [[], []], `${texto} em ${contato}`);
  }
  // nem pela ordem: entre homônimos vale o código, não o que vem depois do nome
  const outro = (await A('POST', '/api/clientes', { nome: 'Otto Prado 00000000' })).corpo.cliente.id;
  assert.deepEqual((await codigos('Otto Prado'))[0], [mei, outro]);
  await comoServidor('DELETE FROM processo_clientes WHERE cliente_id = $1', [mei]);
  await comoServidor('DELETE FROM clientes WHERE id = ANY($1)', [[mei, outro]]);
});

test('busca: nome com número curto, apóstrofo, hífen e acento solto', async () => {
  const casos = [['Loja 12345', ['Loja 12345', 'loja 123']], ['Armazém 1234-567', ['Armazém 1234', 'Armazém 1234–567', 'Armaze\u0301m']],
    ['Joana D’Arc', ["Joana D'Arc", 'd’arc']], ["Pingo D'Água", ['Pingo D’Água']], ['Auto‑Peças Sul', ['auto-peças']], ['Padaria  Dupla', ['Padaria Dupla']]];
  for (const [nome, termos] of casos) {
    const id = (await A('POST', '/api/clientes', { nome })).corpo.cliente.id;
    for (const texto of termos) assert.deepEqual(await codigos(texto), [[id], []], `${texto} em ${nome}`);
    await comoServidor('DELETE FROM clientes WHERE id = $1', [id]);
  }
  assert.deepEqual(await codigos('x\u200b\u200b\u200b'), [[], []], 'invisível não vira busca por tudo');
  assert.match((await ferramenta(ctx.leitura, 'buscar', { texto: 'Loja 1234-5678' })).erro, /número completo do processo/);
});

test('busca: sem cliente no resultado, a máscara nem é montada', async () => {
  const { CONSULTAS } = await import('../src/mcp-consultas.js');
  const amb = { rota: async () => ({ grupos: [{ tipo: 'processos', itens: [{ id: 45 }] }] }), mascara: () => assert.fail('montou a máscara') };
  assert.deepEqual((await CONSULTAS.find((f) => f.nome === 'buscar').executar({ texto: CNJ }, amb)).processos, [{ codigo: 45, processo: 'processo 45' }]);
});

test('busca: cargo, processo escondido e outro escritório', async () => {
  const est = (await novoAcesso(EST)).token, rec = (await novoAcesso(REC)).token;
  await B('PUT', '/api/mcp/config', { ligado: true });
  const tokenB = (await novoAcesso(B)).token;
  // quem não pode ver o processo recebe o mesmo que num processo que não existe
  for (const token of [est, rec, ctx.leituraSec, tokenB]) {
    const escondido = await ferramenta(token, 'buscar', { texto: CNJ }), inexistente = await ferramenta(token, 'buscar', { texto: CNJ_LIVRE });
    assert.deepEqual(escondido.dados, inexistente.dados);
    assert.deepEqual([escondido.dados.clientes, escondido.dados.processos], [[], []]);
    assert.deepEqual((await ferramenta(token, 'buscar', { texto: 'Maria' })).dados.processos, []);
  }
  assert.deepEqual((await codigos('Maria', tokenB))[0], []);
  assert.deepEqual((await codigos('Maria', rec))[0], [ctx.clienteId], 'a recepção vê clientes');
});

test('busca: o painel continua achando por pedaço de número, documento e classe', async () => {
  const tipos = async (q) => Object.fromEntries((await A('GET', `/api/busca?q=${encodeURIComponent(q)}`)).corpo.grupos.map((g) => [g.tipo, g.itens.map((i) => i.id)]));
  assert.deepEqual((await tipos('0001567')).processos, [ctx.processoId]);
  assert.deepEqual((await tipos('529982')).clientes, [ctx.clienteId]);
  assert.deepEqual((await tipos('maria@exemplo')).clientes, [ctx.clienteId]);
  assert.ok((await tipos('Maria')).prazos.length);
});

test('busca: homônimos de iniciais são avisados', async () => {
  const outro = (await A('POST', '/api/clientes', { nome: 'Marcos Santos Silva' })).corpo.cliente.id;
  const r = (await ferramenta(ctx.leitura, 'buscar', { texto: 'Marcos' })).dados;
  assert.equal(r.clientes.length, 1);
  assert.match(r.avisos.join(' '), new RegExp(`cliente ${ctx.clienteId}\\b`));
  await comoServidor('DELETE FROM clientes WHERE id = $1', [outro]);
});

test('radar: só cinco tipos, com o motivo da urgência', async () => {
  await A('POST', '/api/leads', { nome: 'Outro Contato', telefone: '41911112222', mensagem: 'oi' });
  await comoServidor("UPDATE leads SET ultima_entrada_em = now() - interval '3 days'");
  const intimacao = await inserir('intimacoes', { conta_id: ctx.contaA, djen_id: 991, processo_id: ctx.processoId, numero_limpo: CNJ.replace(/\D/g, ''), sigla_tribunal: 'TJPR',
    tipo_comunicacao: 'Intimação', tipo_documento: 'Sentença', data_disponibilizacao: dia(-1), data_publicacao: dia(0) });
  const r = (await ferramenta(ctx.leitura, 'ver_radar', { de_quem: 'todos' })).dados;
  await comoServidor('DELETE FROM intimacoes WHERE id = $1', [intimacao]);
  assert.equal(r.itens.find((i) => i.tipo === 'intimacao').titulo, 'Intimação: Sentença', 'sem a sigla do tribunal');
  assert.ok(r.itens.length >= 3, JSON.stringify(r));
  for (const i of r.itens) assert.ok(['prazo', 'intimacao', 'movimentacao', 'tarefa', 'compromisso'].includes(i.tipo), i.tipo);
  const prazo = r.itens.find((i) => i.tipo === 'prazo');
  assert.equal(prazo.data, dia(2));
  assert.match(prazo.motivo, /vence em 2 dias/);
});

test('cálculo de prazo: devolve vencimento, dias pulados e avisos', async () => {
  const r = (await ferramenta(ctx.leitura, 'calcular_prazo', { inicio: '2026-09-01', dias: 5, tribunal: 'TJPR' })).dados;
  assert.equal(r.vencimento, '2026-09-09 (quarta-feira)');
  assert.equal(r.nao_contados[0].data, '2026-09-07');
  assert.match(r.observacao, /estimado/);
  assert.equal(r.tribunal, 'TJPR');
  // pelo código do processo, o tribunal não vai: com o código ao lado, ele ajudaria a achar o processo público
  const p = (await ferramenta(ctx.leitura, 'calcular_prazo', { inicio: '2027-12-01', dias: 15, processo: ctx.processoId })).dados;
  assert.equal(p.tribunal, undefined);
  assert.match(p.avisos.join(' '), /do tribunal do processo/);
  assert.match((await ferramenta(ctx.leitura, 'calcular_prazo', { inicio: '2026-09-01' })).erro, /dias/);
});

test('acesso: cada um vê o que já via no painel', async () => {
  const est = (await novoAcesso(EST)).token, rec = (await novoAcesso(REC)).token;
  const doEst = await ferramenta(est, 'ver_prazos', { de_quem: 'todos' });
  assert.equal(doEst.dados.total, 0, 'prazo de processo escondido do estagiário');
  semPlantados(doEst, 'estagiário');
  assert.match((await ferramenta(est, 'calcular_prazo', { inicio: '2026-12-15', dias: 5 })).erro, /cargo/i);
  assert.ok((await ferramenta(ctx.leituraSec, 'ver_prazos')).erro, 'secretária não vê prazos');
  assert.match((await ferramenta(rec, 'ver_prazos')).erro, /cargo/i);
  assert.equal((await ferramenta(rec, 'ver_agenda')).dados.total, 3);
  // cargo sem agenda
  const cargo = (await A('POST', '/api/cargos', { nome: 'Sem agenda', papel_base: 'advogado', permissoes: { modulos: { processos: ['ver'] } } })).corpo.cargo.id;
  assert.equal((await A('POST', '/api/cargos/atribuir', { usuario_id: ctx.adv, cargo_id: cargo })).status, 200);
  const adv = (await novoAcesso(ADV)).token;
  assert.match((await ferramenta(adv, 'ver_agenda')).erro, /Agenda/);
  await A('POST', '/api/cargos/atribuir', { usuario_id: ctx.adv, cargo_id: null });
  // outro escritório
  assert.equal((await B('PUT', '/api/mcp/config', { ligado: true })).status, 200);
  ctx.leituraB = (await novoAcesso(B)).token;
  for (const [n, q] of [['ver_agenda', 'escritorio'], ['ver_tarefas', 'todas'], ['ver_prazos', 'todos'], ['ver_radar', 'todos']]) {
    assert.equal((await ferramenta(ctx.leituraB, n, { de_quem: q })).dados.total, 0, n);
  }
  assert.deepEqual((await ferramenta(ctx.leituraB, 'buscar', { texto: 'Maria' })).dados.clientes, []);
});

const LEITURA = ['ver_agenda', 'ver_tarefas', 'ver_prazos', 'ver_radar', 'buscar', 'calcular_prazo'];
test('leitura: lista, dicas e textos que a IA lê', async () => {
  const { tools } = (await mcp(ctx.leitura, 'tools/list')).corpo.result;
  assert.deepEqual(tools.map((t) => t.name), LEITURA);
  for (const t of tools) {
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.ok(t.title && t.description.length <= 1000, t.name);
    assert.equal(t.inputSchema.additionalProperties, false);
    for (const [k, p] of Object.entries(t.inputSchema.properties)) assert.ok(p.description?.length > 10 && p.description.length <= 1000, `${t.name}.${k}`);
  }
  const { instructions } = (await mcp(ctx.leitura, 'server/discover')).corpo.result;
  assert.ok(instructions.length > 200 && instructions.length <= 2000);
});

test('registro do servidor: ferramenta, resultado, tempo e cliente, sem argumento nem token', async () => {
  const linhasLog = [], original = console.log;
  console.log = (...a) => linhasLog.push(a.join(' '));
  try {
    await mcp(ctx.leitura, 'tools/call', { name: 'buscar', arguments: { texto: 'Maria' } }, { 'User-Agent': 'claude-code/2.1 (x)\tfalso ok' });
    await ferramenta(ctx.leitura, 'buscar', { texto: 'ab' });
  } finally { console.log = original; }
  const meus = linhasLog.filter((l) => l.startsWith('[mcp]'));
  assert.match(meus[0], /^\[mcp\] buscar ok \d+ms \d+b usuario=\d+ cliente=claude-code_2\.1[\w.-]* v=\d/);
  assert.match(meus[1], /^\[mcp\] buscar erro=argumento /);
  for (const l of meus) for (const d of ['Maria', 'ritopat', ctx.leitura]) assert.ok(!l.includes(d), l);
});

// ---------- ferramentas que alteram ----------
const contar = async (tabela) => (await comoServidor(`SELECT count(*)::int AS n FROM ${tabela} WHERE conta_id = $1`, [ctx.contaA])).rows[0].n;
const noBancoComp = async (id) => (await comoServidor('SELECT * FROM compromissos WHERE id = $1', [id])).rows[0];
const acessoEscrita = async (s = A) => (await novoAcesso(s, { escopo: 'mcp_escrita' })).token;
/** Prévia e gravação com o código: devolve a resposta da gravação. */
async function gravar(token, nome, args) {
  const p = await ferramenta(token, nome, args);
  assert.equal(p.dados?.gravado, false, p.bruto);
  const g = await ferramenta(token, nome, { ...args, codigo_previa: p.dados.codigo_previa });
  assert.equal(g.dados?.gravado, true, g.bruto);
  return g;
}
const avisosDe = (r) => (r.dados.avisos || []).join(' ');

test('criar: a prévia não grava; com o código grava uma vez, audita e marca no fuso', async () => {
  ctx.escrita = await acessoEscrita();
  ctx.escrita2 = await acessoEscrita();
  await A('PATCH', `/api/clientes/${ctx.clienteId}`, { whatsapp_autorizado: true });
  const antes = await contar('compromissos'), fila = await contar('wa_fila');
  // audiência: lembrete a 48 h, então amanhã está sempre dentro do prazo, a qualquer hora do dia
  const args = { cliente: ctx.clienteId, data: dia(1), hora: '17:00', tipo: 'audiencia', titulo: 'Assinar procuração' };
  const p = await ferramenta(ctx.escrita, 'criar_compromisso', args);
  assert.equal(p.dados.gravado, false, p.bruto);
  assert.equal(p.dados.previa.cliente, `M. S. S. (cliente ${ctx.clienteId})`);
  assert.equal(p.dados.previa.responsavel, 'Ana Dona');
  assert.match(avisosDe(p), /WhatsApp.*agora/);
  assert.match(p.dados.previa.quando, /(segunda|terça|quarta|quinta|sexta|sábado|domingo)/, 'dia da semana deixa o erro de data visível');
  assert.match(p.dados.proximo_passo, /codigo_previa/);
  assert.equal(await contar('compromissos'), antes);
  assert.equal(await contar('wa_fila'), fila, 'prévia não põe nada na fila');
  const { codigo_previa } = p.dados;
  for (const ruim of [{ ...args, codigo_previa: 'inventado' }, { ...args, hora: '18:00', codigo_previa }, { ...args, confirmado: true }]) {
    const r = await ferramenta(ctx.escrita, 'criar_compromisso', ruim);
    assert.ok(r.erro || r.dados.gravado === false, r.bruto);
  }
  assert.equal((await ferramenta(ctx.escrita2, 'criar_compromisso', { ...args, codigo_previa })).dados.gravado, false, 'código vale só para o acesso que viu a prévia');
  assert.equal(await contar('compromissos'), antes, 'nada gravado sem o código da própria prévia');

  const g = await ferramenta(ctx.escrita, 'criar_compromisso', { titulo: args.titulo, hora: args.hora, codigo_previa, data: args.data, cliente: String(args.cliente), tipo: args.tipo });
  assert.equal(g.dados?.gravado, true, g.bruto);
  assert.equal(await contar('compromissos'), antes + 1);
  const novo = await noBancoComp(g.dados.compromisso);
  assert.equal(novo.inicio.toISOString(), emSP(1, '17:00'));
  assert.equal(novo.responsavel_id, ctx.dona);
  // só a fila deste compromisso: depois das 15h, o lembrete do compromisso do cenário (amanhã, 15h) também entra
  assert.equal((await comoServidor('SELECT count(*)::int AS n FROM wa_fila WHERE compromisso_id = $1', [novo.id])).rows[0].n, 1);
  const a = (await A('GET', '/api/auditoria')).corpo.registros.find((x) => x.acao === 'mcp.criar_compromisso');
  assert.equal(a.entidade_id, String(g.dados.compromisso));
  assert.deepEqual(Object.keys(a.depois), ['token_id']);
  const repetida = await ferramenta(ctx.escrita, 'criar_compromisso', { ...args, codigo_previa });
  assert.equal(repetida.dados.gravado, false, 'repetir a chamada não duplica');
  assert.match(avisosDe(repetida), /[Jj]á existe/);
  assert.equal(await contar('compromissos'), antes + 1);
});

test('criar: duas gravações juntas com o mesmo código gravam uma vez', async () => {
  const args = { cliente: ctx.clienteId, data: dia(12), hora: '08:00' };
  const { codigo_previa } = (await ferramenta(ctx.escrita, 'criar_compromisso', args)).dados;
  const antes = await contar('compromissos');
  const rs = await Promise.all([1, 2].map(() => ferramenta(ctx.escrita, 'criar_compromisso', { ...args, codigo_previa })));
  assert.deepEqual(rs.map((r) => r.dados.gravado).sort(), [false, true]);
  assert.equal(await contar('compromissos'), antes + 1);
});

test('criar: o aviso de WhatsApp diz o que vai acontecer', async () => {
  const longe = await ferramenta(ctx.escrita, 'criar_compromisso', { cliente: ctx.clienteId, data: dia(10), hora: '15:00' });
  assert.match(avisosDe(longe), /lembrete.*mais perto da data/);
  assert.doesNotMatch(avisosDe(longe), /agora/);
  const semAutorizacao = (await A('POST', '/api/clientes', { nome: 'Otávio Ramos', telefone: '(41) 98888-7777' })).corpo.cliente.id;
  const r = await ferramenta(ctx.escrita, 'criar_compromisso', { cliente: semAutorizacao, data: dia(1), hora: '15:00', tipo: 'audiencia' });
  assert.match(avisosDe(r), /não vai mandar lembrete/);
  assert.doesNotMatch(avisosDe(r), /agora/);
});

test('criar: recusa data passada, cliente e processo que não existem', async () => {
  const antes = await contar('compromissos');
  const base1 = { cliente: ctx.clienteId, data: dia(1), hora: '15:00' };
  for (const [troca, msg] of [[{ data: dia(-1) }, /já passou/], [{ cliente: 999999 }, /Cliente não encontrado/], [{ processo: 999999 }, /Processo não encontrado/], [{ hora: '25:00' }, /hora/], [{ hora: '9h' }, /hora/]]) {
    const r = await ferramenta(ctx.escrita, 'criar_compromisso', { ...base1, ...troca });
    assert.match(r.erro || '', msg, r.bruto);
  }
  assert.equal(await contar('compromissos'), antes);
});

test('prévia: homônimos de iniciais mandam conferir na ficha', async () => {
  const outro = (await A('POST', '/api/clientes', { nome: 'Marcos Santos Silva' })).corpo.cliente.id;
  const r = await ferramenta(ctx.escrita, 'criar_compromisso', { cliente: ctx.clienteId, data: dia(6), hora: '15:00' });
  assert.match(avisosDe(r), new RegExp(`cliente ${outro}\\b.*ficha`));
  await comoServidor('DELETE FROM clientes WHERE id = $1', [outro]);
});

test('alterar: mostra antes e depois, e grava só o que mudou', async () => {
  const id = await compromisso({ inicio: emSP(9, '15:00'), titulo: 'Conversa', observacoes: 'SEGREDO' });
  assert.match((await ferramenta(ctx.escrita, 'alterar_compromisso', { compromisso: id, data: dia(9) })).erro, /data e hora/);
  assert.match((await ferramenta(ctx.escrita, 'alterar_compromisso', { compromisso: id })).erro, /[Nn]ada/);
  assert.match((await ferramenta(ctx.escrita, 'alterar_compromisso', { compromisso: id, data: dia(9), hora: '15:00' })).erro, /[Nn]ada/);
  assert.match((await ferramenta(ctx.escrita, 'alterar_compromisso', { compromisso: id, observacoes: 'x' })).erro, /observacoes/);
  const args = { compromisso: id, data: dia(9), hora: '16:00' };
  const p = await ferramenta(ctx.escrita, 'alterar_compromisso', args);
  assert.equal(p.dados.previa.antes.hora, '15:00');
  assert.equal(p.dados.previa.depois.hora, '16:00');
  assert.equal((await noBancoComp(id)).inicio.toISOString(), emSP(9, '15:00'));
  await gravar(ctx.escrita, 'alterar_compromisso', args);
  assert.equal((await noBancoComp(id)).inicio.toISOString(), emSP(9, '16:00'));
  const t = await ferramenta(ctx.escrita, 'alterar_compromisso', { compromisso: id, titulo: 'Conversa inicial' });
  assert.doesNotMatch(avisosDe(t), /lembrete/);
  await gravar(ctx.escrita, 'alterar_compromisso', { compromisso: id, titulo: 'Conversa inicial' });
  const fim = await noBancoComp(id);
  assert.equal(fim.titulo, 'Conversa inicial');
  assert.equal(fim.observacoes, 'SEGREDO');
});

test('alterar: se a agenda mudou depois da prévia, o código antigo não grava', async () => {
  const id = await compromisso({ inicio: emSP(9, '09:00') });
  const args = { compromisso: id, data: dia(9), hora: '11:00' };
  const { codigo_previa } = (await ferramenta(ctx.escrita, 'alterar_compromisso', args)).dados;
  assert.equal((await A('PATCH', `/api/compromissos/${id}`, { inicio: emSP(9, '10:00') })).status, 200);
  const r = await ferramenta(ctx.escrita, 'alterar_compromisso', { ...args, codigo_previa });
  assert.equal(r.dados.gravado, false);
  assert.equal(r.dados.previa.antes.hora, '10:00');
  assert.notEqual(r.dados.codigo_previa, codigo_previa);
  assert.match(avisosDe(r), /nada foi gravado/i);
  assert.equal((await noBancoComp(id)).inicio.toISOString(), emSP(9, '10:00'));
});

test('alterar: avisa que desfaz a confirmação e que o cancelado volta', async () => {
  const conf = await compromisso({ inicio: emSP(9, '12:00'), situacao: 'confirmado' });
  assert.match(avisosDe(await ferramenta(ctx.escrita, 'alterar_compromisso', { compromisso: conf, data: dia(9), hora: '13:00' })), /confirmação.*desfeita/);
  const canc = await compromisso({ inicio: emSP(9, '14:00'), situacao: 'cancelado' });
  assert.match(avisosDe(await ferramenta(ctx.escrita, 'alterar_compromisso', { compromisso: canc, data: dia(9), hora: '15:30' })), /volta para a agenda/);
  assert.match((await ferramenta(ctx.escrita, 'confirmar_compromisso', { compromisso: canc })).erro, /cancelado/);
  assert.match((await ferramenta(ctx.escrita, 'cancelar_compromisso', { compromisso: canc })).erro, /já está cancelado/);
});

test('confirmar e cancelar', async () => {
  const id = (await gravar(ctx.escrita, 'criar_compromisso', { cliente: ctx.clienteId, data: dia(1), hora: '07:00', tipo: 'audiencia' })).dados.compromisso;
  const c = await ferramenta(ctx.escrita, 'confirmar_compromisso', { compromisso: id });
  assert.equal(c.dados.gravado, true);
  assert.equal((await noBancoComp(id)).situacao, 'confirmado');
  const p = await ferramenta(ctx.escrita, 'cancelar_compromisso', { compromisso: id });
  assert.equal(p.dados.gravado, false);
  assert.match(avisosDe(p), /não é avisado/);
  assert.equal((await noBancoComp(id)).situacao, 'confirmado');
  await gravar(ctx.escrita, 'cancelar_compromisso', { compromisso: id });
  assert.equal((await noBancoComp(id)).situacao, 'cancelado');
  assert.equal((await comoServidor("SELECT count(*)::int AS n FROM wa_fila WHERE compromisso_id = $1 AND situacao = 'pendente'", [id])).rows[0].n, 0);
});

test('contato sem cadastro: só pelo painel', async () => {
  for (const [nome, extra] of [['alterar_compromisso', { titulo: 'x y z' }], ['confirmar_compromisso', {}], ['cancelar_compromisso', {}]]) {
    const r = await ferramenta(ctx.escrita, nome, { compromisso: ctx.compLead, ...extra });
    assert.match(r.erro || '', /no painel do Rito/, nome);
    semPlantados(r, nome);
  }
});

test('código da máscara não é gravado no Rito', async () => {
  const antes = [await contar('compromissos'), await contar('tarefas')];
  const id = ctx.compDona, base1 = { cliente: ctx.clienteId, data: dia(6), hora: '15:00' };
  for (const [nome, args] of [['criar_compromisso', { ...base1, titulo: 'Reunião com cliente 12' }], ['criar_compromisso', { ...base1, titulo: 'Reunião com M. S. S.' }],
    ['criar_compromisso', { ...base1, local: '[TELEFONE_1]' }], ['criar_compromisso', { ...base1, local: 'Sala do [DADO]' }], ['criar_tarefa', { titulo: 'Ver autos [PROCESSO]' }], ['criar_compromisso', { ...base1, observacoes: 'ver processo 3' }], ['alterar_compromisso', { compromisso: id, titulo: 'Falar com M.S.S.' }],
    ['criar_tarefa', { titulo: 'Ligar para cliente 12' }], ['criar_tarefa', { titulo: 'Ligar para M. S. S.', cliente: ctx.clienteId }]]) {
    assert.match((await ferramenta(ctx.escrita, nome, args)).erro || '', /código|iniciais/, JSON.stringify(args));
  }
  assert.deepEqual([await contar('compromissos'), await contar('tarefas')], antes);
});

test('tarefas: criar para a própria pessoa, não repetir e concluir', async () => {
  const args = { titulo: 'Separar recibos', vencimento: dia(3), cliente: ctx.clienteId };
  const g = await ferramenta(ctx.escrita, 'criar_tarefa', args);
  assert.equal(g.dados?.gravado, true, g.bruto);
  const banco = async () => (await comoServidor('SELECT * FROM tarefas WHERE id = $1', [g.dados.tarefa])).rows[0];
  assert.equal((await banco()).responsavel_id, ctx.dona);
  const de_novo = await ferramenta(ctx.escrita, 'criar_tarefa', args);
  assert.equal(de_novo.dados.gravado, false);
  assert.equal(de_novo.dados.tarefa, g.dados.tarefa);
  const c = await ferramenta(ctx.escrita, 'concluir_tarefa', { tarefa: g.dados.tarefa });
  assert.equal(c.dados.gravado, true);
  assert.equal((await banco()).situacao, 'concluida');
  assert.match((await ferramenta(ctx.escrita, 'concluir_tarefa', { tarefa: g.dados.tarefa })).erro, /já está concluída/);
  assert.match((await ferramenta(ctx.escrita, 'concluir_tarefa', { tarefa: 999999 })).erro, /não encontrada/);
  const acoes = (await A('GET', '/api/auditoria')).corpo.registros.map((x) => x.acao);
  assert.ok(acoes.includes('mcp.criar_tarefa') && acoes.includes('mcp.concluir_tarefa'));
  // secretária não mexe na tarefa de outra pessoa
  const alheia = await inserir('tarefas', { conta_id: ctx.contaA, titulo: 'Da dona', responsavel_id: ctx.dona });
  assert.match((await ferramenta(await acessoEscrita(SEC), 'concluir_tarefa', { tarefa: alheia })).erro, /outra pessoa/);
});

test('acesso de leitura não altera; o de escrita lista as 12', async () => {
  const antes = [await contar('compromissos'), await contar('tarefas'), await contar('auditoria')];
  const escritas = { criar_compromisso: false, alterar_compromisso: true, confirmar_compromisso: false, cancelar_compromisso: true, criar_tarefa: false, concluir_tarefa: false };
  for (const nome of Object.keys(escritas)) assert.equal((await ferramenta(ctx.leitura, nome, {})).codigo, -32602, nome);
  assert.deepEqual([await contar('compromissos'), await contar('tarefas'), await contar('auditoria')], antes);
  const { tools } = (await mcp(ctx.escrita, 'tools/list')).corpo.result;
  assert.deepEqual(tools.map((t) => t.name), [...LEITURA, ...Object.keys(escritas)]);
  for (const t of tools.slice(6)) {
    assert.equal(t.annotations.readOnlyHint, false);
    assert.equal(t.annotations.destructiveHint, escritas[t.name], t.name);
    assert.ok(t.description.length <= 1000);
    for (const [k, p] of Object.entries(t.inputSchema.properties)) assert.ok(p.description?.length > 5, `${t.name}.${k}`);
  }
});

test('alterações: prévia, gravação e erro também saem mascarados', async () => {
  const t = await acessoEscrita();
  const args = { cliente: ctx.clienteId, processo: ctx.processoId, data: dia(6), hora: '15:00', titulo: `Maria Souza, autos ${CNJ}`, local: 'maria@exemplo.test', observacoes: 'CPF 529.982.247-25' };
  const p = await ferramenta(t, 'criar_compromisso', args);
  semPlantados(p, 'prévia');
  const g = await ferramenta(t, 'criar_compromisso', { ...args, codigo_previa: p.dados.codigo_previa });
  semPlantados(g, 'gravação');
  assert.equal((await noBancoComp(g.dados.compromisso)).titulo, args.titulo, 'no Rito fica o que a pessoa pediu');
  for (const [nome, a] of [['alterar_compromisso', { compromisso: ctx.compDona, data: dia(6), hora: '10:00' }], ['confirmar_compromisso', { compromisso: ctx.compDona }], ['cancelar_compromisso', { compromisso: ctx.compDona }],
    ['criar_tarefa', { titulo: 'Ligar para Maria Souza', cliente: ctx.clienteId, processo: ctx.processoId }]]) {
    const r = await ferramenta(t, nome, a);
    assert.equal(r.erro, null, r.bruto);
    semPlantados(r, nome);
    if (nome === 'criar_tarefa') semPlantados(await ferramenta(t, 'concluir_tarefa', { tarefa: r.dados.tarefa }), 'concluir_tarefa');
  }
});

test('gravações: 30 por hora em cada acesso; prévia não conta', async () => {
  const t = await acessoEscrita();
  for (let i = 0; i < 5; i++) await ferramenta(t, 'criar_compromisso', { cliente: ctx.clienteId, data: dia(6), hora: '11:00' });
  for (let i = 1; i <= 30; i++) assert.equal((await ferramenta(t, 'criar_tarefa', { titulo: `Tarefa em série ${i}` })).dados?.gravado, true, String(i));
  const antes = await contar('tarefas');
  assert.match((await ferramenta(t, 'criar_tarefa', { titulo: 'Tarefa em série 31' })).erro, /por hora/);
  assert.equal(await contar('tarefas'), antes);
});

test('instruções: cada acesso recebe as suas', async () => {
  const ler = async (t) => (await mcp(t, 'server/discover')).corpo.result.instructions;
  const leitura = await ler(ctx.leitura), escrita = await ler(ctx.escrita);
  assert.match(leitura, /só consulta/);
  assert.match(leitura, /Configurações/, 'diz onde criar o acesso que altera');
  assert.doesNotMatch(leitura, /codigo_previa/);
  assert.match(escrita, /codigo_previa/);
  assert.doesNotMatch(escrita, /só consulta/);
  assert.match(leitura, /Quem pergunta é Ana Dona/, 'sem isso, a IA manda a pessoa falar com ela mesma');
  assert.ok(escrita.length <= 2000 && leitura.length <= 2000);
});

// ---------- skill que ensina a IA ----------
const PASTA_SKILL = path.join(AQUI, '..', 'skill', 'rito');
const lerSkill = () => fs.readFileSync(path.join(PASTA_SKILL, 'SKILL.md'), 'utf8');

test('skill: formato que o Claude aceita', () => {
  const t = lerSkill();
  const cabeca = Object.fromEntries(t.match(/^---\n([\s\S]+?)\n---\n/)[1].split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
  assert.deepEqual(Object.keys(cabeca), ['name', 'description']);
  assert.equal(cabeca.name, 'rito');
  assert.equal(cabeca.name, path.basename(PASTA_SKILL));
  assert.ok(cabeca.description.length > 50 && cabeca.description.length <= 200, String(cabeca.description.length));
  assert.doesNotMatch(cabeca.description, /[<>]|: /, 'o cabeçalho é YAML: sem dois-pontos seguido de espaço nem sinais de tag');
  assert.ok(t.split('\n').length <= 120);
  assert.doesNotMatch(t, /https?:|ritopat_/, 'nada de endereço nem token');
});

test('skill: só cita ferramenta que existe, e cita todas', async () => {
  const { FERRAMENTAS } = await import('../src/mcp-ferramentas.js');
  const nomes = FERRAMENTAS.map((f) => f.nome);
  const conhecidos = new Set([...nomes, ...FERRAMENTAS.flatMap((f) => Object.keys(f.entrada.properties)), 'proximo_passo', 'sem_responsavel', 'nao_contados', 'abrir_no_rito']);
  const citados = [...lerSkill().matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]);
  for (const c of citados) assert.ok(conhecidos.has(c), `${c} não existe`);
  for (const n of nomes.filter((x) => x.includes('_'))) assert.ok(citados.includes(n), `faltou ${n}`);
  assert.match(lerSkill(), /`buscar`/);
});

test('skill: baixa com login, num ZIP com a pasta dentro', async () => {
  assert.equal((await fetch(`${base}/api/mcp/skill`)).status, 401);
  const res = await fetch(`${base}/api/mcp/skill`, { headers: { Cookie: A.cookie() } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/zip');
  assert.match(res.headers.get('content-disposition'), /rito-skill\.zip/);
  const { lerZip } = await import('../src/pecas-doc.js');
  assert.deepEqual(lerZip(Buffer.from(await res.arrayBuffer())), { 'rito/SKILL.md': lerSkill() });
});

// ---------- listas cheias ----------
// no fim do arquivo: estes testes limpam a agenda que os outros usam
// n linhas do mesmo tipo de uma vez; `vencimento` é SQL e pode usar g (1 a n)
const semear = (tabela, n, { titulo, vencimento, responsavel = ctx.dona }) => comoServidor(`INSERT INTO ${tabela} (conta_id, ${tabela === 'prazos' ? 'descricao' : 'titulo'}, vencimento, responsavel_id)
  SELECT $1, $3, ${vencimento}, $4 FROM generate_series(1, ${n}) g WHERE $2::date IS NOT NULL`, [ctx.contaA, hojeSP(), titulo, responsavel]);
const LISTAS = [['ver_prazos', 'prazos', 'prazo', 'todos'], ['ver_tarefas', 'tarefas', 'tarefa', 'todas']];
/** Chama a lista até o fim, como a IA faria: a próxima começa em pular + mostrando. */
async function percorrer(nome, args = {}) {
  const itens = [], paginas = [];
  for (let pular = 0; paginas.length < 60;) {
    const r = await ferramenta(ctx.leitura, nome, { ...args, pular });
    assert.equal(r.erro, null, r.bruto);
    assert.ok(r.bruto.length < 50000, `${nome}: ${r.bruto.length} caracteres`);
    paginas.push(r.dados);
    itens.push(...r.dados.itens);
    pular += r.dados.mostrando;
    const aviso = (r.dados.avisos || []).join(' ').match(/pular: (\d+)/);
    if (!aviso) break;
    assert.equal(Number(aviso[1]), pular, 'o aviso diz o próximo pular');
  }
  return { itens, paginas };
}

test('listas: hoje, última semana, próximos, vencidos antigos e sem data', async () => {
  await limparAgenda();
  for (const [nome, tabela] of LISTAS) {
    for (const n of [-30, 9, -8, 0, -7, 2, -1]) await semear(tabela, 1, { titulo: `D${n}`, vencimento: `$2::date + (${n})` });
    if (tabela === 'tarefas') await semear(tabela, 1, { titulo: 'sem data', vencimento: 'NULL::date' });
    await semear(tabela, 1, { titulo: 'D0 depois', vencimento: '$2::date' });
    const r = (await ferramenta(ctx.leitura, nome)).dados;
    assert.deepEqual(r.itens.map((i) => i.titulo), ['D0', 'D0 depois', 'D-1', 'D-7', 'D2', 'D9', 'D-8', 'D-30', ...(tabela === 'tarefas' ? ['sem data'] : [])], nome);
    assert.equal(r.avisos, undefined, `${nome}: veio tudo`);
  }
});

test('listas: muitos vencidos não escondem o de hoje', async () => {
  for (const [nome, tabela] of LISTAS) {
    for (const [n, quando] of [[60, '$2::date - 20 - g'], [500, '$2::date - 1']]) {
      await limparAgenda();
      await semear(tabela, n, { titulo: 'Vencido', vencimento: quando });
      await semear(tabela, 1, { titulo: 'DE HOJE', vencimento: '$2::date' });
      for (const args of [{}, { ate: dia(0) }]) {
        const r = (await ferramenta(ctx.leitura, nome, args)).dados;
        assert.equal(r.itens[0].titulo, 'DE HOJE', `${nome}: ${n} vencidos`);
      }
    }
    const cheio = (await ferramenta(ctx.leitura, nome)).dados;
    assert.equal(cheio.total, '500 ou mais');
    assert.match(cheio.avisos.join(' '), /vencid[oa]s e sem_responsavel contam só os 500 itens lidos/);
  }
  const { itens, paginas } = await percorrer('ver_tarefas');
  assert.equal(itens.length, 501);
  assert.ok(paginas.length > 1);
  assert.equal(paginas.at(-1).total, 501, 'na última parte o total já é conhecido');
});

test('listas: o que é de outra pessoa sai antes do corte do banco', async () => {
  await limparAgenda();
  for (const [nome, tabela, , todos] of LISTAS) {
    await semear(tabela, 500, { titulo: 'De outra pessoa', vencimento: '$2::date', responsavel: ctx.adv });
    await semear(tabela, 1, { titulo: 'MEU', vencimento: '$2::date + 5' });
    await semear(tabela, 1, { titulo: 'SEM DONO', vencimento: '$2::date + 6', responsavel: null });
    const r = (await ferramenta(ctx.leitura, nome)).dados;
    assert.deepEqual(r.itens.map((i) => i.titulo), ['MEU', 'SEM DONO'], nome);
    assert.deepEqual([r.total, r.sem_responsavel], [2, 1], nome);
    assert.equal((await ferramenta(ctx.leitura, nome, { de_quem: todos })).dados.total, '500 ou mais');
  }
});

test('tarefas: o ate corta no banco e conta as sem data', async () => {
  await limparAgenda();
  await semear('tarefas', 500, { titulo: 'Longe', vencimento: '$2::date + 1' });
  await semear('tarefas', 2, { titulo: 'Sem data', vencimento: 'NULL::date' });
  await semear('tarefas', 1, { titulo: 'Antiga', vencimento: '$2::date - 90' });
  const r = (await ferramenta(ctx.leitura, 'ver_tarefas', { ate: dia(0) })).dados;
  assert.deepEqual(r.itens.map((i) => i.titulo), ['Antiga']);
  assert.match(r.avisos.join(' '), /2 tarefas sem vencimento ficaram de fora/);
});

test('listas: com pular, nada se repete nem se perde', async () => {
  await limparAgenda();
  for (const [nome, tabela, chave] of LISTAS) {
    await semear(tabela, 80, { titulo: 'Curto', vencimento: '$2::date + g % 3' });
    const curtos = (await ferramenta(ctx.leitura, nome)).dados;
    assert.deepEqual([curtos.mostrando, curtos.total, curtos.itens.length], [80, 80, 80], `${nome}: mais de 50 itens curtos saem todos`);
    await semear(tabela, 1150, { titulo: 'Item "longo" '.repeat(12), vencimento: '$2::date + g % 40 - 20' });
    const { itens, paginas } = await percorrer(nome);
    assert.equal(itens.length, 1230, nome);
    assert.equal(new Set(itens.map((i) => i[chave])).size, 1230, `${nome}: sem repetição`);
    assert.equal(paginas.at(-1).total, 1230);
    assert.match(paginas[1].avisos.join(' '), /contam só/, 'contagem parcial é avisada');
    const fim = (await ferramenta(ctx.leitura, nome, { pular: 5000 })).dados;
    assert.deepEqual([fim.mostrando, fim.total], [0, undefined]);
    assert.match(fim.avisos.join(' '), /não há mais/i);
    for (const pular of [-1, 1.5, 'dois']) assert.match((await ferramenta(ctx.leitura, nome, { pular })).erro, /pular: use um número inteiro/);
  }
  await limparAgenda();
});

test('painel: prazos e tarefas respondem na ordem e com os filtros de sempre', async () => {
  await limparAgenda();
  for (const tabela of ['prazos', 'tarefas']) {
    for (const n of [-30, 9, 0, -2]) await semear(tabela, 1, { titulo: `D${n}`, vencimento: `$2::date + (${n})` });
    await semear(tabela, 1, { titulo: 'sem dono', vencimento: '$2::date + 10', responsavel: null });
    await semear(tabela, 1, { titulo: 'de outro', vencimento: '$2::date + 11', responsavel: ctx.adv });
  }
  await semear('tarefas', 1, { titulo: 'sem data', vencimento: 'NULL::date' });
  const prazos = async (q) => (await A('GET', `/api/prazos${q}`)).corpo.prazos.map((z) => z.descricao);
  assert.deepEqual(await prazos(''), ['D-2', 'D0', 'D9', 'sem dono', 'de outro', 'D-30']);
  assert.deepEqual(await prazos('?responsavel=eu'), ['D-2', 'D0', 'D9', 'D-30'], 'eu não inclui o sem responsável');
  const tarefas = async (q) => { const r = (await A('GET', `/api/tarefas${q}`)).corpo; assert.deepEqual(Object.keys(r), ['tarefas']); return r.tarefas.map((t) => t.titulo); };
  assert.deepEqual(await tarefas(''), ['D-30', 'D-2', 'D0', 'D9', 'sem dono', 'de outro', 'sem data']);
  assert.deepEqual(await tarefas('?responsavel=eu'), ['D-30', 'D-2', 'D0', 'D9', 'sem dono', 'sem data']);
  await limparAgenda();
});

test('radar: o que vence hoje vem primeiro na mesma urgência, só para a IA', async () => {
  await limparAgenda();
  await semear('prazos', 120, { titulo: 'Vencido', vencimento: '$2::date - 1' });
  await semear('prazos', 1, { titulo: 'PRAZO DE HOJE', vencimento: '$2::date' });
  await semear('tarefas', 120, { titulo: 'Atrasada', vencimento: '$2::date - 2' });
  await semear('tarefas', 1, { titulo: 'TAREFA DE HOJE', vencimento: '$2::date' });
  const r = (await ferramenta(ctx.leitura, 'ver_radar')).dados;
  const criticos = r.itens.filter((i) => i.urgencia === 'critica');
  assert.equal(criticos[0].titulo, 'PRAZO DE HOJE');
  assert.match(r.avisos.join(' '), /tipo prazo chegou a 100 itens/);
  const ordem = ['critica', 'alta', 'media', 'baixa'], niveis = r.itens.map((i) => ordem.indexOf(i.urgencia));
  assert.deepEqual(niveis, [...niveis].sort(), 'a urgência continua mandando');
  // o painel segue como era: 100 por tipo, do mais atrasado ao mais recente
  const painel = (await A('GET', '/api/radar?tipos=prazo')).corpo.itens;
  assert.equal(painel.length, 100);
  assert.ok(painel.every((i) => i.titulo === 'Vencido'));
  await comoServidor("DELETE FROM prazos WHERE id IN (SELECT id FROM prazos WHERE descricao = 'Vencido' LIMIT 100)");
  assert.equal((await A('GET', '/api/radar?tipos=prazo')).corpo.itens.at(-1).titulo, 'PRAZO DE HOJE');
  await limparAgenda();
});

test('radar: com muito vencendo hoje, o mais urgente continua na lista', async () => {
  await limparAgenda();
  const niveis = async (tipo) => (await ferramenta(ctx.leitura, 'ver_radar', { dias: 30 })).dados.itens.filter((i) => i.tipo === tipo).map((i) => i.urgencia);
  const conta = (l, n) => l.filter((x) => x === n).length;
  await semear('tarefas', 101, { titulo: 'x', vencimento: '$2::date' });
  await semear('tarefas', 600, { titulo: 'x', vencimento: '$2::date - 5' });
  const criticas = await niveis('tarefa');
  assert.ok(criticas.length > 50 && criticas.every((n) => n === 'critica'), criticas.join());
  // o limite de atraso é o do escritório: com 10 dias, 5 de atraso são "alta" e perdem para os 12
  const { limites } = (await A('GET', '/api/ajustes')).corpo;
  assert.equal((await A('PUT', '/api/ajustes', { limites: { tarefa_dias_critica: 10 } })).status, 200);
  await semear('tarefas', 3, { titulo: 'x', vencimento: '$2::date - 12' });
  const comDez = await niveis('tarefa');
  assert.deepEqual([conta(comDez, 'critica'), conta(comDez, 'media')], [3, 0]);
  assert.equal((await A('PUT', '/api/ajustes', { limites: { tarefa_dias_critica: limites.tarefa_dias_critica } })).status, 200);
  // prazos: o vencido antigo é crítico e não pode perder para os que ainda vão vencer
  await limparAgenda();
  await semear('prazos', 120, { titulo: 'x', vencimento: '$2::date + 10' });
  await semear('prazos', 2, { titulo: 'x', vencimento: '$2::date - 30' });
  await semear('prazos', 1, { titulo: 'x', vencimento: '$2::date' });
  const prazos = (await ferramenta(ctx.leitura, 'ver_radar', { dias: 30 })).dados.itens.filter((i) => i.tipo === 'prazo');
  assert.deepEqual(prazos.slice(0, 4).map((i) => i.data), [dia(0), dia(-30), dia(-30), dia(10)]);
  // entre os vencidos, a última semana antes dos esquecidos
  await semear('prazos', 150, { titulo: 'x', vencimento: '$2::date - 60' });
  await semear('prazos', 1, { titulo: 'DE ONTEM', vencimento: '$2::date - 1' });
  const painel = async (q) => (await A('GET', `/api/radar?tipos=prazo&dias=30${q}`)).corpo.itens.map((i) => i.titulo);
  assert.ok((await painel('&ordem=hoje')).includes('DE ONTEM'));
  await limparAgenda();
});

test('avisos: no teto exato, pode haver mais; não afirma que ficou de fora', async () => {
  await limparAgenda();
  await semear('tarefas', 500, { titulo: 'x', vencimento: 'NULL::date' });
  const r = (await ferramenta(ctx.leitura, 'ver_tarefas')).dados;
  assert.equal(r.mostrando, 500);
  assert.match(r.avisos.join(' '), /[Pp]ode haver mais.*pular: 500/);
  assert.doesNotMatch(r.avisos.join(' '), /de fora/);
  await comoServidor(`INSERT INTO compromissos (conta_id, tipo, cliente_id, responsavel_id, inicio) SELECT $1, 'atendimento', $2, $3, $4::timestamptz + make_interval(mins => g) FROM generate_series(1, 300) g`,
    [ctx.contaA, ctx.clienteId, ctx.dona, emSP(20, '08:00')]);
  const agenda = (await ferramenta(ctx.leitura, 'ver_agenda', { de: dia(20), ate: dia(20) })).dados.avisos.join(' ');
  assert.match(agenda, /chegou a 300 compromissos/);
  assert.doesNotMatch(agenda, /mais de/);
  await limparAgenda();
});
