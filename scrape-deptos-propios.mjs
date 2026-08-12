#!/usr/bin/env node

import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const DEPARTAMENTOS = [
  { nombre_referencia: 'depto-huellas-5', url: 'https://www.airbnb.cl/rooms/1466957756186656359' },
  { nombre_referencia: 'depto-huellas-6', url: 'https://www.airbnb.cl/h/deptohuellas6' },
  { nombre_referencia: 'depto-huellas-4', url: 'https://www.airbnb.cl/h/deptohuellas4' },
  { nombre_referencia: 'depto-huellas-3', url: 'https://www.airbnb.cl/h/deptohuellas3' },
  { nombre_referencia: 'depto-huellas-1', url: 'https://www.airbnb.cl/h/deptohuellas1' },
  { nombre_referencia: 'depto-huellas-5-alias', url: 'https://www.airbnb.cl/h/deptohuellas5' }
];

function parseArgs(argv) {
  const args = { out: './salida', headed: false };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--headed') args.headed = true;
    else if (argv[index] === '--out' && argv[index + 1]) args.out = argv[++index];
    else if (argv[index] === '--help' || argv[index] === '-h') {
      console.log('Uso: npm run scrape:propios -- [--out ./salida] [--headed]');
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
  return cleanAmenityLines(await dialog.innerText().catch(() => ''));
}

async function extraerDepartamento(page, departamento) {
  await page.goto(departamento.url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const heading = page.locator('h1').first();
  await heading.waitFor({ state: 'visible', timeout: 30_000 });
  // Airbnb muestra el encabezado antes que el resumen del alojamiento. Esperar y
  // desplazar un poco hace que se materialicen las características públicas.
  await page.waitForTimeout(2_000);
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

  try {
    for (const departamento of DEPARTAMENTOS) {
      console.log(`Consultando ${departamento.nombre_referencia}...`);
      resultados.push(await extraerDepartamento(page, departamento));
    }
  } finally {
    await browser.close();
  }

  const resultado = { obtenido_en_utc: new Date().toISOString(), departamentos: resultados };
  await writeFile(resolve(outputDir, 'airbnb-deptos-propios.json'), `${JSON.stringify(resultado, null, 2)}\n`);
  console.log(`Listo: ${resultados.length} departamentos exportados.`);
}

main().catch((error) => {
  console.error(`No se pudo obtener la información: ${error.message}`);
  process.exitCode = 1;
});
