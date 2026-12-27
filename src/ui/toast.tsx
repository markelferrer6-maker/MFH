import { useEffect, useSyncExternalStore } from 'react';
import { Icon, type IconName } from './Icon';

/** Aviso breve sobre las barras de abajo. Solo hay uno a la vez: el nuevo sustituye al anterior. */
export interface Toast {
  text: string;
  detail?: string;
  icon?: IconName;
  /** Resaltado en lima, para récords y logros. */
  accent?: boolean;
  action?: { label: string; run: () => void };
  /** Milisegundos en pantalla. */
  ms?: number;
}

let current: (Toast & { id: number }) | null = null;
let nextId = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function toast(t: Toast): void {
  current = { ...t, id: ++nextId };
  emit();
}

/** Retira el aviso si ofrece una acción: tras otro cambio, «Deshacer» ya no sería fiable. */
export function dismissActionToast(): void {
  if (!current?.action) return;
  current = null;
  emit();
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

export function ToastHost() {
  const t = useSyncExternalStore(subscribe, () => current);
  useEffect(() => {
    if (!t) return;
    const timer = window.setTimeout(
      () => {
        if (current?.id !== t.id) return;
        current = null;
        emit();
      },
      t.ms ?? (t.action ? 7000 : 4000),
    );
    return () => window.clearTimeout(timer);
  }, [t]);
  return (
    <div role="status" className="toast-slot">
      {t && (
        <div className={`floatbar toast${t.accent ? ' accent' : ''}`} key={t.id}>
          {t.icon && (
            <span className="toast-icon">
              <Icon name={t.icon} size={20} />
            </span>
          )}
          <div className="grow">
            <div className="title">{t.text}</div>
            {t.detail && <div className="small">{t.detail}</div>}
          </div>
          {t.action && (
            <button
              className="btn sm"
              onClick={() => {
                const run = t.action!.run;
                current = null;
                emit();
                run();
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
