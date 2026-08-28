import fs from 'fs';
import path from 'path';

const salidaDir = path.resolve('datos_json');

if (!fs.existsSync(salidaDir)) {
  console.log('❌ No existe la carpeta datos_json/. Ejecuta primero `npm run scrape`.');
  process.exit(1);
}

// Buscar archivos json de resultados
const argFile = process.argv[2];
let fileToRead = null;

if (argFile) {
  fileToRead = path.resolve(argFile);
} else {
  const jsonFiles = fs.readdirSync(salidaDir)
    .filter(f => f.startsWith('airbnb-temuco-') && f.endsWith('.json'))
    .sort()
    .reverse();

  if (jsonFiles.length === 0) {
    console.log('❌ No se encontraron archivos JSON de resultados en datos_json/.');
    process.exit(1);
  }
  fileToRead = path.join(salidaDir, jsonFiles[0]);
}

console.log(`\n==================================================`);
console.log(` 📊 RESUMEN EN TERMINAL`);
console.log(` 📄 Archivo: ${path.basename(fileToRead)}`);
console.log(`==================================================\n`);

try {
  const content = JSON.parse(fs.readFileSync(fileToRead, 'utf-8'));

  if (content.resultados && Array.isArray(content.resultados)) {
    console.log(`📍 Ciudad: ${content.ciudad || 'Temuco'}`);
    console.log(`📅 Fechas: ${content.checkin || 'N/A'} ➔ ${content.checkout || 'N/A'}`);
    console.log(`🕒 Extraído: ${content.obtenido_en_utc ? new Date(content.obtenido_en_utc).toLocaleString('es-CL') : 'N/A'}\n`);

    const tabla = content.resultados.map(r => ({
      '#': r.rank_airbnb || '-',
      'Título': r.titulo ? (r.titulo.length > 35 ? r.titulo.substring(0, 32) + '...' : r.titulo) : '-',
      'Precio Final': r.precio_oferta || r.precio_fijo || '-',
      'Nota': r.nota_resena || '-',
      'Reseñas': r.cantidad_resenas || '-',
      'Superhost': r.es_superanfitrion ? 'Sí' : 'No',
      'Favorito': r.es_favorito_entre_huespedes ? 'Sí' : 'No'
    }));

    console.table(tabla);
  } else {
    console.log(content);
  }
} catch (err) {
  console.error('❌ Error al leer o procesar el archivo JSON:', err.message);
}
