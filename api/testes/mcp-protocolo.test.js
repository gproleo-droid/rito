// Protocolo MCP (src/mcp-protocolo.js): versão 2026-07-28 (sem initialize, cabeçalhos conferidos com o corpo) e as
// anteriores (com initialize). Não conhece o Rito: as ferramentas aqui são de mentira.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { responderMcp, FerramentaInexistente } from '../src/mcp-protocolo.js';

const NOVA = '2026-07-28';
const CHAVE_VERSAO = 'io.modelcontextprotocol/protocolVersion';
const FERRAMENTA = { name: 'somar', title: 'Somar', description: 'Soma.', inputSchema: { type: 'object' } };
const padrao = {
  servidor: { nome: 'rito', versao: '1.0.0', instrucoes: 'Use com cuidado.' },
  listar: () => [FERRAMENTA],
  chamar: async (nome, args) => {
    if (nome !== 'somar') throw new FerramentaInexistente(nome);
    return args.falhar ? { erro: 'Cliente não encontrado.' } : { dados: { a: 1 } };
  },
};
const nova = (method, params = {}, { cabecalhos = {}, versao = NOVA, ...extra } = {}) => responderMcp({ ...padrao,
  cabecalhos: { 'mcp-protocol-version': versao, 'mcp-method': method, ...(params.name ? { 'mcp-name': params.name } : {}), ...cabecalhos },
  msg: { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: { [CHAVE_VERSAO]: versao } }, ...extra } });
const antiga = (method, params, { cabecalhos = {}, ...extra } = {}) => responderMcp({ ...padrao, cabecalhos,
  msg: { jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}), ...extra } });

test('versão nova: lista ferramentas', async () => {
  const r = await nova('tools/list');
  assert.equal(r.status, 200);
  const { result } = r.corpo;
  assert.deepEqual(result.tools, [FERRAMENTA]);
  assert.equal(result.resultType, 'complete');
  assert.equal(result.cacheScope, 'private');
  assert.equal(result.ttlMs, 0);
  assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].name, 'rito');
});

test('versão nova: descoberta', async () => {
  const { result } = (await nova('server/discover')).corpo;
  assert.deepEqual(result.supportedVersions, [NOVA, '2025-11-25', '2025-06-18']);
  assert.equal(result.instructions, 'Use com cuidado.');
  assert.deepEqual(result.capabilities, { tools: {} });
});

test('versão nova: cabeçalho divergente ou ausente é recusado', async () => {
  for (const [metodo, params, cabecalhos] of [
    ['tools/call', { name: 'somar', arguments: {} }, { 'mcp-name': 'outra' }],
    ['tools/call', { name: 'somar', arguments: {} }, { 'mcp-name': undefined }],
    ['tools/list', {}, { 'mcp-method': undefined }],
    ['tools/list', {}, { 'mcp-method': 'tools/call' }],
    ['tools/list', {}, { 'mcp-protocol-version': '2025-11-25' }],
    ['tools/list', {}, { 'mcp-protocol-version': undefined }],
  ]) {
    const r = await nova(metodo, params, { cabecalhos });
    assert.equal(r.status, 400, JSON.stringify(cabecalhos));
    assert.equal(r.corpo.error.code, -32020);
  }
  // cabeçalho novo, corpo sem a versão
  const r = await antiga('tools/list', undefined, { cabecalhos: { 'mcp-protocol-version': NOVA, 'mcp-method': 'tools/list' } });
  assert.equal(r.corpo.error.code, -32020);
});

test('versão desconhecida', async () => {
  const r = await nova('tools/list', {}, { versao: '1900-01-01' });
  assert.equal(r.status, 400);
  assert.equal(r.corpo.error.code, -32022);
  assert.equal(r.corpo.error.data.requested, '1900-01-01');
  assert.ok(r.corpo.error.data.supported.includes(NOVA));
  const soCabecalho = await antiga('tools/list', undefined, { cabecalhos: { 'mcp-protocol-version': '1900-01-01' } });
  assert.equal(soCabecalho.status, 400);
  assert.equal(soCabecalho.corpo.error.code, -32022);
});

test('versões antigas: initialize negocia e tools/list dispensa cabeçalho', async () => {
  const ini = async (protocolVersion) => (await antiga('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 'x', version: '1' } })).corpo.result;
  assert.equal((await ini('2025-06-18')).protocolVersion, '2025-06-18');
  const r = await ini('2024-01-01');
  assert.equal(r.protocolVersion, '2025-11-25');
  assert.deepEqual(r.serverInfo, { name: 'rito', version: '1.0.0' });
  assert.equal(r.instructions, 'Use com cuidado.');
  const lista = await antiga('tools/list');
  assert.equal(lista.status, 200);
  assert.ok(!('resultType' in lista.corpo.result));
  assert.equal((await antiga('tools/list', undefined, { cabecalhos: { 'mcp-protocol-version': '2025-06-18' } })).status, 200);
  assert.deepEqual((await antiga('ping')).corpo.result, {});
});

test('notificação não tem resposta', async () => {
  for (const r of [await antiga('notifications/initialized', undefined, { id: undefined }), await nova('notifications/cancelled', {}, { id: undefined })]) {
    assert.equal(r.status, 202);
    assert.equal(r.corpo, undefined);
  }
});

test('método desconhecido e mensagem torta', async () => {
  const n = await nova('resources/list'), v = await antiga('resources/list');
  assert.deepEqual([n.status, n.corpo.error.code, v.status, v.corpo.error.code], [404, -32601, 200, -32601]);
  for (const msg of [{ id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 1, method: 'ping', params: 'x' }, { jsonrpc: '2.0', id: 1 }, { jsonrpc: '2.0', id: { a: 1 }, method: 'ping' }]) {
    const r = await responderMcp({ ...padrao, cabecalhos: {}, msg });
    assert.equal(r.status, 400, JSON.stringify(msg));
    assert.equal(r.corpo.error.code, -32600);
  }
});

test('ferramenta: resultado, erro dela e inexistente', async () => {
  const ok = (await nova('tools/call', { name: 'somar', arguments: {} })).corpo.result;
  assert.ok(!('structuredContent' in ok), 'a resposta vai uma vez só: repetir dobraria o tamanho para a IA');
  assert.equal(ok.content[0].text, '{"a":1}');
  assert.equal(ok.isError, false);
  const erro = await nova('tools/call', { name: 'somar', arguments: { falhar: true } });
  assert.equal(erro.status, 200);
  assert.equal(erro.corpo.result.isError, true);
  assert.equal(erro.corpo.result.content[0].text, 'Cliente não encontrado.');
  assert.equal((await antiga('tools/call', { name: 'apagar_tudo', arguments: {} })).corpo.error.code, -32602);
  assert.equal((await antiga('tools/call', { name: 'somar', arguments: [] })).corpo.error.code, -32602);
  assert.equal((await antiga('tools/call', { name: 'somar' })).corpo.result.isError, false, 'arguments é opcional');
});
