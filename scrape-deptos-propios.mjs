#!/usr/bin/env node

import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, basename } from 'node:path';
import { execSync } from 'node:child_process';
import { chromium } from 'playwright';

const AIRBNB_ORIGIN = 'https://www.airbnb.cl';
const DEPARTAMENTOS = [
  { nombre_referencia: 'depto-huellas-5', url: 'https://www.airbnb.cl/rooms/1466957756186656359' },
  { nombre_referencia: 'depto-huellas-6', url: 'https://www.airbnb.cl/h/deptohuellas6' },
  { nombre_referencia: 'depto-huellas-4', url: 'https://www.airbnb.cl/h/deptohuellas4' },
  { nombre_referencia: 'depto-huellas-3', url: 'https://www.airbnb.cl/h/deptohuellas3' },
  { nombre_referencia: 'depto-huellas-1', url: 'https://www.airbnb.cl/h/deptohuellas1' },
  { nombre_referencia: 'depto-huellas-5-alias', url: 'https://www.airbnb.cl/h/deptohuellas5' }
];

function parseArgs(argv) {
  const args = { out: './propios_json', headed: false, push: false, checkin: null, nights: 2 };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--headed') args.headed = true;
    else if (argv[index] === '--push' || argv[index] === '--git-push') args.push = true;
    else if (argv[index] === '--out' && argv[index + 1]) args.out = argv[++index];
    else if (argv[index] === '--checkin' && /^\d{4}-\d{2}-\d{2}$/.test(argv[index + 1] || '')) args.checkin = argv[++index];
    else if (argv[index] === '--nights' && Number(argv[index + 1]) > 0) args.nights = Number(argv[++index]);
    else if (argv[index] === '--help' || argv[index] === '-h') {
      console.log('Uso: npm run scrape:propios -- [--checkin AAAA-MM-DD] [--nights 2] [--out ./propios_json] [--headed] [--push]');
      process.exit(0);
    } else throw new Error(`Opción desconocida: ${argv[index]}`);
  }
  return args;
}

function normalizedText(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function firstNumber(text, expression) {
  const value = text.match(expression)?.[1];
  return value ? Number(value) : null;
}

function addDays(date, days) {
  const result = new Date(`${date}T12:00:00`);
  result.setDate(result.getDate() + days);
  return result.toISOString().slice(0, 10);
}

function defaultCheckin() {
  return addDays(new Date().toISOString().slice(0, 10), 21);
}

function formatClp(amount) {
  return `$${new Intl.NumberFormat('es-CL').format(Math.round(amount))} CLP`;
}

function precioPorNoche(text) {
  const price = '(?:CLP\\s*)?\\$\\s*[\\d.,]+(?:\\s*CLP)?';
  const match = text.match(new RegExp(`(${price})\\s*por\\s*(\\d+)\\s*noches?`, 'i'));
  if (!match) return null;
  const total = Number(match[1].replace(/[^\d]/g, ''));
  const nights = Number(match[2]);
  if (!total || !nights) return null;
  return { precio_por_noche: formatClp(total / nights), precio_estadia: match[1].replace(/\s+/g, ' ').trim(), noches: nights };
}

function urlConFechas(url, checkin, nights) {
  const listingUrl = new URL(url, AIRBNB_ORIGIN);
  listingUrl.searchParams.set('check_in', checkin);
  listingUrl.searchParams.set('check_out', addDays(checkin, nights));
  listingUrl.searchParams.set('adults', '2');
  return listingUrl.toString();
}

function normalizePhotoUrl(value) {
  const url = new URL(value, AIRBNB_ORIGIN);
  url.searchParams.set('im_w', '1200');
  return url;
}

async function fotosAlojamiento(page) {
  const photos = new Map();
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

  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => undefined);
  await page.waitForTimeout(300);
  await capturePhotos(page);
  const showAll = page.getByRole('button', { name: /Mostrar todas las fotos/i }).first();
  if (!(await showAll.count())) return [...photos.values()].map((url, id) => ({ id, url }));

  try {
    await showAll.click({ timeout: 10_000 });
    const gallery = page.getByRole('dialog').last();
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
      await page.waitForTimeout(700);
      const after = await gallery.evaluate((element) => element.scrollTop).catch(() => scrollState.before);
      if (currentCount === previousCount && after === scrollState.before) unchangedRounds += 1;
      else unchangedRounds = 0;
      if (unchangedRounds >= 2 || (scrollState.height > 0 && after + scrollState.viewport >= scrollState.height - 4)) {
        await capturePhotos(gallery);
        break;
      }
      previousCount = currentCount;
    }
  } catch (error) {
    console.warn(`No se pudieron leer todas las fotos: ${error.message}`);
  } finally {
    await page.keyboard.press('Escape').catch(() => undefined);
  }
  return [...photos.values()].map((url, id) => ({ id, url }));
}

function parseStructuredData(values) {
  const records = [];
  const visit = (value) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') {
      records.push(value);
      Object.values(value).forEach(visit);
    }
  };
  values.forEach((value) => {
    try { visit(JSON.parse(value)); } catch { /* Script sin JSON estructurado. */ }
  });
  return records.find((record) => {
    const type = Array.isArray(record['@type']) ? record['@type'] : [record['@type']];
    return type.some((item) => /LodgingBusiness|Accommodation|Hotel/i.test(String(item)));
  }) ?? {};
}

function cleanAmenityLines(text) {
  const ignored = new Set(['Servicios', 'Cerrar', 'Mostrar menos', 'Mostrar más']);
  return [...new Set(text.split('\n').map(normalizedText).filter((line) => line && !ignored.has(line) && line.length <= 90))];
}

async function amenidades(page) {
  const button = page.getByRole('button', { name: /Mostrar (todos )?los servicios/i }).first();
  if (!(await button.count())) return [];
  await button.click().catch(() => undefined);
  const dialog = page.getByRole('dialog').last();
  if (!(await dialog.count())) return [];
  await dialog.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => undefined);
  const result = cleanAmenityLines(await dialog.innerText().catch(() => ''));
  await page.keyboard.press('Escape').catch(() => undefined);
  return result;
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

async function extraerDepartamento(page, departamento, checkin, nights) {
  const checkout = addDays(checkin, nights);
  await page.goto(urlConFechas(departamento.url, checkin, nights), { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const heading = page.locator('h1').first();
  await heading.waitFor({ state: 'visible', timeout: 30_000 });
  // Airbnb muestra el encabezado antes que el resumen del alojamiento. Esperar y
  // desplazar un poco hace que se materialicen las características públicas.
  await page.waitForTimeout(2_000);
  const imagenes = await fotosAlojamiento(page);
  await page.evaluate(() => window.scrollTo(0, 700));
  await page.waitForTimeout(1_000);
  const [titulo, bodyText, jsonScripts] = await Promise.all([
    heading.innerText(),
    page.locator('body').innerText(),
    page.locator('script[type="application/ld+json"]').allTextContents()
  ]);
  const texto = normalizedText(bodyText);
  const schema = parseStructuredData(jsonScripts);
  const address = schema.address ?? {};
  const id = page.url().match(/\/rooms\/(\d+)/)?.[1] ?? null;
  const tarifa = precioPorNoche(texto);
  const resenas = await ultimasResenas(page);
  const servicios = await amenidades(page);

  return {
    nombre_referencia: departamento.nombre_referencia,
    id_anuncio: id,
    titulo: normalizedText(titulo),
    url: page.url().split('?')[0],
    ubicacion: [address.addressLocality, address.addressRegion, address.addressCountry].filter(Boolean).join(', ') || null,
    huespedes: firstNumber(texto, /(\d+)\s+hu[ée]spedes?/i),
    dormitorios: firstNumber(texto, /(\d+)\s+(?:dormitorio|dormitorios|habitaci[oó]n|habitaciones)/i),
    camas: firstNumber(texto, /(\d+)\s+camas?/i),
    banos: firstNumber(texto, /(\d+)\s+ba[ñn]os?/i),
    descripcion: schema.description ? normalizedText(schema.description) : null,
    precio_por_noche: tarifa?.precio_por_noche ?? null,
    precio_estadia: tarifa?.precio_estadia ?? null,
    noches_consultadas: tarifa?.noches ?? nights,
    checkin_precio: checkin,
    checkout_precio: checkout,
    imagenes,
    ultimas_resenas: resenas,
    servicios
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outputDir = resolve(args.out);
  await mkdir(outputDir, { recursive: true });
  const browser = await chromium.launch({ headless: !args.headed });
  const context = await browser.newContext({ locale: 'es-CL', viewport: { width: 1440, height: 1100 } });
  const page = await context.newPage();
  const resultados = [];
  const checkin = args.checkin || defaultCheckin();

  try {
    for (const departamento of DEPARTAMENTOS) {
      console.log(`[${resultados.length + 1}/${DEPARTAMENTOS.length}] Consultando ${departamento.nombre_referencia}...`);
      const resultado = await extraerDepartamento(page, departamento, checkin, args.nights);
      resultado.total_imagenes = resultado.imagenes.length;
      resultado.total_resenas = resultado.ultimas_resenas.length;
      resultados.push(resultado);
      console.log(`[${resultados.length}/${DEPARTAMENTOS.length}] ${departamento.nombre_referencia}: ${resultado.total_imagenes} fotos, ${resultado.total_resenas} reseñas, ${resultado.precio_por_noche || 'precio no disponible'}.`);
    }
  } finally {
    await browser.close();
  }

  const resultado = { obtenido_en_utc: new Date().toISOString(), departamentos: resultados };
  const targetFile = resolve(outputDir, 'airbnb-deptos-propios.json');
  await writeFile(targetFile, `${JSON.stringify(resultado, null, 2)}\n`);
  console.log(`Listo: ${resultados.length} departamentos exportados.`);
  console.log(targetFile);

  if (args.push) {
    gitPushFile(targetFile);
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

main().catch((error) => {
  console.error(`No se pudo obtener la información: ${error.message}`);
  process.exitCode = 1;
});
