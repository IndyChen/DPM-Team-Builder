<!-- src/components/EnvConfig.vue -->
<script setup>
import { ref, computed, reactive, watch, onMounted, onUnmounted, inject } from 'vue';
import { getMatrixBuffsByVersion } from '../data/matrixBuffs.js';

const emit = defineEmits(['update-env']);
const t = inject('t') || ((str) => str);
const tDynamic = inject('tDynamic') || t;

const MATRIX_BOSS_PRESETS = {
  '4.0': {
    names: ['無常凶鷺', '海維夏', '飛廉之猩', '天演溯心', '矩陣奇藏'],
    resTags: ['湮滅', '衍射', '氣動', '導電', ''],
    resPenalties: [25, 25, 25, 25, 0],
    mechanics: [
      '孤影無存：恆諧·偏移受傷最終+30%(30s)；受治療後5s內受傷最終+10%',
      '基礎特性：震諧傷害最終+100%；震諧·偏移下被諧度破壞受傷最終+15%(15s)',
      '破枷之怒：受傷-20%（諧度破壞每次受傷+12.5%，上限4層）',
      '基礎特性：響應同奏疊【悖謬】(上限2層，每層+15%易傷，2層全抗歸0)',
      '矩陣奇藏：全屬性抗性相同 · 1.1倍積分 · S3限定擊敗+1000分'
    ]
  }
};

const MATRIX_HP_PRESETS = {
  '4.0': { r1: 729.63, r2: 1145.00, r3: 2326.68, r1_5: 802.59, r2_5: 1530.76, r1Exact: 729.6274, r2Exact: 1144.9980, r3Exact: 2326.6827, r1_5Exact: 802.5902, r2_5Exact: 1530.7638 }
};

const DEFAULT_CONFIG = {
  scoreRatio: 10.43,
  roundRatios: [8.34, 9.60, 10.43], // R1, R2, R3+ 每萬點傷害基準得分
  battleTime: 120,
  entryTime: 1.0,
  transTime: 1.5,
  hpGrowth: 5,
  r1_hp: MATRIX_HP_PRESETS['4.0'].r1,
  r2_hp: MATRIX_HP_PRESETS['4.0'].r2,
  r3_hp: MATRIX_HP_PRESETS['4.0'].r3,
  bossMultipliers: [1.0, 1.0, 1.0, 1.0, 1.1],
  bossKillBonus: 1000,
  resTags: [...MATRIX_BOSS_PRESETS['4.0'].resTags],
  resPenalties: [...MATRIX_BOSS_PRESETS['4.0'].resPenalties],
  pen110: 1.0,
  pen120: 1.0,
  customHpMap: {
    'R1-5': MATRIX_HP_PRESETS['4.0'].r1_5,
    'R2-5': MATRIX_HP_PRESETS['4.0'].r2_5
  },
  matrixVersion: '4.0',
  matrixBuffId: 'auto',
  enableComputeSupport: true,
  applyLoadoutScaling: true,
  enemyLv: 100,
  enemyResPct: 10
};

const localEnv = reactive({
  scoreRatio: DEFAULT_CONFIG.scoreRatio,
  roundRatios: [...DEFAULT_CONFIG.roundRatios],
  battleTime: DEFAULT_CONFIG.battleTime,
  entryTime: DEFAULT_CONFIG.entryTime,
  transTime: DEFAULT_CONFIG.transTime,
  hpGrowth: DEFAULT_CONFIG.hpGrowth,
  r1_hp: DEFAULT_CONFIG.r1_hp,
  r2_hp: DEFAULT_CONFIG.r2_hp,
  r3_hp: DEFAULT_CONFIG.r3_hp,
  bossMultipliers: [...DEFAULT_CONFIG.bossMultipliers],
  bossKillBonus: DEFAULT_CONFIG.bossKillBonus,
  resTags: [...DEFAULT_CONFIG.resTags],
  resPenalties: [...DEFAULT_CONFIG.resPenalties],
  pen110: DEFAULT_CONFIG.pen110,
  pen120: DEFAULT_CONFIG.pen120,
  customHpMap: { ...DEFAULT_CONFIG.customHpMap },
  matrixVersion: DEFAULT_CONFIG.matrixVersion,
  matrixBuffId: DEFAULT_CONFIG.matrixBuffId,
  enableComputeSupport: DEFAULT_CONFIG.enableComputeSupport,
  applyLoadoutScaling: DEFAULT_CONFIG.applyLoadoutScaling,
  enemyLv: DEFAULT_CONFIG.enemyLv,
  enemyResPct: DEFAULT_CONFIG.enemyResPct
});

const attrOptions = ['衍射', '氣動', '冷凝', '導電', '熱熔', '湮滅'];
const activeVersionBuffs = computed(() => getMatrixBuffsByVersion('4.0'));

const selectedBuffDesc = computed(() => {
  if (localEnv.matrixBuffId === 'auto') {
    return t('系統會依各隊伍成員的招式庫、共鳴鏈與異常／諧度／護盾／同奏機制，於當期四項矩陣增益中自動選用模型估算較高的增益（結果僅供參考，實際表現視實戰環境而定）。');
  }
  if (localEnv.matrixBuffId === 'none') {
    return t('不計算終焉矩陣環境增益，僅以角色自身面板、武器、聲骸與排軸倍率計算基準傷害。');
  }
  const found = activeVersionBuffs.value.find(b => b.id === localEnv.matrixBuffId);
  return found ? `${t(found.name)}：${t(found.desc)}` : '';
});

// 特定關卡血量微調 (R1-1 ~ R10-5)
const showCustomHpBar = ref(false);
const showMobileBossWaves = ref(false);
const mobileActiveWave = ref(1);
const manualOverrideBoss = ref('R1-5');
const manualOverrideHp = ref('');

const bossOptions = computed(() => {
  const opts = [];
  for (let r = 1; r <= 10; r++) {
    for (let i = 1; i <= 5; i++) {
      opts.push({ value: `R${r}-${i}`, label: `R${r}-${i}${i === 5 ? ` (${t('奇藏')})` : ''}` });
    }
  }
  return opts;
});

const addManualOverride = () => {
  const val = parseFloat(manualOverrideHp.value);
  if (!isNaN(val) && val > 0) {
    localEnv.customHpMap[manualOverrideBoss.value] = val;
    manualOverrideHp.value = '';
  }
};

// 查血量：依當前環境設定即時計算 R1-1 ~ R8-5 首領血量（萬）
const activeBossNames = computed(() => MATRIX_BOSS_PRESETS['4.0'].names);

const activeBossMechanics = computed(() => MATRIX_BOSS_PRESETS['4.0'].mechanics);

const lookupBossKey = ref('R1-1');
const calcEnvBossHp = (key) => {
  if (localEnv.customHpMap && localEnv.customHpMap[key] > 0) {
    return { hp: Number(localEnv.customHpMap[key]), isOverride: true };
  }
  const m = String(key).match(/^R(\d+)-(\d+)$/);
  if (!m) return { hp: 0, isOverride: false };
  const r = Number(m[1]);
  const idx = Number(m[2]);
  const hpSet = MATRIX_HP_PRESETS['4.0'];
  const r1 = (Number(localEnv.r1_hp) && Math.abs(Number(localEnv.r1_hp) - hpSet.r1) > 0.02) ? Number(localEnv.r1_hp) : hpSet.r1Exact;
  const r2 = (Number(localEnv.r2_hp) && Math.abs(Number(localEnv.r2_hp) - hpSet.r2) > 0.02) ? Number(localEnv.r2_hp) : hpSet.r2Exact;
  const r3 = (Number(localEnv.r3_hp) && Math.abs(Number(localEnv.r3_hp) - hpSet.r3) > 0.02) ? Number(localEnv.r3_hp) : hpSet.r3Exact;
  const g = (Number(localEnv.hpGrowth) || 5) / 100;
  let base = r === 1 ? r1 : (r === 2 ? r2 : r3);
  if (r >= 4) {
    const stepsAfterR3 = (r - 4) * 5 + idx;
    base = r3 * (1 + stepsAfterR3 * g);
  }
  if (idx === 5 && r === 1 && !localEnv.customHpMap?.['R1-5']) base = hpSet.r1_5Exact;
  if (idx === 5 && r === 2 && !localEnv.customHpMap?.['R2-5']) base = hpSet.r2_5Exact;
  return { hp: Number(base.toFixed(2)), isOverride: false };
};
const lookedUpBossInfo = computed(() => calcEnvBossHp(lookupBossKey.value));

// 矩陣增益開關（預設自動套用 Buff）
const matrixBuffEnabled = computed({
  get: () => localEnv.matrixBuffId !== 'none',
  set: (val) => {
    localEnv.matrixBuffId = val ? 'auto' : 'none';
  }
});

const removeOverride = (key) => {
  delete localEnv.customHpMap[key];
};

let lastSavedEnvJson = '';
let saveTimeout = null;
let envDirty = false;
let isSelfEnvDispatch = false;

const notifyEnvUpdated = () => {
  if (typeof window === 'undefined') return;
  isSelfEnvDispatch = true;
  try {
    window.dispatchEvent(new CustomEvent('ww-env-updated'));
  } finally {
    isSelfEnvDispatch = false;
  }
};

const resetToDefaultConfig = () => {
  Object.assign(localEnv, {
    scoreRatio: DEFAULT_CONFIG.scoreRatio,
    roundRatios: [...DEFAULT_CONFIG.roundRatios],
    battleTime: DEFAULT_CONFIG.battleTime,
    entryTime: DEFAULT_CONFIG.entryTime,
    transTime: DEFAULT_CONFIG.transTime,
    hpGrowth: DEFAULT_CONFIG.hpGrowth,
    r1_hp: DEFAULT_CONFIG.r1_hp,
    r2_hp: DEFAULT_CONFIG.r2_hp,
    r3_hp: DEFAULT_CONFIG.r3_hp,
    bossMultipliers: [...DEFAULT_CONFIG.bossMultipliers],
    bossKillBonus: DEFAULT_CONFIG.bossKillBonus,
    resTags: [...DEFAULT_CONFIG.resTags],
    resPenalties: [...DEFAULT_CONFIG.resPenalties],
    pen110: DEFAULT_CONFIG.pen110,
    pen120: DEFAULT_CONFIG.pen120,
    customHpMap: { ...DEFAULT_CONFIG.customHpMap },
    matrixVersion: DEFAULT_CONFIG.matrixVersion,
    matrixBuffId: DEFAULT_CONFIG.matrixBuffId,
    enableComputeSupport: DEFAULT_CONFIG.enableComputeSupport,
    applyLoadoutScaling: DEFAULT_CONFIG.applyLoadoutScaling,
    enemyLv: DEFAULT_CONFIG.enemyLv,
    enemyResPct: DEFAULT_CONFIG.enemyResPct
  });
  if (saveTimeout) {
    clearTimeout(saveTimeout);
    saveTimeout = null;
  }
  envDirty = false;
  delete localEnv.matrixContext;
  const jsonStr = JSON.stringify(localEnv);
  lastSavedEnvJson = jsonStr;
  try { localStorage.setItem('ww_env_global', jsonStr); } catch (e) {}
  notifyEnvUpdated();
};

const flushEnvSave = () => {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
    saveTimeout = null;
  }
  if (!envDirty) return;
  envDirty = false;
  delete localEnv.matrixContext;
  const serialized = JSON.stringify(localEnv);
  if (serialized !== lastSavedEnvJson) {
    lastSavedEnvJson = serialized;
    try {
      localStorage.setItem('ww_env_global', serialized);
      notifyEnvUpdated();
    } catch (e) {}
  }
};

const handleExternalEnvSync = () => {
  if (isSelfEnvDispatch) return;
  try {
    const savedEnv = localStorage.getItem('ww_env_global');
    if (savedEnv) {
      const parsed = JSON.parse(savedEnv);
      delete localEnv.matrixContext;
      localEnv.customHpMap = { ...(parsed.customHpMap || {}) };
      if (parsed.matrixVersion && parsed.matrixVersion !== '4.0') {
        localEnv.matrixVersion = '4.0';
        localEnv.r1_hp = MATRIX_HP_PRESETS['4.0'].r1;
        localEnv.r2_hp = MATRIX_HP_PRESETS['4.0'].r2;
        localEnv.r3_hp = MATRIX_HP_PRESETS['4.0'].r3;
        localEnv.customHpMap = { 'R1-5': MATRIX_HP_PRESETS['4.0'].r1_5, 'R2-5': MATRIX_HP_PRESETS['4.0'].r2_5 };
        localEnv.resTags = [...MATRIX_BOSS_PRESETS['4.0'].resTags];
        localEnv.resPenalties = [...MATRIX_BOSS_PRESETS['4.0'].resPenalties];
        localEnv.matrixBuffId = 'auto';
      } else {
        localEnv.matrixVersion = '4.0';
        if (parsed.matrixBuffId) localEnv.matrixBuffId = parsed.matrixBuffId;
      }
      if (parsed.enableComputeSupport !== undefined) localEnv.enableComputeSupport = parsed.enableComputeSupport;
      if (parsed.applyLoadoutScaling !== undefined) localEnv.applyLoadoutScaling = parsed.applyLoadoutScaling;
      lastSavedEnvJson = JSON.stringify(localEnv);
      envDirty = false;
    }
  } catch (e) {}
};

onMounted(() => {
  window.addEventListener('ww-env-updated', handleExternalEnvSync);
  window.addEventListener('beforeunload', flushEnvSave);
  const savedEnv = localStorage.getItem('ww_env_global');
  if (savedEnv) {
    try {
      const parsed = JSON.parse(savedEnv);
      if (parsed && typeof parsed === 'object') {
        delete parsed.matrixContext;
        delete parsed.hpGrowthMode;
      }
      Object.assign(localEnv, parsed);
      delete localEnv.matrixContext;
      delete localEnv.hpGrowthMode;
      if (!localEnv.resTags || localEnv.resTags.length !== 5) localEnv.resTags = [...DEFAULT_CONFIG.resTags];
      if (!localEnv.resPenalties || localEnv.resPenalties.length !== 5) localEnv.resPenalties = [...DEFAULT_CONFIG.resPenalties];
      if (!localEnv.bossMultipliers || localEnv.bossMultipliers.length !== 5) localEnv.bossMultipliers = [...DEFAULT_CONFIG.bossMultipliers];
      if (!Array.isArray(localEnv.roundRatios) || localEnv.roundRatios.length < 3) {
        localEnv.roundRatios = [...DEFAULT_CONFIG.roundRatios];
        localEnv.scoreRatio = DEFAULT_CONFIG.scoreRatio;
      }
      if (localEnv.bossKillBonus === undefined) localEnv.bossKillBonus = DEFAULT_CONFIG.bossKillBonus;
      if (!localEnv.customHpMap) localEnv.customHpMap = { ...DEFAULT_CONFIG.customHpMap };
      if (!localEnv.matrixVersion || localEnv.matrixVersion !== '4.0') {
        localEnv.matrixVersion = '4.0';
        localEnv.r1_hp = MATRIX_HP_PRESETS['4.0'].r1;
        localEnv.r2_hp = MATRIX_HP_PRESETS['4.0'].r2;
        localEnv.r3_hp = MATRIX_HP_PRESETS['4.0'].r3;
        localEnv.customHpMap = { 'R1-5': MATRIX_HP_PRESETS['4.0'].r1_5, 'R2-5': MATRIX_HP_PRESETS['4.0'].r2_5 };
        localEnv.resTags = [...MATRIX_BOSS_PRESETS['4.0'].resTags];
        localEnv.resPenalties = [...MATRIX_BOSS_PRESETS['4.0'].resPenalties];
        localEnv.matrixBuffId = 'auto';
      }
      const validIds = getMatrixBuffsByVersion('4.0').map(b => b.id);
      if (!localEnv.matrixBuffId || (localEnv.matrixBuffId !== 'auto' && localEnv.matrixBuffId !== 'none' && !validIds.includes(localEnv.matrixBuffId))) {
        localEnv.matrixBuffId = DEFAULT_CONFIG.matrixBuffId;
      }
      if (localEnv.enableComputeSupport === undefined) localEnv.enableComputeSupport = true;
      if (localEnv.applyLoadoutScaling === undefined) localEnv.applyLoadoutScaling = true;
    } catch (e) {}
  }
  const initialJson = JSON.stringify(localEnv);
  lastSavedEnvJson = initialJson;
  if (initialJson !== savedEnv) {
    try {
      localStorage.setItem('ww_env_global', initialJson);
      notifyEnvUpdated();
    } catch (e) {}
  }
  emit('update-env', localEnv);
});

watch(
  [() => localEnv.matrixBuffId, () => localEnv.enableComputeSupport, () => localEnv.applyLoadoutScaling],
  () => {
    envDirty = true;
    flushEnvSave();
  }
);

onUnmounted(() => {
  flushEnvSave();
  window.removeEventListener('beforeunload', flushEnvSave);
  window.removeEventListener('ww-env-updated', handleExternalEnvSync);
});

watch(localEnv, (newVal) => {
  if (Array.isArray(newVal.roundRatios) && newVal.roundRatios[2] !== undefined) {
    newVal.scoreRatio = newVal.roundRatios[2];
  }
  const serialized = JSON.stringify(newVal);
  if (serialized === lastSavedEnvJson) return;
  emit('update-env', newVal);
  envDirty = true;
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(flushEnvSave, 300);
}, { deep: true });
</script>

<template>
  <div class="bg-transparent md:surface-panel p-0 md:p-5 rounded-none md:rounded-2xl space-y-3.5 md:space-y-4">

    <!-- 手機版：分組式原生設定卡 (期數切換 / 裝備連動開關 / 重置預設) -->
    <div class="md:hidden surface-card rounded-2xl divide-y divide-glass/70 overflow-hidden">
      <div class="px-3.5 py-2.5 flex items-center justify-between gap-3">
        <span class="text-xs font-bold text-content flex items-center gap-2">
          <span>🌌</span><span>{{ t('矩陣期數') }}</span>
        </span>
        <span class="px-2.5 py-1 rounded-lg text-xs font-black bg-cyan-950/60 text-cyan-300 border border-cyan-500/40">
          S3-1 · 4.0 ({{ t('心明魘滅') }})
        </span>
      </div>

      <button type="button"
              role="switch"
              :aria-checked="localEnv.applyLoadoutScaling"
              @click="localEnv.applyLoadoutScaling = !localEnv.applyLoadoutScaling"
              class="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left active:bg-glass/40 transition-colors">
        <span class="text-xs font-bold text-emerald-300">{{ t('套用角色裝備/共鳴鏈槽位') }}</span>
        <span class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0"
              :class="localEnv.applyLoadoutScaling ? 'bg-emerald-500' : 'bg-gray-700'">
          <span class="inline-block h-4 w-4 transform rounded-full bg-white transition-transform"
                :class="localEnv.applyLoadoutScaling ? 'translate-x-6' : 'translate-x-1'"></span>
        </span>
      </button>

      <button type="button" @click="resetToDefaultConfig"
              class="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs font-bold text-gray-300 active:bg-glass/40 transition-colors">
        <span>🔄 {{ t('重置預設') }}</span>
        <span class="text-gray-500">›</span>
      </button>
    </div>

    <!-- 桌機版頂部：標題、期數切換、裝備連動與一鍵重置 -->
    <div class="hidden md:flex flex-wrap justify-between items-center gap-2.5 border-b border-glass pb-3">
      <div class="flex items-center gap-2 flex-wrap">
        <h2 class="text-base sm:text-lg font-bold text-blue-400 m-0 border-none p-0 flex items-center gap-2">
          <span>🌌</span> {{ t('終焉矩陣環境與參數設定') }}
        </h2>
        <span class="bg-gray-950 text-cyan-300 text-xs font-bold border border-cyan-500/40 rounded-lg px-2.5 py-1.5">
          S3-1 · 4.0 ({{ t('心明魘滅') }})
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <label class="flex items-center gap-1.5 text-xs font-bold text-emerald-300 cursor-pointer bg-emerald-950/40 border border-emerald-500/30 px-2.5 py-1.5 rounded-lg">
          <input type="checkbox" v-model="localEnv.applyLoadoutScaling" class="accent-emerald-400">
          <span>{{ t('套用角色裝備/共鳴鏈槽位') }}</span>
        </label>
        <button type="button" @click="resetToDefaultConfig"
                class="bg-gray-800 hover:bg-gray-700 text-gray-300 border border-gray-700 text-xs font-bold px-3 py-1.5 rounded-lg transition-colors active:scale-95">
          🔄 {{ t('重置預設') }}
        </button>
      </div>
    </div>

    <!-- 第一區：終焉矩陣 4-Buff 開關與單排直選（預設自動套用最優 Buff） -->
    <div class="surface-card rounded-2xl md:rounded-xl border-cyan-500/30 p-3.5 space-y-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <button type="button"
                  role="switch"
                  :aria-checked="matrixBuffEnabled"
                  @click="matrixBuffEnabled = !matrixBuffEnabled"
                  class="inline-flex items-center gap-2 px-3 py-1.5 md:py-1 rounded-full border text-xs font-black transition-colors"
                  :class="matrixBuffEnabled ? 'bg-amber-500/20 border-amber-400 text-amber-200' : 'bg-gray-950 border-gray-700 text-gray-400'">
            <span class="inline-block w-7 h-4 rounded-full relative transition-colors"
                  :class="matrixBuffEnabled ? 'bg-amber-500' : 'bg-gray-700'">
              <span class="absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white transition-transform"
                    :class="matrixBuffEnabled ? 'translate-x-3' : 'translate-x-0'"></span>
            </span>
            <span>{{ matrixBuffEnabled ? `🏆 ${t('矩陣增益：開啟（預設自動套用）')}` : `⬜ ${t('矩陣增益：關閉（純面板基準傷害）')}` }}</span>
          </button>
        </div>
        <span class="text-[11px] text-gray-400" v-if="matrixBuffEnabled">{{ t('可點選下方指定增益或維持「自動最優」') }}</span>
      </div>

      <div v-if="matrixBuffEnabled" class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        <button type="button" @click="localEnv.matrixBuffId = 'auto'"
                class="col-span-2 md:col-span-1 px-3 py-2.5 md:py-2 rounded-xl md:rounded-lg border text-left transition-[transform,background-color,border-color,color] min-h-[54px] md:min-h-0 active:scale-[0.98] cursor-pointer"
                :class="localEnv.matrixBuffId === 'auto' ? 'bg-amber-950/45 border-amber-400/80 text-amber-200 font-black shadow-sm' : 'surface-inset text-gray-400 hover:border-glass-strong'">
          <div class="text-xs font-black">🏆 {{ t('自動最優增益') }}</div>
          <div class="text-[10px] opacity-80 truncate">{{ t('依隊伍招式自動配適') }}</div>
        </button>

        <button v-for="b in activeVersionBuffs" :key="b.id" type="button" @click="localEnv.matrixBuffId = b.id"
                class="px-3 py-2.5 md:py-2 rounded-xl md:rounded-lg border text-left transition-[transform,background-color,border-color,color] min-h-[58px] md:min-h-0 active:scale-[0.98] cursor-pointer"
                :class="localEnv.matrixBuffId === b.id ? 'bg-cyan-950/45 border-cyan-400/80 text-cyan-100 font-black shadow-sm' : 'surface-inset text-gray-300 hover:border-glass-strong'">
          <div class="text-xs font-black truncate">{{ t(b.category) }} · {{ t(b.name) }}</div>
          <div class="text-[10px] text-gray-400 truncate">{{ (b.tags || []).map(tg => t(tg)).join(' / ') }}</div>
        </button>
      </div>

      <div class="text-[11px] text-gray-300 surface-inset rounded-xl md:rounded-lg px-3 py-2 md:py-1.5 flex items-center justify-between gap-2 leading-relaxed">
        <span>💡 {{ selectedBuffDesc }}</span>
      </div>

      <div class="flex flex-col gap-1.5 rounded-xl md:rounded-lg border border-amber-500/35 bg-amber-950/20 px-3 py-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <button type="button"
                    role="switch"
                    :aria-checked="localEnv.enableComputeSupport"
                    @click="localEnv.enableComputeSupport = !localEnv.enableComputeSupport"
                    class="inline-flex items-center gap-2 px-2.5 py-1 rounded-full border text-xs font-black transition-colors cursor-pointer"
                    :class="localEnv.enableComputeSupport ? 'bg-amber-500/20 border-amber-400 text-amber-200' : 'bg-gray-950 border-gray-700 text-gray-400'">
              <span class="inline-block w-7 h-4 rounded-full relative transition-colors"
                    :class="localEnv.enableComputeSupport ? 'bg-amber-500' : 'bg-gray-700'">
                <span class="absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white transition-transform"
                      :class="localEnv.enableComputeSupport ? 'translate-x-3' : 'translate-x-0'"></span>
              </span>
              <span>⚡ {{ t('S3 特殊迴路：算力支援（自動棄置估算）') }}</span>
            </button>
          </div>
          <span class="text-[11px] text-amber-200/85">{{ t('每期最多2次：棄置3名未出戰滿疲勞限定五星，換取敵人受傷最終+45%') }}</span>
        </div>
        <div class="text-[11px] text-amber-200/75 leading-relaxed">
          {{ t('※ 由於內嵌排軸數量有限，預設推演會傾向優先棄置缺少內嵌軸或預設軸分較低的限定五星（僅反映預設排軸覆蓋傾向，不代表角色強度）；且本機制尚未經實機完整驗證，結果僅供參考。') }}
        </div>
      </div>
    </div>

    <!-- 第二區：戰鬥時序、各輪血量與計分倍率 -->
    <div class="surface-card rounded-2xl md:rounded-xl p-3.5 space-y-3">
      <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 text-xs">
        <div>
          <label for="env-battle-time" class="block text-[10px] text-gray-400 mb-1">⏱️ {{ t('戰鬥時長(s)') }}</label>
          <input id="env-battle-time" name="battle-time" autocomplete="off" v-model.number="localEnv.battleTime" type="number" inputmode="decimal" class="w-full bg-gray-950 text-white font-mono font-bold border border-gray-700 rounded-xl md:rounded px-2.5 md:px-2 py-2.5 md:py-1.5">
        </div>
        <div>
          <label for="env-entry-time" class="block text-[10px] text-gray-400 mb-1">⏳ {{ t('進場耗時(s)') }}</label>
          <input id="env-entry-time" name="entry-time" autocomplete="off" v-model.number="localEnv.entryTime" type="number" inputmode="decimal" step="0.1" class="w-full bg-gray-950 text-emerald-400 font-mono font-bold border border-gray-700 rounded-xl md:rounded px-2.5 md:px-2 py-2.5 md:py-1.5">
        </div>
        <div>
          <label for="env-trans-time" class="block text-[10px] text-gray-400 mb-1">🔄 {{ t('轉場耗時(s)') }}</label>
          <input id="env-trans-time" name="trans-time" autocomplete="off" v-model.number="localEnv.transTime" type="number" inputmode="decimal" step="0.1" class="w-full bg-gray-950 text-amber-400 font-mono font-bold border border-gray-700 rounded-xl md:rounded px-2.5 md:px-2 py-2.5 md:py-1.5">
        </div>
        <div>
          <label for="env-r1-hp" class="block text-[10px] text-gray-400 mb-1">❤️ {{ t('R1 血量(萬)') }}</label>
          <input id="env-r1-hp" name="r1-hp" autocomplete="off" v-model.number="localEnv.r1_hp" type="number" inputmode="decimal" step="10" class="w-full bg-gray-950 text-white font-mono font-bold border border-gray-700 rounded-xl md:rounded px-2.5 md:px-2 py-2.5 md:py-1.5">
        </div>
        <div>
          <label for="env-r2-hp" class="block text-[10px] text-gray-400 mb-1">❤️ {{ t('R2 血量(萬)') }}</label>
          <input id="env-r2-hp" name="r2-hp" autocomplete="off" v-model.number="localEnv.r2_hp" type="number" inputmode="decimal" step="10" class="w-full bg-gray-950 text-white font-mono font-bold border border-gray-700 rounded-xl md:rounded px-2.5 md:px-2 py-2.5 md:py-1.5">
        </div>
        <div>
          <label for="env-r3-hp" class="block text-[10px] text-gray-400 mb-1">❤️ {{ t('R3 血量(萬)') }}</label>
          <input id="env-r3-hp" name="r3-hp" autocomplete="off" v-model.number="localEnv.r3_hp" type="number" inputmode="decimal" step="10" class="w-full bg-gray-950 text-white font-mono font-bold border border-gray-700 rounded-xl md:rounded px-2.5 md:px-2 py-2.5 md:py-1.5">
        </div>
        <div>
          <label for="env-hp-growth" class="block text-[10px] text-gray-400 mb-1">📈 {{ t('R4+ 成長%') }}</label>
          <input id="env-hp-growth" name="hp-growth" autocomplete="off" v-model.number="localEnv.hpGrowth" type="number" inputmode="decimal" class="w-full bg-gray-950 text-pink-400 font-mono font-bold border border-gray-700 rounded-xl md:rounded px-2.5 md:px-2 py-2.5 md:py-1.5">
        </div>
        <div>
          <label for="env-kill-bonus" class="block text-[10px] text-gray-400 mb-1">🏆 {{ t('奇藏擊敗加分') }}</label>
          <input id="env-kill-bonus" name="boss-kill-bonus" autocomplete="off" v-model.number="localEnv.bossKillBonus" type="number" inputmode="decimal" step="100" class="w-full bg-gray-950 text-amber-300 font-mono font-bold border border-gray-700 rounded-xl md:rounded px-2.5 md:px-2 py-2.5 md:py-1.5">
        </div>
      </div>

      <!-- 輪次積分倍率與特例血量微調列 -->
      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-2.5 border-t border-gray-800/80 text-xs">
        <div class="flex flex-col md:flex-row md:flex-wrap md:items-center gap-2.5 md:gap-2">
          <!-- 手機版 3 欄倍率輸入 -->
          <div class="md:hidden space-y-1">
            <span class="block text-[11px] text-gray-400 font-bold">📊 {{ t('每萬傷得分 (R1/R2/R3+)') }}</span>
            <div class="grid grid-cols-3 gap-2">
              <div>
                <label for="mob-r1-ratio" class="block text-[10px] text-gray-500 mb-0.5 font-mono">R1</label>
                <input id="mob-r1-ratio" name="mob-r1-ratio" autocomplete="off" v-model.number="localEnv.roundRatios[0]" type="number" inputmode="decimal" step="0.01" class="w-full bg-gray-950 text-emerald-300 font-mono font-bold border border-gray-700 rounded-xl px-2 py-2 text-center">
              </div>
              <div>
                <label for="mob-r2-ratio" class="block text-[10px] text-gray-500 mb-0.5 font-mono">R2</label>
                <input id="mob-r2-ratio" name="mob-r2-ratio" autocomplete="off" v-model.number="localEnv.roundRatios[1]" type="number" inputmode="decimal" step="0.01" class="w-full bg-gray-950 text-emerald-300 font-mono font-bold border border-gray-700 rounded-xl px-2 py-2 text-center">
              </div>
              <div>
                <label for="mob-r3-ratio" class="block text-[10px] text-gray-500 mb-0.5 font-mono">R3+</label>
                <input id="mob-r3-ratio" name="mob-r3-ratio" autocomplete="off" v-model.number="localEnv.roundRatios[2]" type="number" inputmode="decimal" step="0.01" class="w-full bg-gray-950 text-emerald-300 font-mono font-bold border border-gray-700 rounded-xl px-2 py-2 text-center">
              </div>
            </div>
          </div>
          <!-- 桌機版精簡倍率列 -->
          <div class="hidden md:flex flex-wrap items-center gap-1.5">
            <span class="text-[11px] text-gray-400 font-bold">📊 {{ t('每萬傷得分 (R1/R2/R3+)：') }}</span>
            <input v-model.number="localEnv.roundRatios[0]" name="r1-ratio" autocomplete="off" type="number" step="0.01" class="w-16 bg-gray-950 text-emerald-300 font-mono font-bold border border-gray-700 rounded px-1.5 py-1 text-center" :aria-label="t('R1 每萬傷得分')" :title="t('R1 每萬傷得分')">
            <span class="text-gray-600">/</span>
            <input v-model.number="localEnv.roundRatios[1]" name="r2-ratio" autocomplete="off" type="number" step="0.01" class="w-16 bg-gray-950 text-emerald-300 font-mono font-bold border border-gray-700 rounded px-1.5 py-1 text-center" :aria-label="t('R2 每萬傷得分')" :title="t('R2 每萬傷得分')">
            <span class="text-gray-600">/</span>
            <input v-model.number="localEnv.roundRatios[2]" name="r3-ratio" autocomplete="off" type="number" step="0.01" class="w-16 bg-gray-950 text-emerald-300 font-mono font-bold border border-gray-700 rounded px-1.5 py-1 text-center" :aria-label="t('R3+ 每萬傷得分')" :title="t('R3+ 每萬傷得分')">
          </div>

          <span class="text-gray-700 mx-1 hidden md:inline">|</span>

          <!-- 手機版奇藏基準 2 欄 -->
          <div class="md:hidden space-y-1">
            <span class="block text-[11px] text-amber-300 font-bold">🎯 {{ t('奇藏基準') }}</span>
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label for="mob-enemy-lv" class="block text-[10px] text-gray-500 mb-0.5 font-mono">Lv</label>
                <input id="mob-enemy-lv" name="mob-enemy-lv" autocomplete="off" v-model.number="localEnv.enemyLv" type="number" inputmode="decimal" step="10" class="w-full bg-gray-950 text-amber-300 font-mono font-bold border border-gray-700 rounded-xl px-2 py-2 text-center">
              </div>
              <div>
                <label for="mob-enemy-res" class="block text-[10px] text-gray-500 mb-0.5">{{ t('抗性%') }}</label>
                <input id="mob-enemy-res" name="mob-enemy-res" autocomplete="off" v-model.number="localEnv.enemyResPct" type="number" inputmode="decimal" step="5" class="w-full bg-gray-950 text-amber-300 font-mono font-bold border border-gray-700 rounded-xl px-2 py-2 text-center">
              </div>
            </div>
          </div>
          <!-- 桌機版奇藏基準列 -->
          <div class="hidden md:flex flex-wrap items-center gap-1.5">
            <span class="text-[11px] text-amber-300 font-bold">🎯 {{ t('奇藏基準：') }}</span>
            <span class="text-[11px] text-gray-400">Lv</span>
            <input v-model.number="localEnv.enemyLv" name="enemy-lv" autocomplete="off" type="number" step="10" class="w-14 bg-gray-950 text-amber-300 font-mono font-bold border border-gray-700 rounded px-1.5 py-1 text-center" :aria-label="t('奇藏基準敵人等級 (預設 Lv.100)')" :title="t('奇藏基準敵人等級 (預設 Lv.100)')">
            <span class="text-[11px] text-gray-400">{{ t('抗性%') }}</span>
            <input v-model.number="localEnv.enemyResPct" name="enemy-res" autocomplete="off" type="number" step="5" class="w-14 bg-gray-950 text-amber-300 font-mono font-bold border border-gray-700 rounded px-1.5 py-1 text-center" :aria-label="t('奇藏基礎抗性% (無特殊抗性預設 10%)')" :title="t('奇藏基礎抗性% (無特殊抗性預設 10%)')">
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <span v-for="(hpVal, bKey) in localEnv.customHpMap" :key="bKey"
                class="bg-purple-950/50 border border-purple-500/40 text-purple-200 text-[11px] px-2.5 md:px-2 py-1 md:py-0.5 rounded-lg md:rounded font-mono flex items-center gap-1">
            <span>{{ bKey }}:{{ hpVal }}w</span>
            <button type="button" @click="removeOverride(bKey)" :aria-label="t('移除')" class="hover:text-rose-400 text-gray-400">✕</button>
          </span>
          <button type="button" @click="showCustomHpBar = !showCustomHpBar"
                  class="text-[11px] bg-gray-800 hover:bg-gray-700 text-purple-300 border border-purple-500/30 px-3 md:px-2 py-1.5 md:py-0.5 rounded-xl md:rounded font-bold">
            {{ showCustomHpBar ? t('收合查血量與特例') : `🔍 ${t('查血量 / 特例覆寫')}` }}
          </button>
        </div>
      </div>

      <div v-if="showCustomHpBar" class="flex flex-col md:flex-row md:flex-wrap md:items-center justify-between gap-2.5 md:gap-2 pt-2.5 border-t border-gray-800/60 text-xs">
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-cyan-300 font-bold">🔍 {{ t('查血量：') }}</span>
          <select v-model="lookupBossKey" :aria-label="t('查血量：')" class="flex-1 md:flex-initial bg-gray-950 text-cyan-200 border border-cyan-500/40 rounded-xl md:rounded px-2.5 md:px-2 py-2 md:py-1 font-bold">
            <option v-for="opt in bossOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select>
          <span class="bg-cyan-950/50 border border-cyan-500/40 text-cyan-200 px-2.5 py-2 md:py-1 rounded-xl md:rounded font-mono font-bold">
            {{ lookedUpBossInfo.hp }} {{ t('萬') }}
            <span v-if="lookedUpBossInfo.isOverride" class="text-[10px] text-purple-300 ml-1">({{ t('特例覆寫') }})</span>
          </span>
        </div>
        <div class="grid grid-cols-12 md:flex md:flex-wrap items-center gap-2">
          <select v-model="manualOverrideBoss" :aria-label="t('波次首領')" class="col-span-5 md:w-auto bg-gray-950 text-white border border-gray-700 rounded-xl md:rounded px-2 py-2 md:py-1 font-bold">
            <option v-for="opt in bossOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select>
          <input v-model="manualOverrideHp" name="manual-override-hp" autocomplete="off" type="number" inputmode="decimal" :aria-label="t('輸入萬血量…')" :placeholder="t('輸入萬血量…')" class="col-span-4 md:w-32 bg-gray-950 text-white font-mono border border-gray-700 rounded-xl md:rounded px-2.5 py-2 md:py-1">
          <button type="button" @click="addManualOverride" :disabled="!manualOverrideHp" class="col-span-3 md:w-auto bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white px-2 md:px-3 py-2 md:py-1 rounded-xl md:rounded font-bold text-center">
            {{ t('儲存覆寫') }}
          </button>
        </div>
      </div>
    </div>

    <!-- 第三區：第 1 ~ 5 波首領抗性、特性與積分加權 -->
    <div class="space-y-2">
      <!-- 手機版：W1~W5 分段選擇卡 -->
      <div class="md:hidden surface-card rounded-2xl p-3.5 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-black text-cyan-300 flex items-center gap-1.5">
            <span>🛡️</span><span>{{ t('波次首領') }}</span>
          </span>
          <span class="text-[11px] text-gray-400 font-bold truncate">{{ t(activeBossNames[mobileActiveWave - 1]) }}</span>
        </div>

        <div class="grid grid-cols-5 gap-1 bg-main/80 p-1 rounded-xl border border-glass">
          <button v-for="w in 5" :key="'mob-wtab-' + w" type="button"
                  @click="mobileActiveWave = w"
                  class="py-1.5 rounded-lg text-xs font-mono font-black transition-colors"
                  :class="mobileActiveWave === w ? (w === 5 ? 'bg-amber-500 text-black shadow-sm' : 'bg-cyan-500 text-black shadow-sm') : 'text-gray-400 hover:text-gray-200'">
            W{{ w }}
          </button>
        </div>

        <div v-for="i in [mobileActiveWave]" :key="'mob-wcard-' + i" class="bg-[#121216] p-3 rounded-xl border border-gray-800 flex flex-col gap-2.5">
          <div class="flex items-center justify-between border-b border-gray-800 pb-2 gap-2">
            <span class="text-sm font-black text-white">
              {{ t('第 {n} 波').replace('{n}', i) }} · {{ t(activeBossNames[i-1]) }}
              <span v-if="i === 5" class="text-[10px] text-amber-400 ml-1">({{ t('奇藏') }})</span>
            </span>
            <div class="flex items-center gap-1.5 text-xs">
              <label :for="`mob-mult-${i}`" class="text-gray-400">{{ t('加權') }}</label>
              <input :id="`mob-mult-${i}`" :name="`mob-mult-${i}`" autocomplete="off" v-model.number="localEnv.bossMultipliers[i-1]" type="number" inputmode="decimal" step="0.05"
                     class="w-16 bg-gray-950 border border-gray-700 rounded-xl px-2 py-1.5 text-center text-amber-300 font-mono font-bold">
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2.5 text-xs">
            <div>
              <label :for="`mob-res-tag-${i}`" class="block text-[10px] text-gray-400 mb-1">{{ t('抗性屬性') }}</label>
              <select :id="`mob-res-tag-${i}`" :name="`mob-res-tag-${i}`" v-model="localEnv.resTags[i-1]" class="w-full bg-gray-900 text-gray-200 border border-gray-700 rounded-xl px-2.5 py-2.5 text-xs font-bold">
                <option value="">{{ t('無') }}</option>
                <option v-for="attr in attrOptions" :key="attr" :value="attr">{{ t(attr) }}</option>
              </select>
            </div>
            <div>
              <label :for="`mob-res-pen-${i}`" class="block text-[10px] text-pink-400/80 mb-1">{{ t('高抗性折損%') }}</label>
              <input :id="`mob-res-pen-${i}`" :name="`mob-res-pen-${i}`" autocomplete="off" v-model.number="localEnv.resPenalties[i-1]" type="number" inputmode="decimal"
                     class="w-full bg-gray-900 text-pink-400 font-mono font-bold border border-gray-700 rounded-xl px-2.5 py-2.5 text-xs">
            </div>
          </div>

          <div class="text-xs text-cyan-300/90 bg-cyan-950/30 border border-cyan-800/40 rounded-xl px-3 py-2 leading-relaxed">
            🛡️ {{ tDynamic(activeBossMechanics[i-1]) }}
          </div>
        </div>
      </div>

      <!-- 桌機版：五波首領同列格網 -->
      <div class="hidden md:grid md:grid-cols-2 lg:grid-cols-5 gap-2.5">
        <div v-for="i in 5" :key="i" class="surface-card p-3 rounded-xl flex flex-col gap-2">
          <div class="flex items-center justify-between border-b border-gray-800 pb-1.5">
            <span class="text-xs font-black text-white">{{ t('第 {n} 波').replace('{n}', i) }} · {{ t(activeBossNames[i-1]) }} <span v-if="i === 5" class="text-[10px] text-amber-400">({{ t('奇藏') }})</span></span>
            <div class="flex items-center gap-1 text-[10px]">
              <label :for="`desk-mult-${i}`" class="text-gray-500">{{ t('加權') }}</label>
              <input :id="`desk-mult-${i}`" :name="`desk-mult-${i}`" autocomplete="off" v-model.number="localEnv.bossMultipliers[i-1]" type="number" step="0.05"
                     class="w-12 bg-gray-950 border border-gray-700 rounded px-1 py-0.5 text-center text-amber-300 font-mono font-bold">
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2 text-xs">
            <div>
              <label :for="`desk-res-tag-${i}`" class="block text-[10px] text-gray-500 mb-0.5">{{ t('抗性屬性') }}</label>
              <select :id="`desk-res-tag-${i}`" :name="`desk-res-tag-${i}`" v-model="localEnv.resTags[i-1]" class="w-full bg-gray-900 text-gray-200 border border-gray-700 rounded px-1.5 py-1 text-xs font-bold">
                <option value="">{{ t('無') }}</option>
                <option v-for="attr in attrOptions" :key="attr" :value="attr">{{ t(attr) }}</option>
              </select>
            </div>
            <div>
              <label :for="`desk-res-pen-${i}`" class="block text-[10px] text-pink-400/80 mb-0.5" :title="t('僅於隊伍主要屬性對應此首領 40% 高抗性時扣減（40%抗性相較20%基準約折損 25%）')">{{ t('高抗性折損%') }}</label>
              <input :id="`desk-res-pen-${i}`" :name="`desk-res-pen-${i}`" autocomplete="off" v-model.number="localEnv.resPenalties[i-1]" type="number"
                     class="w-full bg-gray-900 text-pink-400 font-mono font-bold border border-gray-700 rounded px-1.5 py-1 text-xs">
            </div>
          </div>
          <div class="text-[10px] text-cyan-300/90 bg-cyan-950/30 border border-cyan-800/40 rounded px-2 py-1 leading-snug">
            🛡️ {{ tDynamic(activeBossMechanics[i-1]) }}
          </div>
        </div>
      </div>
    </div>

  </div>
</template>
