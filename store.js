// Guardado de datos: Firebase (cuenta y nube) o, sin configurar, solo este dispositivo.
import { firebaseConfig } from './config.js';

const V = '13.5.1';
const CDN = `https://www.gstatic.com/firebasejs/${V}/`;
export const enNube = !!firebaseConfig;

const ERRORES = {
  'auth/invalid-credential': 'El email o la contraseña no coinciden.',
  'auth/wrong-password': 'El email o la contraseña no coinciden.',
  'auth/user-not-found': 'El email o la contraseña no coinciden.',
  'auth/invalid-email': 'Revisá el email: no tiene un formato válido.',
  'auth/missing-password': 'Escribí tu contraseña.',
  'auth/email-already-in-use': 'Ya hay una cuenta con ese email. Usá "Ingresar".',
  'auth/weak-password': 'La contraseña tiene que tener al menos 6 caracteres.',
  'auth/password-does-not-meet-requirements': 'La contraseña es muy débil. Probá con una más larga, con números y símbolos.',
  'auth/too-many-requests': 'Hubo demasiados intentos. Esperá unos minutos.',
  'auth/network-request-failed': 'No hay conexión a internet.',
  'auth/operation-not-allowed': 'Falta activar "Correo electrónico/contraseña" en Firebase.',
  'auth/admin-restricted-operation': 'La creación de cuentas nuevas está desactivada.',
  'permission-denied': 'La nube rechazó el acceso. Revisá las reglas de Firestore.',
};
export const mensajeError = (e) => ERRORES[e?.code] || `No se pudo completar (${e?.code || e?.message || 'error desconocido'}).`;

function local() {
  const K = 'misfondos.local.v1';
  let datos = { movs: [], ajustes: {} };
  try { datos = { ...datos, ...JSON.parse(localStorage.getItem(K) || '{}') }; } catch { /* arranca vacío */ }
  let cb = () => {};
  const emitir = () => { localStorage.setItem(K, JSON.stringify(datos)); cb({ ...datos, sync: 'local' }); };
  return {
    async iniciar(alCambiarUsuario) { alCambiarUsuario({ email: 'Modo prueba' }); },
    suscribir(f) { cb = f; f({ ...datos, sync: 'local' }); return () => { cb = () => {}; }; },
    guardar(m) { datos.movs = [...datos.movs.filter((x) => x.id !== m.id), m]; emitir(); },
    borrar(id) { datos.movs = datos.movs.filter((x) => x.id !== id); emitir(); },
    guardarAjustes(a) { datos.ajustes = a; emitir(); },
    async salir() {},
  };
}

function nube() {
  let fa, fs, auth, db, uid, alFallar = () => {};
  const col = () => fs.collection(db, 'usuarios', uid, 'movimientos');
  const cfg = () => fs.doc(db, 'usuarios', uid, 'config', 'ajustes');
  // Sin conexión, la escritura queda en cola y se envía sola: no se espera la respuesta.
  const escribir = (p) => { p.catch((e) => alFallar(e)); };
  return {
    async iniciar(alCambiarUsuario) {
      const [app, a, f] = await Promise.all(['app', 'auth', 'firestore'].map((x) => import(`${CDN}firebase-${x}.js`)));
      fa = a; fs = f;
      const ap = app.initializeApp(firebaseConfig);
      auth = a.initializeAuth(ap, { persistence: [a.indexedDBLocalPersistence, a.browserLocalPersistence] });
      auth.languageCode = 'es';
      db = f.initializeFirestore(ap, { localCache: f.persistentLocalCache({ tabManager: f.persistentMultipleTabManager() }) });
      a.onAuthStateChanged(auth, (u) => { uid = u?.uid; alCambiarUsuario(u ? { email: u.email } : null); });
    },
    entrar: (email, clave) => fa.signInWithEmailAndPassword(auth, email, clave),
    crear: (email, clave) => fa.createUserWithEmailAndPassword(auth, email, clave),
    recuperar: (email) => fa.sendPasswordResetEmail(auth, email),
    salir: () => fa.signOut(auth),
    suscribir(f, error) {
      alFallar = error;
      const d = { movs: null, ajustes: null, pend: {}, cache: {} };
      const emitir = () => {
        if (!d.movs || !d.ajustes) return;
        const pend = d.pend.m || d.pend.a, cache = d.cache.m || d.cache.a;
        f({ movs: d.movs, ajustes: d.ajustes, sync: pend ? 'pendiente' : cache ? 'sinconexion' : 'ok' });
      };
      const op = { includeMetadataChanges: true };
      const b1 = fs.onSnapshot(col(), op, (s) => {
        d.movs = s.docs.map((x) => ({ ...x.data(), id: x.id }));
        d.pend.m = s.metadata.hasPendingWrites; d.cache.m = s.metadata.fromCache; emitir();
      }, error);
      const b2 = fs.onSnapshot(cfg(), op, (s) => {
        d.ajustes = s.data() || {}; d.pend.a = s.metadata.hasPendingWrites; d.cache.a = s.metadata.fromCache; emitir();
      }, error);
      return () => { b1(); b2(); };
    },
    guardar(m) { const { id, ...x } = m; escribir(fs.setDoc(fs.doc(col(), id), x)); },
    borrar(id) { escribir(fs.deleteDoc(fs.doc(col(), id))); },
    guardarAjustes(a) { escribir(fs.setDoc(cfg(), a)); },
  };
}

export const store = enNube ? nube() : local();
