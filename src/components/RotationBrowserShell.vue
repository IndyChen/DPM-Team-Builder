<!-- src/components/RotationBrowserShell.vue -->
<script setup>
import { ref, computed, inject, defineAsyncComponent, onMounted } from 'vue';
import { globalStore, dpsDataMap, ensureDpsDataLoaded, setRotReqFilterMode } from '../core/store.js';
import { characterOrder } from '../data/characters.js';
import { avatarStorage } from '../core/avatarStorage.js';

const t = inject('t') || ((str) => str);
const tDynamic = inject('tDynamic') || ((str) => str);

const FullRotationManager = defineAsyncComponent(() => import('./RotationManager.vue'));
const preloadFullManager = () => {
  import('./RotationManager.vue');
};

const fullManagerActive = ref(false);
const pendingFolder = ref(null);
const pendingBuilder = ref(false);
const reqListViewMode = ref('all');
const rotSearchQuery = ref('');
const customAvatars = ref({});

const ROVER_VARIANTS = ['光主', '暗主', '風主', '雷主', '火主', '冰主'];
const difficulties = [
  { icon: '🟩', name: '輕鬆' }, { icon: '🔵', name: '中等' }, { icon: '⭐', name: '進階' },
  { icon: '⚠️', name: '極難' }, { icon: '🧩', name: '特化' }
];
const reqViewFilterOpts = [
  { id: 'all', label: '全部排軸' },
  { id: 'eligible', label: '僅看符合練度' },
  { id: 'conditional', label: '僅看條件限制軸' }
];
const reqModeOpts = [
  { id: 'strict', icon: '🔒', label: '硬性條件' },
  { id: 'all', icon: '🛡️', label: '含建議全達標' },
  { id: 'off', icon: '🔓', label: '不限條件' }
];

const allSelectableCharacters = computed(() => {
  let roverCfg = null;
  try {
    roverCfg = JSON.parse(localStorage.getItem('ww_rover_config') || 'null');
  } catch (e) {}
  const defaultEnabled = ['光主', '暗主', '風主', '雷主'];
  const list = [];
  characterOrder.forEach(c => {
    if (c === '漂泊者') {
      ROVER_VARIANTS.forEach(rName => {
        if (roverCfg && roverCfg[rName]) {
          if (roverCfg[rName].enabled) list.push(rName);
        } else if (defaultEnabled.includes(rName)) {
          list.push(rName);
        }
      });
    } else {
      list.push(c);
    }
  });
  return list;
});

const toggleDiff = (diffIcon) => {
  if (globalStore.activeDiffs.has(diffIcon)) globalStore.activeDiffs.delete(diffIcon);
  else globalStore.activeDiffs.add(diffIcon);
};

const groupedRotationsArray = computed(() => {
  const allRots = Object.values(dpsDataMap.value || {});
  const groups = {};
  const q = rotSearchQuery.value.trim().toLowerCase();
  allRots.forEach(rot => {
    if (!globalStore.activeDiffs.has(rot.diff)) return;
    if (q) {
      const matchName = (s) => s && (s.toLowerCase().includes(q) || tDynamic(s).toLowerCase().includes(q));
      if (!matchName(rot.rot) && !matchName(rot.c2) && !matchName(rot.c3) && !matchName(rot.c1) && !matchName(rot.videoTitle) && !matchName(rot.guideNote)) return;
    }
    const mainC = rot.c1 || '未知';
    if (!groups[mainC]) groups[mainC] = [];
    groups[mainC].push(rot);
  });
  const result = [];
  allSelectableCharacters.value.forEach(char => {
    if (groups[char]) {
      const rots = groups[char];
      result.push({
        charName: char,
        rots,
        enabledCount: rots.filter(r => !globalStore.disabledRots.has(r.id)).length,
        totalCount: rots.length,
        hasDIY: rots.some(r => r.isUserCustom)
      });
      delete groups[char];
    }
  });
  Object.keys(groups).forEach(key => {
    const rots = groups[key];
    result.push({
      charName: key,
      rots,
      enabledCount: rots.filter(r => !globalStore.disabledRots.has(r.id)).length,
      totalCount: rots.length,
      hasDIY: rots.some(r => r.isUserCustom)
    });
  });
  return result;
});

const openFolder = (charName) => {
  pendingFolder.value = charName || null;
  pendingBuilder.value = false;
  fullManagerActive.value = true;
};

const openBuilder = () => {
  pendingFolder.value = null;
  pendingBuilder.value = true;
  fullManagerActive.value = true;
};

const selectReqViewMode = (modeId) => {
  reqListViewMode.value = modeId;
  if (modeId !== 'all') {
    pendingFolder.value = null;
    pendingBuilder.value = false;
    fullManagerActive.value = true;
  }
};

onMounted(async () => {
  ensureDpsDataLoaded();
  try {
    customAvatars.value = await avatarStorage.getAllAvatars();
  } catch (e) {}
});
</script>

<template>
  <FullRotationManager v-if="fullManagerActive"
                       :initial-folder="pendingFolder"
                       :initial-builder-open="pendingBuilder"
                       :initial-req-view-mode="reqListViewMode"
                       :initial-search-query="rotSearchQuery" />
  <div v-else
       @pointerenter.once="preloadFullManager"
       @touchstart.once="preloadFullManager"
       @focusin.once="preloadFullManager"
       class="bg-transparent md:surface-panel p-0 md:p-6 rounded-none md:rounded-2xl relative">
    <!-- 頂部控制列與難度過濾 -->
    <div class="sticky top-[calc(3.05rem+env(safe-area-inset-top,0px))] md:static z-20 bg-main/95 md:bg-transparent -mx-2.5 px-2.5 pt-1 pb-2 mb-3 md:mx-0 md:px-0 md:pt-0 md:pb-0 md:mb-0 border-b border-glass/70 md:border-none">
      <div class="flex flex-col md:flex-row justify-between items-start md:items-center mb-2 md:mb-4 gap-2 md:gap-4">
        <div class="hidden md:block">
          <h2 class="text-lg sm:text-xl font-black text-blue-400 flex items-center gap-2 m-0 border-none pb-0 tracking-tight">
            <span>⚙️</span> {{ t('實戰排軸建置器與排軸庫') }}
          </h2>
          <p class="text-xs text-gray-400 mt-1">{{ t('結合角色雙專屬槽位裝備、Lv.10 實戰招式倍率庫與終焉矩陣四項增益自動最高分測評。') }}</p>
        </div>
        <div class="flex items-center gap-2 sm:gap-2.5 w-full md:w-auto">
          <input v-model="rotSearchQuery" type="text" name="rot-search" autocomplete="off" :aria-label="t('🔍 搜尋排軸或隊友…')" :placeholder="t('🔍 搜尋排軸或隊友…')"
                 class="surface-inset text-content rounded-2xl md:rounded-xl px-3.5 md:px-3 py-2.5 md:py-1.5 focus:border-blue-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 text-sm flex-1 md:flex-initial md:w-56">
          <button type="button" @click="openBuilder"
                  class="shrink-0 justify-center bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm px-3.5 md:px-4 py-2.5 md:py-2 rounded-2xl md:rounded-xl font-bold transition-[transform,background-color] active:scale-95 shadow-sm flex items-center gap-1.5 whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
            <span class="md:hidden">➕ {{ t('建置器') }}</span>
            <span class="hidden md:inline">{{ t('➕ 開啟排軸建置器') }}</span>
          </button>
        </div>
      </div>

      <div class="md:mb-5 bg-transparent md:surface-inset px-0 py-1 md:p-3 rounded-none md:rounded-xl space-y-2">
        <div class="flex items-center gap-1.5 md:gap-2.5 flex-nowrap overflow-x-auto no-scrollbar md:flex-wrap md:overflow-visible">
          <span class="hidden md:inline text-xs font-bold text-gray-300 shrink-0">🎯 {{ t('顯示難度：') }}</span>
          <button v-for="d in difficulties" :key="d.icon" type="button" @click="toggleDiff(d.icon)"
                  class="shrink-0 px-3.5 md:px-3 py-1.5 md:py-1 rounded-full md:rounded-lg text-xs font-bold transition-colors flex items-center gap-1 border cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  :class="globalStore.activeDiffs.has(d.icon) ? 'surface-card text-white border-glass-strong' : 'bg-panel md:bg-transparent border-glass/60 text-gray-400 hover:text-content'">
            <span>{{ d.icon }}</span><span>{{ t(d.name) }}</span>
          </button>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-glass/60">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="hidden md:inline text-xs font-bold text-gray-300 shrink-0">🔒 {{ t('條件顯示：') }}</span>
            <button v-for="vm in reqViewFilterOpts" :key="vm.id" type="button"
                    @click="selectReqViewMode(vm.id)"
                    :aria-pressed="reqListViewMode === vm.id"
                    class="px-2.5 py-1 rounded-full md:rounded-lg text-[11px] font-bold border transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                    :class="reqListViewMode === vm.id ? 'bg-blue-900/55 border-blue-400/70 text-white' : 'bg-panel md:bg-transparent border-glass/60 text-gray-400 hover:text-content'">
              {{ t(vm.label) }}
            </button>
          </div>
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="hidden md:inline text-[11px] font-bold text-gray-400 shrink-0">{{ t('套用標準：') }}</span>
            <button v-for="rm in reqModeOpts" :key="rm.id" type="button"
                    @click="setRotReqFilterMode(rm.id)"
                    :aria-pressed="globalStore.rotReqFilterMode === rm.id"
                    class="px-2 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
                    :class="globalStore.rotReqFilterMode === rm.id ? 'bg-purple-900/65 border-purple-400/70 text-white' : 'surface-card-interactive text-gray-400 hover:text-content'">
              <span>{{ rm.icon }}</span> <span>{{ t(rm.label) }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- 排軸資料夾列表 (極速無引擎負載初篩瀏覽) -->
    <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 md:gap-3">
      <button v-for="group in groupedRotationsArray" :key="group.charName" type="button" @click="openFolder(group.charName)"
              class="text-left surface-card-interactive hover:border-blue-400/55 p-3 md:p-3.5 rounded-2xl md:rounded-xl cursor-pointer active:scale-[0.98] flex items-center gap-2.5 md:gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400">
        <img v-if="customAvatars[group.charName]" :src="customAvatars[group.charName]" :alt="t(group.charName)" width="40" height="40" class="w-10 h-10 rounded-full object-cover border border-glass-strong shrink-0">
        <div v-else class="w-10 h-10 rounded-full surface-inset flex items-center justify-center text-sm font-black text-blue-300 shrink-0">{{ t(group.charName).slice(0, 2) }}</div>
        <div class="min-w-0 flex-1">
          <div class="text-sm font-bold text-content truncate flex items-center gap-1">
            <span>{{ t(group.charName) }}</span>
            <span v-if="group.hasDIY" class="text-[10px] bg-emerald-500/20 text-emerald-300 px-1 rounded">DIY</span>
          </div>
          <div class="text-[11px] text-gray-400 font-mono truncate">{{ t('啟用 {en} / {tot} 軸').replace('{en}', String(group.enabledCount)).replace('{tot}', String(group.totalCount)) }}</div>
        </div>
        <span class="md:hidden text-gray-500 font-bold text-base shrink-0">›</span>
      </button>
    </div>
  </div>
</template>
