// src/core/rotationRequirements.js
import {
    ECHO_SETS_DB,
    MAIN_ECHOES_DB,
    WEAPONS_DB,
    getDefaultSlotConfig,
    computeCharEffectiveStats,
    normalizeEchoSets,
    getEchoesForSets
} from '../data/combatDb.js';

export const ROT_REQ_FILTER_MODES = Object.freeze(['strict', 'all', 'off']);

export const ROVER_ELEMENT_MAP = Object.freeze({
    '光主': '衍射',
    '暗主': '湮滅',
    '風主': '氣動',
    '雷主': '導電',
    '火主': '熱熔',
    '冰主': '冷凝'
});

const VALID_REQ_TYPES = new Set(['minRc', 'echoSet', 'mainEcho', 'weapon', 'minEr', 'matrixBuff']);

const ECHO_SET_MAP = new Map((ECHO_SETS_DB || []).map(s => [Number(s.id), s]));
const MAIN_ECHO_MAP = new Map((MAIN_ECHOES_DB || []).map(e => [Number(e.id), e]));
const WEAPON_MAP = new Map((WEAPONS_DB || []).map(w => [Number(w.id), w]));

export function getBaseCharName(name) {
    if (!name) return '';
    return ROVER_ELEMENT_MAP[name] ? '漂泊者' : name;
}

export function normalizeRotationRequirements(rawReqs) {
    if (!Array.isArray(rawReqs) || rawReqs.length === 0) return [];
    const out = [];
    for (const r of rawReqs) {
        if (!r || !VALID_REQ_TYPES.has(r.type)) continue;
        const type = r.type;
        const char = type === 'matrixBuff' ? String(r.char || '').trim() : String(r.char || '').trim();
        if (type !== 'matrixBuff' && !char) continue;

        let value;
        if (type === 'matrixBuff') {
            value = true;
        } else {
            value = Number(r.value);
            if (!Number.isFinite(value) || value <= 0) continue;
            if (type === 'minRc') {
                value = Math.max(1, Math.min(6, Math.round(value)));
            }
        }

        const item = {
            char,
            type,
            value,
            strict: r.strict !== false
        };
        if (type === 'echoSet' && r.minPieces !== undefined && r.minPieces !== null && Number(r.minPieces) > 0) {
            item.minPieces = Math.max(1, Math.min(5, Math.round(Number(r.minPieces))));
        }
        if (r.label && String(r.label).trim()) {
            item.label = String(r.label).trim();
        }
        out.push(item);
    }
    return out;
}

export function getEffectiveRotationRequirements(rot) {
    const baseReqs = normalizeRotationRequirements(rot?.requirements);
    const hasMatrixReq = baseReqs.some(r => r.type === 'matrixBuff');
    if (!hasMatrixReq && typeof rot?.rot === 'string' && rot.rot.includes('[矩陣]')) {
        return [
            ...baseReqs,
            {
                char: '',
                type: 'matrixBuff',
                value: true,
                strict: false,
                label: '需啟用矩陣增益'
            }
        ];
    }
    return baseReqs;
}

export function resolveCharLoadoutForReq(charName, charLoadouts = {}) {
    const baseName = getBaseCharName(charName);
    const roverAttr = ROVER_ELEMENT_MAP[charName] || '衍射';
    const hasSpecificEntry = Boolean(charName && charLoadouts && charLoadouts[charName] && Array.isArray(charLoadouts[charName].slots) && charLoadouts[charName].slots.length > 0);
    const hasBaseEntry = Boolean(baseName && charLoadouts && charLoadouts[baseName] && Array.isArray(charLoadouts[baseName].slots) && charLoadouts[baseName].slots.length > 0);
    const entry = hasSpecificEntry
        ? charLoadouts[charName]
        : (hasBaseEntry ? charLoadouts[baseName] : null);

    const loadoutKey = hasSpecificEntry ? charName : (baseName || charName);
    const activeIdx = entry?.activeSlot === 1 ? 1 : 0;
    const otherIdx = activeIdx === 1 ? 0 : 1;

    const activeSlot = entry?.slots?.[activeIdx] || entry?.slots?.[0] || getDefaultSlotConfig(charName, activeIdx, roverAttr);
    let otherSlot = entry?.slots?.[otherIdx] || null;
    if (!entry && charName === '莉莉') {
        otherSlot = getDefaultSlotConfig(charName, otherIdx, roverAttr);
    }

    const stats = computeCharEffectiveStats(charName, activeSlot, { roverAttr });
    const otherStats = otherSlot ? computeCharEffectiveStats(charName, otherSlot, { roverAttr }) : null;

    return {
        activeIdx,
        otherIdx,
        activeSlot,
        otherSlot,
        stats,
        otherStats,
        loadoutKey,
        roverAttr
    };
}

export function checkSingleRequirement(req, slot, stats, env = {}) {
    const type = req?.type;
    if (type === 'minRc') {
        const reqVal = Number(req.value) || 0;
        const actual = Number(slot?.rc ?? stats?.rc ?? 0);
        return {
            met: actual >= reqVal,
            actualValue: actual,
            requiredText: `S${reqVal}`,
            actualText: `S${actual}`,
            shortLabel: `≥S${reqVal}`
        };
    }
    if (type === 'echoSet') {
        const sid = Number(req.value) || 0;
        const setObj = ECHO_SET_MAP.get(sid);
        const reqPieces = Number(req.minPieces) || Number(setObj?.pcCount) || 5;
        const normSets = normalizeEchoSets(slot || {});
        const matched = normSets.find(s => Number(s.setId) === sid);
        const actualPieces = Number(matched?.pieces || 0);
        const isOverCost = Boolean(stats?.echoValidation?.isOverCost);
        const setName = setObj?.name || `套裝#${sid}`;
        return {
            met: !isOverCost && actualPieces >= reqPieces,
            actualValue: actualPieces,
            requiredText: `${setName}(${reqPieces}件)`,
            actualText: stats?.echoSetSummary || stats?.echoSetName || '無套裝',
            shortLabel: `${setName}(${reqPieces})`
        };
    }
    if (type === 'mainEcho') {
        const eid = Number(req.value) || 0;
        const echoObj = MAIN_ECHO_MAP.get(eid);
        const actualEid = Number(slot?.mainEchoId || 0);
        const actualEcho = MAIN_ECHO_MAP.get(actualEid);
        const echoName = echoObj?.name || `聲骸#${eid}`;
        return {
            met: actualEid === eid,
            actualValue: actualEid,
            requiredText: echoName,
            actualText: actualEcho?.name || stats?.mainEchoName || '無',
            shortLabel: echoName
        };
    }
    if (type === 'weapon') {
        const wid = Number(req.value) || 0;
        const weapObj = WEAPON_MAP.get(wid);
        const actualWid = Number(slot?.weaponId || 0);
        const actualWeap = WEAPON_MAP.get(actualWid);
        const weapName = weapObj?.name || `武器#${wid}`;
        return {
            met: actualWid === wid,
            actualValue: actualWid,
            requiredText: weapName,
            actualText: actualWeap?.name || stats?.weaponName || '無',
            shortLabel: weapName
        };
    }
    if (type === 'minEr') {
        const reqEr = Number(req.value) || 100;
        const actualEr = Number(stats?.er || 100);
        return {
            met: actualEr >= reqEr - 0.05,
            actualValue: actualEr,
            requiredText: `${Math.round(reqEr)}%`,
            actualText: `${actualEr.toFixed(1)}%`,
            shortLabel: `充能≥${Math.round(reqEr)}%`
        };
    }
    if (type === 'matrixBuff') {
        const bid = env?.matrixBuffId || 'auto';
        const met = bid !== 'none';
        return {
            met,
            actualValue: bid,
            requiredText: '需啟用矩陣增益',
            actualText: met ? '已啟用' : '未啟用',
            shortLabel: '需啟用矩陣增益'
        };
    }
    return {
        met: true,
        actualValue: null,
        requiredText: '',
        actualText: '',
        shortLabel: req?.label || ''
    };
}

export function formatRequirementChip(item, t = (s) => s, tDynamic = (s) => s) {
    if (!item) return '';
    const prefix = item.met ? '✓' : (item.strict ? '🔒' : '⚠️');
    if (item.type === 'matrixBuff') {
        const desc = item.label ? t(item.label) : t('需啟用矩陣增益');
        return item.met ? `${prefix} ${t('矩陣增益已啟用')}` : `${prefix} ${desc}`;
    }
    const charLabel = t(item.char);
    if (item.type === 'minRc') {
        return item.met
            ? `${prefix} ${charLabel} ≥S${item.value}`
            : `${prefix} ${t('需')} ${charLabel} ≥S${item.value} (${t('目前')} S${item.actualValue ?? 0})`;
    }
    if (item.type === 'echoSet') {
        const setObj = ECHO_SET_MAP.get(Number(item.value));
        const reqPieces = Number(item.minPieces) || Number(setObj?.pcCount) || 5;
        const setName = tDynamic(setObj?.name || `套裝#${item.value}`);
        return item.met
            ? `${prefix} ${charLabel} ${setName}(${reqPieces})`
            : `${prefix} ${t('需')} ${charLabel} ${setName}(${reqPieces})`;
    }
    if (item.type === 'mainEcho') {
        const echoObj = MAIN_ECHO_MAP.get(Number(item.value));
        const echoName = t(echoObj?.name || `聲骸#${item.value}`);
        return item.met
            ? `${prefix} ${charLabel} ${echoName}`
            : `${prefix} ${t('需')} ${charLabel} ${echoName}`;
    }
    if (item.type === 'weapon') {
        const weapObj = WEAPON_MAP.get(Number(item.value));
        const weapName = t(weapObj?.name || `武器#${item.value}`);
        return item.met
            ? `${prefix} ${charLabel} ${weapName}`
            : `${prefix} ${t('需')} ${charLabel} ${weapName}`;
    }
    if (item.type === 'minEr') {
        const reqEr = Math.round(Number(item.value) || 100);
        const actEr = Number(item.actualValue || 100).toFixed(0);
        return item.met
            ? `${prefix} ${charLabel} ${t('充能')}≥${reqEr}%`
            : `${prefix} ${t('建議')} ${charLabel} ${t('充能')}≥${reqEr}% (${t('目前')} ${actEr}%)`;
    }
    return `${prefix} ${charLabel} ${item.label || item.shortLabel || ''}`.trim();
}

export function evaluateRotationRequirements(rot, charLoadouts = {}, env = {}) {
    const reqs = getEffectiveRotationRequirements(rot);
    if (reqs.length === 0) {
        return {
            hasRequirements: false,
            hasStrictRequirements: false,
            strictMet: true,
            allMet: true,
            items: [],
            unmetStrict: [],
            unmetSoft: [],
            metItems: [],
            quickSwitchCandidates: []
        };
    }

    const loadoutCache = new Map();
    const getResolved = (charName) => {
        if (!loadoutCache.has(charName)) {
            loadoutCache.set(charName, resolveCharLoadoutForReq(charName, charLoadouts));
        }
        return loadoutCache.get(charName);
    };

    const items = [];
    const unmetStrict = [];
    const unmetSoft = [];
    const metItems = [];
    const quickSwitchMap = new Map();

    for (const req of reqs) {
        if (req.type === 'matrixBuff') {
            const check = checkSingleRequirement(req, null, null, env);
            const item = {
                ...req,
                ...check,
                alternateSlotIdx: null,
                switchCharKey: null
            };
            items.push(item);
            if (item.met) metItems.push(item);
            else if (item.strict) unmetStrict.push(item);
            else unmetSoft.push(item);
            continue;
        }

        const resolved = getResolved(req.char);
        const check = checkSingleRequirement(req, resolved.activeSlot, resolved.stats, env);
        let alternateSlotIdx = null;
        let switchCharKey = null;

        if (!check.met && resolved.otherSlot && resolved.otherStats) {
            const altCheck = checkSingleRequirement(req, resolved.otherSlot, resolved.otherStats, env);
            if (altCheck.met) {
                alternateSlotIdx = resolved.otherIdx;
                switchCharKey = resolved.loadoutKey;
                const qKey = `${resolved.loadoutKey}|${resolved.otherIdx}`;
                if (!quickSwitchMap.has(qKey)) {
                    quickSwitchMap.set(qKey, {
                        char: req.char,
                        loadoutKey: resolved.loadoutKey,
                        targetSlotIdx: resolved.otherIdx
                    });
                }
            }
        }

        const item = {
            ...req,
            ...check,
            alternateSlotIdx,
            switchCharKey
        };
        items.push(item);
        if (item.met) metItems.push(item);
        else if (item.strict) unmetStrict.push(item);
        else unmetSoft.push(item);
    }

    return {
        hasRequirements: true,
        hasStrictRequirements: items.some(i => i.strict),
        strictMet: unmetStrict.length === 0,
        allMet: unmetStrict.length === 0 && unmetSoft.length === 0,
        items,
        unmetStrict,
        unmetSoft,
        metItems,
        quickSwitchCandidates: [...quickSwitchMap.values()]
    };
}

export function isRotationAllowedByFilterMode(rot, filterMode = 'strict', charLoadouts = {}, env = {}) {
    if (filterMode === 'off') return true;
    const evalRes = evaluateRotationRequirements(rot, charLoadouts, env);
    if (filterMode === 'all') return evalRes.allMet;
    return evalRes.strictMet;
}

export function buildBaselineCharLoadouts(rot) {
    const raw = rot?.baselineLoadouts;
    if (!raw || typeof raw !== 'object') return {};
    const out = {};
    for (const [charKey, patch] of Object.entries(raw)) {
        if (!charKey || !patch || typeof patch !== 'object') continue;
        const roverAttr = ROVER_ELEMENT_MAP[charKey] || '衍射';
        const baseSlot = getDefaultSlotConfig(charKey, 0, roverAttr);
        const merged = { ...baseSlot, ...patch };

        if (patch.echoSetId !== undefined && !Array.isArray(patch.echoSets)) {
            const sid = Number(patch.echoSetId) || 0;
            const setObj = ECHO_SET_MAP.get(sid);
            const pieces = Number(patch.pieces) || Number(setObj?.pcCount) || 5;
            merged.echoSets = [
                { setId: sid, pieces },
                { setId: 0, pieces: 0 },
                { setId: 0, pieces: 0 }
            ];
            merged.echoSetId = sid;
            if (patch.mainEchoId === undefined) {
                const setEchoes = getEchoesForSets([sid]);
                const fourCost = setEchoes.find(e => Number(e.cost || 4) === 4);
                const chosenEchoId = Number(fourCost?.id || setEchoes[0]?.id || 0);
                if (chosenEchoId > 0) merged.mainEchoId = chosenEchoId;
            }
        } else if (Array.isArray(patch.echoSets)) {
            merged.echoSets = patch.echoSets.map(s => ({
                setId: Number(s?.setId || 0),
                pieces: Number(s?.pieces || 0)
            }));
            while (merged.echoSets.length < 3) merged.echoSets.push({ setId: 0, pieces: 0 });
            const firstSet = merged.echoSets.find(s => s.setId > 0 && s.pieces > 0);
            if (firstSet) merged.echoSetId = firstSet.setId;
        }

        if (patch.rc !== undefined) {
            merged.rc = Math.max(0, Math.min(6, Math.round(Number(patch.rc) || 0)));
        }

        out[charKey] = {
            activeSlot: 0,
            slots: [merged, merged]
        };
    }
    return out;
}

export function buildBaselineLoadoutsFromRequirements(requirements = []) {
    const norm = normalizeRotationRequirements(requirements);
    const out = {};
    for (const r of norm) {
        if (!r.strict || !r.char || r.type === 'matrixBuff' || r.type === 'minEr') continue;
        if (!out[r.char]) out[r.char] = {};
        if (r.type === 'minRc') {
            out[r.char].rc = Math.max(Number(out[r.char].rc || 0), Number(r.value));
        } else if (r.type === 'echoSet') {
            out[r.char].echoSetId = Number(r.value);
            if (r.minPieces) out[r.char].pieces = Number(r.minPieces);
        } else if (r.type === 'mainEcho') {
            out[r.char].mainEchoId = Number(r.value);
        } else if (r.type === 'weapon') {
            out[r.char].weaponId = Number(r.value);
        }
    }
    return Object.keys(out).length > 0 ? out : null;
}
