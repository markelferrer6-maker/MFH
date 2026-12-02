/**
 * Reproductor del sistema (pantalla de bloqueo, centro de control, auriculares).
 *
 * iOS solo muestra ese reproductor a una página que esté sonando, así que durante el
 * entreno se reproduce en bucle un sonido prácticamente inaudible generado en memoria.
 * Es un truco: ocupa el lugar de cualquier otra app de música y su comportamiento con el
 * móvil bloqueado depende de la versión de iOS. Por eso es una opción que se activa a mano.
 */
export interface LockScreenInfo {
  title: string;
  subtitle: string;
  album: string;
  /** URL de la imagen (foto del ejercicio o icono de la app). */
  artwork?: string;
}

export interface LockScreenHandlers {
  next: () => void;
  previous: () => void;
  /** Botón de pausa o reproducir. */
  toggle: () => void;
}

const listeners = new Set<() => void>();
let audio: HTMLAudioElement | undefined;
let url: string | undefined;
let active = false;

const emit = () => listeners.forEach((l) => l());

export const lockScreenSupported = (): boolean =>
  typeof navigator !== 'undefined' && 'mediaSession' in navigator && typeof Audio !== 'undefined';

/** WAV mono de 20 s casi en silencio (ruido de ±2 sobre 32768, unos −84 dB). */
function quietWav(): Blob {
  const rate = 8000;
  const samples = rate * 20;
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  const text = (offset: number, s: string) => [...s].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) view.setInt16(44 + i * 2, i % 2 === 0 ? 2 : -2, true);
  return new Blob([buffer], { type: 'audio/wav' });
}

export const lockScreen = {
  isActive: (): boolean => active,
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },

  /**
   * Arranca el sonido. Debe llamarse desde un toque del usuario: los navegadores no dejan
   * empezar audio de otra forma. Devuelve si ha quedado sonando.
   */
  async activate(): Promise<boolean> {
    if (!lockScreenSupported()) return false;
    if (active && audio && !audio.paused) return true;
    try {
      if (!audio) {
        url = URL.createObjectURL(quietWav());
        audio = new Audio(url);
        audio.loop = true;
        audio.preload = 'auto';
        audio.setAttribute('playsinline', '');
      }
      // Safari: sesión de reproducción normal (la que muestra controles en la pantalla de bloqueo).
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'playback';
      await audio.play();
      navigator.mediaSession.playbackState = 'playing';
      active = true;
    } catch {
      active = false;
    }
    emit();
    return active;
  },

  /** Actualiza lo que muestra el reproductor y qué hacen sus botones. */
  show(info: LockScreenInfo, handlers: LockScreenHandlers): void {
    if (!lockScreenSupported()) return;
    const ms = navigator.mediaSession;
    ms.metadata = new MediaMetadata({
      title: info.title,
      artist: info.subtitle,
      album: info.album,
      artwork: info.artwork ? [{ src: info.artwork }] : [],
    });
    const keepPlaying = (run: () => void) => () => {
      run();
      // Si el sonido se detuviera, iOS retiraría el reproductor y suspendería la app.
      void audio?.play().catch(() => undefined);
      ms.playbackState = 'playing';
    };
    const set = (action: MediaSessionAction, handler: (() => void) | null) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        /* acción no admitida en este navegador */
      }
    };
    set('nexttrack', keepPlaying(handlers.next));
    set('previoustrack', keepPlaying(handlers.previous));
    set('play', keepPlaying(handlers.toggle));
    set('pause', keepPlaying(handlers.toggle));
    set('seekbackward', null);
    set('seekforward', null);
    set('seekto', null);
  },

  /**
   * Barra de progreso del reproductor: cuenta atrás del descanso, o vacía si no hay descanso.
   * No está garantizado que el sistema la respete con un sonido en bucle.
   */
  showRest(rest: { endsAt: number; total: number } | null): void {
    if (!lockScreenSupported() || !navigator.mediaSession.setPositionState) return;
    try {
      if (!rest) {
        navigator.mediaSession.setPositionState();
        return;
      }
      const duration = Math.max(1, rest.total);
      const position = Math.min(duration, Math.max(0, duration - (rest.endsAt - Date.now()) / 1000));
      navigator.mediaSession.setPositionState({ duration, position, playbackRate: 1 });
    } catch {
      /* valores no aceptados por este navegador */
    }
  },

  deactivate(): void {
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audio = undefined;
    }
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    if (lockScreenSupported()) {
      const ms = navigator.mediaSession;
      ms.metadata = null;
      ms.playbackState = 'none';
      for (const action of ['nexttrack', 'previoustrack', 'play', 'pause'] as MediaSessionAction[]) {
        try {
          ms.setActionHandler(action, null);
        } catch {
          /* acción no admitida */
        }
      }
    }
    const was = active;
    active = false;
    if (was) emit();
  },
};
