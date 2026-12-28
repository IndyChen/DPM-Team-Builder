// src/core/core.js

import { charData, charAttrMap } from '../data/characters.js';
import { globalStore } from './store.js';
import { buildBaselineCharLoadouts, isRotationAllowedByFilterMode } from './rotationRequirements.js';
import {
    getEffectiveCharLoadout,
    getTeamOffsetCapabilities,
    getTeammateSharedBuffs,
    getPerTeammateSharedBuffBreakdown,
    makeZeroSharedObj,
    SHARED_BUFF_KEYS,
    GLOBAL_30S_OUTRO_CHARS,
    ULT_FIELD_DURATION,
    getCharMechanics,
    getSharedSkillTypeDmgPct,
    getCharOffensivePowerRatio,
    estimateNodeConcertoGain
} from './buffEngine.js';
import {
    getFeixueGuiRenProfile,
    shouldSpendFeixueGuiRen,
    getTeamStrategicMechanics,
    evaluateStrategicChargeDecision,
    analyzeRotationStackSnapshots,
    resolveMihangEchoCastKeys,
    countGridMihangStacks,
    estimateTeamMihangStacks,
    formatRotationStackReportText,
    formatStackBadgeText
} from './strategicMechanics.js';
export {
    getFeixueGuiRenProfile,
    shouldSpendFeixueGuiRen,
    getTeamStrategicMechanics,
    evaluateStrategicChargeDecision,
    analyzeRotationStackSnapshots,
    resolveMihangEchoCastKeys,
    countGridMihangStacks,
    estimateTeamMihangStacks,
    formatRotationStackReportText,
    formatStackBadgeText
};
import {
    ROLE_SKILLS_DB,
    ROLE_RC_DB,
    ROLE_INHERENT_DB,
    DUAL_MODE_ROLES,
    getCharOffsetCapabilities,
    buildSlotCombatSignature,
    computeCharEffectiveStats,
    getDefaultSlotConfig,
    getMatrixBuffNodeMultiplier,
    calcRealSkillDamage,
    parseKeybindShorthandText,
    compileKeybindSectionToGrid
} from '../data/buffsAndLoadoutsDb.js';
import { PRESET_KEYBIND_ROTATIONS } from '../data/presetKeybindRotations.js';
import {
    getMatrixBuffsByVersion,
    getMatrixBuffMetaById,
    S3_COMPUTE_SUPPORT_WHITELIST_SET,
    COMPUTE_SUPPORT_BUFF
} from '../data/matrixBuffs.js';

const PRESET_BY_ID_MAP = new Map((PRESET_KEYBIND_ROTATIONS || []).map(p => [p.id, p]));
const _parsedPresetShorthandCache = new Map();
const MAX_COMPILED_PRESET_GRID_CACHE = 400;
const compiledPresetGridCache = new Map();
export function clearCompiledPresetGridCache() {
    compiledPresetGridCache.clear();
}
function setCompiledPresetGridCache(key, val) {
    if (compiledPresetGridCache.size >= MAX_COMPILED_PRESET_GRID_CACHE) {
        const oldestKey = compiledPresetGridCache.keys().next().value;
        if (oldestKey !== undefined) compiledPresetGridCache.delete(oldestKey);
    }
    compiledPresetGridCache.set(key, val);
}
function getCompiledPresetGridsForTeam(team, env = null) {
    if (!team || !team.c1 || !team.presetKeybindId) return null;
    const lo1 = getEffectiveCharLoadout(team.c1, env);
    const lo2 = getEffectiveCharLoadout(team.c2, env);
    const lo3 = getEffectiveCharLoadout(team.c3, env);
    const loSig = `${lo1.hasCustomLoadout ? buildSlotCombatSignature(lo1.slot) : 'def'}__${lo1.stats?.totalAtk || 0}__${lo2.hasCustomLoadout ? buildSlotCombatSignature(lo2.slot) : 'def'}__${lo3.hasCustomLoadout ? buildSlotCombatSignature(lo3.slot) : 'def'}`;
    const xinModeKey = team?.appliedDualModes?.['心'] || '';
    const envKey = `${Number(env?.enemyLv || 100)}_${env?.bossRes !== undefined ? parseFloat(env.bossRes) : 0.10}`;
    const key = `${team.presetKeybindId}::${loSig}::${xinModeKey}::${envKey}`;
    if (compiledPresetGridCache.has(key)) return compiledPresetGridCache.get(key);

    const preset = PRESET_BY_ID_MAP.get(team.presetKeybindId);
    if (!preset || !preset.shorthand) {
        setCompiledPresetGridCache(key, null);
        return null;
    }
    const cacheParseKey = preset.id || `${preset.c1}|${preset.c2 || ''}|${preset.c3 || ''}`;
    let parsed = _parsedPresetShorthandCache.get(cacheParseKey);
    if (!parsed) {
        parsed = parseKeybindShorthandText(preset.shorthand, preset);
        _parsedPresetShorthandCache.set(cacheParseKey, parsed);
    }
    const ctx = {
        enemyLv: Number(env?.enemyLv || 100),
        enemyRes: env?.bossRes !== undefined ? parseFloat(env.bossRes) : 0.10,
        extraAtkPct: 0,
        extraDmgBonusPct: 0,
        extraAmplifyPct: 0,
        teamMembers: [preset.c1, preset.c2, preset.c3].filter(Boolean),
        appliedDualModes: team?.appliedDualModes || null,
        getCharSlot: (ch) => getEffectiveCharLoadout(ch, env).slot,
        getCharStats: (ch) => getEffectiveCharLoadout(ch, env).stats
    };
    const loop = compileKeybindSectionToGrid(parsed.loopSegments, ctx);
    const opener = compileKeybindSectionToGrid(parsed.openerSegments, ctx);
    const res = {
        gridData: loop.nodes || [],
        firstGridData: opener.nodes || [],
        duration: loop.totalDuration || 25,
        firstDuration: opener.totalDuration || 28
    };
    setCompiledPresetGridCache(key, res);
    return res;
}

export let isEngineRunning = false;

// 4.0 (S3-1 心明魘滅 Cycle 8) 矩陣表定基礎血量 (單位：萬，來源：遊戲客戶端 DB 參數整理)
const HP_BASE_40 = {
    1: [729.6274, 729.6274, 729.6274, 729.6274, 802.5902],
    2: [1144.9980, 1144.9980, 1144.9980, 1144.9980, 1530.7638],
    3: [2326.6827, 2326.6827, 2326.6827, 2326.6827, 2326.6827]
};

export const MATRIX_BOSS_PRESETS = {
    '4.0': {
        names: ['無常凶鷺', '海維夏', '飛廉之猩', '天演溯心', '矩陣奇藏'],
        resTags: ['湮滅', '衍射', '氣動', '導電', ''],
        resPenalties: [25, 25, 25, 25, 0]
    }
};

export function resolveMatrixVersion() {
    return '4.0';
}

export let bossHPMap = {};
export const ttkCache = new Map(); // 保留供外部相容匯入之舊版快取符號

export const ROVER_VARIANTS = ['光主', '暗主', '風主', '雷主', '火主', '冰主'];
export function getBase(n) { return ROVER_VARIANTS.includes(n) ? '漂泊者' : n; }

const ROVER_ELEMENT_MAP = {
    '光主': '衍射', '暗主': '湮滅', '風主': '氣動',
    '雷主': '導電', '火主': '熱熔', '冰主': '冷凝'
};

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function getCharElement(charName) {
    if (!charName) return '';
    return ROVER_ELEMENT_MAP[charName] 
        || charAttrMap[charName] 
        || charData[charName]?.element 
        || charAttrMap[getBase(charName)] 
        || charData[getBase(charName)]?.element 
        || charName;
}

export function getBossScoreMultiplier(idx, env) {
    if (env && env.bossMultipliers && env.bossMultipliers[idx - 1] !== undefined && env.bossMultipliers[idx - 1] !== null) {
        return parseFloat(env.bossMultipliers[idx - 1]);
    }
    return idx === 5 ? 1.1 : 1.0;
}

// 依據輪次 (R1 / R2 / R3+) 與首領位置取得每萬點傷害積分倍率
export function getBossEffectiveRatio(r, idx, env) {
    let baseRatio = 10.43;
    if (env && Array.isArray(env.roundRatios) && env.roundRatios.length >= 3) {
        if (r === 1) baseRatio = parseFloat(env.roundRatios[0]) || 8.34;
        else if (r === 2) baseRatio = parseFloat(env.roundRatios[1]) || 9.60;
        else baseRatio = parseFloat(env.roundRatios[2]) || 10.43;
    } else {
        if (r === 1) baseRatio = 8.34;
        else if (r === 2) baseRatio = 9.60;
        else baseRatio = (env && env.scoreRatio) ? parseFloat(env.scoreRatio) : 10.43;
    }

    const mult = getBossScoreMultiplier(idx, env);
    if (idx === 5 && Math.abs(mult - 1.1) < 0.001) {
        if (Math.abs(baseRatio - 8.34) < 0.001) return 9.18;
        if (Math.abs(baseRatio - 9.60) < 0.001) return 10.55;
        if (Math.abs(baseRatio - 10.43) < 0.001) return 11.47;
    }
    return parseFloat((baseRatio * mult).toFixed(4));
}

export function getBossKillBonus(idx, env) {
    if (idx !== 5) return 0;
    if (env && env.bossKillBonus !== undefined && env.bossKillBonus !== null) {
        return parseFloat(env.bossKillBonus) || 0;
    }
    return 1000;
}

function getEnvParams(env) {
    return {
        ratio: (env && env.scoreRatio) ? parseFloat(env.scoreRatio) : 10.43,
        bTime: (env && env.battleTime !== undefined) ? parseFloat(env.battleTime) : 120,
        eTime: (env && env.entryTime !== undefined) ? parseFloat(env.entryTime) : 1.0,
        tTime: (env && env.transTime !== undefined) ? parseFloat(env.transTime) : 1.5,
        pen110: (env && env.pen110 !== undefined) ? parseFloat(env.pen110) : 1.0,
        pen120: (env && env.pen120 !== undefined) ? parseFloat(env.pen120) : 1.0,
    };
}

export function initBossHPMap(envSettings) {
    let growth = (envSettings && envSettings.hpGrowth !== undefined) ? (envSettings.hpGrowth / 100) : 0.05;
    let customMap = (envSettings && envSettings.customHpMap) ? envSettings.customHpMap : {};
    
    const HP_BASE = HP_BASE_40;
    const defR1 = 729.63;
    const defR2 = 1145.00;
    const defR3 = 2326.68;

    bossHPMap = {}; 
    for (let r = 1; r <= 20; r++) {
        for (let i = 1; i <= 5; i++) {
            let key = `R${r}-${i}`;
            const rawCustom = customMap[key];
            if (rawCustom !== undefined && rawCustom !== null && rawCustom !== '') {
                const cNum = parseFloat(rawCustom);
                // Ignore stale legacy 3.8 default W5 overrides so upgrading from 3.8 keeps exact 4.0 table values
                const isStale38R15 = key === 'R1-5' && Math.abs(cNum - 617.38) < 0.02;
                const isStale38R25 = key === 'R2-5' && Math.abs(cNum - 1275.61) < 0.02;
                if (!isStale38R15 && !isStale38R25) {
                    bossHPMap[key] = { value: cNum, isDefault: false };
                    continue;
                }
            }
            if (r <= 3) {
                let baseVal = HP_BASE[r][i - 1];
                if (envSettings) {
                    if (r === 1 && envSettings.r1_hp !== undefined && i !== 5 && Math.abs(envSettings.r1_hp - defR1) > 0.02 && Math.abs(envSettings.r1_hp - 561.25) >= 0.02) baseVal = envSettings.r1_hp;
                    if (r === 2 && envSettings.r2_hp !== undefined && i !== 5 && Math.abs(envSettings.r2_hp - defR2) > 0.02 && Math.abs(envSettings.r2_hp - 954.15) >= 0.02) baseVal = envSettings.r2_hp;
                    if (r === 3 && envSettings.r3_hp !== undefined && Math.abs(envSettings.r3_hp - defR3) > 0.02 && Math.abs(envSettings.r3_hp - 1938.90) >= 0.02) baseVal = envSettings.r3_hp;
                }
                bossHPMap[key] = { value: baseVal, isDefault: true };
            } else {
                const useCustomR3 = envSettings && envSettings.r3_hp && Math.abs(envSettings.r3_hp - defR3) > 0.02 && Math.abs(envSettings.r3_hp - 1938.90) >= 0.02;
                let baseR3Val = useCustomR3 ? envSettings.r3_hp : HP_BASE[3][i - 1];
                let stepsAfterR3 = (r - 4) * 5 + i;
                let hpVal = baseR3Val * (1 + growth * stepsAfterR3);
                bossHPMap[key] = { value: hpVal, isDefault: true };
            }
        }
    }
}

export function getBossMaxHP(r, idx) { return (bossHPMap[`R${r}-${idx}`]?.value) || 400; }

export function getBossResistanceMultiplier(env, teamAttr, bossIdx) {
    let mul = 1.0;
    if (env?.resTags && env.resTags[bossIdx - 1] === teamAttr) {
        mul *= (1 - ((env.resPenalties ? (env.resPenalties[bossIdx - 1] || 0) : 0) / 100));
    }
    return Math.max(0.1, mul);
}

/**
 * 依據當前隊伍與排軸節點獨立計算該 Boss 專屬減傷與條件式消除/增傷倍率（不跨王、不繼承給下一隊）
 */
// 可複用之歷期首領機制計算公式（供未來週期輪調留用）
export const REUSABLE_BOSS_MECHANIC_FORMULAS = {
    // 飛廉之猩 (破枷之怒): 9100002401 (Prop=16 +20% 減傷) + 9100002404 (Prop=16 每層諧度破壞 -12.5% 減傷，上限4層) -> 0.80 + 0.125 * k
    evalFeilianPojia(env, team, gridAll = [], caps = {}) {
        let tuneStacks = 0;
        if (env?.bossTuneStacks !== undefined) {
            tuneStacks = Math.max(0, Math.min(4, Number(env.bossTuneStacks) || 0));
        } else if (env?.tuneBreaks !== undefined) {
            tuneStacks = Math.max(0, Math.min(4, Number(env.tuneBreaks) || 0));
        } else if (gridAll.length > 0) {
            const execNodes = gridAll.filter(n =>
                n && (n.skill === '處決' || n.skill === '諧度破壞' || n.skillType === '震諧' || /處決|諧度破壞/.test(n.action || ''))
            ).length;
            tuneStacks = Math.min(4, execNodes > 0 ? execNodes * 2 : (caps.tuneShift ? 2 : 0));
        } else if (caps.tuneShift) {
            tuneStacks = 2;
        }
        const factor = 0.80 + 0.125 * tuneStacks;
        return {
            factor,
            prop16Mult: factor,
            label: tuneStacks > 0 ? `破枷之怒(-20%)·諧度${tuneStacks}層(+${tuneStacks * 12.5}%)` : '破枷之怒(-20%)'
        };
    },
    // 達妮婭 (異常/霜結): 8003900105 (FT=128 +25% 異常效應) + 8003900106 (FT=128 +30% 霜結 15s)
    evalDaniyaFrostbite(env, caps = {}) {
        if (caps.frostbite) return { factor: 1.30, ft128Add: 0.30, ft128AnomalyAdd: 0.25, label: '基礎特性(霜結+30%)' };
        if (caps.anomaly) {
            const f = env?.skillType === '效應' ? 1.25 : 1.06;
            return { factor: f, ft128Add: Number((f - 1).toFixed(4)), ft128AnomalyAdd: 0.25, label: '基礎特性(異常+25%)' };
        }
        return { factor: 1.0, label: '' };
    },
    // 無冠者 (戰爭藝術): 9102002232 (FT=127 bucket 6 同奏入場 +40% 30s)
    evalCrownlessUnison(caps = {}) {
        if (caps.concerto) return { factor: 1.40, ft127Add: 0.40, label: '戰爭藝術(同奏+40%)' };
        return { factor: 1.0, label: '' };
    },
    // 辛吉勒姆 (壁壘/迷航): 9102000904 (Prop=16 減傷 25% -> 0.75x) * (1 + FT128 迷航 10%*k + 5層額外30%)
    evalSigillumMihang(env, team, gridAll = []) {
        let stacks = 0;
        if (env?.bossEchoStacks !== undefined) {
            stacks = Math.max(0, Math.min(5, Number(env.bossEchoStacks) || 0));
        } else if (gridAll.length > 0) {
            stacks = countGridMihangStacks(gridAll, team, env);
        } else if (team?.c1) {
            const compiled = (env?.usePresetKeybindGrids !== false) ? getCompiledPresetGridsForTeam(team, env) : null;
            const compiledGrid = compiled
                ? [...(compiled.firstGridData || []), ...(compiled.gridData || [])]
                : [];
            if (compiledGrid.length > 0) {
                stacks = countGridMihangStacks(compiledGrid, team, env);
            } else {
                stacks = estimateTeamMihangStacks(team, env);
            }
        }
        const bonus = stacks * 0.10 + (stacks >= 5 ? 0.30 : 0);
        const factor = 0.75 * (1 + bonus);
        return {
            factor,
            prop16Mult: 0.75,
            ft128Add: bonus,
            label: stacks > 0 ? `壁壘(-25%)·迷航${stacks}層(+${Math.round(bonus * 100)}%)` : '壁壘協議(-25%)'
        };
    }
};

export function getBossMechanicMultiplier(env, team, bossIdx) {
    if (env?.enableBossMechanics === false || bossIdx === 5) {
        return { factor: 1.0, label: '' };
    }
    const gridAll = [
        ...(Array.isArray(team?.firstGridData) ? team.firstGridData : []),
        ...(Array.isArray(team?.gridData) ? team.gridData : [])
    ];
    const caps = team ? getTeamOffsetCapabilities(team, team?.appliedDualModes || null) : {};

    // 4.0 (S3-1 心明魘滅 Cycle 8)
    if (bossIdx === 1) {
        // [Client Verified 4.0.8] 無常凶鷺 BB[87]: 恆諧·偏移 FT=128 +30% (30s) + 受治療5s內對無常凶鷺 FT=127 +10%
        const membersRaw = [team?.c1, team?.c2, team?.c3].filter(Boolean);
        const CONTINUOUS_HEALERS = new Set(['守岸人', '維里奈', '白芷', '穗穗', '莫寧', '莉莉', '卜靈', '尤諾', '布蘭特', '坎特蕾拉', '千咲', '露希爾']);
        const BURST_HEALERS = new Set(['釉瑚', '鑒心', '安娜']);
        let healAdd = 0;
        for (const m of membersRaw) {
            const bm = getBase(m);
            if (CONTINUOUS_HEALERS.has(bm) || m === '風主' || m === '漂泊者·氣動') {
                healAdd = 0.10;
                break;
            }
            if (BURST_HEALERS.has(bm)) {
                healAdd = Math.max(healAdd, 0.05);
            }
        }
        if (healAdd < 0.10 && gridAll.some(n => n && /治療|回復生命|回血/.test(`${n.action || ''} ${n.skill || ''}`))) {
            healAdd = Math.max(healAdd, 0.05);
        }
        const hxAdd = caps.hengxie ? 0.30 : 0;
        const factor = (1 + healAdd) * (1 + hxAdd);
        const parts = [];
        if (hxAdd > 0) parts.push('恆諧+30%');
        if (healAdd > 0) parts.push(`治療+${Math.round(healAdd * 100)}%`);
        return {
            factor,
            ft127Add: healAdd,
            ft128Add: hxAdd,
            label: parts.length > 0 ? `孤影無存(${parts.join('·')})` : ''
        };
    }

    if (bossIdx === 2) {
        // [Client Verified 4.0.8] 海維夏 BB[88]: 震諧傷害最終+100%，震諧·偏移狀態下被諧度破壞命中時受傷最終+15% (15s)
        if (!caps.zhenxie) return { factor: 1.0, label: '' };
        let zhenxieShare = 0.10;
        let totalDmg = 0;
        let zhenDmg = 0;
        for (let i = 0; i < gridAll.length; i++) {
            const n = gridAll[i];
            const d = parseFloat(n?.dmg) || 0;
            if (d <= 0) continue;
            totalDmg += d;
            const st = n.skillType || n.skillMeta?.skillType || '';
            if (st === '震諧' || /震諧/.test(`${n.action || ''} ${n.skill || ''}`)) {
                zhenDmg += d;
            }
        }
        if (totalDmg > 0) zhenxieShare = zhenDmg / totalDmg;
        const ft128Add = 0.15 + zhenxieShare;
        return {
            factor: 1 + ft128Add,
            ft128Add,
            label: `基礎特性(偏移破壞+15%·震諧佔比${Math.round(zhenxieShare * 100)}%×100%)`
        };
    }

    if (bossIdx === 3) {
        // 飛廉之猩 BB[89]: 破枷之怒
        return REUSABLE_BOSS_MECHANIC_FORMULAS.evalFeilianPojia(env, team, gridAll, caps);
    }

    if (bossIdx === 4) {
        // [Client Verified 4.0.8] 天演溯心 BB[90]: 同奏入場獲【悖謬】(最多2層，每層+15% FT=128，達2層全屬性抗性歸0 -> 1.0/0.8=1.25x)
        if (caps.concerto) {
            return {
                factor: 1.30,
                ft128Add: 0.30,
                overrideResMul: 1.25,
                label: '基礎特性(悖謬2層+30%·全抗歸0)'
            };
        }
        return { factor: 1.0, label: '' };
    }

    return { factor: 1.0, label: '' };
}

export function combineMatrixAndBossMultiplier(matrixRes, bossMech) {
    const m127 = Number(matrixRes?.ft127Add || 0);
    const m128 = Number(matrixRes?.ft128Add || 0);
    const b127 = Number(bossMech?.ft127Add || 0);
    const b128 = Number(bossMech?.ft128Add || 0);
    if ((m127 > 0 && b127 > 0) || (m128 > 0 && b128 > 0)) {
        const prop16 = bossMech?.prop16Mult !== undefined ? Number(bossMech.prop16Mult) : 1.0;
        const mult127 = 1 + m127 + b127;
        const mult128 = 1 + m128 + b128;
        return prop16 * mult127 * mult128;
    }
    return Number(matrixRes?.finalMult || 1.0) * Number(bossMech?.factor || 1.0);
}

export function getCombatMultiplier(env, teamAttr, charName, bossIdx, team = null) {
    const resolvedAttr = teamAttr || getCharElement(charName || team?.c1);
    const resMul = getBossResistanceMultiplier(env, resolvedAttr, bossIdx);
    const mech = getBossMechanicMultiplier(env, team || (charName ? { c1: charName } : null), bossIdx);
    const effResMul = mech.overrideResMul !== undefined ? mech.overrideResMul : resMul;
    const mat = team?.appliedMatrixBuff;
    if (mat && mat.finalMult > 0 && ((mat.ft127Add > 0 && mech.ft127Add > 0) || (mat.ft128Add > 0 && mech.ft128Add > 0))) {
        const combined = combineMatrixAndBossMultiplier(mat, mech);
        const effBossFactor = combined / mat.finalMult;
        return Math.max(0.1, effResMul * effBossFactor);
    }
    return Math.max(0.1, effResMul * mech.factor);
}

// [Moved to ./buffEngine.js]: getEffectiveCharLoadout, getTeamOffsetCapabilities, getTeammateSharedBuffs, calcEffectiveLoadoutScale, getCharMechanics
function buildTeamRcMap(team, env) {
    const rcMap = {};
    for (const m of [team?.c1, team?.c2, team?.c3].filter(Boolean)) {
        rcMap[getBase(m)] = getEffectiveCharLoadout(m, env)?.slot?.rc || 0;
    }
    return rcMap;
}

export function buildTeamMatrixContext(team, env, modeMap = null) {
    const baseCtx = env?.matrixContext || {};
    const grid = team?.gridData || [];
    const members = [team?.c1, team?.c2, team?.c3].filter(Boolean);
    let autoTune = false, autoZhenApplier = false, autoJi = false, autoHengxie = false, autoHaipo = false, autoAnom = false, autoFrost = false, autoJubao = false;
    let autoTeamShield = false, autoConc = false, autoEchoDmg = false;
    const selfShieldCharSet = new Set();
    const hengxieCharSet = new Set();
    for (const m of members) {
        const bm = getBase(m);
        const mode = modeMap?.[bm] || modeMap?.[m] || null;
        const rc = getEffectiveCharLoadout(m, env)?.slot?.rc || 0;
        const mc = getCharMechanics(m, mode, rc);
        if (!mc) continue;
        if (mc.tuneShift) autoTune = true;
        if (mc.zhenxieApplier !== undefined ? mc.zhenxieApplier : (mc.zhenxie && mc.tuneShift)) autoZhenApplier = true;
        if (mc.jixie) autoJi = true;
        if (mc.hengxie) { autoHengxie = true; if (bm) hengxieCharSet.add(bm); }
        if (mc.haipo) autoHaipo = true;
        if (mc.anomaly) autoAnom = true;
        if (mc.frostbite) autoFrost = true;
        if (getCharOffsetCapabilities?.(bm, mode)?.jubeo) autoJubao = true;
        if (mc.teamShield !== undefined ? mc.teamShield : (mc.shield && !mc.selfShieldOnly)) autoTeamShield = true;
        if (mc.selfShieldOnly && bm) selfShieldCharSet.add(bm);
        if (mc.concerto) autoConc = true;
        if (mc.echoDmg) autoEchoDmg = true;
    }
    const hasTuneShiftNode = grid.some(n => {
        if (!n) return false;
        const text = `${n.action || ''} ${n.skill || ''} ${n.skillType || ''} ${n.skillMeta?.skillType || ''}`;
        return /偏移/.test(text);
    });
    const hasZhenxieNode = grid.some(n => {
        if (!n) return false;
        // 莫寧／露希爾的震諧響應僅能響應隊友施加的震諧·干涉，單獨帶時不可主動觸發震諧標籤
        const nb = getBase(n.char || '');
        if (nb === '莫寧' || nb === '露希爾') return false;
        const st = n.skillType || n.skillMeta?.skillType || '';
        const text = `${n.action || ''} ${n.skill || ''} ${st}`;
        return st === '震諧' || /震諧/.test(text);
    });
    const hasHengxieNode = grid.some(n => n && getBase(n.char || '') !== '露希爾' && /恆諧|恒諧/.test(`${n.action || ''} ${n.skill || ''} ${n.skillType || ''}`));
    const hasJubaoNode = grid.some(n => n && /聚爆/.test(`${n.action || ''} ${n.skill || ''}`));
    const hasAnomalyNode = grid.some(n => n?.skill === '效應' || n?.skillType === '效應');
    const hasTuneCap = autoTune || hasTuneShiftNode || hasHengxieNode;
    const pick = (key, autoVal) => (baseCtx[key] !== undefined ? Boolean(baseCtx[key]) : Boolean(autoVal));
    const hasTeamShield = pick('teamHasShield', autoTeamShield);
    return {
        teamHasTuneShift: baseCtx.teamHasTuneShift !== undefined ? Boolean(baseCtx.teamHasTuneShift) : Boolean(hasTuneCap),
        teamHasAnomaly: pick('teamHasAnomaly', autoAnom || hasAnomalyNode),
        teamHasFrostbite: pick('teamHasFrostbite', autoFrost),
        teamHasJubao: pick('teamHasJubao', autoJubao || hasJubaoNode),
        teamHasZhenxie: pick('teamHasZhenxie', autoZhenApplier || hasZhenxieNode),
        teamHasJixie: pick('teamHasJixie', autoJi && hasTuneCap),
        teamHasHengxie: pick('teamHasHengxie', autoHengxie || hasHengxieNode),
        hengxieChars: [...hengxieCharSet],
        teamHasHaipo: pick('teamHasHaipo', autoHaipo),
        teamHasTeamShield: hasTeamShield,
        teamHasShield: hasTeamShield,
        selfShieldChars: baseCtx.teamHasShield !== undefined ? [] : [...selfShieldCharSet],
        teamHasConcerto: pick('teamHasConcerto', autoConc),
        teamHasEchoDmg: pick('teamHasEchoDmg', autoEchoDmg)
    };
}

export function isTeamEligibleForMatrixBuff(buffId, ctxBase = {}) {
    return true;
}

const PRE_COMBAT_0S_TRIGGERS = {
    '緋雪': { label: '脫戰≥4s 鍛雪儲備', minRc: 0, durationSec: 999 },
    '奧古斯塔': { label: '脫戰≥4s 固有2 威懾/以眾願為冕', minRc: 0, durationSec: 30, grantsSelfShield: true },
    '愛彌斯': { label: '脫戰≥4s S1 即刻響應·輝芒', minRc: 1, durationSec: 30 },
    '西格莉卡': { label: '脫戰≥4s S2 專注', minRc: 2, durationSec: 30 },
    '琳奈': { label: '脫戰≥2s S1 溢彩', minRc: 1, durationSec: 30 },
    '蕾貝卡': { label: '脫戰≥4s S6 狂熱', minRc: 6, durationSec: 30 },
    '莫寧': { label: '脫戰≥4s S6 滿共鳴能量', minRc: 6, durationSec: 30 },
    '秧秧·玄翎': { label: '脫戰≥4s S2 貫珠+蒼翎', minRc: 2, durationSec: 30 },
    '弗洛洛': { label: '進戰固有2 10層餘響', minRc: 0, durationSec: 999 },
    '心': { label: '進戰S1/S2 50層霆心域', minRc: 1, durationSec: 999 },
    '莉莉': { label: '進戰S3 170綺夢香息', minRc: 3, durationSec: 999 },
    '露希爾': { label: '脫戰≥4s S1拔槍震諧/S3滿塑心+55協奏/S6滿能量', minRc: 1, durationSec: 30 },
    '達妮婭': { label: '進戰固有1 黯核+虛質', minRc: 0, durationSec: 999 },
    '景燃': { label: '進戰固有2 25鬼護+斂神', minRc: 0, durationSec: 30, grantsSelfShield: true }
};

function classifyShieldTriggerNode(node, nBase, mc, rc, ctxBase) {
    const stExact = node?.skillType || node?.skillMeta?.skillType || '';
    const act = `${node?.action || ''} ${node?.skill || ''} ${stExact}`;
    if (/護盾|盾|鳴鐘/.test(act)) {
        const allowTeam = Boolean(mc?.teamShield || ctxBase?.teamHasTeamShield || ctxBase?.teamHasShield || /鳴鐘/.test(act));
        const allowSelf = Boolean(mc?.selfShield !== false && (mc?.selfShieldOnly || !allowTeam));
        return { teamShield: allowTeam, selfShield: allowSelf };
    }
    // Plain basic attacks without shield keywords must NOT trigger 2s shield buff windows
    if (stExact === '普攻' && !/返航|堅岩|太極|威懾|王權|滿月|鬼護|斂神/.test(act)) {
        return { teamShield: false, selfShield: false };
    }
    if (mc?.teamShield) {
        if (nBase === '淵武') {
            return { teamShield: rc >= 4 && /\[R\]|共解|解放|大招/.test(act), selfShield: false };
        }
        return {
            teamShield: /\[R\]|共技|共解|解放|大招|重擊|延奏|迴路|返航|堅岩|太極|聚氣/.test(act),
            selfShield: false
        };
    }
    if (mc?.selfShieldOnly) {
        return {
            teamShield: false,
            selfShield: /\[R\]|共技|共解|解放|大招|重擊|迴路|變奏|滿月|領域|威懾|王權|鬼護|斂神|延奏/.test(act)
        };
    }
    return { teamShield: false, selfShield: false };
}

function queryTimeWindowDetail(trigList, t, winSec, isOpener, loopDur, resetTimes = null) {
    if (!trigList || trigList.length === 0) {
        return { active: false, triggeredAt: null, elapsedSec: null, remainingSec: 0 };
    }
    let best = null;
    const isBlockedByReset = (tr, evalT) => {
        if (!resetTimes || resetTimes.length === 0) return false;
        for (let r = 0; r < resetTimes.length; r++) {
            const cut = resetTimes[r];
            if (tr < cut - 1e-6 && evalT >= cut - 1e-6) return true;
        }
        return false;
    };
    for (let i = 0; i < trigList.length; i++) {
        const tr = trigList[i];
        if (t >= tr - 1e-6 && t <= tr + winSec + 1e-6 && !isBlockedByReset(tr, t)) {
            const elapsedSec = Math.max(0, t - tr);
            const remainingSec = Math.max(0, tr + winSec - t);
            if (!best || remainingSec > best.remainingSec) {
                best = { active: true, triggeredAt: tr, elapsedSec, remainingSec };
            }
        } else if (!isOpener && (t + loopDur) >= tr - 1e-6 && (t + loopDur) <= tr + winSec + 1e-6 && !isBlockedByReset(tr, t + loopDur)) {
            const tWrap = t + loopDur;
            const elapsedSec = Math.max(0, tWrap - tr);
            const remainingSec = Math.max(0, tr + winSec - tWrap);
            if (!best || remainingSec > best.remainingSec) {
                best = { active: true, triggeredAt: tr, elapsedSec, remainingSec };
            }
        }
    }
    return best || { active: false, triggeredAt: null, elapsedSec: null, remainingSec: 0 };
}

function queryEventSpanDetail(ev, t, isOpener, loopDur, allowWrap = true) {
    if (!ev) return { active: false, elapsedSec: null, remainingSec: 0 };
    if (t >= ev.triggeredAt - 1e-6 && t <= ev.expiresAt + 1e-6) {
        return {
            active: true,
            triggeredAt: ev.triggeredAt,
            elapsedSec: Math.max(0, t - ev.triggeredAt),
            remainingSec: Math.max(0, ev.expiresAt - t)
        };
    }
    if (!isOpener && allowWrap) {
        const tWrap = t + loopDur;
        if (tWrap >= ev.triggeredAt - 1e-6 && tWrap <= ev.expiresAt + 1e-6) {
            return {
                active: true,
                triggeredAt: ev.triggeredAt,
                elapsedSec: Math.max(0, tWrap - ev.triggeredAt),
                remainingSec: Math.max(0, ev.expiresAt - tWrap)
            };
        }
    }
    return { active: false, elapsedSec: null, remainingSec: 0 };
}

export function buildStitchedTransitionGrid(loopGrid, killIndex, transGapSec = 0) {
    const validGrid = Array.isArray(loopGrid) ? loopGrid : [];
    if (validGrid.length === 0) {
        return { stitchedGrid: [], blankIndex: -1, postStartIndex: 0, killTime: 0, blankEndTime: 0 };
    }
    const safeKillIdx = Math.max(0, Math.min(validGrid.length - 1, Number(killIndex) || 0));
    const gap = Math.max(0, Number(transGapSec) || 0);
    const killTime = parseFloat(validGrid[safeKillIdx]?.time) || 0;
    const blankEndTime = Number((killTime + gap).toFixed(2));
    const blankNode = {
        isTransitionBlank: true,
        char: '',
        action: `轉場空白 (+${gap.toFixed(1)}s)`,
        skill: '轉場空白',
        skillType: '空白',
        time: blankEndTime,
        blankDuration: gap,
        dmg: 0
    };
    const stitchedGrid = [];
    for (let i = 0; i <= safeKillIdx; i++) {
        stitchedGrid.push(validGrid[i]);
    }
    const blankIndex = stitchedGrid.length;
    stitchedGrid.push(blankNode);
    const postStartIndex = stitchedGrid.length;
    for (let i = safeKillIdx + 1; i < validGrid.length; i++) {
        const n = validGrid[i];
        const origT = parseFloat(n?.time) || 0;
        stitchedGrid.push({
            ...n,
            time: Number((origT + gap).toFixed(2))
        });
    }
    return { stitchedGrid, blankIndex, postStartIndex, killTime, blankEndTime };
}

export function buildRotationBuffTimeline(grid, team, env = {}, ctxBase = {}, opts = {}) {
    const validGrid = Array.isArray(grid) ? grid : [];
    let hasTimes = validGrid.some(n => n && n.time !== undefined && !isNaN(parseFloat(n.time)));
    let maxT = 0;
    for (let i = 0; i < validGrid.length; i++) {
        const pt = parseFloat(validGrid[i]?.time);
        if (!isNaN(pt) && pt > maxT) maxT = pt;
    }
    const loopDur = Math.max(1, parseFloat(opts.loopDur || team?.duration || maxT || 25));
    const isOpener = Boolean(opts.isOpener);
    const limitSec = Number(opts.limitSec || env?.matrixBuffDurationSec || 30);
    // [Client Verified: 9101002275 durSec=[2] 護盾增益持續時間嚴格為 2 秒]
    const shieldWindowSec = Number(opts.shieldWindowSec ?? 2);
    const rcMap = opts.rcMap || buildTeamRcMap(team, env);
    const mainDpsBase = getBase(team?.c1 || '');

    const triggers = {
        teamShield: [],
        concerto: [],
        anomaly: [],
        frostbite: [],
        tuneShift: [],
        zhenxie: []
    };
    const selfShieldByChar = new Map();
    const preCombatEvents = [];
    const preCombatByChar = new Set();
    const presentCasters = new Set();
    const firstSeenAt = new Map();
    const outroEvents = [];
    const ultEvents = [];
    const transitionBlankTimes = [];
    const anomalyResetTimes = [];
    const tuneShiftResetTimes = [];
    const blockedIntroOutroEvents = [];
    const concertoByChar = new Map();
    let concertoResponseActive = false;
    let pendingValidIntro = false;
    let hasExplicitOutro = false;

    const pushSelfShield = (baseChar, t) => {
        if (!baseChar) return;
        let list = selfShieldByChar.get(baseChar);
        if (!list) {
            list = [];
            selfShieldByChar.set(baseChar, list);
        }
        list.push(t);
    };

    // 1. Seed 0s pre-combat / ≥4s out-of-combat triggers (even in opener)
    for (const m of [team?.c1, team?.c2, team?.c3].filter(Boolean)) {
        const mb = getBase(m);
        const spec = PRE_COMBAT_0S_TRIGGERS[mb];
        if (!spec) continue;
        const rc = rcMap[mb] ?? 0;
        if (rc < (spec.minRc || 0)) continue;
        preCombatByChar.add(mb);
        preCombatEvents.push({
            caster: mb,
            category: 'pre_combat_0s',
            label: spec.label,
            triggeredAt: 0,
            durationSec: spec.durationSec,
            expiresAt: spec.durationSec
        });
        if (spec.grantsSelfShield) {
            pushSelfShield(mb, 0);
        }
    }

    // 2. Scan chronological action grid for buff/shield/matrix events
    for (let i = 0; i < validGrid.length; i++) {
        const n = validGrid[i];
        if (!n) continue;
        const rawT = parseFloat(n.time);
        const t = isNaN(rawT) ? 0 : rawT;
        if (n.isTransitionBlank) {
            transitionBlankTimes.push(t);
            const blankStart = Math.max(0, t - Number(n.blankDuration || 0));
            if (!opts.carryoverFlags?.keepAnomaly) {
                anomalyResetTimes.push(blankStart);
            }
            if (!opts.carryoverFlags?.keepTuneShift) {
                tuneShiftResetTimes.push(blankStart);
            }
            continue;
        }
        const nChar = n.char || team?.c1;
        const nBase = getBase(nChar);
        if (nBase) {
            presentCasters.add(nBase);
            if (!firstSeenAt.has(nBase)) firstSeenAt.set(nBase, t);
        }
        const rc = rcMap[nBase] ?? 0;
        const mc = getCharMechanics(nChar, team?.appliedDualModes?.[nBase] || null, rc);
        const stExact = n.skillType || n.skillMeta?.skillType || '';
        const st = stExact || n.skill || '';
        const act = `${n.action || ''} ${n.skill || ''} ${stExact}`;

        if (!isNaN(rawT)) {
            const shieldRes = classifyShieldTriggerNode(n, nBase, mc, rc, ctxBase);
            if (shieldRes.teamShield) triggers.teamShield.push(t);
            if (shieldRes.selfShield) pushSelfShield(nBase, t);

            if (mc?.concerto || /同奏/.test(act)) triggers.concerto.push(t);
            if (mc?.anomaly || st === '效應') triggers.anomaly.push(t);
            if (mc?.frostbite || /霜漸|霜結/.test(act)) triggers.frostbite.push(t);
            if (mc?.tuneShift || /偏移/.test(act)) triggers.tuneShift.push(t);
            if (mc?.zhenxieApplier || (nBase !== '莫寧' && (stExact === '震諧' || /震諧/.test(act)))) triggers.zhenxie.push(t);
        }

        const isUltCast = /\[R\]|解放|大招|liberation|ult|萬鈞一斷|終末回環|如那期望般/i.test(act)
            || stExact === '共解'
            || n.skill === '共解'
            || n.keybindStep?.key === 'ULT';
        const isHealerAtkTrigger = (nBase === '維里奈' || nBase === '白芷' || nBase === '穗穗')
            && /共技|重擊|變奏|延奏|治療/.test(act);
        if (isUltCast || isHealerAtkTrigger) {
            const uDur = ULT_FIELD_DURATION[nBase] || 25;
            ultEvents.push({
                caster: nBase,
                category: 'ult_field',
                triggeredAt: t,
                durationSec: uDur,
                expiresAt: t + uDur
            });
        }

        const kbVariant = String(n.keybindStep?.variant || '');
        const isTongzouNode = Boolean(mc?.concerto || /同奏/.test(act));
        if (isTongzouNode) concertoResponseActive = true;

        const isIntroNode = n.keybindStep?.key === 'INTRO' || /變奏|intro/i.test(act);
        const isExplicitOutro = n.keybindStep?.key === 'OUTRO'
            || /延奏|outro/i.test(act)
            || /延奏|outro|雙聯合相|出其不趨|在這一瞬間/i.test(kbVariant);

        if (isIntroNode && nBase) {
            if (isOpener && !concertoResponseActive && !pendingValidIntro) {
                blockedIntroOutroEvents.push({
                    index: i + 1,
                    time: Number(t.toFixed(2)),
                    char: nBase,
                    type: 'intro',
                    reason: '開局0協奏且未觸發同奏'
                });
            } else {
                pendingValidIntro = false;
                concertoByChar.set(nBase, Math.min(100, (concertoByChar.get(nBase) || 0) + 10));
            }
        } else if (!isExplicitOutro && nBase) {
            const gain = estimateNodeConcertoGain(n, nBase, rcMap);
            concertoByChar.set(nBase, Math.min(100, (concertoByChar.get(nBase) || 0) + gain));
        }

        if (isExplicitOutro && nBase) {
            const curCon = concertoByChar.get(nBase) || 0;
            if (isOpener && !concertoResponseActive && curCon <= 0) {
                blockedIntroOutroEvents.push({
                    index: i + 1,
                    time: Number(t.toFixed(2)),
                    char: nBase,
                    type: 'outro',
                    reason: '開局0協奏且未累積協奏/同奏'
                });
            } else {
                hasExplicitOutro = true;
                concertoByChar.set(nBase, 0);
                pendingValidIntro = true;
                let receiver = mainDpsBase;
                for (let j = i + 1; j < validGrid.length; j++) {
                    if (validGrid[j]?.isTransitionBlank) continue;
                    const nb = getBase(validGrid[j]?.char || '');
                    if (nb && nb !== nBase) { receiver = nb; break; }
                }
                const isGlobal = GLOBAL_30S_OUTRO_CHARS.has(nBase);
                const isTeamWide = isGlobal || nBase === '千咲' || nBase === '夏空';
                const dur = isGlobal ? 30 : (nBase === '千咲' ? 15 : (nBase === '夏空' ? 30 : 14));
                let outroEnd = t + dur;
                if (!isTeamWide) {
                    let entered = false;
                    for (let j = i + 1; j < validGrid.length; j++) {
                        if (validGrid[j]?.isTransitionBlank) continue;
                        const tj = parseFloat(validGrid[j]?.time) || 0;
                        if (tj > outroEnd) break;
                        const nb = getBase(validGrid[j]?.char || '');
                        if (nb === receiver) entered = true;
                        else if (entered && nb && nb !== receiver) { outroEnd = tj; break; }
                    }
                }
                outroEvents.push({
                    caster: nBase,
                    receiver,
                    category: isGlobal ? 'outro_global' : 'outro_single',
                    triggeredAt: t,
                    durationSec: dur,
                    expiresAt: outroEnd,
                    echo15sExpiresAt: t + 15,
                    isGlobal,
                    isTeamWide
                });
            }
        }
    }

    // 3. Infer swap-outro events for multi-character compiled grids lacking explicit 延奏 labels
    if (!hasExplicitOutro && presentCasters.size > 1) {
        let turnCount = 0;
        let inferConcerto = new Map();
        let inferTongzou = false;
        for (let i = 0; i < validGrid.length; i++) {
            const n = validGrid[i];
            if (!n || n.isTransitionBlank) continue;
            const cBase = getBase(n?.char || '');
            if (!cBase) continue;
            const cMc = getCharMechanics(n?.char || '', team?.appliedDualModes?.[cBase] || null, rcMap[cBase] ?? 0);
            if (cMc?.concerto || /同奏/.test(`${n?.action || ''} ${n?.skill || ''}`)) inferTongzou = true;
            inferConcerto.set(cBase, Math.min(100, (inferConcerto.get(cBase) || 0) + estimateNodeConcertoGain(n, cBase, rcMap)));
            turnCount++;
            let nextIdx = -1;
            for (let k = i + 1; k < validGrid.length; k++) {
                if (validGrid[k] && !validGrid[k].isTransitionBlank) { nextIdx = k; break; }
            }
            const nextNode = nextIdx >= 0 ? validGrid[nextIdx] : null;
            const nextBase = getBase(nextNode?.char || '');
            if (nextBase && nextBase !== cBase) {
                const nextAct = `${nextNode?.action || ''} ${nextNode?.skill || ''}`;
                const isIntroSwap = /變奏|intro/i.test(nextAct);
                const prevAct = `${n?.action || ''} ${n?.skill || ''}`;
                const isUltSwap = /\[R\]|解放|大招/i.test(prevAct);
                const canInferOpener = !isOpener || inferTongzou || (inferConcerto.get(cBase) || 0) >= 100;
                if (canInferOpener && (isIntroSwap || isUltSwap || turnCount >= 2)) {
                    inferConcerto.set(cBase, 0);
                    const t = parseFloat(n?.time) || 0;
                    const isGlobal = GLOBAL_30S_OUTRO_CHARS.has(cBase);
                    const isTeamWide = isGlobal || cBase === '千咲' || cBase === '夏空';
                    const dur = isGlobal ? 30 : (cBase === '千咲' ? 15 : (cBase === '夏空' ? 30 : 14));
                    let outroEnd = t + dur;
                    if (!isTeamWide) {
                        let entered = false;
                        for (let j = nextIdx; j < validGrid.length; j++) {
                            if (validGrid[j]?.isTransitionBlank) continue;
                            const tj = parseFloat(validGrid[j]?.time) || 0;
                            if (tj > outroEnd) break;
                            const nb = getBase(validGrid[j]?.char || '');
                            if (nb === nextBase) entered = true;
                            else if (entered && nb && nb !== nextBase) { outroEnd = tj; break; }
                        }
                    }
                    outroEvents.push({
                        caster: cBase,
                        receiver: nextBase,
                        category: isGlobal ? 'outro_global' : 'outro_single',
                        triggeredAt: t,
                        durationSec: dur,
                        expiresAt: outroEnd,
                        echo15sExpiresAt: t + 15,
                        isGlobal,
                        isTeamWide
                    });
                }
                turnCount = 0;
            }
        }
    }

    // 4. For synthetic incomplete grids where teammates do not appear in validGrid,
    // seed finite steady-state outro/ult windows and non-shield teammate matrix capabilities in !isOpener.
    if (!isOpener && validGrid.length > 0) {
        const anchorT = Number(Math.min(loopDur * 0.5, Math.max(2.0, loopDur * 0.25)).toFixed(2));
        for (const m of [team?.c1, team?.c2, team?.c3].filter(Boolean)) {
            const mb = getBase(m);
            if (!mb || presentCasters.has(mb)) continue;
            const rc = rcMap[mb] ?? 0;
            const mc = getCharMechanics(m, team?.appliedDualModes?.[mb] || null, rc);

            if (transitionBlankTimes.length === 0) {
                if (triggers.concerto.length === 0 && mc?.concerto) triggers.concerto.push(0);
                if (triggers.anomaly.length === 0 && mc?.anomaly) triggers.anomaly.push(0);
                if (triggers.frostbite.length === 0 && mc?.frostbite) triggers.frostbite.push(0);
                if (triggers.tuneShift.length === 0 && mc?.tuneShift) triggers.tuneShift.push(0);
                if (triggers.zhenxie.length === 0 && mc?.zhenxieApplier) triggers.zhenxie.push(0);
            }

            if (mb !== mainDpsBase) {
                const isGlobal = GLOBAL_30S_OUTRO_CHARS.has(mb);
                const isTeamWide = isGlobal || mb === '千咲' || mb === '夏空';
                const outroDur = isGlobal ? 30 : (mb === '千咲' ? 15 : (mb === '夏空' ? 30 : 14));
                const uDur = ULT_FIELD_DURATION[mb] || 25;
                outroEvents.push({
                    caster: mb,
                    receiver: mainDpsBase,
                    category: isGlobal ? 'outro_global' : 'outro_single',
                    triggeredAt: anchorT,
                    durationSec: outroDur,
                    expiresAt: anchorT + outroDur,
                    echo15sExpiresAt: anchorT + 15,
                    isGlobal,
                    isTeamWide
                });
                ultEvents.push({
                    caster: mb,
                    category: 'ult_field',
                    triggeredAt: anchorT,
                    durationSec: uDur,
                    expiresAt: anchorT + uDur
                });
            }
        }
    }

    const overrides = team?.buffTriggerOverrides;
    if (overrides && typeof overrides === 'object') {
        for (const [rawCaster, cfg] of Object.entries(overrides)) {
            if (!cfg || typeof cfg !== 'object') continue;
            const caster = getBase(rawCaster);
            if (!caster) continue;
            const rawOutro = cfg.outroAt;
            if (rawOutro !== '' && rawOutro !== null && rawOutro !== undefined && !isNaN(Number(rawOutro))) {
                const t = Math.max(0, Number(rawOutro));
                hasTimes = true;
                for (let i = outroEvents.length - 1; i >= 0; i--) {
                    if (outroEvents[i].caster === caster) outroEvents.splice(i, 1);
                }
                const isGlobal = GLOBAL_30S_OUTRO_CHARS.has(caster);
                const isTeamWide = isGlobal || caster === '千咲' || caster === '夏空';
                const dur = isGlobal ? 30 : (caster === '千咲' ? 15 : (caster === '夏空' ? 30 : 14));
                outroEvents.push({
                    caster,
                    receiver: mainDpsBase,
                    category: isGlobal ? 'outro_global' : 'outro_single',
                    triggeredAt: t,
                    durationSec: dur,
                    expiresAt: t + dur,
                    echo15sExpiresAt: t + 15,
                    isGlobal,
                    isTeamWide,
                    isManualOverride: true
                });
                const prevFirst = firstSeenAt.get(caster);
                if (prevFirst === undefined || t < prevFirst) firstSeenAt.set(caster, t);
            }
            const rawUlt = cfg.ultAt;
            if (rawUlt !== '' && rawUlt !== null && rawUlt !== undefined && !isNaN(Number(rawUlt))) {
                const t = Math.max(0, Number(rawUlt));
                hasTimes = true;
                for (let i = ultEvents.length - 1; i >= 0; i--) {
                    if (ultEvents[i].caster === caster) ultEvents.splice(i, 1);
                }
                const uDur = ULT_FIELD_DURATION[caster] || 25;
                ultEvents.push({
                    caster,
                    category: 'ult_field',
                    triggeredAt: t,
                    durationSec: uDur,
                    expiresAt: t + uDur,
                    isManualOverride: true
                });
                const prevFirst = firstSeenAt.get(caster);
                if (prevFirst === undefined || t < prevFirst) firstSeenAt.set(caster, t);
            }
            const rawShield = cfg.shieldAt;
            if (rawShield !== '' && rawShield !== null && rawShield !== undefined && !isNaN(Number(rawShield))) {
                const t = Math.max(0, Number(rawShield));
                hasTimes = true;
                const rc = rcMap[caster] ?? 0;
                const mc = getCharMechanics(rawCaster, team?.appliedDualModes?.[caster] || null, rc);
                if (mc?.shield === 'team' || ctxBase?.teamHasTeamShield) {
                    triggers.teamShield = [t];
                } else {
                    selfShieldByChar.set(caster, [t]);
                }
            }
        }
        outroEvents.sort((a, b) => a.triggeredAt - b.triggeredAt);
        ultEvents.sort((a, b) => a.triggeredAt - b.triggeredAt);
    }

    return {
        hasTimes,
        isOpener,
        loopDur,
        limitSec,
        shieldWindowSec,
        ctxBase,
        hasTeamShield: Boolean(ctxBase?.teamHasTeamShield || ctxBase?.teamHasShield),
        selfShieldChars: Array.isArray(ctxBase?.selfShieldChars) ? ctxBase.selfShieldChars : [],
        triggers,
        selfShieldByChar,
        preCombatEvents,
        preCombatByChar,
        presentCasters,
        firstSeenAt,
        outroEvents,
        ultEvents,
        transitionBlankTimes,
        anomalyResetTimes,
        tuneShiftResetTimes,
        blockedIntroOutroEvents
    };
}

export function queryBuffTimelineAt(timeline, node, tOverride = null, teammateBreakdown = null) {
    const rawT = tOverride !== null && tOverride !== undefined ? parseFloat(tOverride) : parseFloat(node?.time);
    const hasT = !isNaN(rawT);
    const t = hasT ? rawT : 0;
    const nodeBase = getBase(node?.char || '');
    const ctxBase = timeline?.ctxBase || {};

    let nodeMatrixCtx;
    let shieldRemainingSec = 0;
    if (!timeline || !timeline.hasTimes || !hasT) {
        const staticShield = Boolean(ctxBase.teamHasTeamShield || ctxBase.teamHasShield || timeline?.selfShieldChars?.includes(nodeBase));
        nodeMatrixCtx = { ...ctxBase, teamHasShield: staticShield, isHengxieSelf: Boolean(ctxBase.hengxieChars?.includes(nodeBase)) };
    } else {
        const noLoopWrap = timeline.isOpener || Boolean(timeline.transitionBlankTimes?.length > 0);
        const loopDur = timeline.loopDur;
        const limitSec = timeline.limitSec;
        const shieldWin = timeline.shieldWindowSec;

        let shieldWinRes = { active: false, remainingSec: 0 };
        if (timeline.hasTeamShield) {
            shieldWinRes = queryTimeWindowDetail(timeline.triggers.teamShield, t, shieldWin, noLoopWrap, loopDur);
        } else if (timeline.selfShieldChars.includes(nodeBase) || timeline.selfShieldByChar.has(nodeBase)) {
            shieldWinRes = queryTimeWindowDetail(timeline.selfShieldByChar.get(nodeBase) || [], t, shieldWin, noLoopWrap, loopDur);
        }
        shieldRemainingSec = shieldWinRes.remainingSec || 0;

        const concertoRes = queryTimeWindowDetail(timeline.triggers.concerto, t, limitSec, noLoopWrap, loopDur);
        const anomalyRes = queryTimeWindowDetail(timeline.triggers.anomaly, t, limitSec, noLoopWrap, loopDur, timeline.anomalyResetTimes);
        const frostbiteRes = queryTimeWindowDetail(timeline.triggers.frostbite, t, limitSec, noLoopWrap, loopDur, timeline.anomalyResetTimes);
        const tuneShiftRes = queryTimeWindowDetail(timeline.triggers.tuneShift, t, limitSec, noLoopWrap, loopDur, timeline.tuneShiftResetTimes);
        const zhenxieRes = queryTimeWindowDetail(timeline.triggers.zhenxie, t, limitSec, noLoopWrap, loopDur, timeline.tuneShiftResetTimes);

        nodeMatrixCtx = {
            ...ctxBase,
            teamHasShield: shieldWinRes.active,
            teamHasConcerto: Boolean(ctxBase.teamHasConcerto && concertoRes.active),
            teamHasAnomaly: Boolean(ctxBase.teamHasAnomaly && anomalyRes.active),
            teamHasFrostbite: Boolean(ctxBase.teamHasFrostbite && frostbiteRes.active),
            teamHasTuneShift: Boolean(ctxBase.teamHasTuneShift && tuneShiftRes.active),
            teamHasZhenxie: Boolean(ctxBase.teamHasZhenxie && zhenxieRes.active),
            teamHasHengxie: Boolean(ctxBase.teamHasHengxie),
            isHengxieSelf: Boolean(ctxBase.hengxieChars?.includes(nodeBase)),
            teamHasJubao: Boolean(ctxBase.teamHasJubao && anomalyRes.active)
        };
    }

    const activeTeammateBuffs = makeZeroSharedObj();
    const activeLabels = [];
    const missedLabels = [];
    const activeLedger = [];
    let maxOutroEnd = 0;
    let maxUltEnd = 0;

    if (timeline) {
        const isOpener = timeline.isOpener;
        const loopDur = timeline.loopDur;
        const addShared = (src) => {
            if (!src) return;
            for (const k of SHARED_BUFF_KEYS) {
                activeTeammateBuffs[k] += (src[k] || 0);
            }
        };

        if (Array.isArray(teammateBreakdown)) {
            for (let i = 0; i < teammateBreakdown.length; i++) {
                const tb = teammateBreakdown[i];
                const caster = tb.caster;
                const inGrid = timeline.presentCasters.has(caster);

                const firstAct = timeline.firstSeenAt.get(caster);
                const hasPreCombat = timeline.preCombatByChar.has(caster);
                const passiveActive = !isOpener || hasPreCombat || !inGrid || (firstAct !== undefined && t >= firstAct - 1e-6);
                if (passiveActive) {
                    addShared(tb.passive);
                }

                // Outro + Echo15s windows for this caster
                let bestOutro = null;
                let bestEcho15 = null;
                for (let j = 0; j < timeline.outroEvents.length; j++) {
                    const ev = timeline.outroEvents[j];
                    if (ev.caster !== caster || ev.caster === nodeBase) continue;
                    if (!ev.isTeamWide && ev.receiver !== nodeBase) continue;
                    const hit = queryEventSpanDetail(ev, t, isOpener, loopDur, ev.isTeamWide);
                    if (hit.active && (!bestOutro || hit.remainingSec > bestOutro.remainingSec)) {
                        bestOutro = { ...hit, expiresAt: ev.expiresAt };
                    }
                    const echoEv = { triggeredAt: ev.triggeredAt, expiresAt: ev.echo15sExpiresAt };
                    const echoHit = queryEventSpanDetail(echoEv, t, isOpener, loopDur, ev.isTeamWide);
                    if (echoHit.active && (!bestEcho15 || echoHit.remainingSec > bestEcho15.remainingSec)) {
                        bestEcho15 = echoHit;
                    }
                }
                if (bestOutro) {
                    addShared(tb.outro);
                    if (bestOutro.expiresAt > maxOutroEnd) maxOutroEnd = bestOutro.expiresAt;
                    activeLabels.push(`${caster}延奏(剩${bestOutro.remainingSec.toFixed(1)}s)`);
                    activeLedger.push({
                        caster,
                        category: 'outro',
                        triggeredAt: bestOutro.triggeredAt,
                        elapsedSec: Number(bestOutro.elapsedSec.toFixed(2)),
                        remainingSec: Number(bestOutro.remainingSec.toFixed(2))
                    });
                } else {
                    missedLabels.push(`${caster}延奏未覆蓋`);
                }
                if (bestEcho15) {
                    addShared(tb.echo15s);
                    activeLedger.push({
                        caster,
                        category: 'echo_15s',
                        triggeredAt: bestEcho15.triggeredAt,
                        elapsedSec: Number(bestEcho15.elapsedSec.toFixed(2)),
                        remainingSec: Number(bestEcho15.remainingSec.toFixed(2))
                    });
                }

                // Ult / Field window for this caster
                let bestUlt = null;
                for (let j = 0; j < timeline.ultEvents.length; j++) {
                    const ev = timeline.ultEvents[j];
                    if (ev.caster !== caster || ev.caster === nodeBase) continue;
                    const hit = queryEventSpanDetail(ev, t, isOpener, loopDur, true);
                    if (hit.active && (!bestUlt || hit.remainingSec > bestUlt.remainingSec)) {
                        bestUlt = { ...hit, expiresAt: ev.expiresAt };
                    }
                }
                if (bestUlt) {
                    addShared(tb.ult);
                    if (bestUlt.expiresAt > maxUltEnd) maxUltEnd = bestUlt.expiresAt;
                    activeLabels.push(`${caster}領域(剩${bestUlt.remainingSec.toFixed(1)}s)`);
                    activeLedger.push({
                        caster,
                        category: 'ult_field',
                        triggeredAt: bestUlt.triggeredAt,
                        elapsedSec: Number(bestUlt.elapsedSec.toFixed(2)),
                        remainingSec: Number(bestUlt.remainingSec.toFixed(2))
                    });
                }
            }
        }
    }

    for (const k of SHARED_BUFF_KEYS) {
        if (activeTeammateBuffs[k] < 0) activeTeammateBuffs[k] = 0;
    }

    return {
        nodeMatrixCtx,
        shieldRemainingSec,
        activeTeammateBuffs,
        cov: {
            outroWindowEnd: maxOutroEnd > 0 ? maxOutroEnd : 14.5,
            ultWindowEnd: maxUltEnd > 0 ? maxUltEnd : 30,
            coveredOutro: maxOutroEnd > 0,
            coveredUlt: maxUltEnd > 0 || (timeline?.ultEvents?.length || 0) === 0,
            shieldRemainingSec,
            activeLabels,
            missedLabels,
            activeLedger
        }
    };
}

function createMatrixTimeWindowChecker(grid, team, ctxBase, opts = {}) {
    const timeline = buildRotationBuffTimeline(grid, team, {}, ctxBase, opts);
    return (node) => queryBuffTimelineAt(timeline, node).nodeMatrixCtx;
}

export function formatBuffTimelineLedger(grid, timeline, team, env = {}, opts = {}) {
    if (!Array.isArray(grid) || grid.length === 0) return '（無排軸節點）';
    const {
        phaseLabel = '循環軸',
        isOpener = false,
        carryoverFlags = null,
        appliedMatrixBuff = null,
        durationSec = null
    } = opts || {};

    const dur = durationSec !== null && durationSec !== undefined
        ? Number(durationSec)
        : (parseFloat(timeline?.loopDur) || parseFloat(grid[grid.length - 1]?.time) || 0);
    const tl = timeline || buildRotationBuffTimeline(grid, team, env, buildTeamMatrixContext(team, env, team?.appliedDualModes || null), {
        isOpener,
        limitSec: env?.matrixBuffDurationSec || 30,
        loopDur: dur || 25,
        carryoverFlags
    });

    const lines = [];
    lines.push(`=== 【${phaseLabel}】(${dur.toFixed(1)}s · ${grid.length} 節點${isOpener ? ' · 啟動軸不跨輪回繞' : ' · 循環軸可跨輪延續'}) ===`);

    const preList = (tl.preCombatEvents || []).map(e => `${e.caster}:${e.label}@${e.triggeredAt}s`);
    lines.push(`  0s 預觸發 (脫戰≥4s/進戰): ${preList.length > 0 ? preList.join(' | ') : '無'}`);

    const outroList = (tl.outroEvents || []).map(e => `${e.caster}→${e.isTeamWide ? '全隊' : e.receiver}(${e.triggeredAt.toFixed(1)}s→${e.expiresAt.toFixed(1)}s)`);
    lines.push(`  延奏窗事件: ${outroList.length > 0 ? outroList.join(' | ') : '無'}`);
    if (tl.blockedIntroOutroEvents?.length > 0) {
        lines.push(`  開局0協奏阻擋變奏/延奏: ${tl.blockedIntroOutroEvents.map(b => `#${b.index}[${b.time}s]${b.char}${b.type === 'outro' ? '延奏' : '變奏'}`).join(' | ')}`);
    }
    lines.push(`  延奏窗事件: ${outroList.length > 0 ? outroList.join(' | ') : '無'}`);

    const ultList = (tl.ultEvents || []).map(e => `${e.caster}(${e.triggeredAt.toFixed(1)}s→${e.expiresAt.toFixed(1)}s)`);
    lines.push(`  領域/大招窗: ${ultList.length > 0 ? ultList.join(' | ') : '無'}`);

    const shieldPts = [...(tl.triggers?.teamShield || []).map(t => `全隊@${t.toFixed(1)}s`)];
    if (tl.selfShieldByChar) {
        for (const [ch, pts] of tl.selfShieldByChar.entries()) {
            if (pts?.length) shieldPts.push(...pts.map(t => `${ch}自盾@${t.toFixed(1)}s`));
        }
    }
    lines.push(`  護盾2s觸發: ${shieldPts.length > 0 ? shieldPts.join(' | ') : '無'}`);

    const stackRes = analyzeRotationStackSnapshots(grid, team, env, {
        isOpener,
        carryoverFlags,
        appliedMatrixBuff: appliedMatrixBuff || team?.appliedMatrixBuff || null
    });
    const breakdownCache = new Map();
    const catZh = { outro: '延奏', ult_field: '領域', echo_15s: '15s聲骸', pre_combat_0s: '0s預觸發' };

    for (let i = 0; i < grid.length; i++) {
        const n = grid[i];
        if (!n) continue;
        const t = parseFloat(n.time) || 0;
        const snap = stackRes?.nodeStacksByIndex?.[i];
        if (n.isTransitionBlank) {
            const gap = Number(n.blankDuration || 0);
            const resetNote = carryoverFlags?.keepAnomaly ? '跨波異常延續' : '新目標重置';
            lines.push(`  [BLANK] --- 轉場空白 (+${gap.toFixed(1)}s · 結束於 ${t.toFixed(1)}s) --- | 敵方DEBUFF: ${resetNote}`);
            continue;
        }

        const charName = n.char || team?.c1 || '';
        let breakdown = breakdownCache.get(charName);
        if (!breakdown) {
            breakdown = getPerTeammateSharedBuffBreakdown(charName, team, env);
            breakdownCache.set(charName, breakdown);
        }
        const q = queryBuffTimelineAt(tl, n, t, breakdown);
        const dmgWan = ((parseFloat(n.dmg) || 0) / 10000).toFixed(2);
        lines.push(`  #${i + 1} [${t.toFixed(1)}s] ${charName}「${n.action || n.skill || ''}」(${dmgWan}w)`);

        const ledgerParts = (q.cov?.activeLedger || []).map(it => {
            const cLabel = catZh[it.category] || it.category;
            return `${it.caster}${cLabel}(過${it.elapsedSec.toFixed(1)}s/剩${it.remainingSec.toFixed(1)}s)`;
        });
        const shieldStr = q.nodeMatrixCtx?.teamHasShield ? `生效(剩${(q.shieldRemainingSec || 0).toFixed(1)}s)` : '無';
        const matFlags = [];
        if (q.nodeMatrixCtx?.teamHasConcerto) matFlags.push('同奏');
        if (q.nodeMatrixCtx?.teamHasAnomaly) matFlags.push('異常');
        if (q.nodeMatrixCtx?.teamHasFrostbite) matFlags.push('霜漸');
        if (q.nodeMatrixCtx?.teamHasTuneShift) matFlags.push('偏移');
        if (q.nodeMatrixCtx?.teamHasZhenxie) matFlags.push('震諧');

        lines.push(`      隊友Buff: ${ledgerParts.length > 0 ? ledgerParts.join(' · ') : '無'} | 護盾: ${shieldStr} | 矩陣窗: ${matFlags.length > 0 ? matFlags.join('/') : '無'}`);
        if (snap && (snap.buffStacks?.length > 0 || snap.bossDebuffStacks?.length > 0)) {
            lines.push(`      Buff機/疊層: BUFF[${snap.buffText || '無 (0層)'}] | DEBUFF[${snap.bossDebuffText || '無 (0層)'}]`);
        }
    }

    return lines.join('\n');
}

function mergeTimeIntervals(intervals) {
    if (!Array.isArray(intervals) || intervals.length === 0) return [];
    const sorted = [...intervals].sort((a, b) => a.start - b.start);
    const out = [{ ...sorted[0] }];
    for (let i = 1; i < sorted.length; i++) {
        const cur = sorted[i];
        const prev = out[out.length - 1];
        if (cur.start <= prev.end + 1e-4 && (!cur.label || !prev.label || cur.label === prev.label)) {
            prev.end = Math.max(prev.end, cur.end);
        } else {
            out.push({ ...cur });
        }
    }
    return out;
}

function trimOverlappingLaneSegments(segs) {
    if (!Array.isArray(segs) || segs.length <= 1) return segs || [];
    const wrapTails = segs.filter(s => s?.isWrapTail);
    const mains = segs.filter(s => !s?.isWrapTail).map(s => ({ ...s })).sort((a, b) => a.start - b.start);
    for (let i = 0; i < mains.length - 1; i++) {
        if (mains[i].end > mains[i + 1].start) {
            mains[i].end = Number(Math.max(mains[i].start, mains[i + 1].start).toFixed(2));
        }
    }
    return [...wrapTails, ...mains.filter(s => s.end > s.start + 0.02)];
}

function buildPhaseTimelineChartData(grid, timeline, team, env = {}, opts = {}) {
    if (!Array.isArray(grid) || grid.length === 0) return null;
    const {
        id = 'loop',
        phaseLabel = '循環軸',
        isOpener = false,
        carryoverFlags = null,
        appliedMatrixBuff = null,
        durationSec = null
    } = opts || {};

    let maxT = 0;
    for (let i = 0; i < grid.length; i++) {
        const nt = parseFloat(grid[i]?.time);
        if (!isNaN(nt) && nt > maxT) maxT = nt;
    }
    const dur = Math.max(
        1,
        Number(durationSec !== null && durationSec !== undefined ? durationSec : (timeline?.loopDur || maxT || 25)),
        maxT
    );
    const tl = timeline || buildRotationBuffTimeline(grid, team, env, buildTeamMatrixContext(team, env, team?.appliedDualModes || null), {
        isOpener,
        limitSec: env?.matrixBuffDurationSec || 30,
        loopDur: dur,
        carryoverFlags
    });

    const stackRes = analyzeRotationStackSnapshots(grid, team, env, {
        isOpener,
        carryoverFlags,
        appliedMatrixBuff: appliedMatrixBuff || team?.appliedMatrixBuff || null
    });
    const breakdownCache = new Map();
    const hasBlank = (tl.transitionBlankTimes?.length || 0) > 0;
    const allowWrapGlobal = !isOpener && !hasBlank;
    const catZh = { outro: '延奏', ult_field: '領域', echo_15s: '15s聲骸', pre_combat_0s: '0s預觸發' };

    const blankGaps = [];
    const nodes = [];
    let totalPhaseDmg = 0;
    for (let i = 0; i < grid.length; i++) {
        totalPhaseDmg += Math.max(0, parseFloat(grid[i]?.dmg) || 0);
    }

    for (let i = 0; i < grid.length; i++) {
        const n = grid[i];
        if (!n) continue;
        const t = parseFloat(n.time) || 0;
        const snap = stackRes?.nodeStacksByIndex?.[i];
        if (n.isTransitionBlank) {
            const gapDur = Math.max(0, Number(n.blankDuration || 0));
            const bStart = Math.max(0, Number((t - gapDur).toFixed(2)));
            blankGaps.push({
                start: bStart,
                end: Number(t.toFixed(2)),
                duration: Number(gapDur.toFixed(2)),
                note: carryoverFlags?.keepAnomaly ? '轉場空白 (異常續期)' : '轉場空白 (目標Debuff重置)'
            });
            continue;
        }
        const charName = n.char || team?.c1 || '';
        let breakdown = breakdownCache.get(charName);
        if (!breakdown) {
            breakdown = getPerTeammateSharedBuffBreakdown(charName, team, env);
            breakdownCache.set(charName, breakdown);
        }
        const q = queryBuffTimelineAt(tl, n, t, breakdown);
        const rawDmg = Math.max(0, parseFloat(n.dmg) || 0);
        const matFlags = [];
        if (q.nodeMatrixCtx?.teamHasConcerto) matFlags.push('同奏');
        if (q.nodeMatrixCtx?.teamHasAnomaly) matFlags.push('異常');
        if (q.nodeMatrixCtx?.teamHasFrostbite) matFlags.push('霜漸');
        if (q.nodeMatrixCtx?.teamHasTuneShift) matFlags.push('偏移');
        if (q.nodeMatrixCtx?.teamHasZhenxie) matFlags.push('震諧');

        nodes.push({
            index: i + 1,
            time: Number(t.toFixed(2)),
            char: charName,
            baseChar: getBase(charName),
            action: n.action || n.skill || '',
            skillType: n.skillType || n.skill || '',
            dmgWan: Number((rawDmg / 10000).toFixed(2)),
            dmgSharePct: totalPhaseDmg > 0 ? Number(((rawDmg / totalPhaseDmg) * 100).toFixed(1)) : 0,
            activeBuffs: (q.cov?.activeLedger || []).map(it => ({
                caster: it.caster,
                category: it.category,
                categoryLabel: catZh[it.category] || it.category,
                elapsedSec: it.elapsedSec,
                remainingSec: it.remainingSec
            })),
            shieldActive: Boolean(q.nodeMatrixCtx?.teamHasShield),
            shieldRemainingSec: Number((q.shieldRemainingSec || 0).toFixed(2)),
            matrixFlags: matFlags,
            buffText: snap?.buffText || '無 (0層)',
            bossDebuffText: snap?.bossDebuffText || '無 (0層)'
        });
    }

    const lanes = [];
    // 1. 0s Pre-Combat lane
    if (tl.preCombatEvents?.length > 0) {
        const preEnd = Math.min(dur, Math.max(...tl.preCombatEvents.map(e => Number(e.durationSec || 30))));
        lanes.push({
            id: 'pre_combat_0s',
            label: '0s 預觸發 (非戰≥4s)',
            category: 'pre_combat',
            color: 'amber',
            segments: [{
                start: 0,
                end: Number(preEnd.toFixed(2)),
                label: tl.preCombatEvents.map(e => `${e.caster}`).join('·'),
                detail: tl.preCombatEvents.map(e => `${e.caster}:${e.label}`).join(' | ')
            }]
        });
    }

    // 2. Per-caster Outro lanes
    const outroByCaster = new Map();
    for (const ev of (tl.outroEvents || [])) {
        if (!ev?.caster) continue;
        let list = outroByCaster.get(ev.caster);
        if (!list) {
            list = [];
            outroByCaster.set(ev.caster, list);
        }
        const s = Math.max(0, ev.triggeredAt);
        const eMain = Math.min(dur, ev.expiresAt);
        if (eMain > s) {
            list.push({
                start: Number(s.toFixed(2)),
                end: Number(eMain.toFixed(2)),
                label: `${ev.isTeamWide ? '全隊' : '→' + ev.receiver} (${ev.durationSec}s)`,
                detail: `${ev.caster}延奏 ${ev.triggeredAt.toFixed(1)}s→${ev.expiresAt.toFixed(1)}s`
            });
        }
        if (allowWrapGlobal && ev.isTeamWide && ev.expiresAt > dur) {
            const tail = Math.min(s, ev.expiresAt - dur);
            if (tail > 0.05) {
                list.push({
                    start: 0,
                    end: Number(tail.toFixed(2)),
                    isWrapTail: true,
                    label: '跨輪延續',
                    detail: `${ev.caster}上輪延奏剩餘 ${tail.toFixed(1)}s`
                });
            }
        }
    }
    for (const [caster, segs] of outroByCaster.entries()) {
        const cleanSegs = trimOverlappingLaneSegments(segs);
        if (cleanSegs.length === 0) continue;
        lanes.push({
            id: `outro_${caster}`,
            label: `${caster} · 延奏`,
            category: 'outro',
            color: 'emerald',
            segments: cleanSegs
        });
    }

    // 3. Per-caster Ult / Field lanes
    const ultByCaster = new Map();
    for (const ev of (tl.ultEvents || [])) {
        if (!ev?.caster) continue;
        let list = ultByCaster.get(ev.caster);
        if (!list) {
            list = [];
            ultByCaster.set(ev.caster, list);
        }
        const s = Math.max(0, ev.triggeredAt);
        const eMain = Math.min(dur, ev.expiresAt);
        if (eMain > s) {
            list.push({
                start: Number(s.toFixed(2)),
                end: Number(eMain.toFixed(2)),
                label: `領域/強化 (${ev.durationSec}s)`,
                detail: `${ev.caster}領域 ${ev.triggeredAt.toFixed(1)}s→${ev.expiresAt.toFixed(1)}s`
            });
        }
        if (allowWrapGlobal && ev.expiresAt > dur) {
            const tail = Math.min(s, ev.expiresAt - dur);
            if (tail > 0.05) {
                list.push({
                    start: 0,
                    end: Number(tail.toFixed(2)),
                    isWrapTail: true,
                    label: '跨輪延續',
                    detail: `${ev.caster}上輪領域剩餘 ${tail.toFixed(1)}s`
                });
            }
        }
    }
    for (const [caster, segs] of ultByCaster.entries()) {
        const cleanSegs = trimOverlappingLaneSegments(segs);
        if (cleanSegs.length === 0) continue;
        lanes.push({
            id: `ult_${caster}`,
            label: `${caster} · 領域/大招`,
            category: 'ult',
            color: 'cyan',
            segments: cleanSegs
        });
    }

    // 4. Strict 2s Shield lane
    const shieldWin = Number(tl.shieldWindowSec ?? 2);
    const shieldRaw = [];
    for (const st of (tl.triggers?.teamShield || [])) {
        shieldRaw.push({ start: Math.max(0, st), end: Math.min(dur, st + shieldWin), label: '全隊盾(2s)' });
    }
    if (tl.selfShieldByChar) {
        for (const [ch, pts] of tl.selfShieldByChar.entries()) {
            for (const st of (pts || [])) {
                shieldRaw.push({ start: Math.max(0, st), end: Math.min(dur, st + shieldWin), label: `${ch}自盾(2s)` });
            }
        }
    }
    const mergedShields = mergeTimeIntervals(shieldRaw).filter(s => s.end > s.start);
    if (mergedShields.length > 0) {
        lanes.push({
            id: 'shield_2s',
            label: '護盾窗 (嚴格2s)',
            category: 'shield',
            color: 'sky',
            segments: mergedShields.map(s => ({
                start: Number(s.start.toFixed(2)),
                end: Number(s.end.toFixed(2)),
                label: s.label,
                detail: `${s.label} ${s.start.toFixed(1)}s→${s.end.toFixed(1)}s`
            }))
        });
    }

    // 5. Matrix Condition lanes (computed from node state transitions so blank resets split cleanly)
    const matDefs = [
        { key: 'teamHasTuneShift', label: '矩陣窗 · 偏移', resetAware: true },
        { key: 'teamHasZhenxie', label: '矩陣窗 · 震諧', resetAware: true },
        { key: 'teamHasAnomaly', label: '矩陣窗 · 異常', resetAware: true },
        { key: 'teamHasFrostbite', label: '矩陣窗 · 霜漸', resetAware: true },
        { key: 'teamHasConcerto', label: '矩陣窗 · 同奏', resetAware: false }
    ];
    const flagZhMap = {
        teamHasTuneShift: '偏移',
        teamHasZhenxie: '震諧',
        teamHasAnomaly: '異常',
        teamHasFrostbite: '霜漸',
        teamHasConcerto: '同奏'
    };
    const blankStartSet = new Set(blankGaps.map(b => b.start));
    for (const md of matDefs) {
        const flagName = flagZhMap[md.key];
        const segs = [];
        let openSeg = null;
        for (let i = 0; i < grid.length; i++) {
            const gNode = grid[i];
            if (!gNode) continue;
            const t = parseFloat(gNode.time) || 0;
            if (gNode.isTransitionBlank) {
                if (openSeg && md.resetAware) {
                    const bStart = Math.max(0, t - Number(gNode.blankDuration || 0));
                    if (bStart > openSeg.start) segs.push({ start: openSeg.start, end: Number(bStart.toFixed(2)), label: flagName });
                    openSeg = null;
                }
                continue;
            }
            const corresponding = nodes.find(x => x.index === i + 1);
            const active = corresponding?.matrixFlags?.includes(flagName);
            if (active) {
                if (!openSeg) openSeg = { start: Number(t.toFixed(2)) };
            } else if (openSeg) {
                segs.push({ start: openSeg.start, end: Number(t.toFixed(2)), label: flagName });
                openSeg = null;
            }
        }
        if (openSeg) {
            segs.push({ start: openSeg.start, end: Number(dur.toFixed(2)), label: flagName });
        }
        if (segs.length > 0 && !(blankStartSet.size === 0 && segs.length === 1 && segs[0].end <= segs[0].start)) {
            const cleanSegs = segs.filter(s => s.end > s.start + 0.05);
            if (cleanSegs.length > 0) {
                lanes.push({
                    id: `mat_${md.key}`,
                    label: md.label,
                    category: 'matrix',
                    color: 'purple',
                    segments: cleanSegs
                });
            }
        }
    }

    return {
        id,
        phaseLabel,
        isOpener,
        duration: Number(dur.toFixed(2)),
        nodeCount: grid.length,
        blankGaps,
        phaseMarkers: Array.isArray(opts.phaseMarkers) ? opts.phaseMarkers : [],
        lanes,
        nodes
    };
}

function buildFullBattleTimelinePhase(team, effTeam, resolved, resolveEnv, matrixCtx, teamStrategic, transTime) {
    const loopDur = Math.max(1, parseFloat(resolved.duration) || 25);
    const openerDur = (resolved.hasOpener && Array.isArray(resolved.firstGridData) && resolved.firstGridData.length > 0)
        ? Math.max(1, parseFloat(resolved.firstDuration) || loopDur)
        : 0;
    const totalBattleDur = Math.min(180, Math.max(0, Number(team?.duration || resolveEnv?.battleTime || 0)));
    const minPhaseDur = openerDur > 0 ? Math.min(openerDur, loopDur) : loopDur;
    if (!(totalBattleDur > minPhaseDur + 0.5)) return null;

    const fullGrid = [];
    const phaseMarkers = [];
    let cursor = 0;

    if (openerDur > 0) {
        const opEnd = Math.min(totalBattleDur, openerDur);
        phaseMarkers.push({
            start: 0,
            end: Number(opEnd.toFixed(2)),
            label: '啟動軸',
            kind: 'opener'
        });
        for (const n of resolved.firstGridData) {
            if (!n) continue;
            const t = parseFloat(n.time) || 0;
            if (t <= totalBattleDur + 0.01) fullGrid.push({ ...n, time: Number(t.toFixed(2)) });
        }
        cursor = openerDur;
    }

    if (Array.isArray(resolved.gridData) && resolved.gridData.length > 0) {
        let cycleNum = 1;
        while (cursor < totalBattleDur - 0.1 && cycleNum <= 12) {
            const cEnd = Math.min(totalBattleDur, cursor + loopDur);
            phaseMarkers.push({
                start: Number(cursor.toFixed(2)),
                end: Number(cEnd.toFixed(2)),
                label: `循環軸 #${cycleNum}`,
                kind: 'loop'
            });
            for (const n of resolved.gridData) {
                if (!n) continue;
                const shiftedT = cursor + (parseFloat(n.time) || 0);
                if (shiftedT <= totalBattleDur + 0.01) {
                    fullGrid.push({ ...n, time: Number(shiftedT.toFixed(2)) });
                }
            }
            cursor += loopDur;
            cycleNum++;
        }
    }

    if (fullGrid.length === 0) return null;

    const rawTrans = Array.isArray(team?.transitionEvents) ? team.transitionEvents : [];
    for (const ev of rawTrans) {
        const killT = Number(ev?.time || 0);
        if (killT > 0.05 && killT < totalBattleDur - 0.1 && transTime > 0) {
            const bEnd = Math.min(totalBattleDur, killT + transTime);
            const actualGap = Number((bEnd - killT).toFixed(2));
            if (actualGap > 0.05) {
                fullGrid.push({
                    isTransitionBlank: true,
                    time: Number(bEnd.toFixed(2)),
                    blankDuration: actualGap,
                    dmg: 0,
                    char: '轉場',
                    action: `轉場空白 (${ev.boss || ''} 斬殺後 +${actualGap}s)`,
                    note: `${ev.boss || ''} 斬殺後轉場空白 +${actualGap}s`
                });
            }
        }
    }

    fullGrid.sort((a, b) => (parseFloat(a.time) || 0) - (parseFloat(b.time) || 0));

    const fullTl = buildRotationBuffTimeline(fullGrid, effTeam, resolveEnv, matrixCtx, {
        isOpener: true,
        limitSec: resolveEnv?.matrixBuffDurationSec || 30,
        loopDur: totalBattleDur,
        carryoverFlags: teamStrategic?.carryoverFlags
    });

    return {
        id: 'full_battle',
        phaseLabel: '全程實戰',
        grid: fullGrid,
        timeline: fullTl,
        isOpener: true,
        durationSec: Number(totalBattleDur.toFixed(1)),
        carryoverFlags: teamStrategic?.carryoverFlags,
        phaseMarkers
    };
}

function collectTeamTimelinePhases(team, env = {}, allRotsMap = null) {
    if (!team || !team.c1) return null;
    const matchedRot = (team.rotId && allRotsMap && allRotsMap[team.rotId])
        || (team.rotId ? globalStore?.dpsMap?.[team.rotId] : null);
    const rawRot = matchedRot || team;
    const summaryLoopDur = Number(team.rotationStateSummary?.loopDuration || 0);
    const summaryOpenerDur = Number(team.rotationStateSummary?.openerDuration || 0);
    const effBuffId = team.forcedMatrixBuffId || team.appliedMatrixBuff?.buffId || env?.matrixBuffId || 'auto';
    const rotForResolve = {
        ...rawRot,
        duration: (!matchedRot && summaryLoopDur > 0) ? summaryLoopDur : rawRot.duration,
        firstDuration: (!matchedRot && summaryOpenerDur > 0) ? summaryOpenerDur : rawRot.firstDuration,
        c1: team.c1,
        c2: team.c2 || rawRot.c2 || '',
        c3: team.c3 || rawRot.c3 || '',
        forcedMatrixBuffId: team.forcedMatrixBuffId || null,
        matrixBuffId: effBuffId,
        buffTriggerOverrides: team.buffTriggerOverrides || rawRot.buffTriggerOverrides || null
    };
    const resolveEnv = { ...(env || {}), matrixBuffId: effBuffId };
    const resolved = resolveTeamEffectiveInputs(rotForResolve, resolveEnv);
    const effTeam = {
        ...rotForResolve,
        duration: resolved.duration,
        firstDuration: resolved.firstDuration,
        gridData: resolved.gridData,
        firstGridData: resolved.firstGridData,
        appliedMatrixBuff: resolved.appliedMatrixBuff,
        appliedDualModes: resolved.appliedDualModes
    };
    const matrixCtx = buildTeamMatrixContext(effTeam, resolveEnv, resolved.appliedDualModes || null);
    const teamTitle = [effTeam.c1, effTeam.c2, effTeam.c3].filter(Boolean).join(' + ');
    const matLabel = resolved.appliedMatrixBuff?.name || effBuffId;
    const phases = [];

    if (resolved.hasOpener && Array.isArray(resolved.firstGridData) && resolved.firstGridData.length > 0) {
        const opTl = buildRotationBuffTimeline(resolved.firstGridData, effTeam, resolveEnv, matrixCtx, {
            isOpener: true,
            limitSec: resolveEnv?.matrixBuffDurationSec || 30,
            loopDur: resolved.firstDuration || resolved.duration || 25
        });
        phases.push({
            id: 'opener',
            phaseLabel: '啟動軸',
            grid: resolved.firstGridData,
            timeline: opTl,
            isOpener: true,
            durationSec: resolved.firstDuration,
            carryoverFlags: null
        });
    }

    if (Array.isArray(resolved.gridData) && resolved.gridData.length > 0) {
        const lpTl = buildRotationBuffTimeline(resolved.gridData, effTeam, resolveEnv, matrixCtx, {
            isOpener: false,
            limitSec: resolveEnv?.matrixBuffDurationSec || 30,
            loopDur: resolved.duration || 25
        });
        phases.push({
            id: 'loop',
            phaseLabel: '循環軸',
            grid: resolved.gridData,
            timeline: lpTl,
            isOpener: false,
            durationSec: resolved.duration,
            carryoverFlags: null
        });
    }

    const transTime = resolveEnv?.transTime !== undefined ? Math.max(0, parseFloat(resolveEnv.transTime) || 0) : 1.5;
    const teamStrategic = getTeamStrategicMechanics(effTeam, resolveEnv, matrixCtx);

    const fullBattlePhase = buildFullBattleTimelinePhase(team, effTeam, resolved, resolveEnv, matrixCtx, teamStrategic, transTime);
    if (fullBattlePhase) phases.unshift(fullBattlePhase);

    const transEvs = (team.transitionEvents || []).filter(ev => ev && ev.actionIndex > 0 && ev.switchAnalysis).slice(0, 3);
    for (let i = 0; i < transEvs.length; i++) {
        const ev = transEvs[i];
        const useOpener = ev.phase === 'opener' && Array.isArray(resolved.firstGridData) && resolved.firstGridData.length > 0;
        const srcGrid = useOpener ? resolved.firstGridData : resolved.gridData;
        const srcDur = useOpener ? (resolved.firstDuration || resolved.duration) : resolved.duration;
        if (!Array.isArray(srcGrid) || srcGrid.length === 0) continue;
        const killIdx = Math.max(0, Math.min(srcGrid.length - 1, Number(ev.actionIndex) - 1));
        const chainDepth = Math.max(1, Number(ev.switchAnalysis?.chainDepth || 1));
        const gap = transTime * chainDepth;
        const { stitchedGrid } = buildStitchedTransitionGrid(srcGrid, killIdx, gap);
        const stTl = buildRotationBuffTimeline(stitchedGrid, effTeam, resolveEnv, matrixCtx, {
            isOpener: useOpener,
            limitSec: resolveEnv?.matrixBuffDurationSec || 30,
            loopDur: (parseFloat(srcDur) || 25) + gap,
            carryoverFlags: teamStrategic?.carryoverFlags
        });
        phases.push({
            id: `switch_${i}`,
            phaseLabel: `轉火縫合 (${ev.boss} · #${ev.actionIndex} 斬殺 · +${gap.toFixed(1)}s)`,
            grid: stitchedGrid,
            timeline: stTl,
            isOpener: useOpener,
            durationSec: (parseFloat(srcDur) || 25) + gap,
            carryoverFlags: teamStrategic?.carryoverFlags
        });
    }

    return { teamTitle, matLabel, effTeam, resolveEnv, resolved, phases };
}

export function buildTeamBuffTimelineReport(team, env = {}, allRotsMap = null) {
    const bundle = collectTeamTimelinePhases(team, env, allRotsMap);
    if (!bundle) return '（無效隊伍資料）';
    const out = [`【隊伍】${bundle.teamTitle} | 矩陣增益: ${bundle.matLabel}`];
    for (const ph of bundle.phases) {
        if (ph.id === 'full_battle') continue;
        out.push(formatBuffTimelineLedger(ph.grid, ph.timeline, bundle.effTeam, bundle.resolveEnv, {
            phaseLabel: ph.phaseLabel,
            isOpener: ph.isOpener,
            durationSec: ph.durationSec,
            carryoverFlags: ph.carryoverFlags,
            appliedMatrixBuff: bundle.resolved.appliedMatrixBuff
        }));
    }
    return out.join('\n\n');
}

export function buildTeamBuffTimelineData(team, env = {}, allRotsMap = null) {
    const bundle = collectTeamTimelinePhases(team, env, allRotsMap);
    if (!bundle) return { teamTitle: '', matrixLabel: '', phases: [], rawText: '（無效隊伍資料）' };
    const textLines = [`【隊伍】${bundle.teamTitle} | 矩陣增益: ${bundle.matLabel}`];
    const chartPhases = [];
    for (const ph of bundle.phases) {
        const chartPh = buildPhaseTimelineChartData(ph.grid, ph.timeline, bundle.effTeam, bundle.resolveEnv, {
            id: ph.id,
            phaseLabel: ph.phaseLabel,
            isOpener: ph.isOpener,
            durationSec: ph.durationSec,
            carryoverFlags: ph.carryoverFlags,
            appliedMatrixBuff: bundle.resolved.appliedMatrixBuff,
            phaseMarkers: ph.phaseMarkers
        });
        if (chartPh) chartPhases.push(chartPh);
        if (ph.id === 'full_battle') continue;
        textLines.push(formatBuffTimelineLedger(ph.grid, ph.timeline, bundle.effTeam, bundle.resolveEnv, {
            phaseLabel: ph.phaseLabel,
            isOpener: ph.isOpener,
            durationSec: ph.durationSec,
            carryoverFlags: ph.carryoverFlags,
            appliedMatrixBuff: bundle.resolved.appliedMatrixBuff
        }));
    }
    return {
        teamTitle: bundle.teamTitle,
        matrixLabel: bundle.matLabel,
        phases: chartPhases,
        rawText: textLines.join('\n\n')
    };
}

export function getRotationMatrixMultiplier(team, env, overrideBuffId = null, precomputedBasePass = null) {
    const buffId = overrideBuffId !== null ? overrideBuffId : (env?.matrixBuffId || 'auto');
    if (!buffId || buffId === 'none') return { finalMult: 1.0, ft127Add: 0, ft128Add: 0, buffId: 'none', name: '無矩陣增益', eligible: true };

    const ver = resolveMatrixVersion(env);
    const ctxBase = buildTeamMatrixContext(team, env, team?.appliedDualModes || null);

    if (buffId === 'auto') {
        const buffs = getMatrixBuffsByVersion(ver);
        const eligibleBuffs = buffs.filter(b => isTeamEligibleForMatrixBuff(b.id, ctxBase));
        const candidateBuffs = eligibleBuffs.length > 0 ? eligibleBuffs : buffs;
        const grid = team?.gridData || [];
        const hasRealSkillNodes = precomputedBasePass
            ? precomputedBasePass.usedRealSkills
            : grid.some(n => n && n.skillMeta && Number(n.skillMeta.mvPct) > 0);
        const basePass = hasRealSkillNodes
            ? (precomputedBasePass || computeBaseGridPass(grid, team, env, ctxBase))
            : null;
        let best = { finalMult: 1.0, ft127Add: 0, ft128Add: 0, buffId: candidateBuffs[0]?.id || 'buff_43', name: candidateBuffs[0]?.name || '', eligible: true, _bestScore: -1 };
        for (let i = 0; i < candidateBuffs.length; i++) {
            const b = candidateBuffs[i];
            let res;
            let scoreMetric;
            if (basePass && basePass.usedRealSkills) {
                const scored = scoreMatrixBuffOnBaseGrid(basePass, b.id, team, env, ctxBase, b);
                res = { finalMult: scored.finalMult, ft127Add: scored.ft127Add || 0, ft128Add: scored.ft128Add || 0, buffId: b.id, name: b.name || b.id, eligible: true };
                scoreMetric = scored.totalDmg > 0 ? scored.totalDmg : scored.finalMult;
            } else {
                res = getRotationMatrixMultiplier(team, env, b.id);
                scoreMetric = res.finalMult;
            }
            if (scoreMetric > best._bestScore) {
                best = { ...res, _bestScore: scoreMetric };
            }
        }
        delete best._bestScore;
        return best;
    }

    const meta = getMatrixBuffMetaById(buffId, ver);
    if (buffId === 'buff_38') {
        return {
            finalMult: 1.45,
            ft127Add: 0,
            ft128Add: 0.45,
            buffId: 'buff_38',
            name: meta?.name || '算力支援',
            isSpecialBuff: true,
            eligible: true
        };
    }
    if (!isTeamEligibleForMatrixBuff(buffId, ctxBase)) {
        return {
            finalMult: 1.0,
            ft127Add: 0,
            ft128Add: 0,
            buffId,
            name: meta?.name || buffId,
            eligible: false,
            notApplicable: true
        };
    }

    if (precomputedBasePass && precomputedBasePass.usedRealSkills) {
        const scored = scoreMatrixBuffOnBaseGrid(precomputedBasePass, buffId, team, env, ctxBase, meta);
        return { finalMult: scored.finalMult, ft127Add: scored.ft127Add || 0, ft128Add: scored.ft128Add || 0, buffId, name: meta?.name || buffId, eligible: true };
    }
    const grid = team?.gridData || [];
    if (grid.length > 0) {
        const rcMap = buildTeamRcMap(team, env);
        const getNodeCtx = createMatrixTimeWindowChecker(grid, team, ctxBase, { limitSec: env?.matrixBuffDurationSec || 30, rcMap });
        let weightedSum = 0;
        let w127Sum = 0;
        let w128Sum = 0;
        let totalDmg = 0;
        for (const node of grid) {
            const d = parseFloat(node.dmg) || 0;
            if (d <= 0) continue;
            const elem = node.element || getCharElement(node.char || team?.c1);
            const st = node.skillType || node.skill || '普攻';
            const res = getMatrixBuffNodeMultiplier(buffId, { ...getNodeCtx(node), skillType: st, element: elem });
            weightedSum += d * res.finalMult;
            w127Sum += d * (res.ft127Add || 0);
            w128Sum += d * (res.ft128Add || 0);
            totalDmg += d;
        }
        if (totalDmg > 0) {
            return {
                finalMult: weightedSum / totalDmg,
                ft127Add: w127Sum / totalDmg,
                ft128Add: w128Sum / totalDmg,
                buffId,
                name: meta?.name || buffId,
                eligible: true
            };
        }
    }
    const c1Base = getBase(team?.c1);
    const c1Elem = getCharElement(team?.c1);
    const c1HasShield = Boolean(ctxBase.teamHasTeamShield || ctxBase.teamHasShield || ctxBase.selfShieldChars?.includes(c1Base));
    const c1Ctx = { ...ctxBase, teamHasShield: c1HasShield };
    const c1Kit = ROLE_SKILLS_DB[c1Base] || [];
    if (c1Kit.length > 0) {
        let mvSum = 0, wMult = 0, w127 = 0, w128 = 0;
        for (const sk of c1Kit) {
            const mv = Number(sk.mvPct) || 0;
            if (mv <= 0) continue;
            const r = getMatrixBuffNodeMultiplier(buffId, { ...c1Ctx, skillType: sk.skillType || '普攻', element: c1Elem });
            wMult += mv * r.finalMult;
            w127 += mv * (r.ft127Add || 0);
            w128 += mv * (r.ft128Add || 0);
            mvSum += mv;
        }
        if (mvSum > 0) {
            return {
                finalMult: wMult / mvSum,
                ft127Add: w127 / mvSum,
                ft128Add: w128 / mvSum,
                buffId,
                name: meta?.name || buffId,
                eligible: true
            };
        }
    }
    const res = getMatrixBuffNodeMultiplier(buffId, { ...c1Ctx, skillType: '普攻', element: c1Elem });
    return {
        finalMult: res.finalMult,
        ft127Add: res.ft127Add || 0,
        ft128Add: res.ft128Add || 0,
        buffId,
        name: meta?.name || buffId,
        eligible: true
    };
}

function normalizeGridTimestamps(nodes, targetDur) {
    if (!Array.isArray(nodes) || nodes.length === 0) return nodes;
    let rawMaxT = 0;
    for (let i = 0; i < nodes.length; i++) {
        const t = parseFloat(nodes[i]?.time);
        if (!isNaN(t) && t > rawMaxT) rawMaxT = t;
    }
    const tgt = parseFloat(targetDur);
    if (!(rawMaxT > 0) || !(tgt > 0) || Math.abs(rawMaxT - tgt) < 0.05) return nodes;
    const timeScale = tgt / rawMaxT;
    return nodes.map(n => {
        const origT = parseFloat(n?.time);
        return !isNaN(origT) ? { ...n, time: Number((origT * timeScale).toFixed(2)) } : n;
    });
}

function resolveScaledPresetOpenerDuration(compiledPreset, activeDur) {
    const lp = parseFloat(compiledPreset?.duration) || 0;
    const op = parseFloat(compiledPreset?.firstDuration) || 0;
    const dur = parseFloat(activeDur) || 25;
    if (lp > 0 && op > 0) {
        const ratio = Math.max(0.7, Math.min(1.25, op / lp));
        return Number((dur * ratio).toFixed(1));
    }
    return dur;
}

const _presetBaselineAnchorCache = new Map();

function getPresetBaselineAnchor(team, activeGridData, activeFirstGridData, activeDur, activeFirstDur, appliedModes, env) {
    const modeSig = Object.entries(appliedModes || {}).sort().map(([k, v]) => `${k}:${v}`).join(',');
    const baseLoadoutSig = (team?.baselineLoadouts && typeof team.baselineLoadouts === 'object')
        ? JSON.stringify(team.baselineLoadouts)
        : '';
    const cacheKey = `${team?.presetKeybindId || team?.id || ''}|${team?.c1}|${team?.c2 || ''}|${team?.c3 || ''}|${activeDur}|${activeFirstDur}|${modeSig}|${baseLoadoutSig}`;
    if (_presetBaselineAnchorCache.has(cacheKey)) return _presetBaselineAnchorCache.get(cacheKey);

    const baselineLoadouts = buildBaselineCharLoadouts(team);
    const baselineEnv = {
        matrixVersion: resolveMatrixVersion(env),
        matrixBuffId: 'none',
        bossRes: 0.10,
        enemyLv: 100,
        charLoadouts: baselineLoadouts,
        usePresetKeybindGrids: env?.usePresetKeybindGrids
    };
    let baseGrid = activeGridData;
    let baseFirstGrid = activeFirstGridData;
    if (team?.presetKeybindId && env?.usePresetKeybindGrids !== false) {
        const compiledDefault = getCompiledPresetGridsForTeam(team, baselineEnv);
        if (compiledDefault?.gridData?.length > 0) baseGrid = normalizeGridTimestamps(compiledDefault.gridData, activeDur);
        if (compiledDefault?.firstGridData?.length > 0) baseFirstGrid = normalizeGridTimestamps(compiledDefault.firstGridData, activeFirstDur);
    }
    const baselineTeam = {
        c1: team.c1,
        c2: team.c2,
        c3: team.c3,
        presetKeybindId: team.presetKeybindId,
        duration: activeDur,
        firstDuration: activeFirstDur,
        gridData: baseGrid,
        firstGridData: baseFirstGrid,
        appliedDualModes: appliedModes
    };
    const baseCtx = buildTeamMatrixContext(baselineTeam, baselineEnv, appliedModes);
    const baseMainPass = Array.isArray(baseGrid) && baseGrid.some(n => n && n.skillMeta && Number(n.skillMeta.mvPct) > 0)
        ? computeBaseGridPass(baseGrid, baselineTeam, baselineEnv, baseCtx, { isOpener: false })
        : null;
    const baseMainApplied = baseMainPass ? applyMatrixBuffToBaseGrid(baseMainPass, 'none', baselineTeam, baselineEnv) : null;
    const baseFirstPass = Array.isArray(baseFirstGrid) && baseFirstGrid.some(n => n && n.skillMeta && Number(n.skillMeta.mvPct) > 0)
        ? computeBaseGridPass(baseFirstGrid, baselineTeam, baselineEnv, baseCtx, { isOpener: true })
        : null;
    const baseFirstApplied = baseFirstPass ? applyMatrixBuffToBaseGrid(baseFirstPass, 'none', baselineTeam, baselineEnv) : null;

    const res = {
        baselineMainTotal: baseMainApplied?.usedRealSkills ? baseMainApplied.totalDmg : 0,
        baselineFirstTotal: baseFirstApplied?.usedRealSkills ? baseFirstApplied.totalDmg : 0
    };
    if (_presetBaselineAnchorCache.size >= 500) {
        const firstKey = _presetBaselineAnchorCache.keys().next().value;
        if (firstKey !== undefined) _presetBaselineAnchorCache.delete(firstKey);
    }
    _presetBaselineAnchorCache.set(cacheKey, res);
    return res;
}

function scaleRealPassNodes(nodes, totalDmg, scale) {
    if (!Array.isArray(nodes) || !scale || Math.abs(scale - 1.0) <= 1e-6) {
        return { nodes, totalDmg };
    }
    let scaledSum = 0;
    const scaledNodes = new Array(nodes.length);
    for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const sd = Math.round((parseFloat(n?.dmg) || 0) * scale);
        scaledSum += sd;
        scaledNodes[i] = { ...n, dmg: sd, _anchorScale: scale };
    }
    return { nodes: scaledNodes, totalDmg: scaledSum > 0 ? scaledSum : totalDmg * scale };
}

function computeNodeSharedSnapshot(sharedActive, st, skillMeta = {}) {
    const a = sharedActive || {};
    const isEchoSkill = st === '聲骸' || st === '聲骸技能';
    const isAnomalySkill = st === '效應';
    const isDualAnomaly = !isAnomalySkill && Boolean(skillMeta.alsoCountsAsAnomaly);
    const isShuangdong = isAnomalySkill && (skillMeta.anomalyKind === 'shuangdong' || /霜凍/.test(skillMeta.name || ''));
    const baseTypeAmp = st === '普攻' ? (a.teamBasicAmpPct || 0)
        : (st === '重擊' ? (a.teamHeavyAmpPct || 0)
        : (st === '共技' ? (a.teamSkillAmpPct || 0)
        : (st === '共解' ? (a.teamLibAmpPct || 0)
        : (isEchoSkill ? (a.teamEchoAmpPct || 0) : 0))));
    const typeAmp = baseTypeAmp + (((isAnomalySkill && !isShuangdong) || isDualAnomaly) ? (a.teamAnomalyAmpPct || 0) : 0);
    return {
        teamAtkPct: isAnomalySkill ? 0 : (a.teamAtkPct || 0),
        teamDmgBonusPct: isAnomalySkill ? 0 : ((a.teamElemDmgPct || 0) + getSharedSkillTypeDmgPct(a, st)),
        teamAmplifyPct: (a.teamAmplifyPct || 0) + (a.teamElemAmpPct || 0) + typeAmp,
        teamCritRate: isAnomalySkill ? 0 : ((a.teamCritRate || 0) + (isEchoSkill ? (a.teamEchoCritRate || 0) : 0)),
        teamCritDmg: isAnomalySkill ? 0 : ((a.teamCritDmg || 0) + (isEchoSkill ? (a.teamEchoCritDmg || 0) : 0)),
        teamIgnoreDefPct: a.teamIgnoreDefPct || 0,
        teamResShredPct: a.teamResShredPct || 0,
        teamTuneAmp: a.teamTuneAmp || 0
    };
}

function computeTeamUnisonStacks(team, rcMap, nodeMatrixCtx, isOpener = false) {
    const members = [team?.c1, team?.c2, team?.c3].filter(Boolean).map(getBase);
    const hasSuoming = members.includes('鎖暝');
    const hasXin = members.includes('心');
    const hasLili = members.includes('莉莉');
    const hasDianciMember = members.includes('卜靈') || members.includes('雷主')
        || [team?.c1, team?.c2, team?.c3].some(c => c && (ROVER_ELEMENT_MAP[c] === '導電' || /導電/.test(c)));
    const xinMode = team?.appliedDualModes?.['心']
        || ((hasSuoming || hasLili || !hasDianciMember) ? 'concerto' : 'dianci');
    const hasXinConcerto = hasXin && xinMode === 'concerto';
    if (!hasSuoming && !hasXinConcerto) return 0;
    if (isOpener && !nodeMatrixCtx?.teamHasConcerto) return 0;
    const baseCap = Math.min(4, 1 + (hasXinConcerto ? 1 : 0) + (hasSuoming ? 1 : 0) + (hasLili ? 1 : 0));
    const rcXin = rcMap?.['心'] ?? 0;
    const rcSuoming = rcMap?.['鎖暝'] ?? 0;
    return baseCap + (hasXinConcerto && rcXin >= 6 ? 1 : 0) + (hasSuoming && rcSuoming >= 6 ? 1 : 0);
}

function computeBaseGridPass(grid, team, env, matrixCtx, opts = {}) {
    if (!Array.isArray(grid) || grid.length === 0) return { usedRealSkills: false, grid, entries: [] };
    const envRes = env?.bossRes !== undefined
        ? parseFloat(env.bossRes)
        : (env?.enemyResPct !== undefined && !isNaN(parseFloat(env.enemyResPct)) ? parseFloat(env.enemyResPct) / 100 : 0.10);
    const hasRealSkillNodes = grid.some(n => n && n.skillMeta && Number(n.skillMeta.mvPct) > 0);
    if (!hasRealSkillNodes) {
        return { usedRealSkills: false, grid, rawTotalDmg: grid.reduce((s, n) => s + (parseFloat(n.dmg) || 0), 0), entries: [] };
    }

    const rcMap = buildTeamRcMap(team, env);
    const timeline = buildRotationBuffTimeline(grid, team, env, matrixCtx, {
        isOpener: Boolean(opts.isOpener),
        limitSec: env?.matrixBuffDurationSec || 30,
        rcMap
    });
    const breakdownCache = new Map();
    const charStatsCache = new Map();
    const enemyLv = Number(env?.enemyLv || 100);
    const safeEnvRes = isNaN(envRes) ? 0.10 : envRes;
    const entries = new Array(grid.length);

    for (let idx = 0; idx < grid.length; idx++) {
        const n = grid[idx];
        const rawNodeDmg = parseFloat(n?.dmg) || 0;
        const weightSkillType = n?.skillType || n?.skill || '普攻';
        const nodeFallbackElement = getCharElement(n?.char || team?.c1);
        const weightElement = n?.element || nodeFallbackElement;
        const charName = n?.char || team?.c1;

        let breakdown = breakdownCache.get(charName);
        if (!breakdown) {
            breakdown = getPerTeammateSharedBuffBreakdown(charName, team, env);
            breakdownCache.set(charName, breakdown);
        }
        const q = queryBuffTimelineAt(timeline, n, null, breakdown);
        const cov = q.cov;
        const nodeMatrixCtx = q.nodeMatrixCtx;

        if (!n || !n.skillMeta || !(Number(n.skillMeta.mvPct) > 0)) {
            entries[idx] = {
                node: n,
                cov,
                nodeMatrixCtx,
                isRealSkill: false,
                rawNodeDmg,
                weightSkillType,
                weightElement,
                nodeFallbackElement
            };
            continue;
        }
        const baseName = getBase(charName);
        const explicitMode = team?.appliedDualModes?.[baseName] || team?.appliedDualModes?.[charName];
        const resMode = explicitMode
            || (baseName === '達妮婭'
                ? ([team?.c1, team?.c2, team?.c3].map(getBase).some(m => m && m !== '達妮婭' && Boolean(getCharOffsetCapabilities?.(m)?.jixie)) ? 'jixie' : 'jubeo')
                : undefined);
        let effStats = charStatsCache.get(charName);
        if (!effStats) {
            const lo = getEffectiveCharLoadout(charName, env);
            effStats = (resMode || !lo.stats)
                ? computeCharEffectiveStats(baseName, lo.slot || getDefaultSlotConfig(baseName, 0, lo.roverAttr), { roverAttr: lo.roverAttr, resonanceMode: resMode })
                : lo.stats;
            charStatsCache.set(charName, effStats);
        }
        const hits = Number(n.skillMeta.hits || 1);
        const st = n.skillMeta.skillType || '普攻';
        const sharedSnapshot = computeNodeSharedSnapshot(q.activeTeammateBuffs, st, n.skillMeta);
        const unisonStacks = computeTeamUnisonStacks(team, rcMap, nodeMatrixCtx, Boolean(opts.isOpener));
        const res = calcRealSkillDamage({
            charName: baseName,
            stats: effStats,
            skill: n.skillMeta,
            enemyLv,
            charLv: 90,
            enemyRes: safeEnvRes,
            extraAtkPct: Number(n.skillMeta.extraAtkPct || 0) + sharedSnapshot.teamAtkPct,
            extraDmgBonusPct: Number(n.skillMeta.extraDmgBonusPct || 0) + sharedSnapshot.teamDmgBonusPct,
            extraAmplifyPct: Number(n.skillMeta.extraAmplifyPct || 0) + sharedSnapshot.teamAmplifyPct,
            extraTuneAmp: Number(n.skillMeta.extraTuneAmp || 0) + sharedSnapshot.teamTuneAmp,
            extraCritRate: Number(n.skillMeta.extraCritRate || 0) + sharedSnapshot.teamCritRate,
            extraCritDmg: Number(n.skillMeta.extraCritDmg || 0) + sharedSnapshot.teamCritDmg,
            extraIgnoreDefPct: Number(n.skillMeta.extraIgnoreDefPct || 0) + sharedSnapshot.teamIgnoreDefPct,
            extraDefShredPct: Number(n.skillMeta.extraDefShredPct || 0),
            extraResShredPct: Number(n.skillMeta.extraResShredPct || 0) + sharedSnapshot.teamResShredPct,
            matrixBuffId: null,
            matrixContext: nodeMatrixCtx,
            unisonStacks,
            critMode: 'expected'
        });
        const bd = res.breakdown;
        const fcFlag = Boolean(bd?.fixedCrit);
        entries[idx] = {
            node: n,
            cov,
            nodeMatrixCtx,
            isRealSkill: true,
            rawNodeDmg,
            weightSkillType,
            weightElement,
            sameWeightCtx: (weightSkillType === bd.resolvedSkillType && weightElement === bd.resolvedElement && !bd.isFrostbite),
            hits,
            baseRawBeforeMatrix: bd.baseRawBeforeMatrix,
            anomalyFinalMult: bd.anomalyFinalMult,
            resolvedSkillType: bd.resolvedSkillType,
            isFrostbite: bd.isFrostbite,
            isJubao: bd.isJubao,
            anomalyKind: bd.anomalyKind,
            resolvedElement: bd.resolvedElement,
            fixedCrit: fcFlag,
            fixedCritRate: fcFlag ? Number(bd.fixedCritRate) : n.fixedCritRate,
            sharedSnapshot
        };
    }
    return { usedRealSkills: true, grid, entries, timeline };
}

function scoreMatrixBuffOnBaseGrid(basePass, buffId, team, env, ctxBase) {
    const entries = basePass.entries;
    const hasBuff = Boolean(buffId && buffId !== 'none');
    let totalDmg = 0;
    let weightedSum = 0;
    let weightRawDmg = 0;
    let w127Sum = 0;
    let w128Sum = 0;
    let realPreSum = 0;
    let real127Sum = 0;
    let real128Sum = 0;

    for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (e.isRealSkill) {
            const nodeRes = hasBuff
                ? getMatrixBuffNodeMultiplier(buffId, {
                    ...e.nodeMatrixCtx,
                    skillType: e.resolvedSkillType,
                    isFrostbite: e.isFrostbite,
                    isJubao: e.isJubao,
                    anomalyKind: e.anomalyKind,
                    element: e.resolvedElement
                })
                : { finalMult: 1.0, ft127Add: 0, ft128Add: 0 };
            const mult = nodeRes.finalMult;
            const preMat = (e.baseRawBeforeMatrix * e.anomalyFinalMult) * e.hits;
            totalDmg += Math.round(preMat * mult);
            realPreSum += preMat;
            real127Sum += preMat * (nodeRes.ft127Add || 0);
            real128Sum += preMat * (nodeRes.ft128Add || 0);
            if (e.rawNodeDmg > 0) {
                const wRes = !hasBuff
                    ? { finalMult: 1.0, ft127Add: 0, ft128Add: 0 }
                    : (e.sameWeightCtx
                        ? nodeRes
                        : getMatrixBuffNodeMultiplier(buffId, {
                            ...e.nodeMatrixCtx,
                            skillType: e.weightSkillType,
                            element: e.weightElement
                        }));
                weightedSum += e.rawNodeDmg * wRes.finalMult;
                w127Sum += e.rawNodeDmg * (nodeRes.ft127Add || 0);
                w128Sum += e.rawNodeDmg * (nodeRes.ft128Add || 0);
                weightRawDmg += e.rawNodeDmg;
            }
        } else {
            const nodeResNonReal = hasBuff
                ? getMatrixBuffNodeMultiplier(buffId, {
                    ...e.nodeMatrixCtx,
                    skillType: e.weightSkillType,
                    element: e.nodeFallbackElement
                })
                : { finalMult: 1.0, ft127Add: 0, ft128Add: 0 };
            const multNonReal = nodeResNonReal.finalMult;
            totalDmg += e.rawNodeDmg * multNonReal;
            if (e.rawNodeDmg > 0) {
                const wResNonReal = !hasBuff
                    ? { finalMult: 1.0, ft127Add: 0, ft128Add: 0 }
                    : (e.weightElement === e.nodeFallbackElement
                        ? nodeResNonReal
                        : getMatrixBuffNodeMultiplier(buffId, {
                            ...e.nodeMatrixCtx,
                            skillType: e.weightSkillType,
                            element: e.weightElement
                        }));
                weightedSum += e.rawNodeDmg * wResNonReal.finalMult;
                w127Sum += e.rawNodeDmg * (nodeResNonReal.ft127Add || 0);
                w128Sum += e.rawNodeDmg * (nodeResNonReal.ft128Add || 0);
                weightRawDmg += e.rawNodeDmg;
            }
        }
    }

    let finalMult = 1.0;
    let ft127Add = 0;
    let ft128Add = 0;
    if (hasBuff) {
        if (weightRawDmg > 0) {
            finalMult = weightedSum / weightRawDmg;
            ft127Add = w127Sum / weightRawDmg;
            ft128Add = w128Sum / weightRawDmg;
        } else {
            const fb = getRotationMatrixMultiplier(team, { ...(env || {}), matrixContext: ctxBase }, buffId);
            finalMult = fb.finalMult;
            ft127Add = realPreSum > 0 ? (real127Sum / realPreSum) : (fb.ft127Add || 0);
            ft128Add = realPreSum > 0 ? (real128Sum / realPreSum) : (fb.ft128Add || 0);
        }
    }
    return { totalDmg, finalMult, ft127Add, ft128Add };
}

function applyMatrixBuffToBaseGrid(basePass, buffId, team, env) {
    if (!basePass || !basePass.usedRealSkills) {
        const g = basePass?.grid || [];
        const tot = basePass?.rawTotalDmg ?? (Array.isArray(g) ? g.reduce((s, n) => s + (parseFloat(n.dmg) || 0), 0) : 0);
        return { nodes: g, totalDmg: tot, usedRealSkills: false };
    }
    const entries = basePass.entries;
    const hasBuff = Boolean(buffId && buffId !== 'none');
    const updated = new Array(entries.length);
    let totalDmg = 0;

    for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const n = e.node;
        if (!e.isRealSkill) {
            const nodeMult = hasBuff
                ? getMatrixBuffNodeMultiplier(buffId, {
                    ...e.nodeMatrixCtx,
                    skillType: e.weightSkillType,
                    element: e.nodeFallbackElement
                }).finalMult
                : 1.0;
            const d = e.rawNodeDmg * nodeMult;
            totalDmg += d;
            updated[i] = { ...n, dmg: Math.round(d), ...(e.cov ? { buffCoverage: e.cov } : {}) };
            continue;
        }
        const matrixMult = hasBuff
            ? getMatrixBuffNodeMultiplier(buffId, {
                ...e.nodeMatrixCtx,
                skillType: e.resolvedSkillType,
                isFrostbite: e.isFrostbite,
                isJubao: e.isJubao,
                anomalyKind: e.anomalyKind,
                element: e.resolvedElement
            }).finalMult
            : 1.0;
        const nodeDmg = Math.round((e.baseRawBeforeMatrix * matrixMult * e.anomalyFinalMult) * e.hits);
        totalDmg += nodeDmg;
        updated[i] = {
            ...n,
            dmg: nodeDmg,
            fixedCrit: e.fixedCrit,
            fixedCritRate: e.fixedCritRate,
            sharedSnapshot: e.sharedSnapshot,
            ...(e.cov ? { buffCoverage: e.cov } : {})
        };
    }

    return { nodes: updated, totalDmg, usedRealSkills: true };
}

function recomputeGridWithCombatDb(grid, team, env, buffId, matrixCtx, opts = {}) {
    if (!Array.isArray(grid) || grid.length === 0) return { nodes: grid, totalDmg: 0, usedRealSkills: false };
    const basePass = computeBaseGridPass(grid, team, env, matrixCtx, opts);
    return applyMatrixBuffToBaseGrid(basePass, buffId, team, env);
}

export function resolveTeamDualModes(team, env = {}) {
    const members = [team?.c1, team?.c2, team?.c3].filter(Boolean).map(getBase);
    const dualList = members.filter(m => DUAL_MODE_ROLES && Array.isArray(DUAL_MODE_ROLES[m]));
    if (dualList.length === 0) return {};

    // Enumerate cartesian combinations (at most 2^3 = 8)
    let combos = [{}];
    for (const dm of dualList) {
        const modes = DUAL_MODE_ROLES[dm];
        const next = [];
        for (const c of combos) {
            for (const md of modes) next.push({ ...c, [dm]: md });
        }
        combos = next;
    }

    let bestCombo = combos[0];
    let bestScore = -1;
    const buffId = env?.matrixBuffId || 'auto';
    for (const combo of combos) {
        const ctx = buildTeamMatrixContext(team, env, combo);
        const envWithCtx = { ...env, matrixContext: ctx };
        const matRes = (buffId && buffId !== 'none')
            ? getRotationMatrixMultiplier(team, envWithCtx, buffId)
            : { finalMult: 1.0 };

        // Synergy score: teammates sharing the same mode mechanism (zhenxie / jixie / jubeo / concerto / dianci / shuangjian / echo)
        let synergy = 1.0;
        const capsList = members.map(m => getCharOffsetCapabilities(m, combo[m] || null));
        const zhenCount = capsList.filter(x => x.zhenxie && x.tuneShift).length;
        const jiCount = capsList.filter(x => x.jixie && x.tuneShift).length;
        const polyCount = capsList.filter(x => x.jubeo).length;
        const concCount = capsList.filter(x => x.concerto).length + (members.includes('莉莉') ? 1 : 0);
        const anomSupportCount = capsList.filter(x => x.anomaly && !x.jubeo).length;
        const mainType = capsList[0]?.zhenxie && !capsList[0]?.jubeo && !capsList[0]?.jixie ? 'zhenxie'
            : (capsList[0]?.jixie && !capsList[0]?.zhenxie ? 'jixie'
            : (capsList[0]?.jubeo && !capsList[0]?.zhenxie ? 'jubeo' : null));
        if (zhenCount >= 2 && (!mainType || mainType === 'zhenxie')) synergy += 0.25 * (zhenCount - 1) + (capsList[0]?.zhenxie ? 0.35 : 0);
        if (jiCount >= 2 && (!mainType || mainType === 'jixie')) synergy += 0.25 * (jiCount - 1) + (capsList[0]?.jixie ? 0.35 : 0);
        if (polyCount >= 2 && (!mainType || mainType === 'jubeo')) synergy += 0.30 * (polyCount - 1) + 0.15 * anomSupportCount + (capsList[0]?.jubeo ? 0.35 : 0);

        if (combo['心']) {
            const hasDianciNode = Array.isArray(team?.gridData) && team.gridData.some(n => /電磁/.test(`${n?.action || ''} ${n?.skill || ''}`) && getBase(n?.char || '') !== '心');
            const dianciSupportCount = members.filter((m, idx) => m !== '心' && capsList[idx]?.dianci).length + (hasDianciNode ? 1 : 0);
            if (combo['心'] === 'concerto') {
                if (members.includes('鎖暝') || members.includes('莉莉') || concCount >= 2) synergy += 0.50;
                else if (dianciSupportCount === 0) synergy += 0.25;
            } else if (combo['心'] === 'dianci' && dianciSupportCount > 0) {
                synergy += 0.40;
            }
        }

        if (combo['洛瑟菈']) {
            const hasShuangTeammate = members.some((m, idx) => m !== '洛瑟菈' && (m === '緋雪' || m === '穗穗' || m === '千咲' || m === '冰主' || capsList[idx]?.shuangjian));
            const hasEchoTeammate = members.some(m => m === '西格莉卡' || m === '弗洛洛' || m === '仇遠' || m === '嘉貝莉娜' || m === '坎特蕾拉');
            if (combo['洛瑟菈'] === 'shuangjian' && hasShuangTeammate) synergy += 0.60;
            else if (combo['洛瑟菈'] === 'echo' && hasEchoTeammate) synergy += 0.60;
        }

        if (combo['安娜']) {
            const otherZhenxie = members.some((m, idx) => m !== '安娜' && m !== '露希爾' && m !== '莫寧' && capsList[idx]?.zhenxie);
            const otherHengxie = members.some((m, idx) => m !== '安娜' && m !== '露希爾' && capsList[idx]?.hengxie);
            const annaLo = getEffectiveCharLoadout('安娜', env);
            const annaSetIds = (annaLo.slot?.echoSets || []).map(s => Number(s?.setId || 0));
            const usesSet39 = annaSetIds.includes(39) || (!annaLo.hasCustomLoadout);
            if (combo['安娜'] === 'hengxie') {
                if (otherHengxie || usesSet39 || buffId === 'buff_44') synergy += 0.55;
                if (!otherZhenxie) synergy += 0.20;
            } else if (combo['安娜'] === 'zhenxie') {
                if (otherZhenxie) synergy += 0.70;
            }
        }

        let statScore = 1.0;
        let teamElemBonus = 0;
        const c1Elem = getCharElement(members[0]);
        for (const dm of dualList) {
            const lo = getEffectiveCharLoadout(dm, env);
            const st = computeCharEffectiveStats(dm, lo.slot || getDefaultSlotConfig(dm, 0, lo.roverAttr), {
                roverAttr: lo.roverAttr,
                resonanceMode: combo[dm]
            });
            const dmElem = getCharElement(dm);
            if (dmElem === c1Elem || members.filter(x => x !== dm).some(x => getCharElement(x) === dmElem)) {
                teamElemBonus += Number(st.mods?.teamElemDmgPct || 0);
            }
            statScore *= (1 + (st.allDmgPct + st.elemDmgPct) / 300) * (1 + Math.min(1, st.critRate / 100) * (st.critDmg / 100 - 1)) * (1 + (st.tuneAmp || 0) * Math.max(1, jiCount) / 400);
        }
        statScore *= (1 + teamElemBonus / 200);
        const totalScore = matRes.finalMult * synergy * statScore;
        if (totalScore > bestScore) {
            bestScore = totalScore;
            bestCombo = combo;
        }
    }
    return bestCombo;
}

function inferGridDuration(nodes, fallbackDur = 25) {
    if (Array.isArray(nodes) && nodes.length > 0) {
        let maxT = 0;
        for (const n of nodes) {
            const t = parseFloat(n?.time);
            if (!isNaN(t) && t > maxT) maxT = t;
        }
        if (maxT > 0) return maxT;
    }
    return parseFloat(fallbackDur) || 25;
}

function scaleGridToTarget(nodes, targetDur, targetTotalDmgWan) {
    if (!Array.isArray(nodes) || nodes.length === 0) return [];
    let rawSum = 0;
    let rawMaxT = 0;
    for (const n of nodes) {
        rawSum += Math.max(0, parseFloat(n?.dmg) || 0);
        const t = parseFloat(n?.time);
        if (!isNaN(t) && t > rawMaxT) rawMaxT = t;
    }
    const timeScale = (rawMaxT > 0 && targetDur > 0) ? (targetDur / rawMaxT) : 1.0;
    const dmgScale = (rawSum > 0 && targetTotalDmgWan > 0) ? ((targetTotalDmgWan * 10000) / rawSum) : 1.0;
    return nodes.map(n => {
        const origT = parseFloat(n?.time);
        const origD = Math.max(0, parseFloat(n?.dmg) || 0);
        return {
            ...n,
            time: !isNaN(origT) ? Number((origT * timeScale).toFixed(2)) : n.time,
            dmg: dmgScale !== 1.0 ? Math.round(origD * dmgScale) : origD
        };
    });
}

function applyReverseScaleToResolved(resolved, rawScale) {
    const k = Number(rawScale);
    if (!resolved || !(k > 0) || Math.abs(k - 1.0) <= 1e-6) return resolved;
    const scaleNodes = (nodes) => Array.isArray(nodes)
        ? nodes.map(n => (n ? {
            ...n,
            dmg: (parseFloat(n.dmg) || 0) * k,
            _anchorScale: (Number(n._anchorScale) || 1) * k
        } : n))
        : nodes;
    return {
        ...resolved,
        loopBaseDps: (Number(resolved.loopBaseDps) || 0) * k,
        openerBaseDps: (Number(resolved.openerBaseDps) || 0) * k,
        gridData: scaleNodes(resolved.gridData),
        firstGridData: scaleNodes(resolved.firstGridData),
        reverseScale: k
    };
}

export function resolveTeamEffectiveInputs(team, env, prePassesCache = null) {
    const rawLoop = parseFloat(team._skipCritScale ? (team.calculatedMinDps || team.rawDps || team.dps) : (team.rawDps || team.dps)) || 0;
    const rawOpener = resolveOpenerBaseDps(team);
    if (team?._skipCritScale) {
        const skipFirstDur = parseFloat(team.firstDuration)
            || (Array.isArray(team.firstGridData) && team.firstGridData.length > 0 ? inferGridDuration(team.firstGridData, team.duration) : 0);
        return {
            loopBaseDps: rawLoop,
            openerBaseDps: rawOpener,
            gridData: team.gridData || [],
            firstGridData: team.firstGridData || null,
            hasOpener: Boolean(skipFirstDur > 0),
            firstDuration: skipFirstDur > 0 ? skipFirstDur : 0,
            duration: parseFloat(team.duration) || 25,
            baseCritRates: team.baseCritRates || {},
            matrixMult: 1.0,
            appliedMatrixBuff: { buffId: 'none', name: '實戰逆算', finalMult: 1.0 },
            skipCritScalingAdjustment: false
        };
    }

    let activeGridData = team.gridData;
    let activeFirstGridData = team.firstGridData;
    let activeDur = parseFloat(team.duration) || 25;
    let activeFirstDur = parseFloat(team.firstDuration || 0) || 0;
    const shouldAutoCompilePreset = Boolean(team.presetKeybindId || !(parseFloat(team.rawDps || team.dps) > 0) || env?.usePresetKeybindGrids === true);
    if ((!Array.isArray(activeGridData) || activeGridData.length === 0) && shouldAutoCompilePreset && env?.usePresetKeybindGrids !== false) {
        const compiledPreset = getCompiledPresetGridsForTeam(team, env);
        if (compiledPreset && compiledPreset.gridData.length > 0) {
            if (!(parseFloat(team.duration) > 0) && compiledPreset.duration > 0) {
                activeDur = compiledPreset.duration;
            }
            activeGridData = normalizeGridTimestamps(compiledPreset.gridData, activeDur);
            if ((!Array.isArray(activeFirstGridData) || activeFirstGridData.length === 0) && compiledPreset.firstGridData?.length > 0) {
                if (!(activeFirstDur > 0)) {
                    activeFirstDur = resolveScaledPresetOpenerDuration(compiledPreset, activeDur);
                }
                activeFirstGridData = normalizeGridTimestamps(compiledPreset.firstGridData, activeFirstDur);
            }
        }
    }
    if (Array.isArray(activeFirstGridData) && activeFirstGridData.length > 0 && !(activeFirstDur > 0)) {
        activeFirstDur = inferGridDuration(activeFirstGridData, activeDur);
    }

    const teamWithGrid = (activeGridData && activeGridData.length > 0)
        ? { ...team, gridData: activeGridData, firstGridData: activeFirstGridData }
        : team;
    const appliedModes = resolveTeamDualModes(teamWithGrid, env);
    const teamForMatrix = { ...teamWithGrid, appliedDualModes: appliedModes };
    const effectiveBuffId = team?.forcedMatrixBuffId
        ? team.forcedMatrixBuffId
        : (env?.matrixBuffId === 'none'
            ? 'none'
            : ((env?.matrixBuffId && env.matrixBuffId !== 'auto')
                ? env.matrixBuffId
                : (team?.matrixBuffId && team.matrixBuffId !== 'none' ? team.matrixBuffId : 'auto')));

    let matrixCtx;
    let mainBasePass = null;
    let firstBasePass = null;
    let adjustedBaseCR = null;
    let rawRefDmg = 0;

    if (prePassesCache) {
        const modeKeys = Object.keys(appliedModes);
        let modeCacheKey = '';
        if (modeKeys.length > 0) {
            modeKeys.sort();
            modeCacheKey = modeKeys.map(k => `${k}:${appliedModes[k]}`).join('|');
        }
        let cachedBundle = prePassesCache.get(modeCacheKey);
        if (!cachedBundle) {
            matrixCtx = buildTeamMatrixContext(teamForMatrix, env, appliedModes);
            const hasRealMain = Array.isArray(activeGridData) && activeGridData.some(n => n && n.skillMeta && Number(n.skillMeta.mvPct) > 0);
            mainBasePass = hasRealMain ? computeBaseGridPass(activeGridData, teamForMatrix, env, matrixCtx, { isOpener: false }) : null;
            const hasRealFirst = Array.isArray(activeFirstGridData) && activeFirstGridData.some(n => n && n.skillMeta && Number(n.skillMeta.mvPct) > 0);
            firstBasePass = hasRealFirst ? computeBaseGridPass(activeFirstGridData, teamForMatrix, env, matrixCtx, { isOpener: true }) : null;
            cachedBundle = { matrixCtx, mainBasePass, firstBasePass };
            prePassesCache.set(modeCacheKey, cachedBundle);
        } else {
            matrixCtx = cachedBundle.matrixCtx;
            mainBasePass = cachedBundle.mainBasePass;
            firstBasePass = cachedBundle.firstBasePass;
        }
    } else {
        matrixCtx = buildTeamMatrixContext(teamForMatrix, env, appliedModes);
        const hasRealMain = Array.isArray(activeGridData) && activeGridData.some(n => n && n.skillMeta && Number(n.skillMeta.mvPct) > 0);
        mainBasePass = hasRealMain ? computeBaseGridPass(activeGridData, teamForMatrix, env, matrixCtx, { isOpener: false }) : null;
    }

    let chosenMatrix = { buffId: 'none', name: '無', finalMult: 1.0, ft127Add: 0, ft128Add: 0, eligible: true };
    if (effectiveBuffId && effectiveBuffId !== 'none') {
        chosenMatrix = getRotationMatrixMultiplier(
            teamForMatrix,
            { ...env, matrixContext: matrixCtx },
            effectiveBuffId,
            mainBasePass
        );
    }
    const effectiveGridBuffId = (chosenMatrix && chosenMatrix.eligible === false) ? 'none' : chosenMatrix.buffId;

    const realMain = mainBasePass
        ? applyMatrixBuffToBaseGrid(mainBasePass, effectiveGridBuffId, teamForMatrix, env)
        : { nodes: activeGridData, totalDmg: Array.isArray(activeGridData) ? activeGridData.reduce((s, n) => s + (parseFloat(n.dmg) || 0), 0) : 0, usedRealSkills: false };

    if (realMain.usedRealSkills && realMain.totalDmg > 0) {
        const dur = activeDur;
        const realFirst = firstBasePass
            ? applyMatrixBuffToBaseGrid(firstBasePass, effectiveGridBuffId, teamForMatrix, env)
            : (env?._skipOpenerGrid
                ? { nodes: activeFirstGridData || [], totalDmg: 0, usedRealSkills: false }
                : recomputeGridWithCombatDb(activeFirstGridData, teamForMatrix, env, effectiveGridBuffId, matrixCtx, { isOpener: true }));
        const fDur = activeFirstDur > 0 ? activeFirstDur : dur;

        const isCalibratedPreset = Boolean(team?.presetKeybindId && rawLoop > 0 && env?.disableBaselineAnchor !== true);
        let anchorScale = 1.0;
        let firstAnchorScale = 1.0;
        if (isCalibratedPreset) {
            const anchor = getPresetBaselineAnchor(teamForMatrix, activeGridData, activeFirstGridData, dur, fDur, appliedModes, env);
            if (anchor.baselineMainTotal > 0) {
                anchorScale = (rawLoop * dur * 10000) / anchor.baselineMainTotal;
            }
            const hasExplicitOpenerRef = Boolean((team?.firstDps && team.firstDps > 0) || (team?.firstTotalDmg && team?.firstDuration > 0));
            if (hasExplicitOpenerRef && anchor.baselineFirstTotal > 0 && rawOpener > 0) {
                firstAnchorScale = (rawOpener * fDur * 10000) / anchor.baselineFirstTotal;
            } else {
                firstAnchorScale = anchorScale;
            }
        }

        const anchoredMain = scaleRealPassNodes(realMain.nodes, realMain.totalDmg, anchorScale);
        const anchoredFirst = (realFirst.usedRealSkills && realFirst.totalDmg > 0)
            ? scaleRealPassNodes(realFirst.nodes, realFirst.totalDmg, firstAnchorScale)
            : realFirst;

        const loopBaseDps = anchoredMain.totalDmg / dur / 10000;
        const openerBaseDps = (anchoredFirst.usedRealSkills && anchoredFirst.totalDmg > 0)
            ? (anchoredFirst.totalDmg / fDur / 10000)
            : (rawOpener * chosenMatrix.finalMult);

        if (prePassesCache && prePassesCache._adjustedBaseCR) {
            adjustedBaseCR = prePassesCache._adjustedBaseCR;
            rawRefDmg = prePassesCache._rawRefDmg;
        } else {
            adjustedBaseCR = { ...(team.baseCritRates || {}) };
            [team.c1, team.c2, team.c3].forEach(cn => {
                if (!cn) return;
                const bn = getBase(cn);
                const lo = getEffectiveCharLoadout(cn, env);
                const stats = lo.stats || computeCharEffectiveStats(bn, getDefaultSlotConfig(bn, 0, lo.roverAttr), { roverAttr: lo.roverAttr });
                const buffCr = parseFloat(team?.buffCritRates?.[bn] ?? team?.buffCritRates?.[cn] ?? 0) || 0;
                adjustedBaseCR[bn] = Math.max(0, Number((stats.critRate - buffCr).toFixed(1)));
            });
            rawRefDmg = (team.gridData || []).reduce((s, n) => s + (parseFloat(n.dmg) || 0), 0);
            if (prePassesCache) {
                prePassesCache._adjustedBaseCR = adjustedBaseCR;
                prePassesCache._rawRefDmg = rawRefDmg;
            }
        }

        const loopStackRes = env?._skipStackSnapshots
            ? { hasStackMechanics: false, majorNodes: [] }
            : analyzeRotationStackSnapshots(
                anchoredMain.nodes,
                { ...team, appliedDualModes: appliedModes, appliedMatrixBuff: chosenMatrix },
                env,
                { isOpener: false, appliedMatrixBuff: chosenMatrix }
            );
        const resolvedFirstGrid = anchoredFirst.usedRealSkills
            ? anchoredFirst.nodes
            : (Array.isArray(activeFirstGridData) && activeFirstGridData.length > 0 ? activeFirstGridData : null);
        const hasOpener = Boolean((activeFirstDur > 0 && Array.isArray(resolvedFirstGrid) && resolvedFirstGrid.length > 0) || (parseFloat(team.firstDuration) > 0));

        return applyReverseScaleToResolved({
            loopBaseDps,
            openerBaseDps,
            gridData: anchoredMain.nodes,
            firstGridData: resolvedFirstGrid,
            hasOpener,
            firstDuration: hasOpener ? fDur : 0,
            duration: dur,
            baseCritRates: adjustedBaseCR,
            matrixMult: chosenMatrix.finalMult,
            appliedMatrixBuff: chosenMatrix,
            appliedDualModes: appliedModes,
            majorOutputStacks: loopStackRes.hasStackMechanics ? loopStackRes.majorNodes : [],
            legacyLoadoutScale: rawRefDmg > 0 ? (anchoredMain.totalDmg / rawRefDmg) : 1.0,
            skipCritScalingAdjustment: false
        }, team?._reverseScale);
    }

    let loadoutScale = 1.0;
    if (env?.applyLoadoutScaling !== false) {
        const lo1 = getEffectiveCharLoadout(team.c1, env);
        const lo2 = getEffectiveCharLoadout(team.c2, env);
        const lo3 = getEffectiveCharLoadout(team.c3, env);
        const hasTeamBaseline = Boolean(team?.baselineLoadouts && Object.keys(team.baselineLoadouts).length > 0);
        if (lo1.hasCustomLoadout || lo2.hasCustomLoadout || lo3.hasCustomLoadout || hasTeamBaseline) {
            const p1 = getCharOffensivePowerRatio(team.c1, env, team);
            const p2 = team.c2 ? getCharOffensivePowerRatio(team.c2, env, team) : 1.0;
            const p3 = team.c3 ? getCharOffensivePowerRatio(team.c3, env, team) : 1.0;
            if (Array.isArray(team.gridData) && team.gridData.length > 0) {
                let dTotal = 0, wSum = 0;
                const b2 = getBase(team.c2), b3 = getBase(team.c3);
                for (const n of team.gridData) {
                    const d = parseFloat(n.dmg) || 0;
                    dTotal += d;
                    const nb = getBase(n.char);
                    if (team.c2 && (n.char === team.c2 || (b2 === '漂泊者' && nb === b2))) wSum += d * p2;
                    else if (team.c3 && (n.char === team.c3 || (b3 === '漂泊者' && nb === b3))) wSum += d * p3;
                    else wSum += d * p1;
                }
                if (dTotal > 0) loadoutScale = wSum / dTotal;
            } else {
                loadoutScale = team.c2 ? (0.65 * p1 + 0.35 * p2) : p1;
            }
        }
    }

    const totalScale = loadoutScale * chosenMatrix.finalMult;
    const loopBaseDps = rawLoop * totalScale;
    let openerBaseDps = rawOpener * totalScale;
    let scaledGrid = (totalScale !== 1.0 && Array.isArray(team.gridData))
        ? team.gridData.map(n => ({ ...n, dmg: Math.round((parseFloat(n.dmg) || 0) * totalScale) }))
        : (team.gridData || []);
    let scaledFirstGrid = (totalScale !== 1.0 && Array.isArray(team.firstGridData))
        ? team.firstGridData.map(n => ({ ...n, dmg: Math.round((parseFloat(n.dmg) || 0) * totalScale) }))
        : (team.firstGridData || null);

    const hasExplicitTeamGrid = Array.isArray(team.gridData) && team.gridData.length > 0;
    if (!hasExplicitTeamGrid && env?.usePresetKeybindGrids !== false) {
        const compiledPreset = getCompiledPresetGridsForTeam(team, env);
        if (compiledPreset) {
            if (scaledGrid.length === 0 && compiledPreset.gridData?.length > 0 && loopBaseDps > 0) {
                scaledGrid = scaleGridToTarget(compiledPreset.gridData, activeDur, loopBaseDps * activeDur);
            }
            if ((!Array.isArray(scaledFirstGrid) || scaledFirstGrid.length === 0) && compiledPreset.firstGridData?.length > 0) {
                if (!(activeFirstDur > 0)) {
                    activeFirstDur = resolveScaledPresetOpenerDuration(compiledPreset, activeDur);
                }
                const hasExplicitOpenerDps = Boolean((team.firstDps && team.firstDps > 0) || (team.firstTotalDmg && team.firstDuration && team.firstDuration > 0));
                if (!hasExplicitOpenerDps && loopBaseDps > 0) {
                    const pLoopSum = (compiledPreset.gridData || []).reduce((s, n) => s + (parseFloat(n?.dmg) || 0), 0);
                    const pOpenerSum = (compiledPreset.firstGridData || []).reduce((s, n) => s + (parseFloat(n?.dmg) || 0), 0);
                    const pLoopDps = compiledPreset.duration > 0 ? pLoopSum / compiledPreset.duration : 0;
                    const pOpenerDps = compiledPreset.firstDuration > 0 ? pOpenerSum / compiledPreset.firstDuration : 0;
                    const ratio = (pLoopDps > 0 && pOpenerDps > 0) ? Math.max(0.65, Math.min(1.15, pOpenerDps / pLoopDps)) : 0.85;
                    openerBaseDps = loopBaseDps * ratio;
                }
                scaledFirstGrid = scaleGridToTarget(
                    compiledPreset.firstGridData,
                    activeFirstDur,
                    openerBaseDps > 0 ? (openerBaseDps * activeFirstDur) : 0
                );
            }
        }
    }
    if (Array.isArray(scaledFirstGrid) && scaledFirstGrid.length > 0 && !(activeFirstDur > 0)) {
        activeFirstDur = inferGridDuration(scaledFirstGrid, activeDur);
    }
    const hasOpener = Boolean((activeFirstDur > 0 && Array.isArray(scaledFirstGrid) && scaledFirstGrid.length > 0) || (parseFloat(team.firstDuration) > 0));

    const legacyStackGrid = scaledGrid.length > 0
        ? scaledGrid
        : (env?.usePresetKeybindGrids !== false && !env?._skipStackSnapshots
            ? (getCompiledPresetGridsForTeam(team, env)?.gridData || [])
            : []);
    const legacyStackRes = env?._skipStackSnapshots
        ? { hasStackMechanics: false, majorNodes: [] }
        : analyzeRotationStackSnapshots(
            legacyStackGrid,
            { ...team, appliedDualModes: appliedModes, appliedMatrixBuff: chosenMatrix },
            env,
            { isOpener: false, appliedMatrixBuff: chosenMatrix }
        );

    return applyReverseScaleToResolved({
        loopBaseDps,
        openerBaseDps,
        gridData: scaledGrid,
        firstGridData: scaledFirstGrid,
        hasOpener,
        firstDuration: hasOpener ? activeFirstDur : 0,
        duration: activeDur,
        baseCritRates: team.baseCritRates || {},
        matrixMult: chosenMatrix.finalMult,
        appliedMatrixBuff: chosenMatrix,
        appliedDualModes: appliedModes,
        majorOutputStacks: legacyStackRes.hasStackMechanics ? legacyStackRes.majorNodes : [],
        legacyLoadoutScale: loadoutScale,
        skipCritScalingAdjustment: false
    }, team?._reverseScale);
}

export function evaluateRotationAcrossMatrixBuffs(rotObj, env = {}) {
    const ver = resolveMatrixVersion(env);
    const buffs = getMatrixBuffsByVersion(ver);
    const dur = parseFloat(rotObj?.duration) || 25;
    const prePassesCache = new Map();
    const ranked = buffs.map(b => {
        const envForBuff = { ...env, matrixVersion: ver, matrixBuffId: b.id };
        const resolved = resolveTeamEffectiveInputs(rotObj, envForBuff, prePassesCache);
        const effTeam = {
            ...rotObj,
            gridData: resolved.gridData,
            firstGridData: resolved.firstGridData,
            firstDuration: resolved.firstDuration || rotObj.firstDuration || 0,
            duration: resolved.duration || rotObj.duration || 25,
            baseCritRates: resolved.baseCritRates
        };
        const expectedDpsWan = applyMonteCarloDps(effTeam, envForBuff, 'expected', resolved.loopBaseDps);
        const simRes = simulateAndGenerateReport([{
            ...rotObj,
            rotId: rotObj.id || rotObj.rotId || 'custom_rot',
            _residualCache: new Map(),
            _preResolved: resolved,
            _preResolvedBuffId: b.id
        }], envForBuff, 'expected');
        return {
            buffId: b.id,
            dbId: b.dbId,
            name: b.name,
            category: b.category,
            desc: b.desc,
            eligible: resolved.appliedMatrixBuff?.eligible !== false,
            matrixMult: resolved.matrixMult,
            expectedDpsWan: Number(expectedDpsWan.toFixed(4)),
            expectedDps: Math.round(expectedDpsWan * 10000),
            totalDmg: Math.round(expectedDpsWan * dur * 10000),
            openerDps: Math.round(resolved.openerBaseDps * 10000),
            score: Math.round(simRes.score || 0),
            report: simRes.teams?.[0]?.report || '',
            gridData: resolved.gridData
        };
    }).sort((a, b) => (b.score - a.score) || (b.expectedDps - a.expectedDps));

    return {
        version: ver,
        best: ranked[0] || null,
        ranked
    };
}

export function getCharCritDetails(team, charName, env) {
    if (!charName) return { userCR: 70, baseCR: 70, deltaCR: 0, buffCR: 0, finalCR: 70, isUserSet: false };
    const baseName = getBase(charName);
    const hasExplicitEnvCrit = Boolean(env && env.charCritRates && (env.charCritRates[baseName] !== undefined || env.charCritRates[charName] !== undefined));
    const globalRates = hasExplicitEnvCrit ? env.charCritRates : (globalStore?.charCritRates || {});
    const lo = getEffectiveCharLoadout(charName, env);
    const shared = getTeammateSharedBuffs(charName, team, env);

    let baseCR = 70;
    if (team?.baseCritRates && (team.baseCritRates[baseName] !== undefined || team.baseCritRates[charName] !== undefined)) {
        const parsedBase = parseFloat(team.baseCritRates[baseName] ?? team.baseCritRates[charName]);
        if (!isNaN(parsedBase)) baseCR = parsedBase;
    }

    let userCR = baseCR;
    let isUserSet = false;
    const rawUserVal = globalRates[baseName] !== undefined ? globalRates[baseName] : globalRates[charName];
    if (hasExplicitEnvCrit && rawUserVal !== undefined && rawUserVal !== null && rawUserVal !== '') {
        const parsedUser = typeof rawUserVal === 'object' && rawUserVal.cr !== undefined ? parseFloat(rawUserVal.cr) : parseFloat(rawUserVal);
        if (!isNaN(parsedUser)) {
            userCR = parsedUser;
            isUserSet = true;
        }
    } else if (lo.hasCustomLoadout && lo.stats) {
        userCR = Math.min(100, Number((lo.stats.critRate + shared.delta.teamCritRate).toFixed(1)));
        isUserSet = true;
    } else if (rawUserVal !== undefined && rawUserVal !== null && rawUserVal !== '') {
        const parsedUser = typeof rawUserVal === 'object' && rawUserVal.cr !== undefined ? parseFloat(rawUserVal.cr) : parseFloat(rawUserVal);
        if (!isNaN(parsedUser)) {
            userCR = parsedUser;
            isUserSet = true;
        }
    } else if (Math.abs(shared.delta.teamCritRate) > 0.01) {
        userCR = Math.min(100, Number((baseCR + shared.delta.teamCritRate).toFixed(1)));
        isUserSet = true;
    }

    let buffCR = 0;
    if (team?.buffCritRates && (team.buffCritRates[baseName] !== undefined || team.buffCritRates[charName] !== undefined)) {
        const parsedBuff = parseFloat(team.buffCritRates[baseName] ?? team.buffCritRates[charName]);
        if (!isNaN(parsedBuff)) buffCR = parsedBuff;
    }

    const deltaCR = parseFloat((userCR - baseCR).toFixed(1));
    const finalCR = parseFloat(Math.max(0, Math.min(100, baseCR + buffCR + deltaCR)).toFixed(1));
    return { userCR, baseCR, deltaCR, buffCR, finalCR, isUserSet };
}

export function resolveCharCritRate(team, charName, env) {
    return getCharCritDetails(team, charName, env).finalCR / 100;
}

export function resolveOpenerBaseDps(team) {
    if (team.firstDps && team.firstDps > 0) return parseFloat(team.firstDps);
    if (team.firstTotalDmg && team.firstDuration && team.firstDuration > 0) {
        return parseFloat(team.firstTotalDmg) / parseFloat(team.firstDuration);
    }
    const base = parseFloat(team.rawDps || team.dps) || 0;
    return base * 0.85;
}

function hashStringSeed(str) {
    let h = 2166136261 >>> 0;
    const s = String(str || 'ww');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0) || 1;
}

function createMulberry32(seed) {
    let a = (seed >>> 0) || 1;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function resolveCritTailPct(env) {
    const v = Number(env?.critTailPct);
    if (Math.abs(v - 0.3) < 1e-6) return 0.3;
    if (Math.abs(v - 3) < 1e-6) return 3;
    return 5;
}

const MAX_EXACT_CRIT_CACHE = 2500;
const exactCritQuantileCache = new Map();
const binomPmf25Cache = new Map();

function getBinomPMF25(p) {
    const pk = Math.round(p * 10000);
    let cached = binomPmf25Cache.get(pk);
    if (cached) return cached;
    const pr = pk / 10000;
    const pmf = new Float64Array(26);
    let coeff = 1;
    const q = 1 - pr;
    for (let k = 0; k <= 25; k++) {
        if (k > 0) coeff = (coeff * (25 - k + 1)) / k;
        pmf[k] = coeff * Math.pow(pr, k) * Math.pow(q, 25 - k);
    }
    binomPmf25Cache.set(pk, pmf);
    return pmf;
}

function getExactCritQuantileScales(pools, ratioStatic, allNonCritScale, allCritScale) {
    const key = `${ratioStatic.toFixed(5)}|` + pools.map(p => `${p.b.toFixed(5)}:${(p.cr * 10000).toFixed(0)}:${(p.cd * 1000).toFixed(0)}`).join(',');
    const hit = exactCritQuantileCache.get(key);
    if (hit) return hit;

    let constBase = ratioStatic;
    const active = [];
    for (let i = 0; i < pools.length; i++) {
        const p = pools[i];
        if (!(p.b > 1e-9)) continue;
        if (p.cr >= 0.9999) {
            constBase += p.b * p.cd;
        } else if (p.cr <= 0.0001) {
            constBase += p.b;
        } else {
            active.push(p);
        }
    }

    let res;
    if (active.length === 0) {
        res = {
            allNonCrit: allNonCritScale,
            p003: constBase, p03: constBase, p05: constBase,
            p50: constBase,
            p95: constBase, p97: constBase, p997: constBase,
            allCrit: allCritScale
        };
    } else {
        let minStoch = 0;
        let maxStoch = 0;
        for (let i = 0; i < active.length; i++) {
            const p = active[i];
            minStoch += p.b;
            maxStoch += p.b * p.cd;
        }
        const span = maxStoch - minStoch;
        if (!(span > 1e-12)) {
            const val = constBase + minStoch;
            res = {
                allNonCrit: allNonCritScale,
                p003: val, p03: val, p05: val,
                p50: val,
                p95: val, p97: val, p997: val,
                allCrit: allCritScale
            };
        } else {
            const BINS = 1000;
            const scale = BINS / span;
            let dist = new Float64Array(BINS + 1);
            const p0 = active[0];
            const pmf0 = getBinomPMF25(p0.cr);
            const step0 = (p0.b * (p0.cd - 1)) / 25;
            for (let k = 0; k <= 25; k++) {
                const bi = Math.min(BINS, Math.round(step0 * k * scale));
                dist[bi] += pmf0[k];
            }
            for (let ai = 1; ai < active.length; ai++) {
                const pa = active[ai];
                const pmf = getBinomPMF25(pa.cr);
                const step = (pa.b * (pa.cd - 1)) / 25;
                const shifts = new Int32Array(26);
                const probs = new Float64Array(26);
                let activeK = 0;
                for (let k = 0; k <= 25; k++) {
                    if (pmf[k] < 1e-12) continue;
                    shifts[activeK] = Math.round(step * k * scale);
                    probs[activeK] = pmf[k];
                    activeK++;
                }
                const next = new Float64Array(BINS + 1);
                for (let i = 0; i <= BINS; i++) {
                    const pi = dist[i];
                    if (pi < 1e-12) continue;
                    for (let j = 0; j < activeK; j++) {
                        const ni = i + shifts[j];
                        next[ni <= BINS ? ni : BINS] += pi * probs[j];
                    }
                }
                dist = next;
            }
            const targets = [0.003, 0.03, 0.05, 0.5, 0.95, 0.97, 0.997];
            const out = new Float64Array(targets.length);
            let tIdx = 0;
            let cdf = 0;
            const totalBase = constBase + minStoch;
            for (let i = 0; i <= BINS && tIdx < targets.length; i++) {
                cdf += dist[i];
                while (tIdx < targets.length && cdf >= targets[tIdx] - 1e-12) {
                    const v = totalBase + i / scale;
                    out[tIdx] = Math.max(allNonCritScale, Math.min(allCritScale, v));
                    tIdx++;
                }
            }
            while (tIdx < targets.length) {
                out[tIdx++] = allCritScale;
            }
            res = {
                allNonCrit: allNonCritScale,
                p003: out[0], p03: out[1], p05: out[2],
                p50: out[3],
                p95: out[4], p97: out[5], p997: out[6],
                allCrit: allCritScale
            };
        }
    }

    if (exactCritQuantileCache.size >= MAX_EXACT_CRIT_CACHE) {
        exactCritQuantileCache.clear();
    }
    exactCritQuantileCache.set(key, res);
    return res;
}

export function applyMonteCarloDps(team, env, mode, baseDps) {
    if (!baseDps || baseDps <= 0) return 0;

    const d1 = getCharCritDetails(team, team.c1, env);
    const d2 = getCharCritDetails(team, team.c2, env);
    const d3 = getCharCritDetails(team, team.c3, env);

    const c1CR = d1.finalCR / 100;
    const c2CR = d2.finalCR / 100;
    const c3CR = d3.finalCR / 100;

    const ref1CR = Math.max(0, Math.min(100, d1.baseCR + d1.buffCR)) / 100;
    const ref2CR = Math.max(0, Math.min(100, d2.baseCR + d2.buffCR)) / 100;
    const ref3CR = Math.max(0, Math.min(100, d3.baseCR + d3.buffCR)) / 100;

    const lo1 = getEffectiveCharLoadout(team.c1, env);
    const lo2 = getEffectiveCharLoadout(team.c2, env);
    const lo3 = getEffectiveCharLoadout(team.c3, env);
    let c1CD = (lo1.hasCustomLoadout && lo1.stats) ? Math.max(1.5, lo1.stats.critDmg / 100) : 2.5;
    let c2CD = (lo2.hasCustomLoadout && lo2.stats) ? Math.max(1.5, lo2.stats.critDmg / 100) : 2.2;
    let c3CD = (lo3.hasCustomLoadout && lo3.stats) ? Math.max(1.5, lo3.stats.critDmg / 100) : 2.0;
    let fixedCD = 2.5;
    let ratio1 = 1.0, ratio2 = 0.0, ratio3 = 0.0, ratioFixed = 0.0;
    let avgFixedCR = 0.8;

    if (team.gridData && team.gridData.length > 0) {
        let totalDmg = 0, c1Dmg = 0, c2Dmg = 0, c3Dmg = 0, fixedDmg = 0, fixedCrWeightedSum = 0;
        const c2Base = getBase(team.c2);
        const c3Base = getBase(team.c3);
        for (let i = 0; i < team.gridData.length; i++) {
            const node = team.gridData[i];
            let d = parseFloat(node.dmg) || 0;
            totalDmg += d;
            if (node.fixedCrit) {
                let fRate = node.fixedCritRate !== undefined && node.fixedCritRate !== null && node.fixedCritRate !== ''
                    ? parseFloat(node.fixedCritRate)
                    : 80;
                fRate = Math.max(0, Math.min(100, isNaN(fRate) ? 80 : fRate)) / 100;
                fixedDmg += d;
                fixedCrWeightedSum += d * fRate;
            } else {
                const nodeBase = getBase(node.char);
                if (team.c2 && (node.char === team.c2 || (c2Base === '漂泊者' && nodeBase === c2Base))) c2Dmg += d;
                else if (team.c3 && (node.char === team.c3 || (c3Base === '漂泊者' && nodeBase === c3Base))) c3Dmg += d;
                else c1Dmg += d; // 預設或未知角色歸入主C暴率池
            }
        }
        if (totalDmg > 0) { 
            ratio1 = c1Dmg / totalDmg; 
            ratio2 = c2Dmg / totalDmg; 
            ratio3 = c3Dmg / totalDmg;
            ratioFixed = fixedDmg / totalDmg;
            if (fixedDmg > 0) avgFixedCR = fixedCrWeightedSum / fixedDmg;
        }
    } else if (team.c2) { 
        ratio1 = 0.65; 
        ratio2 = 0.35; 
    }

    let ratioStatic = Math.max(0, 1.0 - ratio1 - ratio2 - ratio3 - ratioFixed);
    let exp1 = (1 - c1CR) + c1CR * c1CD;
    let exp2 = (1 - c2CR) + c2CR * c2CD;
    let exp3 = (1 - c3CR) + c3CR * c3CD;
    let expFixed = (1 - avgFixedCR) + avgFixedCR * fixedCD;

    // 若已經是實戰逆算出的真實 DPS (_skipCritScale)，不再重複乘算面板暴率差值倍率
    let refExp1 = team?._skipCritScale ? exp1 : ((1 - ref1CR) + ref1CR * c1CD);
    let refExp2 = team?._skipCritScale ? exp2 : ((1 - ref2CR) + ref2CR * c2CD);
    let refExp3 = team?._skipCritScale ? exp3 : ((1 - ref3CR) + ref3CR * c3CD);

    if (mode === 'expected') {
        const expectedScale = ratioStatic + ratioFixed
            + ratio1 * (exp1 / (refExp1 || 1))
            + ratio2 * (exp2 / (refExp2 || 1))
            + ratio3 * (exp3 / (refExp3 || 1));
        return baseDps * expectedScale;
    }

    const allNonCritScale = ratioStatic
        + ratio1 * ((c1CR >= 0.9999 ? c1CD : 1) / (refExp1 || 1))
        + ratio2 * ((c2CR >= 0.9999 ? c2CD : 1) / (refExp2 || 1))
        + ratio3 * ((c3CR >= 0.9999 ? c3CD : 1) / (refExp3 || 1))
        + ratioFixed * ((avgFixedCR >= 0.9999 ? fixedCD : 1) / (expFixed || 1));

    if (mode === 'allNonCrit') {
        return baseDps * allNonCritScale;
    }

    const allCritScale = ratioStatic
        + ratio1 * ((c1CR > 0 ? c1CD : 1) / (refExp1 || 1))
        + ratio2 * ((c2CR > 0 ? c2CD : 1) / (refExp2 || 1))
        + ratio3 * ((c3CR > 0 ? c3CD : 1) / (refExp3 || 1))
        + ratioFixed * ((avgFixedCR > 0 ? fixedCD : 1) / (expFixed || 1));

    if (mode === 'allCrit') {
        return baseDps * allCritScale;
    }

    const q = getExactCritQuantileScales(
        [
            { b: ratio1 / (refExp1 || 1), cr: c1CR, cd: c1CD },
            { b: ratio2 / (refExp2 || 1), cr: c2CR, cd: c2CD },
            { b: ratio3 / (refExp3 || 1), cr: c3CR, cd: c3CD },
            { b: ratioFixed / (expFixed || 1), cr: avgFixedCR, cd: fixedCD }
        ],
        ratioStatic,
        allNonCritScale,
        allCritScale
    );

    if (mode === 'p003') return baseDps * q.p003;
    if (mode === 'p03') return baseDps * q.p03;
    if (mode === 'p05') return baseDps * q.p05;
    if (mode === 'p50' || mode === 'median') return baseDps * q.p50;
    if (mode === 'p95') return baseDps * q.p95;
    if (mode === 'p97') return baseDps * q.p97;
    if (mode === 'p997') return baseDps * q.p997;

    const tailPct = resolveCritTailPct(env);
    if (mode === 'min') {
        return baseDps * (tailPct === 0.3 ? q.p003 : (tailPct === 3 ? q.p03 : q.p05));
    }
    if (mode === 'max') {
        return baseDps * (tailPct === 0.3 ? q.p997 : (tailPct === 3 ? q.p97 : q.p95));
    }
    return baseDps * q.p50;
}

export function getMonteCarloFloatRange(team, env, baseDps) {
    if (!baseDps || baseDps <= 0) return { minDps: 0, maxDps: 0, minPct: 0, maxPct: 0 };
    let minDps = applyMonteCarloDps(team, env, 'min', baseDps);
    let maxDps = applyMonteCarloDps(team, env, 'max', baseDps);
    return {
        minDps: parseFloat(minDps.toFixed(2)),
        maxDps: parseFloat(maxDps.toFixed(2)),
        minPct: parseFloat((((minDps - baseDps) / baseDps) * 100).toFixed(1)),
        maxPct: parseFloat((((maxDps - baseDps) / baseDps) * 100).toFixed(1))
    };
}

export function buildTableFromNodes(nodes, duration, totalDmg) {
    let dur = parseFloat(duration) || 25;
    let times = [], cumDmgs = [], nodeIndices = [];
    const hasDiscreteNodes = Boolean(nodes && nodes.length > 0);

    if (hasDiscreteNodes) {
        let sorted = nodes
            .map((n, origIdx) => ({ ...n, _origIdx: origIdx }))
            .sort((a, b) => parseFloat(a.time) - parseFloat(b.time));
        let accDmg = 0;
        let rawTotal = 0;
        for (let i = 0; i < sorted.length; i++) {
            rawTotal += (parseFloat(sorted[i].dmg) || 0);
        }
        let scale = rawTotal > 0 ? (totalDmg / rawTotal) : 1;

        times.push(0);
        cumDmgs.push(0);
        nodeIndices.push(-1);

        for (let i = 0; i < sorted.length; i++) {
            let n = sorted[i];
            let t = parseFloat(n.time) || 0;
            accDmg += (parseFloat(n.dmg) || 0) * scale;
            if (Math.abs(t - times[times.length - 1]) < 1e-6) {
                cumDmgs[cumDmgs.length - 1] = accDmg;
                nodeIndices[nodeIndices.length - 1] = i;
            } else {
                times.push(t);
                cumDmgs.push(accDmg);
                nodeIndices.push(i);
            }
        }
        if (times[times.length - 1] < dur) {
            times.push(dur);
            cumDmgs.push(totalDmg);
            nodeIndices.push(sorted.length - 1);
        }
    } else {
        times = [0, dur];
        cumDmgs = [0, totalDmg];
        nodeIndices = [-1, 0];
    }
    return { times, cumDmgs, nodeIndices, totalDmg, duration: dur, hasDiscreteNodes };
}

// 依據查找表取得區間實際造成傷害
function getDmgDealtInTimeWindow(lookupTable, r_factor, lvlPenalty, startTimeAcc, timeDelta) {
    if (timeDelta <= 0 || !lookupTable || lookupTable.totalDmg <= 0) return 0;
    const dur = lookupTable.duration || 25;
    const totDmg = lookupTable.totalDmg;
    const times = lookupTable.times;
    const cumDmgs = lookupTable.cumDmgs;

    const evalCumDmgAt = (tAcc) => {
        const fullCycles = Math.floor(tAcc / dur);
        const phaseT = tAcc - fullCycles * dur;
        let phaseDmg = 0;
        if (times.length > 0 && phaseT >= times[times.length - 1]) {
            phaseDmg = cumDmgs[cumDmgs.length - 1];
        } else if (times.length > 1 && phaseT > 0) {
            let lo = 1, hi = times.length - 1;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (times[mid] < phaseT) lo = mid + 1;
                else hi = mid;
            }
            const t0 = times[lo - 1], t1 = times[lo];
            const d0 = cumDmgs[lo - 1], d1 = cumDmgs[lo];
            const ratio = (phaseT - t0) / Math.max(0.001, t1 - t0);
            phaseDmg = d0 + (d1 - d0) * ratio;
        }
        return fullCycles * totDmg + phaseDmg;
    };

    const rawDelta = Math.max(0, evalCumDmgAt(startTimeAcc + timeDelta) - evalCumDmgAt(startTimeAcc));
    return rawDelta * r_factor * lvlPenalty;
}

/**
 * 修正斬殺招式判定與溢傷 (Overkill) 鎖定：
 * 若傳入 lookupTable 與擊殺所需血量，直接透過二分搜尋定位「實際跨過斬殺線的招式節點」，
 * 確保大招打在殘血首領身上的超額傷害真正作為溢傷蒸發，不會在轉火後重複施放。
 */
export function getKillTriggerAction(gridData, rotDuration, timeInTable, lookupTable = null, hpToKill = 0, r_factor = 1, lvlPenalty = 1, startTimeAcc = 0) {
    if (!gridData || gridData.length === 0) {
        return { char: '未知', action: '常規收尾', skill: '普攻', timeInCycle: 0, index: 0, killDmgWan: 0, overkillWan: 0 };
    }
    const dur = rotDuration || 25;

    // 1. 優先使用查找表與實際擊殺血量精確鎖定「跨過斬殺門檻」的招式節點與溢傷量
    if (lookupTable && lookupTable.hasDiscreteNodes && hpToKill > 0 && lookupTable.totalDmg > 0) {
        const effFactor = Math.max(0.0001, r_factor * lvlPenalty);
        const effectiveHpToKill = hpToKill / effFactor;
        const totDmg = lookupTable.totalDmg;
        const times = lookupTable.times;
        const cumDmgs = lookupTable.cumDmgs;
        const nodeIndices = lookupTable.nodeIndices;

        let currentPhaseTime = startTimeAcc % dur;
        let currentPhaseDmg = 0;
        if (times.length > 0 && currentPhaseTime >= times[times.length - 1]) {
            currentPhaseDmg = cumDmgs[cumDmgs.length - 1];
        } else if (times.length > 1 && currentPhaseTime > 0) {
            let lo = 1, hi = times.length - 1;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (times[mid] < currentPhaseTime) lo = mid + 1;
                else hi = mid;
            }
            const t0 = times[lo - 1], t1 = times[lo];
            const d0 = cumDmgs[lo - 1], d1 = cumDmgs[lo];
            const ratio = (currentPhaseTime - t0) / Math.max(0.001, t1 - t0);
            currentPhaseDmg = d0 + (d1 - d0) * ratio;
        }

        let targetTotalDmg = currentPhaseDmg + effectiveHpToKill;
        let fullRotations = Math.floor(targetTotalDmg / totDmg);
        let remDmg = targetTotalDmg - (fullRotations * totDmg);
        if (remDmg <= 1e-7 && fullRotations > 0) {
            fullRotations -= 1;
            remDmg = totDmg;
        }

        let L = 1, R = cumDmgs.length - 1;
        while (L <= R) {
            let mid = (L + R) >> 1;
            if (cumDmgs[mid] >= remDmg - 1e-7) R = mid - 1;
            else L = mid + 1;
        }
        let lutIdx = Math.min(cumDmgs.length - 1, Math.max(1, L));
        let nodeIdx = (nodeIndices && nodeIndices[lutIdx] !== undefined && nodeIndices[lutIdx] >= 0)
            ? nodeIndices[lutIdx]
            : Math.min(gridData.length - 1, lutIdx - 1);
        nodeIdx = Math.max(0, Math.min(gridData.length - 1, nodeIdx));

        let stepIdx = lutIdx;
        while (stepIdx > 1 && ((cumDmgs[stepIdx] || 0) - (cumDmgs[stepIdx - 1] || 0)) <= 1e-9) {
            stepIdx--;
        }
        const stepDmgRaw = Math.max(0, (cumDmgs[stepIdx] || 0) - (cumDmgs[stepIdx - 1] || 0));
        const killDmgWan = parseFloat((stepDmgRaw * effFactor).toFixed(2));
        const node = gridData[nodeIdx] || gridData[0];
        const overkillWan = Math.max(0, (cumDmgs[lutIdx] - remDmg) * effFactor);
        return {
            char: node.char || '未知',
            action: node.action || '收尾傷害',
            skill: node.skill || '普攻',
            timeInCycle: parseFloat((parseFloat(node.time) || times[lutIdx] || 0).toFixed(1)),
            index: nodeIdx,
            killDmgWan,
            overkillWan: parseFloat(overkillWan.toFixed(2))
        };
    }

    // 2. 傳統時間點反查 fallback：若時間點落在兩招之間，取「剛跨越或抵達該時間點」的招式
    let cycleTime = timeInTable % dur;
    if (cycleTime === 0 && timeInTable > 0) cycleTime = dur;
    let closestIndex = 0;
    let foundCeiling = false;
    for (let i = 0; i < gridData.length; i++) {
        const nt = parseFloat(gridData[i].time) || 0;
        if (nt >= cycleTime - 1e-4) {
            closestIndex = i;
            foundCeiling = true;
            break;
        }
    }
    if (!foundCeiling) closestIndex = gridData.length - 1;

    const node = gridData[closestIndex];
    const rawNodeWan = (parseFloat(node.dmg) || 0) / 10000;
    const effFactorFallback = Math.max(0.0001, r_factor * lvlPenalty);
    return {
        char: node.char || '未知',
        action: node.action || '收尾傷害',
        skill: node.skill || '普攻',
        timeInCycle: parseFloat(cycleTime.toFixed(1)),
        index: closestIndex,
        killDmgWan: parseFloat((rawNodeWan * effFactorFallback).toFixed(2)),
        overkillWan: 0
    };
}

export function buildResidualSwitchTable(loopGrid, switchGrid, loopDur, switchDur, killCycleTime, options = null) {
    if (!loopGrid || loopGrid.length === 0) return null;
    
    let killIndex = 0;
    let killT = -1;
    for (let i = 0; i < loopGrid.length; i++) {
        const nt = parseFloat(loopGrid[i].time) || 0;
        if (nt <= killCycleTime && nt >= killT) {
            killIndex = i;
            killT = nt;
        }
    }
    
    return buildResidualByKillIndex(loopGrid, switchGrid, loopDur, switchDur, killIndex, options?.dpsScale ?? 1, options);
}

function isTuneShiftInflictingSkill(node) {
    const st = node?.skillType || node?.skill || '';
    if (st === '震諧' || st === '諧度破壞') return true;
    const tag = node?.skillMeta?.tag || '';
    return tag === 'skillXingfa' || tag === 'cloudBasic' || tag === 'heavyString' || tag === 'juque';
}

function computeResidualDpsScale(effGrid, dur, effDps, resolvedBaseDps, skipCritScale = false) {
    if (skipCritScale || !(effDps > 0)) return 1;
    const safeDur = parseFloat(dur) || 25;
    if (Array.isArray(effGrid) && effGrid.length > 0) {
        let fullRaw = 0;
        for (let i = 0; i < effGrid.length; i++) fullRaw += (parseFloat(effGrid[i]?.dmg) || 0);
        if (fullRaw > 0) {
            const dmgDivisor = fullRaw > 5000 ? 10000 : 1;
            const gridFullWan = fullRaw / dmgDivisor;
            if (gridFullWan > 0) return (effDps * safeDur) / gridFullWan;
        }
    }
    return (resolvedBaseDps > 0) ? (effDps / resolvedBaseDps) : 1;
}

function buildResidualByKillIndex(loopGrid, switchGrid, loopDur, switchDur, killIndex, dpsScale = 1, options = null) {
    if (!loopGrid || loopGrid.length === 0) return null;
    const nextIndex = killIndex + 1;
    const totalLoopDur = parseFloat(loopDur) || 25;
    const killTime = parseFloat(loopGrid[killIndex]?.time || 0);
    const scale = (dpsScale > 0 && isFinite(dpsScale)) ? dpsScale : 1;

    // 依據完整循環節點總傷判定原始數值是否為個位數（需除以 10000 轉「萬」），避免殘留切片總傷低於門檻時誤判單位
    let fullLoopRaw = 0;
    for (let i = 0; i < loopGrid.length; i++) fullLoopRaw += (parseFloat(loopGrid[i].dmg) || 0);

    // 1. 若有明確自訂鏡像折損表 (hasSwitchRot 或手動傳入 switchGrid)，沿用自訂節點數值
    const useManualSwitch = Boolean(switchGrid && switchGrid.length > 0 && (!options?.team || options.team.hasSwitchRot));
    if (useManualSwitch) {
        if (nextIndex >= switchGrid.length) return null;

        let fullSwitchRaw = 0;
        for (let i = 0; i < switchGrid.length; i++) fullSwitchRaw += (parseFloat(switchGrid[i].dmg) || 0);
        const dmgDivisor = Math.max(fullSwitchRaw, fullLoopRaw) > 5000 ? 10000 : 1;

        const residualNodes = switchGrid.slice(nextIndex);
        const startTime = parseFloat(switchGrid[nextIndex]?.time || killTime);
        let residualTotalDmgRaw = 0;
        let origTotalRaw = 0;
        const shiftedNodes = new Array(residualNodes.length);
        for (let i = 0; i < residualNodes.length; i++) {
            const n = residualNodes[i];
            const d = parseFloat(n.dmg) || 0;
            const origD = parseFloat(loopGrid[nextIndex + i]?.dmg ?? n.baseDmg ?? d) || 0;
            residualTotalDmgRaw += d;
            origTotalRaw += origD;
            shiftedNodes[i] = {
                ...n,
                time: Math.max(0, parseFloat((parseFloat(n.time) - startTime).toFixed(2)))
            };
        }

        const totalSwitchDur = parseFloat(switchDur) || totalLoopDur;
        const residualDur = Math.max(0.5, parseFloat((totalSwitchDur - startTime).toFixed(2)));
        const totalDmgInWan = (residualTotalDmgRaw / dmgDivisor) * scale;
        const origTotalDmgWan = (origTotalRaw / dmgDivisor) * scale;
        const lossDmgWan = Math.max(0, origTotalDmgWan - totalDmgInWan);
        const lossPct = origTotalDmgWan > 0 ? (lossDmgWan / origTotalDmgWan) * 100 : 0;

        return {
            mode: 'manual',
            table: buildTableFromNodes(shiftedNodes, residualDur, totalDmgInWan),
            nodes: shiftedNodes,
            startIndex: nextIndex,
            killerIndex: killIndex,
            duration: residualDur,
            totalDmg: totalDmgInWan,
            origTotalDmgWan,
            lossDmgWan,
            lossPct,
            reasons: ['套用手動鏡像折損表']
        };
    }

    if (nextIndex >= loopGrid.length) return null;
    const dmgDivisor = fullLoopRaw > 5000 ? 10000 : 1;

    // 2. 純單元測試無環境/隊伍上下文時，保留經典 0.8x 回歸行為
    if (!options || (!options.env && !options.team)) {
        const sliceLen = loopGrid.length - nextIndex;
        const residualNodes = new Array(sliceLen);
        let residualTotalDmgRaw = 0;
        let origTotalRaw = 0;
        for (let i = 0; i < sliceLen; i++) {
            const n = loopGrid[nextIndex + i];
            const origD = parseFloat(n.dmg) || 0;
            const d = Math.round(origD * 0.8);
            origTotalRaw += origD;
            residualTotalDmgRaw += d;
            residualNodes[i] = {
                ...n,
                time: Math.max(0, parseFloat((parseFloat(n.time) - killTime).toFixed(2))),
                dmg: d
            };
        }

        const residualDur = Math.max(0.5, parseFloat((totalLoopDur - killTime).toFixed(2)));
        const totalDmgInWan = (residualTotalDmgRaw / dmgDivisor) * scale;
        const origTotalDmgWan = (origTotalRaw / dmgDivisor) * scale;
        return {
            mode: 'legacy_0.8',
            table: buildTableFromNodes(residualNodes, residualDur, totalDmgInWan),
            nodes: residualNodes,
            startIndex: nextIndex,
            killerIndex: killIndex,
            duration: residualDur,
            totalDmg: totalDmgInWan,
            origTotalDmgWan,
            lossDmgWan: Math.max(0, origTotalDmgWan - totalDmgInWan),
            lossPct: 20,
            reasons: ['預設 80% 殘軸估算']
        };
    }

    // 3. 自動動態計算轉火後狀況 (Auto Post-Switch Calculation)
    const team = options.team || {};
    const env = options.env || {};
    const transTime = env.transTime !== undefined ? Math.max(0, parseFloat(env.transTime) || 0) : 1.5;
    const chainDepth = Math.max(1, Number(options.chainDepth || 1));
    const cumTransLost = chainDepth * transTime;
    const envRes = env.bossRes !== undefined && !isNaN(parseFloat(env.bossRes))
        ? parseFloat(env.bossRes)
        : (env.enemyResPct !== undefined && !isNaN(parseFloat(env.enemyResPct)) ? parseFloat(env.enemyResPct) / 100 : 0.10);
    const baseMatrixCtx = buildTeamMatrixContext(team, env, team.appliedDualModes || null);
    let buffId = null;
    if (options.appliedBuffId === 'none' || team.forcedMatrixBuffId === 'none') {
        buffId = null;
    } else if (options.appliedBuffId) {
        buffId = options.appliedBuffId;
    } else if (team.forcedMatrixBuffId) {
        buffId = team.forcedMatrixBuffId;
    } else if (env.matrixBuffId && env.matrixBuffId !== 'none') {
        buffId = getRotationMatrixMultiplier(team, env, env.matrixBuffId).buffId;
    }

    const teamStrategic = team._strategicProfiles || getTeamStrategicMechanics(team, env, baseMatrixCtx);
    let targetTuneShiftReapplied = Boolean(teamStrategic?.carryoverFlags?.keepTuneShift);
    let targetAnomalyReapplied = Boolean(teamStrategic?.carryoverFlags?.keepAnomaly);
    let targetDefShredReapplied = Boolean(teamStrategic?.carryoverFlags?.keepDefShred);
    const mainBuffStartT = Math.min(killTime, Math.max(2.0, totalLoopDur * 0.25));
    const outroWindowEnd = mainBuffStartT + 14.5;

    // 1. Insert explicit transition blank gap between [0..killIndex] and [killIndex+1..N-1], shifting remaining nodes by +cumTransLost (NO time compression)
    const { stitchedGrid, postStartIndex } = buildStitchedTransitionGrid(loopGrid, killIndex, cumTransLost);
    const rcMap = buildTeamRcMap(team, env);
    const stitchedTimeline = buildRotationBuffTimeline(stitchedGrid, team, env, baseMatrixCtx, {
        isOpener: Boolean(options.isOpener),
        limitSec: env?.matrixBuffDurationSec || 30,
        loopDur: totalLoopDur + cumTransLost,
        rcMap,
        carryoverFlags: teamStrategic?.carryoverFlags
    });
    const stitchedStackRes = env?._skipStackSnapshots
        ? null
        : analyzeRotationStackSnapshots(stitchedGrid, team, env, {
            isOpener: Boolean(options.isOpener),
            carryoverFlags: teamStrategic?.carryoverFlags,
            appliedMatrixBuff: team?.appliedMatrixBuff
        });

    const sliceLen = loopGrid.length - nextIndex;
    const residualNodes = new Array(sliceLen);
    let residualTotalDmgRaw = 0;
    let origTotalRaw = 0;

    let hadExpiredOutro = false;
    let hadTargetDebuffLoss = false;
    let hadMatrixReset = false;

    const enemyLv = Number(env.enemyLv || 100);
    const resLoCache = new Map();
    const resStatsCache = new Map();
    const resSharedCache = new Map();
    const resBreakdownCache = new Map();

    for (let i = 0; i < sliceLen; i++) {
        const n = loopGrid[nextIndex + i];
        const shiftedNode = stitchedGrid[postStartIndex + i] || n;
        const nTime = parseFloat(n.time) || 0;
        const origD = parseFloat(n.dmg) || 0;
        origTotalRaw += origD;

        const isMainCarry = !n.char || n.char === team.c1 || getBase(n.char) === getBase(team.c1);
        const st = n.skillType || n.skill || '普攻';
        const shiftedTime = Math.max(0, parseFloat((nTime - killTime).toFixed(2)));
        const effectiveClock = parseFloat(shiftedNode.time) || (nTime + cumTransLost);

        if (!targetTuneShiftReapplied && isTuneShiftInflictingSkill(n)) {
            targetTuneShiftReapplied = true;
        }
        if (!targetAnomalyReapplied && (st === '效應' || (!isMainCarry && baseMatrixCtx.teamHasAnomaly))) {
            targetAnomalyReapplied = true;
        }
        if (!targetDefShredReapplied && (!isMainCarry || Number(n.skillMeta?.extraDefShredPct || 0) > 0)) {
            targetDefShredReapplied = true;
        }

        const charName = n.char || team.c1;
        let breakdown = resBreakdownCache.get(charName);
        if (!breakdown) {
            breakdown = getPerTeammateSharedBuffBreakdown(charName, team, env);
            resBreakdownCache.set(charName, breakdown);
        }
        const timelineQuery = queryBuffTimelineAt(stitchedTimeline, shiftedNode, effectiveClock, breakdown);
        const nodeStackSnap = stitchedStackRes?.nodeStacksByIndex?.[postStartIndex + i] || null;

        let afterDmg = origD;
        if (n.skillMeta && Number(n.skillMeta.mvPct) > 0) {
            const baseName = getBase(charName);
            let lo = resLoCache.get(charName);
            if (!lo) {
                lo = getEffectiveCharLoadout(charName, env);
                resLoCache.set(charName, lo);
            }
            const baseSlot = lo.slot || getDefaultSlotConfig(baseName, 0, lo.roverAttr);

            let origSnap = n.sharedSnapshot;
            if (!origSnap) {
                let sharedObj = resSharedCache.get(charName);
                if (!sharedObj) {
                    sharedObj = getTeammateSharedBuffs(charName, team, env);
                    resSharedCache.set(charName, sharedObj);
                }
                origSnap = computeNodeSharedSnapshot(sharedObj.active, st, n.skillMeta);
            }
            const postSnap = computeNodeSharedSnapshot(timelineQuery.activeTeammateBuffs, st, n.skillMeta);

            const buffExpired = (postSnap.teamAmplifyPct + 0.1 < origSnap.teamAmplifyPct)
                || (postSnap.teamCritRate + 0.1 < origSnap.teamCritRate)
                || (effectiveClock > Number(n.buffCoverage?.outroWindowEnd || outroWindowEnd));
            if (buffExpired && isMainCarry) hadExpiredOutro = true;

            const trigFlag = buffExpired && !targetTuneShiftReapplied ? false : (baseSlot.triggerPassives !== false);
            const stKey = `${charName}|${trigFlag ? 1 : 0}`;
            let effStats = resStatsCache.get(stKey);
            if (!effStats) {
                effStats = computeCharEffectiveStats(baseName, baseSlot, {
                    roverAttr: lo.roverAttr,
                    triggerPassives: trigFlag
                });
                resStatsCache.set(stKey, effStats);
            }

            const extAmplify = Number(n.skillMeta.extraAmplifyPct || 0) + postSnap.teamAmplifyPct;
            const extAtk = Number(n.skillMeta.extraAtkPct || 0) + postSnap.teamAtkPct;
            const extDmg = Number(n.skillMeta.extraDmgBonusPct || 0) + postSnap.teamDmgBonusPct;
            const extCr = Number(n.skillMeta.extraCritRate || 0) + postSnap.teamCritRate;
            const extCd = Number(n.skillMeta.extraCritDmg || 0) + postSnap.teamCritDmg;

            const rawDefShred = Number(n.skillMeta.extraDefShredPct || 0);
            const extDefShred = targetDefShredReapplied ? rawDefShred : 0;
            const rawResShred = Number(n.skillMeta.extraResShredPct || 0) + postSnap.teamResShredPct;
            const extResShred = targetDefShredReapplied ? rawResShred : Number(n.skillMeta.extraResShredPct || 0);
            if ((rawDefShred > 0 && extDefShred === 0) || (origSnap.teamResShredPct > postSnap.teamResShredPct && !targetDefShredReapplied)) hadTargetDebuffLoss = true;

            const postCtx = timelineQuery.nodeMatrixCtx;
            if ((baseMatrixCtx.teamHasAnomaly && !postCtx.teamHasAnomaly) || (baseMatrixCtx.teamHasTuneShift && !postCtx.teamHasTuneShift)) {
                hadMatrixReset = true;
            }

            const hits = Number(n.skillMeta.hits || 1);
            const unisonStacks = computeTeamUnisonStacks(team, rcMap, postCtx, Boolean(options.isOpener));
            const calc = calcRealSkillDamage({
                charName: baseName,
                stats: effStats,
                skill: n.skillMeta,
                enemyLv,
                charLv: 90,
                enemyRes: envRes,
                extraAtkPct: extAtk,
                extraDmgBonusPct: extDmg,
                extraAmplifyPct: extAmplify,
                extraTuneAmp: Number(n.skillMeta.extraTuneAmp || 0) + postSnap.teamTuneAmp,
                extraCritRate: extCr,
                extraCritDmg: extCd,
                extraIgnoreDefPct: Number(n.skillMeta.extraIgnoreDefPct || 0) + postSnap.teamIgnoreDefPct,
                extraDefShredPct: extDefShred,
                extraResShredPct: extResShred,
                matrixBuffId: buffId && buffId !== 'none' ? buffId : null,
                matrixContext: postCtx,
                unisonStacks,
                critMode: 'expected'
            });
            afterDmg = Math.round(calc.rawDamage * hits * (Number(n._anchorScale) || 1));
            if (origD > 0 && afterDmg > origD) {
                afterDmg = origD;
            }
        } else {
            let retention = 1.0;
            if (!targetTuneShiftReapplied && (buffId === 'buff_44' || buffId === 'buff_46' || buffId === 'buff_41' || buffId === 'buff_36' || buffId === 'buff_39' || buffId === 'buff_34')) {
                retention *= 0.84;
                hadMatrixReset = true;
            } else if (!targetDefShredReapplied && shiftedTime <= 2.5) {
                retention *= 0.90;
                hadTargetDebuffLoss = true;
            }
            if (isMainCarry && effectiveClock > outroWindowEnd) {
                const overSec = Math.min(8, effectiveClock - outroWindowEnd);
                const outroDrop = 0.72 + 0.08 * Math.max(0, 1 - overSec / 6);
                retention *= outroDrop;
                hadExpiredOutro = true;
            } else if (!isMainCarry) {
                retention *= 0.92;
            } else if (cumTransLost > 0) {
                retention *= Math.max(0.86, 1 - (cumTransLost / Math.max(12, totalLoopDur)) * 0.35);
            }
            afterDmg = Math.round(origD * retention);
        }

        residualTotalDmgRaw += afterDmg;
        residualNodes[i] = {
            ...n,
            time: shiftedTime,
            stitchedTime: effectiveClock,
            baseDmg: origD,
            dmg: afterDmg,
            buffCoverage: timelineQuery.cov,
            ...(nodeStackSnap ? { stackSnapshot: nodeStackSnap } : {})
        };
    }

    const residualDur = Math.max(0.5, parseFloat((totalLoopDur - killTime).toFixed(2)));
    const totalDmgInWan = (residualTotalDmgRaw / dmgDivisor) * scale;
    const origTotalDmgWan = (origTotalRaw / dmgDivisor) * scale;
    const lossDmgWan = Math.max(0, origTotalDmgWan - totalDmgInWan);
    const lossPct = origTotalDmgWan > 0 ? (lossDmgWan / origTotalDmgWan) * 100 : 0;

    const reasons = [];
    if (cumTransLost > 0) reasons.push(`轉場耗時累計 ${cumTransLost.toFixed(1)}s`);
    if (hadMatrixReset || hadTargetDebuffLoss) reasons.push('新目標減防/偏移·異常重建');
    if (teamStrategic?.carryoverFlags?.labels?.length > 0) {
        reasons.push(`跨波繼承免重建 (${teamStrategic.carryoverFlags.labels.join(' / ')})`);
    }
    if (hadExpiredOutro) reasons.push('延奏/15s套裝窗格超時衰減');
    if (reasons.length === 0) reasons.push('實戰公式自動推演（低損接駁）');

    return {
        mode: 'auto',
        table: buildTableFromNodes(residualNodes, residualDur, totalDmgInWan),
        nodes: residualNodes,
        stitchedGrid,
        blankGapSec: cumTransLost,
        startIndex: nextIndex,
        killerIndex: killIndex,
        duration: residualDur,
        totalDmg: totalDmgInWan,
        origTotalDmgWan,
        lossDmgWan,
        lossPct: Number(lossPct.toFixed(1)),
        chainDepth,
        reasons
    };
}

function getCachedResidualTable(team, killIndex, dpsScale = 1, env = null, chainDepth = 1, sourcePhase = 'loop') {
    const srcGrid = sourcePhase === 'opener' ? (team.firstGridData || []) : (team.gridData || []);
    const srcDur = sourcePhase === 'opener' ? (team.firstDuration || team.duration) : team.duration;
    if (!srcGrid || srcGrid.length === 0) return null;
    if (!team._residualCache) {
        team._residualCache = new Map();
    }
    const transT = env?.transTime ?? 1.5;
    const effectiveBuffId = team.appliedMatrixBuff?.buffId
        || team.forcedMatrixBuffId
        || (env?.matrixBuffId === 'none'
            ? 'none'
            : ((env?.matrixBuffId && env.matrixBuffId !== 'auto')
                ? env.matrixBuffId
                : (team.matrixBuffId || 'auto')));
    const cacheKey = `${sourcePhase}_${killIndex}_${dpsScale.toFixed(4)}_${chainDepth}_${transT}_${effectiveBuffId}`;
    if (team._residualCache.has(cacheKey)) {
        return team._residualCache.get(cacheKey);
    }
    const res = buildResidualByKillIndex(
        srcGrid,
        sourcePhase === 'loop' ? team.switchGridData : null,
        srcDur,
        team.switchDuration,
        killIndex,
        dpsScale,
        {
            team,
            env: env || {},
            chainDepth,
            isOpener: sourcePhase === 'opener',
            appliedBuffId: team.appliedMatrixBuff?.buffId || team.forcedMatrixBuffId || null
        }
    );
    if (team._residualCache.size >= 300) {
        const oldestKey = team._residualCache.keys().next().value;
        if (oldestKey !== undefined) team._residualCache.delete(oldestKey);
    }
    team._residualCache.set(cacheKey, res);
    return res;
}

export function previewSwitchAtNode(rotObj, env = {}, killIndex = 0, chainDepth = 1, preResolved = null) {
    if (!rotObj || !Array.isArray(rotObj.gridData) || killIndex >= rotObj.gridData.length - 1) return null;
    const resolved = preResolved || resolveTeamEffectiveInputs(rotObj, env);
    const effTeam = preResolved?._effTeam || {
        ...rotObj,
        gridData: resolved.gridData,
        firstGridData: resolved.firstGridData,
        baseCritRates: resolved.baseCritRates,
        appliedMatrixBuff: resolved.appliedMatrixBuff,
        appliedDualModes: resolved.appliedDualModes
    };
    const res = buildResidualByKillIndex(
        effTeam.gridData,
        effTeam.switchGridData,
        effTeam.duration,
        effTeam.switchDuration,
        killIndex,
        1,
        { team: effTeam, env: env || {}, chainDepth, appliedBuffId: resolved.appliedMatrixBuff?.buffId }
    );
    if (!res) return null;
    const killerNode = effTeam.gridData[killIndex] || {};
    return {
        killIndex,
        killTime: parseFloat(killerNode.time) || 0,
        killerChar: killerNode.char || effTeam.c1,
        killerAction: killerNode.action || '斬殺',
        mode: res.mode,
        remainingNodes: res.nodes.length,
        remainingDur: res.duration,
        origTotalDmgWan: Number((res.origTotalDmgWan || 0).toFixed(2)),
        afterSwitchDmgWan: Number((res.totalDmg || 0).toFixed(2)),
        afterSwitchDpsWan: Number((res.totalDmg / Math.max(0.5, res.duration)).toFixed(2)),
        lossDmgWan: Number((res.lossDmgWan || 0).toFixed(2)),
        lossPct: res.lossPct,
        reasons: res.reasons,
        nodes: res.nodes
    };
}

export function previewAllSwitchPoints(rotObj, env = {}) {
    if (!rotObj || !Array.isArray(rotObj.gridData) || rotObj.gridData.length < 2) return [];
    const resolved = resolveTeamEffectiveInputs(rotObj, env);
    const preResolved = {
        ...resolved,
        _effTeam: {
            ...rotObj,
            gridData: resolved.gridData,
            firstGridData: resolved.firstGridData,
            baseCritRates: resolved.baseCritRates,
            appliedMatrixBuff: resolved.appliedMatrixBuff,
            appliedDualModes: resolved.appliedDualModes
        }
    };
    const results = [];
    for (let k = 0; k < rotObj.gridData.length - 1; k++) {
        const item = previewSwitchAtNode(rotObj, env, k, 1, preResolved);
        if (item) results.push(item);
    }
    return results;
}

export function buildNextRotationModel(team, killerInfo) {
    const rawNodes = team.gridData || [];
    const dur = parseFloat(team.duration) || 25;
    
    const nextNodes = rawNodes.map((node, idx) => {
        const isFirst = idx === 0;
        return {
            nodeIndex: idx,
            time: parseFloat(node.time) || 0,
            char: node.char || team.c1,
            skill: isFirst ? '變奏' : (node.skill || '普攻'),
            action: isFirst ? `${node.action || '進場攻擊'} (轉火變奏入場)` : node.action,
            dmg: parseFloat(node.dmg) || 0,
            isIntroTriggered: isFirst
        };
    });

    return {
        cycleType: '次輪常規循環',
        duration: dur,
        killerTrigger: killerInfo,
        gridData: nextNodes
    };
}

function evalLutKill(lookupTable, hpToKill, rFactor, lvlPenalty, startTimeAcc = 0) {
    if (hpToKill <= 0) {
        return { ttk: 0, overkillWan: 0, hasDiscreteNodes: Boolean(lookupTable?.hasDiscreteNodes) };
    }
    if (!lookupTable || lookupTable.totalDmg <= 0) {
        return { ttk: 9999, overkillWan: 0, hasDiscreteNodes: Boolean(lookupTable?.hasDiscreteNodes) };
    }
    const effFactor = Math.max(0.0001, rFactor * lvlPenalty);
    const effectiveHpToKill = hpToKill / effFactor;
    const dur = lookupTable.duration;
    const totDmg = lookupTable.totalDmg;
    const times = lookupTable.times;
    const cumDmgs = lookupTable.cumDmgs;

    const currentPhaseTime = startTimeAcc % dur;
    let currentPhaseDmg = 0;
    for (let i = 1; i < times.length; i++) {
        if (currentPhaseTime <= times[i]) {
            const t0 = times[i - 1], t1 = times[i];
            const d0 = cumDmgs[i - 1], d1 = cumDmgs[i];
            const ratio = (currentPhaseTime - t0) / Math.max(0.001, t1 - t0);
            currentPhaseDmg = d0 + (d1 - d0) * ratio;
            break;
        }
    }

    const targetTotalDmg = currentPhaseDmg + effectiveHpToKill;
    let fullRotations = Math.floor(targetTotalDmg / totDmg);
    let remDmg = targetTotalDmg - (fullRotations * totDmg);
    if (remDmg <= 1e-7 && fullRotations > 0) {
        fullRotations -= 1;
        remDmg = totDmg;
    }

    let L = 0, R = cumDmgs.length - 1;
    while (L <= R) {
        const mid = (L + R) >> 1;
        if (cumDmgs[mid] >= remDmg - 1e-7) R = mid - 1;
        else L = mid + 1;
    }

    const idx = L;
    let exactRemTime = 0;
    // 若該查找表含有真實離散招式節點，擊殺時間點對齊至該招式實際出手時間 times[idx]，使超額傷害成為真實溢傷
    if (lookupTable.hasDiscreteNodes && idx > 0 && idx < times.length) {
        exactRemTime = times[idx];
    } else if (idx > 0 && idx < cumDmgs.length) {
        const d0 = cumDmgs[idx - 1], d1 = cumDmgs[idx];
        const t0 = times[idx - 1], t1 = times[idx];
        const ratio = (remDmg - d0) / Math.max(0.001, d1 - d0);
        exactRemTime = t0 + (t1 - t0) * ratio;
    } else if (idx >= cumDmgs.length) {
        exactRemTime = times[times.length - 1];
    } else {
        exactRemTime = times[0];
    }

    const ttk = Math.max(0, (fullRotations * dur) + exactRemTime - currentPhaseTime);
    let overkillWan = 0;
    if (lookupTable.hasDiscreteNodes) {
        const lutIdx = Math.min(cumDmgs.length - 1, Math.max(1, idx));
        overkillWan = Math.max(0, (cumDmgs[lutIdx] - remDmg) * effFactor);
    }
    return {
        ttk,
        overkillWan: parseFloat(overkillWan.toFixed(2)),
        hasDiscreteNodes: Boolean(lookupTable.hasDiscreteNodes)
    };
}

export function estimateWaveKillOutcome(targetHp, phaseCtx = {}) {
    const {
        currentPhase = 'loop',
        activeLut = null,
        loopLut = null,
        tableTimeAcc = 0,
        rFactor = 1,
        lvlPenalty = 1,
        tLeft = 0
    } = phaseCtx;
    const resolvedLoopLut = loopLut || activeLut;
    const baseDiscrete = Boolean(resolvedLoopLut?.hasDiscreteNodes || activeLut?.hasDiscreteNodes);
    if (targetHp <= 1e-6) {
        return { ttk: 0, overkillWan: 0, killsInTime: true, dmgInTLeft: 0, hasDiscreteNodes: baseDiscrete };
    }

    let ttk = 9999;
    let overkillWan = 0;
    let dmgInTLeft = 0;
    let hasDiscreteNodes = baseDiscrete;

    if (currentPhase === 'opener' || currentPhase === 'switch_residual') {
        const effActiveLut = activeLut || resolvedLoopLut;
        const remPhaseTime = Math.max(0, (effActiveLut?.duration || 0) - tableTimeAcc);
        if (remPhaseTime <= 1e-6) {
            const res = evalLutKill(resolvedLoopLut, targetHp, rFactor, lvlPenalty, 0);
            ttk = res.ttk;
            overkillWan = res.overkillWan;
            hasDiscreteNodes = res.hasDiscreteNodes;
            dmgInTLeft = ttk <= tLeft
                ? targetHp
                : getDmgDealtInTimeWindow(resolvedLoopLut, rFactor, lvlPenalty, 0, tLeft);
        } else {
            const remPhaseDmg = getDmgDealtInTimeWindow(effActiveLut, rFactor, lvlPenalty, tableTimeAcc, remPhaseTime);
            if (targetHp <= remPhaseDmg) {
                const res = evalLutKill(effActiveLut, targetHp, rFactor, lvlPenalty, tableTimeAcc);
                ttk = res.ttk;
                overkillWan = res.overkillWan;
                hasDiscreteNodes = res.hasDiscreteNodes;
                dmgInTLeft = ttk <= tLeft
                    ? targetHp
                    : getDmgDealtInTimeWindow(effActiveLut, rFactor, lvlPenalty, tableTimeAcc, tLeft);
            } else {
                const hpAfterPhase = targetHp - remPhaseDmg;
                const resLoop = evalLutKill(resolvedLoopLut, hpAfterPhase, rFactor, lvlPenalty, 0);
                ttk = remPhaseTime + resLoop.ttk;
                overkillWan = resLoop.overkillWan;
                hasDiscreteNodes = Boolean(effActiveLut?.hasDiscreteNodes || resLoop.hasDiscreteNodes);
                if (ttk <= tLeft) {
                    dmgInTLeft = targetHp;
                } else if (tLeft <= remPhaseTime) {
                    dmgInTLeft = getDmgDealtInTimeWindow(effActiveLut, rFactor, lvlPenalty, tableTimeAcc, tLeft);
                } else {
                    dmgInTLeft = remPhaseDmg + getDmgDealtInTimeWindow(resolvedLoopLut, rFactor, lvlPenalty, 0, tLeft - remPhaseTime);
                }
            }
        }
    } else {
        const res = evalLutKill(resolvedLoopLut, targetHp, rFactor, lvlPenalty, tableTimeAcc);
        ttk = res.ttk;
        overkillWan = res.overkillWan;
        hasDiscreteNodes = res.hasDiscreteNodes;
        dmgInTLeft = ttk <= tLeft
            ? targetHp
            : getDmgDealtInTimeWindow(resolvedLoopLut, rFactor, lvlPenalty, tableTimeAcc, tLeft);
    }

    return {
        ttk,
        overkillWan,
        killsInTime: ttk <= tLeft,
        dmgInTLeft: Math.min(targetHp, Math.max(0, dmgInTLeft)),
        hasDiscreteNodes
    };
}

export function getTtkFromLookupTable(hp, lookupTable, r_factor, lvlPenalty, timeOnFieldAcc = 0) {
    return evalLutKill(lookupTable, hp, r_factor, lvlPenalty, timeOnFieldAcc).ttk;
}

export function calcScoreBetweenStates(env, startR, startIdx, startHp, endR, endIdx, endHpAbs) {
    let score = 0;
    let currR = startR, currIdx = startIdx, currHp = startHp;

    while (currR < endR || (currR === endR && currIdx < endIdx)) {
        let effRatio = getBossEffectiveRatio(currR, currIdx, env);
        score += (currHp * effRatio) + getBossKillBonus(currIdx, env);
        currIdx++;
        if (currIdx > 5) { currR++; currIdx = 1; }
        currHp = getBossMaxHP(currR, currIdx);
        if (currR > 8) break;
    }
    if (currR === endR && currIdx === endIdx) {
        let hpDealt = currHp - endHpAbs;
        if (hpDealt > 0) {
            let effRatio = getBossEffectiveRatio(currR, currIdx, env);
            score += (hpDealt * effRatio);
            if (endHpAbs <= 0.0001) score += getBossKillBonus(currIdx, env);
        }
    }
    return score;
}

function reverseCalculateDPS(targetScore, env, teamAttr, charName, startState) {
    let p = getEnvParams(env);
    if (!targetScore || targetScore <= 0) return { dps: 0, endState: startState };
    
    let tmp_r = startState ? startState.r : 1;
    let tmp_idx = startState ? startState.idx : 1;
    let currentHp = startState ? startState.hp : getBossMaxHP(1, 1);
    let remainingScore = targetScore, activeTimeSum = 0, kills = 0;

    while (remainingScore > 0 && kills < 50 && tmp_r <= 8) {
        let effRatio = getBossEffectiveRatio(tmp_r, tmp_idx, env);
        let killBonus = getBossKillBonus(tmp_idx, env);
        let bossHpScore = currentHp * effRatio;
        let bossTotalClearScore = bossHpScore + killBonus;

        let lvlPenalty = (tmp_r === 1) ? 1.0 : (tmp_r === 2 ? p.pen110 : p.pen120);
        let r_factor = getCombatMultiplier(env, teamAttr, charName, tmp_idx);
        if (tmp_idx === 5) r_factor = 1.0;
        let effectiveMultiplier = r_factor * lvlPenalty;

        if (remainingScore >= bossTotalClearScore) {
            activeTimeSum += currentHp / effectiveMultiplier;
            remainingScore -= bossTotalClearScore; 
            kills++; tmp_idx++; 
            if (tmp_idx > 5) { tmp_r++; tmp_idx = 1; }
            currentHp = getBossMaxHP(tmp_r, tmp_idx);
        } else if (remainingScore >= bossHpScore) {
            activeTimeSum += currentHp / effectiveMultiplier;
            remainingScore = 0;
            kills++; tmp_idx++;
            if (tmp_idx > 5) { tmp_r++; tmp_idx = 1; }
            currentHp = getBossMaxHP(tmp_r, tmp_idx);
        } else {
            let partialHp = remainingScore / effRatio;
            activeTimeSum += partialHp / effectiveMultiplier;
            currentHp -= partialHp; 
            remainingScore = 0;
        }
    }

    let actualAvailableTime = Math.max(0.5, p.bTime - p.eTime - (kills * p.tTime));
    return { dps: (activeTimeSum / actualAvailableTime), endState: { r: tmp_r, idx: tmp_idx, hp: currentHp } };
}

function buildBossLookupTables(env) {
    const MAX_R = 20;
    const maxHp = new Float64Array((MAX_R + 1) * 6);
    const effRatio = new Float64Array((MAX_R + 1) * 6);
    const killBonus = new Float64Array(6);
    for (let idx = 1; idx <= 5; idx++) {
        killBonus[idx] = getBossKillBonus(idx, env);
    }
    for (let r = 1; r <= MAX_R; r++) {
        const baseOff = r * 6;
        for (let idx = 1; idx <= 5; idx++) {
            maxHp[baseOff + idx] = getBossMaxHP(r, idx);
            effRatio[baseOff + idx] = getBossEffectiveRatio(r, idx, env);
        }
    }
    return { MAX_R, maxHp, effRatio, killBonus };
}

function buildTeamRFactorArray(team, env, effTeam) {
    const arr = new Float64Array(6);
    arr[5] = 1.0;
    for (let idx = 1; idx <= 4; idx++) {
        arr[idx] = getCombatMultiplier(env, team.teamAttr, team.c1, idx, effTeam);
    }
    return arr;
}

function simulateTeamStepDelta(startR, startIdx, startHp, team, env, p, bossTables) {
    const effTeam = team._effTeam || {
        ...team,
        gridData: team.effGridData || team.gridData || [],
        firstGridData: team.effFirstGridData || team.firstGridData || null
    };
    const hasOpenerPhase = Boolean(
        team._hasOpener
        || (team.firstDuration && team.firstDuration > 0)
        || (Array.isArray(effTeam.firstGridData) && effTeam.firstGridData.length > 0)
    );
    if (hasOpenerPhase && !(effTeam.firstDuration > 0)) {
        effTeam.firstDuration = parseFloat(team.firstDuration || team._openerDur) || inferGridDuration(effTeam.firstGridData, team._loopDur || team.duration || 28);
    }
    let tmp_r = startR, tmp_idx = startIdx, tmp_hp = startHp;
    let t_left = p.bTime;
    let scoreGained = 0;
    let timeSpent = 0;

    if (t_left >= p.eTime) { t_left -= p.eTime; timeSpent += p.eTime; }
    else { timeSpent += t_left; t_left = 0; }

    let currentPhase = hasOpenerPhase ? 'opener' : 'loop';
    let residualSourcePhase = 'loop';
    let residualOrigStartIdx = 0;
    let chainDepth = 0;
    let activeLut = currentPhase === 'opener' ? team.openerLut : team.loopLut;
    let activeGrid = currentPhase === 'opener' ? (effTeam.firstGridData || effTeam.gridData || []) : effTeam.gridData;
    let tableTimeAcc = 0;
    let loopGuard = 0;
    const baseDpsRef = parseFloat(team.rawDps || team.dps) || 0;
    const effLoopDps = parseFloat(team.calculatedMinDps || baseDpsRef) || 0;
    const dpsScale = team._dpsScale !== undefined
        ? team._dpsScale
        : computeResidualDpsScale(effTeam.gridData, team._loopDur || team.duration, effLoopDps, effLoopDps, team._skipCritScale);
    const openerDpsScale = team._openerDpsScale !== undefined ? team._openerDpsScale : dpsScale;
    const strategicProf = team._strategicProfiles || getTeamStrategicMechanics(effTeam, env);
    const chargeProfiles = strategicProf.chargeProfiles || [];
    const rFactorByBoss = team._rFactorByBoss;
    const chargesLeft = chargeProfiles.map(pr => (pr.initialCharges ?? pr.maxCharges));
    const evalMasks = chargeProfiles.length > 0 ? new Int32Array(chargeProfiles.length) : null;
    let evalOverflow = null;
    let teamWaveCount = 1;
    let completedCycles = 0;
    const creditCycleCharges = (cycles = 1) => {
        if (!(cycles > 0)) return;
        completedCycles += cycles;
        for (let pi = 0; pi < chargeProfiles.length; pi++) {
            const gain = chargeProfiles[pi].gainPerCycle || 0;
            if (gain > 0) {
                chargesLeft[pi] = Math.min(chargeProfiles[pi].maxCharges, chargesLeft[pi] + cycles * gain);
            }
        }
    };

    const MAX_R = bossTables ? bossTables.MAX_R : 0;
    const btMaxHp = bossTables?.maxHp;
    const btRatio = bossTables?.effRatio;
    const btKill = bossTables?.killBonus;

    while (t_left > 0 && loopGuard < 50) {
        loopGuard++;
        const lvlPenalty = (tmp_r === 1) ? 1.0 : (tmp_r === 2 ? p.pen110 : p.pen120);
        const r_factor = tmp_idx === 5
            ? 1.0
            : (rFactorByBoss ? rFactorByBoss[tmp_idx] : getCombatMultiplier(env, team.teamAttr, team.c1, tmp_idx, effTeam));
        const effRatio = (btRatio && tmp_r <= MAX_R) ? btRatio[tmp_r * 6 + tmp_idx] : getBossEffectiveRatio(tmp_r, tmp_idx, env);
        const killBonus = btKill ? btKill[tmp_idx] : getBossKillBonus(tmp_idx, env);

        const isInOpenerChain = currentPhase === 'opener'
            || (currentPhase === 'switch_residual' && residualSourcePhase === 'opener');
        const isChargeEvalUnlocked = hasOpenerPhase
            ? !isInOpenerChain
            : (teamWaveCount >= 2 || completedCycles >= 1);

        let killedByCharge = false;
        if (isChargeEvalUnlocked) {
            for (let pi = 0; pi < chargeProfiles.length; pi++) {
                if (chargesLeft[pi] <= 0 || tmp_hp <= 1e-6) continue;
                let alreadyEval = false;
                if (tmp_r <= 6) {
                    const bit = 1 << ((tmp_r - 1) * 5 + (tmp_idx - 1));
                    alreadyEval = (evalMasks[pi] & bit) !== 0;
                    if (!alreadyEval) evalMasks[pi] |= bit;
                } else {
                    const ovKey = `${pi}_${tmp_r}_${tmp_idx}`;
                    if (!evalOverflow) evalOverflow = new Set();
                    alreadyEval = evalOverflow.has(ovKey);
                    if (!alreadyEval) evalOverflow.add(ovKey);
                }
                if (alreadyEval) continue;

                const prof = chargeProfiles[pi];
                const maxHp = (btMaxHp && tmp_r <= MAX_R) ? btMaxHp[tmp_r * 6 + tmp_idx] : getBossMaxHP(tmp_r, tmp_idx);
                const revScale = (team._reverseScale > 0) ? team._reverseScale : 1.0;
                const unitDmg = prof.burstWan * revScale * r_factor * lvlPenalty;
                const dec = evaluateStrategicChargeDecision(prof, {
                    charges: chargesLeft[pi],
                    r: tmp_r,
                    idx: tmp_idx,
                    hp: tmp_hp,
                    maxHp,
                    rFactor: r_factor,
                    lvlPenalty,
                    tLeft: t_left,
                    estDps: effLoopDps,
                    unitDmg,
                    transTime: p.tTime,
                    enforceFullChargeSpend: true,
                    estimateWaveKill: (remHp) => estimateWaveKillOutcome(remHp, {
                        currentPhase,
                        activeLut,
                        loopLut: team.loopLut,
                        tableTimeAcc,
                        rFactor: r_factor,
                        lvlPenalty,
                        tLeft: t_left
                    })
                });
                if (dec.spend) {
                    const spendCount = Math.min(chargesLeft[pi], Math.max(1, Number(dec.spendCount) || 1));
                    chargesLeft[pi] -= spendCount;
                    const burstDealt = Math.min(tmp_hp, spendCount * unitDmg);
                    tmp_hp -= burstDealt;
                    scoreGained += burstDealt * effRatio;
                    if (tmp_hp <= 1e-6) {
                        scoreGained += killBonus;
                        tmp_hp = 0;
                        const actualTrans = Math.min(t_left, p.tTime);
                        t_left -= actualTrans;
                        timeSpent += actualTrans;
                        tmp_idx++; if (tmp_idx > 5) { tmp_r++; tmp_idx = 1; }
                        teamWaveCount++;
                        tmp_hp = (btMaxHp && tmp_r <= MAX_R) ? btMaxHp[tmp_r * 6 + tmp_idx] : getBossMaxHP(tmp_r, tmp_idx);
                        killedByCharge = true;
                        break;
                    }
                }
            }
        }
        if (killedByCharge) continue;

        if (currentPhase === 'opener' || currentPhase === 'switch_residual') {
            const remPhaseTime = Math.max(0, activeLut.duration - tableTimeAcc);
            if (remPhaseTime <= 1e-6) {
                currentPhase = 'loop';
                residualSourcePhase = 'loop';
                residualOrigStartIdx = 0;
                chainDepth = 0;
                activeLut = team.loopLut;
                activeGrid = effTeam.gridData || [];
                tableTimeAcc = 0;
                creditCycleCharges(1);
                continue;
            }
            const remPhaseDmg = getDmgDealtInTimeWindow(activeLut, r_factor, lvlPenalty, tableTimeAcc, remPhaseTime);
            if (tmp_hp > remPhaseDmg) {
                if (t_left >= remPhaseTime) {
                    const dmgDealt = Math.min(tmp_hp * 0.999, remPhaseDmg);
                    tmp_hp -= dmgDealt;
                    scoreGained += (dmgDealt * effRatio);
                    t_left -= remPhaseTime;
                    timeSpent += remPhaseTime;

                    currentPhase = 'loop';
                    residualSourcePhase = 'loop';
                    residualOrigStartIdx = 0;
                    chainDepth = 0;
                    activeLut = team.loopLut;
                    activeGrid = effTeam.gridData || [];
                    tableTimeAcc = 0;
                    creditCycleCharges(1);
                    continue;
                } else {
                    const dmgDealt = Math.min(tmp_hp * 0.999, getDmgDealtInTimeWindow(activeLut, r_factor, lvlPenalty, tableTimeAcc, t_left));
                    scoreGained += (dmgDealt * effRatio);
                    tmp_hp -= dmgDealt;
                    timeSpent += t_left;
                    t_left = 0;
                    break;
                }
            }
        }

        const ttk = getTtkFromLookupTable(tmp_hp, activeLut, r_factor, lvlPenalty, tableTimeAcc);

        if (ttk <= t_left) {
            const preKillTimeAcc = tableTimeAcc;
            const hpBeforeKill = tmp_hp;
            scoreGained += (tmp_hp * effRatio) + killBonus;
            tableTimeAcc += ttk;
            t_left -= ttk;
            timeSpent += ttk;
            tmp_hp = 0;

            const actualTrans = Math.min(t_left, p.tTime);
            t_left -= actualTrans;
            timeSpent += actualTrans;
            tmp_idx++; if (tmp_idx > 5) { tmp_r++; tmp_idx = 1; }
            teamWaveCount++;
            tmp_hp = (btMaxHp && tmp_r <= MAX_R) ? btMaxHp[tmp_r * 6 + tmp_idx] : getBossMaxHP(tmp_r, tmp_idx);

            const killer = getKillTriggerAction(
                activeGrid,
                activeLut.duration,
                tableTimeAcc,
                activeLut,
                hpBeforeKill,
                r_factor,
                lvlPenalty,
                preKillTimeAcc
            );

            if (currentPhase === 'opener') {
                const residual = (tableTimeAcc < activeLut.duration - 1e-6)
                    ? getCachedResidualTable(effTeam, killer.index, openerDpsScale, env, 1, 'opener')
                    : null;
                if (residual && residual.duration > 0) {
                    currentPhase = 'switch_residual';
                    residualSourcePhase = 'opener';
                    residualOrigStartIdx = residual.startIndex;
                    chainDepth = 1;
                    activeLut = residual.table;
                    activeGrid = residual.nodes;
                    tableTimeAcc = 0;
                } else if (tableTimeAcc >= activeLut.duration - 1e-6) {
                    currentPhase = 'loop';
                    residualSourcePhase = 'loop';
                    residualOrigStartIdx = 0;
                    chainDepth = 0;
                    activeLut = team.loopLut;
                    activeGrid = effTeam.gridData || [];
                    tableTimeAcc = 0;
                    creditCycleCharges(1);
                }
            } else if (currentPhase === 'loop') {
                const loopDurSafe = Math.max(1, activeLut.duration);
                const prevLoopCycles = Math.floor(preKillTimeAcc / loopDurSafe);
                const nextLoopCycles = Math.floor(tableTimeAcc / loopDurSafe);
                if (nextLoopCycles > prevLoopCycles) creditCycleCharges(nextLoopCycles - prevLoopCycles);
                chainDepth = 1;
                const residual = getCachedResidualTable(effTeam, killer.index, dpsScale, env, chainDepth, 'loop');
                if (residual && residual.duration > 0) {
                    currentPhase = 'switch_residual';
                    residualSourcePhase = 'loop';
                    residualOrigStartIdx = residual.startIndex;
                    activeLut = residual.table;
                    activeGrid = residual.nodes;
                    tableTimeAcc = 0;
                } else {
                    if (nextLoopCycles === prevLoopCycles && (tableTimeAcc % loopDurSafe) >= loopDurSafe * 0.5) {
                        creditCycleCharges(1);
                    }
                    currentPhase = 'loop';
                    chainDepth = 0;
                    residualOrigStartIdx = 0;
                    activeLut = team.loopLut;
                    activeGrid = effTeam.gridData || [];
                    tableTimeAcc = 0;
                }
            } else if (currentPhase === 'switch_residual') {
                const globalKillIdx = residualOrigStartIdx + killer.index;
                chainDepth += 1;
                const activeResScale = residualSourcePhase === 'opener' ? openerDpsScale : dpsScale;
                const residual = getCachedResidualTable(effTeam, globalKillIdx, activeResScale, env, chainDepth, residualSourcePhase);
                if (residual && residual.duration > 0) {
                    currentPhase = 'switch_residual';
                    residualOrigStartIdx = residual.startIndex;
                    activeLut = residual.table;
                    activeGrid = residual.nodes;
                    tableTimeAcc = 0;
                } else {
                    currentPhase = 'loop';
                    residualSourcePhase = 'loop';
                    residualOrigStartIdx = 0;
                    chainDepth = 0;
                    activeLut = team.loopLut;
                    activeGrid = effTeam.gridData || [];
                    tableTimeAcc = 0;
                    creditCycleCharges(1);
                }
            }
        } else {
            const remTableTime = activeLut.duration - (tableTimeAcc % activeLut.duration);
            if ((currentPhase === 'switch_residual' || currentPhase === 'opener') && t_left >= remTableTime) {
                const dmgDealt = Math.min(tmp_hp * 0.999, getDmgDealtInTimeWindow(activeLut, r_factor, lvlPenalty, tableTimeAcc, remTableTime));
                tmp_hp -= dmgDealt;
                scoreGained += (dmgDealt * effRatio);
                t_left -= remTableTime;
                timeSpent += remTableTime;

                currentPhase = 'loop';
                residualSourcePhase = 'loop';
                residualOrigStartIdx = 0;
                chainDepth = 0;
                activeLut = team.loopLut;
                activeGrid = effTeam.gridData || [];
                tableTimeAcc = 0;
                creditCycleCharges(1);
            } else {
                const dmgDealt = Math.min(tmp_hp * 0.999, getDmgDealtInTimeWindow(activeLut, r_factor, lvlPenalty, tableTimeAcc, t_left));
                scoreGained += (dmgDealt * effRatio);
                tmp_hp -= dmgDealt;
                timeSpent += t_left;
                t_left = 0;
            }
        }
    }

    return { scoreGained, r: tmp_r, idx: tmp_idx, hp: tmp_hp, timeSpent };
}

function evaluateAddingTeamToState(state, team, env) {
    const p = getEnvParams(env);
    const delta = simulateTeamStepDelta(state.r, state.idx, state.hp, team, env, p, null);
    const newCharUses = new Uint8Array(state.charUses);
    if (team.c1_id !== -1) newCharUses[team.c1_id]++;
    if (team.c2_id !== -1) newCharUses[team.c2_id]++;
    if (team.c3_id !== -1) newCharUses[team.c3_id]++;

    const sigId = team.rotId || team.id || `${team.c1}_${team.c2}_${team.c3}`;
    return {
        score: state.score + delta.scoreGained,
        r: delta.r,
        idx: delta.idx,
        hp: delta.hp,
        timeUsed: state.timeUsed + delta.timeSpent,
        seq: [...state.seq, team],
        charUses: newCharUses,
        sig: state.sig ? `${state.sig}|${sigId}` : sigId
    };
}

export function simulateAndGenerateReport(seqInput, env, mode = 'min', initialState = null) {
    let p = getEnvParams(env);
    let testScore = 0;
    let tmp_r = initialState?.r ?? 1;
    let tmp_idx = initialState?.idx ?? 1;
    let tmp_hp = initialState?.hp ?? getBossMaxHP(tmp_r, tmp_idx);
    let globalTrace = [], currentGlobalTime = 0;
    
    let seq = seqInput.map(team => ({
        ...team,
        _residualCache: team._residualCache instanceof Map ? team._residualCache : new Map()
    }));
    globalTrace.push({ 
        globalTime: 0, currentScore: 0, teamC1: seq[0] ? seq[0].c1 : '等待', 
        currentBoss: `R${tmp_r}-${tmp_idx}`, bossHpPct: (tmp_hp / getBossMaxHP(tmp_r, tmp_idx)) * 100, teamStartTime: 0, rotDuration: 25, 
        rotId: seq[0] ? seq[0].rotId : '', cycle: 1, 
        phase: 'opener', phaseName: '啟動軸', isSpecialWait: false 
    });
    
    seq.forEach(team => { 
        team.report = ""; team.trace = []; team.teamScore = 0; 
        team.transitionEvents = [];
        team.rotationStateSummary = null;
        team.strategyEvents = [];
        team.strategicSummary = null;
    });

    const TICK_RATE = 0.5;

    for (let j = 0; j < seq.length; j++) {
        let team = seq[j];
        let t_left = p.bTime;
        let teamStartTime = currentGlobalTime;
        let reports = [];

        const effectiveBuffKey = team.forcedMatrixBuffId
            || (env?.matrixBuffId === 'none'
                ? 'none'
                : ((env?.matrixBuffId && env.matrixBuffId !== 'auto')
                    ? env.matrixBuffId
                    : (team.matrixBuffId && team.matrixBuffId !== 'none' ? team.matrixBuffId : 'auto')));
        const canReusePreResolved = Boolean(
            team._preResolved
            && (!team.forcedMatrixBuffId || team._preResolvedForcedBuffId === team.forcedMatrixBuffId)
            && (!team._preResolvedBuffId
                || team._preResolvedBuffId === effectiveBuffKey
                || (team._preResolvedWasAuto && effectiveBuffKey === team._preResolved.appliedMatrixBuff?.buffId))
        );
        const resolved = canReusePreResolved
            ? team._preResolved
            : resolveTeamEffectiveInputs(team, env);
        team.appliedMatrixBuff = resolved.appliedMatrixBuff;
        team.appliedDualModes = resolved.appliedDualModes;
        const loopDur = parseFloat(resolved.duration || team.duration) || 25;
        const hasOpenerPhase = Boolean(
            resolved.hasOpener
            || (team.firstDuration && team.firstDuration > 0)
            || (Array.isArray(resolved.firstGridData) && resolved.firstGridData.length > 0)
            || (Array.isArray(team.firstGridData) && team.firstGridData.length > 0)
        );
        const openerDur = hasOpenerPhase
            ? (parseFloat(resolved.firstDuration || team.firstDuration) || inferGridDuration(resolved.firstGridData || team.firstGridData, loopDur))
            : loopDur;
        const effTeam = {
            ...team,
            gridData: resolved.gridData,
            firstGridData: resolved.firstGridData,
            duration: loopDur,
            firstDuration: hasOpenerPhase ? openerDur : 0,
            baseCritRates: resolved.baseCritRates,
            appliedMatrixBuff: resolved.appliedMatrixBuff,
            appliedDualModes: resolved.appliedDualModes,
            _residualCache: team._residualCache
        };
        const teamMatCtx = buildTeamMatrixContext(effTeam, env, resolved.appliedDualModes || null);
        const strategic = getTeamStrategicMechanics(effTeam, env, teamMatCtx);
        effTeam._strategicProfiles = strategic;

        const analysisGrid = (Array.isArray(effTeam.gridData) && effTeam.gridData.length > 0)
            ? effTeam.gridData
            : (env?.usePresetKeybindGrids !== false ? (getCompiledPresetGridsForTeam(effTeam, env)?.gridData || []) : []);
        const loopStackRes = analyzeRotationStackSnapshots(
            analysisGrid,
            effTeam,
            env,
            { isOpener: false, appliedMatrixBuff: effTeam.appliedMatrixBuff }
        );
        const openerAnalysisGrid = (Array.isArray(effTeam.firstGridData) && effTeam.firstGridData.length > 0)
            ? effTeam.firstGridData
            : null;
        const openerStackRes = openerAnalysisGrid
            ? analyzeRotationStackSnapshots(
                openerAnalysisGrid,
                effTeam,
                env,
                { isOpener: true, appliedMatrixBuff: effTeam.appliedMatrixBuff }
            )
            : null;
        const bossPhaseStackCache = new Map();
        const getBossPhaseSnapshot = (phaseKind, bIdx) => {
            const cKey = `${phaseKind}::${bIdx}`;
            if (bossPhaseStackCache.has(cKey)) return bossPhaseStackCache.get(cKey);
            let res = null;
            if (phaseKind === 'opener' && openerAnalysisGrid) {
                res = analyzeRotationStackSnapshots(openerAnalysisGrid, effTeam, env, {
                    isOpener: true,
                    bossIdx: bIdx,
                    appliedMatrixBuff: effTeam.appliedMatrixBuff
                });
            } else {
                res = analyzeRotationStackSnapshots(analysisGrid, effTeam, env, {
                    isOpener: false,
                    bossIdx: bIdx,
                    appliedMatrixBuff: effTeam.appliedMatrixBuff
                });
            }
            bossPhaseStackCache.set(cKey, res);
            return res;
        };
        const engagedBossIndices = [];
        const engagedWaveKeys = [];
        const trackBossWave = (roundNum, bIdx) => {
            if (bIdx >= 1 && bIdx <= 5 && !engagedBossIndices.includes(bIdx)) {
                engagedBossIndices.push(bIdx);
            }
            if (roundNum >= 1 && bIdx >= 1 && bIdx <= 5) {
                const wKey = `R${roundNum}-${bIdx}`;
                if (!engagedWaveKeys.includes(wKey)) engagedWaveKeys.push(wKey);
            }
        };
        team.majorOutputStacks = loopStackRes.hasStackMechanics ? loopStackRes.majorNodes : [];
        team.engagedBossIndices = engagedBossIndices;
        team.engagedWaveKeys = engagedWaveKeys;
        team.stackReportText = formatRotationStackReportText(team.majorOutputStacks, {
            teamLabel: [team.c1, team.c2, team.c3].filter(Boolean).join(' + '),
            rotName: team.rot || '常規排軸',
            matrixName: effTeam.appliedMatrixBuff?.name || ''
        });

        let openerBaseDps = resolved.openerBaseDps;
        let loopBaseDps = resolved.loopBaseDps;
        const effOpenerTeam = (effTeam.firstGridData && effTeam.firstGridData.length > 0)
            ? { ...effTeam, gridData: effTeam.firstGridData }
            : effTeam;
        let openerDps = applyMonteCarloDps(effOpenerTeam, env, mode, openerBaseDps);
        let loopDps = applyMonteCarloDps(effTeam, env, mode, loopBaseDps);

        const loopDpsScale = computeResidualDpsScale(effTeam.gridData, loopDur, loopDps, loopBaseDps, team._skipCritScale);
        const openerDpsScale = computeResidualDpsScale(effTeam.firstGridData || effTeam.gridData, openerDur, openerDps, openerBaseDps, team._skipCritScale);
        let openerLut = buildTableFromNodes(effTeam.firstGridData || effTeam.gridData, openerDur, openerDps * openerDur);
        let loopLut = buildTableFromNodes(effTeam.gridData, loopDur, loopDps * loopDur);
        const visualLoopLut = ((!effTeam.gridData || effTeam.gridData.length === 0) && Array.isArray(analysisGrid) && analysisGrid.length > 0)
            ? buildTableFromNodes(analysisGrid, loopDur, loopDps * loopDur)
            : null;

        let currentPhase = hasOpenerPhase ? 'opener' : 'loop';
        let residualSourcePhase = 'loop';
        let residualOrigStartIdx = 0;
        let chainDepth = 0;
        let activeLut = currentPhase === 'opener' ? openerLut : loopLut;
        let activeGrid = currentPhase === 'opener' ? (effTeam.firstGridData || effTeam.gridData || []) : (effTeam.gridData || []);
        let tableTimeAcc = 0;
        let phaseFlow = [currentPhase === 'opener' ? '啟動軸' : '循環軸'];
        
        if (t_left <= 0) { team.duration = 0; team.score = 0; continue; }

        let startHpPct = (tmp_hp / getBossMaxHP(tmp_r, tmp_idx)) * 100;
        for (const om of (strategic.openerMechanics || [])) {
            team.strategyEvents.push({
                wave: `R${tmp_r}-${tmp_idx}`,
                time: 0,
                char: om.char,
                skillName: om.skillName,
                sourceLabel: om.sourceLabel,
                category: 'opener_ramp',
                action: 'opener',
                reason: om.ruleSummary
            });
        }
        
        if (t_left >= p.eTime) {
            for (let stepT = TICK_RATE; stepT <= p.eTime; stepT += TICK_RATE) {
                globalTrace.push({ 
                    globalTime: currentGlobalTime + stepT, currentScore: testScore, teamC1: team.c1, 
                    currentBoss: `R${tmp_r}-${tmp_idx}`, bossHpPct: startHpPct, teamStartTime, 
                    rotDuration: activeLut.duration, rotId: team.rotId, cycle: 1, 
                    phase: currentPhase, phaseName: currentPhase === 'opener' ? '啟動軸' : (currentPhase === 'switch_residual' ? '轉火折損' : '循環軸'),
                    isSpecialWait: false 
                });
            }
            t_left -= p.eTime; currentGlobalTime += p.eTime;
        }

        let loopGuard = 0;
        let pColor = mode === 'max' ? '#fbbf24' : '#10b981';
        const chargeProfiles = strategic.chargeProfiles || [];
        const chargesLeft = chargeProfiles.map(pr => (pr.initialCharges ?? pr.maxCharges));
        const evaluatedWaves = chargeProfiles.map(() => new Set());
        let teamWaveCount = 1;
        let completedCycles = 0;
        const creditCycleCharges = (cycles = 1) => {
            if (!(cycles > 0)) return;
            completedCycles += cycles;
            for (let pi = 0; pi < chargeProfiles.length; pi++) {
                const gain = chargeProfiles[pi].gainPerCycle || 0;
                if (gain > 0) {
                    chargesLeft[pi] = Math.min(chargeProfiles[pi].maxCharges, chargesLeft[pi] + cycles * gain);
                }
            }
        };

        while (t_left > 0 && loopGuard < 50) {
            loopGuard++;
            trackBossWave(tmp_r, tmp_idx);
            let lvlPenalty = (tmp_r === 1) ? 1.0 : (tmp_r === 2 ? p.pen110 : p.pen120);
            let r_factor = getCombatMultiplier(env, team.teamAttr, team.c1, tmp_idx, effTeam); 
            if (tmp_idx === 5) r_factor = 1.0;
            let effRatio = getBossEffectiveRatio(tmp_r, tmp_idx, env);
            const waveKey = `R${tmp_r}-${tmp_idx}`;

            const isInOpenerChain = currentPhase === 'opener'
                || (currentPhase === 'switch_residual' && residualSourcePhase === 'opener');
            const isChargeEvalUnlocked = hasOpenerPhase
                ? !isInOpenerChain
                : (teamWaveCount >= 2 || completedCycles >= 1);

            let killedByCharge = false;
            if (isChargeEvalUnlocked) {
                for (let pi = 0; pi < chargeProfiles.length; pi++) {
                    if (chargesLeft[pi] <= 0 || evaluatedWaves[pi].has(waveKey) || tmp_hp <= 1e-6) continue;
                    evaluatedWaves[pi].add(waveKey);
                    const prof = chargeProfiles[pi];
                    const maxHp = getBossMaxHP(tmp_r, tmp_idx);
                    const revScale = (team._reverseScale > 0) ? team._reverseScale : 1.0;
                    const unitDmg = prof.burstWan * revScale * r_factor * lvlPenalty;
                    const dec = evaluateStrategicChargeDecision(prof, {
                        charges: chargesLeft[pi],
                        r: tmp_r,
                        idx: tmp_idx,
                        hp: tmp_hp,
                        maxHp,
                        rFactor: r_factor,
                        lvlPenalty,
                        tLeft: t_left,
                        estDps: loopDps,
                        unitDmg,
                        transTime: Number(env?.transTime ?? 1.5),
                        enforceFullChargeSpend: true,
                        estimateWaveKill: (remHp) => estimateWaveKillOutcome(remHp, {
                            currentPhase,
                            activeLut,
                            loopLut,
                            tableTimeAcc,
                            rFactor: r_factor,
                            lvlPenalty,
                            tLeft: t_left
                        })
                    });
                    const unitLabel = prof.id === 'feixue_guiren' ? '點' : '次';
                    if (dec.spend) {
                        const spendCount = Math.min(chargesLeft[pi], Math.max(1, Number(dec.spendCount) || 1));
                        chargesLeft[pi] -= spendCount;
                        const rawBurst = spendCount * unitDmg;
                        const burstDealt = Math.min(tmp_hp, rawBurst);
                        const directOverkill = Number(Math.max(0, rawBurst - tmp_hp).toFixed(2));
                        const spendMetrics = dec.metrics || {};
                        tmp_hp -= burstDealt;
                        const burstScore = burstDealt * effRatio;
                        testScore += burstScore;
                        team.teamScore += burstScore;
                        if (prof.id === 'feixue_guiren') {
                            reports.push(`⚔️ [${waveKey}] 緋雪歸刃戰略消耗 ×${spendCount} 點 (-${burstDealt.toFixed(1)}萬, 剩 ${chargesLeft[pi]}/${prof.maxCharges} 點 · ${dec.reason})`);
                        } else {
                            reports.push(`⚔️ [${waveKey}] ${prof.char}戰略消耗「${prof.skillName}」×${spendCount} ${unitLabel} (-${burstDealt.toFixed(1)}萬, 剩 ${chargesLeft[pi]}/${prof.maxCharges} ${unitLabel} · ${dec.reason})`);
                        }
                        team.strategyEvents.push({
                            wave: waveKey,
                            time: parseFloat((currentGlobalTime - teamStartTime).toFixed(1)),
                            char: prof.char,
                            skillName: prof.skillName,
                            sourceLabel: prof.sourceLabel,
                            category: 'hold_spend',
                            action: 'spend',
                            spendCount,
                            burstWan: Number(burstDealt.toFixed(1)),
                            overkillWan: spendMetrics.overkillAfter !== undefined ? Number(spendMetrics.overkillAfter.toFixed(1)) : directOverkill,
                            timeSaved: spendMetrics.timeSaved !== undefined ? Number(spendMetrics.timeSaved.toFixed(1)) : 0,
                            remainingCharges: chargesLeft[pi],
                            maxCharges: prof.maxCharges,
                            reason: dec.reason
                        });
                        if (tmp_hp <= 1e-6) {
                            const kBonus = getBossKillBonus(tmp_idx, env);
                            testScore += kBonus;
                            team.teamScore += kBonus;
                            tmp_hp = 0;
                            const chargeHitWan = Number(rawBurst.toFixed(2));
                            const overkillNote = ` · 當時傷害${chargeHitWan}w · 溢出${directOverkill}w`;
                            const chargePhaseKind = currentPhase === 'opener' ? 'opener' : 'loop';
                            const chargeSnapRes = (tmp_idx >= 1 && tmp_idx <= 4)
                                ? getBossPhaseSnapshot(chargePhaseKind, tmp_idx)
                                : ((chargePhaseKind === 'opener' && openerStackRes) ? openerStackRes : loopStackRes);
                            const chargeGrid = (chargePhaseKind === 'opener' && openerAnalysisGrid) ? openerAnalysisGrid : analysisGrid;
                            let matchedIdx = chargeGrid.findIndex(n => n && getBase(n.char || '') === getBase(prof.char || '') && (n.action || '').includes((prof.skillName || '').split('·')[0]));
                            if (matchedIdx < 0) matchedIdx = chargeGrid.findIndex(n => n && getBase(n.char || '') === getBase(prof.char || ''));
                            if (matchedIdx < 0 && chargeGrid.length > 0) matchedIdx = chargeGrid.length - 1;
                            const chargeStacks = (matchedIdx >= 0 && Array.isArray(chargeSnapRes?.nodeStacksByIndex?.[matchedIdx]?.stacks))
                                ? chargeSnapRes.nodeStacksByIndex[matchedIdx].stacks.map(s => ({ ...s }))
                                : [];
                            const chargeBuffs = chargeStacks.filter(s => s.kind === 'buff' || s.kind === 'resource');
                            const chargeDebuffs = chargeStacks.filter(s => s.kind === 'debuff');
                            const chargeBuffText = chargeBuffs.length > 0 ? chargeBuffs.map(formatStackBadgeText).join('｜') : '無 (0層)';
                            const chargeBossDebuffText = chargeDebuffs.length > 0 ? chargeDebuffs.map(formatStackBadgeText).join('｜') : '無 (0層)';
                            reports.push(`<span style="color:${pColor}; font-weight:bold; margin-right:8px;">${waveKey} ([儲備斬殺] 由 ${escapeHtml(prof.char)}「${escapeHtml(prof.skillName)} ×${spendCount}」直傷斬殺${overkillNote} [BUFF: ${escapeHtml(chargeBuffText)} | BOSS DEBUFF: ${escapeHtml(chargeBossDebuffText)}])</span>`);
                            team.transitionEvents.push({
                                boss: waveKey,
                                time: parseFloat(currentGlobalTime.toFixed(1)),
                                teamTime: parseFloat((currentGlobalTime - teamStartTime).toFixed(1)),
                                phase: currentPhase,
                                phaseLabel: '儲備精算斬殺',
                                killerChar: prof.char,
                                killerAction: `${prof.skillName} ×${spendCount}`,
                                actionIndex: 0,
                                killDmgWan: chargeHitWan,
                                overkillWan: directOverkill,
                                killerStacks: chargeStacks.length > 0 ? chargeStacks : undefined,
                                buffText: chargeBuffText,
                                bossDebuffText: chargeBossDebuffText
                            });
                            let actualTrans = Math.min(t_left, p.tTime);
                            let nextCycleNum = Math.floor(tableTimeAcc / Math.max(1, activeLut.duration)) + 1;
                            for (let stepT = TICK_RATE; stepT <= actualTrans; stepT += TICK_RATE) {
                                globalTrace.push({
                                    globalTime: currentGlobalTime + stepT,
                                    currentScore: testScore,
                                    teamC1: team.c1,
                                    currentBoss: waveKey,
                                    bossHpPct: 0,
                                    teamStartTime,
                                    rotDuration: activeLut.duration,
                                    rotId: team.rotId,
                                    cycle: nextCycleNum,
                                    phase: currentPhase,
                                    phaseName: '轉場停頓',
                                    isSpecialWait: false
                                });
                            }
                            const killedWaveKey = waveKey;
                            t_left -= actualTrans;
                            currentGlobalTime += actualTrans;
                            tmp_idx++; if (tmp_idx > 5) { tmp_r++; tmp_idx = 1; }
                            teamWaveCount++;
                            if (t_left > 0) trackBossWave(tmp_r, tmp_idx);
                            tmp_hp = getBossMaxHP(tmp_r, tmp_idx);
                            if (strategic.carryoverMechanics.length > 0 && t_left > 0) {
                                const nextWaveKey = `R${tmp_r}-${tmp_idx}`;
                                const evTime = parseFloat((currentGlobalTime - teamStartTime).toFixed(1));
                                for (const cm of strategic.carryoverMechanics) {
                                    team.strategyEvents.push({
                                        wave: killedWaveKey,
                                        nextWave: nextWaveKey,
                                        time: evTime,
                                        char: cm.char,
                                        skillName: cm.skillName,
                                        sourceLabel: cm.sourceLabel,
                                        category: 'kill_carryover',
                                        action: 'carryover',
                                        reason: cm.triggerNote || cm.ruleSummary
                                    });
                                }
                            }
                            killedByCharge = true;
                            break;
                        }
                    } else {
                        if (prof.id === 'feixue_guiren') {
                            reports.push(`🛡️ [${waveKey}] 保留緋雪歸刃 (${chargesLeft[pi]}/${prof.maxCharges} 點 · ${dec.reason})`);
                        } else {
                            reports.push(`🛡️ [${waveKey}] ${prof.char}保留「${prof.skillName}」(${chargesLeft[pi]}/${prof.maxCharges} ${unitLabel} · ${dec.reason})`);
                        }
                        team.strategyEvents.push({
                            wave: waveKey,
                            time: parseFloat((currentGlobalTime - teamStartTime).toFixed(1)),
                            char: prof.char,
                            skillName: prof.skillName,
                            sourceLabel: prof.sourceLabel,
                            category: 'hold_spend',
                            action: 'hold',
                            spendCount: 0,
                            burstWan: 0,
                            remainingCharges: chargesLeft[pi],
                            maxCharges: prof.maxCharges,
                            reason: dec.reason
                        });
                    }
                }
            }
            if (killedByCharge) continue;

            if (currentPhase === 'opener' || currentPhase === 'switch_residual') {
                const remPhaseTime = Math.max(0, activeLut.duration - tableTimeAcc);
                if (remPhaseTime <= 1e-6) {
                    const nextLabel = currentPhase === 'switch_residual' ? '回歸滿Buff循環軸' : '進入循環軸';
                    currentPhase = 'loop';
                    residualSourcePhase = 'loop';
                    residualOrigStartIdx = 0;
                    chainDepth = 0;
                    activeLut = loopLut;
                    activeGrid = effTeam.gridData || [];
                    tableTimeAcc = 0;
                    phaseFlow.push(nextLabel);
                    creditCycleCharges(1);
                    continue;
                }
                const remPhaseDmg = getDmgDealtInTimeWindow(activeLut, r_factor, lvlPenalty, tableTimeAcc, remPhaseTime);
                if (tmp_hp > remPhaseDmg) {
                    const pLabel = currentPhase === 'switch_residual' ? '轉火折損' : '啟動軸';
                    const stepLimit = t_left >= remPhaseTime ? remPhaseTime : t_left;
                    const loopDurSafe = Math.max(parseFloat(loopLut?.duration) || 25, 1);
                    for (let stepT = TICK_RATE; stepT <= stepLimit; stepT += TICK_RATE) {
                        let stepDmg = Math.min(tmp_hp * 0.999, getDmgDealtInTimeWindow(activeLut, r_factor, lvlPenalty, tableTimeAcc, stepT));
                        const stepCycle = currentPhase === 'opener' ? 1 : Math.max(1, Math.floor((currentGlobalTime + stepT - teamStartTime - 0.001) / loopDurSafe) + 1);
                        globalTrace.push({
                            globalTime: currentGlobalTime + stepT,
                            currentScore: testScore + (stepDmg * effRatio),
                            teamC1: team.c1, currentBoss: `R${tmp_r}-${tmp_idx}`,
                            bossHpPct: Math.max(0.1, ((tmp_hp - stepDmg) / getBossMaxHP(tmp_r, tmp_idx)) * 100),
                            teamStartTime, rotDuration: activeLut.duration, rotId: team.rotId, cycle: stepCycle,
                            phase: currentPhase, phaseName: pLabel, isSpecialWait: false
                        });
                    }
                    const dmgDealt = Math.min(tmp_hp * 0.999, getDmgDealtInTimeWindow(activeLut, r_factor, lvlPenalty, tableTimeAcc, stepLimit));
                    tmp_hp -= dmgDealt;
                    testScore += (dmgDealt * effRatio);
                    team.teamScore += (dmgDealt * effRatio);
                    t_left -= stepLimit;
                    currentGlobalTime += stepLimit;

                    if (stepLimit >= remPhaseTime - 1e-6 && t_left > 0) {
                        const nextLabel = currentPhase === 'switch_residual' ? '回歸滿Buff循環軸' : '進入循環軸';
                        currentPhase = 'loop';
                        residualSourcePhase = 'loop';
                        residualOrigStartIdx = 0;
                        chainDepth = 0;
                        activeLut = loopLut;
                        activeGrid = effTeam.gridData || [];
                        tableTimeAcc = 0;
                        phaseFlow.push(nextLabel);
                        creditCycleCharges(1);
                        continue;
                    }
                    t_left = 0;
                    break;
                }
            }
            
            let ttk = getTtkFromLookupTable(tmp_hp, activeLut, r_factor, lvlPenalty, tableTimeAcc);

            if (ttk <= t_left) {
                const preKillTimeAcc = tableTimeAcc;
                const hpBeforeKill = tmp_hp;
                const useVisualFallback = (!activeGrid || activeGrid.length === 0)
                    && Array.isArray(analysisGrid)
                    && analysisGrid.length > 0
                    && Boolean(visualLoopLut);
                const killer = useVisualFallback
                    ? getKillTriggerAction(
                        analysisGrid,
                        loopDur,
                        tableTimeAcc + ttk,
                        visualLoopLut,
                        hpBeforeKill,
                        r_factor,
                        lvlPenalty,
                        preKillTimeAcc
                    )
                    : getKillTriggerAction(
                        activeGrid,
                        activeLut.duration,
                        tableTimeAcc + ttk,
                        activeLut,
                        hpBeforeKill,
                        r_factor,
                        lvlPenalty,
                        preKillTimeAcc
                    );
                if (!activeGrid?.length && !useVisualFallback && !(killer.killDmgWan > 0)) {
                    killer.killDmgWan = parseFloat(Math.min(hpBeforeKill, Math.max(0, loopDps * Math.max(0.5, Math.min(ttk, 2.0)) * r_factor * lvlPenalty)).toFixed(2));
                }

                for (let stepT = TICK_RATE; stepT <= ttk; stepT += TICK_RATE) {
                    let cCycle = Math.floor((tableTimeAcc + stepT - 0.001) / activeLut.duration) + 1;
                    let stepDmg = Math.min(tmp_hp, getDmgDealtInTimeWindow(activeLut, r_factor, lvlPenalty, tableTimeAcc, stepT));
                    globalTrace.push({
                        globalTime: currentGlobalTime + stepT,
                        currentScore: testScore + (stepDmg * effRatio),
                        teamC1: team.c1, currentBoss: `R${tmp_r}-${tmp_idx}`,
                        bossHpPct: Math.max(0, ((tmp_hp - stepDmg) / getBossMaxHP(tmp_r, tmp_idx)) * 100),
                        teamStartTime, rotDuration: activeLut.duration, rotId: team.rotId, cycle: cCycle,
                        phase: currentPhase, phaseName: currentPhase === 'opener' ? '啟動軸' : (currentPhase === 'switch_residual' ? '轉火折損' : '循環軸'),
                        isSpecialWait: false
                    });
                }

                tableTimeAcc += ttk;
                let gainedScore = (tmp_hp * effRatio) + getBossKillBonus(tmp_idx, env);
                testScore += gainedScore; team.teamScore += gainedScore;
                t_left -= ttk; currentGlobalTime += ttk; tmp_hp = 0;
                
                let phaseName = currentPhase === 'opener' ? '啟動軸' : (currentPhase === 'switch_residual' ? '轉火折損段' : '循環軸');
                const safeChar = escapeHtml(killer.char);
                const safeAction = escapeHtml(killer.action);
                const killDmgWan = killer.killDmgWan || 0;
                const overkillWan = killer.overkillWan || 0;
                const overkillNote = ` · 當時傷害${killDmgWan}w · 溢出${overkillWan}w`;

                const useOpenerPhase = currentPhase === 'opener'
                    || (currentPhase === 'switch_residual' && residualSourcePhase === 'opener');
                const activeStackRes = (useOpenerPhase && openerStackRes) ? openerStackRes : loopStackRes;
                let origKillerIdx = currentPhase === 'switch_residual'
                    ? (residualOrigStartIdx + killer.index)
                    : killer.index;
                if ((!activeGrid || activeGrid.length === 0) && !useVisualFallback && Array.isArray(analysisGrid) && analysisGrid.length > 0) {
                    let peakIdx = 0;
                    let peakDmg = -1;
                    for (let ai = 0; ai < analysisGrid.length; ai++) {
                        const ad = parseFloat(analysisGrid[ai]?.dmg) || 0;
                        if (ad > peakDmg) { peakDmg = ad; peakIdx = ai; }
                    }
                    origKillerIdx = peakIdx;
                }
                const baseSnap = activeStackRes?.nodeStacksByIndex?.[origKillerIdx] || null;
                let killerStacks = (baseSnap && Array.isArray(baseSnap.stacks))
                    ? baseSnap.stacks.map(s => ({ ...s }))
                    : [];
                if (tmp_idx >= 1 && tmp_idx <= 4) {
                    let bossSnapStacks = null;
                    if (currentPhase === 'switch_residual') {
                        const switchRes = analyzeRotationStackSnapshots(activeGrid || [], effTeam, env, {
                            isOpener: false,
                            bossIdx: tmp_idx,
                            appliedMatrixBuff: effTeam.appliedMatrixBuff
                        });
                        bossSnapStacks = switchRes?.nodeStacksByIndex?.[killer.index]?.stacks || null;
                    } else if (useOpenerPhase && openerAnalysisGrid) {
                        const bRes = getBossPhaseSnapshot('opener', tmp_idx);
                        bossSnapStacks = bRes?.nodeStacksByIndex?.[origKillerIdx]?.stacks || null;
                    } else {
                        const bRes = getBossPhaseSnapshot('loop', tmp_idx);
                        bossSnapStacks = bRes?.nodeStacksByIndex?.[origKillerIdx]?.stacks || null;
                    }
                    if (Array.isArray(bossSnapStacks)) {
                        for (const bs of bossSnapStacks) {
                            if (!killerStacks.some(s => s.id === bs.id)) {
                                killerStacks.push({ ...bs });
                            }
                        }
                    }
                }
                const killerBuffs = killerStacks.filter(s => s.kind === 'buff' || s.kind === 'resource');
                const killerDebuffs = killerStacks.filter(s => s.kind === 'debuff');
                const killerBuffText = killerBuffs.length > 0 ? killerBuffs.map(formatStackBadgeText).join('｜') : '無 (0層)';
                const killerBossDebuffText = killerDebuffs.length > 0 ? killerDebuffs.map(formatStackBadgeText).join('｜') : '無 (0層)';
                const stackTag = ` [BUFF: ${killerBuffText} | BOSS DEBUFF: ${killerBossDebuffText}]`;

                const actionPosLabel = (killer.char === '未知' && !useVisualFallback) ? '' : `第 ${killer.index + 1} 招`;
                reports.push(`<span style="color:${pColor}; font-weight:bold; margin-right:8px;">R${tmp_r}-${tmp_idx} (${ttk.toFixed(1)}s [${phaseName}] 由 ${safeChar}「${safeAction}」${actionPosLabel}斬殺${overkillNote}${escapeHtml(stackTag)})</span>`);
                
                team.transitionEvents.push({
                    boss: `R${tmp_r}-${tmp_idx}`,
                    time: parseFloat(currentGlobalTime.toFixed(1)),
                    teamTime: parseFloat((currentGlobalTime - teamStartTime).toFixed(1)),
                    phase: currentPhase,
                    phaseLabel: phaseName,
                    killerChar: killer.char,
                    killerAction: killer.action,
                    actionIndex: (killer.char === '未知' && !useVisualFallback) ? 0 : killer.index + 1,
                    killDmgWan,
                    overkillWan,
                    killerStacks: killerStacks.length > 0 ? killerStacks : undefined,
                    buffText: killerBuffText,
                    bossDebuffText: killerBossDebuffText
                });

                let actualTrans = Math.min(t_left, p.tTime);
                let nextCycleNum = Math.floor(tableTimeAcc / activeLut.duration) + 1;
                for (let stepT = TICK_RATE; stepT <= actualTrans; stepT += TICK_RATE) {
                    globalTrace.push({ 
                        globalTime: currentGlobalTime + stepT, currentScore: testScore, teamC1: team.c1, 
                        currentBoss: `R${tmp_r}-${tmp_idx}`, bossHpPct: 0,
                        teamStartTime, rotDuration: activeLut.duration, rotId: team.rotId, cycle: nextCycleNum, 
                        phase: currentPhase, phaseName: '轉場停頓', isSpecialWait: false
                    });
                }
                const killedWaveKey = `R${tmp_r}-${tmp_idx}`;
                t_left -= actualTrans; currentGlobalTime += actualTrans;
                tmp_idx++; if (tmp_idx > 5) { tmp_r++; tmp_idx = 1; }
                teamWaveCount++;
                if (t_left > 0) trackBossWave(tmp_r, tmp_idx);
                tmp_hp = getBossMaxHP(tmp_r, tmp_idx);
                if (strategic.carryoverMechanics.length > 0 && t_left > 0) {
                    const nextWaveKey = `R${tmp_r}-${tmp_idx}`;
                    const evTime = parseFloat((currentGlobalTime - teamStartTime).toFixed(1));
                    for (const cm of strategic.carryoverMechanics) {
                        team.strategyEvents.push({
                            wave: killedWaveKey,
                            nextWave: nextWaveKey,
                            time: evTime,
                            char: cm.char,
                            skillName: cm.skillName,
                            sourceLabel: cm.sourceLabel,
                            category: 'kill_carryover',
                            action: 'carryover',
                            reason: cm.triggerNote || cm.ruleSummary
                        });
                    }
                }

                if (currentPhase === 'opener') {
                    if (tableTimeAcc < activeLut.duration - 1e-6) {
                        const residual = getCachedResidualTable(effTeam, killer.index, openerDpsScale, env, 1, 'opener');
                        if (residual && residual.duration > 0) {
                            currentPhase = 'switch_residual';
                            residualSourcePhase = 'opener';
                            residualOrigStartIdx = residual.startIndex;
                            chainDepth = 1;
                            activeLut = residual.table;
                            activeGrid = residual.nodes;
                            tableTimeAcc = 0;
                            phaseFlow.push(`啟動轉火(#${residual.startIndex + 1}招, -${residual.lossPct}%)`);
                            team.transitionEvents[team.transitionEvents.length - 1].switchAnalysis = {
                                mode: residual.mode,
                                remainingNodes: residual.nodes.length,
                                remainingDur: residual.duration,
                                origDmgWan: Number((residual.origTotalDmgWan || 0).toFixed(2)),
                                afterSwitchDmgWan: Number((residual.totalDmg || 0).toFixed(2)),
                                lossPct: residual.lossPct,
                                chainDepth,
                                reasons: residual.reasons
                            };
                        }
                    } else {
                        currentPhase = 'loop';
                        residualSourcePhase = 'loop';
                        residualOrigStartIdx = 0;
                        chainDepth = 0;
                        activeLut = loopLut;
                        activeGrid = effTeam.gridData || [];
                        tableTimeAcc = 0;
                        phaseFlow.push('回歸循環軸');
                        creditCycleCharges(1);
                    }
                } else if (currentPhase === 'loop') {
                    const loopDurSafe = Math.max(1, activeLut.duration);
                    const prevLoopCycles = Math.floor(preKillTimeAcc / loopDurSafe);
                    const nextLoopCycles = Math.floor(tableTimeAcc / loopDurSafe);
                    if (nextLoopCycles > prevLoopCycles) creditCycleCharges(nextLoopCycles - prevLoopCycles);
                    const startCycleIdx = prevLoopCycles + 1;
                    const killCycleIdx = Math.floor(Math.max(0, tableTimeAcc - 1e-6) / loopDurSafe) + 1;
                    for (let c = startCycleIdx + 1; c <= killCycleIdx; c++) {
                        phaseFlow.push(`循環軸 #${c}`);
                    }
                    chainDepth = 1;
                    const residual = getCachedResidualTable(effTeam, killer.index, loopDpsScale, env, chainDepth, 'loop');
                    if (residual && residual.duration > 0) {
                        currentPhase = 'switch_residual';
                        residualSourcePhase = 'loop';
                        residualOrigStartIdx = residual.startIndex;
                        activeLut = residual.table;
                        activeGrid = residual.nodes;
                        tableTimeAcc = 0;
                        phaseFlow.push(`轉火接駁(#${residual.startIndex + 1}招, -${residual.lossPct}%)`);
                        team.transitionEvents[team.transitionEvents.length - 1].switchAnalysis = {
                            mode: residual.mode,
                            remainingNodes: residual.nodes.length,
                            remainingDur: residual.duration,
                            origDmgWan: Number((residual.origTotalDmgWan || 0).toFixed(2)),
                            afterSwitchDmgWan: Number((residual.totalDmg || 0).toFixed(2)),
                            lossPct: residual.lossPct,
                            chainDepth,
                            reasons: residual.reasons
                        };
                    } else {
                        if (nextLoopCycles === prevLoopCycles && (tableTimeAcc % loopDurSafe) >= loopDurSafe * 0.5) {
                            creditCycleCharges(1);
                        }
                        currentPhase = 'loop';
                        chainDepth = 0;
                        residualOrigStartIdx = 0;
                        activeLut = loopLut;
                        activeGrid = effTeam.gridData || [];
                        tableTimeAcc = 0;
                        phaseFlow.push('次輪循環軸');
                    }
                } else if (currentPhase === 'switch_residual') {
                    const globalKillIdx = residualOrigStartIdx + killer.index;
                    chainDepth += 1;
                    const activeResScale = residualSourcePhase === 'opener' ? openerDpsScale : loopDpsScale;
                    const residual = getCachedResidualTable(effTeam, globalKillIdx, activeResScale, env, chainDepth, residualSourcePhase);
                    if (residual && residual.duration > 0) {
                        currentPhase = 'switch_residual';
                        residualOrigStartIdx = residual.startIndex;
                        activeLut = residual.table;
                        activeGrid = residual.nodes;
                        tableTimeAcc = 0;
                        phaseFlow.push(`連鎖轉火(#${residual.startIndex + 1}招, -${residual.lossPct}%)`);
                        team.transitionEvents[team.transitionEvents.length - 1].switchAnalysis = {
                            mode: residual.mode,
                            remainingNodes: residual.nodes.length,
                            remainingDur: residual.duration,
                            origDmgWan: Number((residual.origTotalDmgWan || 0).toFixed(2)),
                            afterSwitchDmgWan: Number((residual.totalDmg || 0).toFixed(2)),
                            lossPct: residual.lossPct,
                            chainDepth,
                            reasons: residual.reasons
                        };
                    } else {
                        currentPhase = 'loop';
                        residualSourcePhase = 'loop';
                        residualOrigStartIdx = 0;
                        chainDepth = 0;
                        activeLut = loopLut;
                        activeGrid = effTeam.gridData || [];
                        tableTimeAcc = 0;
                        phaseFlow.push('回歸循環軸');
                        creditCycleCharges(1);
                    }
                }
            } else {
                let remTableTime = activeLut.duration - (tableTimeAcc % activeLut.duration);

                if ((currentPhase === 'switch_residual' || currentPhase === 'opener') && t_left >= remTableTime) {
                    const pLabel = currentPhase === 'switch_residual' ? '轉火折損' : '啟動軸';
                    for (let stepT = TICK_RATE; stepT <= remTableTime; stepT += TICK_RATE) {
                        let stepDmg = Math.min(tmp_hp * 0.999, getDmgDealtInTimeWindow(activeLut, r_factor, lvlPenalty, tableTimeAcc, stepT));
                        globalTrace.push({
                            globalTime: currentGlobalTime + stepT,
                            currentScore: testScore + (stepDmg * effRatio),
                            teamC1: team.c1, currentBoss: `R${tmp_r}-${tmp_idx}`,
                            bossHpPct: Math.max(0.1, ((tmp_hp - stepDmg) / getBossMaxHP(tmp_r, tmp_idx)) * 100),
                            teamStartTime, rotDuration: activeLut.duration, rotId: team.rotId, cycle: 1, 
                            phase: currentPhase, phaseName: pLabel, isSpecialWait: false
                        });
                    }
                    let dmgDealt = Math.min(tmp_hp * 0.999, getDmgDealtInTimeWindow(activeLut, r_factor, lvlPenalty, tableTimeAcc, remTableTime));
                    tmp_hp -= dmgDealt;
                    testScore += (dmgDealt * effRatio);
                    team.teamScore += (dmgDealt * effRatio);
                    t_left -= remTableTime;
                    currentGlobalTime += remTableTime;

                    const nextLabel = currentPhase === 'switch_residual' ? '回歸滿Buff循環軸' : '進入循環軸';
                    currentPhase = 'loop';
                    residualSourcePhase = 'loop';
                    residualOrigStartIdx = 0;
                    chainDepth = 0;
                    activeLut = loopLut;
                    activeGrid = effTeam.gridData || [];
                    tableTimeAcc = 0;
                    phaseFlow.push(nextLabel);
                    creditCycleCharges(1);
                } else {
                    const pLabel = currentPhase === 'opener' ? '啟動軸' : (currentPhase === 'switch_residual' ? '轉火折損' : '循環軸');
                    for (let stepT = TICK_RATE; stepT <= t_left; stepT += TICK_RATE) {
                        let cCycle = Math.floor((tableTimeAcc + stepT - 0.001) / activeLut.duration) + 1;
                        let stepDmg = Math.min(tmp_hp * 0.999, getDmgDealtInTimeWindow(activeLut, r_factor, lvlPenalty, tableTimeAcc, stepT));
                        globalTrace.push({
                            globalTime: currentGlobalTime + stepT,
                            currentScore: testScore + (stepDmg * effRatio),
                            teamC1: team.c1, currentBoss: `R${tmp_r}-${tmp_idx}`,
                            bossHpPct: Math.max(0.1, ((tmp_hp - stepDmg) / getBossMaxHP(tmp_r, tmp_idx)) * 100),
                            teamStartTime, rotDuration: activeLut.duration, rotId: team.rotId, cycle: cCycle,
                            phase: currentPhase, phaseName: pLabel, isSpecialWait: false
                        });
                    }
                    let dmgDealt = Math.min(tmp_hp * 0.999, getDmgDealtInTimeWindow(activeLut, r_factor, lvlPenalty, tableTimeAcc, t_left));
                    testScore += (dmgDealt * effRatio);
                    team.teamScore += (dmgDealt * effRatio);
                    tmp_hp -= dmgDealt;
                    if (currentPhase === 'loop' && t_left > 0.1) {
                        const loopDurSafe = Math.max(1, activeLut.duration);
                        const startCycleIdx = Math.floor(tableTimeAcc / loopDurSafe) + 1;
                        const endTime = tableTimeAcc + t_left;
                        const endCycleIdx = Math.floor(Math.max(0, endTime - 1e-6) / loopDurSafe) + 1;
                        for (let c = startCycleIdx + 1; c <= endCycleIdx; c++) {
                            const cycleStart = (c - 1) * loopDurSafe;
                            const cycleDur = Math.min(loopDurSafe, endTime - cycleStart);
                            if (cycleDur < 0.1) continue;
                            const isPartial = cycleDur < loopDurSafe - 0.15;
                            phaseFlow.push(isPartial ? `循環軸 #${c} (${cycleDur.toFixed(1)}s)` : `循環軸 #${c}`);
                        }
                    }
                    currentGlobalTime += t_left;
                    t_left = 0;
                    const remMech = tmp_idx >= 1 && tmp_idx <= 4 ? getBossMechanicMultiplier(env, effTeam, tmp_idx) : { label: '' };
                    const remBossTag = remMech?.label ? ` [${escapeHtml(remMech.label)}]` : '';
                    reports.push(`<span style="color:#9ca3af; margin-right:8px;">R${tmp_r}-${tmp_idx} 剩 ${((tmp_hp / getBossMaxHP(tmp_r, tmp_idx)) * 100).toFixed(1)}%${remBossTag}</span>`);
                }
            }
        }
        const finalTeamStackRes = analyzeRotationStackSnapshots(
            analysisGrid,
            effTeam,
            env,
            {
                isOpener: false,
                bossIndices: engagedBossIndices,
                appliedMatrixBuff: effTeam.appliedMatrixBuff
            }
        );
        team.engagedBossIndices = [...engagedBossIndices];
        team.engagedWaveKeys = [...engagedWaveKeys];
        team.majorOutputStacks = finalTeamStackRes.majorNodes;
        team.stackReportText = formatRotationStackReportText(finalTeamStackRes.majorNodes, {
            teamLabel: [team.c1, team.c2, team.c3].filter(Boolean).join(' + '),
            rotName: team.rot || '常規排軸',
            matrixName: effTeam.appliedMatrixBuff?.name || ''
        });
        team.report = reports.join('<span style="color:#4b5563; font-weight:bold;">|</span> ');
        team.duration = currentGlobalTime - teamStartTime; 
        team.score = Math.round(team.teamScore);

        team.rotationStateSummary = {
            rotName: team.rot || '常規排軸',
            hasOpener: hasOpenerPhase,
            openerDuration: hasOpenerPhase ? Number(openerDur.toFixed(1)) : 0,
            loopDuration: Number(loopDur.toFixed(1)),
            hasSwitchConfigured: !!(team.hasSwitchRot && team.switchGridData?.length > 0),
            switchNodesCount: team.switchGridData?.length || 0,
            phaseFlow: phaseFlow,
            transitionCount: team.transitionEvents.length,
            lastPhase: currentPhase === 'opener' ? '啟動軸' : (currentPhase === 'switch_residual' ? '轉火接駁段' : '循環軸')
        };

        team.strategicSummary = strategic.allRules.length > 0
            ? {
                rules: strategic.allRules.map(r => ({
                    id: r.id,
                    char: r.char,
                    skillName: r.skillName,
                    sourceLabel: r.sourceLabel,
                    category: r.category,
                    initialCharges: r.initialCharges ?? r.maxCharges ?? 0,
                    maxCharges: r.maxCharges || 0,
                    gainPerCycle: r.gainPerCycle || 0,
                    burstWan: r.burstWan ? Number(r.burstWan.toFixed(1)) : 0,
                    ruleSummary: r.ruleSummary
                })),
                events: team.strategyEvents
            }
            : null;
    }
    
    return {
        score: testScore,
        trace: globalTrace,
        teams: seq,
        endState: { r: tmp_r, idx: tmp_idx, hp: tmp_hp }
    };
}

export function simulateLineupMedianChained(seqInput, env) {
    const seq = Array.isArray(seqInput) ? seqInput : [];
    const scoreOnly = Boolean(env && env._scoreOnly);
    const stepCache = scoreOnly && env._chainedStepCache instanceof Map ? env._chainedStepCache : null;
    let currentState = { r: 1, idx: 1, hp: getBossMaxHP(1, 1) };
    let cumScoreAllNonCrit = 0;
    let cumScoreP003 = 0;
    let cumScoreP03 = 0;
    let cumScoreMin = 0;
    let cumScoreMedian = 0;
    let cumScoreMax = 0;
    let cumScoreP97 = 0;
    let cumScoreP997 = 0;
    let cumScoreAllCrit = 0;
    let cumTime = 0;
    const globalTraceMin = scoreOnly ? null : [];
    const globalTraceMax = scoreOnly ? null : [];
    const optimizedTeams = scoreOnly ? null : [];
    const detailedReports = scoreOnly ? null : [];

    for (let i = 0; i < seq.length; i++) {
        const srcTeam = seq[i];
        const effectiveBuffKey = srcTeam.forcedMatrixBuffId
            || (env?.matrixBuffId === 'none'
                ? 'none'
                : ((env?.matrixBuffId && env.matrixBuffId !== 'auto')
                    ? env.matrixBuffId
                    : (srcTeam.matrixBuffId && srcTeam.matrixBuffId !== 'none' ? srcTeam.matrixBuffId : 'auto')));
        let scoreCacheKey = null;
        if (scoreOnly) {
            scoreCacheKey = `${srcTeam.rotId || srcTeam.id || i}|${effectiveBuffKey}|${currentState.r}|${currentState.idx}|${Math.round(currentState.hp * 2)}`;
            const cached = stepCache ? stepCache.get(scoreCacheKey) : null;
            if (cached) {
                cumScoreMin += cached.lowScore;
                cumScoreMedian += cached.midScore;
                cumScoreMax += cached.highScore;
                currentState = cached.nextState;
                continue;
            }
        }
        const canReusePreResolved = Boolean(
            srcTeam._preResolved
            && (!srcTeam.forcedMatrixBuffId || srcTeam._preResolvedForcedBuffId === srcTeam.forcedMatrixBuffId)
            && (!srcTeam._preResolvedBuffId
                || srcTeam._preResolvedBuffId === effectiveBuffKey
                || (srcTeam._preResolvedWasAuto && effectiveBuffKey === srcTeam._preResolved.appliedMatrixBuff?.buffId))
        );
        const resolved = canReusePreResolved
            ? srcTeam._preResolved
            : resolveTeamEffectiveInputs(srcTeam, env);
        const resCache = srcTeam._residualCache instanceof Map ? srcTeam._residualCache : new Map();
        const singleInput = {
            ...srcTeam,
            appliedMatrixBuff: resolved.appliedMatrixBuff,
            appliedDualModes: resolved.appliedDualModes,
            _residualCache: resCache,
            _preResolved: resolved,
            _preResolvedBuffId: effectiveBuffKey,
            _preResolvedWasAuto: effectiveBuffKey === 'auto',
            _preResolvedForcedBuffId: srcTeam.forcedMatrixBuffId || null
        };

        const runMin = simulateAndGenerateReport([singleInput], env, 'min', currentState);
        const runMed = simulateAndGenerateReport([singleInput], env, 'median', currentState);
        const runMax = simulateAndGenerateReport([singleInput], env, 'max', currentState);

        const sortedRuns = [runMin, runMed, runMax].sort((a, b) => (a.score || 0) - (b.score || 0));
        const lowRun = sortedRuns[0];
        const midRun = sortedRuns[1];
        const highRun = sortedRuns[2];

        if (scoreOnly) {
            const lowScore = lowRun.score || 0;
            const midScore = midRun.score || 0;
            const highScore = highRun.score || 0;
            const nextState = midRun.endState
                ? { r: midRun.endState.r, idx: midRun.endState.idx, hp: midRun.endState.hp }
                : { ...currentState };
            if (stepCache && stepCache.size < 50000) {
                stepCache.set(scoreCacheKey, { lowScore, midScore, highScore, nextState });
            }
            cumScoreMin += lowScore;
            cumScoreMedian += midScore;
            cumScoreMax += highScore;
            currentState = nextState;
            continue;
        }

        const runAllNonCrit = simulateAndGenerateReport([singleInput], env, 'allNonCrit', currentState);
        const runP003 = simulateAndGenerateReport([singleInput], env, 'p003', currentState);
        const runP03 = simulateAndGenerateReport([singleInput], env, 'p03', currentState);
        const runP97 = simulateAndGenerateReport([singleInput], env, 'p97', currentState);
        const runP997 = simulateAndGenerateReport([singleInput], env, 'p997', currentState);
        const runAllCrit = simulateAndGenerateReport([singleInput], env, 'allCrit', currentState);

        const tLow = lowRun.teams?.[0] || {};
        const tMid = midRun.teams?.[0] || {};
        const tHigh = highRun.teams?.[0] || {};

        const lowTrace = lowRun.trace || [];
        for (let k = 0; k < lowTrace.length; k++) {
            const pt = lowTrace[k];
            if (i > 0 && pt.globalTime === 0) continue;
            globalTraceMin.push({
                ...pt,
                globalTime: parseFloat((cumTime + pt.globalTime).toFixed(2)),
                teamStartTime: cumTime,
                currentScore: cumScoreMin + (pt.currentScore || 0)
            });
        }

        const highTrace = highRun.trace || [];
        for (let k = 0; k < highTrace.length; k++) {
            const pt = highTrace[k];
            if (i > 0 && pt.globalTime === 0) continue;
            globalTraceMax.push({
                ...pt,
                globalTime: parseFloat((cumTime + pt.globalTime).toFixed(2)),
                teamStartTime: cumTime,
                currentScore: cumScoreMax + (pt.currentScore || 0)
            });
        }

        const shiftedEvents = (tMid.transitionEvents || []).map(ev => ({
            ...ev,
            time: parseFloat((cumTime + (ev.teamTime ?? ev.time ?? 0)).toFixed(1))
        }));

        const startStateCopy = { ...currentState };
        const endStateCopy = midRun.endState
            ? { r: midRun.endState.r, idx: midRun.endState.idx, hp: midRun.endState.hp }
            : { ...currentState };

        const scoreAllNonCritRounded = Math.round(runAllNonCrit.score || 0);
        const scoreP003Rounded = Math.round(runP003.score || 0);
        const scoreP03Rounded = Math.round(runP03.score || 0);
        const scoreMinRounded = Math.round(tLow.score || 0);
        const scoreMedianRounded = Math.round(tMid.score || 0);
        const scoreMaxRounded = Math.round(tHigh.score || 0);
        const scoreP97Rounded = Math.round(runP97.score || 0);
        const scoreP997Rounded = Math.round(runP997.score || 0);
        const scoreAllCritRounded = Math.round(runAllCrit.score || 0);

        const teamEntry = {
            ...srcTeam,
            c1: tMid.c1 || srcTeam.c1,
            c2: tMid.c2 || srcTeam.c2,
            c3: tMid.c3 || srcTeam.c3,
            rotId: tMid.rotId || srcTeam.rotId || srcTeam.id,
            scoreAllNonCrit: scoreAllNonCritRounded,
            scoreP003: scoreP003Rounded,
            scoreP03: scoreP03Rounded,
            scoreMin: scoreMinRounded,
            scoreMedian: scoreMedianRounded,
            scoreMax: scoreMaxRounded,
            scoreP97: scoreP97Rounded,
            scoreP997: scoreP997Rounded,
            scoreAllCrit: scoreAllCritRounded,
            score: scoreMedianRounded,
            reportMin: tLow.report || '',
            reportMedian: tMid.report || '',
            reportMax: tHigh.report || '',
            report: tMid.report || '',
            duration: tMid.duration || 0,
            appliedMatrixBuff: tMid.appliedMatrixBuff || srcTeam.appliedMatrixBuff || resolved.appliedMatrixBuff || null,
            appliedDualModes: tMid.appliedDualModes || srcTeam.appliedDualModes || resolved.appliedDualModes || null,
            transitionEvents: shiftedEvents,
            rotationStateSummary: tMid.rotationStateSummary || null,
            strategicSummary: tMid.strategicSummary || null,
            strategyEvents: tMid.strategyEvents || [],
            engagedBossIndices: tMid.engagedBossIndices || [],
            engagedWaveKeys: tMid.engagedWaveKeys || [],
            majorOutputStacks: tMid.majorOutputStacks || resolved.majorOutputStacks || [],
            stackReportText: tMid.stackReportText || '',
            startState: startStateCopy,
            endState: endStateCopy
        };

        optimizedTeams.push(teamEntry);
        detailedReports.push({
            ...midRun,
            teamIndex: i + 1,
            rotId: teamEntry.rotId,
            id: srcTeam.id || teamEntry.rotId,
            name: srcTeam.name,
            c1: teamEntry.c1,
            c2: teamEntry.c2,
            c3: teamEntry.c3,
            teamAttr: srcTeam.teamAttr,
            rawDps: srcTeam.rawDps,
            calculatedMinDps: srcTeam.calculatedMinDps,
            matrixBuffId: teamEntry.appliedMatrixBuff?.buffId || srcTeam.matrixBuffId,
            appliedMatrixBuff: teamEntry.appliedMatrixBuff,
            appliedDualModes: teamEntry.appliedDualModes,
            transitionEvents: shiftedEvents,
            rotationStateSummary: teamEntry.rotationStateSummary,
            strategicSummary: teamEntry.strategicSummary,
            strategyEvents: teamEntry.strategyEvents,
            engagedBossIndices: teamEntry.engagedBossIndices,
            engagedWaveKeys: teamEntry.engagedWaveKeys,
            majorOutputStacks: teamEntry.majorOutputStacks,
            stackReportText: teamEntry.stackReportText,
            score: scoreMedianRounded,
            scoreAllNonCrit: scoreAllNonCritRounded,
            scoreP003: scoreP003Rounded,
            scoreP03: scoreP03Rounded,
            scoreMin: scoreMinRounded,
            scoreMedian: scoreMedianRounded,
            scoreMax: scoreMaxRounded,
            scoreP97: scoreP97Rounded,
            scoreP997: scoreP997Rounded,
            scoreAllCrit: scoreAllCritRounded,
            report: teamEntry.report,
            duration: teamEntry.duration,
            startState: startStateCopy,
            endState: endStateCopy
        });

        cumScoreAllNonCrit += (runAllNonCrit.score || 0);
        cumScoreP003 += (runP003.score || 0);
        cumScoreP03 += (runP03.score || 0);
        cumScoreMin += (lowRun.score || 0);
        cumScoreMedian += (midRun.score || 0);
        cumScoreMax += (highRun.score || 0);
        cumScoreP97 += (runP97.score || 0);
        cumScoreP997 += (runP997.score || 0);
        cumScoreAllCrit += (runAllCrit.score || 0);
        cumTime += (tMid.duration || 0);
        currentState = endStateCopy;
    }

    if (scoreOnly) {
        return {
            finalScoreMin: cumScoreMin,
            finalScoreMedian: cumScoreMedian,
            finalScoreMax: cumScoreMax,
            endState: currentState
        };
    }

    const activeTailPct = resolveCritTailPct(env);
    const loLabel = activeTailPct === 0.3 ? 'P0.3' : (activeTailPct === 3 ? 'P3' : 'P5');
    const hiLabel = activeTailPct === 0.3 ? 'P99.7' : (activeTailPct === 3 ? 'P97' : 'P95');
    const reportSections = [
        `【終焉矩陣模擬最終戰報（分位 ${loLabel}/${hiLabel}）】保底總分 ${Math.round(cumScoreMin).toLocaleString()}｜中位總分 ${Math.round(cumScoreMedian).toLocaleString()}｜極限總分 ${Math.round(cumScoreMax).toLocaleString()}｜總用時 ${cumTime.toFixed(1)}s\n【暴擊邊際區間】0%全不暴 ${Math.round(cumScoreAllNonCrit).toLocaleString()}｜P0.3 ${Math.round(cumScoreP003).toLocaleString()}｜P3 ${Math.round(cumScoreP03).toLocaleString()}｜P97 ${Math.round(cumScoreP97).toLocaleString()}｜P99.7 ${Math.round(cumScoreP997).toLocaleString()}｜100%全暴 ${Math.round(cumScoreAllCrit).toLocaleString()}`
    ];
    optimizedTeams.forEach((t, idx) => {
        const tChars = [t.c1, t.c2, t.c3].filter(Boolean).join(' + ');
        const matName = t.appliedMatrixBuff?.name || '預設';
        const killsTxt = (t.transitionEvents || []).length > 0
            ? t.transitionEvents.map(ev => `${ev.boss}(${ev.killerChar}·${ev.killerAction}${ev.buffText ? `｜當前BUFF:${ev.buffText}` : ''}${ev.bossDebuffText ? `｜BOSS DEBUFF:${ev.bossDebuffText}` : ''})`).join('；')
            : '未產生擊殺轉波';
        reportSections.push(
            `\n#${idx + 1} ${tChars} [${t.rot || '常規排軸'}] | 矩陣增益：${matName} | 得分 ${t.scoreMin}/${t.scoreMedian}/${t.scoreMax}\n波次擊殺：${killsTxt}\n${t.stackReportText || '（無高佔比輸出節點）'}`
        );
    });
    const finalTextReport = reportSections.join('\n');

    return {
        optimizedTeams,
        detailedReports,
        critTailPct: activeTailPct,
        finalScoreAllNonCrit: Math.round(cumScoreAllNonCrit),
        finalScoreP003: Math.round(cumScoreP003),
        finalScoreP03: Math.round(cumScoreP03),
        finalScoreMin: Math.round(cumScoreMin),
        finalScoreMedian: Math.round(cumScoreMedian),
        finalScoreMax: Math.round(cumScoreMax),
        finalScoreP97: Math.round(cumScoreP97),
        finalScoreP997: Math.round(cumScoreP997),
        finalScoreAllCrit: Math.round(cumScoreAllCrit),
        finalTextReport,
        globalTraceMin,
        globalTraceMax,
        totalTimeUsed: cumTime,
        endState: currentState
    };
}

// =========================================================================
// [ 增量預處理快取池 (Incremental Pre-processing Cache) ]
// 僅重算有變動的角色面板、裝備共鳴鏈或排軸節點，其餘直接 O(1) 合併複用
// =========================================================================
const MAX_PREPROCESSED_ROT_CACHE = 600;
export const preprocessedRotCache = new Map();

export function clearPreprocessedRotCache() {
    preprocessedRotCache.clear();
    compiledPresetGridCache.clear();
}

function getCharStateDirtySignature(charName, team, env) {
    if (!charName) return '';
    const cr = getCharCritDetails(team, charName, env);
    const lo = getEffectiveCharLoadout(charName, env);
    const slotSig = lo.hasCustomLoadout && lo.slot
        ? `${buildSlotCombatSignature(lo.slot)}_${lo.stats?.totalAtk || 0}_${lo.stats?.critRate || 0}_${lo.stats?.critDmg || 0}`
        : 'default';
    return `${charName}:${cr.userCR}_${cr.baseCR}_${cr.buffCR}_${cr.finalCR}_${slotSig}`;
}

function getGridQuickChecksum(grid) {
    if (!Array.isArray(grid) || grid.length === 0) return '0';
    const len = grid.length;
    const first = grid[0];
    const mid = grid[len >> 1];
    const last = grid[len - 1];
    let sum = 0;
    for (let i = 0; i < len; i++) {
        sum += (parseFloat(grid[i].dmg) || 0) + (parseFloat(grid[i].time) || 0) * 13 + (grid[i].fixedCrit ? (grid[i].fixedCritRate ?? 80) : 0);
    }
    return `${len}_${Math.round(sum)}_${first.time}:${first.dmg}_${mid.time}:${mid.dmg}_${last.time}:${last.dmg}`;
}

function getRotationDirtySignature(r, autoEnv, customStatsMap = null) {
    const rotId = String(r.rotId || r.id || '');
    const c1Sig = getCharStateDirtySignature(r.c1, r, autoEnv);
    const c2Sig = getCharStateDirtySignature(r.c2, r, autoEnv);
    const c3Sig = getCharStateDirtySignature(r.c3, r, autoEnv);
    const gSig = getGridQuickChecksum(r.gridData);
    const fgSig = getGridQuickChecksum(r.firstGridData);
    const sgSig = r.hasSwitchRot ? getGridQuickChecksum(r.switchGridData) : '0';
    const matCtxSig = autoEnv.matrixContext ? JSON.stringify(autoEnv.matrixContext) : '';
    const dualSig = (autoEnv.charDualModes || autoEnv.dualModes) ? JSON.stringify(autoEnv.charDualModes || autoEnv.dualModes) : '';
    const customSig = (customStatsMap && Object.keys(customStatsMap).length > 0)
        ? [r.c1, r.c2, r.c3].map(c => (c && customStatsMap[c] !== undefined ? `${c}:${JSON.stringify(customStatsMap[c])}` : '')).join(',')
        : '';
    const customHpSig = autoEnv.customHpMap ? JSON.stringify(autoEnv.customHpMap) : '';
    const hpPenSig = `${autoEnv.r1_hp ?? ''}_${autoEnv.r2_hp ?? ''}_${autoEnv.r3_hp ?? ''}_${autoEnv.hpGrowth ?? ''}_${autoEnv.pen110 ?? 1}_${autoEnv.pen120 ?? 1}_${autoEnv.scoreRatio ?? ''}_${customHpSig}`;
    const envSig = `${resolveMatrixVersion(autoEnv)}_${autoEnv.matrixBuffId || 'auto'}_tail${resolveCritTailPct(autoEnv)}_${autoEnv.enableComputeSupport !== false ? 1 : 0}_${autoEnv.enemyLv || 100}_${autoEnv.bossRes ?? ''}_${autoEnv.applyLoadoutScaling !== false ? 1 : 0}_${autoEnv.usePresetKeybindGrids !== false ? 1 : 0}_${autoEnv.disableBaselineAnchor ? 1 : 0}_${autoEnv.enableBossMechanics !== false ? 1 : 0}_${autoEnv.transTime ?? 1.5}_${autoEnv.battleTime ?? 120}_${autoEnv.entryTime ?? 1.0}_${autoEnv.bossTuneStacks ?? ''}_${autoEnv.bossEchoStacks ?? ''}_${hpPenSig}_${matCtxSig}_${dualSig}_${customSig}`;
    const baseLoSig = r?.baselineLoadouts ? JSON.stringify(r.baselineLoadouts) : '';
    return `${rotId}|${r.dps}|${r.duration}|${r.firstDuration || 0}|${r.firstDps || 0}|${r.firstTotalDmg || 0}|${r.presetKeybindId || ''}|${r.forcedMatrixBuffId || ''}|${r.matrixBuffId || ''}|${r._reverseScale || 1}|${baseLoSig}|${c1Sig}|${c2Sig}|${c3Sig}|${gSig}|${fgSig}|${sgSig}|${envSig}`;
}

/**
 * 提取排軸的「爆發時點與節點分佈特徵指紋」：
 * 確保同陣容 (c1, c2, c3) 中具有不同爆發分佈、不同軸長、不同轉火表或不同啟動軸的排軸皆能保留進入實戰血線測試，
 * 僅合併「無節點且軸長完全相同、斜率完全受支配」的純線性重複項目。
 */
function getRotationCurveCharacteristicKey(cand) {
    const loopDurKey = Math.round((cand._loopDur || 25) * 10);
    const openDurKey = Math.round((cand._openerDur || 28) * 10);
    const hasOpenerFlag = (cand.firstDuration && cand.firstDuration > 0) ? 1 : 0;
    const switchFlag = (cand.hasSwitchRot && cand.switchGridData?.length > 0) ? `sw${cand.switchGridData.length}` : 'nosw';
    const buffKey = cand.matrixBuffId || 'none';

    const grid = cand.effGridData;
    if (Array.isArray(grid) && grid.length > 0) {
        // 統計前段 (0~33%)、中段 (33~66%)、尾段 (66~100%) 傷害分佈比例與最大單擊佔比，區分前載/平滑/後置核爆軸
        let q1 = 0, q2 = 0, q3 = 0, maxHit = 0, tot = 0;
        const dur = cand._loopDur || 25;
        for (let i = 0; i < grid.length; i++) {
            const d = parseFloat(grid[i].dmg) || 0;
            const t = parseFloat(grid[i].time) || 0;
            tot += d;
            if (d > maxHit) maxHit = d;
            if (t <= dur * 0.33) q1 += d;
            else if (t <= dur * 0.66) q2 += d;
            else q3 += d;
        }
        if (tot > 0) {
            const b1 = Math.round((q1 / tot) * 10);
            const b2 = Math.round((q2 / tot) * 10);
            const b3 = Math.round((q3 / tot) * 10);
            const nukeBucket = Math.round((maxHit / tot) * 20);
            return `discrete_${loopDurKey}_${openDurKey}_${hasOpenerFlag}_${switchFlag}_${buffKey}_n${grid.length}_${b1}_${b2}_${b3}_pk${nukeBucket}_${cand.rotId}`;
        }
    }
    return `linear_${loopDurKey}_${openDurKey}_${hasOpenerFlag}_${switchFlag}_${buffKey}`;
}

const CHAR_BY_CODE = Array.from({ length: 256 }, (_, i) => String.fromCharCode(i));

function createFastYielder() {
    if (typeof setImmediate === 'function') {
        return () => new Promise(r => setImmediate(r));
    }
    if (typeof MessageChannel !== 'undefined') {
        const ch = new MessageChannel();
        const waiters = [];
        ch.port1.onmessage = () => {
            const fn = waiters.shift();
            if (fn) fn();
        };
        return () => new Promise(resolve => {
            waiters.push(resolve);
            ch.port2.postMessage(null);
        });
    }
    return () => new Promise(r => setTimeout(r, 0));
}

function sortedTeamCharIds(id1, id2, id3) {
    let a = id1, b = id2, c = id3;
    if (a > b) { const t = a; a = b; b = t; }
    if (b > c) { const t = b; b = c; c = t; }
    if (a > b) { const t = a; a = b; b = t; }
    if (b === -1) return [a, -1, -1];
    if (a === -1) return [b, c, -1];
    return [a, b, c];
}

function patchUsesKeyWithTeam(prevKey, uses, team) {
    const u0 = team._u0;
    const u1 = team._u1;
    const u2 = team._u2;
    if (u0 === -1) return prevKey;
    if (u1 === -1) {
        return prevKey.slice(0, u0) + CHAR_BY_CODE[uses[u0] + 1] + prevKey.slice(u0 + 1);
    }
    if (u2 === -1) {
        return prevKey.slice(0, u0) + CHAR_BY_CODE[uses[u0] + 1]
            + prevKey.slice(u0 + 1, u1) + CHAR_BY_CODE[uses[u1] + 1]
            + prevKey.slice(u1 + 1);
    }
    return prevKey.slice(0, u0) + CHAR_BY_CODE[uses[u0] + 1]
        + prevKey.slice(u0 + 1, u1) + CHAR_BY_CODE[uses[u1] + 1]
        + prevKey.slice(u1 + 1, u2) + CHAR_BY_CODE[uses[u2] + 1]
        + prevKey.slice(u2 + 1);
}

// =========================================================================
// TW-LDGB 雙層波次對偶引導混合演算法輔助核心
// (Two-Tier Wave-Coupled Lagrangian Dual-Guided Beam + Exact DP + Augmenting LNS)
// =========================================================================

function evalLutCumFast(lut, tAcc) {
    if (!lut || lut.totalDmg <= 0) return 0;
    const dur = lut.duration || 25;
    const tot = lut.totalDmg;
    const times = lut.times;
    const dmgs = lut.cumDmgs;
    const n = times.length;
    if (n === 0 || tAcc <= 0) return 0;
    const full = Math.floor(tAcc / dur);
    const pT = tAcc - full * dur;
    if (pT <= 0) return full * tot;
    if (pT >= times[n - 1]) return full * tot + dmgs[n - 1];
    let lo = 1, hi = n - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (times[mid] < pT) lo = mid + 1;
        else hi = mid;
    }
    const t0 = times[lo - 1], t1 = times[lo];
    const d0 = dmgs[lo - 1], d1 = dmgs[lo];
    return full * tot + d0 + (d1 - d0) * ((pT - t0) / Math.max(1e-4, t1 - t0));
}

function fastTtkFromLut(lut, effMult, startT, hpNeeded) {
    if (hpNeeded <= 0) return 0;
    if (!lut || lut.totalDmg <= 0 || effMult <= 0) return 1e9;
    const dur = lut.duration || 25;
    const tot = lut.totalDmg;
    const target = evalLutCumFast(lut, startT) + hpNeeded / effMult;
    const full = Math.floor(target / tot);
    let rem = target - full * tot;
    let adjFull = full;
    if (rem <= 1e-9 && adjFull > 0) {
        adjFull -= 1;
        rem = tot;
    }
    const times = lut.times;
    const dmgs = lut.cumDmgs;
    const n = dmgs.length;
    if (n <= 1) return Math.max(0, adjFull * dur + (rem / tot) * dur - startT);
    let lo = 1, hi = n - 1;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (dmgs[mid] < rem) lo = mid + 1;
        else hi = mid;
    }
    const d0 = dmgs[lo - 1], d1 = dmgs[lo];
    const t0 = times[lo - 1], t1 = times[lo];
    const pT = t0 + (t1 - t0) * ((rem - d0) / Math.max(1e-6, d1 - d0));
    return Math.max(0, adjFull * dur + pT - startT);
}

function simulateTeamStepFastTier1(startR, startIdx, startHp, cand, envParams, bossTables) {
    if (!cand) return null;
    const maxR = bossTables.MAX_R;
    const maxHpArr = bossTables.maxHp;
    const effRatioArr = bossTables.effRatio;
    const killBonusArr = bossTables.killBonus;
    const rFactors = cand._rFactorByBoss;
    const resRet = cand._resRetention !== undefined ? cand._resRetention : 0.96;
    const chargeProfiles = cand._strategicProfiles?.chargeProfiles;
    const hasCharges = Array.isArray(chargeProfiles) && chargeProfiles.length > 0;
    let cp0 = hasCharges ? chargeProfiles[0] : null;
    let chg0 = cp0 ? (cp0.initialCharges ?? cp0.maxCharges ?? 0) : 0;
    const burstWan0 = cp0 ? (cp0.burstWan || 0) : 0;
    const maxChg0 = cp0 ? (cp0.maxCharges || 0) : 0;
    const gainChg0 = cp0 ? (cp0.gainPerCycle || 0) : 0;

    let r = startR;
    let idx = startIdx;
    let hp = startHp;
    let tLeft = envParams.bTime;
    let timeSpent = 0;
    if (tLeft >= envParams.eTime) {
        tLeft -= envParams.eTime;
        timeSpent += envParams.eTime;
    } else {
        timeSpent += tLeft;
        tLeft = 0;
    }

    const hasOpener = Boolean(cand._hasOpener && cand.openerLut && cand._openerDur > 0);
    let inOpener = hasOpener;
    let activeLut = inOpener ? cand.openerLut : cand.loopLut;
    const loopLut = cand.loopLut;
    const openerDur = hasOpener ? cand._openerDur : (loopLut?.duration || 25);
    const loopDur = loopLut?.duration || 25;
    let tAcc = 0;
    let inResidual = false;
    let scoreGained = 0;
    let guard = 0;

    while (tLeft > 1e-4 && guard++ < 48) {
        const rr = r < maxR ? r : maxR;
        const off = rr * 6 + idx;
        const bRatio = effRatioArr[off];
        const lvlPen = r === 1 ? 1.0 : (r === 2 ? envParams.pen110 : envParams.pen120);
        const tier1Scale = cand._tier1RfScale !== undefined ? cand._tier1RfScale : 1.0;
        const rf = (rFactors ? rFactors[idx] : 1.0) * lvlPen * tier1Scale * (inResidual ? resRet : 1.0);

        if (chg0 > 0 && burstWan0 > 0 && (idx === 5 || hp <= burstWan0 * rf * 1.15)) {
            const bDmg = Math.min(hp, burstWan0 * rf);
            scoreGained += bDmg * bRatio;
            hp -= bDmg;
            chg0--;
            if (hp <= 1e-4) {
                scoreGained += killBonusArr[idx];
                const tCost = Math.min(tLeft, envParams.tTime);
                tLeft -= tCost;
                timeSpent += tCost;
                idx++;
                if (idx > 5) { idx = 1; r++; }
                const nrr = r < maxR ? r : maxR;
                hp = maxHpArr[nrr * 6 + idx];
                continue;
            }
        }

        const win = inOpener ? Math.min(tLeft, Math.max(0, openerDur - tAcc)) : tLeft;
        if (win <= 1e-6) {
            if (inOpener) {
                inOpener = false;
                activeLut = loopLut;
                tAcc = 0;
                inResidual = false;
                continue;
            }
            break;
        }
        const ttk = fastTtkFromLut(activeLut, rf, tAcc, hp);
        if (ttk <= win + 1e-6) {
            scoreGained += hp * bRatio + killBonusArr[idx];
            const usedT = Math.min(tLeft, ttk);
            tLeft -= usedT;
            timeSpent += usedT;
            tAcc += usedT;
            const transCost = Math.min(tLeft, envParams.tTime);
            tLeft -= transCost;
            timeSpent += transCost;
            if (inOpener && tAcc >= openerDur - 1e-4) {
                inOpener = false;
                activeLut = loopLut;
                tAcc = 0;
                inResidual = false;
            } else {
                inResidual = true;
            }
            idx++;
            if (idx > 5) { idx = 1; r++; }
            const nrr = r < maxR ? r : maxR;
            hp = maxHpArr[nrr * 6 + idx];
        } else {
            const rawDelta = Math.max(0, evalLutCumFast(activeLut, tAcc + win) - evalLutCumFast(activeLut, tAcc));
            const dmg = Math.min(hp, rawDelta * rf);
            scoreGained += dmg * bRatio;
            hp -= dmg;
            tLeft -= win;
            timeSpent += win;
            tAcc += win;
            if (inOpener && tAcc >= openerDur - 1e-4) {
                inOpener = false;
                activeLut = loopLut;
                tAcc = 0;
                inResidual = false;
            } else if (inResidual && tAcc >= loopDur - 1e-4) {
                if (gainChg0 > 0) {
                    const cycles = Math.floor(tAcc / loopDur);
                    if (cycles > 0) chg0 = Math.min(maxChg0, chg0 + cycles * gainChg0);
                }
                tAcc %= loopDur;
                inResidual = false;
            }
        }
    }
    return { scoreGained, r, idx, hp, timeSpent };
}

function calibrateTeamExactStepTier1(cand, envFast, envParams, bossTables) {
    cand._tier1RfScale = 1.0;
    cand._resRetention = 0.98;
    const baseOff = 2 * 6 + 1;
    const hp21 = bossTables.maxHp[baseOff];
    try {
        const exactDelta = simulateTeamStepDelta(2, 1, hp21, cand, envFast, envParams, bossTables);
        const fastDelta = simulateTeamStepFastTier1(2, 1, hp21, cand, envParams, bossTables);
        if (exactDelta && fastDelta && exactDelta.scoreGained > 0 && fastDelta.scoreGained > 0) {
            cand._exactR2Score = exactDelta.scoreGained;
            const ratio = exactDelta.scoreGained / Math.max(1, fastDelta.scoreGained);
            if (isFinite(ratio) && ratio > 0) {
                cand._tier1RfScale = Math.max(0.75, Math.min(1.06, Math.pow(ratio, 0.85)));
                cand._resRetention = ratio < 0.96 ? Math.max(0.35, Math.min(1.0, ratio)) : 0.98;
                return;
            }
        }
    } catch {
        // fallback cleanly
    }
    cand._exactR2Score = 0;
    cand._tier1RfScale = 1.0;
    cand._resRetention = 0.96;
}

function getCandCharIds(c) {
    if (c.c3_id !== -1) return [c.c1_id, c.c2_id, c.c3_id];
    if (c.c2_id !== -1) return [c.c1_id, c.c2_id];
    return [c.c1_id];
}

function solveLagrangianDualAndBnB(candidateRots, MAX_CHARS, maxUsesById, targetK, maxKeepSeeds = 6) {
    const tripleBest = new Map();
    for (let i = 0; i < candidateRots.length; i++) {
        const c = candidateRots[i];
        const tk = `${c._u0},${c._u1},${c._u2}`;
        const prev = tripleBest.get(tk);
        if (!prev || (c._avgWaveFastScore || 0) > (prev._avgWaveFastScore || 0)) {
            tripleBest.set(tk, c);
        }
    }
    const items = [];
    for (const c of tripleBest.values()) {
        items.push({
            cand: c,
            ids: getCandCharIds(c),
            score: c._avgWaveFastScore || 0
        });
    }
    const m = items.length;
    const lambda = new Float64Array(MAX_CHARS);
    const bestLambda = new Float64Array(MAX_CHARS);
    let bestDualUB = Infinity;

    if (m === 0 || targetK <= 0) {
        return { lambda: bestLambda, dualUB: 0, topSets: [] };
    }

    const rc = new Float64Array(m);
    const order = Int32Array.from({ length: m }, (_, i) => i);
    const usage = new Int32Array(MAX_CHARS);

    for (let it = 0; it < 80; it++) {
        for (let i = 0; i < m; i++) {
            const ids = items[i].ids;
            let pen = 0;
            for (let q = 0; q < ids.length; q++) pen += lambda[ids[q]];
            rc[i] = items[i].score - pen;
        }
        order.sort((a, b) => rc[b] - rc[a]);
        usage.fill(0);
        let rcSum = 0;
        let picked = 0;
        for (let p = 0; p < m && picked < targetK; p++) {
            const idx = order[p];
            if (rc[idx] <= 0) break;
            const ids = items[idx].ids;
            let cap = targetK - picked;
            for (let q = 0; q < ids.length; q++) {
                const u = maxUsesById[ids[q]];
                if (u < cap) cap = u;
            }
            if (cap <= 0) continue;
            rcSum += rc[idx] * cap;
            picked += cap;
            for (let q = 0; q < ids.length; q++) usage[ids[q]] += cap;
        }
        let lamCap = 0;
        for (let c = 0; c < MAX_CHARS; c++) lamCap += lambda[c] * maxUsesById[c];
        const dualVal = rcSum + lamCap;
        if (dualVal < bestDualUB) {
            bestDualUB = dualVal;
            bestLambda.set(lambda);
        }
        let gNorm2 = 0;
        for (let c = 0; c < MAX_CHARS; c++) {
            const g = usage[c] - maxUsesById[c];
            if (g !== 0) gNorm2 += g * g;
        }
        if (gNorm2 === 0) break;
        const step = (900 / (1 + it * 0.18)) / Math.sqrt(gNorm2);
        for (let c = 0; c < MAX_CHARS; c++) {
            const nv = lambda[c] + step * (usage[c] - maxUsesById[c]);
            lambda[c] = nv > 0 ? nv : 0;
        }
    }

    const rcFinal = items.map(it => {
        let pen = 0;
        for (let q = 0; q < it.ids.length; q++) pen += bestLambda[it.ids[q]];
        return { cand: it.cand, ids: it.ids, score: it.score, rc: it.score - pen };
    }).sort((a, b) => b.rc - a.rc);

    const remCap = new Uint8Array(maxUsesById);
    const topSets = [];
    const seenTopSetSigs = new Set();
    const curPick = [];
    let minTopScore = -1;
    let nodes = 0;
    const NODE_LIMIT = 40000;

    const recordTopSet = (score, pick) => {
        if (pick.length === 0) return;
        if (topSets.length >= maxKeepSeeds && score <= minTopScore) return;
        const sig = pick.map(c => c.rotId).sort().join('|');
        if (seenTopSetSigs.has(sig)) return;
        seenTopSetSigs.add(sig);
        topSets.push({ score, seq: pick.slice() });
        topSets.sort((a, b) => b.score - a.score);
        if (topSets.length > maxKeepSeeds) {
            const dropped = topSets.pop();
            seenTopSetSigs.delete(dropped.seq.map(c => c.rotId).sort().join('|'));
        }
        minTopScore = topSets.length === maxKeepSeeds ? topSets[maxKeepSeeds - 1].score : -1;
    };

    const dfs = (pos, picked, curScore) => {
        if (++nodes > NODE_LIMIT) return;
        if (picked === targetK || pos >= rcFinal.length) {
            recordTopSet(curScore, curPick);
            return;
        }
        const rem = targetK - picked;
        let lamRem = 0;
        for (let c = 0; c < MAX_CHARS; c++) {
            if (remCap[c] > 0) lamRem += bestLambda[c] * remCap[c];
        }
        let rcRem = 0;
        let cnt = 0;
        for (let i = pos; i < rcFinal.length && cnt < rem; i++) {
            const it = rcFinal[i];
            if (it.rc <= 0) break;
            let cap = rem - cnt;
            for (let q = 0; q < it.ids.length; q++) {
                if (remCap[it.ids[q]] < cap) cap = remCap[it.ids[q]];
            }
            if (cap > 0) {
                rcRem += it.rc * cap;
                cnt += cap;
            }
        }
        if (curScore + lamRem + rcRem <= minTopScore + 1e-3) return;

        const it = rcFinal[pos];
        let maxTake = rem;
        for (let q = 0; q < it.ids.length; q++) {
            if (remCap[it.ids[q]] < maxTake) maxTake = remCap[it.ids[q]];
        }
        for (let take = maxTake; take >= 0; take--) {
            if (take > 0) {
                for (let q = 0; q < it.ids.length; q++) remCap[it.ids[q]] -= take;
                for (let t = 0; t < take; t++) curPick.push(it.cand);
            }
            dfs(pos + 1, picked + take, curScore + it.score * take);
            if (take > 0) {
                for (let t = 0; t < take; t++) curPick.pop();
                for (let q = 0; q < it.ids.length; q++) remCap[it.ids[q]] += take;
            }
        }
    };
    dfs(0, 0, 0);

    return { lambda: bestLambda, dualUB: bestDualUB, topSets };
}

async function runDualGuidedBeamTier1(candidateRots, MAX_CHARS, maxUsesById, targetK, envParams, bossTables, dualRes, config, onProgress, maybeYield) {
    const lambda = dualRes.lambda;
    let maxUVal = 1;
    for (let c = 0; c < MAX_CHARS; c++) {
        if (maxUsesById[c] > maxUVal) maxUVal = maxUsesById[c];
    }
    const stride = maxUVal + 1;
    const zTable = new BigUint64Array(MAX_CHARS * stride);
    let seed = 0x9e3779b97f4a7c15n;
    for (let i = 0; i < zTable.length; i++) {
        seed ^= seed >> 12n;
        seed ^= (seed << 25n) & 0xffffffffffffffffn;
        seed ^= seed >> 27n;
        zTable[i] = (seed * 0x2545f4914f6cdd1dn) & 0xffffffffffffffffn;
    }

    const sortedByRC = candidateRots.map((c, idx) => {
        const ids = getCandCharIds(c);
        let pen = 0;
        for (let q = 0; q < ids.length; q++) pen += lambda[ids[q]];
        return { cand: c, origIdx: idx, ids, rc: (c._avgWaveFastScore || 0) - pen };
    }).sort((a, b) => b.rc - a.rc);

    const uniqueByRC = [];
    const seenTriple = new Set();
    for (let i = 0; i < sortedByRC.length; i++) {
        const c = sortedByRC[i].cand;
        const tk = `${c._u0},${c._u1},${c._u2}`;
        if (seenTriple.has(tk)) continue;
        seenTriple.add(tk);
        uniqueByRC.push({ cand: c, ids: sortedByRC[i].ids });
    }

    const expandLimit = config.expandLimit;
    let expPool;
    if (expandLimit >= candidateRots.length) {
        expPool = sortedByRC.map((x, idx) => ({ cand: x.cand, ids: x.ids, tIdx: idx }));
    } else {
        const expSet = new Set();
        for (let i = 0; i < Math.min(expandLimit, sortedByRC.length); i++) expSet.add(sortedByRC[i].cand);
        const byRaw = [...candidateRots].sort((a, b) => (b._avgWaveFastScore || 0) - (a._avgWaveFastScore || 0));
        for (let i = 0; i < Math.min(60, byRaw.length); i++) expSet.add(byRaw[i]);
        if (targetK >= 14) {
            for (let i = 0; i < uniqueByRC.length; i++) expSet.add(uniqueByRC[i].cand);
        }
        expPool = [];
        for (const c of expSet) {
            expPool.push({ cand: c, ids: getCandCharIds(c), tIdx: expPool.length });
        }
    }

    const scratchRem = new Uint8Array(MAX_CHARS);
    const computeDualLookaheadH = (uses, remCount, curR) => {
        if (remCount <= 0) return 0;
        for (let c = 0; c < MAX_CHARS; c++) scratchRem[c] = maxUsesById[c] - uses[c];
        let sum = 0;
        let picked = 0;
        for (let i = 0; i < uniqueByRC.length && picked < remCount; i++) {
            const it = uniqueByRC[i];
            const ids = it.ids;
            let cap = remCount - picked;
            for (let q = 0; q < ids.length; q++) {
                const rem = scratchRem[ids[q]];
                if (rem < cap) cap = rem;
            }
            if (cap <= 0) continue;
            for (let q = 0; q < ids.length; q++) scratchRem[ids[q]] -= cap;
            sum += (it.cand._avgWaveFastScore || 0) * cap;
            picked += cap;
        }
        const roundScale = curR >= 3 ? 1.03 : (curR === 2 ? 1.0 : 0.96);
        return sum * roundScale;
    };

    const transCaches = Array.from({ length: expPool.length }, () => new Map());
    const initHp = bossTables.maxHp[1 * 6 + 1];
    let initHash = 0n;
    for (let c = 0; c < MAX_CHARS; c++) initHash ^= zTable[c * stride];

    const initUses = new Uint8Array(MAX_CHARS);
    let beam = [{
        score: 0,
        fScore: computeDualLookaheadH(initUses, targetK, 1),
        r: 1,
        idx: 1,
        hp: initHp,
        uses: initUses,
        hash: initHash,
        parent: null,
        lastTeam: null
    }];
    let bestGlobalState = beam[0];
    const topAllCap = Math.max(config.keepBeamSeeds * 3, 24);
    const topAllStates = [];
    const topAllByHash = new Map();
    let minAllScore = -Infinity;
    const recordTopAllState = (st) => {
        if (!st || !st.lastTeam) return;
        const prevSame = topAllByHash.get(st.hash);
        if (prevSame) {
            if (st.score > prevSame.score || (st.score === prevSame.score && st.hp < prevSame.hp)) {
                const idx = topAllStates.indexOf(prevSame);
                if (idx !== -1) topAllStates[idx] = st;
                topAllByHash.set(st.hash, st);
                if (topAllStates.length === topAllCap) {
                    topAllStates.sort((a, b) => (b.score - a.score) || (a.hp - b.hp));
                    minAllScore = topAllStates[topAllCap - 1].score;
                }
            }
            return;
        }
        if (topAllStates.length >= topAllCap && st.score <= minAllScore) return;
        topAllStates.push(st);
        topAllByHash.set(st.hash, st);
        if (topAllStates.length > topAllCap) {
            topAllStates.sort((a, b) => (b.score - a.score) || (a.hp - b.hp));
            const dropped = topAllStates.pop();
            topAllByHash.delete(dropped.hash);
            minAllScore = topAllStates[topAllCap - 1].score;
        } else if (topAllStates.length === topAllCap) {
            topAllStates.sort((a, b) => (b.score - a.score) || (a.hp - b.hp));
            minAllScore = topAllStates[topAllCap - 1].score;
        }
    };
    const beamWidth = config.beamWidth;

    for (let step = 0; step < targetK; step++) {
        const remAfter = targetK - step - 1;
        const isFinalStep = remAfter === 0;
        const byHashWave = new Map();

        for (let bIdx = 0; bIdx < beam.length; bIdx++) {
            const st = beam[bIdx];
            const uses = st.uses;
            const sR = st.r;
            const sIdx = st.idx;
            const sHp = st.hp;
            const posKey = (sR * 8 + sIdx) * 10000000 + Math.round(sHp * 2);
            let expandedFromState = 0;

            for (let ei = 0; ei < expPool.length; ei++) {
                const entry = expPool[ei];
                const ids = entry.ids;
                let ok = true;
                for (let q = 0; q < ids.length; q++) {
                    if (uses[ids[q]] >= maxUsesById[ids[q]]) { ok = false; break; }
                }
                if (!ok) continue;

                const tCache = transCaches[ei];
                let d = tCache.get(posKey);
                if (!d) {
                    d = simulateTeamStepFastTier1(sR, sIdx, sHp, entry.cand, envParams, bossTables);
                    if (!d) continue;
                    if (tCache.size < 40000) tCache.set(posKey, d);
                }

                expandedFromState++;
                const newScore = st.score + d.scoreGained;
                const nR = d.r;
                const nIdx = d.idx;
                const nHp = d.hp;
                const beatsBest = newScore > bestGlobalState.score;

                let nh = st.hash;
                for (let q = 0; q < ids.length; q++) {
                    const cid = ids[q];
                    const oldU = uses[cid];
                    nh ^= zTable[cid * stride + oldU] ^ zTable[cid * stride + oldU + 1];
                }
                const hwKey = (nh << 10n) | BigInt(((nR & 31) << 5) | (nIdx & 31));
                let bucket = byHashWave.get(hwKey);
                let isDominated = false;
                if (bucket) {
                    for (let k = bucket.length - 1; k >= 0; k--) {
                        const ex = bucket[k];
                        if (ex.hp <= nHp + 1e-6 && ex.score >= newScore - 1e-6) {
                            isDominated = true;
                            break;
                        }
                        if (nHp <= ex.hp + 1e-6 && newScore >= ex.score - 1e-6) {
                            bucket.splice(k, 1);
                        }
                    }
                }
                if (!isDominated || beatsBest) {
                    const nUses = new Uint8Array(uses);
                    for (let q = 0; q < ids.length; q++) nUses[ids[q]]++;
                    const nState = {
                        score: newScore,
                        fScore: newScore,
                        r: nR,
                        idx: nIdx,
                        hp: nHp,
                        uses: nUses,
                        hash: nh,
                        parent: st,
                        lastTeam: entry.cand
                    };
                    if (beatsBest) bestGlobalState = nState;
                    if (topAllStates.length < topAllCap || newScore > minAllScore) {
                        recordTopAllState(nState);
                    }
                    if (!isDominated) {
                        if (!bucket) {
                            byHashWave.set(hwKey, [nState]);
                        } else {
                            bucket.push(nState);
                            if (bucket.length > 2) {
                                bucket.sort((a, b) => (b.score - a.score) || (a.hp - b.hp));
                                bucket.length = 2;
                            }
                        }
                    }
                }
            }
            if (expandedFromState === 0 && st.lastTeam) {
                recordTopAllState(st);
            }
            if ((bIdx & 31) === 31 && maybeYield) await maybeYield();
        }

        const nextBeam = [];
        for (const bucket of byHashWave.values()) {
            for (let k = 0; k < bucket.length; k++) {
                const st = bucket[k];
                st.fScore = isFinalStep ? st.score : (st.score + computeDualLookaheadH(st.uses, remAfter, st.r));
                nextBeam.push(st);
            }
        }
        if (nextBeam.length === 0) break;

        if (isFinalStep) {
            nextBeam.sort((a, b) => (b.score - a.score) || (a.hp - b.hp));
            beam = nextBeam.slice(0, beamWidth);
        } else if (nextBeam.length > beamWidth) {
            nextBeam.sort((a, b) => (b.fScore - a.fScore) || (b.score - a.score) || (a.hp - b.hp));
            const primaryQuota = Math.floor(beamWidth * 0.70);
            const greedyQuota = Math.floor(beamWidth * 0.15);
            const selected = [];
            const pickedSet = new Set();
            const hashCount = new Map();
            const tryPick = (st, maxPerHash = 3) => {
                if (pickedSet.has(st)) return false;
                const hc = hashCount.get(st.hash) || 0;
                if (hc >= maxPerHash) return false;
                hashCount.set(st.hash, hc + 1);
                selected.push(st);
                pickedSet.add(st);
                return true;
            };
            for (let k = 0; k < nextBeam.length && selected.length < primaryQuota; k++) tryPick(nextBeam[k], 3);
            if (greedyQuota > 0 && selected.length < beamWidth) {
                const byRaw = nextBeam.slice().sort((a, b) => (b.score - a.score) || (b.fScore - a.fScore));
                let added = 0;
                for (let k = 0; k < byRaw.length && added < greedyQuota && selected.length < beamWidth; k++) {
                    if (tryPick(byRaw[k], 3)) added++;
                }
            }
            if (selected.length < beamWidth) {
                const waveBuckets = new Map();
                for (let k = 0; k < nextBeam.length; k++) {
                    const st = nextBeam[k];
                    if (pickedSet.has(st)) continue;
                    const wk = st.r * 8 + st.idx;
                    let wb = waveBuckets.get(wk);
                    if (!wb) { wb = []; waveBuckets.set(wk, wb); }
                    wb.push(st);
                }
                const bucketLists = [...waveBuckets.values()];
                let cursor = 0;
                while (selected.length < beamWidth && bucketLists.length > 0) {
                    let addedAny = false;
                    for (let bi = 0; bi < bucketLists.length && selected.length < beamWidth; bi++) {
                        const list = bucketLists[bi];
                        while (cursor < list.length && pickedSet.has(list[cursor])) cursor++;
                        if (cursor < list.length) {
                            tryPick(list[cursor], 4);
                            addedAny = true;
                        }
                    }
                    if (!addedAny) break;
                    cursor++;
                }
            }
            if (selected.length < beamWidth) {
                for (let k = 0; k < nextBeam.length && selected.length < beamWidth; k++) {
                    if (!pickedSet.has(nextBeam[k])) {
                        selected.push(nextBeam[k]);
                        pickedSet.add(nextBeam[k]);
                    }
                }
            }
            beam = selected;
        } else {
            nextBeam.sort((a, b) => (b.fScore - a.fScore) || (b.score - a.score) || (a.hp - b.hp));
            beam = nextBeam;
        }

        if (onProgress) onProgress(step + 1, targetK + 2);
        if (maybeYield) await maybeYield();
    }

    const extractSeq = (st) => {
        const arr = [];
        for (let cur = st; cur && cur.lastTeam; cur = cur.parent) arr.push(cur.lastTeam);
        arr.reverse();
        return arr;
    };

    const topBeamSeqs = [];
    const seenSig = new Set();
    beam.sort((a, b) => (b.score - a.score) || (a.hp - b.hp));
    const pushState = (st) => {
        if (!st || !st.lastTeam) return;
        const seq = extractSeq(st);
        if (seq.length === 0) return;
        const sig = seq.map(c => c.rotId).sort().join('|');
        if (seenSig.has(sig)) return;
        seenSig.add(sig);
        topBeamSeqs.push({ score: st.score, seq });
    };
    topAllStates.sort((a, b) => (b.score - a.score) || (a.hp - b.hp));
    pushState(bestGlobalState);
    for (let i = 0; i < topAllStates.length && topBeamSeqs.length < config.keepBeamSeeds; i++) {
        pushState(topAllStates[i]);
    }
    for (let i = 0; i < beam.length && topBeamSeqs.length < config.keepBeamSeeds; i++) {
        pushState(beam[i]);
    }
    return { topBeamSeqs, bestGlobalSeq: extractSeq(bestGlobalState) };
}

function evalSeqFastTier1(seq, envParams, bossTables) {
    let r = 1;
    let idx = 1;
    let hp = bossTables.maxHp[1 * 6 + 1];
    let score = 0;
    for (let i = 0; i < seq.length; i++) {
        const d = simulateTeamStepFastTier1(r, idx, hp, seq[i], envParams, bossTables);
        if (!d) continue;
        score += d.scoreGained;
        r = d.r;
        idx = d.idx;
        hp = d.hp;
    }
    return score;
}

function exactBitmaskOrderTier1(seq, envParams, bossTables) {
    const n = seq.length;
    if (n === 0) return { order: [], score: 0 };
    if (n === 1) return { order: seq.slice(), score: evalSeqFastTier1(seq, envParams, bossTables) };
    const initHp = bossTables.maxHp[1 * 6 + 1];

    if (n <= 12) {
        const totalMasks = 1 << n;
        const dpScore = new Float64Array(totalMasks).fill(-1);
        const dpR = new Uint8Array(totalMasks);
        const dpIdx = new Uint8Array(totalMasks);
        const dpHp = new Float64Array(totalMasks);
        const pMask = new Int32Array(totalMasks).fill(-1);
        const pPick = new Int8Array(totalMasks).fill(-1);
        dpScore[0] = 0;
        dpR[0] = 1;
        dpIdx[0] = 1;
        dpHp[0] = initHp;

        for (let m = 0; m < totalMasks - 1; m++) {
            const baseS = dpScore[m];
            if (baseS < 0) continue;
            const r = dpR[m], idx = dpIdx[m], hp = dpHp[m];
            for (let i = 0; i < n; i++) {
                if (m & (1 << i)) continue;
                const d = simulateTeamStepFastTier1(r, idx, hp, seq[i], envParams, bossTables);
                if (!d) continue;
                const nm = m | (1 << i);
                const ns = baseS + d.scoreGained;
                if (ns > dpScore[nm]) {
                    dpScore[nm] = ns;
                    dpR[nm] = d.r;
                    dpIdx[nm] = d.idx;
                    dpHp[nm] = d.hp;
                    pMask[nm] = m;
                    pPick[nm] = i;
                }
            }
        }
        if (dpScore[totalMasks - 1] < 0) {
            return { order: seq.slice(), score: evalSeqFastTier1(seq, envParams, bossTables) };
        }
        const order = [];
        for (let cur = totalMasks - 1; cur > 0; cur = pMask[cur]) {
            order.push(seq[pPick[cur]]);
        }
        order.reverse();
        return { order, score: dpScore[totalMasks - 1] };
    }

    // N > 12: fast beam ordering (beamWidth = 400)
    const beamLimit = 400;
    let states = [{ mask: 0n, r: 1, idx: 1, hp: initHp, score: 0, parent: null, pick: -1 }];
    for (let step = 0; step < n; step++) {
        const byMaskWave = new Map();
        for (let bi = 0; bi < states.length; bi++) {
            const st = states[bi];
            for (let i = 0; i < n; i++) {
                const bit = 1n << BigInt(i);
                if ((st.mask & bit) !== 0n) continue;
                const d = simulateTeamStepFastTier1(st.r, st.idx, st.hp, seq[i], envParams, bossTables);
                if (!d) continue;
                const nm = st.mask | bit;
                const ns = st.score + d.scoreGained;
                const key = (nm << 10n) | BigInt(((d.r & 31) << 5) | (d.idx & 31));
                const prev = byMaskWave.get(key);
                if (prev && prev.score >= ns && prev.hp <= d.hp) continue;
                byMaskWave.set(key, { mask: nm, r: d.r, idx: d.idx, hp: d.hp, score: ns, parent: st, pick: i });
            }
        }
        const next = [...byMaskWave.values()].sort((a, b) => (b.score - a.score) || (a.hp - b.hp));
        states = next.length > beamLimit ? next.slice(0, beamLimit) : next;
        if (states.length === 0) break;
    }
    if (states.length === 0) return { order: seq.slice(), score: evalSeqFastTier1(seq, envParams, bossTables) };
    const best = states[0];
    const order = [];
    for (let cur = best; cur && cur.pick !== -1; cur = cur.parent) order.push(seq[cur.pick]);
    order.reverse();
    return { order, score: best.score };
}

function runAugmentingLNSTier1(initSeq, candidateRots, MAX_CHARS, maxUsesById, envParams, bossTables, maxRounds = 3, deadlineMs = Infinity, lambda = null) {
    const getNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    let seq = initSeq.slice();
    const K = seq.length;
    if (K === 0) return { seq, score: 0 };

    const initHp = bossTables.maxHp[1 * 6 + 1];
    const buildPref = (s) => {
        const pref = new Array(s.length + 1);
        pref[0] = { r: 1, idx: 1, hp: initHp, score: 0 };
        let r = 1, idx = 1, hp = initHp, sc = 0;
        for (let k = 0; k < s.length; k++) {
            const d = simulateTeamStepFastTier1(r, idx, hp, s[k], envParams, bossTables);
            if (d) { sc += d.scoreGained; r = d.r; idx = d.idx; hp = d.hp; }
            pref[k + 1] = { r, idx, hp, score: sc };
        }
        return pref;
    };
    const evalTail = (p, tail) => {
        let r = p.r, idx = p.idx, hp = p.hp, sc = p.score;
        for (let k = 0; k < tail.length; k++) {
            const d = simulateTeamStepFastTier1(r, idx, hp, tail[k], envParams, bossTables);
            if (d) { sc += d.scoreGained; r = d.r; idx = d.idx; hp = d.hp; }
        }
        return sc;
    };
    const evalFrom = (pref, s, startIdx) => {
        let r = pref[startIdx].r, idx = pref[startIdx].idx, hp = pref[startIdx].hp, sc = pref[startIdx].score;
        for (let k = startIdx; k < s.length; k++) {
            const d = simulateTeamStepFastTier1(r, idx, hp, s[k], envParams, bossTables);
            if (d) { sc += d.scoreGained; r = d.r; idx = d.idx; hp = d.hp; }
        }
        return sc;
    };

    let pref = buildPref(seq);
    let bestScore = pref[K].score;

    const sortedByRaw = [...candidateRots].sort((a, b) => (b._avgWaveFastScore || 0) - (a._avgWaveFastScore || 0));
    const poolSet = new Set(sortedByRaw.slice(0, 45));
    if (lambda) {
        const byRC = [...candidateRots].sort((a, b) => {
            const ra = (a._avgWaveFastScore || 0) - getCandCharIds(a).reduce((s, q) => s + lambda[q], 0);
            const rb = (b._avgWaveFastScore || 0) - getCandCharIds(b).reduce((s, q) => s + lambda[q], 0);
            return rb - ra;
        });
        for (let i = 0; i < Math.min(45, byRC.length); i++) poolSet.add(byRC[i]);
    }
    const pairPool = [...poolSet].sort((a, b) => (b._avgWaveFastScore || 0) - (a._avgWaveFastScore || 0)).slice(0, 60);

    const getUses = (s, skipA = -1, skipB = -1) => {
        const u = new Uint8Array(MAX_CHARS);
        for (let i = 0; i < s.length; i++) {
            if (i === skipA || i === skipB) continue;
            const c = s[i];
            if (c.c1_id !== -1) u[c.c1_id]++;
            if (c.c2_id !== -1) u[c.c2_id]++;
            if (c.c3_id !== -1) u[c.c3_id]++;
        }
        return u;
    };
    const canFit = (u, c) => (
        u[c.c1_id] < maxUsesById[c.c1_id]
        && (c.c2_id === -1 || u[c.c2_id] < maxUsesById[c.c2_id])
        && (c.c3_id === -1 || u[c.c3_id] < maxUsesById[c.c3_id])
    );

    for (let rd = 0; rd < maxRounds && getNow() < deadlineMs; rd++) {
        let improved = false;

        // 1. Full 1-Swap + Relocation (top 16 candidates tested across all slots)
        for (let i = 0; i < K && getNow() < deadlineMs; i++) {
            const u = getUses(seq, i, -1);
            const prefI = pref[i];
            const tailAfter = seq.slice(i + 1);
            const withoutI = seq.filter((_, idx) => idx !== i);
            let bestCand = null;
            let bestPos = i;
            let bestS = bestScore + 1.0;
            let relocTested = 0;

            for (let ci = 0; ci < sortedByRaw.length; ci++) {
                const c = sortedByRaw[ci];
                if (c === seq[i] || !canFit(u, c)) continue;
                const sc = evalTail(prefI, [c, ...tailAfter]);
                if (sc > bestS) {
                    bestS = sc;
                    bestCand = c;
                    bestPos = i;
                }
                if (relocTested < 16 && K > 1) {
                    relocTested++;
                    for (let pos = 0; pos < K; pos++) {
                        if (pos === i) continue;
                        const sIdx = Math.min(i, pos);
                        const trial = [];
                        for (let k = sIdx; k < K; k++) {
                            trial.push(k === pos ? c : withoutI[k < pos ? k : k - 1]);
                        }
                        const scPos = evalTail(pref[sIdx], trial);
                        if (scPos > bestS) {
                            bestS = scPos;
                            bestCand = c;
                            bestPos = pos;
                        }
                    }
                }
            }
            if (bestCand) {
                const nextSeq = withoutI.slice();
                nextSeq.splice(bestPos, 0, bestCand);
                seq = nextSeq;
                pref = buildPref(seq);
                bestScore = pref[K].score;
                improved = true;
            }
        }

        // 2. Bidirectional 2-Swap: tests BOTH (ca, cb) AND (cb, ca)
        outer2:
        for (let i = 0; i < K; i++) {
            for (let j = i + 1; j < K; j++) {
                if (getNow() >= deadlineMs) break outer2;
                const u = getUses(seq, i, j);
                const feas = [];
                for (let pi = 0; pi < pairPool.length; pi++) {
                    if (canFit(u, pairPool[pi])) feas.push(pairPool[pi]);
                }
                let bestPair = null;
                let bestS = bestScore + 1.0;
                const oldI = seq[i], oldJ = seq[j];
                const limA = Math.min(24, feas.length);
                const limB = Math.min(36, feas.length);
                for (let a = 0; a < limA; a++) {
                    const ca = feas[a];
                    u[ca.c1_id]++;
                    if (ca.c2_id !== -1) u[ca.c2_id]++;
                    if (ca.c3_id !== -1) u[ca.c3_id]++;
                    for (let b = a; b < limB; b++) {
                        const cb = feas[b];
                        if (!canFit(u, cb)) continue;
                        seq[i] = ca; seq[j] = cb;
                        const s1 = evalFrom(pref, seq, i);
                        if (s1 > bestS) { bestS = s1; bestPair = [ca, cb]; }
                        if (ca !== cb) {
                            seq[i] = cb; seq[j] = ca;
                            const s2 = evalFrom(pref, seq, i);
                            if (s2 > bestS) { bestS = s2; bestPair = [cb, ca]; }
                        }
                    }
                    u[ca.c1_id]--;
                    if (ca.c2_id !== -1) u[ca.c2_id]--;
                    if (ca.c3_id !== -1) u[ca.c3_id]--;
                }
                seq[i] = oldI;
                seq[j] = oldJ;
                if (bestPair) {
                    seq[i] = bestPair[0];
                    seq[j] = bestPair[1];
                    pref = buildPref(seq);
                    bestScore = pref[K].score;
                    improved = true;
                }
            }
        }

        // 3. 3-Team Stamina-Augmenting Chain
        if (K >= 2 && getNow() < deadlineMs) {
            const uCur = getUses(seq);
            const inSeq = new Set(seq.map(c => c.rotId));
            const topChainIn = sortedByRaw.slice(0, Math.min(45, sortedByRaw.length));
            const topFillers = sortedByRaw.slice(0, Math.min(50, sortedByRaw.length));
            for (let ci = 0; ci < topChainIn.length && getNow() < deadlineMs; ci++) {
                const tin = topChainIn[ci];
                if (inSeq.has(tin.rotId)) continue;
                const tinIds = getCandCharIds(tin);
                const conflicts = [];
                for (let s = 0; s < K; s++) {
                    const sc = seq[s];
                    for (let q = 0; q < tinIds.length; q++) {
                        const id = tinIds[q];
                        if (uCur[id] >= maxUsesById[id] && (sc.c1_id === id || sc.c2_id === id || sc.c3_id === id)) {
                            if (!conflicts.includes(s)) conflicts.push(s);
                        }
                    }
                }
                if (conflicts.length !== 2) continue;
                const s1 = conflicts[0], s2 = conflicts[1];
                const uTmp = getUses(seq, s1, s2);
                if (!canFit(uTmp, tin)) continue;
                uTmp[tin.c1_id]++;
                if (tin.c2_id !== -1) uTmp[tin.c2_id]++;
                if (tin.c3_id !== -1) uTmp[tin.c3_id]++;
                const old1 = seq[s1], old2 = seq[s2];
                const minS = s1 < s2 ? s1 : s2;
                let bestFill = null;
                let bestFillS = bestScore + 1.0;
                for (let fi = 0; fi < topFillers.length; fi++) {
                    const tf = topFillers[fi];
                    if (!canFit(uTmp, tf)) continue;
                    seq[s1] = tin; seq[s2] = tf;
                    const sc1 = evalFrom(pref, seq, minS);
                    if (sc1 > bestFillS) { bestFillS = sc1; bestFill = [tin, tf]; }
                    if (tin !== tf) {
                        seq[s1] = tf; seq[s2] = tin;
                        const sc2 = evalFrom(pref, seq, minS);
                        if (sc2 > bestFillS) { bestFillS = sc2; bestFill = [tf, tin]; }
                    }
                }
                seq[s1] = old1;
                seq[s2] = old2;
                if (bestFill) {
                    seq[s1] = bestFill[0];
                    seq[s2] = bestFill[1];
                    pref = buildPref(seq);
                    bestScore = pref[K].score;
                    improved = true;
                    break;
                }
            }
        }

        if (improved && K <= 12) {
            const ord = exactBitmaskOrderTier1(seq, envParams, bossTables);
            if (ord.score > bestScore + 1e-3) {
                seq = ord.order;
                pref = buildPref(seq);
                bestScore = pref[K].score;
            }
        }
        if (!improved) break;
    }
    return { seq, score: bestScore };
}

function getEligibleOwnedLimited5List(ownedCharMaxUses) {
    const seen = new Set();
    const out = [];
    if (ownedCharMaxUses && typeof ownedCharMaxUses === 'object') {
        for (const [rawName, rawMax] of Object.entries(ownedCharMaxUses)) {
            const b = getBase(rawName);
            if (!b || seen.has(b)) continue;
            if (!S3_COMPUTE_SUPPORT_WHITELIST_SET.has(b)) continue;
            if (Number(rawMax) >= 1) {
                seen.add(b);
                out.push(b);
            }
        }
    }
    return out;
}

/**
 * 依據 S3-1 (4.0.8) 客戶端驗證規則建構「算力支援 (BUFF[38])」棄置配額計畫：
 * - 僅限 4.0 (S3-1) 奇點擴張模式；每期限用 2 次，單隊限 1 個
 * - 每次需消耗 3 名已擁有、在 Param[10].f12 白名單內（限定五星，排除常駐五星/漂泊者/四星）、
 *   未消耗疲勞值且未在任何隊伍出戰之共鳴者全部疲勞
 * - 依角色邊際價值由低到高優先挑選棄置對象
 */
export function buildComputeSupportPlanForLineup(seq, ownedCharMaxUses = null, env = {}, rankValueByChar = null) {
    const ver = resolveMatrixVersion(env);
    const enabled = ver === '4.0' && env?.enableComputeSupport !== false;
    const rawList = Array.isArray(seq) ? seq : [];
    const deployedBaseSet = new Set();
    for (let i = 0; i < rawList.length; i++) {
        const t = rawList[i];
        if (!t) continue;
        if (t.c1) deployedBaseSet.add(getBase(t.c1));
        if (t.c2) deployedBaseSet.add(getBase(t.c2));
        if (t.c3) deployedBaseSet.add(getBase(t.c3));
    }

    const effectiveOwnedMap = ownedCharMaxUses || env?.ownedCharMaxUses || (() => {
        const fallback = {};
        if (globalStore?.ownedCharacters) {
            for (const c of globalStore.ownedCharacters) fallback[getBase(c)] = 1;
        }
        return fallback;
    })();
    const eligibleOwned = getEligibleOwnedLimited5List(effectiveOwnedMap);
    const idleLimited5 = eligibleOwned.filter(c => !deployedBaseSet.has(c));
    idleLimited5.sort((a, b) => {
        const va = rankValueByChar ? (rankValueByChar.get(a) ?? 0) : 0;
        const vb = rankValueByChar ? (rankValueByChar.get(b) ?? 0) : 0;
        if (Math.abs(va - vb) > 1e-6) return va - vb;
        return a.localeCompare(b, 'zh-Hant');
    });

    const maxSupportedUses = enabled ? Math.min(2, Math.floor(idleLimited5.length / 3)) : 0;
    const requestedIndices = [];
    for (let i = 0; i < rawList.length; i++) {
        const t = rawList[i];
        if (!t) continue;
        if (t.forcedMatrixBuffId === 'buff_38' || t.appliedMatrixBuff?.buffId === 'buff_38' || t.matrixBuffId === 'buff_38') {
            requestedIndices.push(i);
        }
    }

    const assignments = [];
    const allBurnedChars = [];
    const warnings = [];
    let cursor = 0;
    for (let k = 0; k < requestedIndices.length; k++) {
        const teamIdx = requestedIndices[k];
        if (!enabled) {
            warnings.push(`隊伍 #${teamIdx + 1} 指定了算力支援，但當前環境未啟用 S3 特殊迴路。`);
            continue;
        }
        if (assignments.length >= 2) {
            warnings.push(`算力支援每期限用 2 次，隊伍 #${teamIdx + 1} 超出上限。`);
            continue;
        }
        if (cursor + 3 > idleLimited5.length) {
            warnings.push(`未出戰限定五星不足 3 名（剩 ${idleLimited5.length - cursor} 名），無法為隊伍 #${teamIdx + 1} 啟用算力支援。`);
            continue;
        }
        const burned = idleLimited5.slice(cursor, cursor + 3);
        cursor += 3;
        const t = rawList[teamIdx];
        assignments.push({
            teamIndex: teamIdx,
            c1: t?.c1 || '',
            c2: t?.c2 || '',
            c3: t?.c3 || '',
            buffId: 'buff_38',
            burnedChars: burned
        });
        for (const ch of burned) allBurnedChars.push(ch);
    }

    const remainingIdleLimited5 = idleLimited5.slice(cursor);
    return {
        enabled,
        eligibleOwnedCount: eligibleOwned.length,
        deployedLimitedCount: eligibleOwned.length - idleLimited5.length,
        idleLimitedCount: idleLimited5.length,
        maxSupportedUses,
        uses: assignments.length,
        maxUsesPerPhase: 2,
        assignments,
        burnedChars: allBurnedChars,
        remainingIdleLimited5,
        warnings,
        valid: warnings.length === 0
    };
}

function appendComputeSupportToReport(textReport, plan) {
    if (!plan || (!plan.uses && !(plan.warnings && plan.warnings.length > 0))) return textReport || '';
    const lines = [];
    if (plan.uses > 0) {
        lines.push(`=== ⚡ S3 特殊迴路「算力支援 (BUFF[38] +45%)」棄置策略（${plan.uses} / ${plan.maxUsesPerPhase} 次）===`);
        for (const a of plan.assignments) {
            const members = [a.c1, a.c2, a.c3].filter(Boolean).join('+');
            lines.push(`- 隊伍 #${a.teamIndex + 1} (${members}) ← 棄置 3 名限定五星：[${a.burnedChars.join('、')}]（清空全部疲勞）`);
        }
        lines.push(`- 剩餘未動用滿體力限定五星：${plan.remainingIdleLimited5.length} 名${plan.remainingIdleLimited5.length > 0 ? `（${plan.remainingIdleLimited5.slice(0, 8).join('、')}${plan.remainingIdleLimited5.length > 8 ? '…' : ''}）` : ''}`);
    }
    if (plan.warnings?.length > 0) {
        for (const w of plan.warnings) lines.push(`- ⚠️ ${w}`);
    }
    const base = String(textReport || '').trim();
    return base ? `${base}\n\n${lines.join('\n')}` : lines.join('\n');
}

function annotateTeamsWithComputeSupport(teams, plan) {
    if (!Array.isArray(teams)) return teams;
    const byIdx = new Map();
    if (plan && Array.isArray(plan.assignments)) {
        for (const a of plan.assignments) byIdx.set(a.teamIndex, a.burnedChars);
    }
    return teams.map((t, idx) => {
        const burned = byIdx.get(idx) || null;
        if (!burned) {
            return { ...t, isComputeSupport: false, burnedChars: [] };
        }
        return { ...t, isComputeSupport: true, burnedChars: [...burned] };
    });
}

export async function autoBuildMaxDpsTeams(availableRots, charMaxUses, envSettings, customStatsMap, maxTeamsTarget, searchDepth, onProgress) {
    if (isEngineRunning) return { status: 'error', message: "引擎運算中" };
    isEngineRunning = true;
    ttkCache.clear();

    try {
        const env = envSettings || {};
        initBossHPMap(env);
        const safeCharMaxUses = charMaxUses || {};

        const autoEnv = {
            ...env,
            matrixBuffId: env?.matrixBuffId || 'auto'
        };
        const fastAutoEnv = {
            ...autoEnv,
            _skipStackSnapshots: true
        };
        const effectiveLoadouts = (env && env.charLoadouts) ? env.charLoadouts : (globalStore?.charLoadouts || {});
        const autoReqMode = (env?.autoBuildReqMode === 'all' || (!env?.autoBuildReqMode && globalStore?.rotReqFilterMode === 'all')) ? 'all' : 'strict';
        const eligibleRots = env?.allowUnmetRotations === true
            ? (availableRots || [])
            : (availableRots || []).filter(r => r && isRotationAllowedByFilterMode(r, autoReqMode, effectiveLoadouts, autoEnv));
        if (eligibleRots.length === 0) {
            return { status: 'error', message: "所有候選排軸皆未達成特定配置要求，無法進行自動編隊！" };
        }

        const charToIndex = Object.create(null);
        const baseToMaxUse = [];
        let idxCounter = 0;

        const registerChar = (c) => {
            if (!c) return -1;
            if (charToIndex[c] !== undefined) return charToIndex[c];
            const b = getBase(c);
            if (!b) return -1;
            let id = charToIndex[b];
            if (id === undefined) {
                id = idxCounter++;
                charToIndex[b] = id;
                const baseUse = safeCharMaxUses[b];
                baseToMaxUse[id] = baseUse !== undefined ? baseUse : 1;
            }
            charToIndex[c] = id;
            const specificUse = safeCharMaxUses[c];
            if (specificUse !== undefined && specificUse > baseToMaxUse[id]) {
                baseToMaxUse[id] = specificUse;
            }
            return id;
        };

        for (let i = 0; i < eligibleRots.length; i++) {
            const r = eligibleRots[i];
            if (!r) continue;
            registerChar(r.c1);
            registerChar(r.c2);
            registerChar(r.c3);
        }

        const MAX_CHARS = idxCounter;
        const maxUsesById = new Uint8Array(MAX_CHARS);
        let totalDeployments = 0;
        for (let i = 0; i < MAX_CHARS; i++) {
            const u = Math.max(0, Math.min(255, baseToMaxUse[i] ?? 1));
            maxUsesById[i] = u;
            totalDeployments += u;
        }

        const maxPossibleTeams = Math.floor(totalDeployments / 3);
        const parsedTarget = Number(maxTeamsTarget);
        const safeMaxTeams = (maxTeamsTarget === undefined || maxTeamsTarget === null || isNaN(parsedTarget) || parsedTarget <= 0)
            ? maxPossibleTeams
            : Math.floor(parsedTarget);
        const actualTargetTeams = Math.min(safeMaxTeams, maxPossibleTeams);
        if (actualTargetTeams <= 0) {
            return { status: 'error', message: "可用角色的剩餘耐力不足以組成任何完整隊伍。" };
        }

        const envParams = getEnvParams(env);
        const bossTables = buildBossLookupTables(env);

        const yieldEventLoop = createFastYielder();
        const getNow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
        let lastYieldTime = getNow();
        const maybeYield = async () => {
            const now = getNow();
            if (now - lastYieldTime >= 32) {
                await yieldEventLoop();
                lastYieldTime = getNow();
            }
        };

        // 1. 增量預處理階段：僅針對新增或角色面板/裝備/節點有改動的排軸計算，其餘直接由 preprocessedRotCache 合併
        const byTriple = new Map();

        for (let i = 0; i < eligibleRots.length; i++) {
            const r = eligibleRots[i];
            if (!r || !r.c1) continue;

            const id1 = charToIndex[r.c1] !== undefined ? charToIndex[r.c1] : -1;
            const id2 = r.c2 ? (charToIndex[r.c2] !== undefined ? charToIndex[r.c2] : -1) : -1;
            const id3 = r.c3 ? (charToIndex[r.c3] !== undefined ? charToIndex[r.c3] : -1) : -1;

            if (id1 === -1) continue;
            if (id2 !== -1 && id1 === id2) continue;
            if (id3 !== -1 && (id1 === id3 || id2 === id3)) continue;

            if (maxUsesById[id1] === 0) continue;
            if (id2 !== -1 && maxUsesById[id2] === 0) continue;
            if (id3 !== -1 && maxUsesById[id3] === 0) continue;

            const rotId = String(r.rotId || r.id || `rot_${i}`);
            const dirtySig = getRotationDirtySignature(r, autoEnv, customStatsMap);
            const cachedEntry = preprocessedRotCache.get(rotId);

            let cand = null;
            if (cachedEntry && cachedEntry.sig === dirtySig && cachedEntry.data._tier1RfScale !== undefined) {
                const baseCand = cachedEntry.data;
                const freshResCache = new Map();
                const [u0, u1, u2] = sortedTeamCharIds(id1, id2, id3);
                cand = {
                    ...baseCand,
                    c1_id: id1,
                    c2_id: id2,
                    c3_id: id3,
                    _u0: u0,
                    _u1: u1,
                    _u2: u2,
                    _residualCache: freshResCache,
                    _effTeam: baseCand._effTeam ? { ...baseCand._effTeam, _residualCache: freshResCache } : null,
                    _rFactorByBoss: buildTeamRFactorArray(baseCand, fastAutoEnv, baseCand._effTeam)
                };
            } else {
                const resolved = resolveTeamEffectiveInputs(r, fastAutoEnv);
                const effR = {
                    ...r,
                    gridData: resolved.gridData,
                    firstGridData: resolved.firstGridData,
                    baseCritRates: resolved.baseCritRates,
                    appliedMatrixBuff: resolved.appliedMatrixBuff,
                    appliedDualModes: resolved.appliedDualModes
                };
                const effOpenerR = (effR.firstGridData && effR.firstGridData.length > 0)
                    ? { ...effR, gridData: effR.firstGridData }
                    : effR;
                const actualDps = applyMonteCarloDps(effR, autoEnv, 'expected', resolved.loopBaseDps);
                const openerDps = applyMonteCarloDps(effOpenerR, autoEnv, 'expected', resolved.openerBaseDps);
                if (!(actualDps > 0) && !(openerDps > 0)) continue;
                const tailMaxDps = applyMonteCarloDps(effR, autoEnv, 'max', resolved.loopBaseDps);
                const upperTailMult = actualDps > 0 ? Math.max(1.0, tailMaxDps / actualDps) : 1.0;

                const loopDur = parseFloat(resolved.duration || r.duration) || 25;
                const hasOpenerPhase = Boolean(
                    resolved.hasOpener
                    || (r.firstDuration && r.firstDuration > 0)
                    || (Array.isArray(effR.firstGridData) && effR.firstGridData.length > 0)
                );
                const openerDur = hasOpenerPhase
                    ? (parseFloat(resolved.firstDuration || r.firstDuration) || inferGridDuration(effR.firstGridData, loopDur))
                    : loopDur;

                const openerLut = buildTableFromNodes(
                    effR.firstGridData || effR.gridData,
                    openerDur,
                    openerDps * openerDur
                );
                const loopLut = buildTableFromNodes(
                    effR.gridData,
                    loopDur,
                    actualDps * loopDur
                );

                const resCache = new Map();
                const teamAttr = getCharElement(r.c1);
                const [u0, u1, u2] = sortedTeamCharIds(id1, id2, id3);
                const dpsScale = computeResidualDpsScale(effR.gridData, loopDur, actualDps, resolved.loopBaseDps, r._skipCritScale);
                const openerDpsScale = computeResidualDpsScale(effR.firstGridData || effR.gridData, openerDur, openerDps, resolved.openerBaseDps, r._skipCritScale);

                cand = {
                    ...r,
                    _rawRot: r,
                    effGridData: effR.gridData,
                    effFirstGridData: effR.firstGridData,
                    baseCritRates: effR.baseCritRates,
                    matrixBuffId: resolved.appliedMatrixBuff?.buffId || autoEnv.matrixBuffId,
                    appliedMatrixBuff: resolved.appliedMatrixBuff,
                    appliedDualModes: resolved.appliedDualModes,
                    rotId,
                    teamAttr,
                    rawDps: r.dps,
                    calculatedMinDps: actualDps,
                    _hasOpener: hasOpenerPhase,
                    firstDuration: hasOpenerPhase ? openerDur : 0,
                    duration: loopDur,
                    _openerDps: openerDps,
                    _openerDur: openerDur,
                    _loopDur: loopDur,
                    _peakDps: Math.max(actualDps, openerDps),
                    _dpsScale: dpsScale,
                    _openerDpsScale: openerDpsScale,
                    _upperTailMult: upperTailMult,
                    c1_id: id1,
                    c2_id: id2,
                    c3_id: id3,
                    _u0: u0,
                    _u1: u1,
                    _u2: u2,
                    openerLut,
                    loopLut,
                    _residualCache: resCache,
                    _preResolved: resolved,
                    _preResolvedBuffId: resolved.appliedMatrixBuff?.buffId || autoEnv.matrixBuffId,
                    _preResolvedWasAuto: autoEnv.matrixBuffId === 'auto',
                    _preResolvedForcedBuffId: r.forcedMatrixBuffId || null
                };
                const effTeam = {
                    ...cand,
                    gridData: cand.effGridData || cand.gridData || [],
                    firstGridData: cand.effFirstGridData || cand.firstGridData || null,
                    firstDuration: hasOpenerPhase ? openerDur : 0,
                    duration: loopDur
                };
                cand._effTeam = effTeam;
                cand._strategicProfiles = getTeamStrategicMechanics(effTeam, fastAutoEnv);
                cand._chargeBurstMax = (cand._strategicProfiles?.chargeProfiles || []).reduce(
                    (mx, pr) => Math.max(mx, pr.burstWan || 0), 0
                );
                cand._rFactorByBoss = buildTeamRFactorArray(cand, fastAutoEnv, effTeam);
                calibrateTeamExactStepTier1(cand, fastAutoEnv, envParams, bossTables);
                cand._curveKey = getRotationCurveCharacteristicKey(cand);
                if (preprocessedRotCache.size >= MAX_PREPROCESSED_ROT_CACHE) {
                    const oldestRotKey = preprocessedRotCache.keys().next().value;
                    if (oldestRotKey !== undefined) preprocessedRotCache.delete(oldestRotKey);
                }
                const cleanCacheMap = new Map();
                const cacheCand = {
                    ...cand,
                    _residualCache: cleanCacheMap,
                    _effTeam: { ...effTeam, _residualCache: cleanCacheMap }
                };
                preprocessedRotCache.set(rotId, { sig: dirtySig, data: cacheCand });
            }

            let a = id1, b = id2, c = id3;
            if (a > b) { const t = a; a = b; b = t; }
            if (b > c) { const t = b; b = c; c = t; }
            if (a > b) { const t = a; a = b; b = t; }
            const tripleKey = `${a},${b},${c}`;

            let list = byTriple.get(tripleKey);
            if (!list) {
                list = [];
                byTriple.set(tripleKey, list);
            }
            list.push(cand);

            if ((i & 15) === 15) await maybeYield();
        }

        // 2. Stage 0：計算每隊 Tier-1 校準波次評分 + 保留率感知的安全同三人組 Pareto 剪枝
        const byTripleAll = new Map();
        const candidateRots = [];
        const pickedIds = new Set();
        const evalRounds = actualTargetTeams <= 6 ? [1, 2] : [2];

        for (const [tripleKey, list] of byTriple.entries()) {
            for (let i = 0; i < list.length; i++) {
                const c = list[i];
                let wSum = 0;
                let wCnt = 0;
                for (let ri = 0; ri < evalRounds.length; ri++) {
                    const rr = evalRounds[ri];
                    const baseOff = rr * 6;
                    for (let w = 1; w <= 5; w++) {
                        const hp = bossTables.maxHp[baseOff + w];
                        const st = simulateTeamStepFastTier1(rr, w, hp, c, envParams, bossTables);
                        wSum += st ? st.scoreGained : 0;
                        wCnt++;
                    }
                }
                c._avgWaveFastScore = wCnt > 0 ? (wSum / wCnt) : 0;
                let rfSumC = 0;
                for (let bIdx = 1; bIdx <= 5; bIdx++) rfSumC += c._rFactorByBoss ? c._rFactorByBoss[bIdx] : 1.0;
                c._avgRFactor = rfSumC / 5;
            }
            list.sort((x, y) => ((y._exactR2Score || y._avgWaveFastScore) - (x._exactR2Score || x._avgWaveFastScore)) || (y.calculatedMinDps - x.calculatedMinDps));
            byTripleAll.set(tripleKey, list);

            const kept = [];
            for (let i = 0; i < list.length; i++) {
                const item = list[i];
                if (pickedIds.has(item.rotId)) continue;
                const itemRet = item._resRetention !== undefined ? item._resRetention : 0.96;
                const itemBurst = item._chargeBurstMax || 0;
                let dominated = false;
                for (let ki = 0; ki < kept.length; ki++) {
                    const ex = kept[ki];
                    const exRet = ex._resRetention !== undefined ? ex._resRetention : 0.96;
                    const exBurst = ex._chargeBurstMax || 0;
                    if (
                        ex.calculatedMinDps >= item.calculatedMinDps * 1.002
                        && (ex._openerDps || 0) >= (item._openerDps || 0) * 1.002
                        && exRet >= itemRet - 0.01
                        && ex._avgWaveFastScore >= item._avgWaveFastScore * 1.002
                        && exBurst >= itemBurst
                    ) {
                        let allRf = true;
                        for (let bIdx = 1; bIdx <= 5; bIdx++) {
                            const exRf = ex._rFactorByBoss ? ex._rFactorByBoss[bIdx] : 1.0;
                            const itRf = item._rFactorByBoss ? item._rFactorByBoss[bIdx] : 1.0;
                            if (exRf < itRf - 1e-6) { allRf = false; break; }
                        }
                        if (allRf) { dominated = true; break; }
                    }
                }
                if (!dominated) {
                    kept.push(item);
                    pickedIds.add(item.rotId);
                    candidateRots.push(item);
                }
            }
        }

        candidateRots.sort((a, b) => (b._avgWaveFastScore - a._avgWaveFastScore) || (b.calculatedMinDps - a.calculatedMinDps));
        if (candidateRots.length === 0) {
            return { status: 'error', message: "沒有有效的候選隊伍。" };
        }

        // 原始排軸查找表：確保「決策用快取」不會污染重新解析與最終戰報計分
        const rawRotById = new Map();
        for (let i = 0; i < eligibleRots.length; i++) {
            const r = eligibleRots[i];
            if (r) rawRotById.set(String(r.rotId || r.id || `rot_${i}`), r);
        }
        const toRawTeamEntry = (t) => {
            const rawRef = t._rawRot || rawRotById.get(String(t.rotId || t.id)) || null;
            const rawTeam = t._rawRot || t;
            const resolvedBuffId = t.forcedMatrixBuffId || rawTeam.forcedMatrixBuffId || t.matrixBuffId || null;
            const entryResCache = new Map();
            return {
                ...rawTeam,
                rotId: t.rotId || rawTeam.id,
                rawDps: rawTeam.dps,
                teamAttr: getCharElement(rawTeam.c1),
                forcedMatrixBuffId: t.forcedMatrixBuffId || rawTeam.forcedMatrixBuffId || null,
                matrixBuffId: resolvedBuffId,
                effGridData: t.effGridData || t._effTeam?.gridData || rawTeam.gridData,
                effFirstGridData: t.effFirstGridData || t._effTeam?.firstGridData || rawTeam.firstGridData,
                // 解析產物一律回歸原始值，避免被 resolveTeamDualModes / 矩陣倍率誤讀為「使用者指定」
                baseCritRates: rawRef ? rawRef.baseCritRates : undefined,
                appliedMatrixBuff: rawRef ? (rawRef.appliedMatrixBuff || null) : null,
                appliedDualModes: rawRef ? (rawRef.appliedDualModes || null) : null,
                _avgRFactor: t._avgRFactor,
                calculatedMinDps: t.calculatedMinDps,
                _hasOpener: t._hasOpener,
                firstDuration: t.firstDuration,
                duration: t.duration,
                _openerDps: t._openerDps,
                _openerDur: t._openerDur,
                _loopDur: t._loopDur,
                _peakDps: t._peakDps,
                _dpsScale: t._dpsScale,
                _openerDpsScale: t._openerDpsScale,
                openerLut: t.openerLut || null,
                loopLut: t.loopLut || null,
                _effTeam: t._effTeam ? { ...t._effTeam, _residualCache: entryResCache } : null,
                _strategicProfiles: t._strategicProfiles || null,
                _rFactorByBoss: t._rFactorByBoss || null,
                _exactR2Score: t._exactR2Score || 0,
                _tier1RfScale: t._tier1RfScale !== undefined ? t._tier1RfScale : 1.0,
                _resRetention: t._resRetention !== undefined ? t._resRetention : 0.96,
                _preResolved: t._preResolved || null,
                _preResolvedBuffId: t._preResolvedBuffId || resolvedBuffId,
                _preResolvedWasAuto: Boolean(t._preResolvedWasAuto),
                _preResolvedForcedBuffId: t._preResolvedForcedBuffId || rawTeam.forcedMatrixBuffId || null,
                _residualCache: entryResCache
            };
        };

        // 深度參數配置（支援 fast / standard / deep / 自訂數值）
        let twConfig;
        if (searchDepth === 'fast') {
            twConfig = { beamWidth: 90, expandLimit: 150, keepBeamSeeds: 5, lnsSeeds: 2, tier2Seeds: 3, jointVariantsPerSlot: 2, lnsMs: 110, exactSwapMs: 90, rerankCount: 7 };
        } else if (searchDepth === 'deep') {
            twConfig = { beamWidth: 320, expandLimit: candidateRots.length, keepBeamSeeds: 12, lnsSeeds: 6, tier2Seeds: 10, jointVariantsPerSlot: 4, lnsMs: 420, exactSwapMs: 360, rerankCount: 10 };
        } else if (searchDepth === 'standard' || !searchDepth || isNaN(Number(searchDepth)) || Number(searchDepth) <= 0) {
            twConfig = { beamWidth: 160, expandLimit: 210, keepBeamSeeds: 8, lnsSeeds: 4, tier2Seeds: 5, jointVariantsPerSlot: 3, lnsMs: 240, exactSwapMs: 200, rerankCount: 7 };
        } else {
            const numD = Math.max(60, Math.min(2000, Number(searchDepth)));
            const ratio = Math.max(0, Math.min(1, (numD - 90) / (1500 - 90)));
            twConfig = {
                beamWidth: Math.round(90 + ratio * 260),
                expandLimit: ratio > 0.7 ? candidateRots.length : Math.round(150 + ratio * (candidateRots.length - 150)),
                keepBeamSeeds: Math.round(5 + ratio * 7),
                lnsSeeds: Math.round(2 + ratio * 4),
                tier2Seeds: Math.round(3 + ratio * 5),
                jointVariantsPerSlot: Math.round(2 + ratio * 2),
                lnsMs: Math.round(110 + ratio * 310),
                exactSwapMs: Math.round(90 + ratio * 270),
                rerankCount: Math.round(5 + ratio * 5)
            };
        }

        const sharedOrderTransCaches = new Map();
        const sharedVariantCache = new Map();
        const sp38VariantCache = new Map();
        const tier2OrderedList = [];
        let bestOrderSeq = null;
        let bestOptScore = -1;
        let bestFallbackScore = 0;

        const matrixVer = resolveMatrixVersion(autoEnv);
        const computeSupportActive = Boolean(
            matrixVer === '4.0'
            && autoEnv.enableComputeSupport !== false
            && autoEnv.matrixBuffId === 'auto'
        );
        const eligibleOwnedLimited5 = computeSupportActive ? getEligibleOwnedLimited5List(safeCharMaxUses) : [];
        const canUseComputeSupport = computeSupportActive && eligibleOwnedLimited5.length >= 3;

        // 每個角色之單隊最高基礎貢獻（用於棄置排序 tie-break）
        const charBestTeamScore = new Map();
        for (let i = 0; i < candidateRots.length; i++) {
            const c = candidateRots[i];
            const sc = Number(c._exactR2Score || c._avgWaveFastScore || 0);
            for (const ch of [c.c1, c.c2, c.c3]) {
                if (!ch) continue;
                const b = getBase(ch);
                if (!b) continue;
                if (sc > (charBestTeamScore.get(b) ?? -1)) charBestTeamScore.set(b, sc);
            }
        }
        let charRankValueMap = new Map(charBestTeamScore);

        const getIdleLimited5ForSeq = (seq) => {
            if (!canUseComputeSupport || !Array.isArray(seq)) return [];
            const dep = new Set();
            for (let i = 0; i < seq.length; i++) {
                const t = seq[i];
                if (!t) continue;
                if (t.c1) dep.add(getBase(t.c1));
                if (t.c2) dep.add(getBase(t.c2));
                if (t.c3) dep.add(getBase(t.c3));
            }
            return eligibleOwnedLimited5.filter(c => !dep.has(c));
        };

        const getTripleKeyOfEntryGlobal = (t) => {
            const i1 = t.c1_id !== undefined ? t.c1_id : (charToIndex[t.c1] !== undefined ? charToIndex[t.c1] : -1);
            const i2 = t.c2_id !== undefined ? t.c2_id : (t.c2 && charToIndex[t.c2] !== undefined ? charToIndex[t.c2] : -1);
            const i3 = t.c3_id !== undefined ? t.c3_id : (t.c3 && charToIndex[t.c3] !== undefined ? charToIndex[t.c3] : -1);
            const [u0, u1, u2] = sortedTeamCharIds(i1, i2, i3);
            return `${u0},${u1},${u2}`;
        };

        const getSp38PreparedVariant = (entry) => {
            const tk = getTripleKeyOfEntryGlobal(entry);
            const alts = byTripleAll.get(tk);
            const cacheKey = `sp38::${tk}`;
            let best = sp38VariantCache.get(cacheKey);
            if (best) return best;

            const rotChoices = (alts && alts.length > 0) ? alts.slice(0, 2) : [entry];
            let bestScore = -1;
            const r2Base = 2 * 6;
            for (let ai = 0; ai < rotChoices.length; ai++) {
                const rawAlt = toRawTeamEntry(rotChoices[ai]);
                const rawForced = { ...rawAlt, forcedMatrixBuffId: 'buff_38', matrixBuffId: 'buff_38', _preResolved: null, _preResolvedBuffId: null };
                const prep = buildPreparedSimVariant(rawForced, fastAutoEnv, 'buff_38');
                let sSum = 0;
                for (let w = 1; w <= 5; w++) {
                    const d = simulateTeamStepFastTier1(2, w, bossTables.maxHp[r2Base + w], prep, envParams, bossTables);
                    sSum += d ? d.scoreGained : 0;
                }
                const avg = sSum / 5;
                prep._sp38AvgR2 = avg;
                if (avg > bestScore) {
                    bestScore = avg;
                    best = { ...prep, _rawRot: rawAlt._rawRot || rawRotById.get(String(rawAlt.rotId || rawAlt.id)) || rawAlt, forcedMatrixBuffId: 'buff_38', matrixBuffId: 'buff_38' };
                }
            }
            if (best) sp38VariantCache.set(cacheKey, best);
            return best;
        };

        const cloneRawWithSp38 = (entry) => {
            const sp = getSp38PreparedVariant(entry);
            if (!sp) return { ...toRawTeamEntry(entry), forcedMatrixBuffId: 'buff_38', matrixBuffId: 'buff_38' };
            return {
                ...toRawTeamEntry(sp),
                rotId: sp.rotId,
                forcedMatrixBuffId: 'buff_38',
                matrixBuffId: 'buff_38',
                _preResolved: sp._preResolved || null,
                _preResolvedBuffId: 'buff_38',
                _preResolvedWasAuto: false,
                _preResolvedForcedBuffId: 'buff_38',
                _rFactorByBoss: sp._rFactorByBoss,
                _effTeam: sp._effTeam,
                _strategicProfiles: sp._strategicProfiles,
                openerLut: sp.openerLut,
                loopLut: sp.loopLut,
                calculatedMinDps: sp.calculatedMinDps,
                _openerDps: sp._openerDps,
                _openerDur: sp._openerDur,
                _loopDur: sp._loopDur,
                _hasOpener: sp._hasOpener,
                _tier1RfScale: sp._tier1RfScale,
                _resRetention: sp._resRetention,
                _sp38AvgR2: sp._sp38AvgR2
            };
        };

        const pushSp38AllocationsForSeed = (rawSeed, exactOrdFn, maxSubsetsToTest = 3) => {
            if (!canUseComputeSupport || !Array.isArray(rawSeed) || rawSeed.length === 0) return;
            const idle = getIdleLimited5ForSeq(rawSeed);
            const uMax = Math.min(2, Math.floor(idle.length / 3));
            if (uMax <= 0) return;

            const n = rawSeed.length;
            const normFast = new Array(n);
            const spFast = new Array(n);
            const uplifts = [];
            const r2Base = 2 * 6;
            for (let i = 0; i < n; i++) {
                const baseE = rawSeed[i];
                const spE = cloneRawWithSp38(baseE);
                normFast[i] = baseE;
                spFast[i] = spE;
                let nSum = 0;
                for (let w = 1; w <= 5; w++) {
                    const dn = simulateTeamStepFastTier1(2, w, bossTables.maxHp[r2Base + w], baseE, envParams, bossTables);
                    nSum += dn ? dn.scoreGained : 0;
                }
                const gain = (spE._sp38AvgR2 || 0) - (nSum / 5);
                uplifts.push({ i, gain, spScore: spE._sp38AvgR2 || 0 });
            }
            uplifts.sort((a, b) => (b.gain - a.gain) || (b.spScore - a.spScore));
            const topCandIdx = uplifts.slice(0, Math.min(n, n >= 14 ? 5 : 6)).map(u => u.i);

            const subsets = [];
            for (let a = 0; a < topCandIdx.length; a++) {
                subsets.push([topCandIdx[a]]);
            }
            if (uMax >= 2) {
                for (let a = 0; a < topCandIdx.length; a++) {
                    for (let b = a + 1; b < topCandIdx.length; b++) {
                        subsets.push([topCandIdx[a], topCandIdx[b]]);
                    }
                }
            }

            const fastScored = [];
            for (let si = 0; si < subsets.length; si++) {
                const idxSet = subsets[si];
                const trial = normFast.slice();
                for (let k = 0; k < idxSet.length; k++) trial[idxSet[k]] = spFast[idxSet[k]];
                const ord = exactBitmaskOrderTier1(trial, envParams, bossTables);
                fastScored.push({ idxSet, trial, score: ord.score });
            }
            fastScored.sort((a, b) => b.score - a.score);
            const runLim = Math.min(maxSubsetsToTest, fastScored.length);
            for (let ri = 0; ri < runLim; ri++) {
                const picked = fastScored[ri];
                const ordered = exactOrdFn(picked.trial, picked.idxSet);
                if (ordered && ordered.length > 0) {
                    const sc = Number(ordered._optExpectedScore || 0);
                    if (!bestOrderSeq || sc > bestOptScore) {
                        bestOptScore = sc;
                        bestOrderSeq = ordered;
                    }
                }
            }
        };

        if (onProgress) onProgress(0, actualTargetTeams + 2);
        await yieldEventLoop();
        lastYieldTime = getNow();

        if (actualTargetTeams === 1) {
            // 單隊極簡路徑：直接以 Tier-2 精確物理評估前 12 名（含算力支援比較）
            const topSingle = candidateRots.slice(0, Math.min(12, candidateRots.length));
            for (let si = 0; si < topSingle.length; si++) {
                const rawEntry = toRawTeamEntry(topSingle[si]);
                const ordered = findBestTeamOrder([rawEntry], fastAutoEnv, {
                    sharedTransCaches: sharedOrderTransCaches,
                    preparedVariantCache: sharedVariantCache,
                    returnScoreMeta: true,
                    preserveRuntimeCache: true
                });
                const sc = Number(ordered._optExpectedScore || 0);
                tier2OrderedList.push(ordered);
                if (!bestOrderSeq || sc > bestOptScore) {
                    bestOptScore = sc;
                    bestOrderSeq = ordered;
                }
                if (canUseComputeSupport && getIdleLimited5ForSeq([rawEntry]).length >= 3) {
                    const spOrd = findBestTeamOrder([cloneRawWithSp38(rawEntry)], fastAutoEnv, {
                        sharedTransCaches: sharedOrderTransCaches,
                        preparedVariantCache: sharedVariantCache,
                        returnScoreMeta: true,
                        preserveRuntimeCache: true
                    });
                    const spSc = Number(spOrd._optExpectedScore || 0);
                    tier2OrderedList.push(spOrd);
                    if (spSc > bestOptScore) {
                        bestOptScore = spSc;
                        bestOrderSeq = spOrd;
                    }
                }
            }
            if (onProgress) onProgress(actualTargetTeams + 2, actualTargetTeams + 2);
        } else {
            // Stage 1：波次耦合拉格朗日對偶 + 精確 Branch-and-Bound 種子生成
            const dualRes = solveLagrangianDualAndBnB(candidateRots, MAX_CHARS, maxUsesById, actualTargetTeams, 6);

            // Stage 2：對偶引導波次束搜索（Tier-1 校準 Fast-LUT + 64-bit Zobrist）
            const beamRes = await runDualGuidedBeamTier1(
                candidateRots,
                MAX_CHARS,
                maxUsesById,
                actualTargetTeams,
                envParams,
                bossTables,
                dualRes,
                twConfig,
                onProgress,
                maybeYield
            );
            // deep 模式嵌套標準包絡種子（確保 deep 的候選集合超集覆蓋 standard）
            let stdEnvelopeBeamRes = null;
            if (searchDepth === 'deep') {
                stdEnvelopeBeamRes = await runDualGuidedBeamTier1(
                    candidateRots,
                    MAX_CHARS,
                    maxUsesById,
                    actualTargetTeams,
                    envParams,
                    bossTables,
                    dualRes,
                    { beamWidth: 160, expandLimit: 210, keepBeamSeeds: 6 },
                    null,
                    maybeYield
                );
            }

            // Stage 3：多維種子精確狀壓重排 + 增廣大鄰域搜索 (Augmenting-Path LNS)
            const rawSeeds = [];
            for (let i = 0; i < dualRes.topSets.length; i++) rawSeeds.push({ seq: dualRes.topSets[i].seq, src: 'dual' });
            for (let i = 0; i < beamRes.topBeamSeqs.length; i++) rawSeeds.push({ seq: beamRes.topBeamSeqs[i].seq, src: 'beam' });
            if (beamRes.bestGlobalSeq && beamRes.bestGlobalSeq.length > 0) {
                rawSeeds.push({ seq: beamRes.bestGlobalSeq, src: 'beam_best' });
            }
            if (stdEnvelopeBeamRes) {
                for (let i = 0; i < stdEnvelopeBeamRes.topBeamSeqs.length; i++) rawSeeds.push({ seq: stdEnvelopeBeamRes.topBeamSeqs[i].seq, src: 'beam_std_env' });
                if (stdEnvelopeBeamRes.bestGlobalSeq && stdEnvelopeBeamRes.bestGlobalSeq.length > 0) {
                    rawSeeds.push({ seq: stdEnvelopeBeamRes.bestGlobalSeq, src: 'beam_std_best' });
                }
            }
            if (rawSeeds.length === 0) {
                rawSeeds.push({ seq: [candidateRots[0]], src: 'fallback' });
            }

            const orderedSeeds = [];
            const seenSeedSig = new Set();
            for (let i = 0; i < rawSeeds.length; i++) {
                const ord = exactBitmaskOrderTier1(rawSeeds[i].seq, envParams, bossTables);
                if (!ord.order || ord.order.length === 0) continue;
                const sig = ord.order.map(c => c.rotId).sort().join('|');
                if (seenSeedSig.has(sig)) continue;
                seenSeedSig.add(sig);
                orderedSeeds.push({ seq: ord.order, score: ord.score, src: rawSeeds[i].src });
            }
            orderedSeeds.sort((a, b) => b.score - a.score);
            if (orderedSeeds.length > 0) bestFallbackScore = orderedSeeds[0].score;

            const getTripleKeyOfEntry = (t) => {
                const i1 = t.c1_id !== undefined ? t.c1_id : (charToIndex[t.c1] !== undefined ? charToIndex[t.c1] : -1);
                const i2 = t.c2_id !== undefined ? t.c2_id : (t.c2 && charToIndex[t.c2] !== undefined ? charToIndex[t.c2] : -1);
                const i3 = t.c3_id !== undefined ? t.c3_id : (t.c3 && charToIndex[t.c3] !== undefined ? charToIndex[t.c3] : -1);
                const [u0, u1, u2] = sortedTeamCharIds(i1, i2, i3);
                return `${u0},${u1},${u2}`;
            };
            const getTripleSetSig = (seq) => seq.map(getTripleKeyOfEntry).sort().join('|');

            const lnsCount = Math.min(twConfig.lnsSeeds, orderedSeeds.length);
            const lnsSeedIndices = [];
            for (let i = 0; i < lnsCount; i++) lnsSeedIndices.push(i);
            if (stdEnvelopeBeamRes) {
                const hasEnvSeed = lnsSeedIndices.some(idx => {
                    const s = orderedSeeds[idx]?.src;
                    return s === 'beam_std_best' || s === 'beam_std_env';
                });
                if (!hasEnvSeed) {
                    const envIdx = orderedSeeds.findIndex(o => o.src === 'beam_std_best' || o.src === 'beam_std_env');
                    if (envIdx >= 0) lnsSeedIndices.push(envIdx);
                }
            }
            const lnsDeadlinePerSeed = Math.max(40, twConfig.lnsMs / Math.max(1, lnsSeedIndices.length));
            const tier2Pool = [];
            const seenTripleSetSig = new Set();
            const pushTier2Seed = (seq) => {
                if (!seq || seq.length === 0) return;
                const sig = getTripleSetSig(seq);
                if (seenTripleSetSig.has(sig)) return;
                seenTripleSetSig.add(sig);
                tier2Pool.push(seq);
            };

            const polished = [];
            for (let li = 0; li < lnsSeedIndices.length; li++) {
                const seedIdx = lnsSeedIndices[li];
                const lnsRes = runAugmentingLNSTier1(
                    orderedSeeds[seedIdx].seq,
                    candidateRots,
                    MAX_CHARS,
                    maxUsesById,
                    envParams,
                    bossTables,
                    3,
                    getNow() + lnsDeadlinePerSeed,
                    dualRes.lambda
                );
                polished.push(lnsRes);
                await maybeYield();
            }
            polished.sort((a, b) => b.score - a.score);
            // 1. Top LNS-polished unique triple-sets
            for (let i = 0; i < polished.length && tier2Pool.length < twConfig.tier2Seeds; i++) {
                pushTier2Seed(polished[i].seq);
            }
            // 2. Top unpolished global Lagrangian B&B unique triple-sets
            for (let i = 0; i < dualRes.topSets.length && tier2Pool.length < twConfig.tier2Seeds; i++) {
                pushTier2Seed(dualRes.topSets[i].seq);
            }
            // 3. Top unpolished Beam unique triple-sets
            for (let i = 0; i < beamRes.topBeamSeqs.length && tier2Pool.length < twConfig.tier2Seeds; i++) {
                pushTier2Seed(beamRes.topBeamSeqs[i].seq);
            }
            if (stdEnvelopeBeamRes) {
                if (stdEnvelopeBeamRes.bestGlobalSeq && stdEnvelopeBeamRes.bestGlobalSeq.length > 0) {
                    pushTier2Seed(stdEnvelopeBeamRes.bestGlobalSeq);
                }
                for (let i = 0; i < Math.min(3, stdEnvelopeBeamRes.topBeamSeqs.length); i++) {
                    pushTier2Seed(stdEnvelopeBeamRes.topBeamSeqs[i].seq);
                }
            }
            for (let i = 0; i < orderedSeeds.length && tier2Pool.length < twConfig.tier2Seeds; i++) {
                pushTier2Seed(orderedSeeds[i].seq);
            }

            // Tail-Aware 選隊種子：依據使用者選定之暴擊分位 (5% / 3% / 0.3%) 加權上尾潛力重新搜尋候選陣容
            const tailCandidateRots = candidateRots.map(c => ({
                ...c,
                _origCandRef: c,
                _avgWaveFastScore: (c._avgWaveFastScore || 0) * (c._upperTailMult || 1)
            }));
            const tailDual = solveLagrangianDualAndBnB(tailCandidateRots, MAX_CHARS, maxUsesById, actualTargetTeams, 4);
            for (let ti = 0; ti < Math.min(3, tailDual.topSets.length); ti++) {
                pushTier2Seed(tailDual.topSets[ti].seq.map(x => x._origCandRef || x));
            }
            const tailBeamW = searchDepth === 'fast' ? 36 : (searchDepth === 'deep' ? 80 : 56);
            const tailBeamRes = await runDualGuidedBeamTier1(
                tailCandidateRots,
                MAX_CHARS,
                maxUsesById,
                actualTargetTeams,
                envParams,
                bossTables,
                tailDual,
                { beamWidth: tailBeamW, expandLimit: tailCandidateRots.length, keepBeamSeeds: 3 },
                null,
                maybeYield
            );
            for (let ti = 0; ti < Math.min(2, tailBeamRes.topBeamSeqs.length); ti++) {
                pushTier2Seed(tailBeamRes.topBeamSeqs[ti].seq.map(x => x._origCandRef || x));
            }

            // 更新角色邊際價值表（結合拉格朗日對偶影子價格與單隊最高貢獻）
            if (canUseComputeSupport) {
                const nextRankMap = new Map();
                for (let li = 0; li < eligibleOwnedLimited5.length; li++) {
                    const ch = eligibleOwnedLimited5[li];
                    const cid = charToIndex[ch];
                    const lam = cid !== undefined ? (dualRes.lambda?.[cid] || 0) : 0;
                    const standalone = charBestTeamScore.get(ch) || 0;
                    nextRankMap.set(ch, lam * 100 + standalone);
                }
                charRankValueMap = nextRankMap;

                // Regime B（主動棄置搜尋）：當最佳陣容閒置限定五星 < min(6, 3*floor(L/3)) 時，
                // 主動保留 3 或 6 名低影子價格限定五星，嘗試替換為四星/常駐五星/主角/雙耐輔助或犧牲弱隊換取 buff_38 (+45%)
                const maxTargetReserve = Math.min(6, 3 * Math.floor(eligibleOwnedLimited5.length / 3));
                let bestRegimeAIdle = 0;
                for (let pi = 0; pi < tier2Pool.length; pi++) {
                    const idleN = getIdleLimited5ForSeq(tier2Pool[pi]).length;
                    if (idleN > bestRegimeAIdle) bestRegimeAIdle = idleN;
                }
                const rankedLimitedAsc = [...eligibleOwnedLimited5].sort((a, b) => (charRankValueMap.get(a) ?? 0) - (charRankValueMap.get(b) ?? 0));
                const spResBeamW = searchDepth === 'fast' ? 32 : (searchDepth === 'deep' ? 72 : 48);
                const spResExpand = searchDepth === 'fast' ? 90 : (searchDepth === 'deep' ? 160 : 120);
                const spResKeep = searchDepth === 'fast' ? 2 : (searchDepth === 'deep' ? 4 : 3);
                const regimeBSeeds = [];
                const baseLen = tier2Pool.length > 0 ? tier2Pool[0].length : actualTargetTeams;
                for (const rCount of [3, 6]) {
                    if (rCount > maxTargetReserve || rCount <= bestRegimeAIdle) continue;
                    const trialMaxUses = new Uint8Array(maxUsesById);
                    let lockedTotal = 0;
                    for (let li = 0; li < rCount; li++) {
                        const cid = charToIndex[rankedLimitedAsc[li]];
                        if (cid !== undefined && trialMaxUses[cid] > 0) {
                            lockedTotal += trialMaxUses[cid];
                            trialMaxUses[cid] = 0;
                        }
                    }
                    const remDeploy = totalDeployments - lockedTotal;
                    const effectiveCap = Math.min(actualTargetTeams, Math.floor(remDeploy / 3));
                    if (effectiveCap >= 1) {
                        const subDual = solveLagrangianDualAndBnB(candidateRots, MAX_CHARS, trialMaxUses, effectiveCap, 3);
                        const subBeam = await runDualGuidedBeamTier1(
                            candidateRots,
                            MAX_CHARS,
                            trialMaxUses,
                            effectiveCap,
                            envParams,
                            bossTables,
                            subDual,
                            { beamWidth: spResBeamW, expandLimit: spResExpand, keepBeamSeeds: spResKeep },
                            null,
                            maybeYield
                        );
                        for (let si = 0; si < subDual.topSets.length && si < 2; si++) regimeBSeeds.push(subDual.topSets[si].seq);
                        for (let si = 0; si < subBeam.topBeamSeqs.length && si < 2; si++) regimeBSeeds.push(subBeam.topBeamSeqs[si].seq);
                    }
                    const kBase = Math.min(effectiveCap, baseLen);
                    if (kBase >= 1 && kBase < effectiveCap) {
                        const baseDual = solveLagrangianDualAndBnB(candidateRots, MAX_CHARS, trialMaxUses, kBase, 2);
                        for (let si = 0; si < baseDual.topSets.length && si < 2; si++) regimeBSeeds.push(baseDual.topSets[si].seq);
                    }
                    // 緊盒犧牲隊伍分支 (Team-Sacrifice)：少上 1~2 隊以騰出限定五星
                    const kSac = Math.max(1, kBase - Math.floor(rCount / 3));
                    if (kSac >= 1 && kSac < kBase) {
                        const sacDual = solveLagrangianDualAndBnB(candidateRots, MAX_CHARS, trialMaxUses, kSac, 2);
                        for (let si = 0; si < sacDual.topSets.length && si < 2; si++) regimeBSeeds.push(sacDual.topSets[si].seq);
                    }
                }
                // 直接弱隊截斷（從最佳常規陣容前兩名移除 1~2 支最低分隊伍，若能額外騰出算力支援次數則納入評估）
                for (let baseIdx = 0; baseIdx < Math.min(2, tier2Pool.length); baseIdx++) {
                    const baseTop = tier2Pool[baseIdx];
                    if (baseTop.length < 2) continue;
                    const baseUses = Math.min(2, Math.floor(getIdleLimited5ForSeq(baseTop).length / 3));
                    const byLowScore = baseTop
                        .map((item, idx) => ({ item, idx, sc: item._exactR2Score || item._avgWaveFastScore || 0 }))
                        .sort((a, b) => a.sc - b.sc);
                    for (const dropN of [1, 2]) {
                        if (baseTop.length - dropN < 1) continue;
                        const dropSet = new Set(byLowScore.slice(0, dropN).map(x => x.idx));
                        const truncated = baseTop.filter((_, idx) => !dropSet.has(idx));
                        const truncUses = Math.min(2, Math.floor(getIdleLimited5ForSeq(truncated).length / 3));
                        if (truncUses > baseUses) regimeBSeeds.push(truncated);
                    }
                }
                for (let ri = 0; ri < regimeBSeeds.length; ri++) {
                    pushTier2Seed(regimeBSeeds[ri]);
                }
            }

            if (onProgress) onProgress(actualTargetTeams + 1, actualTargetTeams + 2);
            await maybeYield();

            // Stage 4：Tier-2 100% 精確物理聯合最佳化（同三人組排軸 + 矩陣 Buff + 順序）+ 精確 1/2-Swap
            const getPreparedForSlot = (entry) => {
                const effBuff = entry.forcedMatrixBuffId
                    || (autoEnv.matrixBuffId !== 'auto' ? autoEnv.matrixBuffId : (entry.matrixBuffId || null));
                const cacheKey = `${entry.rotId}::${effBuff || 'auto'}`;
                let prep = sharedVariantCache.get(cacheKey);
                if (!prep) {
                    const grpKey = `grp::${entry.rotId}::${entry.forcedMatrixBuffId || ''}::${entry._reverseScale || 1}`;
                    const grp = sharedVariantCache.get(grpKey);
                    if (grp) {
                        prep = grp.allVariants.find(v => v.matrixBuffId === effBuff) || grp.paretoVariants[0];
                    }
                    if (!prep) {
                        prep = buildPreparedSimVariant(entry, fastAutoEnv, effBuff);
                    }
                    sharedVariantCache.set(cacheKey, prep);
                }
                return prep;
            };

            const initialHpExact = bossTables.maxHp[1 * 6 + 1];
            const simExactFromPrefix = (prefixSt, preparedTail) => {
                let r = prefixSt.r, idx = prefixSt.idx, hp = prefixSt.hp, sc = prefixSt.score;
                for (let k = 0; k < preparedTail.length; k++) {
                    const d = simulateTeamStepDelta(r, idx, hp, preparedTail[k], fastAutoEnv, envParams, bossTables);
                    if (!d) continue;
                    sc += d.scoreGained;
                    r = d.r; idx = d.idx; hp = d.hp;
                }
                return sc;
            };
            const buildExactPrefixes = (prepSeq) => {
                const pref = [{ r: 1, idx: 1, hp: initialHpExact, score: 0 }];
                let r = 1, idx = 1, hp = initialHpExact, sc = 0;
                for (let k = 0; k < prepSeq.length; k++) {
                    const d = simulateTeamStepDelta(r, idx, hp, prepSeq[k], fastAutoEnv, envParams, bossTables);
                    if (d) { sc += d.scoreGained; r = d.r; idx = d.idx; hp = d.hp; }
                    pref.push({ r, idx, hp, score: sc });
                }
                return pref;
            };

            const exactRunCache = new Map();
            const runExactOrder = (rawSeed, allowJointVariants = true, forcedSpTag = '') => {
                const useJoint = allowJointVariants && rawSeed.length <= 11;
                const spSig = forcedSpTag || rawSeed.map((t, idx) => (t.forcedMatrixBuffId === 'buff_38' ? `${idx}:${getTripleKeyOfEntry(t)}` : '')).filter(Boolean).join(',');
                const key = `${useJoint ? 'J' : 'S'}:${getTripleSetSig(rawSeed)}::SP=${spSig}`;
                const prev = exactRunCache.get(key);
                if (prev) return prev;

                let extraRotVariantsBySlot = null;
                if (useJoint) {
                    extraRotVariantsBySlot = rawSeed.map((t) => {
                        if (t.forcedMatrixBuffId === 'buff_38') return null;
                        const tk = getTripleKeyOfEntry(t);
                        const alts = byTripleAll.get(tk);
                        if (!alts || alts.length <= 1) return null;
                        return alts.slice(0, twConfig.jointVariantsPerSlot).map(toRawTeamEntry);
                    });
                }
                const stage4BeamLimit = rawSeed.length >= 14
                    ? (searchDepth === 'fast' ? 800 : (searchDepth === 'deep' ? 1600 : 1100))
                    : undefined;
                const ordered = findBestTeamOrder(rawSeed, fastAutoEnv, {
                    sharedTransCaches: sharedOrderTransCaches,
                    preparedVariantCache: sharedVariantCache,
                    returnScoreMeta: true,
                    preserveRuntimeCache: true,
                    extraRotVariantsBySlot,
                    maxVariantsPerSlot: twConfig.jointVariantsPerSlot,
                    beamLimit: stage4BeamLimit
                });
                exactRunCache.set(key, ordered);
                tier2OrderedList.push(ordered);
                return ordered;
            };

            const baseSeedResults = [];
            for (let si = 0; si < tier2Pool.length; si++) {
                const rawSeed = tier2Pool[si].map(toRawTeamEntry);
                const ordered = runExactOrder(rawSeed, true);
                const sc = Number(ordered._optExpectedScore || 0);
                if (!bestOrderSeq || sc > bestOptScore) {
                    bestOptScore = sc;
                    bestOrderSeq = ordered;
                }
                const uMax = canUseComputeSupport
                    ? Math.min(2, Math.floor(getIdleLimited5ForSeq(rawSeed).length / 3))
                    : 0;
                baseSeedResults.push({ idx: si, rawSeed, sc, uMax });
                await maybeYield();
            }

            if (canUseComputeSupport && baseSeedResults.length > 0) {
                const spSeedLimit = searchDepth === 'fast'
                    ? 3
                    : (searchDepth === 'deep'
                        ? (actualTargetTeams >= 14 ? 7 : 10)
                        : (actualTargetTeams >= 14 ? 5 : 7));
                const maxSpSubsets = searchDepth === 'fast'
                    ? (actualTargetTeams >= 14 ? 1 : 2)
                    : (searchDepth === 'deep'
                        ? (actualTargetTeams >= 14 ? 3 : 4)
                        : (actualTargetTeams >= 14 ? 2 : 3));

                const selectedIdx = new Set();
                const selectedForSp = [];
                const pushSpCandidate = (item) => {
                    if (!item || selectedIdx.has(item.idx) || selectedForSp.length >= spSeedLimit) return;
                    selectedIdx.add(item.idx);
                    selectedForSp.push(item);
                };
                const byScore = [...baseSeedResults].sort((a, b) => b.sc - a.sc);
                for (let k = 0; k < Math.min(2, byScore.length); k++) pushSpCandidate(byScore[k]);
                const withSpPotential = baseSeedResults
                    .filter(x => x.uMax >= 1)
                    .sort((a, b) => (b.sc + b.uMax * 3500) - (a.sc + a.uMax * 3500));
                for (let k = 0; k < Math.min(2, withSpPotential.length); k++) pushSpCandidate(withSpPotential[k]);
                for (let k = 0; k < withSpPotential.length && selectedForSp.length < spSeedLimit; k++) {
                    pushSpCandidate(withSpPotential[k]);
                }
                for (let si = 0; si < selectedForSp.length; si++) {
                    const { rawSeed } = selectedForSp[si];
                    pushSp38AllocationsForSeed(rawSeed, (spTrial, idxSet) => {
                        const tag = idxSet.slice().sort((a, b) => a - b).map(i => getTripleKeyOfEntry(spTrial[i])).join('|');
                        return runExactOrder(spTrial, true, tag);
                    }, maxSpSubsets);
                    await maybeYield();
                }
            }

            // 4A (僅 K > 11 fallback)：當無法展開聯合變體狀壓 DP 時執行逐槽精修
            if (bestOrderSeq && bestOrderSeq.length > 11) {
                let seq = bestOrderSeq.map(x => ({ ...x }));
                let prepSeq = seq.map(getPreparedForSlot);
                let prefixes = buildExactPrefixes(prepSeq);
                let curScore = prefixes[seq.length].score;
                let changed = false;
                for (let slot = 0; slot < seq.length; slot++) {
                    const alts = byTripleAll.get(getTripleKeyOfEntry(seq[slot]));
                    if (!alts || alts.length <= 1) continue;
                    const tailAfter = prepSeq.slice(slot + 1);
                    let bestAlt = null, bestAltPrep = null, bestS = curScore + 1.0;
                    for (let ai = 0; ai < Math.min(5, alts.length); ai++) {
                        if (alts[ai].rotId === seq[slot].rotId) continue;
                        const altPrep = getPreparedForSlot(toRawTeamEntry(alts[ai]));
                        const sc = simExactFromPrefix(prefixes[slot], [altPrep, ...tailAfter]);
                        if (sc > bestS) { bestS = sc; bestAlt = alts[ai]; bestAltPrep = altPrep; }
                    }
                    if (bestAlt) {
                        seq[slot] = toRawTeamEntry(bestAlt);
                        prepSeq[slot] = bestAltPrep;
                        prefixes = buildExactPrefixes(prepSeq);
                        curScore = prefixes[seq.length].score;
                        changed = true;
                    }
                }
                if (changed) {
                    const reordered = runExactOrder(seq, false);
                    const rSc = Number(reordered._optExpectedScore || 0);
                    if (rSc > bestOptScore) { bestOptScore = rSc; bestOrderSeq = reordered; }
                }
            }

            // 4B. 精確 1-Swap（含跨槽重排）+ 雙向精確 2-Swap（standard / deep）
            if (bestOrderSeq && bestOrderSeq.length > 0 && candidateRots.length > bestOrderSeq.length) {
                const countSeqUses = (seqArr, skipA = -1, skipB = -1) => {
                    const u = new Uint8Array(MAX_CHARS);
                    for (let k = 0; k < seqArr.length; k++) {
                        if (k === skipA || k === skipB) continue;
                        const t = seqArr[k];
                        const i1 = charToIndex[t.c1] ?? -1;
                        const i2 = t.c2 ? (charToIndex[t.c2] ?? -1) : -1;
                        const i3 = t.c3 ? (charToIndex[t.c3] ?? -1) : -1;
                        if (i1 !== -1) u[i1]++;
                        if (i2 !== -1) u[i2]++;
                        if (i3 !== -1) u[i3]++;
                    }
                    return u;
                };
                const exactSwapDeadline = getNow() + twConfig.exactSwapMs;
                const candByExact = [...candidateRots].sort((a, b) =>
                    ((b._exactR2Score || b._avgWaveFastScore) - (a._exactR2Score || a._avgWaveFastScore))
                );

                const runExactPolishOnSeq = (seedSeq, allow2Swap) => {
                    let lsSeq = seedSeq.map(x => ({ ...x }));
                    let lsPrep = lsSeq.map(getPreparedForSlot);
                    let lsPrefixes = buildExactPrefixes(lsPrep);
                    let lsScore = lsPrefixes[lsSeq.length].score;
                    let changed = false;

                    // 1-Swap + Cross-Slot Relocation
                    for (let i = 0; i < lsSeq.length && getNow() < exactSwapDeadline; i++) {
                        const uses = countSeqUses(lsSeq, i, -1);
                        const tailAfter = lsPrep.slice(i + 1);
                        const withoutI = lsPrep.filter((_, idx) => idx !== i);
                        let bestCand = null, bestCandPrep = null, bestPos = i, bestS = lsScore + 1.0;
                        let relocTested = 0;

                        const checkLim = Math.min(80, candByExact.length);
                        for (let ci = 0; ci < checkLim && getNow() < exactSwapDeadline; ci++) {
                            const cand = candByExact[ci];
                            if (cand.rotId === lsSeq[i].rotId) continue;
                            if (uses[cand.c1_id] >= maxUsesById[cand.c1_id]) continue;
                            if (cand.c2_id !== -1 && uses[cand.c2_id] >= maxUsesById[cand.c2_id]) continue;
                            if (cand.c3_id !== -1 && uses[cand.c3_id] >= maxUsesById[cand.c3_id]) continue;

                            const candPrep = getPreparedForSlot(cand);
                            const sc = simExactFromPrefix(lsPrefixes[i], [candPrep, ...tailAfter]);
                            if (sc > bestS) {
                                bestS = sc; bestCand = cand; bestCandPrep = candPrep; bestPos = i;
                            }
                            if (relocTested < 12 && lsSeq.length > 1) {
                                relocTested++;
                                for (let pos = 0; pos < lsSeq.length; pos++) {
                                    if (pos === i) continue;
                                    const sIdx = Math.min(i, pos);
                                    const trial = [];
                                    for (let k = sIdx; k < lsSeq.length; k++) {
                                        trial.push(k === pos ? candPrep : withoutI[k < pos ? k : k - 1]);
                                    }
                                    const scPos = simExactFromPrefix(lsPrefixes[sIdx], trial);
                                    if (scPos > bestS) {
                                        bestS = scPos; bestCand = cand; bestCandPrep = candPrep; bestPos = pos;
                                    }
                                }
                            }
                        }
                        if (bestCand) {
                            const nextSeq = lsSeq.filter((_, idx) => idx !== i);
                            nextSeq.splice(bestPos, 0, toRawTeamEntry(bestCand));
                            const nextPrep = withoutI.slice();
                            nextPrep.splice(bestPos, 0, bestCandPrep);
                            lsSeq = nextSeq;
                            lsPrep = nextPrep;
                            lsPrefixes = buildExactPrefixes(lsPrep);
                            lsScore = lsPrefixes[lsSeq.length].score;
                            changed = true;
                        }
                    }

                    // Exact Bidirectional 2-Swap (standard / deep)
                    if (allow2Swap && lsSeq.length >= 2 && getNow() < exactSwapDeadline) {
                        const pool2 = candByExact.slice(0, Math.min(25, candByExact.length));
                        outerExact2:
                        for (let i = 0; i < lsSeq.length; i++) {
                            for (let j = i + 1; j < lsSeq.length; j++) {
                                if (getNow() >= exactSwapDeadline) break outerExact2;
                                const u = countSeqUses(lsSeq, i, j);
                                const feas = [];
                                for (let pi = 0; pi < pool2.length; pi++) {
                                    const c = pool2[pi];
                                    if (u[c.c1_id] >= maxUsesById[c.c1_id]) continue;
                                    if (c.c2_id !== -1 && u[c.c2_id] >= maxUsesById[c.c2_id]) continue;
                                    if (c.c3_id !== -1 && u[c.c3_id] >= maxUsesById[c.c3_id]) continue;
                                    feas.push(c);
                                }
                                const midTail = lsPrep.slice(i + 1, j);
                                const endTail = lsPrep.slice(j + 1);
                                let bestPair = null, bestPairPrep = null, bestS = lsScore + 5.0;
                                const lim = Math.min(12, feas.length);
                                for (let a = 0; a < lim && getNow() < exactSwapDeadline; a++) {
                                    const ca = feas[a];
                                    u[ca.c1_id]++;
                                    if (ca.c2_id !== -1) u[ca.c2_id]++;
                                    if (ca.c3_id !== -1) u[ca.c3_id]++;
                                    const pa = getPreparedForSlot(ca);
                                    for (let b = a; b < lim; b++) {
                                        const cb = feas[b];
                                        if (u[cb.c1_id] >= maxUsesById[cb.c1_id]) continue;
                                        if (cb.c2_id !== -1 && u[cb.c2_id] >= maxUsesById[cb.c2_id]) continue;
                                        if (cb.c3_id !== -1 && u[cb.c3_id] >= maxUsesById[cb.c3_id]) continue;
                                        const pb = getPreparedForSlot(cb);
                                        const s1 = simExactFromPrefix(lsPrefixes[i], [pa, ...midTail, pb, ...endTail]);
                                        if (s1 > bestS) { bestS = s1; bestPair = [ca, cb]; bestPairPrep = [pa, pb]; }
                                        if (ca !== cb) {
                                            const s2 = simExactFromPrefix(lsPrefixes[i], [pb, ...midTail, pa, ...endTail]);
                                            if (s2 > bestS) { bestS = s2; bestPair = [cb, ca]; bestPairPrep = [pb, pa]; }
                                        }
                                    }
                                    u[ca.c1_id]--;
                                    if (ca.c2_id !== -1) u[ca.c2_id]--;
                                    if (ca.c3_id !== -1) u[ca.c3_id]--;
                                }
                                if (bestPair) {
                                    lsSeq[i] = toRawTeamEntry(bestPair[0]);
                                    lsSeq[j] = toRawTeamEntry(bestPair[1]);
                                    lsPrep[i] = bestPairPrep[0];
                                    lsPrep[j] = bestPairPrep[1];
                                    lsPrefixes = buildExactPrefixes(lsPrep);
                                    lsScore = lsPrefixes[lsSeq.length].score;
                                    changed = true;
                                }
                            }
                        }
                    }

                    if (changed) {
                        const reordered = runExactOrder(lsSeq, true);
                        const rSc = Number(reordered._optExpectedScore || 0);
                        if (rSc >= bestOptScore - 1e-6) {
                            bestOrderSeq = reordered;
                            bestOptScore = rSc;
                        }
                    }
                };

                const allow2 = searchDepth !== 'fast';
                runExactPolishOnSeq(bestOrderSeq, allow2);
                // Also run quick 1-swap polish on #2 distinct candidate in standard / deep
                if (allow2 && getNow() < exactSwapDeadline) {
                    const sortedT2 = [...tier2OrderedList].sort((a, b) => Number(b._optExpectedScore || 0) - Number(a._optExpectedScore || 0));
                    const topSig = getTripleSetSig(bestOrderSeq);
                    const runnerUp = sortedT2.find(s => getTripleSetSig(s) !== topSig);
                    if (runnerUp) {
                        await maybeYield();
                        runExactPolishOnSeq(runnerUp, false);
                    }
                }
            }
            if (onProgress) onProgress(actualTargetTeams + 2, actualTargetTeams + 2);
        }

        // 4C. 雙目標對齊重排：同步產出「最高分 (max, P95)」與「最高中位 (balanced, 0.90*P50 + 0.05*P5 + 0.05*P95)」兩套完整方案
        const optObjective = env?.optObjective === 'max' ? 'max' : 'balanced';
        const makeIsBetterObj = (objMode) => (candVr, bestVr) => {
            if (!bestVr) return true;
            const cMax = candVr.finalScoreMax || 0, cMed = candVr.finalScoreMedian || 0, cMin = candVr.finalScoreMin || 0;
            const bMax = bestVr.finalScoreMax || 0, bMed = bestVr.finalScoreMedian || 0, bMin = bestVr.finalScoreMin || 0;
            if (objMode === 'max') {
                if (cMax > bMax + 1e-6) return true;
                if (Math.abs(cMax - bMax) <= 1e-6 && cMed > bMed + 1e-6) return true;
                return false;
            }
            const cBal = 0.90 * cMed + 0.05 * cMin + 0.05 * cMax;
            const bBal = 0.90 * bMed + 0.05 * bMin + 0.05 * bMax;
            if (cBal > bBal + 1e-6) return true;
            if (Math.abs(cBal - bBal) <= 1e-6) {
                if (cMed > bMed + 1e-6) return true;
                if (Math.abs(cMed - bMed) <= 1e-6 && cMin > bMin + 1e-6) return true;
                if (Math.abs(cMed - bMed) <= 1e-6 && Math.abs(cMin - bMin) <= 1e-6 && cMax > bMax + 1e-6) return true;
            }
            return false;
        };

        const dedupOrdered = [];
        const seenOrdSig = new Set();
        tier2OrderedList.sort((a, b) => Number(b._optExpectedScore || 0) - Number(a._optExpectedScore || 0));
        for (let i = 0; i < tier2OrderedList.length; i++) {
            const ordSeq = tier2OrderedList[i];
            if (!ordSeq || ordSeq.length === 0) continue;
            const sig = ordSeq.map(x => `${x.rotId}::${x.forcedMatrixBuffId || x.matrixBuffId || 'auto'}`).join('>');
            if (seenOrdSig.has(sig)) continue;
            seenOrdSig.add(sig);
            dedupOrdered.push(ordSeq);
        }

        const scoreOnlyEnv = { ...fastAutoEnv, _scoreOnly: true, _chainedStepCache: new Map() };
        const fallbackSeq = bestOrderSeq || (dedupOrdered[0] || [toRawTeamEntry(candidateRots[0])]);
        const evaluatedCands = [];
        if (dedupOrdered.length > 0 && twConfig.rerankCount > 0) {
            const rerankLim = Math.min(Math.max(twConfig.rerankCount, canUseComputeSupport ? twConfig.rerankCount + (searchDepth === 'deep' ? 12 : 8) : twConfig.rerankCount), dedupOrdered.length);
            const rerankPool = [];
            const pickedIdx = new Set();
            const tripleSetCount = new Map();
            // Pass 1: diversify by triple-set signature (max 2 variants per distinct team set)
            for (let i = 0; i < dedupOrdered.length && rerankPool.length < rerankLim; i++) {
                const ordSeq = dedupOrdered[i];
                const tsKey = ordSeq.map(t => {
                    const i1 = t.c1_id !== undefined ? t.c1_id : (charToIndex[t.c1] !== undefined ? charToIndex[t.c1] : -1);
                    const i2 = t.c2_id !== undefined ? t.c2_id : (t.c2 && charToIndex[t.c2] !== undefined ? charToIndex[t.c2] : -1);
                    const i3 = t.c3_id !== undefined ? t.c3_id : (t.c3 && charToIndex[t.c3] !== undefined ? charToIndex[t.c3] : -1);
                    const [u0, u1, u2] = sortedTeamCharIds(i1, i2, i3);
                    return `${u0},${u1},${u2}`;
                }).sort().join('|');
                const cnt = tripleSetCount.get(tsKey) || 0;
                if (cnt >= 2) continue;
                tripleSetCount.set(tsKey, cnt + 1);
                rerankPool.push(ordSeq);
                pickedIdx.add(i);
            }
            // Pass 2: backfill remaining quota in rank order
            for (let i = 0; i < dedupOrdered.length && rerankPool.length < rerankLim; i++) {
                if (pickedIdx.has(i)) continue;
                rerankPool.push(dedupOrdered[i]);
            }
            for (let i = 0; i < rerankPool.length; i++) {
                const candSeq = rerankPool[i];
                const vr = simulateLineupMedianChained(candSeq, scoreOnlyEnv);
                evaluatedCands.push({ seq: candSeq, vr });
            }
        } else if (fallbackSeq.length > 0) {
            evaluatedCands.push({ seq: fallbackSeq, vr: simulateLineupMedianChained(fallbackSeq, scoreOnlyEnv) });
        }

        const polishForObjective = (objMode) => {
            const isBetter = makeIsBetterObj(objMode);
            const ranked = evaluatedCands.slice().sort((a, b) => (isBetter(a.vr, b.vr) ? -1 : (isBetter(b.vr, a.vr) ? 1 : 0)));
            let fSeq = ranked[0]?.seq || fallbackSeq;
            let fVr = ranked[0]?.vr || null;
            const polishTopN = searchDepth === 'fast' ? 1 : (searchDepth === 'deep' ? 3 : 2);
            const polishCount = Math.min(polishTopN, ranked.length);
            for (let pi = 0; pi < polishCount; pi++) {
                let curSeq = ranked[pi].seq;
                let curVr = ranked[pi].vr;

                // 相鄰順序目標精修
                if (curSeq.length >= 2) {
                    for (let i = 0; i < curSeq.length - 1; i++) {
                        const trial = curSeq.slice();
                        const tmp = trial[i];
                        trial[i] = trial[i + 1];
                        trial[i + 1] = tmp;
                        const vr = simulateLineupMedianChained(trial, scoreOnlyEnv);
                        if (isBetter(vr, curVr)) {
                            curVr = vr;
                            curSeq = trial;
                        }
                    }
                }

                // 算力支援 buff_38 槽位轉移精修（在相同隊伍組合下搬移算力支援名額給最有利波次/隊伍）
                if (canUseComputeSupport && curSeq.length >= 2) {
                    const spIndices = [];
                    for (let si = 0; si < curSeq.length; si++) {
                        if (curSeq[si].forcedMatrixBuffId === 'buff_38' || curSeq[si].matrixBuffId === 'buff_38') spIndices.push(si);
                    }
                    if (spIndices.length > 0) {
                        for (let si = 0; si < spIndices.length; si++) {
                            const fromIdx = spIndices[si];
                            for (let toIdx = 0; toIdx < curSeq.length; toIdx++) {
                                if (toIdx === fromIdx || curSeq[toIdx].forcedMatrixBuffId === 'buff_38' || curSeq[toIdx].matrixBuffId === 'buff_38') continue;
                                const trial = curSeq.slice();
                                const demotedRaw = toRawTeamEntry(trial[fromIdx]);
                                demotedRaw.forcedMatrixBuffId = null;
                                demotedRaw.matrixBuffId = null;
                                demotedRaw._preResolved = null;
                                demotedRaw._preResolvedBuffId = null;
                                demotedRaw._preResolvedForcedBuffId = null;
                                trial[fromIdx] = demotedRaw;
                                trial[toIdx] = cloneRawWithSp38(trial[toIdx]);
                                const vr = simulateLineupMedianChained(trial, scoreOnlyEnv);
                                if (isBetter(vr, curVr)) {
                                    curVr = vr;
                                    curSeq = trial;
                                    spIndices[si] = toIdx;
                                    break;
                                }
                            }
                        }
                    }
                }

                // 雙目標同三人組排軸精修（max 衝刺上限 / balanced 衝刺最高 P50 中位數）
                if ((objMode === 'max' || objMode === 'balanced') && searchDepth !== 'fast' && curSeq.length <= 24) {
                    let maxEvalLeft = 8;
                    for (let slot = 0; slot < curSeq.length && maxEvalLeft > 0; slot++) {
                        const tEntry = curSeq[slot];
                        const isSpSlot = tEntry.forcedMatrixBuffId === 'buff_38' || tEntry.matrixBuffId === 'buff_38';
                        const id1 = charToIndex[tEntry.c1] !== undefined ? charToIndex[tEntry.c1] : -1;
                        const id2 = tEntry.c2 ? (charToIndex[tEntry.c2] !== undefined ? charToIndex[tEntry.c2] : -1) : -1;
                        const id3 = tEntry.c3 ? (charToIndex[tEntry.c3] !== undefined ? charToIndex[tEntry.c3] : -1) : -1;
                        const [u0, u1, u2] = sortedTeamCharIds(id1, id2, id3);
                        const alts = byTripleAll.get(`${u0},${u1},${u2}`);
                        if (!alts || alts.length < 2) continue;

                        let testedForSlot = 0;
                        for (let ai = 0; ai < alts.length && testedForSlot < 2 && maxEvalLeft > 0; ai++) {
                            const altCand = alts[ai];
                            if (altCand.rotId === tEntry.rotId) continue;
                            testedForSlot++;
                            maxEvalLeft--;
                            const trial = curSeq.slice();
                            const altRaw = toRawTeamEntry(altCand);
                            if (isSpSlot) {
                                altRaw.forcedMatrixBuffId = 'buff_38';
                                altRaw.matrixBuffId = 'buff_38';
                                altRaw._preResolved = null;
                                altRaw._preResolvedBuffId = null;
                                altRaw._preResolvedForcedBuffId = null;
                            }
                            trial[slot] = altRaw;
                            const vr = simulateLineupMedianChained(trial, scoreOnlyEnv);
                            if (isBetter(vr, curVr)) {
                                curVr = vr;
                                curSeq = trial;
                            }
                        }
                    }
                }

                if (isBetter(curVr, fVr)) {
                    fVr = curVr;
                    fSeq = curSeq;
                }
            }

            // 潔淨全束寬重排核對（與 resimulateCurrentTeams 完全同口徑，確保重排絕不反超自動編隊）
            if (fSeq && fSeq.length >= 2) {
                const cleanOrderInput = fSeq.map(t => {
                    const raw = toRawTeamEntry(t);
                    const forced = t.forcedMatrixBuffId || raw.forcedMatrixBuffId || null;
                    return {
                        ...raw,
                        forcedMatrixBuffId: forced,
                        matrixBuffId: forced || null,
                        _preResolved: null,
                        _preResolvedBuffId: null,
                        _preResolvedWasAuto: false,
                        _preResolvedForcedBuffId: null,
                        _residualCache: new Map()
                    };
                });
                const reordClean = findBestTeamOrder(cleanOrderInput, fastAutoEnv, {
                    sharedTransCaches: sharedOrderTransCaches,
                    preparedVariantCache: sharedVariantCache
                });
                const vrReord = simulateLineupMedianChained(reordClean, scoreOnlyEnv);
                if (isBetter(vrReord, fVr)) {
                    fVr = vrReord;
                    fSeq = reordClean;
                }
            }

            // 目標對齊矩陣 Buff 座標上升精修（不覆蓋 forcedMatrixBuffId / buff_38）
            if (autoEnv.matrixBuffId === 'auto' && fSeq && fSeq.length > 0) {
                const stdBuffs = getMatrixBuffsByVersion(matrixVer);
                let buffChanged = false;
                for (let slot = 0; slot < fSeq.length; slot++) {
                    const curEntry = fSeq[slot];
                    if (!curEntry || curEntry.forcedMatrixBuffId) continue;
                    const curBuffId = curEntry.matrixBuffId || '';
                    const baseRaw = toRawTeamEntry(curEntry);
                    const baseModes = resolveTeamDualModes(baseRaw, { ...fastAutoEnv, matrixBuffId: 'auto' });
                    const ctxBase = buildTeamMatrixContext(baseRaw, fastAutoEnv, baseModes);
                    for (let bi = 0; bi < stdBuffs.length; bi++) {
                        const candBuff = stdBuffs[bi];
                        if (!candBuff || candBuff.id === curBuffId) continue;
                        if (!isTeamEligibleForMatrixBuff(candBuff.id, ctxBase)) continue;
                        const trial = fSeq.slice();
                        trial[slot] = {
                            ...baseRaw,
                            matrixBuffId: candBuff.id,
                            forcedMatrixBuffId: null,
                            _preResolved: null,
                            _preResolvedBuffId: null,
                            _preResolvedWasAuto: false,
                            _preResolvedForcedBuffId: null,
                            _residualCache: new Map()
                        };
                        const vr = simulateLineupMedianChained(trial, scoreOnlyEnv);
                        if (isBetter(vr, fVr)) {
                            fVr = vr;
                            fSeq = trial;
                            buffChanged = true;
                        }
                    }
                }
                if (buffChanged && fSeq.length >= 2) {
                    for (let i = 0; i < fSeq.length - 1; i++) {
                        const trial = fSeq.slice();
                        const tmp = trial[i];
                        trial[i] = trial[i + 1];
                        trial[i + 1] = tmp;
                        const vr = simulateLineupMedianChained(trial, scoreOnlyEnv);
                        if (isBetter(vr, fVr)) {
                            fVr = vr;
                            fSeq = trial;
                        }
                    }
                }
            }
            return { seq: fSeq, vr: fVr };
        };

        const bestMax = polishForObjective('max');
        const bestBalanced = polishForObjective('balanced');
        const isBetterMaxObj = makeIsBetterObj('max');
        const isBetterBalObj = makeIsBetterObj('balanced');
        const finalMaxPick = isBetterMaxObj(bestBalanced.vr, bestMax.vr) ? bestBalanced : bestMax;
        const finalBalPick = isBetterBalObj(bestMax.vr, bestBalanced.vr) ? bestMax : bestBalanced;
        const primaryPick = optObjective === 'max' ? finalMaxPick : finalBalPick;
        const secondaryPick = optObjective === 'max' ? finalBalPick : finalMaxPick;
        const secondaryObj = optObjective === 'max' ? 'balanced' : 'max';

        const buildCleanSeq = (seqArr) => seqArr.map(t => {
            const raw = t._rawRot || rawRotById.get(String(t.rotId || t.id)) || t;
            const forced = t.forcedMatrixBuffId || raw.forcedMatrixBuffId || null;
            return {
                ...raw,
                rotId: String(t.rotId || raw.rotId || raw.id),
                rawDps: raw.dps,
                teamAttr: getCharElement(raw.c1),
                forcedMatrixBuffId: forced,
                matrixBuffId: forced || t.matrixBuffId || null,
                _preResolved: null,
                _residualCache: new Map()
            };
        });
        const seqSigOf = (seqArr) => seqArr.map(t => `${t.rotId}::${t.forcedMatrixBuffId || t.matrixBuffId || 'auto'}`).join('>');

        const finalizePlan = (rawSeq, objMode) => {
            const cleanSeq = buildCleanSeq(rawSeq);
            const ch = simulateLineupMedianChained(cleanSeq, autoEnv);
            const spPlan = buildComputeSupportPlanForLineup(cleanSeq, safeCharMaxUses, autoEnv, charRankValueMap);
            const optTeams = annotateTeamsWithComputeSupport(ch.optimizedTeams, spPlan);
            const reportWithSp = appendComputeSupportToReport(ch.finalTextReport, spPlan);
            const fScore = ch.finalScoreMax || ch.finalScoreMedian || bestOptScore || bestFallbackScore;
            return {
                status: 'success',
                optObjective: objMode,
                optimizedTeams: optTeams,
                computeSupportPlan: spPlan,
                critTailPct: ch.critTailPct,
                finalScoreAllNonCrit: ch.finalScoreAllNonCrit,
                finalScoreP003: ch.finalScoreP003,
                finalScoreP03: ch.finalScoreP03,
                finalScoreMax: ch.finalScoreMax,
                finalScoreMedian: ch.finalScoreMedian,
                finalScoreMin: ch.finalScoreMin,
                finalScoreP97: ch.finalScoreP97,
                finalScoreP997: ch.finalScoreP997,
                finalScoreAllCrit: ch.finalScoreAllCrit,
                finalTextReport: reportWithSp,
                globalTraceMax: ch.globalTraceMax,
                globalTraceMin: ch.globalTraceMin,
                teams: ch.detailedReports,
                reports: ch.detailedReports,
                bestSeq: cleanSeq,
                totalScore: fScore,
                score: fScore,
                totalDamage: 0,
                totalTimeUsed: ch.totalTimeUsed || 0,
                endState: ch.endState,
                finalRound: ch.endState.r,
                finalBossIdx: ch.endState.idx,
                remainingHp: ch.endState.hp
            };
        };

        // 最終戰報一律以「原始排軸資料 + 選定矩陣 Buff」重新模擬，保證回報分數 = 使用者實際載入此陣容時的分數
        const primaryResult = finalizePlan(primaryPick.seq, optObjective);
        const samePlan = seqSigOf(primaryPick.seq) === seqSigOf(secondaryPick.seq);
        const companionPlan = samePlan
            ? { ...primaryResult, optObjective: secondaryObj }
            : finalizePlan(secondaryPick.seq, secondaryObj);

        sharedOrderTransCaches.clear();
        sharedVariantCache.clear();
        sp38VariantCache.clear();

        return {
            ...primaryResult,
            companionPlan,
            sameDualObjectivePlan: samePlan
        };
    } catch (err) {
        return {
            status: 'error',
            message: err?.message || String(err)
        };
    } finally {
        isEngineRunning = false;
    }
}

/**
 * 針對固定隊伍集合尋找總分最高的出場順序（支援狀壓 DP / 束式搜索）
 */
function buildPreparedSimVariant(rawTeam, autoEnv, buffIdOverride = null, prePassesCache = null) {
    const isExplicitBuff = buffIdOverride !== null && buffIdOverride !== undefined;
    const envForResolve = isExplicitBuff
        ? { ...autoEnv, matrixBuffId: buffIdOverride, _skipStackSnapshots: true }
        : { ...autoEnv, _skipStackSnapshots: true };
    const teamForResolve = isExplicitBuff
        ? { ...rawTeam, matrixBuffId: buffIdOverride, forcedMatrixBuffId: rawTeam.forcedMatrixBuffId || null }
        : rawTeam;
    const requestedBuff = isExplicitBuff
        ? buffIdOverride
        : (rawTeam.forcedMatrixBuffId || (autoEnv.matrixBuffId !== 'auto' ? autoEnv.matrixBuffId : null));
    const canReusePrepared = Boolean(
        rawTeam._preResolved
        && rawTeam.openerLut
        && rawTeam.loopLut
        && (!rawTeam._preResolvedForcedBuffId || rawTeam._preResolvedForcedBuffId === rawTeam.forcedMatrixBuffId)
        && (
            (!requestedBuff && (rawTeam._preResolvedWasAuto || rawTeam._preResolvedBuffId === 'auto' || rawTeam._preResolvedBuffId === rawTeam._preResolved.appliedMatrixBuff?.buffId))
            || (requestedBuff && rawTeam._preResolvedBuffId === requestedBuff)
        )
    );
    if (canReusePrepared && rawTeam._effTeam && rawTeam._strategicProfiles && rawTeam._rFactorByBoss) {
        const chosenBuffId = rawTeam._preResolved.appliedMatrixBuff?.buffId || rawTeam.matrixBuffId || (isExplicitBuff ? buffIdOverride : autoEnv.matrixBuffId);
        let rfSumR = 0;
        let rfMaxR = 0;
        for (let bIdx = 1; bIdx <= 5; bIdx++) {
            const rf = rawTeam._rFactorByBoss[bIdx];
            rfSumR += rf;
            if (rf > rfMaxR) rfMaxR = rf;
        }
        return {
            ...rawTeam,
            matrixBuffId: chosenBuffId,
            appliedMatrixBuff: rawTeam._preResolved.appliedMatrixBuff,
            appliedDualModes: rawTeam._preResolved.appliedDualModes,
            baseCritRates: rawTeam._preResolved.baseCritRates,
            _avgRFactor: rfSumR / 5,
            _maxRFactor: Math.max(1.0, rfMaxR),
            _residualCache: rawTeam._residualCache instanceof Map ? rawTeam._residualCache : new Map(),
            _preResolvedBuffId: chosenBuffId,
            _preResolvedWasAuto: false,
            _preResolvedForcedBuffId: rawTeam.forcedMatrixBuffId || null
        };
    }
    const resolved = canReusePrepared
        ? rawTeam._preResolved
        : resolveTeamEffectiveInputs(teamForResolve, envForResolve, prePassesCache);
    const effR = {
        ...teamForResolve,
        gridData: resolved.gridData,
        firstGridData: resolved.firstGridData,
        baseCritRates: resolved.baseCritRates,
        appliedMatrixBuff: resolved.appliedMatrixBuff,
        appliedDualModes: resolved.appliedDualModes
    };
    const effOpenerR = (effR.firstGridData && effR.firstGridData.length > 0)
        ? { ...effR, gridData: effR.firstGridData }
        : effR;
    const actualDps = applyMonteCarloDps(effR, envForResolve, 'expected', resolved.loopBaseDps);
    const openerDps = applyMonteCarloDps(effOpenerR, envForResolve, 'expected', resolved.openerBaseDps);
    const loopDur = parseFloat(resolved.duration || rawTeam.duration) || 25;
    const hasOpenerPhase = Boolean(
        resolved.hasOpener
        || (rawTeam.firstDuration && rawTeam.firstDuration > 0)
        || (Array.isArray(effR.firstGridData) && effR.firstGridData.length > 0)
    );
    const openerDur = hasOpenerPhase
        ? (parseFloat(resolved.firstDuration || rawTeam.firstDuration) || inferGridDuration(effR.firstGridData, loopDur))
        : loopDur;
    const openerLut = buildTableFromNodes(effR.firstGridData || effR.gridData, openerDur, openerDps * openerDur);
    const loopLut = buildTableFromNodes(effR.gridData, loopDur, actualDps * loopDur);
    const dpsScale = computeResidualDpsScale(effR.gridData, loopDur, actualDps, resolved.loopBaseDps, rawTeam._skipCritScale);
    const openerDpsScale = computeResidualDpsScale(effR.firstGridData || effR.gridData, openerDur, openerDps, resolved.openerBaseDps, rawTeam._skipCritScale);
    const chosenBuffId = resolved.appliedMatrixBuff?.buffId || (isExplicitBuff ? buffIdOverride : autoEnv.matrixBuffId);

    const item = {
        ...rawTeam,
        teamAttr: getCharElement(rawTeam.c1),
        effGridData: effR.gridData,
        effFirstGridData: effR.firstGridData,
        baseCritRates: effR.baseCritRates,
        matrixBuffId: chosenBuffId,
        appliedMatrixBuff: resolved.appliedMatrixBuff,
        appliedDualModes: resolved.appliedDualModes,
        calculatedMinDps: actualDps,
        _hasOpener: hasOpenerPhase,
        firstDuration: hasOpenerPhase ? openerDur : 0,
        duration: loopDur,
        _openerDps: openerDps,
        _openerDur: openerDur,
        _loopDur: loopDur,
        _peakDps: Math.max(actualDps, openerDps),
        _dpsScale: dpsScale,
        _openerDpsScale: openerDpsScale,
        c1_id: -1,
        c2_id: -1,
        c3_id: -1,
        openerLut,
        loopLut,
        _residualCache: new Map(),
        _preResolved: resolved,
        _preResolvedBuffId: chosenBuffId,
        _preResolvedWasAuto: false,
        _preResolvedForcedBuffId: rawTeam.forcedMatrixBuffId || null
    };
    const effTeam = {
        ...item,
        gridData: item.effGridData || item.gridData || [],
        firstGridData: item.effFirstGridData || item.firstGridData || null,
        firstDuration: hasOpenerPhase ? openerDur : 0,
        duration: loopDur
    };
    item._effTeam = effTeam;
    item._strategicProfiles = getTeamStrategicMechanics(effTeam, envForResolve);
    item._rFactorByBoss = buildTeamRFactorArray(item, envForResolve, effTeam);

    let rfSum = 0;
    let rfMax = 0;
    for (let bIdx = 1; bIdx <= 5; bIdx++) {
        const rf = item._rFactorByBoss[bIdx];
        rfSum += rf;
        if (rf > rfMax) rfMax = rf;
    }
    item._avgRFactor = rfSum / 5;
    item._maxRFactor = Math.max(1.0, rfMax);
    return item;
}

function buildWaveAwareVariantsForTeam(rawTeam, autoEnv, verBuffs) {
    const fastAutoEnv = { ...autoEnv, _skipStackSnapshots: true };
    const lockedBuff = rawTeam.forcedMatrixBuffId
        || (fastAutoEnv.matrixBuffId && fastAutoEnv.matrixBuffId !== 'auto' ? fastAutoEnv.matrixBuffId : null);
    if (lockedBuff || !Array.isArray(verBuffs) || verBuffs.length <= 1 || rawTeam._skipCritScale) {
        const single = buildPreparedSimVariant(rawTeam, fastAutoEnv, lockedBuff, null);
        return { allVariants: [single], paretoVariants: [single] };
    }

    const prePassesCache = new Map();
    const ctxBase = buildTeamMatrixContext(rawTeam, fastAutoEnv, rawTeam.appliedDualModes || null);
    const eligible = verBuffs.filter(b => isTeamEligibleForMatrixBuff(b.id, ctxBase));
    if (eligible.length <= 1) {
        const single = buildPreparedSimVariant(rawTeam, fastAutoEnv, eligible[0]?.id || null, prePassesCache);
        return { allVariants: [single], paretoVariants: [single] };
    }

    const primary = buildPreparedSimVariant(rawTeam, fastAutoEnv, null, prePassesCache);
    const allVariants = [primary];
    const primaryBuffId = primary.matrixBuffId;
    for (let bi = 0; bi < eligible.length; bi++) {
        if (eligible[bi].id === primaryBuffId) continue;
        allVariants.push(buildPreparedSimVariant(rawTeam, fastAutoEnv, eligible[bi].id, prePassesCache));
    }

    // 保留在任意 Boss 波次 (W1~W5) 達到最高或接近最高（98.5% 內）的波次非支配 Buff 變體
    const keepSet = new Set();
    for (let bIdx = 1; bIdx <= 5; bIdx++) {
        let bestWaveEff = -1;
        for (let vi = 0; vi < allVariants.length; vi++) {
            const v = allVariants[vi];
            const waveEff = (v.calculatedMinDps * 0.8 + v._openerDps * 0.2) * v._rFactorByBoss[bIdx];
            if (waveEff > bestWaveEff) bestWaveEff = waveEff;
        }
        const threshold = bestWaveEff * 0.985;
        for (let vi = 0; vi < allVariants.length; vi++) {
            const v = allVariants[vi];
            const waveEff = (v.calculatedMinDps * 0.8 + v._openerDps * 0.2) * v._rFactorByBoss[bIdx];
            if (waveEff >= threshold) keepSet.add(vi);
        }
    }
    const paretoVariants = allVariants.filter((_, vi) => keepSet.has(vi));
    return {
        allVariants,
        paretoVariants: paretoVariants.length > 0 ? paretoVariants : [allVariants[0]]
    };
}

function simulatePreparedChainFast(preparedSeq, env, envParams, bossTables) {
    let r = 1;
    let idx = 1;
    let hp = bossTables.maxHp[1 * 6 + 1];
    let totalScore = 0;
    for (let i = 0; i < preparedSeq.length; i++) {
        const d = simulateTeamStepDelta(r, idx, hp, preparedSeq[i], env, envParams, bossTables);
        if (!d) continue;
        totalScore += d.scoreGained;
        r = d.r;
        idx = d.idx;
        hp = d.hp;
    }
    return { score: totalScore, r, idx, hp };
}

function findBestTeamOrder(validTeams, envSettings = {}, options = {}) {
    if (!Array.isArray(validTeams) || validTeams.length === 0) return validTeams || [];
    const autoEnv = {
        ...(envSettings || {}),
        matrixBuffId: envSettings?.matrixBuffId || 'auto',
        _skipStackSnapshots: true
    };
    const preserveRuntimeCache = options.preserveRuntimeCache === true;
    const envParams = getEnvParams(autoEnv);
    const bossTables = buildBossLookupTables(autoEnv);
    const ver = resolveMatrixVersion(autoEnv);
    const verBuffs = getMatrixBuffsByVersion(ver);
    const N = validTeams.length;

    const preparedVariantCache = options.preparedVariantCache || null;
    const extraRotVariantsBySlot = Array.isArray(options.extraRotVariantsBySlot) ? options.extraRotVariantsBySlot : null;
    const maxVariantsPerSlot = options.maxVariantsPerSlot || 3;
    const loadTeamGroup = (teamObj, idxTag) => {
        const grpKey = preparedVariantCache
            ? `grp::${teamObj.rotId || teamObj.id || idxTag}::${teamObj.forcedMatrixBuffId || ''}::${teamObj._reverseScale || 1}`
            : null;
        let grp = grpKey ? preparedVariantCache.get(grpKey) : null;
        if (!grp) {
            grp = buildWaveAwareVariantsForTeam(teamObj, autoEnv, verBuffs);
            if (grpKey) preparedVariantCache.set(grpKey, grp);
        }
        return grp;
    };

    const preparedGroups = validTeams.map((t, i) => {
        const baseGrp = loadTeamGroup(t, i);
        const slotAllVariants = [];
        const slotParetoRaw = [];
        const clonedByVk = new Map();
        const seenAll = new Set();
        const seenPareto = new Set();
        const getSlotClone = (v, vk, origRef) => {
            let cloned = clonedByVk.get(vk);
            if (!cloned) {
                cloned = { ...v, _slotIdx: i, _origTeamRef: origRef };
                clonedByVk.set(vk, cloned);
            }
            return cloned;
        };
        const pushVariants = (grp, origRef) => {
            for (let vi = 0; vi < grp.allVariants.length; vi++) {
                const v = grp.allVariants[vi];
                const vk = `${v.rotId || v.id || i}::${v.matrixBuffId || 'auto'}`;
                if (!seenAll.has(vk)) {
                    seenAll.add(vk);
                    slotAllVariants.push(getSlotClone(v, vk, origRef));
                }
            }
            for (let vi = 0; vi < grp.paretoVariants.length; vi++) {
                const v = grp.paretoVariants[vi];
                const vk = `${v.rotId || v.id || i}::${v.matrixBuffId || 'auto'}`;
                if (!seenPareto.has(vk)) {
                    seenPareto.add(vk);
                    slotParetoRaw.push(getSlotClone(v, vk, origRef));
                }
            }
        };
        pushVariants(baseGrp, t);

        const extras = extraRotVariantsBySlot && extraRotVariantsBySlot[i];
        if (Array.isArray(extras) && extras.length > 0) {
            const seenRotIds = new Set([String(t.rotId || t.id || '')]);
            for (let ei = 0; ei < extras.length; ei++) {
                const altTeam = extras[ei];
                if (!altTeam) continue;
                const rid = String(altTeam.rotId || altTeam.id || '');
                if (rid && seenRotIds.has(rid)) continue;
                seenRotIds.add(rid);
                const altGrp = loadTeamGroup(altTeam, `${i}_e${ei}`);
                pushVariants(altGrp, altTeam);
            }
        }

        let slotParetoVariants = slotParetoRaw;
        if (slotParetoRaw.length > maxVariantsPerSlot) {
            const origRotKey = String(t.rotId || t.id || '');
            const ranked = [...slotParetoRaw].sort((a, b) => {
                const sa = a._exactR2Score || a._origTeamRef?._exactR2Score || (a.calculatedMinDps * a._avgRFactor * 100);
                const sb = b._exactR2Score || b._origTeamRef?._exactR2Score || (b.calculatedMinDps * b._avgRFactor * 100);
                return sb - sa;
            });
            const picked = [];
            const pickedKeys = new Set();
            const pickedRots = new Set();
            let origCount = 0;
            // Pass 0: protect up to 2 top Pareto Buff variants for the slot's primary rotation
            for (let ri = 0; ri < ranked.length && picked.length < maxVariantsPerSlot && origCount < 2; ri++) {
                const v = ranked[ri];
                const rKey = String(v.rotId || v.id || '');
                const vKey = `${rKey}::${v.matrixBuffId || 'auto'}`;
                if (rKey === origRotKey && !pickedKeys.has(vKey)) {
                    picked.push(v);
                    pickedKeys.add(vKey);
                    pickedRots.add(rKey);
                    origCount++;
                }
            }
            // Pass 1: guarantee 1 top variant per remaining distinct rotId
            for (let ri = 0; ri < ranked.length && picked.length < maxVariantsPerSlot; ri++) {
                const v = ranked[ri];
                const rKey = String(v.rotId || v.id || '');
                const vKey = `${rKey}::${v.matrixBuffId || 'auto'}`;
                if (!pickedRots.has(rKey)) {
                    picked.push(v);
                    pickedKeys.add(vKey);
                    pickedRots.add(rKey);
                }
            }
            // Pass 2: fill remaining quota with highest-scoring wave-aware buff variants
            for (let ri = 0; ri < ranked.length && picked.length < maxVariantsPerSlot; ri++) {
                const v = ranked[ri];
                const vKey = `${v.rotId || v.id || ''}::${v.matrixBuffId || 'auto'}`;
                if (!pickedKeys.has(vKey)) {
                    picked.push(v);
                    pickedKeys.add(vKey);
                }
            }
            slotParetoVariants = picked;
        }

        const bestStatic = slotParetoVariants.reduce((best, cur) =>
            (!best || cur.calculatedMinDps * cur._avgRFactor > best.calculatedMinDps * best._avgRFactor) ? cur : best
        , null) || slotAllVariants[0];
        return {
            slotIdx: i,
            origTeam: t,
            allVariants: slotAllVariants,
            paretoVariants: slotParetoVariants,
            estPower: bestStatic.calculatedMinDps * bestStatic._avgRFactor * Math.max(1, envParams.bTime - envParams.eTime)
        };
    });

    if (N === 1) {
        const g0 = preparedGroups[0];
        let bestV = g0.allVariants[0];
        let bestS = -1;
        for (const v of g0.allVariants) {
            const sim = simulatePreparedChainFast([v], autoEnv, envParams, bossTables);
            if (sim.score > bestS) { bestS = sim.score; bestV = v; }
        }
        const orig0 = bestV._origTeamRef || g0.origTeam;
        return [{
            ...orig0,
            matrixBuffId: orig0.forcedMatrixBuffId || bestV.matrixBuffId,
            forcedMatrixBuffId: orig0.forcedMatrixBuffId || null,
            _preResolved: preserveRuntimeCache ? bestV._preResolved : null,
            _preResolvedBuffId: preserveRuntimeCache ? bestV.matrixBuffId : null,
            _preResolvedWasAuto: false,
            _preResolvedForcedBuffId: preserveRuntimeCache ? (orig0.forcedMatrixBuffId || null) : null,
            _residualCache: preserveRuntimeCache && bestV._residualCache instanceof Map ? bestV._residualCache : new Map()
        }];
    }

    const useBigIntMask = N > 30;
    const isExactMode = N <= 11;
    const beamLimit = (Number(options.beamLimit) > 0) ? Number(options.beamLimit) : (N <= 12 ? 2500 : 2000);
    const maxPointsPerWave = isExactMode ? 2 : 1;
    const avgR3Ratio = getBossEffectiveRatio(3, 1, autoEnv) * 0.8 + getBossEffectiveRatio(3, 5, autoEnv) * 0.2;

    const transCaches = options.sharedTransCaches || new Map();
    const getStepDelta = (r, idx, hp, variant) => {
        const tKey = `${variant.rotId || variant.id || variant._slotIdx}::${variant.matrixBuffId || 'auto'}::${variant._reverseScale || 1}`;
        let cMap = transCaches.get(tKey);
        if (!cMap) {
            if (transCaches.size >= 250) {
                const oldestTKey = transCaches.keys().next().value;
                if (oldestTKey !== undefined) transCaches.delete(oldestTKey);
            }
            cMap = new Map();
            transCaches.set(tKey, cMap);
        }
        const hpQuant = Math.round(hp * 2);
        const posKey = (r * 8 + idx) * 10000000 + hpQuant;
        let d = cMap.get(posKey);
        if (!d) {
            d = simulateTeamStepDelta(r, idx, hp, variant, autoEnv, envParams, bossTables);
            if (d) {
                if (cMap.size >= 3000) {
                    const oldestPosKey = cMap.keys().next().value;
                    if (oldestPosKey !== undefined) cMap.delete(oldestPosKey);
                }
                cMap.set(posKey, d);
            }
        }
        return d;
    };

    const insertIntoWaveBucket = (waveBucket, candState) => {
        for (let k = waveBucket.length - 1; k >= 0; k--) {
            const ex = waveBucket[k];
            if (ex.score >= candState.score - 1e-6 && ex.hp <= candState.hp + 1e-6) {
                return;
            }
            if (candState.score >= ex.score - 1e-6 && candState.hp <= ex.hp + 1e-6) {
                waveBucket.splice(k, 1);
            }
        }
        waveBucket.push(candState);
        if (waveBucket.length > maxPointsPerWave) {
            waveBucket.sort((a, b) => (b.score - a.score) || (a.hp - b.hp));
            waveBucket.length = maxPointsPerWave;
        }
    };

    const estimateRemainingScore = (mask, curR) => {
        const roundScale = curR >= 3 ? 1.0 : (curR === 2 ? 0.96 : 0.92);
        let remPower = 0;
        if (useBigIntMask) {
            for (let i = 0; i < N; i++) {
                if ((mask & (1n << BigInt(i))) === 0n) remPower += preparedGroups[i].estPower;
            }
        } else {
            for (let i = 0; i < N; i++) {
                if ((mask & (1 << i)) === 0) remPower += preparedGroups[i].estPower;
            }
        }
        return remPower * avgR3Ratio * roundScale;
    };

    const initHp = bossTables.maxHp[1 * 6 + 1];
    const zeroMask = useBigIntMask ? 0n : 0;
    let states = [{
        score: 0,
        fScore: estimateRemainingScore(zeroMask, 1),
        r: 1,
        idx: 1,
        hp: initHp,
        usedMask: zeroMask,
        parentState: null,
        lastSlot: -1,
        lastVariant: null
    }];

    for (let step = 0; step < N; step++) {
        const byMaskWave = new Map();
        for (let b = 0; b < states.length; b++) {
            const st = states[b];
            for (let i = 0; i < N; i++) {
                const bit = useBigIntMask ? (1n << BigInt(i)) : (1 << i);
                if (useBigIntMask ? ((st.usedMask & bit) !== 0n) : ((st.usedMask & bit) !== 0)) continue;
                const nextMask = st.usedMask | bit;
                const variants = preparedGroups[i].paretoVariants;
                for (let vi = 0; vi < variants.length; vi++) {
                    const variant = variants[vi];
                    const delta = getStepDelta(st.r, st.idx, st.hp, variant);
                    if (!delta) continue;
                    const newScore = st.score + delta.scoreGained;
                    const nR = delta.r;
                    const nIdx = delta.idx;
                    const nHp = delta.hp;
                    const mwKey = useBigIntMask
                        ? `${nextMask.toString(36)}_${nR}_${nIdx}`
                        : (nextMask * 256 + nR * 8 + nIdx);

                    let bucket = byMaskWave.get(mwKey);
                    const nextState = {
                        score: newScore,
                        fScore: isExactMode ? newScore : (newScore + estimateRemainingScore(nextMask, nR)),
                        r: nR,
                        idx: nIdx,
                        hp: nHp,
                        usedMask: nextMask,
                        parentState: st,
                        lastSlot: i,
                        lastVariant: variant
                    };
                    if (!bucket) {
                        byMaskWave.set(mwKey, [nextState]);
                    } else {
                        insertIntoWaveBucket(bucket, nextState);
                    }
                }
            }
        }

        const nextStates = [];
        for (const bucket of byMaskWave.values()) {
            for (let k = 0; k < bucket.length; k++) nextStates.push(bucket[k]);
        }
        if (nextStates.length === 0) break;

        if (!isExactMode && nextStates.length > beamLimit) {
            nextStates.sort((a, b) => (b.fScore - a.fScore) || (b.score - a.score) || (a.hp - b.hp));
            const primaryCount = Math.floor(beamLimit * 0.75);
            const selected = nextStates.slice(0, primaryCount);
            const selectedSet = new Set(selected);
            const waveBuckets = new Map();
            for (let k = primaryCount; k < nextStates.length; k++) {
                const st = nextStates[k];
                const wk = st.r * 8 + st.idx;
                let wb = waveBuckets.get(wk);
                if (!wb) { wb = []; waveBuckets.set(wk, wb); }
                wb.push(st);
            }
            const bucketLists = [...waveBuckets.values()];
            let cursor = 0;
            while (selected.length < beamLimit && bucketLists.length > 0) {
                let addedAny = false;
                for (let bi = 0; bi < bucketLists.length && selected.length < beamLimit; bi++) {
                    const list = bucketLists[bi];
                    while (cursor < list.length && selectedSet.has(list[cursor])) cursor++;
                    if (cursor < list.length) {
                        selected.push(list[cursor]);
                        selectedSet.add(list[cursor]);
                        addedAny = true;
                    }
                }
                if (!addedAny) break;
                cursor++;
            }
            states = selected;
        } else {
            states = nextStates;
        }
    }

    let best = null;
    for (let i = 0; i < states.length; i++) {
        if (!best || states[i].score > best.score || (states[i].score === best.score && states[i].hp < best.hp)) {
            best = states[i];
        }
    }
    if (!best) return validTeams;

    const chosenSlots = [];
    const chosenVariants = [];
    for (let cur = best; cur && cur.lastSlot !== -1; cur = cur.parentState) {
        chosenSlots.push(cur.lastSlot);
        chosenVariants.push(cur.lastVariant);
    }
    chosenSlots.reverse();
    chosenVariants.reverse();
    if (chosenSlots.length !== N) return validTeams;

    // 1 輪全鏈路 Buff 座標上升精修（檢查全部可用 Buff，確保非 Pareto 邊界無遺漏）
    let curChainScore = best.score;
    for (let pass = 0; pass < 2; pass++) {
        let improved = false;
        for (let pos = 0; pos < N; pos++) {
            const grp = preparedGroups[chosenSlots[pos]];
            if (grp.allVariants.length <= 1) continue;
            const curVar = chosenVariants[pos];
            let bestVar = curVar;
            let bestScore = curChainScore;
            for (let vi = 0; vi < grp.allVariants.length; vi++) {
                const candVar = grp.allVariants[vi];
                if (candVar === curVar) continue;
                chosenVariants[pos] = candVar;
                const sim = simulatePreparedChainFast(chosenVariants, autoEnv, envParams, bossTables);
                if (sim.score > bestScore + 0.5) {
                    bestScore = sim.score;
                    bestVar = candVar;
                }
            }
            chosenVariants[pos] = bestVar;
            if (bestVar !== curVar) {
                curChainScore = bestScore;
                improved = true;
            }
        }
        if (!improved) break;
    }

    const resultSeq = chosenSlots.map((slotIdx, pos) => {
        const picked = chosenVariants[pos];
        const orig = picked._origTeamRef || validTeams[slotIdx];
        return {
            ...orig,
            matrixBuffId: orig.forcedMatrixBuffId || picked.matrixBuffId,
            forcedMatrixBuffId: orig.forcedMatrixBuffId || null,
            _preResolved: preserveRuntimeCache ? picked._preResolved : null,
            _preResolvedBuffId: preserveRuntimeCache ? picked.matrixBuffId : null,
            _preResolvedWasAuto: false,
            _preResolvedForcedBuffId: preserveRuntimeCache ? (orig.forcedMatrixBuffId || null) : null,
            _residualCache: preserveRuntimeCache && picked._residualCache instanceof Map ? picked._residualCache : new Map()
        };
    });
    if (options.returnScoreMeta) {
        resultSeq._optExpectedScore = curChainScore;
    }
    return resultSeq;
}

function scaleLutDamage(lut, k) {
    if (!lut || Math.abs(k - 1.0) <= 1e-6) return lut;
    return {
        ...lut,
        totalDmg: (Number(lut.totalDmg) || 0) * k,
        cumDmgs: Array.isArray(lut.cumDmgs) ? lut.cumDmgs.map(v => v * k) : lut.cumDmgs
    };
}

function calibrateReverseScaleForTeam(baseTeam, targetScore, startState, env, envParams, bossTables) {
    const calibrationBuff = baseTeam.forcedMatrixBuffId
        || (env.matrixBuffId && env.matrixBuffId !== 'auto' ? env.matrixBuffId : (baseTeam.matrixBuffId || null));
    const basePrepared = buildPreparedSimVariant(baseTeam, env, calibrationBuff, null);
    const theoryEffDps = Number(basePrepared.calculatedMinDps || 0);
    if (!(theoryEffDps > 0) && !(basePrepared._openerDps > 0)) {
        return null;
    }

    const evalAtScale = (k) => {
        const resCache = new Map();
        const scaledEffTeam = { ...basePrepared._effTeam, _residualCache: resCache };
        const scaled = {
            ...basePrepared,
            calculatedMinDps: basePrepared.calculatedMinDps * k,
            _openerDps: basePrepared._openerDps * k,
            _dpsScale: basePrepared._dpsScale * k,
            _openerDpsScale: basePrepared._openerDpsScale * k,
            _reverseScale: k,
            openerLut: scaleLutDamage(basePrepared.openerLut, k),
            loopLut: scaleLutDamage(basePrepared.loopLut, k),
            _effTeam: scaledEffTeam,
            _residualCache: resCache
        };
        return simulateTeamStepDelta(startState.r, startState.idx, startState.hp, scaled, env, envParams, bossTables);
    };

    const d1 = evalAtScale(1.0);
    if (!d1) return null;

    let bestK = 1.0;
    let bestDelta = d1;
    let bestErr = Math.abs(d1.scoreGained - targetScore);

    if (bestErr > 1.0) {
        let lo = 1.0;
        let hi = 1.0;
        if (d1.scoreGained < targetScore) {
            hi = 2.0;
            while (hi < 12.0) {
                const dh = evalAtScale(hi);
                if (dh) {
                    const err = Math.abs(dh.scoreGained - targetScore);
                    if (err < bestErr) { bestErr = err; bestK = hi; bestDelta = dh; }
                    if (dh.scoreGained >= targetScore) break;
                }
                lo = hi;
                hi = Math.min(12.0, hi * 2.0);
            }
        } else {
            lo = 0.5;
            while (lo > 0.05) {
                const dl = evalAtScale(lo);
                if (dl) {
                    const err = Math.abs(dl.scoreGained - targetScore);
                    if (err < bestErr) { bestErr = err; bestK = lo; bestDelta = dl; }
                    if (dl.scoreGained <= targetScore) break;
                }
                hi = lo;
                lo = Math.max(0.05, lo * 0.5);
            }
        }

        for (let iter = 0; iter < 18; iter++) {
            const mid = (lo + hi) * 0.5;
            const dm = evalAtScale(mid);
            if (!dm) break;
            const err = Math.abs(dm.scoreGained - targetScore);
            if (err < bestErr) {
                bestErr = err;
                bestK = mid;
                bestDelta = dm;
            }
            if (err <= 0.5) break;
            if (dm.scoreGained < targetScore) lo = mid;
            else hi = mid;
        }
    }

    return {
        scale: bestK,
        theoryEffDps,
        realEffDps: theoryEffDps * bestK,
        endState: { r: bestDelta.r, idx: bestDelta.idx, hp: bestDelta.hp },
        matchedScore: bestDelta.scoreGained
    };
}

export async function reverseInferAndOptimize(currentTeams, availableRots, charMaxUses, envSettings, customStatsMap, onProgress) {
    if (isEngineRunning) return { status: 'error', message: "引擎運算中" };
    isEngineRunning = true;
    try {
        const rawEnv = envSettings || {};
        const env = {
            ...rawEnv,
            matrixBuffId: rawEnv.matrixBuffId || 'auto'
        };
        initBossHPMap(env);
        const envParams = getEnvParams(env);
        const bossTables = buildBossLookupTables(env);
        let currentState = { r: 1, idx: 1, hp: getBossMaxHP(1, 1) };
        let discrepancies = [];

        let validTeams = currentTeams.filter(t => t.c1 && t.c1 !== '').map((t, idx) => {
            let r = availableRots.find(rot => rot.id === t.rotId);
            if (!r) {
                let matches = availableRots.filter(rot =>
                    rot.c1 === t.c1 && (
                        (rot.c2 === t.c2 && rot.c3 === t.c3) ||
                        (rot.c2 === t.c3 && rot.c3 === t.c2)
                    )
                );
                if (matches.length === 0) matches = availableRots.filter(rot => rot.c1 === t.c1);
                if (matches.length > 0) {
                    const effectiveLoadouts = (env && env.charLoadouts) ? env.charLoadouts : (globalStore?.charLoadouts || {});
                    matches.sort((a, b) => {
                        const aOk = isRotationAllowedByFilterMode(a, 'strict', effectiveLoadouts, env) ? 1 : 0;
                        const bOk = isRotationAllowedByFilterMode(b, 'strict', effectiveLoadouts, env) ? 1 : 0;
                        if (aOk !== bOk) return bOk - aOk;
                        return b.dps - a.dps;
                    });
                    r = matches[0];
                    t.rotId = r.id;
                }
            }

            const forcedId = t.forcedMatrixBuffId || null;
            const baseRawDps = r ? (r.rawDps || r.dps || 0) : (parseFloat(t.rawDps || t.dps) || 0);
            const calibrationCandidate = {
                ...t,
                index: idx,
                rotId: r ? r.id : t.rotId,
                dps: baseRawDps,
                rawDps: baseRawDps,
                baseCritRates: t.baseCritRates || (r ? r.baseCritRates : {}),
                buffCritRates: t.buffCritRates || (r ? r.buffCritRates : {}),
                firstGridData: r ? r.firstGridData : (t.firstGridData || null),
                firstDuration: r ? r.firstDuration : (t.firstDuration || null),
                firstDps: r ? r.firstDps : (t.firstDps || null),
                firstTotalDmg: r ? r.firstTotalDmg : (t.firstTotalDmg || null),
                hasSwitchRot: t.hasSwitchRot ?? (r ? r.hasSwitchRot : false),
                switchDps: t.switchDps ?? (r ? r.switchDps : null),
                switchDuration: t.switchDuration ?? (r ? r.switchDuration : 20),
                switchGridData: t.switchGridData ?? (r ? r.switchGridData : []),
                teamAttr: getCharElement(t.c1),
                gridData: r ? (r.gridData || []) : (t.gridData || []),
                presetKeybindId: t.presetKeybindId || (r ? r.presetKeybindId : null),
                baselineLoadouts: t.baselineLoadouts || (r ? r.baselineLoadouts : null),
                requirements: t.requirements || (r ? r.requirements : null),
                duration: r ? (r.duration || 25) : (t.duration || 25),
                forcedMatrixBuffId: forcedId,
                matrixBuffId: forcedId || t.appliedMatrixBuff?.buffId || null,
                _skipCritScale: false,
                _reverseScale: 1.0,
                _preResolved: null,
                _residualCache: new Map()
            };

            let usedScore = 0;
            if (t.inputMode === 'hp' && t.endBoss && t.endHpPct !== null && t.endHpPct !== '') {
                let parts = t.endBoss.replace('R', '').split('-');
                let endR = parseInt(parts[0]), endIdx = parseInt(parts[1]);
                let endHpAbs = getBossMaxHP(endR, endIdx) * (parseFloat(t.endHpPct || 0) / 100);
                usedScore = calcScoreBetweenStates(env, currentState.r, currentState.idx, currentState.hp, endR, endIdx, endHpAbs);
                t.score = usedScore.toFixed(0);
            } else {
                usedScore = parseFloat(t.score);
            }

            let reverseScale = 1.0;
            let useLegacySkipCrit = false;
            let legacyRawDps = baseRawDps;

            if (usedScore > 0) {
                const cal = calibrateReverseScaleForTeam(calibrationCandidate, usedScore, currentState, env, envParams, bossTables);
                if (cal) {
                    reverseScale = cal.scale;
                    const diffRatio = cal.scale - 1.0;
                    if (Math.abs(diffRatio) > 0.15) {
                        discrepancies.push({
                            teamIndex: idx + 1,
                            bossKey: `R${cal.endState.r}-${cal.endState.idx}`,
                            currentBaseHp: getBossMaxHP(cal.endState.r, cal.endState.idx),
                            teamC1: t.c1,
                            rotId: calibrationCandidate.rotId,
                            realDps: cal.realEffDps.toFixed(2),
                            theoryDps: cal.theoryEffDps.toFixed(2),
                            suggestedHpAdjust: diffRatio > 0 ? '增加' : '減少',
                            diffPct: (diffRatio * 100).toFixed(1),
                            rawRatio: cal.scale
                        });
                    }
                    currentState = cal.endState;
                } else {
                    // 安全回退：無對應排軸基礎傷害資料時退回線性反推
                    let res = reverseCalculateDPS(usedScore, env, getCharElement(t.c1), t.c1, currentState);
                    legacyRawDps = res.dps;
                    useLegacySkipCrit = true;
                    currentState = res.endState;
                }
            }

            return {
                ...calibrationCandidate,
                dps: useLegacySkipCrit ? legacyRawDps : baseRawDps,
                rawDps: useLegacySkipCrit ? legacyRawDps : baseRawDps,
                calculatedMinDps: useLegacySkipCrit ? legacyRawDps : (baseRawDps * reverseScale),
                _skipCritScale: useLegacySkipCrit,
                _reverseScale: useLegacySkipCrit ? 1.0 : reverseScale,
                _originalScore: t.score,
                forcedMatrixBuffId: forcedId,
                matrixBuffId: forcedId || null,
                _origMatrixBuffId: forcedId || t.matrixBuffId || null,
                appliedMatrixBuff: null,
                appliedDualModes: null,
                _preResolved: null,
                _preResolvedBuffId: null,
                _preResolvedWasAuto: false,
                _preResolvedForcedBuffId: null,
                _residualCache: new Map()
            };
        });

        if (validTeams.length === 0) return { status: 'error', message: "沙盤中無完整隊伍！" };

        if (onProgress) onProgress(30, 100);
        await new Promise(r => setTimeout(r, 0));

        // 以波次感知 Exact Bitmask DP 搜尋最高分之隊伍出場順序與各波次最佳 Buff
        const bestSeq = findBestTeamOrder(validTeams, env);

        const chained = simulateLineupMedianChained(bestSeq, env);
        const spPlan = buildComputeSupportPlanForLineup(bestSeq, charMaxUses, env);
        const mergedTeams = annotateTeamsWithComputeSupport(chained.optimizedTeams, spPlan);
        mergedTeams.forEach(t => { if (t._originalScore !== undefined && t._originalScore !== "") t.scoreInput = t._originalScore; });

        if (onProgress) onProgress(100, 100);
        return {
            status: 'success',
            optimizedTeams: mergedTeams,
            computeSupportPlan: spPlan,
            critTailPct: chained.critTailPct,
            finalScoreAllNonCrit: chained.finalScoreAllNonCrit,
            finalScoreP003: chained.finalScoreP003,
            finalScoreP03: chained.finalScoreP03,
            finalScoreMax: chained.finalScoreMax,
            finalScoreMedian: chained.finalScoreMedian,
            finalScoreMin: chained.finalScoreMin,
            finalScoreP97: chained.finalScoreP97,
            finalScoreP997: chained.finalScoreP997,
            finalScoreAllCrit: chained.finalScoreAllCrit,
            finalTextReport: appendComputeSupportToReport(chained.finalTextReport, spPlan),
            globalTraceMax: chained.globalTraceMax,
            globalTraceMin: chained.globalTraceMin,
            discrepancies: discrepancies
        };
    } catch (err) {
        return { status: 'error', message: err.message };
    } finally {
        isEngineRunning = false;
    }
}

export function resimulateCurrentTeams(currentTeams, availableRots, envSettings = {}) {
    try {
        const rawEnv = envSettings || {};
        const env = {
            ...rawEnv,
            matrixBuffId: rawEnv.matrixBuffId || 'auto'
        };
        initBossHPMap(env);
        const validTeams = (currentTeams || []).filter(t => t && t.c1 && t.c1 !== '').map((t, idx) => {
            let r = availableRots.find(rot => rot.id === t.rotId);
            if (!r) {
                let matches = availableRots.filter(rot =>
                    rot.c1 === t.c1 && ((rot.c2 === t.c2 && rot.c3 === t.c3) || (rot.c2 === t.c3 && rot.c3 === t.c2))
                );
                if (matches.length === 0) matches = availableRots.filter(rot => rot.c1 === t.c1);
                if (matches.length > 0) {
                    const effectiveLoadouts = (env && env.charLoadouts) ? env.charLoadouts : (globalStore?.charLoadouts || {});
                    matches.sort((a, b) => {
                        const aOk = isRotationAllowedByFilterMode(a, 'strict', effectiveLoadouts, env) ? 1 : 0;
                        const bOk = isRotationAllowedByFilterMode(b, 'strict', effectiveLoadouts, env) ? 1 : 0;
                        if (aOk !== bOk) return bOk - aOk;
                        return b.dps - a.dps;
                    });
                    r = matches[0];
                }
            }
            const forcedId = t.forcedMatrixBuffId || null;
            return {
                ...t,
                index: idx,
                rotId: r ? r.id : t.rotId,
                dps: r ? (r.rawDps || r.dps || 0) : (parseFloat(t.dps) || 0),
                rawDps: r ? (r.rawDps || r.dps || 0) : (parseFloat(t.rawDps || t.dps) || 0),
                baseCritRates: t.baseCritRates || (r ? r.baseCritRates : {}),
                buffCritRates: t.buffCritRates || (r ? r.buffCritRates : {}),
                firstGridData: r ? r.firstGridData : (t.firstGridData || null),
                firstDuration: r ? r.firstDuration : (t.firstDuration || null),
                firstDps: r ? r.firstDps : (t.firstDps || null),
                firstTotalDmg: r ? r.firstTotalDmg : (t.firstTotalDmg || null),
                hasSwitchRot: t.hasSwitchRot ?? (r ? r.hasSwitchRot : false),
                switchDps: t.switchDps ?? (r ? r.switchDps : null),
                switchDuration: t.switchDuration ?? (r ? r.switchDuration : 20),
                switchGridData: t.switchGridData ?? (r ? r.switchGridData : []),
                teamAttr: getCharElement(t.c1),
                gridData: r ? (r.gridData || []) : (t.gridData || []),
                presetKeybindId: t.presetKeybindId || (r ? r.presetKeybindId : null),
                baselineLoadouts: t.baselineLoadouts || (r ? r.baselineLoadouts : null),
                requirements: t.requirements || (r ? r.requirements : null),
                duration: r ? (r.duration || 25) : (t.duration || 25),
                forcedMatrixBuffId: forcedId,
                matrixBuffId: forcedId || null,
                _origMatrixBuffId: forcedId || t.matrixBuffId || null,
                appliedMatrixBuff: null,
                appliedDualModes: null,
                _preResolved: null,
                _preResolvedBuffId: null,
                _preResolvedWasAuto: false,
                _preResolvedForcedBuffId: null,
                _skipCritScale: false,
                _residualCache: new Map()
            };
        });
        if (validTeams.length === 0) return { status: 'error', message: '沙盤中無完整隊伍！' };

        // 依據當前設定與強制 Buff 搜尋最高分之隊伍出場順序，並與原順序比較避免 N > 11 近似重排回退
        const bestSeq = findBestTeamOrder(validTeams, env);
        const origOrderTeams = validTeams.map(vt => ({
            ...vt,
            matrixBuffId: vt.forcedMatrixBuffId || vt._origMatrixBuffId || null,
            _preResolved: null,
            _preResolvedBuffId: null,
            _preResolvedWasAuto: false,
            _preResolvedForcedBuffId: null,
            _residualCache: new Map()
        }));

        const chainedBest = simulateLineupMedianChained(bestSeq, env);
        const chainedOrig = simulateLineupMedianChained(origOrderTeams, env);
        const evalResimObj = (c) => env.optObjective === 'max'
            ? (c.finalScoreMax || 0)
            : (0.90 * (c.finalScoreMedian || 0) + 0.05 * (c.finalScoreMin || 0) + 0.05 * (c.finalScoreMax || 0));
        const useOrig = evalResimObj(chainedOrig) > evalResimObj(chainedBest) + 1e-6;
        const chosenSeq = useOrig ? origOrderTeams : bestSeq;
        const chained = useOrig ? chainedOrig : chainedBest;
        const spPlan = buildComputeSupportPlanForLineup(chosenSeq, env.ownedCharMaxUses || null, env);
        return {
            status: 'success',
            optimizedTeams: annotateTeamsWithComputeSupport(chained.optimizedTeams, spPlan),
            computeSupportPlan: spPlan,
            critTailPct: chained.critTailPct,
            finalScoreAllNonCrit: chained.finalScoreAllNonCrit,
            finalScoreP003: chained.finalScoreP003,
            finalScoreP03: chained.finalScoreP03,
            finalScoreMax: chained.finalScoreMax,
            finalScoreMedian: chained.finalScoreMedian,
            finalScoreMin: chained.finalScoreMin,
            finalScoreP97: chained.finalScoreP97,
            finalScoreP997: chained.finalScoreP997,
            finalScoreAllCrit: chained.finalScoreAllCrit,
            finalTextReport: appendComputeSupportToReport(chained.finalTextReport, spPlan),
            globalTraceMax: chained.globalTraceMax,
            globalTraceMin: chained.globalTraceMin
        };
    } catch (err) {
        return { status: 'error', message: err.message };
    }
}