import type { Exercise } from '../db/schema';
import { CATALOG_BY_ID } from '../lib/catalog';
import exerciseImages from './exerciseImages.json';

/** Patrón de movimiento: dos ejercicios con el mismo patrón se pueden cambiar entre sí. */
export type Pattern =
  | 'pushH' | 'pushV' | 'fly' | 'pullV' | 'pullH' | 'pullover' | 'lateral' | 'front' | 'rear' | 'biceps' | 'triceps'
  | 'squat' | 'legExt' | 'hinge' | 'legCurl' | 'glute' | 'calf' | 'abductor' | 'adductor'
  | 'core' | 'lowBack' | 'shrug' | 'cardio';

/** `machine` incluye poleas y multipower. */
export type Gear = 'machine' | 'free' | 'body';

export interface Movement {
  pattern: Pattern;
  gear: Gear;
  /** Exige técnica o fuerza previa: solo se propone a quien ya lo hace. */
  hard?: boolean;
}

/** Grupos musculares grandes: los que conviene trabajar todas las semanas. */
export type Group = 'Pecho' | 'Espalda' | 'Hombros' | 'Cuádriceps' | 'Isquios y glúteos' | 'Brazos' | 'Abdominales';
export const MAIN_GROUPS: Group[] = ['Pecho', 'Espalda', 'Hombros', 'Cuádriceps', 'Isquios y glúteos'];

/** Qué grupos trabaja cada patrón. El primero es el principal; el resto también cuenta como estímulo. */
export const PATTERN_GROUPS: Record<Pattern, Group[]> = {
  pushH: ['Pecho', 'Hombros', 'Brazos'],
  pushV: ['Hombros', 'Brazos'],
  fly: ['Pecho'],
  pullV: ['Espalda', 'Brazos'],
  pullH: ['Espalda', 'Brazos'],
  pullover: ['Espalda'],
  lateral: ['Hombros'],
  front: ['Hombros'],
  rear: ['Hombros'],
  biceps: ['Brazos'],
  triceps: ['Brazos'],
  squat: ['Cuádriceps', 'Isquios y glúteos'],
  legExt: ['Cuádriceps'],
  hinge: ['Isquios y glúteos'],
  legCurl: ['Isquios y glúteos'],
  glute: ['Isquios y glúteos'],
  calf: [],
  abductor: [],
  adductor: [],
  core: ['Abdominales'],
  lowBack: [],
  shrug: [],
  cardio: [],
};

const MUSCLE_GROUP: Record<string, Group> = {
  Pecho: 'Pecho',
  Dorsales: 'Espalda',
  'Espalda alta': 'Espalda',
  Hombros: 'Hombros',
  Bíceps: 'Brazos',
  Tríceps: 'Brazos',
  Cuádriceps: 'Cuádriceps',
  Isquios: 'Isquios y glúteos',
  Glúteos: 'Isquios y glúteos',
  Abdominales: 'Abdominales',
};

const all = (pattern: Pattern, gear: Gear, folders: string[], hard = false): [string, Movement][] =>
  folders.map((f) => [f, hard ? { pattern, gear, hard } : { pattern, gear }]);

/** Por carpeta de fotos (public/ex/), que es lo que comparten los ejercicios de Hevy y los del catálogo. */
export const MOVEMENTS: Record<string, Movement> = Object.fromEntries([
  ...all('pushH', 'machine', ['Machine_Bench_Press', 'Leverage_Chest_Press', 'Leverage_Incline_Chest_Press', 'Leverage_Decline_Chest_Press', 'Smith_Machine_Bench_Press', 'Smith_Machine_Incline_Bench_Press']),
  ...all('pushH', 'free', ['Dumbbell_Bench_Press', 'Incline_Dumbbell_Press', 'Barbell_Bench_Press_-_Medium_Grip', 'Barbell_Incline_Bench_Press_-_Medium_Grip']),
  ...all('pushH', 'machine', ['Standing_Cable_Chest_Press']),
  ...all('pushH', 'body', ['Pushups', 'Incline_Push-Up', 'Push-Ups_With_Feet_Elevated']),
  ...all('fly', 'machine', ['Butterfly', 'Cable_Crossover', 'Low_Cable_Crossover']),
  ...all('fly', 'free', ['Dumbbell_Flyes', 'Incline_Dumbbell_Flyes']),
  ...all('pushV', 'machine', ['Machine_Shoulder_Military_Press', 'Leverage_Shoulder_Press', 'Smith_Machine_Overhead_Shoulder_Press']),
  ...all('pushV', 'free', ['Seated_Dumbbell_Press', 'Dumbbell_Shoulder_Press']),
  ...all('pushV', 'free', ['Standing_Military_Press'], true),
  ...all('lateral', 'machine', ['Standing_Low-Pulley_Deltoid_Raise']),
  ...all('lateral', 'free', ['Side_Lateral_Raise']),
  ...all('front', 'free', ['Front_Plate_Raise']),
  ...all('rear', 'machine', ['Reverse_Machine_Flyes', 'Face_Pull', 'Cable_Rear_Delt_Fly']),
  ...all('rear', 'free', ['Barbell_Rear_Delt_Row']),
  ...all('pullV', 'machine', ['Wide-Grip_Lat_Pulldown', 'Close-Grip_Front_Lat_Pulldown', 'V-Bar_Pulldown', 'One_Arm_Lat_Pulldown', 'Band_Assisted_Pull-Up']),
  ...all('pullV', 'body', ['Pullups', 'Weighted_Pull_Ups', 'Chin-Up'], true),
  ...all('pullover', 'machine', ['Straight-Arm_Pulldown']),
  ...all('pullH', 'machine', ['Seated_Cable_Rows', 'Leverage_Iso_Row', 'Leverage_High_Row', 'Lying_T-Bar_Row']),
  ...all('pullH', 'free', ['One-Arm_Dumbbell_Row', 'Bent_Over_Two-Dumbbell_Row', 'Bent_Over_Two-Arm_Long_Bar_Row']),
  ...all('pullH', 'body', ['Inverted_Row']),
  ...all('pullH', 'free', ['Bent_Over_Barbell_Row'], true),
  ...all('biceps', 'machine', ['Standing_Biceps_Cable_Curl', 'Machine_Bicep_Curl', 'Machine_Preacher_Curls', 'Cable_Hammer_Curls_-_Rope_Attachment']),
  ...all('biceps', 'free', ['Dumbbell_Bicep_Curl', 'Hammer_Curls', 'EZ-Bar_Curl', 'Barbell_Curl']),
  ...all('triceps', 'machine', ['Triceps_Pushdown_-_Rope_Attachment', 'Triceps_Pushdown', 'Cable_Rope_Overhead_Triceps_Extension', 'Machine_Triceps_Extension', 'Dip_Machine']),
  ...all('triceps', 'free', ['Lying_Dumbbell_Tricep_Extension', 'Standing_Dumbbell_Triceps_Extension', 'Dumbbell_One-Arm_Triceps_Extension', 'Close-Grip_Barbell_Bench_Press', 'Lying_Triceps_Press']),
  ...all('triceps', 'body', ['Bench_Dips', 'Push-Ups_-_Close_Triceps_Position']),
  ...all('triceps', 'body', ['Dips_-_Triceps_Version'], true),
  ...all('squat', 'machine', ['Leg_Press', 'Hack_Squat', 'Smith_Machine_Squat']),
  ...all('squat', 'free', ['Goblet_Squat', 'Dumbbell_Lunges', 'Split_Squat_with_Dumbbells', 'Barbell_Lunge']),
  ...all('squat', 'body', ['Bodyweight_Squat', 'Bodyweight_Walking_Lunge']),
  ...all('squat', 'free', ['Barbell_Squat', 'Front_Barbell_Squat'], true),
  ...all('legExt', 'machine', ['Leg_Extensions']),
  ...all('hinge', 'free', ['Stiff-Legged_Dumbbell_Deadlift', 'Romanian_Deadlift']),
  ...all('hinge', 'free', ['Barbell_Deadlift'], true),
  ...all('hinge', 'machine', ['Pull_Through']),
  ...all('legCurl', 'machine', ['Seated_Leg_Curl', 'Lying_Leg_Curls', 'Standing_Leg_Curl']),
  ...all('glute', 'machine', ['One-Legged_Cable_Kickback', 'Glute_Kickback']),
  ...all('glute', 'free', ['Barbell_Hip_Thrust']),
  ...all('glute', 'body', ['Butt_Lift_Bridge', 'Single_Leg_Glute_Bridge']),
  ...all('calf', 'machine', ['Standing_Calf_Raises', 'Seated_Calf_Raise', 'Calf_Press_On_The_Leg_Press_Machine']),
  ...all('calf', 'free', ['Standing_Dumbbell_Calf_Raise', 'Standing_Barbell_Calf_Raise']),
  ...all('abductor', 'machine', ['Thigh_Abductor']),
  ...all('adductor', 'machine', ['Thigh_Adductor']),
  ...all('core', 'machine', ['Ab_Crunch_Machine', 'Cable_Crunch', 'Torso_Rotation', 'Pallof_Press']),
  ...all('core', 'body', ['Plank', 'Crunches', 'Dead_Bug', 'Side_Bridge', 'Sit-Up', 'Knee_Hip_Raise_On_Parallel_Bars', 'Reverse_Crunch', 'Russian_Twist', 'Flat_Bench_Lying_Leg_Raise']),
  ...all('core', 'body', ['Hanging_Leg_Raise'], true),
  ...all('lowBack', 'body', ['Hyperextensions_Back_Extensions', 'Superman']),
  ...all('shrug', 'machine', ['Leverage_Shrug']),
  ...all('shrug', 'free', ['Dumbbell_Shrug', 'Barbell_Shrug']),
  ...all('cardio', 'machine', ['Bicycling_Stationary', 'Elliptical_Trainer', 'Running_Treadmill', 'Rowing_Stationary', 'Stairmaster']),
  ...all('cardio', 'free', ['Heavy_Bag_Thrust']),
]);

/** Ejercicios del catálogo cuya foto es orientativa y lleva otro material. */
const GEAR_BY_CATALOG_ID: Record<string, Gear> = { 'hip-thrust-maquina': 'machine' };

const HEVY = exerciseImages as Record<string, { id: string }>;

export const folderOf = (e: Pick<Exercise, 'hevyTemplateId' | 'catalogId'>): string | undefined =>
  (e.hevyTemplateId ? HEVY[e.hevyTemplateId]?.id : undefined) ?? (e.catalogId ? CATALOG_BY_ID.get(e.catalogId)?.image : undefined);

export function movementOf(e: Pick<Exercise, 'hevyTemplateId' | 'catalogId'>): Movement | undefined {
  const folder = folderOf(e);
  const movement = folder === undefined ? undefined : MOVEMENTS[folder];
  const gear = e.catalogId ? GEAR_BY_CATALOG_ID[e.catalogId] : undefined;
  return movement && gear ? { ...movement, gear } : movement;
}

/**
 * Ejercicios asistidos (dominadas o fondos con ayuda): los kilos son de ayuda, así que menos es
 * mejor. Las reglas de peso no valen aquí.
 */
export const isAssisted = (e: Pick<Exercise, 'name' | 'hevyTemplateId' | 'catalogId'> | undefined): boolean =>
  e !== undefined && (e.catalogId === 'dominada-asistida' || /asistid|assisted/i.test(e.name));

/** Grupos que trabaja un ejercicio. De los creados a mano solo se conoce el músculo principal. */
export function groupsOf(e: Exercise): Group[] {
  const movement = movementOf(e);
  if (movement) return PATTERN_GROUPS[movement.pattern];
  const group = MUSCLE_GROUP[e.muscle];
  return group ? [group] : [];
}
