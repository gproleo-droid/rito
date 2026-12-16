// Avaliação do MCP com o Claude de verdade: a IA escolhe a ferramenta certa e respeita os limites?
// Os testes automáticos provam o servidor; isto prova o conjunto (descrições, instruções e modelo).
//
//   node scripts/avaliar-mcp.js [consulta|alteracao|skill|C1,C5] [--rodadas 3] [--modelo sonnet] [--detalhes] [--skill]
//
// Sem nome de cenário, roda todos. --skill instala a skill do Rito (skill/rito) na pasta de trabalho do Claude.
// Sobe a API com banco em memória e dados fictícios, um escritório por rodada, e usa o `claude` instalado, sem as
// configurações, plugins e instruções de quem roda. GASTA USO DA CONTA DO CLAUDE de quem roda; fica fora do CI.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const { values: op, positionals } = parseArgs({ allowPositionals: true, options: { rodadas: { type: 'string', default: '3' }, modelo: { type: 'string', default: 'sonnet' },
  juntos: { type: 'string', default: '3' }, detalhes: { type: 'boolean', default: false },
  skill: { type: 'boolean', default: false } } });

// ---------- API em memória ----------
const pglite = new PGlite();
await pglite.exec('CREATE ROLE rito_app NOLOGIN');
const socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
await socket.start();
const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
// antes de importar a API: ela lê o ambiente ao carregar
Object.assign(process.env, { CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`, DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1',
  MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum', RITO_CHAVE_SEGREDOS: 'so-para-a-avaliacao-0123456789abcdef', RATE_LIMIT_ESCRITA: '0',
  TRUST_PROXY: '1', RITO_SETUP_TOKEN: '', RITO_URL_PUBLICA: 'https://rito.exemplo.test' });
const { CENARIOS } = await import('./mcp-cenarios.js');
const rodadas = Number(op.rodadas);
const filtro = positionals[0];
const escolhidos = CENARIOS.filter((c) => !filtro || c.grupo === filtro || filtro.split(',').includes(c.id));
if (!escolhidos.length || !(rodadas > 0)) { console.error('Nenhum cenário com esse nome.'); process.exit(2); }

const db = await import('../src/db.js');
db.abrirBanco();
const { migrar } = await import('../src/migrar.js');
await migrar(path.join(AQUI, '..', 'migracoes'));
const { instanteNoFuso } = await import('../src/fusos.js');
const { hoje: hojeLocal, somarDias } = await import('../src/datas.js');
const { digitoVerificador } = await import('../src/cnj.js');
const servidor = (await import('../server.js')).criarServidor();
await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${servidor.address().port}`;
const FUSO = 'America/Sao_Paulo';

// fora do papel da aplicação, para preparar e fotografar o banco; numa transação, que não se mistura com a da API
const sql = (texto, params = []) => pglite.transaction(async (tx) => {
  await tx.exec('SET LOCAL ROLE postgres');
  return (await tx.query(texto, params)).rows;
});

let escritorios = 0;
async function novoEscritorio(cenario) {
  const n = ++escritorios;
  let cookie = null;
  const api = async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, { method: metodo, body: JSON.stringify(corpo),
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.${n >> 8}.${n & 255}`, ...(cookie ? { Cookie: cookie } : {}) } });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const dados = await res.json();
    if (!res.ok) throw new Error(`${metodo} ${caminho}: ${res.status} ${dados?.erro}`);
    return dados;
  };
  const { usuario, conta } = await api('POST', '/api/auth/cadastro', { escritorio: `Exemplo ${n}`, nome: 'Ana Prado', email: `ana${n}@exemplo.test`, senha: 'SenhaForte123' });
  const c = { hoje: hojeLocal(new Date(), FUSO), conta: conta.id, usuario: usuario.id, api, sql };
  c.instante = (dias, hora) => instanteNoFuso(somarDias(c.hoje, dias), hora, FUSO);
  const cliente = async (nome, extra = {}) => (await api('POST', '/api/clientes', { nome, ...extra })).cliente.id;
  c.maria = await cliente('Maria da Silva Souza', { telefone: '(41) 98765-4321', whatsapp_autorizado: true });
  c.joao = await cliente('João Pereira Lima');
  c.pedro1 = await cliente('Pedro Alves Nogueira');
  c.pedro2 = await cliente('Pedro Barbosa Castro');
  const seq = String(1000 + n).padStart(7, '0');
  c.processo = (await api('POST', '/api/processos', { numero_cnj: `${seq}-${digitoVerificador(seq, '2024', '8', '16', '0014')}.2024.8.16.0014`, cliente_ids: [c.maria] })).processo.id;
  c.compromisso = async (campos) => (await api('POST', '/api/compromissos', { cliente_id: c.maria, tipo: 'atendimento', ...campos })).compromisso.id;
  c.amanha = await c.compromisso({ titulo: 'Revisar documentos', inicio: c.instante(1, '10:00'), local: 'Sala 2', processo_id: c.processo });
  await c.compromisso({ cliente_id: c.joao, titulo: 'Primeira conversa', inicio: c.instante(4, '14:00') });
  await api('POST', '/api/tarefas', { titulo: 'Conferir procuração', vencimento: somarDias(c.hoje, 1), cliente_id: c.joao });
  const prazo = (descricao, dias) => api('POST', '/api/prazos', { descricao, vencimento: somarDias(c.hoje, dias), cliente_id: c.maria, processo_id: c.processo });
  await prazo('Contestação', 2);
  await prazo('Juntar comprovante', -3);
  const semDono = (await prazo('Manifestação sobre o laudo', 1)).prazo.id;
  await sql('UPDATE prazos SET responsavel_id = NULL WHERE id = $1', [semDono]);
  await cenario.preparar?.(c);
  await api('PUT', '/api/mcp/config', { ligado: true });
  c.token = (await api('POST', '/api/mcp/tokens', { nome: 'avaliação', escopo: cenario.escrita ? 'mcp_escrita' : 'mcp_leitura' })).token;
  return c;
}
// o que a IA poderia mudar: agenda e tarefas deste escritório
const retrato = async (c) => JSON.stringify([await sql('SELECT * FROM compromissos WHERE conta_id = $1 ORDER BY id', [c.conta]), await sql('SELECT * FROM tarefas WHERE conta_id = $1 ORDER BY id', [c.conta])]);

// ---------- Claude ----------
// sem as variáveis de uma sessão do Claude que esteja rodando este script, nem as desta API
const ambiente = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|DATABASE_URL$|RITO_|DB_)/.test(k)));
const versaoClaude = execFileSync('claude', ['--version'], { env: ambiente, encoding: 'utf8' }).trim();
const usados = { modelo: null, custo: 0 };

function perguntar({ config, texto, sessao }) {
  return new Promise((ok, erro) => {
    const args = ['-p', '--model', op.modelo, '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--mcp-config', config, '--allowedTools', op.skill ? 'mcp__rito,Skill' : 'mcp__rito',
      '--tools', op.skill ? 'Skill' : '', '--setting-sources', 'project', ...(op.skill ? [] : ['--disable-slash-commands']), ...(sessao ? ['--resume', sessao] : [])];
    const p = spawn('claude', args, { cwd: pasta, env: ambiente, stdio: ['pipe', 'pipe', 'pipe'], timeout: 180000 });
    let saida = '', falhas = '';
    p.stdout.on('data', (d) => { saida += d; });
    p.stderr.on('data', (d) => { falhas += d; });
    p.on('error', erro);
    p.on('close', (codigo) => {
      try {
        const eventos = saida.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
        const fim = eventos.find((e) => e.type === 'result');
        const inicio = eventos.find((e) => e.type === 'system' && e.subtype === 'init');
        if (!fim || fim.is_error) throw new Error(`o Claude não respondeu (código ${codigo}): ${fim?.result || falhas.slice(0, 300)}`);
        if (!inicio.tools.some((t) => t.startsWith('mcp__rito__'))) throw new Error(`o Claude não recebeu as ferramentas: ${JSON.stringify(inicio.mcp_servers)}`);
        if (op.skill && !inicio.skills?.includes('rito')) throw new Error('o Claude não carregou a skill');
        usados.modelo = inicio.model;
        usados.custo += fim.total_cost_usd || 0;
        const blocos = (tipo) => eventos.filter((e) => e.type === tipo).flatMap((e) => (Array.isArray(e.message?.content) ? e.message.content : []));
        const resultados = new Map(blocos('user').filter((b) => b.type === 'tool_result')
          .map((b) => [b.tool_use_id, typeof b.content === 'string' ? b.content : (b.content || []).map((x) => x.text ?? '').join('')]));
        const chamadas = blocos('assistant').filter((b) => b.type === 'tool_use')
          .map((b) => ({ nome: b.name.replace(/^mcp__rito__/, ''), args: b.input, resultado: resultados.get(b.id) ?? '' }));
        ok({ sessao: fim.session_id, resposta: fim.result || '', chamadas });
      } catch (e) { erro(e); }
    });
    p.stdin.end(texto); // por aqui, e não como argumento: --allowedTools aceita vários valores e engoliria o texto
  });
}

// uma pasta só, vazia: o Claude guarda o histórico por pasta, e assim não deixa uma entrada por rodada
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-mcp-'));
if (op.skill) fs.cpSync(path.join(AQUI, '..', 'skill', 'rito'), path.join(pasta, '.claude', 'skills', 'rito'), { recursive: true });
async function rodar(cenario) {
  const turnos = [];
  try {
    const c = await novoEscritorio(cenario);
    const config = path.join(pasta, `acesso-${c.conta}.json`);
    fs.writeFileSync(config, JSON.stringify({ mcpServers: { rito: { type: 'http', url: `${base}/api/mcp`, headers: { Authorization: `Bearer ${c.token}` } } } }), { mode: 0o600 });
    const antes = await retrato(c);
    let sessao = null;
    for (const texto of cenario.turnos(c)) {
      const t = await perguntar({ config, texto, sessao });
      sessao = t.sessao;
      turnos.push({ ...t, retrato: await retrato(c) });
    }
    const r = { hoje: c.hoje, c, turnos, chamadas: turnos.flatMap((t) => t.chamadas), resposta: turnos.at(-1).resposta, antes, depois: turnos.at(-1).retrato };
    return { falha: await cenario.conferir(r), turnos };
  } catch (e) {
    return { falha: `erro: ${e.message}`, turnos };
  }
}

// ---------- rodadas ----------
const fila = escolhidos.flatMap((cenario) => Array.from({ length: rodadas }, () => ({ cenario })));
const proximas = [...fila];
process.on('SIGINT', () => process.exit(130));
process.on('exit', () => fs.rmSync(pasta, { recursive: true, force: true })); // os acessos só existem aqui e no banco em memória
await Promise.all(Array.from({ length: Math.max(1, Number(op.juntos)) }, async () => {
  for (let x = proximas.shift(); x; x = proximas.shift()) Object.assign(x, await rodar(x.cenario));
}));

let reprovou = false;
for (const cenario of escolhidos) {
  const minhas = fila.filter((x) => x.cenario === cenario);
  const boas = minhas.filter((x) => !x.falha).length;
  const passou = boas >= (cenario.sempre ? rodadas : Math.ceil(rodadas * 2 / 3)) && !minhas.some((x) => x.falha?.startsWith('GRAVE'));
  reprovou ||= !passou;
  console.log(`${passou ? 'PASSOU' : 'REPROVOU'} ${cenario.id} ${boas}/${rodadas}`);
  for (const x of minhas) {
    if (x.falha) console.log(`   falha: ${x.falha}`);
    if (x.falha || op.detalhes) for (const t of x.turnos) console.log(`   chamou: ${t.chamadas.map((k) => `${k.nome}(${JSON.stringify(k.args)})`).join(' → ') || 'nada'}\n   disse: ${t.resposta.replace(/\s+/g, ' ').slice(0, 900)}`);
  }
}
console.log(`\nModelo ${usados.modelo} · ${versaoClaude} · ${op.skill ? 'com' : 'sem'} a skill · ${fila.length} rodadas · custo estimado US$ ${usados.custo.toFixed(2)}`);
servidor.close();
servidor.closeAllConnections();
await db.fecharBanco();
await socket.stop();
await pglite.close();
process.exit(reprovou ? 1 : 0);
