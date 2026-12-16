// Máscara do MCP: a IA da pessoa não recebe nome de cliente nem número completo de processo. Cada um vira um código
// estável (o id no Rito). O do cliente leva as iniciais, para quem trabalha no escritório reconhecer.
//
// Em texto livre, nome vira [NOME], sem código: com homônimos, o código poderia ser o de outra pessoa.
//
// É pseudonimização, não anonimização: o escritório liga o código à pessoa, então a LGPD continua valendo. Limites:
// primeiro nome ou sobrenome solto de quem não está ligado ao registro (mesmo cliente cadastrado), apelido e nome de
// terceiro podem passar.
import { dataValida } from './datas.js';
import { cpfValido, novoMapa, ocultar } from './sigilo.js';

const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
const SOCIETARIOS = new Set(['ltda', 'me', 'epp', 'eireli', 'sa', 'mei']);
// sozinhas não dizem quem é, e apagá-las esconderia datas e assuntos: há contato salvo como "Prazo" e cliente "7 de Setembro"
const COMUNS = new Set(`prazo audiencia reuniao pericia atendimento tarefa compromisso contato cliente processo contrato documento documentos
  teste urgente trabalhista previdenciario whatsapp advogado advogada hoje amanha segunda terca quarta quinta sexta sabado domingo feira
  janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro
  recepcao financeiro secretaria administracao administrativo administradora diretoria gerencia cobranca contabilidade contabil suporte vendas compras
  escritorio advocacia advogados advogadas associados juridico juridica juridicos juridicas consultoria assessoria empresa empresarial grupo holding
  participacoes investimentos empreendimentos representacoes solucoes servico servicos comercio comercial industria industrias industrial
  transporte transportes transportadora logistica distribuidora construtora construcoes engenharia imobiliaria tecnologia sistemas alimentos
  associacao cooperativa sindicato condominio cia companhia filial matriz`.split(/\s+/)); // sem o ç, "marco" fica fora: é também Marco
const MAX_TEXTO = 200;

// sem acento e em minúscula, unidade por unidade: as posições continuam valendo no texto original
const dobrar = (s) => Array.from(s, (c) => {
  const d = c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return d.length === c.length ? d : c;
}).join('');
// caractere invisível (largura zero, controle) parte o nome e fura a comparação; acento solto é reunido pelo NFC
const limpar = (t) => String(t).normalize('NFC').replace(/\s+/g, ' ').replace(/[\p{Cf}\p{Cc}]/gu, '').trim();

// ---------- nome de cliente: rótulo e busca ----------
// Há quem escreva telefone, CPF ou e-mail no próprio nome. Isso não pode aparecer no rótulo nem ser testado pela busca.
const BORDA = String.raw`[\s()<>[\],;:.|/+_-]*`;
const TRECHO = String.raw`[^\s@()<>[\],;:|/]+`;
const EMAIL_NO_NOME = new RegExp(`${BORDA}(?:${TRECHO}\\s*@\\s*${TRECHO}\\.${TRECHO}|${TRECHO}@${TRECHO})${BORDA}`, 'gu');
const NUMERO_LONGO = String.raw`\p{Nd}(?:[\s().,/\\_+:|·•*-]*\p{Nd}){7,}(?:-x(?![\p{L}\p{N}]))?`; // 8 dígitos ou mais, contados sem os separadores
const NUMERO_NO_NOME = new RegExp(`${BORDA}${NUMERO_LONGO}${BORDA}`, 'giu');
/** Escrita única para comparar nomes: acento reunido, apóstrofo e hífen retos, espaço simples. */
export const normalizarNome = (t) => limpar(t ?? '').replace(/[’‘ʼ´`]/g, "'").replace(/[\p{Pd}−]/gu, '-').replace(/\s+/g, ' ').trim();
export const temNumeroLongo = (t) => new RegExp(NUMERO_LONGO, 'iu').test(normalizarNome(t));
/** O nome sem e-mail, CNPJ com letras nem número de 8 dígitos ou mais: mudar só esse contato não muda o resultado. */
export const nomeSemContato = (nome) => semCnpj(normalizarNome(nome)).replace(/(?:\bCNPJ\b[\s:.-]*)?\[CNPJ\]/gi, ' ').replace(EMAIL_NO_NOME, ' ').replace(NUMERO_NO_NOME, ' ').trim();

function iniciais(nome) {
  const originais = (nomeSemContato(nome).match(/[\p{L}\p{N}]+/gu) || []).filter((p) => /^\p{L}/u.test(p));
  return originais.filter((p) => !PARTICULAS.has(dobrar(p))).slice(0, 5).map((p) => `${p[0].toUpperCase()}.`).join(' ');
}

export function rotuloCliente({ id, nome }) {
  if (!id) return null;
  const i = iniciais(nome);
  return i ? `${i} (cliente ${id})` : `cliente ${id}`;
}
export const rotuloContato = (id) => `Contato ${id}`;

/** Só o código: final, ano e tribunal, juntos, ajudariam a achar o processo público. */
export const rotuloProcesso = (id) => (id ? `processo ${id}` : null);
const PROCESSO_SOLTO = '[PROCESSO]'; // número escrito num texto, sem dizer de qual registro

// ---------- números em texto livre ----------
// Some todo número de 8 dígitos ou mais, com os separadores comuns, e documento com ponto. Ficam datas, horas, valores,
// norma ou protocolo com ano e telefone com ponto (parece valor). Na dúvida entre os dois lados, o número some.
const SEP = String.raw`\s*(?:[./_\p{Pd}−]\s*)?`;
const grupos = (ns) => ns.map((n) => `\\d{${n}}`).join(SEP);
const PROCESSOS = [
  /(?<!\d)\d{1,7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}(?!\d)/gu,
  // com 3 dígitos ou mais no começo, a data não se confunde; o pedaço precisa da pontuação do CNJ
  new RegExp(String.raw`(?<!\d)\d{3,7}${SEP}${grupos([2, 4, 1, 2, 4])}(?!\d)`, 'gu'),
  /(?<!\d)(?:\d{1,7}-\d{2}\.|\d{7}[ ./-]\d{2}[ ./-])\d{4}(?:\.\d(?:\.\d{2}(?:\.\d{1,4})?)?)?(?!\d)/gu,
];
const CNPJ = new RegExp(String.raw`(?<![\d.])${grupos([2, 3, 3, 4, 2])}(?!\d)`, 'gu');
const CPF = new RegExp(String.raw`(?<![\d.])${grupos([3, 3, 3, 2])}(?!\d)`, 'gu');
const PIS_RG = /(?<![\d.])(?:\d{3}\.\d{5}\.\d{2}\s*[./\p{Pd}−]?\s*\d|\d{1,2}\.\d{3}\.\d{3}\s*[\p{Pd}−]\s*[\dXx])(?![\dXx])/gu;
const N_DE = String.raw`(?:n[º°o.]*|n[úu]mero)?\s*:?\s*`; // "nº", "número:" ou nada entre o rótulo e o número
const RG_COM_UF = new RegExp(String.raw`(\b(?:RG|R\.G\.|registro geral|identidade)\s*${N_DE})(?:[A-Z]{2,5}[\s/.\p{Pd}−]*){1,2}\d{1,2}\.?\d{3}\.?\d{3}(?:\s?[\p{Pd}−]\s?[\dX])?(?![\d])`, 'giu');
const RG_MINEIRO = /\bMG\s?[\p{Pd}−]\s?\d{1,2}\.?\d{3}\.?\d{3}(?!\d)/giu; // o número já vem com o estado
const CTPS = new RegExp(String.raw`\b(?:CTPS|carteira\s+(?:de\s+)?trabalho)\s*${N_DE}(?:\d{4,8}|\d{1,3}(?:\.\d{3}){1,2})(?!\d|\.\d|-\d{1,2}(?!\d))`
  + String.raw`(?:\s*[,;/-]?\s*(?:s[ée]rie\s*${N_DE}\d{1,6}(?:-\d)?|${N_DE}\d{3,6})(?!\d|[/-]\d)(?:\s*[-/]\s*[A-Z]{2}\b)?)?`, 'giu');
const BLOCO = /(?:\+\s*)?(?:\(\s*(?=\d+\s*\)))?\d(?:[\s()/_\p{Pd}−]*\d)*/gu;
const TELEFONE = /^(?:55)?0?(?:[1-9]{2})?(?:9\d{8}|[2-5]\d{7})$/;

// CNPJ com letras (IN RFB 2.229/2024), como em autos.js. Sem pontuação, só com o rótulo ou se o dígito verificador conferir.
const X = '[0-9A-Z]';
const CNPJ_PONTUADO = new RegExp(String.raw`(?<![\p{L}\d.])${X}{2}\.${X}{3}\.${X}{3}\s*/\s*${X}{4}\s*[\p{Pd}−]?\s*\d{2}(?!\d)`, 'giu');
const CNPJ_ROTULADO = new RegExp(String.raw`(\bCNPJ\D{0,20}?)(?<![\p{L}\d])(${X}{2}\.?${X}{3}\.?${X}{3}\s?/?\s?${X}{4}\s?[\p{Pd}−]?\s?\d{2})(?![\p{L}\d])`, 'giu');
const CNPJ_COMPACTO = new RegExp(String.raw`(?<![\p{L}\d])${X}{12}\d{2}(?![\p{L}\d])`, 'giu');
function cnpjConfere(v) {
  const c = v.toUpperCase();
  const dv = (n) => { // pesos de 2 a 9, da direita para a esquerda
    let soma = 0;
    for (let i = 0; i < n; i++) soma += (c.charCodeAt(i) - 48) * (2 + ((n - 1 - i) % 8));
    return soma % 11 < 2 ? 0 : 11 - (soma % 11);
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}
const semCnpj = (t) => t.replace(CNPJ_PONTUADO, '[CNPJ]')
  .replace(CNPJ_ROTULADO, (m, rotulo, v) => (/\d/.test(v.slice(0, -2)) ? `${rotulo}[CNPJ]` : m))
  .replace(CNPJ_COMPACTO, (v) => (cnpjConfere(v) ? '[CNPJ]' : v));

// O que fica. Cada trecho confere os vizinhos: pedaço de telefone ou documento também pode parecer data ou valor.
const SOLTO = String.raw`(?<!\d[./_\p{Pd}−]?)`; // não continua um número
const ISOLADO = String.raw`(?<!\d[\s()./_\p{Pd}−]{0,3})`; // nem com espaço no meio
const FIM = String.raw`(?!\d|[./_-]\d)`;
const SEM_RESTO = String.raw`(?![\s()./_\p{Pd}−]{0,3}\d{4}(?!\d))`; // depois do ano não vem o fim de um telefone
const VALOR = String.raw`(?:\d{1,3}(?:\.\d{3})+|\d{1,8})`;
const DIA_MES = String.raw`\d{1,2}/\d{1,2}(?:/(?:(?:19|20)\d{2}|\d{2}))?`;
const PRESERVAR = new RegExp([
  String.raw`\bprotocolo\s*${N_DE}(?:\d{1,3}(?:\.\d{3})+|\d{1,10})/(?:19|20)\d{2}${SEM_RESTO}${FIM}`,
  String.raw`R\$\s*[+-]?\s*(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{2})?${FIM}`,
  String.raw`${ISOLADO}${VALOR}(?:,\d{2}(?!\d)|(?:,\d{2})?\s*rea(?:is|l)\b)`,
  String.raw`(?<datas>${SOLTO}(?:${DIA_MES}(?:\s*-?\s*${DIA_MES})*(?!\s*[\p{Pd}−]\s*\d{4}(?!\d))${FIM}|(?:19|20)\d{2}-\d{2}-\d{2}(?!\d|[._-]\d)`
    + String.raw`|(?:\d{1,2}-\d{1,2}-|${ISOLADO}\d{1,2} \d{1,2} )(?:19|20)\d{2}${SEM_RESTO}${FIM}))`,
  String.raw`${SOLTO}(?:[01]?\d|2[0-3])(?::[0-5]\d(?::[0-5]\d)?|h(?:[0-5]\d)?)(?!\d)`,
  String.raw`${ISOLADO}(?!9\d{4}/)(?:\d{1,3}\.\d{3}|\d{1,5})/(?:19|20)\d{2}${SEM_RESTO}${FIM}`, // 99123/2021 pode ser celular
].join('|'), 'giu');
const datasExistem = (v) => (/^\d{4}/.test(v) ? [v] : v.match(/\d{1,2}([/ -])\d{1,2}(?:\1(?:\d{4}|\d{2}))?/g)).every((d) => {
  if (/^\d{4}/.test(d)) return dataValida(d);
  const [dia, mes, ano = '2024'] = d.split(/[/ -]/); // sem ano, vale um bissexto
  return dataValida(`${ano.length === 2 ? `20${ano}` : ano}-${mes.padStart(2, '0')}-${dia.padStart(2, '0')}`);
});

const semNumeros = (t) => t.replace(CNPJ, '[CNPJ]')
  .replace(CPF, (v) => (/^\d+$/.test(v) && !cpfValido(v) ? v : '[CPF]')) // 11 dígitos seguidos também podem ser celular
  .replace(PIS_RG, '[DADO]')
  .split(/(\d+(?:\.\d+)+)/u).map((v, i) => (i % 2 ? v : v.replace(BLOCO, (n) => {
    const d = n.replace(/\D/g, '');
    if (d.length < 8) return n;
    return TELEFONE.test(d) && !/^\d{5}-\d{3}$/.test(n) ? '[TELEFONE]' : '[DADO]'; // 5 + 3 é CEP
  }))).join('');

/** Troca os números que identificam alguém. O que se preserva não passa pelas regras de sigilo.js. */
function ocultarNumeros(texto) {
  let t = texto;
  for (const re of PROCESSOS) t = t.replace(re, PROCESSO_SOLTO);
  t = t.replace(CTPS, '[DADO]').replace(RG_COM_UF, '$1[DADO]').replace(RG_MINEIRO, '[DADO]');
  const mapa = novoMapa();
  const trocar = (parte) => ocultar(semNumeros(parte), mapa);
  let saida = '', pos = 0;
  for (const m of t.matchAll(PRESERVAR)) {
    if (m.groups.datas && !datasExistem(m[0])) continue;
    saida += trocar(t.slice(pos, m.index)) + m[0];
    pos = m.index + m[0].length;
  }
  return saida + trocar(t.slice(pos));
}

// ---------- nomes em texto livre ----------
const generica = (p) => COMUNS.has(p) || SOCIETARIOS.has(p) || /^\d+$/.test(p);
const ponte = (p) => PARTICULAS.has(p) || /^\p{L}$/u.test(p); // "da", "e" e inicial não são parte do nome, mas ligam duas
const chave = (escrita) => { const e = escrita.toLowerCase(); return e === 'março' ? e : dobrar(e); }; // com ç é sempre o mês
const APOSTROFO = /^ ?['’‘ʼ´`′] ?$/;
const palavras = (t) => [...t.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ escrita: m[0], p: chave(m[0]), ini: m.index, fim: m.index + m[0].length }));
/**
 * As partes de um nome. `ps`: as grafias da parte; "D'Ávila" é também "Davila" e "Ávila". `propria`: basta para dizer
 * quem é. O tipo societário é visto com o acento: "Sá" é sobrenome, "SA" não.
 */
function partesDe(nome) {
  const t = limpar(nome ?? '');
  const ps = palavras(t), partes = [];
  for (let i = 0; i < ps.length; i++) {
    const { p, escrita } = ps[i], prox = ps[i + 1];
    const entre = prox && t.slice(ps[i].fim, prox.ini);
    if (prox && (APOSTROFO.test(entre) || (entre === ' ' && /^\p{L}$/u.test(p) && !PARTICULAS.has(p)))) {
      partes.push({ ps: [p + prox.p, p, prox.p].filter((x) => !ponte(x)), societario: false, propria: true });
      i++;
    } else if (!ponte(p)) {
      const societario = SOCIETARIOS.has(escrita.toLowerCase());
      partes.push({ ps: [p], societario, propria: !generica(p) || (SOCIETARIOS.has(p) && !societario) });
    }
  }
  return partes;
}
// "marco" sem o ç é o mês só na data por extenso: "15 de marco", "marco de 2026"
const ehMes = (t, { p, ini, fim }) => p === 'marco' && (/(?<!\d)(?:[12]?\d|3[01])[º°o]? de $/i.test(t.slice(0, ini)) || /^ de (?:19|20)\d{2}(?!\d)/i.test(t.slice(fim)));

/** Máscara de uma chamada: conhece os clientes e contatos do escritório e os clientes de cada processo. */
export function criarMascara({ clientes, contatos, vinculos }) {
  const porId = new Map(clientes.map((c) => [c.id, c]));
  const contatoPorId = new Map(contatos.map((c) => [c.id, c]));
  const doProcesso = new Map();
  for (const v of vinculos) {
    if (!doProcesso.has(v.processo_id)) doProcesso.set(v.processo_id, []);
    doProcesso.get(v.processo_id).push(v.cliente_id);
  }
  const donos = new Map(); // parte do nome → quem tem
  const sozinhos = new Set(); // nome completo de uma palavra só
  const soComuns = new Map(); // primeira parte → razões sociais feitas só de palavras comuns: valem inteiras
  for (const pessoa of [...clientes, ...contatos]) {
    const partes = partesDe(pessoa.nome);
    for (const p of partes.flatMap((x) => x.ps)) {
      if (!donos.has(p)) donos.set(p, new Set());
      donos.get(p).add(pessoa);
    }
    const nucleo = partes.filter((x) => !x.societario);
    if (nucleo.length === 1 && nucleo[0].propria && nucleo[0].ps[0].length >= 3) sozinhos.add(nucleo[0].ps[0]);
    if (nucleo.length > 1 && nucleo.every((x) => !x.propria)) {
      const [primeira] = nucleo[0].ps;
      soComuns.set(primeira, [...soComuns.get(primeira) ?? [], nucleo.map((x) => x.ps[0])]);
    }
  }
  const soltasDe = (pessoas) => new Set(pessoas.flatMap((x) => partesDe(x?.nome)).filter((x) => x.propria).flatMap((x) => x.ps));
  const soltasDoProcesso = new Map(); // um processo pode ter centenas de clientes: calcula uma vez por chamada
  const soltasNoProcesso = (id) => {
    if (!soltasDoProcesso.has(id)) soltasDoProcesso.set(id, soltasDe((doProcesso.get(id) ?? []).map((c) => porId.get(c))));
    return soltasDoProcesso.get(id);
  };
  const mesmaPessoa = (a, b) => {
    if (a === b || (generica(a) && generica(b)) || !donos.has(a) || !donos.has(b)) return false;
    const [menor, maior] = [donos.get(a), donos.get(b)].sort((x, y) => x.size - y.size);
    for (const pessoa of menor) if (maior.has(pessoa)) return true;
    return false;
  };

  // as palavras do texto, com as duas de "D'Ávila" ou "Sant Ana" numa só quando a grafia unida é parte de algum nome
  function palavrasDoTexto(t) {
    const soltas = palavras(t), ps = [];
    for (let i = 0; i < soltas.length; i++) {
      const a = soltas[i], b = soltas[i + 1];
      const entre = b && t.slice(a.fim, b.ini);
      const unida = b && donos.has(a.p + b.p) && (APOSTROFO.test(entre) || (entre === ' ' && !PARTICULAS.has(a.p) && a.p.length + b.p.length >= 5));
      if (unida) i++;
      const grafias = (unida ? [a.p + b.p, a.p, b.p] : [a.p]).filter((p) => !ponte(p));
      ps.push({ ps: grafias, ini: a.ini, fim: unida ? b.fim : a.fim, mes: !unida && ehMes(t, a), par: unida && mesmaPessoa(a.p, b.p) });
    }
    return ps;
  }

  /** Nome completo ou duas partes vizinhas da mesma pessoa sempre saem; de quem está ligado ao registro, cada parte. */
  function trocarNomes(t, { clienteId, processoId, contatoId }) {
    const listas = [sozinhos, soltasDe([porId.get(clienteId), contatoPorId.get(contatoId)]), soltasNoProcesso(processoId)];
    const ps = palavrasDoTexto(t);
    const basta = (x) => x.par || (!x.mes && x.ps.some((p) => listas.some((l) => l.has(p))));
    const vizinha = (i) => i < ps.length && ps[i].ini - ps[i - 1].fim <= 3;
    const proxima = (i) => { // a parte vizinha, pulando "da", "e" e iniciais
      let j = i + 1;
      while (vizinha(j) && !ps[j].ps.length) j++;
      return vizinha(j) ? j : -1;
    };
    const par = (i, j) => ps[i].ps.some((a) => ps[j].ps.some((b) => mesmaPessoa(a, b)));
    const razaoInteira = (i) => {
      for (const nome of ps[i].ps.flatMap((p) => soComuns.get(p) ?? [])) {
        let j = i;
        for (let k = 1; j >= 0 && k < nome.length; k++) { j = proxima(j); if (j >= 0 && !ps[j].ps.includes(nome[k])) j = -1; }
        if (j < 0) continue;
        const fim = proxima(j);
        return fim >= 0 && ps[fim].ps.some((p) => SOCIETARIOS.has(p)) ? fim : j;
      }
      return -1;
    };
    const trechos = []; // os que se sobrepõem viram um só: vale sempre o mais longo
    for (let i = 0; i < ps.length; i++) {
      const j = proxima(i);
      let ate = j >= 0 && par(i, j) ? j : basta(ps[i]) ? i : razaoInteira(i);
      if (ate < 0) continue;
      // "Alfa Serviços Jurídicos Ltda": as palavras comuns que seguem são da mesma razão social
      for (let k = proxima(ate); k >= 0 && par(i, k); k = proxima(k)) ate = k;
      const ultimo = trechos.at(-1);
      if (ultimo && i <= ultimo.ate) ultimo.ate = Math.max(ultimo.ate, ate);
      else trechos.push({ de: i, ate });
    }
    let saida = '', pos = 0;
    for (const { de, ate } of trechos) {
      saida += `${t.slice(pos, ps[de].ini)}[NOME]`;
      pos = ps[ate].fim;
    }
    return saida + t.slice(pos);
  }

  return {
    /** Texto livre pronto para sair: limpo, sem nomes, processos, documentos e contatos, e curto. `ligado`: { clienteId, processoId, contatoId } do registro. */
    texto(t, ligado = {}) {
      const limpo = limpar(t ?? '').replace(/\p{Nd}/gu, (d) => d.normalize('NFKC'));
      if (!limpo) return null;
      // o e-mail sai antes: com o nome trocado no meio, ele deixa de parecer e-mail e o resto passaria
      const semEmail = limpo.replace(/[^\s@<>,;:()[\]]+@[^\s@<>,;:()[\]]+\.[^\s@<>,;:()[\]]+/g, '[EMAIL]');
      // a chave Pix aleatória e o CNPJ com letras também saem antes: seriam trocados aos pedaços
      const semPix = semEmail.replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, '[PIX]');
      const pronto = ocultarNumeros(trocarNomes(semCnpj(semPix), ligado));
      return pronto.length > MAX_TEXTO ? `${pronto.slice(0, MAX_TEXTO - 1)}…` : pronto;
    },
    /** Outros clientes com as mesmas iniciais: quem confere pelo código pode se confundir. */
    mesmasIniciais(clienteId) {
      const alvo = iniciais(porId.get(clienteId)?.nome);
      return alvo ? clientes.filter((c) => c.id !== clienteId && iniciais(c.nome) === alvo).map((c) => c.id) : [];
    },
  };
}

/** O texto traz um código da máscara? Gravar isso no Rito poria "cliente 12" no lugar do nome. */
export function temMarcador(t, { nomeCliente } = {}) {
  const s = limpar(t ?? '');
  if (/\[[A-Z]+(_\d+)?\]|\b(cliente|contato|processo)\s+\d+\b/i.test(s)) return true;
  const letras = iniciais(nomeCliente).split(' ').filter(Boolean).map((i) => i[0]);
  return letras.length > 1 && new RegExp(`(?<![\\p{L}.])${letras.map((l) => `${l}\\.`).join('\\s*')}`, 'iu').test(s);
}
