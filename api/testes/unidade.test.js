// Testes sem banco: número CNJ, prazos, movimentações, urgência e leitura da resposta do DataJud.
import { test } from 'node:test';
process.env.DATAJUD_INTERVALO_MS = '0';
process.env.DATAJUD_ESPERA_MS = '0';
process.env.DJEN_INTERVALO_MS = '0';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { lerNumeroCnj, indiceDataJud, digitoVerificador } from '../src/cnj.js';
import { calcularVencimento, feriadosNacionais, motivoNaoUtil } from '../src/datas.js';
import { classificar, sugerirPrazo, impressao } from '../src/movimentos.js';
import { ordenarRadar, classificarItem } from '../src/urgencia.js';
import { normalizar } from '../src/datajud.js';
import { fusoDaUF, fusoValido, instanteNoFuso, ufValida, UFS, FUSO_PADRAO } from '../src/fusos.js';
import { hoje } from '../src/datas.js';

test('número CNJ: confere o dígito verificador e acha o tribunal', () => {
  const ok = lerNumeroCnj('0000832-35.2018.4.01.3202'); // exemplo da wiki do DataJud
  assert.equal(ok.limpo, '00008323520184013202');
  assert.equal(ok.tribunal, 'trf1');
  assert.match(lerNumeroCnj('0000832-36.2018.4.01.3202').erro, /dígito verificador/);
  assert.match(lerNumeroCnj('123').erro, /20 dígitos/);
  // gera um número válido para cada segmento e confere o índice
  const num = (j, tr) => { const dv = digitoVerificador('1234567', '2024', j, tr, '0001'); return `1234567-${dv}.2024.${j}.${tr}.0001`; };
  assert.equal(lerNumeroCnj(num('8', '26')).tribunal, 'tjsp');
  assert.equal(lerNumeroCnj(num('8', '07')).tribunal, 'tjdft');
  assert.equal(lerNumeroCnj(num('5', '02')).tribunal, 'trt2');
  assert.equal(lerNumeroCnj(num('5', '00')).tribunal, 'tst');
  assert.equal(lerNumeroCnj(num('6', '07')).tribunal, 'tre-dft');
  assert.equal(lerNumeroCnj(num('9', '13')).tribunal, 'tjmmg');
  assert.equal(lerNumeroCnj(num('1', '00')).tribunal, null); // STF não está na API pública
  assert.equal(indiceDataJud(8, '19'), 'tjrj');
  assert.equal(indiceDataJud(4, '06'), 'trf6');
});

test('feriados nacionais móveis de 2026', () => {
  const f = feriadosNacionais(2026);
  assert.equal(f.get('2026-04-03'), 'Sexta-feira Santa');
  assert.equal(f.get('2026-02-16'), 'Carnaval');
  assert.equal(f.get('2026-06-04'), 'Corpus Christi');
  assert.ok(f.get('2026-11-20'));
});

test('prazo em dias úteis: pula feriado, fim de semana e o recesso de 20/12 a 20/01', () => {
  assert.equal(calcularVencimento('2026-04-01', 5), '2026-04-09'); // Sexta-feira Santa no meio
  assert.equal(calcularVencimento('2026-12-10', 15), '2027-02-02'); // atravessa a suspensão do art. 220
  assert.equal(calcularVencimento('2026-11-05', 10, { diasUteis: false }), '2026-11-16'); // cai em domingo/feriado → segunda
  assert.equal(calcularVencimento('2026-03-02', 1, { feriados: ['2026-03-03'] }), '2026-03-04'); // feriado local
  assert.equal(motivoNaoUtil('2027-01-05'), 'suspensão de prazos (CPC, art. 220)');
  assert.throws(() => calcularVencimento('2026-02-30', 5));
});

test('movimentação: relevância e prazo sugerido', () => {
  assert.deepEqual(classificar({ nome: 'Intimação' }), { relevante: true, tipo: 'intimacao' });
  assert.equal(classificar({ nome: 'Conclusão', complementos: [{ nome: 'para decisão' }] }).relevante, false);
  assert.equal(classificar({ nome: 'Audiência', complementos: [{ nome: 'designada' }] }).relevante, true);
  assert.equal(classificar({ nome: 'Audiência', complementos: [{ nome: 'realizada' }] }).relevante, false);
  assert.equal(classificar({ nome: 'Trânsito em julgado' }).tipo, 'transito');
  assert.equal(sugerirPrazo({ nome: 'Intimação' }, { segmento: 8 }).dias, 15);
  assert.equal(sugerirPrazo({ nome: 'Intimação' }, { segmento: 5 }).dias, 5);
  assert.equal(sugerirPrazo({ nome: 'Sentença' }, { segmento: 5 }).dias, 8);
  assert.equal(sugerirPrazo({ nome: 'Julgamento' }, { segmento: 4, grau: 'JE' }).dias, 10);
  assert.equal(sugerirPrazo({ nome: 'Remessa' }, { segmento: 8 }), null);
  const a = { grau: 'G1', data_hora: '2026-01-01T10:00:00.000Z', codigo: 1, nome: 'X', complementos: [{ codigo: 1, valor: 2, nome: 'a' }] };
  assert.equal(impressao(a), impressao({ ...a }));
  assert.notEqual(impressao(a), impressao({ ...a, nome: 'Y' }));
});

test('urgência: níveis e ordem do Radar', () => {
  const hoje = '2026-12-07';
  const agora = Date.parse('2026-12-07T15:00:00Z');
  const h = (horas) => new Date(agora - horas * 3600000).toISOString();
  const itens = [
    { id: 'doc', tipo: 'documento', ate: '2026-12-20', pedido_em: h(1) },
    { id: 'p5', tipo: 'prazo', vencimento: '2026-12-12' },
    { id: 'lead30', tipo: 'lead', ultima_entrada_em: h(30) },
    { id: 'lead1', tipo: 'lead', ultima_entrada_em: h(1) },
    { id: 'pVencido', tipo: 'prazo', vencimento: '2026-12-04' },
    { id: 'tarefa', tipo: 'tarefa', vencimento: '2026-12-06' },
    { id: 'pHoje', tipo: 'prazo', vencimento: '2026-12-07' },
    { id: 'mov', tipo: 'movimentacao', relevante: true, nome_tipo: 'Intimação', detectada_em: h(3) },
    { id: 'pAmanha', tipo: 'prazo', vencimento: '2026-12-08' },
  ];
  const r = ordenarRadar(itens, { hoje, agora });
  assert.deepEqual(r.map((i) => i.id), ['pVencido', 'pHoje', 'tarefa', 'lead30', 'mov', 'pAmanha', 'p5', 'doc']);
  assert.equal(r.find((i) => i.id === 'pVencido').motivo, 'vencido há 3 dias');
  assert.equal(r.find((i) => i.id === 'lead30').motivo, 'sem resposta há 30 h');
  assert.equal(r.find((i) => i.id === 'p5').urgencia, 'baixa');
  // lead com menos de 2 h não entra
  assert.equal(r.find((i) => i.id === 'lead1'), undefined);
  // limites do escritório mudam a classificação
  assert.equal(classificarItem({ tipo: 'prazo', vencimento: '2026-12-12' }, { hoje, agora, limites: { prazo_dias_media: 5 } }).nivel, 'media');
  // documento ligado a prazo que vence em 1 dia é crítico
  assert.equal(classificarItem({ tipo: 'documento', ate: '2026-12-20', prazo_vencimento: '2026-12-08' }, { hoje, agora }).nivel, 'critica');
});

test('DataJud: lê a resposta real do exemplo da wiki', () => {
  const resposta = JSON.parse(fs.readFileSync(new URL('./amostras/datajud-trf1-exemplo-wiki.json', import.meta.url)));
  const d = normalizar(resposta.hits.hits.map((h) => h._source));
  assert.equal(d.encontrado, true);
  assert.equal(d.classe, 'Procedimento do Juizado Especial Cível');
  assert.equal(d.grau, 'JE');
  assert.equal(d.data_ajuizamento, '2018-10-29');
  assert.equal(d.movimentos.length, 43);
  assert.ok(d.movimentos.every((m, i, a) => i === 0 || a[i - 1].data_hora <= m.data_hora), 'em ordem cronológica');
  assert.equal(normalizar([]).encontrado, false);
  // formato compacto de data de alguns tribunais
  const compacto = normalizar([{ dataAjuizamento: '20190219120925', movimentos: [{ nome: 'Distribuição', dataHora: '20190219120925' }] }]);
  assert.equal(compacto.data_ajuizamento, '2019-02-19');
  assert.equal(compacto.movimentos[0].data_hora, '2019-02-19T15:09:25.000Z');
});

test('DataJud: resposta vazia com shards falhando é falha temporária, não "não encontrado"', async () => {
  const { consultarProcesso, ErroDataJud } = await import('../src/datajud.js');
  const resposta = (status, corpo) => async () => new Response(JSON.stringify(corpo), { status });
  const op = { chave: 'x' };
  // visto ao vivo: 200, 6 de 7 shards falharam, 0 resultados
  await assert.rejects(consultarProcesso('00008323520184013202', 'trf1', { ...op, fetchFn: resposta(200, { timed_out: false, _shards: { total: 7, failed: 6 }, hits: { hits: [] } }) }),
    (e) => e instanceof ErroDataJud && e.temporario && /incompleto/.test(e.message));
  await assert.rejects(consultarProcesso('00008323520184013202', 'trf1', { ...op, fetchFn: resposta(429, { error: { caused_by: { type: 'es_rejected_execution_exception' } } }) }),
    (e) => e instanceof ErroDataJud && e.temporario);
  await assert.rejects(consultarProcesso('00008323520184013202', 'trf1', { ...op, fetchFn: resposta(401, {}) }),
    (e) => e instanceof ErroDataJud && !e.temporario);
  // tudo certo e vazio: aí sim, não encontrado
  assert.deepEqual(await consultarProcesso('00008323520184013202', 'trf1', { ...op, fetchFn: resposta(200, { _shards: { total: 7, failed: 0 }, hits: { hits: [] } }) }), []);
});

test('DJEN: data de publicação e prazo sugerido da intimação', async () => {
  const { dataPublicacao } = await import('../src/intimacoes.js');
  const { sugerirPrazoIntimacao } = await import('../src/rotas-intimacoes.js');
  const { normalizarComunicacao } = await import('../src/djen.js');
  assert.equal(dataPublicacao('2026-12-04'), '2026-12-07'); // sexta → segunda
  assert.equal(dataPublicacao('2026-04-02'), '2026-04-06'); // quinta antes da Sexta-feira Santa → segunda
  const trab = { numero_limpo: '00000012220265010001', tipo_comunicacao: 'Intimação', tipo_documento: 'Notificação', nome_orgao: '1ª Vara do Trabalho' };
  assert.equal(sugerirPrazoIntimacao(trab).dias, 5, 'notificação trabalhista: 5 dias e aviso para conferir');
  assert.equal(sugerirPrazoIntimacao({ ...trab, tipo_documento: 'Sentença' }).dias, 8);
  assert.equal(sugerirPrazoIntimacao({ numero_limpo: '00000025420268190001', tipo_comunicacao: 'Intimação', tipo_documento: 'Decisão', nome_orgao: 'Juizado Especial Adjunto Cível' }).dias, 5);
  const civel = { numero_limpo: '00008323520184013202', tipo_comunicacao: 'Intimação', tipo_documento: 'Despacho', nome_orgao: 'Vara Federal' };
  assert.equal(sugerirPrazoIntimacao(civel).dias, 5);
  const jec = { numero_limpo: '00008323520184013202', tipo_comunicacao: 'Intimação', tipo_documento: 'Sentença', nome_orgao: 'Juizado Especial Federal' };
  assert.equal(sugerirPrazoIntimacao(jec).dias, 10);
  const c = normalizarComunicacao({ id: 5, numero_processo: '00008323520184013202', data_disponibilizacao: '2026-12-01', link: 'javascript:alert(1)',
    destinatarioadvogados: [{ advogado: { nome: 'X', numero_oab: '1', uf_oab: 'SP' } }] });
  assert.equal(c.numero_cnj, '0000832-35.2018.4.01.3202');
  assert.equal(c.link, null, 'link que não é http(s) é descartado');
  assert.deepEqual(c.advogados, [{ nome: 'X', numero_oab: '1', uf_oab: 'SP' }]);
});

test('DJEN: baixa a certidão em PDF pelo hash e recusa o que não é PDF', async () => {
  const { baixarCertidao, ErroDjen } = await import('../src/djen.js');
  const pdf = Buffer.from('%PDF-1.4\n% certidão fictícia\n%%EOF\n');
  const chamadas = [];
  const resp = (status, corpo, tipo = 'application/pdf') => async (url) => { chamadas.push(url); return new Response(corpo, { status, headers: { 'Content-Type': tipo } }); };
  const ok = await baixarCertidao('h9001', { fetchFn: resp(200, pdf) });
  assert.equal(ok.mime, 'application/pdf');
  assert.equal(ok.tamanho, pdf.length);
  assert.match(ok.sha256, /^[0-9a-f]{64}$/);
  assert.ok(chamadas[0].endsWith('/api/v1/comunicacao/h9001/certidao'), chamadas[0]);
  // 404 = definitivo; corpo que não é PDF = recusa (nunca arquiva página de erro); sem hash = erro de entrada
  await assert.rejects(baixarCertidao('h1', { fetchFn: resp(404, '') }), (e) => e instanceof ErroDjen && !e.temporario);
  await assert.rejects(baixarCertidao('h1', { fetchFn: resp(200, '<html>erro</html>', 'text/html') }), (e) => e instanceof ErroDjen);
  await assert.rejects(baixarCertidao('', { fetchFn: resp(200, pdf) }), (e) => e instanceof ErroDjen && !e.temporario);
});

test('webhooks: recusa endereço interno; assinatura HMAC com carimbo de tempo', async () => {
  const { ipInterno, assinar } = await import('../src/webhooks.js');
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.9', '192.168.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) assert.equal(ipInterno(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '2001:4860:4860::8888']) assert.equal(ipInterno(ip), false, ip);
  assert.match(assinar('whsec_x', 1700000000, '{"a":1}'), /^t=1700000000,v1=[0-9a-f]{64}$/);
});

test('nome monitorado: publicações juntadas por processo, com o polo do cliente', async () => {
  const { agruparPorProcesso } = await import('../src/termos.js');
  const g = agruparPorProcesso([
    { numero_processo: '00000012220265010001', data_disponibilizacao: '2026-11-03', siglaTribunal: 'TRT1', tipoDocumento: 'Notificação', destinatarios: [{ nome: 'Ré Exemplo Ltda', polo: 'P' }, { nome: 'José Exemplo', polo: 'A' }] },
    { numero_processo: '00000012220265010001', data_disponibilizacao: '2026-11-20', siglaTribunal: 'TRT1', tipoDocumento: 'Decisão', destinatarios: [{ nome: 'JOSÉ EXEMPLO', polo: 'A' }] },
    { numero_processo: '123', data_disponibilizacao: '2026-11-20' },
  ], 'Jose Exemplo');
  assert.equal(g.length, 1);
  assert.deepEqual([g[0].polo, g[0].publicacoes, g[0].primeira_data, g[0].ultima_data, g[0].tipo_documento], ['A', 2, '2026-11-03', '2026-11-20', 'Decisão']);
});

test('webhook: IPv6 entre colchetes, IPv4 mapeado em hexadecimal e faixas reservadas são internos', async () => {
  const { ipInterno } = await import('../src/webhooks.js');
  for (const ip of ['[::1]', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '64:ff9b::a00:1', '2002:7f00:1::', '198.18.0.1', '192.0.0.1', 'fc00::1', 'nao-e-ip']) assert.equal(ipInterno(ip), true, ip);
  for (const ip of ['8.8.8.8', '2001:4860:4860::8888', '::ffff:808:808']) assert.equal(ipInterno(ip), false, ip);
  const { validarUrl } = await import('../src/webhooks.js');
  assert.throws(() => validarUrl('https://[::1]:8443/x'), /interno/);
  assert.throws(() => validarUrl('https://[::ffff:a9fe:a9fe]/x'), /interno/);
});

test('prazo de intimação entre 07/01 e 20/01: publica no dia útil seguinte e conta a partir de 21/01 (CPC, art. 220)', async () => {
  const { dataPublicacao } = await import('../src/intimacoes.js');
  const { calcularVencimento } = await import('../src/datas.js');
  assert.equal(dataPublicacao('2027-01-11'), '2027-01-12', 'expediente volta em 07/01');
  assert.equal(calcularVencimento('2027-01-12', 1), '2027-01-21', '1º dia contado é 21/01');
  assert.equal(dataPublicacao('2026-12-22'), '2027-01-07', 'no recesso forense (20/12 a 06/01) não há publicação');
  assert.equal(dataPublicacao('2026-12-04'), '2026-12-07', 'sexta → segunda');
});

test('publicação da intimação respeita o calendário do tribunal (recesso de junho em PE) e o recesso forense', async () => {
  const { dataPublicacao } = await import('../src/intimacoes.js');
  const mapa = new Map([['2026-06-22', { tipo: 'feriado', descricao: 'Corpus Christi (transferido)' }], ['2026-06-23', { tipo: 'recesso', descricao: 'recesso' }],
    ['2026-06-24', { tipo: 'feriado', descricao: 'São João' }], ...['25', '26', '29', '30'].map((d) => [`2026-06-${d}`, { tipo: 'recesso', descricao: 'recesso' }]),
    ['2026-06-04', { tipo: 'ponto_facultativo', descricao: 'Corpus Christi (expediente normal)' }]]);
  const tjpe = { mapa, anos: new Set([2026]) };
  assert.equal(dataPublicacao('2026-06-19', [], tjpe), '2026-07-01', 'pula o recesso de junho do TJPE');
  assert.equal(dataPublicacao('2026-06-19'), '2026-06-22', 'sem calendário: lista genérica');
  assert.equal(dataPublicacao('2026-06-03', [], tjpe), '2026-06-04', 'ponto facultativo tem expediente');
});

test('fuso por estado (Lei 12.876/2013): AC em UTC-5, MT/MS/RO/RR/AM em UTC-4, o resto em Brasília', () => {
  assert.equal(UFS.length, 27);
  assert.equal(fusoDaUF('AC'), 'America/Rio_Branco');
  for (const uf of ['AM', 'RO', 'RR', 'MT', 'MS']) assert.notEqual(fusoDaUF(uf), FUSO_PADRAO, uf);
  for (const uf of UFS.filter((u) => !['AC', 'AM', 'RO', 'RR', 'MT', 'MS'].includes(u))) assert.equal(fusoDaUF(uf), FUSO_PADRAO, uf);
  assert.equal(fusoDaUF('XX'), FUSO_PADRAO);
  assert.equal(ufValida('sp'), false); // só sigla em maiúsculas
  assert.ok(fusoValido('America/Rio_Branco'));
  assert.equal(fusoValido('Marte/Olimpo'), false);
  assert.equal(fusoValido(42), false);
});

test('"hoje" muda de dia conforme o fuso do escritório', () => {
  const instante = new Date('2026-12-08T02:30:00Z'); // 23h30 em Brasília (dia 7), 21h30 em Rio Branco (dia 7), 22h30 em Manaus
  assert.equal(hoje(instante, 'America/Sao_Paulo'), '2026-12-07');
  assert.equal(hoje(instante, fusoDaUF('AC')), '2026-12-07');
  const outro = new Date('2026-12-08T03:30:00Z'); // 00h30 em Brasília (dia 8), 22h30 em Rio Branco (dia 7)
  assert.equal(hoje(outro, 'America/Sao_Paulo'), '2026-12-08');
  assert.equal(hoje(outro, fusoDaUF('AC')), '2026-12-07');
  assert.equal(hoje(outro, fusoDaUF('MT')), '2026-12-07');
});

test('jurimetria: mediana de valores (par e ímpar), ignora nulos', async () => {
  const { mediana } = await import('../src/jurimetria.js');
  assert.equal(mediana([]), null);
  assert.equal(mediana([5]), 5);
  assert.equal(mediana([3, 1, 2]), 2); // ímpar, desordenado
  assert.equal(mediana([1, 2, 3, 4]), 2.5); // par: média dos dois do meio
  assert.equal(mediana([10, null, undefined, NaN, 20, 30]), 20); // só os três números
});

test('jurimetria: fatia (porcentagem com uma casa, 0 quando o total é 0)', async () => {
  const { fatia } = await import('../src/jurimetria.js');
  assert.equal(fatia(1, 0), 0);
  assert.equal(fatia(0, 10), 0);
  assert.equal(fatia(1, 3), 33.3);
  assert.equal(fatia(2, 2), 100);
});

test('jurimetria: concentração devolve topo anônimo e a parcela do topo, sem identificar ninguém', async () => {
  const { concentracaoTop } = await import('../src/jurimetria.js');
  const c = concentracaoTop([10, 50, 30, 5, 3, 2], 3); // total 100; topo 3 = 50+30+10 = 90
  assert.equal(c.entidades, 6);
  assert.equal(c.total, 100);
  assert.equal(c.top.length, 3);
  assert.deepEqual(c.top[0], { posicao: 1, valor: 50, parcela: 50 });
  assert.deepEqual(c.top[1], { posicao: 2, valor: 30, parcela: 30 });
  assert.equal(c.parcela_top, 90);
  assert.ok(!JSON.stringify(c).toLowerCase().includes('cliente'), 'não traz identificação');
  const vazio = concentracaoTop([]);
  assert.deepEqual([vazio.entidades, vazio.total, vazio.top.length, vazio.parcela_top], [0, 0, 0, 0]);
});

test('fuso: data e hora do escritório viram o instante certo', () => {
  assert.equal(instanteNoFuso('2026-12-17', '15:00', 'America/Rio_Branco'), '2026-12-17T20:00:00.000Z');
  assert.equal(instanteNoFuso('2026-12-17', '15:00', 'America/Sao_Paulo'), '2026-12-17T18:00:00.000Z');
  assert.equal(instanteNoFuso('2018-11-04', '15:00', 'America/Sao_Paulo'), '2018-11-04T17:00:00.000Z', 'primeiro dia do horário de verão');
  for (const [d, h] of [['2026-12-17', '25:00'], ['2026-12-17', '9:00'], ['2026-02-30', '10:00'], ['17/12/2026', '10:00'], [undefined, '10:00']]) {
    assert.throws(() => instanteNoFuso(d, h, 'America/Sao_Paulo'), (e) => e.status === 400, `${d} ${h}`);
  }
});
