// src/core/buffEngine.js — Character, Resonance Chain, Weapon, Echo Set & Main Echo Buff Engine
import { charData, charAttrMap } from '../data/characters.js';
import { globalStore } from './store.js';
import { buildBaselineCharLoadouts } from './rotationRequirements.js';
import {
    ROLE_SKILLS_DB,
    ROLE_RC_DB,
    ROLE_INHERENT_DB,
    DUAL_MODE_ROLES,
    ECHO_SET_EXACT_OVERRIDES_DB,
    MAIN_ECHO_EXACT_OVERRIDES_DB,
    CLIENT_ROLE_BUFF_OVERRIDES,
    getCharOffsetCapabilities,
    buildSlotCombatSignature,
    computeCharEffectiveStats,
    getDefaultSlotConfig,
    calcRealSkillDamage
} from '../data/buffsAndLoadoutsDb.js';

function setBoundedMap(cache, key, val, maxSize = 2000, trimCount = 500) {
    if (cache.size >= maxSize) {
        let removed = 0;
        for (const k of cache.keys()) {
            cache.delete(k);
            if (++removed >= trimCount) break;
        }
    }
    cache.set(key, val);
    return val;
}

const ROVER_ELEMENT_MAP = {
    '光主': '衍射', '暗主': '湮滅', '風主': '氣動',
    '雷主': '導電', '火主': '熱熔', '冰主': '冷凝',
    '衍射主': '衍射', '湮滅主': '湮滅', '氣動主': '氣動'
};
const ROVER_NAMES = new Set(['光主', '暗主', '風主', '雷主', '火主', '冰主', '衍射主', '湮滅主', '氣動主', '漂泊者', '漂泊者·衍射', '漂泊者·湮滅', '漂泊者·氣動', '漂泊者·導電']);

function getBase(name) {
    if (!name) return '';
    if (ROVER_NAMES.has(name)) return '漂泊者';
    return name.replace(/\(.*\)|（.*）|S\d+/g, '').trim();
}

function getCharElement(charName) {
    if (!charName) return '';
    if (ROVER_ELEMENT_MAP[charName]) return ROVER_ELEMENT_MAP[charName];
    const base = getBase(charName);
    return charAttrMap[charName] || charAttrMap[base] || charData[base]?.element || '';
}

export function getEffectiveCharLoadout(charName, env) {
    if (!charName) return { hasCustomLoadout: false, slot: null, stats: null, defaultStats: null, roverAttr: '衍射' };
    const baseName = getBase(charName);
    const roverAttr = ROVER_ELEMENT_MAP[charName] || '衍射';
    const loadouts = (env && env.charLoadouts) ? env.charLoadouts : (globalStore?.charLoadouts || {});
    const entry = loadouts[charName] || loadouts[baseName];
    if (!entry || !Array.isArray(entry.slots) || entry.slots.length === 0) {
        return { hasCustomLoadout: false, slot: null, stats: null, defaultStats: null, roverAttr };
    }
    const idx = entry.activeSlot === 1 ? 1 : 0;
    const slot = entry.slots[idx] || entry.slots[0];
    const stats = computeCharEffectiveStats(baseName, slot, { roverAttr });
    let _cachedDefaultStats = null;
    return {
        hasCustomLoadout: true,
        slot,
        stats,
        get defaultStats() {
            if (!_cachedDefaultStats) {
                _cachedDefaultStats = computeCharEffectiveStats(baseName, getDefaultSlotConfig(baseName, 0, roverAttr), { roverAttr });
            }
            return _cachedDefaultStats;
        },
        roverAttr
    };
}

const _teamOffsetCapsCache = new Map();
export function getTeamOffsetCapabilities(team, modeMap = null) {
    const c1 = team?.c1 || '';
    const c2 = team?.c2 || '';
    const c3 = team?.c3 || '';
    const members = [c1, c2, c3].filter(Boolean);
    const modeSig = modeMap
        ? members.map(m => modeMap[getBase(m)] || modeMap[m] || '').join(',')
        : '';
    const cacheKey = `${c1}|${c2}|${c3}::${modeSig}`;
    if (_teamOffsetCapsCache.has(cacheKey)) return _teamOffsetCapsCache.get(cacheKey);

    const merged = {
        tuneShift: false, zhenxie: false, jixie: false, hengxie: false, haipo: false,
        guangzao: false, fengshi: false, shuangjian: false, jubeo: false,
        xuyan: false, dianci: false, frostbite: false, concerto: false, anomaly: false
    };
    for (const m of members) {
        const bm = getBase(m);
        const caps = getCharOffsetCapabilities ? getCharOffsetCapabilities(bm, modeMap?.[bm] || modeMap?.[m] || null) : {};
        for (const k of Object.keys(merged)) {
            if (caps[k]) merged[k] = true;
        }
    }
    return setBoundedMap(_teamOffsetCapsCache, cacheKey, Object.freeze(merged), 1000, 250);
}

const _sharedBuffsCache = new Map();
const _perTeammateBuffsCache = new Map();
export const GLOBAL_30S_OUTRO_CHARS = new Set(['守岸人', '維里奈', '白芷', '穗穗', '莫寧', '莉莉', '卜靈', '露希爾']);
export const ULT_FIELD_DURATION = {
    '守岸人': 30,
    '仇遠': 30,
    '莫寧': 25,
    '琳奈': 30,
    '莉莉': 30,
    '露希爾': 30,
    '維里奈': 20,
    '白芷': 20,
    '穗穗': 30,
    '卜靈': 24,
    '尤諾': 30,
    '洛瑟菈': 30,
    '千咲': 15
};
export const SHARED_BUFF_KEYS = [
    'teamAtkPct', 'teamElemDmgPct',
    'teamBasicDmgPct', 'teamHeavyDmgPct', 'teamSkillDmgPct', 'teamLibDmgPct', 'teamEchoDmgPct',
    'teamCritRate', 'teamCritDmg', 'teamEchoCritRate', 'teamEchoCritDmg',
    'teamAmplifyPct', 'teamElemAmpPct', 'teamBasicAmpPct', 'teamHeavyAmpPct', 'teamSkillAmpPct', 'teamLibAmpPct', 'teamEchoAmpPct', 'teamAnomalyAmpPct',
    'teamIgnoreDefPct', 'teamResShredPct', 'teamTuneAmp'
];

export function makeZeroSharedObj() {
    return Object.fromEntries(SHARED_BUFF_KEYS.map(k => [k, 0]));
}

function freezeSharedObj(obj) {
    return Object.freeze({ ...obj });
}

export function getPerTeammateSharedBuffBreakdown(targetCharName, team, env) {
    if (!team) return [];

    const loadouts = (env && env.charLoadouts) ? env.charLoadouts : (globalStore?.charLoadouts || {});
    const targetBase = getBase(targetCharName);
    const targetElem = getCharElement(targetCharName);
    const members = [team.c1, team.c2, team.c3].filter(Boolean);
    const modeMap = team?.appliedDualModes || null;

    const memberMeta = [];
    const modeSig = modeMap
        ? members.map(m => modeMap[getBase(m)] || modeMap[m] || '').join(',')
        : '';
    const keyParts = [targetCharName || '', targetBase, targetElem, modeSig];
    for (let i = 0; i < members.length; i++) {
        const m = members[i];
        const mb = getBase(m);
        if (!mb || mb === targetBase) {
            keyParts.push(`${m}=SELF`);
            continue;
        }
        const entry = loadouts[m] || loadouts[mb];
        const hasCustomLoadout = Boolean(entry && Array.isArray(entry.slots) && entry.slots.length > 0);
        const slotIdx = hasCustomLoadout && entry.activeSlot === 1 ? 1 : 0;
        const customSlot = hasCustomLoadout ? (entry.slots[slotIdx] || entry.slots[0]) : null;
        const roverAttr = ROVER_ELEMENT_MAP[m] || '衍射';
        const slotSig = hasCustomLoadout ? buildSlotCombatSignature(customSlot) : 'def';
        keyParts.push(`${m}:${slotSig}`);
        memberMeta.push({ m, mb, hasCustomLoadout, customSlot, roverAttr });
    }
    const cacheKey = keyParts.join('##');
    const cached = _perTeammateBuffsCache.get(cacheKey);
    if (cached) return cached;

    const keys = SHARED_BUFF_KEYS;
    const teamOffsetCaps = getTeamOffsetCapabilities(team, modeMap);
    const targetCaps = getCharOffsetCapabilities ? getCharOffsetCapabilities(targetBase, modeMap?.[targetBase] || null) : {};
    const membersBase = members.map(getBase);
    const deniaJixieTeam = membersBase.some(mb2 => mb2 && mb2 !== '達妮婭' && Boolean(getCharOffsetCapabilities?.(mb2, modeMap?.[mb2] || null)?.jixie));
    const hasSet31Equipped = (slotObj) => {
        if (!slotObj) return false;
        if (Array.isArray(slotObj.echoSets)) {
            return slotObj.echoSets.some(s => Number(s?.setId) === 31 && Number(s?.pieces) >= 5);
        }
        return Number(slotObj.echoSetId) === 31;
    };
    const hasSet40Equipped = (slotObj) => {
        if (!slotObj) return false;
        if (Array.isArray(slotObj.echoSets)) {
            return slotObj.echoSets.some(s => Number(s?.setId) === 40 && Number(s?.pieces) >= 5);
        }
        return Number(slotObj.echoSetId) === 40;
    };
    const targetEntry = loadouts[targetCharName] || loadouts[targetBase];
    const targetHasCustom = Boolean(targetEntry && Array.isArray(targetEntry.slots) && targetEntry.slots.length > 0);
    const targetSlotObj = targetHasCustom
        ? (targetEntry.slots[targetEntry.activeSlot === 1 ? 1 : 0] || targetEntry.slots[0])
        : getDefaultSlotConfig(targetBase, 0, ROVER_ELEMENT_MAP[targetCharName] || '衍射');
    const targetHasSet31 = hasSet31Equipped(targetSlotObj);
    const targetHasSet40 = hasSet40Equipped(targetSlotObj);
    let set31SharedApplied = false;
    let set40SharedApplied = false;

    const inferLuoselaMode = () => {
        if (modeMap?.['洛瑟菈'] === 'echo' || modeMap?.['洛瑟菈'] === 'shuangjian') return modeMap['洛瑟菈'];
        if (membersBase.some(x => x === '緋雪' || x === '穗穗' || x === '千咲' || x === '冰主') || targetElem === '冷凝') return 'shuangjian';
        if (membersBase.some(x => x === '西格莉卡' || x === '弗洛洛' || x === '仇遠' || x === '嘉貝莉娜' || x === '坎特蕾拉')) return 'echo';
        return 'shuangjian';
    };
    const inferAnnaMode = () => {
        if (modeMap?.['安娜'] === 'hengxie' || modeMap?.['安娜'] === 'zhenxie') return modeMap['安娜'];
        const hasOtherZhenxie = membersBase.some(x => x && x !== '安娜' && x !== '露希爾' && x !== '莫寧' && Boolean(getCharOffsetCapabilities?.(x, modeMap?.[x] || null)?.zhenxie));
        const hasOtherHengxie = membersBase.some(x => x && x !== '安娜' && x !== '露希爾' && Boolean(getCharOffsetCapabilities?.(x, modeMap?.[x] || null)?.hengxie));
        if (hasOtherZhenxie && !hasOtherHengxie) return 'zhenxie';
        return 'hengxie';
    };

    const result = [];
    for (let mi = 0; mi < memberMeta.length; mi++) {
        const { mb, hasCustomLoadout, customSlot, roverAttr } = memberMeta[mi];
        const activeSlot = (hasCustomLoadout && customSlot) ? customSlot : getDefaultSlotConfig(mb, 0, roverAttr);

        const resMode = mb === '洛瑟菈'
            ? inferLuoselaMode()
            : (mb === '安娜'
                ? inferAnnaMode()
                : (mb === '達妮婭'
                    ? (modeMap?.['達妮婭'] || (deniaJixieTeam ? 'jixie' : 'jubeo'))
                    : (modeMap?.[mb] || undefined)));
        const activeStats = computeCharEffectiveStats(mb, activeSlot, { roverAttr, teamOffsetCaps, isSupportTeammate: true, resonanceMode: resMode });
        const sm = activeStats.mods || {};
        let dm = sm;
        let defaultStats = null;
        if (hasCustomLoadout) {
            const defaultSlot = getDefaultSlotConfig(mb, 0, roverAttr);
            defaultStats = computeCharEffectiveStats(mb, defaultSlot, { roverAttr, teamOffsetCaps, isSupportTeammate: true, resonanceMode: resMode });
            dm = defaultStats.mods || {};
        }

        const passive = makeZeroSharedObj();
        const outro = makeZeroSharedObj();
        const ult = makeZeroSharedObj();
        const echo15s = makeZeroSharedObj();
        const delta = makeZeroSharedObj();

        for (const k of keys) {
            passive[k] += Number(sm[k] || 0);
            if (hasCustomLoadout) {
                delta[k] += Number(sm[k] || 0) - Number(dm[k] || 0);
            }
        }
        // 剪心輯夢之影 (Set 31) 同名效果之間不可疊加 (+20 teamTuneAmp 全隊僅計算一次)
        if (hasSet31Equipped(activeSlot) && Number(sm.teamTuneAmp || 0) >= 20) {
            if (targetHasSet31 || set31SharedApplied) {
                passive.teamTuneAmp = Math.max(0, passive.teamTuneAmp - 20);
            } else {
                set31SharedApplied = true;
            }
        }
        // 心懷明日之誓 (Set 40) 同名效果之間不可疊加 (依 ER 動態最高 +25% 全屬傷，全隊僅計算一次)
        if (hasSet40Equipped(activeSlot)) {
            const set40Share = Number(Math.min(25, Math.max(0, Number(activeStats.er || 100)) * 0.1).toFixed(2));
            if (targetHasSet40 || set40SharedApplied) {
                passive.teamElemDmgPct = Math.max(0, passive.teamElemDmgPct - set40Share);
            } else {
                set40SharedApplied = true;
            }
        }

        // 首位聲骸延奏交接增益 (如 格洛獁圖 200131 延奏 +12% 冷凝、海維夏 280036 +10% 全屬傷、達妮婭 280040 +12% 熱熔、絕息魄 200154 +12% 導電、迷朧幻蛾 200134 +12% 攻)
        const mainEchoOverride = MAIN_ECHO_EXACT_OVERRIDES_DB[Number(activeSlot?.mainEchoId)];
        if (mainEchoOverride?.outroNext) {
            const on = mainEchoOverride.outroNext;
            if (!on.elemAttr || on.elemAttr === targetElem) {
                if (on.teamElemDmgPct) echo15s.teamElemDmgPct += on.teamElemDmgPct;
                if (on.teamAtkPct) echo15s.teamAtkPct += on.teamAtkPct;
            }
        }

        // 莉莉基礎技能組團隊增益: 延奏《薰香綻放》全加深+25%、解放《夢芳》、回路《斑白眠夢》(同奏攻擊+聲骸雙暴)
        if (mb === '莉莉') {
            const liliEr = Number(activeStats.er || 100);
            const erOver190 = Math.max(0, liliEr - 190);
            const perStackAtk = Math.min(7, erOver190 * 0.1);
            const mengfangStacks = Number(activeStats.rc || 0) >= 1 ? 2 : 1;
            outro.teamAmplifyPct += 25;
            ult.teamAtkPct += perStackAtk * mengfangStacks;
            if (Number(activeStats.rc || 0) >= 2) {
                ult.teamCritRate += 2 * mengfangStacks;
                ult.teamCritDmg += 6 * mengfangStacks;
            }
            if (targetCaps.concerto || teamOffsetCaps.concerto) {
                const s6Mult = Number(activeStats.rc || 0) >= 6 ? 1.5 : 1.0;
                ult.teamAtkPct += perStackAtk * 2 * s6Mult;
            }
            passive.teamEchoCritRate += Math.min(10, (erOver190 / 0.7) * 0.1);
            passive.teamEchoCritDmg += Math.min(20, (erOver190 / 0.7) * 0.2);
        }
        // 安娜延奏《殘香》(16s 單體下位)：恆諧=全加深15%+普攻加深25%；震諧=全加深15%(目標觸發震諧偏移升至40%)；S6額外+25%全加深
        // 回路《浴血》(16s)：40層嗜血=+40%傷害加成 (S2震諧+40%)；偏諧效率溢出轉諧度破壞增幅 (每10% +8上限40，S2恆諧額外+12上限60)
        if (mb === '安娜') {
            const annaRc = Number(activeStats.rc || 0);
            if (resMode === 'zhenxie') {
                outro.teamAmplifyPct += (targetCaps.zhenxie ? 40 : 15);
            } else {
                outro.teamAmplifyPct += 15;
                outro.teamBasicAmpPct += 25;
            }
            if (annaRc >= 6) outro.teamAmplifyPct += 25;
            outro.teamElemDmgPct += 40;
            if (annaRc >= 2 && resMode === 'zhenxie') outro.teamElemDmgPct += 40;
            let offTuneOver100 = 0;
            const luMember = memberMeta.find(mm => mm.mb === '露希爾');
            if (luMember) {
                offTuneOver100 += 50; // 收杆準備
                const luSlot = (luMember.hasCustomLoadout && luMember.customSlot) ? luMember.customSlot : getDefaultSlotConfig('露希爾', 0, luMember.roverAttr);
                if (Number(luSlot?.rc || 0) >= 2 && (targetCaps.hengxie || targetCaps.zhenxie)) offTuneOver100 += 20;
            }
            if (membersBase.includes('琳奈')) offTuneOver100 += 40;
            if (membersBase.includes('莫寧')) offTuneOver100 += 50;
            const tuneEligible = (resMode === 'hengxie' && targetCaps.hengxie) || (resMode === 'zhenxie' && targetCaps.zhenxie);
            let activeAnnaTune = 0;
            if (tuneEligible && offTuneOver100 >= 10) {
                const steps = Math.floor(offTuneOver100 / 10);
                activeAnnaTune = Math.min(40, steps * 8) + ((annaRc >= 2 && resMode === 'hengxie') ? Math.min(60, steps * 12) : 0);
                outro.teamTuneAmp += activeAnnaTune;
            }
            if (hasCustomLoadout && defaultStats) {
                const defRc = Number(defaultStats.rc || 0);
                if (annaRc >= 6 && defRc < 6) delta.teamAmplifyPct += 25;
                if (annaRc >= 2 && defRc < 2 && resMode === 'zhenxie') delta.teamElemDmgPct += 40;
                if (annaRc >= 2 && defRc < 2 && resMode === 'hengxie' && tuneEligible && offTuneOver100 >= 10) {
                    const steps = Math.floor(offTuneOver100 / 10);
                    delta.teamTuneAmp += Math.min(60, steps * 12);
                }
            }
        }
        // 露希爾延奏《路見不平》(30s 全隊全加深+25%) + 回路《塑心·同調/追緝》(ER>100% 每0.8%→0.1%攻，各上限20%) + S2《塑心·奇襲》(ER>100% 每1%→0.25%暴傷，上限40%)
        if (mb === '露希爾') {
            const luRc = Number(activeStats.rc || 0);
            const luErOver100 = Math.max(0, Number(activeStats.er || 100) - 100);
            const atkPerBuff = Math.min(20, (luErOver100 / 0.8) * 0.1);
            const targetAppliesOffset = Boolean(targetCaps.hengxie || targetCaps.zhenxie);
            outro.teamAmplifyPct += 25;
            const activeUltAtk = luRc >= 1
                ? (atkPerBuff * 2)
                : (targetAppliesOffset ? (atkPerBuff * 2) : (teamOffsetCaps.hengxie ? atkPerBuff : 0));
            ult.teamAtkPct += activeUltAtk;
            const activeUltCd = (luRc >= 2 && targetAppliesOffset) ? Math.min(40, luErOver100 * 0.25) : 0;
            ult.teamCritDmg += activeUltCd;
            if (hasCustomLoadout && defaultStats) {
                const defRc = Number(defaultStats.rc || 0);
                const defErOver100 = Math.max(0, Number(defaultStats.er || 100) - 100);
                const defAtkPerBuff = Math.min(20, (defErOver100 / 0.8) * 0.1);
                const defaultUltAtk = defRc >= 1
                    ? (defAtkPerBuff * 2)
                    : (targetAppliesOffset ? (defAtkPerBuff * 2) : (teamOffsetCaps.hengxie ? defAtkPerBuff : 0));
                const defaultUltCd = (defRc >= 2 && targetAppliesOffset) ? Math.min(40, defErOver100 * 0.25) : 0;
                delta.teamAtkPct += (activeUltAtk - defaultUltAtk);
                delta.teamCritDmg += (activeUltCd - defaultUltCd);
            }
        }
        // 琳奈基礎延奏《有空一起兜風！》: 全傷害加深 +15%、共解加深 +25% + 共解《爆炸噴塗》全隊造傷 +24% + 視覺衝擊全隊諧度破壞增幅 +40
        if (mb === '琳奈') {
            outro.teamAmplifyPct += 15;
            outro.teamLibAmpPct += 25;
            ult.teamElemDmgPct += 24;
            passive.teamTuneAmp += 40;
        }
        // 莫寧基礎延奏《全隊全傷害加深 +25%》＋ 干涉標記《目標受到傷害提升最高 +40% (260%共效吃滿)》
        if (mb === '莫寧') {
            outro.teamAmplifyPct += 25;
            const moningErOver100 = Math.max(0, Number(activeStats.er || 100) - 100);
            ult.teamElemDmgPct += Math.min(40, moningErOver100 * 0.25);
        }
        if (mb === '守岸人') {
            outro.teamAmplifyPct += 15;
            ult.teamCritRate += 12.5;
            ult.teamCritDmg += 25;
        }
        if (mb === '維里奈') {
            outro.teamAmplifyPct += 15;
            ult.teamAtkPct += 20;
        }
        if (mb === '白芷') {
            outro.teamAmplifyPct += 15;
            ult.teamAtkPct += 15;
        }
        if (mb === '卜靈') {
            // [Client Verified] 延奏全傷害加深 +15%；雷法·三才合一為登場角色共鳴技能傷害加成 +25% (S6 提升至 +50%)，非技能加深
            outro.teamAmplifyPct += 15;
            ult.teamSkillDmgPct += Number(activeStats.rc || 0) >= 6 ? 50 : 25;
        }
        // [Client Verified] 穗穗：延奏《淥水盈盈》全隊全傷害加深 +25% (30s)、攻擊 +15%；S2《山河水境》附加異常/霜漸後暴擊傷害 +50%
        if (mb === '穗穗') {
            outro.teamAmplifyPct += 25;
            ult.teamAtkPct += 15;
            if (Number(activeStats.rc || 0) >= 2 && Number(sm.teamCritDmg || 0) < 50 && (targetCaps.anomaly || teamOffsetCaps.anomaly || targetCaps.shuangjian || teamOffsetCaps.shuangjian)) {
                ult.teamCritDmg += 50;
                if (hasCustomLoadout) delta.teamCritDmg += 50;
            }
        }
        if (mb === '千咲') {
            outro.teamElemDmgPct += 20;
            outro.teamIgnoreDefPct += 18;
        }
        if (mb === '達妮婭') {
            if (resMode === 'jixie') {
                passive.teamTuneAmp += 50; // 蝕刻繁彩(集諧): 隊伍角色諧度破壞增幅 +10 + 偏諧效率溢出 +40 = +50
            }
            if (targetCaps.jixie || targetBase === '清宵' || targetBase === '陸·赫斯') {
                outro.teamAmplifyPct += 40; // 集諧模態延奏《未竟的謊言》：全傷害加深 15%→40%
            } else if (targetCaps.jubao || !targetCaps.jixie) {
                outro.teamAnomalyAmpPct += 60; // 聚爆模態延奏《未竟的謊言》：聚爆效應傷害加深 60%
            }
        }
        if (mb === '秧秧·玄翎' && targetElem === '湮滅') {
            outro.teamElemAmpPct += 20;
        }
        if (mb === '鎖暝') {
            const hasTongzou = Boolean(targetCaps.concerto || teamOffsetCaps.concerto);
            if (targetElem === '導電') {
                outro.teamElemAmpPct += 20;
                passive.teamElemDmgPct += (hasTongzou ? 70 : 30);
            }
            if (hasTongzou) outro.teamSkillAmpPct += 25;
            if (Number(activeStats.rc || 0) >= 2 && hasTongzou) {
                outro.teamCritDmg += 34; // S2 延奏 10% + 4層同奏*6% = 34% 暴傷
            }
        }
        if (mb === '蕾貝卡') {
            outro.teamAmplifyPct += 15;
            outro.teamHeavyAmpPct += 25;
            if (targetBase === '露西') passive.teamAmplifyPct += 15; // Edgerunner Bonds
            if (targetCaps.haipo || targetBase === '露西') passive.teamTuneAmp += 30; // 該你了！ Tag, You're It! +30 諧度破壞增幅
        }
        if (mb === '散華') outro.teamBasicAmpPct += 38;
        if (mb === '莫特斐') outro.teamHeavyAmpPct += 38;
        if (mb === '燈燈') outro.teamSkillAmpPct += 38;
        if (mb === '鑒心') outro.teamLibAmpPct += 38;
        if (mb === '尤諾') {
            outro.teamHeavyAmpPct += 50;
            // [Client Verified] 滿月領域/蒼白死光的祝頌 (護盾隊友可疊滿 10 層 -> +40% 全傷害加深)
            if (getCharMechanics(targetBase)?.shield) ult.teamAmplifyPct += 40;
        }
        if (mb === '贊妮' && targetElem === '衍射') outro.teamElemAmpPct += 20;
        if (mb === '愛彌斯') outro.teamAmplifyPct += 20;
        if (mb === '長離') {
            if (targetElem === '熱熔') outro.teamElemAmpPct += 20;
            outro.teamLibAmpPct += 25;
        }
        if (mb === '丹瑾' && targetElem === '湮滅') outro.teamElemAmpPct += 23;
        if (mb === '秋水' && targetElem === '氣動') outro.teamElemAmpPct += 23;
        if (mb === '卡提希婭' && targetElem === '氣動' && (targetCaps.anomaly || teamOffsetCaps.anomaly)) outro.teamElemAmpPct += 17.5;
        if (mb === '弗洛洛') {
            if (targetElem === '湮滅') outro.teamElemAmpPct += 20;
            outro.teamHeavyAmpPct += 25;
        }
        if (mb === '緋雪' && targetElem === '冷凝') outro.teamElemAmpPct += 20;
        if (mb === '奧古斯塔') outro.teamAmplifyPct += 15;
        if (mb === '桃祈') outro.teamSkillAmpPct += 38;
        if (mb === '露西') {
            outro.teamBasicAmpPct += 25;
            outro.teamAmplifyPct += 20;
        }
        if (mb === '漂泊者' && roverAttr === '導電' && (targetCaps.anomaly || teamOffsetCaps.anomaly)) outro.teamAmplifyPct += 25;
        if (mb === '漂泊者' && roverAttr === '衍射' && Number(activeStats.rc || 0) >= 6 && targetElem === '衍射') {
            passive.teamResShredPct += 10; // 光主 S6 共鳴技能降低目標 10% 衍射抗性
        }
        if (mb === '心') {
            if (targetElem === '導電' && !targetCaps.concerto) outro.teamElemAmpPct += 20;
            else outro.teamAmplifyPct += 20;
        }
        // S2 屬性限定全隊屬傷過濾 (露帕限熱熔、洛可可限湮滅)
        if (mb === '露帕' && targetElem !== '熱熔' && Number(sm.teamElemDmgPct || 0) >= 40) {
            passive.teamElemDmgPct = Math.max(0, passive.teamElemDmgPct - 40);
        }
        if (mb === '洛可可' && targetElem !== '湮滅' && Number(sm.teamElemDmgPct || 0) >= 40) {
            passive.teamElemDmgPct = Math.max(0, passive.teamElemDmgPct - 40);
        }
        if (mb === '仇遠') {
            outro.teamEchoAmpPct += 50;
            ult.teamCritDmg += 30;
        }
        if (mb === '折枝') {
            outro.teamSkillAmpPct += 25;
            if (targetElem === '冷凝') outro.teamElemAmpPct += 20;
        }
        if (mb === '吟霖') {
            outro.teamLibAmpPct += 25;
            if (targetElem === '導電') outro.teamElemAmpPct += 20;
        }
        if (mb === '洛可可') {
            outro.teamBasicAmpPct += 25;
            ult.teamAtkPct += 10;
            if (targetElem === '湮滅') outro.teamElemAmpPct += 20;
        }
        if (mb === '坎特蕾拉') {
            outro.teamSkillAmpPct += 25;
            if (targetElem === '湮滅') outro.teamElemAmpPct += 20;
        }
        if (mb === '布蘭特') {
            outro.teamSkillAmpPct += 25;
            if (targetElem === '熱熔') outro.teamElemAmpPct += 20;
        }
        if (mb === '露帕') {
            outro.teamBasicAmpPct += 25;
            passive.teamAtkPct += 18;
            if (targetElem === '熱熔') outro.teamElemAmpPct += 20;
        }
        if (mb === '夏空') {
            ult.teamElemDmgPct += 24;
            outro.teamAnomalyAmpPct += 100; // 延奏《和聲引風》：風蝕效應傷害加深 100%（不套用至非效應直傷）
        }
        if (mb === '菲比') {
            if (targetElem === '衍射') passive.teamResShredPct += 10;
            if (targetBase === '贊妮' || targetCaps.guangzao || targetCaps.anomaly) {
                // 告解狀態延奏《傾聽之心·默禱》：光噪效應傷害加深 100% + S2《淚水中飄搖的孤船》額外 +120%
                const wantFrazzle = 100 + (Number(activeStats.rc || 0) >= 2 ? 120 : 0);
                outro.teamAnomalyAmpPct += wantFrazzle;
            }
        }
        // 洛瑟菈：霜漸模態 (固有1減冷凝抗8% + 延奏7% = 15%，延奏霜漸效應加深 +60%，S2 霜漸加深 +80%) vs 聲骸模態 (固有1 +25% + S2 +40% 聲骸傷害加成，兩者互斥)
        if (mb === '洛瑟菈') {
            if (resMode === 'shuangjian') {
                const alreadyShred = Number(sm.teamResShredPct || 0);
                outro.teamResShredPct += Math.max(0, 15 - alreadyShred);
                outro.teamAnomalyAmpPct += 60; // 延奏《蒙太奇》霜漸效應傷害加深 60%
                passive.teamEchoDmgPct = Math.max(0, passive.teamEchoDmgPct - Number(sm.teamEchoDmgPct || 0));
            } else if (targetCaps.echo || targetBase === '西格莉卡') {
                const alreadyEcho = Number(sm.teamEchoDmgPct || 0);
                const wantEcho = 25 + (Number(activeStats.rc || 0) >= 2 ? 40 : 0);
                passive.teamEchoDmgPct += Math.max(0, wantEcho - alreadyEcho);
            }
        }

        const isGlobalOutro = GLOBAL_30S_OUTRO_CHARS.has(mb);
        const outroDurSec = isGlobalOutro ? 30 : (mb === '千咲' || mb === '夏空' ? 30 : (mb === '安娜' ? 16 : 14));
        const ultDurSec = ULT_FIELD_DURATION[mb] || 25;
        result.push(Object.freeze({
            caster: mb,
            isGlobalOutro,
            isTeamWideOutro: isGlobalOutro || mb === '千咲' || mb === '夏空',
            outroDurSec,
            ultDurSec,
            passive: freezeSharedObj(passive),
            outro: freezeSharedObj(outro),
            ult: freezeSharedObj(ult),
            echo15s: freezeSharedObj(echo15s),
            delta: freezeSharedObj(delta)
        }));
    }

    const frozenList = Object.freeze(result);
    setBoundedMap(_perTeammateBuffsCache, cacheKey, frozenList, 2000, 500);
    return frozenList;
}

export function getTeammateSharedBuffs(targetCharName, team, env) {
    if (!team) return { active: makeZeroSharedObj(), delta: makeZeroSharedObj() };

    const loadouts = (env && env.charLoadouts) ? env.charLoadouts : (globalStore?.charLoadouts || {});
    const targetBase = getBase(targetCharName);
    const targetElem = getCharElement(targetCharName);
    const members = [team.c1, team.c2, team.c3].filter(Boolean);
    const modeMap = team?.appliedDualModes || null;
    const modeSig = modeMap
        ? members.map(m => modeMap[getBase(m)] || modeMap[m] || '').join(',')
        : '';
    const keyParts = [targetCharName || '', targetBase, targetElem, modeSig];
    for (let i = 0; i < members.length; i++) {
        const m = members[i];
        const mb = getBase(m);
        if (!mb || mb === targetBase) {
            keyParts.push(`${m}=SELF`);
            continue;
        }
        const entry = loadouts[m] || loadouts[mb];
        const hasCustomLoadout = Boolean(entry && Array.isArray(entry.slots) && entry.slots.length > 0);
        const slotIdx = hasCustomLoadout && entry.activeSlot === 1 ? 1 : 0;
        const customSlot = hasCustomLoadout ? (entry.slots[slotIdx] || entry.slots[0]) : null;
        const slotSig = hasCustomLoadout ? buildSlotCombatSignature(customSlot) : 'def';
        keyParts.push(`${m}:${slotSig}`);
    }
    const cacheKey = keyParts.join('##');
    const cached = _sharedBuffsCache.get(cacheKey);
    if (cached) {
        return { active: { ...cached.active }, delta: { ...cached.delta } };
    }

    const breakdown = getPerTeammateSharedBuffBreakdown(targetCharName, team, env);
    const active = makeZeroSharedObj();
    const delta = makeZeroSharedObj();
    for (let i = 0; i < breakdown.length; i++) {
        const b = breakdown[i];
        for (const k of SHARED_BUFF_KEYS) {
            active[k] += (b.passive[k] || 0) + (b.outro[k] || 0) + (b.ult[k] || 0) + (b.echo15s[k] || 0);
            delta[k] += (b.delta[k] || 0);
        }
    }
    // Preserve legacy floor clamps if any cross-caster subtraction applied
    for (const k of SHARED_BUFF_KEYS) {
        if (active[k] < 0) active[k] = 0;
    }

    const frozen = Object.freeze({ active: Object.freeze({ ...active }), delta: Object.freeze({ ...delta }) });
    setBoundedMap(_sharedBuffsCache, cacheKey, frozen, 2000, 500);
    return { active, delta };
}

export function getSharedSkillTypeDmgPct(sharedObj, skillType) {
    if (!sharedObj) return 0;
    switch (skillType) {
        case '普攻': return Number(sharedObj.teamBasicDmgPct || 0);
        case '重擊': return Number(sharedObj.teamHeavyDmgPct || 0);
        case '共技': return Number(sharedObj.teamSkillDmgPct || 0);
        case '共解': return Number(sharedObj.teamLibDmgPct || 0);
        case '聲骸':
        case '聲骸技能': return Number(sharedObj.teamEchoDmgPct || 0);
        default: return 0;
    }
}

function getRepresentativeSkillsForChar(baseName, elem, team = null, charName = null) {
    const kit = ROLE_SKILLS_DB[baseName] || [];
    const coreTypes = ['普攻', '重擊', '共技', '共解'];
    const defaultWeights = { '普攻': 0.20, '重擊': 0.30, '共技': 0.25, '共解': 0.25 };

    let typeWeights = { ...defaultWeights };
    if (team && Array.isArray(team.gridData) && team.gridData.length > 0) {
        let charDmgTotal = 0;
        const byType = {};
        for (const n of team.gridData) {
            const nc = getBase(n?.char || team.c1);
            if (nc !== baseName && n?.char !== charName) continue;
            const d = parseFloat(n?.dmg) || 0;
            if (d <= 0) continue;
            const st = n?.skillType || n?.skill || '普攻';
            byType[st] = (byType[st] || 0) + d;
            charDmgTotal += d;
        }
        if (charDmgTotal > 0) {
            typeWeights = {};
            for (const [st, d] of Object.entries(byType)) {
                typeWeights[st] = d / charDmgTotal;
            }
        }
    }

    const entries = [];
    for (const [st, weight] of Object.entries(typeWeights)) {
        if (weight <= 0) continue;
        const candidates = kit.filter(s => s.skillType === st);
        const bestSkill = candidates.sort((a, b) => (b.mvPct || 0) - (a.mvPct || 0))[0]
            || { mvPct: 120, skillType: st, statType: 'atk', element: elem, isGenericDummy: true };
        entries.push({ skill: bestSkill, weight });
    }
    if (entries.length === 0) {
        for (const st of coreTypes) {
            const candidates = kit.filter(s => s.skillType === st);
            const bestSkill = candidates.sort((a, b) => (b.mvPct || 0) - (a.mvPct || 0))[0]
                || { mvPct: 120, skillType: st, statType: 'atk', element: elem, isGenericDummy: true };
            entries.push({ skill: bestSkill, weight: defaultWeights[st] });
        }
    }
    return entries;
}

export function getCharOffensivePowerRatio(charName, env, team = null) {
    const lo = getEffectiveCharLoadout(charName, env);
    const baseName = getBase(charName);
    const shared = getTeammateSharedBuffs(charName, team, env);
    const hasTeamBaseline = Boolean(team?.baselineLoadouts && Object.keys(team.baselineLoadouts).length > 0);
    let effDelta = shared.delta;
    let baseLo = null;
    if (hasTeamBaseline) {
        const baseEnv = { ...(env || {}), charLoadouts: buildBaselineCharLoadouts(team) };
        baseLo = getEffectiveCharLoadout(charName, baseEnv);
        const baseShared = getTeammateSharedBuffs(charName, team, baseEnv);
        effDelta = {};
        for (const k of SHARED_BUFF_KEYS) {
            effDelta[k] = (shared.active[k] || 0) - (baseShared.active[k] || 0);
        }
    }
    const hasSharedDelta = Object.values(effDelta).some(v => Math.abs(v) > 0.01);
    if ((!lo.hasCustomLoadout || !lo.stats || !lo.defaultStats) && !hasSharedDelta && !hasTeamBaseline) return 1.0;

    const roverAttr = lo.roverAttr || '衍射';
    const defStats = (baseLo && baseLo.stats) || lo.defaultStats || computeCharEffectiveStats(baseName, getDefaultSlotConfig(baseName, 0, roverAttr), { roverAttr });
    const actStats = lo.stats || defStats;

    const entries = getRepresentativeSkillsForChar(baseName, actStats.element, team, charName);
    let weightedActive = 0;
    let weightedBase = 0;
    for (const { skill, weight } of entries) {
        const isEchoSkill = skill.skillType === '聲骸' || skill.skillType === '聲骸技能';
        const isAnomOrDual = skill.skillType === '效應' || Boolean(skill.alsoCountsAsAnomaly);
        const isAnomOnly = skill.skillType === '效應';
        const actD = calcRealSkillDamage({
            charName: baseName,
            stats: actStats,
            skill,
            extraAtkPct: isAnomOnly ? 0 : effDelta.teamAtkPct,
            extraDmgBonusPct: isAnomOnly ? 0 : (effDelta.teamElemDmgPct + getSharedSkillTypeDmgPct(effDelta, skill.skillType)),
            extraAmplifyPct: effDelta.teamAmplifyPct + (isEchoSkill ? effDelta.teamEchoAmpPct : 0) + (isAnomOrDual ? effDelta.teamAnomalyAmpPct : 0),
            extraResShredPct: effDelta.teamResShredPct,
            extraCritDmg: isAnomOnly ? 0 : effDelta.teamCritDmg,
            critMode: 'expected'
        }).rawDamage;
        const baseD = calcRealSkillDamage({
            charName: baseName,
            stats: defStats,
            skill,
            critMode: 'expected'
        }).rawDamage;
        weightedActive += actD * weight;
        weightedBase += baseD * weight;
    }
    if (!weightedBase || weightedBase <= 0) return 1.0;

    const activeCr = Math.max(0, Math.min(1, actStats.critRate / 100));
    const activeCd = Math.max(1, (actStats.critDmg + effDelta.teamCritDmg) / 100);
    const baseCr = Math.max(0, Math.min(1, defStats.critRate / 100));
    const baseCd = Math.max(1, defStats.critDmg / 100);
    const activeCritF = (1 - activeCr) + activeCr * activeCd;
    const baseCritF = (1 - baseCr) + baseCr * baseCd;
    const activeNonCrit = activeCritF > 0 ? weightedActive / activeCritF : weightedActive;
    const baseNonCrit = baseCritF > 0 ? weightedBase / baseCritF : weightedBase;
    const cdFactor = activeCd / (baseCd || 1);
    return Math.max(0.2, Math.min(8.0, (activeNonCrit / (baseNonCrit || 1)) * cdFactor));
}

const _charMechCache = new Map();
export function getCharMechanics(charName, modeOverride = null, rcOverride = null) {
    if (!charName) return null;
    const base = getBase(charName);
    const lookupKey = (ROLE_SKILLS_DB[charName] || CLIENT_ROLE_BUFF_OVERRIDES?.tags?.[charName]) ? charName : base;
    const effRc = rcOverride !== null && rcOverride !== undefined ? Number(rcOverride) : 0;
    const cacheKey = `${lookupKey}::${modeOverride || ''}::${rcOverride !== null && rcOverride !== undefined ? effRc : ''}`;
    if (_charMechCache.has(cacheKey)) return _charMechCache.get(cacheKey);
    const caps = getCharOffsetCapabilities ? getCharOffsetCapabilities(lookupKey, modeOverride) : {};
    const skills = ROLE_SKILLS_DB[lookupKey] || ROLE_SKILLS_DB[base] || [];
    const rcs = ROLE_RC_DB[lookupKey] || ROLE_RC_DB[base] || [];
    const inhs = (ROLE_INHERENT_DB && (ROLE_INHERENT_DB[lookupKey] || ROLE_INHERENT_DB[base])) || [];
    const blob = [
        ...skills.map(s => `${s.name || ''} ${s.skillType || ''} ${s.fixedCritNote || ''}`),
        ...rcs.map(r => `${r.name || ''} ${r.desc || ''}`),
        ...inhs.map(r => `${r.name || ''} ${r.desc || ''}`)
    ].join(' ');
    const tagOv = CLIENT_ROLE_BUFF_OVERRIDES?.tags?.[charName] || CLIENT_ROLE_BUFF_OVERRIDES?.tags?.[lookupKey] || CLIENT_ROLE_BUFF_OVERRIDES?.tags?.[base] || null;
    const minRc = Number(tagOv?.shieldMinRc || 0);
    const regexShield = /獲得護盾|生成護盾|提供護盾|護盾量|產生護盾|賦予護盾|形成護盾|護盾持續|的護盾|盾量/.test(blob);
    const hasAnyShield = tagOv?.shield !== undefined
        ? (Boolean(tagOv.shield) && effRc >= minRc)
        : regexShield;
    const selfShieldOnly = Boolean(hasAnyShield && tagOv?.selfShieldOnly);
    const teamShield = Boolean(hasAnyShield && !selfShieldOnly);
    const selfShield = Boolean(hasAnyShield);
    const echoDmg = Boolean(
        skills.some(s => s.skillType === '聲骸' || s.skillType === '聲骸技能')
        && !(base === '洛瑟菈' && modeOverride === 'shuangjian')
    );
    const zhenxieApplier = Boolean(caps.zhenxie && caps.tuneShift);
    const mech = {
        tuneShift: Boolean(caps.tuneShift),
        zhenxie: Boolean(caps.zhenxie),
        zhenxieApplier,
        jixie: Boolean(caps.jixie),
        hengxie: Boolean(caps.hengxie),
        haipo: Boolean(caps.haipo),
        anomaly: Boolean(caps.anomaly),
        frostbite: Boolean(caps.frostbite),
        shield: selfShield,
        selfShield,
        teamShield,
        selfShieldOnly,
        echoDmg,
        concerto: Boolean(caps.concerto || (!modeOverride && !DUAL_MODE_ROLES?.[base] && /同奏/.test(blob)))
    };
    _charMechCache.set(cacheKey, mech);
    return mech;
}

/**
 * 估算單一招式節點獲得之協奏能量（供矩陣起手 0 協奏閘門與同奏判斷共用）。
 */
export function estimateNodeConcertoGain(node, nBase = '', rcMap = {}) {
    const kbKey = node?.keybindStep?.key || '';
    const act = `${node?.action || ''} ${node?.skill || ''} ${node?.skillType || ''}`;
    if (kbKey === 'ULT' || /共解|解放|大招|liberation|ult|萬鈞一斷|終末回環|如那期望般/i.test(act)) {
        return 20 + (nBase === '守岸人' && (rcMap['守岸人'] ?? 0) >= 3 ? 20 : 0);
    }
    if (kbKey === 'SKILL' || kbKey === 'ENH_SKILL' || /共技/.test(act)) return 20;
    if (kbKey === 'HEAVY' || kbKey === 'EXEC' || /重擊|回路/.test(act)) {
        return 15 + (nBase === '仇遠' && /忠烈/.test(act) ? 30 : 0);
    }
    if (kbKey === 'ECHO' || /聲骸/.test(act)) return 10;
    return 8;
}