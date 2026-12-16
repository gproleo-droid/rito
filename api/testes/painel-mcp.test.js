// Instruções de conexão do MCP que o painel mostra (painel/src/lib/mcp-conectar.ts). O Node lê o TypeScript direto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeNaWebAlcanca, comandoDe, PROMPT_SKILL } from '../../painel/src/lib/mcp-conectar.ts';

const URL_MCP = 'https://painel.exemplo.com.br/api/mcp';

test('Claude na web só alcança endereço publicado com HTTPS', () => {
  assert.equal(claudeNaWebAlcanca(URL_MCP), true);
  for (const e of ['http://painel.exemplo.com.br/api/mcp', 'http://localhost:5173/api/mcp', 'https://localhost/api/mcp',
    'https://rito.localhost/api/mcp', 'https://127.0.0.1/api/mcp', 'https://[::1]/api/mcp', 'https://192.168.0.10/api/mcp',
    'https://10.1.2.3/api/mcp', 'https://172.20.0.2/api/mcp', 'https://servidor.local/api/mcp', 'não é endereço']) {
    assert.equal(claudeNaWebAlcanca(e), false, e);
  }
  assert.equal(claudeNaWebAlcanca('https://172.40.0.2/api/mcp'), true, '172.40 é endereço público');
});

test('comando de cada IA leva o endereço e o acesso recém-criado; sem ele, SEU_TOKEN', () => {
  assert.equal(comandoDe('claude-code', URL_MCP, 'ritopat_1_x'),
    `claude mcp add --transport http rito ${URL_MCP} --header "Authorization: Bearer ritopat_1_x"`);
  assert.equal(comandoDe('codex', URL_MCP, 'ritopat_1_x'),
    `export RITO_TOKEN="ritopat_1_x"\ncodex mcp add rito --url ${URL_MCP} --bearer-token-env-var RITO_TOKEN`);
  assert.deepEqual(JSON.parse(comandoDe('cursor', URL_MCP, 'ritopat_1_x')),
    { mcpServers: { rito: { url: URL_MCP, headers: { Authorization: 'Bearer ritopat_1_x' } } } });
  assert.equal(comandoDe('claude', URL_MCP, 'ritopat_1_x'), 'Bearer ritopat_1_x');
  for (const ia of ['claude', 'claude-code', 'codex', 'cursor', 'outro']) assert.match(comandoDe(ia, URL_MCP), /SEU_TOKEN/, ia);
});

test('prompt da skill: instala, mexe só no bloco do Rito no CLAUDE.md, pede o sim e não leva o acesso', () => {
  for (const trecho of ['rito-skill.zip', 'rito/SKILL.md', '~/.claude/skills/rito', '~/.claude/CLAUDE.md', '<!-- rito:inicio -->', '<!-- rito:fim -->']) {
    assert.ok(PROMPT_SKILL.includes(trecho), `faltou ${trecho}`);
  }
  assert.match(PROMPT_SKILL, /espere o meu sim/);
  assert.doesNotMatch(PROMPT_SKILL, /ritopat_|SEU_TOKEN|Bearer/, 'o acesso não entra na conversa');
});
