// src/core/rotationSheet.js
import { charAttrMap } from '../data/characters.js';

export const ELEMENT_COLORS = {
  冷凝: '#38bdf8',
  熱熔: '#fb7185',
  導電: '#c084fc',
  氣動: '#34d399',
  衍射: '#facc15',
  湮滅: '#e879f9',
};

const ACTION_CATEGORIES = {
  intro: {
    cls: 'bg-cyan-950/75 border-cyan-500/50 text-cyan-200',
  },
  liberation: {
    cls: 'bg-amber-950/75 border-amber-500/50 text-amber-200',
  },
  skill: {
    cls: 'bg-violet-950/75 border-violet-500/50 text-violet-200',
  },
  heavy: {
    cls: 'bg-emerald-950/75 border-emerald-500/50 text-emerald-200',
  },
  echo: {
    cls: 'bg-sky-950/75 border-sky-500/50 text-sky-200',
  },
  special: {
    cls: 'bg-rose-950/75 border-rose-500/50 text-rose-200',
  },
  basic: {
    cls: 'bg-zinc-900 border-zinc-600/70 text-zinc-200',
  },
};

const SHOWCASE_COVER_RE = /(?:hdslb\.com\/bfs\/archive\/|i\.ytimg\.com\/vi\/|img\.youtube\.com\/vi\/|wuwacalc\.cn\/assets\/brand\/intro-cards)/i;

export function isShowcaseCoverUrl(url) {
  return SHOWCASE_COVER_RE.test(String(url || '').trim());
}

export function formatSourceShortLabel(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  let m = s.match(/wuwalab\.com\/rotation\/(\d+)/i);
  if (m) return `WuWaLab #${m[1]}`;
  m = s.match(/wuwa-afyg-share\.200503\.xyz\/share\/([A-Za-z0-9]+)/i);
  if (m) return `椰果工坊 #${m[1]}`;
  m = s.match(/wuwacalc\.cn\/\?code=(MC-[A-Z0-9]+)/i);
  if (m) return `鳴潮計算器 ${m[1]}`;
  if (/nova\.fb520\.site/i.test(s)) return 'WWCombo 椰之城';
  m = s.match(/bilibili\.com\/video\/(BV[0-9A-Za-z]+)/i);
  if (m) return `Bilibili ${m[1]}`;
  m = s.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  if (m) return `YouTube ${m[1]}`;
  return s.replace(/^https?:\/\/(www\.)?/i, '').slice(0, 28);
}

export function deriveFallbackUrlFromRotId(id) {
  const s = String(id || '').trim();
  let m = s.match(/^rot_ww_(\d+)/i);
  if (m) return `https://wuwalab.com/rotation/${m[1]}`;
  m = s.match(/^rot_afyg_([A-Za-z0-9]{6,12})/i);
  if (m) return `https://wuwa-afyg-share.200503.xyz/share/${m[1]}`;
  m = s.match(/^rot_mc_([A-Za-z0-9]{6})$/i);
  if (m) return `https://wuwacalc.cn/?code=MC-${m[1].toUpperCase()}`;
  return '';
}

function extractYouTubeId(url) {
  const m = String(url || '').match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : '';
}

function normUrlCmp(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

const KNOWN_YT_CITED_IDS = ['nfFDtg22PZs', 'Oza-seHqoW8', 'SZ6xbNocFak'];

export function parseTextCitationSegments(text, ctx = {}) {
  const raw = String(text || '');
  if (!raw) return [];
  const videoUrl = String(ctx.videoUrl || '').trim();
  const simUrl = String(ctx.simUrl || '').trim();
  const ownYtId = extractYouTubeId(videoUrl);

  const re = /(https?:\/\/[^\s)）\]】"'<>]+)|((?:WuWaLab|wuwalab)\s*#(\d+))|((?:椰果工坊|椰果|AFYG)\s*#([A-Za-z0-9]{6,12}))|((?:鳴潮計算器|鸣潮计算器)\s*(MC-[A-Z0-9]{6})|\b(MC-[A-Z0-9]{6})\b)|((?:WWCombo(?:\s*椰之城)?|椰之城)\s*#?(wwc_[0-9a-f-]{8,36}))|(\b(BV[0-9A-Za-z]{10})(?:\?t=(\d+))?)|(#([A-Za-z0-9]{8})\b)/g;

  const segs = [];
  let lastIdx = 0;
  let m;
  while ((m = re.exec(raw)) !== null) {
    if (m.index > lastIdx) segs.push({ text: raw.slice(lastIdx, m.index), href: '' });
    let href = '';
    if (m[1]) {
      href = m[1];
    } else if (m[2]) {
      href = `https://wuwalab.com/rotation/${m[3]}`;
    } else if (m[4]) {
      href = `https://wuwa-afyg-share.200503.xyz/share/${m[5]}`;
    } else if (m[6]) {
      const code = m[7] || m[8];
      href = `https://wuwacalc.cn/?code=${code}`;
    } else if (m[9]) {
      const wwcId = m[10];
      href = simUrl.includes('nova.fb520.site')
        ? simUrl
        : `https://nova.fb520.site/?q=${encodeURIComponent(wwcId)}`;
    } else if (m[11]) {
      const bv = m[12];
      const t = m[13];
      href = videoUrl.includes(bv)
        ? videoUrl
        : `https://www.bilibili.com/video/${bv}${t ? `?t=${t}` : ''}`;
    } else if (m[14]) {
      href = `https://wuwa-afyg-share.200503.xyz/share/${m[15]}`;
    }
    segs.push({ text: m[0], href });
    lastIdx = re.lastIndex;
  }
  if (lastIdx < raw.length) segs.push({ text: raw.slice(lastIdx), href: '' });

  // Pass 2: link explicit YouTube IDs on remaining plain segments
  const ytIdSet = new Set(KNOWN_YT_CITED_IDS);
  if (ownYtId) ytIdSet.add(ownYtId);
  const ytSegs = [];
  const escapedIds = [...ytIdSet].map((id) => id.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')).join('|');
  const ytRe = new RegExp(`(?:YouTube\\s*#?|youtu\\.be\\/)?(${escapedIds})`, 'g');

  for (const seg of segs) {
    if (seg.href || !escapedIds) {
      ytSegs.push(seg);
      continue;
    }
    let cursor = 0;
    let ym;
    ytRe.lastIndex = 0;
    while ((ym = ytRe.exec(seg.text)) !== null) {
      if (ym.index > cursor) ytSegs.push({ text: seg.text.slice(cursor, ym.index), href: '' });
      const id = ym[1];
      const href = (ownYtId === id && videoUrl) ? videoUrl : `https://www.youtube.com/watch?v=${id}`;
      ytSegs.push({ text: ym[0], href });
      cursor = ytRe.lastIndex;
    }
    if (cursor < seg.text.length) ytSegs.push({ text: seg.text.slice(cursor), href: '' });
  }

  if (!videoUrl) return ytSegs;

  // Pass 3: link "實戰(驗證|教學|排軸)參考：Creator / Title" to videoUrl when present
  const showcaseRe = /(實戰(?:驗證|教學|排軸)參考[：:]\s*)([^\n｜]+)/;
  const finalSegs = [];
  for (const seg of ytSegs) {
    if (seg.href) {
      finalSegs.push(seg);
      continue;
    }
    const sm = seg.text.match(showcaseRe);
    if (!sm) {
      finalSegs.push(seg);
      continue;
    }
    const idx = sm.index ?? 0;
    const prefixEnd = idx + sm[1].length;
    const bodyEnd = prefixEnd + sm[2].length;
    if (prefixEnd > 0) finalSegs.push({ text: seg.text.slice(0, prefixEnd), href: '' });
    if (sm[2].trim()) finalSegs.push({ text: sm[2], href: videoUrl });
    if (bodyEnd < seg.text.length) finalSegs.push({ text: seg.text.slice(bodyEnd), href: '' });
  }
  return finalSegs;
}

export function extractExtraCitedLinks(text, ctx = {}) {
  const primarySet = new Set([normUrlCmp(ctx.videoUrl), normUrlCmp(ctx.simUrl)].filter(Boolean));
  const seen = new Set();
  const out = [];
  for (const seg of parseTextCitationSegments(text, ctx)) {
    if (!seg.href) continue;
    const norm = normUrlCmp(seg.href);
    if (!norm || primarySet.has(norm) || seen.has(norm)) continue;
    seen.add(norm);
    out.push({
      label: formatSourceShortLabel(seg.href),
      href: seg.href,
    });
  }
  return out;
}

export function classifyActionToken(token) {
  const s = String(token || '').trim();
  if (/變奏|变奏/.test(s)) return { key: 'intro', ...ACTION_CATEGORIES.intro };
  if (/大招|共鳴解放|共鸣解放|解放/.test(s)) return { key: 'liberation', ...ACTION_CATEGORIES.liberation };
  if (/強化技能|强化技能|共鳴技能|共鸣技能|光翼|大日靈|大日灵|一日花|永生花|技能/.test(s)) return { key: 'skill', ...ACTION_CATEGORIES.skill };
  if (/強化重擊|强化重击|重擊|重击/.test(s)) return { key: 'heavy', ...ACTION_CATEGORIES.heavy };
  if (/聲骸|声骸/.test(s)) return { key: 'echo', ...ACTION_CATEGORIES.echo };
  if (/處決|处决|閃避|闪避|打斷|打断|取消|跳/.test(s)) return { key: 'special', ...ACTION_CATEGORIES.special };
  return { key: 'basic', ...ACTION_CATEGORIES.basic };
}

function getCharMeta(name) {
  const char = String(name || '').trim();
  const element = charAttrMap[char] || '';
  const color = ELEMENT_COLORS[element] || '#94a3b8';
  return { name: char, element, color };
}

function parseShorthandRows(shorthand) {
  const openerRows = [];
  const loopRows = [];
  let mode = '';
  for (const rawLine of String(shorthand || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^(啟動軸|启动轴)$/.test(line)) {
      mode = 'opener';
      continue;
    }
    if (/^(循環軸|循环轴)$/.test(line)) {
      mode = 'loop';
      continue;
    }
    const target = mode === 'opener' ? openerRows : loopRows;
    const rawSegs = line.split('|').map(s => s.trim()).filter(Boolean);
    const segments = [];
    for (const seg of rawSegs) {
      const m = seg.match(/^([^:：]+)[:：]\s*(.+)$/);
      if (!m) continue;
      const meta = getCharMeta(m[1]);
      const actions = m[2].trim().split(/\s+/).filter(Boolean);
      if (meta.name && actions.length > 0) {
        segments.push({ char: meta.name, element: meta.element, color: meta.color, actions });
      }
    }
    if (segments.length > 0) {
      target.push({
        index: target.length + 1,
        isQuickswap: segments.length > 1,
        segments,
      });
    }
  }
  return { openerRows, loopRows };
}

function deriveRowsFromGrid(gridData) {
  const rows = [];
  if (!Array.isArray(gridData) || gridData.length === 0) return rows;
  let currentSeg = null;
  const segments = [];
  for (const node of gridData) {
    if (!node) continue;
    const ch = String(node.char || '').trim();
    if (!ch) continue;
    const tok = String(node.action || node.skill || node.name || '普攻').trim();
    if (!currentSeg || currentSeg.char !== ch) {
      const meta = getCharMeta(ch);
      currentSeg = { char: meta.name, element: meta.element, color: meta.color, actions: [] };
      segments.push(currentSeg);
    }
    currentSeg.actions.push(tok);
  }
  for (const seg of segments) {
    rows.push({
      index: rows.length + 1,
      isQuickswap: false,
      segments: [seg],
    });
  }
  return rows;
}

export function parseRotationSheetData(rot, preset) {
  if (!rot && !preset) return null;
  const r = rot || {};
  const p = preset || {};
  const c1 = String(r.c1 || p.c1 || '').trim();
  const c2 = String(r.c2 || p.c2 || '').trim();
  const c3 = String(r.c3 || p.c3 || '').trim();
  const team = [c1, c2, c3].filter(Boolean).map(getCharMeta);

  let { openerRows, loopRows } = parseShorthandRows(p.shorthand);
  const openerGrid = Array.isArray(r.firstGridData) && r.firstGridData.length > 0
    ? r.firstGridData
    : (Array.isArray(r.openerGridData) ? r.openerGridData : []);
  if (openerRows.length === 0 && openerGrid.length > 0) {
    openerRows = deriveRowsFromGrid(openerGrid);
  }
  if (loopRows.length === 0 && Array.isArray(r.gridData) && r.gridData.length > 0) {
    loopRows = deriveRowsFromGrid(r.gridData);
  }

  const dps = Number(r.dps) || 0;
  const duration = Number(r.duration) || 25;
  const totalDmg = Number(r.totalDmg) || Number((dps * duration).toFixed(2));
  const guideNote = String(r.guideNote || p.guideNote || '').trim();

  return {
    id: String(r.id || p.id || ''),
    rotName: String(r.rot || p.title || '').trim(),
    team,
    dps,
    duration,
    totalDmg,
    firstDuration: r.firstDuration ? Number(r.firstDuration) : null,
    firstTotalDmg: r.firstTotalDmg ? Number(r.firstTotalDmg) : null,
    diff: String(r.diff || '').trim(),
    guideNote,
    openerRows,
    loopRows,
    hasSteps: openerRows.length > 0 || loopRows.length > 0,
  };
}
