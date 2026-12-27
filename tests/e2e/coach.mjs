#!/usr/bin/env node
/**
 * Prueba de extremo a extremo del entrenador y del creador de programas, sobre dist/.
 *   npm run build && node tests/e2e/coach.mjs      (MFH_SHOTS=1 guarda capturas)
 */
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { chromium, devices } from 'playwright';

const PORT = Number(process.env.MFH_PORT ?? 4180);
const APP_URL = `http://localhost:${PORT}/app/`;
const DIST = new URL('../../dist/', import.meta.url).pathname;
const shotsDir = process.env.MFH_SHOTS_DIR ?? new URL('./shots/coach/', import.meta.url).pathname;
const shots = process.env.MFH_SHOTS === '1';
if (shots) mkdirSync(shotsDir, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };

/* ---------- Datos inventados: cinco semanas, banca estancada, curl muy cargado, sin pierna ---------- */
function sample() {
  const at = (n) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    d.setHours(0, 5, 0, 0);
    return d.toISOString();
  };
  const p = { repMin: 8, repMax: 10, increment: 2.5 };
  const ex = (exerciseId, weightKg, reps) => ({ exerciseId, restSeconds: 60, progression: p, sets: [1, 2, 3].map(() => ({ type: 'normal', weightKg, reps, done: true })) });
  const days = [34, 32, 30, 27, 25, 23, 20, 18, 16, 13, 11, 9, 6, 4, 2];
  const slot = (exerciseId, weightKg) => ({ exerciseId, restSeconds: 60, progression: p, sets: [1, 2, 3].map(() => ({ type: 'normal', weightKg, reps: 8 })) });
  return {
    app: 'mfh',
    version: 1,
    exportedAt: at(0),
    exercises: [
      { id: 'press', name: 'Press de Banca (Barra)', muscle: 'Pecho', type: 'weight_reps', hevyTemplateId: '79D0BB3A' },
      { id: 'remo', name: 'Remo en Polea', muscle: 'Espalda alta', type: 'weight_reps', catalogId: 'remo-polea' },
      { id: 'curl', name: 'Curl con Mancuernas', muscle: 'Bíceps', type: 'weight_reps', catalogId: 'curl-mancuernas' },
    ],
    routines: [{ id: 'torso', name: 'TORSO', order: 0, updatedAt: at(40), exercises: [slot('press', 80), slot('remo', 60), slot('curl', 20)] }],
    workouts: days.map((n, i) => ({ id: `w${n}`, routineId: 'torso', name: 'TORSO', startedAt: at(n), finishedAt: at(n), status: 'done', exercises: [ex('press', 80, 9), ex('remo', 50 + i, 9), ex('curl', 20, i > 11 ? 6 : 8)] })),
    settings: [],
  };
}

let step = 0;
function assert(cond, msg) {
  if (!cond) throw new Error(`FALLO: ${msg}`);
  console.log(`  ✓ ${msg}`);
}
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (!pathname.startsWith('/app/')) return res.writeHead(404).end();
  let rel = decodeURIComponent(pathname.slice(5));
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const file = normalize(join(DIST, rel));
  if (!file.startsWith(DIST)) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(PORT, r));
const browser = await chromium.launch();
const errors = [];
let failed = false;
let page;
try {
  const context = await browser.newContext({ ...devices['iPhone 14'], defaultBrowserType: undefined, locale: 'es-ES' });
  await context.addInitScript(() => localStorage.setItem('mfh.installHint', 'off'));
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const shot = async (name, fullPage = false) => {
    if (!shots) return;
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(shotsDir, `${String(++step).padStart(2, '0')}-${name}.png`), fullPage });
  };
  const button = (name, exact = true) => page.getByRole('button', { name, exact });
  const card = page.locator('.coach-card');
  /** Lee la base de datos de la app directamente. */
  const read = (store) =>
    page.evaluate(
      (s) =>
        new Promise((resolve, reject) => {
          const open = indexedDB.open('mfh');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const q = open.result.transaction(s).objectStore(s).getAll();
            q.onsuccess = () => (open.result.close(), resolve(q.result));
            q.onerror = () => reject(q.error);
          };
        }),
      store,
    );

  console.log('Primera vez');
  await page.goto(APP_URL);
  await card.getByText('Empezamos cuando quieras').waitFor();
  assert(await card.getByRole('button', { name: 'Crear mi programa' }).isVisible(), 'sin datos, ofrece crear un programa');
  await shot('inicio-vacio');

  console.log('Con historial');
  await button('Ajustes').click();
  await page.getByLabel('Archivo de copia').setInputFiles({ name: 'copia.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample())) });
  await page.getByText(/^Importado/).waitFor();
  await button('Inicio').click();
  await card.getByRole('heading').waitFor();
  const seen = [];
  await page.waitForFunction(() => /muy cargado|Hoy conviene|salvar/.test(document.querySelector('.coach-card h2')?.textContent ?? ''));
  assert((await page.locator('.coach-card').count()) === 1, `Inicio muestra un solo consejo: ${await card.getByRole('heading').innerText()}`);
  await shot('inicio');
  await button('Hablar con Leo').click();
  await page.locator('.coach-tip').first().waitFor();
  seen.push(...(await page.locator('.coach-tip h2').allTextContents()));
  assert(seen.includes('Vas muy cargado en Curl con Mancuernas'), 'detecta el peso demasiado alto');
  assert(seen.includes('No avanzas en Press de Banca (Barra)'), 'detecta el estancamiento');
  assert(seen.some((t) => /isquios y glúteos/.test(t)), 'detecta que falta pierna');
  await shot('entrenador', true);

  for (const q of ['¿Qué hago hoy?', '¿Cómo voy?', '¿Qué me falta?', '¿Dónde estoy estancado?']) {
    await button(q).click();
    await page.waitForFunction((t) => document.querySelector('.coach-questions [aria-pressed=true]')?.textContent === t, q);
    assert((await page.locator('.coach-stage .coach-bubble').innerText()).length > 20, `responde a «${q}»`);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: page.viewportSize().height });
      const out = await page.evaluate(() => {
        const bubble = document.querySelector('.coach-stage .coach-bubble');
        const edge = bubble.getBoundingClientRect().right - parseFloat(getComputedStyle(bubble).paddingRight) + 1;
        return [...bubble.querySelectorAll('dt, dd, p, .btn')].filter((e) => e.getBoundingClientRect().right > edge || e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent);
      });
      assert(out.length === 0, `la respuesta cabe en el bocadillo a ${width} px ${out.join(' | ')}`);
    }
    if (q === '¿Qué me falta?' || q === '¿Cómo voy?') await shot(q.replace(/\W/g, ''));
  }

  console.log('Aplicar y descartar');
  const stall = page.locator('.coach-tip', { hasText: 'No avanzas en Press de Banca (Barra)' });
  await stall.getByRole('button', { name: 'Bajar a 70 kg' }).click();
  await page.getByText('La próxima vez, 70 kg × 8').waitFor();
  await stall.waitFor({ state: 'detached' });
  await button('Deshacer').click();
  await stall.waitFor();
  assert(true, 'aplicar un consejo se puede deshacer');
  await stall.getByRole('button', { name: 'Bajar a 70 kg' }).click();
  await stall.waitFor({ state: 'detached' });
  const curl = page.locator('.coach-tip', { hasText: 'Vas muy cargado' });
  await curl.getByRole('button', { name: /^Descartar/ }).click();
  await curl.waitFor({ state: 'detached' });
  await page.reload();
  await page.locator('.coach-tip').first().waitFor();
  assert((await curl.count()) + (await stall.count()) === 0, 'lo aplicado y lo descartado no vuelven al recargar');

  console.log('Crear un programa');
  const before = await read('routines');
  await button('Créame un programa').click();
  await page.getByRole('heading', { name: 'Días por semana' }).waitFor();
  await shot('preguntas', true);
  const pick = (group, name) => page.getByRole('group', { name: group }).getByRole('button', { name, exact: true }).click();
  await pick('Días por semana', '4');
  await pick('Minutos por sesión', '60');
  await pick('¿Algo que priorizar?', 'Espalda');
  await pick('¿Algo que evitar?', 'Peso muerto y similares');
  await button('Crear programa').click();
  await page.locator('.program-day').first().waitFor();
  assert((await page.locator('.program-day').count()) === 4, 'propone cuatro días');
  assert((await page.locator('.program-item', { hasText: 'Press de Banca (Barra)' }).count()) >= 1, 'usa los ejercicios que ya se hacen');
  assert((await page.getByText('Peso Muerto').count()) === 0, 'respeta lo que se quiere evitar');
  await shot('programa', true);
  const items = page.locator('.program-day').first().locator('.program-item');
  const count = await items.count();
  const old = await items.nth(1).locator('.title').innerText();
  await items.nth(1).getByRole('button', { name: /^Cambiar/ }).click();
  await shot('cambiar');
  const replacement = await page.getByRole('dialog').locator('.list-item .title').first().innerText();
  await page.getByRole('dialog').locator('.list-item').first().click();
  assert((await items.nth(1).locator('.title').innerText()) === replacement && replacement !== old, `cambia ${old} por ${replacement}`);
  await items.last().getByRole('button', { name: /^Quitar/ }).click();
  await page.waitForFunction((n) => document.querySelector('.program-day').querySelectorAll('.program-item').length === n, count - 1);
  await button('Guardar 4 rutinas').dblclick();
  await page.getByText('4 rutinas nuevas').waitFor();
  await shot('guardado');
  const after = await read('routines');
  assert(after.length === before.length + 4, 'guarda cuatro rutinas, aunque se toque dos veces');
  assert(JSON.stringify(after.find((r) => r.id === 'torso')) === JSON.stringify(before[0]), 'la rutina que ya había sigue intacta');
  const known = new Set((await read('exercises')).map((e) => e.id));
  assert(after.every((r) => r.exercises.every((e) => known.has(e.exerciseId))), 'todos los ejercicios están en la biblioteca');
  await button('Usar este plan semanal').click();
  await page.getByText('Plan semanal actualizado').waitFor();
  const planOf = async () => (await read('settings')).find((s) => s.key === 'weekPlan')?.value ?? null;
  assert((await planOf()).filter(Boolean).length === 4, 'el plan semanal queda repartido');
  await button('Deshacer').click();
  await page.waitForFunction(() => !document.querySelector('.toast'));
  assert((await planOf()) === null, 'y se puede deshacer');
  await shot('inicio-rutinas', true);

  console.log('Sitios y equipo');
  const dialog = page.getByRole('dialog');
  const placesOf = async () => (await read('settings')).find((s) => s.key === 'places')?.value ?? null;
  const newPlace = async (name) => {
    await button('Nuevo sitio').click();
    await dialog.getByRole('textbox').fill(name);
    await dialog.getByRole('button', { name: 'Crear' }).click();
    await page.getByRole('heading', { name, exact: true }).waitFor();
  };
  await button('Créame un programa').click();
  await newPlace('Gimnasio');
  await button('Marcar todo lo que he usado').click();
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="Lo que ya has usado"] [aria-pressed=false]').length === 0);
  assert((await page.getByRole('group', { name: 'Lo que ya has usado' }).getByRole('button').count()) === 5, 'saca del historial el equipo usado: barra, banco, soportes, polea de remo y mancuernas');
  await shot('sitio-usado');
  await button('Listo').click();
  await page.getByRole('heading', { name: '¿Dónde entrenas?' }).waitFor();
  assert(await page.getByRole('group', { name: 'Días por semana' }).getByRole('button', { name: '4' }).getAttribute('aria-pressed') === 'true', 'al volver recuerda las respuestas');
  await newPlace('Local');
  for (const x of ['Barra y discos', 'Banco', 'Barra de dominadas', 'Saco de boxeo', 'Polea regulable o suelta']) await page.getByRole('button', { name: new RegExp(`^${x}\\s*\\d*$`) }).click();
  await page.getByText('Sin soportes no te propongo').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.chip.pick[aria-pressed=true]').length === 5);
  assert((await placesOf()).list.at(-1).equipment.length === 5, 'guarda el equipo con cada toque');
  await shot('sitio-local', true);
  await button('Listo').click();
  await page.getByText(/^Solo usaré lo que hay en Local/).waitFor();
  await pick('¿Algo que evitar?', 'Peso muerto y similares');
  await pick('¿Acabar con cardio?', 'Sí');
  await shot('preguntas-local', true);
  await button('Crear programa').click();
  await page.getByText('Todo se puede hacer en Local').waitFor();
  const proposed = await page.locator('.program-item .title').allTextContents();
  assert(!proposed.some((t) => /Mancuerna|Máquina|Prensa|Press de Banca|Remo en Polea/.test(t)), `solo propone lo que hay: ${[...new Set(proposed)].join(', ')}`);
  assert(proposed.filter((t) => t === 'Saco de Boxeo').length === 4, 'acaba cada día con el saco');
  await shot('programa-local', true);
  await items.nth(1).getByRole('button', { name: /^Cambiar/ }).click();
  const options = await dialog.locator('.list-item .title').allTextContents();
  assert(options.length > 0 && !options.some((t) => /Mancuerna|Máquina/.test(t)), 'las alternativas también son de ese sitio');
  await dialog.locator('.list-item').first().click();
  await button('Guardar 4 rutinas').click();
  await page.getByText('4 rutinas nuevas').waitFor();
  await button('Ahora no').click();
  assert((await read('routines')).filter((r) => r.name.endsWith('· Local')).length === 4, 'las rutinas llevan el nombre del sitio');

  await button('Nueva rutina').click();
  await button('Añadir ejercicio').click();
  await button('Solo lo de Local').waitFor();
  const listed = async () => dialog.locator('.list-item .title').allTextContents();
  const few = await listed();
  assert(!few.includes('Curl con Mancuernas') && few.includes('Curl de Bíceps (Barra)'), 'al montar una rutina a mano sale solo lo del sitio');
  await shot('filtro-local');
  await button('Solo lo de Local').click();
  assert((await listed()).includes('Curl con Mancuernas') && (await listed()).length > few.length, 'y se puede ver todo');
  await button('Cambiar').click();
  await button('Gimnasio').click();
  await button('Solo lo de Gimnasio').waitFor();
  assert((await listed()).includes('Curl con Mancuernas') && !(await listed()).includes('Saco de Boxeo'), 'se cambia de sitio sin salir de la lista');
  await dialog.locator('.list-item', { hasText: 'Curl con Mancuernas' }).click();
  await button('Volver').click();
  await button('Salir sin guardar').click();
  await page.getByRole('heading', { name: 'Rutinas' }).waitFor();

  await page.goto(`${APP_URL}#/places`);
  await button('Editar Local').click();
  await button('Borrar sitio').click();
  await page.getByText('Local borrado').waitFor();
  assert((await placesOf()).list.length === 1, 'borra un sitio');
  await button('Deshacer').click();
  await button('Editar Local').waitFor();
  assert((await placesOf()).list.length === 2, 'y se puede deshacer');
  await page.getByRole('button', { name: /^Local/ }).click();
  await page.waitForFunction(() => document.querySelector('.place-pick[aria-pressed=true]')?.textContent.startsWith('Local'));
  await shot('sitios');
  await page.goto(`${APP_URL}#/`);

  console.log('Entrenar');
  await button('Empezar TORSO').click();
  await page.locator('section.guided').waitFor();
  assert(/70/.test(await page.locator('.guided-value').first().innerText()), 'el peso propuesto por el entrenador es el de hoy');
  await button('Quitar 1 Reps').click();
  await button('Serie hecha').click();
  await page.locator('.coach-line').getByText('En la siguiente prueba con 67,5 kg').waitFor();
  assert(true, 'comenta la serie cuando se queda corto');
  const main = await button('Serie hecha').boundingBox();
  const line = await page.locator('.coach-line').boundingBox();
  assert(line.y + line.height <= main.y && main.y + main.height <= page.viewportSize().height, 'el comentario no tapa el botón');
  await shot('entreno');
  await button('Serie hecha').click();
  await page.waitForFunction(() => document.querySelector('.workout-progress')?.getAttribute('aria-label')?.startsWith('2 '));
  await button('Ver la lista completa').click();
  await page.getByRole('button', { name: 'Opciones de Curl con Mancuernas' }).click();
  await button('Sustituir por otro ejercicio').click();
  await button('Solo lo de Local').waitFor();
  const swaps = await listed();
  assert(swaps.length > 0 && !swaps.some((t) => /Mancuerna|Máquina/.test(t)), `a mitad del entreno, los cambios son de ese sitio: ${swaps.join(', ')}`);
  await dialog.getByRole('button', { name: 'Cerrar' }).click();
  await button('Terminar').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Terminar', exact: true }).click();
  const keep = button('Dejarla como estaba');
  await Promise.race([keep.waitFor(), page.getByText('kg movidos').waitFor()]);
  if (await keep.count()) await keep.click();
  await card.getByRole('heading').waitFor();
  assert(true, `al terminar opina: ${(await card.innerText()).replace(/\s+/g, ' ')}`);
  await page.waitForTimeout(900);
  await shot('resumen');
  await button('Listo').click();

  console.log('Ajustes y sin conexión');
  await button('Ajustes').click();
  await button('Leo').click();
  await page.getByRole('textbox', { name: 'Nombre del entrenador' }).fill('Max');
  await button('Guardar').click();
  await page.getByText('Mostrar a Max').waitFor();
  await page.getByText('Mostrar a Max').scrollIntoViewIfNeeded();
  await shot('ajustes');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 }).catch(() => page.reload());
  await context.setOffline(true);
  await page.goto(`${APP_URL}#/coach`);
  await page.reload();
  await page.getByRole('heading', { name: 'Max', level: 1 }).waitFor();
  assert(await page.locator('.coach-fig img').evaluate((i) => i.decode().then(() => i.naturalWidth > 0)), 'el entrenador funciona sin red, con su imagen');
  await context.setOffline(false);
  await page.goto(`${APP_URL}#/settings`);
  await page.getByLabel(/Mostrar a Max/).click();
  await button('Inicio').click();
  await page.getByRole('heading', { name: 'Rutinas' }).waitFor();
  await page.waitForTimeout(300);
  assert((await card.count()) === 0, 'se puede ocultar del todo');

  // Nada se sale por los lados en un móvil estrecho.
  await page.setViewportSize({ width: 320, height: 640 });
  const placeId = (await placesOf()).list[0].id;
  for (const route of ['coach', 'program', 'places', `places/${placeId}`]) {
    await page.goto(`${APP_URL}#/${route}`);
    await page.locator(route.startsWith('places') ? '.place-pick, .place-count' : '.coach-stage').first().waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `«${route}» cabe en 320 px`);
    await shot(`estrecho-${route.split('/').length > 1 ? 'sitio' : route}`);
  }
  const real = errors.filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e));
  assert(real.length === 0, `sin errores en la consola ${real.join(' | ')}`);
  console.log('\nTodo correcto.');
} catch (e) {
  failed = true;
  console.error(`\n${e.message}`);
  if (page && shots) await page.screenshot({ path: join(shotsDir, 'zz-fallo.png') }).catch(() => {});
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
