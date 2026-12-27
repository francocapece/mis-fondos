import { FONDOS, CLASES, TIPOS, calcular, ordenar, importe, interesCaucion, sumarDias, leerNumero, diasEntre } from './engine.js';
import * as mk from './market.js';
import { store, enNube, mensajeError } from './store.js';
import { hayPin, crearPin, probarPin, borrarPin } from './pin.js';
import { VERSION } from './version.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COM_DEF = { acciones: 0.675, fija: 0.675, caucion: 0 };
const GRACIA = 120000; // tiempo fuera de la app antes de volver a pedir el PIN

const S = {
  usuario: undefined, movs: null, ajustes: {}, sync: '', abierto: false, oculto: true,
  mon: localStorage.getItem('misfondos.moneda') === 'usd' ? 'usd' : 'ars',
  filtro: 'todos', splits: [], salidaEn: 0,
};

/* ---------- Formatos ---------- */
const nf = (d, min = d) => new Intl.NumberFormat('es-AR', { minimumFractionDigits: min, maximumFractionDigits: d });
const enPesos = (x, d = 0) => `${x < 0 ? '−' : ''}$ ${nf(d).format(Math.abs(x))}`;
const enDolares = (x) => `${x < 0 ? '−' : ''}US$ ${nf(2).format(Math.abs(x))}`;
const TAPA = '••••••';
const plata = (x) => (S.oculto ? TAPA : S.mon === 'usd' ? enDolares(x.usd) : enPesos(x.ars));
const signo = (x) => (S.oculto ? TAPA : (x[S.mon] > 0 ? '+' : '') + plata(x));
const plataEn = (x, mon) => (S.oculto ? TAPA : mon === 'USD' ? enDolares(x) : enPesos(x, 2));
const pct = (x) => (S.oculto ? '•••' : `${x > 0.004 ? '+' : x < -0.004 ? '−' : ''}${nf(2).format(Math.abs(x))}%`);
const pctMercado = (x) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${nf(2).format(Math.abs(x))}%`;
const cant = (x) => (S.oculto ? '•••' : nf(6, 0).format(x));
const color = (x) => (S.oculto || Math.abs(x) < 0.005 ? '' : x > 0 ? 'sube' : 'baja');
const fechaTxt = (f) => new Date(f + 'T12:00:00Z').toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const num = (x, d = 6) => nf(d, 0).format(x);

const ICO = {
  ojo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>',
  ojoNo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 4l16 16M9.6 5.8A10 10 0 0 1 12 5.5C18.4 5.500 22 12 22 12a17 17 0 0 1-3.200 3.900M6.200 7.300A16 16 0 0 0 2 12s3.600 6.500 10 6.500a10 10 0 0 0 4.500-1.100M10 10a3 3 0 0 0 4.100 4.100"/></svg>',
  atras: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
};

/* ---------- Avisos ---------- */
let tToast;
function toast(t) { $('#toast').textContent = t; clearTimeout(tToast); tToast = setTimeout(() => { $('#toast').textContent = ''; }, 3500); }
function confirmar(titulo, texto, si) {
  const d = $('#aviso');
  d.innerHTML = `<h2>${esc(titulo)}</h2><p>${esc(texto)}</p><div class="acciones"><button class="btn" value="no">Cancelar</button><button class="btn fuerte" value="si">${esc(si)}</button></div>`;
  return new Promise((ok) => {
    d.onclick = (e) => { const b = e.target.closest('button'); if (b) d.close(b.value); };
    d.onclose = () => ok(d.returnValue === 'si');
    d.returnValue = ''; d.showModal();
  });
}

/* ---------- Cálculo ---------- */
const ctx = () => mk.contexto(S.ajustes.manuales);
const FS = { jub: ['jub'], aho: ['aho'], total: ['jub', 'aho'] };
const estadoDe = (f, movs = S.movs, c = ctx()) => calcular(movs, FS[f], c);
const nombreFondo = (f) => FONDOS[f] || (f === 'ambos' ? 'Ambos fondos' : 'Total');

/* ---------- Vistas ---------- */
function ruta() {
  const p = location.hash.replace(/^#\/?/, '').split('/');
  if (p[0] === 'fondo' && FS[p[1]]) return { v: 'fondo', f: p[1] };
  return { v: ['movimientos', 'ajustes'].includes(p[0]) ? p[0] : 'inicio' };
}

function render() {
  if (!S.abierto || !S.movs) return;
  const r = ruta();
  // No se redibuja mientras se escribe en Ajustes.
  if (r.v === 'ajustes' && document.activeElement?.matches('#vista input')) return;
  const titulo = r.v === 'fondo' ? nombreFondo(r.f) : { inicio: 'Mis Fondos', movimientos: 'Movimientos', ajustes: 'Ajustes' }[r.v];
  $('#barra').innerHTML = `${r.v === 'fondo' ? `<a class="redondo" href="#/" aria-label="Volver">${ICO.atras}</a>` : ''}<h1>${titulo}</h1>
    <button class="redondo moneda" data-a="moneda" aria-label="Cambiar moneda. Ahora: ${S.mon === 'ars' ? 'pesos' : 'dólares'}"><span class="${S.mon === 'ars' ? 'si' : ''}">$</span><span class="${S.mon === 'usd' ? 'si' : ''}">US$</span></button>
    <button class="redondo" data-a="ojo" aria-pressed="${S.oculto}" aria-label="${S.oculto ? 'Mostrar' : 'Ocultar'} montos">${S.oculto ? ICO.ojoNo : ICO.ojo}</button>`;
  for (const a of document.querySelectorAll('#nav a')) {
    const si = a.dataset.v === r.v || (r.v === 'fondo' && a.dataset.v === 'inicio');
    a.classList.toggle('si', si); if (si) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const m = mk.estado();
  let h = '';
  if (r.v !== 'ajustes' && !m.listo) {
    h = m.error ? '<div class="nota">No pude traer los precios. Revisá tu conexión. <br><button class="btn" data-a="precios">Reintentar</button></div>'
      : '<p class="vacio">Trayendo precios del mercado…</p>';
  } else h = { inicio: vInicio, fondo: () => vFondo(r.f), movimientos: vMovs, ajustes: vAjustes }[r.v]();
  $('#vista').innerHTML = h;
}

function pieMercado() {
  const m = mk.estado();
  const cuando = m.actualizado ? new Date(m.actualizado).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'nunca';
  const sync = { local: 'Modo prueba: guardado solo en este dispositivo', ok: 'Sincronizado', pendiente: 'Sincronizando…', sinconexion: 'Sin conexión: se sincroniza al volver' }[S.sync] || '';
  return `<p class="pie">Dólar MEP ${enPesos(m.mep, 2)} · Precios: ${cuando}${mk.mercadoAbierto() ? '' : ' (mercado cerrado)'}<br>${sync}${m.error ? ' · Falló la última actualización de precios' : ''}</p><button class="btn ancho" data-a="actualizar">Actualizar</button>`;
}

function notas() {
  return S.splits.map((s, i) => `<div class="nota"><b>${esc(s.ticker)}</b> parece haber cambiado de ratio el ${fechaTxt(s.fecha)}: cada ${s.factor >= 1 ? `título pasó a ser ${num(s.factor)}` : `${num(1 / s.factor)} títulos pasaron a ser 1`}. Si la cantidad que cargaste es anterior, hay que ajustarla.<br>
    <button class="btn" data-a="split-si" data-i="${i}">Ajustar cantidad</button><button class="btn" data-a="split-no" data-i="${i}">Ya está ajustada</button></div>`).join('');
}

function tarjeta(f, e) {
  const spy = e.spy ? `<b class="${color(e.spy.puntos[S.mon])}">${S.oculto ? '•••' : `${e.spy.puntos[S.mon] >= 0 ? '+' : '−'}${nf(1).format(Math.abs(e.spy.puntos[S.mon]))} pts`}</b>` : '<b class="tenue">—</b>';
  return `<a class="cuenta ${f}" href="#/fondo/${f}" style="color:inherit;text-decoration:none">
    <span class="tit">${f === 'total' ? 'Total' : nombreFondo(f)}<span aria-hidden="true">›</span></span>
    <span class="monto">${plata(e.valor)}</span>
    ${f === 'total' && !S.oculto && e.valor.ars > 0 ? `<span class="reparto" aria-hidden="true"><i style="width:${e.parte}%"></i><i style="flex:1"></i></span>` : ''}
    <span class="datos"><span><small>Última rueda</small><b class="${color(e.dia.ars)}">${pct(e.dia.pct)}</b></span>
    <span><small>Ganancia</small><b class="${color(e.ganancia[S.mon])}">${pct(e.pct[S.mon])}</b></span>
    <span><small>vs. S&amp;P 500</small>${spy}</span></span></a>`;
}

function vInicio() {
  const c = ctx();
  const j = estadoDe('jub', S.movs, c), a = estadoDe('aho', S.movs, c), t = estadoDe('total', S.movs, c);
  t.parte = t.valor.ars > 0 ? Math.max(0, Math.min(100, (j.valor.ars / t.valor.ars) * 100)) : 0;
  const inicioVacio = !S.movs.length ? `<div class="bloque"><h2>Primeros pasos</h2><ol class="pasos">
    <li>Cargá lo que ya tenés en Jubilación: una "Tenencia inicial" por cada activo, con la cantidad total y el precio promedio (PPC) que muestra tu broker.</li>
    <li>Si tenés pesos sin invertir en el broker, registralos como "Depósito".</li>
    <li>De ahora en más: cada depósito, y después cada orden que se ejecute.</li></ol>
    <button class="btn fuerte ancho" data-a="nuevo" data-t="inicial">Cargar tenencia inicial</button></div>` : '';
  return `${notas()}<div class="cuentas">${tarjeta('jub', j)}${tarjeta('aho', a)}${tarjeta('total', t)}</div>
    <div class="acciones"><button class="btn fuerte" data-a="nuevo" data-t="compra">Cargar orden</button><button class="btn" data-a="menu">Otro movimiento</button></div>
    ${inicioVacio}${pieMercado()}`;
}

function vFondo(f) {
  const e = estadoDe(f);
  const fila = (a, b, cl = '') => `<div class="fila"><span>${a}</span><b class="${cl}">${b}</b></div>`;
  let h = `${notas()}<div class="cuenta ${f}"><span class="tit">Valor actual</span><span class="monto">${plata(e.valor)}</span>
    <span class="datos"><span><small>Última rueda</small><b class="${color(e.dia.ars)}">${signo(e.dia)}<br>${pct(e.dia.pct)}</b></span>
    <span><small>Ganancia</small><b class="${color(e.ganancia[S.mon])}">${signo(e.ganancia)}<br>${pct(e.pct[S.mon])}</b></span>
    <span><small>Pusiste</small><b>${plata(e.aportado)}</b></span></span></div>`;

  if (e.spy) {
    const d = e.spy.dif[S.mon], max = Math.max(e.valor.ars, e.spy.valor.ars, 1);
    const quien = f === 'total' ? 'Tus fondos' : nombreFondo(f);
    const empate = Math.abs(d) < (S.mon === 'usd' ? 0.01 : 1);
    const ini = S.movs.filter((m) => m.tipo === 'inicial' && FS[f].includes(m.fondo));
    const dias = [...new Set(ini.filter((m) => m.medir).map((m) => m.medir.fecha))];
    const sinMedir = ini.filter((m) => !m.medir).length;
    h += `<div class="bloque"><h2>Contra el S&amp;P 500</h2>
      <p>${S.oculto ? 'Mostrá los montos para ver la comparación.' : empate ? 'Va igual que el S&amp;P 500.' : d > 0 ? `Va <b class="sube">${plata(e.spy.dif)} arriba</b>: tu asesor está superando al S&amp;P 500.` : `Va <b class="baja">${plata({ ars: -e.spy.dif.ars, usd: -e.spy.dif.usd })} abajo</b>: tu asesor no está superando al S&amp;P 500.`}</p>
      <div class="versus"><div><span>${quien}</span><span class="barra"><i class="${f}" style="width:${S.oculto ? 0 : Math.max(0, (e.valor.ars / max) * 100)}%"></i></span><em>${plata(e.valor)} · ${pct(e.spy.pctFondo[S.mon])}</em></div>
      <div><span>S&amp;P 500</span><span class="barra"><i style="width:${S.oculto ? 0 : (e.spy.valor.ars / max) * 100}%"></i></span><em>${plata(e.spy.valor)} · ${pct(e.spy.pct[S.mon])}</em></div></div>
      <p class="chico tenue">Es lo que tendrías si cada depósito hubiera ido, ese mismo día, al cedear SPY. No suma los dividendos ni las comisiones de SPY.</p>
      ${dias.length ? `<p class="chico tenue" style="margin-top:8px">Tus tenencias iniciales se miden desde ${dias.length === 1 ? `el ${fechaTxt(dias[0])}` : 'el día que elegiste para cada una'}, con lo que valían ese momento. Por eso estos porcentajes no coinciden con tu ganancia total.</p>` : ''}
      ${sinMedir ? `<button class="btn ancho" style="margin-top:12px" data-a="medir" data-f="${f}">Medir ${sinMedir === 1 ? 'la tenencia inicial' : `las ${sinMedir} tenencias iniciales`} desde hoy</button>` : ''}</div>`;
  }

  h += `<div class="bloque"><h2>Qué tenés</h2>`;
  h += e.posiciones.map((p) => {
    const etq = p.origen === 'manual' ? '<span class="etq">precio manual</span>' : p.origen === 'costo' ? '<span class="etq">sin cotización</span>' : '';
    const px = p.precio ? `${enPesos(p.precio, 2)}${p.origen === 'mercado' ? ` <span class="${p.pct > 0 ? 'sube' : p.pct < 0 ? 'baja' : ''}">${pctMercado(p.pct)}</span>` : ''}` : 'Se muestra a precio de compra';
    const g = p.costo[S.mon] ? (p.gan[S.mon] / p.costo[S.mon]) * 100 : 0;
    return `<button class="fila" data-a="precio" data-t="${esc(p.ticker)}" data-c="${p.clase}"><span><b>${esc(p.ticker)}</b>${etq}<small>${esc(p.nombre || CLASES[p.clase].nombre)}</small><small>${cant(p.qty)} × ${px}</small></span>
      <span><b>${plata(p.valor)}</b><small class="${color(p.gan[S.mon])}">${signo(p.gan)} (${pct(g)})</small></span></button>`;
  }).join('');
  h += e.cauciones.map((c) => `<div class="fila"><span><b>Caución</b><small>Vence el ${fechaTxt(c.vence)} · TNA ${num(c.tna)}%</small></span><span><b>${plata({ ars: c.valorArs, usd: c.valorArs / mk.estado().mep })}</b><small>Al vencer: ${plataEn(c.monto + c.interes, c.moneda)}</small></span></div>`).join('');
  h += `<div class="fila"><span><b>Efectivo disponible</b>${Math.abs(e.cash.USD) > 0.004 ? `<small>${plataEn(e.cash.ARS, 'ARS')} + ${plataEn(e.cash.USD, 'USD')}</small>` : ''}</span><b class="${!S.oculto && e.efectivo.ars < -0.5 ? 'baja' : ''}">${plata(e.efectivo)}</b></div>`;
  if (e.efectivo.ars < -0.5) h += '<p class="nota" style="margin:8px 0 0">El efectivo da negativo: falta registrar algún depósito, o es una compra anterior que conviene cargar como "Tenencia inicial".</p>';
  h += `</div><div class="bloque"><h2>Resumen</h2>${fila('Depositado e inicial', plata(e.aportes))}${fila('Retirado', plata(e.retiros))}
    ${fila('Dividendos y rentas', plata(e.dividendos))}${fila('Ganancia de ventas', signo(e.realizado), color(e.realizado[S.mon]))}${fila('Comisiones y cargos', plata(e.comisiones))}</div>`;
  const ms = ordenar(S.movs).filter((m) => FS[f].includes(m.fondo) || m.fondo === 'ambos').reverse().slice(0, 8);
  h += `<div class="acciones"><button class="btn fuerte" data-a="nuevo" data-t="compra" data-f="${f}">Cargar orden</button><button class="btn" data-a="menu" data-f="${f}">Otro movimiento</button></div>`;
  h += `<div class="bloque"><h2>Últimos movimientos</h2>${ms.length ? ms.map(filaMov).join('') : '<p class="vacio">Todavía no hay movimientos.</p>'}</div>`;
  return h + pieMercado();
}

function filaMov(m) {
  const mon = m.moneda || 'ARS';
  let t = TIPOS[m.tipo], det = '', val = '';
  if (m.clase) {
    t = `${m.tipo === 'inicial' ? 'Inicial' : TIPOS[m.tipo]} ${esc(m.ticker)}`;
    det = `${cant(m.cantidad)} × ${mon === 'USD' ? enDolares(m.precio) : enPesos(m.precio, 2)}`;
    val = plataEn(importe(m), mon);
  } else if (m.tipo === 'split') { t = `Cambio de ratio ${esc(m.ticker)}`; val = `× ${num(m.factor)}`; } else {
    if (m.tipo === 'dividendo') t = `Dividendo ${esc(m.ticker)}`;
    if (m.tipo === 'caucion') det = `${m.dias} días · TNA ${num(m.tna)}%`;
    val = plataEn(m.monto, mon);
  }
  const s = { deposito: '+', dividendo: '+', venta: '+', retiro: '−', cargo: '−' }[m.tipo];
  const p = m.fondo === 'ambos' ? '' : `<i class="punto ${m.fondo}"></i>`;
  return `<button class="fila" data-a="editar" data-id="${esc(m.id)}"><span><b>${t}</b><small>${p}${nombreFondo(m.fondo)} · ${fechaTxt(m.fecha)}</small>${m.nota ? `<small>${esc(m.nota)}</small>` : ''}</span><span><b>${s && !S.oculto ? s : ''}${val}</b>${det ? `<small>${det}</small>` : ''}</span></button>`;
}

function vMovs() {
  const fs = { todos: 'Todos', depositos: 'Depósitos', ordenes: 'Órdenes', otros: 'Otros' };
  const pasa = { todos: () => true, depositos: (m) => ['deposito', 'retiro'].includes(m.tipo), ordenes: (m) => ['compra', 'venta', 'inicial'].includes(m.tipo), otros: (m) => ['dividendo', 'caucion', 'cargo', 'split'].includes(m.tipo) }[S.filtro];
  const ms = ordenar(S.movs).filter(pasa).reverse();
  return `<div class="seg" role="radiogroup" aria-label="Filtrar">${Object.entries(fs).map(([k, v]) => `<label><input type="radio" name="filtro" value="${k}" ${S.filtro === k ? 'checked' : ''}><span>${v}</span></label>`).join('')}</div>
    <div class="bloque">${ms.length ? ms.map(filaMov).join('') : '<p class="vacio">No hay movimientos para mostrar.</p>'}</div>
    <div class="acciones"><button class="btn fuerte" data-a="nuevo" data-t="compra">Cargar orden</button><button class="btn" data-a="menu">Otro movimiento</button></div>`;
}

const comisiones = () => ({ ...COM_DEF, ...S.ajustes.comisiones });
function vAjustes() {
  const c = comisiones();
  const campo = (k, l) => `<div class="campo"><label for="c-${k}">${l}</label><input id="c-${k}" data-com="${k}" inputmode="decimal" value="${num(c[k])}"></div>`;
  return `<div class="bloque"><h2>Comisiones de Bull Market (%)</h2><p class="chico tenue" style="margin-bottom:12px">Porcentaje total por operación, con IVA y derechos de mercado. Son valores estimados: comparalos con un boleto tuyo. En cada orden podés corregir la comisión.</p>
    <div style="display:grid;gap:12px">${campo('acciones', 'Cedears y acciones')}${campo('fija', 'Bonos, letras y obligaciones')}${campo('caucion', 'Cauciones')}</div></div>
    <div class="bloque"><h2>Copia de seguridad</h2><p class="chico tenue" style="margin-bottom:12px">Un archivo con todos tus movimientos, por las dudas.</p>
    <div class="acciones" style="margin:0;grid-template-columns:1fr 1fr"><button class="btn" data-a="exportar">Guardar copia</button><button class="btn" data-a="importar">Restaurar</button></div><input type="file" id="archivo" accept=".json,application/json" hidden></div>
    <div class="bloque"><h2>Seguridad</h2><p class="chico tenue" style="margin-bottom:12px">Cuenta: ${esc(S.usuario?.email)}</p>
    <div style="display:grid;gap:10px"><button class="btn" data-a="cambiar-pin">Cambiar PIN</button><button class="btn" data-a="bloquear">Bloquear ahora</button>${enNube ? '<button class="btn peligro" data-a="salir">Cerrar sesión</button>' : ''}</div></div>
    <div class="bloque"><h2>Versión de la app</h2><p class="chico tenue" style="margin-bottom:12px">Tenés la versión ${VERSION}.</p><button class="btn ancho" data-a="actualizar">Actualizar</button></div>
    <p class="pie">Precios de data912, dólar de AL30 y argentinadatos. Son orientativos y pueden diferir de los de tu broker.</p>`;
}

/* ---------- Formularios ---------- */
const DESC = {
  deposito: 'Plata que transferís al broker. Queda como efectivo disponible.',
  retiro: 'Pasás efectivo del broker a tu banco para usarlo.',
  inicial: 'Títulos que compraste antes de usar la app.',
  dividendo: 'Dividendos de cedears y acciones, o renta de bonos.',
  caucion: 'Se devuelve sola al efectivo, con interés, al vencer.',
  cargo: 'Mantenimiento u otros cargos.',
  split: 'Cuando un título se divide o cambia su ratio.',
};
function abrirMenu(f) {
  $('#hoja').innerHTML = `<div class="cab"><h2>Otro movimiento</h2><button class="redondo" data-a="cerrar">Cerrar</button></div>
    <div class="form menu">${Object.entries(DESC).map(([t, d]) => `<button data-a="nuevo" data-t="${t}" data-f="${f || ''}"><b>${TIPOS[t]}</b><small>${d}</small></button>`).join('')}</div>`;
  mostrarHoja();
}
function mostrarHoja() { const h = $('#hoja'); if (!h.open) h.showModal(); h.scrollTop = 0; }

const seg = (name, ops, val, label) => `<div class="campo"><span class="lab">${label}</span><div class="seg" role="radiogroup" aria-label="${label}">${Object.entries(ops).map(([k, v]) => `<label><input type="radio" name="${name}" value="${k}" ${val === k ? 'checked' : ''}><span>${v}</span></label>`).join('')}</div></div>`;
const inp = (name, label, val = '', extra = '') => `<div class="campo"><label for="f-${name}">${label}</label><input id="f-${name}" name="${name}" value="${esc(val)}" autocomplete="off" ${extra}></div>`;
const DEC = 'inputmode="decimal"';

/** Punto de partida para comparar una tenencia inicial con el S&P 500 desde hoy. */
function medirHoy(x) {
  const c = ctx();
  if (!c.spy || !c.mep) return null;
  const px = c.precio(x.ticker, x.clase);
  return { fecha: c.hoy, precio: px ? px.ars : x.precio * (x.moneda === 'USD' ? c.mep : 1), spy: c.spy, mep: c.mep };
}

function abrirForm(tipo, { mov = null, fondo = '' } = {}) {
  const m = mov || { tipo, fondo: FONDOS[fondo] ? fondo : '', fecha: tipo === 'inicial' ? '' : mk.hoyAR(), moneda: 'ARS', clase: 'cedear' };
  const orden = tipo === 'compra' || tipo === 'venta';
  const titulos = orden || tipo === 'inicial';
  const v = (x) => (x === undefined || x === null ? '' : num(x, 8));
  const tk = [...new Set(S.movs.filter((x) => x.clase).map((x) => x.ticker))].sort();
  if ((tipo === 'dividendo' || tipo === 'split') && !tk.length) { toast('Primero cargá algún título.'); return; }
  const selTk = `<div class="campo"><label for="f-ticker">Título</label><select id="f-ticker" name="ticker">${tk.map((t) => `<option ${m.ticker === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>`;
  let c = '';
  if (orden) c += seg('tipo', { compra: 'Compra', venta: 'Venta' }, m.tipo, 'Operación');
  if (tipo !== 'split') c += seg('fondo', FONDOS, m.fondo, 'Fondo');
  if (titulos) {
    c += `<div class="campo"><label for="f-clase">Instrumento</label><select id="f-clase" name="clase">${Object.entries(CLASES).map(([k, x]) => `<option value="${k}" ${m.clase === k ? 'selected' : ''}>${x.nombre}</option>`).join('')}</select></div>
      ${inp('ticker', 'Código', m.ticker, 'placeholder="Ej: MELI" autocapitalize="characters" autocorrect="off" spellcheck="false"')}<div class="sug" id="sug"></div>
      ${inp('nombre', 'Detalle', m.nombre, 'placeholder="Ej: Cedear Mercadolibre"')}`;
  } else if (tipo === 'dividendo' || tipo === 'split') c += selTk;
  const fecha = inp('fecha', tipo === 'inicial' ? 'Fecha aproximada' : 'Fecha', m.fecha, `type="date" max="${mk.hoyAR()}"`);
  c += tipo === 'split' ? fecha : `<div class="dos">${fecha}<div class="campo"><label for="f-moneda">Moneda</label><select id="f-moneda" name="moneda"><option value="ARS">Pesos</option><option value="USD" ${m.moneda === 'USD' ? 'selected' : ''}>Dólares</option></select></div></div>`;
  if (titulos) c += `<div class="dos">${inp('cantidad', 'Cantidad', v(m.cantidad), DEC)}${inp('precio', tipo === 'inicial' ? 'Precio promedio (PPC)' : 'Precio operado', v(m.precio), DEC)}</div>`;
  else if (tipo === 'split') c += inp('factor', 'Por cada título que tenías, ahora tenés', v(m.factor), `${DEC} placeholder="Ej: 3"`);
  else c += inp('monto', tipo === 'caucion' ? 'Capital' : 'Monto', v(m.monto), DEC);
  if (tipo === 'caucion') c += `<div class="dos">${inp('tna', 'Tasa anual (TNA %)', v(m.tna), DEC)}${inp('dias', 'Plazo en días', v(m.dias), 'inputmode="numeric"')}</div>`;
  if (orden || tipo === 'caucion') c += inp('comision', 'Comisión (estimada, podés corregirla)', v(m.comision), DEC);
  if (tipo === 'inicial') c += `<label class="tilde"><input type="checkbox" name="medir" ${!mov || mov.medir ? 'checked' : ''}><span><b>Comparar con el S&amp;P 500 desde ${mov?.medir ? `el ${fechaTxt(mov.medir.fecha)}` : 'hoy'}</b><small>Parte de lo que vale ${mov?.medir ? 'ese' : 'este'} día. Destildalo solo si sabés la fecha exacta de compra.</small></span></label>`;
  if (tipo !== 'split') c += inp('nota', 'Nota (opcional)', m.nota, 'maxlength="120"');
  $('#hoja').innerHTML = `<div class="cab"><h2>${mov ? 'Editar' : orden ? 'Cargar orden' : TIPOS[tipo]}</h2><button class="redondo" data-a="cerrar">Cerrar</button></div>
    <form class="form" id="form" novalidate>${!orden && DESC[tipo] ? `<p class="tenue">${DESC[tipo]}${tipo === 'inicial' ? ' Una por activo: la cantidad total que tenés hoy y el PPC de tu broker.' : ''}</p>` : ''}${c}
    <div class="resumen" id="res" hidden></div><p class="error" id="err" role="alert"></p>
    <button class="btn fuerte ancho">${mov ? 'Guardar cambios' : 'Guardar'}</button>
    ${mov ? '<button type="button" class="btn peligro ancho" data-a="borrar">Eliminar movimiento</button>' : ''}</form>`;

  const f = $('#form');
  let comManual = !!mov;
  const g = (n) => f.elements[n]?.value ?? '';
  const leer = () => {
    const x = { ...(mov || {}), id: mov?.id || crypto.randomUUID(), creado: mov?.creado || Date.now(), tipo: orden ? g('tipo') : tipo, fondo: tipo === 'split' ? 'ambos' : g('fondo'), fecha: g('fecha') };
    if (tipo !== 'split') { x.moneda = g('moneda'); x.nota = g('nota').trim(); }
    if (titulos) { x.clase = g('clase'); x.ticker = mk.normalizar(g('ticker'), x.clase); x.nombre = g('nombre').trim(); x.cantidad = leerNumero(g('cantidad')); x.precio = leerNumero(g('precio')); }
    if (tipo === 'dividendo' || tipo === 'split') x.ticker = g('ticker');
    if (tipo === 'split') x.factor = leerNumero(g('factor'));
    if (f.elements.monto) x.monto = leerNumero(g('monto'));
    if (tipo === 'caucion') { x.tna = leerNumero(g('tna')); x.dias = Math.round(leerNumero(g('dias'))); }
    if (f.elements.comision) x.comision = g('comision').trim() ? leerNumero(g('comision')) : 0;
    if (tipo === 'inicial') {
      delete x.medir;
      // Al editar se conserva el punto de partida original, salvo que cambie el activo.
      if (f.elements.medir.checked) x.medir = mov?.medir && mov.ticker === x.ticker && mov.clase === x.clase ? mov.medir : medirHoy(x);
    }
    return x;
  };
  const refrescar = () => {
    let x = leer();
    const base = titulos ? importe(x) : x.monto;
    if (f.elements.comision && !comManual) {
      const cs = comisiones();
      const p = tipo === 'caucion' ? cs.caucion : ['cedear', 'accion'].includes(x.clase) ? cs.acciones : ['bono', 'on', 'letra'].includes(x.clase) ? cs.fija : 0;
      f.elements.comision.value = base > 0 ? num(Math.round(base * p) / 100, 2) : '';
      x = leer();
    }
    const M = (n) => (x.moneda === 'USD' ? enDolares(n) : enPesos(n, 2));
    const L = (a, b) => `<div class="fila"><span>${a}</span><b>${b}</b></div>`;
    let r = '';
    if (titulos && base > 0) {
      r += L('Importe operado', M(base));
      if (orden) r += L(x.tipo === 'compra' ? 'Total que sale del efectivo' : 'Total que entra al efectivo', M(base + (x.tipo === 'compra' ? 1 : -1) * (x.comision || 0)));
    }
    if (tipo === 'caucion' && x.monto > 0 && x.tna > 0 && x.dias > 0 && x.fecha) r += L('Interés', M(interesCaucion(x))) + L('Vence', fechaTxt(sumarDias(x.fecha, x.dias)));
    if (FONDOS[x.fondo] && mk.estado().listo && tipo !== 'inicial' && tipo !== 'split') {
      const otros = S.movs.filter((y) => y.id !== x.id);
      const e = estadoDe(x.fondo, otros);
      if (orden && x.tipo === 'venta' && x.ticker) r += L(`Tenés en ${nombreFondo(x.fondo)}`, `${num(e.posiciones.find((p) => p.ticker === x.ticker)?.qty || 0)} títulos`);
      const listo = orden ? base > 0 : x.monto > 0 && (tipo !== 'caucion' || (x.tna > 0 && x.dias > 0));
      if (listo && x.fecha && x.fecha <= mk.hoyAR()) {
        const d = estadoDe(x.fondo, [...otros, x]).cash[x.moneda];
        r += `<div class="fila"><span>Efectivo que queda en ${nombreFondo(x.fondo)}${d < -0.5 ? '<small>Falta registrar un depósito antes</small>' : ''}</span><b class="${d < -0.5 ? 'baja' : ''}">${M(d)}</b></div>`;
      }
    }
    $('#res').innerHTML = r; $('#res').hidden = !r;
  };
  const sugerir = () => {
    const l = mk.buscar(g('ticker'), g('clase'));
    $('#sug').innerHTML = l.length === 1 && l[0].ticker === g('ticker').toUpperCase() ? '' : l.map((s) => `<button type="button" data-s="${esc(s.ticker)}"><span><b>${esc(s.ticker)}</b> ${esc(s.nombre)}</span><span class="tenue">${s.precio ? enPesos(s.precio, 2) : ''}</span></button>`).join('');
  };
  f.addEventListener('input', (e) => {
    if (e.target.name === 'comision') comManual = !!e.target.value.trim();
    if (e.target.name === 'ticker' && titulos) sugerir();
    if (e.target.name === 'clase') $('#sug').innerHTML = '';
    $('#err').textContent = '';
    refrescar();
  });
  f.addEventListener('focusout', (e) => {
    if (['cantidad', 'precio', 'monto', 'comision'].includes(e.target.name)) {
      const n = leerNumero(e.target.value); if (n > 0) e.target.value = num(n, 8);
    }
  });
  f.addEventListener('click', async (e) => {
    const s = e.target.closest('[data-s]');
    if (s) { f.elements.ticker.value = s.dataset.s; f.elements.nombre.value = mk.nombreDe(s.dataset.s); $('#sug').innerHTML = ''; f.elements.cantidad.focus(); refrescar(); }
    if (e.target.closest('[data-a=borrar]')) {
      e.stopPropagation();
      const rompe = estadoDe('total', S.movs.filter((x) => x.id !== mov.id)).faltantes.length > estadoDe('total').faltantes.length;
      if (await confirmar('¿Eliminar este movimiento?', rompe ? 'Hay ventas que dependen de esta compra y van a quedar sin títulos. No se puede deshacer.' : 'No se puede deshacer.', 'Eliminar')) { store.borrar(mov.id); $('#hoja').close(); toast('Movimiento eliminado'); }
    }
  });
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const x = leer();
    const pos = (n) => Number.isFinite(n) && n > 0;
    const err = tipo !== 'split' && !FONDOS[x.fondo] ? 'Elegí el fondo: Jubilación o Ahorro.'
      : titulos && !/^[A-Z0-9.]{1,15}$/.test(x.ticker) ? 'Escribí el código del título, por ejemplo MELI.'
      : !x.fecha ? (tipo === 'inicial' ? 'Falta la fecha. Si no la sabés, poné una aproximada.' : 'Falta la fecha.')
      : !/^\d{4}-\d\d-\d\d$/.test(x.fecha) || x.fecha > mk.hoyAR() ? 'Revisá la fecha: no puede ser futura.'
      : titulos && !pos(x.cantidad) ? 'Falta la cantidad.'
      : titulos && !pos(x.precio) ? 'Falta el precio.'
      : x.medir === null ? 'Todavía no tengo los precios de hoy. Esperá unos segundos y volvé a guardar.'
      : 'monto' in x && !pos(x.monto) ? 'Falta el monto.'
      : tipo === 'caucion' && (!pos(x.tna) || !pos(x.dias)) ? 'Faltan la tasa o el plazo.'
      : tipo === 'split' && !pos(x.factor) ? 'Falta cuántos títulos tenés ahora por cada uno.'
      : 'comision' in x && !(x.comision >= 0) ? 'Revisá la comisión.' : '';
    if (err) { $('#err').textContent = err; return; }
    if (mk.estado().listo) {
      const otros = S.movs.filter((y) => y.id !== x.id);
      for (const k of ['jub', 'aho']) {
        const antes = estadoDe(k).faltantes, desp = estadoDe(k, [...otros, x]).faltantes;
        if (desp.length > antes.length) {
          const q = desp[desp.length - 1];
          $('#err').textContent = `En ${nombreFondo(k)} te faltan ${num(q.faltan)} ${q.ticker} para la venta del ${fechaTxt(q.fecha)}.`; return;
        }
      }
    }
    store.guardar(x); $('#hoja').close(); toast(mov ? 'Cambios guardados' : 'Movimiento guardado');
    revisarSplits();
  });
  if (mov) refrescar();
  mostrarHoja();
}

function abrirPrecio(t, clase) {
  const man = S.ajustes.manuales?.[t], c = mk.cotizacion(t, clase);
  $('#hoja').innerHTML = `<div class="cab"><h2>Precio de ${esc(t)}</h2><button class="redondo" data-a="cerrar">Cerrar</button></div><form class="form" id="form" novalidate>
    <p class="tenue">${c ? `En el mercado: ${enPesos(c.ars, 2)}.` : 'No encontré cotización para este título.'} Si no coincide con tu broker, podés fijar un precio en pesos${CLASES[clase].div === 100 ? ' (cada 100 nominales)' : ''}. Queda fijo hasta que lo saques.</p>
    ${inp('precio', 'Precio manual', man ? num(man.precio) : '', DEC)}<p class="error" id="err" role="alert"></p><button class="btn fuerte ancho">Usar este precio</button>
    ${man ? '<button type="button" class="btn ancho" id="quitar">Volver al precio de mercado</button>' : ''}</form>`;
  const poner = (p) => { const x = { ...(S.ajustes.manuales || {}) }; if (p) x[t] = { precio: p, fecha: mk.hoyAR() }; else delete x[t]; store.guardarAjustes({ ...S.ajustes, manuales: x }); $('#hoja').close(); };
  $('#form').onsubmit = (e) => { e.preventDefault(); const p = leerNumero($('#f-precio').value); if (p > 0) poner(p); else $('#err').textContent = 'Escribí un precio.'; };
  if (man) $('#quitar').onclick = () => poner(0);
  mostrarHoja();
}

/* ---------- Cambios de ratio ---------- */
async function revisarSplits() {
  if (!S.movs || !mk.estado().listo) return;
  const res = [];
  const ign = S.ajustes.splitsOk || [];
  for (const p of estadoDe('total').posiciones) {
    // Con el PPC se carga la cantidad de ese día, que ya incluye los cambios de ratio anteriores.
    const desde = S.movs.filter((m) => m.ticker === p.ticker && m.clase).map((m) => m.medir?.fecha || m.fecha).sort()[0];
    let l = [];
    try { l = await mk.splitsDe(p.ticker, p.clase); } catch { /* sin historial de este título */ }
    for (const s of l) {
      if (desde >= s.fecha || ign.includes(`${p.ticker}|${s.fecha}`)) continue;
      if (S.movs.some((m) => m.tipo === 'split' && m.ticker === p.ticker && Math.abs(diasEntre(m.fecha, s.fecha)) <= 10)) continue;
      res.push({ ticker: p.ticker, ...s });
    }
  }
  S.splits = res; render();
}

/* ---------- Acciones ---------- */
const ACC = {
  ojo: () => { S.oculto = !S.oculto; render(); },
  moneda: () => { S.mon = S.mon === 'ars' ? 'usd' : 'ars'; localStorage.setItem('misfondos.moneda', S.mon); render(); },
  menu: (d) => abrirMenu(d.f),
  nuevo: (d) => abrirForm(d.t, { fondo: d.f }),
  editar: (d) => { const m = S.movs.find((x) => x.id === d.id); if (m) abrirForm(m.tipo, { mov: m }); },
  precio: (d) => abrirPrecio(d.t, d.c),
  medir: async (d) => {
    const l = S.movs.filter((m) => m.tipo === 'inicial' && !m.medir && FS[d.f].includes(m.fondo));
    if (!ctx().spy) { toast('Todavía no tengo los precios de hoy'); return; }
    if (!await confirmar('¿Medir desde hoy?', 'La comparación con el S&P 500 va a partir de lo que valen hoy tus tenencias iniciales. Tu ganancia total no cambia.', 'Medir desde hoy')) return;
    l.forEach((m) => store.guardar({ ...m, medir: medirHoy(m) }));
    toast('Listo: se mide desde hoy');
  },
  cerrar: () => $('#hoja').close(),
  precios: async () => { toast('Actualizando precios…'); toast(await refrescarPrecios() ? 'Precios actualizados' : 'No pude actualizar todos los precios'); },
  // Si hay una versión publicada distinta, recarga la app; si no, trae los precios.
  actualizar: async () => {
    toast('Actualizando…');
    let publicada;
    try { publicada = /VERSION = '([^']+)'/.exec(await (await fetch('version.js', { cache: 'no-store' })).text())?.[1]; } catch { /* sin conexión */ }
    if (publicada && publicada !== VERSION) { toast('Hay una versión nueva. Abriéndola…'); setTimeout(() => location.reload(), 1000); return; }
    toast(await refrescarPrecios() ? 'Todo al día: app y precios' : 'No pude actualizar. Revisá tu conexión y probá de nuevo.');
  },
  'split-si': (d) => { const s = S.splits[d.i]; S.splits = []; store.guardar({ id: crypto.randomUUID(), creado: Date.now(), tipo: 'split', fondo: 'ambos', ticker: s.ticker, fecha: s.fecha, factor: s.factor }); toast('Cantidad ajustada'); revisarSplits(); },
  'split-no': (d) => { const s = S.splits[d.i]; S.splits = []; S.ajustes = { ...S.ajustes, splitsOk: [...(S.ajustes.splitsOk || []), `${s.ticker}|${s.fecha}`] }; store.guardarAjustes(S.ajustes); revisarSplits(); },
  exportar: () => {
    const b = new Blob([JSON.stringify({ app: 'misfondos', version: 1, fecha: mk.hoyAR(), movimientos: S.movs, ajustes: S.ajustes }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `mis-fondos-${mk.hoyAR()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  },
  importar: () => $('#archivo').click(),
  'cambiar-pin': async () => { if (await confirmar('¿Cambiar el PIN?', 'Vas a elegir uno nuevo para este dispositivo.', 'Cambiar')) pantallaPin('crear'); },
  bloquear: () => bloquear(),
  salir: async () => { if (await confirmar('¿Cerrar sesión?', 'Tus datos quedan guardados en la nube. Vas a necesitar tu email y contraseña para volver a entrar.', 'Cerrar sesión')) { borrarPin(); await store.salir(); } },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-a]');
  if (b && ACC[b.dataset.a]) { e.preventDefault(); ACC[b.dataset.a](b.dataset); }
});
document.addEventListener('change', async (e) => {
  if (e.target.name === 'filtro') { S.filtro = e.target.value; render(); }
  if (e.target.dataset?.com) {
    const n = leerNumero(e.target.value);
    if (n >= 0 && n < 10) { store.guardarAjustes({ ...S.ajustes, comisiones: { ...comisiones(), [e.target.dataset.com]: n } }); toast('Comisión guardada'); } else { e.target.value = num(comisiones()[e.target.dataset.com]); toast('Tiene que ser un porcentaje entre 0 y 10'); }
  }
  if (e.target.id === 'archivo' && e.target.files[0]) {
    try {
      const d = JSON.parse(await e.target.files[0].text());
      const ms = d.movimientos;
      if (d.app !== 'misfondos' || !Array.isArray(ms) || !ms.every((m) => m.id && TIPOS[m.tipo] && /^\d{4}-\d\d-\d\d$/.test(m.fecha) && (FONDOS[m.fondo] || m.fondo === 'ambos') && (!m.clase || CLASES[m.clase]))) throw new Error('formato');
      if (await confirmar('¿Restaurar esta copia?', `Se agregan ${ms.length} movimientos. Los que ya existen se reemplazan.`, 'Restaurar')) { ms.forEach((m) => store.guardar(m)); toast('Copia restaurada'); }
    } catch { toast('Ese archivo no es una copia de Mis Fondos'); }
    e.target.value = '';
  }
});
window.addEventListener('hashchange', () => { render(); scrollTo(0, 0); });
$('#hoja').addEventListener('click', (e) => { if (e.target === $('#hoja') && !$('#form')) $('#hoja').close(); });

/* ---------- Precios periódicos ---------- */
async function refrescarPrecios() {
  const cl = mk.estado().listo && S.movs ? S.movs.filter((m) => m.clase).map((m) => m.clase) : null;
  const ok = await mk.actualizar(cl);
  render();
  return ok;
}
let ultimo = 0;
setInterval(() => {
  if (document.hidden || !S.abierto) return;
  if (Date.now() - ultimo < (mk.mercadoAbierto() ? 60000 : 900000)) return;
  ultimo = Date.now(); refrescarPrecios();
}, 5000);

/* ---------- Ingreso y PIN ---------- */
function pantallaLogin() {
  $('#puerta').hidden = false; $('#app').hidden = true;
  $('#puerta').innerHTML = `<form class="caja" id="login" novalidate><h1>Mis Fondos</h1><p class="tenue">Ingresá con tu cuenta para ver tus fondos en todos tus dispositivos.</p>
    ${inp('email', 'Email', '', 'type="email" inputmode="email" autocapitalize="off"').replace('autocomplete="off"', 'autocomplete="username"')}
    ${inp('clave', 'Contraseña', '', 'type="password"').replace('autocomplete="off"', 'autocomplete="current-password"')}
    <p class="error" id="lerr" role="alert"></p><button class="btn fuerte" value="entrar">Ingresar</button><button class="btn" value="crear">Crear cuenta</button><button type="button" class="link" id="olvide">Olvidé mi contraseña</button></form>`;
  const f = $('#login');
  const intentar = async (fn, ok) => {
    $('#lerr').textContent = ''; f.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try { await fn(); if (ok) toast(ok); } catch (e) { if ($('#lerr')) $('#lerr').textContent = mensajeError(e); }
    f.querySelectorAll('button').forEach((b) => { b.disabled = false; });
  };
  f.onsubmit = (e) => {
    e.preventDefault();
    const email = f.elements.email.value.trim(), clave = f.elements.clave.value;
    if (!email || !clave) { $('#lerr').textContent = 'Completá el email y la contraseña.'; return; }
    intentar(() => (e.submitter?.value === 'crear' ? store.crear(email, clave) : store.entrar(email, clave)));
  };
  $('#olvide').onclick = () => {
    const email = f.elements.email.value.trim();
    if (!email) { $('#lerr').textContent = 'Escribí tu email arriba y volvé a tocar.'; return; }
    intentar(() => store.recuperar(email), 'Te mandamos un email para cambiarla');
  };
}

let teclado = null;
function pantallaPin(modo) {
  let pin = '', primero = '', ocupado = false;
  if ($('#hoja').open) { $('#hoja').dataset.volver = '1'; $('#hoja').close(); }
  if ($('#aviso').open) $('#aviso').close('no');
  $('#puerta').hidden = false; $('#app').hidden = true; S.abierto = false;
  const pintar = (msg = '', mal = false) => {
    const t = modo === 'pedir' ? 'Ingresá tu PIN' : primero ? 'Repetí el PIN' : 'Elegí un PIN de 4 números';
    $('#puerta').innerHTML = `<div class="caja"><h1 style="text-align:center">${t}</h1><div class="bolas" role="img" aria-label="${pin.length} de 4 números">${[0, 1, 2, 3].map((i) => `<i class="${i < pin.length ? 'si' : ''}"></i>`).join('')}</div>
      <p class="${mal ? 'error' : 'tenue'}" style="text-align:center;min-height:1.5em" role="status">${msg}</p>
      <div class="teclas">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-n="${n}">${n}</button>`).join('')}<span></span><button data-n="0">0</button><button class="plana" data-n="b">Borrar</button></div>
      ${modo === 'pedir' && enNube ? '<button class="link" id="olvpin">Olvidé mi PIN</button>' : ''}</div>`;
    if ($('#olvpin')) $('#olvpin').onclick = async () => { if (await confirmar('¿Olvidaste el PIN?', 'Vas a volver a ingresar con tu email y contraseña, y elegir otro PIN.', 'Continuar')) { borrarPin(); await store.salir(); } };
  };
  teclado = async (n) => {
    if (ocupado) return;
    if (n === 'b') { pin = pin.slice(0, -1); pintar(); return; }
    pin += n; pintar();
    if (pin.length < 4) return;
    ocupado = true;
    if (modo === 'crear') {
      if (!primero) { primero = pin; pin = ''; pintar(); } else if (primero === pin) { await crearPin(pin); entrarApp(); } else { primero = ''; pin = ''; pintar('No coinciden. Empezá de nuevo.', true); }
    } else {
      const r = await probarPin(pin); pin = '';
      if (r.ok) entrarApp();
      else pintar(r.espera ? `Demasiados intentos. Esperá ${r.espera} segundos.` : `PIN incorrecto. Te quedan ${r.quedan} intentos.`, true);
    }
    ocupado = false;
  };
  pintar();
}
$('#puerta').addEventListener('click', (e) => { const b = e.target.closest('[data-n]'); if (b && teclado) teclado(b.dataset.n); });
document.addEventListener('keydown', (e) => {
  if ($('#puerta').hidden || !teclado || $('#aviso').open) return;
  if (/^\d$/.test(e.key)) teclado(e.key); else if (e.key === 'Backspace') teclado('b');
});

function entrarApp() {
  teclado = null; S.abierto = true; S.oculto = true;
  $('#puerta').hidden = true; $('#puerta').innerHTML = ''; $('#app').hidden = false;
  render();
  // Si se bloqueó con un formulario a medio cargar, se recupera.
  if ($('#hoja').dataset.volver) { delete $('#hoja').dataset.volver; $('#hoja').showModal(); }
  ultimo = Date.now(); refrescarPrecios().then(revisarSplits);
}
function bloquear() { if (S.usuario) pantallaPin(hayPin() ? 'pedir' : 'crear'); }

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { S.salidaEn = Date.now(); document.body.style.visibility = 'hidden'; return; }
  if (S.abierto && Date.now() - S.salidaEn > GRACIA) bloquear();
  document.body.style.visibility = '';
});

/* ---------- Arranque ---------- */
let baja = null, visto = null;
store.iniciar((u) => {
  if (S.usuario !== undefined && visto === (u?.email || null)) return;
  visto = u?.email || null; S.usuario = u;
  baja?.(); baja = null; S.movs = null; S.splits = [];
  if (!u) { S.abierto = false; teclado = null; if ($('#hoja').open) $('#hoja').close(); delete $('#hoja').dataset.volver; pantallaLogin(); return; }
  let primera = true;
  baja = store.suscribir((d) => {
    S.movs = d.movs; S.ajustes = d.ajustes; S.sync = d.sync; render();
    if (primera) { primera = false; revisarSplits(); }
  }, (e) => toast(mensajeError(e)));
  bloquear();
}).catch((e) => {
  $('#puerta').innerHTML = '<div class="caja"><h1>Sin conexión</h1><p class="tenue">La primera vez hace falta internet para abrir tu cuenta.</p><button class="btn fuerte" id="otra">Reintentar</button></div>';
  $('#otra').onclick = () => location.reload();
  console.error(e);
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
