// Configurações › Claude e outras IAs (MCP): liga o MCP no escritório, cria o acesso de cada pessoa e ensina a conectar.
// O token recém-criado fica só na memória desta página: entra nos comandos e some ao sair.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { AlertTriangle, Check, Copy, Download, Trash2 } from 'lucide-react';
import { ErroApi, type SessaoRito } from '../lib/api';
import { mcpApi, type AcessoMcp, type ConfigDoMcp, type EscopoMcp } from '../lib/api-mcp';
import { claudeNaWebAlcanca, comandoDe, PROMPT_SKILL, type Ia } from '../lib/mcp-conectar';
import { Abas, Campo, Modal, Pilula } from '../ui/kit';

const IAS: Array<{ id: Ia; rotulo: string }> = [
  { id: 'claude', rotulo: 'Claude' }, { id: 'claude-code', rotulo: 'Claude Code' }, { id: 'codex', rotulo: 'Codex' },
  { id: 'cursor', rotulo: 'Cursor' }, { id: 'outro', rotulo: 'Outro' },
];
/** botão claro sobre cartão branco: sem o fundo próprio ele parece texto solto */
const BOTAO = 'sl-btn-claro !bg-[var(--k-campo)]';
const PERGUNTA = 'O que tenho na agenda amanhã?';

const mensagemDe = (e: unknown, padrao: string) => (e instanceof ErroApi ? e.message : padrao);
const dataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

/** navigator.clipboard não existe em http fora do localhost (Rito na rede do escritório) */
async function copiar(texto: string): Promise<boolean> {
  try {
    if (navigator.clipboard) { await navigator.clipboard.writeText(texto); return true; }
  } catch { /* sem permissão: tenta do jeito antigo */ }
  const campo = document.createElement('textarea');
  campo.value = texto;
  campo.style.position = 'fixed';
  campo.style.opacity = '0';
  document.body.appendChild(campo);
  campo.select();
  const ok = document.execCommand('copy');
  campo.remove();
  return ok;
}

function Bloco({ titulo, apagado, children }: { titulo: string; apagado?: boolean; children: ReactNode }) {
  return (
    <section inert={apagado} className={`rounded-[22px] bg-[var(--sl-interno)] px-5 py-4 space-y-3 min-w-0 transition-opacity ${apagado ? 'opacity-45' : ''}`}>
      <h3 className="text-[15px] font-medium text-[var(--sl-tinta)]">{titulo}</h3>
      {children}
    </section>
  );
}

function ParaCopiar({ texto, nome }: { texto: string; nome: string }) {
  const [estado, setEstado] = useState<'' | 'ok' | 'falhou'>('');
  useEffect(() => setEstado(''), [texto]);
  return (
    <div className="flex flex-col items-end sm:flex-row sm:items-start gap-2 min-w-0">
      <code className="w-full sm:w-auto sm:flex-1 min-w-0 rounded-[14px] bg-[var(--k-campo)] text-[var(--sl-tinta)] px-3.5 py-2.5 font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] select-all">{texto}</code>
      <button type="button" className={`${BOTAO} shrink-0`} aria-label={`Copiar ${nome}`} onClick={async () => setEstado((await copiar(texto)) ? 'ok' : 'falhou')}>
        {estado === 'ok' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
        <span aria-live="polite">{estado === 'ok' ? 'Copiado' : estado === 'falhou' ? 'Selecione e copie' : 'Copiar'}</span>
      </button>
    </div>
  );
}

const Passos = ({ children }: { children: ReactNode }) => <ol className="list-decimal pl-5 space-y-1.5 text-[13.5px] text-[var(--sl-tinta)]">{children}</ol>;
const Nota = ({ children }: { children: ReactNode }) => <p className="text-[13px] leading-relaxed k-suave">{children}</p>;

function ComoConectar({ ia, endereco, token }: { ia: Ia; endereco: string; token?: string }) {
  const comando = <ParaCopiar texto={comandoDe(ia, endereco, token)} nome="a configuração" />;
  if (ia === 'claude') {
    if (!claudeNaWebAlcanca(endereco)) {
      return (
        <div className="k-aviso" data-tom="urgente">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>O Claude na web, no celular e no Desktop precisa do Rito publicado com HTTPS. Neste endereço, use um cliente instalado neste computador, como o Claude Code.</span>
        </div>
      );
    }
    return (
      <>
        <Passos>
          <li>No Claude, abra Configurações › Conectores e escolha Adicionar conector personalizado.</li>
          <li>Dê o nome Rito e cole o endereço acima.</li>
          <li>Em Request headers, crie <b className="font-mono font-medium">authorization</b> com este valor:</li>
        </Passos>
        {comando}
        <Nota>Nos planos Team e Enterprise, esse cabeçalho vale para toda a organização. Não use o seu acesso pessoal ali: as outras pessoas agiriam no Rito em seu nome.</Nota>
      </>
    );
  }
  if (ia === 'claude-code') return <><Nota>Rode no terminal:</Nota>{comando}<Nota>Para conferir, digite /mcp no Claude Code: o rito aparece como conectado.</Nota></>;
  if (ia === 'codex') return <><Nota>Rode no terminal:</Nota>{comando}<Nota>O Codex lê o acesso da variável RITO_TOKEN toda vez que abre. Para não repetir a primeira linha, guarde-a no arquivo de início do seu terminal (no Mac, ~/.zshrc).</Nota></>;
  if (ia === 'cursor') return <><Nota>Cole em ~/.cursor/mcp.json. Se o arquivo já tiver outros servidores, acrescente só o bloco rito.</Nota>{comando}</>;
  return <><Nota>Escolha conexão remota por HTTP (Streamable HTTP), use o endereço acima e mande este cabeçalho em todas as chamadas:</Nota>{comando}</>;
}

export function ConfigMcp({ sessao }: { sessao: SessaoRito }) {
  const [config, setConfig] = useState<ConfigDoMcp | null>(null);
  const [acessos, setAcessos] = useState<AcessoMcp[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [confirmarLigar, setConfirmarLigar] = useState(false);
  const [revogar, setRevogar] = useState<AcessoMcp | null>(null);
  const [indo, setIndo] = useState(false);
  const [nome, setNome] = useState('');
  const [escopo, setEscopo] = useState<EscopoMcp>('mcp_leitura');
  const [dias, setDias] = useState('90');
  const [novo, setNovo] = useState<{ id: number; nome: string; token: string; aviso: string } | null>(null);
  const [ia, setIa] = useState<Ia>('claude');

  useEffect(() => {
    Promise.all([mcpApi.config(), mcpApi.tokens()])
      .then(([c, t]) => { setConfig(c); setAcessos(t.tokens); })
      .catch((e) => setErro(mensagemDe(e, 'Não foi possível abrir a configuração do MCP.')));
  }, []);

  /** roda uma ação por vez e mostra o erro da API no topo */
  async function fazer(acao: () => Promise<void>, padrao: string) {
    setIndo(true);
    setErro(null);
    try { await acao(); } catch (e) { setErro(mensagemDe(e, padrao)); } finally { setIndo(false); }
  }
  const mudar = (ligado: boolean) => fazer(async () => setConfig(await mcpApi.mudar(ligado)), 'Não foi possível mudar o MCP.')
    .then(() => setConfirmarLigar(false));
  const criar = (e: FormEvent) => {
    e.preventDefault();
    void fazer(async () => {
      const r = await mcpApi.criar({ nome: nome.trim() || undefined, escopo, dias: Number(dias) || undefined });
      setNovo({ id: r.dados.id, nome: r.dados.nome, token: r.token, aviso: r.aviso });
      setNome('');
      setAcessos((await mcpApi.tokens()).tokens);
    }, 'Não foi possível criar o acesso.');
  };
  const confirmarRevogar = (a: AcessoMcp) => fazer(async () => {
    await mcpApi.revogar(a.id);
    if (novo?.id === a.id) setNovo(null);
    setAcessos((await mcpApi.tokens()).tokens);
  }, 'Não foi possível revogar o acesso.').then(() => setRevogar(null));

  const aviso = erro && <div className="k-aviso" data-tom="urgente" role="alert"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /><span>{erro}</span></div>;
  if (!config) return aviso || <p className="text-sm k-suave">Carregando…</p>;

  const { ligado, pode_mudar: podeMudar } = config;
  const endereco = config.endereco || `${window.location.origin}/api/mcp`;
  const publicado = claudeNaWebAlcanca(endereco);
  return (
    <div className="space-y-3">
      {aviso}

      <section className="rounded-[22px] bg-[var(--sl-interno)] px-5 py-4 space-y-2">
        <div className="flex items-center justify-between gap-4">
          <h3 id="mcp-switch" className="text-[15px] font-medium text-[var(--sl-tinta)]">Acesso por IA no escritório</h3>
          <button type="button" role="switch" aria-checked={ligado} aria-labelledby="mcp-switch" disabled={!podeMudar || indo}
            onClick={() => (ligado ? void mudar(false) : setConfirmarLigar(true))}
            className={`relative h-7 w-12 shrink-0 rounded-full transition-colors cursor-pointer disabled:cursor-not-allowed ${podeMudar ? '' : 'opacity-60'} ${ligado ? 'bg-[var(--sl-ok)]' : 'bg-[color-mix(in_srgb,var(--sl-tinta)_28%,transparent)]'}`}>
            <span className={`absolute top-1 left-1 h-5 w-5 rounded-full shadow transition-transform ${ligado ? 'translate-x-5' : ''}`} style={{ background: '#fff' }} />
          </button>
        </div>
        <p className="text-[13.5px] text-[var(--sl-tinta)]">
          {ligado ? 'Ligado.' : 'Desligado: nenhuma IA consegue acessar o Rito.'}{!podeMudar && ' Só o responsável pelo escritório liga ou desliga.'}
        </p>
        <Nota>Converse com o Claude, ou outra IA, sobre a sua agenda, as suas tarefas e os seus prazos. Clientes e processos vão trocados por códigos, e a IA só alcança o que {sessao.usuario.nome.split(' ')[0]} já vê no Rito.</Nota>
      </section>

      <Bloco titulo="1. Crie o seu acesso" apagado={!ligado}>
        <form onSubmit={criar} className="k-form">
          <div className="k-form k-form-2">
            <Campo rotulo="Nome"><input className="k-input" value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} placeholder="Claude do notebook" /></Campo>
            <Campo rotulo="Validade em dias (1 a 365)"><input className="k-input" type="number" required min={1} max={365} value={dias} onChange={(e) => setDias(e.target.value)} /></Campo>
          </div>
          <fieldset className="space-y-2 text-[13.5px] text-[var(--sl-tinta)]">
            <legend className="sr-only">O que a IA pode fazer</legend>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input type="radio" name="escopo" className="mt-1" checked={escopo === 'mcp_leitura'} onChange={() => setEscopo('mcp_leitura')} />
              <span>Só consultar</span>
            </label>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input type="radio" name="escopo" className="mt-1" checked={escopo === 'mcp_escrita'} onChange={() => setEscopo('mcp_escrita')} />
              <span>Consultar e alterar<small className="block text-[12.5px] k-suave">Marca, remarca e cancela compromissos, cria e conclui tarefas. Para marcar, alterar ou cancelar um compromisso, o Rito exige o código da prévia e manda a IA mostrá-la a você. Mostrar e esperar o seu sim depende da IA: o Rito não tem como conferir. Confirmar presença e criar ou concluir tarefa gravam na hora. Comece por Só consultar. Libere alterações quando confiar nas respostas.</small></span>
            </label>
          </fieldset>
          <div className="flex justify-end"><button type="submit" disabled={indo} className="sl-btn-escuro">Criar acesso</button></div>
        </form>
        {novo && (
          <div className="space-y-2" role="status">
            <p className="text-[13.5px] text-[var(--sl-tinta)]"><b className="font-medium">{novo.nome}</b> criado. {novo.aviso} Ele já está preenchido no passo 2.</p>
            <ParaCopiar texto={novo.token} nome="o acesso" />
          </div>
        )}
      </Bloco>

      <Bloco titulo="2. Conecte a sua IA" apagado={!ligado}>
        <Nota>Endereço do Rito para a IA:</Nota>
        <ParaCopiar texto={endereco} nome="o endereço" />
        <Abas opcoes={IAS} valor={ia} onChange={setIa} />
        <ComoConectar ia={ia} endereco={endereco} token={novo?.token} />
        {!novo && (publicado || ia !== 'claude') && <Nota>Troque SEU_TOKEN pelo acesso criado no passo 1.</Nota>}
        {publicado && <Nota>Não conecta e o Rito está atrás do Cloudflare? A proteção contra robôs (Bot Fight Mode) pode estar barrando a IA. Quem cuida do servidor encontra o passo a passo no INSTALAR.md, em “Claude e outras IAs (MCP)”.</Nota>}
      </Bloco>

      <Bloco titulo="3. Teste" apagado={!ligado}>
        <Nota>Pergunte à sua IA:</Nota>
        <ParaCopiar texto={PERGUNTA} nome="a pergunta" />
      </Bloco>

      <Bloco titulo="Acessos ativos">
        {acessos.length ? acessos.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sl-linha)] pt-3 first-of-type:border-t-0 first-of-type:pt-0">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--sl-tinta)]">
                <span className="font-medium break-words min-w-0">{a.nome}</span>
                <Pilula semPonto tom={a.escopo === 'mcp_escrita' ? 'alerta' : 'suave'}>{a.escopo === 'mcp_escrita' ? 'Consulta e altera' : 'Só consulta'}</Pilula>
                {new Date(a.expira_em).getTime() < Date.now() && <Pilula tom="urgente">Vencido</Pilula>}
              </div>
              <div className="mt-1 text-[12.5px] k-suave">{a.ultimo_uso ? `Usado em ${dataHora(a.ultimo_uso)}` : 'Nunca usado'} · vale até {dataHora(a.expira_em)} · <span className="font-mono">{a.token}</span></div>
            </div>
            <button type="button" className={BOTAO} onClick={() => setRevogar(a)} aria-label={`Revogar ${a.nome}`}><Trash2 className="w-4 h-4" /> Revogar</button>
          </div>
        )) : <Nota>Você ainda não criou nenhum acesso.</Nota>}
        {!ligado && acessos.length > 0 && <Nota>Com o MCP desligado, eles não funcionam. Se o responsável religar, voltam a valer; revogue os que não usa mais.</Nota>}
      </Bloco>

      <Bloco titulo="O que a IA vê">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px] text-[var(--sl-tinta)]">
            <thead><tr className="k-suave"><th className="font-normal py-1.5 pr-4">No Rito</th><th className="font-normal py-1.5">O que a IA recebe</th></tr></thead>
            <tbody className="[&_td]:py-1.5 [&_td]:pr-4 [&_td]:align-top [&_td]:border-t [&_td]:border-[var(--sl-linha)]">
              <tr><td>Maria da Silva Souza</td><td className="font-mono">M. S. S. (cliente 12)</td></tr>
              <tr><td>Contato que ainda não é cliente</td><td className="font-mono">Contato 7</td></tr>
              <tr><td className="break-all">0001567-89.2024.8.16.0014</td><td className="font-mono">processo 45</td></tr>
              <tr><td>Nome, telefone, documento ou número de processo dentro de um título, local ou descrição</td><td className="font-mono">[NOME] [TELEFONE] [CPF] [CNPJ] [PROCESSO] [DADO]</td></tr>
            </tbody>
          </table>
        </div>
        <Nota>O código aparece no Rito, no topo da página de cada cliente e de cada processo.</Nota>
        <ul className="list-disc pl-5 space-y-1.5 text-[13px] k-suave">
          <li>O que você digita na conversa não passa pelo Rito. Se escrever o nome do cliente, a IA vê o nome.</li>
          <li>Num título, local ou descrição, primeiro nome ou sobrenome solto pode passar quando a pessoa não está ligada ao registro. Vale até para o primeiro nome de um cliente cadastrado: ligue o cliente ou o processo ao compromisso, à tarefa e ao prazo.</li>
          <li>Também podem passar nome de quem não está no Rito, apelido, telefone escrito com ponto e dado escrito de forma incomum. Nomes da equipe aparecem.</li>
          <li>Número comprido que não é telefone nem documento, como o de um protocolo, pode sumir do texto.</li>
          <li>Trocar por código não torna o dado anônimo: o escritório sabe quem é, e a LGPD continua valendo.</li>
        </ul>
      </Bloco>

      <Bloco titulo="Ensine a sua IA (opcional)">
        <Nota>A skill do Rito ensina a IA a montar o resumo do dia, remarcar e lidar com os códigos. Sem ela, o MCP funciona do mesmo jeito.</Nota>
        <a href="/api/mcp/skill" download="rito-skill.zip" className={BOTAO}><Download className="w-4 h-4" /> Baixar a skill</a>
        <Nota><b className="font-medium text-[var(--sl-tinta)]">Claude:</b> em Personalizar › Skills, envie o arquivo rito-skill.zip.</Nota>
        <Nota><b className="font-medium text-[var(--sl-tinta)]">Claude Code:</b> baixe a skill e cole este pedido na conversa. Ele instala a skill e acrescenta um trecho ao seu CLAUDE.md, para a IA lembrar de usá-la. Antes de gravar, ele mostra o que vai mudar e espera o seu sim.</Nota>
        <ParaCopiar texto={PROMPT_SKILL} nome="o pedido de instalação" />
        <Nota>Prefere instalar sem mexer no CLAUDE.md? Rode no terminal, na pasta em que baixou o arquivo:</Nota>
        <ParaCopiar texto="unzip rito-skill.zip -d ~/.claude/skills" nome="o comando da skill" />
      </Bloco>

      {confirmarLigar && (
        <Modal titulo="Ligar o acesso por IA?" onFechar={() => setConfirmarLigar(false)} rodape={<>
          <button type="button" className="sl-btn-claro" onClick={() => setConfirmarLigar(false)}>Cancelar</button>
          <button type="button" className="sl-btn-escuro" disabled={indo} onClick={() => void mudar(true)}>Ligar</button>
        </>}>
          <p className="text-sm text-[var(--sl-tinta)]">Ao ligar, agenda, tarefas e prazos passam a poder ser enviados ao provedor de IA que cada pessoa conectar. Clientes e processos vão por código, mas a LGPD continua valendo.</p>
        </Modal>
      )}
      {revogar && (
        <Modal titulo="Revogar acesso?" onFechar={() => setRevogar(null)} rodape={<>
          <button type="button" className="sl-btn-claro" onClick={() => setRevogar(null)}>Cancelar</button>
          <button type="button" className="sl-btn-escuro" disabled={indo} onClick={() => void confirmarRevogar(revogar)}>Revogar</button>
        </>}>
          <p className="text-sm text-[var(--sl-tinta)]">A IA que usa “{revogar.nome}” perde o acesso na hora. Não dá para desfazer: para voltar, crie outro.</p>
        </Modal>
      )}
    </div>
  );
}
