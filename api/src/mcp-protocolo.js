// MCP (Model Context Protocol) por HTTP, só o necessário para oferecer ferramentas: JSON-RPC, versões e cabeçalhos.
// Não conhece o Rito nem o banco. Duas eras:
//   - 2026-07-28: sem initialize nem sessão; cada pedido leva a versão em _meta e os cabeçalhos MCP-Protocol-Version,
//     Mcp-Method e Mcp-Name, que precisam bater com o corpo (quem está no caminho decide pelo cabeçalho; nós, pelo corpo);
//   - 2025-11-25 e 2025-06-18: com initialize, sem os cabeçalhos novos.
const NOVA = '2026-07-28';
const ANTIGAS = ['2025-11-25', '2025-06-18'];
const VERSOES = [NOVA, ...ANTIGAS];
const META = 'io.modelcontextprotocol/';

const COD = { invalido: -32600, metodo: -32601, parametros: -32602, cabecalho: -32020, versao: -32022 };

/** `chamar` lança isto quando a ferramenta não existe (ou o acesso não a permite). */
export class FerramentaInexistente extends Error {}

const ehObjeto = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function mensagemValida(m) {
  return ehObjeto(m) && m.jsonrpc === '2.0' && typeof m.method === 'string'
    && (m.id === undefined || typeof m.id === 'string' || typeof m.id === 'number')
    && (m.params === undefined || ehObjeto(m.params));
}

/**
 * Responde uma mensagem. `cabecalhos`: com nomes em minúsculas. `listar()` → ferramentas; `chamar(nome, args)` →
 * { dados } ou { erro }. Devolve { status, corpo }; corpo indefinido = resposta vazia.
 */
export async function responderMcp({ cabecalhos, msg, servidor, listar, chamar }) {
  const id = ehObjeto(msg) && ['string', 'number'].includes(typeof msg.id) ? msg.id : null;
  const erro = (status, code, message, data) => ({ status, corpo: { jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } } });
  if (!mensagemValida(msg)) return erro(400, COD.invalido, 'Mensagem JSON-RPC inválida.');

  const { method, params = {} } = msg;
  const noCorpo = params._meta?.[`${META}protocolVersion`];
  const noCabecalho = cabecalhos['mcp-protocol-version'];
  const versao = noCorpo ?? noCabecalho;
  const eraNova = method !== 'initialize' && (noCorpo !== undefined || noCabecalho === NOVA);

  if (eraNova) {
    const diferente = noCorpo !== noCabecalho ? 'MCP-Protocol-Version'
      : cabecalhos['mcp-method'] !== method ? 'Mcp-Method'
        : method === 'tools/call' && cabecalhos['mcp-name'] !== params.name ? 'Mcp-Name' : null;
    if (diferente) return erro(400, COD.cabecalho, `Cabeçalho ${diferente} ausente ou diferente do corpo.`);
  }
  if (method !== 'initialize' && versao !== undefined && !VERSOES.includes(versao)) {
    return erro(400, COD.versao, 'Versão do protocolo não suportada.', { supported: VERSOES, requested: String(versao).slice(0, 40) });
  }
  if (msg.id === undefined) return { status: 202, corpo: undefined };

  const serverInfo = { name: servidor.nome, version: servidor.versao };
  const resultado = (r, { cache = false } = {}) => ({ status: 200, corpo: { jsonrpc: '2.0', id, result: eraNova
    ? { resultType: 'complete', ...r, ...(cache ? { ttlMs: 0, cacheScope: 'private' } : {}), _meta: { [`${META}serverInfo`]: serverInfo } }
    : r } });

  switch (method) {
    case 'initialize':
      return resultado({ protocolVersion: ANTIGAS.includes(params.protocolVersion) ? params.protocolVersion : ANTIGAS[0],
        capabilities: { tools: {} }, serverInfo, instructions: servidor.instrucoes });
    case 'server/discover':
      return resultado({ supportedVersions: VERSOES, capabilities: { tools: {} }, instructions: servidor.instrucoes }, { cache: true });
    case 'ping':
      return resultado({});
    case 'tools/list':
      return resultado({ tools: await listar() }, { cache: true });
    case 'tools/call': {
      const { name, arguments: args = {} } = params;
      if (typeof name !== 'string' || !ehObjeto(args)) return erro(200, COD.parametros, 'Informe name e arguments.');
      try {
        const r = await chamar(name, args);
        if (r.erro) return resultado({ content: [{ type: 'text', text: r.erro }], isError: true });
        return resultado({ content: [{ type: 'text', text: JSON.stringify(r.dados) }], isError: false });
      } catch (e) {
        if (e instanceof FerramentaInexistente) return erro(200, COD.parametros, 'Ferramenta desconhecida ou fora do alcance deste acesso.');
        throw e;
      }
    }
    default:
      return erro(eraNova ? 404 : 200, COD.metodo, 'Método não suportado.');
  }
}
