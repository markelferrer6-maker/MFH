#!/usr/bin/env node
/**
 * Prueba de extremo a extremo sobre la app compilada, con tamaño de iPhone.
 *
 *   npm run build && npm run e2e
 *
 * Variables opcionales:
 *   MFH_IMPORT=/ruta/a/copia.json   usa una copia real en vez de los datos de ejemplo
 *   MFH_SHOTS=1                     guarda capturas en tests/e2e/shots/
 *   MFH_SCHEME=light                prueba con el tema claro (por defecto, oscuro)
 */
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { chromium, devices } from 'playwright';
import { sampleGpx } from './sampleGpx.mjs';

const PORT = 4179;
// La app debe funcionar en cualquier subcarpeta (el nombre del repositorio puede cambiar).
const SUBPATH = '/una-carpeta-cualquiera/';
const APP_URL = `http://localhost:${PORT}${SUBPATH}`;
const shotsDir = new URL('./shots/', import.meta.url).pathname;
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
};
// Servidor estático mínimo que publica dist/ bajo SUBPATH, como hace GitHub Pages.
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (!pathname.startsWith(SUBPATH)) return res.writeHead(404).end();
  let rel = decodeURIComponent(pathname.slice(SUBPATH.length));
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const file = normalize(join(DIST, rel));
  if (!file.startsWith(DIST)) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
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
const context = await browser.newContext({ ...devices['iPhone 14'], deviceScaleFactor: shots ? 2 : 1, locale: 'es-ES', acceptDownloads: true, colorScheme: process.env.MFH_SCHEME === 'light' ? 'light' : 'dark' });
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
  const card = page.locator('.card', { has: page.getByRole('heading', { name: routine.name, exact: true }) }).last();
  await card.getByRole('button', { name: 'Empezar' }).click();
  await page.getByRole('button', { name: 'Terminar', exact: true }).waitFor();
  const exCards = page.locator('section.ex-card');
  assert((await exCards.count()) === routine.exercises.length, `el entreno tiene los ${routine.exercises.length} ejercicios de la rutina`);
  const first = exCards.first();
  const prevText = (await first.locator('.set-prev').allTextContents()).join(' | ');
  assert(/\d/.test(prevText), `muestra la referencia de la última vez (${prevText})`);
  await shot(page, 'entreno-inicio');

  // Progresión: con los datos de ejemplo, la última vez fueron 57,5 kg × 8 y × 7 en un rango 8–10.
  if (!process.env.MFH_IMPORT) {
    const placeholders = await first.locator('.set-input').evaluateAll((els) => els.map((e) => e.placeholder));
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

  // Marcar la primera serie sin escribir: se rellena con lo sugerido y arranca el descanso.
  const checks = first.getByRole('button', { name: /Marcar hecha la serie/ });
  const inputsBefore = await first.locator('.set-input').first().inputValue();
  assert(inputsBefore === '', 'las series empiezan vacías, con la sugerencia como marcador');
  await checks.first().click();
  const filled = await first.locator('.set-input').first().inputValue();
  assert(filled !== '', `al marcar, la serie toma el valor sugerido (${filled})`);
  if (routine.exercises[0].restSeconds > 0) {
    await page.getByRole('timer').waitFor();
    assert(true, 'arranca el temporizador de descanso');
    await page.getByRole('button', { name: 'Añadir 15 segundos' }).click();
  }
  await shot(page, 'entreno-descanso');

  // Escribir un valor con coma decimal en la segunda serie y marcarla.
  if (firstExercise.type === 'weight_reps' && (await first.locator('.set-input').count()) >= 4) {
    const kg = first.locator('.set-input').nth(2);
    await kg.fill('62,5');
    await first.locator('.set-input').nth(3).fill('6');
    await first.getByRole('button', { name: /Marcar hecha la serie 2/ }).click();
    assert((await kg.inputValue()) === '62,5', 'acepta decimales con coma');
  }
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
  await Promise.race([updateRoutine.waitFor(), page.getByText('Duración').waitFor()]);
  if (await updateRoutine.count()) {
    assert(true, 'pregunta si actualizar la rutina al haber cambiado su estructura');
    await updateRoutine.click();
  }
  await page.getByText('Duración').waitFor();
  assert((await page.locator('.set-line').count()) === doneAfterReload, 'el entreno guardado solo contiene las series hechas');
  await shot(page, 'resumen');

  console.log('Historial y progreso');
  await page.getByRole('button', { name: 'Volver' }).click();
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

  console.log('Cardio');
  const gpxDir = mkdtempSync(join(tmpdir(), 'mfh-gpx-'));
  const runStart = new Date(Date.now() - 2 * 86_400_000);
  const gpx = sampleGpx({ start: runStart, km: 5, paceSec: 300, name: 'Rodaje de prueba' });
  writeFileSync(join(gpxDir, 'carrera.gpx'), gpx);
  writeFileSync(join(gpxDir, 'carrera-repetida.gpx'), gpx);
  writeFileSync(join(gpxDir, 'no-es-una-actividad.gpx'), 'hola');
  await page.getByRole('button', { name: 'Volver' }).click();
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
    await page.locator('.card', { has: page.getByRole('heading', { name: routine.name, exact: true }) }).last().getByRole('button', { name: 'Empezar' }).click();
    const bar = page.getByRole('group', { name: 'Música' });
    await bar.getByText('Canción de prueba').waitFor();
    assert((await bar.innerText()).includes('Grupo Inventado'), 'en el entreno, la barra muestra la canción y el artista');
    assert(await bar.locator('.cover img').evaluate((img) => img.complete && img.naturalWidth > 0), 'y su carátula');
    await shot(page, 'entreno-musica');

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
    const topOfBars = await page.locator('.bottom-inner > *').first().boundingBox();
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

  const real = errors.filter((e) => !/Failed to load resource|net::ERR_INTERNET_DISCONNECTED/.test(e));
  assert(real.length === 0, `sin errores en la consola${real.length ? `: ${real.join(' / ')}` : ''}`);
  console.log('\nTodo correcto.');
} catch (e) {
  await page.screenshot({ path: join(tmpdir(), 'mfh-e2e-fallo.png') }).catch(() => {});
  console.error(`\n${e.message}\nCaptura del fallo: ${join(tmpdir(), 'mfh-e2e-fallo.png')}`);
  if (errors.length) console.error(`Errores de consola:\n${errors.join('\n')}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  stopServer();
}
