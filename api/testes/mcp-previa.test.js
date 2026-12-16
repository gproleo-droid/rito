// Código de prévia do MCP (src/mcp-previa.js): só grava o que a pessoa viu, uma vez, e dentro do prazo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gerarCodigo, usarCodigo, liberarCodigo } from '../src/mcp-previa.js';

const conteudo = { tokenId: 7, ferramenta: 'criar_compromisso', args: { cliente: 12, hora: '15:00' }, previa: { cliente: 'M. S. S. (cliente 12)' }, avisos: ['a'] };
const AGORA = 1_800_000_000_000;

test('código: vale uma vez', () => {
  const c = gerarCodigo(conteudo, AGORA);
  assert.equal(usarCodigo(c, conteudo, AGORA + 60000), 'ok');
  assert.equal(usarCodigo(c, conteudo, AGORA + 60001), 'usado');
  liberarCodigo(c);
  assert.equal(usarCodigo(c, conteudo, AGORA + 60002), 'ok', 'a gravação falhou: pode tentar de novo');
});

test('código: vence em 10 minutos', () => {
  const c = gerarCodigo(conteudo, AGORA);
  assert.equal(usarCodigo(c, conteudo, AGORA + 11 * 60000), 'vencido');
  assert.equal(usarCodigo(c, conteudo, AGORA + 9 * 60000), 'ok');
});

test('código: qualquer diferença no que foi mostrado invalida', () => {
  const c = gerarCodigo(conteudo, AGORA + 5000); // outro instante: senão seria o mesmo código do primeiro teste
  const outros = [{ ...conteudo, tokenId: 8 }, { ...conteudo, ferramenta: 'cancelar_compromisso' }, { ...conteudo, args: { ...conteudo.args, hora: '16:00' } },
    { ...conteudo, previa: {} }, { ...conteudo, avisos: [] }];
  for (const o of outros) assert.equal(usarCodigo(c, o, AGORA), 'diferente');
  const [prazo, assinatura] = c.split('.');
  for (const ruim of ['inventado', '', '.', `${prazo}.`, `${(Number.parseInt(prazo, 36) + 999999).toString(36)}.${assinatura}`, `${c}x`]) {
    assert.equal(usarCodigo(ruim, conteudo, AGORA), 'diferente', ruim);
  }
  assert.equal(usarCodigo(c, conteudo, AGORA), 'ok', 'as tentativas erradas não gastam o código');
});
