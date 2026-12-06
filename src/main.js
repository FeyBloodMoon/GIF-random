import {
  fetchGifBatch,
  getEmergencyOfflineFallbacks,
  SOURCES,
  QUICK_TAGS
} from './api/gifProviders.js';

const STORAGE_KEYS = {
  favorites: 'giftv_favorites_v1',
  giphyKey: 'giftv_giphy_key_v1',
  fitMode: 'giftv_fit_mode_v1',
  intervalSec: 'giftv_interval_sec_v1'
};

const INTERVAL_OPTIONS = [4, 6, 10, 15];

// Application State
const state = {
  source: 'mix',
  query: '',
  giphyKey: localStorage.getItem(STORAGE_KEYS.giphyKey) || '',
  fitMode: localStorage.getItem(STORAGE_KEYS.fitMode) || 'cover', // 'cover' = весь экран, 'contain' = целиком
  autoplay: false,
  intervalSec: Number(localStorage.getItem(STORAGE_KEYS.intervalSec)) || 6,
  zenMode: false,

  history: [],      // Array of displayed GIF items
  historyIndex: -1, // Current pointer in history
  queue: [],        // Upcoming pre-fetched GIF items
  seenUrls: new Set(),
  favorites: loadFavorites(),

  activeSlot: 'a',  // 'a' or 'b' for double-buffered <img>
  isFetching: false,
  isTransitioning: false,
  loadToken: 0
};

function loadFavorites() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.favorites);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveFavorites() {
  try {
    localStorage.setItem(STORAGE_KEYS.favorites, JSON.stringify(state.favorites));
  } catch {
    // Ignore storage quota errors
  }
}

// DOM References
const dom = {
  stage: document.getElementById('stage'),
  gifA: document.getElementById('gif-a'),
  gifB: document.getElementById('gif-b'),
  ambientA: document.getElementById('ambient-a'),
  ambientB: document.getElementById('ambient-b'),
  loader: document.getElementById('loader'),
  loaderText: document.getElementById('loader-text'),
  autoplayTrack: document.getElementById('autoplay-track'),
  autoplayBar: document.getElementById('autoplay-bar'),

  sourceBadgeText: document.getElementById('source-badge-text'),
  currentSourceLabel: document.getElementById('current-source-label'),
  searchForm: document.getElementById('search-form'),
  searchInput: document.getElementById('search-input'),
  searchClear: document.getElementById('search-clear'),
  quickTags: document.getElementById('quick-tags'),

  gifTitle: document.getElementById('gif-title'),
  gifSubtitle: document.getElementById('gif-subtitle'),
  gifSourceLink: document.getElementById('gif-source-link'),

  btnPrev: document.getElementById('btn-prev'),
  btnNext: document.getElementById('btn-next'),
  btnAutoplay: document.getElementById('btn-autoplay'),
  iconPlay: document.getElementById('icon-play'),
  iconPause: document.getElementById('icon-pause'),
  btnInterval: document.getElementById('btn-interval'),
  intervalLabel: document.getElementById('interval-label'),
  btnFit: document.getElementById('btn-fit'),
  fitLabel: document.getElementById('fit-label'),
  btnLike: document.getElementById('btn-like'),
  btnCopy: document.getElementById('btn-copy'),
  btnFullscreen: document.getElementById('btn-fullscreen'),

  btnSources: document.getElementById('btn-sources'),
  btnFavoritesDrawer: document.getElementById('btn-favorites-drawer'),
  favCount: document.getElementById('fav-count'),
  btnZen: document.getElementById('btn-zen'),
  btnExitZen: document.getElementById('btn-exit-zen'),

  modalSources: document.getElementById('modal-sources'),
  sourcesGrid: document.getElementById('sources-grid'),
  giphyKeyInput: document.getElementById('giphy-key-input'),
  btnSaveGiphy: document.getElementById('btn-save-giphy'),

  modalFavorites: document.getElementById('modal-favorites'),
  favoritesGrid: document.getElementById('favorites-grid'),

  toast: document.getElementById('toast')
};

// Toast Helper
let toastTimer = null;
function showToast(message) {
  dom.toast.textContent = message;
  dom.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    dom.toast.classList.add('hidden');
  }, 2400);
}

// Preload an image URL with timeout so broken external links never freeze the player
function preloadImage(url, timeoutMs = 9500) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Image load timeout'));
      }
    }, timeoutMs);

    img.onload = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(img);
      }
    };

    img.onerror = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error('Image load failed'));
      }
    };

    img.src = url;
  });
}

// Warm up browser cache for the next 2 items in queue
function warmUpQueue() {
  const upcoming = state.queue.slice(0, 2);
  for (const item of upcoming) {
    if (item?.url && !item._preloaded) {
      item._preloaded = true;
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.src = item.url;
    }
  }
}

// Refill queue from open APIs when running low
async function ensureQueueFilled(forceReset = false) {
  if (forceReset) {
    state.queue = [];
  }
  if (state.queue.length >= 4 || state.isFetching) return;

  state.isFetching = true;
  try {
    const batch = await fetchGifBatch({
      source: state.source,
      query: state.query,
      giphyKey: state.giphyKey,
      seenUrls: state.seenUrls
    });

    if (batch.length > 0) {
      state.queue.push(...batch);
      warmUpQueue();
    } else if (state.queue.length === 0 && state.history.length === 0) {
      state.queue.push(...getEmergencyOfflineFallbacks());
    }
  } catch {
    if (state.queue.length === 0 && state.history.length === 0) {
      state.queue.push(...getEmergencyOfflineFallbacks());
    }
  } finally {
    state.isFetching = false;
  }
}

// Render GIF item onto double-buffered fullscreen stage
async function displayItem(item, { pushToHistory = true } = {}) {
  if (!item || !item.url) return false;

  const myToken = ++state.loadToken;
  state.isTransitioning = true;

  // Show loader only if preloading takes longer than 220ms (prevents flicker on cached GIFs)
  const loaderDelay = setTimeout(() => {
    if (myToken === state.loadToken) {
      dom.loader.classList.remove('hidden');
    }
  }, 220);

  try {
    await preloadImage(item.url);
  } catch {
    clearTimeout(loaderDelay);
    state.isTransitioning = false;
    return false;
  }

  if (myToken !== state.loadToken) {
    clearTimeout(loaderDelay);
    return false;
  }

  clearTimeout(loaderDelay);
  dom.loader.classList.add('hidden');

  // Swap double-buffered image slots smoothly
  const nextSlot = state.activeSlot === 'a' ? 'b' : 'a';
  const nextGifEl = nextSlot === 'a' ? dom.gifA : dom.gifB;
  const currGifEl = state.activeSlot === 'a' ? dom.gifA : dom.gifB;
  const nextAmbEl = nextSlot === 'a' ? dom.ambientA : dom.ambientB;
  const currAmbEl = state.activeSlot === 'a' ? dom.ambientA : dom.ambientB;

  nextGifEl.src = item.url;
  nextGifEl.alt = item.title || 'GIF';
  nextAmbEl.src = item.url;

  nextGifEl.classList.add('active');
  currGifEl.classList.remove('active');
  nextAmbEl.classList.add('active');
  currAmbEl.classList.remove('active');

  state.activeSlot = nextSlot;
  state.seenUrls.add(item.url);
  if (state.seenUrls.size > 250) {
    const first = state.seenUrls.values().next().value;
    state.seenUrls.delete(first);
  }

  if (pushToHistory) {
    // Trim forward history if user navigated back then went to a new random GIF
    if (state.historyIndex < state.history.length - 1) {
      state.history = state.history.slice(0, state.historyIndex + 1);
    }
    state.history.push(item);
    if (state.history.length > 80) {
      state.history.shift();
    }
    state.historyIndex = state.history.length - 1;
  }

  updateHudMetadata(item);
  state.isTransitioning = false;
  resetAutoplayTimer();

  // Keep queue topped up in the background
  ensureQueueFilled();
  return true;
}

function updateHudMetadata(item) {
  dom.gifTitle.textContent = item.title || 'Случайная GIF';
  dom.gifSubtitle.textContent = `${item.sourceName || 'Open API'} • ${item.subtitle || 'Прямой поток'}`;
  dom.sourceBadgeText.textContent = item.sourceBadge || 'OPEN API';

  if (item.sourceUrl && item.sourceUrl !== '#') {
    dom.gifSourceLink.href = item.sourceUrl;
    dom.gifSourceLink.classList.remove('hidden');
  } else {
    dom.gifSourceLink.classList.add('hidden');
  }

  const isLiked = state.favorites.some((fav) => fav.url === item.url);
  dom.btnLike.classList.toggle('liked', isLiked);
}

// Show Next GIF (either forward in history or fresh from queue)
async function nextGif({ resetStream = false } = {}) {
  if (resetStream) {
    dom.loader.classList.remove('hidden');
    dom.loaderText.textContent = state.query
      ? `Ищем GIF по запросу «${state.query}»…`
      : 'Загружаем свежий поток GIF…';
    await ensureQueueFilled(true);
  }

  // If user stepped back in history and isn't resetting stream, step forward first
  if (!resetStream && state.historyIndex < state.history.length - 1) {
    state.historyIndex += 1;
    await displayItem(state.history[state.historyIndex], { pushToHistory: false });
    return;
  }

  // Pull from queue, retrying up to 5 items if an external URL 404s
  let attempts = 0;
  while (attempts < 5) {
    attempts++;
    if (state.queue.length === 0) {
      dom.loader.classList.remove('hidden');
      await ensureQueueFilled();
    }
    const candidate = state.queue.shift();
    if (!candidate) break;

    const ok = await displayItem(candidate, { pushToHistory: true });
    if (ok) {
      warmUpQueue();
      return;
    }
  }

  // Emergency fallback if completely offline
  const [fallback] = getEmergencyOfflineFallbacks();
  await displayItem(fallback, { pushToHistory: true });
}

async function prevGif() {
  if (state.historyIndex > 0) {
    state.historyIndex -= 1;
    await displayItem(state.history[state.historyIndex], { pushToHistory: false });
  } else {
    showToast('Это первая GIF в истории просмотра');
  }
}

// Fit Mode: Fullscreen Cover vs Cinema Contain
function applyFitMode(mode) {
  state.fitMode = mode === 'contain' ? 'contain' : 'cover';
  localStorage.setItem(STORAGE_KEYS.fitMode, state.fitMode);
  document.body.classList.toggle('mode-cover', state.fitMode === 'cover');
  document.body.classList.toggle('mode-contain', state.fitMode === 'contain');
  dom.fitLabel.textContent = state.fitMode === 'cover' ? 'Заполнить' : 'Целиком';
}

function toggleFitMode() {
  const next = state.fitMode === 'cover' ? 'contain' : 'cover';
  applyFitMode(next);
  showToast(
    next === 'cover'
      ? 'Режим: Заполнение всего экрана (100% Fullscreen)'
      : 'Режим: Кадр целиком с подсветкой фона'
  );
}

// Autoplay Slideshow Engine with Smooth Progress Bar
let autoplayRaf = null;
let autoplayStartTs = 0;

function updateAutoplayUi() {
  dom.btnAutoplay.classList.toggle('active-toggle', state.autoplay);
  dom.iconPlay.classList.toggle('hidden', state.autoplay);
  dom.iconPause.classList.toggle('hidden', !state.autoplay);
  dom.autoplayTrack.classList.toggle('hidden', !state.autoplay);
  dom.intervalLabel.textContent = `${state.intervalSec} сек`;
}

function stopAutoplayLoop() {
  if (autoplayRaf) {
    cancelAnimationFrame(autoplayRaf);
    autoplayRaf = null;
  }
  dom.autoplayBar.style.width = '0%';
}

function resetAutoplayTimer() {
  stopAutoplayLoop();
  if (!state.autoplay) return;

  autoplayStartTs = performance.now();
  const durationMs = state.intervalSec * 1000;

  const tick = (now) => {
    if (!state.autoplay) return;
    if (state.isTransitioning) {
      autoplayStartTs = now;
    }
    const elapsed = now - autoplayStartTs;
    const pct = Math.min(100, (elapsed / durationMs) * 100);
    dom.autoplayBar.style.width = `${pct}%`;

    if (elapsed >= durationMs) {
      autoplayStartTs = now;
      dom.autoplayBar.style.width = '0%';
      nextGif();
      return;
    }
    autoplayRaf = requestAnimationFrame(tick);
  };

  autoplayRaf = requestAnimationFrame(tick);
}

function toggleAutoplay() {
  state.autoplay = !state.autoplay;
  updateAutoplayUi();
  if (state.autoplay) {
    resetAutoplayTimer();
    showToast(`Слайд-шоу включено (${state.intervalSec} сек)`);
  } else {
    stopAutoplayLoop();
    showToast('Слайд-шоу на паузе');
  }
}

function cycleInterval() {
  const idx = INTERVAL_OPTIONS.indexOf(state.intervalSec);
  state.intervalSec = INTERVAL_OPTIONS[(idx + 1) % INTERVAL_OPTIONS.length];
  localStorage.setItem(STORAGE_KEYS.intervalSec, String(state.intervalSec));
  updateAutoplayUi();
  if (state.autoplay) resetAutoplayTimer();
  showToast(`Интервал слайд-шоу: ${state.intervalSec} сек`);
}

// Favorites Management
function updateFavBadge() {
  dom.favCount.textContent = String(state.favorites.length);
}

function toggleLikeCurrent() {
  const current = state.history[state.historyIndex];
  if (!current || current.id?.startsWith('offline-')) return;

  const existingIdx = state.favorites.findIndex((f) => f.url === current.url);
  if (existingIdx >= 0) {
    state.favorites.splice(existingIdx, 1);
    dom.btnLike.classList.remove('liked');
    showToast('Удалено из избранного');
  } else {
    state.favorites.unshift({
      id: current.id,
      url: current.url,
      title: current.title,
      subtitle: current.subtitle,
      sourceName: current.sourceName,
      sourceBadge: current.sourceBadge,
      sourceUrl: current.sourceUrl
    });
    dom.btnLike.classList.add('liked');
    showToast('Сохранено в избранное ♥');
  }
  saveFavorites();
  updateFavBadge();
}

function renderFavoritesGrid() {
  dom.favoritesGrid.innerHTML = '';
  if (state.favorites.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'fav-empty';
    empty.textContent = 'Пока нет сохранённых GIF. Нажмите сердечко (или клавишу L) на любой понравившейся анимации!';
    dom.favoritesGrid.appendChild(empty);
    return;
  }

  state.favorites.forEach((item, index) => {
    const card = document.createElement('div');
    card.className = 'fav-item';

    const img = document.createElement('img');
    img.src = item.url;
    img.alt = item.title || 'Favorite GIF';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'fav-remove';
    removeBtn.title = 'Удалить из избранного';
    removeBtn.textContent = '✕';

    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.favorites.splice(index, 1);
      saveFavorites();
      updateFavBadge();
      renderFavoritesGrid();
      const current = state.history[state.historyIndex];
      if (current && current.url === item.url) {
        dom.btnLike.classList.remove('liked');
      }
    });

    card.addEventListener('click', () => {
      closeModal(dom.modalFavorites);
      displayItem(item, { pushToHistory: true });
    });

    card.appendChild(img);
    card.appendChild(removeBtn);
    dom.favoritesGrid.appendChild(card);
  });
}

// Copy Current GIF Link
async function copyCurrentUrl() {
  const current = state.history[state.historyIndex];
  if (!current?.url) return;
  try {
    await navigator.clipboard.writeText(current.url);
    showToast('Ссылка на GIF скопирована в буфер обмена!');
  } catch {
    showToast('Ссылка: ' + current.url.slice(0, 48) + '…');
  }
}

// Native Browser Fullscreen
async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch {
    showToast('Полноэкранный режим недоступен во встроенном окне предпросмотра — откройте сайт в новой вкладке');
  }
}

// Zen Mode (Hide all UI until restored) & Auto-Hide Idle Cursor
let idleTimer = null;

function wakeUi() {
  document.body.classList.remove('idle-ui');
  clearTimeout(idleTimer);
  const modalOpen =
    !dom.modalSources.classList.contains('hidden') ||
    !dom.modalFavorites.classList.contains('hidden');
  const inputFocused = document.activeElement === dom.searchInput;

  if (!state.zenMode && !modalOpen && !inputFocused) {
    idleTimer = setTimeout(() => {
      document.body.classList.add('idle-ui');
    }, 3800);
  }
}

function setZenMode(enabled) {
  state.zenMode = enabled;
  document.body.classList.toggle('zen-mode', enabled);
  dom.btnExitZen.classList.toggle('hidden', !enabled);
  if (enabled) {
    showToast('Чистый экран включён (нажмите H или Esc для возврата меню)');
  } else {
    wakeUi();
  }
}

// Render Sources Modal & Quick Tag Chips
function renderSourcesModal() {
  dom.sourcesGrid.innerHTML = '';
  const currentObj = SOURCES.find((s) => s.id === state.source) || SOURCES[0];
  dom.currentSourceLabel.textContent = currentObj.label;

  for (const src of SOURCES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `source-card ${state.source === src.id ? 'selected' : ''}`;
    btn.innerHTML = `
      <div class="source-card-top">
        <span>${src.icon}</span>
        <span>${src.label}</span>
      </div>
      <div class="source-card-desc">${src.description}</div>
    `;
    btn.addEventListener('click', () => {
      if (src.id === 'giphy' && !state.giphyKey) {
        dom.giphyKeyInput.focus();
        showToast('Для каталога GIPHY укажите бесплатный ключ ниже (остальные API работают без ключа)');
        return;
      }
      state.source = src.id;
      renderSourcesModal();
      updateQuickTagHighlight();
      closeModal(dom.modalSources);
      nextGif({ resetStream: true });
    });
    dom.sourcesGrid.appendChild(btn);
  }
}

function renderQuickTags() {
  dom.quickTags.innerHTML = '';
  QUICK_TAGS.forEach((tag) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'tag-chip';
    chip.textContent = tag.label;
    chip.dataset.source = tag.source;
    chip.dataset.query = tag.query;

    chip.addEventListener('click', (e) => {
      e.stopPropagation();
      const isAlreadyActive = state.source === tag.source && state.query === tag.query;
      if (isAlreadyActive) {
        state.source = 'mix';
        state.query = '';
        dom.searchInput.value = '';
        dom.searchClear.classList.add('hidden');
      } else {
        state.source = tag.source;
        state.query = tag.query;
        dom.searchInput.value = tag.query;
        dom.searchClear.classList.toggle('hidden', !tag.query);
      }
      renderSourcesModal();
      updateQuickTagHighlight();
      nextGif({ resetStream: true });
    });

    dom.quickTags.appendChild(chip);
  });
}

function updateQuickTagHighlight() {
  const chips = dom.quickTags.querySelectorAll('.tag-chip');
  chips.forEach((chip) => {
    const active =
      chip.dataset.source === state.source &&
      chip.dataset.query === state.query;
    chip.classList.toggle('active', active);
  });
}

function openModal(modalEl) {
  modalEl.classList.remove('hidden');
  modalEl.setAttribute('aria-hidden', 'false');
  clearTimeout(idleTimer);
  document.body.classList.remove('idle-ui');
}

function closeModal(modalEl) {
  modalEl.classList.add('hidden');
  modalEl.setAttribute('aria-hidden', 'true');
  wakeUi();
}

// Event Listeners Setup
function bindEvents() {
  // Click on stage background -> Next GIF (ignoring clicks on HUD controls)
  dom.stage.addEventListener('click', (e) => {
    if (e.target.closest('.hud') || e.target.closest('.zen-exit-pill')) return;
    wakeUi();
    nextGif();
  });

  // Touch Swipe left/right on mobile for smooth navigation
  let touchStartX = 0;
  let touchStartY = 0;
  dom.stage.addEventListener('touchstart', (e) => {
    touchStartX = e.changedTouches[0].screenX;
    touchStartY = e.changedTouches[0].screenY;
  }, { passive: true });

  dom.stage.addEventListener('touchend', (e) => {
    if (e.target.closest('.hud')) return;
    const dx = e.changedTouches[0].screenX - touchStartX;
    const dy = e.changedTouches[0].screenY - touchStartY;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) nextGif();
      else prevGif();
    }
  }, { passive: true });

  // Mouse movement wakes HUD
  window.addEventListener('mousemove', wakeUi, { passive: true });
  window.addEventListener('keydown', (e) => {
    wakeUi();
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      if (e.key === 'Escape') document.activeElement.blur();
      return;
    }

    if (e.key === 'Escape') {
      if (!dom.modalSources.classList.contains('hidden')) closeModal(dom.modalSources);
      else if (!dom.modalFavorites.classList.contains('hidden')) closeModal(dom.modalFavorites);
      else if (state.zenMode) setZenMode(false);
      return;
    }

    if (e.code === 'Space' || e.key === 'ArrowRight') {
      e.preventDefault();
      nextGif();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      prevGif();
    } else if (e.key.toLowerCase() === 'p' || e.key.toLowerCase() === 'з') {
      toggleAutoplay();
    } else if (e.key.toLowerCase() === 'v' || e.key.toLowerCase() === 'м') {
      toggleFitMode();
    } else if (e.key.toLowerCase() === 'f' || e.key.toLowerCase() === 'а') {
      toggleFullscreen();
    } else if (e.key.toLowerCase() === 'l' || e.key.toLowerCase() === 'д') {
      toggleLikeCurrent();
    } else if (e.key.toLowerCase() === 'c' || e.key.toLowerCase() === 'с') {
      copyCurrentUrl();
    } else if (e.key.toLowerCase() === 'h' || e.key.toLowerCase() === 'р') {
      setZenMode(!state.zenMode);
    }
  });

  // Control Dock Buttons
  dom.btnNext.addEventListener('click', () => nextGif());
  dom.btnPrev.addEventListener('click', () => prevGif());
  dom.btnAutoplay.addEventListener('click', () => toggleAutoplay());
  dom.btnInterval.addEventListener('click', () => cycleInterval());
  dom.btnFit.addEventListener('click', () => toggleFitMode());
  dom.btnLike.addEventListener('click', () => toggleLikeCurrent());
  dom.btnCopy.addEventListener('click', () => copyCurrentUrl());
  dom.btnFullscreen.addEventListener('click', () => toggleFullscreen());

  // Zen Mode Buttons
  dom.btnZen.addEventListener('click', () => setZenMode(true));
  dom.btnExitZen.addEventListener('click', () => setZenMode(false));

  // Search Form
  dom.searchInput.addEventListener('input', () => {
    dom.searchClear.classList.toggle('hidden', !dom.searchInput.value.trim());
  });

  dom.searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = dom.searchInput.value.trim();
    state.query = q;
    // Switch to 'mix' if current source doesn't support arbitrary text search (like dogs)
    if (q && (state.source === 'dogs' || state.source === 'cats')) {
      state.source = state.giphyKey ? 'giphy' : 'mix';
      renderSourcesModal();
    }
    updateQuickTagHighlight();
    dom.searchInput.blur();
    nextGif({ resetStream: true });
  });

  dom.searchClear.addEventListener('click', () => {
    dom.searchInput.value = '';
    dom.searchClear.classList.add('hidden');
    state.query = '';
    updateQuickTagHighlight();
    nextGif({ resetStream: true });
  });

  // Modals
  dom.btnSources.addEventListener('click', () => {
    renderSourcesModal();
    dom.giphyKeyInput.value = state.giphyKey;
    openModal(dom.modalSources);
  });

  dom.btnFavoritesDrawer.addEventListener('click', () => {
    renderFavoritesGrid();
    openModal(dom.modalFavorites);
  });

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.close);
      if (target) closeModal(target);
    });
  });

  [dom.modalSources, dom.modalFavorites].forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop);
    });
  });

  // Save Optional GIPHY Key
  dom.btnSaveGiphy.addEventListener('click', () => {
    const val = dom.giphyKeyInput.value.trim();
    state.giphyKey = val;
    localStorage.setItem(STORAGE_KEYS.giphyKey, val);
    if (val) {
      state.source = 'giphy';
      renderSourcesModal();
      closeModal(dom.modalSources);
      showToast('Ключ GIPHY сохранён! Подключаем поток GIPHY…');
      nextGif({ resetStream: true });
    } else {
      if (state.source === 'giphy') state.source = 'mix';
      renderSourcesModal();
      showToast('Ключ GIPHY удалён — используем бесплатные API без ключей');
    }
  });
}

// Initialize App
function init() {
  applyFitMode(state.fitMode);
  updateAutoplayUi();
  updateFavBadge();
  renderQuickTags();
  renderSourcesModal();
  bindEvents();
  wakeUi();

  // Fetch and display first fullscreen GIF immediately
  nextGif({ resetStream: true });
}

init();
