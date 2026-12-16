// Rito: API do painel do escritório. Node.js 24+, sem framework, PostgreSQL com Row Level Security.
// Rotas em README.md. Configuração no .env (veja .env.example).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrirBanco, ajustarConexoesDoBancoLocal, banco as banco_, comConta, conferirPapelDaAplicacao, fecharBanco } from './src/db.js';
import { migrar } from './src/migrar.js';
import { enviar, lerJson, ErroHttp, cabecalhosSeguranca } from './src/http.js';
import { verificarLimiteEscritaPublico, verificarLimiteEscritaUsuario } from './src/seguranca-http.js';
import { rotasAuth, rotasConta, usuarioDaRequisicao, contextoProcessos } from './src/auth.js';
import { rotasProcessos } from './src/rotas-processos.js';
import { rotasEquipes } from './src/rotas-equipes.js';
import { rotasCargos, cargoDoUsuario, comCargo, exigirCargo, filtrarResposta } from './src/cargos.js';
import { rotasNumeros } from './src/wa-numeros.js';
import { rotasChat } from './src/chat-interno.js';
import { rotasCronograma } from './src/cronograma.js';
import { rotasNotificacoes } from './src/notificacoes.js';
import { rotasSite, rotaSitePublico } from './src/site.js';
import { rotasEscritorio, rotaContatoPublico } from './src/rotas-escritorio.js';
import { rotasRadar } from './src/radar.js';
import { rotasJurimetria } from './src/jurimetria.js';
import { rotasRelatorios } from './src/rotas-relatorios.js';
import { rotasAjustes } from './src/ajustes.js';
import { rotasMcp, tratarMcp } from './src/rotas-mcp.js';
import { iniciarMonitor, pararMonitor } from './src/monitor.js';
import { rotasIntimacoes } from './src/rotas-intimacoes.js';
import { iniciarRotinaDjen } from './src/intimacoes.js';
import { rotasWhatsapp } from './src/rotas-whatsapp.js';
import { iniciarWhatsapp } from './src/whatsapp.js';
import { receber } from './src/atendimento.js';
import { rotasSecretaria, iniciarSecretaria } from './src/secretaria.js';
import { rotasIntegracao, rotasIntegracoes } from './src/integracao.js';
import { rotasConsultas } from './src/rotas-consultas.js';
import { rotasWebhooks, iniciarWebhooks } from './src/webhooks.js';
import { rotasMni } from './src/rotas-mni.js';
import { rotasColetor, encerrarColetasInterrompidas } from './src/coletor.js';
import { rotasHonorarios } from './src/rotas-honorarios.js';
import { rotasDocumentos } from './src/rotas-documentos.js';
import { rotasAuditoria, registrarAuditoria } from './src/auditoria.js';
import { rotasLgpd } from './src/rotas-lgpd.js';
import { rotasConexoes } from './src/rotas-conexoes.js';
import { rotaWebhookWhatsapp } from './src/webhook-whatsapp.js';
import { rotaWebhookMeta, rotasMeta } from './src/meta.js';
import { rotasCerebro } from './src/cerebro.js';
import { rotasAutos } from './src/autos.js';
import { rotasAcervo } from './src/acervo.js';
import { rotasPeticoes } from './src/rotas-peticoes.js';
import { rotasTriagem } from './src/rotas-triagem.js';
import { rotasAtendimentoWhatsapp } from './src/rotas-atendimento-whatsapp.js';
import { rotasPecas, ARQUIVO } from './src/pecas.js';
import { rotasLegislacao } from './src/legislacao.js';
import { rotasCasos } from './src/rotas-casos.js';
import { rotasCobranca } from './src/rotas-cobranca.js';
import { rotasApontamentos } from './src/rotas-apontamentos.js';
import { rotasFaturas } from './src/rotas-faturas.js';
import { cacheLigado, chaveCache, geracaoConta, gravarCache, invalidarConta, lerCache, ttlDaRota } from './src/cache.js';
import { rotasDespesas } from './src/rotas-despesas.js';
import { rotasCatalogos } from './src/rotas-catalogos.js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const ORIGENS = new Set(String(process.env.CORS_ORIGENS || '').split(',').map((s) => s.trim()).filter(Boolean));

// Painel visual de teste (hud/index.html): só fora de produção, e dá para desligar com HUD=0. Mesmo ligado, só atende quem
// está na própria máquina (sem passar por proxy), para não ficar exposto se alguém subir sem NODE_ENV=production;
// HUD=1 libera para a rede (uso consciente, ex.: testar no celular).
const HUD_LIGADO = process.env.NODE_ENV !== 'production' && process.env.HUD !== '0';
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const hudPermitido = (req) => HUD_LIGADO && (process.env.HUD === '1' ||
  (LOOPBACK.has(req.socket.remoteAddress) && !req.headers['x-forwarded-for'] && !req.headers.forwarded && !req.headers['x-real-ip']));
function enviarHud(res, arquivo = 'index.html') {
  res.writeHead(200, {
    ...cabecalhosSeguranca(),
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  });
  fs.createReadStream(path.join(PASTA, 'hud', arquivo)).on('error', () => res.destroy()).pipe(res);
}

const ROTAS_LOGADO = [rotasCargos, rotasMcp, rotasNumeros, rotasChat, rotasCronograma, rotasNotificacoes, rotasSite, rotasCerebro, rotasAutos, rotasAcervo, rotasPeticoes, rotasMeta, rotasConta, rotasIntegracoes, rotasRadar, rotasJurimetria, rotasRelatorios, rotasIntimacoes, rotasSecretaria, rotasConexoes, rotasTriagem, rotasAtendimentoWhatsapp, rotasWhatsapp, rotasConsultas, rotasWebhooks, rotasMni, rotasColetor, rotasHonorarios, rotasDocumentos, rotasAuditoria, rotasLgpd, rotasCasos, rotasCobranca, rotasApontamentos, rotasDespesas, rotasCatalogos, rotasFaturas, rotasPecas, rotasLegislacao, rotasEquipes, rotasProcessos, rotasEscritorio, rotasAjustes];

const LIMITE_UPLOAD_JSON = 8 * 1024 * 1024;
// petição com anexos: até 15 MB de PDF (≈ 20 MB em base64), ver src/rotas-peticoes.js
const PETICAO_NOVA = /^\/api\/processos\/\d+\/peticoes$/;
const PETICAO_EDITAR = /^\/api\/peticoes\/\d+$/;
const MIDIA_WA = /^\/api\/whatsapp\/conversas\/\d+\/midia$/;
const COLETOR_AGENTE = /^\/api\/coletor\/agente\//;

async function enviarArquivo(req, res, status, { __arquivo, contentType, filename, inline }) {
  let tam;
  try { tam = (await fs.promises.stat(__arquivo)).size; } catch { return enviar(res, 410, { erro: 'O arquivo não está mais no servidor.' }); }
  const mostrar = inline && /^(image\/(jpeg|png|webp)|audio\/|video\/(mp4|3gpp))/.test(String(contentType));
  const cab = {
    ...cabecalhosSeguranca(),
    'Content-Type': contentType || 'application/octet-stream',
    'Content-Disposition': mostrar ? contentDispositionSeguro(filename).replace(/^attachment/, 'inline') : contentDispositionSeguro(filename),
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
  };
  let ini = 0, fim = tam - 1;
  const intervalo = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  if (intervalo && (intervalo[1] || intervalo[2])) {
    if (intervalo[1]) { ini = Number(intervalo[1]); if (intervalo[2]) fim = Math.min(Number(intervalo[2]), tam - 1); }
    else ini = Math.max(0, tam - Number(intervalo[2])); // "bytes=-500": os últimos 500
    if (ini > fim || ini >= tam) { res.writeHead(416, { 'Content-Range': `bytes */${tam}` }); return res.end(); }
    res.writeHead(206, { ...cab, 'Content-Range': `bytes ${ini}-${fim}/${tam}`, 'Content-Length': fim - ini + 1 });
  } else res.writeHead(status, { ...cab, 'Content-Length': tam });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(__arquivo, { start: ini, end: fim }).on('error', () => res.destroy()).pipe(res);
}

function contentDispositionSeguro(nome) {
  const limpo = String(nome || 'arquivo').replace(/[\r\n"]/g, '').trim() || 'arquivo';
  const ascii = limpo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '_') || 'arquivo';
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(limpo)}`;
}

function resumirParaAuditoria(caminho, metodo, dados) {
  if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(metodo)) return null;
  // Rotas que já gravam auditoria detalhada no próprio módulo
  if (caminho.startsWith('/api/honorarios') || caminho.startsWith('/api/documentos') || caminho.startsWith('/api/conexoes') || caminho.startsWith('/api/meta') || caminho.startsWith('/api/whatsapp/inbox') || caminho.startsWith('/api/whatsapp/setores') || caminho.startsWith('/api/casos') || caminho.startsWith('/api/categorias-profissionais') || caminho.startsWith('/api/tabelas-honorarios') || caminho.startsWith('/api/apontamentos') || caminho.startsWith('/api/faturas') || caminho.startsWith('/api/despesas') || caminho.startsWith('/api/tipos-atividade') || caminho.startsWith('/api/tipos-despesa') || caminho.endsWith('/faturamento') || caminho.startsWith('/api/faturamento/') || caminho.endsWith('/anonimizar')) return null;
  // Sem gravar dados pessoais (nome/CPF/e-mail) na auditoria imutável: apenas IDs e estados (LGPD).
  if (caminho === '/api/clientes' && metodo === 'POST') return { acao: 'cliente.criar', entidade: 'cliente', entidadeId: dados?.cliente?.id, depois: { cliente_id: dados?.cliente?.id, tipo_pessoa: dados?.cliente?.tipo_pessoa } };
  if (/^\/api\/clientes\/\d+$/.test(caminho) && metodo === 'PATCH') return { acao: 'cliente.editar', entidade: 'cliente', entidadeId: dados?.cliente?.id, depois: { cliente_id: dados?.cliente?.id, ativo: dados?.cliente?.ativo } };
  if (/^\/api\/leads\/\d+\/cliente$/.test(caminho) && metodo === 'POST') return { acao: 'lead.virar_cliente', entidade: 'cliente', entidadeId: dados?.cliente?.id, depois: { cliente_id: dados?.cliente?.id } };
  if (caminho === '/api/processos' && metodo === 'POST') return { acao: 'processo.criar', entidade: 'processo', entidadeId: dados?.processo?.id, depois: { processo_id: dados?.processo?.id, tribunal: dados?.processo?.tribunal } };
  if (/^\/api\/processos\/\d+$/.test(caminho) && metodo === 'PATCH') return { acao: 'processo.editar', entidade: 'processo', entidadeId: dados?.processo?.id, depois: { processo_id: dados?.processo?.id } };
  if (/^\/api\/processos\/\d+$/.test(caminho) && metodo === 'DELETE') return { acao: 'processo.arquivar', entidade: 'processo', entidadeId: caminho.split('/').pop(), depois: { arquivado: true } };
  if (/^\/api\/processos\/\d+\/compartilhar(\/\d+)?$/.test(caminho)) return { acao: metodo === 'DELETE' ? 'processo.descompartilhar' : 'processo.compartilhar', entidade: 'processo', entidadeId: caminho.split('/')[3] };
  if (caminho === '/api/prazos' && metodo === 'POST') return { acao: 'prazo.criar', entidade: 'prazo', entidadeId: dados?.prazo?.id, depois: { prazo_id: dados?.prazo?.id, vencimento: dados?.prazo?.vencimento } };
  if (/^\/api\/prazos\/\d+\/(cumprir|adiar|reabrir|perdido)$/.test(caminho) && metodo === 'POST') {
    const [, , , id, ac] = caminho.split('/');
    return { acao: `prazo.${ac}`, entidade: 'prazo', entidadeId: id, depois: { situacao: dados?.situacao || dados?.prazo?.situacao, vencimento: dados?.prazo?.vencimento } };
  }
  if (caminho === '/api/equipe' && metodo === 'POST') return { acao: 'equipe.criar', entidade: 'equipe', entidadeId: dados?.usuario?.id, depois: { usuario_id: dados?.usuario?.id, papel: dados?.usuario?.papel } };
  if (/^\/api\/equipe\/\d+$/.test(caminho) && metodo === 'PATCH') return { acao: 'equipe.alterar_permissao', entidade: 'equipe', entidadeId: dados?.usuario?.id, depois: { usuario_id: dados?.usuario?.id, papel: dados?.usuario?.papel, acesso_processos: dados?.usuario?.acesso_processos, ativo: dados?.usuario?.ativo } };
  if (/^\/api\/equipe\/\d+\/processos$/.test(caminho) && metodo === 'PUT') return { acao: 'equipe.alterar_processos', entidade: 'equipe', entidadeId: caminho.split('/')[3] };
  if (caminho === '/api/ajustes' && metodo === 'PUT') return { acao: 'ajustes.alterar', entidade: 'ajustes' };
  // petição: só ids, situação e protocolo (nunca o conteúdo)
  if (/^\/api\/processos\/\d+\/peticoes$/.test(caminho) && metodo === 'POST') return { acao: 'peticao.rascunho', entidade: 'peticao', entidadeId: dados?.peticao?.id, depois: { processo_id: dados?.peticao?.processo_id, arquivos: dados?.peticao?.arquivos?.length } };
  if (/^\/api\/peticoes\/\d+\/protocolar$/.test(caminho)) return { acao: 'peticao.protocolar', entidade: 'peticao', entidadeId: dados?.peticao?.id, depois: { processo_id: dados?.peticao?.processo_id, protocolo: dados?.peticao?.protocolo } };
  if (/^\/api\/peticoes\/\d+$/.test(caminho) && metodo === 'PATCH') return { acao: 'peticao.editar', entidade: 'peticao', entidadeId: dados?.peticao?.id, depois: { arquivos: dados?.peticao?.arquivos?.length, prazo_id: dados?.peticao?.prazo?.id ?? null } };
  if (/^\/api\/peticoes\/\d+$/.test(caminho) && metodo === 'DELETE') return { acao: 'peticao.apagar', entidade: 'peticao', entidadeId: caminho.split('/').pop() };
  return null;
}

function cors(req, res) {
  const origem = req.headers.origin;
  if (origem && ORIGENS.has(origem)) {
    res.setHeader('Access-Control-Allow-Origin', origem);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...cabecalhosSeguranca(),
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE',
        'Access-Control-Allow-Headers': 'Content-Type, X-Rito-Equipe, X-Setup-Token',
        'Access-Control-Max-Age': '600',
      });
      res.end();
      return true;
    }
  }
  return false;
}

// ---------- miolo: as regras que valem para qualquer entrada (HTTP comum e MCP) ----------
// cargo (src/cargos.js): confere módulo, ação e alcance ANTES das rotas e do cache; o cargo só restringe o papel
async function conferirCargo(u, req, caminho, corpo, ctxProcessos) {
  u.cargo = await cargoDoUsuario(u);
  if (comCargo(u)) await comConta(u.conta_id, () => exigirCargo(req, caminho, corpo, u), ctxProcessos);
}

// Passa pelas rotas com a conta aberta, audita, invalida o cache nas escritas e recorta a resposta pelo cargo. null = rota inexistente.
async function executarRotas(u, req, caminho, corpo, params, ctxProcessos) {
  const ehEscrita = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  let resposta;
  try {
    resposta = await comConta(u.conta_id, async () => {
      for (const rotas of ROTAS_LOGADO) {
        const r = await rotas(req, caminho, corpo, u, params);
        if (r) {
          if (r[0] >= 200 && r[0] < 300) {
            const ev = resumirParaAuditoria(caminho, req.method, r[1]);
            if (ev) await registrarAuditoria({ usuario: u, ...ev, req });
          }
          return r;
        }
      }
      return null;
    }, ctxProcessos); // a RLS esconde os processos (e da secretaria, o conteúdo jurídico) que a pessoa não pode ver
  } finally {
    // invalida mesmo se a escrita falhar no meio (comConta não abre transação global)
    if (ehEscrita) invalidarConta(u.conta_id);
  }
  // o que sai para quem tem cargo: só as conversas do alcance, só os grupos da busca que ele vê, sem R$ se não pode
  if (resposta && comCargo(u)) resposta = await comConta(u.conta_id, () => filtrarResposta(u, caminho, req.method, resposta), ctxProcessos);
  return resposta;
}

/**
 * Chama uma rota da API por dentro, com as mesmas regras do HTTP (cargo, RLS, auditoria), em nome de `u`. Usada pelo MCP.
 * Da requisição de origem só passam o endereço e o navegador: nem a credencial nem a equipe escolhida no painel.
 * Não usa o cache de leitura. Fora de comConta: ela mesma abre a conta.
 */
export async function chamarRota(u, { metodo, caminho, corpo = {}, params = new URLSearchParams(), req }) {
  const headers = {};
  for (const nome of ['x-forwarded-for', 'user-agent']) if (req.headers[nome] !== undefined) headers[nome] = req.headers[nome];
  const interna = { method: metodo, headers, socket: req.socket, usuarioId: u.id };
  const ctxProcessos = contextoProcessos(u);
  await conferirCargo(u, interna, caminho, corpo, ctxProcessos);
  return (await executarRotas(u, interna, caminho, corpo, params, ctxProcessos)) || [404, { erro: 'Rota não encontrada.' }];
}

const ERRO_INTERNO = 'Erro interno. Tente de novo.';
/** Erro lançado por uma rota → [status, corpo] da resposta, sem expor a mensagem do banco. */
export function traduzirErro(e) {
  if (e instanceof ErroHttp) return [e.status, { erro: e.message, ...e.extra }];
  if (e.code === '23503') return [400, { erro: 'Referência inválida (cliente, processo ou usuário não existe neste escritório).' }];
  if (e.status === 503 || e.status === 409) return [e.status, { erro: e.message }];
  if (e.code === '23505') return [409, { erro: 'Registro repetido.' }];
  // número fora do tamanho do banco (ex.: /api/clientes/99999999999999999999) ou texto onde o banco espera número:
  // é pedido torto, não erro do servidor; responde como "não existe" sem expor a mensagem do Postgres
  if (e.code === '22003') return [404, { erro: 'Não encontrado.' }];
  if (e.code === '22P02') return [400, { erro: 'Valor inválido.' }];
  if (e.message?.startsWith('Data de início inválida') || e.message?.startsWith('Quantidade de dias')) return [400, { erro: e.message }];
  return [e.status || 500, { erro: ERRO_INTERNO }];
}

export async function tratar(req, res) {
  let url, caminho;
  try {
    url = new URL(req.url, 'http://local');
    caminho = url.pathname.replace(/\/+$/, '') || '/';
  } catch {
    return enviar(res, 400, { erro: 'Endereço inválido.' }); // ex.: "GET //[" (sem isso, derrubava o processo)
  }
  // caractere nulo no endereço ou na busca (%00): o Postgres recusa o byte e virava 500 "Erro interno"
  if (/%00/.test(url.pathname) || [...url.searchParams].some(([k, v]) => k.includes('\0') || v.includes('\0'))) {
    return enviar(res, 400, { erro: 'Texto com caractere inválido.' });
  }
  // Registro das recusas nas telas sensíveis (login, credencial do PJe, coletor, MNI): rota, código, motivo e usuário.
  // Nunca o corpo (senha, CPF, certificado) nem o e-mail. Sem isso, "o advogado tentou e não foi" não deixava rastro.
  if (/^\/api\/(auth|mni|coletor|tokens|processos\/\d+\/mni)/.test(caminho)) {
    res.on('finish', () => {
      if (res.statusCode < 400 || caminho === '/api/coletor/agente/proxima') return;
      console.warn(`[recusa] ${req.method} ${caminho.replace(/ritopat_\w+/g, 'ritopat_…')} ${res.statusCode} usuario=${req.usuarioId ?? '-'} ${res.motivoRecusa || ''}`);
    });
  }
  try {
    if (cors(req, res)) return;
    if (req.method === 'GET' && (caminho === '/' || caminho === '/hud') && hudPermitido(req)) return enviarHud(res);
    if (req.method === 'GET' && caminho === '/whatsapp' && hudPermitido(req)) return enviarHud(res, 'whatsapp.html');
    if (req.method === 'GET' && caminho === '/editor' && hudPermitido(req)) return enviarHud(res, 'editor.html');
    if (!caminho.startsWith('/api/')) return enviar(res, 404, { erro: 'Rota não encontrada.' });
    // saúde de verdade: o balanceador tira do ar a instância que não alcança o banco (antes respondia ok sem banco)
    if (caminho === '/api/saude' && req.method === 'GET') {
      const banco = await Promise.race([
        banco_().query('SELECT 1').then(() => true, () => false),
        new Promise((ok) => setTimeout(ok, 2000, false)),
      ]);
      return enviar(res, banco ? 200 : 503, { ok: banco, servico: 'rito-api', banco: banco ? 'ok' : 'indisponível' });
    }
    // mensagens do WhatsApp vindas da Meta ou do gateway (sem login; token na URL e, na Meta, assinatura do corpo cru)
    if (await rotaWebhookWhatsapp(req, res, caminho, url)) return;
    // Lead Ads e Direct do Instagram vindos da Meta (sem login; token na URL e assinatura do corpo cru com o App Secret)
    if (await rotaWebhookMeta(req, res, caminho, url)) return;
    // site do escritório (a landing): textos e fotos, só leitura e públicos por natureza
    if (await rotaSitePublico(req, res, caminho)) return;
    // a IA da pessoa (Claude, Claude Code...): autenticação, limite e respostas próprios, em src/rotas-mcp.js
    if (caminho === '/api/mcp') return await tratarMcp(req, res, { chamarRota, traduzirErro, origens: ORIGENS });
    // proteção contra envio de formulário de outro site (CSRF): escrita só com JSON
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !String(req.headers['content-type'] || '').startsWith('application/json')) {
      return enviar(res, 415, { erro: 'Envie os dados como JSON (Content-Type: application/json).' });
    }
    // corpo grande (até 8 MB): upload de documento, peça com imagens e modelo importado (.docx). Só é lido depois de
    // autenticar o usuário (abaixo); as rotas públicas continuam com o limite comum. Limites de cada coisa em
    // src/pecas-doc.js e src/pecas-importar.js.
    const ehUploadDoc = (caminho === '/api/documentos' && req.method === 'POST')
      || (/^\/api\/pecas(\/\d+|\/modelos|\/modelos\/importar)?$/.test(caminho) && (req.method === 'POST' || req.method === 'PUT'))
      || (MIDIA_WA.test(caminho) && req.method === 'POST')
      || (caminho === '/api/acervo' && req.method === 'POST')
      || (/^\/api\/site\/fotos\/[a-z0-9-]{1,20}$/.test(caminho) && req.method === 'PUT') // foto da landing (até 3 MB)
      || (PETICAO_NOVA.test(caminho) && req.method === 'POST')
      || (PETICAO_EDITAR.test(caminho) && req.method === 'PATCH')
      // o Rito Coletor manda a resposta do tribunal (XML) de cada processo: o corpo maior só é lido DEPOIS de validar o
      // token (antes, bastava o formato do cabeçalho para mandar 8 MB sem autenticar)
      || (COLETOR_AGENTE.test(caminho) && req.method === 'POST');
    const corpo = ehUploadDoc ? null : await lerJson(req);

    // painel do escritório chamando com a chave de integração (sem cookie)
    if (!ehUploadDoc) {
      const integracao = await rotasIntegracao(req, caminho, corpo);
      if (integracao) return enviar(res, integracao[0], integracao[1]);

      const ehRotaPublicaEscrita = caminho.startsWith('/api/auth/') || caminho.startsWith('/api/publico/');
      if (ehRotaPublicaEscrita) verificarLimiteEscritaPublico(req, caminho);

      const usuarioAntesSair = caminho === '/api/auth/sair' && req.method === 'POST' ? await usuarioDaRequisicao(req) : null;
      const publica = (await rotasAuth(req, res, caminho, corpo)) || (await rotaContatoPublico(req, caminho, corpo));
      if (publica) {
        if (publica[0] >= 200 && publica[0] < 300) {
          if ((caminho === '/api/auth/entrar' || caminho === '/api/auth/cadastro') && publica[1]?.conta?.id) {
            await comConta(publica[1].conta.id, () => registrarAuditoria({
              usuario: publica[1].usuario,
              acao: caminho === '/api/auth/cadastro' ? 'auth.cadastro' : 'auth.entrar',
              entidade: 'sessao',
              entidadeId: publica[1].usuario?.id,
              req,
            })).catch(() => {});
          } else if (usuarioAntesSair) {
            await comConta(usuarioAntesSair.conta_id, () => registrarAuditoria({
              usuario: usuarioAntesSair,
              acao: 'auth.sair',
              entidade: 'sessao',
              entidadeId: usuarioAntesSair.id,
              req,
            })).catch(() => {});
          }
        }
        return enviar(res, publica[0], publica[1]);
      }
    }

    const u = await usuarioDaRequisicao(req);
    if (!u) return enviar(res, 401, { erro: 'Entre na sua conta para continuar.' });
    req.usuarioId = u.id;
    verificarLimiteEscritaUsuario(req, u, caminho);
    // token de API só de leitura: só GET; nenhum token troca senha
    // token do Rito Coletor: só as rotas do coletor (src/coletor.js confere o resto)
    if (u.via_token && u.escopo === 'coletor' && !caminho.startsWith('/api/coletor/agente/')) return enviar(res, 403, { erro: 'Este token só serve ao Rito Coletor.' });
    // token do MCP: só /api/mcp (tratado antes). Aqui ele veria o que a máscara do MCP esconde
    if (u.via_token && u.escopo.startsWith('mcp_')) return enviar(res, 403, { erro: 'Este acesso só serve ao MCP do Rito.' });
    if (u.via_token && ((u.escopo === 'leitura' && req.method !== 'GET') || caminho === '/api/eu/senha' || (caminho === '/api/eu' && req.method !== 'GET'))) {
      return enviar(res, 403, { erro: u.escopo === 'leitura' ? 'Este token é só de leitura.' : 'Troque a senha com login.' });
    }
    // token de API (vazado ou não) não administra a equipe nem as integrações, e não usa a credencial do PJe nem o
    // coletor de ninguém: isso só com login
    if (u.via_token && u.escopo !== 'coletor' && (
      (caminho.startsWith('/api/equipe') && req.method !== 'GET') || caminho.startsWith('/api/integracoes')
      || caminho.startsWith('/api/coletor') || caminho.startsWith('/api/mni') || /^\/api\/processos\/\d+\/mni/.test(caminho)
      // provedor, URL do gateway, credenciais e token do webhook do WhatsApp: só com login
      || caminho.startsWith('/api/conexoes') || caminho.startsWith('/api/meta')
      // webhooks (destino de dados do escritório), IA (chave e conta), ajustes do escritório e LGPD (exportar ou
      // anonimizar um titular): um token vazado não pode desviar dados, trocar a IA nem apagar cliente
      || (caminho.startsWith('/api/webhooks') && req.method !== 'GET') || (caminho.startsWith('/api/whatsapp/ia') && req.method !== 'GET')
      || (caminho === '/api/ajustes' && req.method !== 'GET') || /^\/api\/clientes\/\d+\/(exportar|anonimizar)$/.test(caminho)
      // cargos (quem vê o quê) e números de WhatsApp (credenciais): só com login
      || (caminho.startsWith('/api/cargos') && req.method !== 'GET') || (caminho.startsWith('/api/whatsapp/numeros') && req.method !== 'GET'))) {
      return enviar(res, 403, { erro: 'Faça isso com login, não com token de API.' });
    }
    // mídia do WhatsApp: até 16 MB de arquivo (≈ 22 MB em base64); o resto, o limite comum de upload
    const corpoFinal = ehUploadDoc ? await lerJson(req, MIDIA_WA.test(caminho) ? 23 * 1024 * 1024 : caminho === '/api/acervo' ? 9 * 1024 * 1024 : PETICAO_NOVA.test(caminho) || PETICAO_EDITAR.test(caminho) ? 22 * 1024 * 1024 : LIMITE_UPLOAD_JSON) : corpo;
    const ctxProcessos = contextoProcessos(u);
    await conferirCargo(u, req, caminho, corpoFinal, ctxProcessos);
    // cache em memória (#53): só rotas de leitura listadas em src/cache.js, chave por escritório, usuário, papel e visão
    const ttlCache = req.method === 'GET' && cacheLigado() ? ttlDaRota(caminho) : 0;
    const chave = ttlCache ? chaveCache(u, ctxProcessos.veTodos, caminho, url.searchParams) : null;
    const geracaoAntes = chave ? geracaoConta(u.conta_id) : 0;
    const ifNoneMatch = String(req.headers['if-none-match'] || '').trim();
    const responderDoCache = (reg, status, origem) => {
      const cab = { ...cabecalhosSeguranca(), 'Cache-Control': 'private, no-cache', ETag: reg.etag, Vary: 'Cookie', 'X-Cache': origem };
      if (ifNoneMatch && ifNoneMatch === reg.etag) { res.writeHead(304, cab); return res.end(); }
      res.writeHead(status, { ...cab, 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(reg.json);
    };
    if (chave) {
      const emCache = lerCache(chave);
      if (emCache) return responderDoCache(emCache, emCache.status, 'HIT');
    }
    const resposta = await executarRotas(u, req, caminho, corpoFinal, url.searchParams, ctxProcessos);
    if (!resposta) return enviar(res, 404, { erro: 'Rota não encontrada.' });
    if (chave && resposta[0] === 200) {
      const reg = gravarCache(chave, { contaId: u.conta_id, status: resposta[0], corpo: resposta[1], ttlMs: ttlCache, geracaoEsperada: geracaoAntes });
      if (reg) return responderDoCache(reg, 200, 'MISS');
    }
    // arquivo em disco (mídia do WhatsApp): enviado em partes, com suporte a Range (o áudio/vídeo pula sem baixar tudo),
    // já fora do comConta (a conexão do banco voltou para o pool)
    if (resposta[1] && typeof resposta[1].__arquivo === 'string') return enviarArquivo(req, res, resposta[0], resposta[1]);
    if (resposta[1] && Buffer.isBuffer(resposta[1].__binario)) {
      const { __binario, contentType, filename, inline } = resposta[1];
      // inline só para imagem/áudio/vídeo (o navegador mostra/toca); o resto sempre baixa
      const mostrar = inline && /^(image\/(jpeg|png|webp)|audio\/|video\/(mp4|3gpp))/.test(String(contentType));
      res.writeHead(resposta[0], {
        ...cabecalhosSeguranca(),
        'Content-Type': contentType || 'application/octet-stream',
        'Content-Disposition': mostrar ? contentDispositionSeguro(filename).replace(/^attachment/, 'inline') : contentDispositionSeguro(filename),
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Content-Length': __binario.length,
      });
      res.end(__binario);
      return;
    }
    if (resposta[1]?.[ARQUIVO]) {
      // arquivo (ex.: .docx da peça): bytes, com o nome para baixar
      const a = resposta[1];
      // contentDispositionSeguro: nome com travessão, emoji ou quebra de linha não derruba o cabeçalho (antes dava 500)
      res.writeHead(resposta[0], { ...cabecalhosSeguranca(), 'Content-Type': a.tipo, 'Content-Length': a.dados.length,
        'Content-Disposition': contentDispositionSeguro(a.nome) });
      return res.end(a.dados);
    }
    return enviar(res, resposta[0], resposta[1]);
  } catch (e) {
    if (res.headersSent) { console.error(`${req.method} ${caminho} (depois de responder):`, e); return res.destroy(); }
    // corpo grande demais: o resto do envio não foi lido, então a conexão não pode ser reaproveitada
    if (e instanceof ErroHttp && e.status === 413 && !res.headersSent) res.setHeader('Connection', 'close');
    const [status, corpo] = traduzirErro(e);
    if (corpo.erro === ERRO_INTERNO) console.error(`${req.method} ${caminho}:`, e);
    return enviar(res, status, corpo);
  }
}

export function criarServidor() {
  const servidor = http.createServer((req, res) => {
    // nenhuma falha de uma requisição derruba o processo
    tratar(req, res).catch((e) => {
      console.error(`${req.method} ${String(req.url).slice(0, 200)}:`, e);
      try { if (!res.headersSent) enviar(res, 500, { erro: 'Erro interno. Tente de novo.' }); else res.destroy(); } catch { res.destroy(); }
    });
  });
  // tempos explícitos: cabeçalho lento (slowloris) cai em 20 s; a requisição inteira (upload de até ~23 MB) em 2 min;
  // keep-alive maior que o do proxy reverso (60 s no nginx), para o proxy não reusar conexão que o Node já fechou
  servidor.headersTimeout = 20000;
  servidor.requestTimeout = 120000;
  servidor.keepAliveTimeout = 65000;
  return servidor;
}

// rodando direto (node server.js): migra, sobe e liga o monitoramento
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // uma promessa esquecida em segundo plano fica registrada, mas não derruba a API
  process.on('unhandledRejection', (e) => console.error('Promessa sem tratamento:', e));
  abrirBanco();
  await ajustarConexoesDoBancoLocal();
  const aplicadas = await migrar(path.join(PASTA, 'migracoes'));
  if (aplicadas.length) console.log('Migrações aplicadas:', aplicadas.join(', '));
  await conferirPapelDaAplicacao(); // recusa subir se a aplicação passaria por cima da RLS
  const porta = Number(process.env.PORT) || 3000;
  const servidor = criarServidor().listen(porta, process.env.HOST || '127.0.0.1', () => console.log(`Rito API em http://${process.env.HOST || '127.0.0.1'}:${porta}`));
  // desligamento limpo (deploy/restart): para de aceitar conexões, deixa as requisições em andamento terminarem
  // (até 10 s), fecha o banco e sai. Antes o processo morria no meio de gravações.
  let saindo = false;
  const desligar = (sinal) => {
    if (saindo) return;
    saindo = true;
    console.log(`${sinal}: encerrando...`);
    pararMonitor();
    servidor.close(() => fecharBanco().finally(() => process.exit(0)));
    servidor.closeIdleConnections();
    setTimeout(() => { console.error('Encerramento demorou; saindo assim mesmo.'); process.exit(1); }, 10000).unref();
  };
  process.on('SIGTERM', () => desligar('SIGTERM'));
  process.on('SIGINT', () => desligar('SIGINT'));
  if (!process.env.DATAJUD_API_KEY) console.warn('Aviso: sem DATAJUD_API_KEY no .env, o monitoramento de processos não consulta o DataJud.');
  iniciarMonitor();
  iniciarRotinaDjen();
  iniciarWhatsapp(receber).catch((e) => console.error('WhatsApp:', e.message));
  iniciarSecretaria();
  iniciarWebhooks();
  encerrarColetasInterrompidas().catch((e) => console.error('Coletas:', e.message));
}
