// Precios del mercado: data912 (títulos), argentinadatos y dolarapi (dólar MEP).
import { ajustarPorSplits, detectarSplits, valorEn } from './engine.js';

const LIVE = 'https://data912.com/live/';
const HIST = 'https://data912.com/historical/';
const PANELES = { cedear: 'arg_cedears', accion: 'arg_stocks', bono: 'arg_bonds', letra: 'arg_notes', on: 'arg_corp' };
const K = 'misfondos.mercado.v1';

const NOMBRES = {
  MELI: 'Mercadolibre', SPY: 'S&P 500 (ETF)', QQQ: 'Nasdaq 100 (ETF)', DIA: 'Dow Jones (ETF)', IWM: 'Russell 2000 (ETF)',
  EEM: 'Mercados emergentes (ETF)', EWZ: 'Brasil (ETF)', XLE: 'Energía (ETF)', XLF: 'Financieras (ETF)', ARKK: 'ARK Innovation (ETF)',
  AAPL: 'Apple', MSFT: 'Microsoft', GOOGL: 'Alphabet (Google)', AMZN: 'Amazon', META: 'Meta', NVDA: 'Nvidia', TSLA: 'Tesla',
  AMD: 'AMD', INTC: 'Intel', NFLX: 'Netflix', KO: 'Coca-Cola', PEP: 'Pepsico', MCD: "McDonald's", DISN: 'Disney', WMT: 'Walmart',
  COST: 'Costco', NKE: 'Nike', SBUX: 'Starbucks', JPM: 'JPMorgan', BAC: 'Bank of America', C: 'Citigroup', GS: 'Goldman Sachs',
  V: 'Visa', MA: 'Mastercard', PYPL: 'PayPal', BRKB: 'Berkshire Hathaway', JNJ: 'Johnson & Johnson', PFE: 'Pfizer', MRK: 'Merck',
  UNH: 'UnitedHealth', LLY: 'Eli Lilly', XOM: 'Exxon Mobil', CVX: 'Chevron', PBR: 'Petrobras', VALE: 'Vale', BABA: 'Alibaba',
  NU: 'Nubank', GLOB: 'Globant', VIST: 'Vista Energy', PG: 'Procter & Gamble', T: 'AT&T', VZ: 'Verizon', CRM: 'Salesforce',
  ORCL: 'Oracle', ADBE: 'Adobe', AVGO: 'Broadcom', TSM: 'TSMC', ASML: 'ASML', QCOM: 'Qualcomm', IBM: 'IBM', UBER: 'Uber',
  SHOP: 'Shopify', SPOT: 'Spotify', COIN: 'Coinbase', PLTR: 'Palantir', MSTR: 'Strategy', BA: 'Boeing', CAT: 'Caterpillar', DE: 'Deere',
  GGAL: 'Grupo Financiero Galicia', YPFD: 'YPF', PAMP: 'Pampa Energía', BMA: 'Banco Macro', BBAR: 'BBVA Argentina',
  SUPV: 'Grupo Supervielle', TXAR: 'Ternium Argentina', ALUA: 'Aluar', TGSU2: 'Transportadora de Gas del Sur',
  TGNO4: 'Transportadora de Gas del Norte', CEPU: 'Central Puerto', EDN: 'Edenor', LOMA: 'Loma Negra', TECO2: 'Telecom Argentina',
  TRAN: 'Transener', VALO: 'Grupo Valores', COME: 'Sociedad Comercial del Plata', CRES: 'Cresud', IRSA: 'IRSA', MIRG: 'Mirgor',
  BYMA: 'Bolsas y Mercados Argentinos', METR: 'Metrogas', TX: 'Ternium', TS: 'Tenaris',
  AL30: 'Bonar 2030', GD30: 'Global 2030', AL35: 'Bonar 2035', GD35: 'Global 2035', AE38: 'Bonar 2038', GD38: 'Global 2038', AL41: 'Bonar 2041', GD41: 'Global 2041',
};
export const nombreDe = (t) => NOMBRES[t] || '';

const m = {
  live: {}, mep: null, mepSerie: [], spySerie: [], spySplits: [], ultimaRueda: null,
  actualizado: null, error: false, hist: {}, histFecha: null,
};
try { Object.assign(m, JSON.parse(localStorage.getItem(K) || '{}')); } catch { /* sin datos previos */ }

function guardar() {
  try { localStorage.setItem(K, JSON.stringify(m)); } catch { /* sin espacio: se vuelve a pedir */ }
}

export function hoyAR(d = new Date()) {
  return new Date(d.getTime() - 3 * 36e5).toISOString().slice(0, 10);
}
function horaAR(d = new Date()) {
  const x = new Date(d.getTime() - 3 * 36e5);
  return { dia: x.getUTCDay(), min: x.getUTCHours() * 60 + x.getUTCMinutes() };
}
export function mercadoAbierto() {
  const { dia, min } = horaAR();
  return dia >= 1 && dia <= 5 && min >= 630 && min <= 1025;
}

async function pedir(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(url + ' ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function panel(clase) {
  const filas = await pedir(LIVE + PANELES[clase]);
  if (!Array.isArray(filas) || !filas.length) throw new Error('Panel vacío: ' + clase);
  const mapa = {};
  for (const f of filas) if (f.c > 0) mapa[f.symbol] = [f.c, f.pct_change || 0, f.v || 0];
  m.live[clase] = mapa;
}

function calcularMep(dolar) {
  const b = m.live.bono || {};
  for (const [p, d] of [['AL30', 'AL30D'], ['GD30', 'GD30D']]) {
    if (b[p] && b[d]) return b[p][0] / b[d][0];
  }
  // En feriados la punta vendedora publicada queda distorsionada: solo sirve si las puntas están cerca.
  if (dolar && dolar.venta / dolar.compra < 1.03) return (dolar.compra + dolar.venta) / 2;
  return m.mepSerie.length ? m.mepSerie[m.mepSerie.length - 1].v : m.mep;
}

async function historicos() {
  if (m.histFecha === hoyAR() && m.spySerie.length && m.mepSerie.length) return;
  const [mep, spy] = await Promise.allSettled([
    pedir('https://api.argentinadatos.com/v1/cotizaciones/dolares/bolsa'),
    pedir(HIST + 'cedears/SPY'),
  ]);
  if (mep.status === 'fulfilled') {
    m.mepSerie = mep.value.filter((x) => x.compra > 0 && x.venta / x.compra < 1.03 && x.venta >= x.compra)
      .map((x) => ({ fecha: x.fecha, v: (x.compra + x.venta) / 2 }));
  }
  if (spy.status === 'fulfilled') {
    const cruda = spy.value.filter((x) => x.c > 0).map((x) => ({ fecha: x.date, v: x.c }));
    m.spySplits = detectarSplits(cruda);
    m.spySerie = ajustarPorSplits(cruda);
    m.ultimaRueda = cruda[cruda.length - 1].fecha;
  }
  if (mep.status === 'fulfilled' && spy.status === 'fulfilled') m.histFecha = hoyAR();
}

/** Actualiza precios. `clases`: solo los paneles que hacen falta (o todos). */
export async function actualizar(clases) {
  const cs = new Set(clases || Object.keys(PANELES));
  cs.add('cedear'); cs.add('bono');
  const tareas = [...cs].filter((c) => PANELES[c]).map(panel);
  const res = await Promise.allSettled([historicos(), ...tareas]);
  let dolar = null;
  if (!m.live.bono) { try { dolar = await pedir('https://dolarapi.com/v1/dolares/bolsa'); } catch { /* se usa el último */ } }
  m.mep = calcularMep(dolar);
  m.error = res.some((r) => r.status === 'rejected');
  if (!m.error) m.actualizado = Date.now();
  guardar();
  return !m.error;
}

/** MELID → MELI, AL30D → AL30, AERDD → AERDO: misma especie, otra moneda. */
export function normalizar(ticker, clase) {
  const t = String(ticker).trim().toUpperCase();
  const p = m.live[clase];
  if (!p || !/[DC]$/.test(t) || t.length < 3) return t;
  const base = clase === 'on' ? t.slice(0, -1) + 'O' : t.slice(0, -1).replace(/\.$/, '');
  if (!p[base]) return t;
  if (!p[t]) return base;
  const rel = p[base][0] / p[t][0] / (m.mep || 1);
  return rel > 0.6 && rel < 1.6 ? base : t;
}

export function cotizacion(ticker, clase) {
  const x = m.live[clase]?.[ticker];
  if (!x) return null;
  // Obligaciones y letras que solo cotizan en dólares.
  const enUsd = (clase === 'on' || clase === 'letra') && /[DC]$/.test(ticker) && x[0] < 1000;
  return { ars: enUsd ? x[0] * m.mep : x[0], pct: x[1], origen: 'mercado' };
}

export function buscar(texto, clase) {
  const q = texto.trim().toUpperCase();
  const p = m.live[clase];
  if (!q || !p) return [];
  const res = [];
  for (const t of Object.keys(p)) {
    if (normalizar(t, clase) !== t) continue;
    const n = nombreDe(t).toUpperCase();
    const pos = t.startsWith(q) ? (t === q ? 0 : 1) : n.includes(q) ? 2 : -1;
    if (pos >= 0) res.push([pos, t]);
  }
  return res.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1])).slice(0, 6)
    .map(([, t]) => ({ ticker: t, nombre: nombreDe(t), precio: cotizacion(t, clase)?.ars }));
}

export function contexto(manuales = {}) {
  const hoy = hoyAR();
  const spyLive = m.live.cedear?.SPY;
  const huboRueda = spyLive && spyLive[2] > 0 && horaAR().dia % 6 !== 0;
  return {
    hoy,
    sesion: huboRueda ? hoy : (m.ultimaRueda || hoy),
    mep: m.mep,
    mepEn: (f) => valorEn(m.mepSerie, f) || m.mep,
    spy: spyLive ? spyLive[0] : null,
    spyEn: (f) => valorEn(m.spySerie, f),
    spyFactor: (f) => m.spySplits.reduce((x, s) => (s.fecha > f ? x * s.factor : x), 1),
    precio: (t, c) => (manuales[t] ? { ars: manuales[t].precio, pct: 0, origen: 'manual' } : cotizacion(t, c)),
  };
}

export const estado = () => ({ listo: !!m.mep, actualizado: m.actualizado, error: m.error, mep: m.mep });

/** Cambios de ratio de un título desde una fecha, para avisar si falta registrarlos. */
export async function splitsDe(ticker, clase) {
  if (clase !== 'cedear' && clase !== 'accion') return [];
  const g = m.hist[ticker];
  if (g && g.dia === hoyAR()) return g.splits;
  const filas = await pedir(`${HIST}${clase === 'cedear' ? 'cedears' : 'stocks'}/${encodeURIComponent(ticker)}`);
  const splits = detectarSplits(filas.filter((x) => x.c > 0).map((x) => ({ fecha: x.date, v: x.c })));
  m.hist[ticker] = { dia: hoyAR(), splits };
  guardar();
  return splits;
}
