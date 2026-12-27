/**
 * Versiones nuevas. El service worker descarga la nueva y toma el control enseguida, pero la
 * pantalla abierta sigue con el código anterior hasta recargar: se avisa y decide el usuario,
 * para no recargar a mitad de una serie.
 */
let ready = false;
const listeners = new Set<() => void>();

export const appUpdate = {
  ready: (): boolean => ready,
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  apply: (): void => window.location.reload(),
};

const CHECK_EVERY_MS = 5 * 60_000;

export function registerApp(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  // La primera instalación también cambia el controlador, pero no es una actualización.
  let controlled = sw.controller !== null;
  sw.addEventListener('controllerchange', () => {
    if (controlled) {
      ready = true;
      listeners.forEach((l) => l());
    }
    controlled = true;
  });
  let checkedAt = Date.now();
  void sw
    .register(`${import.meta.env.BASE_URL}sw.js`)
    .then((registration) => {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible' || Date.now() - checkedAt < CHECK_EVERY_MS) return;
        checkedAt = Date.now();
        void registration.update().catch(() => {});
      });
    })
    .catch(() => {
      /* sin service worker la app funciona igual, solo que con conexión */
    });
}
