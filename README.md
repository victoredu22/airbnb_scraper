# Airbnb Temuco — top 10 departamentos

Este script abre la búsqueda pública de Airbnb y exporta los diez primeros alojamientos completos que Airbnb muestra para Temuco, Chile, para una estadía de **dos noches consecutivas** y dos huéspedes.

El ranking se conserva como el orden de aparición de Airbnb, ya que Airbnb no publica una clasificación objetiva de "mejor" departamento. El contenido y el orden pueden variar según disponibilidad, fechas y sesión.

## Instalación

Requiere Node.js 20 o superior.

```bash
cd /Users/victorcurilao/Desktop/workspace/huellas/airbnb-temuco-scraper
npm install
npx playwright install chromium
```

## Ejecución

```bash
npm run scrape
```

Sin argumentos consulta desde **hoy en Chile** y calcula el checkout dos días después. También se puede indicar una fecha explícita:

```bash
npm run scrape -- --checkin 2026-08-15 --checkout 2026-08-17 --out ./salida
```

Para ver el navegador mientras trabaja:

```bash
npm run scrape -- --checkin 2026-08-15 --headed
```

Genera un JSON con los metadatos, ranking, URL, precio, las cinco reseñas públicas más recientes y los totales `total_imagenes`/`total_resenas` de cada anuncio cuando Airbnb los muestra. Las reseñas se leen únicamente desde los bloques `role="listitem"` ya presentes en la página del anuncio; no se abre el panel completo ni se pulsa “Mostrar más”.

Los detalles se procesan de forma secuencial, con una pausa breve entre anuncios, para mantener una frecuencia de consulta baja.

## Límites

- No intenta resolver CAPTCHA, bloqueos ni eludir controles de Airbnb; si aparece alguno, se guarda una captura de diagnóstico.
- Úsalo respetando los términos aplicables de Airbnb y solo para consultas de baja frecuencia.

## Características de tus departamentos

Para exportar las características públicas de los cinco enlaces configurados:

```bash
npm run scrape:propios
```

Genera `salida/airbnb-deptos-propios.json`, con título, URL, capacidad, dormitorios, camas, baños, descripción, las cinco reseñas públicas más recientes (`ultimas_resenas`), `total_resenas` y servicios que Airbnb muestre públicamente.

## Vista web local

Para explorar el último JSON en una interfaz con filtros, orden, fotos y reseñas:

```bash
npm run web
```

Luego abre [http://127.0.0.1:8080/web/](http://127.0.0.1:8080/web/). La barra lateral detecta automáticamente todos los archivos `airbnb-temuco-*.json` que existan en `salida/` y los ordena por fecha de extracción; cada nueva ejecución aparecerá como una opción adicional.
