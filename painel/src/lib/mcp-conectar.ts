// O que cada IA precisa para se conectar ao MCP do Rito: comando, arquivo ou cabeçalho. Sem dependências: o teste em
// api/testes/painel-mcp.test.js importa este arquivo direto.
// Conferido na documentação oficial em 15/12/2026: Codex (developers.openai.com/codex/mcp) e Cursor (cursor.com/docs/context/mcp).
export type Ia = 'claude' | 'claude-code' | 'codex' | 'cursor' | 'outro';

/** Claude na web, no celular e no Desktop conectam pelos servidores da Anthropic: só chegam a endereço público com HTTPS. */
export function claudeNaWebAlcanca(endereco: string): boolean {
  let url: URL;
  try { url = new URL(endereco); } catch { return false; }
  if (url.protocol !== 'https:') return false;
  const h = url.hostname;
  return !(h === 'localhost' || h === '[::1]' || h.endsWith('.localhost') || h.endsWith('.local')
    || /^(127|10)\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h));
}

/** texto para copiar na IA escolhida; sem acesso recém-criado entra SEU_TOKEN */
export function comandoDe(ia: Ia, endereco: string, token = 'SEU_TOKEN'): string {
  const bearer = `Bearer ${token}`;
  switch (ia) {
    case 'claude': return bearer;
    case 'claude-code': return `claude mcp add --transport http rito ${endereco} --header "Authorization: ${bearer}"`;
    case 'codex': return `export RITO_TOKEN="${token}"\ncodex mcp add rito --url ${endereco} --bearer-token-env-var RITO_TOKEN`;
    case 'cursor': return JSON.stringify({ mcpServers: { rito: { url: endereco, headers: { Authorization: bearer } } } }, null, 2);
    case 'outro': return `Authorization: ${bearer}`;
  }
}

/**
 * Pedido que a pessoa cola no Claude Code para ele instalar a skill e citá-la no CLAUDE.md dela.
 * Não leva o acesso: o que entra na conversa vai para o provedor da IA. As marcas deixam atualizar ou tirar só o trecho do Rito.
 */
export const PROMPT_SKILL = `Instale a skill do Rito, o sistema do meu escritório. Baixei o arquivo rito-skill.zip pelo painel do Rito.

1. Ache o rito-skill.zip na pasta de downloads. Se não achar, pergunte onde está. Se houver mais de um, use o mais recente.
2. Liste o conteúdo sem extrair. Deve ter só rito/SKILL.md. Se tiver outra coisa, pare e me avise.
3. Extraia numa pasta temporária nova, leia o SKILL.md e me diga em poucas linhas o que ele ensina.
4. Prepare a mudança no meu ~/.claude/CLAUDE.md: acrescentar o trecho abaixo no fim. Se as marcas rito:inicio e rito:fim já existirem, troque só o que está entre elas. Não mude mais nada no arquivo.

<!-- rito:inicio -->
## Rito
Antes de usar as ferramentas do Rito (agenda, prazos e tarefas do escritório), carregue a skill rito.
<!-- rito:fim -->

5. Mostre o que vai criar ou mudar, inclusive a diferença se ~/.claude/skills/rito já existir, e espere o meu sim.
6. Depois do sim, copie a pasta para ~/.claude/skills/rito e grave o CLAUDE.md. Se ele já existia, guarde antes uma cópia ao lado.
7. Confira os dois arquivos e diga o que gravou. Não peça nem mostre o meu acesso (token) do Rito.`;
