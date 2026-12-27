#!/usr/bin/env node
/**
 * Prueba de extremo a extremo sobre la app compilada, con tamaño de iPhone.
 *
 *   npm run build && npm run e2e
 *
 * Variables opcionales:
 *   MFH_IMPORT=/ruta/a/copia.json   usa una copia real en vez de los datos de ejemplo
 *   MFH_SHOTS=1                     guarda capturas en tests/e2e/shots/
 */
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { chromium, devices } from 'playwright';
import { sampleGpx } from './sampleGpx.mjs';

const PORT = Number(process.env.MFH_PORT ?? 4179);
// La app debe funcionar en cualquier subcarpeta (el nombre del repositorio puede cambiar).
const SUBPATH = '/una-carpeta-cualquiera/';
const APP_URL = `http://localhost:${PORT}${SUBPATH}`;
const shotsDir = process.env.MFH_SHOTS_DIR ?? new URL('./shots/', import.meta.url).pathname;
const shots = process.env.MFH_SHOTS === '1';
if (shots) mkdirSync(shotsDir, { recursive: true });

/* ---------- Datos de ejemplo (inventados) ---------- */
function sampleBackup() {
  const day = (n, h = 18) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    d.setHours(h, 0, 0, 0);
    return d.toISOString();
  };
  const set = (weightKg, reps, rpe) => ({ type: 'normal', weightKg, reps, rpe, done: true });
  const workout = (id, routineId, name, n, exercises) => ({
    id,
    routineId,
    name,
    startedAt: day(n),
    finishedAt: day(n, 19),
    status: 'done',
    exercises,
  });
  return {
    app: 'mfh',
    version: 1,
    exportedAt: new Date().toISOString(),
    exercises: [
      { id: 'press', name: 'Press de Banca (Barra)', muscle: 'Pecho', type: 'weight_reps', hevyTemplateId: '79D0BB3A' },
      { id: 'fondos', name: 'Fondos', muscle: 'Tríceps', type: 'reps' },
      { id: 'jalon', name: 'Jalón al Pecho (Cable)', muscle: 'Dorsales', type: 'weight_reps' },
      { id: 'curl', name: 'Curl de Bíceps (Mancuerna)', muscle: 'Bíceps', type: 'weight_reps' },
      { id: 'plancha', name: 'Plancha', muscle: 'Abdominales', type: 'duration' },
    ],
    routines: [
      {
        id: 'empuje',
        name: 'EMPUJE',
        order: 0,
        updatedAt: day(20),
        exercises: [
          { exerciseId: 'press', restSeconds: 120, notes: 'Escápulas atrás.', sets: [{ type: 'warmup', weightKg: 40, reps: 10 }, { type: 'normal', weightKg: 60, reps: 8 }, { type: 'normal', weightKg: 60, reps: 8 }] },
          { exerciseId: 'fondos', restSeconds: 90, sets: [{ type: 'normal', reps: 10 }, { type: 'normal', reps: 10 }] },
        ],
      },
      {
        id: 'tiron',
        name: 'TIRÓN',
        order: 1,
        updatedAt: day(20),
        exercises: [
          { exerciseId: 'jalon', restSeconds: 15, supersetId: 0, sets: [{ type: 'normal', weightKg: 60, reps: 10 }, { type: 'normal', weightKg: 60, reps: 10 }] },
          { exerciseId: 'curl', restSeconds: 90, supersetId: 0, sets: [{ type: 'normal', weightKg: 12.5, reps: 10 }, { type: 'normal', weightKg: 12.5, reps: 10 }] },
          { exerciseId: 'plancha', restSeconds: 30, sets: [{ type: 'normal', durationSec: 45 }] },
        ],
      },
    ],
    workouts: [
      workout('w1', 'empuje', 'EMPUJE', 15, [{ exerciseId: 'press', restSeconds: 120, sets: [set(55, 8, 8), set(55, 8, 9)] }]),
      workout('w2', 'tiron', 'TIRÓN', 13, [{ exerciseId: 'jalon', restSeconds: 15, sets: [set(55, 10, 8)] }, { exerciseId: 'curl', restSeconds: 90, sets: [set(10, 12, 8)] }]),
      workout('w3', 'empuje', 'EMPUJE', 8, [{ exerciseId: 'press', restSeconds: 120, sets: [{ ...set(40, 10), type: 'warmup', rpe: undefined }, set(57.5, 8, 8.5), set(57.5, 7, 9.5)] }, { exerciseId: 'fondos', restSeconds: 90, sets: [{ type: 'normal', reps: 9, done: true }] }]),
      workout('w4', 'tiron', 'TIRÓN', 2, [{ exerciseId: 'jalon', restSeconds: 15, sets: [set(60, 9, 9)] }, { exerciseId: 'plancha', restSeconds: 30, sets: [{ type: 'normal', durationSec: 50, done: true }] }]),
    ],
    settings: [],
  };
}

/* ---------- Utilidades ---------- */
/** Escribe un número con el teclado de la app. */
async function type(page, digits) {
  const pad = page.getByRole('group', { name: 'Teclado de la serie' });
  for (const d of digits) await pad.getByRole('button', { name: d === ',' ? 'Coma decimal' : d, exact: true }).click();
}
const texts = (locator) => locator.allTextContents();

let step = 0;
const log = (msg) => console.log(`  ✓ ${msg}`);
function assert(cond, msg) {
  if (!cond) throw new Error(`FALLO: ${msg}`);
  log(msg);
}
async function shot(page, name) {
  if (!shots) return;
  step++;
  await page.screenshot({ path: join(shotsDir, `${String(step).padStart(2, '0')}-${name}.png`) });
}

const DIST = new URL('../../dist/', import.meta.url).pathname;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};
let published = false;
// Servidor estático mínimo que publica dist/ bajo SUBPATH, como hace GitHub Pages.
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (!pathname.startsWith(SUBPATH)) return res.writeHead(404).end();
  let rel = decodeURIComponent(pathname.slice(SUBPATH.length));
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const file = normalize(join(DIST, rel));
  if (!file.startsWith(DIST)) return res.writeHead(403).end();
  try {
    let body = await readFile(file);
    // Simula que se ha publicado una versión nueva: basta con que cambie un byte del service worker.
    if (published && rel === 'sw.js') body = Buffer.concat([body, Buffer.from('\n// versión nueva\n')]);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
const stopServer = () => server.close();

async function waitForServer() {
  await new Promise((resolve) => server.listen(PORT, resolve));
  if (!(await fetch(APP_URL)).ok) throw new Error('No hay nada en dist/. ¿Has ejecutado "npm run build"?');
}

const importPath = process.env.MFH_IMPORT ?? join(mkdtempSync(join(tmpdir(), 'mfh-')), 'copia.json');
if (!process.env.MFH_IMPORT) writeFileSync(importPath, JSON.stringify(sampleBackup()));
const imported = JSON.parse(readFileSync(importPath, 'utf8'));
const routine = [...imported.routines].sort((a, b) => a.order - b.order)[0];
const firstExercise = imported.exercises.find((e) => e.id === routine.exercises[0].exerciseId);

await waitForServer();
const browser = await chromium.launch();
const context = await browser.newContext({ ...devices['iPhone 14'], deviceScaleFactor: shots ? 2 : 1, locale: 'es-ES', acceptDownloads: true });
const page = await context.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

try {
  console.log('Arranque');
  await page.goto(APP_URL);
  await page.getByText('Empieza aquí').waitFor();
  assert(true, 'la app vacía muestra la bienvenida');
  await shot(page, 'vacia');

  console.log('Importar');
  await page.getByRole('button', { name: 'Ajustes' }).click();
  await page.getByLabel('Archivo de copia').setInputFiles(importPath);
  await page.getByText(`Importado: ${imported.workouts.length} entrenos`).waitFor();
  assert(true, `importa ${imported.workouts.length} entrenos, ${imported.routines.length} rutinas y ${imported.exercises.length} ejercicios`);
  await shot(page, 'ajustes');

  console.log('Inicio');
  await page.getByRole('button', { name: 'Inicio' }).click();
  await page.getByRole('heading', { name: 'Rutinas' }).waitFor();
  const cards = await page.locator('.card h2').allTextContents();
  assert(imported.routines.every((r) => cards.includes(r.name)), 'aparecen todas las rutinas importadas');
  await shot(page, 'inicio');

  console.log('Entreno');
  await page.getByRole('button', { name: `Empezar ${routine.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Terminar', exact: true }).waitFor();
  const guided = page.locator('section.guided');
  await guided.waitFor();
  {
    const main = await guided.getByRole('button', { name: 'Serie hecha' }).boundingBox();
    assert(main.y + main.height <= page.viewportSize().height, 'el botón de marcar se ve sin desplazar la pantalla');
  }
  assert((await guided.getByRole('heading').innerText()) === firstExercise.name, 'el entreno se abre en modo guiado, por el primer ejercicio');
  await shot(page, 'guiado');
  await page.getByRole('button', { name: 'Ver la lista completa' }).click();
  const exCards = page.locator('section.ex-card');
  await exCards.first().waitFor();
  assert((await exCards.count()) === routine.exercises.length, `el entreno tiene los ${routine.exercises.length} ejercicios de la rutina`);
  const first = exCards.first();
  const prevText = (await first.locator('.set-prev').allTextContents()).join(' | ');
  assert(/\d/.test(prevText), `muestra la referencia de la última vez (${prevText})`);
  await shot(page, 'entreno-inicio');

  // Progresión: con los datos de ejemplo, la última vez fueron 57,5 kg × 8 y × 7 en un rango 8–10.
  if (!process.env.MFH_IMPORT) {
    const placeholders = await texts(first.locator('.set-input'));
    assert(placeholders.join(' ') === '40 10 57,5 9 57,5 8', `sugiere una repetición más que la última vez (${placeholders.join(' ')})`);
    assert(/8–10 reps/.test(await first.locator('.ex-meta').innerText()), 'muestra el rango de la progresión');
    assert(/una repetición más en 2/.test(await first.locator('.ex-goal').innerText()), 'resume el objetivo de hoy');
  }

  // Fotos del ejercicio: miniatura en la tarjeta y vista grande al tocarla.
  if (firstExercise.hevyTemplateId) {
    const help = first.getByRole('button', { name: /Ver cómo se hace/ });
    if (await help.count()) {
      await help.click();
      const photos = page.getByRole('dialog').locator('.ex-images img');
      await photos.first().waitFor();
      const loaded = await photos.evaluateAll(async (imgs) => {
        await Promise.all(imgs.map((i) => i.decode().catch(() => {})));
        return imgs.filter((i) => i.naturalWidth > 0).length;
      });
      assert(loaded === 2, 'las dos fotos del ejercicio (inicio y final) cargan');
      await page.getByRole('button', { name: 'Cerrar' }).click();
    }
  }

  // Modo guiado: marcar con un toque, corregir con el teclado, y avance solo.
  const doneN = () => page.locator('.workout-progress').getAttribute('aria-label').then((t) => Number(t.split(' ')[0]));
  assert((await first.locator('.set-input:not(.hinted)').count()) === 0, 'las series empiezan vacías, con la sugerencia en gris');
  await page.getByRole('button', { name: 'Ver ejercicio a ejercicio' }).click();
  await guided.getByRole('button', { name: 'Serie hecha' }).click();
  await page.waitForFunction(() => document.querySelector('.workout-progress')?.getAttribute('aria-label')?.startsWith('1 '));
  assert(true, 'un toque en «Serie hecha» marca la serie con lo sugerido');
  if (routine.exercises[0].restSeconds > 0) {
    await page.getByRole('timer', { name: 'Descanso' }).waitFor();
    assert(true, 'arranca el descanso');
    await page.getByRole('button', { name: 'Añadir 15 segundos' }).click();
    await shot(page, 'guiado-descanso');
    await page.getByRole('button', { name: 'Saltar' }).click();
  }
  assert((await guided.locator('.set-pill[aria-current]').getAttribute('aria-label')).startsWith('Serie'), 'y avanza a la serie siguiente');
  if (firstExercise.type === 'weight_reps' && routine.exercises[0].sets.length >= 3) {
    await guided.getByRole('button', { name: /^kg:/ }).click();
    await type(page, '62,5');
    await shot(page, 'teclado');
    await page.getByRole('button', { name: 'Siguiente', exact: true }).click();
    await type(page, '6');
    await page.getByRole('button', { name: 'Hecha', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.workout-progress')?.getAttribute('aria-label')?.startsWith('2 '));
    assert((await page.getByRole('group', { name: 'Teclado de la serie' }).count()) === 0, 'el teclado propio: kg, Siguiente, reps, Hecha');
    if (!process.env.MFH_IMPORT) {
      await page.getByText(/¡Récord!/).waitFor();
      assert(true, 'avisa del récord al momento (62,5 kg)');
      await shot(page, 'record');
    }
  }
  await page.getByRole('button', { name: 'Ver la lista completa' }).click();
  await exCards.first().waitFor();
  if (!process.env.MFH_IMPORT) {
    const values = await texts(first.locator('.set-input'));
    assert(values.join(' ') === '40 10 62,5 6 62,5 8', `el peso nuevo pasa a las series que faltan (${values.join(' ')})`);
    assert((await first.locator('.now').count()) === 1, 'la lista resalta la serie que toca');
  }

  // Una serie vacía no se marca: pide los datos.
  const emptyBefore = await doneN();
  await first.getByRole('button', { name: 'Añadir serie' }).click();
  // Deshacer: se borra una serie sin querer y se recupera.
  const rows = await first.locator('.set-row').count();
  await first.locator('.set-label').last().click();
  await page.getByRole('button', { name: 'Eliminar serie' }).click();
  await page.getByText(`Serie ${rows} eliminada`).waitFor();
  assert((await first.locator('.set-row').count()) === rows - 1, 'borra una serie');
  await page.getByRole('button', { name: 'Deshacer' }).click();
  assert((await first.locator('.set-row').count()) === rows, 'y «Deshacer» la recupera');
  // Marcar otra serie invalida el «Deshacer»: si no, se llevaría la serie recién hecha.
  await first.locator('.set-label').last().click();
  await page.getByRole('button', { name: 'Eliminar serie' }).click();
  await page.getByRole('button', { name: 'Deshacer' }).waitFor();
  const doneBefore = await doneN();
  await first.getByRole('button', { name: /^Marcar hecha/ }).first().click();
  await page.waitForFunction((n) => document.querySelector('.workout-progress')?.getAttribute('aria-label')?.startsWith(`${n} `), doneBefore + 1);
  assert((await page.getByRole('button', { name: 'Deshacer' }).count()) === 0, 'marcar una serie retira el «Deshacer» anterior');
  await first.getByRole('button', { name: /^Desmarcar/ }).last().click();
  await page.waitForFunction((n) => document.querySelector('.workout-progress')?.getAttribute('aria-label')?.startsWith(`${n} `), doneBefore);
  await first.getByRole('button', { name: 'Añadir serie' }).click();
  await shot(page, 'entreno-series');

  // Herramientas del ejercicio: calculadora de discos y calentamiento generado.
  if (firstExercise.type === 'weight_reps') {
    await first.getByRole('button', { name: /^Opciones de/ }).click();
    await page.getByRole('button', { name: 'Calculadora de discos' }).click();
    await page.getByLabel('Peso total en kg').fill('100');
    await page.getByText('25 + 15', { exact: true }).waitFor();
    assert(true, 'la calculadora de discos reparte 100 kg en 25 + 15 por lado');
    await shot(page, 'discos');
    await page.getByRole('button', { name: 'Cerrar' }).click();
  }

  // Añadir una máquina del catálogo que no estaba en la biblioteca.
  await page.getByRole('button', { name: 'Añadir ejercicio' }).click();
  await page.getByPlaceholder('Buscar ejercicio').fill('hack');
  await page.getByRole('dialog').getByRole('button', { name: /Sentadilla Hack/ }).click();
  await page.locator('section.ex-card', { hasText: 'Sentadilla Hack (Máquina)' }).waitFor();
  assert((await exCards.count()) === routine.exercises.length + 1, 'se puede añadir una máquina del catálogo al entreno');
  await exCards.last().getByRole('button', { name: /^Marcar hecha/ }).first().click();
  await page.getByRole('group', { name: 'Teclado de la serie' }).waitFor();
  assert((await doneN()) === emptyBefore, 'una serie vacía no se marca: se abre el teclado');
  await page.getByRole('button', { name: 'Cerrar teclado' }).click();
  await shot(page, 'catalogo');

  // Recargar a mitad del entreno: no se pierde nada.
  await page.reload();
  await page.getByRole('button', { name: 'Terminar', exact: true }).waitFor();
  const doneAfterReload = await page.getByRole('button', { name: /Desmarcar la serie/ }).count();
  assert(doneAfterReload >= 1, `tras recargar siguen marcadas las series hechas (${doneAfterReload})`);

  if (await page.getByRole('timer').count()) await page.getByRole('button', { name: 'Saltar' }).click();
  await page.getByRole('button', { name: 'Terminar', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Terminar', exact: true }).click();
  const updateRoutine = page.getByRole('button', { name: 'Dejarla como estaba' });
  await Promise.race([updateRoutine.waitFor(), page.getByText('kg movidos').waitFor()]);
  if (await updateRoutine.count()) await updateRoutine.click();
  await page.getByText('kg movidos').waitFor();
  assert(page.url().includes('#/summary/'), 'al terminar se ve el resumen');
  await page.waitForTimeout(1000);
  await shot(page, 'resumen-entreno');
  await page.getByRole('button', { name: 'Ver el entreno completo' }).click();
  await page.getByText('Duración').waitFor();
  assert((await page.locator('.set-line').count()) === doneAfterReload, 'el entreno guardado solo contiene las series hechas');
  await shot(page, 'resumen');

  console.log('Historial y progreso');
  await page.locator('.set-line').first().waitFor();
  // Editar un entreno, salir sin guardar por un ejercicio y volver: no se pierde.
  await page.getByRole('button', { name: /^Opciones/ }).first().click();
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  const setsBefore = await page.locator('.set-row').count();
  await page.getByRole('button', { name: 'Añadir serie' }).first().click();
  await page.reload();
  await page.locator('.set-row').first().waitFor();
  assert((await page.locator('.set-row').count()) === setsBefore + 1, 'la edición sin guardar sobrevive a cerrar la app');
  await page.getByRole('button', { name: 'Volver' }).click();
  await page.getByRole('button', { name: 'Descartar cambios' }).click();
  await page.locator('.set-line').first().waitFor();
  await page.goto(`${APP_URL}#/history`);
  await page.getByRole('button', { name: 'Historial', exact: true }).click();
  await page.locator('.list-item').first().waitFor();
  assert((await page.locator('.list-item').count()) === imported.workouts.length + 1, 'el historial tiene un entreno más que la copia');
  await shot(page, 'historial');

  await page.getByRole('button', { name: 'Progreso', exact: true }).click();
  await page.locator('.chart svg').first().waitFor();
  await shot(page, 'progreso');
  await page.getByPlaceholder('Buscar ejercicio o músculo').fill(firstExercise.name.slice(0, 8));
  await page.locator('.list-item', { hasText: firstExercise.name }).first().click();
  await page.locator('.chart svg .line').waitFor();
  assert(true, `la ficha de «${firstExercise.name}» dibuja su gráfica`);
  await page.locator('.chart svg').scrollIntoViewIfNeeded();
  const box = await page.locator('.chart svg').boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.locator('.chart-tip').waitFor();
  assert(true, 'la gráfica muestra el valor al pasar el dedo');
  await shot(page, 'ejercicio');

  console.log('Medidas y resumen');
  await page.getByRole('button', { name: 'Volver' }).click();
  await page.locator('.cal-grid button').first().waitFor();
  assert((await page.locator('.cal-grid button').count()) >= 1, 'el calendario marca los días con entreno');
  assert((await page.locator('.muscle-row').count()) >= 1, 'se muestran las series por músculo');
  await page.getByRole('button', { name: 'Registrar peso' }).click();
  await page.getByLabel('Peso corporal en kg').fill('78,4');
  await page.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click();
  await page.getByText(/78,4 kg/).first().waitFor();
  assert(true, 'se registra el peso corporal');
  await page.getByRole('button', { name: 'Medidas' }).click();
  await page.getByRole('heading', { name: 'Registros' }).waitFor();
  await shot(page, 'medidas');

  await page.getByRole('button', { name: 'Volver' }).click();
  await page.getByRole('button', { name: 'Recuperación' }).click();
  await page.getByText('Solo mira los días pasados').waitFor();
  await page.getByRole('heading', { name: 'Recuperación' }).scrollIntoViewIfNeeded();
  await shot(page, 'recuperacion');
  await page.getByRole('heading', { name: 'Logros' }).scrollIntoViewIfNeeded();
  assert((await page.locator('.badge').count()) === 6, 'muestra los logros');
  await shot(page, 'logros');

  console.log('Plan semanal');
  await page.getByRole('button', { name: 'Inicio', exact: true }).click();
  await page.getByRole('button', { name: 'Planificar' }).click();
  const monday = (new Date().getDay() + 6) % 7;
  const other = [...imported.routines].sort((a, b) => a.order - b.order)[1] ?? routine;
  await page.locator('.plan-day').nth((monday + 1) % 7).click();
  await page.getByRole('dialog').getByRole('button', { name: other.name, exact: true }).click();
  await page.locator('.plan-day', { hasText: other.name }).waitFor();
  await shot(page, 'plan');
  await page.getByRole('button', { name: 'Volver' }).click();
  await page.getByText(/Hecho por hoy|Día de descanso|Hoy toca/).first().waitFor();
  assert(true, `Inicio sigue el plan: ${(await page.locator('.today-card').innerText()).replace(/\s+/g, ' ')}`);
  await shot(page, 'inicio-plan');

  if (!process.env.MFH_IMPORT) {
    console.log('Superserie');
    await page.getByRole('button', { name: 'Empezar TIRÓN', exact: true }).click();
    await page.getByRole('button', { name: 'Ver ejercicio a ejercicio' }).click();
    await page.locator('section.guided').waitFor();
    const seen = [];
    for (let i = 0; i < 5; i++) {
      seen.push((await page.locator('section.guided h2').innerText()).split(' ')[0]);
      if (i === 1) await shot(page, 'superserie');
      await page.getByRole('button', { name: 'Serie hecha' }).click();
      await page.waitForFunction((n) => document.querySelector('.workout-progress')?.getAttribute('aria-label')?.startsWith(`${n} `), i + 1);
    }
    assert(seen.join(' ') === 'Jalón Curl Jalón Curl Plancha', `el modo guiado alterna la superserie: ${seen.join(' → ')}`);
    await page.getByText('Todo hecho').waitFor();
    await shot(page, 'todo-hecho');
    await page.getByRole('button', { name: 'Ver la lista completa' }).click();
    await page.getByRole('button', { name: 'Opciones del entreno' }).click();
    await page.getByRole('button', { name: 'Descartar entreno' }).click();
    await page.getByRole('button', { name: 'Descartar', exact: true }).click();
    await page.getByRole('heading', { name: 'Rutinas' }).waitFor();
  }

  console.log('Borrador de rutina');
  await page.locator('.routine-open').first().click();
  await page.locator('.title-input').fill('Nombre a medias');
  await page.goto(`${APP_URL}#/`);
  await page.locator('.routine-open').first().click();
  await page.getByText('Cambios sin guardar recuperados').waitFor();
  assert((await page.locator('.title-input').inputValue()) === 'Nombre a medias', 'salir de una rutina sin guardar no pierde los cambios');
  const editorCards = await page.locator('section.ex-card').count();
  await page.locator('section.ex-card').first().getByRole('button', { name: /^Opciones/ }).click();
  await page.getByRole('button', { name: 'Quitar ejercicio' }).click();
  await page.locator('.title-input').fill('Otro nombre');
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await page.waitForFunction((n) => document.querySelectorAll('section.ex-card').length === n, editorCards);
  assert((await page.locator('.title-input').inputValue()) === 'Otro nombre', '«Deshacer» recupera el ejercicio sin tocar el nombre');
  await page.getByRole('button', { name: 'Volver' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /sin guardar|Descartar/i }).click();
  await page.locator('.routine-open').first().waitFor();
  assert((await page.locator('.routine-open').first().innerText()).includes(routine.name), 'y descartarlos deja la rutina como estaba');

  console.log('Cardio');
  const gpxDir = mkdtempSync(join(tmpdir(), 'mfh-gpx-'));
  const runStart = new Date(Date.now() - 2 * 86_400_000);
  const gpx = sampleGpx({ start: runStart, km: 5, paceSec: 300, name: 'Rodaje de prueba' });
  writeFileSync(join(gpxDir, 'carrera.gpx'), gpx);
  writeFileSync(join(gpxDir, 'carrera-repetida.gpx'), gpx);
  writeFileSync(join(gpxDir, 'no-es-una-actividad.gpx'), 'hola');
  await page.getByRole('button', { name: 'Historial', exact: true }).click();
  await page
    .getByLabel('Archivos de actividad (GPX o TCX)')
    .setInputFiles(['carrera.gpx', 'carrera-repetida.gpx', 'no-es-una-actividad.gpx'].map((f) => join(gpxDir, f)));
  await page.getByText('Parece que ya la tienes importada.').waitFor();
  assert(true, 'detecta la misma actividad elegida dos veces');
  await page.getByRole('alert').getByText('Formato no reconocido').waitFor();
  assert(true, 'explica por qué no puede leer un archivo que no es GPX ni TCX');
  await page.getByRole('button', { name: 'Guardar actividad' }).click();
  await page.getByRole('heading', { name: 'Parciales' }).waitFor();
  const stats = await page.locator('.stats').first().innerText();
  assert(/(4,9|5,0)\d km/.test(stats), `la actividad importada mide unos 5 km (${stats.split('\n')[0]})`);
  assert((await page.locator('.split:not(.head)').count()) === 5, 'muestra los 5 parciales por kilómetro');
  assert((await page.locator('.chart svg .line').count()) === 3, 'dibuja ritmo, altitud y pulsaciones');
  await shot(page, 'actividad');
  await page.getByRole('button', { name: 'Ver sobre mapa' }).click();
  await page.locator('.leaflet-container').waitFor();
  assert(true, 'el mapa con zoom se carga al pedirlo');
  await page.getByRole('button', { name: 'Ver solo el trazado' }).click();
  await page.getByRole('button', { name: 'Volver' }).click();
  await page.locator('.route-thumb svg').first().waitFor();
  assert((await page.locator('.list-item').count()) === imported.workouts.length + 2, 'el historial mezcla fuerza y cardio');
  await page.getByRole('button', { name: 'Cardio', exact: true }).click();
  assert((await page.locator('.list-item').count()) === 1, 'el filtro de cardio deja solo la carrera');
  await page.getByRole('button', { name: 'Progreso', exact: true }).click();
  await page.getByText('Marcas personales · Carrera').waitFor();
  assert(true, 'Progreso muestra los totales y las marcas de carrera');

  console.log('Copia de seguridad');
  await page.getByRole('button', { name: 'Ajustes' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar copia' }).click()]);
  const exported = JSON.parse(readFileSync(await download.path(), 'utf8'));
  assert(exported.app === 'mfh' && exported.workouts.length === imported.workouts.length + 1, 'la copia exportada incluye el entreno nuevo');
  assert(exported.measurements?.length === 1 && exported.measurements[0].value === 78.4, 'la copia incluye las medidas corporales');
  assert(exported.activities?.length === 1 && exported.tracks?.length === 1, 'la copia incluye la actividad de cardio y su recorrido');
  assert(/^fitness-copia-\d{4}-\d{2}-\d{2}\.json$/.test(download.suggestedFilename()), `nombre del archivo: ${download.suggestedFilename()}`);

  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar tabla (CSV)' }).click()]);
  // Las notas pueden llevar saltos de línea entre comillas: solo cuentan los de fuera.
  const table = readFileSync(await csv.path(), 'utf8').trim().replace(/"[^"]*"/g, '').split(/\r?\n/);
  const allSets = exported.workouts.reduce((n, w) => n + w.exercises.reduce((m, e) => m + e.sets.length, 0), 0);
  assert(table.length === allSets + 1, `el CSV tiene una fila por serie (${allSets})`);
  await page.getByRole('heading', { name: 'Copias automáticas' }).scrollIntoViewIfNeeded();
  await shot(page, 'copias');
  await page.getByRole('button', { name: 'Recuperar' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Recuperar' }).click();
  await page.getByText('Datos recuperados.').waitFor();
  await page.locator('.switch-row', { hasText: 'Antes de recuperar' }).waitFor();
  assert(true, 'recupera una copia automática y guarda antes lo que había');
  await page.locator('.switch-row', { hasText: 'Antes de recuperar' }).getByRole('button', { name: 'Recuperar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Recuperar' }).click();
  await page.waitForTimeout(600);

  console.log('Spotify (con un Spotify simulado)');
  {
    // Spotify simulado: comprueba el código de la app, no que el Spotify real lo acepte.
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const art = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#7aa80c"/></svg>')}`;
    const tracks = [
      { name: 'Canción de prueba', artists: [{ name: 'Grupo Inventado' }], album: { images: [{ url: art, width: 64 }] } },
      { name: 'Segunda canción con un título bastante largo para la barra', artists: [{ name: 'Otro Grupo' }] },
    ];
    const fake = { redirect: true, playing: true, reject: false, expire: false, index: 0, authorize: null, token: null, orders: [] };
    await context.route('https://accounts.spotify.com/authorize**', (route) => {
      const url = new URL(route.request().url());
      fake.authorize = Object.fromEntries(url.searchParams);
      const back = `${url.searchParams.get('redirect_uri')}?code=codigo-de-prueba&state=${url.searchParams.get('state')}`;
      return route.fulfill({
        contentType: 'text/html',
        body: fake.redirect ? `<script>location.replace(${JSON.stringify(back)})</script>` : '<h1>Spotify simulado</h1>',
      });
    });
    await context.route('https://accounts.spotify.com/api/token', (route) => {
      fake.token = Object.fromEntries(new URLSearchParams(route.request().postData() ?? ''));
      if (fake.expire) return route.fulfill({ status: 400, headers: cors, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_grant', error_description: 'Refresh token revoked' }) });
      return route.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ access_token: 'acceso', refresh_token: 'renovar', expires_in: 3600 }) });
    });
    await context.route('https://api.spotify.com/v1/**', (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const path = new URL(req.url()).pathname;
      if (fake.expire) return route.fulfill({ status: 401, headers: cors, contentType: 'application/json', body: JSON.stringify({ error: { status: 401, message: 'The access token expired' } }) });
      if (req.method() === 'GET') {
        return route.fulfill({
          headers: cors,
          contentType: 'application/json',
          body: JSON.stringify({ is_playing: fake.playing, item: tracks[fake.index], device: { name: 'iPhone de prueba' } }),
        });
      }
      if (fake.reject) {
        return route.fulfill({ status: 403, headers: cors, contentType: 'application/json', body: JSON.stringify({ error: { status: 403, message: 'Player command failed: Restriction violated', reason: 'UNKNOWN' } }) });
      }
      fake.orders.push(`${req.method()} ${path} ${req.headers().authorization}`);
      if (path.endsWith('/next')) fake.index = Math.min(tracks.length - 1, fake.index + 1);
      else if (path.endsWith('/previous')) fake.index = Math.max(0, fake.index - 1);
      else fake.playing = path.endsWith('/play');
      return route.fulfill({ status: 204, headers: cors });
    });

    await page.getByRole('heading', { name: 'Spotify', exact: true }).waitFor();
    const expectedUri = APP_URL;
    assert((await page.getByLabel(/Registra esta dirección/).inputValue()) === expectedUri, `muestra la dirección que hay que registrar: ${expectedUri}`);
    assert(await page.getByRole('button', { name: 'Conectar con Spotify' }).isDisabled(), 'sin Client ID no se puede conectar');
    await page.getByLabel(/Client ID/).fill('cliente-de-prueba');
    await page.getByRole('heading', { name: 'Spotify', exact: true }).scrollIntoViewIfNeeded();
    await shot(page, 'spotify-sin-conectar');
    await page.getByRole('button', { name: 'Conectar con Spotify' }).click();
    await page.getByText('Conectado.').waitFor();
    assert(fake.authorize.client_id === 'cliente-de-prueba' && fake.authorize.redirect_uri === expectedUri && fake.authorize.code_challenge_method === 'S256', 'pide permiso a Spotify con el Client ID, la dirección y PKCE');
    assert(fake.token.code === 'codigo-de-prueba' && fake.token.grant_type === 'authorization_code' && fake.token.code_verifier?.length === 64, 'canjea el código de vuelta por los accesos');
    assert(page.url() === `${APP_URL}#/settings`, `la dirección queda limpia, sin el código: ${page.url()}`);
    await page.getByText('Canción de prueba').waitFor();
    assert(/Sonando:[\s\S]*Canción de prueba · Grupo Inventado[\s\S]*En iPhone de prueba/.test(await page.getByRole('status', { name: 'Spotify' }).innerText()), 'muestra la canción, el artista y el dispositivo');
    await shot(page, 'spotify-conectado');

    // La barra de música vive en la pantalla de entreno.
    assert((await page.getByRole('group', { name: 'Música' }).count()) === 0, 'fuera del entreno no hay barra de música');
    await page.getByRole('button', { name: 'Inicio', exact: true }).click();
    await page.getByRole('button', { name: `Empezar ${routine.name}`, exact: true }).click();
    const bar = page.getByRole('group', { name: 'Música' });
    await bar.getByText('Canción de prueba').waitFor();
    assert((await bar.innerText()).includes('Grupo Inventado'), 'en el entreno, la barra muestra la canción y el artista');
    assert(await bar.locator('.cover img').evaluate((img) => img.complete && img.naturalWidth > 0), 'y su carátula');
    await shot(page, 'entreno-musica');
    await page.getByRole('button', { name: 'Ver ejercicio a ejercicio' }).click();
    const markBox = await page.getByRole('button', { name: 'Serie hecha' }).boundingBox();
    assert(markBox.y + markBox.height <= (await bar.boundingBox()).y, 'en modo guiado, la música no tapa el botón de marcar');
    await shot(page, 'guiado-musica');
    await page.getByRole('button', { name: 'Ver la lista completa' }).click();

    await bar.getByRole('button', { name: 'Pausar música' }).click();
    await bar.getByRole('button', { name: 'Reproducir música' }).waitFor();
    assert(fake.orders.at(-1) === 'PUT /v1/me/player/pause Bearer acceso', 'pausa: envía la orden con el acceso');
    await bar.getByRole('button', { name: 'Reproducir música' }).click();
    await bar.getByRole('button', { name: 'Pausar música' }).waitFor();
    assert(fake.orders.at(-1) === 'PUT /v1/me/player/play Bearer acceso', 'reproducir: envía la orden');
    await bar.getByRole('button', { name: 'Canción siguiente' }).click();
    await bar.getByText('Segunda canción con un título').waitFor();
    assert(fake.orders.at(-1) === 'POST /v1/me/player/next Bearer acceso', 'siguiente: envía la orden y la barra cambia de canción');
    assert((await bar.locator('.cover img').count()) === 0, 'sin carátula muestra un icono');
    const box = await bar.boundingBox();
    assert(box.width <= 390 && (await bar.getByRole('button', { name: 'Canción siguiente' }).boundingBox()).x + 44 <= box.x + box.width, 'un título largo no saca los botones de la barra');
    await bar.getByRole('button', { name: 'Canción anterior' }).click();
    await bar.getByText('Canción de prueba').waitFor();
    assert(fake.orders.at(-1) === 'POST /v1/me/player/previous Bearer acceso', 'anterior: envía la orden y vuelve la primera canción');

    fake.reject = true;
    await bar.getByRole('button', { name: 'Pausar música' }).click();
    await bar.getByText('Spotify respondió 403: Player command failed: Restriction violated · UNKNOWN').waitFor();
    assert(await bar.getByRole('button', { name: 'Pausar música' }).isVisible(), 'si Spotify rechaza la orden, la barra enseña su mensaje y no cambia el botón');
    fake.reject = false;

    // La barra y la del descanso caben a la vez sin tapar el final de la página.
    await page.getByRole('button', { name: /^Marcar hecha la serie/ }).first().click();
    await page.getByRole('timer').waitFor();
    const finishBtn = page.getByRole('button', { name: 'Terminar entreno' });
    await finishBtn.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const btnBox = await finishBtn.boundingBox();
    const topOfBars = await page.locator('.bottom-inner > .floatbar').first().boundingBox();
    assert(btnBox.y + btnBox.height <= topOfBars.y, `las barras no tapan «Terminar entreno» (${Math.round(btnBox.y + btnBox.height)} ≤ ${Math.round(topOfBars.y)})`);
    await shot(page, 'entreno-musica-final');
    await page.getByRole('button', { name: 'Saltar' }).click();

    // Sesión caducada: Spotify rechaza el acceso y su renovación.
    fake.expire = true;
    await bar.getByText('Spotify se ha desconectado').waitFor({ timeout: 12000 });
    assert(true, 'si la sesión caduca, la barra lo dice');
    fake.expire = false;
    await bar.getByRole('button', { name: 'Ajustes' }).click();
    await page.getByText('La conexión con Spotify ha caducado').waitFor();
    await page.getByRole('button', { name: 'Conectar con Spotify' }).click();
    await page.getByText('Conectado.').waitFor();
    assert(true, 'y se puede volver a conectar desde Ajustes');

    // Se descarta el entreno de prueba para no alterar el resto.
    await page.getByRole('button', { name: /Continuar/ }).click();
    await page.getByRole('group', { name: 'Música' }).getByText('Canción de prueba').waitFor();
    await page.getByRole('button', { name: 'Opciones del entreno' }).click();
    await page.getByRole('button', { name: 'Descartar entreno' }).click();
    await page.getByRole('button', { name: 'Descartar', exact: true }).click();
    await page.getByRole('heading', { name: 'Rutinas' }).waitFor();
    await page.getByRole('button', { name: 'Ajustes' }).click();

    await page.reload();
    await page.getByText('Canción de prueba').waitFor();
    assert(true, 'la conexión se conserva al recargar');
    const stored = await page.evaluate(() => localStorage.getItem('mfh.spotify'));
    assert(stored.includes('acceso') && stored.includes('cliente-de-prueba'), 'los accesos se guardan fuera de la base de datos');

    await page.getByRole('button', { name: 'Desconectar' }).click();
    await page.getByRole('button', { name: 'Conectar con Spotify' }).waitFor();
    assert(!(await page.evaluate(() => localStorage.getItem('mfh.spotify'))).includes('acceso'), 'Desconectar borra los accesos y conserva el Client ID');

    // Plan B: Spotify no devuelve a la app instalada, sino a otro navegador sin sus datos.
    fake.redirect = false;
    await page.getByRole('button', { name: 'Conectar con Spotify' }).click();
    await page.getByRole('heading', { name: 'Spotify simulado' }).waitFor();
    const other = await browser.newContext({ ...devices['iPhone 14'], locale: 'es-ES' });
    const safari = await other.newPage();
    await safari.goto(`${APP_URL}?code=codigo-manual&state=${fake.authorize.state}`);
    await safari.getByText('Falta un paso.').waitFor();
    assert((await safari.getByLabel('Código de Spotify').inputValue()) === 'codigo-manual', 'en otro navegador, enseña el código para copiarlo');
    assert(safari.url() === `${APP_URL}#/settings`, 'y tampoco deja el código en la dirección');
    await other.close();
    await page.goto(`${APP_URL}#/settings`);
    await page.getByLabel(/Pega el código de Spotify/).fill('codigo-manual');
    await page.getByRole('button', { name: 'Terminar conexión' }).click();
    await page.getByText('Canción de prueba').waitFor();
    assert(fake.token.code === 'codigo-manual', 'pegando el código a mano también se conecta');
    await page.getByRole('button', { name: 'Desconectar' }).click();
    await page.getByRole('button', { name: 'Conectar con Spotify' }).waitFor();

    const [again] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar copia' }).click()]);
    const text = readFileSync(await again.path(), 'utf8');
    assert(!/spotify|cliente-de-prueba/i.test(text), 'nada de Spotify viaja en la copia de seguridad');
    await context.unrouteAll();
  }

  console.log('Sin conexión');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 }).catch(() => page.reload());
  await context.setOffline(true);
  await page.goto(APP_URL);
  await page.getByRole('heading', { name: 'Rutinas' }).waitFor();
  assert(true, 'la app carga sin red');
  await page.getByRole('button', { name: 'Historial', exact: true }).click();
  await page.locator('.list-item').first().waitFor();
  assert((await page.locator('.list-item').count()) === imported.workouts.length + 2, 'los datos siguen ahí sin red');
  await context.setOffline(false);

  console.log('Versión nueva');
  await page.getByRole('button', { name: 'Inicio', exact: true }).click();
  assert((await page.getByText('Hay una versión nueva').count()) === 0, 'sin cambios no avisa');
  published = true;
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await page.getByText('Hay una versión nueva').waitFor({ timeout: 20000 });
  await shot(page, 'version-nueva');
  await page.getByRole('button', { name: 'Actualizar' }).click();
  await page.getByRole('heading', { name: 'Rutinas' }).waitFor();
  assert((await page.getByText('Hay una versión nueva').count()) === 0, 'avisa de la versión nueva y la aplica con un toque');

  const real = errors.filter((e) => !/Failed to load resource|net::ERR_INTERNET_DISCONNECTED/.test(e));
  assert(real.length === 0, `sin errores en la consola${real.length ? `: ${real.join(' / ')}` : ''}`);
  console.log('\nTodo correcto.');
} catch (e) {
  await page.screenshot({ path: join(tmpdir(), `mfh-e2e-fallo-${PORT}.png`) }).catch(() => {});
  console.error(`\n${e.message}\nCaptura del fallo: ${join(tmpdir(), `mfh-e2e-fallo-${PORT}.png`)}`);
  if (errors.length) console.error(`Errores de consola:\n${errors.join('\n')}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  stopServer();
}
