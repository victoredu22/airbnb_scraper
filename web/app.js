const requestedData = new URLSearchParams(location.search).get('json');
const state = { data: null, listings: [], datasets: [], selectedFile: null, query: '', sort: 'rank', favorites: false, superhosts: false };

const $ = (selector) => document.querySelector(selector);
const escapeHtml = (value = '') => String(value).replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const formatNumber = (value) => new Intl.NumberFormat('es-CL').format(number(value));
const formatDate = (value) => value ? new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium' }).format(new Date(`${value}T12:00:00`)) : '—';
const firstImage = (listing) => listing.imagenes?.[0]?.url || '';
const stars = (rating) => `${'★'.repeat(Math.round(number(rating)))}${'☆'.repeat(Math.max(0, 5 - Math.round(number(rating))))}`;
const reviewText = (listing) => listing.ultimas_resenas?.[0]?.comentario || 'Sin reseña visible en el bloque público.';

function datasetPath(file) {
  return `/datos_json/${encodeURIComponent(file)}`;
}

function renderDatasetList() {
  const list = $('#dataset-list');
  if (!state.datasets.length) {
    list.innerHTML = '<div class="sidebar-loading">No hay JSON en datos_json/.</div>';
    return;
  }
  list.innerHTML = state.datasets.map((dataset) => `<button class="dataset-button ${dataset.file === state.selectedFile ? 'active' : ''}" data-dataset="${escapeHtml(dataset.file)}" type="button"><span class="dataset-date">${escapeHtml(formatDate(dataset.checkin))} → ${escapeHtml(formatDate(dataset.checkout))}</span><span class="dataset-meta">${formatNumber(dataset.resultados)} anuncios · ${escapeHtml(dataset.file)}</span></button>`).join('');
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
  return `<article class="card">
    <div class="card-media">${image ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(listing.titulo || 'Alojamiento')}" loading="lazy">` : '<div class="empty">Sin imagen</div>'}
      <span class="rank">${escapeHtml(listing.rank_airbnb)}</span><span class="photo-count">▧ ${formatNumber(photos)} fotos</span>
      <div class="badge-row">${badges.map((badge) => `<span class="badge">${badge}</span>`).join('')}</div>
    </div>
    <div class="card-body"><h2 class="card-title">${escapeHtml(listing.titulo || 'Alojamiento sin título')}</h2>
      <div class="card-meta"><span class="rating">${stars(listing.nota_resena)} <b>${number(listing.nota_resena).toFixed(2)}</b></span><span>${formatNumber(listing.cantidad_resenas)} reseñas</span></div>
      <div class="price">${escapeHtml(listing.precio_oferta || listing.precio_fijo || 'Precio no disponible')}${listing.precio_oferta && listing.precio_fijo ? `<s>${escapeHtml(listing.precio_fijo)}</s>` : ''}</div>
      <p class="card-review">“${escapeHtml(reviewText(listing))}”</p>
      <div class="card-actions"><button class="detail-button" data-detail="${escapeHtml(listing.id_anuncio)}">Ver detalle · ${reviews} reseñas</button><a class="external-link" href="${escapeHtml(listing.url)}" target="_blank" rel="noreferrer">Abrir ↗</a></div>
    </div>
  </article>`;
}

function render() {
  const results = sortedListings();
  $('#notice').textContent = `${results.length} de ${state.listings.length} anuncios · ${state.data.ciudad || 'Temuco'}`;
  $('#listings').innerHTML = results.length ? results.map(card).join('') : '<div class="empty">No hay anuncios que coincidan con esos filtros.</div>';
}

function openDetails(id) {
  const listing = state.listings.find((item) => String(item.id_anuncio) === String(id));
  if (!listing) return;
  const images = listing.imagenes || [];
  const reviews = listing.ultimas_resenas || [];
  $('#details-content').innerHTML = `<div class="detail-wrap"><div class="detail-head"><p class="eyebrow">RANKING #${escapeHtml(listing.rank_airbnb)}</p><h2 id="details-title">${escapeHtml(listing.titulo || 'Alojamiento sin título')}</h2><p class="detail-sub">${stars(listing.nota_resena)} ${number(listing.nota_resena).toFixed(2)} · ${formatNumber(listing.cantidad_resenas)} reseñas históricas · ${escapeHtml(listing.precio_oferta || listing.precio_fijo || 'Precio no disponible')}</p></div>
    <div class="gallery">${images.slice(0, 5).map((image) => `<img src="${escapeHtml(image.url)}" alt="Foto de ${escapeHtml(listing.titulo || 'alojamiento')}" loading="lazy">`).join('') || '<div class="empty">Sin fotos disponibles</div>'}</div>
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
  renderDatasetList();
}

async function load() {
  try {
    const indexResponse = await fetch('/api/datasets', { cache: 'no-store' });
    if (!indexResponse.ok) throw new Error(`No se pudo leer el índice de JSON (HTTP ${indexResponse.status})`);
    state.datasets = await indexResponse.json();
    renderDatasetList();
    if (requestedData) {
      await loadDataset(requestedData, requestedData.split('/').pop());
    } else if (state.datasets[0]) {
      await loadDataset(datasetPath(state.datasets[0].file), state.datasets[0].file);
    } else {
      throw new Error('No hay archivos airbnb-temuco-*.json en datos_json/.');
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
$('#listings').addEventListener('click', (event) => { const button = event.target.closest('[data-detail]'); if (button) openDetails(button.dataset.detail); });
$('#dates-toggle').addEventListener('click', () => {
  const sidebar = document.querySelector('.dataset-sidebar');
  const collapsed = sidebar.classList.toggle('is-collapsed');
  $('#dates-toggle').setAttribute('aria-expanded', String(!collapsed));
});
$('#dataset-list').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-dataset]');
  if (!button || button.dataset.dataset === state.selectedFile) return;
  try {
    await loadDataset(datasetPath(button.dataset.dataset), button.dataset.dataset);
    const url = new URL(location.href);
    url.searchParams.set('json', button.dataset.dataset);
    history.replaceState(null, '', url);
  } catch (error) {
    $('#notice').textContent = `No se pudo cargar ${button.dataset.dataset}: ${error.message}`;
  }
});
$('#close-details').addEventListener('click', () => $('#details').close());
$('#details').addEventListener('click', (event) => { if (event.target === $('#details')) $('#details').close(); });
load();
