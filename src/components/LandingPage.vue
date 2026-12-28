<!-- src/components/LandingPage.vue -->
<script setup>
import { ref, inject, onMounted, onBeforeUnmount } from 'vue';
import AnimatedMatrixIcon from './AnimatedMatrixIcon.vue';

defineProps({
  clientVersion: { type: String, required: true },
  appIconUrl: { type: String, required: true },
  currentTheme: { type: String, required: true },
  currentLang: { type: String, required: true },
  langs: { type: Array, required: true },
  isStandalonePwa: { type: Boolean, default: false },
  skipLandingNext: { type: Boolean, default: false },
});

const emit = defineEmits([
  'enter',
  'toggle-theme',
  'cycle-lang',
  'open-data-manager',
  'install-pwa',
  'update:skipLandingNext',
  'open-privacy',
  'open-changelog',
]);

const t = inject('t') || ((str) => str);

const introDone = ref(false);
const introSkipped = ref(false);
const animKey = ref(0);
let introTimer = null;
let onLandingKeyDown = null;

onMounted(() => {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
    introSkipped.value = true;
    introDone.value = true;
    return;
  }
  onLandingKeyDown = (e) => {
    if (!introDone.value && (e.key === 'Escape' || e.key === ' ')) {
      e.preventDefault();
      skipIntro();
    }
  };
  window.addEventListener('keydown', onLandingKeyDown);
  introTimer = setTimeout(() => {
    introDone.value = true;
  }, 650);
});

onBeforeUnmount(() => {
  if (onLandingKeyDown && typeof window !== 'undefined') {
    window.removeEventListener('keydown', onLandingKeyDown);
    onLandingKeyDown = null;
  }
  if (introTimer) {
    clearTimeout(introTimer);
    introTimer = null;
  }
});

const skipIntro = () => {
  if (introDone.value) return;
  if (introTimer) {
    clearTimeout(introTimer);
    introTimer = null;
  }
  introSkipped.value = true;
  introDone.value = true;
};

const handleHeroIconClick = () => {
  if (!introDone.value) {
    skipIntro();
    return;
  }
  introSkipped.value = false;
  animKey.value++;
};

const REFERENCE_SOURCES = [
  { name: 'Nanoka', url: 'https://nanoka.cc/' },
  { name: 'WuWaCalc', url: 'https://wuwacalc.cn/' },
  { name: 'LabChronicle', url: 'https://labchronicle.com/' },
  { name: 'WuWaLab', url: 'https://wuwalab.com/' },
  { name: '椰果工坊', url: 'https://wuwa-afyg-share.200503.xyz/' },
];

const releaseHighlights = [
  {
    tab: 'env',
    tag: 'S3-1 矩陣與算力支援',
    desc: '收錄 4.0.12 心明魘滅五波參數與「算力支援 (+45%)」估算（尚未經實機完整驗證）',
    dotCls: 'bg-amber-400',
    tagCls: 'text-amber-300',
  },
  {
    tab: 'board',
    tag: '二項暴擊分位模型',
    desc: '提供 5% / 3% / 0.3% 暴擊分位切換（納入選隊排序）與 0%~100% 理論區間',
    dotCls: 'bg-cyan-400',
    tagCls: 'text-cyan-300',
  },
  {
    tab: 'board',
    tag: '多隊推演與雙目標',
    desc: '解除 10 隊上限，同步產出「中位優先 / 高分優先」兩組參考方案切換',
    dotCls: 'bg-purple-400',
    tagCls: 'text-purple-300',
  },
  {
    tab: 'board',
    tag: '排軸整理與新角資料',
    desc: '新增「僅真實鍵位軸」篩選、補齊 4.X 新角機制並改善多隊運算效率',
    dotCls: 'bg-emerald-400',
    tagCls: 'text-emerald-300',
  },
];

const quickEntries = [
  { tab: 'roster', icon: 'roster', label: '共鳴者名冊', cls: 'hover:border-amber-400/60', iconCls: 'text-amber-300 border-amber-500/30' },
  { tab: 'rotations', icon: 'rotations', label: '排軸與手法', cls: 'hover:border-cyan-400/60', iconCls: 'text-cyan-300 border-cyan-500/30' },
  { tab: 'env', icon: 'env', label: '環境設定', cls: 'hover:border-sky-400/60', iconCls: 'text-sky-300 border-sky-500/30' },
  { tab: 'board', icon: 'board', label: '矩陣編隊推演', cls: 'hover:border-purple-400/60', iconCls: 'text-purple-300 border-purple-500/30' },
];
</script>

<template>
  <div
    @click="skipIntro"
    :class="{ 'is-intro-skipped': introSkipped }"
    class="min-h-[100dvh] flex flex-col justify-between bg-main text-content relative overflow-hidden pt-safe pb-safe"
  >
    <!-- Static Tactical Coordinate Grid Backdrop -->
    <div class="pointer-events-none fixed inset-0 tactical-grid-bg opacity-65" aria-hidden="true"></div>

    <!-- Top Minimal Bar -->
    <header class="relative z-10 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-3.5 pb-2 flex items-center justify-between gap-2 landing-stagger-3">
      <div class="flex items-center gap-2 min-w-0">
        <img :src="appIconUrl" alt="App Icon" width="28" height="28" class="w-7 h-7 rounded-xl border border-glass bg-panel p-0.5 shrink-0">
        <span class="text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-purple-950/60 text-purple-300 border border-purple-500/35 shrink-0 tabular-nums">
          v4.9.5
        </span>
        <span class="hidden sm:inline-flex text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-cyan-950/65 text-cyan-300 border border-cyan-500/35 shrink-0 tabular-nums">
          S3-1
        </span>
        <span class="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-mono text-gray-300 truncate tabular-nums">
          <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" aria-hidden="true"></span>
          {{ t('基準客戶端') }} v{{ clientVersion }}
        </span>
      </div>

      <div class="flex items-center gap-1.5 sm:gap-2 shrink-0" @click.stop>
        <button type="button"
                @click="emit('toggle-theme')"
                class="surface-card-interactive text-content h-8 px-2.5 sm:px-3 rounded-full font-bold text-xs active:scale-95 flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80">
          <svg v-if="currentTheme === 'paper'" class="w-3.5 h-3.5 shrink-0 text-amber-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
          </svg>
          <svg v-else class="w-3.5 h-3.5 shrink-0 text-amber-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
          </svg>
          <span>{{ currentTheme === 'paper' ? t('深色護眼') : t('淺色護眼') }}</span>
        </button>

        <button type="button"
                @click="emit('cycle-lang')"
                class="surface-card-interactive text-content h-8 px-2.5 sm:px-3 rounded-full font-bold text-xs active:scale-95 min-w-[56px] flex items-center justify-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80">
          <svg class="w-3.5 h-3.5 shrink-0 text-cyan-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18" />
          </svg>
          <span>{{ langs.find(l => l.code === currentLang)?.label || '繁' }}</span>
        </button>

        <button type="button"
                @click="emit('open-data-manager')"
                class="hidden md:inline-flex items-center gap-1.5 h-8 bg-emerald-950/55 border border-emerald-500/40 hover:bg-emerald-900/60 hover:border-emerald-400/60 text-emerald-300 px-3 rounded-full font-bold text-xs transition-[transform,background-color,border-color,color] active:scale-95 shadow-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80">
          <svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <ellipse cx="12" cy="5" rx="8" ry="3" />
            <path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" />
          </svg>
          <span>{{ t('數據總管與備份') }}</span>
        </button>
      </div>
    </header>

    <!-- Centered Hero, v4.9.5 Release Guide & Quick Entry -->
    <main class="relative z-10 flex-1 flex flex-col items-center justify-center px-4 sm:px-6 py-3 sm:py-4 max-w-2xl mx-auto w-full text-center">
      <button
        type="button"
        @click.stop="handleHeroIconClick"
        aria-label="Replay entry animation"
        class="relative w-20 h-20 sm:w-[88px] sm:h-[88px] rounded-[22px] surface-panel p-2 mb-3.5 flex items-center justify-center cursor-pointer transition-transform duration-500 active:scale-95 hover:border-glass-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80"
        :class="introDone ? 'scale-100' : 'scale-105'"
      >
        <span class="pointer-events-none absolute -inset-2 rounded-[28px] border border-gold/20" aria-hidden="true"></span>
        <span class="pointer-events-none absolute inset-1 rounded-[16px] bg-[radial-gradient(circle_at_center,rgba(245,185,56,0.12),transparent_72%)]" aria-hidden="true"></span>
        <AnimatedMatrixIcon :key="animKey" :instant="introSkipped" class="relative w-full h-full" />
      </button>

      <div class="landing-stagger-1 w-full">
        <h1 class="text-2xl sm:text-4xl font-black tracking-[-0.02em] text-content text-balance leading-[1.15] m-0">
          {{ t('鳴潮矩陣編隊工具') }}
        </h1>
        <p class="text-xs sm:text-sm md:text-[15px] text-gray-300 mt-2 max-w-xl leading-relaxed mx-auto text-balance">
          {{ t('終焉矩陣 S3-1 排軸分析、Buff 時間軸、暴擊分位估算與多隊推演參考工具') }}
        </p>

        <div class="mt-2.5 inline-flex items-center justify-center gap-2 px-3.5 py-1.5 rounded-2xl sm:rounded-full surface-inset text-[11px] sm:text-xs text-gray-300 font-medium tabular-nums max-w-full leading-snug">
          <span class="w-1.5 h-1.5 rounded-full bg-cyan-400 shrink-0" aria-hidden="true"></span>
          <span>{{ t('S3-1 心明魘滅 · 384 條參考排軸（310+ 鍵位軸）· 多隊雙目標估算') }}</span>
        </div>
      </div>

      <!-- Primary CTA Row -->
      <div class="w-full flex flex-col items-center landing-stagger-2" @click.stop>
        <div class="mt-4 flex flex-col sm:flex-row items-center justify-center gap-2.5 sm:gap-3 w-full max-w-md">
          <button type="button"
                  @click="emit('enter', 'roster')"
                  class="w-full sm:flex-1 py-3 px-6 rounded-2xl bg-gradient-to-r from-purple-600 via-indigo-600 to-cyan-600 hover:from-purple-500 hover:via-indigo-500 hover:to-cyan-500 text-white font-black text-sm sm:text-[15px] cta-sheen active:scale-[0.98] hover:-translate-y-0.5 transition-[transform,filter] flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80">
            <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M5 12h14m-6-6 6 6-6 6" />
            </svg>
            <span>{{ t('進入編隊工具') }}</span>
          </button>
          <button type="button"
                  @click="emit('enter', 'board')"
                  class="w-full sm:w-auto py-3 px-5 rounded-2xl surface-card-interactive text-content font-bold text-sm active:scale-[0.98] flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80">
            <svg class="w-4 h-4 shrink-0 text-purple-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polygon points="12 2 19 6.5 19 17.5 12 22 5 17.5 5 6.5 12 2" />
              <path d="M12 22V12m7-5.5L12 12 5 6.5" />
            </svg>
            <span>{{ t('直達沙盤推演') }}</span>
          </button>
        </div>

        <!-- v4.9.5 Compact Release Guide Panel -->
        <section class="mt-5 w-full max-w-2xl text-left surface-panel rounded-2xl overflow-hidden" :aria-label="t('v4.9.5 更新導覽')">
          <div class="px-4 py-2 border-b border-glass flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <svg class="w-4 h-4 shrink-0 text-amber-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
              </svg>
              <h2 class="text-xs sm:text-[13px] font-black text-content m-0 truncate">
                {{ t('v4.9.5 更新導覽') }}
              </h2>
              <span class="hidden sm:inline-flex text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-cyan-950/70 text-cyan-300 border border-cyan-500/35 shrink-0 tabular-nums">
                S3-1 · {{ clientVersion }}
              </span>
            </div>
            <button type="button"
                    @click="emit('open-changelog')"
                    class="text-[11px] font-bold text-amber-300 hover:underline underline-offset-4 cursor-pointer bg-transparent border-0 px-1.5 py-0.5 rounded whitespace-nowrap shrink-0 flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80">
              <span>{{ t('完整說明與日誌') }}</span>
              <svg class="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M5 12h14m-6-6 6 6-6 6" />
              </svg>
            </button>
          </div>

          <div class="divide-y divide-glass/60">
            <button v-for="item in releaseHighlights"
                    :key="item.tag"
                    type="button"
                    @click="emit('enter', item.tab)"
                    class="w-full px-4 py-2 flex items-start sm:items-center justify-between gap-3 text-left bg-transparent border-0 hover:bg-elevated/60 transition-colors cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400/80">
              <div class="flex items-start sm:items-center gap-2.5 min-w-0 flex-1 flex-col sm:flex-row sm:gap-3">
                <span class="inline-flex items-center gap-2 text-xs font-bold shrink-0 sm:w-[148px]" :class="item.tagCls">
                  <span class="w-1.5 h-1.5 rounded-full shrink-0" :class="item.dotCls" aria-hidden="true"></span>
                  <span>{{ t(item.tag) }}</span>
                </span>
                <span class="text-xs text-gray-300 leading-snug sm:truncate">
                  {{ t(item.desc) }}
                </span>
              </div>
              <svg class="w-3.5 h-3.5 shrink-0 text-gray-400 group-hover:text-content group-hover:translate-x-0.5 transition-[transform,color] mt-0.5 sm:mt-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
          </div>
        </section>

        <p class="mt-2.5 text-[11px] text-gray-400 text-balance leading-relaxed">
          {{ t('※ 本工具提供理論數值估算與配隊參考；S3 算力支援等新機制尚未經實機完整驗證，且因內嵌排軸數量有限，棄置結果會受預設排軸覆蓋傾向影響，實際表現仍以遊戲內為準。') }}
        </p>

        <!-- Quick Entry 4-Tile Strip -->
        <div class="mt-4 w-full max-w-2xl">
          <div class="text-[11px] font-bold text-gray-400 tracking-wider mb-2 text-left sm:text-center">
            {{ t('快速入口') }}
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <button v-for="item in quickEntries"
                    :key="item.tab"
                    type="button"
                    @click="emit('enter', item.tab)"
                    class="surface-card-interactive rounded-xl px-3 py-2.5 flex items-center sm:flex-col justify-start sm:justify-center gap-2.5 sm:gap-1.5 active:scale-95 hover:-translate-y-0.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80"
                    :class="item.cls">
              <span class="w-8 h-8 rounded-lg surface-inset flex items-center justify-center shrink-0" :class="item.iconCls" aria-hidden="true">
                <svg v-if="item.icon === 'roster'" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
                <svg v-else-if="item.icon === 'rotations'" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M4 6h16M4 12h10m-10 6h14" />
                  <circle cx="19" cy="12" r="2" />
                </svg>
                <svg v-else-if="item.icon === 'env'" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" />
                  <line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" />
                  <line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" />
                  <line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" />
                </svg>
                <svg v-else class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <polygon points="12 2 19 6.5 19 17.5 12 22 5 17.5 5 6.5 12 2" />
                  <path d="M12 22V12m7-5.5L12 12 5 6.5" />
                </svg>
              </span>
              <span class="text-xs font-bold text-content truncate max-w-full">{{ t(item.label) }}</span>
            </button>
          </div>
        </div>

        <!-- Mobile PWA Install Pill -->
        <div v-if="!isStandalonePwa" class="md:hidden mt-4 w-full max-w-2xl">
          <button type="button"
                  @click="emit('install-pwa')"
                  class="w-full py-2.5 px-4 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-emerald-300 font-bold text-xs flex items-center justify-center gap-2 active:scale-[0.98] transition-[transform,background-color] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80">
            <svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
            </svg>
            <span>{{ t('安裝至主畫面 (App 模式)') }}</span>
          </button>
        </div>

        <!-- Skip Next Time Toggle -->
        <label class="mt-4 inline-flex items-center gap-2 text-xs text-gray-300 cursor-pointer select-none hover:text-content transition-colors rounded px-1 py-0.5 focus-within:ring-2 focus-within:ring-amber-400/80">
          <input type="checkbox"
                 :checked="skipLandingNext"
                 @change="emit('update:skipLandingNext', $event.target.checked)"
                 class="w-4 h-4 accent-purple-500 rounded cursor-pointer">
          <span>{{ t('下次直接進入工具') }}</span>
        </label>
      </div>
    </main>

    <!-- Minimalist Credits & Reference Sources Footer -->
    <footer class="relative z-10 px-4 sm:px-6 pb-3.5 pt-3 border-t border-glass/60 max-w-4xl mx-auto w-full text-center space-y-1.5 landing-stagger-3" @click.stop>
      <div class="text-[11px] text-gray-300 text-balance leading-relaxed">
        <span class="font-bold text-content/90">{{ t('致謝') }}：</span>{{ t('架構：AI架構 · 數據：QuichilOvO、南邊、椰果工坊團隊 · 整理：Kolton') }}
      </div>
      <div class="flex flex-wrap items-center justify-center gap-1.5 text-[11px] text-gray-400">
        <span class="font-bold text-gray-300">{{ t('參考資料來源') }}：</span>
        <a v-for="src in REFERENCE_SOURCES"
           :key="src.url"
           :href="src.url"
           target="_blank"
           rel="noopener noreferrer"
           translate="no"
           class="px-2.5 py-0.5 rounded-full bg-panel border border-glass hover:border-cyan-400/50 text-cyan-300 font-bold no-underline transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80">
          {{ src.name }} ↗
        </a>
        <a href="https://github.com/IndyChen/DPM-Team-Builder/issues"
           target="_blank"
           rel="noopener noreferrer"
           class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-panel border border-glass hover:border-emerald-400/50 text-emerald-300 font-bold no-underline transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80">
          <svg class="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span>{{ t('報錯與意見回饋') }}</span>
        </a>
        <button type="button"
                @click="emit('open-privacy')"
                class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-panel border border-glass hover:border-amber-400/50 text-amber-300 font-bold cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80">
          <svg class="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
          </svg>
          <span>{{ t('隱私與統計設定') }}</span>
        </button>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.landing-stagger-1 {
  animation: landingFadeUp 0.34s cubic-bezier(0.16, 1, 0.3, 1) 0.1s both;
}

.landing-stagger-2 {
  animation: landingFadeUp 0.36s cubic-bezier(0.16, 1, 0.3, 1) 0.18s both;
}

.landing-stagger-3 {
  animation: landingFadeUp 0.32s cubic-bezier(0.16, 1, 0.3, 1) 0.26s both;
}

.is-intro-skipped .landing-stagger-1,
.is-intro-skipped .landing-stagger-2,
.is-intro-skipped .landing-stagger-3 {
  animation: none;
  opacity: 1;
  transform: none;
}

@keyframes landingFadeUp {
  0% {
    opacity: 0;
    transform: translateY(8px);
  }
  100% {
    opacity: 1;
    transform: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .landing-stagger-1,
  .landing-stagger-2,
  .landing-stagger-3 {
    animation: none !important;
  }
}
</style>
