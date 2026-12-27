import { useState } from 'react';
import { clock } from '../lib/format';
import { useNow } from '../lib/hooks';

/**
 * Cronómetro para planchas, cardio en máquina, etc. Guarda la hora de inicio, no una cuenta,
 * así que es correcto aunque iOS pause la app.
 */
export function Stopwatch({ onUse }: { onUse: (seconds: number) => void }) {
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [saved, setSaved] = useState(0);
  const now = useNow(200, startedAt !== null);
  const total = saved + (startedAt !== null ? Math.max(0, now - startedAt) / 1000 : 0);
  const seconds = Math.floor(total);

  const toggle = () => {
    if (startedAt === null) setStartedAt(Date.now());
    else {
      setSaved(saved + (Date.now() - startedAt) / 1000);
      setStartedAt(null);
    }
  };
  return (
    <div className="stack stopwatch">
      <div className="stopwatch-time" role="timer" aria-label="Cronómetro">
        {clock(seconds)}
      </div>
      <button className={`btn block lg${startedAt === null ? ' primary' : ''}`} onClick={toggle}>
        {startedAt !== null ? 'Parar' : saved > 0 ? 'Continuar' : 'Empezar'}
      </button>
      <button className={`btn block${startedAt === null && seconds > 0 ? ' primary' : ''}`} disabled={startedAt !== null || seconds === 0} onClick={() => onUse(seconds)}>
        Usar {clock(seconds)}
      </button>
    </div>
  );
}
