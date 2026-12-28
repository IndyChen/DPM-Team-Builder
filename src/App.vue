<!-- src/App.vue -->
<script setup>
import { ref, computed, provide, defineAsyncComponent, watchEffect, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { currentLang, cycleLang, setLang, langs, t, tDynamic } from './core/i18n.js';
import { CLIENT_VERSION } from './data/clientMeta.js';
import { globalStore, dismissToast, ensureDpsDataLoaded, pushToast } from './core/store.js';
import { getAnalyticsConsent, setAnalyticsConsent, initAnalyticsFromSavedConsent } from './core/analyticsConsent.js';
import LandingPage from './components/LandingPage.vue';
import AnimatedMatrixIcon from './components/AnimatedMatrixIcon.vue';

const clientVersion = CLIENT_VERSION;
const appIconUrl = './favicon.svg';

const REFERENCE_SOURCES = [
  { name: 'Nanoka', url: 'https://nanoka.cc/' },
  { name: 'WuWaCalc', url: 'https://wuwacalc.cn/' },
  { name: 'LabChronicle', url: 'https://labchronicle.com/' },
  { name: 'WuWaLab', url: 'https://wuwalab.com/' },
  { name: '椰果工坊', url: 'https://wuwa-afyg-share.200503.xyz/' },
];

import CharInventory from './components/CharInventory.vue';

const TeamBoard = defineAsyncComponent(() =>
  Promise.all([import('./components/TeamBoard.vue'), ensureDpsDataLoaded()]).then(([m]) => m)
);
const EnvConfig = defineAsyncComponent(() => import('./components/EnvConfig.vue'));
const RotationManager = defineAsyncComponent(() =>
  Promise.all([import('./components/RotationBrowserShell.vue'), ensureDpsDataLoaded()]).then(([m]) => m)
);
const DataManagerModal = defineAsyncComponent(() =>
  Promise.all([import('./components/DataManagerModal.vue'), ensureDpsDataLoaded()]).then(([m]) => m)
);

provide('t', t);
provide('tDynamic', tDynamic);

// 進版頁與偏好狀態
const SKIP_LANDING_KEY = 'ww_skip_landing_v1';
const getSavedSkipLanding = () => {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(SKIP_LANDING_KEY) === '1';
  } catch {
    return false;
  }
};
const skipLandingNext = ref(getSavedSkipLanding());
const setSkipLandingNext = (val) => {
  skipLandingNext.value = Boolean(val);
  try {
    localStorage.setItem(SKIP_LANDING_KEY, skipLandingNext.value ? '1' : '0');
  } catch {}
};
const VALID_MOBILE_TABS = new Set(['roster', 'rotations', 'env', 'board']);
const MOBILE_TAB_TITLES = {
  roster: '共鳴者名冊',
  rotations: '排軸與手法',
  env: '環境設定',
  board: '矩陣編隊推演',
};
const initialHash = typeof window !== 'undefined' ? String(window.location.hash || '').replace(/^#/, '') : '';
const initialIsMobile = typeof window !== 'undefined' ? Boolean(window.matchMedia?.('(max-width: 767px)')?.matches) : false;
const isDirectHashEntry = VALID_MOBILE_TABS.has(initialHash) || initialHash === 'step1' || initialHash === 'step2';

const showLanding = ref(isDirectHashEntry ? false : !skipLandingNext.value);
const showGuideModal = ref(false);
const showPrivacyModal = ref(false);
const analyticsConsent = ref(getAnalyticsConsent());
const showConsentBanner = computed(() => analyticsConsent.value === null);
const isTransitioningToApp = ref(false);

const handleAnalyticsChoice = (choice) => {
  analyticsConsent.value = setAnalyticsConsent(choice);
  showPrivacyModal.value = false;
  pushToast(
    analyticsConsent.value === 'granted'
      ? t('已啟用匿名流量統計（已關閉廣告追蹤訊號）')
      : t('已切換為僅使用必要功能，停止匿名流量統計'),
    'info'
  );
};
const workspaceAnimKey = ref(0);
const animateWorkspaceEnter = ref(false);
let warpSwapTimer = null;
let warpEndTimer = null;

// App 分頁狀態管理（直接依據網址 Hash 同步初始化，避免進版頁與重導瀑布流）
const activeStep = ref(
  (initialHash === 'env' || initialHash === 'board' || initialHash === 'step2') ? 'step2' : 'step1'
);
const hasVisitedRoster = ref(
  isDirectHashEntry
    ? (initialHash === 'roster' || initialHash === 'step1' || (!initialIsMobile && initialHash === 'rotations'))
    : !showLanding.value
);
const hasVisitedStep2 = ref(
  initialHash === 'board' || initialHash === 'step2' || (!initialIsMobile && initialHash === 'env')
);
const hasOpenedDataManager = ref(false);
const shouldLoadRotationManager = ref(initialHash === 'rotations');
const rotationSectionRef = ref(null);
let rotationObserver = null;

// 手機端原生 4 核心分頁 App Shell 狀態
const isMobile = ref(initialIsMobile);
const mobileTab = ref(
  VALID_MOBILE_TABS.has(initialHash) ? initialHash : (initialHash === 'step2' ? 'board' : 'roster')
);
const hasVisitedEnv = ref(
  initialHash === 'env' || initialHash === 'step2' || (!initialIsMobile && initialHash === 'board')
);
const showMobileSettings = ref(false);
const deferredInstallPrompt = ref(null);
const isStandalonePwa = ref(false);
let mobileMql = null;
let onMobileChange = null;
let onBeforeInstallPrompt = null;
let onAppInstalled = null;
let onAppKeyDown = null;

const mobileAppTitle = computed(() => MOBILE_TAB_TITLES[mobileTab.value] || '共鳴者名冊');

const attachDesktopRotationObserver = () => {
  if (isMobile.value || showLanding.value || shouldLoadRotationManager.value) return;
  if (typeof IntersectionObserver === 'undefined') {
    shouldLoadRotationManager.value = true;
    return;
  }
  if (rotationSectionRef.value && !rotationObserver) {
    rotationObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          shouldLoadRotationManager.value = true;
          rotationObserver?.disconnect();
          rotationObserver = null;
        }
      },
      { rootMargin: '250px' }
    );
    rotationObserver.observe(rotationSectionRef.value);
  }
};

const selectMobileTab = (tab, scrollTop = true) => {
  if (!VALID_MOBILE_TABS.has(tab)) return;
  mobileTab.value = tab;
  if (tab === 'roster') {
    hasVisitedRoster.value = true;
    activeStep.value = 'step1';
  } else if (tab === 'rotations') {
    shouldLoadRotationManager.value = true;
    activeStep.value = 'step1';
  } else if (tab === 'env') {
    hasVisitedEnv.value = true;
    activeStep.value = 'step2';
  } else if (tab === 'board') {
    hasVisitedStep2.value = true;
    activeStep.value = 'step2';
  }
  if (typeof history !== 'undefined') {
    try { history.replaceState(null, '', `#${tab}`); } catch {}
  }
  if (scrollTop && typeof window !== 'undefined') {
    window.scrollTo(0, 0);
  }
};

const commitWorkspaceEntry = (targetTab = 'roster') => {
  showLanding.value = false;
  if (isMobile.value) {
    selectMobileTab(targetTab, true);
    return;
  }
  if (targetTab === 'env' || targetTab === 'board') {
    selectStep('step2', true);
    return;
  }
  selectStep('step1', true);
  if (targetTab === 'rotations') {
    shouldLoadRotationManager.value = true;
    nextTick(() => {
      rotationSectionRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  } else {
    nextTick(() => attachDesktopRotationObserver());
  }
};

const clearWarpTimers = () => {
  if (warpSwapTimer) {
    clearTimeout(warpSwapTimer);
    warpSwapTimer = null;
  }
  if (warpEndTimer) {
    clearTimeout(warpEndTimer);
    warpEndTimer = null;
  }
};

const enterWorkspace = (targetTab = 'roster', options = {}) => {
  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  if (options.immediate === true || prefersReduced) {
    clearWarpTimers();
    isTransitioningToApp.value = false;
    animateWorkspaceEnter.value = false;
    workspaceAnimKey.value++;
    commitWorkspaceEntry(targetTab);
    return;
  }
  if (isTransitioningToApp.value) return;
  clearWarpTimers();
  isTransitioningToApp.value = true;
  warpSwapTimer = setTimeout(() => {
    warpSwapTimer = null;
    animateWorkspaceEnter.value = true;
    workspaceAnimKey.value++;
    commitWorkspaceEntry(targetTab);
  }, 220);
  warpEndTimer = setTimeout(() => {
    warpEndTimer = null;
    isTransitioningToApp.value = false;
  }, 540);
};

const returnToLanding = () => {
  clearWarpTimers();
  isTransitioningToApp.value = false;
  animateWorkspaceEnter.value = false;
  showMobileSettings.value = false;
  showGuideModal.value = false;
  showLanding.value = true;
  if (typeof history !== 'undefined' && typeof window !== 'undefined') {
    try {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch {}
  }
  if (typeof window !== 'undefined') {
    window.scrollTo(0, 0);
  }
};

const openChangelogFromLanding = () => {
  enterWorkspace('board');
  setTimeout(() => {
    showGuideModal.value = true;
  }, 260);
};

const triggerPwaInstall = async () => {
  if (deferredInstallPrompt.value) {
    try {
      deferredInstallPrompt.value.prompt();
      const choice = await deferredInstallPrompt.value.userChoice;
      if (choice?.outcome === 'accepted') {
        deferredInstallPrompt.value = null;
        isStandalonePwa.value = true;
      }
      return;
    } catch {}
  }
  pushToast(t('請點擊瀏覽器「分享」或右上角選單，選擇「加入主畫面」即可像原生 App 一樣全螢幕使用！'), 'info');
};

// 單一元件實例顯示判定（手機 4 核心分頁 vs 桌面 2 步驟）
const showRosterSection = computed(() => (isMobile.value ? mobileTab.value === 'roster' : activeStep.value === 'step1'));
const showRotationsSection = computed(() => (isMobile.value ? mobileTab.value === 'rotations' : activeStep.value === 'step1'));
const showEnvSection = computed(() => (isMobile.value ? mobileTab.value === 'env' : activeStep.value === 'step2'));
const showBoardSection = computed(() => (isMobile.value ? mobileTab.value === 'board' : activeStep.value === 'step2'));

onMounted(() => {
  initAnalyticsFromSavedConsent();
  if (typeof window === 'undefined') return;

  if (typeof window.matchMedia === 'function') {
    mobileMql = window.matchMedia('(max-width: 767px)');
    const syncViewport = (matches) => {
      isMobile.value = Boolean(matches);
      if (isMobile.value && rotationObserver) {
        rotationObserver.disconnect();
        rotationObserver = null;
      }
    };
    syncViewport(mobileMql.matches);
    onMobileChange = (e) => syncViewport(e.matches);
    mobileMql.addEventListener?.('change', onMobileChange);

    const standaloneMql = window.matchMedia('(display-mode: standalone)');
    isStandalonePwa.value = Boolean(standaloneMql.matches || window.navigator?.standalone === true);
  }

  onBeforeInstallPrompt = (e) => {
    e.preventDefault();
    deferredInstallPrompt.value = e;
  };
  onAppInstalled = () => {
    deferredInstallPrompt.value = null;
    isStandalonePwa.value = true;
  };
  window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  window.addEventListener('appinstalled', onAppInstalled);

  onAppKeyDown = (e) => {
    if (e.key !== 'Escape') return;
    if (showPrivacyModal.value) showPrivacyModal.value = false;
    else if (showGuideModal.value) showGuideModal.value = false;
    else if (showMobileSettings.value) showMobileSettings.value = false;
  };
  window.addEventListener('keydown', onAppKeyDown);

  if (initialHash === 'rotations' && !isMobile.value) {
    nextTick(() => {
      rotationSectionRef.value?.scrollIntoView({ behavior: 'auto', block: 'start' });
    });
    return;
  }

  if (!showLanding.value && !isMobile.value && !shouldLoadRotationManager.value) {
    nextTick(() => attachDesktopRotationObserver());
  }
});

onBeforeUnmount(() => {
  clearWarpTimers();
  if (rotationObserver) {
    rotationObserver.disconnect();
    rotationObserver = null;
  }
  if (mobileMql && onMobileChange) {
    mobileMql.removeEventListener?.('change', onMobileChange);
  }
  if (typeof window !== 'undefined') {
    if (onBeforeInstallPrompt) window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    if (onAppInstalled) window.removeEventListener('appinstalled', onAppInstalled);
    if (onAppKeyDown) window.removeEventListener('keydown', onAppKeyDown);
  }
});

const selectStep = (step, scrollTop = false) => {
  if (step === 'step1') {
    hasVisitedRoster.value = true;
  } else if (step === 'step2') {
    hasVisitedStep2.value = true;
    hasVisitedEnv.value = true;
  }
  activeStep.value = step;
  if (typeof history !== 'undefined' && !showLanding.value) {
    try { history.replaceState(null, '', `#${step}`); } catch {}
  }
  if (scrollTop && typeof window !== 'undefined') {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
};

const openDataManager = () => {
  hasOpenedDataManager.value = true;
  showDataManager.value = true;
};

// 指南模式狀態管理
const guideMode1 = ref('brief');
const guideMode2 = ref('brief');

const VALID_THEMES = new Set(['eyecare', 'paper']);
const rawSavedTheme = localStorage.getItem('ww_theme') || 'eyecare';
const currentTheme = ref(VALID_THEMES.has(rawSavedTheme) ? rawSavedTheme : 'eyecare');

const toggleTheme = () => {
  currentTheme.value = currentTheme.value === 'paper' ? 'eyecare' : 'paper';
  localStorage.setItem('ww_theme', currentTheme.value);
};

watchEffect(() => {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.remove('theme-neon', 'theme-eyecare', 'theme-paper', 'eyecare-comfort-text');
  root.classList.add(`theme-${currentTheme.value}`);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    const colorMap = { eyecare: '#0b0c10', paper: '#ece6d8' };
    metaTheme.setAttribute('content', colorMap[currentTheme.value] || '#0b0c10');
  }
});

const showDataManager = ref(false);

const goToStep2 = () => {
  hasVisitedStep2.value = true;
  hasVisitedEnv.value = true;
  activeStep.value = 'step2';
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

// ==========================================
// 版本更新日誌 (v4.9.5)
// ==========================================
const changelog = [
  {
    version: "🚀 v4.9.5 【S3-1 終焉矩陣、暴擊分位估算與介面重構】對齊 v4.0.12 賽季參數、算力支援配置參考、離散二項暴擊分位模型與行動端體驗調整（模擬結果僅供配隊參考）。",
    items: [
      "終焉矩陣 S3-1 與算力支援: 更新 4.0.12 心明魘滅五波 Boss 血量、抗性與環境參數（含危機特勤雙耐力與四項常規迴路），並加入特殊迴路「算力支援 (+45%)」棄置 3 名未出戰限定五星之配置估算與戰報標註（註：因內嵌排軸數量有限，預設會傾向棄置缺軸或低分軸角色，且本機制尚未經實機完整驗證）。",
      "暴擊分位模型與多隊推演: 改採快取式離散二項卷積進行暴擊分位估算，提供 5% / 3% / 0.3% 分位切換（納入選隊參考）與 0%~100% 理論區間；解除 10 隊上限並支援「中位優先 / 高分優先」參考方案切換。",
      "4.X 角色庫與排軸整理: 新增 4.X 角色標籤與安娜／露希爾之角色、武器與聲骸機制資料；完成既有排軸去重、基準 DPS 參考校正、啟動軸＋循環軸整理，並加入「僅真實鍵位軸」篩選開關。",
      "運算效率與問題修正: 修復跨次自動編隊殘留表快取記憶體洩漏、改善高隊數階段四運算速度，並修正緋雪【鍛雪·歸刃】點數判定與重排一致性。",
      "行動端介面與低藍光護眼: 新增底部固定導覽列、彈窗底部抽屜、戰況圖表觸控拖曳、Buff 時間軸逐招步進與深色暖炭／淺色暖紙低藍光主題切換。"
    ]
  },
  {
    version: "✨ v4.9.0~4.9.4 【規則校準、實戰推演與排軸工具】建立客戶端 v3.8.12 戰鬥資料庫、Buff 時間軸驗證與多語系存檔架構。",
    items: [
      "資料庫與規則校準 (4.9.3~4.9.4): 以遊戲客戶端 v3.8.12 為基準，建置共鳴者招式倍率、武器、聲骸、共鳴鏈與終焉矩陣 3.8 四項增益判定，並完善六大異常效應層數消耗、衰減、上限疊加與辛吉勒姆【迷航】規則（數據參考遊戲客戶端與 nanoka、wuwacalc.cn、labchronicle.com）。",
      "演算法與實戰推演 (4.9.0~4.9.4): 導入角色面板暴擊率差值浮動與固定暴擊節點設定，補齊輪次倍率、奇藏加權與血量成長；改採分隊中位數銜接與啟動軸自動套用，實裝轉火殘留動態推演、手動鏡像折損表與緋雪【鍛雪·歸刃】點數精算。",
      "戰報查驗與排軸編輯 (4.9.3~4.9.4): 提供鍵位順序排軸與範例軸，戰報新增全程與單輪 Buff 狀態時間軸圖表、階段輪次、各招傷害佔比與生效隊友 Buff 剩餘秒數，並支援於編輯排軸時獨立調節延奏、大招與護盾觸發時機。",
      "介面、分享碼與存檔 (4.9.0~4.9.4): 支援多語系切換、本機備份還原、自訂共鳴者、漂泊者屬性互斥、分享碼相容解析、>15% 實戰誤差提示，並簡化沙盤摘要列與一鍵定位戰報。"
    ]
  },
  {
    version: "✨ v4.7.0~4.8.5 【早期核心功能】建立排軸節點匯入與自動編隊演算法基礎。",
    items: [
      "排軸與節點編輯 (4.7.0~4.8.5): 支援純文字與分享碼匯入、多語系角色識別與自訂傷害節點編輯。",
      "編隊推演與記憶插槽 (4.7.0~4.8.5): 實裝自動最佳編隊演算、首領血量與減傷反推、誤差提醒與 10 組陣容記憶插槽。"
    ]
  }
];

const formatLogItem = (text) => {
  const parts = text.split(/：|:\s*/);
  if (parts.length > 1) {
    return `<strong class="text-emerald-400 font-bold">${parts[0]}: </strong>${parts.slice(1).join(': ')}`;
  }
  return text;
};
</script>

<template>
  <div :class="`app-wrapper theme-${currentTheme}`">
    <LandingPage v-if="showLanding"
                 :client-version="clientVersion"
                 :app-icon-url="appIconUrl"
                 :current-theme="currentTheme"
                 :current-lang="currentLang"
                 :langs="langs"
                 :is-standalone-pwa="isStandalonePwa"
                 :skip-landing-next="skipLandingNext"
                 @enter="enterWorkspace"
                 @toggle-theme="toggleTheme"
                 @cycle-lang="cycleLang"
                 @open-data-manager="openDataManager"
                 @install-pwa="triggerPwaInstall"
                 @open-privacy="showPrivacyModal = true"
                 @open-changelog="openChangelogFromLanding"
                 @update:skip-landing-next="setSkipLandingNext" />

    <div v-else :key="'ws-' + workspaceAnimKey" class="min-h-screen bg-main text-content font-sans transition-colors duration-300 pb-24 md:pb-10 flex flex-col">
      <a href="#main-content" class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[99999] focus:bg-amber-400 focus:text-black focus:px-3 focus:py-1.5 focus:rounded-lg focus:font-bold focus:text-xs">
        {{ t('跳至主要內容') }}
      </a>
      
      <!-- 頂部簡潔導覽列 / 手機 App Title Bar -->
      <header class="fixed top-0 inset-x-0 z-50 bg-panel/92 backdrop-blur-sm border-b border-glass px-3 sm:px-5 py-2 pt-safe flex items-center justify-between gap-2 shadow-md"
              :class="{ 'workspace-header-in': animateWorkspaceEnter }">
        <button type="button"
                @click="returnToLanding"
                :title="t('返回進版頁')"
                class="flex items-center gap-2 min-w-0 text-left group cursor-pointer bg-transparent border-0 p-0">
          <img :src="appIconUrl" alt="Home" width="24" height="24" class="w-6 h-6 rounded-lg shrink-0 border border-glass bg-elevated p-0.5 group-hover:scale-105 transition-transform">
          <span class="font-black text-sm text-content truncate md:hidden">
            {{ t(mobileAppTitle) }}
          </span>
          <span class="hidden md:inline font-black text-sm text-content truncate group-hover:text-amber-300 transition-colors">
            {{ t('鳴潮矩陣編隊工具') }}
          </span>
          <span class="text-[10px] text-purple-300 font-mono bg-purple-950/60 px-1.5 py-0.5 rounded-md border border-purple-500/35 shrink-0">v4.9.5</span>
          <span class="hidden lg:inline-flex items-center gap-1.5 text-[11px] text-gray-400 font-mono shrink-0">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
            v{{ clientVersion }}
          </span>
        </button>
        <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button type="button"
                  @click="showGuideModal = true"
                  class="hidden md:inline-flex surface-card-interactive h-8 text-amber-300 px-3 rounded-full font-bold text-xs active:scale-95 items-center gap-1.5 cursor-pointer">
            <span aria-hidden="true">📖</span><span>{{ t('說明與日誌') }}</span>
          </button>
          <button type="button" @click="toggleTheme" class="surface-card-interactive h-8 text-content px-2.5 sm:px-3 rounded-full font-bold text-xs active:scale-95 flex items-center gap-1 cursor-pointer">
            {{ currentTheme === 'paper' ? t('🌙 深色護眼') : t('☀️ 淺色護眼') }}
          </button>
          <button type="button" @click="cycleLang" class="surface-card-interactive h-8 text-content px-2.5 sm:px-3 rounded-full font-bold text-xs active:scale-95 min-w-[54px] sm:min-w-[65px] flex items-center justify-center cursor-pointer">
            🌐 {{ langs.find(l => l.code === currentLang)?.label || '繁' }}
          </button>
          <button type="button"
                  @click="showMobileSettings = true"
                  :aria-label="t('設定與工具')"
                  class="md:hidden w-8 h-8 rounded-full surface-card-interactive text-content flex items-center justify-center text-sm active:scale-95 cursor-pointer">
            ⚙️
          </button>
          <button type="button" @click="openDataManager" class="hidden md:inline-flex h-8 bg-emerald-950/55 border border-emerald-500/45 hover:bg-emerald-900/60 hover:border-emerald-400/60 text-emerald-300 px-3 rounded-full font-bold text-xs transition-[transform,background-color,border-color,color] active:scale-95 shadow-sm items-center gap-1.5 cursor-pointer">
            <span aria-hidden="true">⚙️</span> <span>{{ t('數據總管與備份') }}</span>
          </button>
        </div>
      </header>

      <main id="main-content"
            class="max-w-7xl mx-auto w-full flex-1 pt-[calc(3.5rem+env(safe-area-inset-top,0px))] md:pt-[4.25rem] px-2.5 sm:px-6 flex flex-col"
            :class="{ 'workspace-main-in': animateWorkspaceEnter }">

        <!-- 桌面端步驟切換列 -->
        <nav aria-label="步驟切換" class="hidden md:block mb-5 sticky top-[52px] z-40 bg-main/95 pt-1.5 pb-2">
          <div class="surface-inset rounded-2xl p-1.5 flex gap-1.5 shadow-sm">
            <button type="button" @click="selectStep('step1')"
                    :aria-current="activeStep === 'step1' ? 'step' : undefined"
                    class="flex-1 py-2.5 px-4 rounded-xl text-sm lg:text-base font-bold transition-[background-color,color,border-color,box-shadow] duration-200 flex justify-center items-center gap-2 cursor-pointer"
                    :class="activeStep === 'step1' ? 'surface-card text-amber-300 border-amber-400/45' : 'text-gray-400 hover:text-content hover:bg-glass/40 border border-transparent'">
              <span aria-hidden="true">👤</span><span>{{ t('第一步：共鳴者與排軸設定') }}</span>
            </button>
            
            <button type="button" @click="selectStep('step2')"
                    :aria-current="activeStep === 'step2' ? 'step' : undefined"
                    class="flex-1 py-2.5 px-4 rounded-xl text-sm lg:text-base font-bold transition-[background-color,color,border-color,box-shadow] duration-200 flex justify-center items-center gap-2 cursor-pointer"
                    :class="activeStep === 'step2' ? 'surface-card text-purple-300 border-purple-400/45' : 'text-gray-400 hover:text-content hover:bg-glass/40 border border-transparent'">
              <span aria-hidden="true">⚔️</span><span>{{ t('第二步：矩陣編隊與實戰推演') }}</span>
            </button>
          </div>
        </nav>

        <div class="flex-1 min-h-screen">
          <div v-if="hasVisitedRoster" v-show="showRosterSection" class="app-tab-view mb-4 md:mb-6">
            <CharInventory />
          </div>

          <div v-show="showRotationsSection" class="app-tab-view space-y-4 md:space-y-6">
            <div ref="rotationSectionRef" class="min-h-[220px] scroll-mt-[124px]">
              <RotationManager v-if="shouldLoadRotationManager" />
              <div v-else class="bg-panel p-4 sm:p-6 rounded-xl border border-glass shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div>
                  <h2 class="text-lg sm:text-xl font-bold text-blue-400 flex items-center gap-2 m-0">
                    <span>⚙️</span> {{ t('實戰排軸建置器與排軸庫') }}
                  </h2>
                  <p class="text-xs text-gray-400 mt-1">{{ t('結合角色雙專屬槽位裝備、Lv.10 實戰招式倍率庫與終焉矩陣四項增益自動最高分測評。') }}</p>
                </div>
                <button type="button" @click="shouldLoadRotationManager = true"
                        class="w-full sm:w-auto bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm px-4 py-2 rounded-lg font-bold transition-colors whitespace-nowrap">
                  {{ t('載入排軸庫') }}
                </button>
              </div>
            </div>

            <div class="hidden md:flex justify-end mt-6 pb-2">
              <button type="button" @click="goToStep2" class="bg-gradient-to-r from-purple-600 via-indigo-600 to-blue-600 hover:from-purple-500 hover:via-indigo-500 hover:to-blue-500 text-white px-8 py-3 rounded-2xl font-black text-base lg:text-lg cta-sheen transition-[transform,filter] hover:-translate-y-0.5 active:scale-[0.98] flex items-center gap-2 cursor-pointer">
                <span>{{ t('前往下一步：編隊與推演') }}</span> <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>

          <div v-if="hasVisitedEnv" v-show="showEnvSection" class="mb-4 md:mb-6 app-tab-view md:min-h-[520px]">
            <EnvConfig />
          </div>

          <div v-if="hasVisitedStep2" v-show="showBoardSection" class="space-y-4 sm:space-y-6 app-tab-view pb-4">
            <TeamBoard />
          </div>
        </div>

        <!-- 內部極簡保留：致謝與參考資料來源（桌面＋手機皆可見） -->
        <footer class="mt-8 pt-4 pb-3 border-t border-glass/60 flex flex-col md:flex-row md:items-center justify-between gap-2.5 text-[11px] text-gray-400">
          <div class="flex flex-wrap items-center gap-1.5">
            <span>🙏</span>
            <span class="font-bold text-content/80">{{ t('致謝') }}：</span>
            <span>{{ t('架構：AI架構 · 數據：QuichilOvO、南邊、椰果工坊團隊 · 整理：Kolton') }}</span>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="font-bold text-gray-500">{{ t('參考資料來源') }}：</span>
            <a v-for="src in REFERENCE_SOURCES"
               :key="'foot-' + src.url"
               :href="src.url"
               target="_blank"
               rel="noopener noreferrer"
               class="px-2.5 py-0.5 rounded-full surface-card-interactive hover:border-cyan-400/50 text-cyan-300 font-bold no-underline">
              {{ src.name }} ↗
            </a>
            <a href="https://github.com/IndyChen/DPM-Team-Builder/issues"
               target="_blank"
               rel="noopener noreferrer"
               class="px-2.5 py-0.5 rounded-full surface-card-interactive hover:border-emerald-400/50 text-emerald-300 font-bold no-underline">
              🐛 {{ t('報錯與意見回饋') }}
            </a>
            <button type="button"
                    @click="showPrivacyModal = true"
                    class="px-2.5 py-0.5 rounded-full surface-card-interactive hover:border-amber-400/50 text-amber-300 font-bold cursor-pointer">
              🛡️ {{ t('隱私與統計設定') }}
            </button>
            <button type="button"
                    @click="returnToLanding"
                    class="px-2.5 py-0.5 rounded-full surface-card-interactive hover:border-purple-400/50 text-purple-300 font-bold cursor-pointer">
              🏠 {{ t('返回進版頁') }}
            </button>
          </div>
        </footer>

      </main>

      <!-- 桌機端按需開啟：操作手冊與版本更新日誌 Modal -->
      <Teleport to="body">
        <div v-if="showGuideModal"
             role="dialog"
             aria-modal="true"
             :aria-label="t('說明與日誌')"
             @click="showGuideModal = false"
             class="fixed inset-0 z-[8800] flex items-end md:items-center justify-center p-0 md:p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
          <div @click.stop class="bg-panel border border-glass rounded-t-3xl md:rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90dvh] flex flex-col overflow-hidden pb-safe mobile-sheet-enter">
            <div class="md:hidden flex justify-center pt-2.5 pb-1 shrink-0">
              <span class="w-10 h-1 rounded-full bg-gray-600/70"></span>
            </div>
            <div class="px-5 py-3.5 border-b border-glass flex items-center justify-between gap-2 shrink-0">
              <span class="text-base font-black text-amber-300 flex items-center gap-2"><span aria-hidden="true">📖</span><span>{{ t('說明與日誌') }} (v4.9.5)</span></span>
              <button type="button" @click="showGuideModal = false" :aria-label="t('關閉')" class="w-8 h-8 rounded-full bg-main/80 border border-glass text-gray-300 hover:text-white flex items-center justify-center text-xs font-bold">✖</button>
            </div>

            <div class="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4 custom-scrollbar">
              <details open class="bg-main/50 p-4 rounded-xl border border-glass cursor-pointer group">
                <summary class="text-emerald-400 font-bold text-sm sm:text-base focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded list-none flex items-center justify-between gap-2">
                  <span>📖 {{ t('操作手冊：共鳴者與排軸設定 (點擊展開)') }}</span>
                  <span class="text-xs text-gray-500 group-open:rotate-180 transition-transform" aria-hidden="true">▼</span>
                </summary>
                <div class="mt-3 pt-3 border-t border-dashed border-glass cursor-default" @click.stop>
                  <div class="flex justify-center gap-3 mb-3">
                    <button type="button" @click="guideMode1 = 'brief'"
                            class="px-4 py-1 rounded-full font-bold transition-colors text-xs border"
                            :class="guideMode1 === 'brief' ? 'bg-emerald-400 text-gray-900 border-emerald-400' : 'bg-transparent text-content border-glass hover:bg-glass'">
                      🟢 {{ t('新手快速上手') }}
                    </button>
                    <button type="button" @click="guideMode1 = 'detail'"
                            class="px-4 py-1 rounded-full font-bold transition-colors text-xs border"
                            :class="guideMode1 === 'detail' ? 'bg-emerald-400 text-gray-900 border-emerald-400' : 'bg-transparent text-content border-glass hover:bg-glass'">
                      🔍 {{ t('原理解析與底層機制') }}
                    </button>
                  </div>
                  <div v-show="guideMode1 === 'brief'" class="text-content text-xs sm:text-sm leading-relaxed space-y-2">
                    <ol class="list-decimal pl-5 space-y-1.5 m-0">
                      <li><strong>{{ t('共鳴者名冊與多槽位配置：') }}</strong>{{ t('展開名冊勾選持有共鳴者，點擊「⚙️」設定共鳴鏈、武器、聲骸套裝、面板數值與多套配置槽位（以客戶端 v4.0.12 參數為基準），或點擊「➕ 新增角色」建立自訂共鳴者。') }}</li>
                      <li><strong>{{ t('排軸建檔與招式庫匹配：') }}</strong>{{ t('展開排軸管理器，可貼上文字／分享碼匯入，或使用招式庫與鍵位排軸編輯啟動軸與主循環軸；系統會自動比對官方招式表識別固定暴擊節點，並支援於編輯區即時調節各角色的延奏、大招／領域與護盾 Buff 觸發時機（留空則依節點自動判定）。') }}</li>
                      <li><strong>{{ t('動作節點與轉火推演：') }}</strong>{{ t('支援直接微調各節點秒數、角色、招式名稱與預期傷害；轉火折損預設為「自動動態推演」（斬殺時插入轉場空白並清算剩餘 Buff），亦可切換「手動固定鏡像表」覆寫。') }}</li>
                    </ol>
                  </div>
                  <div v-show="guideMode1 === 'detail'" class="text-content text-xs sm:text-sm leading-relaxed space-y-2">
                    <ul class="list-disc pl-5 space-y-1.5 m-0">
                      <li><strong>{{ t('Buff 時間軸帳本與矩陣開局規則：') }}</strong>{{ t('引擎以排軸招式順序重算隊友延奏、大招領域、嚴格 2 秒護盾窗與異常／震諧覆蓋；矩陣啟動軸起手協奏能量為 0，僅在協奏能量滿或觸發「同奏」後才可觸發變奏與延奏技能，而脫戰 ≥ 4 秒開局機制視為 0 秒觸發。') }}</li>
                      <li><strong>{{ t('轉場空白清算與 Buff 機狀態：') }}</strong>{{ t('循環中途斬殺首領時，系統不會等比壓縮時間，而是在斬殺節點後插入實際轉場空白並平移後續節點，依真實流逝秒數清算剩餘 Buff 持續時間與目標負面重置（跨波繼承與自身資源則保留）。') }}</li>
                      <li><strong>{{ t('暴擊浮動與本機備份：') }}</strong>{{ t('最終暴擊率依角色面板與排軸基準差值計算，固定暴擊招式由招式庫自動判定並獨立抽樣；名冊、裝備、排軸與耐力設定皆自動儲存於本機，點擊右上角「⚙️ 數據總管與備份」可匯出、還原或重置。') }}</li>
                    </ul>
                  </div>
                </div>
              </details>

              <details class="bg-main/50 p-4 rounded-xl border border-glass cursor-pointer group">
                <summary class="text-emerald-400 font-bold text-sm sm:text-base focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded list-none flex items-center justify-between gap-2">
                  <span>📖 {{ t('操作手冊：實戰編隊與推演功能 (點擊展開)') }}</span>
                  <span class="text-xs text-gray-500 group-open:rotate-180 transition-transform" aria-hidden="true">▼</span>
                </summary>
                <div class="mt-3 pt-3 border-t border-dashed border-glass cursor-default" @click.stop>
                  <div class="flex justify-center gap-3 mb-3">
                    <button type="button" @click="guideMode2 = 'brief'"
                            class="px-4 py-1 rounded-full font-bold transition-colors text-xs border"
                            :class="guideMode2 === 'brief' ? 'bg-emerald-400 text-gray-900 border-emerald-400' : 'bg-transparent text-content border-glass hover:bg-glass'">
                      🟢 {{ t('新手快速上手') }}
                    </button>
                    <button type="button" @click="guideMode2 = 'detail'"
                            class="px-4 py-1 rounded-full font-bold transition-colors text-xs border"
                            :class="guideMode2 === 'detail' ? 'bg-emerald-400 text-gray-900 border-emerald-400' : 'bg-transparent text-content border-glass hover:bg-glass'">
                      🔍 {{ t('原理解析與底層機制') }}
                    </button>
                  </div>
                  <div v-show="guideMode2 === 'brief'" class="text-content text-xs sm:text-sm leading-relaxed space-y-2">
                    <ol class="list-decimal pl-5 space-y-1.5 m-0">
                      <li><strong>{{ t('環境配置與耐力設定：') }}</strong>{{ t('展開環境設定確認終焉矩陣期數（S3-1 / 4.0 期）、矩陣增益、S3 算力支援開關、首領血量、抗性與轉場耗時；側邊欄點擊「⚙️ 耐力設定」可調整各角色出戰次數上限（1~3 次）。') }}</li>
                      <li><strong>{{ t('自動編隊與沙盤卡片：') }}</strong>{{ t('點擊「自動最佳編制」依可用名單與排軸庫估算參考出戰序列；每隊沙盤卡片顯示角色槽位、適用矩陣增益、估算 DPS 與保底／中位／極限三段參考分數，點擊「查看戰報 ↘」即可跳轉至該隊詳細戰報（實際表現視實戰而定）。') }}</li>
                      <li><strong>{{ t('Buff 時間軸查驗與實戰逆算：') }}</strong>{{ t('展開各隊戰報內的「Buff 狀態時間軸圖表」，可切換全程實戰、啟動軸、循環軸與轉火縫合檢視每招傷害、生效隊友 Buff 剩餘秒數與 Buff 機層數；亦可於卡片輸入實測分數執行實戰 DPS 逆算，或在戰報內針對單隊指定矩陣增益重排。') }}</li>
                    </ol>
                  </div>
                  <div v-show="guideMode2 === 'detail'" class="text-content text-xs sm:text-sm leading-relaxed space-y-2">
                    <ul class="list-disc pl-5 space-y-1.5 m-0">
                      <li><strong>{{ t('終焉矩陣規則與中位數銜接：') }}</strong>{{ t('內建分輪次積分倍率（第 1 輪 8.34、第 2 輪 9.60、第 3 輪起 10.43）、第 5 波矩陣奇藏 1.1 倍加權與 1000 分擊敗加分、第 4 輪起血量成長與角色標籤限定矩陣增益；各隊之間改以中位數（Median）戰果銜接下一波並自動套用啟動軸，生存位預設耐力 2 次、其餘 1 次。') }}</li>
                      <li><strong>{{ t('戰報階段切換與全程時間軸驗證：') }}</strong>{{ t('戰報會完整列出啟動軸、後續複讀循環軸輪次與連鎖轉火接駁，並提供可橫向捲動的全程實戰甘特圖與一鍵複製文字帳本，方便逐招核對傷害佔比、Buff 剩餘時間、六大異常效應層數衰減及辛吉勒姆【迷航】層數。') }}</li>
                      <li><strong>{{ t('雙軌戰況圖表與誤差提醒：') }}</strong>{{ t('頂部戰況圖表同步繪製極限與保底得分曲線，點擊下方隊伍區段可局部篩選戰報；進行實戰反推時，若實測與理論輸出偏差超過 15% 將自動提示誤差。推演結果屬理論估算模型，實際得分仍受實戰操作與環境變動影響。') }}</li>
                      <li><strong>{{ t('算力支援預設傾向與驗證狀態：') }}</strong>{{ t('因內嵌排軸數量有限且涵蓋不均，自動配置「算力支援」時會傾向優先棄置未收錄排軸或預設軸分較低的限定五星（如部分新角或未補軸角色），此屬預設排軸覆蓋傾向而非角色強度評價；此外 S3-1 算力支援與部分新機制尚未經實機完整驗證，請以遊戲內實際規則為準。') }}</li>
                    </ul>
                  </div>
                </div>
              </details>

              <details class="bg-main/50 p-4 rounded-xl border border-glass cursor-pointer group">
                <summary class="text-amber-400 font-bold text-sm sm:text-base focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded list-none flex items-center justify-between gap-2">
                  <span>📜 {{ t('點此查看版本更新說明 (當前: v4.9.5)') }}</span>
                  <span class="text-xs text-gray-500 group-open:rotate-180 transition-transform" aria-hidden="true">▼</span>
                </summary>
                <div class="mt-3 pt-3 border-t border-dashed border-glass space-y-2 cursor-default" @click.stop>
                  <div v-for="(log, idx) in changelog" :key="'desk-log-' + idx">
                    <p class="font-bold text-xs sm:text-sm mb-0.5"
                       :class="idx === 0 ? 'text-pink-400' : (idx === 1 ? 'text-amber-400' : 'text-amber-600')">
                      {{ t(log.version) }}
                    </p>
                    <ul class="list-disc pl-5 space-y-0.5 text-content text-xs sm:text-sm">
                      <li v-for="(item, i) in log.items" :key="'desk-item-' + i" class="leading-relaxed">
                        <span v-html="formatLogItem(t(item))"></span>
                      </li>
                    </ul>
                  </div>
                </div>
              </details>
            </div>
          </div>
        </div>
      </Teleport>

      <!-- 手機端頂部 ⚙️ 滑出「設定與工具」Bottom Sheet -->
      <Teleport to="body">
        <div v-if="showMobileSettings"
             role="dialog"
             aria-modal="true"
             :aria-label="t('設定與工具')"
             @click="showMobileSettings = false"
             class="fixed inset-0 z-[8500] md:hidden flex items-end bg-black/75 backdrop-blur-sm animate-fade-in">
          <div @click.stop class="w-full bg-panel border-t border-glass rounded-t-3xl max-h-[88dvh] flex flex-col overflow-hidden pb-safe shadow-2xl mobile-sheet-enter">
            <div class="flex justify-center pt-2.5 pb-1 shrink-0">
              <span class="w-10 h-1 rounded-full bg-gray-600/70"></span>
            </div>
            <div class="px-4 py-2.5 border-b border-glass flex items-center justify-between gap-2 shrink-0">
              <span class="text-sm font-black text-content flex items-center gap-2"><span aria-hidden="true">⚙️</span><span>{{ t('設定與工具') }}</span></span>
              <button type="button" @click="showMobileSettings = false" :aria-label="t('關閉')" class="w-8 h-8 rounded-full bg-main/80 border border-glass text-gray-300 hover:text-white flex items-center justify-center text-xs font-bold">✖</button>
            </div>

            <div class="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4 custom-scrollbar">
              <div class="bg-main/60 border border-glass rounded-2xl p-3.5 flex items-center gap-3">
                <img :src="appIconUrl" alt="App Icon" width="44" height="44" class="w-11 h-11 rounded-2xl border border-glass bg-black/50 p-1 shrink-0">
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2 flex-wrap">
                    <h2 class="text-sm font-black text-content m-0 truncate">{{ t('鳴潮矩陣編隊工具') }}</h2>
                    <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-purple-900/40 text-purple-300 border border-purple-500/35">v4.9.5</span>
                  </div>
                  <div class="text-[11px] text-gray-400 font-mono mt-0.5">{{ t('基準客戶端') }} v{{ clientVersion }}</div>
                </div>
                <div class="shrink-0 text-right bg-panel border border-glass rounded-xl px-2.5 py-1">
                  <div class="text-[10px] text-gray-400">{{ t('持有角色') }}</div>
                  <div class="text-sm font-black text-amber-400 font-mono">{{ globalStore.ownedCharacters.size }}</div>
                </div>
              </div>

              <div>
                <button v-if="!isStandalonePwa"
                        type="button"
                        @click="triggerPwaInstall"
                        class="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 text-white font-bold text-xs flex items-center justify-center gap-2 active:scale-[0.98] transition-[transform,filter] shadow-sm">
                  <span>📲</span>
                  <span>{{ t('安裝至主畫面 (App 模式)') }}</span>
                </button>
                <div v-else class="w-full py-2 px-3 rounded-xl bg-emerald-950/50 border border-emerald-500/40 text-emerald-300 font-bold text-xs flex items-center justify-center gap-2">
                  <span>✅</span>
                  <span>{{ t('已以獨立 App 模式運行') }}</span>
                </div>
              </div>

              <div class="space-y-1.5">
                <div class="px-1 text-[11px] font-bold text-gray-400 uppercase tracking-wider">{{ t('工具與存檔') }}</div>
                <div class="bg-main/60 border border-glass rounded-2xl divide-y divide-glass/60 overflow-hidden">
                  <button type="button" @click="returnToLanding" class="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-purple-300 hover:bg-glass/40 active:bg-glass/60 transition-colors">
                    <span class="flex items-center gap-2.5"><span>🏠</span><span>{{ t('返回進版頁') }}</span></span>
                    <span class="text-gray-400">›</span>
                  </button>
                  <button type="button" @click="showMobileSettings = false; openDataManager()" class="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-emerald-300 hover:bg-glass/40 active:bg-glass/60 transition-colors">
                    <span class="flex items-center gap-2.5"><span>⚙️</span><span>{{ t('數據總管與備份') }}</span></span>
                    <span class="text-gray-400">›</span>
                  </button>
                  <a href="https://github.com/IndyChen/DPM-Team-Builder/issues" target="_blank" rel="noopener noreferrer" class="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-cyan-300 no-underline hover:bg-glass/40 active:bg-glass/60 transition-colors">
                    <span class="flex items-center gap-2.5"><span>🐛</span><span>{{ t('報錯與意見回饋') }}</span></span>
                    <span class="text-gray-400">↗</span>
                  </a>
                  <button type="button" @click="showMobileSettings = false; showPrivacyModal = true" class="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-amber-300 hover:bg-glass/40 active:bg-glass/60 transition-colors">
                    <span class="flex items-center gap-2.5"><span>🛡️</span><span>{{ t('隱私與統計設定') }}</span></span>
                    <span class="text-gray-400">›</span>
                  </button>
                </div>
              </div>

              <div class="space-y-1.5">
                <div class="px-1 text-[11px] font-bold text-gray-400 uppercase tracking-wider">{{ t('致謝與參考資料來源') }}</div>
                <div class="bg-main/60 border border-glass rounded-2xl p-3.5 space-y-2.5 text-xs">
                  <div class="text-gray-300 leading-relaxed">
                    🙏 {{ t('架構：AI架構 · 數據：QuichilOvO、南邊、椰果工坊團隊 · 整理：Kolton') }}
                  </div>
                  <div class="flex flex-wrap gap-1.5">
                    <a v-for="src in REFERENCE_SOURCES"
                       :key="'mob-src-' + src.url"
                       :href="src.url"
                       target="_blank"
                       rel="noopener noreferrer"
                       class="px-2.5 py-1 rounded-full bg-panel border border-glass text-cyan-300 font-bold text-[11px] no-underline">
                      {{ src.name }} ↗
                    </a>
                  </div>
                </div>
              </div>

              <div class="space-y-1.5">
                <div class="px-1 text-[11px] font-bold text-gray-400 uppercase tracking-wider">{{ t('手冊與資訊') }}</div>
                <div class="space-y-2">
                  <details class="bg-main/60 border border-glass rounded-2xl px-4 py-2.5 group">
                    <summary class="text-emerald-400 font-bold text-xs flex items-center justify-between cursor-pointer select-none">
                      <span>📖 {{ t('操作手冊：共鳴者與排軸設定 (點擊展開)') }}</span>
                      <span class="text-gray-500 group-open:rotate-180 transition-transform">▼</span>
                    </summary>
                    <div class="mt-2.5 pt-2.5 border-t border-dashed border-glass text-xs text-content leading-relaxed space-y-1.5">
                      <ol class="list-decimal pl-4 space-y-1 m-0">
                        <li><strong>{{ t('共鳴者名冊與多槽位配置：') }}</strong>{{ t('展開名冊勾選持有共鳴者，點擊「⚙️」設定共鳴鏈、武器、聲骸套裝、面板數值與多套配置槽位（以客戶端 v4.0.12 參數為基準），或點擊「➕ 新增角色」建立自訂共鳴者。') }}</li>
                        <li><strong>{{ t('排軸建檔與招式庫匹配：') }}</strong>{{ t('展開排軸管理器，可貼上文字／分享碼匯入，或使用招式庫與鍵位排軸編輯啟動軸與主循環軸；系統會自動比對官方招式表識別固定暴擊節點，並支援於編輯區即時調節各角色的延奏、大招／領域與護盾 Buff 觸發時機（留空則依節點自動判定）。') }}</li>
                        <li><strong>{{ t('動作節點與轉火推演：') }}</strong>{{ t('支援直接微調各節點秒數、角色、招式名稱與預期傷害；轉火折損預設為「自動動態推演」（斬殺時插入轉場空白並清算剩餘 Buff），亦可切換「手動固定鏡像表」覆寫。') }}</li>
                      </ol>
                    </div>
                  </details>

                  <details class="bg-main/60 border border-glass rounded-2xl px-4 py-2.5 group">
                    <summary class="text-emerald-400 font-bold text-xs flex items-center justify-between cursor-pointer select-none">
                      <span>📖 {{ t('操作手冊：實戰編隊與推演功能 (點擊展開)') }}</span>
                      <span class="text-gray-500 group-open:rotate-180 transition-transform">▼</span>
                    </summary>
                    <div class="mt-2.5 pt-2.5 border-t border-dashed border-glass text-xs text-content leading-relaxed space-y-1.5">
                      <ol class="list-decimal pl-4 space-y-1 m-0">
                        <li><strong>{{ t('環境配置與耐力設定：') }}</strong>{{ t('展開環境設定確認終焉矩陣期數（S3-1 / 4.0 期）、矩陣增益、S3 算力支援開關、首領血量、抗性與轉場耗時；側邊欄點擊「⚙️ 耐力設定」可調整各角色出戰次數上限（1~3 次）。') }}</li>
                        <li><strong>{{ t('自動編隊與沙盤卡片：') }}</strong>{{ t('點擊「自動最佳編制」依可用名單與排軸庫估算參考出戰序列；每隊沙盤卡片顯示角色槽位、適用矩陣增益、估算 DPS 與保底／中位／極限三段參考分數，點擊「查看戰報 ↘」即可跳轉至該隊詳細戰報（實際表現視實戰而定）。') }}</li>
                        <li><strong>{{ t('Buff 時間軸查驗與實戰逆算：') }}</strong>{{ t('展開各隊戰報內的「Buff 狀態時間軸圖表」，可切換全程實戰、啟動軸、循環軸與轉火縫合檢視每招傷害、生效隊友 Buff 剩餘秒數與 Buff 機層數；亦可於卡片輸入實測分數執行實戰 DPS 逆算，或在戰報內針對單隊指定矩陣增益重排。') }}</li>
                        <li><strong>{{ t('算力支援預設傾向與驗證狀態：') }}</strong>{{ t('因內嵌排軸數量有限且涵蓋不均，自動配置「算力支援」時會傾向優先棄置未收錄排軸或預設軸分較低的限定五星（如部分新角或未補軸角色），此屬預設排軸覆蓋傾向而非角色強度評價；此外 S3-1 算力支援與部分新機制尚未經實機完整驗證，請以遊戲內實際規則為準。') }}</li>
                      </ol>
                    </div>
                  </details>

                  <details class="bg-main/60 border border-glass rounded-2xl px-4 py-2.5 group">
                    <summary class="text-amber-400 font-bold text-xs flex items-center justify-between cursor-pointer select-none">
                      <span>📜 {{ t('點此查看版本更新說明 (當前: v4.9.5)') }}</span>
                      <span class="text-gray-500 group-open:rotate-180 transition-transform">▼</span>
                    </summary>
                    <div class="mt-2.5 pt-2.5 border-t border-dashed border-glass text-xs text-content space-y-2">
                      <div v-for="(log, idx) in changelog" :key="'mob-log-' + idx">
                        <p class="font-bold text-xs mb-0.5" :class="idx === 0 ? 'text-pink-400' : (idx === 1 ? 'text-amber-400' : 'text-amber-600')">
                          {{ t(log.version) }}
                        </p>
                        <ul class="list-disc pl-4 space-y-0.5">
                          <li v-for="(item, i) in log.items" :key="'mob-item-' + i" class="leading-relaxed">
                            <span v-html="formatLogItem(t(item))"></span>
                          </li>
                        </ul>
                      </div>
                    </div>
                  </details>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Teleport>

      <!-- 手機端 4 核心分頁原生底部導覽列 -->
      <nav aria-label="主要導覽"
           class="fixed bottom-0 inset-x-0 z-50 md:hidden bg-panel/95 backdrop-blur-sm border-t border-glass pb-safe shadow-[0_-8px_28px_rgba(0,0,0,0.45)] select-none"
           :class="{ 'workspace-nav-in': animateWorkspaceEnter }">
        <div class="grid grid-cols-4 h-[60px] text-xs font-bold">
          <button type="button"
                  @click="selectMobileTab('roster')"
                  class="relative flex flex-col items-center justify-center gap-0.5 transition-colors active:scale-95"
                  :class="mobileTab === 'roster' ? 'text-amber-400' : 'text-gray-400 hover:text-gray-200'">
            <span v-if="mobileTab === 'roster'" class="absolute top-0 w-8 h-0.5 rounded-full bg-amber-400"></span>
            <span class="px-3 py-0.5 rounded-full text-base leading-none transition-colors" :class="mobileTab === 'roster' ? 'bg-amber-400/15' : ''">🎒</span>
            <span class="text-[11px]">{{ t('名冊') }}</span>
          </button>
          <button type="button"
                  @click="selectMobileTab('rotations')"
                  class="relative flex flex-col items-center justify-center gap-0.5 transition-colors active:scale-95"
                  :class="mobileTab === 'rotations' ? 'text-cyan-400' : 'text-gray-400 hover:text-gray-200'">
            <span v-if="mobileTab === 'rotations'" class="absolute top-0 w-8 h-0.5 rounded-full bg-cyan-400"></span>
            <span class="px-3 py-0.5 rounded-full text-base leading-none transition-colors" :class="mobileTab === 'rotations' ? 'bg-cyan-400/15' : ''">📜</span>
            <span class="text-[11px]">{{ t('排軸') }}</span>
          </button>
          <button type="button"
                  @click="selectMobileTab('env')"
                  class="relative flex flex-col items-center justify-center gap-0.5 transition-colors active:scale-95"
                  :class="mobileTab === 'env' ? 'text-sky-400' : 'text-gray-400 hover:text-gray-200'">
            <span v-if="mobileTab === 'env'" class="absolute top-0 w-8 h-0.5 rounded-full bg-sky-400"></span>
            <span class="px-3 py-0.5 rounded-full text-base leading-none transition-colors" :class="mobileTab === 'env' ? 'bg-sky-400/15' : ''">🌌</span>
            <span class="text-[11px]">{{ t('環境') }}</span>
          </button>
          <button type="button"
                  @click="selectMobileTab('board')"
                  class="relative flex flex-col items-center justify-center gap-0.5 transition-colors active:scale-95"
                  :class="mobileTab === 'board' ? 'text-purple-400' : 'text-gray-400 hover:text-gray-200'">
            <span v-if="mobileTab === 'board'" class="absolute top-0 w-8 h-0.5 rounded-full bg-purple-400"></span>
            <span class="px-3 py-0.5 rounded-full text-base leading-none transition-colors" :class="mobileTab === 'board' ? 'bg-purple-400/15' : ''">⚔️</span>
            <span class="text-[11px]">{{ t('推演') }}</span>
          </button>
        </div>
      </nav>
    </div>

    <DataManagerModal v-if="hasOpenedDataManager" :show="showDataManager" @close="showDataManager = false" />

    <!-- 進入主頁時的矩陣跳轉過場動畫 -->
    <Teleport to="body">
      <div v-if="isTransitioningToApp"
           class="fixed inset-0 z-[99990] flex items-center justify-center bg-main/90 backdrop-blur-md matrix-warp-overlay pointer-events-none"
           aria-hidden="true">
        <span class="absolute w-32 h-32 rounded-full border-2 border-cyan-400/70 matrix-warp-ring"></span>
        <div class="w-24 h-24 md:w-28 md:h-28 matrix-warp-emblem">
          <AnimatedMatrixIcon :instant="true" id-prefix="warp" class="w-full h-full" />
        </div>
      </div>
    </Teleport>

    <!-- 首次造訪居中遮蔽 GDPR / 統計同意彈窗（點選後不再打擾，不影響底層排版 CLS） -->
    <Teleport to="body">
      <div v-if="showConsentBanner && !showPrivacyModal"
           data-consent-gate="1"
           role="dialog"
           aria-modal="true"
           :aria-label="t('流量統計與隱私偏好')"
           class="fixed inset-0 z-[9955] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in overscroll-contain">
        <div class="surface-panel w-full max-w-md rounded-2xl border border-glass-strong shadow-2xl p-5 sm:p-6 text-content space-y-4">
          <div class="flex items-center justify-between gap-2 pb-3 border-b border-glass">
            <span class="text-xs font-bold text-gray-300 flex items-center gap-1.5">
              <span aria-hidden="true">🌐</span>
              <span>{{ t('顯示語言') }}</span>
            </span>
            <div role="group" :aria-label="t('顯示語言')" class="inline-flex items-center gap-1 p-1 rounded-xl surface-inset border border-glass">
              <button v-for="lang in langs"
                      :key="lang.code"
                      type="button"
                      :data-lang-choice="lang.code"
                      :aria-pressed="currentLang === lang.code"
                      @click="setLang(lang.code)"
                      class="min-h-[30px] min-w-[36px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer border"
                      :class="currentLang === lang.code ? 'surface-card border-amber-500/60 text-amber-300' : 'border-transparent text-gray-300 hover:text-content'">
                {{ lang.label }}
              </button>
            </div>
          </div>
          <div class="flex items-start justify-between gap-2">
            <h2 class="text-sm sm:text-base font-black text-amber-300 flex items-center gap-2 m-0">
              <span aria-hidden="true">🛡️</span>
              <span>{{ t('流量統計與隱私偏好') }}</span>
            </h2>
            <button type="button"
                    @click="showPrivacyModal = true"
                    class="text-xs font-bold text-amber-300 hover:underline px-2 py-1 rounded shrink-0 cursor-pointer">
              {{ t('查看隱私說明') }}
            </button>
          </div>
          <p class="text-xs sm:text-[13px] text-gray-300 leading-relaxed m-0">
            {{ t('本工具使用 Google Analytics 統計流量來源與頁面使用情況，僅用於改善使用體驗，不用於廣告追蹤；您的角色與排軸資料僅儲存在本機瀏覽器。') }}
          </p>
          <div class="flex flex-col sm:flex-row items-stretch gap-2.5 pt-1">
            <button type="button"
                    @click="handleAnalyticsChoice('denied')"
                    class="flex-1 min-h-[42px] px-3.5 py-2.5 rounded-xl surface-card-interactive text-content text-xs sm:text-sm font-bold cursor-pointer">
              {{ t('僅使用必要功能') }}
            </button>
            <button type="button"
                    @click="handleAnalyticsChoice('granted')"
                    class="flex-1 min-h-[42px] px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer">
              {{ t('同意匿名統計') }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 隱私說明與統計設定 Modal -->
    <Teleport to="body">
      <div v-if="showPrivacyModal"
           role="dialog"
           aria-modal="true"
           :aria-label="t('隱私與統計設定')"
           @click="showPrivacyModal = false"
           class="fixed inset-0 z-[9965] flex items-end md:items-center justify-center p-0 md:p-4 bg-black/75 backdrop-blur-sm animate-fade-in overscroll-contain">
        <div class="surface-panel w-full max-w-lg rounded-t-3xl md:rounded-2xl border border-glass-strong shadow-2xl overflow-hidden flex flex-col pb-safe mobile-sheet-enter text-content"
             @click.stop>
          <div class="px-4 py-3 border-b border-glass flex items-center justify-between gap-2 bg-inset/70">
            <h2 class="text-sm sm:text-base font-black text-amber-300 flex items-center gap-2 m-0">
              <span aria-hidden="true">🛡️</span>
              <span>{{ t('隱私說明與流量統計設定') }}</span>
            </h2>
            <button type="button"
                    @click="showPrivacyModal = false"
                    :aria-label="t('關閉')"
                    class="w-8 h-8 rounded-full surface-card-interactive text-content font-bold text-xs flex items-center justify-center cursor-pointer">
              ✖
            </button>
          </div>
          <div class="p-4 sm:p-5 space-y-3.5 text-xs leading-relaxed">
            <div class="surface-inset rounded-xl px-3 py-2 flex items-center justify-between gap-2">
              <span class="font-bold text-gray-300 flex items-center gap-1.5">
                <span aria-hidden="true">🌐</span>
                <span>{{ t('顯示語言') }}</span>
              </span>
              <div role="group" :aria-label="t('顯示語言')" class="inline-flex items-center gap-1">
                <button v-for="lang in langs"
                        :key="lang.code"
                        type="button"
                        :data-lang-choice="lang.code"
                        :aria-pressed="currentLang === lang.code"
                        @click="setLang(lang.code)"
                        class="min-h-[30px] min-w-[36px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer border"
                        :class="currentLang === lang.code ? 'surface-card border-amber-500/60 text-amber-300' : 'border-transparent text-gray-300 hover:text-content'">
                  {{ lang.label }}
                </button>
              </div>
            </div>
            <div class="surface-inset rounded-xl px-3 py-2.5 flex items-center justify-between gap-2">
              <span class="font-bold text-gray-300">{{ t('目前統計狀態') }}</span>
              <span class="px-2.5 py-0.5 rounded-full font-bold text-xs border"
                    :class="analyticsConsent === 'granted'
                      ? 'bg-emerald-950/60 border-emerald-500/45 text-emerald-300'
                      : 'surface-card border-glass-strong text-amber-300'">
                {{ analyticsConsent === 'granted'
                    ? t('已啟用匿名統計')
                    : (analyticsConsent === 'denied' ? t('僅使用必要功能（已停用統計）') : t('尚未選擇（預設停用）')) }}
              </span>
            </div>
            <ul class="space-y-2 m-0 pl-4 list-disc text-gray-300">
              <li>{{ t('統計用途：僅用於分析流量來源、熱門頁籤與使用流程優化；已預設關閉廣告個人化與 Google Signals。') }}</li>
              <li>{{ t('本機資料：您的共鳴者持有清單、面板配置、自訂排軸與環境設定僅儲存在瀏覽器本機，不會上傳至任何伺服器。') }}</li>
              <li>{{ t('第三方處理：僅在您明確點選「同意匿名統計」後，才會載入 Google LLC 提供的 Google Analytics 4。') }}</li>
              <li>{{ t('隨時撤回：您可隨時切回「僅使用必要功能」，系統將立即停止統計並清除既有的 _ga 分析 Cookie。') }}</li>
            </ul>
            <div class="flex flex-col sm:flex-row gap-2 pt-1">
              <button type="button"
                      @click="handleAnalyticsChoice('denied')"
                      class="flex-1 min-h-[40px] px-3.5 py-2.5 rounded-xl surface-card-interactive text-content font-bold text-xs cursor-pointer">
                {{ t('僅使用必要功能') }}
              </button>
              <button type="button"
                      @click="handleAnalyticsChoice('granted')"
                      class="flex-1 min-h-[40px] px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition-colors cursor-pointer">
                {{ t('同意匿名統計') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 全域非阻塞 Toast 通知 -->
    <Teleport to="body">
      <div aria-live="polite" class="fixed bottom-20 md:bottom-6 inset-x-3 md:inset-x-auto md:right-6 z-[99999] flex flex-col gap-2 pointer-events-none max-w-sm md:w-96 mx-auto md:mx-0">
        <div v-for="toast in globalStore.toasts" :key="toast.id"
             class="pointer-events-auto px-3.5 py-2.5 rounded-xl border shadow-2xl backdrop-blur-md text-xs font-bold flex items-center justify-between gap-2 animate-fade-in"
             :class="toast.type === 'error'
               ? 'bg-rose-950/95 border-rose-500/70 text-rose-100'
               : ((toast.type === 'warn' || toast.type === 'warning')
                   ? 'bg-amber-950/95 border-amber-500/70 text-amber-100'
                   : (toast.type === 'info'
                       ? 'bg-gray-900/95 border-cyan-500/60 text-cyan-100'
                       : 'bg-emerald-950/95 border-emerald-500/70 text-emerald-100'))">
          <span class="leading-snug">{{ toast.message }}</span>
          <button type="button" @click="dismissToast(toast.id)" :aria-label="t('關閉')" class="text-[11px] opacity-75 hover:opacity-100 shrink-0 px-1 py-0.5 rounded">✕</button>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style>
/* 動畫系統 */
.animate-fade-in { animation: fadeIn 0.3s cubic-bezier(0.4, 0, 0.2, 1) forwards; }
@keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }

@keyframes fadeInUp { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
.animate-fade-in-up { animation: fadeInUp 0.5s ease-out forwards; }

@media (prefers-reduced-motion: reduce) {
  .animate-fade-in,
  .animate-fade-in-up {
    animation: none !important;
  }
}

details > summary { list-style: none; }
details > summary::-webkit-details-marker { display: none; }
</style>