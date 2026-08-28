const requestedData = new URLSearchParams(location.search).get('json');
const requestedCollection = new URLSearchParams(location.search).get('collection');
const state = { data: null, listings: [], datasets: [], selectedFile: null, collection: 'airbnb', query: '', sort: 'rank', favorites: false, superhosts: false };

const $ = (selector) => document.querySelector(selector);
const escapeHtml = (value = '') => String(value).replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const formatNumber = (value) => new Intl.NumberFormat('es-CL').format(number(value));
const formatDate = (value) => value ? new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium' }).format(new Date(`${value}T12:00:00`)) : '—';
function formatStayDates(checkin, checkout) {
  if (!checkin || !checkout) return '';
  const start = new Date(`${checkin}T12:00:00`);
  const end = new Date(`${checkout}T12:00:00`);
  const month = new Intl.DateTimeFormat('es-CL', { month: 'long' });
  const weekday = new Intl.DateTimeFormat('es-CL', { weekday: 'long' });
  const weekdayRange = start.getTime() === end.getTime()
    ? weekday.format(start)
    : `${weekday.format(start)} a ${weekday.format(end)}`;
  if (start.getFullYear() === end.getFullYear() && start.getMonth() === end.getMonth()) {
    return `${weekdayRange} · ${start.getDate()}–${end.getDate()} de ${month.format(start)}`;
  }
  const dayMonth = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'long' });
  return `${weekdayRange} · ${dayMonth.format(start)} → ${dayMonth.format(end)}`;
}
const firstImage = (listing) => listing.imagenes?.[0]?.url || '';
const stars = (rating) => `${'★'.repeat(Math.round(number(rating)))}${'☆'.repeat(Math.max(0, 5 - Math.round(number(rating))))}`;
const reviewText = (listing) => listing.ultimas_resenas?.[0]?.comentario || 'Sin reseña visible en el bloque público.';

function datasetPath(file) {
  return `/busqueda_json/${encodeURIComponent(file)}`;
}

function renderDatasetFilter() {
  const filter = $('#dataset-filter');
  if (!state.datasets.length) {
    filter.innerHTML = '<option value="">No hay fechas cargadas</option>';
    filter.disabled = true;
    return;
  }
  filter.disabled = false;
  filter.innerHTML = state.datasets.map((dataset) => `<option value="${escapeHtml(dataset.file)}" ${dataset.file === state.selectedFile ? 'selected' : ''}>${escapeHtml(formatDate(dataset.checkin))} → ${escapeHtml(formatDate(dataset.checkout))}</option>`).join('');
}

function renderCollection() {
  const isOwn = state.collection === 'own';
  document.querySelectorAll('[data-collection]').forEach((button) => {
    const active = button.dataset.collection === state.collection;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  $('.toolbar').classList.toggle('is-own', isOwn);
  $('#collection-label').textContent = isOwn ? 'DEPARTAMENTOS PROPIOS · TEMUCO' : 'AIRBNB · TEMUCO';
  $('#page-title').textContent = isOwn ? 'Mis departamentos' : 'Alojamientos en Temuco';
  $('#page-description').textContent = isOwn
    ? 'Revisa la información pública y las reseñas recientes de tus departamentos.'
    : 'Compara las capturas de búsqueda por fecha, con fotos y reseñas públicas recientes.';
}

function summary() {
  const results = state.data.resultados || [];
  const average = results.length ? results.reduce((sum, item) => sum + number(item.nota_resena), 0) / results.length : 0;
  const photos = results.reduce((sum, item) => sum + number(item.total_imagenes, item.imagenes?.length || 0), 0);
  const reviews = results.reduce((sum, item) => sum + number(item.total_resenas, item.ultimas_resenas?.length || 0), 0);
  $('#summary').innerHTML = [
    ['Anuncios', formatNumber(results.length)],
    ['Calificación media', average ? average.toFixed(2) : '—'],
    ['Fotos recopiladas', formatNumber(photos)],
    ['Reseñas visibles', formatNumber(reviews)]
  ].map(([label, value]) => `<div class="stat"><div class="stat-label">${label}</div><div class="stat-value">${value}</div></div>`).join('');
  $('#updated').textContent = `Actualizado ${state.data.obtenido_en_utc ? new Date(state.data.obtenido_en_utc).toLocaleString('es-CL') : '—'}`;
}

function matches(listing) {
  if (state.favorites && !listing.es_favorito_entre_huespedes) return false;
  if (state.superhosts && !listing.es_superanfitrion) return false;
  const haystack = [listing.titulo, listing.id_anuncio, ...(listing.ultimas_resenas || []).flatMap((review) => [review.nombre, review.comentario])].join(' ').toLowerCase();
  return !state.query || haystack.includes(state.query);
}

function sortedListings() {
  const results = state.listings.filter(matches);
  return results.sort((a, b) => {
    if (state.sort === 'rating') return number(b.nota_resena) - number(a.nota_resena);
    if (state.sort === 'price') return number((b.precio_oferta || b.precio_fijo || '').replace(/[^\d]/g, ''), Infinity) - number((a.precio_oferta || a.precio_fijo || '').replace(/[^\d]/g, ''), Infinity);
    if (state.sort === 'photos') return number(b.total_imagenes, b.imagenes?.length || 0) - number(a.total_imagenes, a.imagenes?.length || 0);
    return number(a.rank_airbnb) - number(b.rank_airbnb);
  });
}

function card(listing) {
  const image = firstImage(listing);
  const badges = [listing.es_superanfitrion && 'Superanfitrión', listing.es_favorito_entre_huespedes && 'Favorito entre huéspedes'].filter(Boolean);
  const photos = number(listing.total_imagenes, listing.imagenes?.length || 0);
  const reviews = number(listing.total_resenas, listing.ultimas_resenas?.length || 0);
  const price = listing.precio_por_noche || listing.precio_oferta || listing.precio_fijo;
  return `<article class="card">
    <div class="card-media">${image ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(listing.titulo || 'Alojamiento')}" loading="lazy">` : '<div class="empty">Sin imagen</div>'}
      <span class="rank">${escapeHtml(listing.rank_airbnb)}</span><span class="photo-count">▧ ${formatNumber(photos)} fotos</span>
      <div class="badge-row">${badges.map((badge) => `<span class="badge">${badge}</span>`).join('')}</div>
    </div>
    <div class="card-body"><h2 class="card-title">${escapeHtml(listing.titulo || 'Alojamiento sin título')}</h2>
      <div class="card-meta"><span class="rating">${stars(listing.nota_resena)} <b>${number(listing.nota_resena).toFixed(2)}</b></span><span>${formatNumber(listing.cantidad_resenas)} reseñas</span></div>
      <div class="price">${escapeHtml(price || 'Precio no disponible')}${listing.precio_por_noche ? '<span class="price-unit"> por noche</span>' : ''}${listing.precio_oferta && listing.precio_fijo ? `<s>${escapeHtml(listing.precio_fijo)}</s>` : ''}</div>
      <p class="card-review">“${escapeHtml(reviewText(listing))}”</p>
      <div class="card-actions"><button class="detail-button" data-detail="${escapeHtml(listing.id_anuncio)}">Ver detalle · ${reviews} reseñas</button><a class="external-link" href="${escapeHtml(listing.url)}" target="_blank" rel="noreferrer">Abrir ↗</a></div>
    </div>
  </article>`;
}

function render() {
  const results = sortedListings();
  const selectedDates = formatStayDates(state.data.checkin, state.data.checkout);
  $('#notice').textContent = [`${results.length} de ${state.listings.length} anuncios`, selectedDates, state.data.ciudad || 'Temuco'].filter(Boolean).join(' · ');
  $('#listings').innerHTML = results.length ? results.map(card).join('') : '<div class="empty">No hay anuncios que coincidan con esos filtros.</div>';
}

function openDetails(id) {
  const listing = state.listings.find((item) => String(item.id_anuncio) === String(id));
  if (!listing) return;
  const images = listing.imagenes || [];
  const reviews = listing.ultimas_resenas || [];
  const price = listing.precio_por_noche || listing.precio_oferta || listing.precio_fijo;
  const priceText = price ? `${price}${listing.precio_por_noche ? ' por noche' : ''}` : 'Precio no disponible';
  $('#details-content').innerHTML = `<div class="detail-wrap"><div class="detail-head"><p class="eyebrow">RANKING #${escapeHtml(listing.rank_airbnb)}</p><h2 id="details-title">${escapeHtml(listing.titulo || 'Alojamiento sin título')}</h2><p class="detail-sub">${stars(listing.nota_resena)} ${number(listing.nota_resena).toFixed(2)} · ${formatNumber(listing.cantidad_resenas)} reseñas históricas · ${escapeHtml(priceText)}</p></div>
    <div class="gallery">${images.map((image) => `<img src="${escapeHtml(image.url)}" alt="Foto de ${escapeHtml(listing.titulo || 'alojamiento')}" loading="lazy">`).join('') || '<div class="empty">Sin fotos disponibles</div>'}</div>
    <div class="detail-grid"><div><h3 class="section-title">Últimas reseñas visibles</h3>${reviews.length ? reviews.map((review) => `<div class="review"><div class="review-top"><span class="review-name">${escapeHtml(review.nombre || 'Huésped')} · ${'★'.repeat(number(review.calificacion))}</span><span class="review-date">${escapeHtml(review.fecha || '')}</span></div><p>${escapeHtml(review.comentario || '')}</p><small>${escapeHtml(review.contexto_estadia || '')}</small></div>`).join('') : '<p class="review-date">No hay reseñas en el fragmento visible.</p>'}</div>
      <aside><h3 class="section-title">Datos rápidos</h3><div class="facts"><div class="fact"><small>Fotos</small><strong>${formatNumber(number(listing.total_imagenes, images.length))}</strong></div><div class="fact"><small>Reseñas visibles</small><strong>${formatNumber(number(listing.total_resenas, reviews.length))}</strong></div><div class="fact"><small>Superanfitrión</small><strong>${listing.es_superanfitrion ? 'Sí' : 'No'}</strong></div><div class="fact"><small>Favorito</small><strong>${listing.es_favorito_entre_huespedes ? 'Sí' : 'No'}</strong></div></div><a class="detail-button" style="margin-top:1rem;width:100%" href="${escapeHtml(listing.url)}" target="_blank" rel="noreferrer">Ver anuncio en Airbnb ↗</a></aside></div></div>`;
  $('#details').showModal();
}

async function loadDataset(source, file = null) {
  const response = await fetch(source, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  state.data = await response.json();
  state.selectedFile = file;
  state.listings = state.data.resultados || [];
  summary();
  render();
  renderDatasetFilter();
}

function ownListing(listing, index) {
  const reviews = listing.ultimas_resenas || [];
  const rating = reviews.length ? reviews.reduce((sum, review) => sum + number(review.calificacion), 0) / reviews.length : 0;
  return {
    ...listing,
    rank_airbnb: index + 1,
    nota_resena: rating,
    cantidad_resenas: number(listing.total_resenas, reviews.length),
    imagenes: listing.imagenes || [],
    es_favorito_entre_huespedes: false,
    es_superanfitrion: false
  };
}

async function loadOwnListings() {
  const response = await fetch('/propios_json/airbnb-deptos-propios.json', { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const ownData = await response.json();
  state.selectedFile = null;
  state.data = { ...ownData, ciudad: 'Temuco', resultados: (ownData.departamentos || []).map(ownListing) };
  state.listings = state.data.resultados;
  summary();
  render();
}

async function selectCollection(collection) {
  if (collection === state.collection) return;
  state.collection = collection;
  renderCollection();
  try {
    if (collection === 'own') {
      await loadOwnListings();
    } else {
      const file = state.selectedFile || state.datasets[0]?.file;
      if (!file) throw new Error('No hay capturas de Airbnb disponibles.');
      await loadDataset(datasetPath(file), file);
    }
    const url = new URL(location.href);
    if (collection === 'own') {
      url.searchParams.set('collection', 'own');
      url.searchParams.delete('json');
    } else {
      url.searchParams.delete('collection');
      if (state.selectedFile) url.searchParams.set('json', state.selectedFile);
    }
    history.replaceState(null, '', url);
  } catch (error) {
    $('#notice').textContent = `No se pudo cargar la colección: ${error.message}`;
  }
}

async function load() {
  try {
    const indexResponse = await fetch('/api/datasets', { cache: 'no-store' });
    if (!indexResponse.ok) throw new Error(`No se pudo leer el índice de JSON (HTTP ${indexResponse.status})`);
    state.datasets = await indexResponse.json();
    renderDatasetFilter();
    if (requestedCollection === 'own') {
      state.collection = 'own';
      renderCollection();
      await loadOwnListings();
    } else {
      const requestedFile = requestedData ? requestedData.split('/').pop() : null;
      const initialFile = state.datasets.some((dataset) => dataset.file === requestedFile)
        ? requestedFile
        : state.datasets[0]?.file;
      if (!initialFile) throw new Error('No hay archivos airbnb-temuco-*.json en busqueda_json/.');
      await loadDataset(datasetPath(initialFile), initialFile);
    }
  } catch (error) {
    $('#notice').textContent = 'No se pudo cargar el JSON.';
    $('#listings').innerHTML = `<div class="error">${escapeHtml(error.message)}<br><br>Ejecuta el servidor desde la carpeta del proyecto y abre <code>/web/</code>.</div>`;
  }
}

$('#search').addEventListener('input', (event) => { state.query = event.target.value.trim().toLowerCase(); render(); });
$('#sort').addEventListener('change', (event) => { state.sort = event.target.value; render(); });
$('#favorites').addEventListener('change', (event) => { state.favorites = event.target.checked; render(); });
$('#superhosts').addEventListener('change', (event) => { state.superhosts = event.target.checked; render(); });
document.querySelector('.collection-switch').addEventListener('click', (event) => {
  const button = event.target.closest('[data-collection]');
  if (button) selectCollection(button.dataset.collection);
});
$('#dataset-filter').addEventListener('change', async (event) => {
  const file = event.target.value;
  if (!file || file === state.selectedFile) return;
  try {
    await loadDataset(datasetPath(file), file);
    const url = new URL(location.href);
    url.searchParams.set('json', file);
    history.replaceState(null, '', url);
  } catch (error) {
    $('#notice').textContent = `No se pudo cargar ${file}: ${error.message}`;
    renderDatasetFilter();
  }
});
$('#listings').addEventListener('click', (event) => { const button = event.target.closest('[data-detail]'); if (button) openDetails(button.dataset.detail); });
$('#close-details').addEventListener('click', () => $('#details').close());
$('#details').addEventListener('click', (event) => { if (event.target === $('#details')) $('#details').close(); });
load();
