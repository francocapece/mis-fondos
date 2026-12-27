// Motor de cálculo: funciones puras, sin red ni pantalla.

export const FONDOS = { jub: 'Jubilación', aho: 'Ahorro' };

// Los títulos de renta fija cotizan cada 100 nominales.
export const CLASES = {
  cedear: { nombre: 'Cedear', div: 1 },
  accion: { nombre: 'Acción', div: 1 },
  bono: { nombre: 'Bono', div: 100 },
  on: { nombre: 'Obligación negociable', div: 100 },
  letra: { nombre: 'Letra', div: 100 },
  fci: { nombre: 'Fondo común', div: 1 },
  otro: { nombre: 'Otro', div: 1 },
};

export const TIPOS = {
  compra: 'Compra',
  venta: 'Venta',
  deposito: 'Depósito',
  retiro: 'Retiro a mi caja de ahorro',
  inicial: 'Tenencia inicial',
  dividendo: 'Dividendo o renta',
  caucion: 'Caución',
  cargo: 'Cargo del broker',
  split: 'Cambio de ratio o split',
};

// Orden dentro de un mismo día.
const PRIORIDAD = {
  split: 0, inicial: 1, deposito: 2, dividendo: 3, compra: 4,
  venta: 5, caucion: 6, cargo: 7, retiro: 8,
};

export function ordenar(movs) {
  return [...movs].sort((a, b) =>
    a.fecha.localeCompare(b.fecha)
    || PRIORIDAD[a.tipo] - PRIORIDAD[b.tipo]
    || (a.creado || 0) - (b.creado || 0));
}

export function sumarDias(fecha, dias) {
  const d = new Date(fecha + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + Number(dias));
  return d.toISOString().slice(0, 10);
}

export function diasEntre(a, b) {
  return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
}

export function importe(m) {
  return (m.cantidad * m.precio) / (CLASES[m.clase]?.div || 1);
}

export function interesCaucion(m) {
  return (m.monto * (m.tna / 100) * m.dias) / 365;
}

/** Último valor de una serie [{fecha, v}] ordenada, en la fecha dada o antes. */
export function valorEn(serie, fecha) {
  if (!serie || !serie.length) return null;
  if (fecha < serie[0].fecha) return serie[0].v;
  let lo = 0, hi = serie.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (serie[mid].fecha <= fecha) lo = mid; else hi = mid - 1;
  }
  return serie[lo].v;
}

const mediana = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/**
 * Detecta cambios de ratio en una serie de cierres sin ajustar.
 * Descarta datos sueltos erróneos: el salto tiene que mantenerse.
 */
export function detectarSplits(serie) {
  const res = [];
  for (let i = 1; i < serie.length; i++) {
    const r = serie[i].v / serie[i - 1].v;
    if (r > 0.58 && r < 1.7) continue;
    const antes = mediana(serie.slice(Math.max(0, i - 3), i).map((x) => x.v));
    const despues = mediana(serie.slice(i, i + 3).map((x) => x.v));
    if (Math.abs(despues / antes / r - 1) > 0.2) continue;
    const crudo = 1 / r;
    const factor = crudo >= 1 ? Math.round(crudo) : 1 / Math.round(1 / crudo);
    if (Math.abs(crudo / factor - 1) > 0.12) continue;
    // Un salto que se revierte a los pocos días es un error de la fuente, no un cambio de ratio.
    const ult = res[res.length - 1];
    if (ult && Math.abs(ult.factor * factor - 1) < 1e-9 && diasEntre(ult.fecha, serie[i].fecha) <= 15) res.pop();
    else res.push({ fecha: serie[i].fecha, factor });
  }
  return res;
}

export function ajustarPorSplits(serie) {
  const splits = detectarSplits(serie);
  return serie.map((p) => ({
    fecha: p.fecha,
    v: splits.reduce((v, s) => (p.fecha < s.fecha ? v / s.factor : v), p.v),
  }));
}

/**
 * Calcula el estado de uno o más fondos.
 * ctx: { hoy, sesion, mep, mepEn(fecha), precio(ticker, clase) -> {ars, pct, origen}|null,
 *        spy, spyEn(fecha) }
 */
export function calcular(movs, fondos, ctx) {
  const e = {
    cash: { ARS: 0, USD: 0 },
    pos: new Map(),
    aportado: { ars: 0, usd: 0 },
    aportes: { ars: 0, usd: 0 },
    retiros: { ars: 0, usd: 0 },
    comisiones: { ars: 0, usd: 0 },
    dividendos: { ars: 0, usd: 0 },
    realizado: { ars: 0, usd: 0 },
    cauciones: [],
    // Comparación con el S&P 500: cuotas de SPY y plata puesta en juego desde que se mide.
    spyU: 0,
    base: { ars: 0, usd: 0 },
    baseBruta: { ars: 0, usd: 0 },
    faltantes: [],
  };
  const conv = (monto, moneda, fecha) => {
    const mep = fecha >= ctx.hoy ? ctx.mep : ctx.mepEn(fecha);
    return moneda === 'USD' ? { ars: monto * mep, usd: monto } : { ars: monto, usd: monto / mep };
  };
  const sumar = (dest, x, signo = 1) => { dest.ars += signo * x.ars; dest.usd += signo * x.usd; };
  const spyEn = (fecha) => (fecha >= ctx.hoy ? ctx.spy : ctx.spyEn(fecha));
  // `medida`: valor y precio de SPY del día en que empieza la comparación, si no es la fecha del aporte.
  const aportar = (x, fecha, signo, medida) => {
    sumar(e.aportado, x, signo);
    sumar(signo > 0 ? e.aportes : e.retiros, x);
    const b = medida ? medida.valor : x;
    sumar(e.base, b, signo);
    if (signo > 0) sumar(e.baseBruta, b);
    const p = medida ? medida.spy : spyEn(fecha);
    if (p) e.spyU = Math.max(0, e.spyU + (signo * b.ars) / p);
  };
  const medidaDe = (m) => {
    if (!m.medir) return undefined;
    const ars = (m.cantidad * m.medir.precio) / (CLASES[m.clase]?.div || 1);
    return { valor: { ars, usd: ars / m.medir.mep }, spy: m.medir.spy / (ctx.spyFactor?.(m.medir.fecha) || 1) };
  };
  // Compras y ventas de la última rueda, para calcular la variación diaria.
  let netoSesion = 0;
  const qPrevia = new Map();

  const lista = ordenar(movs).filter((m) =>
    m.fecha <= ctx.hoy && (m.tipo === 'split' || fondos.includes(m.fondo)));

  for (const m of lista) {
    const mon = m.moneda || 'ARS';
    const enSesion = m.fecha >= ctx.sesion;
    const com = m.comision || 0;
    if (com) sumar(e.comisiones, conv(com, mon, m.fecha));

    if (m.tipo === 'deposito') {
      e.cash[mon] += m.monto;
      aportar(conv(m.monto, mon, m.fecha), m.fecha, 1);
    } else if (m.tipo === 'retiro') {
      e.cash[mon] -= m.monto;
      aportar(conv(m.monto, mon, m.fecha), m.fecha, -1);
    } else if (m.tipo === 'dividendo') {
      e.cash[mon] += m.monto;
      sumar(e.dividendos, conv(m.monto, mon, m.fecha));
    } else if (m.tipo === 'cargo') {
      e.cash[mon] -= m.monto;
      sumar(e.comisiones, conv(m.monto, mon, m.fecha));
    } else if (m.tipo === 'caucion') {
      e.cash[mon] -= m.monto + com;
      const interes = interesCaucion(m);
      const vence = sumarDias(m.fecha, m.dias);
      if (ctx.hoy >= vence) {
        e.cash[mon] += m.monto + interes;
      } else {
        const avance = Math.max(0, diasEntre(m.fecha, ctx.hoy)) / m.dias;
        const valor = m.monto + interes * avance;
        e.cauciones.push({ ...m, vence, interes, valor, valorArs: mon === 'USD' ? valor * ctx.mep : valor });
      }
    } else if (m.tipo === 'split') {
      const p = e.pos.get(m.ticker);
      if (p) {
        p.qty *= m.factor;
        if (qPrevia.has(m.ticker)) qPrevia.set(m.ticker, qPrevia.get(m.ticker) * m.factor);
      }
    } else if (m.tipo === 'compra' || m.tipo === 'inicial') {
      const bruto = importe(m);
      const costo = conv(bruto + com, mon, m.fecha);
      const p = e.pos.get(m.ticker)
        || { ticker: m.ticker, clase: m.clase, nombre: m.nombre || '', qty: 0, costo: { ars: 0, usd: 0 } };
      p.qty += m.cantidad;
      if (m.nombre) p.nombre = m.nombre;
      sumar(p.costo, costo);
      e.pos.set(m.ticker, p);
      if (m.tipo === 'inicial') aportar(costo, m.fecha, 1, medidaDe(m));
      else e.cash[mon] -= bruto + com;
      // Una tenencia inicial ya estaba en cartera, aunque se cargue con fecha de hoy.
      if (enSesion && m.tipo === 'compra') netoSesion += conv(bruto, mon, m.fecha).ars;
      else qPrevia.set(m.ticker, (qPrevia.get(m.ticker) || 0) + m.cantidad);
    } else if (m.tipo === 'venta') {
      const bruto = importe(m);
      const p = e.pos.get(m.ticker);
      const tengo = p ? p.qty : 0;
      if (m.cantidad > tengo + 1e-6) e.faltantes.push({ id: m.id, ticker: m.ticker, fecha: m.fecha, faltan: m.cantidad - tengo });
      const parte = tengo > 0 ? Math.min(1, m.cantidad / tengo) : 0;
      const neto = conv(bruto - com, mon, m.fecha);
      e.cash[mon] += bruto - com;
      if (p) {
        const c = { ars: p.costo.ars * parte, usd: p.costo.usd * parte };
        e.realizado.ars += neto.ars - c.ars;
        e.realizado.usd += neto.usd - c.usd;
        sumar(p.costo, c, -1);
        p.qty = Math.max(0, p.qty - m.cantidad);
        if (p.qty < 1e-9) e.pos.delete(m.ticker);
      }
      if (enSesion) netoSesion -= conv(bruto, mon, m.fecha).ars;
      else qPrevia.set(m.ticker, Math.max(0, (qPrevia.get(m.ticker) || 0) - m.cantidad));
    }
  }

  // Valuación
  let titulos = 0, previo = 0;
  const posiciones = [];
  for (const p of e.pos.values()) {
    const div = CLASES[p.clase]?.div || 1;
    const px = ctx.precio(p.ticker, p.clase);
    const valor = px ? (p.qty * px.ars) / div : p.costo.ars;
    titulos += valor;
    posiciones.push({
      ...p,
      precio: px ? px.ars : null,
      pct: px ? px.pct : null,
      origen: px ? px.origen : 'costo',
      valor: { ars: valor, usd: valor / ctx.mep },
      gan: { ars: valor - p.costo.ars, usd: valor / ctx.mep - p.costo.usd },
      prom: { ars: (p.costo.ars / p.qty) * div, usd: (p.costo.usd / p.qty) * div },
    });
  }
  let conPct = true;
  for (const [t, q] of qPrevia) {
    if (q < 1e-9) continue;
    const clase = e.pos.get(t)?.clase || lista.find((m) => m.ticker === t && m.clase)?.clase;
    const px = ctx.precio(t, clase);
    const div = CLASES[clase]?.div || 1;
    if (px) previo += (q * px.ars) / (1 + (px.pct || 0) / 100) / div;
    else { conPct = false; previo += e.pos.get(t)?.costo.ars || 0; }
  }
  posiciones.sort((a, b) => b.valor.ars - a.valor.ars);

  const caucionesArs = e.cauciones.reduce((s, c) => s + c.valorArs, 0);
  const efectivoArs = e.cash.ARS + e.cash.USD * ctx.mep;
  const totalArs = titulos + caucionesArs + efectivoArs;
  const valor = { ars: totalArs, usd: totalArs / ctx.mep };
  const ganancia = { ars: valor.ars - e.aportado.ars, usd: valor.usd - e.aportado.usd };
  const pct = {
    ars: e.aportes.ars > 0 ? (ganancia.ars / e.aportes.ars) * 100 : 0,
    usd: e.aportes.usd > 0 ? (ganancia.usd / e.aportes.usd) * 100 : 0,
  };
  const diaArs = titulos - previo - netoSesion;
  const dia = {
    ars: diaArs, usd: diaArs / ctx.mep,
    pct: previo > 0 ? (diaArs / (previo + Math.max(0, netoSesion))) * 100 : 0, completo: conPct,
  };

  let spy = null;
  if (ctx.spy && e.baseBruta.ars > 0) {
    const v = { ars: e.spyU * ctx.spy, usd: (e.spyU * ctx.spy) / ctx.mep };
    // Rendimiento sobre la misma base para los dos, así se pueden comparar.
    const rinde = (x) => ({
      ars: ((x.ars - e.base.ars) / e.baseBruta.ars) * 100,
      usd: ((x.usd - e.base.usd) / e.baseBruta.usd) * 100,
    });
    const sp = rinde(v), fo = rinde(valor);
    spy = {
      valor: v, pct: sp, pctFondo: fo,
      dif: { ars: valor.ars - v.ars, usd: valor.usd - v.usd },
      puntos: { ars: fo.ars - sp.ars, usd: fo.usd - sp.usd },
    };
  }

  return {
    valor, ganancia, pct, dia, spy, posiciones,
    cash: e.cash, efectivo: { ars: efectivoArs, usd: efectivoArs / ctx.mep },
    cauciones: e.cauciones, aportado: e.aportado, aportes: e.aportes, retiros: e.retiros,
    comisiones: e.comisiones, dividendos: e.dividendos, realizado: e.realizado, faltantes: e.faltantes,
  };
}

/** Lee números escritos a la argentina: 22.370,50 · 22370,5 · 22370.5 */
export function leerNumero(txt) {
  let s = String(txt ?? '').replace(/[^\d.,-]/g, '');
  if (!s) return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return Number(s);
}
