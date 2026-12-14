import { describe, expect, it } from 'vitest';
import { SpotifyError, type Playback, type SpotifyStatus } from '../../src/lib/spotify';
import { createPlayer, POLL_MS } from '../../src/lib/spotifyPlayer';

const song = (track: string, isPlaying = true): Playback => ({ isPlaying, track, artists: 'Grupo' });
/** Deja terminar las promesas pendientes. */
const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function setup(opts: { connected?: boolean } = {}) {
  let status: SpotifyStatus = { clientId: 'c', connected: opts.connected ?? true, awaitingCode: false, expired: false };
  const clientListeners = new Set<() => void>();
  const sent: string[] = [];
  const fake = {
    now: song('Uno') as Playback | null,
    queue: ['Dos', 'Tres'],
    failOrder: null as Error | null,
    failPoll: null as Error | null,
    polls: 0,
  };
  const orderOf = (name: string, apply: () => void) => async () => {
    sent.push(name);
    if (fake.failOrder) throw fake.failOrder;
    apply();
  };
  const timers: { id: number; at: number; fn: () => void }[] = [];
  let clock = 0;
  let ids = 0;
  const player = createPlayer({
    client: {
      subscribe: (cb) => {
        clientListeners.add(cb);
        return () => clientListeners.delete(cb);
      },
      status: () => status,
      playback: async () => {
        fake.polls++;
        if (fake.failPoll) throw fake.failPoll;
        return fake.now && { ...fake.now };
      },
      pause: orderOf('pause', () => void (fake.now &&= { ...fake.now, isPlaying: false })),
      resume: orderOf('resume', () => void (fake.now &&= { ...fake.now, isPlaying: true })),
      next: orderOf('next', () => void (fake.now = song(fake.queue.shift() ?? 'Fin'))),
      previous: orderOf('previous', () => void (fake.now = song('Uno'))),
    },
    setTimeout: (fn, ms) => {
      timers.push({ id: ++ids, at: clock + ms, fn });
      return ids;
    },
    clearTimeout: (id) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
  });
  return {
    player,
    fake,
    sent,
    pending: () => timers.length,
    /** Avanza el reloj y ejecuta lo que toque, en orden. */
    async advance(ms: number) {
      clock += ms;
      for (;;) {
        const due = timers.filter((t) => t.at <= clock).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers.splice(timers.indexOf(due), 1);
        due.fn();
        await settle();
      }
    },
    setStatus(patch: Partial<SpotifyStatus>) {
      status = { ...status, ...patch };
      clientListeners.forEach((l) => l());
    },
  };
}

describe('estado de lo que suena', () => {
  it('no consulta a Spotify hasta que alguien mira, y deja de hacerlo cuando nadie mira', async () => {
    const { player, fake, advance, pending } = setup();
    await advance(POLL_MS * 3);
    expect(fake.polls).toBe(0);

    const stop = player.watch();
    await settle();
    expect(player.get().playback?.track).toBe('Uno');
    fake.now = song('Otra');
    await advance(POLL_MS);
    expect(player.get().playback?.track).toBe('Otra');
    expect(fake.polls).toBe(2);

    stop();
    stop();
    expect(pending()).toBe(0);
    await advance(POLL_MS * 3);
    expect(fake.polls).toBe(2);
  });

  it('con dos observadores sigue consultando hasta que se van los dos', async () => {
    const { player, fake, advance } = setup();
    const a = player.watch();
    const b = player.watch();
    await settle();
    expect(fake.polls).toBe(1);
    a();
    await advance(POLL_MS);
    expect(fake.polls).toBe(2);
    b();
    await advance(POLL_MS);
    expect(fake.polls).toBe(2);
  });

  it('pausa y reanuda al momento, y lo confirma con Spotify poco después', async () => {
    const { player, fake, sent, advance } = setup();
    player.watch();
    await settle();
    await player.toggle();
    expect(sent).toEqual(['pause']);
    expect(player.get()).toMatchObject({ busy: false, error: null, playback: { isPlaying: false } });
    const polls = fake.polls;
    await advance(1000);
    expect(fake.polls).toBe(polls + 1);
    await player.toggle();
    expect(sent).toEqual(['pause', 'resume']);
    expect(player.get().playback?.isPlaying).toBe(true);
  });

  it('siguiente y anterior cambian la canción tras confirmarlo con Spotify', async () => {
    const { player, sent, advance } = setup();
    player.watch();
    await settle();
    await player.next();
    await advance(1000);
    expect(player.get().playback?.track).toBe('Dos');
    await player.previous();
    await advance(1000);
    expect(player.get().playback?.track).toBe('Uno');
    expect(sent).toEqual(['next', 'previous']);
  });

  it('una consulta lanzada antes de la orden no pisa el resultado', async () => {
    const { player, fake, advance } = setup();
    player.watch();
    await settle();
    // La consulta periódica sale con la canción sonando y, antes de que llegue, se pausa.
    const polling = advance(POLL_MS);
    const pausing = player.toggle();
    await Promise.all([polling, pausing]);
    expect(player.get().playback?.isPlaying).toBe(false);
    expect(fake.now?.isPlaying).toBe(false);
  });

  it('enseña el mensaje de Spotify si rechaza una orden, sin cambiar el estado, y lo retira solo', async () => {
    const { player, fake, advance } = setup();
    player.watch();
    await settle();
    fake.failOrder = new SpotifyError(403, 'Player command failed: Restriction violated');
    await player.toggle();
    expect(player.get()).toMatchObject({
      busy: false,
      error: 'Spotify respondió 403: Player command failed: Restriction violated',
      playback: { isPlaying: true },
    });
    await advance(7000);
    expect(player.get().error).toBeNull();
  });

  it('ignora un segundo toque mientras la orden anterior sigue en curso', async () => {
    const { player, sent } = setup();
    player.watch();
    await settle();
    const first = player.next();
    const second = player.next();
    await Promise.all([first, second]);
    expect(sent).toEqual(['next']);
  });

  it('sin dispositivo activo lo indica con null', async () => {
    const { player, fake } = setup();
    fake.now = null;
    player.watch();
    await settle();
    expect(player.get().playback).toBeNull();
  });

  it('un fallo al consultar no se enseña y conserva lo último; si Spotify pide esperar, espera', async () => {
    const { player, fake, advance } = setup();
    player.watch();
    await settle();
    fake.failPoll = new SpotifyError(429, 'API rate limit exceeded', 60);
    await advance(POLL_MS);
    expect(player.get()).toMatchObject({ error: null, playback: { track: 'Uno' } });
    const polls = fake.polls;
    await advance(59_000);
    expect(fake.polls).toBe(polls);
    fake.failPoll = null;
    await advance(1000);
    expect(fake.polls).toBe(polls + 1);
  });

  it('al desconectar o caducar la sesión se vacía y deja de consultar; al conectar vuelve a empezar', async () => {
    const { player, fake, advance, setStatus } = setup();
    player.watch();
    await settle();
    setStatus({ connected: false, expired: true });
    expect(player.get()).toEqual({ playback: undefined, error: null, busy: false });
    const polls = fake.polls;
    await advance(POLL_MS * 2);
    expect(fake.polls).toBe(polls);

    fake.now = song('Nueva');
    setStatus({ connected: true, expired: false });
    await settle();
    expect(player.get().playback?.track).toBe('Nueva');
  });

  it('no enseña como error de la orden el fallo que cierra la sesión', async () => {
    const { player, fake, setStatus } = setup();
    player.watch();
    await settle();
    fake.failOrder = new SpotifyError(401, 'la sesión ha caducado; vuelve a conectar');
    const sending = player.toggle();
    setStatus({ connected: false, expired: true });
    await sending;
    expect(player.get().error).toBeNull();
  });
});
