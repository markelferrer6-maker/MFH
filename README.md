# Fitness

App de entrenamiento personal: rutinas, registro de series y progreso. Es una web instalable (PWA) pensada para el iPhone. Funciona sin conexión, no tiene cuentas ni servidor y no cuesta nada.

## Qué hace

- **Rutinas** con series planificadas, descansos por ejercicio, notas y superseries.
- **Plan semanal**: qué rutina toca cada día. Inicio lo dice al abrir, y recuerda la que se quedó pendiente.
- **Entreno guiado**: un ejercicio a pantalla completa, con el peso y las repeticiones sugeridas, un botón para marcar la serie y el descanso. Alterna solo las superseries. También hay vista de lista.
- **Teclado propio** para peso y repeticiones: −/+ al paso del ejercicio, discos por lado, "Siguiente" y "Hecha".
- **Récords al momento** y **resumen al terminar**, comparado con la última vez.
- **Recuperación** (días desde que trabajaste cada músculo) y **logros** calculados de tu historial.
- **Deshacer** al borrar series o ejercicios, y **borradores**: salir de una edición sin guardar no pierde los cambios.
- **Catálogo de máquinas** de gimnasio para añadir ejercicios con un toque.
- **Fotos de cada ejercicio** (posición inicial y final) al tocar su miniatura.
- **Progresión automática** (doble progresión por serie): sugiere una repetición más o más peso al llegar al tope del rango, y avisa si llevas tres sesiones sin mejorar.
- **Calculadora de discos** y **series de calentamiento** generadas a partir de la primera serie de trabajo.
- **Calendario** de entrenos con racha de semanas y **series por grupo muscular** con figura del cuerpo.
- **Peso corporal y medidas** con gráfica y objetivo.
- **Cardio** (carrera, bici, caminata): importación de archivos GPX y TCX de Garmin Connect o Strava, recorrido, ritmo, parciales por kilómetro, desnivel, pulsaciones, marcas personales, kilómetros por semana con objetivo y control del material.
- **Historial** editable de todos los entrenos.
- **Progreso** por ejercicio: peso máximo, 1RM estimado (fórmula de Epley), volumen y récords personales.
- **Copia de seguridad** en un archivo JSON que exportas e importas cuando quieras, y **tabla CSV** con todas las series.
- **Copias automáticas** en el propio móvil (las 7 últimas, y las 5 últimas hechas justo antes de importar o recuperar) para deshacer errores. No protegen si pierdes el móvil o borras la app.

## Dónde están los datos

Solo en el dispositivo, en el almacenamiento del navegador (IndexedDB). Nada se envía a ningún servidor.

Consecuencias que conviene tener claras:

- Si borras la app de la pantalla de inicio, se borran sus datos.
- Safari y la app instalada no comparten datos. Importa siempre dentro de la app instalada.
- Exporta una copia de vez en cuando (Ajustes → Exportar copia) y guárdala fuera del móvil. La app te lo recuerda si pasan más de 7 días.

## Instalar en el iPhone

1. Abre la dirección de la app en **Safari**.
2. Pulsa **Compartir** → **Añadir a pantalla de inicio**.
3. Abre Fitness desde el icono nuevo.
4. Si tienes un archivo de copia: **Ajustes → Importar copia**.

## Limitaciones conocidas en iOS

- El aviso sonoro del descanso solo suena con la app abierta y en pantalla. Una web no puede programar una alarma con el móvil bloqueado. Por eso la app mantiene la pantalla encendida durante el entreno (se puede desactivar en Ajustes).
- El temporizador guarda la hora de fin, así que no se desajusta aunque salgas de la app y vuelvas.

## Versiones nuevas

La app busca versión nueva al volver a ella y, cuando la tiene, muestra "Hay una versión nueva · Actualizar" en las pantallas principales.

## Desarrollo

Requiere Node 22.18 o posterior.

```bash
npm install
```

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run build && npm run e2e
```

`npm run e2e` abre la app compilada en Chromium con tamaño de iPhone y recorre el flujo completo: importar, entrenar, terminar, historial, gráficas, exportar y uso sin conexión. Necesita el navegador de Playwright (`npx playwright install chromium`).

### Estructura

| Carpeta | Contenido |
|---|---|
| `src/db` | Tipos, base de datos (Dexie) y formato de copia con su validación |
| `src/domain` | Lógica pura: estadísticas, récords, construcción y cierre de entrenos |
| `src/features` | Pantallas |
| `src/ui` | Componentes compartidos: tarjeta de ejercicio, diálogos, gráficas |
| `src/import` | Conversor de datos de Hevy |
| `tests` | Pruebas unitarias y de extremo a extremo |

### Fotos de los ejercicios

Las fotos de `public/ex/` vienen de [free-exercise-db](https://github.com/yuhonas/free-exercise-db), publicado en el dominio público (Unlicense). `src/data/exerciseImages.json` relaciona cada plantilla de ejercicio de Hevy con su carpeta de fotos; `"approx": true` marca las que muestran el mismo movimiento con otro material. Para añadir o cambiar fotos, edita ese archivo y ejecuta:

```bash
python3 scripts/fetch-exercise-images.py
```

Los ejercicios creados a mano en la app no tienen foto.

### Cardio

Las actividades se importan desde Historial → Importar. `src/domain/gpx.ts` lee GPX y TCX sin dependencias; `src/domain/geo.ts` y `src/domain/cardio.ts` calculan distancia, tiempo en movimiento, desnivel, parciales y mejores tramos. Los umbrales de parada y de ruido de altitud son propios, así que tiempo en movimiento y desnivel no coinciden exactamente con los de Garmin o Strava. El formato FIT no está soportado.

El recorrido se dibuja en SVG y funciona sin conexión. "Ver sobre mapa" carga [Leaflet](https://leafletjs.com) (BSD-2-Clause) y teselas de [OpenStreetMap](https://www.openstreetmap.org/copyright) bajo demanda; las teselas no se guardan para uso sin conexión, como exige su norma de uso.

### Spotify

Con Spotify conectado en Ajustes, la pantalla de entreno muestra una barra con lo que suena y tres botones: anterior, pausa o reproducir, y siguiente (`src/ui/MusicBar.tsx`, `src/lib/spotifyPlayer.ts`). La app no reproduce nada; envía órdenes a la API web de Spotify y la música sigue sonando en la app de Spotify.

- Necesita Spotify Premium y una app de desarrollador de Spotify propia. Su *Redirect URI* es la dirección exacta de la app (Ajustes la muestra para copiarla) y su *Client ID* se pega en Ajustes: no está en el código.
- El inicio de sesión es Authorization Code con PKCE, sin servidor ni clave secreta (`src/lib/spotify.ts`).
- El Client ID y los accesos se guardan solo en `localStorage`, fuera de la base de datos: no van en las copias de seguridad.
- Mientras la barra está en pantalla se consulta a Spotify cada 5 segundos; con la app en segundo plano, no.
- Si Spotify vuelve del inicio de sesión a otro navegador y no a la app instalada, la página muestra el código para pegarlo a mano en la app.
- Las pruebas usan un Spotify simulado. Que el Spotify real acepte cada orden solo se puede comprobar en el móvil. Si la música lleva un rato en pausa, es posible que iOS haya dormido Spotify y haya que abrirlo para reanudar.

### Figura muscular

La figura de "Series por músculo" usa los trazados de [react-native-body-highlighter](https://www.npmjs.com/package/react-native-body-highlighter) (MIT, © 2022 ELABBASSI Hicham; licencia en `src/data/bodyMap.LICENSE`). `scripts/build-body-map.mjs` los extrae del paquete a `src/data/bodyMap.json`; la librería no se instala.

### Tipografía

Títulos y cifras usan [Barlow Condensed](https://www.npmjs.com/package/@fontsource/barlow-condensed) (SIL Open Font License 1.1; licencia en `src/assets/fonts/BarlowCondensed.LICENSE`), incluida en la app.

### Catálogo de máquinas

`src/data/catalog.json` es una lista de máquinas y ejercicios habituales de gimnasio (poleas, multipower, máquinas de discos, cardio) con nombre, grupo muscular, tipo y foto. Aparecen al añadir un ejercicio, debajo de los que ya tienes, y pasan a tu biblioteca la primera vez que eliges uno. Para ampliar el catálogo, añade una entrada con un `id` nuevo; si lleva `image`, vuelve a ejecutar el script de las fotos.

### Entrenador y programas

- `src/domain/coach.ts`: los consejos. Son reglas sobre los datos del móvil (sin red ni inteligencia artificial); cada una dice en qué números se basa y si la cifra sale de la OMS, del ACSM o es criterio propio.
- `src/domain/program.ts`: el creador de programas. Reparte la semana y rellena cada día por patrones de movimiento.
- `src/data/movements.ts`: qué patrón, material y grupos tiene cada ejercicio, por carpeta de fotos. Un ejercicio nuevo del catálogo debe aparecer aquí para poder proponerse (hay una prueba que lo comprueba).
- `src/data/equipment.ts`: qué equipo necesita cada ejercicio, también por carpeta de fotos. Con él se filtran las listas y el creador según el sitio donde se entrena (`src/domain/places.ts`, pantalla `#/places`). Un ejercicio nuevo del catálogo también debe aparecer aquí.
- `public/coach/`: las seis poses del personaje, un diseño original generado con Higgsfield.

### Importar desde Hevy

`scripts/hevy-to-mfh.mjs` convierte un volcado de la API de Hevy (rutinas, entrenos y plantillas de ejercicio en JSON) a un archivo de copia de MFH:

```bash
node scripts/hevy-to-mfh.mjs <carpeta-del-volcado> mfh-import.json
```

El archivo resultante contiene datos personales. `.gitignore` lo excluye; no lo subas al repositorio.

## Publicación

`.github/workflows/deploy.yml` compila, pasa las pruebas y sube el resultado a la rama `gh-pages` con cada cambio en `main`. GitHub Pages sirve esa rama: en **Settings → Pages**, origen **Deploy from a branch**, rama `gh-pages` y carpeta `/ (root)`. La rama `gh-pages` solo contiene la app compilada; no se edita a mano.

La app se sirve en `https://<usuario>.github.io/<repositorio>/`. Usa rutas relativas, así que sigue funcionando si el repositorio cambia de nombre; solo cambia la dirección, y hay que volver a instalarla en el móvil desde la nueva.
