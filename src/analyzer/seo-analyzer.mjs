const KNOWN_BRANDS = [
  'asus', 'acer', 'dell', 'hp', 'lenovo', 'msi', 'apple', 'macbook', 'iphone', 'ipad',
  'samsung', 'lg', 'sony', 'xiaomi', 'redmi', 'oppo', 'vivo', 'realme', 'gigabyte', 'aorus',
  'asrock', 'intel', 'amd', 'nvidia', 'kingston', 'corsair', 'logitech', 'razer', 'steelseries',
  'hyperx', 'akko', 'keychron', 'dareu', 'edra', 'viewsonic', 'benq', 'aoc', 'philips', 'hikvision',
  'dahua', 'ezviz', 'imou', 'tp-link', 'viettel', 'anker', 'baseus', 'ugreen', 'jbl', 'marshall',
  'bose', 'canon', 'brother', 'epson', 'ricoh', 'daikin', 'panasonic', 'toshiba', 'electrolux',
  'bosch', 'casper', 'aqua', 'sharp', 'sunhouse', 'kangaroo', 'karofi', 'garmin', 'huawei', 'surface',
];

const INFO_PATTERNS = [
  /\b(là gì|la gi|cách|cach|hướng dẫn|huong dan|kinh nghiệm|kinh nghiem|mẹo|meo|thủ thuật|thu thuat|tại sao|tai sao|vì sao|lỗi|loi|khắc phục|sửa)\b/i,
];

const COMMERCIAL_GUIDE_PATTERNS = [
  /\b(có nên mua|co nen mua|nên mua|nen mua|nào tốt|nao tot|hãng nào|loại nào|tốt nhất|tot nhat|top \d+|bảng xếp hạng|so sánh|so sanh|\bvs\b|review|đánh giá|danh gia|tư vấn|tu van)\b/i,
];

const TRANSACTIONAL_PATTERNS = [
  /\b(mua|bán|ban|giá|gia|báo giá|bao gia|khuyến mãi|khuyen mai|trả góp|tra gop|chính hãng|chinh hang|cũ|cu|like new|thanh lý|ở đâu|o dau|hà nội|tphcm|hcm|đà nẵng)\b/i,
];

const PRICE_PATTERNS = [
  { rx: /\b(dưới|duoi)\s*(\d+)\s*(triệu|tr|trieu|k|nghìn)\b/i, fmt: (m) => `Dưới ${m[2]} ${m[3]}` },
  { rx: /\b(từ|tu)\s*(\d+)\s*(đến|den|-)\s*(\d+)\s*(triệu|tr|trieu)\b/i, fmt: (m) => `Từ ${m[2]}-${m[4]} triệu` },
  { rx: /\b(tầm|tam|khoảng|khoang)\s*(\d+)\s*(triệu|tr|trieu)\b/i, fmt: (m) => `Tầm ${m[2]} triệu` },
  { rx: /\b(giá rẻ|gia re|bình dân)\b/i, fmt: () => 'Giá rẻ' },
  { rx: /\b(cao cấp|cao cap|flagship)\b/i, fmt: () => 'Cao cấp' },
];

const ATTRIBUTE_PATTERNS = [
  'gaming', 'đồ họa', 'do hoa', 'văn phòng', 'van phong', 'sinh viên', 'sinh vien',
  'lập trình', 'lap trinh', 'mỏng nhẹ', 'mong nhe', 'cảm ứng', 'cam ung',
  '24 inch', '27 inch', '32 inch', '14 inch', '15.6 inch', '16 inch',
  '144hz', '165hz', '240hz', '4k', '2k', 'oled', 'ips', 'mini led',
  '8gb', '16gb', '32gb', '64gb', '256gb', '512gb', '1tb', '2tb',
  'core i3', 'core i5', 'core i7', 'core i9', 'ryzen 5', 'ryzen 7', 'ryzen 9',
  'rtx 3050', 'rtx 4050', 'rtx 4060', 'rtx 4070', 'rtx 4080', 'rtx 4090',
  'không dây', 'bluetooth', 'cơ', 'custom', 'cũ', 'chính hãng',
];

const KNOWN_SERIES_TOKENS = [
  'legion', 'ideapad', 'thinkpad', 'thinkbook', 'yoga', 'loq',
  'rog', 'strix', 'zephyrus', 'tuf', 'vivobook', 'zenbook', 'proart',
  'inspiron', 'latitude', 'xps', 'alienware', 'vostro',
  'pavilion', 'envy', 'omen', 'victus', 'elitebook', 'probook',
  'nitro', 'predator', 'aspire', 'swift',
  'katana', 'cyborg', 'stealth', 'raider', 'modern', 'prestige',
  'ultrasharp', 'odyssey', 'ultragear', 'pro max', 'ultra', 'air', 'pro',
];

export function removeVietnameseAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function hasVietnameseDiacritics(str) {
  const s = String(str || '').toLowerCase();
  return s !== removeVietnameseAccents(s);
}

const VI_MONTH_MAP = {
  JAN: 1, JANUARY: 1, T1: 1,
  FEB: 2, FEBRUARY: 2, T2: 2,
  MAR: 3, MARCH: 3, T3: 3,
  APR: 4, APRIL: 4, T4: 4,
  MAY: 5, T5: 5,
  JUN: 6, JUNE: 6, T6: 6,
  JUL: 7, JULY: 7, T7: 7,
  AUG: 8, AUGUST: 8, T8: 8,
  SEP: 9, SEPTEMBER: 9, T9: 9,
  OCT: 10, OCTOBER: 10, T10: 10,
  NOV: 11, NOVEMBER: 11, T11: 11,
  DEC: 12, DECEMBER: 12, T12: 12,
};

export function formatMonthVi(mObj, fullWord = true) {
  if (!mObj) return '';
  let mNum = VI_MONTH_MAP[String(mObj.month || '').toUpperCase()] || 0;
  let yr = Number(mObj.year || 0);
  if ((!mNum || !yr) && mObj.label) {
    const [p0, p1] = String(mObj.label).split('/');
    if (!mNum && p0) mNum = VI_MONTH_MAP[p0.trim().toUpperCase()] || 0;
    if (!yr && p1) yr = Number(p1.trim()) || 0;
  }
  if (mNum && yr) return fullWord ? `Tháng ${mNum}/${yr}` : `T${mNum}/${yr}`;
  return String(mObj.label || '');
}

function parseMonthNumYear(mObj) {
  if (!mObj) return { monthNum: 0, year: 0 };
  let mNum = VI_MONTH_MAP[String(mObj.month || '').toUpperCase()] || 0;
  let yr = Number(mObj.year || 0);
  if ((!mNum || !yr) && mObj.label) {
    const [p0, p1] = String(mObj.label).split('/');
    if (!mNum && p0) mNum = VI_MONTH_MAP[p0.trim().toUpperCase()] || 0;
    if (!yr && p1) yr = Number(p1.trim()) || 0;
  }
  return { monthNum: mNum, year: yr };
}

export function computeSeasonality(monthly = [], rawRecord = {}) {
  if (!Array.isArray(monthly) || monthly.length === 0) {
    return {
      trendPct: 0,
      trendStatus: 'stable',
      peakMonth: '',
      threeMonthChangePct: null,
      threeMonthChangeInf: false,
      threeMonthBaseLabel: '',
      latestMonthLabel: '',
      yoyChangePct: null,
      yoyChangeInf: false,
      yoyBaseSearches: rawRecord?.yoyBaseSearches ?? null,
      yoyBaseLabel: rawRecord?.yoyBaseLabel || '',
    };
  }

  // Ensure chronological order before calculating 3-Month Change & YoY Change
  const ordered = monthly
    .map((m, idx) => {
      const { monthNum, year } = parseMonthNumYear(m);
      return {
        raw: m,
        monthNum,
        year,
        sortKey: year > 0 && monthNum > 0 ? year * 12 + monthNum : idx,
        searches: Number(m?.searches || 0),
      };
    })
    .sort((a, b) => a.sortKey - b.sortKey);

  let peak = ordered[0];
  for (const m of ordered) {
    if (m.searches >= peak.searches) peak = m;
  }
  const peakVi = formatMonthVi(peak.raw, true);
  const peakMonth =
    peak.searches > 0 ? `${peakVi} (${Number(peak.searches).toLocaleString('vi-VN')})` : '';

  const latest = ordered[ordered.length - 1];
  const latestVal = latest.searches;
  const latestMonthLabel = formatMonthVi(latest.raw, false);
  const latestAbs = latest.year > 0 && latest.monthNum > 0 ? latest.year * 12 + (latest.monthNum - 1) : null;

  // Official Google Keyword Planner "Three month change":
  // Compares latest finalized month directly against the exact calendar month 2 months prior (e.g. T11 vs T9)
  let threeMonthChangePct = null;
  let threeMonthChangeInf = false;
  let threeMonthBaseLabel = '';
  const base3 =
    latestAbs !== null
      ? ordered.find(
          (x) => x.year > 0 && x.monthNum > 0 && x.year * 12 + (x.monthNum - 1) === latestAbs - 2
        ) || null
      : ordered.length >= 3
        ? ordered[ordered.length - 3]
        : null;
  if (base3) {
    const base3Val = base3.searches;
    threeMonthBaseLabel = formatMonthVi(base3.raw, false);
    if (base3Val > 0) {
      threeMonthChangePct = Math.round(((latestVal - base3Val) / base3Val) * 100);
    } else if (latestVal > 0) {
      threeMonthChangeInf = true;
    } else {
      threeMonthChangePct = 0;
    }
  }

  // Official Google Keyword Planner "YoY change" (Year-over-Year):
  // Strictly compares latest finalized month against the exact same month 1 year prior (e.g. T11/2026 vs T11/2025)
  let yoyChangePct = null;
  let yoyChangeInf = false;
  let yoyBaseSearches = null;
  let yoyBaseLabel = '';

  if (latest.year > 0 && latest.monthNum > 0) {
    const expectedYoyYear = latest.year - 1;
    const expectedYoyMonth = latest.monthNum;
    const inArrayAnchor = ordered.find(
      (x) => x.year === expectedYoyYear && x.monthNum === expectedYoyMonth
    );
    if (inArrayAnchor) {
      yoyBaseSearches = inArrayAnchor.searches;
      yoyBaseLabel = formatMonthVi(inArrayAnchor.raw, false);
    } else if (rawRecord?.yoyBaseSearches != null && Number.isFinite(Number(rawRecord.yoyBaseSearches))) {
      // Only accept stored yoyBaseSearches when its calendar month strictly matches T{latest.monthNum}/{latest.year - 1}
      const parsedStored = rawRecord?.yoyBaseLabel
        ? parseMonthNumYear({ label: rawRecord.yoyBaseLabel })
        : { monthNum: 0, year: 0 };
      if (parsedStored.year === expectedYoyYear && parsedStored.monthNum === expectedYoyMonth) {
        yoyBaseSearches = Number(rawRecord.yoyBaseSearches);
        yoyBaseLabel = `T${expectedYoyMonth}/${expectedYoyYear}`;
      }
    }
  }

  if (yoyBaseSearches !== null && Number.isFinite(yoyBaseSearches)) {
    if (yoyBaseSearches > 0) {
      yoyChangePct = Math.round(((latestVal - yoyBaseSearches) / yoyBaseSearches) * 100);
    } else if (latestVal > 0) {
      yoyChangeInf = true;
    } else {
      yoyChangePct = 0;
    }
  }

  let trendPct = 0;
  let trendStatus = 'stable';
  if (threeMonthChangeInf) {
    trendPct = 999;
    trendStatus = 'rising';
  } else if (threeMonthChangePct !== null) {
    trendPct = threeMonthChangePct;
    if (threeMonthChangePct >= 18) trendStatus = 'rising';
    else if (threeMonthChangePct <= -18) trendStatus = 'declining';
  }

  return {
    trendPct,
    trendStatus,
    peakMonth,
    threeMonthChangePct,
    threeMonthChangeInf,
    threeMonthBaseLabel,
    latestMonthLabel,
    yoyChangePct,
    yoyChangeInf,
    yoyBaseSearches,
    yoyBaseLabel,
  };
}

const SERIES_TO_BRAND = [
  { tokens: ['vivobook', 'vivo book', 'zenbook', 'zen book', 'tuf gaming', 'rog ', 'proart'], brand: 'Asus' },
  { tokens: ['macbook', 'mac book', 'imac', 'mac mini'], brand: 'Apple' },
  { tokens: ['thinkpad', 'think pad', 'thinkbook', 'ideapad', 'idea pad', 'legion', 'loq'], brand: 'Lenovo' },
  { tokens: ['inspiron', 'latitude', 'xps', 'alienware', 'alien ware', 'vostro'], brand: 'Dell' },
  { tokens: ['pavilion', 'elitebook', 'elite book', 'probook', 'pro book', 'victus', 'omen'], brand: 'Hp' },
  { tokens: ['predator', 'aspire', 'nitro 5', 'nitro v'], brand: 'Acer' },
  { tokens: ['katana', 'cyborg', 'raider', 'stealth'], brand: 'Msi' },
  { tokens: ['ultragear', 'gram'], brand: 'Lg' },
  { tokens: ['odyssey', 'galaxy book'], brand: 'Samsung' },
];

function detectBrand(kwLower, noAccent) {
  const padded = ` ${noAccent} `;
  for (const rule of SERIES_TO_BRAND) {
    if (rule.tokens.some((tk) => padded.includes(` ${tk.trim()} `))) {
      return rule.brand;
    }
  }
  for (const b of KNOWN_BRANDS) {
    if (padded.includes(` ${b} `)) {
      return b.charAt(0).toUpperCase() + b.slice(1);
    }
  }
  return '';
}

function detectPriceSegment(kwLower) {
  for (const rule of PRICE_PATTERNS) {
    const m = kwLower.match(rule.rx);
    if (m) return rule.fmt(m);
  }
  return '';
}

function detectModifiers(kwLower, noAccent) {
  const found = [];
  for (const attr of ATTRIBUTE_PATTERNS) {
    if (kwLower.includes(attr) || noAccent.includes(removeVietnameseAccents(attr))) {
      const normalized = attr;
      if (!found.some((f) => removeVietnameseAccents(f) === removeVietnameseAccents(normalized))) {
        found.push(normalized);
      }
    }
  }
  return found.slice(0, 4);
}

function looksLikeSpecificProductSku(kwLower, noAccent, brand, priceSegment) {
  if (priceSegment) return false; // "laptop asus dưới 15 triệu" is a Category page, not a single SKU
  const hasSeries = KNOWN_SERIES_TOKENS.some((s) => ` ${noAccent} `.includes(` ${s} `));
  // Alphanumeric model codes like g15, gf66, g17, s24, m3, 5530, 15, 16, v15, t14...
  const tokens = noAccent.split(/\s+/);
  const hasModelToken = tokens.some(
    (t) =>
      (/^[a-z]{1,4}\d{1,4}[a-z0-9]*$/i.test(t) && !/^(4k|2k|8gb|16gb|32gb|64gb|1tb|2tb|i3|i5|i7|i9)$/i.test(t)) ||
      (hasSeries && /^\d{1,4}[a-z]{0,3}$/i.test(t) && !/^(2024|2025|2026|2027)$/i.test(t))
  );
  return Boolean((brand && hasSeries) || hasModelToken);
}

export function analyzeSingleKeyword(rawRecord) {
  const kw = String(rawRecord.keyword || '').trim().toLowerCase();
  const noAccentKey = removeVietnameseAccents(kw);
  const brand = rawRecord.aiAnalysis?.brand || detectBrand(kw, noAccentKey);
  const priceSegment = rawRecord.aiAnalysis?.priceSegment || detectPriceSegment(kw);
  const modifiers = rawRecord.aiAnalysis?.modifiers?.length
    ? rawRecord.aiAnalysis.modifiers
    : detectModifiers(kw, noAccentKey);

  // 1. Classify Search Intent
  let intent = 'Commercial';
  if (INFO_PATTERNS.some((rx) => rx.test(kw))) {
    intent = 'Informational';
  } else if (COMMERCIAL_GUIDE_PATTERNS.some((rx) => rx.test(kw))) {
    intent = 'Commercial';
  } else if (TRANSACTIONAL_PATTERNS.some((rx) => rx.test(kw)) || priceSegment) {
    intent = 'Transactional';
  } else if (looksLikeSpecificProductSku(kw, noAccentKey, brand, priceSegment)) {
    intent = 'Transactional';
  }

  // 2. Route Target SEO Page Type (3 canonical e-commerce SEO types: Category | Product_SKU | Blog_Guide)
  let pageType = 'Category';
  const isGuideOrCompare =
    INFO_PATTERNS.some((rx) => rx.test(kw)) || COMMERCIAL_GUIDE_PATTERNS.some((rx) => rx.test(kw));

  if (isGuideOrCompare) {
    pageType = 'Blog_Guide';
  } else if (looksLikeSpecificProductSku(kw, noAccentKey, brand, priceSegment)) {
    pageType = 'Product_SKU';
  } else {
    pageType = 'Category';
  }

  // Override / enrich if AI or SERP Top 10 already classified (normalizing legacy 'Filter' -> 'Category')
  if (rawRecord.aiAnalysis?.pageType) {
    pageType = rawRecord.aiAnalysis.pageType === 'Filter' ? 'Category' : rawRecord.aiAnalysis.pageType;
  }
  if (rawRecord.aiAnalysis?.intent) {
    intent = rawRecord.aiAnalysis.intent;
  }

  // 3. Seasonality (Official Google Keyword Planner 3-Month Change & YoY Change)
  const season = computeSeasonality(rawRecord.monthly || [], rawRecord);

  // 4. Default Topic Cluster Name (before SERP/AI override)
  const clusterName =
    rawRecord.aiAnalysis?.clusterName ||
    rawRecord.serpClusterPillar ||
    buildHeuristicClusterName(kw, noAccentKey, brand, priceSegment, pageType);

  // 5. Opportunity Score (0 - 100)
  const vol = Number(rawRecord.avgMonthlySearches || 0);
  const volScore = vol > 0 ? Math.min(42, Math.round(Math.log10(vol + 1) * 10.5)) : 0;
  const intentBonus =
    intent === 'Transactional' ? 24 : intent === 'Commercial' ? 19 : 11;
  const cpcBonus = rawRecord.highBid && rawRecord.highBid > 500 ? 10 : 4;
  const trendBonus = season.trendStatus === 'rising' ? 12 : season.trendStatus === 'declining' ? 2 : 7;
  const specificityBonus =
    brand || priceSegment || modifiers.length >= 1 || pageType === 'Product_SKU' ? 12 : 8;
  const opportunityScore = Math.min(
    100,
    Math.max(5, volScore + intentBonus + cpcBonus + trendBonus + specificityBonus)
  );

  return {
    ...rawRecord,
    keyword: kw,
    noAccentKey,
    hasDiacritics: hasVietnameseDiacritics(kw),
    brand,
    priceSegment,
    modifiers,
    intent,
    pageType,
    clusterName,
    trendPct: season.trendPct,
    trendStatus: season.trendStatus,
    peakMonth: season.peakMonth,
    threeMonthChangePct: season.threeMonthChangePct,
    threeMonthChangeInf: season.threeMonthChangeInf,
    threeMonthBaseLabel: season.threeMonthBaseLabel,
    latestMonthLabel: season.latestMonthLabel,
    yoyChangePct: season.yoyChangePct,
    yoyChangeInf: season.yoyChangeInf,
    yoyBaseSearches: season.yoyBaseSearches,
    yoyBaseLabel: season.yoyBaseLabel,
    opportunityScore,
  };
}

const PROTECTED_TECH_WORDS = new Set([
  ...KNOWN_BRANDS,
  ...KNOWN_SERIES_TOKENS.flatMap((s) => s.split(/\s+/)),
  'gaming', 'wireless', 'bluetooth', 'custom', 'switch', 'keycap', 'keycaps', 'layout',
  'fullsize', 'mini', 'led', 'rgb', 'oled', 'ips', 'amoled', 'retina', 'hz', 'inch',
  'gb', 'tb', 'ssd', 'hdd', 'ram', 'cpu', 'gpu', 'vga', 'rtx', 'gtx', 'core', 'ryzen',
  'windows', 'macos', 'office', 'laptop', 'pc', 'mouse', 'gear', 'plus', 'lite', 'fold',
  'flip', 'book', 'pad', 'pod', 'pods', 'watch', 'band', 'box', 'tv', 'smart', 'wifi',
  'mesh', 'router', 'camera', 'new', 'like', 'review', 'top', 'best', 'vs', 'full', 'size',
  'low', 'profile', 'silent', 'red', 'blue', 'brown', 'black', 'white', 'pink', 'silver',
  'gold', 'grey', 'gray', 'flow', 'flex', 'slim', 'thin', 'power', 'super', 'hyper',
  'cyber', 'laser', 'pixel',
]);

const MODIFIER_STRIP_RE =
  /\b(giá rẻ|gia re|chính hãng|chinh hang|cũ|mua|bán|ở đâu|o dau|tốt nhất|tot nhat|nên mua|nen mua|có nên mua|co nen mua|review|đánh giá|danh gia|2024|2025|2026|2027)\b/gi;

/**
 * Decode raw Vietnamese Telex typos typed when IME (Unikey/EVKey) was left in English mode,
 * e.g. "banf" -> "ban", "phims" -> "phim", "cow" -> "co", "ddieenj" -> "dien".
 * Protected English/brand/model words are returned untouched.
 */
export function decodeVietnameseTelexToken(rawToken) {
  const tok = removeVietnameseAccents(rawToken);
  if (!tok || tok.length <= 1 || PROTECTED_TECH_WORDS.has(tok) || /\d/.test(tok) || !/^[a-z]+$/.test(tok)) {
    return tok;
  }
  let s = tok.replace(/^dd/, 'd');
  s = s.replace(/aa/g, 'a').replace(/ee/g, 'e').replace(/oo/g, 'o');
  const m = s.match(/^([^aeiouy]*[aeiouy])(.*)$/);
  if (!m) return tok;
  // In Vietnamese phonology, f/j/w/s/r/x never appear after the first vowel of a native syllable
  const tail = m[2].replace(/[fsrxjw]/g, '');
  const candidate = m[1] + tail;
  return candidate.length >= 2 ? candidate : tok;
}

function hasRawTelexArtifact(kwLower) {
  const tokens = removeVietnameseAccents(kwLower).split(/\s+/).filter(Boolean);
  for (const tok of tokens) {
    if (PROTECTED_TECH_WORDS.has(tok) || /\d/.test(tok) || !/^[a-z]+$/.test(tok)) continue;
    if (/[fjwz]/.test(tok)) return true;
    if (/^dd[aeiouy]/.test(tok)) return true;
    const m = tok.match(/^([^aeiouy]*[aeiouy])(.*)$/);
    if (m && /[srxfjw]/.test(m[2])) return true;
  }
  return false;
}

function stripClusterModifiers(text) {
  const cleaned = String(text || '')
    .replace(MODIFIER_STRIP_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned || String(text || '').trim();
  return base.split(/\s+/).slice(0, 4).join(' ');
}

function isOneEditOrTranspose(a, b) {
  if (a === b) return false;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;

  if (la === lb) {
    let diffs = [];
    for (let i = 0; i < la; i++) {
      if (a[i] !== b[i]) {
        diffs.push(i);
        if (diffs.length > 2) return false;
      }
    }
    if (diffs.length === 1) return true;
    if (diffs.length === 2 && diffs[1] === diffs[0] + 1) {
      return a[diffs[0]] === b[diffs[1]] && a[diffs[1]] === b[diffs[0]];
    }
    return false;
  }

  const shorter = la < lb ? a : b;
  const longer = la < lb ? b : a;
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i++;
      j++;
    } else {
      if (skipped) return false;
      skipped = true;
      j++;
    }
  }
  return true;
}

function buildHeuristicClusterName(kw, noAccent, brand, priceSegment, pageType) {
  if (pageType === 'Product_SKU') {
    const words = kw.split(/\s+/).slice(0, 4).join(' ');
    return words;
  }
  if (priceSegment && brand) return `${brand} (${priceSegment})`;
  return stripClusterModifiers(kw);
}

/**
 * Unify unaccented variants, spacing variants ("legion5" vs "legion 5"), and Vietnamese Telex/orthographic typos
 * ("banf phims co" -> "bàn phím cơ") into the same canonical SEO target cluster WITHOUT altering raw search volumes.
 */
function unifyCanonicalClusters(analyzed = []) {
  if (analyzed.length <= 1) return analyzed;

  // Rank clean canonical representatives highest: proper Vietnamese diacritics + no Telex artifacts + highest volume + spaced words
  const rankedForCanonical = [...analyzed].sort((a, b) => {
    const cleanA = !hasRawTelexArtifact(a.keyword);
    const cleanB = !hasRawTelexArtifact(b.keyword);
    if (cleanA !== cleanB) return cleanA ? -1 : 1;
    if (Boolean(a.hasDiacritics) !== Boolean(b.hasDiacritics)) return a.hasDiacritics ? -1 : 1;
    const volDiff = (b.avgMonthlySearches || 0) - (a.avgMonthlySearches || 0);
    if (volDiff !== 0) return volDiff;
    return b.keyword.split(/\s+/).length - a.keyword.split(/\s+/).length;
  });

  const byNoAccent = new Map();
  const byCompact = new Map();
  const accentedPhraseDict = new Map();

  for (const item of rankedForCanonical) {
    if (hasRawTelexArtifact(item.keyword)) continue;
    const baseCluster = item.clusterName;
    const noAccKey = removeVietnameseAccents(stripClusterModifiers(baseCluster));
    if (!noAccKey) continue;
    const compactKey = noAccKey.replace(/\s+/g, '');

    const canonicalEntry = {
      clusterName: baseCluster,
      pageType: item.pageType,
      intent: item.intent,
      brand: item.brand,
      priceSegment: item.priceSegment,
      digitsSig: (noAccKey.match(/\d+/g) || []).join('|'),
    };

    if (!byNoAccent.has(noAccKey)) byNoAccent.set(noAccKey, canonicalEntry);
    if (compactKey && !byCompact.has(compactKey)) byCompact.set(compactKey, canonicalEntry);

    if (item.hasDiacritics) {
      const accTokens = item.keyword.split(/\s+/).filter(Boolean);
      const plainTokens = accTokens.map((t) => removeVietnameseAccents(t));
      for (let len = Math.min(3, accTokens.length); len >= 1; len--) {
        for (let i = 0; i + len <= accTokens.length; i++) {
          const pKey = plainTokens.slice(i, i + len).join(' ');
          const accVal = accTokens.slice(i, i + len).join(' ');
          if (pKey !== accVal && !accentedPhraseDict.has(pKey)) {
            accentedPhraseDict.set(pKey, accVal);
          }
        }
      }
    }
  }

  // Index fuzzy candidates by (digitsSig + length) so 1-edit checks run in O(1) even on 10,000-keyword lists
  const fuzzyBuckets = new Map();
  for (const [candKey, candEntry] of byNoAccent.entries()) {
    const bKey = `${candEntry.digitsSig}#${candKey.length}`;
    let arr = fuzzyBuckets.get(bKey);
    if (!arr) {
      arr = [];
      fuzzyBuckets.set(bKey, arr);
    }
    arr.push([candKey, candEntry]);
  }

  return analyzed.map((item) => {
    // Respect explicit manual/AI/SERP cluster assignments
    if (item.aiAnalysis?.clusterName || item.serpClusterPillar) return item;

    const rawClusterNoAcc = removeVietnameseAccents(stripClusterModifiers(item.clusterName));
    const decodedTokens = rawClusterNoAcc.split(/\s+/).map((t) => decodeVietnameseTelexToken(t));
    const decodedKey = stripClusterModifiers(decodedTokens.join(' '));
    const compactDecoded = decodedKey.replace(/\s+/g, '');

    let matched =
      byNoAccent.get(rawClusterNoAcc) ||
      byNoAccent.get(decodedKey) ||
      byCompact.get(compactDecoded) ||
      null;

    // 1-char typo / transposed-letter fallback for non-diacritic rows (preserving exact model numbers/digits)
    if (!matched && !item.hasDiacritics && decodedKey.length >= 7) {
      const sig = (decodedKey.match(/\d+/g) || []).join('|');
      const L = decodedKey.length;
      for (const candLen of [L, L - 1, L + 1]) {
        const bucket = fuzzyBuckets.get(`${sig}#${candLen}`);
        if (!bucket) continue;
        for (const [candKey, candEntry] of bucket) {
          if (isOneEditOrTranspose(decodedKey, candKey)) {
            matched = candEntry;
            break;
          }
        }
        if (matched) break;
      }
    }

    if (matched) {
      const manualOrAiPt = Boolean(item.aiAnalysis?.pageType);
      return {
        ...item,
        clusterName: matched.clusterName,
        pageType: manualOrAiPt ? item.pageType : matched.pageType,
        intent: item.aiAnalysis?.intent ? item.intent : matched.intent,
        brand: item.brand || matched.brand,
        priceSegment: item.priceSegment || matched.priceSegment,
      };
    }

    // Sub-phrase Telex restoration inside compound long-tail keywords (e.g. "banf phims co akko")
    if (decodedKey !== rawClusterNoAcc && accentedPhraseDict.size > 0) {
      const words = decodedKey.split(/\s+/);
      const restored = [];
      let idx = 0;
      let changed = false;
      while (idx < words.length) {
        let hit = null;
        let hitLen = 0;
        for (let len = Math.min(3, words.length - idx); len >= 1; len--) {
          const sliceKey = words.slice(idx, idx + len).join(' ');
          if (accentedPhraseDict.has(sliceKey)) {
            hit = accentedPhraseDict.get(sliceKey);
            hitLen = len;
            break;
          }
        }
        if (hit) {
          restored.push(hit);
          idx += hitLen;
          changed = true;
        } else {
          restored.push(words[idx]);
          idx++;
        }
      }
      if (changed) {
        return { ...item, clusterName: restored.join(' ') };
      }
    }

    return item;
  });
}

/**
 * Enrich full keyword list of a project using 100% original raw Google Ads metrics
 * without merging or summing accented/unaccented variants, while aligning typo/Telex/unaccented clusters.
 */
export function enrichProjectKeywords(records = []) {
  const analyzed = records.map((r) => analyzeSingleKeyword(r));
  const unified = unifyCanonicalClusters(analyzed);
  return unified.sort((a, b) => (b.avgMonthlySearches || 0) - (a.avgMonthlySearches || 0));
}
