// Cliente das rotas do MCP (api/src/rotas-mcp.js): switch do escritório e acessos da própria pessoa.
import { useEffect, useState } from 'react';
import { api } from './api';

export interface ConfigDoMcp {
  ligado: boolean;
  alterado_em: string | null;
  /** só o responsável pelo escritório liga e desliga */
  pode_mudar: boolean;
  /** RITO_URL_PUBLICA + /api/mcp; null quando a instalação não informou */
  endereco: string | null;
}

export type EscopoMcp = 'mcp_leitura' | 'mcp_escrita';

export interface AcessoMcp {
  id: number;
  nome: string;
  escopo: EscopoMcp;
  expira_em: string;
  ultimo_uso: string | null;
  criado_em: string;
  /** máscara: ritopat_<id>_••••<fim> */
  token: string;
}

export const mcpApi = {
  config: () => api<ConfigDoMcp>('/api/mcp/config'),
  mudar: (ligado: boolean) => api<ConfigDoMcp>('/api/mcp/config', { method: 'PUT', body: { ligado } }),
  tokens: () => api<{ tokens: AcessoMcp[] }>('/api/mcp/tokens'),
  /** o token inteiro só vem nesta resposta */
  criar: (dados: { nome?: string; escopo: EscopoMcp; dias?: number }) =>
    api<{ token: string; dados: { id: number; nome: string; escopo: EscopoMcp }; aviso: string }>('/api/mcp/tokens', { method: 'POST', body: dados }),
  revogar: (id: number) => api<{ ok: boolean }>(`/api/mcp/tokens/${id}`, { method: 'DELETE' }),
};

/** Com o MCP ligado, a IA chama cliente e processo por código: a tela de cada um mostra o dele, para conferir. */
export function useMcpLigado(): boolean {
  const [ligado, setLigado] = useState(false);
  useEffect(() => { mcpApi.config().then((r) => setLigado(r.ligado)).catch(() => setLigado(false)); }, []);
  return ligado;
}
