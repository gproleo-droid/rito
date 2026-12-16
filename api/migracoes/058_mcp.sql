-- MCP do Rito (src/rotas-mcp.js): switch por escritório e acessos próprios.
-- Fora da tabela ajustes de propósito: o PUT /api/ajustes regrava o conteúdo só com os campos que conhece e apagaria o
-- switch. Sem linha = desligado.
CREATE TABLE IF NOT EXISTS mcp_config (
  conta_id     integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  ligado       boolean NOT NULL DEFAULT false,
  alterado_por integer,
  alterado_em  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE mcp_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE mcp_config FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON mcp_config;
CREATE POLICY isolamento ON mcp_config USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());

-- token do MCP: só abre /api/mcp (server.js recusa no resto); mcp_leitura consulta, mcp_escrita também altera a agenda
ALTER TABLE tokens_api DROP CONSTRAINT IF EXISTS tokens_api_escopo_check;
ALTER TABLE tokens_api ADD CONSTRAINT tokens_api_escopo_check CHECK (escopo IN ('leitura', 'escrita', 'coletor', 'mcp_leitura', 'mcp_escrita'));
