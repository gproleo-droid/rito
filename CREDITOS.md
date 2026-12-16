# Créditos

## Quem fez o Rito

O Rito nasceu de um desafio lançado no X, e o projeto foi construído com essas pessoas. No cadastro do primeiro escritório, o passo "Quem fez o Rito" pede para seguir cada uma (lista em `painel/src/lib/pedagio.ts`).

- [@ulyssesvercosa](https://x.com/ulyssesvercosa)
- [@_Anderson_kl](https://x.com/_Anderson_kl)
- [@FelipeMolenda](https://x.com/FelipeMolenda)
- [@euyuriadriel](https://x.com/euyuriadriel)
- [@lucashfelix47](https://x.com/lucashfelix47)
- [@Rakiidan](https://x.com/Rakiidan)
- [@cavalcareadv](https://x.com/cavalcareadv)
- [@luizhfr9](https://x.com/luizhfr9)
- [@alcymarjunior](https://x.com/alcymarjunior)

## Projetos e APIs

Tudo que o Rito incorpora de outros projetos e APIs. Adicione uma linha ao plugar algo novo.

| projeto / API | link | licença / termos | para que usamos |
| --- | --- | --- | --- |
| Bricolage Grotesque (fonte) | https://github.com/ateliertriay/bricolage | SIL OFL 1.1 | nome na logo |
| Open Bot Avatar | https://github.com/DominikScholz/open-bot-avatar | MIT | mascote |
| Instrument Serif e Inter Tight (fontes) | https://github.com/Instrument/instrument-serif · https://github.com/rsms/inter | SIL OFL 1.1 | textos da landing e título da entrada do painel (`painel/public/fontes/instrument-serif*.woff2`) |
| Fotos da landing (Pexels e geradas por IA) | ver [landing/CREDITOS.md](landing/CREDITOS.md) | Licença Pexels / uso livre | imagens da landing; a colunata (Pexels 21263262) também é o fundo da entrada do painel (`painel/public/entrada-colunas.webp`) |
| API Pública do DataJud (CNJ) | https://datajud-wiki.cnj.jus.br/api-publica/ | Termo de uso v1.2 do CNJ: uso legal e não comercial; sem garantia de precisão | monitoramento de processos (`api/`) |
| API de Comunicações Processuais do DJEN (CNJ) | https://comunica.pje.jus.br | pública (Resolução CNJ 455/2022); limite de 20 consultas por janela | intimações por OAB e por processo (`api/`) |
| node-postgres (`pg`) | https://github.com/brianc/node-postgres | MIT | acesso ao PostgreSQL (`api/`) |
| Baileys | https://github.com/WhiskeySockets/Baileys | MIT (cliente **não oficial** do WhatsApp: os termos do WhatsApp não permitem; só para teste) | login por QR e mensagens do WhatsApp (`api/`, opcional) |
| node-qrcode | https://github.com/soldair/node-qrcode | MIT | imagem do QR code de login (`api/`, opcional) |
| Ollama | https://github.com/ollama/ollama | MIT | IA local e gratuita do assistente (roda à parte, no servidor) |
| Qwen3 4B (modelo) | https://huggingface.co/Qwen/Qwen3-4B | Apache-2.0 | modelo padrão do assistente (via Ollama) |
| MNI 2.2.2 (CNJ) | https://www.cnj.jus.br/ | padrão público do CNJ; acesso com a credencial do próprio advogado | consulta de processo e documentos no PJe (`api/src/mni.js`) |
| Koharu | https://github.com/mayocream/koharu | Apache-2.0 | referência do login "entrar com o ChatGPT" por código de dispositivo (protocolo portado para `api/src/chatgpt-conta.js`) |
| PGlite e pglite-socket | https://github.com/electric-sql/pglite | Apache-2.0 | banco local de desenvolvimento e testes (`api/`, só em desenvolvimento) |
| React, Vite, Tailwind CSS e Lucide | https://react.dev · https://vite.dev · https://tailwindcss.com · https://lucide.dev | MIT | esqueleto leve do painel (`painel/`) |
| Jurídico Open | https://github.com/criptogus/juridico-open | MIT | índice de legislação com fonte verificável e formato da busca por artigo (`api/src/legislacao.js`, `npm run legislacao`) |
| Leis (acervo de legislação brasileira) | https://github.com/ctresb/leis | MIT (sem garantia de vigência; conversão e OCR podem ter erro) | textos da Constituição, leis federais e jurisprudência indexados pelo Jurídico Open |
| Plus Jakarta Sans (fonte) | https://github.com/tokotype/PlusJakartaSans | SIL OFL 1.1 | texto do painel (`painel/public/fontes/plus-jakarta-sans*.woff2`) |
| ai-memory | https://github.com/akitaonrails/ai-memory | MIT | inspiração para o MCP do Rito (instruções curtas no servidor e skill que acompanha); nenhum código copiado |
| Model Context Protocol (especificação) | https://modelcontextprotocol.io | Apache-2.0 (em transição da MIT) | protocolo do acesso por IA (`api/src/mcp-protocolo.js`, implementação própria) |
