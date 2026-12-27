// PIN de este dispositivo. Se guarda solo un hash con sal, nunca el PIN.
const K = 'misfondos.pin.v1';
const leer = () => { try { return JSON.parse(localStorage.getItem(K)); } catch { return null; } };
const poner = (x) => localStorage.setItem(K, JSON.stringify(x));
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function hash(pin, sal) {
  const te = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', te.encode(pin), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode(sal), iterations: 250000 }, k, 256));
}

export const MAX = 5;
export const hayPin = () => !!leer();
export const borrarPin = () => localStorage.removeItem(K);

export async function crearPin(pin) {
  const sal = hex(crypto.getRandomValues(new Uint8Array(16)));
  poner({ sal, h: await hash(pin, sal), fallos: 0, hasta: 0 });
}

/** Devuelve {ok} o {ok:false, quedan, espera}. */
export async function probarPin(pin) {
  const x = leer();
  if (!x) return { ok: true };
  const espera = Math.ceil((x.hasta - Date.now()) / 1000);
  if (espera > 0) return { ok: false, espera };
  if (await hash(pin, x.sal) === x.h) { poner({ ...x, fallos: 0, hasta: 0 }); return { ok: true }; }
  const fallos = x.fallos + 1;
  poner({ ...x, fallos: fallos >= MAX ? 0 : fallos, hasta: fallos >= MAX ? Date.now() + 60000 : 0 });
  return { ok: false, quedan: MAX - fallos, espera: fallos >= MAX ? 60 : 0 };
}
