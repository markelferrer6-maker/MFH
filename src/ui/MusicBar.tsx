import { useEffect, useState, useSyncExternalStore } from 'react';
import { navigate } from '../lib/router';
import { spotify } from '../lib/spotify';
import { player, type PlayerState } from '../lib/spotifyPlayer';
import { Icon } from './Icon';

/** Estado de lo que suena; consulta a Spotify solo mientras la app está en pantalla. */
export function usePlayer(enabled = true): PlayerState {
  const state = useSyncExternalStore(player.subscribe, player.get);
  useEffect(() => {
    if (!enabled) return;
    let stop: (() => void) | undefined;
    const sync = () => {
      if (document.visibilityState === 'visible') stop ??= player.watch();
      else {
        stop?.();
        stop = undefined;
      }
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      stop?.();
    };
  }, [enabled]);
  return state;
}

/**
 * Alto que ocupa la barra de música, para dejarle hueco al final de la página.
 * Hay barra con Spotify conectado, o con la sesión caducada para avisar; mientras
 * enseña un mensaje de error ocupa más.
 */
export function useMusicBarHeight(): number {
  const status = useSyncExternalStore(spotify.subscribe, spotify.status);
  const { error } = useSyncExternalStore(player.subscribe, player.get);
  if (!status.connected && !status.expired) return 0;
  return 72 + (status.connected && error ? 64 : 0);
}

function Cover({ src }: { src?: string }) {
  const [failed, setFailed] = useState<string | undefined>();
  return (
    <span className="cover" aria-hidden="true">
      {src && failed !== src ? <img src={src} alt="" onError={() => setFailed(src)} /> : <Icon name="music" size={20} />}
    </span>
  );
}

/** Controles de Spotify durante el entreno: qué suena, anterior, pausa y siguiente. */
export function MusicBar() {
  const status = useSyncExternalStore(spotify.subscribe, spotify.status);
  const { playback, error, busy } = usePlayer(status.connected);

  if (!status.connected) {
    if (!status.expired) return null;
    return (
      <div className="floatbar musicbar" role="group" aria-label="Música">
        <Cover />
        <div className="grow">
          <div className="title">Spotify se ha desconectado</div>
          <div className="small">Vuelve a conectarlo en Ajustes.</div>
        </div>
        <button className="btn sm" onClick={() => navigate('/settings')}>
          Ajustes
        </button>
      </div>
    );
  }

  const idle = !playback;
  return (
    <div className="floatbar musicbar" role="group" aria-label="Música">
      {/* El mensaje de Spotify va entero, en su propia línea: hace falta para saber qué ha fallado. */}
      {error && (
        <div className="music-error" role="alert">
          {error}
        </div>
      )}
      <Cover src={playback?.art} />
      <div className="grow">
        <div className="title">
          {playback === undefined ? 'Spotify' : playback === null ? 'No suena nada' : (playback.track ?? 'Sin título')}
        </div>
        <div className="small">
          {playback === undefined ? 'Consultando…' : playback === null ? 'Abre Spotify y pon algo a sonar.' : (playback.artists ?? 'Spotify')}
        </div>
      </div>
      <button className="icon-btn" onClick={() => void player.previous()} disabled={busy || idle} aria-label="Canción anterior">
        <Icon name="previous" />
      </button>
      <button
        className="icon-btn main"
        onClick={() => void player.toggle()}
        disabled={busy || idle}
        aria-label={playback?.isPlaying ? 'Pausar música' : 'Reproducir música'}
      >
        <Icon name={playback?.isPlaying ? 'pause' : 'play'} />
      </button>
      <button className="icon-btn" onClick={() => void player.next()} disabled={busy || idle} aria-label="Canción siguiente">
        <Icon name="next" />
      </button>
    </div>
  );
}
