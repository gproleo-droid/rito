// Código de prévia do MCP: liga a gravação ao que foi mostrado. A IA chama a ferramenta, recebe a prévia e um código;
// para gravar, repete a chamada com ele. O servidor refaz a prévia: se algo mudou (os dados, a agenda ou o acesso), o
// código não confere e vai uma prévia nova.
//
// Não prova que a pessoa disse sim, só que a prévia existiu e continua valendo. A chave é sorteada ao iniciar a API:
// reiniciar invalida as prévias abertas, sem outro efeito.
import crypto from 'node:crypto';

const VALIDADE = 10 * 60000;
const CHAVE = crypto.randomBytes(32);
const usados = new Map(); // código → quando vence

const assinar = (vence, conteudo) => crypto.createHmac('sha256', CHAVE).update(`${vence}.${JSON.stringify(conteudo)}`).digest('base64url').slice(0, 22);

/** `conteudo`: { tokenId, ferramenta, args, previa, avisos }, com as chaves sempre na mesma ordem. */
export function gerarCodigo(conteudo, agora = Date.now()) {
  const vence = (agora + VALIDADE).toString(36);
  return `${vence}.${assinar(vence, conteudo)}`;
}

/** 'ok' gasta o código (antes de gravar, para duas chamadas juntas não gravarem duas vezes); os outros não. */
export function usarCodigo(codigo, conteudo, agora = Date.now()) {
  for (const [c, vence] of usados) if (vence < agora) usados.delete(c);
  const [vence] = String(codigo).split('.');
  const certo = Buffer.from(`${vence}.${assinar(vence, conteudo)}`), veio = Buffer.from(String(codigo));
  if (certo.length !== veio.length || !crypto.timingSafeEqual(certo, veio)) return 'diferente';
  if (Number.parseInt(vence, 36) < agora) return 'vencido';
  if (usados.has(codigo)) return 'usado';
  usados.set(codigo, Number.parseInt(vence, 36));
  return 'ok';
}

/** A gravação falhou: o mesmo código pode ser tentado de novo. */
export const liberarCodigo = (codigo) => usados.delete(codigo);
