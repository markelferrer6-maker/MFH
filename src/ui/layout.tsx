import { useSyncExternalStore, type ReactNode } from 'react';
import { appUpdate } from '../lib/appUpdate';
import { clock } from '../lib/format';
import { useActiveWorkout, useNow, useSettings } from '../lib/hooks';
import { restTimer } from '../lib/restTimer';
import { goBack, navigate } from '../lib/router';
import { Icon, type IconName } from './Icon';
import { MusicBar } from './MusicBar';
import { RestRing, useRest } from './RestRing';
import { ToastHost } from './toast';

export function Page({
  title,
  eyebrow,
  back,
  onBack,
  right,
  below,
  children,
}: {
  title: ReactNode;
  /** Texto pequeño sobre el título (por ejemplo, la fecha). Solo en pantallas principales. */
  eyebrow?: ReactNode;
  /** Ruta a la que volver si no hay historial dentro de la app. Si se indica, se muestra la flecha. */
  back?: string;
  /** Sustituye el comportamiento de la flecha (por ejemplo, para avisar de cambios sin guardar). */
  onBack?: () => void;
  right?: ReactNode;
  /** Contenido fijo bajo el título (por ejemplo, el progreso del entreno). */
  below?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <header className={`topbar${back ? ' sub' : ' large'}`}>
        <div className="topbar-row">
          {back && (
            <button className="icon-btn back" onClick={onBack ?? (() => goBack(back))} aria-label="Volver">
              <Icon name="back" />
            </button>
          )}
          <div className="topbar-title">
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            <h1>{title}</h1>
          </div>
          <div className="topbar-right">{right}</div>
        </div>
        {below}
      </header>
      <main className="content">{children}</main>
    </>
  );
}

const TABS: { path: string; key: string | undefined; label: string; icon: IconName }[] = [
  { path: '/', key: undefined, label: 'Inicio', icon: 'home' },
  { path: '/history', key: 'history', label: 'Historial', icon: 'history' },
  { path: '/progress', key: 'progress', label: 'Progreso', icon: 'chart' },
  { path: '/settings', key: 'settings', label: 'Ajustes', icon: 'settings' },
];

function TabBar({ current }: { current: string | undefined }) {
  return (
    <nav className="tabbar" aria-label="Secciones">
      {TABS.map((t) => (
        <button
          key={t.path}
          className="tab"
          aria-current={current === t.key ? 'page' : undefined}
          onClick={() => navigate(t.path, { replace: true })}
        >
          <span className="tab-icon">
            <Icon name={t.icon} />
          </span>
          {t.label}
        </button>
      ))}
    </nav>
  );
}


function RestBar() {
  const rest = useRest();
  if (!rest) return null;
  const { finished } = rest;
  return (
    <div className={`floatbar restbar${finished ? ' finished' : ''}`} role="timer" aria-label="Descanso">
      <RestRing rest={rest} />
      <div className="grow">
        <div className="title">{finished ? 'Descanso terminado' : 'Descanso'}</div>
        <div className="small">{rest.label}</div>
      </div>
      {!finished && (
        <>
          <button className="btn sm" onClick={() => restTimer.add(-15)} aria-label="Quitar 15 segundos">
            −15
          </button>
          <button className="btn sm" onClick={() => restTimer.add(15)} aria-label="Añadir 15 segundos">
            +15
          </button>
        </>
      )}
      <button className="btn sm" onClick={() => restTimer.stop()}>
        {finished ? 'Cerrar' : 'Saltar'}
      </button>
    </div>
  );
}

function ActiveBar() {
  const active = useActiveWorkout();
  const now = useNow(1000, Boolean(active));
  if (!active) return null;
  return (
    <button className="floatbar activebar" onClick={() => navigate('/workout')}>
      <span className="live-dot" aria-hidden="true" />
      <span className="grow">
        <span className="title" style={{ display: 'block' }}>
          {active.name}
        </span>
        <span className="small">Entreno en curso · {clock((now - Date.parse(active.startedAt)) / 1000)}</span>
      </span>
      <span className="btn sm primary">Continuar</span>
    </button>
  );
}

/** Aviso de versión nueva; se aplica cuando el usuario quiera. */
function UpdateBar() {
  const ready = useSyncExternalStore(appUpdate.subscribe, appUpdate.ready);
  if (!ready) return null;
  return (
    <div className="floatbar" role="status">
      <span className="toast-icon">
        <Icon name="refresh" size={20} />
      </span>
      <div className="grow">
        <div className="title">Hay una versión nueva</div>
        <div className="small">Tus datos no cambian.</div>
      </div>
      <button className="btn sm primary" onClick={appUpdate.apply}>
        Actualizar
      </button>
    </div>
  );
}

/** Barras fijas de abajo: avisos, música (solo en el entreno), descanso, entreno en curso y pestañas. */
export function BottomBars({ section, tabs }: { section: string | undefined; tabs: boolean }) {
  // En el modo guiado el descanso ocupa el centro de la pantalla, no una barra.
  const { workoutView } = useSettings();
  const guided = section === 'workout' && workoutView === 'guided';
  return (
    <>
      <ToastHost />
      <div className={`bottom${tabs ? '' : ' no-tabs'}`}>
        <div className="bottom-inner">
          {tabs && <UpdateBar />}
          {section === 'workout' && <MusicBar />}
          {!guided && <RestBar />}
          {section !== 'workout' && <ActiveBar />}
          {tabs && <TabBar current={section} />}
        </div>
      </div>
    </>
  );
}
