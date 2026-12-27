import { takeSnapshot } from './db/snapshots';
import { useEffect, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { ActivityDetail } from './features/Activity';
import { Body } from './features/Body';
import { CoachScreen } from './features/CoachScreen';
import { Home } from './features/Home';
import { History, WorkoutDetail } from './features/History';
import { PlaceEditor, PlacesScreen } from './features/Places';
import { ProgramBuilder } from './features/ProgramBuilder';
import { ExerciseDetail, Progress } from './features/Progress';
import { RoutineEditor } from './features/RoutineEditor';
import { Settings } from './features/Settings';
import { Summary } from './features/Summary';
import { WeekPlanScreen } from './features/WeekPlan';
import { WorkoutScreen } from './features/WorkoutScreen';
import { appUpdate } from './lib/appUpdate';
import { useActiveWorkout, useSettings, useToday } from './lib/hooks';
import { restTimer } from './lib/restTimer';
import { useRoute } from './lib/router';
import { DialogHost } from './ui/dialogs';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { BottomBars } from './ui/layout';
import { useMusicBarHeight } from './ui/MusicBar';

export function App() {
  const [section, id] = useRoute();
  const rest = useSyncExternalStore(restTimer.subscribe, restTimer.get);
  const active = useActiveWorkout();
  const music = useMusicBarHeight();
  const { workoutView } = useSettings();
  const today = useToday();
  const update = useSyncExternalStore(appUpdate.subscribe, appUpdate.ready);

  // Copia automática del día, por si después hay que deshacer algo.
  useEffect(() => {
    void takeSnapshot().catch(() => {});
  }, [today]);

  let screen: ReactNode;
  let tabs = false;
  if (section === 'workout') screen = <WorkoutScreen />;
  else if (section === 'routine' && id) screen = <RoutineEditor key={id} id={id} />;
  else if (section === 'history' && id) screen = <WorkoutDetail key={id} id={id} />;
  else if (section === 'exercise' && id) screen = <ExerciseDetail key={id} id={id} />;
  else if (section === 'summary' && id) screen = <Summary key={id} id={id} />;
  else if (section === 'plan') screen = <WeekPlanScreen />;
  else if (section === 'coach') screen = <CoachScreen />;
  else if (section === 'program') screen = <ProgramBuilder />;
  else if (section === 'places') screen = id ? <PlaceEditor key={id} id={id} /> : <PlacesScreen />;
  else if (section === 'body') screen = <Body />;
  else if (section === 'activity' && id) screen = <ActivityDetail key={id} id={id} />;
  else {
    tabs = true;
    if (section === 'history') screen = <History />;
    else if (section === 'progress') screen = <Progress />;
    else if (section === 'settings') screen = <Settings />;
    else screen = <Home />;
  }

  // Espacio que hay que dejar libre al final de la página para las barras fijas.
  const bars = (rest && !(section === 'workout' && workoutView === 'guided') ? 1 : 0) + (active && section !== 'workout' ? 1 : 0) + (tabs && update ? 1 : 0);
  const bottomPad = (tabs ? 72 : 0) + bars * 84 + (section === 'workout' ? music : 0) + 34;

  return (
    <div className="app" style={{ '--bottom-pad': `${bottomPad}px` } as CSSProperties}>
      {/* Las pantallas principales se rehacen al cambiar de día: fecha, semana y rachas. */}
      <ErrorBoundary key={`${section ?? 'home'}/${id ?? ''}${tabs ? today : ''}`}>{screen}</ErrorBoundary>
      <BottomBars section={tabs ? section : section ?? 'sub'} tabs={tabs} />
      <DialogHost />
    </div>
  );
}
