// src/core/loadoutStore.js
import { globalStore } from './store.js';
import {
    getDefaultSlotConfig,
    computeCharEffectiveStats,
    normalizeEchoSets,
    normalizeEchoCosts
} from '../data/combatDb.js';

function persistCharLoadouts() {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem('ww_char_loadouts', JSON.stringify(globalStore.charLoadouts));
        }
    } catch (e) {}
}

function persistCharCritRates() {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem('ww_char_crit_rates', JSON.stringify(globalStore.charCritRates));
        }
    } catch (e) {}
}

export function syncSavedLoadoutCritRates() {
    for (const [cName, st] of Object.entries(globalStore.charLoadouts || {})) {
        if (st && Array.isArray(st.slots) && st.slots.length > 0) {
            const activeIdx = st.activeSlot === 1 ? 1 : 0;
            const slotObj = st.slots[activeIdx] || st.slots[0];
            const eff = computeCharEffectiveStats(cName, slotObj);
            globalStore.charCritRates[cName] = Math.min(100, eff.critRate);
        }
    }
}

syncSavedLoadoutCritRates();

function normalizeSlotData(charName, slotIdx, slotData) {
    const base = getDefaultSlotConfig(charName, slotIdx);
    const merged = { ...base, ...(slotData || {}) };
    if (slotData && slotData.echoSetId !== undefined && !Array.isArray(slotData.echoSets)) {
        merged.echoSets = normalizeEchoSets({ echoSetId: slotData.echoSetId });
    } else {
        merged.echoSets = normalizeEchoSets(merged);
    }
    merged.echoCosts = normalizeEchoCosts(merged);
    const firstActiveSet = merged.echoSets.find(s => Number(s.setId) > 0 && Number(s.pieces) > 0) || merged.echoSets[0];
    merged.echoSetId = Number(firstActiveSet?.setId || merged.echoSetId || 0);
    merged.rc = Math.max(0, Math.min(6, Math.round(Number(merged.rc) || 0)));
    return merged;
}

const _peekDefaultLoadoutCache = new Map();
export function peekCharLoadoutState(charName) {
    if (!charName) return { activeSlot: 0, slots: [getDefaultSlotConfig('', 0), getDefaultSlotConfig('', 1)] };
    const existing = globalStore.charLoadouts[charName];
    if (existing && Array.isArray(existing.slots) && existing.slots.length >= 2) {
        return existing;
    }
    const customCr = globalStore.charCritRates[charName];
    const hasCustomCr = customCr !== undefined && !isNaN(parseFloat(customCr));
    if (!hasCustomCr && _peekDefaultLoadoutCache.has(charName)) {
        return _peekDefaultLoadoutCache.get(charName);
    }
    const s0 = getDefaultSlotConfig(charName, 0);
    const s1 = getDefaultSlotConfig(charName, 1);
    if (hasCustomCr) {
        const targetCr = parseFloat(customCr);
        const cur = computeCharEffectiveStats(charName, s0, { triggerPassives: s0.triggerPassives !== false });
        s0.echoCritRate = Math.max(0, Number((s0.echoCritRate + (targetCr - cur.critRate)).toFixed(1)));
        return { activeSlot: 0, slots: [s0, s1] };
    }
    const state = { activeSlot: 0, slots: [s0, s1] };
    _peekDefaultLoadoutCache.set(charName, state);
    return state;
}

export function getCharLoadoutState(charName) {
    if (!charName) return { activeSlot: 0, slots: [getDefaultSlotConfig('', 0), getDefaultSlotConfig('', 1)] };
    const key = charName;
    if (!globalStore.charLoadouts[key] || !Array.isArray(globalStore.charLoadouts[key].slots)) {
        const s0 = getDefaultSlotConfig(key, 0);
        const s1 = getDefaultSlotConfig(key, 1);
        // 若使用者先前已有設定暴擊率，保留進槽位 1
        if (globalStore.charCritRates[key] !== undefined && !isNaN(parseFloat(globalStore.charCritRates[key]))) {
            const targetCr = parseFloat(globalStore.charCritRates[key]);
            const cur = computeCharEffectiveStats(key, s0, { triggerPassives: s0.triggerPassives !== false });
            s0.echoCritRate = Math.max(0, Number((s0.echoCritRate + (targetCr - cur.critRate)).toFixed(1)));
        }
        globalStore.charLoadouts[key] = { activeSlot: 0, slots: [s0, s1] };
    }
    while (globalStore.charLoadouts[key].slots.length < 2) {
        globalStore.charLoadouts[key].slots.push(getDefaultSlotConfig(key, globalStore.charLoadouts[key].slots.length));
    }
    // 確保舊存檔升級為 3 聲骸套裝 + 5 聲骸 Cost 結構
    for (let i = 0; i < 2; i++) {
        const s = globalStore.charLoadouts[key].slots[i];
        if (!Array.isArray(s?.echoSets) || s.echoSets.length !== 3 || !Array.isArray(s?.echoCosts) || s.echoCosts.length !== 5) {
            globalStore.charLoadouts[key].slots[i] = normalizeSlotData(key, i, s);
        }
    }
    return globalStore.charLoadouts[key];
}

export function getActiveCharSlot(charName) {
    const state = getCharLoadoutState(charName);
    const idx = state.activeSlot === 1 ? 1 : 0;
    return state.slots[idx] || state.slots[0];
}

export function getCharStats(charName, slotIdx = null, options = {}) {
    const state = getCharLoadoutState(charName);
    const idx = slotIdx === 0 || slotIdx === 1 ? slotIdx : (state.activeSlot === 1 ? 1 : 0);
    const slot = state.slots[idx] || state.slots[0];
    return computeCharEffectiveStats(charName, slot, options);
}

export function switchCharSlot(charName, slotIdx) {
    const state = getCharLoadoutState(charName);
    state.activeSlot = slotIdx === 1 ? 1 : 0;
    const stats = computeCharEffectiveStats(charName, state.slots[state.activeSlot]);
    globalStore.charCritRates[charName] = Math.min(100, stats.critRate);
    persistCharCritRates();
    persistCharLoadouts();
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('ww-loadout-updated', { detail: { charName } }));
    }
    return state;
}

export function saveCharSlot(charName, slotIdx, slotData, setActive = true) {
    const state = getCharLoadoutState(charName);
    const idx = slotIdx === 1 ? 1 : 0;
    state.slots[idx] = normalizeSlotData(charName, idx, slotData);
    if (setActive) state.activeSlot = idx;
    const activeSlotObj = state.slots[state.activeSlot];
    const activeStats = computeCharEffectiveStats(charName, activeSlotObj);
    globalStore.charCritRates[charName] = Math.min(100, activeStats.critRate);
    persistCharCritRates();
    persistCharLoadouts();
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('ww-loadout-updated', { detail: { charName } }));
    }
    return idx === state.activeSlot ? activeStats : computeCharEffectiveStats(charName, state.slots[idx]);
}

export function setCharResonanceChain(charName, rcVal, slotIdx = null) {
    const state = getCharLoadoutState(charName);
    const idx = slotIdx === 0 || slotIdx === 1 ? slotIdx : (state.activeSlot === 1 ? 1 : 0);
    const clampedRc = Math.max(0, Math.min(6, Math.round(Number(rcVal) || 0)));
    const updated = { ...(state.slots[idx] || getDefaultSlotConfig(charName, idx)), rc: clampedRc };
    return saveCharSlot(charName, idx, updated, false);
}
