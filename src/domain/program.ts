import { fits, type Equipment } from '../data/equipment';
import { folderOf, isAssisted, MAIN_GROUPS, movementOf, PATTERN_GROUPS, type Gear, type Group, type Movement, type Pattern } from '../data/movements';
import type { Exercise, PlannedSet, Progression, Routine, RoutineExercise, SetValues, Workout } from '../db/schema';
import { CATALOG_BY_ID, catalogNotInLibrary, exerciseFromCatalog } from '../lib/catalog';
import { epley, exerciseSessions } from './stats';

/**
 * Creador de programas. Reparte la semana para que cada grupo grande se trabaje al menos dos
 * días (OMS y ACSM 2026) y rellena cada día por patrones de movimiento.
 *
 * Del ACSM 2026 salen también las ~10 series semanales por músculo para ganar músculo y las
 * 2-3 series pesadas (≥80 % del máximo) para fuerza. El resto de números (repeticiones,
 * descansos, orden y tiempos) son criterio de la app: orientativos y editables.
 */
export type Goal = 'health' | 'muscle' | 'strength' | 'fat';
export const GOALS: Record<Goal, { label: string; detail: string }> = {
  health: { label: 'Salud y constancia', detail: 'Sesiones equilibradas y fáciles de mantener.' },
  muscle: { label: 'Ganar músculo', detail: 'Más series por músculo cada semana.' },
  strength: { label: 'Ganar fuerza', detail: 'Más peso y menos repeticiones en los básicos.' },
  fat: { label: 'Perder grasa', detail: 'Mantener músculo, descansos cortos y algo de cardio.' },
};
export const DAY_OPTIONS = [2, 3, 4, 5, 6] as const;
export const MINUTE_OPTIONS = [30, 45, 60, 75, 90] as const;

/** Movimientos que se pueden evitar y con qué se sustituyen. */
export const AVOIDABLE: Partial<Record<Pattern, { label: string; instead: Pattern }>> = {
  squat: { label: 'Sentadillas y prensa', instead: 'legExt' },
  hinge: { label: 'Peso muerto y similares', instead: 'legCurl' },
  pushV: { label: 'Press por encima de la cabeza', instead: 'lateral' },
  pushH: { label: 'Press de pecho', instead: 'fly' },
  pullV: { label: 'Jalones y dominadas', instead: 'pullH' },
};

export interface ProgramInput {
  goal: Goal;
  days: number;
  minutes: number;
  /** Grupos a los que dar más series (como mucho dos). */
  focus: Group[];
  avoid: Pattern[];
  gear: 'machine' | 'free' | 'both';
  /** Lo que hay en el sitio elegido: nada de lo propuesto puede necesitar otra cosa. */
  equipment?: Equipment[];
  /** Acabar cada sesión con cardio. Por defecto, solo para perder grasa. */
  cardio?: boolean;
}

/** Con menos tiempo, el cardio se comería la sesión. */
export const CARDIO_MIN_MINUTES = 45;
export const wantsCardio = (i: Pick<ProgramInput, 'goal' | 'cardio' | 'minutes'>): boolean =>
  i.minutes >= CARDIO_MIN_MINUTES && (i.cardio ?? i.goal === 'fat');

/** Si con el equipo del sitio no hay nada para un movimiento, qué otro trabaja lo mismo. */
const SIMILAR: Partial<Record<Pattern, Pattern[]>> = {
  pushH: ['fly'],
  fly: ['pushH'],
  pushV: ['lateral', 'front', 'rear'],
  lateral: ['front', 'pushV', 'rear'],
  rear: ['lateral', 'front'],
  pullV: ['pullover', 'pullH'],
  pullH: ['pullV', 'pullover'],
  squat: ['legExt'],
  legExt: ['squat'],
  hinge: ['glute', 'legCurl'],
  legCurl: ['hinge', 'glute'],
  glute: ['hinge', 'legCurl'],
};

export interface ProgramItem {
  pattern: Pattern;
  /** Puesto que se le dio en el día: los dos primeros son los que se hacen más pesados. */
  slot: number;
  exercise: Exercise;
  /** Todavía no está en la biblioteca: se añade al guardar. */
  isNew: boolean;
  sets: number;
  repMin: number;
  repMax: number;
  restSeconds: number;
  /** En ejercicios por tiempo (plancha, cardio), segundos por serie. */
  durationSec?: number;
}

export interface ProgramDay {
  name: string;
  items: ProgramItem[];
}

/* ---------- Reparto de la semana ---------- */

/** Patrones de cada día, de más a menos importante: si falta tiempo se recorta por el final. */
const DAYS: Record<string, { name: string; slots: Pattern[] }> = {
  fullA: { name: 'Cuerpo completo A', slots: ['squat', 'pushH', 'pullV', 'legCurl', 'core', 'lateral', 'biceps', 'calf'] },
  fullB: { name: 'Cuerpo completo B', slots: ['hinge', 'pushH', 'pullH', 'legExt', 'core', 'pushV', 'triceps', 'calf'] },
  fullC: { name: 'Cuerpo completo C', slots: ['squat', 'pullH', 'pushV', 'glute', 'fly', 'core', 'biceps', 'abductor'] },
  upperA: { name: 'Torso A', slots: ['pushH', 'pullH', 'pushV', 'pullV', 'lateral', 'triceps', 'biceps', 'rear'] },
  upperB: { name: 'Torso B', slots: ['pullV', 'pushH', 'pullH', 'lateral', 'fly', 'biceps', 'triceps', 'rear'] },
  lowerA: { name: 'Pierna A', slots: ['squat', 'hinge', 'core', 'legExt', 'legCurl', 'calf', 'glute', 'adductor'] },
  lowerB: { name: 'Pierna B', slots: ['squat', 'glute', 'core', 'legCurl', 'legExt', 'calf', 'abductor', 'lowBack'] },
  pushA: { name: 'Empuje A', slots: ['pushH', 'pushV', 'fly', 'triceps', 'lateral', 'triceps'] },
  pushB: { name: 'Empuje B', slots: ['pushV', 'pushH', 'lateral', 'triceps', 'fly', 'triceps'] },
  pullA: { name: 'Tirón A', slots: ['pullV', 'pullH', 'rear', 'biceps', 'pullV', 'biceps', 'shrug'] },
  pullB: { name: 'Tirón B', slots: ['pullH', 'pullV', 'biceps', 'rear', 'pullH', 'biceps', 'lowBack'] },
};

const SPLITS: Record<number, string[]> = {
  2: ['fullA', 'fullB'],
  3: ['fullA', 'fullB', 'fullC'],
  4: ['upperA', 'lowerA', 'upperB', 'lowerB'],
  5: ['upperA', 'lowerA', 'pushA', 'pullA', 'lowerB'],
  6: ['pushA', 'pullA', 'lowerA', 'pushB', 'pullB', 'lowerB'],
};

/** Días de la semana (lunes = 0) que se proponen para repartir las sesiones con descanso. */
export const WEEKDAYS: Record<number, number[]> = {
  2: [0, 3],
  3: [0, 2, 4],
  4: [0, 1, 3, 4],
  5: [0, 1, 2, 4, 5],
  6: [0, 1, 2, 3, 4, 5],
};

export const splitName = (days: number): string =>
  days <= 3 ? 'Cuerpo completo' : days === 4 ? 'Torso y pierna' : days === 5 ? 'Torso, pierna, empuje y tirón' : 'Empuje, tirón y pierna';

/* ---------- Series, repeticiones y descanso ---------- */

const COMPOUND = new Set<Pattern>(['squat', 'hinge', 'pushH', 'pushV', 'pullH', 'pullV']);

interface Dose {
  sets: number;
  repMin: number;
  repMax: number;
  restSeconds: number;
}

function doseFor(goal: Goal, pattern: Pattern, index: number, minutes: number): Dose {
  const compound = COMPOUND.has(pattern);
  const short = minutes <= 30;
  switch (goal) {
    case 'strength':
      // Pesado de verdad solo en los dos primeros básicos del día.
      if (compound && index < 2) return { sets: 3, repMin: 4, repMax: 6, restSeconds: short ? 120 : 180 };
      return { sets: 2, repMin: 8, repMax: 12, restSeconds: 90 };
    case 'muscle':
      if (compound) return { sets: short ? 3 : 4, repMin: 6, repMax: 10, restSeconds: short ? 90 : 120 };
      return { sets: short ? 2 : 3, repMin: 10, repMax: 15, restSeconds: short ? 60 : 75 };
    case 'fat':
      if (compound) return { sets: short ? 2 : 3, repMin: 8, repMax: 12, restSeconds: 75 };
      return { sets: 2, repMin: 12, repMax: 15, restSeconds: 45 };
    default:
      if (compound) return { sets: short ? 2 : 3, repMin: 8, repMax: 12, restSeconds: 90 };
      return { sets: 2, repMin: 10, repMax: 15, restSeconds: 60 };
  }
}

const CARDIO_SEC = 600;
/** Diez minutos seguidos en máquina; en el saco, tres asaltos de tres minutos. */
const cardioDose = (e: Exercise): Pick<ProgramItem, 'sets' | 'restSeconds' | 'durationSec'> =>
  e.catalogId === 'saco-boxeo' ? { sets: 3, durationSec: 180, restSeconds: 60 } : { sets: 1, durationSec: CARDIO_SEC, restSeconds: 0 };
const SET_SEC = 40;
/** Cambiar de máquina y ajustarla. */
const SETUP_SEC = 60;
const WARMUP_SEC = 300;

const itemSec = (i: Pick<ProgramItem, 'sets' | 'restSeconds' | 'durationSec'>): number =>
  i.sets * ((i.durationSec ?? SET_SEC) + i.restSeconds) + SETUP_SEC;

/** Duración aproximada, con cinco minutos de calentamiento. */
export const estimateMinutes = (items: ProgramItem[]): number =>
  Math.round((WARMUP_SEC + items.reduce((sum, i) => sum + itemSec(i), 0)) / 60);

/* ---------- Elección de ejercicios ---------- */

export interface Candidate {
  exercise: Exercise;
  isNew: boolean;
  movement: Movement;
  /** Sesiones en las que ya se ha hecho. */
  sessions: number;
}

/**
 * Todo lo que se puede proponer: la biblioteca y, además, lo que solo está en el catálogo.
 * Con `equipment`, únicamente lo que se puede hacer con eso.
 */
export function candidates(library: Exercise[], history: Workout[], equipment?: Equipment[]): Candidate[] {
  const here = equipment && new Set(equipment);
  const sessions = new Map<string, number>();
  for (const w of history) {
    if (w.status !== 'done') continue;
    for (const id of new Set(w.exercises.map((e) => e.exerciseId))) sessions.set(id, (sessions.get(id) ?? 0) + 1);
  }
  const list = [
    ...library.map((exercise) => ({ exercise, isNew: false })),
    // El id es provisional: el definitivo se pone al guardar.
    ...catalogNotInLibrary(library).map((c) => ({ exercise: exerciseFromCatalog(c, `catalog:${c.id}`), isNew: true })),
  ];
  return list.flatMap((c) => {
    if (here && !fits(c.exercise, here)) return [];
    const movement = movementOf(c.exercise);
    return movement ? [{ ...c, movement, sessions: sessions.get(c.exercise.id) ?? 0 }] : [];
  });
}

const gearFits = (gear: Gear, wanted: ProgramInput['gear']): boolean => wanted === 'both' || gear === 'body' || gear === wanted;

/** Ejercicios de un patrón, del más al menos recomendable. Los difíciles solo salen si ya se hacen. */
export function rank(list: Candidate[], pattern: Pattern, gear: ProgramInput['gear'], usedElsewhere: ReadonlySet<string> = new Set()): Candidate[] {
  const matching = list.filter((c) => c.movement.pattern === pattern && (!c.movement.hard || c.sessions > 0));
  const fitting = matching.filter((c) => gearFits(c.movement.gear, gear));
  const score = (c: Candidate): number =>
    (c.sessions > 0 ? 40 + Math.min(c.sessions, 20) : 0) +
    (c.isNew ? 0 : 10) +
    (c.exercise.catalogId && CATALOG_BY_ID.get(c.exercise.catalogId)?.basic ? 5 : 0) +
    // Repetir el mismo ejercicio otro día vale, pero mejor variar si hay otro conocido.
    (usedElsewhere.has(c.exercise.id) ? -45 : 0) +
    (c.movement.gear === 'body' && c.movement.pattern !== 'core' ? -8 : 0);
  // Si con ese material no hay nada, mejor proponer otro material que dejar el hueco.
  return [...(fitting.length > 0 ? fitting : matching)].sort((a, b) => score(b) - score(a));
}

/** Ejercicios exigentes que todavía no se han hecho nunca. */
const untried = (list: Candidate[], pattern: Pattern): Candidate[] =>
  list.filter((c) => c.movement.pattern === pattern && isDemanding(c));
export const isDemanding = (c: Candidate): boolean => c.movement.hard === true && c.sessions === 0;

const similarTo = (pattern: Pattern, avoid: Pattern[]): Pattern[] => (SIMILAR[pattern] ?? []).filter((p) => !avoid.includes(p));

/** Otros ejercicios para el mismo hueco, sin los que ya están ese día. Los difíciles, al final. */
export function alternatives(
  list: Candidate[],
  day: ProgramDay,
  index: number,
  { gear, avoid }: Pick<ProgramInput, 'gear' | 'avoid'>,
): Candidate[] {
  const inDay = new Set(day.items.map((i) => i.exercise.id));
  const { pattern } = day.items[index];
  const preferred = rank(list, pattern, gear);
  const rest = rank(list, pattern, 'both').filter((c) => !preferred.includes(c));
  const hard = untried(list, pattern);
  const same = [...preferred, ...rest, ...hard].filter((c) => !inDay.has(c.exercise.id));
  // Con poco equipo puede no haber otro igual: se ofrece lo que trabaja el mismo músculo.
  if (same.length > 0) return same;
  return similarTo(pattern, avoid).flatMap((p) => rank(list, p, 'both')).filter((c) => !inDay.has(c.exercise.id));
}

/** Solo con el peso del cuerpo y al alcance de casi todos: flexiones sí, dominadas no. */
const isUnloaded = (c: Candidate): boolean => c.exercise.type === 'reps' && !c.movement.hard;

/** El mismo hueco con otro ejercicio: se ajusta si pasa de repeticiones a tiempo o al revés. */
export function withExercise(item: ProgramItem, c: Candidate): ProgramItem {
  const { durationSec: _d, ...rest } = item;
  const { pattern } = c.movement;
  // Sin peso, cuatro o seis repeticiones no son nada; en dominadas y fondos, sí.
  if (isUnloaded(c) && rest.repMin < 8) Object.assign(rest, { repMin: 8, repMax: 12, restSeconds: Math.min(rest.restSeconds, 90) });
  const timed = c.exercise.type === 'duration' || c.exercise.type === 'distance_duration';
  const time = pattern === 'cardio' ? cardioDose(c.exercise) : timed ? { durationSec: 30 } : {};
  return { ...rest, pattern, exercise: c.exercise, isNew: c.isNew, ...time };
}

/**
 * Cambia un ejercicio: repeticiones y descanso son los del nuevo en ese hueco, o los que ya
 * lleve si sale otro día. Las series se quedan, para no pasarse del tiempo.
 */
export function swapItem(program: ProgramDay[], d: number, k: number, c: Candidate, input: Pick<ProgramInput, 'goal' | 'minutes'>): ProgramDay[] {
  const twin = program.flatMap((day) => day.items).find((i) => i.exercise.id === c.exercise.id);
  const base = program[d].items[k];
  const { repMin, repMax, restSeconds } = twin ?? doseFor(input.goal, c.movement.pattern, base.slot, input.minutes);
  const next = withExercise({ ...base, repMin, repMax, restSeconds }, c);
  return program.map((day, i) => (i === d ? { ...day, items: day.items.map((x, j) => (j === k ? next : x)) } : day));
}

/** Movimientos para los que no hay nada con el material pedido y se ha puesto otra cosa. */
export const otherGear = (program: ProgramDay[], gear: ProgramInput['gear']): boolean =>
  program.some((d) => d.items.some((i) => i.pattern !== 'cardio' && !gearFits(movementOf(i.exercise)?.gear ?? 'body', gear)));

export function buildProgram(input: ProgramInput, library: Exercise[], history: Workout[]): ProgramDay[] {
  const list = candidates(library, history, input.equipment);
  // En un sitio concreto el material ya lo pone la lista de equipo.
  const gear = input.equipment ? 'both' : input.gear;
  const keys = SPLITS[Math.min(6, Math.max(2, input.days))];
  const used = new Set<string>();
  const avoided = (p: Pattern): Pattern | undefined => {
    if (!input.avoid.includes(p)) return p;
    const instead = AVOIDABLE[p]?.instead;
    return instead && !input.avoid.includes(instead) ? instead : undefined;
  };
  const focused = (p: Pattern): boolean => input.focus.some((g) => PATTERN_GROUPS[p][0] === g);

  // 1. La semana entera, sin mirar el tiempo.
  // Un ejercicio repetido lleva siempre las mismas repeticiones: su historial es uno solo.
  // Manda el día en que sale antes: si no, lo pesado de uno sería accesorio por culpa de otro.
  const first = new Map<string, number>();
  const chosen = keys.map((key) => {
    const { name, slots: patterns } = DAYS[key];
    const picked: Candidate[] = [];
    for (const wanted of patterns) {
      const pattern = avoided(wanted);
      if (!pattern) continue;
      // Misma foto = casi el mismo ejercicio: no se ponen dos el mismo día.
      const taken = new Set(picked.map((c) => folderOf(c.exercise)));
      const free = (c: Candidate): boolean => !taken.has(folderOf(c.exercise));
      let choice = rank(list, pattern, gear, used).find(free);
      if (!choice && input.equipment) {
        // Primero, el mismo movimiento aunque sea exigente; después, otro que trabaje lo mismo.
        choice = untried(list, pattern).find(free) ?? similarTo(pattern, input.avoid).flatMap((p) => rank(list, p, gear, used)).find(free);
      }
      if (!choice) continue;
      picked.push(choice);
    }
    // Lo que se hace sin peso no gasta uno de los puestos pesados.
    const slots = picked.map((_, k) => picked.slice(0, k).filter((c) => !isUnloaded(c)).length);
    picked.forEach(({ exercise: { id } }, k) => {
      used.add(id);
      first.set(id, Math.min(slots[k], first.get(id) ?? slots[k]));
    });
    return { name, picked, slots };
  });
  const days: ProgramDay[] = chosen.map(({ name, picked, slots }) => ({
    name,
    items: picked.map((c, k) => {
      const { pattern } = c.movement;
      const dose = doseFor(input.goal, pattern, first.get(c.exercise.id)!, input.minutes);
      return withExercise({ pattern, slot: slots[k], exercise: c.exercise, isNew: c.isNew, ...dose }, c);
    }),
  }));

  // 2. El cardio reserva su sitio antes de recortar.
  const machine = wantsCardio(input) ? rank(list, 'cardio', 'both')[0] : undefined;
  const cardio: ProgramItem | undefined = machine && {
    pattern: 'cardio', slot: CORE_SLOTS, exercise: machine.exercise, isNew: machine.isNew, repMin: 1, repMax: 1, ...cardioDose(machine.exercise),
  };
  const budget = input.minutes * 60 - WARMUP_SEC - (cardio ? itemSec(cardio) : 0);

  // 3. Se recorta cada día y, con lo que sobre, se refuerza lo priorizado.
  for (const day of days) {
    fit(days, day, budget, focused);
    boost(days, day, budget, focused);
  }
  if (cardio) for (const day of days) day.items.push(cardio);
  return days;
}

/** Los cuatro primeros huecos son la base del día: nunca se quitan. */
const CORE_SLOTS = 4;
const totalSec = (items: ProgramItem[]): number => items.reduce((sum, i) => sum + itemSec(i), 0);

/** ¿Se puede quitar sin que un grupo grande baje de dos días por semana? */
function droppable(days: ProgramDay[], day: ProgramDay, k: number): boolean {
  if (k < CORE_SLOTS) return false;
  const without = days.map((d) => (d === day ? { ...d, items: d.items.filter((_, i) => i !== k) } : d));
  const [now, then] = [weeklyDays(days), weeklyDays(without)];
  return MAIN_GROUPS.every((g) => (then.get(g) ?? 0) >= Math.min(2, now.get(g) ?? 0));
}

const lessSets = (day: ProgramDay, k: number): void => {
  day.items[k] = { ...day.items[k], sets: day.items[k].sets - 1 };
};

/** Recorta hasta que cabe: primero accesorios y luego series. Lo priorizado, lo último. */
function fit(days: ProgramDay[], day: ProgramDay, budgetSec: number, focused: (p: Pattern) => boolean): void {
  while (totalSec(day.items) > budgetSec) {
    const drop = day.items.findLastIndex((i, k) => !focused(i.pattern) && droppable(days, day, k));
    if (drop < 0) break;
    day.items.splice(drop, 1);
  }
  while (totalSec(day.items) > budgetSec) {
    const pool = day.items.filter((i) => i.sets > 2);
    if (pool.length === 0) break;
    const rest = pool.filter((i) => !focused(i.pattern));
    const from = rest.length > 0 ? rest : pool;
    const most = Math.max(...from.map((i) => i.sets));
    lessSets(day, day.items.findLastIndex((i) => from.includes(i) && i.sets === most));
  }
  while (totalSec(day.items) > budgetSec) {
    const drop = day.items.findLastIndex((_, k) => droppable(days, day, k));
    if (drop < 0) break;
    day.items.splice(drop, 1);
  }
  // Último recurso: descansos algo más cortos.
  if (totalSec(day.items) > budgetSec) day.items = day.items.map((i) => ({ ...i, restSeconds: Math.min(i.restSeconds, 75) }));
}

/** Una serie más en lo priorizado; si no cabe, a costa de lo que no lo es. */
function boost(days: ProgramDay[], day: ProgramDay, budgetSec: number, focused: (p: Pattern) => boolean): void {
  for (const target of day.items.filter((i) => focused(i.pattern))) {
    const before = [...day.items];
    const k = () => day.items.indexOf(target);
    const more = { ...target, sets: target.sets + 1 };
    const fits = () => totalSec(day.items) + itemSec(more) - itemSec(target) <= budgetSec;
    while (!fits()) {
      const trim = day.items.findLastIndex((i) => !focused(i.pattern) && i.sets > 2);
      if (trim >= 0) {
        lessSets(day, trim);
        continue;
      }
      const drop = day.items.findLastIndex((i, n) => !focused(i.pattern) && droppable(days, day, n));
      if (drop < 0) break;
      day.items.splice(drop, 1);
    }
    if (fits()) day.items[k()] = more;
    else day.items = before;
  }
}

/** Días en los que se trabaja cada grupo a lo largo de la semana. */
export function weeklyDays(program: ProgramDay[]): Map<Group, number> {
  const out = new Map<Group, number>();
  for (const day of program) {
    for (const g of new Set(day.items.flatMap((i) => PATTERN_GROUPS[i.pattern]))) out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/* ---------- Guardar ---------- */

const PLATE_STEP = 2.5;

/**
 * Con qué empezar un ejercicio que ya se ha hecho con otras repeticiones: el peso que, según la
 * fórmula de Epley, daría para el mínimo del nuevo rango dejando un par de repeticiones de margen.
 */
export function startingPoint(history: Workout[], exercise: Exercise, repMin: number, repMax: number): SetValues | undefined {
  if (exercise.type !== 'weight_reps' || isAssisted(exercise)) return undefined;
  const last = exerciseSessions(history, exercise.id).at(-1);
  if (!last || last.bestWeight <= 0) return undefined;
  // Si ya se trabajaba en ese rango, manda la progresión normal.
  if (last.sets.every((s) => (s.reps ?? 0) >= repMin && (s.reps ?? 0) <= repMax)) return undefined;
  const max = Math.max(...last.sets.map((s) => epley(s.weightKg, s.reps)));
  const target = max / (1 + (repMin + 2) / 30);
  const weightKg = Math.floor(target / PLATE_STEP) * PLATE_STEP;
  return weightKg > 0 ? { weightKg, reps: repMin } : undefined;
}

export interface SavedProgram {
  /** Ejercicios del catálogo que hay que añadir a la biblioteca. */
  exercises: Exercise[];
  routines: Routine[];
}

/** Convierte el programa en rutinas nuevas. No toca nada de lo que ya hay. */
export function toRoutines(
  program: ProgramDay[],
  opts: { newId: () => string; order: number; history: Workout[]; takenNames?: string[]; place?: string; now?: Date },
): SavedProgram {
  const now = (opts.now ?? new Date()).toISOString();
  const created = new Map<string, Exercise>();
  const taken = new Set(opts.takenNames ?? []);
  const unique = (name: string): string => {
    let out = name;
    for (let n = 2; taken.has(out); n++) out = `${name} ${n}`;
    taken.add(out);
    return out;
  };
  const resolve = (item: ProgramItem): Exercise => {
    if (!item.isNew) return item.exercise;
    const found = created.get(item.exercise.id);
    if (found) return found;
    const exercise = { ...item.exercise, id: opts.newId() };
    created.set(item.exercise.id, exercise);
    return exercise;
  };
  const routines = program
    .filter((day) => day.items.length > 0)
    .map((day, i): Routine => ({
      id: opts.newId(),
      name: unique(opts.place ? `${day.name} · ${opts.place}` : day.name),
      order: opts.order + i,
      updatedAt: now,
      exercises: day.items.map((item): RoutineExercise => {
        const exercise = resolve(item);
        const timed = item.durationSec !== undefined;
        const start = startingPoint(opts.history, exercise, item.repMin, item.repMax);
        const set: PlannedSet = timed ? { type: 'normal', durationSec: item.durationSec } : { type: 'normal', reps: item.repMin };
        const out: RoutineExercise = {
          exerciseId: exercise.id,
          restSeconds: item.restSeconds,
          sets: Array.from({ length: item.sets }, () => ({ ...set })),
        };
        if (exercise.type === 'weight_reps' && !isAssisted(exercise)) {
          const progression: Progression = { repMin: item.repMin, repMax: item.repMax, increment: PLATE_STEP };
          if (start) progression.start = { at: now, reps: item.repMin, weightKg: start.weightKg };
          out.progression = progression;
        }
        return out;
      }),
    }));
  return { exercises: [...created.values()], routines };
}
