import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { importBackup, validateBackup } from '../db/backup';
import { db, setSetting } from '../db/db';
import type { Snapshot } from '../db/schema';
import { listSnapshots, restoreSnapshot, safetyReason, takeSafetyCopy } from '../db/snapshots';
import { clearAllDrafts } from '../lib/drafts';
import { clock, fmtDate, fmtTime, relDay } from '../lib/format';
import { coachSettings, useSettings } from '../lib/hooks';
import { navigate } from '../lib/router';
import { restTimer } from '../lib/restTimer';
import { spotify } from '../lib/spotify';
import { actionSheet, confirmDialog, promptDialog } from '../ui/dialogs';
import { Icon } from '../ui/Icon';
import { Page } from '../ui/layout';
import { exportCsv, exportToFile } from './actions';
import { usePlaces } from './placeActions';
import { patchCoach } from './coachActions';
import { SpotifySettings } from './SpotifySettings';

declare const __BUILD_DATE__: string;

type Notice = { ok: boolean; text: string };

export function Settings() {
  const { place } = usePlaces();
  const settings = useSettings();
  const coach = coachSettings(settings);
  const counts = useLiveQuery(
    async () => ({
      workouts: await db.workouts.where('status').equals('done').count(),
      routines: await db.routines.count(),
      exercises: await db.exercises.count(),
      activities: await db.activities.count(),
    }),
    [],
  );
  const snapshots = useLiveQuery(() => listSnapshots(), []);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void navigator.storage?.persisted?.().then(setPersisted);
  }, []);

  const doExport = async () => {
    try {
      if (await exportToFile()) setNotice({ ok: true, text: 'Copia exportada. Guárdala fuera del móvil (iCloud, correo…).' });
    } catch (e) {
      setNotice({ ok: false, text: `No se pudo exportar: ${e instanceof Error ? e.message : String(e)}` });
    }
  };

  const doImport = async (file: File) => {
    setNotice(null);
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        throw new Error('El archivo no es un JSON válido.');
      }
      const backup = validateBackup(parsed);
      const summary = `${backup.workouts.length} entrenos, ${backup.routines.length} rutinas y ${backup.exercises.length} ejercicios`;
      const hasData = (counts?.workouts ?? 0) + (counts?.routines ?? 0) > 0;
      let mode: 'merge' | 'replace' = 'merge';
      if (hasData) {
        const choice = await actionSheet({
          title: `El archivo tiene ${summary}`,
          actions: [
            { id: 'merge', label: 'Combinar con lo que ya hay' },
            { id: 'replace', label: 'Borrar lo que hay y dejar solo la copia', danger: true },
          ],
        });
        if (!choice) return;
        mode = choice;
        if (
          mode === 'replace' &&
          !(await confirmDialog({
            title: '¿Reemplazar todos los datos?',
            message: 'Se borrará todo lo que hay ahora en la app. Antes se guarda una copia automática en este móvil.',
            confirmLabel: 'Reemplazar',
            danger: true,
          }))
        ) {
          return;
        }
      }
      await takeSafetyCopy('importar');
      await importBackup(db, backup, mode);
      if (mode === 'replace') {
        restTimer.stop();
        clearAllDrafts();
      }
      // Lo importado ya existe en un archivo: cuenta como copia reciente.
      await setSetting('lastBackupAt', new Date().toISOString());
      setNotice({ ok: true, text: `Importado: ${summary}.` });
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  const doCsv = async () => {
    try {
      if (await exportCsv()) setNotice({ ok: true, text: 'Tabla exportada. Se abre con Excel, Numbers o Google Sheets.' });
    } catch (e) {
      setNotice({ ok: false, text: `No se pudo exportar: ${e instanceof Error ? e.message : String(e)}` });
    }
  };

  const restore = async (s: Omit<Snapshot, 'data'>) => {
    if ((await db.workouts.where('status').equals('active').count()) > 0) {
      setNotice({ ok: false, text: 'Termina o descarta el entreno en curso antes de recuperar una copia.' });
      return;
    }
    const ok = await confirmDialog({
      title: `¿Volver a como estaba el ${fmtDate(s.createdAt)} a las ${fmtTime(s.createdAt)}?`,
      message: `Esa copia tiene ${s.workouts} entrenos y ${s.routines} rutinas. Lo que hay ahora se guarda en otra copia, por si quieres volver.`,
      confirmLabel: 'Recuperar',
      danger: true,
    });
    if (!ok) return;
    try {
      await restoreSnapshot(s.id);
      clearAllDrafts();
      setNotice({ ok: true, text: 'Datos recuperados.' });
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  const restMenu = async () => {
    const choice = await actionSheet({
      title: 'Descanso por defecto al añadir un ejercicio',
      grid: true,
      actions: [0, 30, 45, 60, 90, 120, 150, 180].map((s) => ({
        id: String(s),
        label: s === 0 ? 'No' : clock(s),
        selected: settings.defaultRest === s,
      })),
    });
    if (choice !== undefined) await setSetting('defaultRest', Number(choice));
  };

  const wipe = async () => {
    const first = await confirmDialog({
      title: '¿Borrar todos los datos?',
      message: 'Se eliminarán entrenos, rutinas y ejercicios de este dispositivo. Exporta una copia antes si quieres conservarlos.',
      confirmLabel: 'Borrar todo',
      danger: true,
    });
    if (!first) return;
    const second = await confirmDialog({ title: 'Última confirmación', message: 'No se puede deshacer.', confirmLabel: 'Sí, borrar todo', danger: true });
    if (!second) return;
    const tables = [db.exercises, db.routines, db.workouts, db.settings, db.measurements, db.activities, db.tracks, db.gear, db.snapshots];
    await db.transaction('rw', tables, () =>
      Promise.all([
        db.exercises.clear(),
        db.routines.clear(),
        db.workouts.clear(),
        db.settings.clear(),
        db.measurements.clear(),
        db.activities.clear(),
        db.tracks.clear(),
        db.gear.clear(),
        db.snapshots.clear(),
      ]),
    );
    restTimer.stop();
    spotify.forget();
    clearAllDrafts();
    setNotice({ ok: true, text: 'Datos borrados.' });
  };

  return (
    <Page title="Ajustes">
      {notice && (
        <div className={`card ${notice.ok ? 'card-accent' : 'card-warn'}`} role="status">
          {notice.text}
        </div>
      )}

      <h2 className="section-title">Copia de seguridad</h2>
      <div className="card stack">
        <p className="small muted">
          Tus datos solo están en este dispositivo. Si borras la app de la pantalla de inicio o pierdes el móvil, se pierden.
          Exporta una copia de vez en cuando.
        </p>
        <p className="small">
          Última copia:{' '}
          <b>{settings.lastBackupAt ? `${fmtDate(settings.lastBackupAt)} (${relDay(settings.lastBackupAt)})` : 'nunca'}</b>
        </p>
        <button className="btn primary block" onClick={doExport}>
          <Icon name="download" size={18} /> Exportar copia
        </button>
        <button className="btn block" onClick={() => fileInput.current?.click()}>
          <Icon name="upload" size={18} /> Importar copia
        </button>
        <button className="btn block" onClick={doCsv}>
          <Icon name="list" size={18} /> Exportar tabla (CSV)
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          hidden
          aria-label="Archivo de copia"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void doImport(file);
          }}
        />
      </div>

      {snapshots && snapshots.length > 0 && (
        <>
          <h2 className="section-title">Copias automáticas</h2>
          <div className="card group">
            <p className="small muted">
              Una por día con cambios, y otra antes de cada importación o recuperación, en este mismo móvil. Sirven para deshacer un error, no si pierdes el móvil.
            </p>
            {snapshots.map((s) => (
              <div className="switch-row" key={s.id}>
                <span className="grow">
                  {{ importar: 'Antes de importar', restaurar: 'Antes de recuperar', '': fmtDate(s.createdAt) }[safetyReason(s.id) ?? '']}
                  <span className="small muted" style={{ display: 'block' }}>
                    {relDay(s.createdAt)}, {fmtTime(s.createdAt)} · {s.workouts} entrenos · {s.routines} rutinas
                  </span>
                </span>
                <button className="btn sm" onClick={() => restore(s)}>
                  Recuperar
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 className="section-title">Entreno</h2>
      <div className="card group">
        <label className="switch-row">
          <span className="grow">
            Mantener la pantalla encendida
            <span className="small muted" style={{ display: 'block' }}>
              Durante el entreno, para que el descanso siga a la vista.
            </span>
          </span>
          <input
            className="switch"
            type="checkbox"
            checked={settings.keepAwake}
            onChange={(e) => setSetting('keepAwake', e.target.checked)}
          />
        </label>
        <label className="switch-row">
          <span className="grow">
            Progresión automática
            <span className="small muted" style={{ display: 'block' }}>
              Sugiere el objetivo de cada serie: una repetición más o más peso al llegar al tope del rango.
            </span>
          </span>
          <input
            className="switch"
            type="checkbox"
            checked={settings.autoProgression}
            onChange={(e) => setSetting('autoProgression', e.target.checked)}
          />
        </label>
        <label className="switch-row">
          <span className="grow">
            Sonido al terminar el descanso
            <span className="small muted" style={{ display: 'block' }}>
              Solo suena con la app abierta y en pantalla.
            </span>
          </span>
          <input className="switch" type="checkbox" checked={settings.sound} onChange={(e) => setSetting('sound', e.target.checked)} />
        </label>
        <div className="switch-row">
          <span className="grow">Descanso por defecto</span>
          <button className="chip" onClick={restMenu}>
            <Icon name="timer" size={16} />
            {settings.defaultRest > 0 ? clock(settings.defaultRest) : 'Sin descanso'}
          </button>
        </div>
      </div>

      <h2 className="section-title">Mis sitios</h2>
      <div className="card group">
        <div className="switch-row">
          <span className="grow">
            {place ? `Ahora: ${place.name}` : 'Gimnasio completo'}
            <span className="small muted" style={{ display: 'block' }}>
              El equipo que tienes en cada sitio donde entrenas.
            </span>
          </span>
          <button className="chip" onClick={() => navigate('/places')}>
            <Icon name="pin" size={16} /> Abrir sitios
          </button>
        </div>
      </div>

      <h2 className="section-title">Entrenador</h2>
      <div className="card group">
        <label className="switch-row">
          <span className="grow">
            Mostrar a {coach.name}
            <span className="small muted" style={{ display: 'block' }}>
              Consejos en Inicio, al entrenar y al terminar.
            </span>
          </span>
          <input className="switch" type="checkbox" checked={!coach.hidden} onChange={(e) => patchCoach({ hidden: !e.target.checked })} />
        </label>
        {!coach.hidden && (
          <>
            <label className="switch-row">
              <span className="grow">Comentarios durante el entreno</span>
              <input className="switch" type="checkbox" checked={!coach.muted} onChange={(e) => patchCoach({ muted: !e.target.checked })} />
            </label>
            <div className="switch-row">
              <span className="grow">Nombre</span>
              <button
                className="chip"
                onClick={async () => {
                  const name = await promptDialog({ title: 'Nombre del entrenador', initial: coach.name });
                  if (name) await patchCoach({ name: name.slice(0, 20) });
                }}
              >
                <Icon name="edit" size={16} />
                {coach.name}
              </button>
            </div>
            <div className="switch-row">
              <span className="grow">Consejos y objetivo</span>
              <button className="chip" onClick={() => navigate('/coach')}>
                Abrir
              </button>
            </div>
          </>
        )}
      </div>

      <h2 className="section-title">Spotify</h2>
      <SpotifySettings />

      <h2 className="section-title">Datos en este dispositivo</h2>
      <div className="card stack">
        <p>
          {counts
            ? `${counts.workouts} entrenos · ${counts.activities} actividades de cardio · ${counts.routines} rutinas · ${counts.exercises} ejercicios`
            : '…'}
        </p>
        {persisted !== null && (
          <p className="small muted">
            {persisted
              ? 'El navegador ha marcado estos datos como persistentes: no los borrará por falta de espacio.'
              : 'El navegador no garantiza conservar estos datos si falta espacio. Instalar la app en la pantalla de inicio y exportar copias reduce el riesgo.'}
          </p>
        )}
        <button className="btn danger block" onClick={wipe}>
          <Icon name="trash" size={18} /> Borrar todos los datos
        </button>
      </div>

      <p className="small muted" style={{ textAlign: 'center' }}>
        Fitness · compilada el {__BUILD_DATE__}
      </p>
    </Page>
  );
}
