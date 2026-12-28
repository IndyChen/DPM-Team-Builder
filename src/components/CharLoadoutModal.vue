<!-- src/components/CharLoadoutModal.vue -->
<script setup>
import { ref, computed, inject, watch, onMounted, onBeforeUnmount } from 'vue';
import { globalStore } from '../core/store.js';
import { getCharLoadoutState, saveCharSlot } from '../core/loadoutStore.js';
import { charData } from '../data/characters.js';
import {
  WEAPONS_DB, ECHO_SETS_DB, MAIN_ECHOES_DB, ROLE_RC_DB,
  computeCharEffectiveStats, getDefaultSlotConfig, formatWeaponDesc,
  getWeaponRarityMeta, normalizeEchoSets, normalizeEchoCosts, validateEchoLoadout,
  getEchoesForSets, getCharRelevantEchoStats
} from '../data/combatDb.js';

const props = defineProps({
  show: Boolean,
  charName: { type: String, default: '' },
  hasCustomAvatar: { type: Boolean, default: false },
  isCustomChar: { type: Boolean, default: false }
});

const emit = defineEmits(['close', 'upload-avatar', 'delete-custom-char']);

const t = inject('t') || ((str) => str);
const tDynamic = inject('tDynamic') || t;

const WEAPON_BY_ID = new Map(WEAPONS_DB.map(w => [Number(w.id), w]));
const MAIN_ECHO_BY_ID = new Map(MAIN_ECHOES_DB.map(e => [Number(e.id), e]));
const ECHO_SET_BY_ID = new Map(ECHO_SETS_DB.map(e => [Number(e.id), e]));
const ECHO_SET_OPTIONS = ECHO_SETS_DB.map(es => ({
  id: es.id,
  label: `${es.name} (${(es.bonuses || []).map(b => b.count + '件').join('/') || (es.pcCount + '件')})`
}));
const ROVER_SET = new Set(['光主', '暗主', '風主', '雷主', '火主', '冰主']);
const ROVER_VARIANTS = ['光主', '暗主', '風主', '雷主', '火主', '冰主'];
const ROVER_ATTR_MAP = {
  '光主': '衍射',
  '暗主': '湮滅',
  '風主': '氣動',
  '雷主': '導電',
  '火主': '熱熔',
  '冰主': '冷凝'
};

const loadoutTab = ref(0);
const showAllWeaponTypes = ref(false);
const showAllMainEchoes = ref(false);

const cloneSlotData = (slotObj) => {
  const base = { ...(slotObj || getDefaultSlotConfig(props.charName || '清宵', loadoutTab.value)) };
  base.echoSets = normalizeEchoSets(base);
  base.echoCosts = normalizeEchoCosts(base);
  base.rc = Math.max(0, Math.min(6, Math.round(Number(base.rc) || 0)));
  const activeSetIds = base.echoSets.filter(s => Number(s.setId) > 0 && Number(s.pieces) > 0).map(s => Number(s.setId));
  if (activeSetIds.length > 0) {
    const setEchoes = getEchoesForSets(activeSetIds);
    if (setEchoes.length > 0 && !setEchoes.some(e => Number(e.id) === Number(base.mainEchoId))) {
      base.mainEchoId = setEchoes[0].id;
      if (Array.isArray(base.echoCosts) && base.echoCosts.length > 0 && setEchoes[0].cost) {
        base.echoCosts[0] = Number(setEchoes[0].cost);
      }
    }
  }
  return base;
};

const draftSlot = ref(cloneSlotData(getDefaultSlotConfig(props.charName || '清宵', 0)));
const focusedRcNode = ref(1);

watch(
  [() => props.show, () => props.charName],
  ([isShow, cName]) => {
    if (!isShow || !cName) return;
    const st = getCharLoadoutState(cName);
    loadoutTab.value = st.activeSlot === 1 ? 1 : 0;
    draftSlot.value = cloneSlotData(st.slots[loadoutTab.value]);
    focusedRcNode.value = Math.max(1, draftSlot.value.rc || 1);
    showAllWeaponTypes.value = false;
    showAllMainEchoes.value = false;
  },
  { immediate: true }
);

const selectLoadoutTab = (idx) => {
  loadoutTab.value = idx;
  const st = getCharLoadoutState(props.charName);
  draftSlot.value = cloneSlotData(st.slots[idx]);
  focusedRcNode.value = Math.max(1, draftSlot.value.rc || 1);
};

const currentCharMeta = computed(() => {
  const c = props.charName;
  const lookup = ROVER_VARIANTS.includes(c) ? '漂泊者' : c;
  const base = charData[lookup] || charData[c] || { weaponType: '迅刀', element: '氣動', baseHp: 10500, baseAtk: 412, baseDef: 1150, skillTreePassives: {} };
  if (ROVER_VARIANTS.includes(c) && ROVER_ATTR_MAP[c]) {
    return { ...base, element: ROVER_ATTR_MAP[c] };
  }
  return base;
});

const availableWeaponsForChar = computed(() => {
  const wt = currentCharMeta.value.weaponType;
  const list = (showAllWeaponTypes.value || !wt) ? [...WEAPONS_DB] : WEAPONS_DB.filter(w => w.weaponType === wt);
  return list.sort((a, b) => (b.rarity - a.rarity) || (b.baseAtk - a.baseAtk) || a.id - b.id);
});

const weaponGroupsByRarity = computed(() => {
  const groups = [5, 4, 3, 2, 1].map(star => ({
    star,
    meta: getWeaponRarityMeta(star),
    items: availableWeaponsForChar.value.filter(w => Number(w.rarity) === star)
  })).filter(g => g.items.length > 0);
  return groups;
});

const selectedWeaponObj = computed(() => WEAPON_BY_ID.get(Number(draftSlot.value.weaponId)));
const selectedWeaponRarityMeta = computed(() => getWeaponRarityMeta(selectedWeaponObj.value?.rarity || 5));

const activeDraftSetIds = computed(() => {
  const fromSlots = (draftSlot.value.echoSets || [])
    .filter(s => Number(s.setId) > 0 && Number(s.pieces) > 0)
    .map(s => Number(s.setId));
  if (fromSlots.length > 0) return fromSlots;
  const fallback = Number(draftSlot.value.echoSets?.[0]?.setId || draftSlot.value.echoSetId || 0);
  return fallback > 0 ? [fallback] : [];
});

const availableMainEchoesForDraft = computed(() => {
  if (showAllMainEchoes.value || activeDraftSetIds.value.length === 0) {
    return MAIN_ECHOES_DB;
  }
  return getEchoesForSets(activeDraftSetIds.value);
});

const mainEchoGroupsByCost = computed(() => {
  const labels = {
    4: '👑 海嘯級 / 怒濤級 (4 COST · 首位主力)',
    3: '⚔️ 巨浪級 (3 COST)',
    1: '🔹 輕波級 (1 COST)'
  };
  return [4, 3, 1].map(cost => ({
    cost,
    label: labels[cost],
    items: availableMainEchoesForDraft.value.filter(e => Number(e.cost || 4) === cost)
  })).filter(g => g.items.length > 0);
});

const fourCostMainEchoesForDraft = computed(() =>
  availableMainEchoesForDraft.value.filter(e => Number(e.cost || 4) === 4)
);

const selectedMainEchoObj = computed(() => MAIN_ECHO_BY_ID.get(Number(draftSlot.value.mainEchoId)));

const relevantEchoStats = computed(() => getCharRelevantEchoStats(props.charName || '今汐', draftSlot.value) || {
  critRate: true, critDmg: true, elemDmgPct: true, atkPct: true, atkFlat: true
});

const onMainEchoChange = () => {
  if (selectedMainEchoObj.value?.cost && Array.isArray(draftSlot.value.echoCosts) && draftSlot.value.echoCosts.length > 0) {
    draftSlot.value.echoCosts[0] = Number(selectedMainEchoObj.value.cost);
  }
};

const selectQuickMainEcho = (echoObj) => {
  if (!echoObj) return;
  draftSlot.value.mainEchoId = Number(echoObj.id);
  onMainEchoChange();
};

const rcNodesForChar = computed(() => {
  const c = props.charName;
  return ROLE_RC_DB[c] || (ROVER_SET.has(c) ? ROLE_RC_DB['漂泊者'] : null) || [];
});

const SUB_STAT_LABELS = {
  critRate: '暴擊',
  critDmg: '暴擊傷害',
  atkPct: '攻擊',
  hpPct: '生命',
  defPct: '防禦',
  er: '共鳴效率'
};
const formatSubStatLabel = (key) => SUB_STAT_LABELS[key] || key;

const getEchoSetById = (id) => ECHO_SET_BY_ID.get(Number(id));
const echoValidation = computed(() => validateEchoLoadout(draftSlot.value));

const applyEchoCostPreset = (costsArr) => {
  draftSlot.value.echoCosts = [...costsArr];
};

const syncPrimaryEchoSetId = () => {
  const firstActive = (draftSlot.value.echoSets || []).find(s => Number(s.setId) > 0 && Number(s.pieces) > 0) || draftSlot.value.echoSets?.[0];
  draftSlot.value.echoSetId = Number(firstActive?.setId || 0);
  if (!showAllMainEchoes.value && activeDraftSetIds.value.length > 0) {
    const inSetList = getEchoesForSets(activeDraftSetIds.value);
    if (inSetList.length > 0 && !inSetList.some(e => Number(e.id) === Number(draftSlot.value.mainEchoId))) {
      draftSlot.value.mainEchoId = inSetList[0].id;
      onMainEchoChange();
    }
  }
};

const draftEffectiveStats = computed(() => {
  if (!props.charName) return null;
  return computeCharEffectiveStats(props.charName, draftSlot.value, {
    triggerPassives: draftSlot.value.triggerPassives !== false
  });
});

const copyOtherSlotToDraft = () => {
  const otherIdx = loadoutTab.value === 0 ? 1 : 0;
  const st = getCharLoadoutState(props.charName);
  const labelKeep = draftSlot.value.label;
  draftSlot.value = cloneSlotData({ ...st.slots[otherIdx], label: labelKeep });
};

const resetDraftToDefault = () => {
  draftSlot.value = cloneSlotData(getDefaultSlotConfig(props.charName, loadoutTab.value));
};

const saveLoadoutAndActivate = (activate = true) => {
  if (!props.charName || !echoValidation.value.isValid) return;
  syncPrimaryEchoSetId();
  saveCharSlot(props.charName, loadoutTab.value, cloneSlotData(draftSlot.value), activate);
  if (activate) emit('close');
};

const onLoadoutKeyDown = (e) => {
  if (e.key === 'Escape' && props.show) emit('close');
};
onMounted(() => {
  window.addEventListener('keydown', onLoadoutKeyDown);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onLoadoutKeyDown);
});
</script>

<template>
  <!-- 🌟 角色實戰參數 / 武器 / 聲骸套裝 / 雙專屬槽位配置 Modal -->
  <Teleport to="body">
    <div v-if="show" role="dialog" aria-modal="true" :aria-label="`${t(charName)} ${t('實戰裝備與雙專屬槽位')}`" class="fixed inset-0 z-[9999] flex items-end md:items-center justify-center bg-black/85 backdrop-blur-md p-0 md:p-4 lg:p-6 animate-fade-in">
      <div class="bg-[#121216] border border-amber-500/40 rounded-t-3xl md:rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden pb-safe mobile-sheet-enter">
        <div class="md:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <span class="w-10 h-1 rounded-full bg-gray-600/70"></span>
        </div>
        <!-- Header -->
        <div class="bg-gray-900/90 px-4 sm:px-5 py-3 sm:py-4 border-b border-gray-800 flex flex-wrap justify-between items-center gap-2.5 sm:gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <span class="text-2xl shrink-0">⚔️</span>
            <div class="min-w-0">
              <h3 class="text-base md:text-lg font-black text-gold m-0 truncate">{{ t(charName) }} · {{ t('實戰裝備與雙專屬槽位') }}</h3>
              <div class="text-[11px] text-gray-400 truncate">
                {{ t(currentCharMeta.element || '') }} · {{ t(currentCharMeta.weaponType || '') }} · Lv.90 {{ t('基礎') }} {{ t('生命') }} {{ currentCharMeta.baseHp }} / {{ t('攻擊') }} {{ currentCharMeta.baseAtk }} / {{ t('防禦') }} {{ currentCharMeta.baseDef }}
              </div>
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button @click="emit('upload-avatar', charName, $event)"
                    class="px-2.5 py-1.5 rounded-xl md:rounded-lg text-xs font-bold border transition-colors"
                    :class="hasCustomAvatar ? 'bg-blue-900/40 border-blue-400/60 text-blue-300 hover:bg-blue-800/50' : 'bg-gray-800 border-gray-700 text-gray-300 hover:text-white'">
              🖼️ {{ hasCustomAvatar ? t('重設/更換頭像') : t('自訂頭像') }}
            </button>
            <button v-if="isCustomChar" @click="emit('delete-custom-char', charName, $event)"
                    class="px-2.5 py-1.5 rounded-xl md:rounded-lg text-xs font-bold bg-rose-900/40 border border-rose-500/50 text-rose-300 hover:bg-rose-800/60">
              🗑️ {{ t('刪除角色') }}
            </button>
            <button type="button" @click="emit('close')" :aria-label="t('關閉')" class="text-gray-400 hover:text-white bg-gray-800 hover:bg-gray-700 w-8 h-8 rounded-full font-bold flex items-center justify-center">✖</button>
          </div>
        </div>

        <!-- Slot 1 & Slot 2 Switcher -->
        <div class="px-4 md:px-5 pt-3 pb-2.5 md:pb-2 bg-[#16161c] border-b border-gray-800 flex flex-col md:flex-row md:flex-wrap md:items-center justify-between gap-2">
          <div class="flex flex-col md:flex-row md:items-center gap-2 w-full md:w-auto">
            <div class="grid grid-cols-2 md:flex items-center gap-2 w-full md:w-auto">
              <button type="button" @click="selectLoadoutTab(0)" class="px-3.5 py-2 md:py-1.5 rounded-xl md:rounded-lg text-xs font-black border transition-colors text-center" :class="loadoutTab === 0 ? 'bg-emerald-600/30 border-emerald-400 text-emerald-300 shadow' : 'bg-gray-900 border-gray-700 text-gray-400 hover:text-white'">
                📦 {{ t('槽位') }} 1 <span v-if="globalStore.charLoadouts[charName]?.activeSlot !== 1" class="ml-1 text-[10px] text-emerald-400">({{ t('啟用中') }})</span>
              </button>
              <button type="button" @click="selectLoadoutTab(1)" class="px-3.5 py-2 md:py-1.5 rounded-xl md:rounded-lg text-xs font-black border transition-colors text-center" :class="loadoutTab === 1 ? 'bg-cyan-600/30 border-cyan-400 text-cyan-300 shadow' : 'bg-gray-900 border-gray-700 text-gray-400 hover:text-white'">
                📦 {{ t('槽位') }} 2 <span v-if="globalStore.charLoadouts[charName]?.activeSlot === 1" class="ml-1 text-[10px] text-cyan-400">({{ t('啟用中') }})</span>
              </button>
            </div>
            <input v-model="draftSlot.label" type="text" name="slot-label" autocomplete="off" :aria-label="t('槽位名稱…')" class="bg-gray-900 border border-gray-700 text-xs text-white px-3 md:px-2.5 py-2 md:py-1.5 rounded-xl md:rounded-lg w-full md:w-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80 focus:border-gold" :placeholder="t('槽位名稱…')">
          </div>
          <div class="grid grid-cols-2 md:flex items-center gap-2 w-full md:w-auto">
            <button type="button" @click="copyOtherSlotToDraft" class="px-2.5 py-1.5 md:py-1 bg-gray-800 hover:bg-gray-700 text-gray-300 border border-gray-700 rounded-xl md:rounded text-[11px] font-bold">📋 {{ t('複製另一槽位') }}</button>
            <button type="button" @click="resetDraftToDefault" class="px-2.5 py-1.5 md:py-1 bg-rose-900/30 hover:bg-rose-800/40 text-rose-300 border border-rose-500/40 rounded-xl md:rounded text-[11px] font-bold">🔄 {{ t('重置預設') }}</button>
          </div>
        </div>

        <!-- Body -->
        <div class="p-3.5 md:p-5 overflow-y-auto overscroll-contain custom-scrollbar flex-1 flex flex-col gap-3.5 md:gap-4">
          <!-- Live Panel Summary -->
          <div v-if="draftEffectiveStats" class="bg-gradient-to-r from-[#1a1c24] to-[#14151b] p-3.5 rounded-2xl md:rounded-xl border border-amber-500/30 grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
            <div><div class="text-[10px] text-gray-400">{{ t('生命') }}</div><div class="font-mono font-black text-sm text-white">{{ draftEffectiveStats.totalHp }}</div></div>
            <div><div class="text-[10px] text-gray-400">{{ t('攻擊') }}</div><div class="font-mono font-black text-sm text-amber-300">{{ draftEffectiveStats.totalAtk }}</div></div>
            <div><div class="text-[10px] text-gray-400">{{ t('防禦') }}</div><div class="font-mono font-black text-sm text-gray-200">{{ draftEffectiveStats.totalDef }}</div></div>
            <div><div class="text-[10px] text-gray-400">{{ t('暴擊率') }}</div><div class="font-mono font-black text-sm text-emerald-400">{{ draftEffectiveStats.critRate }}%</div></div>
            <div><div class="text-[10px] text-gray-400">{{ t('暴擊傷害') }}</div><div class="font-mono font-black text-sm text-rose-400">{{ draftEffectiveStats.critDmg }}%</div></div>
            <div><div class="text-[10px] text-gray-400">{{ t('屬性傷害 / 無視防禦') }}</div><div class="font-mono font-black text-xs text-cyan-300">{{ draftEffectiveStats.elemDmgPct }}% / {{ draftEffectiveStats.ignoreDefPct }}%</div></div>
          </div>

          <!-- Weapon, RC, Passives Toggle -->
          <div class="grid grid-cols-1 md:grid-cols-12 gap-3 bg-gray-900/50 p-3.5 rounded-2xl md:rounded-xl border border-gray-800"
               :style="{ borderLeft: '4px solid ' + selectedWeaponRarityMeta.borderHex }">
            <div class="md:col-span-6 flex flex-col gap-1">
              <div class="flex justify-between items-center">
                <label class="text-xs font-bold text-gray-300 flex items-center gap-1.5">
                  <span>🗡️ {{ t('武器') }} ({{ t(currentCharMeta.weaponType) }})</span>
                  <span class="px-1.5 py-0.5 rounded border text-[10px] font-black" :class="selectedWeaponRarityMeta.badgeClass">{{ tDynamic(selectedWeaponRarityMeta.label) }}</span>
                </label>
                <label class="text-[10px] text-gray-400 flex items-center gap-1 cursor-pointer">
                  <input v-model="showAllWeaponTypes" type="checkbox" class="accent-gold"> {{ t('顯示全部武器') }}
                </label>
              </div>
              <select v-model.number="draftSlot.weaponId" :aria-label="t('武器')" class="bg-[#0a0a0c] text-white border rounded-xl md:rounded-lg px-3 md:px-2.5 py-2.5 md:py-2 text-xs font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80 focus:border-gold"
                      :style="{ borderColor: selectedWeaponRarityMeta.borderHex }">
                <optgroup v-for="grp in weaponGroupsByRarity" :key="grp.star" :label="`${grp.meta.stars} ${tDynamic(grp.meta.label)} (${grp.items.length})`">
                  <option v-for="w in grp.items" :key="w.id" :value="w.id">
                    {{ grp.meta.stars }} [{{ t(w.weaponType) }}] {{ t(w.name) }} (ATK {{ w.baseAtk }} / {{ t(formatSubStatLabel(w.subStatKey)) }} {{ w.subStatVal }}%)
                  </option>
                </optgroup>
              </select>
            </div>
            <div class="md:col-span-2 flex flex-col gap-1">
              <label for="loadout-wpn-rank" class="text-xs font-bold text-gray-300">{{ t('諧振階數') }}</label>
              <select id="loadout-wpn-rank" name="weapon-rank" v-model.number="draftSlot.weaponRank" class="bg-[#0a0a0c] text-amber-400 border border-gray-700 rounded-xl md:rounded-lg px-3 md:px-2.5 py-2.5 md:py-2 text-xs font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80 focus:border-gold">
                <option v-for="r in [0,1,2,3,4,5]" :key="r" :value="r">R{{ r }}</option>
              </select>
            </div>
            <div class="md:col-span-2 flex flex-col gap-1">
              <label for="loadout-rc" class="text-xs font-bold text-gray-300">{{ t('共鳴鏈') }}</label>
              <select id="loadout-rc" name="resonance-chain" v-model.number="draftSlot.rc" @change="focusedRcNode = Math.max(1, draftSlot.rc || 1)" class="bg-[#0a0a0c] text-emerald-400 border border-gray-700 rounded-xl md:rounded-lg px-3 md:px-2.5 py-2.5 md:py-2 text-xs font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80 focus:border-gold">
                <option v-for="c in [0,1,2,3,4,5,6]" :key="c" :value="c">S{{ c }}</option>
              </select>
            </div>
            <div class="md:col-span-2 flex flex-col justify-end">
              <label class="flex items-center gap-1.5 bg-[#0a0a0c] border border-gray-700 px-3 md:px-2.5 py-2.5 md:py-2 rounded-xl md:rounded-lg text-[11px] font-bold text-cyan-300 cursor-pointer">
                <input v-model="draftSlot.triggerPassives" type="checkbox" class="accent-cyan-400">
                <span>{{ t('實戰特效滿層') }}</span>
              </label>
            </div>

            <!-- Interactive Resonance Chain S0..S6 Nodes -->
            <div class="md:col-span-12 bg-black/40 p-2.5 rounded-xl md:rounded-lg border border-gray-800/90 flex flex-col gap-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-[11px] font-black text-amber-300">🌟 {{ t('共鳴鏈節點切換') }} (S{{ draftSlot.rc }})</span>
                <div class="grid grid-cols-7 md:flex w-full md:w-auto gap-1">
                  <button v-for="lvl in [0,1,2,3,4,5,6]" :key="lvl" type="button"
                          @click="draftSlot.rc = lvl; if (lvl > 0) focusedRcNode = lvl"
                          class="px-1.5 md:px-2 py-1.5 md:py-0.5 rounded-lg md:rounded text-[11px] font-black border transition-colors text-center"
                          :class="lvl === 0
                            ? (draftSlot.rc === 0 ? 'bg-gray-600 text-white border-gray-400' : 'bg-gray-900 text-gray-400 border-gray-700 hover:border-gray-500')
                            : (draftSlot.rc >= lvl ? 'bg-amber-500/25 text-amber-300 border-amber-400 shadow-sm' : 'bg-gray-900/80 text-gray-500 border-gray-800 hover:border-gray-600')">
                    S{{ lvl }}
                  </button>
                </div>
              </div>
              <div v-if="rcNodesForChar.length > 0" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto custom-scrollbar pr-1">
                <button v-for="node in rcNodesForChar" :key="node.idx"
                     type="button"
                     @click="draftSlot.rc = node.idx; focusedRcNode = node.idx"
                     class="text-left p-2 rounded border text-[10px] leading-snug cursor-pointer transition-[background-color,border-color,opacity]"
                     :class="draftSlot.rc >= node.idx ? 'bg-amber-950/30 border-amber-500/50 text-gray-200' : 'bg-gray-950/60 border-gray-800/70 text-gray-500 opacity-75 hover:opacity-100'">
                  <div class="font-black flex items-center justify-between mb-0.5" :class="draftSlot.rc >= node.idx ? 'text-amber-300' : 'text-gray-400'">
                    <span>S{{ node.idx }} · {{ t(node.name) }}</span>
                    <span>{{ draftSlot.rc >= node.idx ? `✅ ${t('已啟用')}` : t('未解鎖') }}</span>
                  </div>
                  <div class="line-clamp-3">{{ t(node.desc) }}</div>
                </button>
              </div>
              <div v-else class="text-[10px] text-gray-500">{{ t('暫無此共鳴者的共鳴鏈說明資料，仍可切換 0~6 鏈。') }}</div>
            </div>

            <div v-if="selectedWeaponObj" class="md:col-span-12 text-[11px] text-gray-400 bg-black/40 p-2 rounded border border-gray-800/80 leading-relaxed flex flex-col gap-1">
              <div class="flex items-center gap-2">
                <span class="px-1.5 py-0.5 rounded border text-[10px] font-black" :class="selectedWeaponRarityMeta.badgeClass">{{ selectedWeaponRarityMeta.stars }}</span>
                <span class="font-bold" :class="selectedWeaponRarityMeta.textClass">{{ t(selectedWeaponObj.name) }} R{{ draftSlot.weaponRank }}：</span>
              </div>
              <div>{{ formatWeaponDesc(selectedWeaponObj, draftSlot.weaponRank) }}</div>
            </div>
          </div>

          <!-- 3 Simultaneous Echo Sets + 12 Cost Check & Main Echo -->
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-3 bg-gray-900/50 p-3.5 rounded-xl border"
               :class="echoValidation.isValid ? 'border-gray-800' : 'border-rose-500/80 bg-rose-950/20'">
            <div class="lg:col-span-8 flex flex-col gap-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <label class="text-xs font-bold text-emerald-400">🧩 {{ t('聲骸套裝 (可同時攜帶 3 種套裝，含 2件/3件/5件套)') }}</label>
                <div class="flex items-center gap-2 text-[11px] font-black">
                  <span class="px-2 py-0.5 rounded border"
                        :class="echoValidation.isOverCost ? 'bg-rose-900/60 border-rose-400 text-rose-200 animate-pulse' : 'bg-emerald-900/40 border-emerald-500/50 text-emerald-300'">
                    Cost：{{ echoValidation.totalCost }} / 12
                  </span>
                  <span class="px-2 py-0.5 rounded border"
                        :class="echoValidation.isOverPieces || echoValidation.setsExceedCosts ? 'bg-rose-900/60 border-rose-400 text-rose-200' : 'bg-cyan-900/40 border-cyan-500/50 text-cyan-300'">
                    {{ t('套裝件數：') }}{{ echoValidation.totalPieces }} / {{ echoValidation.activeCostSlots }} (Max 5)
                  </span>
                </div>
              </div>

              <!-- 3 Echo Set Slots -->
              <div class="grid grid-cols-1 gap-2">
                <div v-for="(slotItem, sIdx) in draftSlot.echoSets" :key="sIdx"
                     class="bg-black/40 p-2 rounded-lg border border-gray-800/90 flex flex-col gap-1.5">
                  <div class="flex flex-wrap sm:flex-nowrap items-center gap-2">
                    <span class="text-[11px] font-black text-emerald-300 shrink-0 w-14">{{ t('套裝') }} {{ sIdx + 1 }}</span>
                    <select v-model.number="slotItem.setId" @change="syncPrimaryEchoSetId"
                            :aria-label="`${t('套裝')} ${sIdx + 1}`"
                            class="flex-1 bg-[#0a0a0c] text-white border border-gray-700 rounded px-2 py-1.5 text-xs font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/80 focus:border-emerald-500">
                      <option :value="0">{{ t('-- 不攜帶此套裝 --') }}</option>
                      <option v-for="es in ECHO_SET_OPTIONS" :key="es.id" :value="es.id">
                        {{ tDynamic(es.label) }}
                      </option>
                    </select>
                    <select v-model.number="slotItem.pieces" @change="syncPrimaryEchoSetId"
                            :aria-label="`${t('套裝')} ${sIdx + 1} ${t('件')}`"
                            class="w-24 bg-[#0a0a0c] text-amber-300 border border-gray-700 rounded px-2 py-1.5 text-xs font-black focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/80 focus:border-emerald-500">
                      <option :value="0">0 {{ t('件') }}</option>
                      <option v-for="cnt in [1,2,3,4,5]" :key="cnt" :value="cnt">{{ cnt }} {{ t('件') }}</option>
                    </select>
                  </div>
                  <div v-if="slotItem.setId > 0 && getEchoSetById(slotItem.setId)" class="text-[10px] text-gray-400 leading-relaxed pl-1">
                    <div v-for="b in (getEchoSetById(slotItem.setId).bonuses || [])" :key="b.count"
                         :class="slotItem.pieces >= b.count ? 'text-emerald-300' : 'text-gray-500 line-through opacity-60'">
                      <span class="font-bold">{{ slotItem.pieces >= b.count ? '✅' : '○' }} {{ b.count }}{{ t('件套：') }}</span>{{ t(b.desc) }}
                    </div>
                  </div>
                </div>
              </div>

              <!-- 5 Echo Cost Slots & Presets -->
              <div class="bg-black/40 p-2.5 rounded-lg border border-gray-800/90 flex flex-col gap-2">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="text-[11px] font-bold text-gray-300">⚖️ {{ t('5格聲骸 Cost 配重 (總計上限 12 Cost)') }}</span>
                  <div class="flex items-center gap-1 text-[10px]">
                    <button type="button" @click="applyEchoCostPreset([4,3,3,1,1])" class="px-2 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-cyan-300 border border-gray-700 font-bold">43311 (12c)</button>
                    <button type="button" @click="applyEchoCostPreset([4,4,1,1,1])" class="px-2 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-amber-300 border border-gray-700 font-bold">44111 (11c)</button>
                    <button type="button" @click="applyEchoCostPreset([4,3,1,1,1])" class="px-2 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-gray-300 border border-gray-700 font-bold">43111 (10c)</button>
                  </div>
                </div>
                <div class="grid grid-cols-5 gap-1.5">
                  <div v-for="(cVal, cIdx) in draftSlot.echoCosts" :key="cIdx" class="flex flex-col gap-0.5">
                    <span class="text-[9px] text-gray-500 text-center">{{ cIdx === 0 ? `${t('首位')}#1` : '#' + (cIdx + 1) }}</span>
                    <select v-model.number="draftSlot.echoCosts[cIdx]"
                            :aria-label="`Echo Cost #${cIdx + 1}`"
                            class="bg-[#0a0a0c] text-center border border-gray-700 rounded py-1 text-xs font-mono font-black focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80"
                            :class="echoValidation.isOverCost ? 'text-rose-300 border-rose-500/70' : 'text-cyan-300'">
                      <option :value="4">4C</option>
                      <option :value="3">3C</option>
                      <option :value="1">1C</option>
                      <option :value="0">0({{ t('空') }})</option>
                    </select>
                  </div>
                </div>
              </div>

              <!-- Validation Error Banner -->
              <div v-if="!echoValidation.isValid" aria-live="polite" class="bg-rose-950/70 border border-rose-500 text-rose-200 p-2.5 rounded-lg text-xs font-bold flex flex-col gap-0.5">
                <div v-for="(err, ei) in echoValidation.errors" :key="ei">⚠️ {{ tDynamic(err) }}</div>
              </div>
            </div>

            <div class="lg:col-span-4 flex flex-col gap-2">
              <div class="flex flex-wrap items-center justify-between gap-1">
                <label class="text-xs font-bold text-purple-400">
                  👾 {{ t('首位主聲骸') }}
                  <span class="text-[10px] font-black text-emerald-300 bg-emerald-950/60 border border-emerald-500/40 px-1.5 py-0.5 rounded ml-1">
                    {{ showAllMainEchoes ? `${t('全庫')} ${MAIN_ECHOES_DB.length}` : `${t('套裝內')} ${availableMainEchoesForDraft.length}` }}
                  </span>
                </label>
                <label class="flex items-center gap-1 text-[10px] text-gray-400 cursor-pointer select-none">
                  <input type="checkbox" v-model="showAllMainEchoes" class="accent-purple-500" />
                  {{ t('跨套裝全部顯示') }}
                </label>
              </div>

              <!-- Quick-pick 4C Echo chips for the active Echo Set(s) -->
              <div v-if="!showAllMainEchoes && fourCostMainEchoesForDraft.length > 0" class="flex flex-wrap gap-1.5 bg-purple-950/20 p-2 rounded-lg border border-purple-500/30">
                <span class="w-full text-[10px] text-purple-300 font-bold">⚡ {{ t('當前套裝 4C 主力快選：') }}</span>
                <button v-for="ec4 in fourCostMainEchoesForDraft" :key="ec4.id" type="button"
                        @click="selectQuickMainEcho(ec4)"
                        class="px-2 py-1 rounded text-[11px] font-black transition-colors border"
                        :class="Number(draftSlot.mainEchoId) === Number(ec4.id)
                          ? 'bg-purple-600 text-white border-purple-300 shadow-[0_0_8px_rgba(168,85,247,0.5)]'
                          : 'bg-[#0a0a0c] text-purple-200 border-purple-500/40 hover:border-purple-400'">
                  👑 {{ t(ec4.name) }} ({{ ec4.mvPct }}%)
                </button>
              </div>

              <select v-model.number="draftSlot.mainEchoId" @change="onMainEchoChange"
                      :aria-label="t('首位主聲骸')"
                      class="bg-[#0a0a0c] text-white border border-gray-700 rounded-lg px-2.5 py-2 text-xs font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400/80 focus:border-purple-500">
                <option :value="0">{{ t('-- 無 / 僅看套裝與副詞條 --') }}</option>
                <optgroup v-for="grp in mainEchoGroupsByCost" :key="grp.cost" :label="tDynamic(grp.label) + ' (' + grp.items.length + ')'">
                  <option v-for="me in grp.items" :key="me.id" :value="me.id">
                    [{{ me.cost || 4 }}C·{{ t(me.element) }}] {{ t(me.name) }} ({{ me.mvPct }}%)
                  </option>
                </optgroup>
              </select>
              <div v-if="selectedMainEchoObj" class="text-[11px] text-gray-400 bg-black/40 p-2 rounded border border-gray-800/80 leading-relaxed flex-1">
                <div class="flex items-center gap-1.5 mb-1">
                  <span class="px-1.5 py-0.5 rounded bg-purple-900/50 text-purple-200 border border-purple-500/40 text-[10px] font-black">{{ selectedMainEchoObj.cost || 4 }} Cost</span>
                  <span class="font-bold text-white">{{ t(selectedMainEchoObj.name) }}</span>
                  <span class="text-[10px] text-gray-500">CD {{ selectedMainEchoObj.cd }}s</span>
                </div>
                {{ t(selectedMainEchoObj.desc) }}
              </div>
            </div>
          </div>

          <!-- Echo Stat Grid -->
          <div class="bg-gray-900/50 p-3.5 rounded-2xl md:rounded-xl border border-gray-800 space-y-3">
            <div class="text-xs font-bold text-cyan-300">📊 {{ t('聲骸裝備合計詞條 (含 4C/3C/1C 主副詞條 · 已自動隱藏無用詞條)') }}</div>
            <div>
              <div class="text-[11px] font-bold text-amber-300/90 mb-1.5">🎯 {{ t('核心雙暴與屬傷') }}</div>
              <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                <div v-if="relevantEchoStats.critRate"><label for="echo-cr" class="block text-[11px] text-gray-300 mb-0.5">{{ t('暴擊') }} %</label><input id="echo-cr" name="echo-crit-rate" autocomplete="off" v-model.number="draftSlot.echoCritRate" type="number" inputmode="decimal" step="0.1" class="w-full bg-[#0a0a0c] border border-gray-700 rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5 text-emerald-300 font-mono font-bold focus:border-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/80"></div>
                <div v-if="relevantEchoStats.critDmg"><label for="echo-cd" class="block text-[11px] text-gray-300 mb-0.5">{{ t('暴擊傷害') }} %</label><input id="echo-cd" name="echo-crit-dmg" autocomplete="off" v-model.number="draftSlot.echoCritDmg" type="number" inputmode="decimal" step="0.1" class="w-full bg-[#0a0a0c] border border-gray-700 rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5 text-rose-300 font-mono font-bold focus:border-rose-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/80"></div>
                <div v-if="relevantEchoStats.elemDmgPct"><label for="echo-elem" class="block text-[11px] text-gray-300 mb-0.5">{{ t('屬性傷害加成') }} %</label><input id="echo-elem" name="echo-elem-dmg" autocomplete="off" v-model.number="draftSlot.echoElemDmgPct" type="number" inputmode="decimal" step="0.1" class="w-full bg-[#0a0a0c] border border-gray-700 rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5 text-cyan-300 font-mono font-bold focus:border-cyan-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80"></div>
              </div>
            </div>
            <div>
              <div class="text-[11px] font-bold text-emerald-300/90 mb-1.5">📊 {{ t('有效基礎屬性') }}</div>
              <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                <div v-if="relevantEchoStats.atkPct"><label for="echo-atkp" class="block text-[11px] text-gray-300 mb-0.5">{{ t('攻擊') }} %</label><input id="echo-atkp" name="echo-atk-pct" autocomplete="off" v-model.number="draftSlot.echoAtkPct" type="number" inputmode="decimal" step="0.1" class="w-full bg-[#0a0a0c] border border-gray-700 rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5 text-amber-300 font-mono font-bold focus:border-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80"></div>
                <div v-if="relevantEchoStats.atkFlat"><label for="echo-atkf" class="block text-[11px] text-gray-300 mb-0.5">{{ t('攻擊（固定值）') }}</label><input id="echo-atkf" name="echo-atk-flat" autocomplete="off" v-model.number="draftSlot.echoAtkFlat" type="number" inputmode="decimal" class="w-full bg-[#0a0a0c] border border-gray-700 rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5 text-white font-mono font-bold focus:border-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80"></div>
                <div v-if="relevantEchoStats.hpPct"><label for="echo-hpp" class="block text-[11px] text-gray-300 mb-0.5">{{ t('生命') }} %</label><input id="echo-hpp" name="echo-hp-pct" autocomplete="off" v-model.number="draftSlot.echoHpPct" type="number" inputmode="decimal" step="0.1" class="w-full bg-[#0a0a0c] border border-gray-700 rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5 text-emerald-300 font-mono font-bold focus:border-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/80"></div>
                <div v-if="relevantEchoStats.hpFlat"><label for="echo-hpf" class="block text-[11px] text-gray-300 mb-0.5">{{ t('生命（固定值）') }}</label><input id="echo-hpf" name="echo-hp-flat" autocomplete="off" v-model.number="draftSlot.echoHpFlat" type="number" inputmode="decimal" class="w-full bg-[#0a0a0c] border border-gray-700 rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5 text-white font-mono font-bold focus:border-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/80"></div>
                <div v-if="relevantEchoStats.defPct"><label for="echo-defp" class="block text-[11px] text-gray-300 mb-0.5">{{ t('防禦') }} %</label><input id="echo-defp" name="echo-def-pct" autocomplete="off" v-model.number="draftSlot.echoDefPct" type="number" inputmode="decimal" step="0.1" class="w-full bg-[#0a0a0c] border border-gray-700 rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5 text-amber-200 font-mono font-bold focus:border-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80"></div>
                <div v-if="relevantEchoStats.defFlat"><label for="echo-deff" class="block text-[11px] text-gray-300 mb-0.5">{{ t('防禦（固定值）') }}</label><input id="echo-deff" name="echo-def-flat" autocomplete="off" v-model.number="draftSlot.echoDefFlat" type="number" inputmode="decimal" class="w-full bg-[#0a0a0c] border border-gray-700 rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5 text-white font-mono font-bold focus:border-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/80"></div>
                <div v-if="relevantEchoStats.er"><label for="echo-er" class="block text-[11px] text-gray-300 mb-0.5">{{ t('共鳴效率') }} %</label><input id="echo-er" name="echo-er" autocomplete="off" v-model.number="draftSlot.echoEr" type="number" inputmode="decimal" step="0.1" class="w-full bg-[#0a0a0c] border border-gray-700 rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5 text-white font-mono font-bold focus:border-cyan-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80"></div>
              </div>
            </div>
            <div v-if="relevantEchoStats.basicDmgPct || relevantEchoStats.heavyDmgPct || relevantEchoStats.skillDmgPct || relevantEchoStats.libDmgPct">
              <div class="text-[11px] font-bold text-cyan-300/90 mb-1.5">⚔️ {{ t('有效技能傷害加成') }}</div>
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div v-if="relevantEchoStats.basicDmgPct"><label for="echo-basic" class="block text-[11px] text-gray-300 mb-0.5">{{ t('普攻傷害加成') }} %</label><input id="echo-basic" name="echo-basic-dmg" autocomplete="off" v-model.number="draftSlot.echoBasicDmgPct" type="number" inputmode="decimal" step="0.1" class="w-full bg-[#0a0a0c] border border-gray-700 rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5 text-white font-mono font-bold focus:border-cyan-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80"></div>
                <div v-if="relevantEchoStats.heavyDmgPct"><label for="echo-heavy" class="block text-[11px] text-gray-300 mb-0.5">{{ t('重擊傷害加成') }} %</label><input id="echo-heavy" name="echo-heavy-dmg" autocomplete="off" v-model.number="draftSlot.echoHeavyDmgPct" type="number" inputmode="decimal" step="0.1" class="w-full bg-[#0a0a0c] border border-gray-700 rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5 text-white font-mono font-bold focus:border-cyan-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80"></div>
                <div v-if="relevantEchoStats.skillDmgPct"><label for="echo-skill" class="block text-[11px] text-gray-300 mb-0.5">{{ t('共鳴技能傷害加成') }} %</label><input id="echo-skill" name="echo-skill-dmg" autocomplete="off" v-model.number="draftSlot.echoSkillDmgPct" type="number" inputmode="decimal" step="0.1" class="w-full bg-[#0a0a0c] border border-gray-700 rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5 text-white font-mono font-bold focus:border-cyan-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80"></div>
                <div v-if="relevantEchoStats.libDmgPct"><label for="echo-lib" class="block text-[11px] text-gray-300 mb-0.5">{{ t('共鳴解放傷害加成') }} %</label><input id="echo-lib" name="echo-lib-dmg" autocomplete="off" v-model.number="draftSlot.echoLibDmgPct" type="number" inputmode="decimal" step="0.1" class="w-full bg-[#0a0a0c] border border-gray-700 rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5 text-white font-mono font-bold focus:border-cyan-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80"></div>
              </div>
            </div>
          </div>
        </div>

        <!-- Footer -->
        <div class="bg-gray-900/90 px-4 sm:px-5 py-3 sm:py-3.5 border-t border-gray-800 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 pb-safe">
          <span v-if="!echoValidation.isValid" class="text-xs font-bold text-rose-400">❌ {{ tDynamic(echoValidation.errors[0]) }}</span>
          <span v-else class="text-[11px] text-emerald-400 font-bold">✅ {{ t('聲骸配置有效') }} ({{ echoValidation.totalCost }}/12 Cost · {{ echoValidation.totalPieces }}/5 {{ t('件') }})</span>
          <div class="flex flex-wrap justify-end gap-2 sm:gap-3 ml-auto w-full sm:w-auto">
            <button @click="emit('close')" class="px-3.5 sm:px-4 py-2.5 md:py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-xl md:rounded-lg text-xs font-bold">{{ t('取消') }}</button>
            <button @click="saveLoadoutAndActivate(false)" :disabled="!echoValidation.isValid" class="px-3.5 sm:px-4 py-2.5 md:py-2 bg-blue-600/80 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl md:rounded-lg text-xs font-bold">{{ t('僅儲存槽位') }} {{ loadoutTab + 1 }}</button>
            <button @click="saveLoadoutAndActivate(true)" :disabled="!echoValidation.isValid" class="flex-1 sm:flex-initial px-4 sm:px-5 py-2.5 md:py-2 bg-gold hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed text-black rounded-xl md:rounded-lg text-xs font-black shadow-lg">✅ {{ t('儲存並啟用槽位') }} {{ loadoutTab + 1 }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
