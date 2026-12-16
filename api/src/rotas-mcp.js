// MCP do Rito: switch do escritório e acessos de cada pessoa (/api/mcp/config e /api/mcp/tokens), só com login.
// O switch nasce desligado, só o dono muda e vale para a chamada seguinte (lido do banco, sem cache). Qualquer cargo
// cria o próprio acesso: ele age com o cargo e os processos da pessoa.
//
// POST /api/mcp (tratarMcp) é a porta da IA: só aceita token do MCP, com o switch ligado, e executa as ferramentas.
import { enviar, falha, lerJson, opcao } from './http.js';
import { comConta, linha, linhas, query } from './db.js';
import { criarTokenPessoal, excedeu, usuarioDaRequisicao } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { responderMcp } from './mcp-protocolo.js';
import { zipDaSkill } from './mcp-skill.js';
import { instrucoesPara, executarFerramenta, listarFerramentas } from './mcp-ferramentas.js';

const ESCOPOS = ['mcp_leitura', 'mcp_escrita'];

/** O MCP está ligado neste escritório? Dentro de comConta. */
export const mcpLigado = async () => (await linha('SELECT ligado FROM mcp_config'))?.ligado === true;

export const urlPublica = () => String(process.env.RITO_URL_PUBLICA || '').trim().replace(/\/+$/, '');

async function lerConfig(u) {
  const c = await linha('SELECT ligado, alterado_em FROM mcp_config');
  return { ligado: c?.ligado === true, alterado_em: c?.alterado_em ?? null, pode_mudar: u.papel === 'dono',
    endereco: urlPublica() ? `${urlPublica()}/api/mcp` : null };
}

export async function rotasMcp(req, caminho, corpo, u) {
  if (!caminho.startsWith('/api/mcp/')) return null;
  if (u.via_token) falha(403, 'Configure o MCP com login, não com token.');
  const m = req.method;

  if (caminho === '/api/mcp/config' && m === 'GET') return [200, await lerConfig(u)];
  if (caminho === '/api/mcp/config' && m === 'PUT') {
    if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório liga ou desliga o MCP.');
    if (typeof corpo.ligado !== 'boolean') falha(400, 'ligado: true ou false.');
    await query(`INSERT INTO mcp_config (ligado, alterado_por) VALUES ($1, $2)
      ON CONFLICT (conta_id) DO UPDATE SET ligado = EXCLUDED.ligado, alterado_por = EXCLUDED.alterado_por, alterado_em = now()`, [corpo.ligado, u.id]);
    await registrarAuditoria({ usuario: u, acao: corpo.ligado ? 'mcp.ligar' : 'mcp.desligar', entidade: 'mcp', req });
    return [200, await lerConfig(u)];
  }

  if (caminho === '/api/mcp/skill' && m === 'GET') return [200, { __binario: zipDaSkill(), contentType: 'application/zip', filename: 'rito-skill.zip' }];

  if (caminho === '/api/mcp/tokens' && m === 'GET') {
    const lista = await linhas(`SELECT id, nome, fim, escopo, expira_em, ultimo_uso, criado_em FROM tokens_api
      WHERE usuario_id = $1 AND escopo = ANY($2) AND revogado_em IS NULL ORDER BY id DESC`, [u.id, ESCOPOS]);
    return [200, { tokens: lista.map(({ fim, ...t }) => ({ ...t, token: `ritopat_${t.id}_••••${fim}` })) }];
  }
  if (caminho === '/api/mcp/tokens' && m === 'POST') {
    if (!(await mcpLigado())) falha(409, 'O MCP está desligado neste escritório.');
    const novo = await criarTokenPessoal(u, { nome: corpo.nome, dias: corpo.dias, nomePadrao: 'Acesso da IA',
      escopo: opcao(corpo.escopo, ESCOPOS, { campo: 'escopo', padrao: 'mcp_leitura' }) });
    await registrarAuditoria({ usuario: u, acao: 'mcp.token_criar', entidade: 'mcp_token', entidadeId: novo.dados.id, depois: { escopo: novo.dados.escopo }, req });
    return [201, { ...novo, aviso: 'Copie agora: o acesso não aparece de novo.' }];
  }
  const r = caminho.match(/^\/api\/mcp\/tokens\/(\d{1,9})$/);
  if (r && m === 'DELETE') {
    const n = (await query('UPDATE tokens_api SET revogado_em = now() WHERE id = $1 AND usuario_id = $2 AND escopo = ANY($3) AND revogado_em IS NULL',
      [Number(r[1]), u.id, ESCOPOS])).rowCount;
    if (!n) falha(404, 'Acesso não encontrado.');
    await registrarAuditoria({ usuario: u, acao: 'mcp.token_revogar', entidade: 'mcp_token', entidadeId: r[1], req });
    return [200, { ok: true }];
  }
  return null;
}

// ---------- a porta da IA: POST /api/mcp ----------
const SERVIDOR = { nome: 'rito', versao: '1.0.0' };
const limitePorMinuto = () => Number(process.env.MCP_LIMITE_MIN) || 60;

// Navegador manda Origin: só de endereço conhecido. Nunca comparar com o Host, que o ataque de DNS rebinding falsifica.
// Claude, Claude Code e afins chamam do servidor ou do terminal, sem Origin.
function origemPermitida(origem, origens) {
  if (origem === undefined) return true;
  let url;
  try { url = new URL(origem); } catch { return false; }
  if (origens.has(origem) || ['localhost', '127.0.0.1'].includes(url.hostname)) return true;
  try { return url.origin === new URL(urlPublica()).origin; } catch { return false; }
}

// uma linha por chamada, para entender queda e lentidão. Nunca o token, os argumentos nem a resposta.
const soSeguro = (v) => String(v || '-').replace(/[^\w.-]/g, '_').slice(0, 40);
async function chamarComRegistro(nome, args, { cliente, ...amb }) {
  const inicio = Date.now();
  let resultado = 'erro=inexistente', bytes = 0;
  try {
    const r = await executarFerramenta(nome, args, amb);
    resultado = r.erro ? `erro=${r.motivo}` : 'ok';
    bytes = Buffer.byteLength(r.erro || JSON.stringify(r.dados));
    return r;
  } finally {
    console.log(`[mcp] ${soSeguro(nome)} ${resultado} ${Date.now() - inicio}ms ${bytes}b usuario=${amb.u.id} cliente=${soSeguro(cliente)} v=${SERVIDOR.versao}`);
  }
}

/** Recebe a requisição inteira (não passa pelas rotas comuns). As funções do server.js vêm de fora para não haver import circular. */
export async function tratarMcp(req, res, { chamarRota, traduzirErro, origens }) {
  try {
    if (req.method !== 'POST') return enviar(res, 405, { erro: 'O MCP só atende POST.' }, { Allow: 'POST' });
    if (!origemPermitida(req.headers.origin, origens)) falha(403, 'Origem não permitida.');
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) falha(415, 'Envie os dados como JSON (Content-Type: application/json).');
    const u = await usuarioDaRequisicao(req);
    if (!u?.via_token) return enviar(res, 401, { erro: 'Acesso inválido ou vencido. Crie outro em Configurações, no Rito.' }, { 'WWW-Authenticate': 'Bearer' });
    if (!ESCOPOS.includes(u.escopo)) falha(403, 'Este token não é do MCP. Crie um acesso em Configurações, no Rito.');
    if (excedeu(`mcp:${u.token_id}`, limitePorMinuto(), 1)) falha(429, 'Muitas chamadas em sequência. Aguarde um minuto.');
    if (!(await comConta(u.conta_id, mcpLigado))) falha(403, 'O MCP está desligado neste escritório. Só o responsável liga, em Configurações, no Rito.');
    const msg = await lerJson(req);
    const cliente = msg.params?._meta?.['io.modelcontextprotocol/clientInfo']?.name || req.headers['user-agent'];
    const r = await responderMcp({ cabecalhos: req.headers, msg, servidor: { ...SERVIDOR, instrucoes: instrucoesPara(u) }, listar: () => listarFerramentas(u),
      chamar: (nome, args) => chamarComRegistro(nome, args, { u, req, chamarRota, traduzirErro, endereco: urlPublica(), cliente }) });
    return enviar(res, r.status, r.corpo);
  } catch (e) {
    const [status, corpo] = traduzirErro(e);
    if (status >= 500) console.error('[mcp] erro interno:', e);
    return enviar(res, status, corpo, status === 413 ? { Connection: 'close' } : {});
  }
}
