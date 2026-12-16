// Fuso horário por estado (UF), para o "hoje" do escritório.
//
// Fonte: Lei 12.876/2013, que alterou o Decreto 2.784/1913 e deixou o país com três fusos no continente:
//   • UTC-3 (horário de Brasília): todos os estados não listados abaixo;
//   • UTC-4: MT, MS, RO, RR e a parte do AM a leste da linha que vai de Tabatinga a Porto Acre;
//   • UTC-5: AC e a parte do AM a oeste dessa linha.
// Fernando de Noronha (PE) fica em UTC-2, mas é um distrito, não um estado: quem atende de lá escolhe o fuso à mão.
// Municípios do AM a oeste da linha (UTC-5, ex.: Eirunepé, Tabatinga) também escolhem à mão: a UF sozinha não decide.
// Os nomes são os da base IANA (tzdata): America/Rio_Branco = UTC-5, America/Manaus = UTC-4.
import { data, falha } from './http.js';

export const FUSO_PADRAO = 'America/Sao_Paulo';

const POR_UF = {
  AC: 'America/Rio_Branco',
  AM: 'America/Manaus',
  RO: 'America/Porto_Velho',
  RR: 'America/Boa_Vista',
  MT: 'America/Cuiaba',
  MS: 'America/Campo_Grande',
};

export const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

export const ufValida = (uf) => typeof uf === 'string' && UFS.includes(uf);
export const fusoDaUF = (uf) => (ufValida(uf) ? POR_UF[uf] || FUSO_PADRAO : FUSO_PADRAO);

// confere se o nome existe na base IANA do Node (impede gravar texto qualquer em "fuso")
export function fusoValido(nome) {
  if (typeof nome !== 'string' || nome.length > 64) return false;
  try { new Intl.DateTimeFormat('en-CA', { timeZone: nome }); return true; } catch { return false; }
}

// quanto o relógio do fuso está à frente do UTC naquele instante (em ms; negativo no Brasil)
function diferencaDoUTC(instante, fuso) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: fuso, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(instante).map((x) => [x.type, x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - instante;
}

/** Data (AAAA-MM-DD) e hora (HH:MM) no relógio do escritório → instante em UTC (ISO). */
export function instanteNoFuso(dia, hora, fuso) {
  data(dia, { campo: 'data', obrigatorio: true });
  if (typeof hora !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) falha(400, 'hora inválida (use HH:MM, de 00:00 a 23:59).');
  const alvo = Date.parse(`${dia}T${hora}:00Z`);
  // a diferença depende do instante, que ainda não se sabe: a segunda passagem acerta perto do horário de verão
  let t = alvo;
  for (let i = 0; i < 2; i++) t = alvo - diferencaDoUTC(t, fuso);
  return new Date(t).toISOString();
}
