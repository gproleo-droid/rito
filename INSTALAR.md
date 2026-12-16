# Instalar o Rito no escritório

Este guia põe o Rito no ar num servidor seu, com endereço próprio e HTTPS, para a equipe usar de qualquer lugar.
Para só testar no computador, siga o "Rodar no seu computador" do [README](README.md): é mais rápido.

Leva uns 30 minutos para quem já mexeu num servidor Linux. Os exemplos usam Ubuntu 24.04 e o endereço
`painel.seuescritorio.com.br`: troque pelo seu.

## O que você precisa

- **Um servidor Linux** (VPS de qualquer provedor, ou o computador do escritório com a [Opção B](#opção-b-no-computador-do-escritório-com-cloudflare-tunnel)). Sem IA local, 2 GB de memória bastam. Com a IA rodando no próprio
  servidor (Ollama), comece com 8 GB.
- **Um domínio** com um endereço apontando para o IP do servidor (registro `A` de `painel.seuescritorio.com.br`).
- **Node.js 24+** e **PostgreSQL 15+**. O banco pode ser no próprio servidor ou gerenciado (Supabase, Neon, RDS).

## 1. Prepare o servidor

```sh
# Node.js 24
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs git postgresql caddy

# usuário só para o Rito
sudo useradd --system --create-home --home-dir /opt/rito --shell /usr/sbin/nologin rito
```

## 2. Crie o banco

O Rito separa os escritórios no próprio banco (Row Level Security). Para isso a aplicação usa um papel sem privilégios,
o `rito_app`, que o usuário dono do banco assume a cada conexão:

```sh
sudo -u postgres psql <<'SQL'
CREATE USER rito WITH PASSWORD 'troque-por-uma-senha-forte' BYPASSRLS;
CREATE DATABASE rito OWNER rito;
CREATE ROLE rito_app NOLOGIN;
GRANT rito_app TO rito;
SQL
```

As tabelas e as permissões do `rito_app` são criadas sozinhas quando a API sobe. O `BYPASSRLS` do `rito` serve só
para essas migrações: no dia a dia a API troca para o `rito_app`, que não tem esse poder. Sem ele, a API recusa as
migrações e não sobe.

> **Banco gerenciado (Supabase, Neon…)?** Rode só as duas últimas linhas no editor SQL do provedor, trocando `rito` pelo
> usuário da conexão, e use o endereço de conexão que ele fornece.

## 3. Baixe o Rito e configure a API

```sh
sudo -u rito git clone https://github.com/matheusmongarde/rito.git /opt/rito/app
cd /opt/rito/app/api
sudo -u rito npm ci
sudo -u rito cp .env.example .env
sudo -u rito chmod 600 .env     # o .env guarda a senha do banco e as chaves: só o usuário rito lê
sudo -u rito nano .env
```

No `.env`, preencha pelo menos:

```ini
DATABASE_URL=postgres://rito:troque-por-uma-senha-forte@127.0.0.1:5432/rito
DB_PAPEL=rito_app
HOST=127.0.0.1
PORT=3000
COOKIE_SECURE=1
TRUST_PROXY=1
# endereço do painel com https: o webhook da Meta, o Rito Coletor e o MCP (Claude e outras IAs) usam esse endereço
RITO_URL_PUBLICA=https://painel.seuescritorio.com.br
# chaves geradas com: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
RITO_CHAVE_SEGREDOS=
RITO_CHAVE_BACKUP=
# chave pública do DataJud: https://datajud-wiki.cnj.jus.br/api-publica/acesso
DATAJUD_API_KEY=
```

Guarde o `RITO_CHAVE_BACKUP` também **fora do servidor** (num cofre de senhas): sem ele ninguém abre os backups.
As outras opções (WhatsApp, IA, monitoramento) estão explicadas no próprio `.env.example`.

## 4. Gere o painel

```sh
cd /opt/rito/app/painel
sudo -u rito npm ci
sudo -u rito npm run build      # gera painel/dist
```

## 5. Deixe a API sempre ligada

Crie `/etc/systemd/system/rito.service`:

```ini
[Unit]
Description=Rito API
After=network.target postgresql.service

[Service]
User=rito
WorkingDirectory=/opt/rito/app/api
ExecStart=/usr/bin/node --env-file-if-exists=.env server.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production
UMask=0077

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now rito
journalctl -u rito -f           # deve mostrar as migrações e a API ouvindo na porta 3000
```

## 6. Ponha no ar com HTTPS

O Caddy serve o painel, manda `/api` para a API e tira o certificado HTTPS sozinho. Troque o `/etc/caddy/Caddyfile` por:

```caddy
painel.seuescritorio.com.br {
	encode zstd gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Frame-Options "DENY"
		Referrer-Policy "no-referrer"
		-Server
	}

	handle /api/* {
		reverse_proxy 127.0.0.1:3000
	}

	handle_path /landing/* {
		header {
			Content-Security-Policy "default-src 'self'; script-src 'self' 'sha256-Du+OJKJSbdUgz5nrHeWWINvez6XKDDU/tyj/5c2uvwo='; style-src 'self'; img-src 'self' data: https:; connect-src 'self' https:; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
			X-Content-Type-Options "nosniff"
		}
		root * /opt/rito/app/landing
		file_server
	}

	handle {
		header {
			Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self' blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
			X-Content-Type-Options "nosniff"
		}
		root * /opt/rito/app/painel/dist
		try_files {path} /index.html
		file_server
	}
}
```

```sh
sudo systemctl reload caddy
```

#### Com o proxy do Cloudflare (nuvem laranja) na frente da VPS

Sem este ajuste, o Rito enxerga o IP do Cloudflare no lugar do IP de quem acessa: todo mundo vira "um IP só" e
qualquer pessoa trava o login do escritório inteiro com umas 30 tentativas erradas. Testado: acontece, e o ajuste
resolve.

1. No começo do `/etc/caddy/Caddyfile`, antes de `painel.seuescritorio.com.br {`, ponha os endereços do Cloudflare
   (lista oficial em [cloudflare.com/ips](https://www.cloudflare.com/ips/)):

```caddy
{
	servers {
		trusted_proxies static \
			173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22 141.101.64.0/18 \
			108.162.192.0/18 190.93.240.0/20 188.114.96.0/20 197.234.240.0/22 198.41.128.0/17 \
			162.158.0.0/15 104.16.0.0/13 104.24.0.0/14 172.64.0.0/13 131.0.72.0/22 \
			2400:cb00::/32 2606:4700::/32 2803:f800::/32 2405:b500::/32 2405:8100::/32 2a06:98c0::/29 2c0f:f248::/32
	}
}
```

2. No `/opt/rito/app/api/.env`, troque `TRUST_PROXY=1` por `TRUST_PROXY=2` (o Cloudflare e o Caddy ficam na frente
   da API).
3. Recarregue: `sudo systemctl reload caddy && sudo systemctl restart rito`.
4. No firewall da VPS, deixe a porta 443 aberta **só para esses mesmos endereços**. Senão, quem descobrir o IP da VPS
   entra direto e pula o Cloudflare.

### Opção B: no computador do escritório, com Cloudflare Tunnel

Sem VPS e sem abrir porta no roteador: o Cloudflare dá o endereço com HTTPS e leva os acessos até o computador do
escritório. Siga os passos 1 a 5 normalmente (num computador com Linux) e troque o passo 6 por este.

Precisa de:

- **Conta grátis no Cloudflare** com o seu domínio nele.
- **PostgreSQL de verdade** (passo 2). O `npm run banco-local` é só para teste.
- **Computador sempre ligado.** Desligado, ficam fora do ar o painel, o site do escritório e o WhatsApp. Para 24 horas
  sem depender do computador, use a VPS (passo 6 acima).

1. No Caddy, o painel fica só no próprio computador, sem HTTPS (o HTTPS é do Cloudflare). Troque o
   `/etc/caddy/Caddyfile` por:

```caddy
{
	servers {
		trusted_proxies static 127.0.0.1/32 ::1/128
	}
}

http://:8080 {
	bind 127.0.0.1
	encode zstd gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Frame-Options "DENY"
		Referrer-Policy "no-referrer"
		-Server
	}

	handle /api/* {
		reverse_proxy 127.0.0.1:3000
	}

	handle_path /landing/* {
		header {
			Content-Security-Policy "default-src 'self'; script-src 'self' 'sha256-Du+OJKJSbdUgz5nrHeWWINvez6XKDDU/tyj/5c2uvwo='; style-src 'self'; img-src 'self' data: https:; connect-src 'self' https:; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
			X-Content-Type-Options "nosniff"
		}
		root * /opt/rito/app/landing
		file_server
	}

	handle {
		header {
			Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self' blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
			X-Content-Type-Options "nosniff"
		}
		root * /opt/rito/app/painel/dist
		try_files {path} /index.html
		file_server
	}
}
```

```sh
sudo systemctl reload caddy
```

2. No `/opt/rito/app/api/.env`, troque `TRUST_PROXY=1` por `TRUST_PROXY=2` (o Cloudflare e o Caddy ficam na frente
   da API) e reinicie: `sudo systemctl restart rito`.

3. Instale o `cloudflared`:

```sh
curl -L -o cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
sudo dpkg -i cloudflared.deb
```

4. No painel do Cloudflare, abra **Zero Trust › Networks › Tunnels › Create a tunnel**, escolha **Cloudflared** e dê
   um nome (ex.: `rito`). A tela mostra um comando com o token. Rode no computador:

```sh
sudo cloudflared service install SEU_TOKEN
```

5. Ainda no tunnel, cadastre o endereço público: `painel.seuescritorio.com.br`, tipo **HTTP**, URL `localhost:8080`.

Pronto: `https://painel.seuescritorio.com.br` abre o painel. O `cloudflared` sobe sozinho junto com o computador.

## 7. Crie o escritório

Abra `https://painel.seuescritorio.com.br`. Na primeira vez, o painel mostra o passo a passo para criar o escritório e a
sua conta de responsável. Depois disso o cadastro se fecha sozinho; você cadastra a equipe em **Escritório › Equipe**.

## Depois de instalar

- **WhatsApp:** o padrão é o simulador (nada sai do servidor). Para atender de verdade, veja as opções em
  `WHATSAPP_PROVEDOR` no `.env.example`. O assistente de atendimento vem desligado: ligue no botão **Ligar assistente**,
  na tela do WhatsApp.
- **IA (opcional):** cada escritório escolhe em **Configurações › WhatsApp › IA**: Ollama no próprio servidor, Claude,
  ChatGPT, Gemini ou nenhuma. Sem IA, o Rito funciona com textos-modelo.
- **Claude e outras IAs (MCP), opcional:** o responsável liga em **Configurações › IA (MCP)**, e a página ensina cada
  pessoa a conectar. O Claude na web, no celular e no Desktop só alcança o Rito com HTTPS e com `RITO_URL_PUBLICA`
  preenchido. Se o Cloudflare estiver na frente e a IA não conectar, a proteção contra robôs costuma ser o motivo:
  - **Bot Fight Mode (plano grátis):** não aceita exceção por caminho. Desligue em **Security › Settings** ou libere, em
    **IP Access rules**, os [endereços de saída da Anthropic](https://platform.claude.com/docs/en/api/ip-addresses)
    (só aceita faixas `/24` ou `/16`: divida as maiores em `/24`).
  - **Super Bot Fight Mode (planos pagos):** crie uma regra em **Security rules** com a condição *URI Path* igual a
    `/api/mcp` e a ação **Skip** para *All Super Bot Fight Mode rules*.

  A porta continua fechada para quem não tem um acesso do MCP.
- **Site do escritório:** edite em **Configurações › Site**. Para publicar no domínio principal, veja o
  [`landing/README.md`](landing/README.md).
- **Backup:** `npm run backup` (na pasta `api`) gera um arquivo `.ritobkp` cifrado com o banco e os documentos.
  Agende todo dia e copie o arquivo para fora do servidor. Detalhes e restauração no [`api/README.md`](api/README.md#backup-e-restauração).

## Atualizar

```sh
cd /opt/rito/app
sudo -u rito git pull
cd api && sudo -u rito npm ci
cd ../painel && sudo -u rito npm ci && sudo -u rito npm run build
sudo systemctl restart rito     # as migrações novas rodam ao subir
```

Faça um backup antes de cada atualização.

## Deu problema?

- **A API não sobe e fala em "passa por cima da RLS":** falta `DB_PAPEL=rito_app` no `.env` ou o `GRANT rito_app TO rito`.
- **Entra e cai fora logo em seguida:** sem HTTPS, o `COOKIE_SECURE=1` impede o login. Confira se o Caddy tirou o
  certificado (`journalctl -u caddy`).
- **Outros erros:** veja o fim do [`painel/README.md`](painel/README.md) ou abra uma issue com o trecho do
  `journalctl -u rito` (sem senhas nem dados de clientes).
