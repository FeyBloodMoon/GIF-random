const NEKOS_GIF_CATEGORIES = [
  'hug', 'pat', 'dance', 'wave', 'happy', 'laugh', 'smile',
  'wink', 'thumbsup', 'highfive', 'cuddle', 'blush', 'nod',
  'shrug', 'smug', 'think', 'bored', 'sleep', 'yawn', 'run',
  'yeet', 'poke', 'tickle', 'nom', 'facepalm', 'cry', 'pout'
];

const WIKIMEDIA_TOPICS = [
  'animation loop',
  'galaxy space',
  'fractal animation',
  'nature water',
  'neon abstract',
  'cat funny',
  'physics pendulum',
  'optical illusion',
  'pixel art',
  'cinema silent',
  'fireworks',
  'ocean waves',
  'aurora borealis',
  'geometric animation'
];

// Translation map for common Russian search queries -> English API terms / categories
const RU_QUERY_MAP = {
  'котики': 'cat cute',
  'кот': 'cat',
  'кошка': 'cat',
  'кошки': 'cats',
  'собака': 'dog',
  'собаки': 'dogs',
  'щенок': 'puppy',
  'космос': 'space galaxy',
  'галактика': 'galaxy nebula',
  'природа': 'nature landscape',
  'океан': 'ocean waves',
  'море': 'sea waves',
  'огонь': 'fire flames',
  'вода': 'water',
  'дождь': 'rain',
  'аниме': 'anime',
  'танец': 'dance',
  'танцы': 'dance',
  'обнимашки': 'hug',
  'радость': 'happy',
  'смех': 'laugh',
  'привет': 'wave',
  'сон': 'sleep',
  'фрактал': 'fractal',
  'иллюзия': 'optical illusion',
  'наука': 'science physics',
  'пиксель': 'pixel art',
  'ретро': 'retro vintage',
  'мем': 'funny meme',
  'да': 'yes',
  'нет': 'no'
};

function normalizeSearchQuery(rawQuery) {
  if (!rawQuery) return '';
  const trimmed = rawQuery.trim();
  const lower = trimmed.toLowerCase();
  if (RU_QUERY_MAP[lower]) {
    return RU_QUERY_MAP[lower];
  }
  return trimmed;
}

function stripHtml(html) {
  if (!html) return '';
  return String(html)
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function randomItem(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * 1. Wikimedia Commons Open API (CORS origin=*, no key, huge library + search)
 */
export async function fetchWikimediaGifs({ query = '', count = 8 } = {}) {
  const topic = query ? normalizeSearchQuery(query) : randomItem(WIKIMEDIA_TOPICS);
  const offset = query ? Math.floor(Math.random() * 15) : Math.floor(Math.random() * 40);
  const gsrsearch = `${topic} filemime:image/gif`;

  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrnamespace: '6',
    gsrsearch,
    gsrlimit: String(Math.min(count * 2, 30)),
    gsroffset: String(offset),
    prop: 'imageinfo',
    iiprop: 'url|mime|size|extmetadata',
    format: 'json',
    origin: '*'
  });

  let res = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`);
  if (!res.ok) throw new Error(`Wikimedia HTTP ${res.status}`);
  let data = await res.json();

  // If random offset overshot total results for a specific query, retry at offset 0
  if (!data?.query?.pages && offset > 0) {
    params.set('gsroffset', '0');
    res = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`);
    if (res.ok) data = await res.json();
  }

  const pages = data?.query?.pages ? Object.values(data.query.pages) : [];
  const items = [];

  for (const page of pages) {
    const info = page?.imageinfo?.[0];
    if (!info || !info.url) continue;
    if (info.mime && info.mime !== 'image/gif') continue;
    // Skip tiny icons or gigantic >25MB archival scans that lag browsers
    if (info.width && info.width < 140) continue;
    if (info.height && info.height < 140) continue;
    if (info.size && info.size > 25 * 1024 * 1024) continue;
    // Skip static single-frame diagrams if possible (duration metadata or size heuristics)
    if (info.size && info.size < 12000) continue;

    const meta = info.extmetadata || {};
    const rawTitle = meta.ObjectName?.value || page.title?.replace(/^File:/i, '').replace(/\.gif$/i, '') || 'Wikimedia GIF';
    const cleanTitle = stripHtml(rawTitle).replace(/_/g, ' ');
    const artist = stripHtml(meta.Artist?.value || '');

    items.push({
      id: `wiki-${page.pageid || info.url}`,
      url: info.url,
      mediaType: 'image',
      title: cleanTitle.slice(0, 90),
      subtitle: artist ? `Автор: ${artist.slice(0, 50)}` : `Тема: ${topic}`,
      sourceName: 'Wikimedia Commons',
      sourceBadge: 'WIKIMEDIA',
      sourceUrl: info.descriptionurl || info.url,
      width: info.width || null,
      height: info.height || null
    });
  }

  // Shuffle results
  return items.sort(() => Math.random() - 0.5).slice(0, count);
}

/**
 * 2. Nekos.best Open API v2 (CORS *, no key, fast animated reaction GIFs)
 */
export async function fetchNekosBestGifs({ query = '', count = 5 } = {}) {
  const normalized = normalizeSearchQuery(query).toLowerCase();
  const matchedCat = NEKOS_GIF_CATEGORIES.find((c) => normalized.includes(c));

  let endpointUrl;
  let chosenCat = matchedCat || randomItem(NEKOS_GIF_CATEGORIES);

  if (query && !matchedCat) {
    const params = new URLSearchParams({
      query: normalizeSearchQuery(query),
      type: '2', // 2 = GIFs
      amount: String(Math.min(count, 10))
    });
    endpointUrl = `https://nekos.best/api/v2/search?${params.toString()}`;
  } else {
    endpointUrl = `https://nekos.best/api/v2/${chosenCat}?amount=${Math.min(count, 10)}`;
  }

  const res = await fetch(endpointUrl);
  if (!res.ok) throw new Error(`Nekos.best HTTP ${res.status}`);
  const data = await res.json();
  const results = Array.isArray(data?.results) ? data.results : [];

  // If search returned empty, fallback to random category so user always gets GIFs
  if (results.length === 0 && query) {
    const fallbackRes = await fetch(`https://nekos.best/api/v2/${chosenCat}?amount=${Math.min(count, 6)}`);
    if (fallbackRes.ok) {
      const fallbackData = await fallbackRes.json();
      if (Array.isArray(fallbackData?.results)) {
        results.push(...fallbackData.results);
      }
    }
  }

  return results
    .filter((item) => item && item.url)
    .map((item) => ({
      id: `nekos-${item.url}`,
      url: item.url,
      mediaType: 'image',
      title: item.anime_name || `Эмоция: ${chosenCat}`,
      subtitle: `Категория: #${chosenCat}`,
      sourceName: 'Nekos.best API',
      sourceBadge: 'NEKOS.BEST',
      sourceUrl: item.source_url || item.url,
      width: item.dimensions?.width || null,
      height: item.dimensions?.height || null
    }));
}

/**
 * 3. TheCatAPI + CATAAS (Open Cat GIFs without keys)
 */
export async function fetchCatGifs({ query = '', count = 4 } = {}) {
  const items = [];

  // Primary: TheCatAPI public endpoint (supports CORS & JSON)
  const requests = Array.from({ length: Math.min(count, 3) }, () =>
    fetch('https://api.thecatapi.com/v1/images/search?mime_types=gif&limit=1')
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => [])
  );

  const responses = await Promise.all(requests);
  for (const arr of responses) {
    const entry = Array.isArray(arr) ? arr[0] : null;
    if (entry?.url) {
      items.push({
        id: `thecatapi-${entry.id || entry.url}`,
        url: entry.url,
        mediaType: 'image',
        title: 'Случайный котик в движении',
        subtitle: 'Подборка анимированных котов',
        sourceName: 'TheCatAPI',
        sourceBadge: 'CAT API',
        sourceUrl: entry.url,
        width: entry.width || null,
        height: entry.height || null
      });
    }
  }

  // Secondary direct-image open endpoint: CATAAS (/cat/gif works directly in <img> without XHR CORS issues)
  const uniqueToken = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const cataasUrl = query && /^[a-zA-Z0-9_-]+$/.test(query.trim())
    ? `https://cataas.com/cat/gif/says/${encodeURIComponent(query.trim())}?fontSize=42&fontColor=white&_t=${uniqueToken}`
    : `https://cataas.com/cat/gif?_t=${uniqueToken}`;

  items.push({
    id: `cataas-${uniqueToken}`,
    url: cataasUrl,
    mediaType: 'image',
    title: query && /^[a-zA-Z0-9_-]+$/.test(query.trim()) ? `Котик говорит: ${query.trim()}` : 'Анимированный кот CATAAS',
    subtitle: 'Cat as a Service • Прямой поток',
    sourceName: 'CATAAS',
    sourceBadge: 'CATAAS',
    sourceUrl: 'https://cataas.com',
    width: null,
    height: null
  });

  return items;
}

/**
 * 4. Random.dog Open API (CORS *, no key, animated GIFs of dogs)
 */
export async function fetchDogGifs({ count = 4 } = {}) {
  const requests = Array.from({ length: Math.min(count, 4) }, () =>
    fetch('https://random.dog/woof.json?include=gif')
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
  );

  const results = await Promise.all(requests);
  return results
    .filter((item) => item && item.url && item.url.toLowerCase().endsWith('.gif'))
    .map((item) => ({
      id: `dog-${item.url}`,
      url: item.url,
      mediaType: 'image',
      title: 'Пёсель в хорошем настроении',
      subtitle: item.fileSizeBytes ? `Размер: ${(item.fileSizeBytes / (1024 * 1024)).toFixed(1)} МБ` : 'Random.dog GIF',
      sourceName: 'Random.dog',
      sourceBadge: 'RANDOM.DOG',
      sourceUrl: item.url,
      width: null,
      height: null
    }));
}

/**
 * 5. YesNo.wtf Open API (CORS *, no key, fun reaction GIFs YES / NO / MAYBE)
 */
export async function fetchYesNoGifs({ query = '', count = 3 } = {}) {
  const lower = normalizeSearchQuery(query).toLowerCase();
  let forceParam = '';
  if (lower === 'yes') forceParam = '?force=yes';
  else if (lower === 'no') forceParam = '?force=no';
  else if (lower === 'maybe') forceParam = '?force=maybe';

  const requests = Array.from({ length: Math.min(count, 4) }, () =>
    fetch(`https://yesno.wtf/api${forceParam}`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
  );

  const results = await Promise.all(requests);
  const answerLabels = {
    yes: 'ДА! (YES)',
    no: 'НЕТ! (NO)',
    maybe: 'МОЖЕТ БЫТЬ... (MAYBE)'
  };

  return results
    .filter((item) => item && item.image)
    .map((item) => ({
      id: `yesno-${item.image}`,
      url: item.image,
      mediaType: 'image',
      title: `Ответ Вселенной: ${answerLabels[item.answer] || item.answer?.toUpperCase()}`,
      subtitle: 'Реакция для принятия важных решений',
      sourceName: 'YesNo.wtf',
      sourceBadge: 'YES / NO',
      sourceUrl: item.image,
      width: null,
      height: null
    }));
}

/**
 * 6. GIPHY Official API v1 (Optional user key or free developer key)
 */
export async function fetchGiphyGifs({ apiKey, query = '', count = 10 } = {}) {
  if (!apiKey) return [];
  const cleanKey = apiKey.trim();
  let url;
  if (query && query.trim()) {
    const offset = Math.floor(Math.random() * 40);
    const params = new URLSearchParams({
      api_key: cleanKey,
      q: query.trim(),
      limit: String(Math.min(count, 25)),
      offset: String(offset),
      rating: 'pg-13'
    });
    url = `https://api.giphy.com/v1/gifs/search?${params.toString()}`;
  } else {
    const offset = Math.floor(Math.random() * 50);
    const params = new URLSearchParams({
      api_key: cleanKey,
      limit: String(Math.min(count, 25)),
      offset: String(offset),
      rating: 'pg-13'
    });
    url = `https://api.giphy.com/v1/gifs/trending?${params.toString()}`;
  }

  const res = await fetch(url);
  if (!res.ok) throw new Error(`GIPHY HTTP ${res.status}`);
  const data = await res.json();
  const list = Array.isArray(data?.data) ? data.data : [];

  return list
    .map((g) => {
      const orig = g?.images?.original;
      const downsized = g?.images?.downsized_large || g?.images?.fixed_height;
      const gifUrl = orig?.url || downsized?.url;
      if (!gifUrl) return null;
      return {
        id: `giphy-${g.id}`,
        url: gifUrl,
        mediaType: 'image',
        title: g.title?.trim() || 'GIPHY Trending GIF',
        subtitle: g.username ? `@${g.username}` : 'Powered by GIPHY',
        sourceName: 'GIPHY API',
        sourceBadge: 'GIPHY',
        sourceUrl: g.url || gifUrl,
        width: Number(orig?.width) || null,
        height: Number(orig?.height) || null
      };
    })
    .filter(Boolean);
}

/**
 * Fallback procedural SVG animated canvas data URLs ONLY if user is completely offline
 * or all external networks are blocked in a restricted test environment.
 */
export function getEmergencyOfflineFallbacks() {
  const makeAnimatedSvg = (title, c1, c2, c3) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">
      <defs>
        <radialGradient id="g1" cx="50%" cy="50%" r="70%">
          <stop offset="0%" stop-color="${c1}">
            <animate attributeName="stop-color" values="${c1};${c2};${c3};${c1}" dur="6s" repeatCount="indefinite"/>
          </stop>
          <stop offset="100%" stop-color="#07070c"/>
        </radialGradient>
      </defs>
      <rect width="1280" height="720" fill="url(#g1)"/>
      <g fill="none" stroke="${c2}" stroke-width="3" opacity="0.65">
        <circle cx="640" cy="360" r="120">
          <animate attributeName="r" values="60;280;60" dur="5s" repeatCount="indefinite"/>
          <animate attributeName="opacity" values="0.9;0.15;0.9" dur="5s" repeatCount="indefinite"/>
        </circle>
        <circle cx="640" cy="360" r="200" stroke="${c3}">
          <animate attributeName="r" values="240;80;240" dur="7s" repeatCount="indefinite"/>
        </circle>
      </g>
    </svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  };

  return [
    {
      id: 'offline-1',
      url: makeAnimatedSvg('Neon Pulse', '#7c3aed', '#06b6d4', '#ec4899'),
      mediaType: 'image',
      title: 'Ожидание подключения к открытым GIF API...',
      subtitle: 'Проверьте соединение или нажмите «Следующая» для повтора',
      sourceName: 'Локальный генератор',
      sourceBadge: 'OFFLINE',
      sourceUrl: '#'
    }
  ];
}

export const SOURCES = [
  { id: 'mix', label: 'Микс всех API', icon: '✦', description: 'Случайный поток из всех открытых источников' },
  { id: 'wikimedia', label: 'Разное & Арт', icon: '🌐', description: 'Космос, арт, природа, иллюзии (Wikimedia Commons)' },
  { id: 'cats', label: 'Котики', icon: '🐾', description: 'Бесконечные GIF с котами (TheCatAPI & CATAAS)' },
  { id: 'dogs', label: 'Собачки', icon: '🐶', description: 'Весёлые пёсели (Random.dog API)' },
  { id: 'anime', label: 'Аниме эмоции', icon: '⚡', description: 'Реакции и эмоции из аниме (Nekos.best API)' },
  { id: 'yesno', label: 'Да / Нет', icon: '🎲', description: 'Реакции ДА, НЕТ и МОЖЕТ БЫТЬ (YesNo.wtf API)' },
  { id: 'giphy', label: 'GIPHY', icon: '🔥', description: 'Поиск миллионов GIF (с вашим бесплатным ключом GIPHY)' }
];

export const QUICK_TAGS = [
  { label: '🌌 Космос', query: 'space galaxy', source: 'wikimedia' },
  { label: '🐱 Котики', query: '', source: 'cats' },
  { label: '🐶 Собаки', query: '', source: 'dogs' },
  { label: '🌀 Гипноз', query: 'optical illusion', source: 'wikimedia' },
  { label: '💃 Танцы', query: 'dance', source: 'anime' },
  { label: '🌊 Океан', query: 'ocean waves', source: 'wikimedia' },
  { label: '👾 Пиксель-арт', query: 'pixel art', source: 'wikimedia' },
  { label: '🎲 Да или Нет?', query: '', source: 'yesno' }
];

/**
 * Unified batch fetcher that queries one or multiple open GIF APIs in parallel,
 * deduplicates against seen URLs, and returns a shuffled array of GIF objects.
 */
export async function fetchGifBatch({
  source = 'mix',
  query = '',
  giphyKey = '',
  seenUrls = new Set()
} = {}) {
  const tasks = [];

  if (source === 'giphy') {
    if (giphyKey) {
      tasks.push(fetchGiphyGifs({ apiKey: giphyKey, query, count: 14 }));
    } else {
      // Fallback to wikimedia + anime if giphy selected without key yet
      tasks.push(fetchWikimediaGifs({ query, count: 8 }));
    }
  } else if (source === 'wikimedia') {
    tasks.push(fetchWikimediaGifs({ query, count: 12 }));
  } else if (source === 'cats') {
    tasks.push(fetchCatGifs({ query, count: 5 }));
  } else if (source === 'dogs') {
    tasks.push(fetchDogGifs({ count: 5 }));
  } else if (source === 'anime') {
    tasks.push(fetchNekosBestGifs({ query, count: 8 }));
  } else if (source === 'yesno') {
    tasks.push(fetchYesNoGifs({ query, count: 4 }));
  } else {
    // 'mix' mode! Combine open APIs intelligently
    if (giphyKey) {
      tasks.push(fetchGiphyGifs({ apiKey: giphyKey, query, count: 8 }));
    }
    if (query && query.trim()) {
      // When user typed a search query, prioritize searchable APIs
      tasks.push(fetchWikimediaGifs({ query, count: 8 }));
      tasks.push(fetchNekosBestGifs({ query, count: 4 }));
      const qLower = normalizeSearchQuery(query).toLowerCase();
      if (qLower.includes('cat')) tasks.push(fetchCatGifs({ query: '', count: 3 }));
      if (qLower.includes('dog') || qLower.includes('puppy')) tasks.push(fetchDogGifs({ count: 3 }));
      if (['yes', 'no', 'maybe'].includes(qLower)) tasks.push(fetchYesNoGifs({ query, count: 3 }));
    } else {
      tasks.push(fetchWikimediaGifs({ count: 5 }));
      tasks.push(fetchNekosBestGifs({ count: 4 }));
      tasks.push(fetchCatGifs({ count: 3 }));
      tasks.push(fetchDogGifs({ count: 3 }));
      tasks.push(fetchYesNoGifs({ count: 2 }));
    }
  }

  const settled = await Promise.allSettled(tasks);
  const collected = [];

  for (const res of settled) {
    if (res.status === 'fulfilled' && Array.isArray(res.value)) {
      collected.push(...res.value);
    }
  }

  // Deduplicate within batch and against recently seen URLs
  const uniqueMap = new Map();
  for (const item of collected) {
    if (!item || !item.url) continue;
    if (!uniqueMap.has(item.url)) {
      uniqueMap.set(item.url, item);
    }
  }

  let fresh = Array.from(uniqueMap.values()).filter((item) => !seenUrls.has(item.url));
  if (fresh.length === 0) {
    fresh = Array.from(uniqueMap.values());
  }

  // Shuffle interleaved results so sources alternate nicely
  for (let i = fresh.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [fresh[i], fresh[j]] = [fresh[j], fresh[i]];
  }

  return fresh;
}
