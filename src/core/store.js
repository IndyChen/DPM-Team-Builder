// src/core/store.js
import { reactive, shallowRef, markRaw, watch } from 'vue';
import { charData, characterOrder } from '../data/characters.js';

export const globalStore = reactive({
    ownedCharacters: new Set(),
    savedLineups: [],
    customStatsMap: {},
    teamDisplayCount: 16,
    activeDiffs: new Set(['🟩', '🔵', '⭐', '⚠️', '🧩']),
    charCritRates: {},
    charLoadouts: {},
    disabledRots: new Set(),
    rotReqFilterMode: 'strict',
    toasts: []
});

const VALID_ROT_REQ_FILTER_MODES = new Set(['strict', 'all', 'off']);

export function setRotReqFilterMode(mode) {
    const next = VALID_ROT_REQ_FILTER_MODES.has(mode) ? mode : 'strict';
    globalStore.rotReqFilterMode = next;
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem('ww_rot_req_filter_mode', JSON.stringify(next));
        }
    } catch (e) {}
    return next;
}

let _toastSeq = 0;
export function dismissToast(id) {
    const idx = globalStore.toasts.findIndex(x => x.id === id);
    if (idx !== -1) globalStore.toasts.splice(idx, 1);
}

export function pushToast(message, type = 'info', durationMs = 2600) {
    if (!message) return;
    const id = ++_toastSeq;
    globalStore.toasts.push({ id, message: String(message), type });
    if (globalStore.toasts.length > 4) {
        globalStore.toasts.splice(0, globalStore.toasts.length - 4);
    }
    if (typeof setTimeout === 'function' && durationMs > 0) {
        setTimeout(() => dismissToast(id), durationMs);
    }
}

export const dpsDataMap = shallowRef({});
globalStore.dpsDataMap = markRaw(dpsDataMap.value);

let cachedDefaultDpsData = null;
let dpsLoadPromise = null;

function buildDpsMapFromStorage(defaultList = cachedDefaultDpsData || []) {
    const tempMap = {};
    try {
        defaultList.forEach(d => {
            if (d && d.id) {
                tempMap[d.id] = markRaw(d);
            }
        });
    } catch (err) {
        console.error("官方排軸載入失敗", err);
    }

    try {
        const savedCustomRots = typeof localStorage !== 'undefined' ? localStorage.getItem('ww_custom_rotations_v2') : null;
        const customRots = savedCustomRots ? JSON.parse(savedCustomRots) : [];
        customRots.forEach(d => {
            const internalId = 'custom_rot_' + d.id;
            tempMap[internalId] = markRaw({
                id: internalId,
                c1: d.c1,
                c2: d.c2,
                c3: d.c3,
                dps: d.dps,
                rot: d.rot || "自訂排軸",
                diff: d.diff || "🧩",
                duration: d.duration || 25,
                totalDmg: d.totalDmg || (d.dps * 25),
                isUserCustom: true,
                baseCritRates: d.baseCritRates || d.critRates || {},
                buffCritRates: d.buffCritRates || d.extraCritRates || {},
                buffTriggerOverrides: d.buffTriggerOverrides || null,
                gridData: d.gridData || [],
                firstDuration: d.firstDuration || null,
                firstDps: d.firstDps || null,
                firstTotalDmg: d.firstTotalDmg || null,
                firstGridData: d.firstGridData || [],
                keybindData: d.keybindData || null,
                presetKeybindId: d.presetKeybindId || null,
                videoUrl: typeof d.videoUrl === 'string' ? d.videoUrl : '',
                videoTitle: typeof d.videoTitle === 'string' ? d.videoTitle : '',
                simUrl: typeof d.simUrl === 'string' ? d.simUrl : '',
                guideImages: Array.isArray(d.guideImages) ? d.guideImages.filter(Boolean) : [],
                guideNote: typeof d.guideNote === 'string' ? d.guideNote : '',
                hasSwitchRot: !!d.hasSwitchRot,
                switchDps: d.switchDps || null,
                switchDuration: d.switchDuration || 20,
                switchTotalDmg: d.switchTotalDmg || 0,
                switchGridData: d.switchGridData || [],
                requirements: Array.isArray(d.requirements) ? d.requirements : [],
                baselineLoadouts: (d.baselineLoadouts && typeof d.baselineLoadouts === 'object') ? d.baselineLoadouts : null
            });
        });
    } catch (e) {
        console.warn("自訂排軸載入失敗", e);
    }

    const rawMap = markRaw(tempMap);
    dpsDataMap.value = rawMap;
    globalStore.dpsDataMap = rawMap;
    return rawMap;
}

export async function ensureDpsDataLoaded() {
    if (cachedDefaultDpsData !== null) {
        return dpsDataMap.value;
    }
    if (!dpsLoadPromise) {
        dpsLoadPromise = import('../data/rotations.js')
            .then((mod) => {
                cachedDefaultDpsData = Array.isArray(mod.defaultDpsData) ? mod.defaultDpsData : [];
                return buildDpsMapFromStorage(cachedDefaultDpsData);
            })
            .catch((err) => {
                console.error("官方排軸動態載入失敗", err);
                dpsLoadPromise = null;
                return buildDpsMapFromStorage([]);
            });
    }
    return dpsLoadPromise;
}

export function reloadCustomRotations() {
    if (cachedDefaultDpsData === null) {
        return ensureDpsDataLoaded();
    }
    return buildDpsMapFromStorage(cachedDefaultDpsData);
}

export function initStore() {
    if (typeof localStorage === 'undefined') return;
    // 載入自訂角色庫
    try {
        const localCustomChars = JSON.parse(localStorage.getItem('ww_custom_characters') || '[]');
        localCustomChars.forEach(char => {
            charData[char.name] = {
                rarity: char.rarity,
                gen: char.gen,
                element: char.element || '衍射',
                max: char.max !== undefined ? char.max : 1,
                isCustom: true
            };
            if (!characterOrder.includes(char.name)) {
                characterOrder.push(char.name);
            }
        });
    } catch (e) {
        console.warn("自訂角色庫載入失敗", e);
    }

    try {
        const savedStats = localStorage.getItem('ww_custom_stats');
        if (savedStats) globalStore.customStatsMap = JSON.parse(savedStats);

        const savedCrit = localStorage.getItem('ww_char_crit_rates');
        if (savedCrit) globalStore.charCritRates = JSON.parse(savedCrit);

        const savedLoadouts = localStorage.getItem('ww_char_loadouts');
        if (savedLoadouts) {
            globalStore.charLoadouts = JSON.parse(savedLoadouts);
        }
    } catch (e) {
        console.warn("自訂資料庫初始化失敗", e);
    }

    const savedChars = localStorage.getItem('ww_owned_chars') || localStorage.getItem('ww_roster');
    if (savedChars && savedChars !== '{}') {
        try {
            const parsed = JSON.parse(savedChars);
            if (Array.isArray(parsed)) {
                globalStore.ownedCharacters.clear();
                parsed.forEach(c => globalStore.ownedCharacters.add(c));
            }
        } catch (e) {
            console.error("角色庫讀取失敗", e);
        }
    }

    try {
        const savedDisabled = JSON.parse(localStorage.getItem('ww_disabled_rots') || '[]');
        if (Array.isArray(savedDisabled)) {
            globalStore.disabledRots.clear();
            savedDisabled.forEach(id => globalStore.disabledRots.add(id));
        }
    } catch (e) {
        console.warn("禁用排軸清單讀取失敗", e);
    }

    try {
        let savedReqMode = localStorage.getItem('ww_rot_req_filter_mode');
        if (savedReqMode) {
            try { savedReqMode = JSON.parse(savedReqMode); } catch (e) {}
            if (VALID_ROT_REQ_FILTER_MODES.has(savedReqMode)) {
                globalStore.rotReqFilterMode = savedReqMode;
            }
        }
    } catch (e) {}
}

initStore();

let saveCharsTimeout = null;
let pendingOwnedCharsJson = null;

export function flushPendingStoreSaves() {
    try {
        if (typeof localStorage === 'undefined') return;
        if (saveCharsTimeout) {
            clearTimeout(saveCharsTimeout);
            saveCharsTimeout = null;
        }
        if (pendingOwnedCharsJson !== null) {
            localStorage.setItem('ww_owned_chars', pendingOwnedCharsJson);
            pendingOwnedCharsJson = null;
        }
    } catch (e) {}
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('beforeunload', flushPendingStoreSaves);
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushPendingStoreSaves();
    });
}

watch(() => Array.from(globalStore.ownedCharacters), (newVal) => {
    pendingOwnedCharsJson = JSON.stringify(newVal);
    if (saveCharsTimeout) clearTimeout(saveCharsTimeout);
    saveCharsTimeout = setTimeout(() => {
        saveCharsTimeout = null;
        if (pendingOwnedCharsJson !== null) {
            try {
                localStorage.setItem('ww_owned_chars', pendingOwnedCharsJson);
            } catch (e) {}
            pendingOwnedCharsJson = null;
        }
    }, 300);
});

// ============================
// 角色共鳴鏈輕量查詢 (供首屏名冊直接讀取，避免拉入 combatDb)
// ============================
export function getCardResonanceChain(charName) {
    if (!charName) return 0;
    const st = globalStore.charLoadouts[charName];
    if (st && Array.isArray(st.slots) && st.slots.length > 0) {
        const idx = st.activeSlot === 1 ? 1 : 0;
        return Number(st.slots[idx]?.rc || 0);
    }
    return charName === '清宵' ? 6 : 0;
}