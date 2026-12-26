import zlib from 'node:zlib';
import { cleanSerpTrackingUrl } from '../providers/serper.mjs';

// ============================================================================
// 1. Zero-Dependency PKZIP Archive Builder (Pure Node.js + node:zlib)
// ============================================================================

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32Buffer(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getDosDateTime(date = new Date()) {
  const yr = Math.max(1980, date.getFullYear());
  const dosDate = ((yr - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return { dosDate, dosTime };
}

function buildZipArchive(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const { dosDate, dosTime } = getDosDateTime(new Date());

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8');
    const crc = crc32Buffer(rawBuf);
    const compressed = zlib.deflateRawSync(rawBuf, { level: 6 });

    // Local File Header (30 bytes + file name)
    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0); // signature
    localHdr.writeUInt16LE(20, 4); // version needed (2.0)
    localHdr.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHdr.writeUInt16LE(8, 8); // compression method: deflate (8)
    localHdr.writeUInt16LE(dosTime, 10);
    localHdr.writeUInt16LE(dosDate, 12);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(compressed.length, 18);
    localHdr.writeUInt32LE(rawBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28); // extra field length

    localParts.push(localHdr, nameBuf, compressed);

    // Central Directory Header (46 bytes + file name)
    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0); // signature
    centralHdr.writeUInt16LE(20, 4); // version made by
    centralHdr.writeUInt16LE(20, 6); // version needed
    centralHdr.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHdr.writeUInt16LE(8, 10); // deflate
    centralHdr.writeUInt16LE(dosTime, 12);
    centralHdr.writeUInt16LE(dosDate, 14);
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(compressed.length, 20);
    centralHdr.writeUInt32LE(rawBuf.length, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt16LE(0, 30); // extra len
    centralHdr.writeUInt16LE(0, 32); // comment len
    centralHdr.writeUInt16LE(0, 34); // disk number
    centralHdr.writeUInt16LE(0, 36); // internal attrs
    centralHdr.writeUInt32LE(0, 38); // external attrs
    centralHdr.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHdr, nameBuf);
    offset += localHdr.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // central dir start disk
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

// ============================================================================
// 2. OpenXML (.xlsx) Primitives, Styles & Safe XML Encoding
// ============================================================================

function xmlEsc(val) {
  return String(val ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colToLetter(col1Based) {
  let n = col1Based;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sanitizeSheetTitle(title, fallback = 'Sheet') {
  const cleaned = String(title || fallback)
    .replace(/[:\\/?*[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31);
  return cleaned || fallback;
}

const STYLE = {
  DEFAULT: 0,
  HDR_LEFT: 1,
  HDR_CENTER: 2,
  HDR_RIGHT: 3,
  HDR_TEAL_LEFT: 4,
  HDR_TEAL_CENTER: 5,
  HDR_TEAL_RIGHT: 6,
  TEXT: 7,
  TEXT_BOLD: 8,
  TEXT_CENTER: 9,
  TEXT_MUTED_CENTER: 10,
  NUM: 11,
  NUM_BOLD: 12,
  LINK: 13,
  RANK_TOP3: 14,
  RANK_TOP10: 15,
  RANK_TOP30: 16,
  RANK_TOP100: 17,
  RANK_MISS: 18,
  TREND_UP: 19,
  TREND_DOWN: 20,
  TREND_FLAT: 21,
  BADGE_OLD_VOL: 22,
  WARN_CANNIBAL: 23,
  TOTAL_LABEL: 24,
  TOTAL_NUM: 25,
  REPORT_TITLE: 26,
  COMP_HIGH: 27,
  COMP_MED: 28,
  COMP_LOW: 29,
};

function buildStylesXml() {
  // Pure unformatted default OpenXML stylesheet: General number format (no thousand separators, no colors, no fills, no borders)
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1">
    <font><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="2">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
}

function buildWorksheetXml(sheetDef, isFirstSheet) {
  const { rows = [] } = sheetDef;

  // Build pure raw rows XML (no custom styles, no number formatting, no borders/fills, no hyperlinks, no AutoFilter/Freeze)
  const rowXmlList = [];
  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const rowObj = rows[rIdx];
    const rNum = rIdx + 1;
    const cells = Array.isArray(rowObj) ? rowObj : (rowObj.cells || []);
    const cellXmlList = [];

    for (let cIdx = 0; cIdx < cells.length; cIdx++) {
      const cell = cells[cIdx];
      if (cell === null || cell === undefined) continue;

      const isObj = typeof cell === 'object' && !Array.isArray(cell);
      const val = isObj ? cell.v : cell;
      const ref = `${colToLetter(cIdx + 1)}${rNum}`;

      if (typeof val === 'number' && Number.isFinite(val)) {
        cellXmlList.push(`<c r="${ref}" t="n"><v>${val}</v></c>`);
      } else if (val === '' || val === null || val === undefined) {
        // Leave empty cell unpopulated for clean raw spreadsheet structure
        continue;
      } else {
        cellXmlList.push(
          `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(val)}</t></is></c>`
        );
      }
    }

    rowXmlList.push(`<row r="${rNum}">${cellXmlList.join('')}</row>`);
  }

  const sheetViewsXml = `<sheetViews><sheetView ${isFirstSheet ? 'tabSelected="1" ' : ''}workbookViewId="0"/></sheetViews>`;

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  ${sheetViewsXml}
  <sheetData>${rowXmlList.join('')}</sheetData>
</worksheet>`;

  return { sheetXml, sheetRelsXml: null };
}

function assembleWorkbookBuffer(sheets) {
  const usedTitles = new Set();
  const normalizedSheets = sheets.map((s, idx) => {
    let title = sanitizeSheetTitle(s.title, `Sheet ${idx + 1}`);
    if (usedTitles.has(title.toLowerCase())) {
      title = sanitizeSheetTitle(`${title.slice(0, 27)} (${idx + 1})`);
    }
    usedTitles.add(title.toLowerCase());
    return { ...s, title };
  });

  const files = [];

  // 1. [Content_Types].xml
  const sheetOverrides = normalizedSheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('');

  files.push({
    name: '[Content_Types].xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheetOverrides}
</Types>`,
  });

  // 2. _rels/.rels
  files.push({
    name: '_rels/.rels',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
  });

  // 3. xl/workbook.xml
  const workbookSheetsXml = normalizedSheets
    .map(
      (s, i) => `<sheet name="${xmlEsc(s.title)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
    )
    .join('');
  files.push({
    name: 'xl/workbook.xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${workbookSheetsXml}</sheets>
</workbook>`,
  });

  // 4. xl/_rels/workbook.xml.rels
  const wbRels = normalizedSheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
    )
    .join('');
  const stylesRelId = `rId${normalizedSheets.length + 1}`;
  files.push({
    name: 'xl/_rels/workbook.xml.rels',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${wbRels}
  <Relationship Id="${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
  });

  // 5. xl/styles.xml
  files.push({
    name: 'xl/styles.xml',
    data: buildStylesXml(),
  });

  // 6. xl/worksheets/sheetN.xml (+ optional _rels/sheetN.xml.rels for clickable URLs)
  normalizedSheets.forEach((s, i) => {
    const { sheetXml, sheetRelsXml } = buildWorksheetXml(s, i === 0);
    files.push({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: sheetXml,
    });
    if (sheetRelsXml) {
      files.push({
        name: `xl/worksheets/_rels/sheet${i + 1}.xml.rels`,
        data: sheetRelsXml,
      });
    }
  });

  return buildZipArchive(files);
}

// ============================================================================
// 3. Domain Labels & SEO Formatting Helpers
// ============================================================================

const PAGE_TYPE_LABELS = {
  Category: 'Danh mục (Category)',
  Filter: 'Danh mục (Category)',
  Product_SKU: 'Sản phẩm (SKU)',
  Blog_Guide: 'Bài Blog / Tư vấn',
};

const INTENT_LABELS = {
  Transactional: 'Mua hàng',
  Commercial: 'Chọn mua',
  Informational: 'Thông tin',
  Navigational: 'Điều hướng',
};

const COMP_LABELS = {
  HIGH: 'Cao',
  MEDIUM: 'Trung bình',
  LOW: 'Thấp',
  UNSPECIFIED: '-',
};

const MONTH_MAP = {
  JANUARY: 1, JAN: 1, T1: 1,
  FEBRUARY: 2, FEB: 2, T2: 2,
  MARCH: 3, MAR: 3, T3: 3,
  APRIL: 4, APR: 4, T4: 4,
  MAY: 5, T5: 5,
  JUNE: 6, JUN: 6, T6: 6,
  JULY: 7, JUL: 7, T7: 7,
  AUGUST: 8, AUG: 8, T8: 8,
  SEPTEMBER: 9, SEP: 9, T9: 9,
  OCTOBER: 10, OCT: 10, T10: 10,
  NOVEMBER: 11, NOV: 11, T11: 11,
  DECEMBER: 12, DEC: 12, T12: 12,
};

function fmtMonthVi(raw) {
  if (!raw) return '';
  if (typeof raw === 'object') {
    const mNum = MONTH_MAP[String(raw.month || '').toUpperCase()] || 0;
    const yr = Number(raw.year || 0);
    if (mNum && yr) return `Tháng ${mNum}/${yr}`;
    return fmtMonthVi(raw.label || '');
  }
  return String(raw).replace(
    /\b(JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER|JAN|FEB|MAR|APR|JUN|JUL|AUG|SEP|OCT|NOV|DEC|T(?:1[0-2]|[1-9]))\/(\d{4})\b/gi,
    (_, mCode, yr) => {
      const mNum = MONTH_MAP[mCode.toUpperCase()];
      return mNum ? `Tháng ${mNum}/${yr}` : `${mCode}/${yr}`;
    }
  );
}

function fmtDateVi(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function fmtDateTimeVi(ts = Date.now()) {
  const d = new Date(Number(ts));
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

function normalizeUrlCompareKey(rawUrl = '') {
  return cleanSerpTrackingUrl(rawUrl).replace(/#.*$/, '').replace(/\/$/, '').toLowerCase();
}

function getRankStyleAndTier(rankNum, hasCheckedDomain, checkedDepth = 100) {
  if (rankNum != null && Number.isFinite(Number(rankNum))) {
    const r = Number(rankNum);
    const page = Math.max(1, Math.ceil(r / 10));
    if (r <= 3) return { val: r, style: STYLE.RANK_TOP3, tier: 'Top 1-3', pageLabel: `Trang ${page}` };
    if (r <= 5) return { val: r, style: STYLE.RANK_TOP10, tier: 'Top 4-5 (KPI Top 5)', pageLabel: `Trang ${page}` };
    if (r <= 10) return { val: r, style: STYLE.RANK_TOP10, tier: 'Top 6-10 (Trang 1)', pageLabel: `Trang ${page}` };
    if (r <= 30) return { val: r, style: STYLE.RANK_TOP30, tier: 'Top 11-30 (Trang 2-3)', pageLabel: `Trang ${page}` };
    return { val: r, style: STYLE.RANK_TOP100, tier: 'Top 31-100', pageLabel: `Trang ${page}` };
  }
  if (hasCheckedDomain) {
    return {
      val: `>${checkedDepth}`,
      style: STYLE.RANK_MISS,
      tier: `Ngoài Top ${checkedDepth}`,
      pageLabel: `Ngoài Top ${checkedDepth}`,
    };
  }
  return { val: '', style: STYLE.TEXT_MUTED_CENTER, tier: 'Chưa gắn domain', pageLabel: '' };
}

function getTrendStyle(pct) {
  const n = Number(pct || 0);
  if (n > 0) return STYLE.TREND_UP;
  if (n < 0) return STYLE.TREND_DOWN;
  return STYLE.TREND_FLAT;
}

function getCompStyle(comp) {
  if (comp === 'HIGH') return STYLE.COMP_HIGH;
  if (comp === 'MEDIUM') return STYLE.COMP_MED;
  if (comp === 'LOW') return STYLE.COMP_LOW;
  return STYLE.TEXT_MUTED_CENTER;
}

// ============================================================================
// 4. Dedicated Check Rank Workbook Builder (3 Sheets)
// ============================================================================

function buildCheckRankWorkbook(payload) {
  const items = Array.isArray(payload.items) ? payload.items : [];
  const targetDomain = String(
    payload.targetDomain ||
      items.find((it) => it.serpData?.checkedDomain)?.serpData?.checkedDomain ||
      ''
  ).trim();

  const hasAnyVolume = items.some((it) => it.avgMonthlySearches !== null && it.avgMonthlySearches !== undefined);
  const monthHeaders = hasAnyVolume
    ? (items.find((r) => Array.isArray(r.monthly) && r.monthly.length > 0)?.monthly || []).map((m) => m.label)
    : [];

  // --- SHEET 1: Bảng Check Rank ---
  const columns = [
    { label: '#', minWidth: 6, maxWidth: 8, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Từ khóa', minWidth: 26, maxWidth: 44, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Vị trí (Rank)', minWidth: 13, maxWidth: 15, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Trang Google', minWidth: 14, maxWidth: 16, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Nhóm Thứ hạng', minWidth: 19, maxWidth: 22, hdrStyle: STYLE.HDR_CENTER },
    { label: 'URL Đang Rank', minWidth: 42, maxWidth: 64, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Tiêu đề Trang trên Google', minWidth: 34, maxWidth: 56, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Cảnh báo Trùng URL (Cannibalization)', minWidth: 24, maxWidth: 48, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Đối thủ Top #1 Google', minWidth: 22, maxWidth: 34, hdrStyle: STYLE.HDR_LEFT },
  ];

  let volColIdx1Based = 0;
  if (hasAnyVolume) {
    volColIdx1Based = columns.length + 1;
    columns.push(
      { label: 'Volume TB / Tháng', minWidth: 17, maxWidth: 20, hdrStyle: STYLE.HDR_RIGHT },
      { label: 'Nguồn Volume', minWidth: 20, maxWidth: 28, hdrStyle: STYLE.HDR_CENTER },
      { label: 'Thay đổi 3 tháng (%)', minWidth: 16, maxWidth: 19, hdrStyle: STYLE.HDR_RIGHT },
      { label: 'Thay đổi cùng kỳ YoY (%)', minWidth: 18, maxWidth: 21, hdrStyle: STYLE.HDR_RIGHT },
      { label: 'Tháng Cao điểm', minWidth: 16, maxWidth: 20, hdrStyle: STYLE.HDR_CENTER }
    );
    for (const mh of monthHeaders) {
      columns.push({ label: fmtMonthVi(mh), minWidth: 14, maxWidth: 16, hdrStyle: STYLE.HDR_RIGHT });
    }
  }

  const rows = [
    {
      height: 28,
      cells: columns.map((c) => ({ v: c.label, s: c.hdrStyle })),
    },
  ];

  let totalVolSum = 0;
  const monthSums = new Array(monthHeaders.length).fill(0);
  const urlGroupMap = new Map();
  const tierCounts = { top3: 0, top4_5: 0, top6_10: 0, top11_30: 0, top31_100: 0, miss: 0 };

  items.forEach((item, idx) => {
    const sd = item.serpData || {};
    const pool = sd.rankedPool || sd.topResults || [];
    const checkedDom = sd.checkedDomain || targetDomain;
    const depth = sd.checkedDepth || 100;
    const rankInfo = getRankStyleAndTier(sd.ownDomainRank, Boolean(checkedDom), depth);

    const rNum = sd.ownDomainRank != null ? Number(sd.ownDomainRank) : null;
    if (rNum != null) {
      if (rNum <= 3) tierCounts.top3++;
      else if (rNum <= 5) tierCounts.top4_5++;
      else if (rNum <= 10) tierCounts.top6_10++;
      else if (rNum <= 30) tierCounts.top11_30++;
      else tierCounts.top31_100++;
    } else {
      tierCounts.miss++;
    }

    const cleanOwnUrl = cleanSerpTrackingUrl(sd.ownDomainUrl || '');
    const ownKey = normalizeUrlCompareKey(cleanOwnUrl);
    const ownHit = cleanOwnUrl
      ? pool.find((h) => normalizeUrlCompareKey(h.url) === ownKey) ||
        pool.find((h) => Number(h.position) === rNum)
      : null;
    const ownTitle = ownHit?.title || '';

    // Cannibalization detection (distinct URLs on same domain)
    const extraHits = [];
    if (checkedDom && cleanOwnUrl) {
      const seenKeys = new Set([ownKey]);
      for (const h of pool) {
        if (!h.url || !h.domain) continue;
        if (!(h.domain === checkedDom || h.domain.endsWith('.' + checkedDom))) continue;
        const hk = normalizeUrlCompareKey(h.url);
        if (!hk || seenKeys.has(hk)) continue;
        seenKeys.add(hk);
        extraHits.push(`#${h.position}: ${cleanSerpTrackingUrl(h.url)}`);
      }
    }

    const top1 = sd.topResults?.[0];
    const top1Label = top1?.domain ? `${top1.domain}` : '';

    // Accumulate URL Grouping stats for Sheet 2
    if (cleanOwnUrl && rNum != null) {
      if (!urlGroupMap.has(ownKey)) {
        urlGroupMap.set(ownKey, {
          url: cleanOwnUrl,
          title: ownTitle,
          keywords: [],
          bestRank: rNum,
          rankSum: 0,
          totalVolume: 0,
        });
      }
      const ug = urlGroupMap.get(ownKey);
      ug.keywords.push({ keyword: item.keyword, rank: rNum, vol: Number(item.avgMonthlySearches || 0) });
      if (rNum < ug.bestRank) ug.bestRank = rNum;
      ug.rankSum += rNum;
      ug.totalVolume += Number(item.avgMonthlySearches || 0);
      if (!ug.title && ownTitle) ug.title = ownTitle;
    }

    const rowCells = [
      { v: item.listIndex != null ? Number(item.listIndex) + 1 : idx + 1, s: STYLE.TEXT_MUTED_CENTER },
      { v: item.keyword || '', s: STYLE.TEXT_BOLD },
      { v: rankInfo.val, s: rankInfo.style },
      { v: rankInfo.pageLabel, s: STYLE.TEXT_CENTER },
      { v: rankInfo.tier, s: rankInfo.style },
      cleanOwnUrl ? { v: cleanOwnUrl } : { v: '' },
      { v: ownTitle, s: STYLE.TEXT },
      extraHits.length > 0
        ? { v: `+${extraHits.length} URL trùng (${extraHits.join(' | ')})`, s: STYLE.WARN_CANNIBAL }
        : { v: '', s: STYLE.TEXT },
      { v: top1Label, s: STYLE.TEXT },
    ];

    if (hasAnyVolume) {
      const hasVol = item.avgMonthlySearches !== null && item.avgMonthlySearches !== undefined;
      const volNum = hasVol ? Number(item.avgMonthlySearches) : '';
      if (hasVol) totalVolSum += volNum;

      const isArchived = Boolean(item.metricsFromArchive && hasVol);
      const archDate = fmtDateVi(item.metricsArchivedAt);
      const volSourceLabel = !hasVol
        ? ''
        : isArchived
          ? archDate
            ? `Cũ (${archDate})`
            : 'Dữ liệu cũ (>30 ngày)'
          : 'Mới (≤30 ngày)';

      const delta3mVal = item.threeMonthChangeInf
        ? '+∞'
        : item.threeMonthChangePct !== null && item.threeMonthChangePct !== undefined
          ? Math.round(Number(item.threeMonthChangePct))
          : item.trendPct !== null && item.trendPct !== undefined && Number(item.trendPct) !== 999
            ? Math.round(Number(item.trendPct))
            : '';
      const deltaYoyVal = item.yoyChangeInf
        ? '+∞'
        : item.yoyChangePct !== null && item.yoyChangePct !== undefined
          ? Math.round(Number(item.yoyChangePct))
          : '';

      rowCells.push(
        hasVol ? { v: volNum } : { v: '' },
        { v: volSourceLabel },
        hasVol ? { v: delta3mVal } : { v: '' },
        hasVol ? { v: deltaYoyVal } : { v: '' },
        { v: fmtMonthVi(item.peakMonth || '') }
      );

      const monthMap = new Map((item.monthly || []).map((m) => [m.label, Number(m.searches || 0)]));
      monthHeaders.forEach((mh, mIdx) => {
        if (hasVol && monthMap.has(mh)) {
          const mv = monthMap.get(mh);
          monthSums[mIdx] += mv;
          rowCells.push({ v: mv });
        } else {
          rowCells.push({ v: '' });
        }
      });
    }

    rows.push({ cells: rowCells });
  });

  const lastDataRow = rows.length;

  const sheet1 = {
    title: 'Bảng Check Rank',
    columns,
    rows,
    freezeTopRow: true,
    autoFilter: true,
    autoFilterLastRow: lastDataRow,
  };

  // --- SHEET 2: Gom Nhóm theo URL Rank ---
  const urlGroups = Array.from(urlGroupMap.values()).sort((a, b) => {
    if (b.keywords.length !== a.keywords.length) return b.keywords.length - a.keywords.length;
    return a.bestRank - b.bestRank;
  });

  const urlCols = [
    { label: '#', minWidth: 6, maxWidth: 8, hdrStyle: STYLE.HDR_TEAL_CENTER },
    { label: 'URL Đang Lên Top', minWidth: 46, maxWidth: 68, hdrStyle: STYLE.HDR_TEAL_LEFT },
    { label: 'Tiêu đề Trang', minWidth: 34, maxWidth: 56, hdrStyle: STYLE.HDR_TEAL_LEFT },
    { label: 'Số Từ khóa Lên Top', minWidth: 18, maxWidth: 20, hdrStyle: STYLE.HDR_TEAL_RIGHT },
    { label: 'Hạng Cao Nhất (#Best)', minWidth: 19, maxWidth: 22, hdrStyle: STYLE.HDR_TEAL_CENTER },
    { label: 'Hạng Trung Bình', minWidth: 16, maxWidth: 18, hdrStyle: STYLE.HDR_TEAL_CENTER },
    { label: 'Tổng Volume Nhóm URL', minWidth: 20, maxWidth: 24, hdrStyle: STYLE.HDR_TEAL_RIGHT },
    { label: 'Danh sách Từ khóa Đang Rank vào URL này', minWidth: 44, maxWidth: 72, hdrStyle: STYLE.HDR_TEAL_LEFT },
  ];

  const urlRows = [
    { height: 27, cells: urlCols.map((c) => ({ v: c.label, s: c.hdrStyle })) },
  ];

  if (urlGroups.length === 0) {
    urlRows.push({
      height: 22,
      cells: [
        { v: 1, s: STYLE.TEXT_MUTED_CENTER },
        { v: 'Chưa có URL nào của domain mục tiêu lọt Top 100 trong phiên này.', s: STYLE.TEXT },
        { v: '', s: STYLE.TEXT },
        { v: 0 },
        { v: '' },
        { v: '' },
        { v: 0 },
        { v: '', s: STYLE.TEXT },
      ],
    });
  } else {
    urlGroups.forEach((ug, idx) => {
      ug.keywords.sort((a, b) => a.rank - b.rank);
      const avgRank = Math.round((ug.rankSum / ug.keywords.length) * 10) / 10;
      const bestInfo = getRankStyleAndTier(ug.bestRank, true, 100);
      const kwSummary = ug.keywords.map((k) => `${k.keyword} (#${k.rank})`).join(', ');
      urlRows.push({
        height: 22,
        cells: [
          { v: idx + 1, s: STYLE.TEXT_MUTED_CENTER },
          { v: ug.url, s: STYLE.LINK, href: ug.url },
          { v: ug.title || '', s: STYLE.TEXT },
          { v: ug.keywords.length, s: STYLE.NUM_BOLD },
          { v: ug.bestRank, s: bestInfo.style },
          { v: avgRank, s: STYLE.TEXT_CENTER },
          { v: ug.totalVolume, s: STYLE.NUM_BOLD },
          { v: kwSummary, s: STYLE.TEXT },
        ],
      });
    });
  }

  const sheet2 = {
    title: 'Gom Nhóm theo URL Rank',
    columns: urlCols,
    rows: urlRows,
    freezeTopRow: true,
    autoFilter: urlGroups.length > 0,
  };

  // --- SHEET 3: Thống kê Thứ hạng ---
  const totalCnt = Math.max(1, items.length);
  const pct = (n) => Math.round((n / totalCnt) * 1000) / 10;
  const kpiTop5 = tierCounts.top3 + tierCounts.top4_5;
  const kpiTop10 = kpiTop5 + tierCounts.top6_10;
  const statCols = [
    { label: 'Hạng mục Thống kê Check Rank', minWidth: 34, maxWidth: 46, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Giá trị / Số lượng', minWidth: 20, maxWidth: 36, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Tỷ lệ (%)', minWidth: 16, maxWidth: 20, hdrStyle: STYLE.HDR_CENTER },
  ];
  const statRows = [
    { cells: statCols.map((c) => ({ v: c.label })) },
    { cells: [{ v: 'Tên miền theo dõi' }, { v: targetDomain || 'Chưa chỉ định domain' }, { v: '' }] },
    { cells: [{ v: 'Thời điểm xuất báo cáo' }, { v: fmtDateTimeVi() }, { v: '' }] },
    { cells: [{ v: 'Tổng số từ khóa kiểm tra' }, { v: items.length }, { v: 100 }] },
    { cells: [{ v: '[KPI Mục tiêu] Top 1 - 3 (Vị trí dẫn đầu)' }, { v: tierCounts.top3 }, { v: pct(tierCounts.top3) }] },
    { cells: [{ v: '[KPI Mục tiêu] Top 1 - 5 (Đạt chuẩn Top 5)' }, { v: kpiTop5 }, { v: pct(kpiTop5) }] },
    { cells: [{ v: '[KPI Mục tiêu] Top 1 - 10 (Tổng Trang 1 Google)' }, { v: kpiTop10 }, { v: pct(kpiTop10) }] },
    { cells: [{ v: 'Chi tiết nhóm: Hạng 4 - 5' }, { v: tierCounts.top4_5 }, { v: pct(tierCounts.top4_5) }] },
    { cells: [{ v: 'Chi tiết nhóm: Hạng 6 - 10' }, { v: tierCounts.top6_10 }, { v: pct(tierCounts.top6_10) }] },
    { cells: [{ v: 'Top 11 - 30 (Trang 2 - 3 tiệm cận)' }, { v: tierCounts.top11_30 }, { v: pct(tierCounts.top11_30) }] },
    { cells: [{ v: 'Top 31 - 100 (Trang 4 - 10)' }, { v: tierCounts.top31_100 }, { v: pct(tierCounts.top31_100) }] },
    { cells: [{ v: 'Ngoài Top 100 (Chưa có URL)' }, { v: tierCounts.miss }, { v: pct(tierCounts.miss) }] },
    { cells: [{ v: 'Tổng số URL khác nhau đang lên Top' }, { v: urlGroups.length }, { v: '' }] },
  ];

  const sheet3 = {
    title: 'Thống kê Thứ hạng',
    columns: statCols,
    rows: statRows,
    freezeTopRow: true,
    autoFilter: false,
  };

  return assembleWorkbookBuffer([sheet1, sheet2, sheet3]);
}

// ============================================================================
// 5. Dedicated Keyword Research & Project Workbook Builder (3 Sheets)
// ============================================================================

function buildKeywordResearchWorkbook(payload) {
  const items = Array.isArray(payload.items) ? payload.items : [];
  const showInferred = payload.showInferred !== false;
  const projectName = String(payload.projectName || payload.queryLabel || 'Nghiên cứu Từ khóa').trim();
  const targetDomain = String(payload.targetDomain || '').trim();
  const deviceBreakdown = payload.deviceBreakdown || null;
  const viewMode = payload.viewMode === 'cluster' ? 'cluster' : 'flat';

  const hasAnySerp = items.some((it) => Boolean(it.serpData));
  const monthHeaders = (items.find((r) => Array.isArray(r.monthly) && r.monthly.length > 0)?.monthly || []).map(
    (m) => m.label
  );

  // --- SHEET A: Danh sách Từ khóa Chi tiết ---
  const kwCols = [
    { label: '#', minWidth: 6, maxWidth: 8, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Từ khóa (Gốc Google Ads)', minWidth: 28, maxWidth: 46, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Nhóm Từ', minWidth: 11, maxWidth: 13, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Volume TB / Tháng', minWidth: 18, maxWidth: 20, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Dùng chung Volume với (Google Ads)', minWidth: 22, maxWidth: 34, hdrStyle: STYLE.HDR_LEFT },
  ];

  if (hasAnySerp) {
    kwCols.push(
      { label: 'Vị trí (Rank)', minWidth: 13, maxWidth: 15, hdrStyle: STYLE.HDR_CENTER },
      { label: 'URL Đang Rank', minWidth: 36, maxWidth: 58, hdrStyle: STYLE.HDR_LEFT }
    );
  }

  kwCols.push(
    { label: 'Thay đổi 3 tháng (%)', minWidth: 16, maxWidth: 19, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Thay đổi cùng kỳ YoY (%)', minWidth: 18, maxWidth: 21, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Cạnh tranh Ads', minWidth: 15, maxWidth: 17, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Chỉ số Cạnh tranh (0-100)', minWidth: 16, maxWidth: 18, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'CPC Trung bình (VNĐ)', minWidth: 16, maxWidth: 19, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'CPC Thấp (VNĐ)', minWidth: 15, maxWidth: 18, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'CPC Cao (VNĐ)', minWidth: 15, maxWidth: 18, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Impressions GSC', minWidth: 16, maxWidth: 20, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Organic Avg. Position (GSC)', minWidth: 17, maxWidth: 21, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Tháng Cao điểm', minWidth: 16, maxWidth: 19, hdrStyle: STYLE.HDR_CENTER }
  );

  if (showInferred) {
    kwCols.push(
      { label: '[Tự suy] Cụm Chủ đề Gợi ý', minWidth: 24, maxWidth: 38, hdrStyle: STYLE.HDR_TEAL_LEFT },
      { label: '[Tự suy] Loại Trang SEO', minWidth: 20, maxWidth: 24, hdrStyle: STYLE.HDR_TEAL_CENTER },
      { label: '[Tự suy] Search Intent', minWidth: 15, maxWidth: 18, hdrStyle: STYLE.HDR_TEAL_CENTER },
      { label: '[Tự suy] Thương hiệu', minWidth: 14, maxWidth: 20, hdrStyle: STYLE.HDR_TEAL_CENTER },
      { label: '[Tự suy] Phân khúc Giá', minWidth: 16, maxWidth: 22, hdrStyle: STYLE.HDR_TEAL_CENTER },
      { label: '[AI / SERP] URL Gợi ý', minWidth: 28, maxWidth: 48, hdrStyle: STYLE.HDR_TEAL_LEFT }
    );
  }

  const firstMonthCol1Based = kwCols.length + 1;
  for (const mh of monthHeaders) {
    kwCols.push({ label: fmtMonthVi(mh), minWidth: 14, maxWidth: 16, hdrStyle: STYLE.HDR_RIGHT });
  }

  const kwRows = [
    { height: 28, cells: kwCols.map((c) => ({ v: c.label, s: c.hdrStyle })) },
  ];

  let totalVolume = 0;
  let sharedDupCount = 0;
  const seenGlobalBuckets = new Set();
  const monthSums = new Array(monthHeaders.length).fill(0);
  const clustersMap = new Map();

  items.forEach((item, idx) => {
    const hasVol = item.avgMonthlySearches !== null && item.avgMonthlySearches !== undefined;
    const vol = hasVol ? Number(item.avgMonthlySearches) : 0;
    const bKey = String(item.volBucketKey || item.sharedVolWith || item.closeVariantOf || item.keyword || '')
      .trim()
      .toLowerCase();
    if (bKey && seenGlobalBuckets.has(bKey)) {
      if (vol > 0) sharedDupCount++;
    } else {
      if (bKey) seenGlobalBuckets.add(bKey);
      totalVolume += vol;
    }

    // Group into Topic Clusters for Sheet B (normalize legacy 'Filter' -> 'Category')
    const normPageType = item.pageType === 'Filter' ? 'Category' : item.pageType || 'Category';
    const cKey = `${item.clusterName || item.keyword}||${normPageType}`;
    if (!clustersMap.has(cKey)) {
      clustersMap.set(cKey, {
        clusterName: item.clusterName || item.keyword,
        pageType: normPageType,
        intent: item.intent || 'Commercial',
        suggestedSlug: item.aiAnalysis?.suggestedSlug || '',
        members: [],
        seenVolBuckets: new Set(),
        totalVolume: 0,
      });
    }
    const grp = clustersMap.get(cKey);
    grp.members.push(item);
    if (!bKey || !grp.seenVolBuckets.has(bKey)) {
      if (bKey) grp.seenVolBuckets.add(bKey);
      grp.totalVolume += vol;
    }
    if (!grp.suggestedSlug && item.aiAnalysis?.suggestedSlug) {
      grp.suggestedSlug = item.aiAnalysis.suggestedSlug;
    }

    const rowCells = [
      { v: idx + 1 },
      { v: item.keyword || '' },
      item.isSeed ? { v: 'Từ gốc' } : { v: '' },
      hasVol ? { v: vol } : { v: '' },
      { v: item.sharedVolWith || item.closeVariantOf || '' },
    ];

    if (hasAnySerp) {
      const sd = item.serpData;
      const cleanUrl = cleanSerpTrackingUrl(sd?.ownDomainUrl || '');
      if (sd) {
        const rk = getRankStyleAndTier(sd.ownDomainRank, Boolean(sd.checkedDomain || targetDomain), sd.checkedDepth || 100);
        rowCells.push({ v: rk.val === '-' ? '' : rk.val }, { v: cleanUrl });
      } else {
        rowCells.push({ v: '' }, { v: '' });
      }
    }

    const compKey = item.competition || 'UNSPECIFIED';
    const delta3mKw = item.threeMonthChangeInf
      ? '+∞'
      : item.threeMonthChangePct !== null && item.threeMonthChangePct !== undefined
        ? Math.round(Number(item.threeMonthChangePct))
        : item.trendPct !== null && item.trendPct !== undefined && Number(item.trendPct) !== 999
          ? Math.round(Number(item.trendPct))
          : '';
    const deltaYoyKw = item.yoyChangeInf
      ? '+∞'
      : item.yoyChangePct !== null && item.yoyChangePct !== undefined
        ? Math.round(Number(item.yoyChangePct))
        : '';
    const gscImpKw =
      item.gscImpressions !== null && item.gscImpressions !== undefined
        ? Number(item.gscImpressions)
        : item.gscOrganicMeta?.impressions !== null && item.gscOrganicMeta?.impressions !== undefined
          ? Number(item.gscOrganicMeta.impressions)
          : '';
    const orgPosKw =
      item.organicAvgPosition !== null && item.organicAvgPosition !== undefined && Number(item.organicAvgPosition) > 0
        ? Number(item.organicAvgPosition)
        : '';

    rowCells.push(
      hasVol ? { v: delta3mKw } : { v: '' },
      hasVol ? { v: deltaYoyKw } : { v: '' },
      { v: compKey === 'UNSPECIFIED' ? '' : (COMP_LABELS[compKey] || compKey) },
      item.competitionIndex != null ? { v: Number(item.competitionIndex) } : { v: '' },
      item.avgCpc != null && item.avgCpc > 0 ? { v: Number(item.avgCpc) } : { v: '' },
      item.lowBid != null && item.lowBid > 0 ? { v: Number(item.lowBid) } : { v: '' },
      item.highBid != null && item.highBid > 0 ? { v: Number(item.highBid) } : { v: '' },
      gscImpKw !== '' ? { v: gscImpKw } : { v: '' },
      orgPosKw !== '' ? { v: orgPosKw } : { v: '' },
      { v: fmtMonthVi(item.peakMonth || '') }
    );

    if (showInferred) {
      const cleanRankUrl = cleanSerpTrackingUrl(item.serpData?.ownDomainUrl || '');
      const slugOrUrl = item.aiAnalysis?.suggestedSlug || cleanRankUrl || '';
      rowCells.push(
        { v: item.clusterName || '' },
        { v: PAGE_TYPE_LABELS[item.pageType] || item.pageType || '' },
        { v: INTENT_LABELS[item.intent] || item.intent || '' },
        { v: item.brand || '' },
        { v: item.priceSegment || '' },
        { v: slugOrUrl }
      );
    }

    const monthMap = new Map((item.monthly || []).map((m) => [m.label, Number(m.searches || 0)]));
    monthHeaders.forEach((mh, mIdx) => {
      if (monthMap.has(mh)) {
        const mv = monthMap.get(mh);
        monthSums[mIdx] += mv;
        rowCells.push({ v: mv });
      } else {
        rowCells.push({ v: '' });
      }
    });

    kwRows.push({ cells: rowCells });
  });

  const lastKwDataRow = kwRows.length;

  const sheetKeywords = {
    title: 'Danh sách Từ khóa',
    columns: kwCols,
    rows: kwRows,
    freezeTopRow: true,
    autoFilter: true,
    autoFilterLastRow: lastKwDataRow,
  };

  // --- SHEET B: Gom Cụm Trang Đích (Pillar & Cluster Plan) ---
  const clusters = Array.from(clustersMap.values()).sort((a, b) => b.totalVolume - a.totalVolume);
  const clCols = [
    { label: '#', minWidth: 6, maxWidth: 8, hdrStyle: STYLE.HDR_TEAL_CENTER },
    { label: 'Cụm Chủ đề / Trang Đích Đề xuất', minWidth: 28, maxWidth: 44, hdrStyle: STYLE.HDR_TEAL_LEFT },
    { label: 'Từ khóa Trụ cột (Pillar)', minWidth: 26, maxWidth: 40, hdrStyle: STYLE.HDR_TEAL_LEFT },
    { label: 'Volume Từ Trụ cột', minWidth: 18, maxWidth: 20, hdrStyle: STYLE.HDR_TEAL_RIGHT },
    { label: 'Loại Trang Đích SEO', minWidth: 20, maxWidth: 24, hdrStyle: STYLE.HDR_TEAL_CENTER },
    { label: 'Search Intent', minWidth: 15, maxWidth: 18, hdrStyle: STYLE.HDR_TEAL_CENTER },
    { label: 'Tổng Volume Cụm', minWidth: 18, maxWidth: 20, hdrStyle: STYLE.HDR_TEAL_RIGHT },
    { label: 'Số Từ khóa', minWidth: 13, maxWidth: 15, hdrStyle: STYLE.HDR_TEAL_RIGHT },
    { label: 'URL Slug Gợi ý', minWidth: 24, maxWidth: 40, hdrStyle: STYLE.HDR_TEAL_LEFT },
    { label: 'Danh sách Từ khóa Thành viên trong Cụm', minWidth: 46, maxWidth: 74, hdrStyle: STYLE.HDR_TEAL_LEFT },
  ];

  const clRows = [
    { height: 28, cells: clCols.map((c) => ({ v: c.label, s: c.hdrStyle })) },
  ];

  clusters.forEach((c, idx) => {
    c.members.sort((a, b) => Number(b.avgMonthlySearches || 0) - Number(a.avgMonthlySearches || 0));
    const pillar = c.members[0] || {};
    const membersListStr = c.members
      .map((m) => `${m.keyword} (${Number(m.avgMonthlySearches || 0)})`)
      .join(', ');
    clRows.push({
      height: 22,
      cells: [
        { v: idx + 1, s: STYLE.TEXT_MUTED_CENTER },
        { v: c.clusterName, s: STYLE.TEXT_BOLD },
        { v: pillar.keyword || '', s: STYLE.TEXT_BOLD },
        { v: Number(pillar.avgMonthlySearches || 0), s: STYLE.NUM },
        { v: PAGE_TYPE_LABELS[c.pageType] || c.pageType, s: STYLE.TEXT_CENTER },
        { v: INTENT_LABELS[c.intent] || c.intent, s: STYLE.TEXT_CENTER },
        { v: c.totalVolume, s: STYLE.NUM_BOLD },
        { v: c.members.length, s: STYLE.NUM },
        { v: c.suggestedSlug || '', s: STYLE.TEXT },
        { v: membersListStr, s: STYLE.TEXT },
      ],
    });
  });

  const sheetClusters = {
    title: 'Gom Cụm Trang Đích',
    columns: clCols,
    rows: clRows,
    freezeTopRow: true,
    autoFilter: clusters.length > 0,
  };

  // --- SHEET C: Tổng quan & Tỷ trọng Thiết bị ---
  const ovCols = [
    { label: 'Chỉ số Tổng quan Chiến dịch / Phiên Tra cứu', minWidth: 36, maxWidth: 48, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Giá trị', minWidth: 24, maxWidth: 42, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Ghi chú Nguồn Dữ liệu', minWidth: 32, maxWidth: 52, hdrStyle: STYLE.HDR_LEFT },
  ];

  const risingCnt = items.filter((k) => k.trendStatus === 'rising').length;
  const ovRows = [
    { height: 27, cells: ovCols.map((c) => ({ v: c.label, s: c.hdrStyle })) },
    { height: 22, cells: [{ v: 'Dự án / Chủ đề tra cứu', s: STYLE.TEXT_BOLD }, { v: projectName, s: STYLE.TEXT_CENTER }, { v: targetDomain ? `Domain: ${targetDomain}` : 'Không gian Tra cứu Từ khóa SEO', s: STYLE.TEXT }] },
    { height: 22, cells: [{ v: 'Thời điểm xuất file Excel', s: STYLE.TEXT }, { v: fmtDateTimeVi(), s: STYLE.TEXT_CENTER }, { v: 'Keyword Planner SEO (Việt Nam • 2704)', s: STYLE.TEXT }] },
    { height: 22, cells: [{ v: 'Tổng số từ khóa trong bảng', s: STYLE.TEXT_BOLD }, { v: items.length, s: STYLE.NUM_BOLD }, { v: 'Giữ nguyên 100% Volume gốc có dấu / không dấu (Không cộng gộp)', s: STYLE.TEXT }] },
    { height: 22, cells: [{ v: 'Tổng lượt tìm kiếm / tháng', s: STYLE.TEXT_BOLD }, { v: totalVolume, s: STYLE.NUM_BOLD }, { v: `Chuỗi lịch sử: ${monthHeaders.length || 12} tháng Google Ads API${sharedDupCount > 0 ? ` (Đã khử trùng ${sharedDupCount} biến thể dùng chung Volume)` : ''}`, s: STYLE.TEXT }] },
    { height: 22, cells: [{ v: 'Số cụm trang đích đề xuất', s: STYLE.TEXT_BOLD }, { v: clusters.length, s: STYLE.NUM_BOLD }, { v: 'Gom nhóm chống trùng lặp nội dung (Cannibalization)', s: STYLE.TEXT }] },
    { height: 22, cells: [{ v: 'Số từ khóa đang tăng xu hướng (3 tháng qua)', s: STYLE.TEXT }, { v: risingCnt, s: STYLE.RANK_TOP3 }, { v: 'Tăng trưởng ≥ +18% trong 3 tháng gần nhất', s: STYLE.TEXT }] },
  ];

  if (deviceBreakdown && Number(deviceBreakdown.total) > 0) {
    ovRows.push(
      { cells: [{ v: 'Tỷ trọng Thiết bị: MOBILE (%)' }, { v: Number(deviceBreakdown.mobilePct || 0) }, { v: `${Number(deviceBreakdown.mobile || 0)} lượt (Gốc Google Ads DEVICE)` }] },
      { cells: [{ v: 'Tỷ trọng Thiết bị: DESKTOP (%)' }, { v: Number(deviceBreakdown.desktopPct || 0) }, { v: `${Number(deviceBreakdown.desktop || 0)} lượt (Gốc Google Ads DEVICE)` }] },
      { cells: [{ v: 'Tỷ trọng Thiết bị: TABLET (%)' }, { v: Number(deviceBreakdown.tabletPct || 0) }, { v: `${Number(deviceBreakdown.tablet || 0)} lượt (Gốc Google Ads DEVICE)` }] }
    );
  }

  const sheetOverview = {
    title: 'Tổng quan & Thiết bị',
    columns: ovCols,
    rows: ovRows,
    freezeTopRow: true,
    autoFilter: false,
  };

  // If user is currently viewing Cluster Mode, open Sheet "Gom Cụm Trang Đích" as the active first tab!
  const orderedSheets =
    viewMode === 'cluster'
      ? [sheetClusters, sheetKeywords, sheetOverview]
      : [sheetKeywords, sheetClusters, sheetOverview];

  return assembleWorkbookBuffer(orderedSheets);
}

function fmtDurationSecVi(sec = 0) {
  const s = Math.max(0, Math.round(Number(sec || 0)));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}p ${String(rem).padStart(2, '0')}s` : `${rem}s`;
}

// ============================================================================
// 6. Dedicated Google Search Console (GSC) Workbook Builder (4 Sheets)
// ============================================================================

function buildGscWorkbook(payload = {}) {
  const gsc = payload.gscReport || {};
  const showInferred = payload.showInferred !== false;
  const queries = Array.isArray(payload.queries) ? payload.queries : (gsc.queries || []);
  const pages = Array.isArray(payload.pages) ? payload.pages : (gsc.pages || []);
  const cannibal = Array.isArray(payload.cannibalization) ? payload.cannibalization : (gsc.cannibalization || []);
  const siteUrl = String(gsc.siteUrl || payload.siteUrl || '').trim();
  const ranges = gsc.ranges || {};
  const totals = gsc.totals?.current || {};
  const devices = gsc.devices || {};

  // Sheet 1: GSC Queries
  const qCols = [
    { label: '#', minWidth: 6, maxWidth: 8, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Top Queries', minWidth: 28, maxWidth: 46, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Clicks', minWidth: 12, maxWidth: 15, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Δ Clicks', minWidth: 12, maxWidth: 14, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Impressions', minWidth: 15, maxWidth: 18, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'CTR (%)', minWidth: 11, maxWidth: 14, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Position', minWidth: 12, maxWidth: 14, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Δ Position', minWidth: 12, maxWidth: 14, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Top Page (URL)', minWidth: 40, maxWidth: 62, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Search Volume (Ads)', minWidth: 18, maxWidth: 21, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Organic Impression Share (%)', minWidth: 18, maxWidth: 23, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Volume Source', minWidth: 18, maxWidth: 24, hdrStyle: STYLE.HDR_CENTER },
    ...(showInferred
      ? [{ label: '[Tự suy] SEO Opportunity Signals', minWidth: 28, maxWidth: 46, hdrStyle: STYLE.HDR_TEAL_LEFT }]
      : []),
  ];

  const qRows = [{ height: 28, cells: qCols.map((c) => ({ v: c.label, s: c.hdrStyle })) }];
  let sumClicks = 0;
  let sumImps = 0;
  let sumAdsVol = 0;

  queries.forEach((q, idx) => {
    const clicks = Number(q.clicks || 0);
    const imps = Number(q.impressions || 0);
    const pos = Number(q.position || 0);
    sumClicks += clicks;
    sumImps += imps;

    const posStyle =
      pos <= 3.5 ? STYLE.RANK_TOP3 : pos <= 10.5 ? STYLE.RANK_TOP10 : pos <= 30.5 ? STYLE.RANK_TOP30 : STYLE.RANK_TOP100;
    const cDelta = q.clicksDelta != null ? Number(q.clicksDelta) : null;
    const pDelta = q.positionDelta != null ? Number(q.positionDelta) : null;
    const cleanUrl = cleanSerpTrackingUrl(q.topPage || '');

    const hasVol = q.avgMonthlySearches !== null && q.avgMonthlySearches !== undefined;
    const volNum = hasVol ? Number(q.avgMonthlySearches) : '';
    if (hasVol) sumAdsVol += volNum;
    const isArch = Boolean(q.metricsFromArchive && hasVol);
    const volSrc = !hasVol ? '-' : isArch ? `Cũ (${fmtDateVi(q.metricsArchivedAt) || '>30d'})` : 'Mới (≤30 ngày)';

    const gscDays = Math.max(1, Number(ranges?.durationDays || ranges?.days || 28));
    let orgShareVal = '';
    if (q.organicSharePct !== null && q.organicSharePct !== undefined) {
      orgShareVal = Number(q.organicSharePct);
    } else if (hasVol && Number(volNum) > 0) {
      const estMarket = Number(volNum) * (gscDays / 30.4375);
      if (estMarket > 0) {
        const rawPct = (imps / estMarket) * 100;
        orgShareVal = imps === 0 ? 0 : rawPct >= 100 ? 100 : rawPct < 0.1 ? 0.1 : Math.round(rawPct * 10) / 10;
      }
    }

    const notes = [];
    if (q.flags?.isQuickWin) notes.push('Quick Win (Hạng 4-20)');
    if (q.flags?.isLowCtr) notes.push('CTR thấp (Tối ưu Title)');
    if (q.flags?.isCannibalized) notes.push(`Trùng ${q.competingUrlCount} URL`);
    if (q.flags?.isDeclining) notes.push('Đang tụt giảm');
    if (q.flags?.isGrowing) notes.push('Đang tăng trưởng');
    if (q.flags?.isVolumeGap) notes.push('Volume Ads cao >> Imp');

    qRows.push({
      cells: [
        { v: idx + 1 },
        { v: q.keyword || '' },
        { v: clicks },
        cDelta != null ? { v: cDelta } : { v: '' },
        { v: imps },
        { v: Number(q.ctr ?? 0) },
        { v: pos },
        pDelta != null ? { v: pDelta } : { v: '' },
        { v: cleanUrl },
        hasVol ? { v: volNum } : { v: '' },
        orgShareVal !== '' ? { v: orgShareVal } : { v: '' },
        { v: hasVol ? volSrc : '' },
        ...(showInferred ? [{ v: notes.join(' | ') }] : []),
      ],
    });
  });

  const lastQRow = qRows.length;

  const sheetQueries = {
    title: 'Queries',
    columns: qCols,
    rows: qRows,
    freezeTopRow: true,
    autoFilter: true,
    autoFilterLastRow: lastQRow,
  };

  // Sheet 2: Pages
  const pCols = [
    { label: '#', minWidth: 6, maxWidth: 8, hdrStyle: STYLE.HDR_TEAL_CENTER },
    { label: 'Pages (URL)', minWidth: 44, maxWidth: 68, hdrStyle: STYLE.HDR_TEAL_LEFT },
    { label: 'Clicks', minWidth: 13, maxWidth: 15, hdrStyle: STYLE.HDR_TEAL_RIGHT },
    { label: 'Δ Clicks (%)', minWidth: 14, maxWidth: 16, hdrStyle: STYLE.HDR_TEAL_RIGHT },
    { label: 'Impressions', minWidth: 15, maxWidth: 18, hdrStyle: STYLE.HDR_TEAL_RIGHT },
    { label: 'CTR (%)', minWidth: 11, maxWidth: 14, hdrStyle: STYLE.HDR_TEAL_CENTER },
    { label: 'Position', minWidth: 12, maxWidth: 14, hdrStyle: STYLE.HDR_TEAL_CENTER },
    { label: 'Queries', minWidth: 13, maxWidth: 15, hdrStyle: STYLE.HDR_TEAL_RIGHT },
    { label: 'Top Queries', minWidth: 44, maxWidth: 72, hdrStyle: STYLE.HDR_TEAL_LEFT },
  ];
  const pRows = [{ height: 28, cells: pCols.map((c) => ({ v: c.label, s: c.hdrStyle })) }];
  pages.forEach((p, idx) => {
    const cleanUrl = cleanSerpTrackingUrl(p.url || '');
    const topKwStr = (p.topKeywords || []).map((k) => `${k.keyword} (${k.clicks} click • #${k.position})`).join(', ');
    pRows.push({
      cells: [
        { v: idx + 1 },
        { v: cleanUrl || p.url || '' },
        { v: Number(p.clicks || 0) },
        p.clicksDelta != null ? { v: Number(p.clicksDeltaPct || 0) } : { v: '' },
        { v: Number(p.impressions || 0) },
        { v: Number(p.ctr ?? 0) },
        { v: Number(p.position || 0) },
        { v: Number(p.keywordCount || 0) },
        { v: topKwStr },
      ],
    });
  });

  const sheetPages = {
    title: 'Pages',
    columns: pCols,
    rows: pRows,
    freezeTopRow: true,
    autoFilter: pages.length > 0,
  };

  // Sheet 3: Cannibalization
  const cCols = [
    { label: '#', minWidth: 6, maxWidth: 8, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Query', minWidth: 26, maxWidth: 42, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Competing URLs', minWidth: 14, maxWidth: 16, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Total Clicks', minWidth: 13, maxWidth: 15, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Total Impressions', minWidth: 16, maxWidth: 18, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Primary Page', minWidth: 42, maxWidth: 64, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Competing Pages', minWidth: 46, maxWidth: 72, hdrStyle: STYLE.HDR_LEFT },
  ];
  const cRows = [{ height: 28, cells: cCols.map((c) => ({ v: c.label, s: c.hdrStyle })) }];
  if (cannibal.length === 0) {
    cRows.push({
      height: 22,
      cells: [
        { v: 1, s: STYLE.TEXT_MUTED_CENTER },
        { v: 'Không phát hiện từ khóa bị ăn thịt nội dung (Cannibalization) đáng kể trong kỳ này.', s: STYLE.TEXT },
        { v: 0, s: STYLE.TEXT_CENTER },
        { v: 0, s: STYLE.NUM },
        { v: 0, s: STYLE.NUM },
        { v: '', s: STYLE.TEXT },
        { v: '', s: STYLE.TEXT },
      ],
    });
  } else {
    cannibal.forEach((c, idx) => {
      const pri = c.primaryPage || {};
      const priStr = pri.url ? `${pri.url} (#${pri.position} • ${pri.sharePct}% Imp • ${pri.clicks} click)` : '';
      const secStr = (c.secondaryPages || [])
        .map((s) => `${s.url} (#${s.position} • ${s.sharePct}% Imp • ${s.clicks} click)`)
        .join(' | ');
      cRows.push({
        height: 22,
        cells: [
          { v: idx + 1, s: STYLE.TEXT_MUTED_CENTER },
          { v: c.keyword || '', s: STYLE.TEXT_BOLD },
          { v: Number(c.urlCount || 2), s: STYLE.COMP_HIGH },
          { v: Number(c.totalClicks || 0), s: STYLE.NUM_BOLD },
          { v: Number(c.totalImpressions || 0), s: STYLE.NUM },
          { v: priStr, s: STYLE.TEXT },
          { v: secStr, s: STYLE.WARN_CANNIBAL },
        ],
      });
    });
  }

  const sheetCannibal = {
    title: 'Cannibalization',
    columns: cCols,
    rows: cRows,
    freezeTopRow: true,
    autoFilter: cannibal.length > 0,
  };

  // Sheet 4: GSC Overview
  const ovCols = [
    { label: 'Google Search Console Metric', minWidth: 36, maxWidth: 48, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Value', minWidth: 22, maxWidth: 36, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Notes / Breakdown', minWidth: 30, maxWidth: 50, hdrStyle: STYLE.HDR_LEFT },
  ];
  const ovRows = [
    { height: 27, cells: ovCols.map((c) => ({ v: c.label, s: c.hdrStyle })) },
    { height: 22, cells: [{ v: 'Property', s: STYLE.TEXT_BOLD }, { v: siteUrl || '-', s: STYLE.TEXT_CENTER }, { v: gsc.accountEmail ? `Account: ${gsc.accountEmail}` : '', s: STYLE.TEXT }] },
    { height: 22, cells: [{ v: 'Date Range', s: STYLE.TEXT }, { v: `${ranges.startDate || ''} → ${ranges.endDate || ''}`, s: STYLE.TEXT_CENTER }, { v: ranges.prevStartDate ? `Previous period: ${ranges.prevStartDate} → ${ranges.prevEndDate}` : '', s: STYLE.TEXT }] },
    { height: 22, cells: [{ v: 'Total Clicks', s: STYLE.TEXT_BOLD }, { v: Number(totals.clicks || 0), s: STYLE.NUM_BOLD }, { v: `${queries.length} Queries • ${pages.length} Pages`, s: STYLE.TEXT }] },
    { height: 22, cells: [{ v: 'Total Impressions', s: STYLE.TEXT_BOLD }, { v: Number(totals.impressions || 0), s: STYLE.NUM_BOLD }, { v: 'Google Search Console API', s: STYLE.TEXT }] },
    { cells: [{ v: 'Average CTR (%)' }, { v: Number(totals.ctr || 0) }, { v: '' }] },
    { cells: [{ v: 'Average Position' }, { v: Number(totals.avgPosition || 0) }, { v: '' }] },
    { cells: [{ v: 'Device: MOBILE' }, { v: Number(devices.mobile?.clicks || 0) }, { v: `${devices.mobile?.clicksPct || 0}% Clicks • CTR ${devices.mobile?.ctr || 0}% • Pos ${devices.mobile?.position || '-'}` }] },
    { cells: [{ v: 'Device: DESKTOP' }, { v: Number(devices.desktop?.clicks || 0) }, { v: `${devices.desktop?.clicksPct || 0}% Clicks • CTR ${devices.desktop?.ctr || 0}% • Pos ${devices.desktop?.position || '-'}` }] },
    { cells: [{ v: 'Device: TABLET' }, { v: Number(devices.tablet?.clicks || 0) }, { v: `${devices.tablet?.clicksPct || 0}% Clicks • CTR ${devices.tablet?.ctr || 0}% • Pos ${devices.tablet?.position || '-'}` }] },
  ];

  const sheetOverview = {
    title: 'Overview',
    columns: ovCols,
    rows: ovRows,
    freezeTopRow: true,
    autoFilter: false,
  };

  const activeSub = payload.subView || 'queries';
  const ordered =
    activeSub === 'pages'
      ? [sheetPages, sheetQueries, sheetCannibal, sheetOverview]
      : activeSub === 'cannibal'
        ? [sheetCannibal, sheetQueries, sheetPages, sheetOverview]
        : [sheetQueries, sheetPages, sheetCannibal, sheetOverview];

  return assembleWorkbookBuffer(ordered);
}

// ============================================================================
// 7. Dedicated Google Analytics 4 (GA4 x GSC) Workbook Builder (Multi-Sheet)
// ============================================================================

const GA4_XLSX_KPI_META = [
  { key: 'totalUsers', en: 'Total Users', vi: 'Tổng số người dùng truy cập website trong kỳ/tháng', scope: 'GA4 • All Channels', fmt: 'int', mKey: 'totalUsers' },
  { key: 'avgEngagementSec', en: 'Avg. Engagement Time', vi: 'Thời gian tương tác trung bình mỗi phiên', scope: 'GA4 • All Channels', fmt: 'duration', mKey: 'avgEngagementSec' },
  { key: 'engagementRate', en: 'Engagement Rate', vi: 'Tỷ lệ tương tác', scope: 'GA4 • All Channels', fmt: 'pct', mKey: 'engagementRate' },
  { key: 'organicSearchSessions', en: 'Organic Search Sessions', vi: 'Số lượng phiên đổ về từ tìm kiếm tự nhiên (Organic Search)', scope: 'GA4 • Organic Search', fmt: 'int', mKey: 'organicSessions' },
  { key: 'directSessions', en: 'Direct Sessions', vi: 'Lưu lượng truy cập trực tiếp (Direct traffics)', scope: 'GA4 • Direct', fmt: 'int', mKey: 'directSessions' },
  { key: 'referralSessions', en: 'Referral Sessions', vi: 'Số lượng phiên đổ về từ các nguồn website khác (Referral)', scope: 'GA4 • Referral', fmt: 'int', mKey: 'referralSessions' },
  { key: 'gscAvgPosition', en: 'Average Position', vi: 'Vị trí trung bình của website (vị trí tìm kiếm trung bình)', scope: 'GSC • Search Console', fmt: 'pos', mKey: 'gscAvgPosition' },
  { key: 'googleOrganicSessions', en: 'Google Organic Sessions', vi: 'Số lượng phiên đổ về riêng từ Google (google / organic)', scope: 'GA4 • google / organic', fmt: 'int', mKey: 'googleOrganicSessions' },
  { key: 'activeUsers', en: 'Active Users', vi: 'Số người dùng hoạt động có tương tác (Active Users)', scope: 'GA4 • All Channels', fmt: 'int', mKey: 'activeUsers' },
  { key: 'newUsers', en: 'New Users', vi: 'Số người dùng mới truy cập lần đầu', scope: 'GA4 • All Channels', fmt: 'int', mKey: 'newUsers' },
  { key: 'totalSessions', en: 'Sessions (All Channels)', vi: 'Tổng số phiên truy cập toàn website (Mọi kênh)', scope: 'GA4 • All Channels', fmt: 'int', mKey: 'sessions' },
  { key: 'views', en: 'Views', vi: 'Tổng số lượt xem trang toàn website (Pageviews)', scope: 'GA4 • All Channels', fmt: 'int', mKey: 'views' },
  { key: 'bounceRate', en: 'Bounce Rate', vi: 'Tỷ lệ thoát phiên (100% - Engagement Rate)', scope: 'GA4 • All Channels', fmt: 'pct', mKey: 'bounceRate' },
  { key: 'conversions', en: 'Key Events', vi: 'Tổng sự kiện quan trọng / chuyển đổi', scope: 'GA4 • All Channels', fmt: 'int', mKey: 'conversions' },
  { key: 'revenue', en: 'Total Revenue', vi: 'Tổng doanh thu ghi nhận trên GA4', scope: 'GA4 • All Channels', fmt: 'int', mKey: 'revenue' },
  { key: 'gscClicks', en: 'Total Clicks (GSC)', vi: 'Tổng lượt nhấp tự nhiên từ Google Search Console', scope: 'GSC • Search Console', fmt: 'int', mKey: 'gscClicks' },
  { key: 'gscImpressions', en: 'Total Impressions (GSC)', vi: 'Tổng lượt hiển thị trên Google Search Console', scope: 'GSC • Search Console', fmt: 'int', mKey: 'gscImpressions' },
];

function formatGa4KpiXlsxCell(meta, rawVal) {
  if (rawVal == null || (meta.fmt === 'pos' && Number(rawVal) <= 0)) {
    return { v: '' };
  }
  if (meta.fmt === 'duration') {
    return { v: fmtDurationSecVi(rawVal) };
  }
  return { v: Number(rawVal) };
}

function buildGa4Workbook(payload = {}) {
  const ga4 = payload.ga4Report || {};
  const showInferred = payload.showInferred !== false;
  const pages = Array.isArray(payload.landingPages) ? payload.landingPages : (ga4.landingPages || []);
  const allPages = Array.isArray(payload.pagesAndScreens) ? payload.pagesAndScreens : (ga4.pagesAndScreens || []);
  const sources = Array.isArray(payload.sourceMediums) ? payload.sourceMediums : (ga4.sourceMediums || []);
  const siteSearch = Array.isArray(payload.siteSearchTerms) ? payload.siteSearchTerms : (ga4.siteSearchTerms || []);
  const monthly = Array.isArray(payload.monthlyBreakdown) ? payload.monthlyBreakdown : (ga4.monthlyBreakdown || []);
  const channels = Array.isArray(ga4.channels) ? ga4.channels : [];
  const devices = Array.isArray(ga4.devices) ? ga4.devices : [];
  const kpiSummary = ga4.websiteKpiSummary || {};
  const ranges = ga4.ranges || {};
  const hasRev = Boolean(ga4.hasAnyRevenue);

  const requestedKpiKeys = Array.isArray(payload.kpiColKeys) && payload.kpiColKeys.length > 0
    ? payload.kpiColKeys
    : GA4_XLSX_KPI_META.slice(0, 7).map((m) => m.key);
  const activeKpis = requestedKpiKeys
    .map((k) => GA4_XLSX_KPI_META.find((m) => m.key === k))
    .filter(Boolean);
  const kpiDefs = activeKpis.length > 0 ? activeKpis : GA4_XLSX_KPI_META.slice(0, 7);

  // --- SHEET 1: KPI Summary & Monthly (GA4 x GSC) ---
  const maxColsCount = Math.max(6, 2 + kpiDefs.length);
  const kpiCols = [
    { label: '#', minWidth: 6, maxWidth: 8, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Tên Chỉ Số Báo Cáo (KPI Metric)', minWidth: 44, maxWidth: 56, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Google Metric Name', minWidth: 24, maxWidth: 30, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Source / Scope', minWidth: 22, maxWidth: 26, hdrStyle: STYLE.HDR_CENTER },
    { label: `Current (${ranges.startDate || ''} → ${ranges.endDate || ''})`, minWidth: 20, maxWidth: 26, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Previous Period', minWidth: 18, maxWidth: 22, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Change (Δ / %)', minWidth: 16, maxWidth: 20, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Notes / Chi tiết', minWidth: 32, maxWidth: 52, hdrStyle: STYLE.HDR_TEAL_LEFT },
  ];
  while (kpiCols.length < maxColsCount) {
    kpiCols.push({ label: '', minWidth: 15, maxWidth: 22, hdrStyle: STYLE.HDR_RIGHT });
  }

  const padRow = (cells) => {
    const out = [...cells];
    while (out.length < kpiCols.length) out.push({ v: '', s: STYLE.TEXT });
    return out;
  };

  const kpiRows = [
    {
      height: 28,
      cells: padRow(kpiCols.slice(0, 8).map((c) => ({ v: c.label, s: c.hdrStyle }))),
    },
  ];

  const googleOrgExact = kpiSummary.googleOrganicSessions?.current ?? 0;
  kpiDefs.forEach((def, idx) => {
    const item = kpiSummary[def.key] || null;
    const curCell = item ? formatGa4KpiXlsxCell(def, item.current) : { v: '' };
    const prevCell =
      ga4.comparePrevious && item && item.previous != null
        ? formatGa4KpiXlsxCell(def, item.previous)
        : { v: '' };

    let deltaCell = { v: '' };
    if (ga4.comparePrevious && item && item.delta != null) {
      if (def.fmt === 'pos') {
        deltaCell = { v: Number(item.delta) };
      } else if (item.deltaPct != null) {
        deltaCell = { v: Number(item.deltaPct) };
      } else {
        deltaCell = { v: Number(item.delta) };
      }
    }

    let note = '';
    if (def.key === 'organicSearchSessions') {
      note = `Chiếm ${item?.sharePct || 0}% toàn site • Riêng google / organic: ${Number(googleOrgExact)} phiên`;
    } else if (def.key === 'directSessions' || def.key === 'referralSessions') {
      note = `Chiếm ${item?.sharePct || 0}% tổng phiên toàn Website`;
    } else if (def.key === 'gscAvgPosition' && ga4.gscLinkedSite?.siteUrl) {
      note = `GSC: ${ga4.gscLinkedSite.siteUrl} (Clicks: ${Number(kpiSummary.gscClicks?.current || 0)})`;
    } else if (def.key === 'totalUsers') {
      note = `Property: ${ga4.propertyName || ''} (${ga4.propertyId || ''}) — Đã khử trùng lặp toàn site`;
    }

    kpiRows.push({
      height: 22,
      cells: padRow([
        { v: idx + 1, s: STYLE.TEXT_MUTED_CENTER },
        { v: def.vi, s: STYLE.TEXT_BOLD },
        { v: def.en, s: STYLE.TEXT },
        { v: def.scope, s: def.key.startsWith('gsc') ? STYLE.RANK_TOP10 : STYLE.TEXT_CENTER },
        curCell,
        prevCell,
        deltaCell,
        { v: note, s: STYLE.TEXT },
      ]),
    });
  });

  if (monthly.length > 0) {
    kpiRows.push({ height: 16, cells: padRow([]) });
    const monthHdrCells = [
      { v: '#', s: STYLE.HDR_TEAL_CENTER },
      { v: 'Phân Rã Theo Từng Tháng (Month)', s: STYLE.HDR_TEAL_LEFT },
      ...kpiDefs.map((d) => ({ v: d.en, s: STYLE.HDR_TEAL_RIGHT })),
    ];
    kpiRows.push({ height: 27, cells: padRow(monthHdrCells) });
    monthly.forEach((m, mIdx) => {
      const mCells = [
        { v: mIdx + 1, s: STYLE.TEXT_MUTED_CENTER },
        { v: `${m.monthLabel || m.yearMonth} (${m.isoMonth || ''})`, s: STYLE.TEXT_BOLD },
        ...kpiDefs.map((d) => formatGa4KpiXlsxCell(d, m[d.mKey], false)),
      ];
      kpiRows.push({ height: 21, cells: padRow(mCells) });
    });
  }

  const sheetKpiSummary = {
    title: 'KPI & Monthly',
    columns: kpiCols,
    rows: kpiRows,
    freezeTopRow: true,
    autoFilter: false,
  };

  // --- SHEET 2: Source / Medium & Referral Websites ---
  const srcCols = [
    { label: '#', minWidth: 6, maxWidth: 8, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Session Source / Medium', minWidth: 32, maxWidth: 52, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Default Channel Group', minWidth: 20, maxWidth: 26, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Sessions', minWidth: 14, maxWidth: 18, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Δ Sessions (%)', minWidth: 15, maxWidth: 17, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Share (%)', minWidth: 12, maxWidth: 15, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Total Users', minWidth: 14, maxWidth: 18, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Engagement Rate (%)', minWidth: 18, maxWidth: 21, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Avg. Engagement Time', minWidth: 19, maxWidth: 21, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Key Events', minWidth: 14, maxWidth: 17, hdrStyle: STYLE.HDR_RIGHT },
  ];
  const srcRows = [{ height: 28, cells: srcCols.map((c) => ({ v: c.label, s: c.hdrStyle })) }];
  let sumSrcSess = 0;
  let sumSrcUsers = 0;
  let sumSrcConv = 0;
  sources.forEach((s, idx) => {
    const sess = Number(s.sessions || 0);
    const usr = Number(s.totalUsers || 0);
    const conv = Number(s.conversions || 0);
    sumSrcSess += sess;
    sumSrcUsers += usr;
    sumSrcConv += conv;
    const chStyle = s.isOrganic ? STYLE.RANK_TOP3 : s.isReferral ? STYLE.RANK_TOP10 : STYLE.TEXT_CENTER;
    srcRows.push({
      cells: [
        { v: idx + 1 },
        { v: s.sourceMedium || '(not set)' },
        { v: s.channelGroup || '' },
        { v: sess },
        s.sessionsDelta != null ? { v: Number(s.sessionsDeltaPct || 0) } : { v: '' },
        { v: Number(s.sharePct || 0) },
        { v: usr },
        { v: Number(s.engagementRate || 0) },
        { v: fmtDurationSecVi(s.avgEngagementSec) },
        { v: conv },
      ],
    });
  });
  const lastSrcRow = srcRows.length;
  const sheetSources = {
    title: 'Source & Referral',
    columns: srcCols,
    rows: srcRows,
    freezeTopRow: true,
    autoFilter: sources.length > 0,
    autoFilterLastRow: lastSrcRow,
  };

  // --- SHEET 3: Landing Pages (GA4) ---
  const lpCols = [
    { label: '#', minWidth: 6, maxWidth: 8, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Landing Page', minWidth: 38, maxWidth: 66, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Sessions', minWidth: 15, maxWidth: 18, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Δ Sessions (%)', minWidth: 15, maxWidth: 17, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Total Users', minWidth: 15, maxWidth: 18, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Active Users', minWidth: 15, maxWidth: 18, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Views', minWidth: 14, maxWidth: 18, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Engaged Sessions', minWidth: 17, maxWidth: 19, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Engagement Rate (%)', minWidth: 19, maxWidth: 21, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Bounce Rate (%)', minWidth: 16, maxWidth: 18, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Avg. Engagement Time', minWidth: 19, maxWidth: 21, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Key Events', minWidth: 15, maxWidth: 18, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Session Key Event Rate (%)', minWidth: 22, maxWidth: 25, hdrStyle: STYLE.HDR_CENTER },
  ];
  if (hasRev) {
    lpCols.push({ label: 'Total Revenue', minWidth: 16, maxWidth: 20, hdrStyle: STYLE.HDR_RIGHT });
  }
  if (showInferred) {
    lpCols.push({ label: '[Tự suy] SEO Signals', minWidth: 26, maxWidth: 44, hdrStyle: STYLE.HDR_TEAL_LEFT });
  }

  const lpRows = [{ height: 28, cells: lpCols.map((c) => ({ v: c.label, s: c.hdrStyle })) }];
  let sumSess = 0;
  let sumUsers = 0;
  let sumEng = 0;
  let sumConv = 0;
  let sumRev = 0;

  pages.forEach((p, idx) => {
    const sess = Number(p.sessions || 0);
    const usr = Number(p.totalUsers || 0);
    const actUsr = Number(p.activeUsers || 0);
    const eng = Number(p.engagedSessions || 0);
    const conv = Number(p.conversions || 0);
    const rev = Number(p.revenue || 0);
    sumSess += sess;
    sumUsers += usr;
    sumEng += eng;
    sumConv += conv;
    sumRev += rev;

    const er = Number(p.engagementRate || 0);
    const erStyle = er >= 60 ? STYLE.RANK_TOP3 : er >= 45 ? STYLE.RANK_TOP10 : STYLE.COMP_HIGH;

    const diag = [];
    if (p.flags?.isConverting) diag.push('Tạo chuyển đổi / đơn hàng');
    if (p.flags?.isLowEngagement) diag.push('Tương tác thấp (<45%)');
    if (p.flags?.isContentDecay) diag.push('Suy giảm traffic (Content Decay)');
    if (p.flags?.isGrowing) diag.push('Đang tăng trưởng mạnh');

    const cells = [
      { v: idx + 1 },
      { v: p.landingPage || '/' },
      { v: sess },
      p.sessionsDelta != null ? { v: Number(p.sessionsDeltaPct || 0) } : { v: '' },
      { v: usr },
      { v: actUsr },
      p.views != null ? { v: Number(p.views) } : { v: '' },
      { v: eng },
      { v: er },
      { v: Number(p.bounceRate ?? Math.max(0, 100 - er)) },
      { v: fmtDurationSecVi(p.avgEngagementSec) },
      { v: conv },
      { v: Number(p.convRate || 0) },
    ];
    if (hasRev) {
      cells.push({ v: rev });
    }
    if (showInferred) {
      cells.push({ v: diag.join(' | ') });
    }
    lpRows.push({ cells });
  });

  const lastLpRow = lpRows.length;

  const sheetPages = {
    title: 'Landing Pages',
    columns: lpCols,
    rows: lpRows,
    freezeTopRow: true,
    autoFilter: true,
    autoFilterLastRow: lastLpRow,
  };

  // --- SHEET 4: Pages & Screens (All Viewed Pages) ---
  const psCols = [
    { label: '#', minWidth: 6, maxWidth: 8, hdrStyle: STYLE.HDR_TEAL_CENTER },
    { label: 'Page Path', minWidth: 36, maxWidth: 62, hdrStyle: STYLE.HDR_TEAL_LEFT },
    { label: 'Page Title', minWidth: 30, maxWidth: 52, hdrStyle: STYLE.HDR_TEAL_LEFT },
    { label: 'Views', minWidth: 14, maxWidth: 18, hdrStyle: STYLE.HDR_TEAL_RIGHT },
    { label: 'Sessions', minWidth: 14, maxWidth: 18, hdrStyle: STYLE.HDR_TEAL_RIGHT },
    { label: 'Total Users', minWidth: 14, maxWidth: 18, hdrStyle: STYLE.HDR_TEAL_RIGHT },
    { label: 'Views / Session', minWidth: 16, maxWidth: 18, hdrStyle: STYLE.HDR_TEAL_CENTER },
    { label: 'Engagement Rate (%)', minWidth: 18, maxWidth: 21, hdrStyle: STYLE.HDR_TEAL_CENTER },
    { label: 'Avg. Engagement Time', minWidth: 18, maxWidth: 21, hdrStyle: STYLE.HDR_TEAL_CENTER },
    { label: 'Key Events', minWidth: 14, maxWidth: 17, hdrStyle: STYLE.HDR_TEAL_RIGHT },
  ];
  const psRows = [{ height: 28, cells: psCols.map((c) => ({ v: c.label, s: c.hdrStyle })) }];
  let sumPsViews = 0;
  let sumPsSess = 0;
  let sumPsUsers = 0;
  let sumPsConv = 0;
  allPages.forEach((p, idx) => {
    const vw = Number(p.views || 0);
    const sess = Number(p.sessions || 0);
    const usr = Number(p.totalUsers || 0);
    const conv = Number(p.conversions || 0);
    sumPsViews += vw;
    sumPsSess += sess;
    sumPsUsers += usr;
    sumPsConv += conv;
    psRows.push({
      cells: [
        { v: idx + 1 },
        { v: p.pagePath || '/' },
        { v: p.pageTitle || '' },
        { v: vw },
        { v: sess },
        { v: usr },
        { v: Number(p.viewsPerSession || 0) },
        { v: Number(p.engagementRate || 0) },
        { v: fmtDurationSecVi(p.avgEngagementSec) },
        { v: conv },
      ],
    });
  });
  const lastPsRow = psRows.length;
  const sheetAllPages = {
    title: 'Pages & Screens',
    columns: psCols,
    rows: psRows,
    freezeTopRow: true,
    autoFilter: allPages.length > 0,
    autoFilterLastRow: lastPsRow,
  };

  // --- SHEET 5: Site Search & Channels ---
  const chCols = [
    { label: 'Channel Group / Device / Search Term', minWidth: 32, maxWidth: 48, hdrStyle: STYLE.HDR_LEFT },
    { label: 'Dimension', minWidth: 18, maxWidth: 22, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Sessions / Event Count', minWidth: 18, maxWidth: 22, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Share (%)', minWidth: 13, maxWidth: 16, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Total Users', minWidth: 15, maxWidth: 18, hdrStyle: STYLE.HDR_RIGHT },
    { label: 'Engagement Rate / Ads Volume', minWidth: 22, maxWidth: 26, hdrStyle: STYLE.HDR_CENTER },
    { label: 'Key Events', minWidth: 14, maxWidth: 16, hdrStyle: STYLE.HDR_RIGHT },
  ];
  const chRows = [{ height: 28, cells: chCols.map((c) => ({ v: c.label, s: c.hdrStyle })) }];
  for (const c of channels) {
    chRows.push({
      cells: [
        { v: c.channel },
        { v: 'Channel Group' },
        { v: Number(c.sessions || 0) },
        { v: Number(c.sharePct || 0) },
        { v: Number(c.totalUsers || 0) },
        { v: Number(c.engagementRate || 0) },
        { v: Number(c.conversions || 0) },
      ],
    });
  }
  for (const d of devices) {
    chRows.push({
      cells: [
        { v: String(d.device || '').toUpperCase() },
        { v: 'Device Category' },
        { v: Number(d.sessions || 0) },
        { v: Number(d.sharePct || 0) },
        { v: Number(d.totalUsers || 0) },
        { v: Number(d.engagementRate || 0) },
        { v: Number(d.conversions || 0) },
      ],
    });
  }
  if (siteSearch.length > 0) {
    chRows.push({ cells: chCols.map(() => ({ v: '' })) });
    siteSearch.forEach((s) => {
      chRows.push({
        cells: [
          { v: s.keyword || '' },
          { v: 'Site Search Term' },
          { v: Number(s.searches || 0) },
          { v: '' },
          { v: Number(s.users || 0) },
          s.avgMonthlySearches != null ? { v: Number(s.avgMonthlySearches) } : { v: '' },
          { v: '' },
        ],
      });
    });
  }

  const sheetChannelsAndSearch = {
    title: 'Channels & Site Search',
    columns: chCols,
    rows: chRows,
    freezeTopRow: true,
    autoFilter: false,
  };

  const activeSub = payload.subView || 'kpi_summary';
  const ordered =
    activeSub === 'sources'
      ? [sheetSources, sheetKpiSummary, sheetPages, sheetAllPages, sheetChannelsAndSearch]
      : activeSub === 'pages'
        ? [sheetPages, sheetKpiSummary, sheetSources, sheetAllPages, sheetChannelsAndSearch]
        : activeSub === 'all_pages'
          ? [sheetAllPages, sheetKpiSummary, sheetPages, sheetSources, sheetChannelsAndSearch]
          : activeSub === 'site_search' || activeSub === 'channels'
            ? [sheetChannelsAndSearch, sheetKpiSummary, sheetSources, sheetPages, sheetAllPages]
            : [sheetKpiSummary, sheetSources, sheetPages, sheetAllPages, sheetChannelsAndSearch];

  return assembleWorkbookBuffer(ordered);
}

function buildGa4CustomWorkbook(payload = {}) {
  const reportTitle = String(payload.reportTitle || 'Bao cao Tuy chinh GA4').trim();
  const headers = Array.isArray(payload.headers) && payload.headers.length > 0 ? payload.headers : ['#', 'Dimension', 'Value'];
  const rows2D = Array.isArray(payload.rows2D) ? payload.rows2D : [];
  const totalsRow = Array.isArray(payload.totalsRow) ? payload.totalsRow : null;
  const metaRows = Array.isArray(payload.metaRows) ? payload.metaRows : [];

  const columns = headers.map((label, idx) => ({
    label: String(label ?? ''),
    minWidth: idx === 0 ? 6 : 16,
    maxWidth: 64,
  }));

  const sheetRows = [{ cells: headers.map((h) => ({ v: String(h ?? '') })) }];
  if (totalsRow && totalsRow.length > 0) {
    sheetRows.push({
      cells: headers.map((_, idx) => ({ v: totalsRow[idx] !== undefined ? totalsRow[idx] : '' })),
    });
  }
  for (const r of rows2D) {
    if (!Array.isArray(r)) continue;
    sheetRows.push({
      cells: headers.map((_, idx) => ({ v: r[idx] !== undefined && r[idx] !== null ? r[idx] : '' })),
    });
  }

  const sheet1 = {
    title: reportTitle.slice(0, 31) || 'GA4 Custom Report',
    columns,
    rows: sheetRows,
  };

  const infoCols = [
    { label: 'Thong tin Cau hinh Bao cao GA4', minWidth: 28, maxWidth: 46 },
    { label: 'Gia tri', minWidth: 32, maxWidth: 72 },
  ];
  const infoRows = [
    { cells: [{ v: 'Thong tin Cau hinh Bao cao GA4' }, { v: 'Gia tri' }] },
    { cells: [{ v: 'Ten Bang Bao cao' }, { v: reportTitle }] },
    { cells: [{ v: 'Thoi diem Xuat' }, { v: fmtDateTimeVi() }] },
    ...metaRows.map((pair) => ({
      cells: [{ v: String(pair?.[0] ?? '') }, { v: pair?.[1] !== undefined && pair?.[1] !== null ? pair[1] : '' }],
    })),
  ];

  const sheet2 = {
    title: 'Cau hinh & Tong cong',
    columns: infoCols,
    rows: infoRows,
  };

  return assembleWorkbookBuffer([sheet1, sheet2]);
}

function buildFullFunnelWorkbook(payload = {}) {
  const showInferred = payload.showInferred !== false;
  const hasRev = Boolean(payload.hasAnyRevenue);
  const urlRows = Array.isArray(payload.urlRows) ? payload.urlRows : [];
  const radarRows = Array.isArray(payload.siteSearchRadar) ? payload.siteSearchRadar : [];
  const tot = payload.totals || {};

  // Sheet 1: Toan Pheu URL (GSC x GA4)
  const cols1 = [
    { label: '#', minWidth: 6, maxWidth: 8 },
    { label: 'Page Path (URL)', minWidth: 34, maxWidth: 64 },
    { label: 'Page Title', minWidth: 26, maxWidth: 48 },
    { label: 'GSC Position', minWidth: 14, maxWidth: 16 },
    { label: 'GSC Impressions', minWidth: 16, maxWidth: 19 },
    { label: 'GSC Clicks', minWidth: 14, maxWidth: 17 },
    { label: 'GSC CTR (%)', minWidth: 13, maxWidth: 16 },
    { label: 'GA4 Organic Sessions', minWidth: 18, maxWidth: 21 },
    { label: 'Click -> Session (%)', minWidth: 18, maxWidth: 21 },
    { label: 'Engagement Rate (%)', minWidth: 18, maxWidth: 21 },
    { label: 'Avg. Engagement Time (sec)', minWidth: 20, maxWidth: 24 },
    { label: 'Key Events', minWidth: 14, maxWidth: 17 },
    { label: 'Key Event Rate (%)', minWidth: 17, maxWidth: 20 },
  ];
  if (hasRev) cols1.push({ label: 'Total Revenue', minWidth: 16, maxWidth: 20 });
  cols1.push({ label: 'Top GSC Queries', minWidth: 36, maxWidth: 64 });
  if (showInferred) cols1.push({ label: '[Tu suy] Tin hieu Chan doan', minWidth: 26, maxWidth: 44 });

  const s1Rows = [{ cells: cols1.map((c) => ({ v: c.label })) }];
  const totCells = [
    { v: '' },
    { v: 'Tong cong' },
    { v: '' },
    { v: Number(tot.gscAvgPosition || 0) },
    { v: Number(tot.gscImpressions || 0) },
    { v: Number(tot.gscClicks || 0) },
    { v: Number(tot.gscCtr || 0) },
    { v: Number(tot.ga4Sessions || 0) },
    { v: tot.clickToSessionPct != null ? Number(tot.clickToSessionPct) : '' },
    { v: Number(tot.engagementRate || 0) },
    { v: Number(tot.avgEngagementSec || 0) },
    { v: Number(tot.conversions || 0) },
    { v: Number(tot.convRate || 0) },
  ];
  if (hasRev) totCells.push({ v: Number(tot.revenue || 0) });
  totCells.push({ v: '' });
  if (showInferred) totCells.push({ v: '' });
  s1Rows.push({ cells: totCells });

  urlRows.forEach((r, idx) => {
    const topKw = (r.topKeywords || []).map((k) => `${k.keyword} (${k.clicks} click • #${k.position})`).join(', ');
    const diag = [];
    if (r.flags?.isMoneyQuickWin) diag.push('De ra don • Hang 5-20');
    if (r.flags?.isTrafficLeak) diag.push('Top 1-5 bi Ro ri');
    if (r.flags?.isTrackingGap) diag.push('Lech Click vs Phien');
    if (r.flags?.isContentDecay) diag.push('Content Decay');

    const cells = [
      { v: idx + 1 },
      { v: r.path || '/' },
      { v: r.pageTitle || '' },
      { v: r.gscPosition ? Number(r.gscPosition) : '' },
      { v: Number(r.gscImpressions || 0) },
      { v: Number(r.gscClicks || 0) },
      { v: Number(r.gscCtr || 0) },
      { v: Number(r.ga4Sessions || 0) },
      { v: r.clickToSessionPct != null ? Number(r.clickToSessionPct) : '' },
      { v: Number(r.engagementRate || 0) },
      { v: Number(r.avgEngagementSec || 0) },
      { v: Number(r.conversions || 0) },
      { v: Number(r.convRate || 0) },
    ];
    if (hasRev) cells.push({ v: Number(r.revenue || 0) });
    cells.push({ v: topKw });
    if (showInferred) cells.push({ v: diag.join(' | ') });
    s1Rows.push({ cells });
  });

  const sheet1 = { title: 'Toan Pheu URL (GSC x GA4)', columns: cols1, rows: s1Rows };

  // Sheet 2: Site Search Demand Radar
  const cols2 = [
    { label: '#', minWidth: 6, maxWidth: 8 },
    { label: 'Site Search Term (GA4)', minWidth: 28, maxWidth: 44 },
    { label: 'Site Searches', minWidth: 15, maxWidth: 18 },
    { label: 'Search Users', minWidth: 14, maxWidth: 18 },
    { label: 'Google Ads Volume', minWidth: 18, maxWidth: 22 },
    { label: 'GSC Position', minWidth: 14, maxWidth: 16 },
    { label: 'GSC Clicks', minWidth: 14, maxWidth: 16 },
    { label: 'GSC Impressions', minWidth: 16, maxWidth: 19 },
    { label: 'Current GSC URL', minWidth: 32, maxWidth: 56 },
  ];
  const s2Rows = [{ cells: cols2.map((c) => ({ v: c.label })) }];
  radarRows.forEach((s, idx) => {
    s2Rows.push({
      cells: [
        { v: idx + 1 },
        { v: s.keyword || '' },
        { v: Number(s.siteSearches || 0) },
        { v: Number(s.siteSearchUsers || 0) },
        { v: s.avgMonthlySearches != null ? Number(s.avgMonthlySearches) : '' },
        { v: s.gscPosition != null ? Number(s.gscPosition) : '' },
        { v: Number(s.gscClicks || 0) },
        { v: Number(s.gscImpressions || 0) },
        { v: s.topPage || '' },
      ],
    });
  });

  const sheet2 = { title: 'Site Search Radar', columns: cols2, rows: s2Rows };

  return assembleWorkbookBuffer([sheet1, sheet2]);
}

export function generateSeoExcelBuffer(payload = {}) {
  const mode = payload.workspaceMode || 'keywords';
  if (mode === 'gsc') {
    return buildGscWorkbook(payload);
  }
  if (mode === 'ga4_full_funnel') {
    return buildFullFunnelWorkbook(payload);
  }
  if (mode === 'ga4_custom' || mode === 'url_list') {
    return buildGa4CustomWorkbook(payload);
  }
  if (mode === 'ga4') {
    return buildGa4Workbook(payload);
  }
  if (mode === 'serp_list') {
    return buildCheckRankWorkbook(payload);
  }
  return buildKeywordResearchWorkbook(payload);
}
