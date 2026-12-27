import type { Exercise, Workout } from '../db/schema';
import { CATALOG_BY_ID } from '../lib/catalog';
import exerciseImages from './exerciseImages.json';
import { folderOf } from './movements';

/** Equipo que puede haber en un sitio, por secciones. */
export const EQUIPMENT_GROUPS = [
  {
    title: 'Peso libre y básicos',
    items: {
      barbell: 'Barra y discos',
      rack: 'Soportes o rack',
      ezBar: 'Barra Z',
      dumbbell: 'Mancuernas',
      bench: 'Banco',
      inclineBench: 'Banco inclinable',
      pullupBar: 'Barra de dominadas',
      dipBars: 'Paralelas',
      romanBench: 'Banco romano (lumbar)',
      bag: 'Saco de boxeo',
    },
  },
  {
    title: 'Poleas',
    items: {
      latPulldown: 'Jalón al pecho (polea alta con asiento)',
      lowRow: 'Remo sentado (polea baja)',
      cable: 'Polea regulable o suelta',
      crossover: 'Cruce de poleas (dos a la vez)',
    },
  },
  {
    title: 'Máquinas de torso',
    items: {
      smith: 'Multipower',
      chestPress: 'Press de pecho',
      inclinePress: 'Press inclinado',
      declinePress: 'Press declinado',
      pecDeck: 'Pec deck (aperturas y pájaros)',
      shoulderPress: 'Press de hombros',
      lateralMachine: 'Elevación lateral en máquina',
      rowMachine: 'Remo en máquina',
      highRow: 'Remo alto',
      latMachine: 'Jalón de discos',
      tbarRow: 'Remo en T con apoyo',
      assistedPullup: 'Dominada asistida',
      curlMachine: 'Curl de bíceps',
      preacherMachine: 'Curl predicador',
      tricepsMachine: 'Extensión de tríceps',
      dipMachine: 'Fondos en máquina',
      shrugMachine: 'Encogimientos',
      crunchMachine: 'Abdominales en máquina',
      torsoRotation: 'Rotación de torso',
    },
  },
  {
    title: 'Máquinas de pierna',
    items: {
      legPress: 'Prensa',
      hackSquat: 'Sentadilla hack',
      legExtension: 'Extensión de pierna',
      seatedLegCurl: 'Curl femoral sentado',
      lyingLegCurl: 'Curl femoral tumbado',
      standingLegCurl: 'Curl femoral de pie',
      gluteMachine: 'Patada de glúteo',
      hipThrustMachine: 'Hip thrust',
      abductor: 'Abductores',
      adductor: 'Aductores',
      standingCalf: 'Gemelos de pie',
      seatedCalf: 'Gemelos sentado',
    },
  },
  {
    title: 'Cardio',
    items: { bike: 'Bicicleta', elliptical: 'Elíptica', treadmill: 'Cinta de correr', rower: 'Remo de cardio', stairs: 'Escaladora' },
  },
] as const satisfies readonly { title: string; items: Record<string, string> }[];

type KeysOf<T> = T extends unknown ? keyof T : never;
export type Equipment = KeysOf<(typeof EQUIPMENT_GROUPS)[number]['items']>;

export const EQUIPMENT = Object.assign({}, ...EQUIPMENT_GROUPS.map((g) => g.items)) as Record<Equipment, string>;
export const isEquipment = (x: unknown): x is Equipment => typeof x === 'string' && Object.hasOwn(EQUIPMENT, x);

/** Alternativas para hacer un ejercicio: vale con tener todo lo de una. [[]] es sin material. */
export type Needs = Equipment[][];

const PULLEY: Needs = [['cable'], ['crossover'], ['latPulldown']];
const LOW_PULLEY: Needs = [['cable'], ['crossover'], ['lowRow']];
const NOTHING: Needs = [[]];

const all = (needs: Needs, folders: string[]): [string, Needs][] => folders.map((f) => [f, needs]);

/**
 * Qué hace falta para cada ejercicio, por carpeta de fotos, igual que MOVEMENTS. La primera
 * alternativa es la habitual: es la que se da por usada al mirar el historial.
 *
 * El press de banca y la sentadilla con barra piden soportes: sin ellos no es seguro proponerlos.
 */
export const NEEDS: Record<string, Needs> = Object.fromEntries([
  ...all([['barbell', 'bench', 'rack']], ['Barbell_Bench_Press_-_Medium_Grip', 'Close-Grip_Barbell_Bench_Press']),
  ...all([['barbell', 'inclineBench', 'rack']], ['Barbell_Incline_Bench_Press_-_Medium_Grip']),
  ...all([['barbell', 'rack']], ['Barbell_Squat', 'Front_Barbell_Squat', 'Barbell_Lunge', 'Standing_Barbell_Calf_Raise', 'Standing_Military_Press']),
  ...all([['barbell', 'rack'], ['smith']], ['Inverted_Row']),
  ...all([['barbell', 'bench']], ['Barbell_Hip_Thrust']),
  ...all([['ezBar', 'bench'], ['barbell', 'bench']], ['Lying_Triceps_Press']),
  ...all([['ezBar']], ['EZ-Bar_Curl']),
  ...all([['barbell']], ['Barbell_Deadlift', 'Romanian_Deadlift', 'Bent_Over_Barbell_Row', 'Bent_Over_Two-Arm_Long_Bar_Row', 'Barbell_Rear_Delt_Row', 'Barbell_Curl', 'Barbell_Shrug', 'Front_Plate_Raise']),

  ...all([['dumbbell', 'bench']], ['Dumbbell_Bench_Press', 'Dumbbell_Flyes', 'One-Arm_Dumbbell_Row', 'Lying_Dumbbell_Tricep_Extension', 'Split_Squat_with_Dumbbells']),
  ...all([['dumbbell', 'inclineBench']], ['Incline_Dumbbell_Press', 'Incline_Dumbbell_Flyes', 'Seated_Dumbbell_Press']),
  ...all([['dumbbell']], ['Dumbbell_Shoulder_Press', 'Side_Lateral_Raise', 'Bent_Over_Two-Dumbbell_Row', 'Dumbbell_Bicep_Curl', 'Hammer_Curls', 'Standing_Dumbbell_Triceps_Extension', 'Dumbbell_One-Arm_Triceps_Extension', 'Goblet_Squat', 'Dumbbell_Lunges', 'Stiff-Legged_Dumbbell_Deadlift', 'Standing_Dumbbell_Calf_Raise', 'Dumbbell_Shrug']),

  ...all([['bench']], ['Bench_Dips', 'Push-Ups_With_Feet_Elevated', 'Incline_Push-Up', 'Flat_Bench_Lying_Leg_Raise']),
  ...all([['pullupBar']], ['Pullups', 'Weighted_Pull_Ups', 'Chin-Up', 'Hanging_Leg_Raise']),
  ...all([['dipBars']], ['Dips_-_Triceps_Version', 'Knee_Hip_Raise_On_Parallel_Bars']),
  ...all([['romanBench']], ['Hyperextensions_Back_Extensions']),
  ...all([['bag']], ['Heavy_Bag_Thrust']),
  ...all(NOTHING, ['Pushups', 'Push-Ups_-_Close_Triceps_Position', 'Bodyweight_Squat', 'Bodyweight_Walking_Lunge', 'Butt_Lift_Bridge', 'Single_Leg_Glute_Bridge', 'Plank', 'Crunches', 'Dead_Bug', 'Side_Bridge', 'Sit-Up', 'Reverse_Crunch', 'Russian_Twist', 'Superman', 'Trail_Running_Walking']),

  ...all([['latPulldown']], ['Wide-Grip_Lat_Pulldown', 'Close-Grip_Front_Lat_Pulldown', 'V-Bar_Pulldown']),
  ...all([['latPulldown'], ['cable'], ['crossover']], ['One_Arm_Lat_Pulldown', 'Straight-Arm_Pulldown']),
  ...all([['lowRow']], ['Seated_Cable_Rows']),
  ...all([['crossover']], ['Cable_Crossover', 'Low_Cable_Crossover', 'Cable_Rear_Delt_Fly', 'Standing_Cable_Chest_Press']),
  ...all(PULLEY, ['Triceps_Pushdown', 'Triceps_Pushdown_-_Rope_Attachment', 'Face_Pull', 'Cable_Crunch']),
  ...all(LOW_PULLEY, ['Standing_Biceps_Cable_Curl', 'Cable_Hammer_Curls_-_Rope_Attachment', 'Standing_Low-Pulley_Deltoid_Raise', 'One-Legged_Cable_Kickback', 'Pull_Through', 'Cable_Rope_Overhead_Triceps_Extension']),
  ...all([['cable'], ['crossover']], ['Pallof_Press']),

  ...all([['smith', 'bench']], ['Smith_Machine_Bench_Press']),
  ...all([['smith', 'inclineBench']], ['Smith_Machine_Incline_Bench_Press', 'Smith_Machine_Overhead_Shoulder_Press']),
  ...all([['smith']], ['Smith_Machine_Squat']),
  ...all([['chestPress']], ['Machine_Bench_Press', 'Leverage_Chest_Press']),
  ...all([['inclinePress']], ['Leverage_Incline_Chest_Press']),
  ...all([['declinePress']], ['Leverage_Decline_Chest_Press']),
  ...all([['pecDeck']], ['Butterfly', 'Reverse_Machine_Flyes']),
  ...all([['shoulderPress']], ['Machine_Shoulder_Military_Press', 'Leverage_Shoulder_Press']),
  ...all([['rowMachine']], ['Leverage_Iso_Row']),
  ...all([['highRow']], ['Leverage_High_Row']),
  ...all([['tbarRow']], ['Lying_T-Bar_Row']),
  ...all([['assistedPullup']], ['Band_Assisted_Pull-Up']),
  ...all([['curlMachine']], ['Machine_Bicep_Curl']),
  ...all([['preacherMachine']], ['Machine_Preacher_Curls']),
  ...all([['tricepsMachine']], ['Machine_Triceps_Extension']),
  ...all([['dipMachine']], ['Dip_Machine']),
  ...all([['shrugMachine']], ['Leverage_Shrug']),
  ...all([['crunchMachine']], ['Ab_Crunch_Machine']),
  ...all([['torsoRotation']], ['Torso_Rotation']),
  ...all([['legPress']], ['Leg_Press', 'Calf_Press_On_The_Leg_Press_Machine']),
  ...all([['hackSquat']], ['Hack_Squat']),
  ...all([['legExtension']], ['Leg_Extensions']),
  ...all([['seatedLegCurl']], ['Seated_Leg_Curl']),
  ...all([['lyingLegCurl']], ['Lying_Leg_Curls']),
  ...all([['standingLegCurl']], ['Standing_Leg_Curl']),
  ...all([['gluteMachine']], ['Glute_Kickback']),
  ...all([['abductor']], ['Thigh_Abductor']),
  ...all([['adductor']], ['Thigh_Adductor']),
  ...all([['standingCalf']], ['Standing_Calf_Raises']),
  ...all([['seatedCalf']], ['Seated_Calf_Raise']),
  ...all([['bike']], ['Bicycling_Stationary']),
  ...all([['elliptical']], ['Elliptical_Trainer']),
  ...all([['treadmill']], ['Running_Treadmill']),
  ...all([['rower']], ['Rowing_Stationary']),
  ...all([['stairs']], ['Stairmaster']),
]);

/** Ejercicios del catálogo que no llevan el material de su foto. */
const NEEDS_BY_CATALOG_ID: Record<string, Needs> = {
  'jalon-iso': [['latMachine']],
  'hip-thrust-maquina': [['hipThrustMachine']],
  'elevacion-lateral-maquina': [['lateralMachine']],
  // Misma foto que el de barra Z, pero hecho con la recta.
  'triceps-frances-barra': [['barbell', 'bench'], ['ezBar', 'bench']],
};

/**
 * Plantillas de Hevy con foto orientativa: la foto da el movimiento y el nombre, el material.
 * Si el nombre no lo aclara, no se sabe.
 */
function needsByName(name: string, folder: string): Needs | undefined {
  const has = (r: RegExp): boolean => r.test(name);
  if (has(/multipower|smith/i)) return [['smith']];
  if (has(/\((barra|barbell)\)/i)) return [['barbell']];
  if (has(/\((mancuernas?|dumbbell)\)/i)) return [['dumbbell']];
  if (has(/paralelas|parallel/i)) return [['dipBars']];
  if (has(/\((polea|cable)s?\)/i)) return folder === 'Leverage_Iso_Row' ? [['lowRow']] : folder === 'Triceps_Pushdown' ? PULLEY : LOW_PULLEY;
  if (has(/m[áa]quina|machine|palanca|leverage/i)) {
    if (folder === 'Leverage_Iso_Row') return has(/t[- ]?bar|\ben t\b/i) ? [['tbarRow']] : [['rowMachine']];
    if (folder === 'Standing_Dumbbell_Calf_Raise') return has(/sentad|seated/i) ? [['seatedCalf']] : [['standingCalf']];
    return MACHINE_BY_FOLDER[folder];
  }
  return undefined;
}
const MACHINE_BY_FOLDER: Record<string, Needs> = {
  Leg_Press: [['legPress']],
  Dip_Machine: [['dipMachine']],
  Triceps_Pushdown: [['tricepsMachine']],
  Side_Lateral_Raise: [['lateralMachine']],
  Single_Leg_Glute_Bridge: [['hipThrustMachine']],
};

type Known = Pick<Exercise, 'name' | 'hevyTemplateId' | 'catalogId'>;
const HEVY = exerciseImages as Record<string, { id: string; approx?: boolean }>;

/** Qué necesita un ejercicio, o undefined si no se sabe (creado a mano, o con foto de otro material). */
export function needsOf(e: Known): Needs | undefined {
  const photo = e.hevyTemplateId ? HEVY[e.hevyTemplateId] : undefined;
  if (photo?.approx) return needsByName(e.name, photo.id);
  if (e.catalogId && NEEDS_BY_CATALOG_ID[e.catalogId]) return NEEDS_BY_CATALOG_ID[e.catalogId];
  const folder = folderOf(e);
  return folder === undefined ? undefined : NEEDS[folder];
}

/** ¿Se puede hacer con este equipo? undefined si no se sabe qué necesita. */
export function fits(e: Known, equipment: ReadonlySet<Equipment>): boolean | undefined {
  // Un banco inclinable también se pone plano.
  const has = (x: Equipment): boolean => equipment.has(x) || (x === 'bench' && equipment.has('inclineBench'));
  return needsOf(e)?.some((option) => option.every(has));
}

/** Equipo que se ha ido usando y en cuántos entrenos, del más al menos usado. */
export function usedEquipment(history: Workout[], exercises: Map<string, Exercise>): Map<Equipment, number> {
  const count = new Map<Equipment, number>();
  for (const w of history) {
    if (w.status !== 'done') continue;
    const today = new Set<Equipment>();
    for (const we of w.exercises) {
      const e = exercises.get(we.exerciseId);
      if (e && we.sets.some((s) => s.done)) for (const x of needsOf(e)?.[0] ?? []) today.add(x);
    }
    for (const x of today) count.set(x, (count.get(x) ?? 0) + 1);
  }
  return new Map([...count].sort((a, b) => b[1] - a[1]));
}

/** Cuántos ejercicios de la app se pueden hacer con este equipo. */
export const catalogCount = (equipment: ReadonlySet<Equipment>): number =>
  [...CATALOG_BY_ID.values()].filter((c) => fits({ name: c.name, catalogId: c.id }, equipment)).length;
