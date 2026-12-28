<!-- src/components/TeamBoard.vue -->
<script setup>
import { ref, shallowRef, markRaw, computed, defineAsyncComponent, onMounted, onUnmounted, inject, nextTick } from 'vue';
import { globalStore, dpsDataMap, pushToast, ensureDpsDataLoaded, setRotReqFilterMode } from '../core/store.js';
import { characterOrder, charData } from '../data/characters.js';
import { getMatrixBuffsByVersion, getSpecialMatrixBuffsByVersion, MATRIX_CRISIS_OPERATIVE } from '../data/matrixBuffs.js';
const BattleVisualizer = defineAsyncComponent(() => import('./BattleVisualizer.vue'));
const BuffTimelineChart = defineAsyncComponent(() => import('./BuffTimelineChart.vue'));
import {
  isShowcaseCoverUrl,
  classifyActionToken,
  parseRotationSheetData,
  parseTextCitationSegments
} from '../core/rotationSheet.js';

const boardEngineReady = ref(false);
let _boardEng = null;
let _boardEnginePromise = null;
let _boardPresetMap = new Map();
let _boardPreloadTimer = null;

const ensureBoardEngineLoaded = () => {
  if (_boardEng) return Promise.resolve(_boardEng);
  if (!_boardEnginePromise) {
    _boardEnginePromise = Promise.all([
      import('../core/core.js'),
      import('../data/presetKeybindRotations.js'),
      import('../core/loadoutStore.js'),
      import('../core/rotationRequirements.js')
    ]).then(([coreMod, presetMod, loadoutMod, reqMod]) => {
      const presets = presetMod?.PRESET_KEYBIND_ROTATIONS || [];
      _boardPresetMap = new Map(presets.map(p => [p.id, p]));
      _boardEng = {
        ...coreMod,
        PRESET_KEYBIND_ROTATIONS: presets,
        peekCharLoadoutState: loadoutMod.peekCharLoadoutState,
        switchCharSlot: loadoutMod.switchCharSlot,
        evaluateRotationRequirements: reqMod.evaluateRotationRequirements,
        isRotationAllowedByFilterMode: reqMod.isRotationAllowedByFilterMode,
        formatRequirementChip: reqMod.formatRequirementChip,
      };
      boardEngineReady.value = true;
      envRefreshTick.value++;
      return _boardEng;
    }).catch((err) => {
      _boardEnginePromise = null;
      console.error('Failed to load board engine', err);
      return null;
    });
  }
  return _boardEnginePromise;
};

const EMPTY_REQ_STATUS = Object.freeze({
  hasRequirements: false,
  hasStrictRequirements: false,
  strictMet: true,
  allMet: true,
  items: [],
  unmetStrict: [],
  unmetSoft: [],
  metItems: [],
  quickSwitchCandidates: []
});

const peekSlotFast = (base) => (_boardEng ? _boardEng.peekCharLoadoutState(base) : (globalStore.charLoadouts?.[base] || null));
const isRotAllowedFast = (r, mode, loadouts, env) => (_boardEng ? _boardEng.isRotationAllowedByFilterMode(r, mode, loadouts, env) : true);
const evalRotReqFast = (rot, loadouts, env) => (_boardEng ? _boardEng.evaluateRotationRequirements(rot, loadouts, env) : EMPTY_REQ_STATUS);
const formatRequirementChip = (item, tFn = t, tDynFn = tDynamic) => (
  (_boardEng && _boardEng.formatRequirementChip) ? _boardEng.formatRequirementChip(item, tFn, tDynFn) : ''
);

const t = inject('t') || ((str) => str);
const tDynamic = inject('tDynamic') || t;

const finalScoreMax = ref(0);
const finalScoreMin = ref(0);
const finalScoreAllNonCrit = ref(0);
const finalScoreP003 = ref(0);
const finalScoreP03 = ref(0);
const finalScoreP97 = ref(0);
const finalScoreP997 = ref(0);
const finalScoreAllCrit = ref(0);
const activeCritTailPct = ref(5);
const globalTraceMax = shallowRef([]);
const globalTraceMin = shallowRef([]);
const computeSupportPlan = ref(null);
const primaryPlanSnapshot = ref(null);
const companionPlanSnapshot = ref(null);
const activeStrategyTab = ref('primary');
const isCalculating = ref(false);
const calcProgress = ref(0);
const elapsedDisplayRef = ref(null);
const engineDepth = ref(0);
const maxTeamsTarget = ref(0);
const optObjective = ref('balanced');
const optObjectiveOptions = [
  { id: 'balanced', icon: '⚖️', label: '最高中位' },
  { id: 'max', icon: '🏆', label: '最高分' }
];
const setOptObjective = (mode) => {
  optObjective.value = mode === 'max' ? 'max' : 'balanced';
  try { localStorage.setItem('ww_opt_objective', optObjective.value); } catch (e) {}
};
const critTailPct = ref(5);
const critTailOptions = [
  { value: 5, label: '5%', range: 'P5 / P95' },
  { value: 3, label: '3%', range: 'P3 / P97' },
  { value: 0.3, label: '0.3%', range: 'P0.3 / P99.7' }
];
const normalizeCritTailPct = (val) => {
  const n = Number(val);
  if (Math.abs(n - 0.3) < 1e-6) return 0.3;
  if (Math.abs(n - 3) < 1e-6) return 3;
  return 5;
};
const setCritTailPct = (val) => {
  critTailPct.value = normalizeCritTailPct(val);
  try { localStorage.setItem('ww_crit_tail_pct', String(critTailPct.value)); } catch (e) {}
};
const formatCritTailRangeLabel = (pct) => {
  const p = normalizeCritTailPct(pct);
  if (p === 0.3) return 'P0.3 / P99.7';
  if (p === 3) return 'P3 / P97';
  return 'P5 / P95';
};
const onlyKeybindRots = ref(false);
const setOnlyKeybindRots = (enabled) => {
  onlyKeybindRots.value = Boolean(enabled);
  try { localStorage.setItem('ww_only_keybind_rots', onlyKeybindRots.value ? '1' : '0'); } catch (e) {}
};
const hasRealKeybind = (r) => {
  if (!r) return false;
  if (r.keybindData && (
    String(r.keybindData.shorthand || '').trim().length > 0 ||
    (Array.isArray(r.keybindData.steps) && r.keybindData.steps.length > 0)
  )) return true;
  if (r.presetKeybindId) {
    if (_boardPresetMap.size > 0) {
      const p = _boardPresetMap.get(r.presetKeybindId);
      return Boolean(p && String(p.shorthand || '').trim().length > 0);
    }
    return true;
  }
  return false;
};
const reverseDiscrepancies = ref([]);
const battleVisualizerRef = ref(null);
const focusedChartTeam = ref(null);
const showReportTextDetails = ref(true);
const buffTimelineDataMap = ref({});
const boardLightboxModal = ref(null);
const brokenGuideImgs = ref(new Set());

const sanitizeBoardUrl = (url) => {
  const s = String(url || '').trim();
  return /^https?:\/\//i.test(s) ? s : '';
};

const markBoardImgBroken = (url) => {
  if (!url) return;
  const next = new Set(brokenGuideImgs.value);
  next.add(url);
  brokenGuideImgs.value = next;
};

const resolveTeamRotAndPreset = (team) => {
  if (!team || !team.c1 || team.rotId === 'generic_fallback') return { rot: null, preset: null };
  const map = dpsDataMap.value || {};
  const rot = (team.rotId && map[team.rotId]) || getAvailableRotations(team)[0] || null;
  const preset = (rot?.presetKeybindId && _boardPresetMap.get(rot.presetKeybindId)) || null;
  return { rot, preset };
};

const getTeamGuideMeta = (team) => {
  const { rot, preset } = resolveTeamRotAndPreset(team);
  if (!rot && !preset) {
    return {
      videoUrl: '', videoTitle: '', simUrl: '', guideImages: [], guideNote: '',
      sheetData: null, hasCheatSheet: false, hasAny: false
    };
  }
  const videoUrl = sanitizeBoardUrl(rot?.videoUrl || preset?.videoUrl);
  const videoTitle = String(rot?.videoTitle || preset?.videoTitle || '').trim();
  const simUrl = sanitizeBoardUrl(rot?.simUrl || preset?.simUrl);
  const rawImgs = (Array.isArray(rot?.guideImages) && rot.guideImages.length > 0)
    ? rot.guideImages
    : (Array.isArray(preset?.guideImages) ? preset.guideImages : []);
  const guideImages = rawImgs
    .map(sanitizeBoardUrl)
    .filter(u => u && !isShowcaseCoverUrl(u) && !brokenGuideImgs.value.has(u));
  const guideNote = String(rot?.guideNote || preset?.guideNote || '').trim();
  const sheetData = parseRotationSheetData(rot || team, preset);
  const hasCheatSheet = Boolean(sheetData && (sheetData.hasSteps || sheetData.guideNote));
  const hasAny = Boolean(videoUrl || simUrl || guideNote || guideImages.length > 0 || hasCheatSheet);
  return { videoUrl, videoTitle, simUrl, guideImages, guideNote, sheetData, hasCheatSheet, hasAny };
};

const openBoardCustomImgModal = (imgUrl, title = 'Guide preview') => {
  if (!imgUrl) return;
  boardLightboxModal.value = {
    src: imgUrl,
    title,
  };
};

const ensureTeamBuffTimeline = async (team, origIdx) => {
  if (buffTimelineDataMap.value[origIdx]) return buffTimelineDataMap.value[origIdx];
  const eng = await ensureBoardEngineLoaded();
  if (!eng) return null;
  const data = eng.buildTeamBuffTimelineData(team, readFreshEnvSettings(), dpsDataMap.value);
  buffTimelineDataMap.value = { ...buffTimelineDataMap.value, [origIdx]: data };
  return data;
};

const onToggleBuffTimeline = (team, origIdx, evt) => {
  if (evt?.target?.open) {
    ensureTeamBuffTimeline(team, origIdx);
  }
};

const handleChartFocusTeamChange = (payload) => {
  if (payload && payload.active) {
    focusedChartTeam.value = {
      teamIndex: payload.teamIndex ?? null,
      team: payload.team || '',
      start: payload.start ?? 0,
      end: payload.end ?? 0
    };
  } else {
    focusedChartTeam.value = null;
  }
};

const clearChartFocusTeam = () => {
  focusedChartTeam.value = null;
  battleVisualizerRef.value?.resetZoom?.();
};

const getTeamEngagedWaves = (team) => {
  if (!team) return { keys: [], legacyIndices: [] };
  if (Array.isArray(team.engagedWaveKeys) && team.engagedWaveKeys.length > 0) {
    return { keys: [...new Set(team.engagedWaveKeys.filter(Boolean))], legacyIndices: [] };
  }
  const eventWaves = [];
  if (Array.isArray(team.transitionEvents)) {
    for (const ev of team.transitionEvents) {
      if (ev?.boss && !eventWaves.includes(ev.boss)) eventWaves.push(ev.boss);
    }
  }
  const reportText = String(team.reportMedian || team.reportMin || team.reportMax || team.report || '');
  const reportMatches = reportText.match(/R\d+-\d+/g) || [];
  for (const w of reportMatches) {
    if (!eventWaves.includes(w)) eventWaves.push(w);
  }
  if (eventWaves.length > 0) {
    return { keys: eventWaves, legacyIndices: [] };
  }
  const legacyIndices = Array.isArray(team.engagedBossIndices)
    ? team.engagedBossIndices.filter(w => Number(w) >= 1)
    : [];
  return { keys: [], legacyIndices };
};

const getTeamWaveRangeLabel = (team) => {
  const { keys, legacyIndices } = getTeamEngagedWaves(team);
  if (keys.length === 1) return keys[0];
  if (keys.length > 1) return `${keys[0]}~${keys[keys.length - 1]}`;
  if (legacyIndices.length === 1) return t('第 {n} 波').replace('{n}', legacyIndices[0]);
  if (legacyIndices.length > 1) return t('第 {n} 波').replace('{n}', `${legacyIndices[0]}~${legacyIndices[legacyIndices.length - 1]}`);
  return '';
};

const hasTeamSimSummary = (team) => {
  return Boolean(team && team.c1 && (Number(team.scoreMin) > 0 || Number(team.scoreMax) > 0 || (team.transitionEvents && team.transitionEvents.length > 0)));
};

const focusTeamReportFromSandbox = (team) => {
  if (!team) return;
  let activeIdx = activeLineups.value.indexOf(team);
  if (activeIdx < 0) {
    activeIdx = activeLineups.value.findIndex(item => item.c1 === team.c1 && item.rotId === team.rotId);
  }
  const focusedByChart = battleVisualizerRef.value?.focusTeamByIndex?.(activeIdx, team.c1);
  if (!focusedByChart) {
    focusedChartTeam.value = {
      teamIndex: activeIdx >= 0 ? activeIdx : null,
      team: team.c1 || '',
      start: 0,
      end: Number(team.duration || 0)
    };
  }
  nextTick(() => {
    document.getElementById('team-report-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
};

const envRefreshTick = ref(0);
const handleEnvOrLoadoutChanged = () => {
  envRefreshTick.value++;
  const envStr = localStorage.getItem('ww_env_global');
  if (envStr) {
    try {
      const parsed = JSON.parse(envStr);
      if (parsed.searchDepth !== undefined) engineDepth.value = parsed.searchDepth;
      if (parsed.maxTeamsTarget !== undefined && Number(parsed.maxTeamsTarget) >= 0) maxTeamsTarget.value = Number(parsed.maxTeamsTarget);
      if (parsed.optObjective !== undefined) optObjective.value = parsed.optObjective === 'max' ? 'max' : 'balanced';
    } catch (e) {}
  }
  try {
    const savedObj = localStorage.getItem('ww_opt_objective');
    if (savedObj) optObjective.value = savedObj.replace(/^"|"$/g, '') === 'max' ? 'max' : 'balanced';
  } catch (e) {}
  try {
    const savedTail = localStorage.getItem('ww_crit_tail_pct');
    if (savedTail !== null && savedTail !== '') critTailPct.value = normalizeCritTailPct(savedTail);
  } catch (e) {}
  try {
    const savedKb = localStorage.getItem('ww_only_keybind_rots');
    if (savedKb !== null) onlyKeybindRots.value = savedKb === '1' || savedKb === 'true';
  } catch (e) {}
};

const isMobileStaminaExpanded = ref(false);

// 漂泊者屬性設定與二次確認彈窗
const ROVER_VARIANTS = ['光主', '暗主', '風主', '雷主', '火主', '冰主'];
const getBaseChar = (n) => ROVER_VARIANTS.includes(n) ? '漂泊者' : n;

const showRoverSelectModal = ref(false);
const pendingRoverDrop = ref(null);

const onCharDragStart = (charName, event) => { 
    event.dataTransfer.effectAllowed = 'copy'; 
    event.dataTransfer.setData('text/plain', charName); 
};

const handleRoverSelection = (selectedRover) => { 
    if (pendingRoverDrop.value) { 
        const { team, slotKey } = pendingRoverDrop.value;
        if (isDuplicateInTeam(team, slotKey, selectedRover)) {
            pushToast(t('⚠️ 隊伍中不能包含重複的角色！'), 'warning');
        } else if (isExhausted(selectedRover, team[slotKey])) {
            pushToast(t('⚠️ 該角色剩餘耐力不足，無法繼續編入隊伍！'), 'warning');
        } else {
            team[slotKey] = selectedRover; 
            onCharacterChange(team); 
            const tIdx = globalStore.savedLineups.indexOf(team);
            if (tIdx >= 0) pushToast(t('✅ {char} 已填入 #{n}').replace('{char}', t(selectedRover)).replace('{n}', tIdx + 1), 'success', 1800);
        }
    } 
    showRoverSelectModal.value = false; 
    pendingRoverDrop.value = null; 
};

const cancelRoverSelection = () => { 
    showRoverSelectModal.value = false; 
    pendingRoverDrop.value = null; 
};

const onCharDrop = (team, slotKey, event) => {
    let charName = event.dataTransfer.getData('text/plain');
    if (!charName) return; 
    charName = charName.trim();
    if (charName === '漂泊者' || charName.includes('漂泊者') || charName.includes('Rover') || ROVER_VARIANTS.includes(charName)) {
        if (isDuplicateInTeam(team, slotKey, '漂泊者')) {
            pushToast(t('⚠️ 隊伍中不能包含重複的角色！'), 'warning');
            return;
        }
        if (isExhausted('漂泊者', team[slotKey])) {
            pushToast(t('⚠️ 該角色剩餘耐力不足，無法繼續編入隊伍！'), 'warning');
            return;
        }
        pendingRoverDrop.value = { team, slotKey }; 
        showRoverSelectModal.value = true;
    } else {
        if (isDuplicateInTeam(team, slotKey, charName)) {
            pushToast(t('⚠️ 隊伍中不能包含重複的角色！'), 'warning');
            return;
        }
        if (isExhausted(charName, team[slotKey])) {
            pushToast(t('⚠️ 該角色剩餘耐力不足，無法繼續編入隊伍！'), 'warning');
            return;
        }
        team[slotKey] = charName; 
        onCharacterChange(team); 
    }
};

const quickAssignCharFromStamina = (charName) => {
    const cleanName = String(charName || '').trim();
    if (!cleanName) return;
    const isRover = cleanName === '漂泊者' || cleanName.includes('漂泊者') || cleanName.includes('Rover') || ROVER_VARIANTS.includes(cleanName);
    const checkKey = isRover ? '漂泊者' : cleanName;
    if (isExhausted(checkKey, '')) {
        pushToast(t('⚠️ 該角色剩餘耐力不足，無法繼續編入隊伍！'), 'warning');
        return;
    }

    let targetTeam = null;
    let targetSlot = '';
    for (const tm of globalStore.savedLineups) {
        for (const sKey of ['c1', 'c2', 'c3']) {
            if (!tm[sKey] && !isDuplicateInTeam(tm, sKey, checkKey)) {
                targetTeam = tm;
                targetSlot = sKey;
                break;
            }
        }
        if (targetTeam) break;
    }

    if (!targetTeam) {
        globalStore.savedLineups.push({
            c1: '', c2: '', c3: '', rotId: '', score: '', inputMode: 'score',
            endBoss: 'R1-1', endHpPct: null, scoreMax: 0, scoreMedian: 0, scoreMin: 0,
            reportMax: '', reportMedian: '', reportMin: '',
            transitionEvents: [], rotationStateSummary: null, strategicSummary: null
        });
        targetTeam = globalStore.savedLineups[globalStore.savedLineups.length - 1];
        targetSlot = 'c1';
    }

    if (isRover) {
        pendingRoverDrop.value = { team: targetTeam, slotKey: targetSlot };
        showRoverSelectModal.value = true;
        return;
    }

    targetTeam[targetSlot] = cleanName;
    onCharacterChange(targetTeam);
    const teamIdx = globalStore.savedLineups.indexOf(targetTeam);
    pushToast(t('✅ {char} 已填入 #{n}').replace('{char}', t(cleanName)).replace('{n}', (teamIdx >= 0 ? teamIdx : 0) + 1), 'success', 1800);
};

// 耐力管理彈窗與數值控制 (1~3 次)
const showStaminaModal = ref(false);
const staminaSearchQuery = ref('');
const customStaminaMap = ref({});
const multiUseChars = ['維里奈', '守岸人', '白芷', '卜靈', '莫寧', '穗穗', '莉莉', '露希爾'];

const activeCrisisOperative = computed(() => MATRIX_CRISIS_OPERATIVE['4.0'] || '');

const getDefaultMaxUse = (charName) => {
  const baseName = getBaseChar(charName);
  if (charData[baseName]?.isCustom) {
    return Math.min(3, Math.max(1, Number(charData[baseName].max) || 1));
  }
  const crisisOp = MATRIX_CRISIS_OPERATIVE['4.0'];
  return (multiUseChars.includes(baseName) || baseName === crisisOp) ? 2 : 1;
};

const getCharMaxUse = (charName) => {
  if (!charName) return 1;
  const baseName = getBaseChar(charName);
  if (customStaminaMap.value[baseName] !== undefined) return customStaminaMap.value[baseName];
  return getDefaultMaxUse(baseName);
};

const isStaminaModified = (charName) => {
  const baseName = getBaseChar(charName);
  return customStaminaMap.value[baseName] !== undefined && customStaminaMap.value[baseName] !== getDefaultMaxUse(baseName);
};

const setCharStamina = (charName, targetValue) => {
  const baseName = getBaseChar(charName);
  const val = Math.min(3, Math.max(1, targetValue));
  const defaultVal = getDefaultMaxUse(baseName);
  
  if (val === defaultVal) {
    delete customStaminaMap.value[baseName];
  } else {
    customStaminaMap.value[baseName] = val;
  }

  if (charData[baseName]?.isCustom) {
    charData[baseName].max = val;
  }
  localStorage.setItem('ww_char_stamina_bytes', JSON.stringify(customStaminaMap.value));
};

const resetAllStaminaToDefault = () => {
  if (confirm(t('確定要將所有角色的耐力上限恢復為預設值嗎？'))) {
    customStaminaMap.value = {};
    localStorage.removeItem('ww_char_stamina_bytes');
  }
};

const handleTeamBoardKeydown = (e) => {
  if (e.key !== 'Escape') return;
  if (boardLightboxModal.value) {
    boardLightboxModal.value = null;
    return;
  }
  if (showRoverSelectModal.value) {
    showRoverSelectModal.value = false;
    return;
  }
  if (showStaminaModal.value) {
    showStaminaModal.value = false;
  }
};

onMounted(() => {
  ensureDpsDataLoaded();
  try {
    const savedStamina = JSON.parse(localStorage.getItem('ww_char_stamina_bytes') || '{}');
    customStaminaMap.value = savedStamina;
    Object.keys(savedStamina).forEach(bName => {
      if (charData[bName]?.isCustom) charData[bName].max = savedStamina[bName];
    });
  } catch (e) {}

  const savedV4 = localStorage.getItem('ww_saved_lineups_v4');
  if (savedV4) {
    try {
      const parsed = JSON.parse(savedV4);
      if (parsed && parsed.length > 0) globalStore.savedLineups.splice(0, globalStore.savedLineups.length, ...parsed);
    } catch (e) {}
  } else {
    for (let i = 0; i < 3; i++) addTeam();
  }
  
  const envStr = localStorage.getItem('ww_env_global');
  if (envStr) {
    try {
      const parsed = JSON.parse(envStr);
      if (parsed.searchDepth !== undefined) engineDepth.value = parsed.searchDepth;
      if (parsed.maxTeamsTarget !== undefined && Number(parsed.maxTeamsTarget) >= 0) maxTeamsTarget.value = Number(parsed.maxTeamsTarget);
      if (parsed.optObjective !== undefined) optObjective.value = parsed.optObjective === 'max' ? 'max' : 'balanced';
    } catch (e) {}
  }
  try {
    const savedObj = localStorage.getItem('ww_opt_objective');
    if (savedObj) optObjective.value = savedObj.replace(/^"|"$/g, '') === 'max' ? 'max' : 'balanced';
  } catch (e) {}
  try {
    const savedTail = localStorage.getItem('ww_crit_tail_pct');
    if (savedTail !== null && savedTail !== '') critTailPct.value = normalizeCritTailPct(savedTail);
  } catch (e) {}
  try {
    const savedKb = localStorage.getItem('ww_only_keybind_rots');
    if (savedKb !== null) onlyKeybindRots.value = savedKb === '1' || savedKb === 'true';
  } catch (e) {}

  window.addEventListener('ww-env-updated', handleEnvOrLoadoutChanged);
  window.addEventListener('ww-loadout-updated', handleEnvOrLoadoutChanged);
  window.addEventListener('keydown', handleTeamBoardKeydown);
  if (globalStore.savedLineups.some(t => t && t.c1)) {
    _boardPreloadTimer = setTimeout(() => {
      _boardPreloadTimer = null;
      ensureBoardEngineLoaded();
    }, 120);
  }
});

onUnmounted(() => {
  if (_boardPreloadTimer !== null) {
    clearTimeout(_boardPreloadTimer);
    _boardPreloadTimer = null;
  }
  stopCalcStopwatch();
  window.removeEventListener('ww-env-updated', handleEnvOrLoadoutChanged);
  window.removeEventListener('ww-loadout-updated', handleEnvOrLoadoutChanged);
  window.removeEventListener('keydown', handleTeamBoardKeydown);
  buffTimelineDataMap.value = {};
  boardLightboxModal.value = null;
});

// 出戰次數計算（含算力支援棄置占用）
const burnedCharSet = computed(() => {
  const s = new Set();
  const list = computeSupportPlan.value?.burnedChars || [];
  list.forEach(c => { if (c) s.add(getBaseChar(c)); });
  return s;
});

const usedCounts = computed(() => {
  const counts = {};
  globalStore.savedLineups.forEach(team => { 
    if (team.c1) counts[getBaseChar(team.c1)] = (counts[getBaseChar(team.c1)] || 0) + 1;
    if (team.c2) counts[getBaseChar(team.c2)] = (counts[getBaseChar(team.c2)] || 0) + 1;
    if (team.c3) counts[getBaseChar(team.c3)] = (counts[getBaseChar(team.c3)] || 0) + 1;
  }); 
  return counts;
});

const isExhausted = (charName, currentSlotChar) => { 
  if (!charName) return false;
  const baseName = getBaseChar(charName); 
  const currentBase = currentSlotChar ? getBaseChar(currentSlotChar) : null;
  if (baseName === currentBase) return false; 
  if (burnedCharSet.value.has(baseName)) return true;
  return (usedCounts.value[baseName] || 0) >= getCharMaxUse(baseName); 
};

const isDuplicateInTeam = (team, slotKey, charName) => {
  if (!charName || !team) return false;
  const targetBase = getBaseChar(charName);
  return ['c1', 'c2', 'c3'].some(k => k !== slotKey && team[k] && getBaseChar(team[k]) === targetBase);
};

const isSlotOptionDisabled = (team, slotKey, charName) => {
  return isExhausted(charName, team[slotKey]) || isDuplicateInTeam(team, slotKey, charName);
};

const ownedCharactersList = computed(() => {
    let list = [];
    let roverCfg = null;
    try {
        roverCfg = JSON.parse(localStorage.getItem('ww_rover_config') || 'null');
    } catch (e) {}

    characterOrder.forEach(c => { 
        if (globalStore.ownedCharacters.has(c)) { 
            if (c === '漂泊者') { 
                ROVER_VARIANTS.forEach(rName => {
                    if (roverCfg && roverCfg[rName]) {
                        if (roverCfg[rName].enabled) list.push(rName);
                    } else if (['光主', '暗主', '風主', '雷主'].includes(rName)) {
                        list.push(rName);
                    }
                });
            } else { 
                list.push(c); 
            } 
        } 
    });
    return list;
});

const ownedRoverList = computed(() => ownedCharactersList.value.filter(c => ROVER_VARIANTS.includes(c)));

const staminaStats = computed(() => {
  const _ = customStaminaMap.value;
  const _env = envSettingsComputed.value;
  let surv = [], dps = []; 
  let survReadyCount = 0, dpsReadyCount = 0;
  const processedBases = new Set();
  
  ownedCharactersList.value.forEach(c => {
    const baseC = getBaseChar(c);
    if (processedBases.has(baseC)) return; 
    processedBases.add(baseC);
    
    const max = getCharMaxUse(baseC); 
    const rem = max - (usedCounts.value[baseC] || 0);
    const isMod = isStaminaModified(baseC);
    const charDataObj = { name: baseC, rem, max, isMod };
    
    if (max > 1) {
      surv.push(charDataObj);
      if (rem > 0) survReadyCount++;
    } else {
      dps.push(charDataObj);
      if (rem > 0) dpsReadyCount++;
    }
  });
  
  const sorter = (a, b) => (b.rem > 0) - (a.rem > 0);
  surv.sort(sorter); 
  dps.sort(sorter); 
  return { surv, dps, survReadyCount, dpsReadyCount };
});

const modalFilteredCharacters = computed(() => {
  const q = staminaSearchQuery.value.trim().toLowerCase();
  const list = [];
  const processed = new Set();
  
  characterOrder.forEach(c => {
    const base = getBaseChar(c);
    if (processed.has(base)) return;
    processed.add(base);
    if (!q || base.toLowerCase().includes(q) || t(base).toLowerCase().includes(q)) {
      list.push({
        name: base,
        currentMax: getCharMaxUse(base),
        defaultMax: getDefaultMaxUse(base),
        isMod: isStaminaModified(base),
        isCrisisOp: base === activeCrisisOperative.value
      });
    }
  });
  return list;
});

const rotationsByTeamKey = computed(() => {
    const map = new Map();
    const allRots = Object.values(dpsDataMap.value || {});
    for (let i = 0; i < allRots.length; i++) {
        const r = allRots[i];
        if (!r || !r.c1 || !globalStore.activeDiffs.has(r.diff) || globalStore.disabledRots.has(r.id)) continue;
        const key = [r.c1, r.c2, r.c3].filter(Boolean).sort().join('|');
        let list = map.get(key);
        if (!list) {
            list = [];
            map.set(key, list);
        }
        list.push(r);
    }
    for (const list of map.values()) {
        if (list.length > 1) list.sort((a, b) => b.dps - a.dps);
    }
    return map;
});

const getAvailableRotations = (team) => {
    if (!team || !team.c1) return [];
    const key = [team.c1, team.c2, team.c3].filter(Boolean).sort().join('|');
    const list = rotationsByTeamKey.value.get(key) || [];
    const mode = globalStore.rotReqFilterMode || 'strict';
    const env = envSettingsComputed.value || {};
    const filtered = list.filter(r =>
        r.id === team.rotId || isRotAllowedFast(r, mode, globalStore.charLoadouts, env)
    );
    if (filtered.length <= 1) return filtered;
    return [...filtered].sort((a, b) => {
        const aAllowed = isRotAllowedFast(a, mode, globalStore.charLoadouts, env) ? 1 : 0;
        const bAllowed = isRotAllowedFast(b, mode, globalStore.charLoadouts, env) ? 1 : 0;
        if (aAllowed !== bAllowed) return bAllowed - aAllowed;
        const aExact = a.c1 === team.c1 ? 1 : 0;
        const bExact = b.c1 === team.c1 ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
        return b.dps - a.dps;
    });
};

const formatDualModeLabel = (mode) => t({
    zhenxie: '震諧',
    jixie: '集諧',
    jubeo: '聚爆',
    jubao: '聚爆',
    shuangjian: '霜漸',
    echo: '聲骸',
    concerto: '同奏',
    dianci: '電磁'
}[mode] || mode);

const formatPhaseLabel = (phase) => t({
    opener: '啟動軸',
    loop: '循環軸',
    switch_residual: '轉火接駁'
}[phase] || phase);

const getDiffText = (diffEmoji) => ({ '⚠️': t('極難'), '⭐': t('進階'), '🔵': t('中等'), '🟩': t('輕鬆'), '🧩': t('特化') }[diffEmoji] || t('未知'));

const onCharacterChange = (team) => { 
    ensureBoardEngineLoaded();
    const matches = getAvailableRotations(team);
    const mode = globalStore.rotReqFilterMode || 'strict';
    const env = envSettingsComputed.value || {};
    const bestAllowed = matches.find(r => isRotAllowedFast(r, mode, globalStore.charLoadouts, env));
    team.rotId = (bestAllowed || matches[0]) ? (bestAllowed || matches[0]).id : 'generic_fallback'; 
};

const envSettingsComputed = computed(() => {
    const _t = envRefreshTick.value;
    try {
        const envStr = localStorage.getItem('ww_env_global');
        const parsed = envStr ? JSON.parse(envStr) : undefined;
        if (parsed && typeof parsed === 'object') delete parsed.matrixContext;
        return parsed;
    } catch (e) {
        return undefined;
    }
});

const getEnvSettings = () => envSettingsComputed.value;

const readFreshEnvSettings = () => {
    try {
        const envStr = localStorage.getItem('ww_env_global');
        if (envStr) {
            const parsed = JSON.parse(envStr) || {};
            if (parsed && typeof parsed === 'object') {
                delete parsed.matrixContext;
                if (parsed.critTailPct === undefined) parsed.critTailPct = critTailPct.value;
            }
            return parsed;
        }
    } catch (e) {}
    const fb = { ...(envSettingsComputed.value || {}), critTailPct: critTailPct.value };
    delete fb.matrixContext;
    return fb;
};

const EMPTY_ROT_META = Object.freeze({ baseDps: '0.00', effDps: '0.00', isModified: false, matrixName: '', matrixMult: 1.0, rcBadges: [], dualModeBadges: [] });

const rotMetaCache = computed(() => {
    const _t = envRefreshTick.value;
    const _engReady = boardEngineReady.value;
    const _l = globalStore.charLoadouts;
    const _cr = globalStore.charCritRates;
    const _d = dpsDataMap.value;
    const env = envSettingsComputed.value || {};
    const cache = new Map();
    return (rot, teamOverride = null) => {
        if (!rot || !rot.c1) return EMPTY_ROT_META;
        const forcedId = teamOverride?.forcedMatrixBuffId || '';
        const appliedId = teamOverride?.appliedMatrixBuff?.buffId || '';
        const dualSig = teamOverride?.appliedDualModes ? JSON.stringify(teamOverride.appliedDualModes) : '';
        const cacheKey = `${rot.id}|${forcedId}|${appliedId}|${dualSig}|${_engReady ? 1 : 0}`;
        const hit = cache.get(cacheKey);
        if (hit) return hit;

        const baseDpsNum = parseFloat(rot.rawDps || rot.dps) || 0;
        const rcBadges = [rot.c1, rot.c2, rot.c3].filter(Boolean).map(c => {
            const b = getBaseChar(c);
            const st = peekSlotFast(b);
            const idx = st?.activeSlot === 1 ? 1 : 0;
            return { char: c, rc: Number(st?.slots?.[idx]?.rc || 0), slot: idx + 1 };
        });

        if (!_boardEng) {
            const baseStr = baseDpsNum.toFixed(2);
            const fastMeta = {
                baseDps: baseStr,
                effDps: baseStr,
                isModified: rcBadges.some(b => b.rc > 0),
                matrixName: '',
                matrixMult: 1.0,
                rcBadges,
                dualModeBadges: []
            };
            cache.set(cacheKey, fastMeta);
            return fastMeta;
        }

        const effectiveBuffId = teamOverride?.forcedMatrixBuffId || env.matrixBuffId || 'auto';
        const res = _boardEng.resolveTeamEffectiveInputs(
            { ...rot, forcedMatrixBuffId: teamOverride?.forcedMatrixBuffId || null, matrixBuffId: effectiveBuffId },
            { ...env, matrixBuffId: effectiveBuffId, _skipStackSnapshots: true, _skipOpenerGrid: true }
        );
        const effTeam = {
            ...rot,
            gridData: res.gridData,
            firstGridData: res.firstGridData,
            baseCritRates: res.baseCritRates
        };
        const effDpsNum = _boardEng.applyMonteCarloDps(effTeam, env, 'expected', res.loopBaseDps);
        const dualModes = teamOverride?.appliedDualModes || res.appliedDualModes || {};
        const dualModeBadges = Object.entries(dualModes).map(([char, mode]) => ({ char, mode }));
        const isApplicableMatBuff = Boolean(
            res.appliedMatrixBuff
            && res.appliedMatrixBuff.buffId !== 'none'
            && res.appliedMatrixBuff.eligible !== false
            && !res.appliedMatrixBuff.notApplicable
        );
        const matrixName = isApplicableMatBuff
            ? `${t(res.appliedMatrixBuff.name)} (x${res.matrixMult.toFixed(2)})`
            : '';
        const meta = {
            baseDps: baseDpsNum.toFixed(2),
            effDps: effDpsNum.toFixed(2),
            isModified: Math.abs(effDpsNum - baseDpsNum) >= 0.02 || Boolean(matrixName) || rcBadges.some(b => b.rc > 0),
            matrixName,
            matrixMult: res.matrixMult || 1.0,
            rcBadges,
            dualModeBadges
        };
        cache.set(cacheKey, meta);
        return meta;
    };
});

const getRotEffectiveMeta = (rot, teamOverride = null) => rotMetaCache.value(rot, teamOverride);

const getTeamActiveRotMeta = (team) => {
    if (!team || !team.c1) return null;
    const rot = (dpsDataMap.value || {})[team.rotId] || getAvailableRotations(team)[0];
    if (rot) return rotMetaCache.value(rot, team);
    const _l = globalStore.charLoadouts;
    const rcBadges = [team.c1, team.c2, team.c3].filter(Boolean).map(c => {
        const b = getBaseChar(c);
        const st = peekSlotFast(b);
        const idx = st?.activeSlot === 1 ? 1 : 0;
        return { char: c, rc: Number(st?.slots?.[idx]?.rc || 0), slot: idx + 1 };
    });
    return { baseDps: '0.00', effDps: '0.00', isModified: true, matrixName: '', matrixMult: 1.0, rcBadges, dualModeBadges: [] };
};

const teamActiveMetaList = computed(() => globalStore.savedLineups.map(team => getTeamActiveRotMeta(team)));
const getTeamSlotRcBadge = (teamIndex, charName) => {
    if (!charName) return null;
    const list = teamActiveMetaList.value[teamIndex]?.rcBadges || [];
    return list.find(b => b.char === charName) || null;
};
const activeLineups = computed(() => globalStore.savedLineups.filter(t => t.c1 && t.c1 !== ''));

let activeCalcTimer = null;
const stopCalcStopwatch = () => {
    if (activeCalcTimer !== null) {
        clearInterval(activeCalcTimer);
        activeCalcTimer = null;
    }
};

const startCalcStopwatch = () => {
    stopCalcStopwatch();
    const t0 = performance.now();
    nextTick(() => {
        if (elapsedDisplayRef.value) elapsedDisplayRef.value.textContent = '0.0s';
    });
    activeCalcTimer = setInterval(() => {
        if (elapsedDisplayRef.value) {
            elapsedDisplayRef.value.textContent = ((performance.now() - t0) / 1000).toFixed(1) + 's';
        }
    }, 100);
    return activeCalcTimer;
};

const rotReqStatusCache = computed(() => {
    const _t = envRefreshTick.value;
    const _engReady = boardEngineReady.value;
    const _l = globalStore.charLoadouts;
    const _d = dpsDataMap.value;
    const env = envSettingsComputed.value || {};
    const cache = new Map();
    return (rot) => {
        if (!rot || !rot.c1 || !_boardEng) return EMPTY_REQ_STATUS;
        const k = rot.id || `${rot.c1}|${rot.c2 || ''}|${rot.c3 || ''}|${rot.rot || ''}`;
        if (cache.has(k)) return cache.get(k);
        const res = evalRotReqFast(rot, _l, env);
        cache.set(k, res);
        return res;
    };
});

const getRotReqStatus = (rot) => rotReqStatusCache.value(rot);

const handleQuickSwitchSlotForReq = async (charName, loadoutKey, targetSlotIdx) => {
    const eng = await ensureBoardEngineLoaded();
    if (!eng) return;
    eng.switchCharSlot(loadoutKey, targetSlotIdx);
    pushToast(
        t('✅ 已將 {char} 切換至槽位 {n}，排軸條件已更新！')
            .replace('{char}', t(charName))
            .replace('{n}', String(targetSlotIdx + 1)),
        'success',
        2200
    );
};

const getRotReqChipClass = (item) => {
    if (item.met) return 'bg-emerald-950/60 border-emerald-500/45 text-emerald-300';
    if (item.strict) return 'bg-rose-950/75 border-rose-500/55 text-rose-200 font-bold';
    return 'bg-amber-950/65 border-amber-500/50 text-amber-200';
};

const teamActiveReqStatusList = computed(() => globalStore.savedLineups.map(team => {
    if (!team || !team.c1) return null;
    const rot = (dpsDataMap.value || {})[team.rotId] || getAvailableRotations(team)[0] || null;
    return rot ? getRotReqStatus(rot) : null;
}));

const reqFilterModeOptions = [
    { id: 'strict', icon: '🔒', label: '硬性條件' },
    { id: 'all', icon: '🛡️', label: '含建議全達標' },
    { id: 'off', icon: '🔓', label: '不限條件' }
];

const autoBuildPoolStats = computed(() => {
    const _t = envRefreshTick.value;
    const _engReady = boardEngineReady.value;
    const _l = globalStore.charLoadouts;
    const onlyKb = onlyKeybindRots.value;
    const autoBuildMode = globalStore.rotReqFilterMode === 'all' ? 'all' : 'strict';
    const env = envSettingsComputed.value || {};
    const rawEligibleBase = Object.values(dpsDataMap.value || {}).filter(r =>
        globalStore.ownedCharacters.has(getBaseChar(r.c1)) &&
        globalStore.ownedCharacters.has(getBaseChar(r.c2)) &&
        globalStore.ownedCharacters.has(getBaseChar(r.c3)) &&
        globalStore.activeDiffs.has(r.diff) &&
        !globalStore.disabledRots.has(r.id)
    );
    const basePool = onlyKb ? rawEligibleBase.filter(hasRealKeybind) : rawEligibleBase;
    const passedRots = [];
    const excludedRots = [];
    for (const r of basePool) {
        if (isRotAllowedFast(r, autoBuildMode, _l, env)) {
            passedRots.push(r);
        } else {
            excludedRots.push({ rot: r, status: getRotReqStatus(r) });
        }
    }
    excludedRots.sort((a, b) => (b.rot.dps || 0) - (a.rot.dps || 0));
    return {
        totalEligibleBase: basePool.length,
        rawEligibleBaseCount: rawEligibleBase.length,
        keybindFilteredOutCount: rawEligibleBase.length - basePool.length,
        passedRots,
        excludedRots
    };
});

const getRotationOptionText = (rot) => {
    const meta = getRotEffectiveMeta(rot);
    const reqStatus = getRotReqStatus(rot);
    const reqPrefix = !reqStatus.strictMet
        ? `🔒[${t('未達條件')}] `
        : (!reqStatus.allMet
            ? `⚠️[${t('建議未達')}] `
            : (reqStatus.hasStrictRequirements ? `✓[${t('條件達標')}] ` : ''));
    return `${reqPrefix}${tDynamic(rot.rot)} (${getDiffText(rot.diff)}) | ${meta.isModified ? `⚡${t('實效')} ${meta.effDps}w (${t('基礎')} ${rot.dps}w)` : `${rot.dps}w`}`;
};

const applyPlanToBoardState = (plan, activeTeams = null, includeTeamScore = false) => {
    if (!plan) return;
    globalStore.savedLineups.splice(0, globalStore.savedLineups.length);
    (plan.optimizedTeams || []).forEach((team, idx) => {
        const orig = activeTeams
            ? ((team.index !== undefined && activeTeams[team.index]) ? activeTeams[team.index] : (activeTeams[idx] || {}))
            : {};
        const forcedId = team.forcedMatrixBuffId || orig.forcedMatrixBuffId || null;
        globalStore.savedLineups.push({
            c1: team.c1, c2: team.c2, c3: team.c3, rotId: team.rotId,
            score: activeTeams ? (includeTeamScore ? (team.scoreInput || team.score || orig.score || '') : (orig.score || '')) : (team.scoreInput || ''),
            inputMode: orig.inputMode || 'score',
            endBoss: orig.endBoss || 'R1-1',
            endHpPct: orig.endHpPct ?? null,
            scoreMax: team.scoreMax, scoreMedian: team.scoreMedian, scoreMin: team.scoreMin,
            scoreAllNonCrit: team.scoreAllNonCrit || 0, scoreP003: team.scoreP003 || 0,
            scoreP03: team.scoreP03 || 0, scoreP97: team.scoreP97 || 0,
            scoreP997: team.scoreP997 || 0, scoreAllCrit: team.scoreAllCrit || 0,
            reportMax: team.reportMax, reportMedian: team.reportMedian, reportMin: team.reportMin, duration: team.duration,
            forcedMatrixBuffId: forcedId,
            matrixBuffId: forcedId,
            appliedMatrixBuff: team.appliedMatrixBuff || null,
            appliedDualModes: team.appliedDualModes || null,
            isComputeSupport: Boolean(team.isComputeSupport || forcedId === 'buff_38'),
            burnedChars: Array.isArray(team.burnedChars) ? [...team.burnedChars] : [],
            transitionEvents: markRaw(team.transitionEvents || []),
            rotationStateSummary: team.rotationStateSummary ? markRaw(team.rotationStateSummary) : null,
            strategicSummary: team.strategicSummary ? markRaw(team.strategicSummary) : null,
            engagedBossIndices: Array.isArray(team.engagedBossIndices) ? [...team.engagedBossIndices] : [],
            engagedWaveKeys: Array.isArray(team.engagedWaveKeys) ? [...team.engagedWaveKeys] : [],
            majorOutputStacks: team.majorOutputStacks?.length ? markRaw(team.majorOutputStacks) : [],
            stackReportText: team.stackReportText || ''
        });
    });
    finalScoreMax.value = plan.finalScoreMax;
    finalScoreMin.value = plan.finalScoreMin;
    finalScoreAllNonCrit.value = plan.finalScoreAllNonCrit || 0;
    finalScoreP003.value = plan.finalScoreP003 || 0;
    finalScoreP03.value = plan.finalScoreP03 || 0;
    finalScoreP97.value = plan.finalScoreP97 || 0;
    finalScoreP997.value = plan.finalScoreP997 || 0;
    finalScoreAllCrit.value = plan.finalScoreAllCrit || 0;
    activeCritTailPct.value = normalizeCritTailPct(plan.critTailPct ?? critTailPct.value);
    computeSupportPlan.value = plan.computeSupportPlan || null;
    focusedChartTeam.value = null;
    buffTimelineDataMap.value = {};
    globalTraceMax.value = markRaw(plan.globalTraceMax || []);
    globalTraceMin.value = markRaw(plan.globalTraceMin || []);
    try { localStorage.setItem('ww_saved_lineups_v4', JSON.stringify(globalStore.savedLineups)); } catch (e) {}
};

const commitSimulationResult = (result, activeTeams = null, includeTeamScore = false) => {
    primaryPlanSnapshot.value = result.companionPlan ? result : null;
    companionPlanSnapshot.value = result.companionPlan || null;
    activeStrategyTab.value = 'primary';
    applyPlanToBoardState(result, activeTeams, includeTeamScore);
};

const switchDualStrategyPlan = (targetTab) => {
    const plan = targetTab === 'companion' ? companionPlanSnapshot.value : primaryPlanSnapshot.value;
    if (!plan) return;
    activeStrategyTab.value = targetTab;
    applyPlanToBoardState(plan, null, false);
};

const handleAutoBuild = async () => {
    const eng = await ensureBoardEngineLoaded();
    if (!eng) return;
    const env = readFreshEnvSettings();
    const autoBuildMode = globalStore.rotReqFilterMode === 'all' ? 'all' : 'strict';
    const basePool = Object.values(dpsDataMap.value || {}).filter(r =>
        globalStore.ownedCharacters.has(getBaseChar(r.c1)) &&
        globalStore.ownedCharacters.has(getBaseChar(r.c2)) &&
        globalStore.ownedCharacters.has(getBaseChar(r.c3)) &&
        globalStore.activeDiffs.has(r.diff) &&
        !globalStore.disabledRots.has(r.id) &&
        (!onlyKeybindRots.value || hasRealKeybind(r))
    );
    if (basePool.length === 0) {
        return pushToast(
            onlyKeybindRots.value
                ? t('⚠️ 沒有符合條件的真實鍵位排軸！請關閉「僅真實鍵位軸」或確認角色與難度篩選。')
                : t('⚠️ 沒有符合條件的排軸！請確認您擁有的角色與難度篩選。'),
            'warning',
            3500
        );
    }
    const availableRots = basePool.filter(r => eng.isRotationAllowedByFilterMode(r, autoBuildMode, globalStore.charLoadouts, env));
    if (availableRots.length === 0) return pushToast(t('⚠️ 所有候選排軸皆未達特定要求，請調整角色配置後再自動編隊！'), 'warning', 3800);
    
    const charMaxUses = {};
    ownedCharactersList.value.forEach(c => { 
        const base = getBaseChar(c); 
        charMaxUses[c] = getCharMaxUse(base, env); 
        charMaxUses[base] = charMaxUses[c]; 
    });

    env.searchDepth = engineDepth.value;
    env.autoBuildReqMode = autoBuildMode;
    env.optObjective = optObjective.value === 'max' ? 'max' : 'balanced';
    env.critTailPct = critTailPct.value;
    env.charLoadouts = globalStore.charLoadouts;
    isCalculating.value = true; 
    calcProgress.value = 0; 
    startCalcStopwatch();
    reverseDiscrepancies.value = [];
    let result;
    try {
        result = await eng.autoBuildMaxDpsTeams(availableRots, charMaxUses, env, globalStore.customStatsMap, maxTeamsTarget.value, engineDepth.value, (current, total) => { calcProgress.value = Math.floor((current / total) * 100); });
    } finally {
        stopCalcStopwatch();
        isCalculating.value = false;
    }
    if (result.status === 'success') {
        commitSimulationResult(result, null, false);
        nextTick(() => { document.getElementById('battle-report-node')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    } else { pushToast(t('❌ 運算失敗：') + result.message, 'error', 4000); }
};

const handleReverseInfer = async () => {
    const eng = await ensureBoardEngineLoaded();
    if (!eng) return;
    const revEnv = readFreshEnvSettings();
    const allRotsUnfiltered = Object.values(dpsDataMap.value || {});
    const charMaxUses = {};
    ownedCharactersList.value.forEach(c => { 
        const base = getBaseChar(c); 
        charMaxUses[c] = getCharMaxUse(base, revEnv); 
        charMaxUses[base] = charMaxUses[c]; 
    });

    const currentTeams = JSON.parse(JSON.stringify(globalStore.savedLineups));
    const activeTeams = currentTeams.filter(t => t.c1 !== '');
    if (activeTeams.length === 0) return pushToast(t('⚠️ 沙盤為空，沒有隊伍可以進行反推！'), 'warning');
    isCalculating.value = true; 
    calcProgress.value = 0; 
    startCalcStopwatch();
    reverseDiscrepancies.value = [];
    let result;
    try {
        revEnv.critTailPct = critTailPct.value;
        result = await eng.reverseInferAndOptimize(currentTeams, allRotsUnfiltered, charMaxUses, revEnv, globalStore.customStatsMap, (current, total) => { calcProgress.value = Math.floor((current / total) * 100); });
    } finally {
        stopCalcStopwatch();
        isCalculating.value = false;
    }
    if (result.status === 'success') {
        reverseDiscrepancies.value = result.discrepancies || [];
        commitSimulationResult(result, activeTeams, true);
        nextTick(() => { document.getElementById('battle-report-node')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    } else { pushToast(t('❌ 運算失敗：') + result.message, 'error', 4000); }
};

const matrixBuffOptions = computed(() => {
    const _t = envRefreshTick.value;
    return [...getMatrixBuffsByVersion('4.0'), ...getSpecialMatrixBuffsByVersion('4.0')];
});

const isMatrixBuffEligibleForTeam = (team, buffId) => {
    if (!buffId || buffId === 'none' || buffId === 'auto' || !_boardEng) return true;
    const rawEnv = envSettingsComputed.value || {};
    const { matrixContext: _drop, ...env } = rawEnv;
    const rot = (dpsDataMap.value || {})[team?.rotId] || getAvailableRotations(team)[0] || null;
    const teamForCtx = rot ? { ...team, gridData: team?.gridData || rot.gridData } : team;
    const modes = _boardEng.resolveTeamDualModes(teamForCtx, { ...env, matrixBuffId: buffId });
    const ctx = _boardEng.buildTeamMatrixContext(teamForCtx, env, modes);
    return _boardEng.isTeamEligibleForMatrixBuff(buffId, ctx);
};

const handleResimulateWithForcedBuffs = async () => {
    const eng = await ensureBoardEngineLoaded();
    if (!eng) return;
    const allRots = Object.values(dpsDataMap.value || {});
    const env = readFreshEnvSettings();
    const ownedCharMaxUses = {};
    ownedCharactersList.value.forEach(c => {
        const base = getBaseChar(c);
        ownedCharMaxUses[c] = getCharMaxUse(base, env);
        ownedCharMaxUses[base] = ownedCharMaxUses[c];
    });
    env.ownedCharMaxUses = ownedCharMaxUses;
    env.critTailPct = critTailPct.value;
    const currentTeams = JSON.parse(JSON.stringify(globalStore.savedLineups));
    const activeTeams = currentTeams.filter(t => t.c1 && t.c1 !== '');
    if (activeTeams.length === 0) return pushToast(t('⚠️ 沙盤為空，沒有隊伍可以重排！'), 'warning');
    isCalculating.value = true;
    calcProgress.value = 35;
    startCalcStopwatch();
    await new Promise(r => setTimeout(r, 0));
    let result;
    try {
        result = eng.resimulateCurrentTeams(currentTeams, allRots, env);
        calcProgress.value = 100;
    } finally {
        stopCalcStopwatch();
        isCalculating.value = false;
    }
    if (result.status === 'success') {
        commitSimulationResult(result, activeTeams, false);
    } else {
        pushToast(t('❌ 重排失敗：') + result.message, 'error', 4000);
    }
};

const onForceTeamMatrixBuffChange = (team, buffVal) => {
    team.forcedMatrixBuffId = buffVal || null;
    team.matrixBuffId = buffVal || null;
    handleResimulateWithForcedBuffs();
};

const displayScoreMax = computed(() => finalScoreMax.value > 0 ? finalScoreMax.value : globalStore.savedLineups.reduce((sum, t) => sum + (parseFloat(t.scoreMax) || 0), 0));
const displayScoreMin = computed(() => finalScoreMin.value > 0 ? finalScoreMin.value : globalStore.savedLineups.reduce((sum, t) => sum + (parseFloat(t.scoreMin) || 0), 0));

const copyTextBlock = async (text, successMsg) => {
    const content = String(text || '').trim();
    if (!content) return;
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(content);
        } else {
            const ta = document.createElement('textarea');
            ta.value = content;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
        }
        pushToast(successMsg, 'success');
    } catch (e) {
        try {
            const ta = document.createElement('textarea');
            ta.value = content;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
            pushToast(successMsg, 'success');
        } catch (err) {
            alert(content);
        }
    }
};

const displayedReportLineups = computed(() => {
    const mapped = activeLineups.value.map((team, origIdx) => ({ team, origIdx }));
    const focus = focusedChartTeam.value;
    if (!focus) return mapped;
    if (focus.teamIndex !== null && focus.teamIndex !== undefined) {
        const byIdx = mapped[focus.teamIndex];
        if (byIdx && (!focus.team || byIdx.team.c1 === focus.team)) {
            return [byIdx];
        }
    }
    const matched = mapped.find(item => item.team.c1 === focus.team);
    return matched ? [matched] : mapped;
});

const finalBattleTextReport = computed(() => {
    const items = displayedReportLineups.value;
    if (!items || items.length === 0) return '';
    const isFocused = Boolean(focusedChartTeam.value && items.length === 1);
    const lines = [
        isFocused
            ? `=== 終焉矩陣局部文字戰報：#${items[0].origIdx + 1} ${items[0].team.c1}（${focusedChartTeam.value.start.toFixed(1)}s - ${focusedChartTeam.value.end.toFixed(1)}s）===`
            : `=== 終焉矩陣實戰文字戰報（${Math.round(displayScoreMin.value)} ~ ${Math.round(displayScoreMax.value)}）===`
    ];
    items.forEach(({ team, origIdx }) => {
        const label = [team.c1, team.c2, team.c3].filter(Boolean).join(' + ');
        const rotName = team.rotationStateSummary?.rotName || '常規排軸';
        const matrixName = team.appliedMatrixBuff?.name || '預設';
        const { keys: waveKeys, legacyIndices } = getTeamEngagedWaves(team);
        const waves = waveKeys.length > 0
            ? waveKeys.join('→')
            : (legacyIndices.length > 0 ? legacyIndices.map(w => `第${w}波`).join('→') : '循環預覽');
        const sMin = Math.round(parseFloat(team.scoreMin) || 0);
        const sMax = Math.round(parseFloat(team.scoreMax) || 0);
        lines.push(`【第${origIdx + 1}隊】${label} | 排軸：${rotName} | 矩陣增益：${matrixName} | 波次：${waves} | 區間分：${sMin}~${sMax}`);
        if (Array.isArray(team.burnedChars) && team.burnedChars.length > 0) {
            lines.push(`  ⚡ 算力支援棄置：[${team.burnedChars.join('、')}]（清空全部疲勞）`);
        }
        if (Array.isArray(team.transitionEvents) && team.transitionEvents.length > 0) {
            for (const ev of team.transitionEvents) {
                const buffStr = ev.buffText || '無 (0層)';
                const debuffStr = ev.bossDebuffText || '無 (0層)';
                const killPhase = formatPhaseLabel(ev.phase);
                const killPos = ev.actionIndex > 0 ? `第${ev.actionIndex}招` : '精算斬殺';
                const killDmgStr = ev.killDmgWan !== undefined ? ` · 當時傷害${ev.killDmgWan}w` : '';
                const overkillStr = ev.overkillWan !== undefined ? ` · 溢出${ev.overkillWan}w` : '';
                lines.push(`  ⚔️ ${ev.boss} (${ev.teamTime ?? ev.time}s [${killPhase}] ${ev.killerChar}「${ev.killerAction}」${killPos}${killDmgStr}${overkillStr}) | 當前BUFF：${buffStr} | BOSS DEBUFF：${debuffStr}`);
            }
        }
        const majorList = Array.isArray(team.majorOutputStacks) ? team.majorOutputStacks : [];
        if (majorList.length > 0) {
            for (const m of majorList) {
                lines.push(`  ${m.textLine || `#${m.index} [${m.time}s] ${m.char}「${m.action}」(佔比 ${m.dmgSharePct}%) | 當前BUFF：${m.buffText || '無 (0層)'} | BOSS DEBUFF：${m.bossDebuffText || '無 (0層)'}`}`);
            }
        } else if (team.stackReportText) {
            lines.push(team.stackReportText);
        }
    });
    return tDynamic(lines.join('\n'));
});

const addTeam = () => { 
    globalStore.savedLineups.push({ 
        c1: '', c2: '', c3: '', rotId: '', score: '', inputMode: 'score', 
        endBoss: 'R1-1', endHpPct: null, scoreMax: 0, scoreMedian: 0, scoreMin: 0, reportMax: '', reportMedian: '', reportMin: '',
        transitionEvents: [], rotationStateSummary: null, strategicSummary: null
    }); 
};

const removeTeam = (index) => { globalStore.savedLineups.splice(index, 1); };

const saveTeams = () => { 
    try { localStorage.setItem('ww_saved_lineups_v4', JSON.stringify(globalStore.savedLineups)); } catch (e) {}
    pushToast(t('✅ 當前沙盤已成功暫存！'), 'success'); 
};

const clearTeams = () => { 
    if (confirm(t('確定要清空沙盤嗎？'))) { 
        globalStore.savedLineups.splice(0, globalStore.savedLineups.length); 
        for (let i = 0; i < 3; i++) {
            globalStore.savedLineups.push({ 
                c1: '', c2: '', c3: '', rotId: '', score: '', inputMode: 'score', 
                endBoss: 'R1-1', endHpPct: null, scoreMax: 0, scoreMedian: 0, scoreMin: 0, reportMax: '', reportMedian: '', reportMin: '',
                transitionEvents: [], rotationStateSummary: null, strategicSummary: null
            });
        }
        localStorage.removeItem('ww_saved_lineups_v4'); 
        reverseDiscrepancies.value = [];
        focusedChartTeam.value = null;
        buffTimelineDataMap.value = {};
        finalScoreMax.value = 0; 
        finalScoreMin.value = 0; 
        finalScoreAllNonCrit.value = 0;
        finalScoreP003.value = 0;
        finalScoreP03.value = 0;
        finalScoreP97.value = 0;
        finalScoreP997.value = 0;
        finalScoreAllCrit.value = 0;
        activeCritTailPct.value = critTailPct.value;
        computeSupportPlan.value = null;
        primaryPlanSnapshot.value = null;
        companionPlanSnapshot.value = null;
        activeStrategyTab.value = 'primary';
        globalTraceMax.value = []; 
        globalTraceMin.value = []; 
    } 
};
</script>

<template>
  <div @pointerenter.once="ensureBoardEngineLoaded"
       @touchstart.once="ensureBoardEngineLoaded"
       @focusin.once="ensureBoardEngineLoaded"
       class="relative w-full">
    
    <div class="flex flex-col xl:flex-row gap-5 items-start w-full relative">
      
      <!-- 左側可用出戰次數 / 耐力面板 -->
      <div class="w-full xl:w-[320px] shrink-0 z-30 bg-main/95 xl:bg-transparent rounded-none xl:rounded-2xl sticky top-[calc(3.05rem+env(safe-area-inset-top,0px))] md:top-[104px] xl:self-start max-xl:pt-1 max-xl:pb-2 max-xl:mb-1 max-xl:border-b max-xl:border-glass/60">
         
         <!-- 手機版折疊抽屜 (原生膠囊抽屜卡) -->
         <div class="flex xl:hidden flex-col">
           <div class="flex justify-between items-center surface-card rounded-2xl px-3 py-2.5">
             <button type="button" @click="isMobileStaminaExpanded = !isMobileStaminaExpanded" :aria-expanded="isMobileStaminaExpanded" class="flex items-center gap-2 flex-1 min-w-0 pr-2 cursor-pointer text-left rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
               <span class="text-gold font-bold text-sm flex items-center gap-1 shrink-0">⏳ {{ t('耐力剩餘') }}</span>
               <span class="text-xs font-bold text-gray-300 surface-inset px-2.5 py-0.5 rounded-full truncate">
                 <span class="text-emerald-400">{{ staminaStats.survReadyCount }}</span> {{ t('生存位') }} / 
                 <span class="text-blue-400">{{ staminaStats.dpsReadyCount }}</span> {{ t('一般角色') }}
               </span>
             </button>
             <div class="flex items-center gap-1.5 shrink-0">
               <button type="button" @click.stop="showStaminaModal = true" class="bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 text-[11px] font-bold px-2.5 py-1.5 rounded-xl transition-colors flex items-center gap-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
                 ⚙️ {{ t('設定') }}
               </button>
               <button type="button" @click="isMobileStaminaExpanded = !isMobileStaminaExpanded" :aria-expanded="isMobileStaminaExpanded" :aria-label="t('耐力剩餘')" class="text-xs text-gray-400 font-bold surface-inset px-2.5 py-1.5 rounded-xl transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400" :class="isMobileStaminaExpanded ? 'text-amber-400 border-amber-500/50' : ''">
                 {{ isMobileStaminaExpanded ? '▲' : '▼' }}
               </button>
             </div>
           </div>

           <div v-show="isMobileStaminaExpanded" class="flex flex-col gap-y-2.5 pt-2.5 animate-fade-in-up pb-1 max-h-[38dvh] overflow-y-auto custom-scrollbar">
              <div class="text-[11px] text-amber-300/85 font-bold flex items-center gap-1">
                👆 {{ t('點擊角色即可快速填入第一個空位') }}
              </div>
              <div class="flex flex-wrap gap-1.5 items-center" v-if="staminaStats.surv.length > 0">
                 <button v-for="c in staminaStats.surv" :key="'mob-s-'+c.name" type="button"
                       draggable="true" @dragstart="onCharDragStart(c.name, $event)" @click="quickAssignCharFromStamina(c.name)"
                       class="px-2.5 py-1.5 rounded-xl text-xs font-bold border shadow-sm flex items-center gap-1.5 active:scale-95 transition-transform select-none" 
                       :class="c.rem > 0 ? 'bg-emerald-950/55 text-emerald-300 border-emerald-600/50' : 'bg-red-950/60 text-white border-red-600/60 opacity-60'">
                    <span>{{ t(c.name) }}</span>
                    <span v-if="c.isMod" class="text-[9px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1 rounded font-mono leading-none">{{ t('改') }}</span>
                    <span class="bg-black/45 px-1.5 py-0.2 rounded-sm text-xs font-mono">{{ c.rem }}</span>
                 </button>
              </div>
              <div class="flex flex-wrap gap-1.5 items-center" v-if="staminaStats.dps.length > 0">
                 <button v-for="c in staminaStats.dps" :key="'mob-d-'+c.name" type="button"
                       draggable="true" @dragstart="onCharDragStart(c.name, $event)" @click="quickAssignCharFromStamina(c.name)"
                       class="px-2.5 py-1.5 rounded-xl text-xs font-bold border shadow-sm flex items-center gap-1.5 active:scale-95 transition-transform select-none" 
                       :class="c.rem > 0 ? 'bg-blue-950/55 text-blue-300 border-blue-600/50' : 'bg-red-950/60 text-white border-red-600/60 opacity-60'">
                    <span>{{ t(c.name) }}</span>
                    <span v-if="c.isMod" class="text-[9px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1 rounded font-mono leading-none">{{ t('改') }}</span>
                    <span class="bg-black/45 px-1.5 py-0.2 rounded-sm text-xs font-mono">{{ c.rem }}</span>
                 </button>
              </div>
           </div>
         </div>

         <!-- 桌機版固定側邊欄 (次級內容) -->
         <div class="hidden xl:flex flex-col surface-panel p-5 rounded-2xl">
            <div class="flex justify-between items-center mb-4 border-b border-glass pb-2.5">
              <h3 class="text-gold font-black text-base flex items-center gap-2 m-0 p-0 border-none">
                <span>⏳</span> {{ t('剩餘可用次數') }}
              </h3>
              <button type="button" @click="showStaminaModal = true" class="bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 text-xs font-bold px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
                <span>⚙️</span> {{ t('耐力設定') }}
              </button>
            </div>
            
            <div v-if="staminaStats.surv.length > 0" class="mb-5">
              <div class="text-emerald-400 font-bold mb-2.5 text-sm flex items-center gap-1.5">
                🛡️ {{ t('生存位 / 多耐力角色') }}
              </div>
              <div class="flex flex-wrap gap-2">
                <button v-for="c in staminaStats.surv" :key="'desk-s-'+c.name" type="button"
                     draggable="true" @dragstart="onCharDragStart(c.name, $event)" @click="quickAssignCharFromStamina(c.name)"
                     class="cursor-grab active:cursor-grabbing px-2.5 py-1.5 rounded-xl text-xs font-bold transition-[transform,box-shadow,background-color,border-color] border shadow-sm flex items-center gap-1.5 hover:-translate-y-0.5 select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400" 
                     :class="c.rem > 0 ? 'bg-emerald-950/50 hover:bg-emerald-900/55 text-emerald-300 border-emerald-600/50' : 'bg-red-950/60 text-white border-red-600/60 opacity-60'">
                  <span>{{ t(c.name) }}</span>
                  <span v-if="c.isMod" class="text-[9px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1 rounded font-mono leading-none" :title="t('耐力上限已自訂修改')">{{ t('改') }}</span>
                  <span class="bg-black/40 px-1.5 py-0.5 rounded-md leading-none text-[11px] font-mono">{{ c.rem }}</span>
                </button>
              </div>
            </div>

            <div v-if="staminaStats.dps.length > 0">
              <div class="text-blue-400 font-bold mb-2.5 text-sm flex items-center gap-1.5">
                ⚔️ {{ t('一般角色') }}
              </div>
              <div class="flex flex-wrap gap-2">
                <button v-for="c in staminaStats.dps" :key="'desk-d-'+c.name" type="button"
                     draggable="true" @dragstart="onCharDragStart(c.name, $event)" @click="quickAssignCharFromStamina(c.name)"
                     class="cursor-grab active:cursor-grabbing px-2.5 py-1.5 rounded-xl text-xs font-bold transition-[transform,box-shadow,background-color,border-color] border shadow-sm flex items-center gap-1.5 hover:-translate-y-0.5 select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400" 
                     :class="c.rem > 0 ? 'bg-blue-950/50 hover:bg-blue-900/55 text-blue-300 border-blue-600/50' : 'bg-red-950/60 text-white border-red-600/60 opacity-60'">
                  <span>{{ t(c.name) }}</span>
                  <span v-if="c.isMod" class="text-[9px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1 rounded font-mono leading-none" :title="t('耐力上限已自訂修改')">{{ t('改') }}</span>
                  <span class="bg-black/40 px-1.5 py-0.5 rounded-md leading-none text-[11px] font-mono">{{ c.rem }}</span>
                </button>
              </div>
            </div>
         </div>
      </div>

      <!-- 右側主編隊沙盤 (手機原生 App 卡片流 + 桌機原樣沙盤) -->
      <div class="flex-1 min-w-0 flex flex-col w-full">
        <!-- 桌機版標題與即時得分 -->
        <div class="hidden md:flex justify-between items-center mb-4 gap-3">
          <h2 class="text-xl font-black text-purple-300 flex items-center gap-2 m-0 tracking-tight">
            <span>⚔️</span> {{ t('戰術編排沙盤') }}
          </h2>
          <div v-if="displayScoreMax > 0 || displayScoreMin > 0" class="flex items-center gap-2 tabular-nums">
            <div v-if="displayScoreMin > 0" class="surface-card rounded-xl px-3.5 py-1.5 flex items-baseline gap-2 border-emerald-500/35">
              <span class="text-[11px] font-bold text-gray-400">🛡️ {{ t('保底') }}</span>
              <span class="text-emerald-400 font-black text-lg font-mono">{{ Math.round(displayScoreMin).toLocaleString() }}</span>
            </div>
            <div v-if="displayScoreMax > 0" class="surface-card rounded-xl px-3.5 py-1.5 flex items-baseline gap-2 border-amber-500/35">
              <span class="text-[11px] font-bold text-gray-400">📈 {{ t('極限') }}</span>
              <span class="text-amber-400 font-black text-base font-mono">{{ Math.round(displayScoreMax).toLocaleString() }}</span>
            </div>
          </div>
        </div>

        <!-- 手機版：總戰績 KPI 摘要卡 -->
        <div v-if="displayScoreMax > 0 || displayScoreMin > 0" class="md:hidden surface-card rounded-2xl p-3 mb-3 grid grid-cols-2 gap-2.5 text-center tabular-nums">
          <div class="surface-inset rounded-xl py-1.5 px-2">
            <div class="text-[10px] font-bold text-gray-400">🛡️ {{ t('保底') }}</div>
            <div class="text-emerald-400 font-black text-lg font-mono">{{ Math.round(displayScoreMin).toLocaleString() }}</div>
          </div>
          <div class="surface-inset rounded-xl py-1.5 px-2">
            <div class="text-[10px] font-bold text-gray-400">📈 {{ t('極限') }}</div>
            <div class="text-amber-400 font-black text-lg font-mono">{{ Math.round(displayScoreMax).toLocaleString() }}</div>
          </div>
        </div>

        <!-- 暴擊邊際區間摘要條（0%全不暴 / P0.3 / P3 / P97 / P99.7 / 100%全暴） -->
        <div v-if="finalScoreAllCrit > 0" class="surface-card rounded-xl px-3 py-1.5 mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums border-gray-700/70">
          <span class="font-sans font-bold text-gray-300 flex items-center gap-1.5">
            <span>📏 {{ t('暴擊邊際區間') }}</span>
            <span class="px-1.5 py-0.5 rounded bg-cyan-950/75 border border-cyan-500/45 text-cyan-200 font-mono text-[10px]">{{ formatCritTailRangeLabel(activeCritTailPct) }}</span>
          </span>
          <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-gray-400">
            <span>{{ t('0%不暴') }} <strong class="text-rose-300">{{ Math.round(finalScoreAllNonCrit).toLocaleString() }}</strong></span>
            <span>P0.3 <strong class="text-emerald-300">{{ Math.round(finalScoreP003).toLocaleString() }}</strong></span>
            <span v-if="finalScoreP03 > 0">P3 <strong class="text-emerald-200">{{ Math.round(finalScoreP03).toLocaleString() }}</strong></span>
            <span v-if="finalScoreP97 > 0">P97 <strong class="text-amber-300">{{ Math.round(finalScoreP97).toLocaleString() }}</strong></span>
            <span>P99.7 <strong class="text-amber-200">{{ Math.round(finalScoreP997).toLocaleString() }}</strong></span>
            <span>{{ t('100%全暴') }} <strong class="text-yellow-300">{{ Math.round(finalScoreAllCrit).toLocaleString() }}</strong></span>
          </div>
        </div>

        <!-- 條件式排軸篩選與套用模式 -->
        <div class="surface-card rounded-2xl md:rounded-xl p-2.5 sm:p-3 mb-3 space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span class="text-xs font-bold text-gray-300 flex items-center gap-1 shrink-0">🎯 {{ t('條件式排軸篩選') }}:</span>
              <div class="surface-inset p-0.5 rounded-xl inline-flex flex-wrap gap-0.5">
                <button v-for="m in reqFilterModeOptions" :key="m.id" type="button"
                        @click="setRotReqFilterMode(m.id)"
                        :aria-pressed="globalStore.rotReqFilterMode === m.id"
                        class="px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
                        :class="globalStore.rotReqFilterMode === m.id ? 'bg-purple-900/75 text-white border border-purple-400/60 shadow-sm' : 'border border-transparent text-gray-400 hover:text-content'">
                  <span>{{ m.icon }}</span> <span>{{ t(m.label) }}</span>
                </button>
              </div>
            </div>
            <div class="flex items-center gap-2 flex-wrap text-[11px] font-mono text-gray-400 tabular-nums">
              <span v-if="globalStore.rotReqFilterMode === 'off'" class="px-2 py-0.5 rounded bg-amber-950/60 border border-amber-500/45 text-amber-200 font-sans font-bold">
                🛡️ {{ t('自動編隊仍強制排除未達硬性要求排軸') }}
              </span>
              <span>{{ t('可用 {passed} / {total} 軸').replace('{passed}', String(autoBuildPoolStats.passedRots.length)).replace('{total}', String(autoBuildPoolStats.totalEligibleBase)) }}</span>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-gray-800/70">
            <div class="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span class="text-xs font-bold text-gray-300 flex items-center gap-1 shrink-0">🧭 {{ t('編隊目標') }}:</span>
              <div class="surface-inset p-0.5 rounded-xl inline-flex flex-wrap gap-0.5">
                <button v-for="m in optObjectiveOptions" :key="m.id" type="button"
                        @click="setOptObjective(m.id)"
                        :aria-pressed="optObjective === m.id"
                        class="px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
                        :class="optObjective === m.id
                          ? (m.id === 'max' ? 'bg-amber-900/75 text-amber-100 border border-amber-400/65 shadow-sm' : 'bg-indigo-900/75 text-white border border-indigo-400/60 shadow-sm')
                          : 'border border-transparent text-gray-400 hover:text-content'">
                  <span>{{ m.icon }}</span> <span>{{ t(m.label) }}</span>
                </button>
              </div>
            </div>
            <span class="text-[11px] text-gray-400">
              {{ optObjective === 'max' ? t('專注追求極限最高總分') : t('以實戰中位數最高為核心，同階兼顧保底與上限') }}
            </span>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-gray-800/70">
            <div class="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span class="text-xs font-bold text-gray-300 flex items-center gap-1 shrink-0">🎲 {{ t('暴擊分位') }}:</span>
              <div class="surface-inset p-0.5 rounded-xl inline-flex flex-wrap gap-0.5">
                <button v-for="opt in critTailOptions" :key="'tail-' + opt.value" type="button"
                        @click="setCritTailPct(opt.value)"
                        :aria-pressed="critTailPct === opt.value"
                        class="px-2.5 py-1 rounded-lg text-[11px] font-bold font-mono transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                        :class="critTailPct === opt.value
                          ? 'bg-cyan-900/75 text-cyan-100 border border-cyan-400/65 shadow-sm'
                          : 'border border-transparent text-gray-400 hover:text-content'">
                  {{ opt.label }}
                </button>
              </div>
            </div>
            <span class="text-[11px] text-gray-400">
              {{ formatCritTailRangeLabel(critTailPct) }} · {{ t('參與自動編隊選隊與排序') }}
            </span>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-gray-800/70">
            <div class="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span class="text-xs font-bold text-gray-300 flex items-center gap-1 shrink-0">⌨️ {{ t('鍵位軸篩選') }}:</span>
              <div class="surface-inset p-0.5 rounded-xl inline-flex flex-wrap gap-0.5">
                <button type="button"
                        @click="setOnlyKeybindRots(false)"
                        :aria-pressed="!onlyKeybindRots"
                        class="px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                        :class="!onlyKeybindRots ? 'bg-gray-700/80 text-white border border-gray-500/60 shadow-sm' : 'border border-transparent text-gray-400 hover:text-content'">
                  <span>📚</span> <span>{{ t('全部排軸') }}</span>
                </button>
                <button type="button"
                        @click="setOnlyKeybindRots(true)"
                        :aria-pressed="onlyKeybindRots"
                        class="px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                        :class="onlyKeybindRots ? 'bg-emerald-900/75 text-emerald-100 border border-emerald-400/65 shadow-sm' : 'border border-transparent text-gray-400 hover:text-content'">
                  <span>⌨️</span> <span>{{ t('僅真實鍵位軸') }}</span>
                </button>
              </div>
            </div>
            <span class="text-[11px] text-gray-400 tabular-nums">
              {{ onlyKeybindRots
                ? t('已排除 {n} 條無鍵位軸，僅納入實戰鍵位排軸').replace('{n}', String(autoBuildPoolStats.keybindFilteredOutCount))
                : t('同時納入實戰鍵位軸與純數據排軸') }}
            </span>
          </div>

          <details v-if="autoBuildPoolStats.excludedRots.length > 0" class="bg-black/35 border border-gray-800/80 rounded-lg px-2.5 py-1.5 text-[11px]">
            <summary class="cursor-pointer text-amber-300/90 hover:text-amber-200 font-bold select-none">
              🔒 {{ t('已條件排除 {n} 條未達門檻排軸（點擊檢視原因 / 一鍵切換槽位）').replace('{n}', String(autoBuildPoolStats.excludedRots.length)) }}
            </summary>
            <div class="mt-2 max-h-48 overflow-y-auto custom-scrollbar space-y-1.5 pr-1">
              <div v-for="ex in autoBuildPoolStats.excludedRots" :key="ex.rot.id"
                   class="flex flex-wrap items-center justify-between gap-1.5 bg-[#121319] border border-gray-800 rounded-md px-2 py-1.5">
                <div class="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span class="font-bold text-gray-200">{{ [ex.rot.c1, ex.rot.c2, ex.rot.c3].filter(Boolean).map(t).join(' + ') }}</span>
                  <span class="text-gray-400">· {{ tDynamic(ex.rot.rot) }}</span>
                  <span class="text-emerald-400/80 font-mono">({{ ex.rot.dps }}w)</span>
                </div>
                <div class="flex flex-wrap items-center gap-1">
                  <span v-for="(item, idx) in ex.status.items.filter(i => !i.met)" :key="ex.rot.id+'-ex-'+idx"
                        class="px-1.5 py-0.5 rounded border text-[10px]" :class="getRotReqChipClass(item)">
                    {{ formatRequirementChip(item, t, tDynamic) }}
                  </span>
                  <button v-for="sw in ex.status.quickSwitchCandidates" :key="ex.rot.id+'-sw-'+sw.loadoutKey"
                          type="button"
                          @click="handleQuickSwitchSlotForReq(sw.char, sw.loadoutKey, sw.targetSlotIdx)"
                          class="px-2 py-0.5 rounded border border-cyan-500/50 bg-cyan-950/70 hover:bg-cyan-900 text-cyan-200 text-[10px] font-bold cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400">
                    💡 {{ t('切換 {char} 槽位{n}').replace('{char}', t(sw.char)).replace('{n}', String(sw.targetSlotIdx + 1)) }}
                  </button>
                </div>
              </div>
            </div>
          </details>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3 mb-4 sm:mb-5">
          <button type="button" @click="handleAutoBuild" :disabled="isCalculating" class="w-full bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 disabled:opacity-60 text-white font-black py-3 px-4 rounded-2xl md:rounded-xl cta-sheen transition-[transform,filter] active:scale-[0.98] sm:hover:-translate-y-0.5 text-sm sm:text-base cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400">⚙️ {{ isCalculating ? t('編排計算中…') : t('自動最佳編制') }}</button>
          <button type="button" @click="handleReverseInfer" :disabled="isCalculating" class="w-full bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-60 text-white font-black py-3 px-4 rounded-2xl md:rounded-xl cta-sheen transition-[transform,filter] active:scale-[0.98] sm:hover:-translate-y-0.5 text-sm sm:text-base cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">🔄 {{ t('保留排軸・推演出場順序') }}</button>
        </div>

        <!-- 雙目標方案比較與即時切換 (最高分 / 最高中位) -->
        <div v-if="primaryPlanSnapshot && companionPlanSnapshot" class="mb-4 surface-card border-cyan-500/35 rounded-2xl md:rounded-xl p-3 space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-cyan-200">
            <span>🧭 {{ t('雙目標方案比較（點擊即時切換，無須重算）') }}</span>
            <span class="text-[11px] font-mono text-cyan-300/90 flex items-center gap-2">
              <span>🎲 {{ formatCritTailRangeLabel(primaryPlanSnapshot.critTailPct ?? activeCritTailPct) }}</span>
              <span v-if="primaryPlanSnapshot.sameDualObjectivePlan" class="font-sans font-normal text-emerald-300">{{ t('兩目標收斂至同一最佳方案') }}</span>
            </span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button type="button" @click="switchDualStrategyPlan('primary')"
                    class="text-left rounded-xl border px-3 py-2 transition-colors cursor-pointer"
                    :class="activeStrategyTab === 'primary' ? 'bg-amber-950/45 border-amber-400/80 text-amber-100' : 'surface-inset border-glass text-gray-300 hover:border-glass-strong'">
              <div class="flex items-center justify-between gap-2 text-xs font-black">
                <span>{{ primaryPlanSnapshot.optObjective === 'max' ? `🏆 ${t('最高分方案')}` : `⚖️ ${t('最高中位方案')}` }}</span>
                <span class="font-mono text-[10px] px-1.5 py-0.5 rounded bg-black/40 text-amber-200">⚡ {{ primaryPlanSnapshot.computeSupportPlan?.uses || 0 }}/2</span>
              </div>
              <div class="text-[11px] font-mono text-gray-300 mt-1 tabular-nums">
                {{ t('極限') }} <strong class="text-amber-300">{{ Math.round(primaryPlanSnapshot.finalScoreMax || 0).toLocaleString() }}</strong> ·
                {{ t('中位') }} <strong class="text-cyan-300">{{ Math.round(primaryPlanSnapshot.finalScoreMedian || 0).toLocaleString() }}</strong> ·
                {{ t('保底') }} <strong class="text-emerald-300">{{ Math.round(primaryPlanSnapshot.finalScoreMin || 0).toLocaleString() }}</strong>
              </div>
              <div v-if="primaryPlanSnapshot.finalScoreAllCrit > 0" class="text-[10px] font-mono text-gray-400 mt-0.5 tabular-nums">
                {{ t('0%不暴') }} {{ Math.round(primaryPlanSnapshot.finalScoreAllNonCrit || 0).toLocaleString() }} ·
                P0.3 {{ Math.round(primaryPlanSnapshot.finalScoreP003 || 0).toLocaleString() }} ·
                P99.7 {{ Math.round(primaryPlanSnapshot.finalScoreP997 || 0).toLocaleString() }} ·
                {{ t('100%全暴') }} {{ Math.round(primaryPlanSnapshot.finalScoreAllCrit || 0).toLocaleString() }}
              </div>
            </button>
            <button type="button" @click="switchDualStrategyPlan('companion')"
                    class="text-left rounded-xl border px-3 py-2 transition-colors cursor-pointer"
                    :class="activeStrategyTab === 'companion' ? 'bg-indigo-950/50 border-indigo-400/80 text-indigo-100' : 'surface-inset border-glass text-gray-300 hover:border-glass-strong'">
              <div class="flex items-center justify-between gap-2 text-xs font-black">
                <span>{{ companionPlanSnapshot.optObjective === 'max' ? `🏆 ${t('最高分方案')}` : `⚖️ ${t('最高中位方案')}` }}</span>
                <span class="font-mono text-[10px] px-1.5 py-0.5 rounded bg-black/40 text-indigo-200">⚡ {{ companionPlanSnapshot.computeSupportPlan?.uses || 0 }}/2</span>
              </div>
              <div class="text-[11px] font-mono text-gray-300 mt-1 tabular-nums">
                {{ t('極限') }} <strong class="text-amber-300">{{ Math.round(companionPlanSnapshot.finalScoreMax || 0).toLocaleString() }}</strong> ·
                {{ t('中位') }} <strong class="text-cyan-300">{{ Math.round(companionPlanSnapshot.finalScoreMedian || 0).toLocaleString() }}</strong> ·
                {{ t('保底') }} <strong class="text-emerald-300">{{ Math.round(companionPlanSnapshot.finalScoreMin || 0).toLocaleString() }}</strong>
              </div>
              <div v-if="companionPlanSnapshot.finalScoreAllCrit > 0" class="text-[10px] font-mono text-gray-400 mt-0.5 tabular-nums">
                {{ t('0%不暴') }} {{ Math.round(companionPlanSnapshot.finalScoreAllNonCrit || 0).toLocaleString() }} ·
                P0.3 {{ Math.round(companionPlanSnapshot.finalScoreP003 || 0).toLocaleString() }} ·
                P99.7 {{ Math.round(companionPlanSnapshot.finalScoreP997 || 0).toLocaleString() }} ·
                {{ t('100%全暴') }} {{ Math.round(companionPlanSnapshot.finalScoreAllCrit || 0).toLocaleString() }}
              </div>
            </button>
          </div>
        </div>

        <!-- 算力支援棄置策略明細卡 -->
        <div v-if="computeSupportPlan && (computeSupportPlan.uses > 0 || (computeSupportPlan.warnings && computeSupportPlan.warnings.length > 0))" class="mb-4 surface-card border-amber-500/45 bg-amber-950/15 rounded-2xl md:rounded-xl p-3 space-y-2 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-2 font-black text-amber-200">
            <span>⚡ {{ t('S3 算力支援棄置策略') }}（{{ computeSupportPlan.uses }} / {{ computeSupportPlan.maxUsesPerPhase }}）</span>
            <span class="text-[11px] font-mono font-normal text-amber-100/80">{{ t('剩餘未動用限定五星') }}：{{ computeSupportPlan.remainingIdleLimited5.length }}</span>
          </div>
          <div v-for="(a, ai) in computeSupportPlan.assignments" :key="'cs-a-' + ai" class="flex flex-wrap items-center gap-1.5 bg-black/35 border border-amber-500/25 rounded-lg px-2.5 py-1.5 font-mono text-[11px]">
            <span class="text-amber-300 font-bold">#{{ a.teamIndex + 1 }} {{ [a.c1, a.c2, a.c3].filter(Boolean).map(t).join(' + ') }}</span>
            <span class="text-gray-400">← {{ t('棄置') }}:</span>
            <span v-for="bc in a.burnedChars" :key="'bc-'+ai+'-'+bc" class="px-1.5 py-0.5 rounded bg-rose-950/75 border border-rose-500/45 text-rose-200 font-bold">{{ t(bc) }}</span>
          </div>
          <div v-for="(w, wi) in (computeSupportPlan.warnings || [])" :key="'cs-w-'+wi" class="text-[11px] text-rose-300">⚠️ {{ tDynamic(w) }}</div>
          <div class="text-[11px] text-amber-200/75 leading-relaxed pt-1 border-t border-amber-500/20">
            ℹ️ {{ t('註：因內嵌排軸數量有限，預設推演會傾向優先棄置無內嵌軸或預設軸分較低的限定五星，不代表角色實戰強度；算力支援模型亦尚未經實機完整驗證，請依自身排軸與實戰狀況調整。') }}
          </div>
        </div>

        <!-- ⏱️ 自動配置讀秒計條與進度條 -->
        <div v-if="isCalculating" aria-live="polite" class="mb-5 surface-card border-purple-500/40 rounded-2xl md:rounded-xl p-3.5">
          <div class="flex items-center justify-between text-xs font-bold mb-2">
            <span class="text-purple-300 flex items-center gap-2">⏳ {{ t('正在搜尋最佳隊伍組合與矩陣增益…') }}</span>
            <span class="text-amber-300 font-mono tabular-nums">⏱️ <span ref="elapsedDisplayRef">0.0s</span> ｜ {{ calcProgress }}%</span>
          </div>
          <div class="w-full h-2.5 bg-gray-800 rounded-full overflow-hidden">
            <div class="h-full w-full origin-left bg-gradient-to-r from-purple-500 via-fuchsia-500 to-amber-400 transition-transform duration-150" :style="{ transform: `scaleX(${Math.max(5, calcProgress) / 100})` }"></div>
          </div>
        </div>

        <!-- 隊伍列清單 -->
        <div class="space-y-3">
          <div v-for="(team, index) in globalStore.savedLineups" :key="index" class="flex flex-col gap-2.5 surface-card hover:border-glass-strong p-3.5 md:p-4 rounded-2xl md:rounded-xl transition-colors">
            <!-- Row 1: 隊伍編號 + 3角色選擇(含共鳴鏈/槽位標籤) + 單隊得分 + 刪除 -->
            <div class="flex flex-wrap gap-2 sm:gap-2.5 items-center">
                <span class="w-7 h-7 shrink-0 rounded-xl md:rounded-lg bg-purple-950/60 border border-purple-500/35 text-purple-300 font-black text-xs flex items-center justify-center font-mono tabular-nums">
                    #{{ index + 1 }}
                </span>

                <div class="grid grid-cols-3 sm:flex sm:flex-wrap flex-1 gap-1.5 sm:gap-2 items-center min-w-0 w-full sm:w-auto order-3 sm:order-2">
                    <div @dragover.prevent @drop.prevent.stop="onCharDrop(team, 'c1', $event)"
                         class="flex flex-col sm:flex-row sm:items-center surface-inset rounded-xl md:rounded-lg px-2 py-2 md:py-1.5 gap-0.5 sm:gap-1 min-w-0">
                        <select v-model="team.c1" @change="onCharacterChange(team)" :aria-label="`#${index + 1} #1`" class="w-full sm:w-auto bg-transparent text-content font-bold text-xs sm:text-sm rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 cursor-pointer pr-0.5 min-w-0">
                            <option value="" class="bg-gray-900">-- {{ t('選擇') }} --</option>
                            <option v-for="c in ownedCharactersList" :key="c" :value="c" :disabled="isSlotOptionDisabled(team, 'c1', c)" class="bg-gray-900">{{ t(c) }}</option>
                        </select>
                        <span v-if="getTeamSlotRcBadge(index, team.c1)"
                              class="text-[9px] sm:text-[10px] font-mono sm:px-1.5 sm:py-0.5 sm:rounded sm:border shrink-0 leading-none"
                              :class="getTeamSlotRcBadge(index, team.c1).rc > 0 ? 'text-amber-300 sm:bg-amber-950/70 sm:border-amber-500/50 font-bold' : 'text-gray-400 sm:bg-gray-900/90 sm:border-gray-700'">
                            S{{ getTeamSlotRcBadge(index, team.c1).rc }}·{{ getTeamSlotRcBadge(index, team.c1).slot }}
                        </span>
                    </div>

                    <div @dragover.prevent @drop.prevent.stop="onCharDrop(team, 'c2', $event)"
                         class="flex flex-col sm:flex-row sm:items-center surface-inset rounded-xl md:rounded-lg px-2 py-2 md:py-1.5 gap-0.5 sm:gap-1 min-w-0">
                        <select v-model="team.c2" @change="onCharacterChange(team)" :aria-label="`#${index + 1} #2`" class="w-full sm:w-auto bg-transparent text-content font-bold text-xs sm:text-sm rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 cursor-pointer pr-0.5 min-w-0">
                            <option value="" class="bg-gray-900">-- {{ t('選擇') }} --</option>
                            <option v-for="c in ownedCharactersList" :key="c" :value="c" :disabled="isSlotOptionDisabled(team, 'c2', c)" class="bg-gray-900">{{ t(c) }}</option>
                        </select>
                        <span v-if="getTeamSlotRcBadge(index, team.c2)"
                              class="text-[9px] sm:text-[10px] font-mono sm:px-1.5 sm:py-0.5 sm:rounded sm:border shrink-0 leading-none"
                              :class="getTeamSlotRcBadge(index, team.c2).rc > 0 ? 'text-amber-300 sm:bg-amber-950/70 sm:border-amber-500/50 font-bold' : 'text-gray-400 sm:bg-gray-900/90 sm:border-gray-700'">
                            S{{ getTeamSlotRcBadge(index, team.c2).rc }}·{{ getTeamSlotRcBadge(index, team.c2).slot }}
                        </span>
                    </div>

                    <div @dragover.prevent @drop.prevent.stop="onCharDrop(team, 'c3', $event)"
                         class="flex flex-col sm:flex-row sm:items-center surface-inset rounded-xl md:rounded-lg px-2 py-2 md:py-1.5 gap-0.5 sm:gap-1 min-w-0">
                        <select v-model="team.c3" @change="onCharacterChange(team)" :aria-label="`#${index + 1} #3`" class="w-full sm:w-auto bg-transparent text-content font-bold text-xs sm:text-sm rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 cursor-pointer pr-0.5 min-w-0">
                            <option value="" class="bg-gray-900">-- {{ t('選擇') }} --</option>
                            <option v-for="c in ownedCharactersList" :key="c" :value="c" :disabled="isSlotOptionDisabled(team, 'c3', c)" class="bg-gray-900">{{ t(c) }}</option>
                        </select>
                        <span v-if="getTeamSlotRcBadge(index, team.c3)"
                              class="text-[9px] sm:text-[10px] font-mono sm:px-1.5 sm:py-0.5 sm:rounded sm:border shrink-0 leading-none"
                              :class="getTeamSlotRcBadge(index, team.c3).rc > 0 ? 'text-amber-300 sm:bg-amber-950/70 sm:border-amber-500/50 font-bold' : 'text-gray-400 sm:bg-gray-900/90 sm:border-gray-700'">
                            S{{ getTeamSlotRcBadge(index, team.c3).rc }}·{{ getTeamSlotRcBadge(index, team.c3).slot }}
                        </span>
                    </div>
                </div>

                <div class="flex items-center gap-2 ml-auto shrink-0 order-2 sm:order-3">
                    <div class="flex items-center gap-1 surface-inset rounded-xl md:rounded-lg px-2.5 py-2 md:py-1.5">
                        <input v-model="team.score" type="number" inputmode="decimal" :name="`team-score-${index}`" autocomplete="off" :aria-label="`#${index + 1} ${t('單隊得分')}`" :placeholder="t('單隊得分')" class="w-20 sm:w-24 bg-transparent text-xs text-amber-400 font-bold text-center rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 font-mono tabular-nums">
                    </div>
                    <button type="button" @click="removeTeam(index)" :aria-label="`#${index + 1} ${t('刪除')}`" class="text-gray-500 hover:text-red-400 w-8 h-8 md:w-auto md:h-auto md:px-2 md:py-1 rounded-xl md:rounded-lg hover:bg-red-950/30 font-bold transition-colors flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400">✖</button>
                </div>
            </div>

            <!-- Row 2: 完整排軸選單 + 矩陣增益／雙模態標籤 + 實效DPS -->
            <div class="flex flex-wrap items-center gap-2 sm:gap-2.5 pt-2 border-t border-glass/70">
                <select v-model="team.rotId" :aria-label="`#${index + 1} ${t('選擇排軸')}`" class="surface-inset text-amber-300 font-bold rounded-xl md:rounded-lg px-3 md:px-2.5 py-2.5 md:py-1.5 w-full sm:w-auto sm:flex-1 sm:min-w-[240px] min-w-0 text-xs font-mono focus:outline-none focus:border-purple-500/60 focus-visible:ring-2 focus-visible:ring-purple-400">
                    <option v-for="rot in getAvailableRotations(team)" :key="rot.id" :value="rot.id">
                        {{ getRotationOptionText(rot) }}
                    </option>
                    <option value="generic_fallback">🧩 {{ t('特化') }}</option>
                </select>

                <template v-if="team.c1 && teamActiveMetaList[index]">
                    <span v-if="team.isComputeSupport || team.forcedMatrixBuffId === 'buff_38'" class="bg-amber-950/75 border border-amber-400/60 text-amber-200 px-2 py-1 rounded-lg md:rounded-md text-[11px] font-mono font-bold">
                        ⚡ {{ t('算力支援 (+45%)') }}<template v-if="team.burnedChars?.length"> · {{ team.burnedChars.map(t).join('、') }}</template>
                    </span>
                    <span v-else-if="teamActiveMetaList[index].matrixName" class="bg-cyan-950/60 border border-cyan-500/40 text-cyan-300 px-2 py-1 rounded-lg md:rounded-md text-[11px] font-mono font-bold">
                        🌌 {{ teamActiveMetaList[index].matrixName }}
                    </span>
                    <span v-for="dm in (teamActiveMetaList[index].dualModeBadges || [])" :key="index+'-dm-'+dm.char"
                          class="bg-indigo-950/60 border border-indigo-500/40 text-indigo-300 px-2 py-1 rounded-lg md:rounded-md text-[11px] font-mono font-bold">
                        ⚙️ {{ t(dm.char) }}：{{ formatDualModeLabel(dm.mode) }}
                    </span>
                    <div v-if="teamActiveMetaList[index].effDps !== '0.00'" class="flex items-baseline gap-1.5 ml-auto font-mono">
                        <span class="text-[11px] text-gray-400">{{ t('實效循環') }}</span>
                        <span class="text-sm font-black text-emerald-300">{{ teamActiveMetaList[index].effDps }}w/s</span>
                        <span class="text-[11px] text-gray-500">({{ t('基礎') }} {{ teamActiveMetaList[index].baseDps }}w)</span>
                    </div>
                </template>
            </div>

            <!-- Row 2.1: 排軸特定條件狀態標籤與快速切槽提示 -->
            <div v-if="team.c1 && teamActiveReqStatusList[index]?.hasRequirements" class="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
                <span v-for="(item, reqIdx) in teamActiveReqStatusList[index].items" :key="index + '-req-' + reqIdx"
                      class="px-2 py-0.5 rounded-md border font-mono"
                      :class="getRotReqChipClass(item)">
                    {{ formatRequirementChip(item, t, tDynamic) }}
                </span>
                <button v-for="sw in teamActiveReqStatusList[index].quickSwitchCandidates" :key="index + '-rsw-' + sw.loadoutKey"
                        type="button"
                        @click="handleQuickSwitchSlotForReq(sw.char, sw.loadoutKey, sw.targetSlotIdx)"
                        class="px-2 py-0.5 rounded-md border border-cyan-500/55 bg-cyan-950/75 hover:bg-cyan-900 text-cyan-200 font-bold cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400">
                    💡 {{ t('切換 {char} 槽位{n}').replace('{char}', t(sw.char)).replace('{n}', String(sw.targetSlotIdx + 1)) }}
                </button>
            </div>

            <!-- Row 2.5: 排軸實戰影片、模擬參考連結與手法要點 -->
            <div v-if="team.c1 && getTeamGuideMeta(team).hasAny" class="pt-1.5 space-y-1.5 text-xs">
                <div class="flex flex-wrap items-center gap-1.5">
                    <a v-if="getTeamGuideMeta(team).videoUrl"
                       :href="getTeamGuideMeta(team).videoUrl"
                       target="_blank" rel="noopener noreferrer"
                       :title="getTeamGuideMeta(team).videoTitle || getTeamGuideMeta(team).videoUrl"
                       class="inline-flex items-center gap-1 bg-pink-950/55 hover:bg-pink-900/75 text-pink-200 border border-pink-500/40 text-[11px] font-bold px-2.5 md:px-2 py-1.5 md:py-0.5 rounded-lg md:rounded-md no-underline max-w-full sm:max-w-md truncate">
                        <span>🎬</span>
                        <span class="truncate">{{ getTeamGuideMeta(team).videoTitle || t('實戰教學影片') }}</span>
                    </a>
                    <a v-if="getTeamGuideMeta(team).simUrl"
                       :href="getTeamGuideMeta(team).simUrl"
                       target="_blank" rel="noopener noreferrer"
                       class="inline-flex items-center gap-1 bg-indigo-950/55 hover:bg-indigo-900/75 text-indigo-200 border border-indigo-500/40 text-[11px] font-bold px-2.5 md:px-2 py-1.5 md:py-0.5 rounded-lg md:rounded-md no-underline shrink-0">
                        <span>🔗</span>
                        <span>{{ t('參考軸 / 模擬源') }}</span>
                    </a>
                </div>
                <details v-if="getTeamGuideMeta(team).guideNote || getTeamGuideMeta(team).guideImages.length > 0 || getTeamGuideMeta(team).sheetData?.hasSteps"
                         class="bg-[#11131a] border border-gray-800/85 rounded-xl md:rounded-lg px-3 md:px-2.5 py-2 md:py-1.5">
                    <summary class="cursor-pointer text-amber-300/90 hover:text-amber-200 font-bold text-[11px] select-none">
                        📖 {{ t('展開手法要點與文字軸') }}
                        <span v-if="getTeamGuideMeta(team).guideImages.length > 0" class="text-gray-400 font-mono ml-1">({{ getTeamGuideMeta(team).guideImages.length }} {{ t('張圖') }})</span>
                    </summary>
                    <div class="mt-2 space-y-2.5">
                        <p v-if="getTeamGuideMeta(team).guideNote" class="text-xs text-gray-300 leading-relaxed m-0 break-words">
                            <template v-for="(seg, gIdx) in parseTextCitationSegments(tDynamic(getTeamGuideMeta(team).guideNote), { videoUrl: getTeamGuideMeta(team).videoUrl, simUrl: getTeamGuideMeta(team).simUrl })" :key="index + '-tbgn-' + gIdx">
                                <a v-if="seg.href" :href="seg.href" target="_blank" rel="noopener noreferrer" class="text-cyan-300 hover:text-cyan-200 underline underline-offset-2 font-semibold">{{ seg.text }}</a>
                                <span v-else>{{ seg.text }}</span>
                            </template>
                        </p>

                        <div v-if="getTeamGuideMeta(team).sheetData?.hasSteps" class="space-y-1.5">
                            <div class="text-[11px] font-bold text-gray-400">{{ t('文字軸步驟') }}</div>
                            <div v-for="sec in [
                              { key: 'opener', title: t('啟動軸'), badgeCls: 'text-amber-300 border-amber-500/40 bg-amber-950/40', rows: getTeamGuideMeta(team).sheetData.openerRows },
                              { key: 'loop', title: t('循環軸'), badgeCls: 'text-emerald-300 border-emerald-500/40 bg-emerald-950/40', rows: getTeamGuideMeta(team).sheetData.loopRows }
                            ].filter(s => s.rows && s.rows.length > 0)" :key="index + '-bsec-' + sec.key" class="space-y-1">
                                <div class="inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-black" :class="sec.badgeCls">{{ sec.title }}</div>
                                <div v-for="row in sec.rows" :key="index + '-br-' + sec.key + '-' + row.index"
                                     class="flex flex-wrap items-center gap-1 bg-black/45 border border-gray-800/80 rounded-lg px-2 py-1">
                                    <span class="text-[10px] font-mono text-gray-500 w-4 shrink-0">{{ row.index }}.</span>
                                    <span v-if="row.isQuickswap" class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-950/75 border border-amber-500/45 text-amber-200">⇄ {{ t('合軸') }}</span>
                                    <template v-for="(seg, sIdx) in row.segments" :key="index + '-bs-' + sIdx">
                                        <span v-if="sIdx > 0" class="text-amber-400 font-bold text-xs">⇄</span>
                                        <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-bold bg-gray-900/90 text-gray-100"
                                              :style="{ borderColor: seg.color }">
                                            <span class="w-1.5 h-1.5 rounded-full" :style="{ backgroundColor: seg.color }"></span>
                                            <span>{{ t(seg.char) }}</span>
                                        </span>
                                        <template v-for="(act, aIdx) in seg.actions" :key="index + '-ba-' + sIdx + '-' + aIdx">
                                            <span v-if="aIdx > 0" class="text-gray-600 text-[10px]">→</span>
                                            <span class="px-1.5 py-0.5 rounded border text-[10px] font-bold" :class="classifyActionToken(act).cls">{{ tDynamic(t(act)) }}</span>
                                        </template>
                                    </template>
                                </div>
                            </div>
                        </div>

                        <div v-if="getTeamGuideMeta(team).guideImages.length > 0" class="flex flex-wrap gap-2">
                            <button v-for="(imgUrl, gIdx) in getTeamGuideMeta(team).guideImages"
                                    :key="index + '-bgi-' + gIdx"
                                    type="button"
                                    @click.stop="openBoardCustomImgModal(imgUrl, getTeamGuideMeta(team).videoTitle || team.c1)"
                                    class="group relative w-28 sm:w-36 h-16 sm:h-20 rounded-lg overflow-hidden border border-gray-700 hover:border-amber-400 bg-black/60 p-0 cursor-pointer">
                                <img :src="imgUrl"
                                     referrerpolicy="no-referrer"
                                     loading="lazy"
                                     width="144"
                                     height="80"
                                     @error="markBoardImgBroken(imgUrl)"
                                     :alt="getTeamGuideMeta(team).videoTitle || team.c1"
                                     class="w-full h-full object-cover group-hover:scale-105 transition-transform">
                                <span class="absolute bottom-1 right-1 bg-black/75 text-[10px] text-amber-300 px-1 py-0.5 rounded font-bold">🔍</span>
                            </button>
                        </div>
                    </div>
                </details>
            </div>

            <!-- Row 3: 推演戰果摘要列（視覺分區） -->
            <div v-if="hasTeamSimSummary(team)" class="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 sm:gap-3 bg-transparent sm:surface-inset border-0 border-t sm:border border-glass/80 rounded-none sm:rounded-lg pt-2.5 px-0 pb-0 sm:px-3 sm:py-2 text-xs font-mono">
                <div class="flex flex-wrap items-center justify-between sm:justify-start gap-2 sm:gap-3">
                    <span v-if="getTeamWaveRangeLabel(team)" class="px-2 py-0.5 rounded-lg md:rounded bg-purple-950/70 border border-purple-500/45 text-purple-200 font-bold text-[11px]">
                        ⚔️ {{ getTeamWaveRangeLabel(team) }}
                    </span>
                    <span v-if="team.duration > 0" class="text-gray-400 text-[11px]">
                        ⏱️ <strong class="text-gray-200">{{ team.duration.toFixed(1) }}s</strong>
                    </span>
                </div>

                <div class="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-2 sm:gap-4 text-center sm:text-left">
                    <span v-if="team.scoreMin > 0" class="text-gray-400 text-[11px] bg-main/60 sm:bg-transparent border border-glass/50 sm:border-none rounded-xl sm:rounded-none px-1.5 py-1.5 sm:p-0">
                        <span class="block sm:inline">{{ t('保底') }}</span> <strong class="text-emerald-400 text-xs sm:text-[13px] sm:ml-0.5">{{ Math.round(team.scoreMin).toLocaleString() }}</strong>
                    </span>
                    <span v-if="team.scoreMedian > 0" class="text-gray-400 text-[11px] bg-main/60 sm:bg-transparent border border-glass/50 sm:border-none rounded-xl sm:rounded-none px-1.5 py-1.5 sm:p-0">
                        <span class="block sm:inline">{{ t('中位') }}</span> <strong class="text-cyan-300 text-xs sm:text-[13px] sm:ml-0.5">{{ Math.round(team.scoreMedian).toLocaleString() }}</strong>
                    </span>
                    <span v-if="team.scoreMax > 0" class="text-gray-400 text-[11px] bg-main/60 sm:bg-transparent border border-glass/50 sm:border-none rounded-xl sm:rounded-none px-1.5 py-1.5 sm:p-0">
                        <span class="block sm:inline">{{ t('極限') }}</span> <strong class="text-amber-400 text-xs sm:text-[13px] sm:ml-0.5">{{ Math.round(team.scoreMax).toLocaleString() }}</strong>
                    </span>
                </div>

                <button v-if="globalTraceMax.length > 0"
                        type="button"
                        @click="focusTeamReportFromSandbox(team)"
                        class="w-full sm:w-auto px-3 py-2 sm:py-1 rounded-xl md:rounded-md bg-purple-900/55 hover:bg-purple-800/75 border border-purple-500/45 text-purple-100 font-bold text-[11px] transition-colors cursor-pointer shrink-0 text-center">
                    📋 {{ t('查看戰報') }} ↘
                </button>
            </div>
          </div>
          <button type="button" @click="addTeam" class="w-full py-3 border-2 border-dashed border-gray-700 rounded-2xl md:rounded-xl text-gray-400 hover:text-white font-bold active:scale-[0.99] transition-[transform,color,border-color] focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">+ {{ t('新增隊伍欄位') }}</button>
        </div>

        <!-- 儲存 / 清空 -->
        <div class="mt-5 md:mt-6 flex gap-2.5 md:gap-3">
          <button type="button" @click="saveTeams" class="flex-1 md:flex-initial bg-teal-600 hover:bg-teal-500 text-white px-5 py-3 md:py-2.5 rounded-2xl md:rounded-xl font-bold active:scale-95 transition-[transform,background-color] focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-400">{{ t('暫存沙盤') }}</button>
          <button type="button" @click="clearTeams" class="flex-1 md:flex-initial bg-red-600 hover:bg-red-500 text-white px-5 py-3 md:py-2.5 rounded-2xl md:rounded-xl font-bold active:scale-95 transition-[transform,background-color] focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400">{{ t('清空') }}</button>
        </div>

        <!-- 實戰誤差警報面板 (>15% 偏差提醒) -->
        <div v-if="reverseDiscrepancies.length > 0" class="mt-6 bg-amber-950/30 border border-amber-500/50 rounded-xl p-4 flex flex-col gap-2">
            <div class="flex justify-between items-center">
                <span class="text-sm font-bold text-amber-300 flex items-center gap-2">
                    <span>⚠️</span> {{ t('實戰誤差警報（逆算 DPS 與理論偏差超過 15%）') }}
                </span>
                <button @click="reverseDiscrepancies = []" class="text-xs text-gray-400 hover:text-white px-2 py-0.5 rounded bg-black/40 border border-gray-700">✖</button>
            </div>
            <div class="space-y-1.5 text-xs font-mono text-gray-200">
                <div v-for="(d, dIdx) in reverseDiscrepancies" :key="'disc-'+dIdx" class="bg-black/40 border border-amber-800/40 rounded-lg px-3 py-2 flex flex-wrap justify-between gap-2">
                    <span>
                        #{{ d.teamIndex }} <strong class="text-white">{{ t(d.teamC1) }}</strong>
                        ({{ d.bossKey }}) · {{ t('實戰反推') }} <strong class="text-amber-300">{{ d.realDps }}w</strong> vs {{ t('理論') }} <strong class="text-emerald-300">{{ d.theoryDps }}w</strong>
                    </span>
                    <span :class="parseFloat(d.diffPct) > 0 ? 'text-emerald-400' : 'text-rose-400'" class="font-bold">
                        {{ parseFloat(d.diffPct) > 0 ? '+' : '' }}{{ d.diffPct }}%
                    </span>
                </div>
            </div>
        </div>

        <!-- 視覺化沙盤圖表與戰報 (次級展示) -->
        <div v-if="globalTraceMax.length > 0" id="battle-report-node" class="mt-5 sm:mt-8 bg-transparent sm:bg-[#101014] p-0 sm:p-6 rounded-none sm:rounded-xl border-0 sm:border sm:border-purple-500/40 flex flex-col gap-4 sm:gap-6">
            <BattleVisualizer ref="battleVisualizerRef" :teams="activeLineups" :envConfig="envSettingsComputed || { battleTime: 120 }" :finalScoreMax="finalScoreMax" :finalScoreMin="finalScoreMin" :globalTraceMax="globalTraceMax" :globalTraceMin="globalTraceMin" @focus-team-change="handleChartFocusTeamChange" />
            
            <div id="team-report-section" class="bg-transparent sm:bg-gray-900/80 rounded-none sm:rounded-xl border-0 border-t border-gray-800 sm:border sm:border-gray-700 pt-4 px-0 pb-0 sm:p-5 flex flex-col gap-3 sm:gap-4">
                <div class="flex flex-wrap justify-between items-center gap-2 border-b border-gray-800 pb-3">
                    <div class="flex flex-wrap items-center gap-2.5">
                        <h3 class="text-base font-bold text-transparent bg-clip-text bg-gradient-to-r from-purple-400 to-pink-400 flex items-center gap-2">
                            <span>📋</span> {{ t('各隊排軸狀態與波次進度分析') }}
                        </h3>
                        <span v-if="focusedChartTeam && displayedReportLineups.length > 0"
                              class="inline-flex items-center gap-1.5 text-xs font-bold bg-purple-950/70 text-purple-200 border border-purple-500/50 px-2.5 py-0.5 rounded-full">
                            🔍 {{ t('局部檢視中') }}：#{{ displayedReportLineups[0].origIdx + 1 }} {{ t(displayedReportLineups[0].team.c1) }}
                        </span>
                        <button v-if="focusedChartTeam"
                                type="button"
                                @click="clearChartFocusTeam"
                                class="text-xs font-bold bg-gray-800 hover:bg-gray-700 text-cyan-300 border border-cyan-500/40 px-2.5 py-1 rounded transition-colors">
                            🌐 {{ t('顯示全部隊伍') }}
                        </button>
                    </div>
                    <div class="flex flex-wrap items-center gap-2">
                        <button type="button"
                                role="switch"
                                :aria-checked="showReportTextDetails"
                                @click="showReportTextDetails = !showReportTextDetails"
                                class="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border text-xs font-bold transition-colors"
                                :class="showReportTextDetails
                                    ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-200 hover:bg-emerald-900/60'
                                    : 'bg-gray-800/80 border-gray-600 text-gray-300 hover:bg-gray-700/80'">
                            <span>📝 {{ t('戰報文字說明') }}</span>
                            <span class="relative inline-flex h-4 w-7 items-center rounded-full transition-colors"
                                  :class="showReportTextDetails ? 'bg-emerald-500' : 'bg-gray-600'">
                                <span class="inline-block h-3 w-3 transform rounded-full bg-white transition-transform"
                                      :class="showReportTextDetails ? 'translate-x-3.5' : 'translate-x-0.5'"></span>
                            </span>
                            <span class="text-[11px] font-mono">{{ showReportTextDetails ? t('開啟') : t('關閉') }}</span>
                        </button>
                        <button v-if="finalBattleTextReport"
                                type="button"
                                @click="copyTextBlock(finalBattleTextReport, t('✅ 已複製最終戰報文字！'))"
                                class="bg-purple-900/60 hover:bg-purple-800 text-purple-100 border border-purple-500/40 px-2.5 py-1 rounded text-xs font-bold transition-colors">
                            {{ t('📋 複製最終戰報文字') }}
                        </button>
                        <span class="text-xs text-gray-400 font-mono">
                            <template v-if="focusedChartTeam && displayedReportLineups.length > 0">
                                {{ t('局部顯示') }} <span class="text-purple-400 font-bold">{{ displayedReportLineups.length }}</span> / {{ activeLineups.length }}
                            </template>
                            <template v-else>
                                {{ t('已推演 {n} 支作戰序列').split('{n}')[0] }}<span class="text-purple-400 font-bold">{{ activeLineups.length }}</span>{{ t('已推演 {n} 支作戰序列').split('{n}')[1] || '' }}
                            </template>
                        </span>
                    </div>
                </div>

                <details v-if="showReportTextDetails && finalBattleTextReport" class="bg-[#0b0d13] border border-gray-800 rounded-xl px-3 py-2 text-xs font-mono">
                    <summary class="cursor-pointer text-cyan-300 font-bold select-none">
                        {{ t('查看完整文字戰報（含高佔比節點當前 BUFF 與 BOSS DEBUFF 層數）') }}
                    </summary>
                    <pre class="mt-2 whitespace-pre-wrap text-[11px] leading-relaxed text-gray-200 max-h-72 overflow-y-auto bg-black/50 p-2 sm:p-2.5 rounded border border-gray-800">{{ finalBattleTextReport }}</pre>
                </details>

                <div class="grid grid-cols-1 gap-3.5">
                    <div v-for="({ team, origIdx }) in displayedReportLineups" :key="'summary-'+origIdx"
                         class="bg-panel md:bg-[#121216] border border-glass md:border-gray-700/80 hover:border-gray-600 p-3.5 md:p-4 rounded-2xl md:rounded-xl flex flex-col gap-2.5 sm:gap-3 transition-colors shadow-sm md:shadow-none">
                        
                        <div class="flex flex-wrap justify-between items-center gap-2 border-b border-gray-800/80 pb-2">
                            <div class="flex items-center gap-2">
                                <span class="font-black text-purple-400 text-sm w-6">#{{ origIdx + 1 }}</span>
                                <span class="font-bold text-white text-sm">
                                    {{ t(team.c1) }}{{ team.c2 ? ' + ' + t(team.c2) : '' }}{{ team.c3 ? ' + ' + t(team.c3) : '' }}
                                </span>
                                <span class="text-xs text-amber-400 bg-amber-950/40 border border-amber-800/40 px-2 py-0.5 rounded font-mono">
                                    {{ tDynamic(team.rotationStateSummary?.rotName || '常規排軸') }}
                                </span>
                            </div>

                            <div class="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                                <span class="px-2 py-0.5 rounded border"
                                      :class="team.rotationStateSummary?.hasOpener ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-300' : 'bg-gray-800 border-gray-700 text-gray-400'">
                                    {{ team.rotationStateSummary?.hasOpener ? `${t('啟動軸')} (${team.rotationStateSummary.openerDuration}s)` : t('無獨立啟動軸') }}
                                </span>
                                <span class="px-2 py-0.5 rounded border"
                                      :class="team.rotationStateSummary?.hasSwitchConfigured ? 'bg-amber-950/50 border-amber-700/60 text-amber-300' : 'bg-cyan-950/50 border-cyan-700/60 text-cyan-300'">
                                    {{ team.rotationStateSummary?.hasSwitchConfigured ? `${t('手動鏡像表')} (${team.rotationStateSummary.switchNodesCount})` : t('轉火自動推演模式') }}
                                </span>
                            </div>
                        </div>

                        <!-- 單隊指定矩陣增益並重排當前編隊 -->
                        <div class="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 bg-transparent sm:bg-[#0d111a] border-0 border-y sm:border border-purple-500/25 sm:border-purple-500/30 rounded-none sm:rounded-lg px-0 py-2 sm:px-2.5 text-[11px] font-mono">
                            <div class="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1.5 sm:gap-2 min-w-0">
                                <span class="text-cyan-300 font-bold shrink-0">{{ t('單隊指定矩陣增益：') }}</span>
                                <select :value="team.forcedMatrixBuffId || ''"
                                        @change="onForceTeamMatrixBuffChange(team, $event.target.value)"
                                        :aria-label="t('單隊指定矩陣增益：')"
                                        class="w-full sm:w-auto bg-[#0a0a0c] text-amber-300 border border-gray-700 rounded-xl md:rounded px-2.5 md:px-2 py-2.5 md:py-1 text-[11px] font-bold focus:outline-none focus:border-purple-500 focus-visible:ring-2 focus-visible:ring-purple-400 min-w-0">
                                    <option value="">{{ t('自動依環境') }} ({{ t(team.appliedMatrixBuff?.name || '預設') }})</option>
                                    <option v-for="mb in matrixBuffOptions" :key="mb.id" :value="mb.id">
                                        [{{ t(mb.category) }}] {{ t(mb.name) }}
                                    </option>
                                    <option value="none">🚫 {{ t('無矩陣增益 (關閉)') }}</option>
                                </select>
                            </div>
                            <button type="button"
                                    @click="handleResimulateWithForcedBuffs"
                                    class="w-full sm:w-auto px-3 md:px-2.5 py-2.5 md:py-1 rounded-xl md:rounded bg-purple-600/80 hover:bg-purple-500 text-white font-bold text-[11px] border border-purple-400/40 transition-colors text-center">
                                🔄 {{ t('用此設定重排當前編隊') }}
                            </button>
                        </div>

                        <div class="flex flex-wrap items-center gap-1.5 text-xs font-mono">
                            <span class="text-gray-500 text-[11px]">{{ t('階段切換：') }}</span>
                            <template v-for="(phaseText, pIdx) in (team.rotationStateSummary?.phaseFlow || ['常規循環'])" :key="'pf-'+pIdx">
                                <span class="px-2 py-0.5 rounded font-bold"
                                      :class="phaseText.includes('啟動') ? 'bg-emerald-900/40 text-emerald-300 border border-emerald-700/50' 
                                             : (phaseText.includes('轉火') ? 'bg-amber-900/40 text-amber-300 border border-amber-700/50' 
                                             : 'bg-purple-900/40 text-purple-300 border border-purple-700/50')">
                                    {{ tDynamic(phaseText) }}
                                </span>
                                <span v-if="pIdx < (team.rotationStateSummary?.phaseFlow.length - 1)" class="text-gray-600 font-bold">➔</span>
                            </template>
                        </div>

                        <div v-if="showReportTextDetails && team.strategicSummary?.rules?.length" class="flex flex-col gap-2 text-xs font-mono bg-transparent sm:bg-[#0e121b] pt-2.5 px-0 pb-0 sm:p-2.5 rounded-none sm:rounded-lg border-0 border-t sm:border border-rose-500/25 sm:border-rose-500/30">
                            <div class="flex items-center justify-between gap-2 text-[11px] font-bold text-rose-300">
                                <span>🎯 {{ t('角色專屬資源消耗／跨波策略') }}</span>
                                <span class="text-gray-400 font-normal">{{ t('精算各波斬殺所需點數、控制溢傷並避開無效節點與抗性波') }}</span>
                            </div>
                            <div class="flex flex-col gap-1.5">
                                <div v-for="(rule, rIdx) in team.strategicSummary.rules" :key="'rule-'+rIdx"
                                     class="flex flex-col gap-0.5 bg-white/[0.02] sm:bg-black/35 border-0 border-l-2 sm:border border-rose-500/40 sm:border-gray-800/80 rounded-none sm:rounded pl-2 pr-1 py-1.5 sm:px-2 text-[11px]">
                                    <div class="flex flex-wrap items-center gap-1.5">
                                        <span class="px-1.5 py-0.5 rounded font-bold text-[10px]"
                                              :class="rule.category === 'hold_spend'
                                                  ? 'bg-rose-950/70 text-rose-200 border border-rose-500/40'
                                                  : (rule.category === 'kill_carryover'
                                                      ? 'bg-cyan-950/70 text-cyan-200 border border-cyan-500/40'
                                                      : 'bg-emerald-950/70 text-emerald-200 border border-emerald-500/40')">
                                            {{ rule.category === 'hold_spend' ? `🔥 ${t('可控儲備精算')}` : (rule.category === 'kill_carryover' ? `🔁 ${t('跨波繼承')}` : `⚡ ${t('開局啟動')}`) }}
                                        </span>
                                        <span class="text-amber-300 font-bold">{{ t(rule.char) }}</span>
                                        <span class="text-white font-bold">「{{ tDynamic(rule.skillName) }}」</span>
                                        <span class="text-gray-400">[{{ tDynamic(rule.sourceLabel) }}]</span>
                                        <span v-if="rule.category === 'hold_spend' && rule.maxCharges > 0"
                                              class="ml-auto bg-amber-950/60 text-amber-200 border border-amber-600/40 px-1.5 py-0.5 rounded text-[10px]">
                                            {{ t('開局') }} {{ rule.initialCharges ?? rule.maxCharges }}/{{ rule.maxCharges }}<template v-if="rule.gainPerCycle > 0"> · +{{ rule.gainPerCycle }}/{{ t('輪') }}</template> · {{ rule.burstWan }}w
                                        </span>
                                    </div>
                                    <div class="text-gray-300 leading-relaxed">{{ tDynamic(rule.ruleSummary) }}</div>
                                </div>
                            </div>
                            <div v-if="team.strategicSummary.events?.length" class="flex flex-col gap-1 pt-1.5 border-t border-gray-800/70">
                                <div class="text-[11px] text-gray-400 font-bold">{{ t('逐波執行紀錄:') }}</div>
                                <div v-for="(ev, sIdx) in team.strategicSummary.events" :key="'st-'+sIdx"
                                     class="text-[11px] px-2 py-1 rounded border"
                                     :class="ev.action === 'spend'
                                         ? 'bg-rose-950/35 border-rose-700/40 text-rose-200'
                                         : (ev.action === 'hold'
                                             ? 'bg-sky-950/35 border-sky-700/40 text-sky-200'
                                             : (ev.action === 'carryover'
                                                 ? 'bg-cyan-950/35 border-cyan-700/40 text-cyan-200'
                                                 : 'bg-emerald-950/35 border-emerald-700/40 text-emerald-200'))">
                                    <template v-if="ev.action === 'spend'">
                                        ⚔️ [{{ ev.wave }} · {{ ev.time }}s] <strong>{{ t(ev.char) }}</strong> {{ t('精算消耗') }}「{{ tDynamic(ev.skillName) }}」<span v-if="ev.spendCount > 0" class="text-amber-300 font-bold">×{{ ev.spendCount }}</span> (-{{ ev.burstWan }}w · {{ t('剩') }} {{ ev.remainingCharges }}/{{ ev.maxCharges }} · {{ tDynamic(ev.reason) }})
                                    </template>
                                    <template v-else-if="ev.action === 'hold'">
                                        🛡️ [{{ ev.wave }} · {{ ev.time }}s] <strong>{{ t(ev.char) }}</strong> {{ t('保留') }}「{{ tDynamic(ev.skillName) }}」({{ t('剩') }} {{ ev.remainingCharges }}/{{ ev.maxCharges }} · {{ tDynamic(ev.reason) }})
                                    </template>
                                    <template v-else-if="ev.action === 'carryover'">
                                        🔁 [{{ ev.wave }} ➔ {{ ev.nextWave }} · {{ ev.time }}s] <strong>{{ t(ev.char) }}</strong>「{{ tDynamic(ev.skillName) }}」{{ tDynamic(ev.reason) }}
                                    </template>
                                    <template v-else>
                                        ⚡ [{{ t('開局') }} {{ ev.wave }}] <strong>{{ t(ev.char) }}</strong>「{{ tDynamic(ev.skillName) }}」{{ tDynamic(ev.reason) }}
                                    </template>
                                </div>
                            </div>
                        </div>

                        <div v-if="team.transitionEvents?.length" class="flex flex-col gap-2 text-xs font-mono bg-transparent sm:bg-black/40 pt-2.5 px-0 pb-0 sm:p-2.5 rounded-none sm:rounded-lg border-0 border-t sm:border border-gray-800/80">
                            <div v-for="(ev, evIdx) in team.transitionEvents" :key="'ev-'+evIdx"
                                 class="text-gray-300 bg-white/[0.02] sm:bg-[#0d0f16] border-0 border-l-2 sm:border border-purple-500/50 sm:border-gray-800/90 rounded-none sm:rounded-lg pl-2.5 pr-1 py-1.5 sm:px-3 sm:py-2 flex flex-col gap-1.5">
                                <div class="flex flex-wrap items-center justify-between gap-2">
                                    <span class="flex flex-wrap items-center gap-1.5">
                                        <span>⚔️</span>
                                        <strong class="px-1.5 py-0.5 rounded bg-purple-900/60 border border-purple-500/40 text-purple-200">{{ tDynamic(ev.boss) }}</strong>
                                        <span class="text-cyan-300">{{ ev.teamTime ?? ev.time }}s</span>
                                        <span class="text-gray-400">[{{ formatPhaseLabel(ev.phase) }}]</span>
                                        <span><span class="text-amber-300 font-bold">{{ t(ev.killerChar) }}</span>「{{ tDynamic(ev.killerAction) }}」<template v-if="ev.actionIndex > 0"><strong class="text-rose-400">#{{ ev.actionIndex }}</strong> {{ t('斬殺') }}</template><template v-else><strong class="text-rose-400">{{ t('精算直接斬殺') }}</strong></template></span>
                                    </span>
                                    <div class="flex flex-wrap items-center gap-1.5 ml-auto text-[11px]">
                                        <span class="px-2 py-0.5 rounded bg-amber-950/60 border border-amber-500/40 text-amber-200 font-bold">
                                            💥 {{ t('當時傷害') }} {{ ev.killDmgWan ?? 0 }}w
                                        </span>
                                        <span class="px-2 py-0.5 rounded border font-bold"
                                              :class="(ev.overkillWan || 0) >= 5 ? 'bg-rose-950/60 border-rose-500/40 text-rose-200' : 'bg-gray-900/80 border-gray-700 text-gray-300'">
                                            {{ t('溢出') }} {{ ev.overkillWan ?? 0 }}w
                                        </span>
                                    </div>
                                </div>
                                <div v-if="ev.switchAnalysis" class="text-[11px] bg-amber-950/45 border border-amber-700/45 text-amber-200 px-2 py-1 rounded self-start">
                                    ➔ {{ t('自動轉火後續：') }} {{ t('餘') }} {{ ev.switchAnalysis.remainingNodes }} ({{ ev.switchAnalysis.remainingDur }}s) ·
                                    {{ ev.switchAnalysis.origDmgWan }}w ➔ <strong class="text-emerald-300">{{ ev.switchAnalysis.afterSwitchDmgWan }}w</strong>
                                    (<span class="text-rose-300">-{{ ev.switchAnalysis.lossPct }}%</span><template v-if="showReportTextDetails && ev.switchAnalysis.reasons?.length"> · {{ tDynamic(ev.switchAnalysis.reasons.join(' / ')) }}</template>)
                                </div>
                                <div v-if="showReportTextDetails && (ev.buffText || ev.bossDebuffText)" class="flex flex-col gap-1 text-[11px] leading-relaxed">
                                    <div class="pl-2 border-l-2 border-emerald-500/50 text-emerald-200">
                                        <strong class="text-emerald-400">{{ t('當前BUFF：') }}</strong>{{ tDynamic(ev.buffText || '無 (0層)') }}
                                    </div>
                                    <div class="pl-2 border-l-2 border-fuchsia-500/50 text-fuchsia-200">
                                        <strong class="text-fuchsia-400">BOSS DEBUFF: </strong>{{ tDynamic(ev.bossDebuffText || '無 (0層)') }}
                                    </div>
                                </div>
                                <div v-else-if="showReportTextDetails && ev.killerStacks?.length" class="flex flex-wrap items-center gap-1">
                                    <span v-for="(st, ksIdx) in ev.killerStacks" :key="'ks-'+ksIdx"
                                          class="text-[10px] px-1.5 py-0.5 rounded border font-bold"
                                          :class="st.kind === 'debuff'
                                              ? 'bg-fuchsia-950/60 border-fuchsia-500/40 text-fuchsia-200'
                                              : (st.kind === 'buff'
                                                  ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                                                  : 'bg-amber-950/60 border-amber-500/40 text-amber-200')">
                                        {{ tDynamic(st.label) }} {{ st.current }}/{{ st.max }}{{ tDynamic(st.unit) }}
                                    </span>
                                </div>
                            </div>
                        </div>

                        <details @toggle="onToggleBuffTimeline(team, origIdx, $event)"
                                 class="bg-transparent sm:bg-[#0b0e15] border-0 border-t sm:border border-cyan-500/30 rounded-none sm:rounded-lg pt-2.5 px-0 pb-0 sm:px-2.5 sm:py-2 text-xs font-mono">
                            <summary class="cursor-pointer text-cyan-300 font-bold select-none flex flex-wrap items-center justify-between gap-2">
                                <span>📊 {{ t('查看 Buff 狀態時間軸圖表（啟動軸／循環軸／轉火空白清算）') }}</span>
                            </summary>
                            <div class="mt-2.5">
                                <BuffTimelineChart v-if="buffTimelineDataMap[origIdx]"
                                                   :data="buffTimelineDataMap[origIdx]"
                                                   @copy="copyTextBlock(tDynamic(buffTimelineDataMap[origIdx].rawText), t('✅ 已複製 Buff 狀態時間軸！'))" />
                            </div>
                        </details>

                        <div class="flex justify-between items-center text-xs font-mono pt-1 text-gray-400 border-t border-gray-800/60">
                            <span>{{ t('作戰時長:') }} <strong class="text-white">{{ team.duration?.toFixed(1) || 0 }}s</strong> / 120s</span>
                            <div class="flex gap-3">
                                <span>{{ t('保底') }}: <strong class="text-emerald-400 font-bold">{{ Math.round(team.scoreMin || 0).toLocaleString() }}</strong></span>
                                <span v-if="team.scoreMedian > 0">{{ t('中位') }}: <strong class="text-cyan-300 font-bold">{{ Math.round(team.scoreMedian).toLocaleString() }}</strong></span>
                                <span>{{ t('極限') }}: <strong class="text-amber-400 font-bold">{{ Math.round(team.scoreMax || 0).toLocaleString() }}</strong></span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
      </div>
    </div>

    <!-- 🌟 擴增內容：耐力管理 Modal -->
    <Teleport to="body">
      <div v-if="showStaminaModal" role="dialog" aria-modal="true" :aria-label="t('共鳴者耐力上限自訂')" class="fixed inset-0 z-[9960] flex items-end md:items-center justify-center p-0 md:p-4 bg-black/80 backdrop-blur-md animate-fade-in overscroll-contain">
        <div class="bg-[#121216] w-full max-w-lg rounded-t-3xl md:rounded-2xl border border-amber-500/40 shadow-2xl overflow-hidden flex flex-col max-h-[90dvh] pb-safe mobile-sheet-enter overscroll-contain">
          <div class="md:hidden flex justify-center pt-2.5 pb-1 shrink-0 bg-gray-800">
            <span class="w-10 h-1 rounded-full bg-gray-600/70"></span>
          </div>
          <div class="bg-gray-800 px-5 py-3.5 border-b border-gray-700 flex justify-between items-center">
            <h3 class="text-base font-bold text-amber-300 flex items-center gap-2 m-0">
              <span>⏳</span> {{ t('共鳴者耐力上限自訂') }}
            </h3>
            <button type="button" @click="showStaminaModal = false" :aria-label="t('關閉')" class="text-gray-400 hover:text-white transition-colors font-bold w-8 h-8 rounded-full bg-gray-900/60 md:bg-transparent flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">✖</button>
          </div>
          <div class="p-4 bg-gray-900/60 border-b border-gray-800 flex gap-2.5 md:gap-3 items-center">
            <input v-model="staminaSearchQuery" type="text" name="stamina-search" autocomplete="off" :aria-label="t('🔍 搜尋角色名稱…')" :placeholder="t('🔍 搜尋角色名稱…')" 
                   class="flex-1 bg-[#0a0a0c] text-white border border-gray-700 rounded-xl md:rounded-lg px-3.5 md:px-3 py-2 md:py-1.5 text-xs focus:outline-none focus:border-amber-500 focus-visible:ring-2 focus-visible:ring-amber-400">
            <button type="button" @click="resetAllStaminaToDefault" class="text-xs text-rose-400 hover:text-rose-300 border border-rose-500/40 hover:bg-rose-900/20 px-3 py-2 md:py-1.5 rounded-xl md:rounded-lg transition-colors font-bold whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400">
              🔄 {{ t('恢復全部預設') }}
            </button>
          </div>
          <div class="flex-1 overflow-y-auto p-3.5 md:p-4 flex flex-col gap-2 custom-scrollbar bg-[#0a0a0c] overscroll-contain">
            <div v-for="c in modalFilteredCharacters" :key="'modal-stam-'+c.name"
                 class="char-card-cv flex justify-between items-center p-2.5 rounded-2xl md:rounded-xl border bg-gray-900/80 transition-colors gap-2"
                 :class="c.isMod ? 'border-amber-500/50 bg-amber-950/20' : 'border-gray-800'">
              <div class="flex items-center gap-2 min-w-0">
                <span class="font-bold text-sm text-gray-200 truncate">{{ t(c.name) }}</span>
                <span v-if="c.isCrisisOp" class="text-[9px] bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 px-1.5 py-0.5 rounded font-bold shrink-0">{{ t('危機特勤') }}</span>
                <span class="text-[10px] text-gray-500 font-mono shrink-0">({{ t('預設') }}: {{ c.defaultMax }}{{ t('次') }})</span>
                <span v-if="c.isMod" class="text-[9px] bg-amber-500/20 text-amber-300 border border-amber-500/40 px-1 py-0.2 rounded font-mono shrink-0">{{ t('已修改') }}</span>
              </div>
              <div class="flex bg-black/60 p-1 rounded-xl md:rounded-lg border border-gray-800 gap-1 font-mono text-xs shrink-0">
                <button v-for="val in [1, 2, 3]" :key="val" type="button" @click="setCharStamina(c.name, val)" class="px-2.5 py-1.5 md:py-1 rounded-lg md:rounded font-bold transition-[background-color,color,box-shadow] focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                        :class="c.currentMax === val ? 'bg-amber-500 text-black shadow-sm' : 'text-gray-400 hover:text-white hover:bg-gray-800'">
                  {{ val }}{{ t('次') }}
                </button>
              </div>
            </div>
          </div>
          <div class="bg-gray-800 px-5 py-3 border-t border-gray-700 flex justify-end">
            <button type="button" @click="showStaminaModal = false" class="w-full md:w-auto bg-amber-600 hover:bg-amber-500 text-black font-bold px-6 py-2.5 md:py-2 rounded-2xl md:rounded-xl transition-colors text-sm shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300">
              ✅ {{ t('完成') }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 🌟 擴增內容：漂泊者屬性選擇 Modal -->
    <Teleport to="body">
        <div v-if="showRoverSelectModal" role="dialog" aria-modal="true" :aria-label="t('選擇漂泊者屬性')" class="fixed inset-0 z-[9950] flex items-end md:items-center justify-center p-0 md:p-4 bg-black/75 backdrop-blur-sm animate-fade-in overscroll-contain">
            <div class="surface-panel w-full max-w-sm rounded-t-3xl md:rounded-2xl border border-yellow-500/40 shadow-2xl overflow-hidden flex flex-col pb-safe mobile-sheet-enter overscroll-contain">
                <div class="md:hidden flex justify-center pt-2.5 pb-1 shrink-0 bg-gray-800">
                  <span class="w-10 h-1 rounded-full bg-gray-600/70"></span>
                </div>
                <div class="bg-gray-800 px-4 py-3 border-b border-gray-700 flex justify-between items-center">
                    <h2 class="text-lg font-bold text-yellow-400 flex items-center gap-2 m-0"><span>✨</span> {{ t('選擇漂泊者屬性') }}</h2>
                    <button type="button" @click="cancelRoverSelection" :aria-label="t('關閉')" class="text-gray-400 hover:text-white transition-colors font-bold w-8 h-8 rounded-full bg-gray-900/60 md:bg-transparent flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400">✖</button>
                </div>
                <div class="p-4 md:p-5 flex flex-col gap-3">
                    <button v-for="rName in ownedRoverList" :key="rName" type="button"
                            @click="handleRoverSelection(rName)" 
                            class="py-3.5 md:py-3 px-4 rounded-2xl md:rounded-xl font-bold border transition-[transform,background-color,color] active:scale-[0.98] flex items-center justify-center bg-yellow-900/30 border-yellow-500/50 text-yellow-300 hover:bg-yellow-600 hover:text-black focus:outline-none focus-visible:ring-2 focus-visible:ring-yellow-400">
                        {{ t(rName) }}
                    </button>
                </div>
            </div>
        </div>
    </Teleport>

    <!-- 說明圖放大檢視 Lightbox -->
    <Teleport to="body">
        <div v-if="boardLightboxModal"
             role="dialog"
             aria-modal="true"
             :aria-label="boardLightboxModal.title || t('說明圖預覽')"
             @click="boardLightboxModal = null"
             class="fixed inset-0 z-[9960] bg-black/85 backdrop-blur-sm flex items-center justify-center p-2 md:p-4 overscroll-contain">
            <div class="relative max-w-5xl max-h-[90dvh] flex flex-col items-center gap-2.5 w-full md:w-auto" @click.stop>
                <div class="w-full flex items-center justify-between gap-2 px-1">
                    <span class="text-xs font-bold text-amber-200 truncate">{{ boardLightboxModal.title }}</span>
                    <div class="flex items-center gap-2 shrink-0">
                        <button type="button"
                                @click="boardLightboxModal = null"
                                class="bg-gray-900 hover:bg-gray-800 text-white border border-gray-700 rounded-xl md:rounded-lg px-3 py-1.5 md:py-1 text-xs font-bold cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
                            ✖ {{ t('關閉預覽') }}
                        </button>
                    </div>
                </div>
                <img :src="boardLightboxModal.src"
                     referrerpolicy="no-referrer"
                     width="1024"
                     height="640"
                     :alt="boardLightboxModal.title || 'Guide preview'"
                     class="max-w-full max-h-[82dvh] object-contain rounded-xl border border-gray-700 shadow-2xl bg-[#0b0c10]">
            </div>
        </div>
    </Teleport>

  </div>
</template>

<style scoped>
.animate-fade-in { animation: fadeIn 0.2s cubic-bezier(0.4, 0, 0.2, 1) forwards; }
@keyframes fadeIn { from { opacity: 0; transform: scale(0.98); } to { opacity: 1; transform: scale(1); } }
.custom-scrollbar::-webkit-scrollbar { width: 6px; height: 6px; }
.custom-scrollbar::-webkit-scrollbar-thumb { background: #374151; border-radius: 10px; }
@media (prefers-reduced-motion: reduce) {
  .animate-fade-in { animation: none; }
}
</style>