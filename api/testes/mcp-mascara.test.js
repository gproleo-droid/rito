// Máscara do MCP (src/mcp-mascara.js): cliente e processo viram código antes de a IA ver. Dados FICTÍCIOS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { digitoVerificador } from '../src/cnj.js';
import { rotuloCliente, rotuloContato, rotuloProcesso, criarMascara, nomeSemContato, temMarcador } from '../src/mcp-mascara.js';

const CNJ = `0001567-${digitoVerificador('0001567', '2024', '8', '16', '0014')}.2024.8.16.0014`;
const MARIA = { id: 12, nome: 'Maria da Silva Souza' };
const JOSE = { id: 13, nome: 'José Antônio Prado' };

test('rótulos', () => {
  assert.equal(rotuloCliente(MARIA), 'M. S. S. (cliente 12)');
  assert.equal(rotuloCliente({ id: 3, nome: 'Ana Bia Caio Davi Eva Fábio Gil' }), 'A. B. C. D. E. (cliente 3)');
  assert.equal(rotuloCliente({ id: 3, nome: '' }), 'cliente 3');
  assert.equal(rotuloCliente({ id: null, nome: 'x' }), null);
  assert.equal(rotuloCliente({ id: 3, nome: 'Posto 3 Irmãos' }), 'P. I. (cliente 3)', 'só palavra que começa com letra');
  assert.equal(rotuloCliente({ id: 3, nome: '3M' }), 'cliente 3');
  assert.equal(rotuloContato(7), 'Contato 7');
  assert.equal(rotuloProcesso(45), 'processo 45', 'só o código: final, ano e tribunal levariam ao processo público');
  assert.equal(rotuloProcesso(null), null);
});

// contato escrito dentro do nome, em formas variadas: o nome sem ele tem de ser o mesmo, com qualquer conteúdo
const CONTATOS = ['52998224725', '529.982.247-25', '529 982 247 25', '12.345.678', '12.345.678-X', '(41) 98765-4321', '+55 (41) 9 8765-4321', '41_98765_4321', '41/98765/4321', '4 1 9 8 7 6 5 4 3 2 1',
  '98765–4321', '9876 - 5432', '(98) (76) (54) (32)', '98,76,54,32', '９８７６５４３２', '98\u200b765432', 'otto@exemplo.test', 'otto.prado+x@exemplo.test', '<otto@exemplo.test>', 'otto @ exemplo.test', 'otto@exemplo', '12345678@exemplo.test'];
test('contato dentro do nome não muda o rótulo nem o nome que a busca compara', () => {
  for (const c of CONTATOS) {
    for (const nome of [`Oficina Prado ${c}`, `${c} Oficina Prado`, `Oficina ${c} Prado`, `Oficina Prado - ${c}`, `Oficina Prado (${c})`]) {
      assert.equal(nomeSemContato(nome), 'Oficina Prado', nome);
      assert.equal(rotuloCliente({ id: 3, nome }), 'O. P. (cliente 3)', nome);
    }
  }
  for (const nome of ['Loja 12345', 'Armazém 1234-567', 'Posto 3 Irmãos', 'Caf@ Central', "Joana D'Arc", 'Edifício 7 (Bloco 2)']) assert.equal(nomeSemContato(nome), nome);
  assert.equal(nomeSemContato('Joana D’Arc Sá‑Lima'), "Joana D'Arc Sá-Lima");
  assert.equal(nomeSemContato('Jose\u0301'), 'José');
});

const ESCRITORIO = { clientes: [MARIA, JOSE, { id: 5, nome: 'Padaria Pão Quente LTDA' }, { id: 6, nome: 'João Pedro Almeida Santos' }, { id: 8, nome: 'José Souza Filho' },
  { id: 9, nome: 'Construtora Aurora Empreendimentos Ltda' }, { id: 10, nome: 'Petrobras' }, { id: 14, nome: 'Posto 3 Irmãos' }, { id: 17, nome: 'Associação 7 de Setembro' }, { id: 18, nome: 'Paulo Sá' }],
contatos: [{ id: 7, nome: 'Carla Nunes' }, { id: 11, nome: 'Prazo' }, { id: 12, nome: 'Jurema' }],
vinculos: [{ processo_id: 45, cliente_id: 12 }, { processo_id: 45, cliente_id: 13 }] };

test('nomes: todo nome num texto vira [NOME], nunca o código de alguém', () => {
  const m = criarMascara(ESCRITORIO);
  for (const [t, esperado] of [
    ['Reunião com Maria da Silva Souza', 'Reunião com [NOME]'],
    ['JOSE ANTONIO PRADO assina', '[NOME] assina'],
    ['Café com Maria  Souza, às 9h', 'Café com [NOME], às 9h'],
    ['Souza, Maria: assinar', '[NOME]: assinar'],
    ['Maria S. Souza assina', '[NOME] assina'],
    ['Ligar para Carla Nunes', 'Ligar para [NOME]'],
    ['Ligar para Jurema', 'Ligar para [NOME]'], // o cadastro do contato só tem essa palavra: é o nome completo
    ['Ligar para João Pedro', 'Ligar para [NOME]'],
    ['Ligar para João Pedro Santos hoje', 'Ligar para [NOME] hoje'],
    ['João Almeida Santos e José Souza', '[NOME] e [NOME]'],
    ['Contrato da Padaria Pao Quente Ltda.', 'Contrato da [NOME].'],
    ['Contrato da Padaria Pão Quente', 'Contrato da [NOME]'],
    ['Vistoria Construtora Aurora', 'Vistoria [NOME]'],
    ['Reunião Petrobras', 'Reunião [NOME]'],
    ['Vistoria no Posto 3', 'Vistoria no [NOME]'],
    ['Maria pediu cópia', 'Maria pediu cópia'], // primeiro nome solto, sem ligação com o registro: limite conhecido
    ['João Silva ligou', 'João Silva ligou'], // partes de pessoas diferentes: é um terceiro desconhecido
    ['Prazo para contestar', 'Prazo para contestar'], // contato salvo como "Prazo" não apaga a palavra
    ['Audiência 7 de setembro', 'Audiência 7 de setembro'],
    ['Marianópolis e Mariana', 'Marianópolis e Mariana'],
  ]) assert.equal(m.texto(t), esperado, t);
  for (const e of ['maria.souza@exemplo.test', 'Maria@exemplo.test', 'joão.prado@exemplo.test']) {
    assert.equal(m.texto(`Sala 2, ${e}, térreo`, { clienteId: 12 }), 'Sala 2, [EMAIL], térreo', 'o nome dentro do e-mail não deixa o resto escapar');
  }
  assert.equal(m.texto(null), null);
  assert.equal(m.texto(''), null);
});

test('nomes: ligado ao registro, cada parte do nome sai', () => {
  const m = criarMascara(ESCRITORIO);
  for (const [t, ligado, esperado] of [
    ['reuniao com MARIA sobre acordo', { clienteId: 12 }, 'reuniao com [NOME] sobre acordo'],
    ['Souza da Silva pediu', { clienteId: 12 }, '[NOME] pediu'],
    ['Reunião com João Silva', { clienteId: 12 }, 'Reunião com João [NOME]'],
    ['Marianópolis e Mariana', { clienteId: 12 }, 'Marianópolis e Mariana'],
    ['Acordo com o Dr. Sá', { clienteId: 18 }, 'Acordo com o Dr. [NOME]'],
    ['Posto, 17 de setembro, 3 vias', { clienteId: 14 }, '[NOME], 17 de setembro, 3 vias'],
    ['Ata em 17 de setembro', { clienteId: 17 }, 'Ata em 17 de setembro'],
    // só o processo está ligado: valem todos os clientes dele
    ['Contestação da Maria', { processoId: 45 }, 'Contestação da [NOME]'],
    ['Maria e Antônio', { processoId: 45 }, '[NOME] e [NOME]'],
    ['Ouvir o Prado', { clienteId: 12, processoId: 45 }, 'Ouvir o [NOME]'],
    ['Contestação da Maria', { processoId: 46 }, 'Contestação da Maria'],
    ['Sala da Carla', { contatoId: 7 }, 'Sala da [NOME]'],
  ]) assert.equal(m.texto(t, ligado), esperado, t);
});

test('nomes: cliente com o nome dentro do nome de outro não é citado por engano', () => {
  const m = criarMascara({ clientes: [{ id: 12, nome: 'Ana Rosa Mendes' }, { id: 22, nome: 'Rosa Mendes' }], contatos: [], vinculos: [] });
  for (const ligado of [{ clienteId: 12 }, { clienteId: 22 }, {}]) {
    assert.equal(m.texto('Rosa Mendes', ligado), '[NOME]');
    assert.equal(m.texto('Ana Rosa Mendes', ligado), '[NOME]', 'vale o trecho mais longo');
    assert.equal(m.texto('Ana Rosa', ligado), '[NOME]');
  }
});

test('números: telefone, documento e processo somem em qualquer jeito de escrever', () => {
  const m = criarMascara({ clientes: [], contatos: [], vinculos: [] });
  const some = (lista, marca) => { for (const n of lista) assert.equal(m.texto(`Ligar ${n} hoje`), `Ligar [${marca}] hoje`, n); };
  some(['43912345678', '43 912345678', '43 9 12345678', '43 9 1234-5678', '43 9 1234 5678', '43 9 1234_5678', '(43) 9 1234-5678', '(43)912345678', '(43) 91234 5678', '43-91234-5678', '43/91234-5678', '43 - 91234 - 5678',
    '43–91234–5678', '043 91234-5678', '+55 43 91234-5678', '+55 (43) 9 1234-5678', '5543912345678', '55 43 912345678', '912345678', '91234-5678', '9 1234-5678', '9 1234 5678', '3321-4567', '3321 4567', '33214567',
    '43 3321-4567', '(43) 3321 4567', '4333214567', '４３９１２３４５６７８'], 'TELEFONE');
  some(['529.982.247-25', '52998224725', '529 982 247 25', '529 982 247-25', '529982247-25', '529.982.24725', '529-982-247-25', '529.982.247.25', '529.982.247/25', '111.222.333-44'], 'CPF');
  some(['11.222.333/0001-81', '11222333000181', '11 222 333 0001 81', '11222333/0001-81', '11.222.333.0001-81'], 'CNPJ');
  some([CNJ, CNJ.replace(/\D/g, ''), '0001567-00.2024.8.16.0014', CNJ.replace(/[.-]/g, ' '), CNJ.replace(/^0+/, ''), '0001567-89.2024', '1567-89.2024', '0001567-89.2024.8.16', '0001567.89.2024.8.16.0014'], 'PROCESSO');
  some(['123.45678.90-1', '12.345.678-9', '1.234.567-X', 'CTPS 12345 série 0012', 'CTPS nº 1234567/0012-PR', '86010-190', '4111 1111 1111 1111'], 'DADO');
  some(['123e4567-e89b-12d3-a456-426614174000'], 'PIX');
  assert.equal(m.texto('PIS 123.45678.90-1'), 'PIS [DADO]');
  // dado com a palavra antes, pelos detectores de sigilo.js
  for (const [t, dado] of [['OAB/PR 12.345', '12.345'], ['RG 1234567', '1234567'], ['ag. 1234 conta 56789-0', '56789']]) assert.ok(!m.texto(t).includes(dado), t);
});

test('números: o que parece data ou valor não deixa telefone nem documento passar', () => {
  const m = criarMascara({ clientes: [], contatos: [], vinculos: [] });
  for (const [t, esperado] of [
    ['43 91234-5678 17/12/2026', '[TELEFONE] 17/12/2026'],
    ['17-12-2026 43912345678', '17-12-2026 [TELEFONE]'],
    ['17/12/2026 15:00 (43) 91234-5678', '17/12/2026 15:00 [TELEFONE]'],
    ['11 9 1234 5678', '[TELEFONE]'], // DDD 11: "11 9 1234" seria uma data
    ['11 9 2012 5678', '[TELEFONE]'],
    ['11-9-2012-5678', '[TELEFONE]'],
    ['11/9/2012/5678', '[TELEFONE]'],
    ['43 99123/2021', '[TELEFONE]'],
    ['99123/2021', '[TELEFONE]'],
    ['9/2038 9236', '[TELEFONE]'],
    ['21/9/1967 - 7515', '[TELEFONE]'],
    [`Lei 14133/2021 ${CNJ}`, 'Lei 14133/2021 [PROCESSO]'],
    ['91234-5678,10', '[TELEFONE],10'],
    ['52998224725,10/12', '[CPF],10/12'],
    ['43 912345678 reais', '[TELEFONE] reais'],
    ['R$ 529.982.247-25', 'R$ [CPF]'],
    ['529.982.247-25/111.222.333-44', '[CPF]/[CPF]'],
    ['CPF 529.982.247-25h', 'CPF [CPF]h'],
  ]) assert.equal(m.texto(t), esperado, t);
});

test('números: data, hora, dinheiro, lei, sala e telefone com ponto continuam legíveis', () => {
  const m = criarMascara({ clientes: [], contatos: [], vinculos: [] });
  for (const t of ['Audiência 15/12/2026 às 15h30', 'Dia 2026-12-15, 14:00', 'De 15/12/2026 a 18/12/2026', '15/12/2026-18/12/2026', 'De 10/12 11/12 e 12/12', 'Acordo de R$ 12.345.678,90', 'Acordo de R$ 12345678', 'R$ 1.234.567 em 10x',
    'R$ 529.982.247,25', 'Custas 12345678,90', 'Lei 13.105/2015, art. 1.015', 'Lei 14133/2021', 'Sala 1203, 4º andar', 'Pagar 12345678 reais', 'Perícia 15/12/2026 16/12/2026', 'Protocolo 4321/2026',
    '43.91234.5678', '17/12/2026 15:00', '17 12 2026', '12_1500', 'processo 45']) assert.equal(m.texto(t), t);
});

test('nomes: grafia unida e separada por apóstrofo são o mesmo nome', () => {
  const textos = ['CLARA DAVILA', "Clara D'Ávila", 'Clara D’Ávila', 'Clara D´Ávila', 'Clara D Ávila', 'Clara Dávila'];
  for (const nome of ["Clara D'Ávila", 'Clara D’Ávila', 'Clara Dávila', 'Clara D Avila']) {
    const m = criarMascara({ clientes: [{ id: 1, nome }], contatos: [], vinculos: [] });
    for (const t of textos) {
      assert.equal(m.texto(`Ligar para ${t} hoje`), 'Ligar para [NOME] hoje', `${nome} / ${t}`);
      const sobrenome = t.slice(6);
      assert.equal(m.texto(`Ligar para ${sobrenome} hoje`, { clienteId: 1 }), 'Ligar para [NOME] hoje', `${nome} / ${sobrenome}`);
    }
    assert.equal(m.texto('Vistoria na casa da vila', { clienteId: 1 }), 'Vistoria na casa da vila', nome);
  }
  const m = criarMascara({ clientes: [{ id: 1, nome: 'Rita Santana' }, { id: 2, nome: "Beto Sant'Ana" }, { id: 3, nome: 'João Pedro Lima' }, { id: 4, nome: 'Joaopedro' }], contatos: [{ id: 5, nome: "D'Ávila" }], vinculos: [] });
  assert.equal(m.texto("Rita Sant'Ana com Beto Santana e Davila"), '[NOME] com [NOME] e [NOME]');
  assert.equal(m.texto('Ouvir João Pedro'), 'Ouvir [NOME]');
});

test('nomes: março é mês, Marco é gente', () => {
  const m = criarMascara({ clientes: [{ id: 1, nome: 'Marco Antunes' }], contatos: [{ id: 2, nome: 'Marco' }], vinculos: [] });
  for (const ligado of [{ clienteId: 1 }, {}]) {
    for (const t of ['Audiência 15 de março', 'Custas de MARÇO', 'Dia 1º de marco', 'Dia 15 de marco', 'Custas de marco de 2026']) assert.equal(m.texto(t, ligado), t);
    assert.equal(m.texto('Ligar para Marco', ligado), 'Ligar para [NOME]');
    assert.equal(m.texto('Dia 15 de Marco Antunes', ligado), 'Dia 15 de [NOME]');
  }
});

test('nomes: setor e termo de razão social não são apagados sozinhos', () => {
  const m = criarMascara({ clientes: [{ id: 1, nome: 'Alfa Serviços Jurídicos' }, { id: 2, nome: 'Beta Comércio e Transportes Ltda' }],
    contatos: [{ id: 1, nome: 'Recepção' }, { id: 2, nome: 'Financeiro' }], vinculos: [] });
  for (const t of ['Deixar na recepção', 'Falar com o financeiro', 'Contrato de serviços jurídicos', 'Nota de comércio e transportes']) {
    for (const ligado of [{}, { clienteId: 1 }, { clienteId: 2 }]) assert.equal(m.texto(t, ligado), t);
  }
  assert.equal(m.texto('Reunião Alfa Serviços'), 'Reunião [NOME]');
  assert.equal(m.texto('Reunião na Alfa', { clienteId: 1 }), 'Reunião na [NOME]');
});

test('números: CNPJ com letras, RG com estado, PIS e CTPS em outros formatos', () => {
  const m = criarMascara({ clientes: [{ id: 1, nome: 'ABC Ltda' }], contatos: [], vinculos: [] });
  for (const [t, esperado] of [
    ['12.ABC.345/01DE-35', '[CNPJ]'],
    ['12.abc.345/01de-35 às 14h', '[CNPJ] às 14h'],
    ['12.ABC.345/01DE – 35', '[CNPJ]'],
    ['CNPJ 12ABC34501DE35', 'CNPJ [CNPJ]'],
    ['CNPJ/MF sob o nº 12ABC34501DE99', 'CNPJ/MF sob o nº [CNPJ]'],
    ['Nota da 12ABC34501DE35', 'Nota da [CNPJ]'], // sem rótulo, pelo dígito verificador
    ['Pedido 12ABC34501DE99', 'Pedido 12ABC34501DE99'],
    ['CNPJ da filial nova 10', 'CNPJ da filial nova 10'],
    ['RG MG-12.345.678', 'RG [DADO]'],
    ['RG nº MG 12.345.678', 'RG nº [DADO]'],
    ['RG SSP/MG 1.234.567', 'RG [DADO]'],
    ['MG-12.345.678', '[DADO]'],
    ['PIS 123.45678.90 - 1', 'PIS [DADO]'],
    ['PIS 123.45678.90–1', 'PIS [DADO]'],
    ['CTPS nº 12.345, série 0012', '[DADO]'],
    ['CTPS número 12345 série 0012', '[DADO]'],
    ['CTPS: 12345, série: 0012', '[DADO]'],
    ['CTPS 12345 série 001-0/PR, entregar', '[DADO], entregar'],
    ['CTPS 529.982.247-25', 'CTPS [CPF]'],
    ['CTPS 12345 em 17/12/2026', '[DADO] em 17/12/2026'],
    ['CTPS 12345, 17/12/2026', '[DADO], 17/12/2026'],
  ]) assert.equal(m.texto(t), esperado, t);
});

test('números: protocolo com rótulo e ano fica; sem rótulo, some', () => {
  const m = criarMascara({ clientes: [], contatos: [], vinculos: [] });
  for (const t of ['Protocolo 123456/2026', 'Protocolo nº 12345678/2026', 'PROTOCOLO: 123.456/2026, retirar']) assert.equal(m.texto(t), t);
  for (const [t, esperado] of [['Ver 123456/2026', 'Ver [TELEFONE]'], ['Protocolo 12345678/3026', 'Protocolo [DADO]'], ['Protocolo 12345678', 'Protocolo [DADO]'],
    ['Protocolo 529.982.247-25', 'Protocolo [CPF]'], ['Protocolo 43912345678/2026', 'Protocolo [DADO]']]) assert.equal(m.texto(t), esperado, t);
});

test('marcador: reconhece o que a máscara produz', () => {
  for (const t of ['[CPF_1]', '[NOME]', 'Reunião com cliente 12', 'M. S. S. (cliente 12)', 'Contato 7', 'processo 45', 'Custas do [PROCESSO]', 'CTPS [DADO]', '[TELEFONE]']) assert.ok(temMarcador(t), t);
  for (const t of ['Reunião com cliente', 'Audiência às 15h', 'Processo trabalhista', '', null]) assert.ok(!temMarcador(t), String(t));
  // a IA só conhece as iniciais e tende a escrevê-las no título
  assert.ok(temMarcador('Reunião com M. S. S.', { nomeCliente: MARIA.nome }));
  assert.ok(temMarcador('Reunião com m.s.s.', { nomeCliente: MARIA.nome }));
  assert.ok(!temMarcador('Perícia no I.N.S.S.', { nomeCliente: MARIA.nome }));
});

test('texto escondido: caractere invisível não fura a máscara nem passa adiante', () => {
  const m = criarMascara({ clientes: [MARIA, { id: 15, nome: 'Marcos Santos Silva' }, { id: 16, nome: 'Ana Lima' }], contatos: [], vinculos: [] });
  assert.equal(m.texto('Reunião com Ma​ria da Silva Souza'), 'Reunião com [NOME]');
  assert.equal(m.texto('José e María da Silva Souza'), 'José e [NOME]', 'acento em caractere separado');
  assert.equal(m.texto('linha 1\nlinha 2'), 'linha 1 linha 2');
  assert.ok(m.texto('a'.repeat(900)).length <= 200);
  assert.ok(!m.texto(`${'a'.repeat(185)} Maria da Silva Souza`).includes('Maria'), 'o corte vem depois da máscara');
  assert.deepEqual(m.mesmasIniciais(12), [15]);
  assert.deepEqual(m.mesmasIniciais(16), []);
});

test('desempenho: 5 mil clientes e 300 textos em menos de 1 s', () => {
  const clientes = Array.from({ length: 5000 }, (_, i) => ({ id: i + 1, nome: `Pessoa${i} da Silva Sobrenome${i % 700}` }));
  const ini = performance.now();
  const m = criarMascara({ clientes, contatos: [], vinculos: [] });
  for (let i = 0; i < 300; i++) assert.match(m.texto(`Reunião com Pessoa${i * 7} da Silva Sobrenome${(i * 7) % 700} sobre o acordo`, { clienteId: i + 1 }), /^Reunião com \[NOME\] sobre/);
  const ms = performance.now() - ini;
  assert.ok(ms < 1000, `${Math.round(ms)} ms`);
});

test('desempenho: 300 clientes no mesmo processo e 500 textos em menos de 300 ms', () => {
  const clientes = Array.from({ length: 300 }, (_, i) => ({ id: i + 1, nome: `Pessoa${i} da Silva Sobrenome${i}` }));
  const m = criarMascara({ clientes, contatos: [], vinculos: clientes.map((c) => ({ processo_id: 1, cliente_id: c.id })) });
  const ini = performance.now();
  for (let i = 0; i < 500; i++) assert.equal(m.texto(`Ouvir Sobrenome${i % 300}`, { processoId: 1 }), 'Ouvir [NOME]');
  const ms = performance.now() - ini;
  assert.ok(ms < 300, `${Math.round(ms)} ms`);
});

test('razão social: sai inteira, mesmo feita só de palavras comuns', () => {
  const m = criarMascara({ clientes: [{ id: 1, nome: 'Comércio e Transportes Ltda' }, { id: 2, nome: 'Alfa Serviços Jurídicos Ltda' }], contatos: [{ id: 3, nome: 'Financeiro' }], vinculos: [] });
  for (const [t, esperado] of [
    ['Reunião com Comércio e Transportes Ltda', 'Reunião com [NOME]'],
    ['Reunião com COMERCIO E TRANSPORTES hoje', 'Reunião com [NOME] hoje'],
    ['Reunião com Alfa Serviços Jurídicos Ltda', 'Reunião com [NOME]'],
    ['Contrato Alfa Jurídicos', 'Contrato [NOME]'],
    ['Pagamento por serviços jurídicos', 'Pagamento por serviços jurídicos'],
    ['Transportes do financeiro', 'Transportes do financeiro'],
    ['Comércio, depois transportes', 'Comércio, depois transportes'],
  ]) assert.equal(m.texto(t), esperado, t);
});

test('CNPJ com letras escrito no nome não muda o rótulo nem a busca', () => {
  for (const doc of ['12.ABC.345/01DE-35', '12.abc.345/01de-35', 'CNPJ 12ABC34501DE35', 'CNPJ: 12.ABC.345/01DE-35', '12ABC34501DE35']) {
    assert.equal(rotuloCliente({ id: 1, nome: `Padaria Luz ${doc}` }), 'P. L. (cliente 1)', doc);
    assert.equal(nomeSemContato(`Padaria Luz ${doc}`), 'Padaria Luz', doc);
  }
});
