#!/usr/bin/env node

import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, basename } from 'node:path';
import { execSync } from 'node:child_process';
import { chromium } from 'playwright';

const AIRBNB_ORIGIN = 'https://www.airbnb.cl';
const TEMUCO_SEARCH_PATH = '/s/Temuco--Araucanía/homes';
// Límites exactos del mapa compartido por el usuario en Airbnb.
const TEMUCO_BOUNDS = {
  ne_lat: '-38.730758533890786',
  ne_lng: '-72.58095843884433',
  sw_lat: '-38.74203494841109',
  sw_lng: '-72.60345583669528'
};
const DETAIL_PAUSE_MS = 1_500;

function usage(message) {
  if (message) console.error(`Error: ${message}\n`);
  console.log(`Uso:
  npm run scrape -- [--checkin 2026-08-15] [--checkout 2026-08-17] [--out ./busqueda_json] [--headed] [--push]

El filtro es siempre: Temuco, Chile; alojamiento completo; 2 huéspedes; 2 o más noches.
Sin fechas, usa hoy en Chile y checkout dos días después.
La fecha de checkout debe ser al menos dos días posterior a checkin.
--push: realiza automáticamente git add, commit y push del JSON generado.`);
  process.exit(message ? 1 : 0);
}

function parseArgs(argv) {
  const args = { headed: false, out: './busqueda_json', push: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') usage();
    if (arg === '--headed') {
      args.headed = true;
      continue;
    }
    if (arg === '--push' || arg === '--git-push') {
      args.push = true;
      continue;
    }
    if (['--checkin', '--checkout', '--out'].includes(arg)) {
      if (!argv[i + 1]) usage(`falta el valor para ${arg}`);
      args[arg.slice(2)] = argv[++i];
      continue;
    }
    usage(`opción desconocida: ${arg}`);
  }
  return args;
}

function todayInChile() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const value = Object.fromEntries(parts.filter(({ type }) => type !== 'literal').map(({ type, value }) => [type, value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function isoDate(value, name) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) usage(`${name} debe tener formato YYYY-MM-DD`);
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    usage(`${name} no es una fecha válida`);
  }
  return date;
}

function addDays(date, days) {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy.toISOString().slice(0, 10);
}

function searchUrl(checkin, checkout) {
  const url = new URL(TEMUCO_SEARCH_PATH, AIRBNB_ORIGIN);
  url.searchParams.set('tab_id', 'home_tab');
  url.searchParams.append('refinement_paths[]', '/homes');
  url.searchParams.set('place_id', 'ChIJRXcsMCUra5YRkedbUxYmorA');
  url.searchParams.set('query', 'Temuco, Araucanía');
  url.searchParams.set('date_picker_type', 'calendar');
  url.searchParams.set('checkin', checkin);
  url.searchParams.set('checkout', checkout);
  url.searchParams.set('adults', '2');
  url.searchParams.append('room_types[]', 'Entire home/apt');
  url.searchParams.set('search_type', 'user_map_move');
  url.searchParams.set('search_by_map', 'true');
  for (const [name, value] of Object.entries(TEMUCO_BOUNDS)) url.searchParams.set(name, value);
  return url.toString();
}

function roomId(href) {
  return href.match(/\/rooms\/(\d+)/)?.[1] ?? href;
}

function normalizedRoomUrl(href) {
  const url = new URL(href, AIRBNB_ORIGIN);
  return `${AIRBNB_ORIGIN}${url.pathname}`;
}

function valueFromText(text, pattern) {
  return text.match(pattern)?.[1]?.trim() ?? null;
}

function listingTitle(text) {
  // La tarjeta comienza con distintivos (p. ej. "Favorito entre huéspedes") y luego
  // "Apartamento en Temuco". Solo conservamos el nombre del alojamiento.
  return valueFromText(
    text,
    /(?:Apartamento|Condo|Alojamiento vacacional|Alojamiento|Loft|Casa de hu[eé]spedes|Casa|Cabaña|Suite) en (?:Temuco|Caut[ií]n|Araucan[ií]a|Padre las Casas)\s+(.+?)(?=\s+\d+\s+(?:habitaci[oó]n|habitaciones|cama|camas|ba[ñn]o|ba[ñn]os)\b|\s+\$)/i
  );
}

function reviewMetrics(text) {
  const rating = valueFromText(text, /Calificaci[oó]n promedio:\s*([\d.,]+)\s+de\s+5/i);
  const count = valueFromText(text, /,\s*([\d.]+)\s+rese[ñn]as?/i);
  return {
    nota_resena: rating ? Number(rating.replace(',', '.')) : null,
    cantidad_resenas: count ? Number(count.replaceAll('.', '')) : null
  };
}

function priceMetrics(text) {
  const prices = [...text.matchAll(/(?:(?:CLP\s*)?\$\s*[\d.,]+(?:\s*CLP)?)/gi)]
    .map((match) => match[0].replace(/\s+/g, ' ').trim());
  const uniquePrices = [...new Set(prices)];
  return {
    precio_fijo: uniquePrices[0] ?? null,
    precio_oferta: uniquePrices[1] ?? null
  };
}

async function roomLinkCount(page) {
  return page.locator('a[href*="/rooms/"]').evaluateAll((links) => new Set(
    links.map((link) => link.getAttribute('href')?.match(/\/rooms\/(\d+)/)?.[1]).filter(Boolean)
  ).size).catch(() => 0);
}

async function waitForSearchResults(page) {
  // La lista se hidrata después de domcontentloaded y puede requerir scroll
  // para que Airbnb materialice todos los alojamientos del mapa.
  await page.waitForFunction(() => document.querySelectorAll('body').length > 0, { timeout: 30_000 });
  const started = Date.now();
  let count = 0;
  while (Date.now() - started < 90_000) {
    count = await roomLinkCount(page);
    if (count >= 10) return count;
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => undefined);
    await page.waitForTimeout(1_500);
    await page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
    await page.waitForTimeout(1_000);
  }
  return roomLinkCount(page);
}

function normalizePhotoUrl(value) {
  const url = new URL(value, AIRBNB_ORIGIN);
  url.searchParams.set('im_w', '1200');
  return url;
}

async function cardImageUrls(card) {
  const urls = await card.locator('img').evaluateAll((images) => images
    .map((image) => image.currentSrc || image.getAttribute('src'))
    .filter((url) => url && url.includes('/pictures/hosting/') && !url.startsWith('data:'))
  ).catch(() => []);
  return [...new Set(urls.map((url) => normalizePhotoUrl(url).toString()))]
    .map((url, id) => ({ id, url }));
}

async function ultimasResenas(page, limit = 5) {
  const titles = page.locator('[role="listitem"] div[id^="review_"][id$="_title"]');
  await titles.first().waitFor({ state: 'attached', timeout: 8_000 }).catch(() => undefined);
  return page.evaluate((maxReviews) => {
    const normalize = (value) => value.replace(/\s+/g, ' ').trim();
    const punctuation = new Set([',', '·']);
    const datePattern = /^(?:hace\s+.+|(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\s+de\s+\d{4})$/i;
    const cards = [...document.querySelectorAll('[role="listitem"]')]
      .filter((card) => card.querySelector('div[id^="review_"][id$="_title"]'))
      .slice(0, maxReviews);

    return cards.map((card) => {
      const titleNode = card.querySelector('div[id^="review_"][id$="_title"]');
      const heading = titleNode.querySelector('h3');
      const lines = card.innerText.split('\n').map(normalize).filter(Boolean);
      const ratingIndex = lines.findIndex((line) => /^Calificación:/i.test(line));
      const ratingMatch = lines[ratingIndex]?.match(/([\d.,]+)\s+estrellas?/i);
      const dateIndex = lines.findIndex((line, index) => index > ratingIndex && datePattern.test(line));
      const contextIndex = lines.findIndex((line, index) => (
        index > dateIndex && !punctuation.has(line) && !datePattern.test(line) &&
        !/^Mostrar (?:más|menos)$/i.test(line)
      ));
      const commentStart = contextIndex >= 0 ? contextIndex + 1 : Math.max(ratingIndex + 1, 0);
      const fallbackComment = lines.slice(commentStart)
        .filter((line) => !punctuation.has(line) && !/^Mostrar (?:más|menos)$/i.test(line))
        .join(' ');
      const commentNode = [...card.querySelectorAll('div[style*="line-height"]')]
        .find((node) => node.querySelector('span') && !node.querySelector('button'));

      return {
        nombre: heading ? normalize(heading.innerText) : null,
        perfil_url: card.querySelector('a[href*="/users/profile/"]')?.href ?? null,
        calificacion: ratingMatch ? Number(ratingMatch[1].replace(',', '.')) : null,
        fecha: dateIndex >= 0 ? lines[dateIndex] : null,
        contexto_estadia: contextIndex >= 0 ? lines[contextIndex] : null,
        comentario: normalize(commentNode?.textContent || fallbackComment) || null
      };
    });
  }, limit);
}

async function listingDetails(context, listingUrl) {
  const detailPage = await context.newPage();
  const photos = new Map();
  const details = { imagenes: [], ultimas_resenas: [] };
  const capturePhotos = async (scope) => {
    const urls = await scope.locator('img').evaluateAll((images) => images
      .map((image) => image.currentSrc || image.getAttribute('src'))
      .filter((url) => url && url.includes('/pictures/hosting/') && !url.startsWith('data:'))
    ).catch(() => []);
    for (const value of urls) {
      const normalized = normalizePhotoUrl(value);
      photos.set(normalized.pathname, normalized.toString());
    }
  };

  try {
    await detailPage.goto(listingUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await detailPage.locator('h1').first().waitFor({ state: 'visible', timeout: 30_000 });
    details.ultimas_resenas = await ultimasResenas(detailPage);
    await detailPage.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
    await detailPage.waitForTimeout(300);
    const showAll = detailPage.getByRole('button', { name: /Mostrar todas las fotos/i }).first();
    if (await showAll.count()) {
      await showAll.click({ timeout: 10_000 });
      const gallery = detailPage.getByRole('dialog').last();
      await gallery.waitFor({ state: 'visible', timeout: 10_000 });

      let previousCount = -1;
      let unchangedRounds = 0;
      for (let index = 0; index < 30; index += 1) {
        await capturePhotos(gallery);
        const currentCount = photos.size;
        const scrollState = await gallery.evaluate((element) => ({
          before: element.scrollTop,
          height: element.scrollHeight,
          viewport: element.clientHeight
        })).catch(() => ({ before: 0, height: 0, viewport: 0 }));
        await gallery.evaluate((element) => element.scrollBy(0, Math.max(element.clientHeight * 0.85, 600))).catch(() => undefined);
        await detailPage.waitForTimeout(700);
        const after = await gallery.evaluate((element) => element.scrollTop).catch(() => scrollState.before);
        if (currentCount === previousCount && after === scrollState.before) unchangedRounds += 1;
        else unchangedRounds = 0;
        if (unchangedRounds >= 2 || (scrollState.height > 0 && after + scrollState.viewport >= scrollState.height - 4)) {
          await capturePhotos(gallery);
          break;
        }
        previousCount = currentCount;
      }
      await detailPage.keyboard.press('Escape');
    }

  } catch (error) {
    console.warn(`No se pudo leer el detalle de ${listingUrl}: ${error.message}`);
  } finally {
    details.imagenes = [...photos.values()].map((url, id) => ({ id, url }));
    await detailPage.close();
  }
  return details;
}

async function extractListings(page) {
  const links = page.locator('a[href*="/rooms/"]');
  const count = await links.count();
  const seen = new Set();
  const listings = [];

  for (let i = 0; i < count && listings.length < 10; i += 1) {
    const link = links.nth(i);
    const href = await link.getAttribute('href').catch(() => null);
    if (!href || seen.has(roomId(href))) continue;
    seen.add(roomId(href));

    const card = link.locator('xpath=ancestor::*[@itemprop="itemListElement"][1]');
    const source = (await card.count()) ? card : link;
    const text = (await source.innerText()).replace(/\s+/g, ' ').trim();
    const imageAlt = await source.locator('img').first().getAttribute('alt').catch(() => null);
    const { nota_resena, cantidad_resenas } = reviewMetrics(text);
    const { precio_fijo, precio_oferta } = priceMetrics(text);
    const url = normalizedRoomUrl(href);
    listings.push({
      rank_airbnb: listings.length + 1,
      id_anuncio: roomId(href),
      titulo: listingTitle(text) || imageAlt || null,
      es_superanfitrion: /Superanfitri[oó]n/i.test(text),
      es_favorito_entre_huespedes: /Favorito entre hu[eé]spedes/i.test(text),
      nota_resena,
      cantidad_resenas,
      precio_fijo,
      precio_oferta,
      imagenes: await cardImageUrls(source),
      ultimas_resenas: [],
      total_imagenes: 0,
      total_resenas: 0,
      url
    });
  }

  for (let index = 0; index < listings.length; index += 1) {
    const listing = listings[index];
    console.log(`[${index + 1}/${listings.length}] Abriendo ${listing.id_anuncio}: fotos y 5 reseñas...`);
    const details = await listingDetails(page.context(), listing.url);
    if (details.imagenes.length) listing.imagenes = details.imagenes;
    listing.ultimas_resenas = details.ultimas_resenas;
    listing.total_imagenes = listing.imagenes.length;
    listing.total_resenas = listing.ultimas_resenas.length;
    console.log(`[${index + 1}/${listings.length}] ${listing.id_anuncio}: ${listing.total_imagenes} fotos, ${listing.total_resenas} reseñas guardadas.`);
    if (index < listings.length - 1) {
      console.log(`Pausa de ${DETAIL_PAUSE_MS / 1000}s antes del siguiente anuncio...`);
      await page.waitForTimeout(DETAIL_PAUSE_MS);
    }
  }
  return listings;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const checkin = args.checkin ?? todayInChile();
  const checkinDate = isoDate(checkin, 'checkin');
  const minCheckout = addDays(checkinDate, 2);
  const checkout = args.checkout ?? minCheckout;
  const checkoutDate = isoDate(checkout, 'checkout');

  const diffNights = Math.round((checkoutDate - checkinDate) / (1000 * 60 * 60 * 24));
  if (diffNights < 2) {
    usage(`la fecha de checkout debe ser al menos 2 días posterior a checkin (mínimo: ${minCheckout})`);
  }

  const outputDir = resolve(args.out);
  await mkdir(outputDir, { recursive: true });
  const browser = await chromium.launch({ headless: !args.headed });
  const context = await browser.newContext({ locale: 'es-CL', viewport: { width: 1440, height: 1100 } });
  const page = await context.newPage();
  const url = searchUrl(checkin, checkout);

  try {
    console.log(`Buscando alojamientos para ${checkin} → ${checkout}...`);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const availableResults = await waitForSearchResults(page);
    console.log(`Resultados detectados: ${availableResults}. Preparando los primeros 10...`);
    const listings = await extractListings(page);
    if (listings.length < 10) {
      const title = await page.title().catch(() => '');
      const bodyPreview = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400);
      await page.screenshot({ path: resolve(outputDir, 'airbnb-temuco-diagnostico.png'), fullPage: false }).catch(() => undefined);
      throw new Error(`Airbnb mostró ${listings.length} anuncios (se detectaron ${availableResults}). ` +
        `Puede deberse a disponibilidad, carga incompleta o un desafío de acceso. ` +
        `Título: ${title || '(sin título)'}. Texto: ${bodyPreview || '(vacío)'}`);
    }
    const metadata = {
      ciudad: 'Temuco, Chile',
      filtro: `Alojamiento completo, 2 huéspedes, ${diffNights} noches, límites geográficos de Temuco`,
      checkin,
      checkout,
      obtenido_en_utc: new Date().toISOString(),
      criterio_ranking: 'Orden de aparición en los resultados de Airbnb',
      fuente: url,
      resultados: listings
    };
    const stem = `airbnb-temuco-${checkin}-${checkout}`;
    const targetFile = resolve(outputDir, `${stem}.json`);
    await writeFile(targetFile, `${JSON.stringify(metadata, null, 2)}\n`);
    console.log(`Listo: ${listings.length} anuncios exportados.`);
    console.log(targetFile);

    if (args.push) {
      gitPushFile(targetFile);
    }
  } catch (error) {
    console.error(`No se pudo obtener el ranking: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

function gitPushFile(filePath) {
  try {
    console.log(`\n📤 Subiendo ${filePath} al repositorio Git...`);
    execSync(`git add -f "${filePath}"`, { stdio: 'inherit' });
    const filename = basename(filePath);
    const commitMsg = `chore(data): actualizar reporte ${filename}`;
    execSync(`git commit -m "${commitMsg}"`, { stdio: 'inherit' });
    execSync('git push', { stdio: 'inherit' });
    console.log('✅ Archivo subido exitosamente a Git.');
  } catch (err) {
    console.error(`⚠️ Error en git add/commit/push: ${err.message}`);
  }
}

main();
