// Clientes: tabela com busca, filtros e paginação; cada cliente abre a própria página.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Archive, ArrowLeft, ArrowRight, Briefcase, Building2, CalendarClock, Check, Download, FileText, FolderOpen,
  Mail, MapPin, Megaphone, MessageCircle, Pencil, Phone, Plus, Receipt, RotateCcw, ShieldAlert, UserCheck, UserPlus, Users, UserX,
} from 'lucide-react';
import {
  clientesApi, ErroApi, honorariosApi, leadsApi, lgpdApi, prazosApi,
  type Cliente, type FichaCliente, type Honorario, type Lead, type Prazo, type SessaoRito,
} from '../lib/api';
import { documentoValido, emailValido, limparDocumento, mascaraCpfCnpj } from '../lib/documento';
import { formatarCpfCnpj, hojeIso } from '../lib/format';
import { podeFaturar } from '../lib/api-faturamento';
import { useMcpLigado } from '../lib/api-mcp';
import { CasosDoCliente } from '../components/CasosDoCliente';
import { CampanhasMeta } from '../components/CampanhasMeta';
import { PaginaDocumentos } from './Documentos';
import { VerContrato } from '../components/VerContrato';
import {
 Avatar, Busca, Campo, Chips, dataBr, Grupo, Kpi, Modal, Pagina, Pilula, reais, Tabela, Topo, Vazio, type Coluna,
} from '../ui/kit';

interface Props {
  sessao: SessaoRito;
  buscaGlobal?: string;
  onAtualizarResumo?: () => void;
  onAbrirCaso?: (id: number) => void;
  /** aberto pela busca global (⌘K) */
  clienteInicial?: number | null;
  abaInicial?: 'clientes' | 'contatos' | 'documentos' | 'campanhas';
}

const ORIGEM: Record<Lead['origem'], string> = {
  site: 'Site', whatsapp: 'WhatsApp', indicacao: 'Indicação', outro: 'Outro', meta_ads: 'Anúncio (Meta)', instagram: 'Instagram',
};

const erroMsg = (e: unknown, padrao: string) => (e instanceof ErroApi ? e.message : padrao);
const ir = (secao: string) => window.dispatchEvent(new CustomEvent('rito:ir', { detail: secao }));

export function PaginaClientes({ sessao, onAtualizarResumo, onAbrirCaso, clienteInicial, abaInicial = 'clientes' }: Props) {
  const [aba] = useState<'clientes' | 'contatos' | 'documentos' | 'campanhas'>(abaInicial);
  const [clientes, setClientes] = useState<Cliente[] | null>(null);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [busca, setBusca] = useState('');
  const [buscaLead, setBuscaLead] = useState('');
  const [situacao, setSituacao] = useState<'ativos' | 'inativos' | 'todos'>('ativos');
  const [tipo, setTipo] = useState<'todos' | 'PF' | 'PJ'>('todos');
  const [resp, setResp] = useState<string>('todos');
  const [segmento, setSegmento] = useState<'todos' | 'atrasados' | 'receber' | 'sem-processo' | 'novos'>('todos');
  const [aberto, setAberto] = useState<number | null>(clienteInicial ?? null);
  const [form, setForm] = useState<Cliente | 'novo' | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  useEffect(() => { if (clienteInicial) setAberto(clienteInicial); }, [clienteInicial]);

  const carregar = useCallback(async () => {
    try {
      const [c, l] = await Promise.all([clientesApi.listar('', 'todos', 500), leadsApi.listar('abertos').catch(() => ({ leads: [] }))]);
      setClientes(c.clientes);
      setLeads(l.leads);
    } catch (e) {
      setErro(erroMsg(e, 'Não foi possível carregar os clientes.'));
      setClientes([]);
    }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  const lista = clientes || [];
  const juridico = sessao.permissoes.juridico;
  const financeiro = lista.some((c) => c.a_receber_centavos != null);
  const mesAtual = hojeIso().slice(0, 7);
  const ativos = lista.filter((c) => c.ativo);
  const daSituacao = lista.filter((c) => situacao === 'todos' || (situacao === 'ativos' ? c.ativo : !c.ativo));
  const comAtraso = daSituacao.filter((c) => (c.prazos_atrasados || 0) > 0);
  const aReceber = daSituacao.filter((c) => (c.a_receber_centavos || 0) > 0);
  const totalReceber = aReceber.reduce((s, c) => s + (c.a_receber_centavos || 0), 0);
  const responsaveis = useMemo(() => {
    const m = new Map<number, string>();
    for (const c of lista) if (c.responsavel_id && c.responsavel_nome) m.set(c.responsavel_id, c.responsavel_nome);
    return [...m.entries()].sort((x, y) => x[1].localeCompare(y[1]));
  }, [lista]);

  const filtrados = useMemo(() => {
    const t = busca.trim().toLowerCase();
    const dig = busca.replace(/\D/g, '');
    return daSituacao.filter((c) => {
      if (tipo !== 'todos' && c.tipo_pessoa !== tipo) return false;
      if (resp === 'sem' ? !!c.responsavel_id : resp !== 'todos' && String(c.responsavel_id) !== resp) return false;
      if (segmento === 'atrasados' && !((c.prazos_atrasados || 0) > 0)) return false;
      if (segmento === 'receber' && !((c.a_receber_centavos || 0) > 0)) return false;
      if (segmento === 'sem-processo' && (c.processos_ativos || 0) > 0) return false;
      if (segmento === 'novos' && (c.criado_em || '').slice(0, 7) !== mesAtual) return false;
      if (!t) return true;
      return c.nome.toLowerCase().includes(t) || (c.email || '').toLowerCase().includes(t)
        || (dig.length >= 3 && ((c.cpf_cnpj || '').replace(/\D/g, '').includes(dig) || (c.telefone || '').replace(/\D/g, '').includes(dig)));
    });
  }, [daSituacao, busca, tipo, resp, segmento, mesAtual]);

  async function virarCliente(l: Lead) {
    try {
      const r = await leadsApi.virarCliente(l.id);
      setAviso(`${r.cliente.nome} agora é cliente.`);
      await carregar();
      onAtualizarResumo?.();
      setAberto(r.cliente.id);
    } catch (e) { setErro(erroMsg(e, 'Não foi possível converter o contato.')); }
  }
  async function arquivarLead(l: Lead) {
    try { await leadsApi.arquivar(l.id); await carregar(); onAtualizarResumo?.(); } catch (e) { setErro(erroMsg(e, 'Não foi possível arquivar.')); }
  }

  if (aberto) {
    return (
      <PaginaDoCliente
        id={aberto}
        sessao={sessao}
        onVoltar={() => { setAberto(null); void carregar(); }}
        onEditar={(c) => setForm(c)}
        onAbrirCaso={onAbrirCaso}
        recarregarLista={carregar}
        form={form}
        fecharForm={() => setForm(null)}
      />
    );
  }

  const primeiroNome = (n: string) => n.split(' ')[0];
  const colunas: Coluna<Cliente>[] = [
    { id: 'nome', titulo: 'Cliente', ordem: (c) => c.nome, celula: (c) => (
      <div className="k-celula-nome"><Avatar nome={c.nome} /><div className="min-w-0">
        <b>{c.nome}{!c.ativo && <span className="ml-2 align-middle"><Pilula tom="suave">Inativo</Pilula></span>}</b>
        <small><span className="k-mono">{c.cpf_cnpj ? formatarCpfCnpj(c.cpf_cnpj) : 'sem documento'}</span> · {c.tipo_pessoa === 'PJ' ? 'PJ' : 'PF'}</small>
      </div></div>
    ) },
    { id: 'contato', titulo: 'Contato', celula: (c) => (
      <div className="min-w-0 leading-tight"><div className="tabular-nums text-[13.5px]">{c.telefone || '—'}</div><div className="text-[12.5px] k-suave truncate max-w-[220px]">{c.email || 'sem e-mail'}</div></div>
    ) },
    ...(juridico ? [
      { id: 'proc', titulo: 'Processos', classe: 'k-num', ordem: (c: Cliente) => c.processos_ativos || 0, celula: (c: Cliente) => (
        c.processos_ativos ? <span>{c.processos_ativos}</span> : <span className="k-zero">0</span>
      ) },
      { id: 'prazos', titulo: 'Prazos', classe: 'k-num', ordem: (c: Cliente) => (c.prazos_atrasados || 0) * 1000 + (c.prazos_abertos || 0), celula: (c: Cliente) => (
        c.prazos_atrasados ? <span className="k-texto-urgente">{c.prazos_atrasados} atrasado{c.prazos_atrasados > 1 ? 's' : ''}</span>
          : c.prazos_abertos ? <span>{c.prazos_abertos} aberto{c.prazos_abertos > 1 ? 's' : ''}</span> : <span className="k-zero">—</span>
      ) },
    ] as Coluna<Cliente>[] : []),
    ...(financeiro ? [
      { id: 'receber', titulo: 'A receber', classe: 'k-num', ordem: (c: Cliente) => c.a_receber_centavos || 0, celula: (c: Cliente) => (
        c.a_receber_centavos ? <span>{reais(c.a_receber_centavos)}</span> : <span className="k-zero">—</span>
      ) },
    ] as Coluna<Cliente>[] : []),
    { id: 'resp', titulo: 'Responsável', ordem: (c) => c.responsavel_nome || '~', celula: (c) => (
      c.responsavel_nome ? <span className="flex items-center gap-2"><Avatar nome={c.responsavel_nome} tamanho={24} />{primeiroNome(c.responsavel_nome)}</span> : <span className="k-zero">—</span>
    ) },
    { id: 'desde', titulo: 'Desde', ordem: (c) => c.criado_em || '', celula: (c) => <span className="k-suave tabular-nums">{dataBr(c.criado_em)}</span> },
    { id: 'abrir', titulo: '', classe: 'k-acao', celula: () => <ArrowRight className="w-4 h-4 k-suave" /> },
  ];

  const tl = buscaLead.trim().toLowerCase();
  const leadsVisiveis = leads.filter((l) => !tl || `${l.nome ?? ''} ${l.telefone ?? ''} ${l.email ?? ''} ${l.mensagem ?? ''}`.toLowerCase().includes(tl));
  const colLeads: Coluna<Lead>[] = [
    { id: 'nome', titulo: 'Contato', celula: (l) => (
      <div className="k-celula-nome"><Avatar nome={l.nome || l.telefone || '?'} /><div className="min-w-0"><b>{l.nome || 'Sem nome'}</b><small>{l.mensagem || '—'}</small></div></div>
    ) },
    { id: 'contato', titulo: 'Telefone / e-mail', celula: (l) => <span className="k-suave">{[l.telefone, l.email].filter(Boolean).join(' · ') || '—'}</span> },
    { id: 'origem', titulo: 'Origem', celula: (l) => <Pilula semPonto>{ORIGEM[l.origem] || l.origem}{l.campanha_nome ? ` · ${l.campanha_nome}` : ''}</Pilula> },
    { id: 'quando', titulo: 'Chegou', celula: (l) => <span className="k-suave tabular-nums">{dataBr(l.ultima_entrada_em)}</span> },
    { id: 'sit', titulo: 'Situação', celula: (l) => (l.situacao === 'novo' ? <Pilula tom="urgente">Novo</Pilula> : <Pilula>Em atendimento</Pilula>) },
    { id: 'acoes', titulo: '', classe: 'k-acao', celula: (l) => (
      <div className="flex gap-2 justify-end">
        <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => void virarCliente(l)}><UserCheck className="w-3.5 h-3.5" /> Virar cliente</button>
        <button type="button" className="sl-btn-claro sl-btn-mini border border-[var(--sl-linha)]" onClick={() => void arquivarLead(l)}><Archive className="w-3.5 h-3.5" /> Arquivar</button>
      </div>
    ) },
  ];

  return (
    <Pagina>
      <Topo
        titulo={({ clientes: 'Clientes', contatos: 'Contatos', documentos: 'Documentos', campanhas: 'Campanhas' } as const)[aba]}
        acoes={aba === 'clientes' ? <button type="button" className="sl-btn-escuro" onClick={() => setForm('novo')}><Plus className="w-4 h-4" /> Novo cliente</button> : undefined}
      />

      {aviso && <div className="k-aviso" data-tom="ok"><Check className="w-4 h-4 mt-0.5" />{aviso}</div>}
      {erro && <div className="k-aviso" data-tom="urgente"><ShieldAlert className="w-4 h-4 mt-0.5" />{erro}</div>}

      {aba === 'clientes' && (<>
        <div className="k-grade k-g4">
          <Kpi icone={Users} rotulo="Clientes ativos" valor={ativos.length} nota={`${lista.length - ativos.length} inativos · ${ativos.filter((c) => c.tipo_pessoa === 'PJ').length} PJ`}
            onClick={() => { setSegmento('todos'); setSituacao('ativos'); }} />
          {juridico ? (
            <Kpi icone={CalendarClock} rotulo="Com prazo atrasado" valor={comAtraso.length} tom={comAtraso.length ? 'urgente' : undefined}
              nota={comAtraso.length ? 'ver só esses clientes' : 'nenhum atrasado'} onClick={() => setSegmento(segmento === 'atrasados' ? 'todos' : 'atrasados')} />
          ) : (
            <Kpi icone={Building2} rotulo="Pessoas jurídicas" valor={ativos.filter((c) => c.tipo_pessoa === 'PJ').length} nota="empresas ativas" />
          )}
          {financeiro ? (
            <Kpi icone={Receipt} rotulo="A receber" valor={reais(totalReceber, true)} nota={`${aReceber.length} ${aReceber.length === 1 ? 'cliente' : 'clientes'} com saldo`}
              onClick={() => setSegmento(segmento === 'receber' ? 'todos' : 'receber')} />
          ) : (
            <Kpi icone={UserPlus} rotulo="Novos no mês" valor={lista.filter((c) => (c.criado_em || '').slice(0, 7) === mesAtual).length} nota="cadastrados este mês"
              onClick={() => setSegmento(segmento === 'novos' ? 'todos' : 'novos')} />
          )}
          <Kpi escuro icone={MessageCircle} rotulo="Contatos esperando" valor={leads.length}
            nota={leads.length ? 'responder e virar cliente →' : 'nenhum contato na fila'} onClick={() => ir('contatos')} />
        </div>

        <Grupo pasta icone={Users} titulo="Carteira de clientes"
          meio={<Busca valor={busca} onChange={setBusca} placeholder="Nome, CPF/CNPJ, telefone ou e-mail" />}
          extra={<>
            <select className="k-select" value={segmento} onChange={(e) => setSegmento(e.target.value as typeof segmento)} aria-label="Mostrar">
              <option value="todos">Todos</option>
              {juridico && <option value="atrasados">Com prazo atrasado</option>}
              {financeiro && <option value="receber">Com valor a receber</option>}
              {juridico && <option value="sem-processo">Sem processo ativo</option>}
              <option value="novos">Novos no mês</option>
            </select>
            <select className="k-select" value={situacao} onChange={(e) => setSituacao(e.target.value as typeof situacao)} aria-label="Situação">
              <option value="ativos">Ativos</option><option value="inativos">Inativos</option><option value="todos">Ativos e inativos</option>
            </select>
            <select className="k-select" value={tipo} onChange={(e) => setTipo(e.target.value as typeof tipo)} aria-label="Tipo de pessoa">
              <option value="todos">PF e PJ</option><option value="PF">Pessoa física</option><option value="PJ">Pessoa jurídica</option>
            </select>
            <select className="k-select" value={resp} onChange={(e) => setResp(e.target.value)} aria-label="Responsável">
              <option value="todos">Qualquer responsável</option>
              {responsaveis.map(([id, nome]) => <option key={id} value={String(id)}>{nome}</option>)}
              <option value="sem">Sem responsável</option>
            </select>
          </>}>

        {clientes === null ? <div className="k-vazio">Carregando clientes…</div> : (
          <Tabela
            colunas={colunas}
            linhas={filtrados}
            chave={(c) => c.id}
            onLinha={(c) => setAberto(c.id)}
            reiniciarCom={`${busca}|${situacao}|${tipo}|${resp}|${segmento}`}
            rotulo="clientes"
            porPagina={25}
            vazio={<Vazio icone={Users} titulo={busca || segmento !== 'todos' || resp !== 'todos' || tipo !== 'todos' ? 'Nenhum cliente com esses filtros' : 'Nenhum cliente aqui'}>
              {busca || segmento !== 'todos' || resp !== 'todos' || tipo !== 'todos'
                ? <button type="button" className="underline" onClick={() => { setBusca(''); setSegmento('todos'); setResp('todos'); setTipo('todos'); }}>Limpar filtros</button>
                : 'Cadastre o primeiro em “Novo cliente”.'}
            </Vazio>}
          />
        )}
        </Grupo>
      </>)}

      {aba === 'contatos' && (
        <Grupo pasta icone={UserPlus} titulo="Esperando resposta" meio={<Busca valor={buscaLead} onChange={setBuscaLead} placeholder="Nome, telefone ou e-mail" />}><Tabela colunas={colLeads} linhas={leadsVisiveis} reiniciarCom={buscaLead} chave={(l) => l.id} rotulo="contatos" porPagina={25}
          vazio={<Vazio icone={UserPlus} titulo="Nenhum contato na fila">Quem preencher o formulário do site ou chamar no WhatsApp aparece aqui.</Vazio>} /></Grupo>
      )}

      {aba === 'documentos' && <PaginaDocumentos />}

      {aba === 'campanhas' && <Grupo icone={Megaphone} titulo="Anúncios da Meta"><div className="k-tabela-caixa p-5"><CampanhasMeta /></div></Grupo>}

      {form && (
        <FormCliente
          cliente={form === 'novo' ? null : form}
          onFechar={() => setForm(null)}
          onSalvo={async (c, novo) => {
            setForm(null);
            setAviso(novo ? `${c.nome} cadastrado.` : `Cadastro de ${c.nome} atualizado.`);
            await carregar();
            onAtualizarResumo?.();
            if (novo) setAberto(c.id);
          }}
        />
      )}
    </Pagina>
  );
}

// ---------------- página de um cliente ----------------
function PaginaDoCliente({ id, sessao, onVoltar, onEditar, onAbrirCaso, recarregarLista, form, fecharForm }: {
  id: number; sessao: SessaoRito; onVoltar: () => void; onEditar: (c: Cliente) => void; onAbrirCaso?: (id: number) => void;
  recarregarLista: () => Promise<void>; form: Cliente | 'novo' | null; fecharForm: () => void;
}) {
  const [ficha, setFicha] = useState<FichaCliente | null>(null);
  const [prazos, setPrazos] = useState<Prazo[]>([]);
  const [honorarios, setHonorarios] = useState<Honorario[]>([]);
  const [contratoAberto, setContratoAberto] = useState<Honorario | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState<'inativar' | 'anonimizar' | null>(null);
  const juridico = sessao.permissoes.juridico;
  const financeiro = sessao.permissoes.admin || podeFaturar(sessao);

  const carregar = useCallback(async () => {
    try {
      const [f, p, h] = await Promise.all([
        clientesApi.ficha(id),
        juridico ? prazosApi.listar('aberto', id).then((r) => r.prazos).catch(() => []) : Promise.resolve([]),
        financeiro ? honorariosApi.listar(id).then((r) => r.honorarios).catch(() => []) : Promise.resolve([]),
      ]);
      setFicha(f); setPrazos(p); setHonorarios(h);
    } catch (e) { setErro(erroMsg(e, 'Não foi possível abrir o cliente.')); }
  }, [id, juridico, financeiro]);
  useEffect(() => { void carregar(); }, [carregar]);
  const comIa = useMcpLigado();

  if (!ficha) {
    return (
      <Pagina>
        <button type="button" className="sl-btn-claro w-fit" onClick={onVoltar}><ArrowLeft className="w-4 h-4" /> Clientes</button>
        <div className="k-grupo"><div className="k-vazio">{erro || 'Carregando…'}</div></div>
      </Pagina>
    );
  }
  const c = ficha.cliente;
  const emAberto = honorarios.reduce((s, h) => s + (h.em_aberto_centavos || 0), 0);
  const recebido = honorarios.reduce((s, h) => s + (h.recebido_centavos || 0), 0);
  const atrasados = prazos.filter((p) => p.vencimento < hojeIso()).length;
  const pendentes = ficha.documentos_pendentes.filter((d) => d.situacao === 'pendente');

  async function alternarAtivo() {
    try {
      const r = await clientesApi.atualizar(c.id, { ativo: !c.ativo });
      setConfirmar(null);
      setAviso(r.cliente.ativo ? 'Cliente reativado.' : 'Cliente marcado como inativo.');
      await carregar(); await recarregarLista();
    } catch (e) { setErro(erroMsg(e, 'Não foi possível alterar a situação.')); }
  }
  async function exportar() {
    try {
      const dados = await lgpdApi.exportarCliente(c.id);
      const url = URL.createObjectURL(new Blob([JSON.stringify(dados, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = `lgpd-cliente-${c.id}.json`; a.click(); URL.revokeObjectURL(url);
      setAviso('Dados exportados (o evento fica na auditoria).');
    } catch (e) { setErro(erroMsg(e, 'Não foi possível exportar.')); }
  }
  async function anonimizar() {
    try {
      const r = await lgpdApi.anonimizarCliente(c.id);
      setConfirmar(null); setAviso(r.mensagem); await carregar(); await recarregarLista();
    } catch (e) { setErro(erroMsg(e, 'Não foi possível anonimizar.')); }
  }
  const abrirProcesso = (pid: number) => window.dispatchEvent(new CustomEvent('rito:abrir-processo', { detail: pid }));

  return (
    <Pagina>
      <div className="flex items-center gap-2">
        <button type="button" className="sl-btn-claro" onClick={onVoltar}><ArrowLeft className="w-4 h-4" /> Clientes</button>
      </div>
      <Topo
        linha={<><Avatar nome={c.nome} tamanho={44} /><Pilula semPonto>{c.tipo_pessoa === 'PJ' ? 'Pessoa jurídica' : 'Pessoa física'}</Pilula>{c.ativo ? <Pilula tom="ok">Ativo</Pilula> : <Pilula tom="suave">Inativo</Pilula>}{comIa && <Pilula semPonto>Código para a IA: cliente {c.id}</Pilula>}</>}
        titulo={c.nome}
        sub={[c.cpf_cnpj ? formatarCpfCnpj(c.cpf_cnpj) : null, c.criado_em ? `cliente desde ${dataBr(c.criado_em)}` : null].filter(Boolean).join(' · ')}
        acoes={<>
          <button type="button" className="sl-btn-claro" onClick={() => onEditar(c)}><Pencil className="w-4 h-4" /> Editar</button>
          <button type="button" className="sl-btn-claro" onClick={() => (c.ativo ? setConfirmar('inativar') : void alternarAtivo())}>
            {c.ativo ? <><UserX className="w-4 h-4" /> Inativar</> : <><RotateCcw className="w-4 h-4" /> Reativar</>}
          </button>
        </>}
      />

      {aviso && <div className="k-aviso" data-tom="ok"><Check className="w-4 h-4 mt-0.5" />{aviso}</div>}
      {erro && <div className="k-aviso" data-tom="urgente"><ShieldAlert className="w-4 h-4 mt-0.5" />{erro}</div>}

      <Grupo icone={FolderOpen} titulo="Resumo">
        <div className="k-grade k-g4">
          <Kpi icone={Briefcase} rotulo="Processos" valor={ficha.processos.length} nota={`${ficha.processos.filter((p) => !p.arquivado).length} ativos`} />
          <Kpi icone={CalendarClock} rotulo="Prazos em aberto" valor={juridico ? prazos.length : '—'} tom={atrasados ? 'urgente' : undefined}
            nota={!juridico ? 'sem acesso ao jurídico' : atrasados ? `${atrasados} atrasado${atrasados > 1 ? 's' : ''}` : 'nada atrasado'} />
          <Kpi escuro icone={Receipt} rotulo="A receber" valor={financeiro ? reais(emAberto, true) : '—'} nota={financeiro ? `${reais(recebido, true)} já recebido` : 'sem acesso ao financeiro'} />
          <Kpi icone={FileText} rotulo="Documentos pendentes" valor={pendentes.length} tom={pendentes.length ? 'alerta' : 'ok'} nota={pendentes.length ? 'aguardando o cliente' : 'nada pendente'} />
        </div>
      </Grupo>

      <div className="k-grade k-g-2-1">
        <div className="k-grade">
          {juridico && (
            <Grupo icone={Briefcase} titulo="Processos">
              {ficha.processos.length ? (
                <div className="k-lista">
                  {ficha.processos.map((p) => (
                    <button key={p.id} type="button" className="k-linha" onClick={() => abrirProcesso(p.id)}>
                      <span className="sl-mini-icone"><Briefcase className="w-[15px] h-[15px]" strokeWidth={1.7} /></span>
                      <span className="k-linha-corpo"><b className="k-mono">{p.numero_cnj}</b><small>{(p.tribunal || '').toUpperCase()} · polo {p.polo}{comIa && ` · para a IA: processo ${p.id}`}</small></span>
                      {p.arquivado ? <Pilula tom="suave">Arquivado</Pilula> : <Pilula tom="ok">Ativo</Pilula>}
                      <ArrowRight className="w-4 h-4 k-suave" />
                    </button>
                  ))}
                </div>
              ) : <div className="k-lista"><div className="k-vazio">Nenhum processo ligado a este cliente.</div></div>}
            </Grupo>
          )}

          {juridico && (
            <Grupo icone={CalendarClock} titulo="Prazos em aberto">
              {prazos.length ? (
                <div className="k-lista">
                  {prazos.map((p) => {
                    const atrasado = p.vencimento < hojeIso();
                    return (
                      <div key={p.id} className="k-linha">
                        <span className="sl-data">{dataBr(p.vencimento).slice(0, 5)}</span>
                        <span className="k-linha-corpo"><b>{p.descricao}</b><small>{p.numero_cnj || 'sem processo'}{p.responsavel_nome ? ` · ${p.responsavel_nome}` : ''}</small></span>
                        {atrasado ? <Pilula tom="urgente">Atrasado</Pilula> : <Pilula>{dataBr(p.vencimento)}</Pilula>}
                      </div>
                    );
                  })}
                </div>
              ) : <div className="k-lista"><div className="k-vazio">Nenhum prazo em aberto.</div></div>}
            </Grupo>
          )}

          {financeiro && (
            <Grupo icone={Receipt} titulo="Honorários">
              {honorarios.length ? (
                <div className="k-lista">
                  {honorarios.map((h) => (
                    <button type="button" key={h.id} className="k-linha k-linha-clicavel w-full text-left" onClick={() => setContratoAberto(h)}>
                      <span className="k-linha-corpo"><b>{h.descricao}</b><small>{h.modalidade} · combinado {reais(h.valor_total_centavos)}{h.vencimento ? ` · vence ${dataBr(h.vencimento)}` : ''}</small></span>
                      <span className="text-right">
                        <span className="block tabular-nums text-[14px]">{reais(h.em_aberto_centavos)}</span>
                        <span className="block text-[12px] k-suave">em aberto</span>
                      </span>
                      {h.situacao === 'quitado' ? <Pilula tom="ok">Quitado</Pilula> : h.atrasado ? <Pilula tom="urgente">Atrasado</Pilula> : <Pilula>Em aberto</Pilula>}
                    </button>
                  ))}
                </div>
              ) : <div className="k-lista"><div className="k-vazio">Nenhum contrato de honorários.</div></div>}
            </Grupo>
          )}

          <Grupo icone={FolderOpen} titulo="Casos">
            <div className="k-lista py-3"><CasosDoCliente sessao={sessao} clienteId={c.id} onAbrirCaso={onAbrirCaso} /></div>
          </Grupo>
        </div>

        <div className="k-grade">
          <Grupo icone={Users} titulo="Cadastro">
            <div className="k-lista py-4">
              <dl className="k-dados">
                <dt><Phone className="w-3.5 h-3.5 inline mr-1.5" />Telefone</dt><dd className="tabular-nums">{c.telefone || '—'}</dd>
                <dt><Mail className="w-3.5 h-3.5 inline mr-1.5" />E-mail</dt><dd>{c.email || '—'}</dd>
                <dt><MapPin className="w-3.5 h-3.5 inline mr-1.5" />Endereço</dt><dd>{c.endereco || '—'}</dd>
                <dt><MessageCircle className="w-3.5 h-3.5 inline mr-1.5" />WhatsApp</dt><dd>{c.whatsapp_autorizado ? 'autorizou avisos' : 'não autorizou avisos'}</dd>
              </dl>
              {c.observacoes && <p className="mt-4 text-[13px] k-suave">{c.observacoes}</p>}
            </div>
          </Grupo>

          <Grupo icone={FileText} titulo="Documentos pedidos">
            {ficha.documentos_pendentes.length ? (
              <div className="k-lista">
                {ficha.documentos_pendentes.map((d) => (
                  <div key={d.id} className="k-linha">
                    <span className="k-linha-corpo"><b>{d.descricao}</b><small>pedido em {dataBr(d.pedido_em)}{d.ate ? ` · até ${dataBr(d.ate)}` : ''}</small></span>
                    {d.situacao === 'recebido' ? <Pilula tom="ok">Recebido</Pilula> : d.situacao === 'pendente' ? <Pilula tom="alerta">Pendente</Pilula> : <Pilula tom="suave">{d.situacao}</Pilula>}
                  </div>
                ))}
              </div>
            ) : <div className="k-lista"><div className="k-vazio">Nenhum documento pedido.</div></div>}
          </Grupo>

          <Grupo icone={Check} titulo="Tarefas">
            {ficha.tarefas.length ? (
              <div className="k-lista">
                {ficha.tarefas.map((t) => (
                  <div key={t.id} className="k-linha">
                    <span className="k-linha-corpo"><b>{t.titulo}</b><small>{t.vencimento ? `até ${dataBr(t.vencimento)}` : 'sem data'}</small></span>
                    <Pilula tom={t.situacao === 'feita' ? 'ok' : undefined}>{t.situacao}</Pilula>
                  </div>
                ))}
              </div>
            ) : <div className="k-lista"><div className="k-vazio">Nenhuma tarefa aberta.</div></div>}
          </Grupo>

          <Grupo icone={ShieldAlert} titulo="Privacidade (LGPD)">
            <div className="k-lista py-4">
              <p className="text-[13px] k-suave">Exporte tudo o que o escritório guarda deste cliente, ou anonimize o cadastro quando ele pedir.</p>
              <div className="flex flex-wrap gap-2 mt-4">
                <button type="button" className="sl-btn-claro border border-[var(--sl-linha)]" onClick={() => void exportar()}><Download className="w-4 h-4" /> Exportar dados</button>
                <button type="button" className="sl-btn-claro border border-[var(--sl-linha)] k-texto-urgente" onClick={() => setConfirmar('anonimizar')}><ShieldAlert className="w-4 h-4" /> Anonimizar</button>
              </div>
            </div>
          </Grupo>
        </div>
      </div>

      {confirmar && (
        <Modal
          titulo={confirmar === 'inativar' ? `Inativar ${c.nome}?` : `Anonimizar ${c.nome}?`}
          sub={confirmar === 'inativar'
            ? 'O cadastro sai da lista de ativos. Dá para reativar depois.'
            : 'Nome, documento, telefone e e-mail são apagados de vez. Não dá para desfazer.'}
          onFechar={() => setConfirmar(null)}
          rodape={<>
            <button type="button" className="sl-btn-claro border border-[var(--sl-linha)]" onClick={() => setConfirmar(null)}>Cancelar</button>
            <button type="button" className="sl-btn-escuro" onClick={() => void (confirmar === 'inativar' ? alternarAtivo() : anonimizar())}>
              {confirmar === 'inativar' ? 'Inativar' : 'Anonimizar de vez'}
            </button>
          </>}
        >{null}</Modal>
      )}

      {form && form !== 'novo' && (
        <FormCliente cliente={form} onFechar={fecharForm} onSalvo={async () => { fecharForm(); setAviso('Cadastro atualizado.'); await carregar(); await recarregarLista(); }} />
      )}
      {contratoAberto && <VerContrato contrato={contratoAberto} onFechar={() => setContratoAberto(null)} />}
    </Pagina>
  );
}

// ---------------- novo / editar ----------------
function FormCliente({ cliente, onFechar, onSalvo }: { cliente: Cliente | null; onFechar: () => void; onSalvo: (c: Cliente, novo: boolean) => void | Promise<void> }) {
  const [tipo, setTipo] = useState<'PF' | 'PJ'>(cliente?.tipo_pessoa || 'PF');
  const [nome, setNome] = useState(cliente?.nome || '');
  const [doc, setDoc] = useState(cliente?.cpf_cnpj ? mascaraCpfCnpj(cliente.cpf_cnpj, cliente.tipo_pessoa) : '');
  const [tel, setTel] = useState(cliente?.telefone || '');
  const [email, setEmail] = useState(cliente?.email || '');
  const [endereco, setEndereco] = useState(cliente?.endereco || '');
  const [obs, setObs] = useState(cliente?.observacoes || '');
  const [whats, setWhats] = useState(cliente?.whatsapp_autorizado ?? false);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!nome.trim()) return setErro('Informe o nome completo ou a razão social.');
    if (!documentoValido(doc, tipo)) return setErro(tipo === 'PJ' ? 'CNPJ inválido.' : 'CPF inválido.');
    if (!emailValido(email)) return setErro('E-mail inválido.');
    setSalvando(true);
    try {
      if (cliente) {
        const r = await clientesApi.atualizar(cliente.id, {
          nome: nome.trim(), tipo_pessoa: tipo, cpf_cnpj: limparDocumento(doc, tipo) || null, telefone: tel.trim() || null,
          email: email.trim() || null, endereco: endereco.trim() || null, observacoes: obs.trim() || null, whatsapp_autorizado: whats,
        });
        await onSalvo(r.cliente, false);
      } else {
        const r = await clientesApi.criar({
          nome: nome.trim(), tipo_pessoa: tipo, cpf_cnpj: limparDocumento(doc, tipo) || undefined, telefone: tel.trim() || undefined,
          email: email.trim() || undefined, endereco: endereco.trim() || undefined, observacoes: obs.trim() || undefined, whatsapp_autorizado: whats,
        });
        await onSalvo(r.cliente, true);
      }
    } catch (err) {
      setErro(erroMsg(err, 'Não foi possível salvar.'));
    } finally { setSalvando(false); }
  }

  return (
    <Modal titulo={cliente ? 'Editar cliente' : 'Novo cliente'} sub="Só o nome é obrigatório. O resto dá para completar depois." onFechar={onFechar} largura={620}>
      <form onSubmit={salvar} className="k-form">
        <Chips valor={tipo} onChange={(t) => { setTipo(t); setDoc(''); }} opcoes={[{ id: 'PF', rotulo: 'Pessoa física' }, { id: 'PJ', rotulo: 'Pessoa jurídica' }]} />
        <Campo rotulo={tipo === 'PJ' ? 'Razão social' : 'Nome completo'}><input className="k-input" value={nome} onChange={(e) => setNome(e.target.value)} autoFocus /></Campo>
        <div className="k-form k-form-2">
          <Campo rotulo={tipo === 'PJ' ? 'CNPJ' : 'CPF'}><input className="k-input k-mono" value={doc} onChange={(e) => setDoc(mascaraCpfCnpj(e.target.value, tipo))} /></Campo>
          <Campo rotulo="Telefone"><input className="k-input" value={tel} onChange={(e) => setTel(e.target.value)} placeholder="(11) 90000-0000" /></Campo>
          <Campo rotulo="E-mail"><input className="k-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Campo>
          <Campo rotulo="Endereço"><input className="k-input" value={endereco} onChange={(e) => setEndereco(e.target.value)} /></Campo>
        </div>
        <Campo rotulo="Observações (internas)"><textarea className="k-textarea" value={obs} onChange={(e) => setObs(e.target.value)} /></Campo>
        <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={whats} onChange={(e) => setWhats(e.target.checked)} /> O cliente autorizou receber avisos pelo WhatsApp</label>
        {erro && <div className="k-modal-erro">{erro}</div>}
        <div className="k-modal-rodape">
          <button type="button" className="sl-btn-claro border border-[var(--sl-linha)]" onClick={onFechar}>Cancelar</button>
          <button type="submit" className="sl-btn-escuro" disabled={salvando}>{salvando ? 'Salvando…' : cliente ? 'Salvar' : 'Cadastrar'}</button>
        </div>
      </form>
    </Modal>
  );
}
