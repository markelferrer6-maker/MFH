import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { redirectUriFor, spotify, spotifyArrival, type Playback } from '../lib/spotify';
import { Icon } from '../ui/Icon';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Texto de solo lectura con botón Copiar; si el portapapeles falla, se puede seleccionar a mano. */
function CopyField({ label, value, rows = 2 }: { label: string; value: string; rows?: number }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <label className="field">
      <span>{label}</span>
      {/* Varias líneas: la dirección y el código son largos y hay que poder leerlos enteros. */}
      <textarea
        className="input"
        readOnly
        rows={rows}
        value={value}
        onFocus={(e) => e.target.select()}
        style={{ overflowWrap: 'anywhere', overflowY: 'auto', fontSize: 14 }}
      />
      <button type="button" className="btn sm" onClick={copy} style={{ alignSelf: 'flex-start' }}>
        <Icon name="copy" size={16} /> {copied ? 'Copiado' : 'Copiar'}
      </button>
      {copied === false && <span className="small muted">No se pudo copiar solo: mantén pulsado el texto y elige Copiar.</span>}
    </label>
  );
}

/**
 * Prueba mínima del control de Spotify: conectar, ver qué suena y pausar o reanudar.
 * Sirve para comprobar en el iPhone que Spotify lo permite antes de construir nada más.
 */
export function SpotifyTest() {
  const status = useSyncExternalStore(spotify.subscribe, spotify.status);
  const arrival = useSyncExternalStore(spotifyArrival.subscribe, spotifyArrival.get);
  const [playback, setPlayback] = useState<Playback | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const card = useRef<HTMLDivElement>(null);
  const uri = redirectUriFor(window.location);

  const run = useCallback(async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const refresh = useCallback(() => run(async () => setPlayback(await spotify.playback())), [run]);

  useEffect(() => {
    if (status.connected) void refresh();
    else setPlayback(undefined);
  }, [status.connected, refresh]);

  // Al volver de Spotify, este apartado es lo que hay que ver.
  useEffect(() => {
    if (arrival) card.current?.scrollIntoView({ block: 'center' });
  }, [arrival]);

  const connect = () =>
    run(async () => {
      spotifyArrival.clear();
      window.location.assign(await spotify.beginLogin(uri));
    });

  const finishWithCode = () =>
    run(async () => {
      await spotify.completeLogin(code);
      setCode('');
    });

  const toggle = () =>
    run(async () => {
      const playing = playback?.isPlaying === true;
      await (playing ? spotify.pause() : spotify.resume());
      setPlayback((p) => (p ? { ...p, isPlaying: !playing } : p));
    });

  if (arrival?.kind === 'foreign') {
    return (
      <div className="card stack card-accent" ref={card}>
        <p>
          <b>Falta un paso.</b> Spotify ha vuelto a este navegador y no a la app instalada. Copia este código, abre Fitness desde
          la pantalla de inicio y pégalo en Ajustes → Spotify → «Código de Spotify». Hazlo ahora: el código caduca pronto.
        </p>
        <CopyField label="Código de Spotify" value={arrival.code} rows={6} />
      </div>
    );
  }

  return (
    <div className="card stack" ref={card}>
      <p className="small muted">
        Experimental. Envía órdenes a tu Spotify por internet; la música sigue sonando en Spotify. Necesita Spotify Premium y
        una app de desarrollador de Spotify a tu nombre.
      </p>

      {arrival?.kind === 'failed' && (
        <p className="small" role="alert" style={{ color: 'var(--warn)' }}>
          No se pudo conectar. {arrival.message}
        </p>
      )}
      {error && (
        <p className="small" role="alert" style={{ color: 'var(--warn)' }}>
          {error}
        </p>
      )}

      {status.connected ? (
        <>
          <div role="status" aria-label="Spotify">
            <p>
              <b>Conectado.</b>{' '}
              {playback === undefined
                ? 'Consultando…'
                : playback === null
                  ? 'Spotify no tiene ningún dispositivo activo. Pon algo a sonar en Spotify y pulsa Actualizar.'
                  : playback.isPlaying
                    ? 'Sonando:'
                    : 'En pausa:'}
            </p>
            {playback && (
              <p>
                <b>{playback.track ?? 'Sin título'}</b>
                {playback.artists && <span className="muted"> · {playback.artists}</span>}
                {playback.device && (
                  <span className="small muted" style={{ display: 'block' }}>
                    En {playback.device}
                  </span>
                )}
              </p>
            )}
          </div>
          <button className="btn primary block" onClick={toggle} disabled={busy || !playback}>
            {playback?.isPlaying ? 'Pausar' : 'Reanudar'}
          </button>
          <button className="btn block" onClick={refresh} disabled={busy}>
            Actualizar
          </button>
          <button className="btn danger block" onClick={() => spotify.disconnect()} disabled={busy}>
            Desconectar
          </button>
        </>
      ) : (
        <>
          <CopyField label="1. Registra esta dirección en Spotify (Redirect URI)" value={uri} />
          <label className="field">
            <span>2. Pega aquí el Client ID de tu app de Spotify</span>
            <input
              className="input"
              value={status.clientId}
              onChange={(e) => spotify.setClientId(e.target.value)}
              placeholder="Client ID"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <button className="btn primary block" onClick={connect} disabled={busy || !status.clientId}>
            <Icon name="link" size={18} /> Conectar con Spotify
          </button>
          {status.awaitingCode && (
            <>
              <label className="field">
                <span>¿Spotify no te ha devuelto aquí? Pega el código de Spotify</span>
                <input
                  className="input"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Código de Spotify"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </label>
              <button className="btn block" onClick={finishWithCode} disabled={busy || !code.trim()}>
                Terminar conexión
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
