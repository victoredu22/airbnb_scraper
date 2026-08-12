#!/usr/bin/env node

import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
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

function usage(message) {
  if (message) console.error(`Error: ${message}\n`);
  console.log(`Uso:
  npm run scrape -- [--checkin 2026-08-15] [--checkout 2026-08-17] [--out ./salida] [--headed]

El filtro es siempre: Temuco, Chile; alojamiento completo; 2 huéspedes; 2 noches.
Sin fechas, usa hoy en Chile y checkout dos días después.
La fecha de checkout debe ser exactamente dos días posterior a checkin.`);
  process.exit(message ? 1 : 0);
}

function parseArgs(argv) {
  const args = { headed: false, out: './salida' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') usage();
    if (arg === '--headed') {
      args.headed = true;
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

async function listingDetails(context, listingUrl) {
  const detailPage = await context.newPage();
  const photos = new Map();
  const details = { imagenes: [] };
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
    const showAll = detailPage.getByRole('button', { name: /Mostrar todas las fotos/i }).first();
    if (await showAll.count()) {
      await showAll.click({ timeout: 10_000 });
      const gallery = detailPage.getByRole('dialog').last();
      await gallery.waitFor({ state: 'visible', timeout: 10_000 });

      let previousCount = -1;
      for (let index = 0; index < 12; index += 1) {
        await capturePhotos(gallery);
        const currentCount = photos.size;
        await gallery.evaluate((element) => element.scrollBy(0, element.scrollHeight)).catch(() => undefined);
        await detailPage.waitForTimeout(300);
        if (currentCount === previousCount) break;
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
      url
    });
  }

  let nextListing = 0;
  const workers = Array.from({ length: Math.min(5, listings.length) }, async () => {
    while (nextListing < listings.length) {
      const index = nextListing++;
      const listing = listings[index];
      console.log(`Extrayendo fotos de ${index + 1}/10...`);
      const details = await listingDetails(page.context(), listing.url);
      if (details.imagenes.length) listing.imagenes = details.imagenes;
    }
  });
  await Promise.all(workers);
  return listings;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const checkin = args.checkin ?? todayInChile();
  const checkinDate = isoDate(checkin, 'checkin');
  const expectedCheckout = addDays(checkinDate, 2);
  const checkout = args.checkout ?? expectedCheckout;
  isoDate(checkout, 'checkout');
  if (checkout !== expectedCheckout) usage(`checkout debe ser ${expectedCheckout} para una estadía de dos noches seguidas`);

  const outputDir = resolve(args.out);
  await mkdir(outputDir, { recursive: true });
  const browser = await chromium.launch({ headless: !args.headed });
  const context = await browser.newContext({ locale: 'es-CL', viewport: { width: 1440, height: 1100 } });
  const page = await context.newPage();
  const url = searchUrl(checkin, checkout);

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForFunction(() => {
      const ids = [...document.querySelectorAll('a[href*="/rooms/"]')]
        .map((link) => link.getAttribute('href')?.match(/\/rooms\/(\d+)/)?.[1])
        .filter(Boolean);
      return new Set(ids).size >= 10;
    }, { timeout: 60_000 });
    const listings = await extractListings(page);
    if (listings.length < 10) {
      throw new Error(`Airbnb mostró solo ${listings.length} anuncios. Puede haber un desafío de acceso o cambios en la página.`);
    }
    const metadata = {
      ciudad: 'Temuco, Chile',
      filtro: 'Alojamiento completo, 2 huéspedes, 2 noches, límites geográficos de Temuco',
      checkin,
      checkout,
      obtenido_en_utc: new Date().toISOString(),
      criterio_ranking: 'Orden de aparición en los resultados de Airbnb',
      fuente: url,
      resultados: listings
    };
    const stem = `airbnb-temuco-${checkin}-${checkout}`;
    await writeFile(resolve(outputDir, `${stem}.json`), `${JSON.stringify(metadata, null, 2)}\n`);
    console.log(`Listo: ${listings.length} anuncios exportados.`);
    console.log(resolve(outputDir, `${stem}.json`));
  } catch (error) {
    console.error(`No se pudo obtener el ranking: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main();
