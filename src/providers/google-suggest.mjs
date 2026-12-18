const PRODUCT_MODIFIERS = [
  '',
  'giá',
  'giá rẻ',
  'chính hãng',
  'cũ',
  'dưới',
  'tốt nhất',
  'cho sinh viên',
  'review',
  'so sánh',
  'nào tốt',
  'có nên mua',
  '2026',
];

const ALPHABET_VI = [
  'a', 'b', 'c', 'd', 'đ', 'e', 'g', 'h', 'i', 'k', 'l', 'm',
  'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'x',
  '1', '2', '3', '5',
];

async function querySingleSuggest(query, hl = 'vi', gl = 'vn') {
  const url = new URL('https://suggestqueries.google.com/complete/search');
  url.searchParams.set('client', 'firefox');
  url.searchParams.set('hl', hl);
  url.searchParams.set('gl', gl);
  url.searchParams.set('q', query);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const resp = await fetch(url.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return [];
    const json = await resp.json();
    if (Array.isArray(json) && Array.isArray(json[1])) {
      return json[1].map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
    }
    return [];
  } catch {
    clearTimeout(timer);
    return [];
  }
}

export async function harvestAutocomplete({ seeds = [], depth = 'standard' }) {
  const cleanSeeds = seeds
    .map((s) => String(s || '').trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 5);

  if (cleanSeeds.length === 0) {
    throw new Error('Vui lòng nhập ít nhất 1 từ khóa gốc để quét Google Autocomplete.');
  }

  const queries = [];
  for (const seed of cleanSeeds) {
    for (const mod of PRODUCT_MODIFIERS) {
      queries.push(mod ? `${seed} ${mod}` : seed);
    }
    queries.push(`mua ${seed}`);
    queries.push(`giá ${seed}`);
    if (depth === 'deep') {
      for (const ch of ALPHABET_VI) {
        queries.push(`${seed} ${ch}`);
      }
    }
  }

  const uniqueQueries = Array.from(new Set(queries));
  const collected = new Set(cleanSeeds);

  const CONCURRENCY = 6;
  for (let i = 0; i < uniqueQueries.length; i += CONCURRENCY) {
    const batch = uniqueQueries.slice(i, i + CONCURRENCY);
    const batchResults = await Promise.all(batch.map((q) => querySingleSuggest(q)));
    for (const list of batchResults) {
      for (const kw of list) {
        if (kw.length <= 80) collected.add(kw);
      }
    }
  }

  return {
    queriesRun: uniqueQueries.length,
    keywords: Array.from(collected),
  };
}
