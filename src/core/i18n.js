// src/core/i18n.js
import { ref } from 'vue';

const getSavedLang = () => {
  try {
    return (typeof localStorage !== 'undefined' && localStorage.getItem('ww_lang')) || 'zh-TW';
  } catch (e) {
    return 'zh-TW';
  }
};

// 🌟 1. 全域語系狀態 (預設繁中)
export const currentLang = ref(getSavedLang());
export const i18nVersion = ref(0);
let activeLangCode = currentLang.value;
let activeDict = {};
let activeClientData = {};
let activeDynamicPhrases = {};
let _langSwitchSeq = 0;

const syncHtmlLang = (code) => {
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = code;
    }
  } catch (e) {}
};
syncHtmlLang(activeLangCode);

// 🌟 2. 支援的語系清單 (供 UI 渲染按鈕文字使用)
export const langs = [
  { code: 'zh-TW', label: '繁' },
  { code: 'zh-CN', label: '简' },
  { code: 'ja', label: '日' },
  { code: 'en', label: 'EN' }
];

export const getActiveLangCode = () => {
  void i18nVersion.value;
  return activeLangCode;
};

// 🌟 3. 動態詞彙補充包 (依語系由 dictionary.<lang>.js 動態載入，繁中 0 KB)

const MAX_DYN_CACHE = 4000;
let _dynCache = new Map();
let _sortedReplKeys = null;
let _mergedLookup = null;
let _singleCharRoles = null;

function rebuildDynamicTables() {
  _dynCache.clear();
  if (activeLangCode === 'zh-TW') {
    _sortedReplKeys = null;
    _mergedLookup = null;
    _singleCharRoles = null;
    return;
  }
  const merged = {};
  const dict = activeDict || {};
  const dynExtra = activeDynamicPhrases || {};
  for (const src of [activeClientData, dict, dynExtra]) {
    for (const [k, v] of Object.entries(src)) {
      if (k && v && typeof v === 'string' && v !== k && !k.includes('{')) {
        merged[k] = v;
      }
    }
  }
  _mergedLookup = merged;
  const singles = {};
  const multiKeys = [];
  for (const k of Object.keys(merged)) {
    if (!/[\u4e00-\u9fff]/.test(k)) continue;
    if (k.length === 1) {
      singles[k] = merged[k];
    } else if (k.length <= 48) {
      multiKeys.push(k);
    }
  }
  multiKeys.sort((a, b) => b.length - a.length);
  _sortedReplKeys = multiKeys;
  _singleCharRoles = singles;
}

// 🌟 3. 初始化設定 (非同步按需載入該語系 UI 字典與拆包客戶端資料；繁中 0 額外載入)
export const initI18n = async (langOverride = null) => {
  const seq = ++_langSwitchSeq;
  const candidate = langOverride || getSavedLang();
  const targetLang = langs.some(l => l.code === candidate) ? candidate : 'zh-TW';

  if (targetLang === 'zh-TW') {
    activeLangCode = 'zh-TW';
    currentLang.value = 'zh-TW';
    activeDict = {};
    activeClientData = {};
    activeDynamicPhrases = {};
    rebuildDynamicTables();
    syncHtmlLang('zh-TW');
    i18nVersion.value++;
    return;
  }

  let nextDict = {};
  let nextDynamicPhrases = {};
  let nextClientData = {};
  try {
    let dictPromise = null;
    let clientPromise = null;
    if (targetLang === 'zh-CN') {
      dictPromise = import('../locales/dictionary.zh-CN.js');
      clientPromise = import('../locales/clientData.zh-CN.js');
    } else if (targetLang === 'ja') {
      dictPromise = import('../locales/dictionary.ja.js');
      clientPromise = import('../locales/clientData.ja.js');
    } else if (targetLang === 'en') {
      dictPromise = import('../locales/dictionary.en.js');
      clientPromise = import('../locales/clientData.en.js');
    }
    const [dictMod, clientMod] = await Promise.all([dictPromise, clientPromise]);
    if (seq !== _langSwitchSeq) return;
    nextDict = (dictMod && dictMod.default) ? dictMod.default : {};
    nextDynamicPhrases = (dictMod && dictMod.dynamicPhrases) ? dictMod.dynamicPhrases : {};
    nextClientData = (clientMod && clientMod.default) ? clientMod.default : {};
  } catch (e) {
    if (seq !== _langSwitchSeq) return;
    nextDict = {};
    nextDynamicPhrases = {};
    nextClientData = {};
  }

  activeLangCode = targetLang;
  currentLang.value = targetLang;
  activeDict = nextDict;
  activeDynamicPhrases = nextDynamicPhrases;
  activeClientData = nextClientData;
  rebuildDynamicTables();
  syncHtmlLang(targetLang);
  i18nVersion.value++;
};

// 測試或腳本環境可直接切換語系與客戶端字庫
export const setLangForTest = async (langCode) => {
  await initI18n(langCode);
};

// 🌟 4. 即時切換指定語言（寫入本機偏好並熱切換字典，不重整頁面）
export const setLang = async (langCode) => {
  if (!langCode || !langs.some(l => l.code === langCode)) return;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem('ww_lang', langCode);
  } catch (e) {}
  await initI18n(langCode);
};

// 輪流切換語言功能 (繁 -> 简 -> 日 -> EN -> 繁)
export const cycleLang = () => {
  const currentIndex = langs.findIndex(l => l.code === currentLang.value);
  const nextIndex = (currentIndex + 1) % langs.length;
  const nextCode = langs[nextIndex].code;
  return setLang(nextCode);
};

// 🌟 5. 核心翻譯函式 (精確查表：UI 字典 -> 官方拆包客戶端字庫 -> 繁中原文)
export const t = (key) => {
  void i18nVersion.value;
  if (key === null || key === undefined || key === '') return '';
  const s = String(key);
  if (activeLangCode === 'zh-TW') return s;

  const dict = activeDict;
  if (dict && Object.prototype.hasOwnProperty.call(dict, s) && dict[s]) {
    return dict[s];
  }
  if (activeDynamicPhrases && Object.prototype.hasOwnProperty.call(activeDynamicPhrases, s) && activeDynamicPhrases[s]) {
    return activeDynamicPhrases[s];
  }
  if (activeClientData && Object.prototype.hasOwnProperty.call(activeClientData, s) && activeClientData[s]) {
    return activeClientData[s];
  }
  return s;
};

function translatePlainSegment(seg) {
  if (!seg || !/[\u4e00-\u9fff]/.test(seg)) return seg;
  const exact = _mergedLookup?.[seg];
  if (exact) return exact;

  let out = seg;
  const lang = activeLangCode;

  const tokens = [];
  const stash = (val) => {
    const id = tokens.length;
    tokens.push(val);
    return `\uE000${id}\uE001`;
  };

  // High-priority full structured clause patterns first
  if (lang === 'zh-CN') {
    out = out
      .replace(/過([\d.]+)s\s*\/\s*剩([\d.]+)s/g, '过$1s / 剩$2s')
      .replace(/生效\(剩([\d.]+)s\)/g, '生效(剩$1s)')
      .replace(/轉火縫合\s*\(([^·)]+?)\s*·\s*#(\d+)\s*斬殺\s*·\s*\+([\d.]+)s\)/g, '转火缝合 ($1 · #$2 斩杀 · +$3s)')
      .replace(/無視(\d+(?:\.\d+)?)%防/g, '无视$1%防')
      .replace(/第\s*(\d+)\s*循環/g, '第 $1 循环')
      .replace(/第\s*(\d+~\d+|\d+)\s*波/g, '第 $1 波')
      .replace(/第\s*#?(\d+)\s*招/g, '第 #$1 招');
  } else if (lang === 'ja') {
    out = out
      .replace(/過([\d.]+)s\s*\/\s*剩([\d.]+)s/g, '経過$1s / 残$2s')
      .replace(/生效\(剩([\d.]+)s\)/g, '有効(残$1s)')
      .replace(/轉火縫合\s*\(([^·)]+?)\s*·\s*#(\d+)\s*斬殺\s*·\s*\+([\d.]+)s\)/g, 'ターゲット切替 ($1 · #$2 撃破 · +$3s)')
      .replace(/由\s*([^「]+)「([^」]+)」/g, '$1「$2」により')
      .replace(/無視(\d+(?:\.\d+)?)%防/g, '防御$1%無視')
      .replace(/第\s*(\d+)\s*循環/g, 'サイクル $1')
      .replace(/第\s*(\d+~\d+|\d+)\s*波/g, 'ウェーブ $1')
      .replace(/第\s*#?(\d+)\s*招/g, '#$1手目');
  } else if (lang === 'en') {
    out = out
      .replace(/過([\d.]+)s\s*\/\s*剩([\d.]+)s/g, 'Elapsed $1s / Left $2s')
      .replace(/生效\(剩([\d.]+)s\)/g, 'Active ($1s left)')
      .replace(/轉火縫合\s*\(([^·)]+?)\s*·\s*#(\d+)\s*斬殺\s*·\s*\+([\d.]+)s\)/g, 'Switch Stitch ($1 · Kill #$2 · +$3s)')
      .replace(/由\s*([^「]+)「([^」]+)」/g, 'by $1 "$2" ')
      .replace(/無視(\d+(?:\.\d+)?)%防/g, 'Ignore $1% DEF')
      .replace(/震諧傷害未滿\s*(\d+)\s*鏈不可暴擊/g, 'Tune Rupture DMG cannot Crit before S$1')
      .replace(/異常效應預設不可暴擊/g, 'Negative Status DMG cannot Crit by default')
      .replace(/震諧固暴/g, 'Tune Rupture Fixed Crit')
      .replace(/第\s*(\d+)\s*循環/g, 'Cycle $1')
      .replace(/第\s*(\d+~\d+|\d+)\s*波/g, 'Wave $1')
      .replace(/第\s*#?(\d+)\s*招/g, 'Hit #$1');
  }

  // Match longer multi-character terms from clientData / dictionary / engine phrases first
  if (_sortedReplKeys) {
    for (let i = 0; i < _sortedReplKeys.length; i++) {
      const k = _sortedReplKeys[i];
      if (out.includes(k)) {
        out = out.split(k).join(stash(_mergedLookup[k]));
        if (!/[\u4e00-\u9fff]/.test(out)) break;
      }
    }
  }

  // Quantitative / unit suffixes after full phrases so compound phrases match whole first
  if (/[\u4e00-\u9fff]/.test(out)) {
    if (lang === 'zh-CN') {
      out = out
        .replace(/(\d+)\s*\/\s*(\d+)\s*層/g, '$1/$2层')
        .replace(/(\d+)\s*層/g, '$1层')
        .replace(/(\d+)\s*件套/g, '$1件套')
        .replace(/(\d+)\s*件/g, '$1件')
        .replace(/(\d+)\s*節點/g, '$1节点')
        .replace(/(\d+)\s*點/g, '$1点')
        .replace(/(\d+)\s*張/g, '$1张')
        .replace(/(\d+)\s*次/g, '$1次');
    } else if (lang === 'ja') {
      out = out
        .replace(/(\d+)~(\d+)段/g, '$1〜$2段')
        .replace(/(\d+)張照片/g, '写真$1枚')
        .replace(/(\d+)\s*張/g, '$1枚')
        .replace(/(\d+)格/g, '$1枠')
        .replace(/(\d+)階/g, '$1段階')
        .replace(/(\d+)\s*\/\s*(\d+)\s*層/g, '$1/$2スタック')
        .replace(/(\d+)\s*層/g, '$1スタック')
        .replace(/(\d+)\s*件套/g, '$1セット')
        .replace(/(\d+)\s*件/g, '$1個')
        .replace(/(\d+)\s*節點/g, '$1ノード')
        .replace(/(\d+)\s*秒/g, '$1秒')
        .replace(/(\d+)\s*點/g, '$1Pt')
        .replace(/(\d+)\s*次/g, '$1回')
        .replace(/([\d.]+)\s*萬/g, '$1万');
    } else if (lang === 'en') {
      out = out
        .replace(/(\d+)號位/g, 'Slot #$1 ')
        .replace(/(\d+)~(\d+)段/g, '$1-$2 hits')
        .replace(/(\d+)階/g, 'Stage $1')
        .replace(/(\d+)枚/g, '$1 pcs')
        .replace(/(\d+)張照片/g, '$1 photos')
        .replace(/(\d+)\s*張\s*/g, '$1 ')
        .replace(/(\d+)格/g, '$1 bars')
        .replace(/(\d+)\s*\/\s*(\d+)\s*層/g, '$1/$2 stacks')
        .replace(/(\d+)\s*層/g, '$1 stacks')
        .replace(/(\d+)\s*件套/g, '$1-pc')
        .replace(/(\d+)\s*件/g, '$1pc')
        .replace(/(\d+)\s*節點/g, '$1 nodes')
        .replace(/(\d+)\s*秒/g, '$1s')
        .replace(/(\d+)\s*點/g, '$1 pt')
        .replace(/(\d+)\s*次/g, '$1x')
        .replace(/([\d.]+)\s*萬/g, '$1×10k');
    }
  }

  // Handle single-char keys like '心', '椿', '無', '剩', '過' at token or bracket boundaries
  if (_singleCharRoles && /[\u4e00-\u9fff]/.test(out)) {
    for (const [sk, sv] of Object.entries(_singleCharRoles)) {
      if (out.includes(sk)) {
        const re = new RegExp(`(^|[\\s·・:：\\[\\]【】|｜「」()/→+\\-%\\d\uE001])(${sk})(?=$|[\\s·・:：\\[\\]【】|｜「」()/→+),\\d\uE000])`, 'g');
        out = out.replace(re, (_, p1) => p1 + stash(sv));
      }
    }
  }

  if (tokens.length > 0) {
    out = out.replace(/\uE000(\d+)\uE001/g, (_, idx) => tokens[Number(idx)] ?? '');
    if (lang === 'en') {
      out = out.replace(/\s{2,}/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim();
    }
  }
  return out;
}

// 🌟 6. 動態組合字串翻譯函式（支援 HTML 標籤保留、時間軸語句與客戶端詞彙最長匹配）
export const tDynamic = (input) => {
  void i18nVersion.value;
  if (input === null || input === undefined || input === '') return '';
  const str = String(input);
  if (activeLangCode === 'zh-TW' || !/[\u4e00-\u9fff]/.test(str)) return str;

  const exactHit = t(str);
  if (exactHit !== str) return exactHit;

  if (_dynCache.has(str)) return _dynCache.get(str);

  let res;
  if (str.includes('<') && str.includes('>')) {
    res = str.split(/(<[^>]+>)/g).map((part, idx) => (idx % 2 === 1 ? part : translatePlainSegment(part))).join('');
  } else {
    res = translatePlainSegment(str);
  }

  if (_dynCache.size >= MAX_DYN_CACHE) {
    let n = 0;
    for (const k of _dynCache.keys()) {
      _dynCache.delete(k);
      if (++n >= 1000) break;
    }
  }
  _dynCache.set(str, res);
  return res;
};
