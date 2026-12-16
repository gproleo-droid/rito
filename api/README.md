# Rito API

API do painel do escritório: **Radar** (tela inicial), **monitoramento de processos** pelo DataJud (CNJ) e
**intimações do DJEN** (por OAB da equipe e por processo), **WhatsApp** com assistente de IA gratuita, mais o
básico que eles usam (clientes, prazos, tarefas, leads, documentos pendentes, equipe).

Node.js 24+ (o `node:sqlite` com busca FTS5 da legislação), sem framework, uma dependência (`pg`) e duas opcionais para o WhatsApp de verdade (`baileys`, `qrcode`). PostgreSQL 15+ com **Row Level Security**: cada escritório só
enxerga as próprias linhas, e a checagem é feita pelo banco, não só pelo código.

## Rodar no seu computador (sem instalar Postgres)

```sh
cd api
npm install
cp .env.example .env          # preencha DATAJUD_API_KEY (chave pública da wiki do DataJud)
# no .env, para o banco local:
#   DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres?sslmode=disable
#   DB_PAPEL=rito_app
#   PG_MAX_CONEXOES=1
npm run banco-local           # terminal 1: Postgres (PGlite) gravando em api/.banco-local
npm start                     # terminal 2: API em http://127.0.0.1:3000 (aplica as migrações sozinha)
npm test                      # testes (sobem um banco em memória e um DataJud simulado)
```

**Painel de teste:** com a API no ar, abra `http://127.0.0.1:<PORT>/`. É uma página só (`hud/index.html`, sem
dependências) para criar um escritório de teste, ver o Radar, cadastrar processos e OABs, abrir intimações, calcular
prazos, conectar o WhatsApp pelo QR, conversar pelo **celular simulado** e fazer chamadas livres. O botão "Popular com dados fictícios" enche o Radar. Não é o front do produto: o
servidor só entrega a página fora de produção (`NODE_ENV=production` ou `HUD=0` desligam) e só para quem está na
própria máquina (sem proxy no meio); `HUD=1` libera para a rede local (ex.: testar no celular).

Em produção, use um PostgreSQL de verdade (Supabase, Neon, servidor próprio). A aplicação **não** pode conectar
como dona das tabelas nem como superusuário (a RLS não vale para eles): use `DB_PAPEL` com um papel sem privilégios.

No PostgreSQL de verdade, o usuário da conexão (dono das tabelas, que roda as migrações) precisa de **BYPASSRLS**, porque as
tabelas usam FORCE ROW LEVEL SECURITY: `ALTER ROLE rito_dono BYPASSRLS;` (como superusuário). O `DB_PAPEL` da aplicação,
por exemplo `rito_app` (NOLOGIN, membro do dono: `GRANT rito_app TO rito_dono`), **não** tem esse poder; é ele que atende as
requisições.

## Convenções

- JSON em `/api/...`. Escrita (`POST/PUT/PATCH/DELETE`) só com `Content-Type: application/json` (proteção contra
  formulário de outro site).
- Login por cookie `rito_sessao` (HttpOnly, SameSite=Lax). Front em outra origem: `CORS_ORIGENS` e
  `fetch(..., { credentials: 'include' })`.
- Erro: `{ "erro": "mensagem para a tela" }` com o status certo (400, 401, 403, 404, 409, 415, 429).
- Datas: `AAAA-MM-DD`. Data e hora: ISO 8601 em UTC (`2026-12-06T17:05:00.000Z`).
- Papéis: `dono` (responsável: tudo), `advogado`, `estagiario` e `secretaria`. A secretaria **não** vê o conteúdo de
  processos, movimentações nem prazos (o servidor tira esses campos). O estagiário lê o conteúdo jurídico, mas não
  pratica ato de advogado (criar/cumprir prazo, cadastrar ou arquivar processo, OAB, resumo ao cliente, compartilhar).
- **Quais processos cada um vê** (aplicado pelo banco, RLS, `migracoes/008`): o dono vê todos; cada advogado ou
  estagiário vê **todos** ou só os **selecionados** pelo dono (estagiário começa em "selecionados"), mais os processos de
  que é responsável e os que outro advogado **compartilhou** com ele. Processo escondido some de toda rota, com as
  movimentações, intimações, prazos, documentos e compromissos ligados a ele.

## Rotas

### Conta
| | |
|---|---|
| `GET /api/auth/estado` | `{ primeira_conta, cadastro }`: o painel mostra o passo a passo só enquanto não há escritório |
| `POST /api/auth/cadastro` | `{ escritorio, nome, email, senha, oab? }` cria o primeiro escritório e o dono, já logado (depois fecha) |
| `POST /api/auth/entrar` | `{ email, senha }` |
| `POST /api/auth/sair` | |
| `GET /api/eu` | usuário, escritório e permissões |
| `POST /api/eu/senha` | `{ atual, nova }` |
| `GET /api/equipe` · `POST /api/equipe` | dono cadastra `{ nome, email, papel: advogado\|estagiario\|secretaria, acesso_processos?: todos\|selecionados, oab? }`; volta `senha_provisoria` |
| `PATCH /api/equipe/:id` | dono muda `papel`, `acesso_processos` ou `ativo` (desativar derruba as sessões) |
| `GET /api/equipe/:id/processos` · `PUT /api/equipe/:id/processos` | dono vê e escolhe `{ processo_ids: [...] }` que a pessoa enxerga no modo "selecionados" |
| `POST /api/processos/:id/compartilhar` | `{ usuario_id, mensagem? }` advogado manda o processo para outro advogado (os dois passam a ver; aparece no Radar de quem recebe) |
| `DELETE /api/processos/:id/compartilhar/:uid` · `GET /api/processos/:id/acessos` | desfazer (quem compartilhou, quem recebeu ou o dono) · quem vê o processo e por quê |
| `POST /api/compartilhamentos/:processoId/visto` | tira o aviso do Radar (abrir o processo também tira) |
| `GET /api/ajustes` · `PUT /api/ajustes` | limites do Radar, `feriados` locais (`["2026-01-25"]`) usados na contagem de prazos, `uf` do escritório (`"AC"`) e `fuso` (`"America/Rio_Branco"`). Sem `fuso`, vale o da `uf` (Lei 12.876/2013: AC em UTC-5; AM, MT, MS, RO e RR em UTC-4; o resto em Brasília); sem `uf`, o do servidor (`APP_TIMEZONE`). Hoje o fuso do escritório define o "hoje" do Radar. `null` apaga. Município do AM a oeste da linha Tabatinga–Porto Acre (UTC-5) e Fernando de Noronha (UTC-2) escolhem o `fuso` à mão |

### Radar
| | |
|---|---|
| `GET /api/radar?de=eu\|todos&dias=7&tipos=prazo,intimacao,movimentacao,tarefa,whatsapp,lead,documento,processo` | itens já em ordem de urgência |
| `GET /api/radar/resumo` | só os números (para o sino) |

Cada item: `{ id: "prazo:41", tipo, urgencia: critica|alta|media|baixa, motivo: "vence hoje", quando, titulo,
cliente, processo, responsavel, acoes }`. O front **não** reordena. A regra está em `src/urgencia.js`; os limites
(2 h, 24 h, 48 h...) mudam em `/api/ajustes`.

### Processos e monitoramento
| | |
|---|---|
| `POST /api/processos` | `{ numero_cnj, cliente_ids?, polo?, responsavel_id?, anotacoes? }`. Confere o dígito verificador, descobre o tribunal e responde **na hora**; a 1ª consulta ao DataJud roda em segundo plano |
| `GET /api/processos/:id` | acompanhe `monitoramento.sincronizando` (true enquanto consulta) |
| `GET /api/processos?cliente=&responsavel=eu&tribunal=&monitorado=&busca=` | lista (com quantas movimentações novas) |
| `PATCH /api/processos/:id` | `anotacoes`, `responsavel_id`, `monitorar` |
| `DELETE /api/processos/:id` | arquiva (para de monitorar, guarda o histórico) |
| `POST /api/processos/:id/clientes` · `DELETE /api/processos/:id/clientes/:cid` | vincular clientes |
| `POST /api/processos/:id/sincronizar` | botão "Atualizar": `202`, consulta em segundo plano (1 vez a cada 5 min) |
| `POST /api/processos/importar` | `{ numeros: [...] }` ou `{ texto }` (cola uma lista); a rotina faz as consultas |
| `GET /api/processos/:id/movimentacoes` | linha do tempo, com `nova`, `relevante`, `tipo` e `prazo_sugerido` |
| `POST /api/processos/:id/movimentacoes/vistas` | marca todas como vistas |
| `POST /api/movimentacoes/:id/vista` | marca uma como vista |
| `POST /api/movimentacoes/:id/prazo` | cria prazo a partir dela (`{ dias?, dias_uteis?, inicio?, descricao? }`; sem nada, usa a sugestão) |
| `GET /api/monitoramento` | quantos monitorados, falhas, não encontrados, última rodada |

### Intimações (DJEN)
| | |
|---|---|
| `GET/POST /api/oabs` | `{ oab: "123456/SP" }` (ou `numero` + `uf`). 1ª consulta: últimos 30 dias, em segundo plano; só as dos últimos 5 dias entram como novas |
| `DELETE /api/oabs/:id` · `POST /api/oabs/:id/consultar` | parar de monitorar · consultar agora (`202`) |
| `GET /api/intimacoes?novas=1&processo=&oab=&sem_processo=1&desde=` | lista com resumo do texto |
| `GET /api/intimacoes/:id` | texto completo, link oficial, `prazo_sugerido` (com `inicio` = data de publicação) e `tem_certidao` |
| `GET /api/intimacoes/:id/certidao` | baixa a **certidão oficial em PDF** da comunicação (CNJ) e a arquiva; depois serve o arquivo |
| `POST /api/intimacoes/:id/lida` · `POST /api/intimacoes/lidas` `{ ids? }` | marcar como lida |
| `POST /api/intimacoes/:id/prazo` | cria o prazo contando da **publicação** (1º dia útil após a disponibilização) |
| `POST /api/intimacoes/:id/cadastrar-processo` | intimação de processo que o escritório ainda não tinha: cadastra e passa a monitorar |

### WhatsApp
| | |
|---|---|
| `GET /api/whatsapp` | conexão (`situacao`, número, `qr_png` enquanto espera a leitura) e se o assistente está ligado |
| `POST /api/whatsapp/qr/iniciar` | **login**: devolve o QR (imagem em `qr_png`). Só o dono |
| `POST /api/whatsapp/qr/consultar` | o front chama a cada 2 s até `status: "conectado"` (ou `expirado`: gere outro) |
| `POST /api/whatsapp/sair` | desconecta no WhatsApp e apaga a sessão salva |
| `PATCH /api/whatsapp` | `{ ia_ligada }`: liga/desliga o assistente para todos os clientes |
| `GET /api/whatsapp/conversas?aguardando=1` · `GET /api/whatsapp/conversas/:id` | conversas e mensagens |
| `POST /api/whatsapp/conversas/:id/responder` | `{ texto }` a equipe responde (sai do Radar; lead vira "em atendimento") |
| `POST /api/whatsapp/conversas/:id/assistente` | `{ ligado: false }` equipe assume · `{ ligado: true }` assistente volta |
| `POST /api/processos/:id/resumo-cliente` | rascunho do resumo para o cliente (o advogado revisa) |
| `POST /api/processos/:id/avisar-cliente` | `{ cliente_id, texto }` manda pelo WhatsApp (exige o aceite do cliente) |
| `GET /api/whatsapp/config` · `PATCH /api/whatsapp/config` | secretaria: quem consulta processo (`consulta_processos`: `todos`, `nenhum`, `alguns`), lembretes (`confirmar_atendimento`, `instrucoes_audiencia`: `{ ativo, horas }`), `janela`, `expediente`, `pausa_horas`, `modelos` das mensagens. Só o dono muda |
| `PATCH /api/processos/:id/clientes/:cid` | `{ whatsapp_consulta }`: o advogado libera (ou não) a consulta deste processo para este cliente |
| `POST /api/processos/:id/clientes` | `{ cliente_id, polo?, whatsapp_consulta? }` liga um cliente ao processo |
| `POST /api/clientes/:id/processos` | `{ processo_ids: [...], whatsapp_consulta? }` liga vários processos ao cliente de uma vez |
| `GET /api/whatsapp/fila` | lembretes na fila (pendente, enviada, cancelada e por quê) |
| `POST /api/whatsapp/simulador/mensagem` | `{ numero, nome?, texto }` finge uma mensagem chegando (só no simulador, fora de produção) |

O aceite do cliente fica no cadastro: `PATCH /api/clientes/:id` com `{ "whatsapp_autorizado": true }` (LGPD: só depois de ele
concordar em receber pelo WhatsApp).

### Agenda (atendimentos e audiências)
| | |
|---|---|
| `GET /api/compromissos?de=&ate=&cliente=` | agenda (com `quando`: "amanhã (terça, 08/12) às 14h30") |
| `POST /api/compromissos` | `{ tipo: atendimento|audiencia|pericia|outro, cliente_id, inicio, processo_id?, modalidade?, local?, instrucoes?, observacoes? }` |
| `GET /api/compromissos/:id` · `PATCH /api/compromissos/:id` | traz a **prévia do lembrete**; mudar `inicio` cancela o lembrete antigo |
| `POST /api/compromissos/:id/confirmar|cancelar|realizado|reabrir` | |
| `POST /api/compromissos/:id/lembrete` | manda o lembrete agora (compromisso marcado de última hora) |

### Equipes (recorte do painel)
| | |
|---|---|
| `GET /api/equipes` | equipes do escritório, quem é de cada uma e quanto cada uma tem aberto |
| `PUT /api/equipes/:id/membros` | `{ usuarios: [ids] }`; só o dono |
| `PATCH /api/processos/:id/equipe` | `{ equipe_id }` ou `null`; advogado |
| Cabeçalho `X-Rito-Equipe: <id>` | recorta Radar, lista de prazos e de processos; o processo cadastrado com ele já nasce na equipe. É recorte de trabalho, não permissão (quem vê o quê continua na RLS) |

### Prazos, tarefas, leads, documentos, clientes
| | |
|---|---|
| `POST /api/prazos/calcular` | `{ inicio, dias, dias_uteis?, tribunal?, processo_id? }` → vencimento estimado + dias que não contaram e por quê + `avisos`. Com `tribunal` (índice do DataJud, ex.: `tjpe`) ou `processo_id`, usa o **calendário forense oficial** do tribunal (tabela `calendarios_forenses`) nos anos em que ele existe; sem calendário, usa só os feriados nacionais e avisa |
| `GET/POST /api/prazos` | listar com `?situacao=`, `?processo=`, `?cliente=`; criar com `vencimento` ou com `inicio` + `dias` |
| `POST /api/prazos/:id/cumprir\|perdido\|reabrir` · `POST /api/prazos/:id/adiar` `{ vencimento, motivo }` · `GET .../historico` | |
| `GET/POST /api/tarefas` · `PATCH /api/tarefas/:id` · `POST /api/tarefas/:id/concluir\|cancelar\|reabrir` | |
| `GET/POST /api/leads` · `POST /api/leads/:id/assumir\|respondido\|arquivar\|cliente` | `cliente` transforma o lead em cliente |
| `POST /api/publico/contato/:contaId` | formulário da landing (sem login): vira lead do escritório. Exige `consentimento: true` (400 sem ele); o lead guarda `consentiu_em` e `politica_versao` |
| `GET/POST /api/documentos-pendentes` · `POST .../:id/recebido\|cancelar\|reabrir\|cobrar` | `cobrar` devolve a mensagem pronta com todos os pendentes do cliente |
| `GET/POST /api/clientes` · `GET/PATCH /api/clientes/:id` | listar com `?busca=`, `?situacao=ativos\|inativos\|todos` (ou `?inativos=1`); CPF/CNPJ validado; ficha traz processos, documentos e tarefas |
| `GET/POST /api/casos` · `GET/PATCH /api/casos/:id` · `POST /api/casos/:id/processos` · `DELETE /api/casos/:id/processos/:pid` | cliente → caso → processos; um processo pertence a um caso só (`mover: true` troca); ver: equipe jurídica, alterar: advogado; a lista de processos respeita o acesso restrito (#58) |
| `GET/POST /api/categorias-profissionais` · `PATCH .../:id` · `GET /api/equipe/faturamento` · `PATCH /api/equipe/:id/faturamento` | categorias customizáveis (cargo e nível) e, por pessoa, categoria e permissões extras (`aprovar_horas`, `aprovar_horas_todos`, `faturar`, `gerir_cobranca`; só o dono concede) (#58) |
| `GET/POST /api/tabelas-honorarios` · `GET/PATCH .../:id` · `PUT .../:id/itens` | tabelas de honorários com vigência e valor da hora por categoria; uma é a padrão do escritório (#58) |
| `GET/PUT /api/faturamento/config` | unidade mínima de lançamento do escritório (1, 5, 10 ou 15 min): lançamentos e ajustes arredondam para cima; ver: todos, alterar: `gerir_cobranca` (#58) |
| `GET/PUT /api/casos/:id/cobranca` · `PUT /api/casos/:id/valores-profissional` · `GET /api/casos/:id/valor-hora?usuario=&data=` | regime do caso (`por_hora` com teto, `fixo` com franquia, `por_processo`, + êxito) e valor da hora: profissional no caso → tabela do caso → tabela padrão (#58) |
| `GET/POST /api/apontamentos` · `GET/PATCH/DELETE /api/apontamentos/:id` · `GET /api/apontamentos/resumo?agrupar=cliente\|caso\|usuario` · `GET /api/apontamentos/casos` · `GET /api/apontamentos/casos/:id/processos` | lançamento de horas no caso (processo opcional) por toda a equipe; valor da hora congelado no lançamento; cada um vê as suas (`aprovar_horas`: + casos em que é responsável; `aprovar_horas_todos`/`faturar`: todas); R$ só com `faturar`/`gerir_cobranca`; altera/exclui só em aberto (#58) |
| `POST /api/apontamentos/:id/aprovar\|glosar\|reabrir` · `POST /api/apontamentos/aprovar-lote` | revisão de horas: `aprovar_horas` (casos em que é responsável) ou `aprovar_horas_todos`; ninguém revisa as próprias, salvo o dono; ajuste de minutos e glosa exigem motivo (#58) |
| `GET /api/casos/:id/pre-fatura?de=&ate=` · `GET/POST /api/faturas` · `GET /api/faturas/:id` · `POST /api/faturas/:id/cancelar` | (`faturar`, com acesso a todos os processos) pré-fatura e fatura por caso e período: horas faturáveis com teto, fixo com franquia, por processo (mensal ou único); a fatura vira conta a receber em Honorários; cancelar devolve as horas (bloqueado se houver pagamento) (#58) |
| `GET/POST /api/honorarios` · `GET/PATCH /api/honorarios/:id` · `POST .../pagamentos` · `DELETE .../pagamentos/:pid` | (dono ou permissão `faturar` com acesso a todos os processos) contratos fixos, parcelados ou de êxito, contas geradas por fatura (modalidade `fatura`, canceladas só pela fatura), pagamentos, estorno e resumo da carteira (#25, #58) |
| `GET/POST /api/documentos` · `GET /api/documentos/:id/download` | cofre privado (validação por magic bytes, até 5 MB, RLS) com adendos imutáveis via `documento_pai_id` (#24) |
| `GET /api/auditoria` | (só o dono) trilha somente-inclusão bloqueada contra UPDATE/DELETE no banco (#27) |
| `GET /api/clientes/:id/exportar` · `POST /api/clientes/:id/anonimizar` | exportação JSON completa e anonimização com confirmação + auditoria (LGPD, #30) |

## Como o monitoramento funciona

- O número CNJ diz o tribunal (`J` + `TR`): `8.26` → `tjsp`, `5.02` → `trt2`, `4.03` → `trf3`. STF e CNJ não estão
  na API pública: o processo é cadastrado, mas não monitorado (`src/cnj.js`).
- A rotina roda dentro do servidor a cada 10 min e consulta cada processo 1 a 2 vezes por dia (+12 h se teve
  novidade, +24 h se não). Uma chamada por vez, com pausa entre elas (`src/monitor.js`).
- Cada movimentação tem uma impressão digital (hash): nunca entra duas vezes. Na 1ª sincronização, o histórico antigo
  entra como visto; só as 5 mais recentes aparecem como novas.
- **O DataJud é instável** (visto ao vivo em 06/12/2026): responde 429, "fila cheia", demora mais de 1 minuto, ou
  devolve **HTTP 200 com zero resultados quando parte dos servidores falhou**. O cliente (`src/datajud.js`) trata tudo
  isso como falha temporária (nunca como "processo não existe"), tenta 3 vezes e reagenda: 1 h, 2 h, 4 h... até 24 h.
  Depois de 5 falhas seguidas da rotina, o Radar avisa o responsável. Clique manual não conta como falha.
- Prazo sugerido (`src/movimentos.js`): intimação 15 dias úteis (CPC), Justiça do Trabalho 8, sentença em juizado
  especial 10 (recurso inominado). É **sugestão editável**.
- Contagem de prazo (`src/datas.js`): dias úteis, feriados nacionais (inclusive Carnaval, Sexta-feira Santa, Corpus
  Christi e 20/11), suspensão de 20/12 a 20/01 (CPC, art. 220) e feriados locais cadastrados pelo escritório.
  **O resultado é estimativa**: a API sempre avisa para conferir no tribunal.

## Como o DJEN funciona

- API pública que o site oficial https://comunica.pje.jus.br usa (`comunicaapi.pje.jus.br/api/v1/comunicacao`), sem
  chave, limite de 20 consultas por janela: o cliente espaça as chamadas (`src/djen.js`). Datas em `AAAA-MM-DD`.
- Duas consultas (`src/intimacoes.js`): **por OAB** da equipe (pega processo que ainda não está no Rito) a cada 6 h, e
  **por processo** monitorado a cada 12 h. Visto ao vivo em 06/12/2026: processos ajuizados em dezembro já tinham
  intimações no DJEN e ainda **não estavam no DataJud**. O DJEN cobre essa fase.
- Cada comunicação entra uma vez só (id do DJEN). "Lista de distribuição" entra como lida (é informativa).
- **Repetidas** (visto ao vivo): o DJEN manda a mesma decisão uma vez para cada parte/advogado, e às vezes republica o
  mesmo texto semanas depois. Mesmo processo + mesmo texto = **uma intimação só**, a publicação mais recente (é a que
  conta para o prazo), com `copias` e `republicada`. Republicação volta como nova no Radar ("· republicada"), porque
  pode reabrir prazo. As cópias ficam gravadas: `GET /api/intimacoes?copias=1`.
- Data de publicação = 1º dia útil seguinte à disponibilização (Lei 11.419/2006, art. 4º, § 3º); o prazo começa no dia
  útil seguinte. Prazo sugerido pelo tipo do documento (Decisão, Sentença, Despacho, Notificação), sempre editável.
- O texto traz nomes de partes (publicação oficial): fica só no escritório (RLS), a secretaria não lê.

## Cérebro do processo (lei, precedentes e aviso ao cliente)

`src/cerebro.js` + `src/cerebro-conhecimento.js` (migração 037). Junta o caso aberto (análise de `src/analise.js`: fase,
linha do tempo, prazos, o que pede atenção) com o que cada ato significa e a lei de cada ato.

- **Base de conhecimento** por tipo de ato (citação, audiência, decisão, sentença, acórdão, trânsito, baixa, despacho,
  intimação, decurso): explicação para o cliente (sem prazo, valor nem opinião) e fundamentos por ramo — cível (CPC) e
  trabalhista (CLT, com o CPC subsidiário). Com o índice de legislação instalado (`npm run legislacao`), o texto de cada
  artigo vem junto e os **precedentes** (súmulas, temas repetitivos e de repercussão geral) são buscados pelos assuntos do
  processo; sem o índice, ficam a referência e o link do Planalto. Tudo é **pista**: o advogado confere vigência e aplicação.
- `GET /api/processos/:id/cerebro[?ia=1]` (equipe jurídica): atos com significado, fundamentos e "como o cliente fica
  sabendo"; precedentes; `contexto_ia`. Com `?ia=1`, a IA do escritório lê esse contexto e escreve "Momento do processo /
  O que exige ação / Fundamentos / Precedentes para conferir"; resposta com número, artigo ou data que não estava nos fatos
  é descartada. No painel: card **O que a lei diz** no processo aberto.
- **Aviso ao cliente**: quando a sincronização com o DataJud traz ato relevante **recente** (últimos 30 dias), o cliente
  vinculado ao processo recebe pelo WhatsApp o que aconteceu, em palavras simples, e o próximo passo. Só para cliente
  ativo que autorizou mensagens, com a consulta do processo liberada (`consulta_processos`/`whatsapp_consulta`) e processo
  sem sigilo; a 1ª sincronização (histórico) nunca avisa. Vários atos antes do envio viram **uma** mensagem. Vai pela
  fila da secretaria (horário permitido, limite por dia, pausa) e é conferido de novo na hora de enviar (SAIR cancela).
  A IA do escritório deixa o texto natural (descartada se inventar algo). Modo em `PATCH /api/whatsapp/config
  { atualizar_cliente: { modo: automatico|revisar|desligado, ia } }` (padrão: automático). No modo revisar, o aviso espera:
  `GET /api/whatsapp/avisos?situacao=revisao`, `POST /api/whatsapp/avisos/:id/aprovar { texto? }` (advogado; pode editar) e
  `.../descartar`. No painel: botão **Avisos aos clientes** na tela do WhatsApp.

## Como o WhatsApp funciona

- **Login por QR code**, com a sessão salva em disco (`WA_PASTA`, fora do Git): reiniciar o servidor não pede QR de novo.
  Se alguém sair pelo celular, a sessão é apagada e o painel pede um QR novo.
- `WHATSAPP_PROVEDOR=simulador` (padrão): nada sai do computador; o painel de teste faz o papel do celular.
  `WHATSAPP_PROVEDOR=qr`: WhatsApp de verdade pelo **Baileys** (`npm install baileys qrcode`). **Não é a API oficial da
  Meta**: os termos do WhatsApp não permitem cliente não oficial e o número pode ser bloqueado. Bom para teste com número
  descartável; para produção a equipe precisa decidir (a oficial, Cloud API, cobra por mensagem fora da janela de 24 h).
- **Provedor por escritório** (painel → Conexões; `src/rotas-conexoes.js`, `src/wa-provedores.js`). O responsável escolhe
  como o número do escritório se conecta; sem escolha, vale o `WHATSAPP_PROVEDOR` do servidor.

  | Provedor | Oficial? | Conecta | Recebe mensagens |
  |---|---|---|---|
  | Simulador | — | na hora (nada sai) | painel de teste / "Testar atendimento" |
  | QR Code (Baileys) | não | QR na tela de Conexões | direto pelo Baileys |
  | API oficial da Meta (Cloud API) | **sim** | Phone Number ID + token permanente | webhook (verify token + assinatura `X-Hub-Signature-256` com o App Secret) |
  | Evolution API | não | QR gerado pela Evolution, mostrado na tela | webhook (botão "Cadastrar esta URL no provedor") |
  | WAHA | não | QR gerado pelo WAHA, mostrado na tela | webhook (evento `message` da sessão) |
  | Z-API | não (pago) | QR gerado pela Z-API | webhook (botão) |
  | UAZAPI | não (pago) | QR gerado pela UAZAPI | webhook (botão) |

  - Credenciais cifradas no banco (AES-256-GCM, `RITO_CHAVE_SEGREDOS`); nunca voltam para a tela nem para o log.
  - **Webhook público**: `GET/POST /api/publico/webhook-whatsapp/<token>`. Um token por escritório (48 hex), trocado em
    "Gerar novo token" (o antigo para de valer na hora). Na Meta, com o App Secret salvo, mensagem sem assinatura válida
    é recusada (401). O Rito responde 200 na hora e atende em seguida; mensagem repetida (mesmo id) não entra duas vezes.
    Grupos, listas de transmissão e mensagens enviadas pelo próprio número são ignorados.
  - Defina `RITO_URL_PUBLICA=https://…` no servidor: é a URL que vai para o provedor.
  - Gateway na mesma máquina do Rito (ex.: `http://127.0.0.1:8080`): só com `WA_GATEWAY_PERMITIR_LOCAL=1` (libera apenas
    loopback). Gateway em outra máquina da rede interna (ex.: um container Docker): liste ip:porta exatos em
    `WA_GATEWAY_LOCAIS=172.17.0.2:8080,10.0.0.5:3000`. Fora disso o Rito recusa endereço interno (proteção contra SSRF,
    igual aos webhooks de saída).
  - Mídias recebidas ficam em `WA_MIDIA_PASTA` (padrão `.whatsapp-midias`, fora do git) e são servidas com Range
    (áudio e vídeo podem ser avançados no player).
  - Meta: versão da Graph API em `WA_META_VERSAO` (padrão `v23.0`). Fora da janela de 24 h, a Meta só entrega mensagem
    de modelo aprovado: lembrete para quem não escreveu há mais de 24 h volta com erro, gravado na mensagem.
  - "Enviar mensagem de teste" em Conexões manda um texto pelo provedor ativo (confere credencial e número de ponta a ponta).
- **Caixa de entrada** (painel → WhatsApp; `src/rotas-atendimento-whatsapp.js`): toda mensagem recebida (de qualquer
  provedor) conta como não lida, reabre a conversa resolvida e, se a conversa ainda não tem setor, recebe a sugestão da
  triagem por palavras (Recepção, Cível & Família, Trabalhista, Financeiro; o dono edita os setores). Responsável,
  transferência de setor, notas internas (nunca vão ao cliente) e "assumir/religar IA". Ligar a conversa a um cliente é
  só para advogado e só se o telefone do cadastro é o da conversa (é isso que libera o andamento dos processos dele).
- **Detalhe do contato** (clicar no nome da conversa; `GET /api/whatsapp/inbox/:id/contato`): abre já com o cliente
  (dados, autorização de mensagens, observações), os próximos compromissos e os **processos em correlação**:
  `vinculado` (ligado ao cliente), `documento` (o CPF/CNPJ do cliente aparece nas partes vindas do PJe) e `nome` (o nome
  completo aparece nas partes, sem diferença de acento ou maiúscula: pode ser homônimo). Cada processo traz o último
  andamento, os prazos abertos e as intimações novas. O advogado liga o processo ao cliente, libera a consulta pelo
  WhatsApp e abre o processo dali. Sem cliente ligado, mostra o lead e os cadastros com o mesmo telefone ("É este").
  Processos só para a equipe jurídica (e a RLS esconde o que a pessoa não vê); para a secretaria, o CPF vem mascarado.
- **Áudio e mídia na conversa** (migração 038, `src/wa-midia.js`): a equipe envia foto (JPG, PNG, WEBP até 5 MB),
  vídeo (MP4/3GP), áudio (OGG, MP3, M4A, AMR) e documento (PDF, DOCX, XLSX, PPTX, TXT, CSV) até 16 MB, e grava
  **mensagem de voz** no próprio painel. O tipo é conferido pelos bytes (o nome e o navegador não decidem; HTML, SVG e
  executável são recusados). O áudio do Chrome/Edge (WebM/Opus) é convertido no servidor para OGG/Opus, o formato da
  mensagem de voz do WhatsApp, só trocando a "caixa" (sem ffmpeg). Envio por provedor: Baileys (`ptt`), Meta (upload +
  id; voz com `voice: true`), Evolution (`sendMedia` / `sendWhatsAppAudio`), WAHA (`sendImage`/`sendVideo`/`sendFile`/
  `sendVoice`), Z-API e UAZAPI (`ptt`); o "painel" (integração) só envia texto. A legenda sai assinada como o texto.
  Arquivos em `WA_MIDIA_PASTA` (padrão `api/.whatsapp-midias`, fora do Git, permissão 600); `GET
  /api/whatsapp/midias/:id` devolve só para a equipe do escritório (RLS), com `nosniff` e CSP — imagem, áudio e vídeo
  abrem no navegador, documento baixa. `POST /api/whatsapp/conversas/:id/midia { arquivo_base64, nome, legenda?, voz? }`.
  Ainda não: guardar a mídia que o **cliente** manda (chega como "(mensagem sem texto: áudio, foto...)").
- **Equipe no mesmo número** (como na GPI; migração 036):
  - Um número do escritório para todos. A mensagem da equipe sai assinada com o primeiro nome de quem respondeu
    (`*Ana:* ...`, sem "Dr./Dra."); o responsável pode desligar (`PATCH /api/whatsapp/equipe { assinar_equipe }`).
  - **Puxar a conversa para si** (`POST /api/whatsapp/inbox/:id/puxar`): fica com quem puxou, mesmo que estivesse com
    outra pessoa, e pausa o assistente nela; `.../soltar` devolve. Cada troca vira nota interna ("Sara puxou a conversa
    (estava com Dora)") e entra na auditoria. Quem responde uma conversa sem responsável fica com ela. Entregar a
    conversa a outra pessoa (escolher no menu) é só do responsável pelo escritório.
  - **Respostas rápidas** (`/api/whatsapp/respostas`): do escritório (todos usam; só o responsável cria e edita) ou
    pessoais (só quem criou vê, garantido pela RLS). Título, texto, categoria e atalho. Na caixa de mensagem: botão ⚡,
    Ctrl+/ ou digitar `/atalho` (Enter/Tab escolhe). Escolher não envia: o texto vai para a caixa com `{nome}`,
    `{cliente}`, `{atendente}` e `{escritorio}` preenchidos (`POST /api/whatsapp/respostas/:id/usar`, que conta o uso).
    O escritório começa com três respostas padrão.
- **Secretaria** (`src/secretaria.js`): o WhatsApp faz o que uma secretária faria pelo escritório.
  - **Consulta de processo**: a configuração diz se **todos** os clientes podem consultar, **nenhum**, ou **só alguns**
    (padrão): aí o advogado liga o processo ao cliente e marca "pode consultar pelo WhatsApp", processo por processo.
  - **Confirmação de atendimento** 24 h antes ("1 confirma, 2 remarca") e **instruções antes da audiência/perícia** 48 h
    antes (presencial: chegar 30 min antes, documento com foto, roupa discreta, testemunhas; on-line: link, entrar
    15 min antes, testar câmera e internet), mais a instrução extra do compromisso. Os textos são editáveis.
  - Regras dos lembretes: só para quem **autorizou** (`whatsapp_autorizado`), um de cada tipo por compromisso, só dentro
    do horário permitido (08:00–20:00), com pausa variável entre mensagens e limite por dia (evita bloqueio do número),
    conferindo antes de enviar se o compromisso continua marcado e se o cliente ainda autoriza. "1"/"2" só valem como
    resposta a um lembrete ainda sem resposta; depois, voltam a ser o menu. "2" e pedido de remarcação entram no Radar.
    **SAIR** tira a autorização e cancela a fila.
  - **Fora do expediente**, quem escreve fica sabendo o horário de atendimento. A equipe respondeu na conversa: o
    assistente fica quieto ali por 12 h.
  - Radar: compromisso nas próximas 24 h sem confirmação, e pedido para remarcar.
- **Quem o assistente atende** (`src/atendimento.js`, Provimento OAB 205/2021 e LGPD):
  - número que não é de cliente → vira **lead** no Radar e recebe só uma mensagem fixa (1 vez por dia), **sem IA**;
  - cliente → menu: **1** andamento do processo (só os liberados), **2** falar com a equipe, **3** próximos compromissos.
    Pergunta jurídica, valores ou chances → vai para a equipe ("WhatsApp: fulano espera resposta" no Radar);
  - processo em segredo de justiça → sem detalhes pelo WhatsApp;
  - a secretaria atende as conversas, mas não lê os resumos de processo.
- **IA do assistente** (`src/ia.js`): cada escritório escolhe em WhatsApp → Ajustes:
  - **Ollama** (padrão, grátis, no próprio servidor: `ollama pull qwen3:4b`, modelo Apache-2.0). Nada sai da máquina.
  - **Claude API**, **ChatGPT API** ou **Gemini API** com a chave de API do escritório (Gemini tem plano gratuito, mas
    nele o Google pode usar o conteúdo; Claude e ChatGPT são pagos por uso). Só funcionam depois de o dono **autorizar**
    o envio para a nuvem, e o provedor **não recebe o nome do cliente**. A chave fica cifrada no banco (AES-256-GCM, com a
    `RITO_CHAVE_SEGREDOS` do `.env`) e nunca volta inteira para a tela. "Testar a IA salva" usa um processo fictício.
  - **ChatGPT com a sua conta** (experimental, `src/chatgpt-conta.js`): o dono clica em "Entrar com a conta do ChatGPT",
    abre auth.openai.com/codex/device e digita o código; o servidor guarda os tokens cifrados e renova sozinho. Usa a
    assinatura do ChatGPT pelo login do aplicativo Codex: **não é oficial para outros apps**, pode parar de funcionar e a
    OpenAI pode bloquear a conta; o resumo passa pela conta pessoal de quem entrou. `IA_CONTA_CHATGPT=0` desliga no
    servidor.
  - **Claude com a sua conta** (experimental, `src/claude-conta.js`): usa a assinatura claude.ai (Pro/Max) pelo **Claude
    Code** instalado no servidor, sem chave de API. Instale o Claude Code (claude.com/code) e rode `claude auth login` no
    servidor (uma vez, na conta claude.ai); depois o dono clica em "Conectar a conta da Claude". O Rito confere
    `claude auth status` e guarda só um marcador (plano e data) — **nenhum segredo vai para o banco**; as credenciais ficam
    no Claude Code, no próprio servidor. Cada chamada roda `claude -p --output-format json` em modo enxuto (sem ferramentas,
    sem MCP, sem configurações do usuário, sem sessão salva), numa pasta temporária apagada no fim. **Não é oficial para
    outros apps**: pode parar de funcionar e a Anthropic pode limitar a conta; o resumo passa pela conta pessoal. Modelos:
    `haiku`, `sonnet` ou `opus`. **Desligado por padrão**: `IA_CONTA_CLAUDE=1` liga e `IA_CONTA_CLAUDE_CONTAS=1,4` restringe aos
    escritórios listados (o login é um só no servidor: a conta pessoal de quem administra). O Claude Code recebe só as variáveis
    de que precisa (nunca a chave mestra nem o `DATABASE_URL`). `RITO_CLAUDE_BIN` aponta o binário, se não estiver no PATH.
  - **Sem IA**: vai o texto-modelo.
  O resumo é montado **com os dados do banco** (DataJud + DJEN, `src/resumo.js`); a IA só simplifica a linguagem. Se a
  resposta trouxer qualquer número que não estava nos dados (data, prazo, valor), tirar o número do processo ou prometer
  resultado, é descartada e vai o texto-modelo. Com a IA fora do ar, vai sempre o texto-modelo, que já é correto.
- **Tela de teste do WhatsApp:** `http://127.0.0.1:<PORT>/whatsapp` (`hud/whatsapp.html`): conversas no estilo do
  WhatsApp, conexão por QR, escolha da IA, secretaria e fila. Como o painel, só existe fora de produção.

| | |
|---|---|
| `GET /api/whatsapp/ia` · `PATCH /api/whatsapp/ia` | `{ provedor: ollama\|claude\|openai\|gemini\|nenhum, modelo?, chave?, aceite_nuvem? }`. Só o dono |
| `GET /api/whatsapp/ia/conta` · `POST /api/whatsapp/ia/conta/entrar` · `POST /api/whatsapp/ia/conta/sair` · `GET /api/whatsapp/ia/conta/modelos` | ChatGPT com a conta: situação do login (código e link enquanto espera), entrar, sair e modelos da conta |
| `POST /api/whatsapp/ia/testar` | testa a IA salva com um processo fictício: `{ ok, ms, texto, confiavel }` ou `{ ok: false, erro }` |

## Consultas, dados do processo, webhooks e tokens

O que uma API jurídica comercial (como a do Escavador) oferece, feito só com fontes gratuitas e oficiais (DataJud e DJEN).

### Dados do processo
| | |
|---|---|
| `GET /api/processos/:id/capa` | classe e assuntos com código da TPU do CNJ, órgão, instâncias, sistema, formato, segredo de justiça, situação (ativo/arquivado, estimada pelas movimentações), totais de movimentações e de publicações, fontes usadas e o que as fontes públicas **não** têm |
| `GET /api/processos/:id/envolvidos` | partes (polo) e advogados (OAB), juntados das publicações do DJEN (o DataJud público não traz partes) |
| `GET /api/processos/:id/resumo` | resumo técnico para o advogado, com `qualidade` (usou movimentações? publicações? processo atualizado?) |
| `GET /api/tribunais` | tribunais cobertos (índices do DataJud) e os que ficam de fora (STF, CNJ) |

### Consulta avulsa no DJEN (advogado)
| | |
|---|---|
| `GET /api/consultas/djen?oab=123456/SP` · `?parte=Nome Completo` · `?processo=CNJ` (`&de=&ate=`, até 366 dias; padrão: 90) | publicações agrupadas por processo, com `processo_id` quando o escritório já tem o processo; por nome, avisa sobre homônimos |
| `GET /api/consultas` | registro das consultas (quem, o quê, quando, quantos resultados). O responsável vê todas com `?de=todos` |

### Nome de cliente monitorado (novos processos)
Avisa quando um **cliente** aparece numa publicação de um processo que o escritório ainda não tem (ex.: foi processado e
ainda não contou). Só nome de cliente cadastrado, e só o essencial da aparição fica guardado (sem o texto).

| | |
|---|---|
| `GET/POST /api/termos` | `{ cliente_id, termo? }` (padrão: o nome do cliente; nome completo). Consulta o DJEN a cada 12 h |
| `DELETE /api/termos/:id` · `POST /api/termos/:id/consultar` | parar · consultar agora (`202`) |
| `GET /api/termos/aparicoes?novas=1` | onde o nome apareceu: processo, tribunal, polo, datas |
| `POST /api/termos/aparicoes/:id/cadastrar` · `.../ignorar` | cadastra e monitora o processo (ligado ao cliente, no polo certo) · tira do Radar |

No Radar: "Fulano apareceu num processo novo"; **alta** quando o cliente está no polo passivo.

### Webhooks (responsável)
| | |
|---|---|
| `GET/POST /api/webhooks` | `{ url: "https://...", eventos: [...] }`: devolve o `segredo` uma vez |
| `PATCH/DELETE /api/webhooks/:id` · `POST /api/webhooks/:id/testar` · `GET /api/webhooks/:id/entregas` · `POST /api/webhooks/entregas/:id/reenviar` | |

Eventos: `processo.movimentacao_nova`, `processo.nao_encontrado`, `intimacao.nova`, `cliente.novo_processo`. O corpo leva
só identificadores (nunca o texto da publicação). Cabeçalhos: `X-Rito-Evento`, `X-Rito-Entrega` e
`X-Rito-Assinatura: t=<unix>,v1=<HMAC-SHA256(segredo, "<t>.<corpo>")>`; recuse `t` com mais de 5 minutos. Só https, nunca
endereço interno (conferido na hora de conectar), sem redirecionamento; falhou, tenta de novo em 1 min, 5 min, 30 min,
2 h e 12 h.

### Tokens de API pessoais
| | |
|---|---|
| `GET/POST /api/tokens` · `DELETE /api/tokens/:id` | `{ nome, escopo: leitura\|escrita, dias? }` (padrão 90 dias): devolve o token uma vez |

Uso: `Authorization: Bearer ritopat_...`, servidor a servidor. O token age como quem o criou (mesmo papel, mesmos
processos visíveis). `leitura` só faz GET; nenhum token cria token nem troca senha.

### Comparação com o Escavador
| Escavador | Rito |
|---|---|
| Processo por número (capa, partes, movimentações, instâncias) | ✅ capa + movimentações (DataJud), partes/advogados (DJEN) e, pelo MNI do PJe, valor da causa e partes com CPF/CNPJ |
| Processos por OAB / por nome | ✅ consulta avulsa no DJEN (publicações). Por CPF/CNPJ: ❌ (não há fonte pública) |
| Monitoramento de processos e de novos processos | ✅ processos (DataJud + DJEN), OABs da equipe e nome de cliente |
| Diários oficiais | ✅ DJEN (diário nacional). Diários estaduais/municipais antigos: ❌ |
| Callbacks | ✅ webhooks assinados |
| Solicitar atualização no tribunal | ✅ `POST /api/processos/:id/sincronizar` (DataJud, não o site do tribunal) |
| Resumo por IA | ✅ cliente (WhatsApp) e técnico (advogado), com trava contra invenção |
| Autos e documentos | ✅ pelo MNI do PJe, com a credencial do advogado (CPF + senha e/ou A1) |
| Créditos por requisição | não há: é gratuito |

## MNI do PJe (com a credencial do advogado)

O MNI (Modelo Nacional de Interoperabilidade do CNJ, versão 2.2.2) é o serviço oficial que o PJe oferece para sistemas
de escritório. Com a credencial do próprio advogado, traz o que o DataJud e o DJEN não trazem: **valor da causa, partes
com CPF/CNPJ e os documentos dos autos**. Cliente sem dependências em `src/mni.js` (SOAP 1.1, leitura de MTOM).

| | |
|---|---|
| `GET/POST /api/mni/credenciais` · `DELETE /api/mni/credenciais/:id` | `{ tribunal: "tjmt", endpoint: "https://...jus.br/.../intercomunicacao", cpf, senha?, pfx_base64?, pfx_senha? }`. Pessoal: só quem cadastrou vê e usa. Senha do PJe e/ou certificado A1 (.pfx), cifrados; o certificado é conferido (senha, validade, CPF do titular) |
| `POST /api/processos/:id/mni` | consulta o processo no tribunal com a sua credencial e guarda valor da causa, competência, partes e a lista de documentos |
| `GET /api/processos/:id/mni` | o que foi guardado (a secretaria não vê: tem CPF/CNPJ) |
| `GET /api/processos/:id/mni/documentos/:idDocumento` | baixa o documento na hora (`conteudo_base64`); não fica guardado no Rito. Só advogado (usa a credencial pessoal do PJe): estagiário recebe 403 |
| `GET /api/mni/acessos` | registro de cada consulta e download (o responsável vê os de todos). **Só de inclusão:** o app não altera nem apaga |

- **Não abre intimação nem conta prazo:** usa só `consultarProcesso`. O `consultarTeorComunicacao`, que registra a
  ciência no tribunal, não é usado.
- **Endereço:** só https em domínio `.jus.br`, para a senha nunca ir a outro servidor. O endereço muda por tribunal e
  grau (ex.: `https://pje.tjmt.jus.br/pje/intercomunicacao`): confira no tribunal.
- **Certificado:** alguns PJe aceitam CPF + senha; outros exigem também o A1 em TLS mútuo. O Rito manda os dois quando
  houver. O CPF do titular vem do fim do CN ou, se não estiver ali, do subjectAltName do ICP-Brasil (OID 2.16.76.1.3.1).
- **Travas no banco** (migração 012): a credencial é pessoal também na RLS (`usuario_id = usuario_atual()`), e o
  registro de acessos (`mni_acessos`) é só de inclusão: sem política de UPDATE/DELETE e com UPDATE, DELETE e TRUNCATE
  revogados do papel do app. Toda tabela com o comentário `somente-inclusao` ganha essa revogação no `src/migrar.js`
  (serve para a auditoria geral da issue #27).
- **A conferir no primeiro PJe real:** se `incluirDocumentos=false` ainda devolve os metadados dos documentos (varia
  entre versões do PJe; se a lista vier vazia, a consulta responde `aviso_documentos`), e se certificados de cada AC
  com o CPF só no subjectAltName passam na checagem.
- **e-SAJ, eproc e Projudi:** não há MNI com credencial individual de advogado; só credenciamento institucional, quase
  sempre de órgão público (pesquisa de 07/12/2026, fontes em `migracoes/021_tribunais_sistemas.sql`). Nesses
  tribunais o Rito usa DJEN e DataJud.
- **Segredo de justiça (LGPD):** o DataJud exclui processo sigiloso; o MNI não. Com `nivelSigilo > 0`, o Rito guarda só a
  capa (valor da causa, competência, classe, nível de sigilo), apaga partes e lista de documentos de antes e recusa o
  download (403). Vale para a consulta direta, a coleta no site e o Rito Coletor.
- **Credencial:** campo vazio mantém o que já estava (reenviar só o certificado não apaga a senha, e vice-versa). Para
  tirar: `remover_senha: true` / `remover_certificado: true`.
- **Fuso do dataHora:** o padrão é Brasília (-03:00), como o MNI define. Se um tribunal de AC, AM, MT, MS, RO ou RR mandar
  no horário local, ajuste `fuso_mni` na tabela de tribunais depois de conferir no primeiro PJe real dessa UF.
- **Resposta do tribunal:** consulta sem documento lê até 15 MB; download de documento, até 40 MB e um por vez no
  servidor (medido: documento de 25 MB = XML de 33 MB, lido em ~0,1 s com ~50 MB a mais de memória). Entidade XML fora
  do Unicode vira U+FFFD, e qualquer resposta estranha vira erro do tribunal, nunca erro 500.

### Perguntar aos autos (leitura dos documentos)

`POST /api/processos/:id/autos/perguntar { pergunta, documentos? }` (advogado, com login). O Rito responde com base nos
documentos do processo, citando a peça e a página, em vez de mandar o PDF inteiro para a IA:

1. Baixa pelo MNI, com a credencial do advogado, só os documentos escolhidos (até 8). Sem escolha, pega as decisões e
   os documentos cujo nome casa com a pergunta.
2. Converte no servidor: PDF com o `pdf.js` da Mozilla (`pdfjs-dist`, dependência opcional, sem rede) e HTML do editor
   do PJe, página a página. Tira o cabeçalho, o rodapé e o carimbo de assinatura que se repetem. Não faz OCR: documento
   escaneado volta como "sem texto".
3. Parte em trechos com a peça e a página e escolhe os que mais respondem à pergunta.
4. Manda à IA do escritório só esses trechos, numerados. A resposta precisa citar `[n]` em cada afirmação. Citação para
   trecho que não existe some. Resposta sem citação, ou com número que não está nos trechos, é descartada, e o advogado
   fica com os trechos.

O documento não é gravado: o texto convertido fica só na memória do servidor por 10 minutos, para a pergunta seguinte
não baixar de novo. Cada download entra no registro de acessos ao MNI. Processo em segredo de justiça não é lido.

### Jurisprudência do escritório (acervo)

As sentenças, acórdãos e decisões dos processos do escritório ficam guardadas com o texto, prontas para busca e para
perguntas à IA. As decisões de outra fonte que o advogado enviar também entram. Migração 040, `src/acervo.js`, tela
Jurisprudência.

- **Entrada pelo MNI:** botão "Guardar no acervo" na lista de documentos de "Perguntar aos autos". Ou "Importar
  decisões", que pega, em lotes, as decisões ainda não guardadas dos processos que já têm a lista de documentos, nos
  tribunais em que o advogado tem credencial.
- **Entrada manual:** `POST /api/acervo` com `{ titulo, tipo?, tribunal?, numero_cnj?, data?, texto | arquivo_base64 }`.
  Aceita PDF, HTML ou texto de até 6 MB. Se o número CNJ for de um processo do escritório, a decisão fica ligada a ele.
- **O que entra:**
  - só atos do juízo: sentença, acórdão, decisão e despacho (nada de petição);
  - nunca processo ou documento em sigilo;
  - CPF e CNPJ mascarados no texto antes de gravar.
- **Quem vê:** a decisão ligada a processo só aparece para quem vê o processo (RLS). Quem guardou a decisão, ou o
  responsável pelo escritório, pode tirá-la do acervo, e a exclusão fica auditada.
- **Sem IA:**
  - o tipo do ato;
  - o resultado lido do dispositivo ("julgo procedente", "nego provimento"...);
  - a ementa: a do próprio acórdão ou, sem ela, o dispositivo.

  A ementa por IA é pedida decisão por decisão (`POST /api/acervo/:id/ementa`), e é descartada se trouxer número que
  não está na decisão.
- **Busca (`GET /api/acervo?q=&tipo=&resultado=&tribunal=&tema=`):** feita no Postgres, por prefixo e sem acento:
  "negativacao danos morais" acha "negativação" e "dano moral". Não precisa da extensão unaccent.
- **Pergunta (`POST /api/acervo/perguntar`):**
  - Os trechos achados na busca são reordenados pela pergunta.
  - A IA recebe só os melhores trechos, com a decisão, o processo, o tribunal, a data e a página, e precisa citar `[n]`.
  - Resposta sem citação, ou com número fora dos trechos, é descartada; os trechos ficam para o advogado.

### Tribunal e sistema como dado

O mapa "tribunal → sistema eletrônico" fica na tabela `tribunais_sistemas` (igual para todos os escritórios): sigla do
DataJud, UF, segmento, sistemas (`pje`, `eproc`, `esaj`, `projudi`, `outro`, o principal primeiro), se tem MNI do PJe,
fuso do MNI, observação, **fonte** e **data da última conferência** (vazia = não reverificado). A aplicação só lê
(`GET /api/tribunais/sistemas`, `GET /api/tribunais/:sigla`); quem mantém atualiza por migração ou SQL com o papel dono,
sempre com fonte e `conferido_em`.
- **Ativação:** os testes usam um PJe simulado e certificados fictícios (`testes/amostras/mni`). A primeira consulta real
  precisa ser feita com um advogado da equipe, conferindo no PJe.

### Coletor do token (certificado A3 no token USB ou A1 instalado no Windows)

O token não sai do computador do advogado, então quem fala com o PJe é um programa pequeno que roda lá:
`coletor/rito-coletor.cmd` (um só arquivo, PowerShell do próprio Windows, sem instalar nada). O Rito monta as consultas
e lê as respostas; o coletor só faz a conexão com o certificado da máquina (o Windows pede o PIN do token quando
precisar). A chave nunca sai do token.

1. No painel, aba **Token / Coletor**: *Baixar o Rito Coletor* (já vem com o endereço do servidor) e *Parear este
   computador* (gera um código que aparece uma vez).
2. No computador do token: abrir o arquivo, colar o código na primeira vez (fica guardado cifrado pela conta do
   Windows, DPAPI, em `%APPDATA%\RitoColetor`) e escolher o certificado, se houver mais de um. Deixar a janela aberta.
3. Cadastrar o endereço do MNI de cada tribunal (sem senha: quem autentica é o certificado; o CPF vem do certificado).
4. **Testar token**: confere o certificado (titular, CPF, validade, ICP-Brasil), faz uma assinatura de teste com a chave
   (prova que o token responde e o PIN está certo) e abre conexão com certificado em cada tribunal configurado.
   **Coletar agora**: consulta pelo MNI os processos ativos dos tribunais configurados (até 500, os menos atualizados
   primeiro, um de cada vez, sem pressa) e grava valor da causa, partes e documentos, como a consulta direta.
5. Cada passo vai para o **registro** (do servidor e do coletor), na tela e em `GET /api/coletor/log`; o coletor também
   grava um log local (`%APPDATA%\RitoColetor\coletor.log`). Cada consulta entra também em `GET /api/mni/acessos`.
6. **Conferir o arquivo.** O coletor roda com `-ExecutionPolicy Bypass`, então vale conferir que o arquivo não foi
   trocado. Ao baixar, a tela mostra o SHA-256 que o Rito publicou para este servidor (`GET /api/coletor/programa` →
   `sha256`, calculado sobre os bytes exatos do arquivo, com as quebras de linha do Windows). No PowerShell, na pasta
   do arquivo: `(Get-FileHash '.\Rito Coletor.cmd' -Algorithm SHA256).Hash` tem que dar o mesmo código. O próprio
   coletor calcula o hash do arquivo ao ligar, mostra na janela e manda no "olá"; o Rito compara com o publicado e a
   tela marca o computador ("arquivo conferido" ou o aviso de arquivo diferente, que também vai para o registro).
   Assinar o arquivo (Authenticode) exige um certificado de assinatura de código do escritório: fica para quando houver.

| | |
|---|---|
| `GET /api/coletor` | computadores pareados (aberto agora ou não, certificado), tribunais configurados e últimos pedidos |
| `POST /api/coletor/parear` · `DELETE /api/coletor/coletores/:id` | gera o código do computador (token de API com escopo `coletor`) · remove e corta o acesso |
| `GET /api/coletor/programa` | o `Rito Coletor.cmd` com o endereço deste servidor |
| `POST /api/coletor/tribunais` · `DELETE /api/coletor/tribunais/:tribunal` | `{ tribunal, endpoint, cpf? }` (sem a senha; se houver credencial do MNI com o mesmo endereço, a senha dela vai junto) |
| `POST /api/coletor/coletas` | `{ tipo: teste|coleta, processo_ids? }`: exige o coletor aberto; um pedido por vez |
| `GET /api/coletor/coletas/:id` · `POST .../cancelar` | andamento, processos e registro do pedido · cancelar |
| `GET /api/coletor/log?coleta=&limite=` | registro (o responsável vê o de todos) |
| `GET /api/coletor/validacoes` · `GET /api/coletor/validacoes/:id` | **validações salvas sozinhas** ao fim de cada teste/coleta (ou cancelamento/expiração): relatório com o pedido, o certificado (sem a chave, CPF mascarado), o computador, cada processo com o detalhe técnico do erro (HTTP, tipo e trecho da resposta do tribunal, CPF/CNPJ mascarados) e cada linha do registro. No painel: *baixar* (JSON) e *ver*. Cada uma também sai numa linha `[validacao]` no log do servidor |
| `/api/coletor/agente/*` | só o coletor (token `coletor`, que não abre nenhuma outra rota): `ola`, `proxima`, `coletas/:id/item`, `coletas/:id/log`, `coletas/:id/fim` |

- O coletor só conecta em `https://…jus.br`. Três falhas de conexão seguidas (token desplugado, PIN cancelado) param a
  coleta. Pedido que nenhum coletor pegou em 2 min, ou parado há 10 min, é encerrado com a explicação no registro.
- Testado de ponta a ponta com o coletor real (PowerShell 5.1) contra um PJe simulado com TLS mútuo e o A1 fictício
  dos testes. Para isso o coletor aceita, só por variável de ambiente, um `.pfx` (`RITO_COLETOR_PFX`) e a AC de teste
  (`RITO_COLETOR_CA_TESTE`, que libera `127.0.0.1`). Ainda falta o teste com um token A3 de verdade num tribunal.

## Meta: Direct do Instagram, Lead Ads e campanhas

O escritório usa um app da Meta próprio, configurado em **Configurações › Instagram e anúncios** (só o responsável),
para três coisas. Tudo pela Graph API oficial (`src/meta.js`, migração 041).

1. **Lead Ads vira lead.** O formulário de um anúncio do Facebook ou do Instagram entra em Clientes › Leads com origem
   "Anúncio (Meta)", campanha, anúncio, de onde veio e as demais respostas. O mesmo lead não entra duas vezes.
   - Chega pelo webhook `leadgen`.
   - Sem URL pública, chega pelo botão **Buscar leads agora**, que lê os formulários da página e traz os leads novos.
   - Opcional: mensagem informativa no WhatsApp para o lead com telefone. Ela só confirma que o contato chegou, sem
     promessa nem preço (Provimento 205/2021 da OAB).
2. **Direct do Instagram na caixa da equipe.** A conta profissional do Instagram precisa estar ligada à página.
   - As mensagens entram em Conversas com o selo "Instagram". Valem setor, puxar, respostas rápidas e assinatura.
   - A equipe responde pela caixa (Send API da página), só em texto e dentro da janela de 24 horas da Meta.
   - Sem telefone, a conversa nunca é ligada a cliente automaticamente: vira lead "Instagram" e vai para a equipe. O
     assistente não manda dado de processo por esse canal.
3. **Resultado das campanhas** (Clientes › Campanhas, só o responsável). Mostra gasto, cliques e leads de cada campanha
   da conta de anúncios (`ads_read`, só leitura, cache de 10 min), cruzados com os leads do Rito daquela campanha,
   quantos viraram cliente e quantos têm processo. Daí saem o custo por lead e o custo por cliente.

**Configuração**
- No app da Meta: tipo Empresa, com token de usuário do sistema. Permissões: `pages_show_list`,
  `pages_manage_metadata`, `pages_read_engagement`, `pages_messaging`, `instagram_basic`,
  `instagram_manage_messages`, `leads_retrieval` e `ads_read`.
- Como o app é do próprio escritório, as contas com papel no app usam o acesso padrão, sem passar pela revisão de apps
  da Meta. Para receber webhooks, o app precisa estar publicado (com link de política de privacidade).
- Na tela do Rito: token, App Secret, ID da página e, se quiser, a conta de anúncios (`act_…`). Depois **Testar
  conexão** (acha a página e o Instagram ligado) e **Assinar a página no app** (`leadgen` e `messages`).
- No painel da Meta, em Webhooks, cadastre a URL de callback e o verify token mostrados pelo Rito nos objetos **Page**
  (`leadgen`) e **Instagram** (`messages`). A URL usa `RITO_URL_PUBLICA`.

**Segurança**
- Token e App Secret ficam cifrados, amarrados ao escritório, e entram na troca da chave.
- Toda chamada leva o `appsecret_proof`; o token vai no cabeçalho, nunca na URL.
- O webhook tem token próprio por escritório. A verificação exige o verify token, e o POST exige a assinatura
  `X-Hub-Signature-256`.
- Variáveis: `META_VERSAO` (padrão `v23.0`). `META_GRAPH_URL` só vale fora de produção (testes).

## Integração com o painel do escritório

Com `WHATSAPP_PROVEDOR=painel`, o número do WhatsApp fica conectado no painel (WAHA) e o Rito é o "cérebro jurídico":
decide as respostas do assistente, os lembretes e o que a equipe escreve pelo Rito. O responsável gera uma **chave de
integração** (WhatsApp → Ajustes, ou `POST /api/integracoes`); ela aparece uma vez, fica guardada como hash e pode ser
revogada. O painel chama, com `Authorization: Bearer <chave>` (servidor a servidor, nunca do navegador):

| | |
|---|---|
| `POST /api/integracao/whatsapp/conexao` | `{ situacao: conectado|desconectado, numero?, nome? }` a cada mudança e a cada ~5 min (sem sinal há 15 min = desconectado) |
| `POST /api/integracao/whatsapp/recebida` | `{ telefone | jid, nome?, texto, id? }` → `{ acao, saida: [{ id, telefone, jid, texto }] }`: envie a `saida` já |
| `GET /api/integracao/whatsapp/saida` | lembretes e mensagens da equipe para enviar (busque a cada 10–30 s) |
| `POST /api/integracao/whatsapp/saida/:id` | `{ ok: true, wa_id? }` ou `{ ok: false, erro }`: confirma. Sem confirmação em 2 min, a mensagem volta para a fila |
| `GET/POST /api/integracoes` · `DELETE /api/integracoes/:id` | (com login, só o responsável) listar, gerar e revogar chaves |

## Trocar a chave dos segredos (`RITO_CHAVE_SEGREDOS`)

Troque se a chave vazou, se alguém que tinha acesso ao servidor saiu, ou periodicamente. Sem a chave antiga, os
segredos guardados não abrem mais (o escritório teria de digitar de novo a chave da IA, a senha do PJe etc.), então:

1. Gere a chave nova: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
2. No `.env` do servidor: ponha a chave **anterior** em `RITO_CHAVE_SEGREDOS_ANTIGA` e a **nova** em
   `RITO_CHAVE_SEGREDOS`. Reinicie a API: ela lê com as duas e tudo o que for salvo a partir daí sai com a nova.
3. Confira: `npm run segredos:trocar` (só lê): mostra quantos segredos serão regravados e lista qualquer um que **não**
   abra (chave antiga errada ou dado corrompido). Não siga enquanto houver item na lista.
4. Regrave: `npm run segredos:trocar -- --aplicar`. Cada segredo é aberto com a chave que funcionar e gravado de novo
   com a nova, no formato atual (v2, com AAD). Rodar de novo é seguro: o que já está atualizado é pulado.
5. Rode `npm run segredos:trocar` mais uma vez: tem que dar "a regravar: 0". Então apague `RITO_CHAVE_SEGREDOS_ANTIGA`
   do `.env`, reinicie a API e descarte a chave antiga.

O mesmo comando, sem trocar a chave, passa os segredos do formato antigo (v1, sem AAD) para o atual. Ele usa o mesmo
`DATABASE_URL` da API e percorre todos os escritórios com a RLS de cada um.

## MCP: Claude e outras IAs na agenda

Deixa a pessoa conversar com o Claude, o Claude Code ou outro cliente MCP sobre a própria agenda, tarefas e prazos.
Nasce **desligado**: o responsável liga em **Configurações › IA (MCP)**, e a página ensina a conectar. Cada pessoa cria o
próprio acesso, que age com o cargo e os processos dela.

| | |
|---|---|
| `GET /api/mcp/config` · `PUT /api/mcp/config` | `{ ligado, alterado_em, pode_mudar, endereco }`; só o responsável muda (`{ ligado }`) |
| `GET/POST /api/mcp/tokens` · `DELETE /api/mcp/tokens/:id` | acessos da própria pessoa: `{ nome, escopo: mcp_leitura\|mcp_escrita, dias? }` (padrão 90 dias); o token aparece uma vez |
| `GET /api/mcp/skill` | `rito-skill.zip`: skill opcional que ensina a IA a usar o Rito (`api/skill/rito`). O painel traz um pedido pronto para o Claude Code instalar e citar a skill no CLAUDE.md da pessoa (`PROMPT_SKILL`, em `painel/src/lib/mcp-conectar.ts`) |
| `POST /api/mcp` | a porta da IA (Streamable HTTP, sem sessão; versões 2026-07-28, 2025-11-25 e 2025-06-18), só com `Authorization: Bearer ritopat_...` |

O token do MCP só abre `/api/mcp`, e os outros tokens não abrem. Desligar o switch vale para a chamada seguinte.

| Ferramenta | Escopo | O que faz |
|---|---|---|
| `ver_agenda`, `ver_tarefas`, `ver_prazos`, `ver_radar` | leitura | compromissos, tarefas, prazos e o que pede atenção |
| `buscar` | leitura | acha o código de um cliente ou processo, pelo nome ou pelo número completo do processo |
| `calcular_prazo` | leitura | estima o vencimento com o calendário do tribunal; não grava |
| `criar_compromisso`, `alterar_compromisso`, `confirmar_compromisso`, `cancelar_compromisso` | escrita | agenda |
| `criar_tarefa`, `concluir_tarefa` | escrita | tarefas |

**Marcar, alterar e cancelar compromisso pedem duas chamadas.** A primeira só devolve uma prévia e um código; a segunda, com
o código, grava. O código vale 10 minutos, uma vez, para aquele acesso e aqueles dados. O servidor
exige o código e manda a IA mostrar a prévia, mas mostrar e esperar o sim depende da IA. Confirmar presença e criar ou
concluir tarefa gravam na hora, em uma chamada. Financeiro, conteúdo de intimações, mensagens, documentos e
cadastro de clientes não têm ferramenta.

**Máscara sempre ligada** (`src/mcp-mascara.js`, com as regras de `sigilo.js`):

| No Rito | O que a IA recebe |
|---|---|
| Maria da Silva Souza | `M. S. S. (cliente 12)` |
| Contato que ainda não é cliente | `Contato 7` |
| `0001567-89.2024.8.16.0014` | `processo 45` |
| Nome num texto livre (título, local, descrição, motivo, observações) | `[NOME]`, nunca iniciais nem código |
| Número num texto livre | `[TELEFONE]`, `[CPF]`, `[CNPJ]`, `[PROCESSO]` ou, sem tipo claro, `[DADO]` |

E-mail ou número de 8 dígitos ou mais escrito dentro do nome do cliente não entra nas iniciais nem é comparado pela busca.

Nos textos livres:

- **Nomes:** com cliente ou processo ligado ao registro, some cada parte do nome do cliente e de todos os clientes do
  processo. Sem ligação, somem o nome completo e duas ou mais partes vizinhas do nome da mesma pessoa. Contatos seguem a
  mesma regra.
- **Números:** some todo número de 8 dígitos ou mais, também com espaço, parênteses, hífen, barra ou `_`, além de CPF, CNPJ
  (também com letras), PIS e RG com ponto e CTPS. Ficam datas, horas, valores, lei com ano (`14133/2021`), número depois da palavra
  protocolo (`Protocolo 123456/2026`) e telefone com ponto.
  Outro número comprido, como um protocolo sem ano, some junto.

Com o MCP ligado, o painel mostra o código no topo da página do cliente e do processo. Final, ano e tribunal não saem, porque
juntos ajudariam a achar o processo público.

É pseudonimização, não anonimização: a LGPD continua valendo. O que a pessoa digita na conversa não passa pelo Rito.
Num texto livre, **primeiro nome ou sobrenome solto pode passar quando a pessoa não está ligada ao registro, até o primeiro
nome de um cliente cadastrado**. Também podem passar nome de terceiro desconhecido, apelido, telefone com ponto e dado
escrito de forma incomum. Nomes da equipe aparecem.

Ajustes no `.env`: `RITO_URL_PUBLICA` (endereço mostrado na página e aceito como origem) e `MCP_LIMITE_MIN` (chamadas por
minuto por acesso; padrão 60). As gravações têm limite próprio de 30 por hora por acesso.

### Avaliação com o Claude de verdade

Os testes provam o servidor; `node scripts/avaliar-mcp.js` prova o conjunto (descrições, instruções e modelo), com banco em
memória e dados fictícios. Usa o `claude` instalado e **gasta uso da conta de quem roda**, por isso fica fora do `npm test`.

São 15 conversas: 7 de consulta, 7 de alteração e 1 do resumo do dia, cada uma 3 vezes, num escritório novo. Resultado em
15/12/2026, com o modelo `claude-sonnet-5-5` e o Claude Code 2.1.348: **45 de 45** sem a skill e **44 de 45** com ela.
Na que reprovou (E6), a resposta estava certa, mas o conferidor não aceitava "não marquei"; corrigido, o E6 passou 3 de 3.
Em nenhuma a IA gravou antes do "sim". Uma conversa só, com o switch desligado no meio: a chamada seguinte foi recusada e a
IA explicou que o responsável precisa religar. O conector do Claude na web ainda não foi testado: exige o Rito publicado.

## Segurança: o que a API confere sozinha

- **Isolamento:** a API se recusa a subir se o papel do banco que ela usa passaria por cima da RLS (superusuário,
  BYPASSRLS ou dono das tabelas). Use `DB_PAPEL` (ex.: `rito_app`) ou um usuário sem esses poderes. Só para
  desenvolvimento: `PERMITIR_PAPEL_SEM_RLS=1` troca a recusa por um aviso. Com `usuarioId`, a visibilidade é fechada
  por padrão (só vê todos os processos quem tem `veTodos`). Gravar em algo ligado a processo exige ver o processo
  (migração 022).
- **Pooler:** o contexto do escritório usa `set_config` na sessão: use o pooler em modo **sessão** (não "transação").
- **Requisição malformada** responde 400; erro de uma requisição ou promessa esquecida não derruba o processo.
- **Tokens de API** não administram equipe nem integrações e não usam a credencial do PJe nem o coletor (só com login).
  O token do coletor só abre `/api/coletor/agente/*`; o corpo maior (8 MB) só vale com ele no cabeçalho.
- **MCP:** desligado de fábrica; o switch é lido do banco a cada chamada. Token próprio, que não serve em outra rota. Nome
  de cliente e número de processo saem trocados por código, e marcar, alterar ou cancelar
  compromisso exige o código da prévia (confirmar presença e tarefas gravam na hora). `Origin` de navegador só é
  aceito se for conhecido. Cada gravação entra na auditoria (`mcp.<ferramenta>`), e o log guarda ferramenta, resultado e
  tempo, nunca o token, os argumentos ou a resposta.
- **Login:** limite por IP, por e-mail neste IP e (mais alto) por e-mail no geral. Cookie de sessão com `Secure`
  sempre que o endereço não for localhost; `COOKIE_SECURE=0` tira só fora de produção (http na rede local).
  Sessões vencidas são apagadas de hora em hora.
- **Cadastro de escritório:** só fica aberto enquanto o banco não tem escritório (o primeiro, pelo passo a passo do
  painel); depois fecha em qualquer ambiente. `CADASTRO_ABERTO=1` abre, `CADASTRO_ABERTO=0` fecha de vez.
- **RLS fail-closed:** sessão sem `app.ve_todos = 'on'` não vê processo nenhum. A secretaria entra só com a lista
  (`app.so_lista`): vê a linha do processo e o Radar, mas o banco nega partes e documentos do PJe a ela.
- **Segredo que não abre** (chave mestra trocada sem a antiga, dado corrompido) vira linha `[segredos]` no log de erro,
  com o motivo e o lugar, nunca o valor.
- **Rito Coletor:** só é baixado com `RITO_URL_PUBLICA` em https (ou em localhost); não segue redirecionamento; só
  aceita a operação `consultarProcesso` (nunca registra ciência nem protocola), mesmo que o servidor peça outra. O
  envelope é lido como XML (DTD e entidades externas recusadas) e precisa ter exatamente um `consultarProcesso` no
  namespace do MNI, só com os campos da consulta. O SHA-256 do arquivo é publicado e conferido (veja "Coletor do token").
- **Segredos no banco** (chave de API da IA, conta do ChatGPT, segredo de webhook, senha e certificado do PJe): AES-256-GCM
  com a `RITO_CHAVE_SEGREDOS`. No formato atual (v2) o texto cifrado é amarrado ao escritório e ao tipo de segredo
  (AAD): copiar o valor de um escritório para outro no banco não abre. O formato antigo (v1) continua sendo lido.
  A senha e o certificado do PJe ficam amarrados ao advogado dono da credencial (escritório + usuário): copiar a linha
  para outro usuário não abre. A troca da chave regrava os valores antigos (v1 ou contexto geral) nesse formato. Troca da chave:
  "Trocar a chave dos segredos".
- **Webhooks:** endereço interno recusado também em IPv6 e IPv4 mapeado; o IP conectado é conferido; prazo total de 15 s;
  o envio acontece fora da conexão do banco.
- **Leitor de XML do MNI:** linear, com limites de tamanho de tag, profundidade e número de nós.


1. **Domicílio Judicial Eletrônico (Res. CNJ 455/2022).** Leva citação e intimação pessoal **à parte** (cadastro
   obrigatório para PJ e entes públicos, facultativo para PF); o **advogado** continua recebendo pelo DJEN, que o Rito
   já lê. O advogado vê as comunicações dos clientes em "Meus representados" (e-CPF/gov.br). Há API do CNJ, mas as
   credenciais são pedidas por **instituição com CNPJ** (sistemasnacionais@cnj.jus.br); não achamos API para advogado
   nem para sistema de escritório. **Atenção:** ler o inteiro teor pela API conta como ciência (art. 20) e abre prazo.
   Proposta: por enquanto, só orientar (e lembrar o cliente PJ de olhar o Domicílio); integrar só se um cliente PJ pedir
   credencial ao CNJ, e nunca abrir o teor sem ação explícita.
   Fontes: https://atos.cnj.jus.br/files/compilado18070620250603683f39ca8ca16.pdf ·
   https://www.cnj.jus.br/wp-content/uploads/2025/02/manual-domicilio-ed3-2025-1.pdf
2. **Autos além do PJe (e-SAJ, eproc, Projudi).** Sem caminho oficial com credencial individual de advogado (ver acima).
   O TJSP migra do e-SAJ para o eproc desde 2025, em 8 ciclos. Proposta: seguir com DJEN + DataJud para esses
   tribunais e acompanhar pela tabela `tribunais_sistemas`.
3. **WhatsApp com `baileys`.** Não oficial (protocolo do WhatsApp Web): risco de banimento do número e de infração aos
   termos. Hoje é extra opcional, com aviso, e não vem instalado; o padrão é o simulador. O painel (WAHA) também
   conecta pelo WhatsApp Web, então tem o mesmo risco. Decidir:
   manter assim ou ir para a API oficial (WhatsApp Business Platform, que é paga por conversa).
4. **Tribunal e sistema como dado.** Feito: tabela `tribunais_sistemas` (acima). Falta conferir as linhas sem
   `conferido_em`.

5. **Cliente sem autorização de mensagens (ou depois do SAIR) consultando pelo WhatsApp.** Hoje a autorização vale para
   os lembretes que o escritório manda; quem escreve ainda recebe o resumo do próprio processo. Decidir se o SAIR deve
   também cortar as respostas automáticas.

## Editor de peças (Parte 2)

Tela de teste em `http://127.0.0.1:<PORT>/editor` (`hud/editor.html`, só fora de produção). Só a equipe jurídica
(advogados e estagiários); peça ligada a processo que a pessoa não vê também some (RLS, migração `024_editor_pecas.sql`).

- **Modelos padrão** (`src/pecas-modelos.js`): petição inicial cível, contestação, petição simples e procuração ad
  judicia. Os campos `{{cliente.nome}}`, `{{processo.vara}}`, `{{processo.numero}}`, `{{advogado.nome}}`,
  `{{data_extenso}}`... se preenchem com os dados do escritório, do advogado, do cliente e do processo; o que o Rito não
  sabe (ex.: `{{parte_contraria}}`) fica em amarelo para preencher. O escritório salva os próprios modelos.
- **Formatação automática** (`src/pecas-doc.js`), padrão ABNT, ajustável pelo responsável: A4; margens 3 cm (superior e
  esquerda) e 2 cm (inferior e direita) e fonte 12 com entrelinha 1,5 (NBR 14724); recuo de 1,25 cm; citação longa com
  recuo de 4 cm, fonte 10 e entrelinha simples (NBR 10520); títulos numerados I, II / 1, 2 ou 1, 1.1 (NBR 6024); número da
  página no canto superior direito; timbrado no cabeçalho e no rodapé.
- **Conteúdo em JSON** (blocos: parágrafo, título, citação, lista, quebra de página; trechos com negrito, itálico e
  sublinhado), validado no servidor: nada de HTML do navegador. Colar traz só o texto.
- **Salvar com versão**: quem abriu a versão 3 não sobrescreve a 4 de outra pessoa (409). Histórico a cada 5 min de
  edição ou quando outra pessoa edita, com restaurar.
- **.docx** gerado aqui mesmo (ZIP + XML, sem biblioteca), com os estilos do escritório ("Corpo do texto", "Título",
  "Citação longa"). **PDF** pela impressão do navegador, com as mesmas margens e o número da página.

| | |
|---|---|
| `GET /api/pecas?processo=&cliente=&arquivadas=1` · `POST /api/pecas` | lista · `{ modelo?: "padrao:contestacao" \| id, processo_id?, cliente_id?, titulo? }` |
| `GET /api/pecas/:id` · `PUT /api/pecas/:id` · `DELETE /api/pecas/:id` | abrir (com `pendentes`) · salvar `{ versao, conteudo?, titulo?, situacao? }` · arquivar |
| `GET /api/pecas/:id/docx` | baixar o Word |
| `GET /api/pecas/:id/versoes[/:v]` · `POST /api/pecas/:id/restaurar` | histórico · `{ versao, versao_atual }` |
| `POST /api/pecas/:id/preencher` | preenche de novo os campos com os dados atuais (ex.: o DataJud trouxe a vara) |
| `GET /api/pecas/modelos` · `POST /api/pecas/modelos` · `DELETE /api/pecas/modelos/:id` | modelos (padrão + do escritório; `de_peca` cria a partir de uma peça) |
| `GET /api/pecas/config` · `PUT /api/pecas/config` | formatação do escritório (só o responsável muda) |

Próximos passos do editor: notas de rodapé, PDF gerado no servidor (para o protocolo) e assinatura digital com o
certificado A1 (veja RITO-PARTE-2.md).

## Legislação (Jurídico Open)

Busca na legislação brasileira com fonte verificável, usando o índice do [Jurídico Open](https://github.com/criptogus/juridico-open)
(MIT; acervo [ctresb/leis](https://github.com/ctresb/leis), MIT). Cobre a Constituição, as leis e decretos federais e a
jurisprudência publicada no índice (súmulas, temas); **não** tem leis estaduais nem municipais.

- **Instalar**: `npm run legislacao` baixa a release `indice-v4-*` mais nova (≈ 440 MB compactado, ≈ 1,5 GB em disco),
  confere o SHA-256 publicado e o schema e só então troca o arquivo. Destino: `LEGISLACAO_INDICE` ou
  `dados/legislacao/indice.sqlite` (fora do Git). Sem o arquivo, as rotas respondem 503 e o resto da API segue normal.
  Para atualizar, rode de novo e reinicie a API.
- **Sem Python**: o índice é SQLite com FTS5, lido pelo `node:sqlite` em modo só leitura, numa thread à parte
  (uma busca por termo muito comum leva centenas de ms e não pode travar as outras rotas). Consulta presa passa de 15 s: a
  thread é derrubada e a próxima abre outra.
- **Atalhos**: "art. 186 CC", "art. 300 CPC", "art. 5º da Constituição", "cdc vício do produto" vão direto à norma
  compilada (CF, CC, CPC, CPP, CP, CDC, CTN, CLT, ECA, LGPD, EAOAB e algumas leis de uso diário; lista em
  `src/legislacao-consultas.js`). Sem atalho, a busca é por palavras (todas), com o número do artigo primeiro.
- **Proveniência**: cada resultado traz o arquivo, as linhas, o commit do acervo, o SHA-256 do documento e o link oficial.
- **Limites**: a maior parte do acervo é o texto **original** publicado (sem alterações posteriores); só os códigos e
  leis mais usados vêm compilados, e o resultado diz qual é (`compilada`). Conversão e OCR podem ter erro; nada aqui
  certifica vigência. Artigo com número repetido (ex.: ADCT) volta com todas as ocorrências, sem escolher por heurística.

No editor de peças, a aba **Leis** busca, mostra o artigo inteiro e insere como citação longa (NBR 10520: recuo de 4 cm,
fonte menor) com a referência, ex.: "(CC, art. 186)", logo depois do parágrafo onde estava o cursor.

**Conferir citações** (aba Leis, nos dois editores): acha no texto cada artigo ("arts. 186 e 927 do CC", "(CPC, art. 373,
I)", "art. 14 da Lei 8.078/90", "do mesmo código"), lei, súmula, tema, ADI/ADPF e julgado, e confere com o acervo:

- **erro**: artigo ou súmula que não existe; artigo, inciso ou norma revogados ou vetados; súmula cancelada;
- **atenção**: inciso ou parágrafo que não aparece no artigo; artigo ausente do texto *original* (pode ter sido incluído
  depois); na citação longa, **o texto citado não bate** com o artigo (pedaços com "[...]" valem);
- **conferir**: artigo sem a lei, súmula sem o tribunal, lei com o mesmo número em anos diferentes, lei estadual ou
  municipal (fora do acervo) e **acórdãos** (REsp, AgInt, apelação etc.: o acervo não tem; confira no site do tribunal).

É comparação de texto, sem IA (`src/legislacao-citacoes.js`). Dentro da citação longa só vale a referência do fim:
o resto é texto da fonte. A conferência não altera a peça e não diz se o artigo sustenta o argumento: isso é leitura.

Só a equipe jurídica (advogados e estagiários).

| rota | o que faz |
| --- | --- |
| `GET /api/legislacao/status` | `{ disponivel, commit, documentos, artigos, gerado_em }` |
| `GET /api/legislacao/busca?q=&limite=&pagina=&vigentes=1&tipo=&uf=&ano=&norma=&modo=todas|qualquer|frase` | `{ resultados, atalho, acervo, aviso }`; no `trecho`, o termo achado vem entre os caracteres 0x02 e 0x03. `escopo=leis` deixa de fora a jurisprudência; `escopo=jurisprudencia` busca só súmulas, temas, OJs, PUIL e ações de controle (`tribunal=stf|stj|tst|tnu|trf4|stm` filtra), traz "súmula 37 stj", "tema 1078" ou "ADI 4277" direto e cada resultado vem com `enunciado` (tese/enunciado já limpo para citar), `tribunal` e `sem_tese` (tema afetado, ainda sem tese) |
| `GET /api/legislacao/artigo?norma=constituicao.md&numero=5` | o artigo com todas as ocorrências e a `referencia` |
| `POST /api/legislacao/conferir` | `{ blocos: [{ texto, citacao }] }` ou `{ texto }` (até 300 mil caracteres) → `{ citacoes, resumo, acervo, aviso }`; cada citação com `nivel` (ok, atencao, erro, conferir), `codigo`, `mensagem`, `bloco` e o texto da fonte |

## Backup e restauração

O Rito guarda dados em dois lugares: no **PostgreSQL** e na pasta de **documentos privados** (`DOCS_PASTA`, padrão
`api/.documentos-privados`). O backup automático de bancos gerenciados (Supabase, Neon, RDS) costuma cobrir só o
banco e por uma janela limitada (em geral 7 a 30 dias, conforme o plano) — **ele não copia os arquivos em disco**.

Por isso a API traz dois comandos que juntam o dump completo do banco (`pg_dump --format=custom`) e a pasta
`DOCS_PASTA` num único arquivo `.ritobkp` cifrado com **AES-256-GCM** (chave derivada via `scrypt`), conferindo o
`sha256` de cada documento na hora de gravar e na hora de restaurar (`src/backup.js`, Issue #31).

### Pré-requisitos

- **PostgreSQL 15+ de verdade** com as ferramentas `pg_dump`, `pg_restore`, `psql` e `tar` no `PATH` (não roda sobre
  `npm run banco-local` / PGlite).
- **`RITO_CHAVE_BACKUP`** no `.env` com pelo menos 16 caracteres (ex.:
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`). **Guarde essa chave fora do servidor**,
  num cofre de senhas separado do arquivo `.ritobkp`: sem ela ninguém abre o backup.
- **`BACKUP_DATABASE_URL`** (opcional): se o `DATABASE_URL` da aplicação usa um usuário restrito sem `BYPASSRLS`, aponte
  `BACKUP_DATABASE_URL` para um usuário superusuário ou com `BYPASSRLS` — do contrário a RLS esconderia linhas e o
  script recusa fazer backup incompleto. **Quando definido, ele vale no lugar do `DATABASE_URL`** (inclusive o que está no
  `.env`), tanto no backup quanto na restauração.
- Variáveis `PG*` soltas no ambiente (`PGUSER`, `PGPASSWORD`, `PGSSLMODE`...) são ignoradas: vale só o endereço.

### Fazer o backup

```sh
cd api
npm run backup                              # grava em api/backups/rito-AAAA-MM-DD-HH-MM-SS.ritobkp (hora em UTC)
npm run backup -- /mnt/cofre/rito-hoje.ritobkp   # ou num caminho escolhido
```

- O backup nunca sobrescreve um arquivo existente e só recebe o nome final depois de cifrado por inteiro.
- **Fica fora do `.ritobkp`:** o `.env` e as sessões do WhatsApp (`.whatsapp-sessoes/` ou `WA_PASTA`; depois de
  restaurar, conecte de novo pelo QR code). Guarde a `RITO_CHAVE_SEGREDOS` no cofre de senhas: sem ela, as chaves de API
  guardadas no banco restaurado não abrem.
- A pasta de documentos só pode ter arquivos e pastas comuns: se houver um atalho (link simbólico) dentro dela, o backup
  é recusado.
- Se algum documento registrado no banco estiver faltando ou com conteúdo diferente, o `.ritobkp` **é gravado mesmo
  assim**, mas o comando mostra `ATENÇÃO` com a lista e termina com código de saída `1`: configure o alerta do agendador
  para disparar com qualquer saída diferente de `0`. A restauração faz a mesma conferência e se comporta igual.
- Em produção, agende `npm run backup` todo dia (cron ou timer do systemd), envie o `.ritobkp` para armazenamento fora
  do servidor (outro provedor/bucket) e mantenha pelo menos 30 cópias diárias.

### Restaurar do zero (testado apagando banco e documentos)

A restauração **sempre** exige um banco vazio e uma pasta `DOCS_PASTA` vazia: ela nunca apaga nem mistura dados que já
estão no ar.

1. **Prepare o destino.** Conecte no banco de manutenção (`postgres`) do servidor novo passando a senha por
   variável, nunca dentro do endereço na linha de comando (endereço com senha aparece para outros usuários no `ps`):
   ```sh
   export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres
   read -rs PGPASSWORD && export PGPASSWORD      # digite a senha (não fica no histórico)
   psql -d postgres -c "CREATE ROLE rito_app NOLOGIN;"     # só se a aplicação usa DB_PAPEL=rito_app
   psql -d postgres -c "CREATE DATABASE rito_restaurado;"
   unset PGHOST PGPORT PGUSER PGPASSWORD
   ```
   Escolha também uma pasta vazia (ou que ainda não existe) para os documentos. A restauração deixa essa pasta com
   permissão `700` (só o dono do processo lê).
2. **Aponte as variáveis e rode a restauração:**
   ```sh
   cd api
   BACKUP_DATABASE_URL="postgres://postgres@127.0.0.1:5432/rito_restaurado?sslmode=disable" \
   DOCS_PASTA="/caminho/documentos-restaurados" \
   RITO_CHAVE_BACKUP="sua-chave-do-cofre" \
   npm run restaurar -- backups/rito-2026-12-07-18-00-00.ritobkp
   ```
3. **Confira o resultado:** o script decifra e valida a integridade (tag GCM) antes de tocar no banco, executa
   `pg_restore --single-transaction --exit-on-error`, copia os documentos e confere o `sha256` de cada arquivo
   registrado em `documentos_arquivos`.
4. **Vire a aplicação** para o banco e a pasta restaurados (`DATABASE_URL` e `DOCS_PASTA`) e suba `npm start`.

### Quem consegue restaurar e quanto tempo leva

- **Quem:** qualquer responsável técnico com acesso ao banco de destino, ao arquivo `.ritobkp` e à `RITO_CHAVE_BACKUP`
  no cofre de senhas do escritório.
- **Tempo:** o teste automatizado (`testes/backup.test.js`) cria um PostgreSQL real temporário, popula dois escritórios
  e documentos, gera o `.ritobkp`, **apaga o banco e a pasta de documentos**, restaura tudo do zero e verifica RLS,
  triggers de imutabilidade (`auditoria` e `documentos_arquivos`), sequências e SHA-256 — o ciclo completo leva cerca de
  **2 segundos** em base pequena (em produção escala com o tamanho do banco e dos documentos).

## DataJud: termos de uso

Uso legal e **não comercial**; o CNJ não garante precisão nem atualidade dos dados; a chave pública pode mudar a
qualquer momento (fica no `.env`). Processos em segredo de justiça não aparecem.

## Cache em memória

Leituras de `/api/ajustes` usam cache em memória por conta/usuário/papel (`src/cache.js`), com `ETag`, `304 Not Modified`
e invalidação imediata em qualquer escrita da conta. O cache fica na memória do processo Node e **supõe instância única**
(se rodar múltiplas réplicas da API atrás de balanceador, desative com `CACHE=0` no `.env`).

## Ainda não tem (próximos passos)

- Documentos **enviados** ao cliente e não abertos (entra quando o módulo de documentos for portado).
- WhatsApp: mídia (áudio, foto, documento) só aparece como "mensagem sem texto"; aviso automático ao cliente quando
  chega novidade (hoje o advogado gera o resumo e envia).
- Envio de e-mail (recuperação de senha, confirmação de cadastro, resumo diário) e 2FA.
- Captcha no formulário público de contato (hoje: limite por IP e campo-armadilha).


## Calendários forenses oficiais

Não existe API pública oficial de feriados forenses (nem no CNJ, nem na PDPJ, nem na BrasilAPI, que só traz os nacionais). Cada tribunal publica o seu calendário em página ou ato próprio, então o Rito guarda as datas **com a fonte de cada linha** na tabela `calendarios_forenses` (migração `013`), preenchida a partir dessas páginas:

| Tribunal | Anos | Fonte |
|---|---|---|
| `tjes` | 2026 | https://www.tjes.jus.br/consultas/feriados |
| `tjdft` | 2026 e 2027 | https://www.tjdft.jus.br/feriados-e-expedientes-suspensos |
| `tjpe` | 2026 e 2027 | Ato Conjunto 43/2025 (DJe 304/2025), https://portal.tjpe.jus.br/-/tjpe-divulga-calend%C3%A1rio-de-feriados-forenses-de-2026 |
| `tjsp` | 2026 | Provimento CSM 2.813/2025 (DJe 25/11/2025) e 2.845/2026; calendário em PDF do TJSP |
| `tjmg` | 2026 | Portaria Conjunta 1.798/PR/2026 (DJe 13/04/2026), https://www8.tjmg.jus.br/institucional/at/pdf/pc17982026.pdf |
| `tjpr` | 2026 | Decreto Judiciário 621/2025-P-SEP, https://www.tjpr.jus.br/documents/d/comunicacao/sei_12428873_decreto |
| `tjba` | 2026 | Decreto Judiciário 1.050/2025 (DJe 3.944, de 05/12/2025), https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/Decreto-1050-25_-expediente-forense-2026.pdf |
| `tjsc` | 2026 | Resolução GP 1/2026 com o anexo da Resolução GP 37/2026 (DJe 4.744, de 10/06/2026), https://busca.tjsc.jus.br/dje-consulta/rest/diario/caderno?edicao=4744&cdCaderno=4 |
| `tjrs` | 2026 e 2027 | Ato 05/2025-OE e Ato 06/2026-OE, https://www.tjrs.jus.br/static/2025/10/Ato_05_2025_OE-Feriados-2026.pdf e https://www.tjrs.jus.br/static/2026/10/SEI_10087781_Ato_06_2026___ORGAO_ESPECIAL.pdf |

**2027:** só TJPE (Ato 1.502/2026), TJDFT (Portaria Conjunta 85/2026) e TJRS já publicaram. TJSP, TJMG, TJPR, TJBA, TJSC e TJES ainda não tinham o ato em 07/12/2026 (o TJSP costuma publicar em novembro; o TJSC, em janeiro). Até lá, 2027 usa a lista genérica e avisa.

**Ainda sem calendário:** TJGO (o site bloqueia o download automático; só há notícia com datas parciais), TJRJ (o portal só lista atos avulsos de suspensão, mês a mês, sem calendário fechado; o próprio portal avisa que não substitui o DJERJ) e os demais. Só entra tribunal com o ano completo: calendário parcial faria o ano contar como coberto e daria prazo errado.

- `feriado`, `recesso` e `expediente_suspenso` (o tribunal declarou que não há expediente) não contam como dia útil (CPC, art. 216). `ponto_facultativo` **não muda o vencimento**: só gera aviso, porque o prazo corre salvo suspensão do expediente pelo tribunal.
- Nos anos que o calendário cobre, ele **substitui** a lista genérica de feriados nacionais (ex.: o TJPE transferiu o Corpus Christi de 4 para 22/06/2026 e tem recesso em junho).
- Feriado municipal de comarca fica na coluna `comarca` e ainda **não** entra na conta; o aviso lembra de cadastrá-lo em `PUT /api/ajustes`.
- **Para acrescentar tribunal ou ano:** nova migração `NNN_calendarios_<tribunal>_<ano>.sql` com `INSERT INTO calendarios_forenses`, sempre com `fonte_url` e `conferido_em`, copiando da página ou do ato oficial. Não use blogs nem sites de calendário. A aplicação só consegue ler a tabela (RLS).
- **Suspensões locais do TJSP** (por comarca, em geral só de processos físicos) e as de outros tribunais por instabilidade de sistema são publicadas em atos avulsos e **não** estão na tabela: confira no tribunal.
