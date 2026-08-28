# Airbnb Temuco — Scraper & Visualizador

Este script abre la búsqueda pública de Airbnb y exporta los alojamientos que muestra para Temuco, Chile.

---

## 🚀 Guía Rápida de Ejecución

Ubicación del proyecto: `/Users/victorcurilao/Desktop/workspace/huellas/airbnb-temuco-scraper`

### 1. Instalación previa (solo la primera vez)
```bash
npm install
npx playwright install chromium
```

### 2. Comandos de Ejecución

| Comando | Descripción |
| :--- | :--- |
| `npm run scrape` | **Scraper Principal:** Exporta los primeros 10 departamentos de Temuco |
| `npm run scrape:propios` | **Departamentos Propios:** Exporta las características de los departamentos configurados |
| `npm run cli` | **Visor Terminal:** Muestra una tabla en consola con el último reporte JSON extraído |
| `npm run web` | **Servidor Web Local:** Inicia la vista web en [http://127.0.0.1:8080/web/](http://127.0.0.1:8080/web/) |

---

## 🛠️ Ejemplos de uso del Scraper Principal (`npm run scrape`)

* **Ejecución básica (fechas automáticas desde hoy):**
  ```bash
  npm run scrape
  ```

* **Especificar fechas explícitas y subir automáticamente a Git (`git add`, `commit` y `push`):**
  ```bash
  npm run scrape -- --checkin 2026-08-28 --checkout 2026-08-31 --out ./busqueda_json --push
  ```

* **Ver el navegador mientras trabaja (modo visible):**
  ```bash
  npm run scrape -- --checkin 2026-09-01 --headed
  ```

---

## 📊 Descripción de los Componentes

### Scraper Principal (`scrape-airbnb-temuco.mjs`)
Genera un JSON en `busqueda_json/` con los metadatos, ranking, URL, precio, las cinco reseñas públicas más recientes y los totales `total_imagenes`/`total_resenas` de cada anuncio.

### Departamentos Propios (`scrape-deptos-propios.mjs`)
Genera `propios_json/airbnb-deptos-propios.json` con título, URL, capacidad, dormitorios, camas, baños, descripción y reseñas públicas.
* **Ejecutar y subir automáticamente a Git:**
  ```bash
  npm run scrape:propios -- --push
  ```

### Vista Web Local (`web/server.mjs`)
Permite explorar los archivos JSON generados en una interfaz con filtros, ordenación, fotos y reseñas.
La barra lateral detecta automáticamente los archivos `airbnb-temuco-*.json` en la carpeta `busqueda_json/`.

---

## ⚠️ Límites y Consideraciones
- No intenta resolver CAPTCHA, bloqueos ni eludir controles de Airbnb; si aparece alguno, se guarda una captura de diagnóstico.
- Úsalo respetando los términos aplicables de Airbnb y solo para consultas de baja frecuencia.
