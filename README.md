<p align="center"><a href="#bugs-e-prs"><img src="https://img.shields.io/badge/%F0%9F%90%9E%20Bugs%20e%20PRs-leia%20antes%20de%20abrir-c62828?style=for-the-badge" alt="Bugs e PRs: leia antes de abrir"></a></p>

> [!IMPORTANT]
> **Repositório novo (10/12/2026).** O histórico do sprint de 48 horas foi arquivado e este repositório começou limpo, com os
> mesmos autores. Se você participou do sprint e o `git pull` der erro, rode uma vez dentro da pasta:
> ```
> git fetch origin
> git reset --hard origin/main
> ```
> Atenção: isso descarta alterações locais. Mande antes num PR o que ainda quiser aproveitar.

<div align="center">

<img src="marca/simbolo.svg" width="112" alt="Rito" />

# Rito

**O sistema aberto para escritórios de advocacia. Grátis, aberto e no seu servidor.**

Prazos, processos, clientes, WhatsApp, agenda e financeiro num lugar só, com o site do escritório junto.

[![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-2e7d5b?style=flat-square)](./LICENSE)
[![Node 24+](https://img.shields.io/badge/node-24%2B-1c2026?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![React 19](https://img.shields.io/badge/react-19-1c2026?style=flat-square&logo=react&logoColor=white)](https://react.dev)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-RLS-1c2026?style=flat-square&logo=postgresql&logoColor=white)](#dados-e-segurança)
[![Testes](https://img.shields.io/badge/testes-370%20passando-2e7d5b?style=flat-square)](#comandos-disponíveis)
[![Open source](https://img.shields.io/badge/open%20source-0800-c62828?style=flat-square)](#bugs-e-prs)

<br />

<a href="./INSTALAR.md"><img src="https://img.shields.io/badge/%E2%AC%87%20Como%20instalar-1c2026?style=for-the-badge" alt="Como instalar" height="44" /></a>
&nbsp;
<a href="https://x.com/mongarde_"><img src="https://img.shields.io/badge/Seguir%20no%20X-000000?style=for-the-badge&logo=x&logoColor=white" alt="Seguir @mongarde_ no X" height="44" /></a>

<br /><br />

<img src="painel/previas/01-radar.jpg" alt="Radar do Rito: o dia do escritório numa tela" width="100%" />

</div>

## 🚧 Pedágio

O Rito é grátis. O pedágio não custa nada: é seguir quem fez. Dentro do painel, a página **Pedágio** tem os mesmos botões.

- [ ] [Seguir o @mongarde_ no X](https://x.com/mongarde_)
- [ ] [Seguir o @ulyssesvercosa no X](https://x.com/ulyssesvercosa)
- [ ] [Seguir o @_Anderson_kl no X](https://x.com/_Anderson_kl)
- [ ] [Seguir o @FelipeMolenda no X](https://x.com/FelipeMolenda)
- [ ] [Seguir o @euyuriadriel no X](https://x.com/euyuriadriel)
- [ ] [Seguir o @lucashfelix47 no X](https://x.com/lucashfelix47)
- [ ] [Seguir o @Rakiidan no X](https://x.com/Rakiidan)
- [ ] [Seguir o @cavalcareadv no X](https://x.com/cavalcareadv)
- [ ] [Seguir o @luizhfr9 no X](https://x.com/luizhfr9)
- [ ] [Seguir o @alcymarjunior no X](https://x.com/alcymarjunior)
- [ ] ⭐ Dar uma estrela aqui no Rito

## Instalação rápida

Para testar no seu computador. Precisa só do **Node.js 24+**: não precisa de PostgreSQL nem Docker.

```bash
git clone https://github.com/matheusmongarde/rito.git
cd rito/api && npm ci && cp .env.example .env
npm run banco-local        # terminal 1: banco local em arquivo
npm start                  # terminal 2: API em http://127.0.0.1:3000
cd ../painel && npm ci && npm run dev   # terminal 3: painel em http://127.0.0.1:5173
```

Antes do `npm start`, preencha no `api/.env` as duas linhas do banco local:

```bash
DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres?sslmode=disable
DB_PAPEL=rito_app
```

Abra <http://127.0.0.1:5173> e siga o passo a passo para criar o escritório. Para pôr no ar num servidor, com domínio e
HTTPS, siga o **[INSTALAR.md](./INSTALAR.md)**.

## Atualizações

- **15/12/2026 · Converse com a sua agenda pelo Claude (MCP).** O responsável liga em **Configurações › IA (MCP)** e cada
  pessoa conecta o Claude, o Claude Code, o Codex, o Cursor ou outro cliente MCP ao próprio acesso, só para consultar ou
  também para alterar. Nome de cliente e número de processo chegam à IA como código. Para marcar, alterar ou
  cancelar um compromisso, o Rito exige o código da prévia e manda a IA mostrá-la; mostrar e esperar o seu sim depende da
  IA. Confirmar presença e criar ou concluir tarefa gravam na hora. Há uma skill opcional para baixar. Vem **desligado**. Detalhes em
  [api/README.md](./api/README.md#mcp-claude-e-outras-ias-na-agenda).
- **11/12/2026 · Rito no ar pelo computador do escritório, sem VPS.** O `INSTALAR.md` ganhou a Opção B, com Cloudflare Tunnel: endereço próprio e HTTPS sem abrir porta no roteador. A instalação rápida também mostra as duas linhas do `.env` para o banco local. Feito por [@mongarde_](https://x.com/mongarde_).
- **11/12/2026 · Instalação no servidor sobe de primeira e aviso claro no WhatsApp não oficial.** O `INSTALAR.md` agora cria o usuário do banco com `BYPASSRLS` (sem ele a API recusava as migrações na primeira subida), protege o `.env`, liga o modo produção com `RITO_URL_PUBLICA` e põe cabeçalhos de segurança no Caddy. No painel, os provedores de WhatsApp não oficiais avisam que o número pode ser bloqueado, recomendam a API oficial da Meta e deixam claro que o Rito não se responsabiliza pelo uso indevido do WhatsApp. Feito por [@mongarde_](https://x.com/mongarde_), a partir do relato de [marceloceccon](https://github.com/marceloceccon).
- **10/12/2026 · Melhorias de leitura, celular e site do escritório.** Corrige contraste da bolha de resposta do WhatsApp no modo noturno, sobreposição do cartão de audiências do Radar no celular, acessibilidade do modal da Agenda e preservação de `?conta=` na política de privacidade da landing. Feito por [@lucashfelix47](https://x.com/lucashfelix47).
- **10/12/2026 · Assistente Virtual no WhatsApp.** Atende quem ainda não é cliente: lê e entende cada mensagem antes de
  responder, nunca pergunta o que a pessoa já contou, pede os documentos do caso, classifica o contato e marca a reunião
  inicial. Não fala de preço nem opina sobre o caso, e passa para a equipe na hora em caso de urgência (agressão, prisão,
  audiência marcada). Vem **desligado**: ligue no botão **Ligar assistente**, na tela do WhatsApp. Feito pelo
  [@mastof](https://github.com/mastof). Saiu também o guia de instalação no servidor ([INSTALAR.md](./INSTALAR.md)) e o
  Rito passou para o Node.js 24.
- **09/12/2026 · Rito v1.** Painel novo com o Radar na entrada, WhatsApp por setores com vários números, cargos com
  permissão por módulo, chat da equipe, notificações, site do escritório editado pelo painel, entrada com passo a passo
  para criar o escritório, página Pedágio e licença MIT.
- **08/12/2026 · A galera entrou.** Backup cifrado do banco e dos documentos, com restauração testada
  ([@euyuriadriel](https://x.com/euyuriadriel)). Faturamento: casos, cobrança, horas e fatura
  ([@luizhfr9](https://x.com/luizhfr9)). Clientes com CPF/CNPJ validados, ficha completa, filtros e correções no painel
  ([@lucashfelix47](https://x.com/lucashfelix47)).
- **07/12/2026 · Painel e site.** Painel em React ligado à API, telas de honorários, documentos, auditoria e LGPD, e o site
  do escritório com formulário e política de privacidade.
- **06/12/2026 · O desafio.** Às 8h51 saiu o post no X: um sistema inteiro para advogados, de graça, feito pela comunidade.
  No mesmo dia chegou a API com Radar, processos pelo DataJud, intimações do DJEN, WhatsApp e equipe
  ([@mastof](https://github.com/mastof)), e a landing de advocacia.

## Sobre

O Rito organiza o dia de um escritório de advocacia: o que vence hoje, o que chegou do tribunal, quem mandou mensagem e
quanto falta receber. Nasceu de um desafio lançado no X, feito em grupo e em público em 48 horas, e é de graça para
sempre.

> Feito para o escritório pequeno e médio, do advogado sozinho à banca com equipe. Cada escritório fica isolado no banco,
> e cada pessoa da equipe vê só o que o cargo dela permite.

## O que o sistema reúne

- **Radar:** o dia do escritório numa tela: prazos, audiências, intimações a ler, andamentos novos e o que está atrasado.
- **Processos:** acompanhamento pelo DataJud (CNJ), intimações do DJEN, prazos contados com o calendário forense de cada
  tribunal, cronograma do processo e acesso ao PJe pelo MNI.
- **Peças e petições:** editor de peças, modelos, legislação e jurisprudência, conferência de citações.
- **Clientes:** ficha completa, CPF/CNPJ validados (inclusive o CNPJ alfanumérico), leads e campanhas.
- **WhatsApp:** caixa de atendimento por setores, vários números, fila, notas internas, respostas rápidas e o Assistente
  Virtual (opcional).
- **Agenda:** semana em grade de horas, audiências, perícias e lembretes ao cliente.
- **Claude e outras IAs (MCP):** pergunte à sua IA o que há na agenda, nas tarefas e nos prazos, ou peça para remarcar.
  Clientes e processos vão trocados por códigos. Vem desligado.
- **Financeiro:** contratos e recebimentos, horas, despesas, faturas e relatórios.
- **Equipe:** cargos com permissão por módulo, chat da equipe e notificações.
- **Site do escritório:** landing pronta dentro das regras da OAB (Provimento 205/2021), editada pelo painel.

<table>
  <tr>
    <td><img src="painel/previas/02-processos.jpg" alt="Processos"></td>
    <td><img src="painel/previas/04-whatsapp.jpg" alt="WhatsApp"></td>
  </tr>
  <tr>
    <td><img src="painel/previas/05-agenda.jpg" alt="Agenda"></td>
    <td><img src="painel/previas/06-financeiro.jpg" alt="Financeiro"></td>
  </tr>
  <tr>
    <td><img src="painel/previas/03-clientes.jpg" alt="Clientes"></td>
    <td><img src="painel/previas/07-entrada.jpg" alt="Entrada"></td>
  </tr>
</table>

## WhatsApp

O jeito de conectar fica no `.env` da API, em `WHATSAPP_PROVEDOR`:

| Modo | Como funciona | Quando usar |
| --- | --- | --- |
| **`simulador`** (padrão) | Nada sai do servidor: um painel de teste faz o papel do celular do cliente. | Conhecer o Rito e testar o atendimento. |
| **`painel`** | O número fica conectado num painel de WhatsApp (WAHA) e o Rito recebe e envia por ele, com uma chave de integração. | Operação com um gateway que você já usa. |
| **`qr`** — não oficial | Login por QR Code, como o WhatsApp Web (`npm install baileys qrcode`). | Teste com número secundário. |

> ⚠️ **O modo `qr` não é a API oficial da Meta.** Os termos do WhatsApp não permitem e o número pode ser bloqueado. Use um
> número de teste.

**Assistente Virtual.** Atende sozinho o contato novo, com ou sem IA: sem IA, entende pelas regras; com IA, entende e
escreve melhor. A IA de cada escritório se escolhe em **Configurações › WhatsApp › IA**: Ollama no próprio servidor
(grátis), Claude, ChatGPT, Gemini ou nenhuma. A equipe pode assumir qualquer conversa e o assistente para na hora.

## Tecnologias

- **API:** Node.js 24, sem framework, módulos ES.
- **Banco:** PostgreSQL 15+ com Row Level Security. Para desenvolver, um banco local em arquivo (PGlite), sem instalar nada.
- **Painel:** React 19, TypeScript, Vite e Tailwind CSS v4.
- **Site:** HTML e CSS estáticos, ligados à API.
- **Integrações:** DataJud (CNJ), DJEN, MNI do PJe, WhatsApp, Meta (Instagram e Lead Ads) e provedores de IA.

## Requisitos

- Node.js 24 ou superior (o `.nvmrc` já aponta).
- Para produção: PostgreSQL 15+ (no servidor ou gerenciado, como Supabase e Neon) e um domínio com HTTPS.
- Chave pública do DataJud, gratuita, para acompanhar os processos.

## Instalação no servidor

O passo a passo completo está no **[INSTALAR.md](./INSTALAR.md)**:

1. **Servidor:** uma VPS com Node.js 24+ e PostgreSQL 15+.
2. **Banco:** um usuário dono do banco e o papel `rito_app`, que separa os escritórios.
3. **API:** `git clone`, `npm ci` e o `.env` preenchido. As tabelas são criadas sozinhas ao subir.
4. **Painel:** `npm run build` e o Caddy servindo tudo com HTTPS automático.
5. **No ar:** o serviço do systemd mantém a API ligada.

### Como atualizar

```bash
cd api && npm run backup     # backup antes de tudo
git pull
cd api && npm ci
cd ../painel && npm ci && npm run build
# reinicie a API: as migrações novas rodam sozinhas ao subir
```

## Primeiro acesso

Na primeira vez que abre, o painel mostra o passo a passo, e a criação da conta já faz parte dele:

1. **Escritório**, **Você** e **Acesso:** os dados do escritório e a conta do responsável, com e-mail e senha forte.
2. **Quem fez o Rito:** o pedágio, com o botão de seguir a galera.
3. **Revisar** e entrar. Depois disso, o cadastro público se fecha; a equipe você cadastra em **Escritório › Equipe**,
   cada um com o seu cargo.

Para ver o sistema cheio de dados de exemplo no computador: `npm run seed`, na pasta `api`.

## Comandos disponíveis

Na pasta **`api/`**:

| Comando | Uso |
| --- | --- |
| `npm start` | Sobe a API (e roda as migrações pendentes). |
| `npm run banco-local` | Banco de desenvolvimento em arquivo, sem instalar PostgreSQL. |
| `npm test` | Roda os 371 testes, inclusive a bateria de ataque. |
| `node scripts/avaliar-mcp.js` | Avalia o MCP com o Claude de verdade (gasta uso da sua conta). |
| `npm run seed` | Preenche um escritório de exemplo. |
| `npm run backup` / `npm run restaurar` | Backup cifrado do banco e dos documentos, e a volta dele. |
| `npm run legislacao` | Baixa a base de legislação usada pelas peças. |
| `npm run segredos:trocar` | Troca a chave que cifra as chaves de API guardadas no banco. |

Na pasta **`painel/`**:

| Comando | Uso |
| --- | --- |
| `npm run dev` | Painel em desenvolvimento, com o `/api` encaminhado para a API. |
| `npm run build` | Confere os tipos e gera o painel de produção em `dist/`. |
| `npm run typecheck` | Só confere os tipos TypeScript. |

## Estrutura do projeto

```text
api/              API em Node.js, migrações do banco, integrações e testes
api/migracoes/    Evolução do banco, uma migração por arquivo
api/src/          Regras de negócio: radar, processos, WhatsApp, peças, financeiro...
api/testes/       Testes automatizados (node --test)
painel/           Painel em React
painel/src/ui/    Kit visual do painel (componentes e cores)
landing/          Site do escritório
marca/            Símbolo, mascote e cores
```

## Dados e segurança

- **Cada escritório isolado no banco:** Row Level Security no PostgreSQL. A aplicação roda com um papel sem privilégios e
  se recusa a subir se o usuário do banco passar por cima da RLS.
- **Permissão no servidor:** esconder um menu no painel é só conveniência; quem decide o que cada cargo vê e faz é a API.
- **Segredos cifrados:** chaves de API guardadas pelo painel ficam cifradas com a `RITO_CHAVE_SEGREDOS`.
- **Backup cifrado** (AES-256-GCM) do banco e dos documentos, com conferência de cada arquivo na restauração.
- **LGPD e auditoria:** registro de quem fez o quê e ficha completa do cliente para entregar a ele, só para quem tem o cargo.
- **Não publique** `.env`, a pasta do banco local, os documentos privados, sessões do WhatsApp nem prints com dados de
  clientes em commits, issues ou PRs.

### Segurança testada

A cada PR, o GitHub roda os **371 testes** e o build do painel. Entre eles:

| Teste | O que confere |
| --- | --- |
| [`ataque.test.js`](api/testes/ataque.test.js) | Bateria de ataque: um escritório tentando ler ou mexer nos dados de outro (IDOR), sessão forjada, CSRF, injeção de SQL, escalada de privilégio e corpo malicioso. |
| [`seguranca.test.js`](api/testes/seguranca.test.js) | Cabeçalhos de segurança, limite de escrita por IP e por usuário, e cadastro travado por código. |
| [`sigilo.test.js`](api/testes/sigilo.test.js) | Antes de ir para a IA, documentos, contatos e contas viram marcadores. |
| [`mcp.test.js`](api/testes/mcp.test.js) | Acesso da IA: switch, escopos, isolamento entre escritórios, máscara em toda resposta e prévia antes de marcar, alterar ou cancelar compromisso. |
| [`segredos.test.js`](api/testes/segredos.test.js) | Chaves de API cifradas por escritório (copiada para outro escritório, não abre) e troca da chave mestra. |
| [`backup.test.js`](api/testes/backup.test.js) | Backup e restauração de ponta a ponta. |

#### Auditoria com ferramentas de segurança

Além dos testes, o Rito foi atacado **sem login**, **com login** (dona e estagiário, com um escritório tentando ler
o outro), **pelas conversas do WhatsApp** (mensagem com script aberta num Chrome de verdade), **com
arquivos maliciosos** e **pela internet, atrás do Cloudflare**, montado como no [INSTALAR.md](./INSTALAR.md).

| Ferramenta | Resultado |
| --- | --- |
| [gitleaks](https://github.com/gitleaks/gitleaks) | Nenhum segredo no histórico. |
| [Trivy](https://github.com/aquasecurity/trivy) e `npm audit` | 0 vulnerabilidades nas dependências. |
| [Semgrep](https://github.com/semgrep/semgrep), [CodeQL](https://github.com/github/codeql) e [njsscan](https://github.com/ajinabraham/njsscan) | Nenhuma falha explorável no código. |
| [zizmor](https://github.com/zizmorcore/zizmor) | Actions do GitHub fixadas por hash (corrigido). |
| [sqlmap](https://github.com/sqlmapproject/sqlmap) | Nenhuma injeção de SQL. |
| [Nuclei](https://github.com/projectdiscovery/nuclei) e [OWASP ZAP](https://github.com/zaproxy/zaproxy) | CSP e `nosniff` no Caddy (corrigido); o resto, falso positivo. |
| Mais de 130 ataques manuais | Nenhum dado vazado entre escritórios, nenhum script executado, nenhum cargo virou dono. |

Tudo o que foi testado, como foi testado e o resultado de cada um está no **[AUDITORIA.md](./AUDITORIA.md)**.

Achou uma falha de segurança? Confira antes o [AUDITORIA.md](./AUDITORIA.md). Se for nova, **não abra issue
pública:** siga o [SECURITY.md](./SECURITY.md).

#### Vai subir o Rito? Proteja o escritório! 🛡️

Os testes garantem o **código**. O **servidor** é com você:

1. **Mantenha o Node.js e o sistema atualizados.**
2. **Use HTTPS com domínio** e senha forte na conta do responsável.
3. **Feche as portas** que não precisam ficar abertas: deixe só a 443 (e a do SSH, de preferência com chave). Atrás
   do Cloudflare, a 443 fica aberta só para os endereços dele (passo a passo no [INSTALAR.md](./INSTALAR.md)).
4. **Faça backup todo dia** e guarde a `RITO_CHAVE_BACKUP` fora do servidor.

**No Cloudflare**, ligue também:

- **SSL/TLS:** **Sempre usar HTTPS** e TLS mínimo **1.2**.
- **Segurança › WAF › Regras gerenciadas:** deixe a regra grátis do Cloudflare ligada. No nosso teste ela barrou o
  Log4Shell sozinha.
- **Verificação de integridade do navegador** ligada. No nosso teste ela barrou o sqlmap.
- **Limite de taxa** (o plano grátis dá 1 regra): no caminho `/api/auth/entrar`, até **10 pedidos em 10 segundos por
  IP**, senão bloqueia. Soma com o limite que o Rito já tem.
- **Não ligue o Bot Fight Mode:** ele pode barrar o webhook da Meta (WhatsApp) e o coletor, e no plano grátis não dá
  para abrir exceção.
- **IP real de quem acessa:** faça o ajuste do Cloudflare que está no [INSTALAR.md](./INSTALAR.md) (`TRUST_PROXY=2` e,
  na VPS, os endereços do Cloudflare no Caddy). Sem ele, uma pessoa sozinha trava o login do escritório inteiro.
  Testamos com e sem o ajuste.

Não sabe fazer? **Chame um profissional de infraestrutura ou segurança.** Dado de cliente de advocacia é sigiloso.

> ⚠️ Teste a segurança **só do seu próprio servidor**. Testar sistema de outra pessoa sem autorização é crime
> (Lei 12.737/2012).

## Documentação relacionada

- [INSTALAR.md](./INSTALAR.md): instalar no servidor do escritório.
- [api/README.md](./api/README.md): rotas, monitoramento, DJEN, WhatsApp, MNI, backup.
- [painel/README.md](./painel/README.md): rodar o painel e os erros comuns.
- [landing/README.md](./landing/README.md): publicar o site do escritório.
- [CREDITOS.md](./CREDITOS.md): projetos, APIs, fontes e fotos usados.

## Projeto

O Rito nasceu de um desafio de [Matheus Mongarde](https://github.com/matheusmongarde) ([@mongarde_](https://x.com/mongarde_))
no X, em 06/12/2026, e foi construído pela comunidade.

### Quem fez o Rito

- [@mastof](https://github.com/mastof): a API do Rito (Radar, DataJud, DJEN, WhatsApp e equipe) e o Assistente Virtual.
- [@lucashfelix47](https://x.com/lucashfelix47) ([GitHub](https://github.com/lucashfelix47-cyber)): clientes com CPF/CNPJ
  validados, ficha completa, filtros, correções no painel (modo noturno, celular, acessibilidade e landing) e o guia de 5 minutos.
- [@euyuriadriel](https://x.com/euyuriadriel) ([GitHub](https://github.com/xCONEx)): o backup cifrado com restauração testada.
- [@luizhfr9](https://x.com/luizhfr9) ([GitHub](https://github.com/lzrbraeth-afk)): a API de faturamento: casos, cobrança,
  horas e fatura.
- [@alcymarjunior](https://x.com/alcymarjunior) ([GitHub](https://github.com/antoniomonteirojr)),
  [@ulyssesvercosa](https://x.com/ulyssesvercosa), [@_Anderson_kl](https://x.com/_Anderson_kl),
  [@FelipeMolenda](https://x.com/FelipeMolenda), [@Rakiidan](https://x.com/Rakiidan) e
  [@cavalcareadv](https://x.com/cavalcareadv): a galera do desafio.

## Bugs e PRs

**Este projeto é de vocês.** O código está inteiro aqui, de graça e sob a [licença MIT](./LICENSE). Use no seu
escritório, instale para clientes, adapte, venda o serviço e monte sua empresa em cima dele. Foi para isso que ele foi
aberto. Só mantenha o aviso de copyright, e lembre que o software vem sem garantia.

**PR só dos colaboradores.** PR de quem é de fora fecha sozinho, com um agradecimento: a galera analisa e testa, e se
a ideia entrar, você leva o crédito aqui no README. Quer sugerir algo? Abra uma issue. Quem é colaborador segue o
[CONTRIBUTING.md](./CONTRIBUTING.md).

**Achou um bug ou um problema?** Abra uma [issue](../../issues) contando o que aconteceu e como repetir, sem dados de
clientes. A gente vai ter o maior prazer do mundo em corrigir. ❤️

**Não colocamos empresas comerciais no projeto.** Todas as funções são grátis, 0800, para todo mundo. Integração,
patrocínio ou serviço pago de terceiro não entra, nem por PR nem por issue.

**Bots abrindo PR e issue automática:** economizem seus tokens. Vão ser fechados sem leitura. 😄
