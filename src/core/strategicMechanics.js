// src/core/strategicMechanics.js
// Unified Character Strategic Resource, Battle-Entry Ramp & Cross-Wave Carryover Engine (Client Verified)

import {
    ROLE_SKILLS_DB,
    MAIN_ECHOES_DB,
    getMatrixBuffsByVersion,
    getMatrixBuffMetaById,
    computeCharEffectiveStats,
    getDefaultSlotConfig,
    calcRealSkillDamage
} from '../data/buffsAndLoadoutsDb.js';
import { charData, charAttrMap } from '../data/characters.js';
import { CLIENT_MATRIX_38_BUFFS, CLIENT_MATRIX_40_BUFFS } from '../data/clientBuffMechanicsDb.js';
import { getEffectiveCharLoadout, getCharMechanics, getTeamOffsetCapabilities, estimateNodeConcertoGain } from './buffEngine.js';

const ROVER_VARIANTS = ['光主', '暗主', '風主', '雷主', '火主', '冰主', '衍射主', '湮滅主', '氣動主', '漂泊者·衍射', '漂泊者·湮滅', '漂泊者·氣動', '漂泊者·導電'];
const ROVER_ELEMENT_MAP = {
    '光主': '衍射', '暗主': '湮滅', '風主': '氣動', '雷主': '導電', '火主': '熱熔', '冰主': '冷凝',
    '衍射主': '衍射', '湮滅主': '湮滅', '氣動主': '氣動',
    '漂泊者·衍射': '衍射', '漂泊者·湮滅': '湮滅', '漂泊者·氣動': '氣動', '漂泊者·導電': '導電'
};
function getBase(n) {
    if (!n) return '';
    if (ROVER_VARIANTS.includes(n)) return '漂泊者';
    return String(n).replace(/\(.*\)|（.*）|S\d+/g, '').trim();
}
function getElement(n) {
    if (!n) return '';
    if (ROVER_ELEMENT_MAP[n]) return ROVER_ELEMENT_MAP[n];
    const b = getBase(n);
    return charAttrMap?.[n] || charAttrMap?.[b] || charData?.[b]?.element || '';
}

function buildFallbackMatrixCtx(team, env) {
    const baseCtx = env?.matrixContext || {};
    const members = [team?.c1, team?.c2, team?.c3].filter(Boolean);
    let autoTune = false, autoZhen = false, autoJi = false, autoHaipo = false;
    let autoAnom = false, autoFrost = false, autoShield = false, autoConc = false;
    for (const m of members) {
        const modeMap = team?.appliedDualModes;
        const bm = getBase(m);
        const mode = modeMap?.[bm] || modeMap?.[m] || null;
        const mc = getCharMechanics(m, mode);
        if (!mc) continue;
        if (mc.tuneShift) autoTune = true;
        if (mc.zhenxie) autoZhen = true;
        if (mc.jixie) autoJi = true;
        if (mc.haipo) autoHaipo = true;
        if (mc.anomaly) autoAnom = true;
        if (mc.frostbite) autoFrost = true;
        if (mc.shield) autoShield = true;
        if (mc.concerto) autoConc = true;
    }
    const grid = team?.gridData || [];
    const hasAnomalyNode = grid.some(n => n?.skill === '效應' || n?.skillType === '效應');
    const hasTuneNode = grid.some(n => /偏移/.test(`${n?.action || ''} ${n?.skill || ''} ${n?.skillType || ''}`));
    const hasTune = autoTune || hasTuneNode;
    const pick = (k, v) => (baseCtx[k] !== undefined ? Boolean(baseCtx[k]) : Boolean(v));
    return {
        teamHasTuneShift: pick('teamHasTuneShift', hasTune),
        teamHasAnomaly: pick('teamHasAnomaly', autoAnom || hasAnomalyNode),
        teamHasFrostbite: pick('teamHasFrostbite', autoFrost),
        teamHasZhenxie: pick('teamHasZhenxie', autoZhen && hasTune),
        teamHasJixie: pick('teamHasJixie', autoJi && autoTune),
        teamHasHaipo: pick('teamHasHaipo', autoHaipo),
        teamHasShield: pick('teamHasShield', autoShield),
        teamHasConcerto: pick('teamHasConcerto', autoConc)
    };
}

function resolveEnvCombatParams(team, env = {}) {
    const rawRes = env?.bossRes !== undefined
        ? parseFloat(env.bossRes)
        : (env?.enemyResPct !== undefined ? parseFloat(env.enemyResPct) / 100 : 0.10);
    const enemyRes = isNaN(rawRes) ? 0.10 : rawRes;
    const enemyLv = Number(env?.enemyLv || 100);

    let buffId = null;
    if (team?.forcedMatrixBuffId === 'none') {
        buffId = null;
    } else if (team?.appliedMatrixBuff?.buffId) {
        buffId = team.appliedMatrixBuff.buffId === 'none' ? null : team.appliedMatrixBuff.buffId;
    } else if (team?.forcedMatrixBuffId && team.forcedMatrixBuffId !== 'auto') {
        buffId = team.forcedMatrixBuffId;
    } else if (env?.matrixBuffId && env.matrixBuffId !== 'none' && env.matrixBuffId !== 'auto') {
        buffId = env.matrixBuffId;
    }
    return { enemyRes, enemyLv, buffId };
}

function loadMemberConfig(charName, env) {
    const baseName = getBase(charName);
    const lo = getEffectiveCharLoadout(charName, env);
    const slotCfg = lo.slot || getDefaultSlotConfig(baseName, 0, lo.roverAttr);
    const rc = Number(slotCfg?.rc ?? 0);
    const stats = lo.stats || computeCharEffectiveStats(baseName, slotCfg, { roverAttr: lo.roverAttr });
    return { baseName, lo, slotCfg, rc, stats };
}

/**
 * 評估戰略性儲備資源在當前波次應消耗幾點（k = 0 ~ charges）或保留。
 * 若呼叫端提供 unitDmg 與 estimateWaveKill 回呼，將針對 k = 0..charges 進行離散招式節點精算，
 * 找出最小可斬殺或最低溢傷且實質提前擊殺節點的最佳點數；否則維持向下相容之閾值判定。
 */
export function evaluateStrategicChargeDecision(profileOrParams, ctxArg = null) {
    const isSingleArg = ctxArg === null || ctxArg === undefined;
    const profile = isSingleArg ? { id: 'feixue_guiren' } : (profileOrParams || { id: 'feixue_guiren' });
    const ctx = isSingleArg ? (profileOrParams || {}) : ctxArg;

    const {
        charges,
        r,
        idx,
        hp,
        maxHp,
        rFactor = 1,
        lvlPenalty = 1,
        tLeft = 0,
        estDps = 0,
        unitDmg,
        estimateWaveKill,
        enforceFullChargeSpend = false
    } = ctx;

    if (!charges || charges <= 0 || hp <= 1e-6) {
        return { spend: false, spendCount: 0, reason: '無可用點數或目標已倒下' };
    }

    const hpPct = maxHp > 0 ? Math.round((hp / maxHp) * 100) : 0;
    const isFeixue = profile.id === 'feixue_guiren' || !profile.id;
    const unitLabel = isFeixue ? '點' : '次';

    // ------------------------------------------------------------------
    // 精算路徑：具單次爆發量與波次擊殺查找回呼時，逐點數 k = 0..charges 精算
    // ------------------------------------------------------------------
    if (typeof estimateWaveKill === 'function') {
        const effUnitDmg = unitDmg > 0
            ? unitDmg
            : (profile.burstWan || 0) * (rFactor ?? 1) * (lvlPenalty ?? 1);
        if (effUnitDmg <= 1e-6) {
            return { spend: false, spendCount: 0, reason: '單點實效傷害不足，暫時保留' };
        }

        const kMax = Math.min(charges, Math.max(1, Math.ceil(hp / effUnitDmg)));
        const baseRaw = estimateWaveKill(hp) || {};
        const base = {
            k: 0,
            ttk: Number.isFinite(baseRaw.ttk) ? baseRaw.ttk : 9999,
            overkillWan: Math.max(0, Number(baseRaw.overkillWan) || 0),
            killsInTime: Boolean(baseRaw.killsInTime),
            dmgInTLeft: Math.max(0, Number(baseRaw.dmgInTLeft) || 0),
            hasDiscreteNodes: Boolean(baseRaw.hasDiscreteNodes)
        };

        const candidates = [base];
        for (let k = 1; k <= kMax; k++) {
            const burstTotal = k * effUnitDmg;
            if (burstTotal >= hp - 1e-6) {
                candidates.push({
                    k,
                    isDirectKill: true,
                    remHp: 0,
                    burstTotal,
                    burstDealt: hp,
                    ttk: 0,
                    overkillWan: Math.max(0, burstTotal - hp),
                    killsInTime: true,
                    dmgInTLeft: hp,
                    hasDiscreteNodes: base.hasDiscreteNodes
                });
            } else {
                const remHp = hp - burstTotal;
                const out = estimateWaveKill(remHp) || {};
                candidates.push({
                    k,
                    isDirectKill: false,
                    remHp,
                    burstTotal,
                    burstDealt: burstTotal,
                    ttk: Number.isFinite(out.ttk) ? out.ttk : 9999,
                    overkillWan: Math.max(0, Number(out.overkillWan) || 0),
                    killsInTime: Boolean(out.killsInTime),
                    dmgInTLeft: Math.max(0, Number(out.dmgInTLeft) || 0),
                    hasDiscreteNodes: out.hasDiscreteNodes !== undefined ? Boolean(out.hasDiscreteNodes) : base.hasDiscreteNodes
                });
            }
        }

        const makeMetrics = (chosen, priority) => ({
            priority,
            ttkBefore: base.ttk,
            ttkAfter: chosen.ttk,
            timeSaved: Math.max(0, base.ttk - chosen.ttk),
            overkillBefore: base.overkillWan,
            overkillAfter: chosen.overkillWan,
            isDirectKill: Boolean(chosen.isDirectKill),
            directOverkillPct: chosen.isDirectKill
                ? Math.round((chosen.overkillWan / Math.max(1e-6, chosen.burstTotal)) * 100)
                : 0
        });

        const transTime = Math.max(0, Number(ctx.transTime ?? 1.5));
        const effDpsRef = Math.max(1, estDps || 10);

        // Priority A：壓線精算斬殺（常規超時無法斬殺，精算最適投入點數以壓在 tLeft 內拿下擊殺分並保留轉波後餘裕）
        if (!base.killsInTime) {
            const killCands = candidates.filter((c, ci) => ci >= 1 && c.killsInTime);
            if (killCands.length > 0) {
                const evalKillSurv = (c) => {
                    const remAfterTrans = Math.max(0, tLeft - c.ttk - transTime);
                    const remCharges = Math.max(0, charges - c.k);
                    const survVal = remAfterTrans > 0.05
                        ? (remAfterTrans * effDpsRef + remCharges * effUnitDmg)
                        : 0;
                    return survVal - c.overkillWan * 0.15;
                };
                let kKillCand = killCands[0];
                let bestKillVal = evalKillSurv(kKillCand);
                for (let ki = 1; ki < killCands.length; ki++) {
                    const c = killCands[ki];
                    const v = evalKillSurv(c);
                    if (v > bestKillVal + 1.0) {
                        bestKillVal = v;
                        kKillCand = c;
                    }
                }
                const timeSaved = Math.max(0, base.ttk - kKillCand.ttk);
                const overStr = kKillCand.isDirectKill
                    ? `直傷斬殺 溢傷 ${kKillCand.overkillWan.toFixed(1)}w`
                    : `壓至 ${kKillCand.ttk.toFixed(1)}s ≤ 剩餘 ${tLeft.toFixed(1)}s (溢傷 ${kKillCand.overkillWan.toFixed(1)}w)`;
                return {
                    spend: true,
                    spendCount: kKillCand.k,
                    reason: `壓線精算斬殺：僅需 ${kKillCand.k}${unitLabel} (常規 ${base.ttk.toFixed(1)}s 超時 → ${overStr}, 省 ${timeSaved.toFixed(1)}s)`,
                    metrics: makeMetrics(kKillCand, 'A')
                };
            }

            // Priority B：尾盤終波精算清倉（即使全放仍無法在 tLeft 內斬殺，精算不溢出殘血的最小消耗點數）
            const remHpAtTimeout = Math.max(0, hp - base.dmgInTLeft);
            if (remHpAtTimeout <= 1e-3) {
                return {
                    spend: false,
                    spendCount: 0,
                    reason: '尾盤常規輸出已近上限，無需補刀',
                    metrics: makeMetrics(base, 'B')
                };
            }
            const kDump = Math.min(kMax, Math.max(1, Math.ceil(remHpAtTimeout / effUnitDmg)));
            const timeoutOverkill = Math.max(0, kDump * effUnitDmg - remHpAtTimeout);
            const dumpCand = candidates[kDump] || candidates[candidates.length - 1];
            return {
                spend: true,
                spendCount: kDump,
                reason: `戰鬥尾聲剩餘點數消耗：常規於 ${tLeft.toFixed(1)}s 後仍剩 ${remHpAtTimeout.toFixed(1)}w，精算投入 ${kDump}${unitLabel} 補刀 (溢傷 ${timeoutOverkill.toFixed(1)}w)`,
                metrics: makeMetrics(dumpCand, 'B')
            };
        }

        const mustSpendOnFull = Boolean(isFeixue && enforceFullChargeSpend && charges >= 3);
        const holdOrForcedSpend = (holdReason, metricsPriority = 'D') => {
            if (mustSpendOnFull && candidates.length > 1) {
                const c1 = candidates[1];
                return {
                    spend: true,
                    spendCount: 1,
                    reason: `滿 3 點不可 0 消（短按必消 3 點），改以長按最小消耗 1 點並保留 2/3 點（原判：${holdReason}）`,
                    metrics: makeMetrics(c1, 'F')
                };
            }
            return {
                spend: false,
                spendCount: 0,
                reason: holdReason,
                metrics: makeMetrics(base, metricsPriority)
            };
        };

        // Priority C：抗性／減傷波保護（常規可於時限內擊殺時，保留待非抗性高分波）
        if (rFactor < 0.9) {
            return holdOrForcedSpend(
                `避開抗性/減傷波次 (實效倍率 ${rFactor.toFixed(2)}x < 0.90)，常規 ${base.ttk.toFixed(1)}s 可斬殺，保留待非抗性波`,
                'C'
            );
        }

        // Priority D-Rescue：轉波時間邊界搶救（常規雖能擊殺但剩餘時間不足以渡過轉場 transTime，導致剩餘點數於時限結束歸零浪費）
        if (base.killsInTime && (tLeft - base.ttk) <= transTime + 0.05 && charges > 0) {
            const crossCands = candidates.filter((c, ci) => ci >= 1 && (tLeft - c.ttk) > transTime + 0.05);
            if (crossCands.length > 0) {
                const evalCrossVal = (c) => (tLeft - c.ttk - transTime) * effDpsRef + Math.max(0, charges - c.k) * effUnitDmg - c.overkillWan * 0.15;
                let bestCross = crossCands[0];
                let bestCrossVal = evalCrossVal(bestCross);
                for (let ci = 1; ci < crossCands.length; ci++) {
                    const c = crossCands[ci];
                    const v = evalCrossVal(c);
                    if (v > bestCrossVal + 1.0) {
                        bestCrossVal = v;
                        bestCross = c;
                    }
                }
                const timeSaved = Math.max(0, base.ttk - bestCross.ttk);
                return {
                    spend: true,
                    spendCount: bestCross.k,
                    reason: `轉波邊界搶救：投入 ${bestCross.k}${unitLabel} 提前至 ${bestCross.ttk.toFixed(1)}s (跨過轉場 ${transTime.toFixed(1)}s, 省 ${timeSaved.toFixed(1)}s)`,
                    metrics: makeMetrics(bestCross, 'A')
                };
            }
        }

        // Priority D：常規波精算省時降溢傷（篩選不溢出且實質提前關鍵節點的點數）
        const highHpRatio = isFeixue ? 0.50 : 0.45;
        const highHpFloor = isFeixue ? 500 : 400;
        const isHighValueWave = (idx === 5 && hp >= maxHp * 0.25)
            || (hp >= maxHp * highHpRatio && (r >= 2 || hp >= highHpFloor));
        const isLateGame = tLeft <= (isFeixue ? 22 : 20) && hp > (estDps || 0) * 2.2;

        const evaluated = [];
        let rejectedDirectMaxOverkillPct = 0;
        let rejectedDirectHp = false;
        let rejectedSameNodeTrap = false;

        for (let k = 1; k < candidates.length; k++) {
            const c = candidates[k];
            const timeSaved = Math.max(0, base.ttk - c.ttk);
            const overkillSaved = Math.max(0, base.overkillWan - c.overkillWan);
            const overkillAdded = Math.max(0, c.overkillWan - base.overkillWan);
            const directOverkillPct = c.isDirectKill ? (c.overkillWan / Math.max(1e-6, c.burstTotal)) : 0;
            const leakedPct = overkillAdded / Math.max(1e-6, c.burstTotal);

            let valid = false;
            if (c.isDirectKill) {
                const directOk = directOverkillPct <= 0.35
                    && (timeSaved >= Math.max(1.2, c.k * 1.0) || (overkillSaved >= 15 && timeSaved >= 0.35));
                valid = directOk;
                if (!valid && directOverkillPct > 0.35) {
                    rejectedDirectHp = true;
                    rejectedDirectMaxOverkillPct = Math.max(rejectedDirectMaxOverkillPct, Math.round(directOverkillPct * 100));
                }
            } else {
                const netGainWan = timeSaved * effDpsRef + overkillSaved * 0.6 - overkillAdded * 1.2;
                const roiOk = isLateGame || idx === 5 || netGainWan >= c.burstTotal * 0.98;
                const nodeOk = timeSaved >= 0.35 && leakedPct <= 0.35 && roiOk;
                const waveOk = isHighValueWave
                    || isLateGame
                    || (base.hasDiscreteNodes && hp >= maxHp * 0.35 && overkillSaved >= 15 && timeSaved >= 0.8);
                valid = nodeOk && waveOk;
                if (!nodeOk && (isHighValueWave || isLateGame)) {
                    rejectedSameNodeTrap = true;
                }
            }

            if (valid) {
                evaluated.push({
                    ...c,
                    timeSaved,
                    overkillSaved,
                    overkillAdded,
                    directOverkillPct,
                    leakedPct
                });
            }
        }

        // 剔除被較少點數支配（邊際省時不足或邊際溢傷過高）的選項
        const kept = [];
        for (const c of evaluated) {
            let dominated = false;
            for (const prev of kept) {
                const dk = c.k - prev.k;
                const dTime = prev.ttk - c.ttk;
                const dOverkillAdded = Math.max(0, c.overkillWan - prev.overkillWan);
                const dBurst = dk * effUnitDmg;
                if (dTime < 0.35 * dk || (dOverkillAdded / Math.max(1e-6, dBurst)) > 0.35) {
                    dominated = true;
                    break;
                }
            }
            if (!dominated) kept.push(c);
        }

        if (kept.length > 0) {
            const scoreOf = (c) => {
                const netVal = c.timeSaved * effDpsRef + c.overkillSaved * 0.6 - c.overkillAdded * 1.5;
                return isLateGame ? netVal : (netVal / c.k);
            };
            const tol = isLateGame ? 0.02 : 0.05;
            let best = kept[0];
            let bestScore = scoreOf(best);
            for (let i = 1; i < kept.length; i++) {
                const cand = kept[i];
                const sc = scoreOf(cand);
                if (sc > bestScore * (1 + tol) || (sc >= bestScore * (1 - tol) && cand.k < best.k)) {
                    best = cand;
                    bestScore = sc;
                }
            }

            if (best.isDirectKill) {
                const pctStr = Math.round(best.directOverkillPct * 100);
                return {
                    spend: true,
                    spendCount: best.k,
                    reason: `精算直接斬殺：殘血 ${hp.toFixed(1)}w 投入 ${best.k}${unitLabel} (${best.burstTotal.toFixed(1)}w, 溢傷 ${best.overkillWan.toFixed(1)}w/${pctStr}%, 省 ${best.timeSaved.toFixed(1)}s)`,
                    metrics: makeMetrics(best, 'D')
                };
            }
            const tag = idx === 5
                ? (r > 0 ? `R${r}-5奇藏` : '第5波奇藏')
                : (isLateGame ? `尾盤${tLeft.toFixed(1)}s` : (r >= 2 ? `R${r}高分波` : (isHighValueWave ? '高血波' : '破節點降溢')));
            return {
                spend: true,
                spendCount: best.k,
                reason: `${tag}精算投入 ${best.k}${unitLabel}：TTK ${base.ttk.toFixed(1)}s→${best.ttk.toFixed(1)}s (省 ${best.timeSaved.toFixed(1)}s, 溢傷 ${base.overkillWan.toFixed(1)}w→${best.overkillWan.toFixed(1)}w)`,
                metrics: makeMetrics(best, 'D')
            };
        }

        if (rejectedDirectHp) {
            return holdOrForcedSpend(
                `防過度溢出保留：目標血量 ${hp.toFixed(1)}w 相對單發 ${effUnitDmg.toFixed(1)}w 溢傷高達 ${rejectedDirectMaxOverkillPct}% (>35%)，常規 ${base.ttk.toFixed(1)}s 可收尾`,
                'D'
            );
        }
        if (rejectedSameNodeTrap) {
            return holdOrForcedSpend(
                `防無效溢傷保留：常規 ${base.ttk.toFixed(1)}s 斬殺 (溢傷 ${base.overkillWan.toFixed(1)}w)，投入點數無法提前關鍵節點或溢傷 >35%`,
                'D'
            );
        }
        return holdOrForcedSpend(
            `R${r}-${idx} (${hpPct}%血 / 常規 ${base.ttk.toFixed(1)}s 溢傷 ${base.overkillWan.toFixed(1)}w) 權重或收益不足，保留待高分/破節點波`,
            'D'
        );
    }

    // ------------------------------------------------------------------
    // 向下相容舊版閾值呼叫（無 estimateWaveKill 回呼時）
    // ------------------------------------------------------------------
    if (isFeixue) {
        if (rFactor < 0.9) {
            if (tLeft <= 15 && hp > estDps * 2) {
                return { spend: true, spendCount: 1, reason: `戰鬥尾聲剩餘 ${tLeft.toFixed(1)}s，於抗性波提前消耗` };
            }
            return { spend: false, spendCount: 0, reason: `避開抗性/減傷波次 (實效倍率 ${rFactor.toFixed(2)}x < 0.90)` };
        }
        if (idx === 5 && hp >= maxHp * 0.25) {
            return { spend: true, spendCount: 1, reason: `5號位矩陣奇藏高分波 (血量 ${hpPct}% ≥ 25%) 優先消耗` };
        }
        if (hp >= maxHp * 0.50 && (r >= 2 || hp >= 500)) {
            return {
                spend: true,
                spendCount: 1,
                reason: r >= 2
                    ? `R${r} 高權重高血波次 (血量 ${hpPct}% ≥ 50%) 戰略爆發`
                    : `高血量滿血波次 (${Math.round(hp)}w / ${hpPct}%) 戰略爆發`
            };
        }
        if (tLeft <= 22 && hp > estDps * 2.5) {
            return { spend: true, spendCount: 1, reason: `戰鬥尾聲剩餘 ${tLeft.toFixed(1)}s，提前消耗以防浪費` };
        }
        if (idx === 5) return { spend: false, spendCount: 0, reason: `奇藏殘血 (${hpPct}% < 25%) 保留防溢傷` };
        if (hp < maxHp * 0.50) return { spend: false, spendCount: 0, reason: `低血殘血 (${hpPct}% < 50%) 保留防溢傷` };
        return { spend: false, spendCount: 0, reason: 'R1 低權重波次保留待高分波' };
    }

    if (rFactor < 0.9) {
        if (tLeft <= 15 && hp > estDps * 2) {
            return { spend: true, spendCount: 1, reason: `戰鬥尾聲剩餘 ${tLeft.toFixed(1)}s，於抗性波提前消耗` };
        }
        return { spend: false, spendCount: 0, reason: `避開抗性/減傷波次 (實效倍率 ${rFactor.toFixed(2)}x < 0.90)` };
    }
    if (idx === 5 && hp >= maxHp * 0.25) {
        return { spend: true, spendCount: 1, reason: `5號位矩陣奇藏高分波 (血量 ${hpPct}% ≥ 25%) 優先消耗` };
    }
    if (hp >= maxHp * 0.45 && (r >= 2 || hp >= 400)) {
        return {
            spend: true,
            spendCount: 1,
            reason: r >= 2
                ? `R${r} 高權重高血波次 (血量 ${hpPct}% ≥ 45%) 優先消耗`
                : `高血量波次 (${Math.round(hp)}w / ${hpPct}%) 優先消耗`
        };
    }
    if (tLeft <= 20 && hp > estDps * 2.2) {
        return { spend: true, spendCount: 1, reason: `戰鬥尾聲剩餘 ${tLeft.toFixed(1)}s，提前消耗以防浪費` };
    }
    if (idx === 5) return { spend: false, spendCount: 0, reason: `奇藏殘血 (${hpPct}% < 25%) 保留防溢傷` };
    if (hp < maxHp * 0.45) return { spend: false, spendCount: 0, reason: `低血殘血 (${hpPct}% < 45%) 保留防溢傷` };
    return { spend: false, spendCount: 0, reason: 'R1 低權重波次保留待高分波' };
}

export function shouldSpendFeixueGuiRen(params) {
    return evaluateStrategicChargeDecision({ id: 'feixue_guiren' }, params).spend;
}

export function getFeixueGuiRenProfile(team, env = {}, matrixContext = null) {
    const members = [team?.c1, team?.c2, team?.c3].filter(Boolean).map(getBase);
    if (!members.includes('緋雪')) return null;

    const { rc, stats } = loadMemberConfig('緋雪', env);
    const initialCharges = rc >= 2 ? 3 : 1;
    const maxCharges = 3;
    const gainPerCycle = 1;
    const perPointRaw = (ROLE_SKILLS_DB['緋雪'] || []).find(s => s.id === '1108_1108024' || (s.name && s.name.includes('每點【鍛雪·歸刃】')));
    const baseSk = (ROLE_SKILLS_DB['緋雪'] || []).find(s => s.id === '1108_1108023');
    // 使用每點增量倍率 (795.24%) 並保持技能名為「預求我身·歸刃」以正確觸發 S6 +500% 暴傷
    const guiRenSk = {
        id: perPointRaw?.id || '1108_1108024',
        name: '預求我身·歸刃',
        skillType: '共解',
        mvPct: Number(perPointRaw?.mvPct || 795.24),
        statType: 'atk',
        element: baseSk?.element || '冷凝'
    };

    const { enemyRes, enemyLv, buffId } = resolveEnvCombatParams(team, env);
    const matCtx = matrixContext || buildFallbackMatrixCtx(team, env);
    const dmgRes = calcRealSkillDamage({
        charName: '緋雪',
        stats,
        skill: guiRenSk,
        rc,
        enemyLv,
        charLv: 90,
        enemyRes,
        matrixBuffId: buffId,
        matrixContext: matCtx
    });

    return {
        id: 'feixue_guiren',
        char: '緋雪',
        skillName: '鍛雪·歸刃',
        sourceLabel: rc >= 2 ? 'S2 於無聲處冰冷燃燒' : '固有2 無常世',
        category: 'hold_spend',
        initialCharges,
        maxCharges,
        gainPerCycle,
        burstWan: Math.max(10, (dmgRes.rawDamage || 0) / 10000),
        rc,
        ruleSummary: `脫戰≥4s開局預存 ${initialCharges}/3 點（每輪「重擊·枯霜」+1 點，上限 3 點）；排軸歸刃僅計基礎傷害，開局第 1 波／啟動軸不提前外掛判定，進入第 2 波或循環軸後精算投入：持有 1~2 點可短按 0 消保留或長按精算 1~2 點；滿 3 點不可 0 消（短按必消全 3 點／長按可精算 1~3 點）`
    };
}

/**
 * 統一掃描隊伍內所有具備「有限儲備消耗策略」、「跨波擊殺繼承」與「開局脫戰/進戰加速啟動」機制的角色。
 */
export function getTeamStrategicMechanics(team, env = {}, matrixContext = null) {
    const rawMembers = [team?.c1, team?.c2, team?.c3].filter(Boolean);
    const seen = new Set();
    const members = [];
    for (const m of rawMembers) {
        const bm = getBase(m);
        if (!seen.has(bm)) {
            seen.add(bm);
            members.push({ rawName: m, baseName: bm });
        }
    }

    const matCtx = matrixContext || buildFallbackMatrixCtx(team, env);
    const { enemyRes, enemyLv, buffId } = resolveEnvCombatParams(team, env);

    const chargeProfiles = [];
    const carryoverMechanics = [];
    const openerMechanics = [];
    const carryoverFlags = {
        keepAnomaly: false,
        keepTuneShift: false,
        keepDefShred: false,
        labels: []
    };

    // 類別一（可控儲備精算）僅納入具備「玩家可控點數與跨波保留能力」的機制（目前僅緋雪【鍛雪·歸刃】）
    const fxProf = getFeixueGuiRenProfile(team, env, matCtx);
    if (fxProf) chargeProfiles.push(fxProf);

    for (const { rawName, baseName } of members) {
        const { rc } = loadMemberConfig(rawName, env);

        // ============================================================
        // 類別二：跨波擊殺繼承／印記轉嫁機制（轉火低損減免）
        // ============================================================
        if (baseName === '清宵') {
            carryoverFlags.keepTuneShift = true;
            carryoverFlags.labels.push('清宵凝識');
            const cap = rc >= 2 ? 25 : 15;
            const interfere = rc >= 3 ? 2 : 1;
            carryoverMechanics.push({
                id: 'qingxiao_carry',
                char: '清宵',
                skillName: `凝識(上限${cap}層)·集諧干涉跨波繼承`,
                sourceLabel: rc >= 3 ? '固有1 + S2/S3' : (rc >= 2 ? '固有1 + S2' : '固有1 識海浩渺，塵世萬千'),
                category: 'kill_carryover',
                triggerNote: `擊殺後保留最高 ${cap} 層【凝識】，對新目標首次命中直接轉掛心識鎖定（諧度破壞附 ${interfere} 層干涉）`,
                ruleSummary: `擊殺帶心識鎖定目標後保留【凝識】(30s, 上限${cap}層)，跨波對新目標首次造成傷害即直接轉掛心識鎖定，諧度破壞額外附 ${interfere} 層集諧·干涉，大幅壓縮轉火重新疊層損耗`
            });
        }

        if (baseName === '愛彌斯' && rc >= 1) {
            carryoverFlags.keepTuneShift = true;
            carryoverFlags.keepAnomaly = true;
            carryoverFlags.labels.push('愛彌斯軌跡封存');
            const extraNotes = [];
            if (rc >= 2) extraNotes.push('S2聚爆擊殺即時引爆');
            if (rc >= 5) extraNotes.push('S5擊殺重置100%輝光');
            const extraStr = extraNotes.length > 0 ? `（含 ${extraNotes.join('、')}）` : '';
            carryoverMechanics.push({
                id: 'aemeath_carry',
                char: '愛彌斯',
                skillName: '軌跡封存(震諧/聚爆跨波轉嫁)',
                sourceLabel: rc >= 5 ? 'S1/S2/S5' : (rc >= 2 ? 'S1/S2' : 'S1 如金粉般灑落的初煦'),
                category: 'kill_carryover',
                triggerNote: `封存前目標最高軌跡層數，下波直傷命中立即轉掛新目標${extraStr}`,
                ruleSummary: `自身直接傷害擊敗帶軌跡敵人後獲得 10s【軌跡封存】，保留原目標最高震諧/聚爆軌跡層數，下波首次直傷命中直接轉掛新目標${extraStr}，避免轉火後重新鋪軌`
            });
        }

        if (baseName === '卡提希婭' && rc >= 1) {
            carryoverFlags.keepAnomaly = true;
            carryoverFlags.labels.push('卡提希婭集意');
            carryoverMechanics.push({
                id: 'cartethyia_carry',
                char: '卡提希婭',
                skillName: '集意(風蝕效應跨波繼承)',
                sourceLabel: 'S1 因命運戴上冠冕',
                category: 'kill_carryover',
                triggerNote: '【集意】保留前目標最高風蝕層數，下波直傷直接為新目標掛回滿層風蝕',
                ruleSummary: '卡提希婭/芙露德莉斯直傷擊敗帶【風蝕效應】敵人後獲得 10s【集意】，保留原目標最高風蝕層數並於下波首次直傷直接轉掛新目標，跨波免重新疊風蝕'
            });
        }

        if (baseName === '陸·赫斯') {
            carryoverFlags.keepTuneShift = true;
            carryoverFlags.labels.push('陸·赫斯續寫白晝');
            const cap = rc >= 3 ? 4 : 2;
            carryoverMechanics.push({
                id: 'luhesi_carry',
                char: '陸·赫斯',
                skillName: `續寫白晝(上限${cap}層 集諧干涉繼承)`,
                sourceLabel: rc >= 3 ? '固有1 + S3 金雨澆築你的脊骨' : '固有1 雪下的脈搏',
                category: 'kill_carryover',
                triggerNote: `將擊殺時保存之【續寫白晝】(上限${cap}層) 於新目標諧度破壞時直接轉掛集諧·干涉`,
                ruleSummary: `擊敗帶【集諧·干涉】敵人後以【續寫白晝】(上限${cap}層) 保存最高干涉層數，下波施放諧度破壞立即為新目標額外轉掛等量干涉，降低轉火斷檔損耗`
            });
        }

        if (baseName === '千咲') {
            carryoverFlags.keepDefShred = true;
            carryoverFlags.keepAnomaly = true;
            carryoverFlags.labels.push('千咲解弦視界');
            carryoverMechanics.push({
                id: 'qianshao_carry',
                char: '千咲',
                skillName: '解弦視界·重置解弦之眼(跨波減防續掛)',
                sourceLabel: '固有1 無解的命途 + 固有2 終點在此處',
                category: 'kill_carryover',
                triggerNote: '擊殺帶虛無絞痕目標立即重置解弦之眼 CD 並觸發 3s【解弦視界】，自動轉掛新目標減防標記',
                ruleSummary: '擊敗帶有虛無絞痕敵人後立即重置【解弦之眼】冷卻 (CD 3s) 並觸發 3s【解弦視界】，命中新目標自動續掛虛無絞痕減防/異常標記'
            });
        }

        if (baseName === '露西') {
            if (rc >= 1) {
                carryoverFlags.keepDefShred = true;
                carryoverFlags.keepTuneShift = true;
                carryoverFlags.labels.push('露西快捷響應');
            }
            carryoverMechanics.push({
                id: 'lucy_carry',
                char: '露西',
                skillName: rc >= 1 ? '網路後門(擊殺疊層) + 快捷響應' : '網路後門(擊殺怒濤/海嘯疊層增傷)',
                sourceLabel: rc >= 1 ? '固有2 進程破解 + S1 月球、船票與夢想' : '固有2 進程破解',
                category: 'kill_carryover',
                triggerNote: rc >= 1
                    ? '擊殺標記目標疊加全隊【網路後門】(+10%~25%加深/駭破倍率)，並以【快捷響應】將欺騙程式直接轉掛新 Boss'
                    : '擊殺帶傀儡標記之怒濤/海嘯目標獲得 2 分鐘【網路後門】(+10%~25%全傷加深與駭破倍率，蕾貝卡同享)',
                ruleSummary: rc >= 1
                    ? '擊敗傀儡標記目標疊加 2 分鐘【網路後門】(最高2層+25%加深/駭破倍率)，同時 S1【快捷響應】在 6s 內將全套欺騙程式自動擴散至新波次 Boss'
                    : '擊敗傀儡標記怒濤/海嘯敵人獲得 2 分鐘【網路後門】(最多2層合計+25%全傷加深與駭破倍率)，且持續跨波生效'
            });
        }

        if (baseName === '露帕') {
            carryoverMechanics.push({
                id: 'lupa_carry',
                char: '露帕',
                skillName: '勝利為我呼嚎(擊殺重置圍獵 CD)',
                sourceLabel: '固有2 勝利為我呼嚎',
                category: 'kill_carryover',
                triggerNote: '擊殺標記目標立即重置共鳴技能「圍獵」冷卻，零空窗切入下一波',
                ruleSummary: '擊殺受標記目標時立即重置共鳴技能「圍獵」冷卻時間，減少跨波換怪循環空窗'
            });
        }

        // ============================================================
        // 類別三：開局進戰／脫戰快速暖機與資源預載
        // ============================================================
        if (baseName === '弗洛洛') {
            openerMechanics.push({
                id: 'phrolova_opener',
                char: '弗洛洛',
                skillName: '開局自帶 10 層餘響 (+25% 暴傷)',
                sourceLabel: '固有2 八重奏',
                category: 'opener_ramp',
                ruleSummary: '進入戰鬥即獲得 10 層【餘響】(+25% 暴傷起步)，大幅提前達到 24 層滿溢暴傷轉換門檻'
            });
        }

        if (baseName === '奧古斯塔') {
            const cap = rc >= 6 ? 4 : 2;
            openerMechanics.push({
                id: 'augusta_opener',
                char: '奧古斯塔',
                skillName: `脫戰補滿 1層威懾 + ${cap}層以眾願為冕`,
                sourceLabel: '固有2 熾盛決意',
                category: 'opener_ramp',
                ruleSummary: `脫戰≥4s開局自動補齊 1 層【威懾】與滿 ${cap} 層【以眾願為冕】，首輪免暖機直接滿層爆發${rc >= 2 ? ' (S2+高溢暴率轉暴傷)' : ''}`
            });
        }

        if (baseName === '愛彌斯' && rc >= 1) {
            openerMechanics.push({
                id: 'aemeath_s1_opener',
                char: '愛彌斯',
                skillName: '即刻響應·輝芒 (脫戰開局直補 100 同步率)',
                sourceLabel: 'S1 如金粉般灑落的初煦',
                category: 'opener_ramp',
                ruleSummary: '脫戰≥4s開局常駐【即刻響應·輝芒】，首發重擊二段蓄力享 +300% 暴傷並直接獲 100 點【同步率】，零延遲進入核心輸出形態'
            });
        }

        if (baseName === '西格莉卡' && rc >= 2) {
            openerMechanics.push({
                id: 'sigrika_s2_opener',
                char: '西格莉卡',
                skillName: rc >= 3 ? '脫戰預載專注 + 4層天賦跨波常駐' : '脫戰預載專注 (雙倍符文啟動)',
                sourceLabel: rc >= 3 ? 'S2 那深含期待的苦澀 + S3' : 'S2 那深含期待的苦澀',
                category: 'opener_ramp',
                ruleSummary: rc >= 3
                    ? '脫戰≥4s開局獲【專注】雙倍加速符文啟動；S3 4層「天賦？」施放共鳴回路或切人皆不清除，實現全場跨波常駐'
                    : '脫戰≥4s開局直接獲得【專注】，首輪入手雙倍符文加速進入我即語義爆發'
            });
        }

        if (baseName === '心' && rc >= 1) {
            openerMechanics.push({
                id: 'xin_opener',
                char: '心',
                skillName: rc >= 2 ? '進戰50層霆心域 + 100應世心 + 重置CD' : '進戰補至 50 層霆心域',
                sourceLabel: rc >= 2 ? 'S1 + S2 (12s內不重複)' : 'S1 授以舟楫渡潮生',
                category: 'opener_ramp',
                ruleSummary: rc >= 2
                    ? '進入戰鬥立即補足 50 層【霆心域】(電磁模態) 並額外回復 100 點【應世心】且重置冷卻，開局即進入滿資源循環'
                    : '電磁模態進入戰鬥時立即補至 50 層【霆心域】，縮短首輪踏月歸心爆發暖機'
            });
        }

        if (baseName === '莉莉' && rc >= 3) {
            openerMechanics.push({
                id: 'lili_s3_opener',
                char: '莉莉',
                skillName: '進戰額外獲 170 點綺夢香息',
                sourceLabel: 'S3 願您的靈魂不再迷惘',
                category: 'opener_ramp',
                ruleSummary: '進入戰鬥即獲得 170 點【綺夢香息】(每12s可觸發)，開局無需漫長蓄力即可快速釋放強化終結重擊'
            });
        }

        if (baseName === '達妮婭') {
            openerMechanics.push({
                id: 'daniya_opener',
                char: '達妮婭',
                skillName: rc >= 3 ? '進戰滿5黯核+滿虛質+30s熵變強化' : (rc >= 1 ? '進戰2黯核+20虛質+30s熵變強化' : '進戰補至2枚黯核+20點虛質粒子'),
                sourceLabel: rc >= 1 ? '固有1 偽物彌留 + S1' : '固有1 偽物彌留',
                category: 'opener_ramp',
                ruleSummary: rc >= 3
                    ? '布景之形進戰即補滿 5 枚【黯核】與上限【虛質粒子】並維持 30s 熵變強化，開局極速觸發共解核爆'
                    : '布景之形進入戰鬥立即補充基礎 2 枚【黯核】與 20 點【虛質粒子】，縮短首輪啟動時間'
            });
        }

        if (baseName === '景燃') {
            openerMechanics.push({
                id: 'jingran_opener',
                char: '景燃',
                skillName: rc >= 2 ? '進戰25鬼護+斂神 + 300炁 + 通幽' : '進戰補至 25 鬼護 + 斂神',
                sourceLabel: rc >= 2 ? '固有2 掃痕觀跡 + S2' : '固有2 掃痕觀跡',
                category: 'opener_ramp',
                ruleSummary: rc >= 2
                    ? '進戰直接獲 25 鬼護、斂神、300【炁】與【通幽】(+180%重擊加深+25%回能)，開局零暖機直接進滿強化重擊'
                    : '每次進入戰鬥補滿 25 點【鬼護】並賦予【斂神】，隊友獲盾立刻再補 15 點鬼護'
            });
        }

        if (baseName === '琳奈' && rc >= 1) {
            openerMechanics.push({
                id: 'linnai_s1_opener',
                char: '琳奈',
                skillName: '脫戰≥2s 回復 120 點【溢彩】',
                sourceLabel: 'S1 應是肆意揮灑的年華',
                category: 'opener_ramp',
                ruleSummary: '處於「光學取樣」非戰鬥狀態≥2s即回復 120 點【溢彩】，開局滿溢彩直接銜接共軸循環'
            });
        }

        if (baseName === '蕾貝卡' && rc >= 6) {
            openerMechanics.push({
                id: 'rebecca_s6_opener',
                char: '蕾貝卡',
                skillName: '脫戰≥4s 回復 120 點【狂熱】',
                sourceLabel: 'S6 也許……',
                category: 'opener_ramp',
                ruleSummary: '非戰鬥狀態>4s直接回復 120 點【狂熱】，開局零積攢即可立即打滿強化重擊輸出'
            });
        }

        if (baseName === '莫寧' && rc >= 6) {
            openerMechanics.push({
                id: 'mornye_s6_opener',
                char: '莫寧',
                skillName: '脫戰≥4s 快速回滿共鳴能量 (0.2s/10%)',
                sourceLabel: 'S6 直到群星的盡頭',
                category: 'opener_ramp',
                ruleSummary: '脫戰>4s每 0.2s 回復 10% 共鳴能量，開局必定滿能量入場無縫施放【臨界協議】領域'
            });
        }
    }

    return {
        chargeProfiles,
        carryoverMechanics,
        openerMechanics,
        carryoverFlags,
        allRules: [...chargeProfiles, ...carryoverMechanics, ...openerMechanics]
    };
}

const BIPOLAR_ECHO_IDS = new Set(['echo_200116', 'echo_200117', '200116', '200117']);

const MAIN_ECHO_BY_ID = new Map();
const MAIN_ECHO_BY_NAME = new Map();
const MAIN_ECHO_SORTED_NAMES = [];
const stripPhantomEchoName = (name) => String(name || '').replace(/^異相[·・]\s*/, '').trim();

for (const echoObj of (MAIN_ECHOES_DB || [])) {
    if (!echoObj) continue;
    MAIN_ECHO_BY_ID.set(String(echoObj.id), echoObj);
    const baseName = stripPhantomEchoName(echoObj.name);
    if (echoObj.name && !MAIN_ECHO_BY_NAME.has(echoObj.name)) MAIN_ECHO_BY_NAME.set(echoObj.name, echoObj);
    if (baseName && !MAIN_ECHO_BY_NAME.has(baseName)) MAIN_ECHO_BY_NAME.set(baseName, echoObj);
}
for (const nameKey of MAIN_ECHO_BY_NAME.keys()) MAIN_ECHO_SORTED_NAMES.push(nameKey);
MAIN_ECHO_SORTED_NAMES.sort((a, b) => b.length - a.length);

function canonicalizeMainEchoKey(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).trim();
    if (!s) return null;
    if (BIPOLAR_ECHO_IDS.has(s)) return 'echo:雙極聲骸';
    if (s.startsWith('echo_')) {
        const idPart = s.slice(5);
        if (BIPOLAR_ECHO_IDS.has(idPart)) return 'echo:雙極聲骸';
        const obj = MAIN_ECHO_BY_ID.get(idPart);
        return obj ? `echo:${stripPhantomEchoName(obj.name)}` : `echo:${idPart}`;
    }
    if (/^\d+$/.test(s)) {
        const obj = MAIN_ECHO_BY_ID.get(s);
        return obj ? `echo:${stripPhantomEchoName(obj.name)}` : `echo:${s}`;
    }
    const norm = s
        .replace(/^\[Q\]\s*/i, '')
        .replace(/^聲骸[·：:\s]*/i, '')
        .replace(/\s*⚡\[[^\]]*\]\s*/g, '')
        .replace(/\s*×\s*\d+.*$/, '')
        .replace(/\s*\([^)]*\)\s*$/, '')
        .replace(/^首位聲骸\s*/i, '')
        .trim();
    if (!norm || /^(?:聲骸|Q|首位聲骸|聲骸技能)$/i.test(norm)) return null;
    if (/雙極[·・](星升輝銃|淵隕重鋒)/.test(norm)) return 'echo:雙極聲骸';
    const baseNorm = stripPhantomEchoName(norm);
    const exact = MAIN_ECHO_BY_NAME.get(norm) || MAIN_ECHO_BY_NAME.get(baseNorm);
    if (exact) return `echo:${stripPhantomEchoName(exact.name)}`;
    for (const cand of MAIN_ECHO_SORTED_NAMES) {
        if (cand.length >= 2 && baseNorm.includes(cand)) {
            const obj = MAIN_ECHO_BY_NAME.get(cand);
            return `echo:${stripPhantomEchoName(obj ? obj.name : cand)}`;
        }
    }
    return `echo:${baseNorm}`;
}

function getCharEquippedMainEchoKey(charName, env = {}) {
    const bName = getBase(charName);
    if (!bName) return null;
    const lo = getEffectiveCharLoadout(charName, env);
    const slotCfg = lo?.slot || getDefaultSlotConfig(bName, 0, lo?.roverAttr);
    return canonicalizeMainEchoKey(slotCfg?.mainEchoId) || `echo_default:${bName}`;
}

function resolveLuoselaDualModeForMihang(team) {
    const explicit = team?.appliedDualModes?.['洛瑟菈'];
    if (explicit === 'echo' || explicit === 'shuangjian') return explicit;
    const members = [team?.c1, team?.c2, team?.c3].filter(Boolean).map(getBase);
    if (members.some(m => m === '緋雪' || m === '穗穗' || m === '千咲' || m === '冰主')) {
        return 'shuangjian';
    }
    if (members.some(m => m === '弗洛洛' || m === '仇遠' || m === '嘉貝莉娜' || m === '西格莉卡' || m === '坎特蕾拉')) {
        return 'echo';
    }
    return 'shuangjian';
}

/**
 * 依據角色庫裝備與排軸庫招式節點，解析單一節點是否「視為施放聲骸技能 (PhantomSkillIdentify != 0)」以觸發辛吉勒姆【迷航】。
 * 僅主位聲骸技能（交叉比對角色庫 mainEchoId 與排軸指定聲骸並進行異相/雙極同名去重）與 5 位具「視為施放聲骸技能」描述之角色招式會產生識別鍵；純「視為聲骸技能傷害」不計入。
 */
export function resolveMihangEchoCastKeys(node, team = null, env = {}, state = { luoselaYiwangCount: 0, prevChar: '' }) {
    if (!node) return [];
    const action = String(node.action || '');
    const skill = String(node.skill || node.skillType || '');
    const metaId = String(node.skillMeta?.id || '');
    const nBase = getBase(node.char || '');
    const prevChar = state.prevChar || '';
    if (nBase && nBase !== '未知') {
        state.prevChar = nBase;
    }

    const keys = [];
    const members = [team?.c1, team?.c2, team?.c3].filter(Boolean).map(getBase);

    // 1. 主位聲骸技能 ([Q] / keybind ECHO / 排軸明確聲骸名稱) -> 交叉比對角色庫 mainEchoId 並規範同名去重
    const isCharacterSkillAction = /傷害$|治療$/.test(action.trim()) && !/^\[Q\]|^聲骸[·：:]/i.test(action) && !metaId.startsWith('echo_');
    const actionNamesKnownEcho = Boolean(
        !isCharacterSkillAction
        && (/雙極[·・](星升輝銃|淵隕重鋒)/.test(action) || canonicalizeMainEchoKey(action))
        && (!metaId || !/^\d+_\d+$/.test(metaId))
    );
    const isMainEchoCast = node.keybindStep?.key === 'ECHO'
        || node.skillMeta?.tag === 'echo'
        || metaId.startsWith('echo_')
        || /^\[Q\]|^聲骸($|[·：:(\s×])|\[Q\]\s*聲骸|^Q$|^首位聲骸/i.test(action)
        || ((skill === '聲骸' || skill === '聲骸技能') && actionNamesKnownEcho);
    if (isMainEchoCast) {
        const explicitActionKey = canonicalizeMainEchoKey(action);
        let echoKey = null;
        if (node.keybindStep?.key === 'ECHO' && !node.keybindStep?.variant) {
            echoKey = getCharEquippedMainEchoKey(node.char, env) || canonicalizeMainEchoKey(metaId);
        } else if (explicitActionKey) {
            echoKey = explicitActionKey;
        } else if (metaId) {
            echoKey = canonicalizeMainEchoKey(metaId);
        } else {
            echoKey = getCharEquippedMainEchoKey(node.char, env);
        }
        if (echoKey) keys.push(echoKey);
    }

    // 2. 仇遠：答劍·弦歌不輟 / 答劍·割股之心 / 答劍·忠烈死節 (Skill_1004107) — 三段各別計為不同名聲骸技能
    if (nBase === '仇遠') {
        if (/答劍三連/.test(action)) {
            keys.push('char_echo:仇遠:答劍·弦歌不輟', 'char_echo:仇遠:答劍·割股之心', 'char_echo:仇遠:答劍·忠烈死節');
        } else {
            if (/弦歌/.test(action) || metaId === '1411_1308025') keys.push('char_echo:仇遠:答劍·弦歌不輟');
            if (/割股/.test(action) || metaId === '1411_1308026') keys.push('char_echo:仇遠:答劍·割股之心');
            if (/忠烈/.test(action) || metaId === '1411_1308027') keys.push('char_echo:仇遠:答劍·忠烈死節');
        }
    }

    // 3. 坎特蕾拉：斑駁幻夢 / 海面之下·陷溺 / 虛實之間·感知汲取 (Skill_1003102/1003103/1003107)
    if (nBase === '坎特蕾拉') {
        if (/斑駁幻夢/.test(action) || metaId === '1607_1607012') keys.push('char_echo:坎特蕾拉:斑駁幻夢');
        if (/感知汲取/.test(action) || metaId === '1607_1607022' || /^強化重擊/.test(action)) keys.push('char_echo:坎特蕾拉:感知汲取');
        if (metaId === '1607_1607030' || /陷溺/.test(action) || (/海面之下/.test(action) && !/瀰漫/.test(action)) || /^\[R\]|大招/.test(action) || skill === '共解') {
            keys.push('char_echo:坎特蕾拉:陷溺');
        }
    }

    // 4. 弗洛洛：僅「譜曲終末」同時視為施放聲骸技能 (Skill_1003701)
    if (nBase === '弗洛洛') {
        if (/譜曲終末/.test(action) || metaId === '1608_1608005') keys.push('char_echo:弗洛洛:譜曲終末');
    }

    // 5. 洛可可：延奏替換探索工具【珍奇箱】(Skill_1002705)
    if (/珍奇箱/.test(action) && (nBase === '洛可可' || members.includes('洛可可'))) {
        keys.push('char_echo:洛可可:珍奇箱');
    } else if (members.includes('洛可可') && prevChar === '洛可可' && nBase && nBase !== '洛可可') {
        keys.push('char_echo:洛可可:珍奇箱');
    }

    // 6. 洛瑟菈：僅於「共鳴模態·聲骸」施放遺忘時，前 3 次各視為不同名聲骸技能 (Skill_1005007)
    if (nBase === '洛瑟菈' && resolveLuoselaDualModeForMihang(team) === 'echo' && (/遺忘/.test(action) || metaId === '1109_1109027')) {
        const photoMatch = action.match(/(\d+)\s*張照片/);
        const multMatch = action.match(/×\s*(\d+)/);
        const rawCount = photoMatch ? Number(photoMatch[1]) : (multMatch ? Number(multMatch[1]) : 1);
        const count = Math.max(1, Math.min(3, Number.isFinite(rawCount) ? rawCount : 1));
        for (let k = 0; k < count; k++) {
            const cur = state.luoselaYiwangCount || 0;
            if (cur >= 3) break;
            state.luoselaYiwangCount = cur + 1;
            keys.push(`char_echo:洛瑟菈:遺忘#${state.luoselaYiwangCount}`);
        }
    }

    return keys;
}

/**
 * 計算完整排軸對 W4 辛吉勒姆可觸發之【迷航】去重後總層數 (0~5)。
 */
export function countGridMihangStacks(grid, team = null, env = {}) {
    if (!Array.isArray(grid) || grid.length === 0) return 0;
    const seen = new Set();
    const state = { luoselaYiwangCount: 0, prevChar: '' };
    for (const node of grid) {
        const keys = resolveMihangEchoCastKeys(node, team, env, state);
        for (const k of keys) seen.add(k);
        if (seen.size >= 5) return 5;
    }
    return seen.size;
}

/**
 * 無排軸節點時，依角色庫配備之去重主聲骸與 5 位具「視為施放聲骸技能」角色估算【迷航】層數 (0~5)。
 */
export function estimateTeamMihangStacks(team, env = {}) {
    if (!team) return 0;
    const seen = new Set();
    const members = [team.c1, team.c2, team.c3].filter(Boolean);
    for (const cn of members) {
        const key = getCharEquippedMainEchoKey(cn, env);
        if (key) seen.add(key);
    }
    const luoselaMode = resolveLuoselaDualModeForMihang(team);
    for (const cn of members) {
        const bm = getBase(cn);
        if (bm === '仇遠') {
            seen.add('char_echo:仇遠:答劍·弦歌不輟');
            seen.add('char_echo:仇遠:答劍·割股之心');
            seen.add('char_echo:仇遠:答劍·忠烈死節');
        } else if (bm === '坎特蕾拉') {
            seen.add('char_echo:坎特蕾拉:斑駁幻夢');
            seen.add('char_echo:坎特蕾拉:感知汲取');
            seen.add('char_echo:坎特蕾拉:陷溺');
        } else if (bm === '弗洛洛') {
            seen.add('char_echo:弗洛洛:譜曲終末');
        } else if (bm === '洛可可') {
            seen.add('char_echo:洛可可:珍奇箱');
        } else if (bm === '洛瑟菈' && luoselaMode === 'echo') {
            seen.add('char_echo:洛瑟菈:遺忘#1');
            seen.add('char_echo:洛瑟菈:遺忘#2');
            seen.add('char_echo:洛瑟菈:遺忘#3');
        }
    }
    return Math.min(5, seen.size);
}

const MATRIX_GENERIC_COVERAGE_IDS = new Set([
    'matrix_active_buff',
    'boss_w1_pojia',
    'boss_w2_daniya',
    'boss_w3_wuguanzhe',
    'boss_w4_mihang',
    'shorekeeper_xingyu',
    'moning_ganshe',
    'moning_outro',
    'verina_outro',
    'baizhi_outro',
    'suisui_yuying',
    'lili_mengfang',
    'lili_outro',
    'buling_outro',
    'luosela_outro_shuangjian',
    'luosela_outro_echo'
]);

export function formatStackBadgeText(st) {
    if (!st) return '';
    return `${st.label} ${st.current}/${st.max}${st.unit || ''}${st.impact ? `(${st.impact})` : ''}`;
}

export function formatRotationStackReportText(majorNodes = [], headerInfo = {}) {
    const lines = [];
    const headerParts = [];
    if (headerInfo.teamLabel) headerParts.push(headerInfo.teamLabel);
    if (headerInfo.rotName) headerParts.push(`[${headerInfo.rotName}]`);
    if (headerInfo.matrixName) headerParts.push(`矩陣增益：${headerInfo.matrixName}`);
    if (headerParts.length > 0) {
        lines.push(`=== ${headerParts.join(' · ')} ===`);
    }
    if (!Array.isArray(majorNodes) || majorNodes.length === 0) {
        lines.push('（無高佔比傷害輸出節點）');
        return lines.join('\n');
    }
    for (const m of majorNodes) {
        if (m.textLine) {
            lines.push(m.textLine);
        } else {
            const bTxt = m.buffText || '無 (0層)';
            const dTxt = m.bossDebuffText || '無 (0層)';
            lines.push(`#${m.index} ${m.time}s ${m.char}「${m.action}」(佔比 ${m.dmgSharePct}% · ${m.dmgWan}w)｜當前BUFF：${bTxt}｜BOSS DEBUFF：${dTxt}`);
        }
    }
    return lines.join('\n');
}

/**
 * 針對所有循環中存在高佔比輸出的排軸，依節點時序追蹤角色／團隊／矩陣／延奏 BUFF 與 Boss DEBUFF 層數，
 * 並於重要高佔比輸出節點生成結構化快照與文字輸出（當前BUFF 與 BOSS DEBUFF 層數）。
 */
export function analyzeRotationStackSnapshots(grid, team, env = {}, opts = {}) {
    const empty = {
        hasStackMechanics: false,
        hasHighShareOutput: false,
        mechanics: [],
        majorNodes: [],
        nodeStacksByIndex: {},
        textSummary: ''
    };
    if (!Array.isArray(grid) || grid.length === 0) return empty;

    const {
        isOpener = false,
        isCarryover = false,
        carryoverFlags = null,
        bossIdx = 0,
        bossIndices = null,
        includeAllMatrixBosses = false,
        appliedMatrixBuff = null,
        wavesKilled = 0
    } = opts || {};

    const rawMembers = [team?.c1, team?.c2, team?.c3].filter(Boolean);
    if (rawMembers.length === 0) {
        for (const n of grid) {
            if (n?.char && n.char !== '未知' && !rawMembers.includes(n.char)) {
                rawMembers.push(n.char);
            }
        }
    }

    const memberSet = new Set();
    const rawMemberSet = new Set();
    const rcMap = {};
    const erMap = {};
    for (const m of rawMembers) {
        rawMemberSet.add(m);
        const bm = getBase(m);
        memberSet.add(bm);
        if (rcMap[bm] === undefined) {
            const cfg = loadMemberConfig(m, env);
            rcMap[bm] = cfg.rc;
            erMap[bm] = Number(cfg.stats?.er || 100);
        }
    }
    const roverElem = (() => {
        for (const m of rawMembers) {
            if (ROVER_ELEMENT_MAP[m]) return ROVER_ELEMENT_MAP[m];
            if (getBase(m) === '漂泊者') return loadMemberConfig(m, env)?.roverAttr || '衍射';
        }
        return '衍射';
    })();
    const hasRoverAttr = (elem) => memberSet.has('漂泊者') && roverElem === elem;
    const isNodeChar = (node, targetChar) => {
        const rawC = node?.char || '';
        const baseC = getBase(rawC);
        if (ROVER_ELEMENT_MAP[targetChar]) {
            return rawC === targetChar || (baseC === '漂泊者' && getElement(rawC) === ROVER_ELEMENT_MAP[targetChar]);
        }
        return baseC === targetChar;
    };

    const effectiveBossIndices = (() => {
        if (Number(bossIdx) > 0) return [Number(bossIdx)];
        if (Array.isArray(bossIndices) && bossIndices.length > 0) {
            return [...new Set(bossIndices.map(Number).filter(x => x >= 1 && x <= 4))];
        }
        if (includeAllMatrixBosses) return [1, 2, 3, 4];
        return [];
    })();
    const activeWaveVersion = '4.0';

    const daniyaMode = team?.appliedDualModes?.['達妮婭']
        || ((memberSet.has('愛彌斯') || memberSet.has('嘉貝莉娜') || memberSet.has('露帕')) ? 'jubeo' : 'jixie');
    const linnaiMode = team?.appliedDualModes?.['琳奈']
        || ((memberSet.has('清宵') || memberSet.has('陸·赫斯')) ? 'jixie' : 'zhenxie');
    const aemMode = team?.appliedDualModes?.['愛彌斯']
        || ((memberSet.has('達妮婭') && !memberSet.has('琳奈')) ? 'jubeo' : 'zhenxie');
    const luoselaMode = resolveLuoselaDualModeForMihang(team);
    const hasDianciTeammate = memberSet.has('卜靈') || hasRoverAttr('導電')
        || grid.some(n => getBase(n?.char || '') !== '心' && /電磁/.test(`${n?.action || ''} ${n?.skill || ''}`));
    const xinMode = team?.appliedDualModes?.['心']
        || ((memberSet.has('鎖暝') || memberSet.has('莉莉') || !hasDianciTeammate) ? 'concerto' : 'dianci');
    const teamOffsetCaps = getTeamOffsetCapabilities(
        { c1: team?.c1 || rawMembers[0], c2: team?.c2 || rawMembers[1], c3: team?.c3 || rawMembers[2] },
        team?.appliedDualModes || {
            ...(memberSet.has('達妮婭') ? { '達妮婭': daniyaMode } : {}),
            ...(memberSet.has('琳奈') ? { '琳奈': linnaiMode } : {}),
            ...(memberSet.has('愛彌斯') ? { '愛彌斯': aemMode } : {}),
            ...(memberSet.has('洛瑟菈') ? { '洛瑟菈': luoselaMode } : {}),
            ...(memberSet.has('心') ? { '心': xinMode } : {})
        }
    );

    const trackers = [];

    if (memberSet.has('清宵')) {
        const rc = rcMap['清宵'] ?? 0;
        const maxXinshi = rc >= 2 ? 25 : 15;
        trackers.push({
            id: 'qingxiao_xinshi',
            char: '清宵',
            label: '心識鎖定',
            kind: 'debuff',
            unit: '層',
            max: maxXinshi,
            cur: isCarryover ? Math.min(maxXinshi, rc >= 2 ? 15 : 8) : (isOpener ? 0 : Math.min(maxXinshi, 8)),
            preUpdate(nBase, text) {
                if (nBase !== '清宵') return;
                if (/強化共技|浮聲一剎/.test(text)) {
                    this.cur = Math.min(this.max, this.cur + 4);
                } else if (/普攻|重擊|共技|變奏|弦劍|曇體/.test(text)) {
                    this.cur = Math.min(this.max, this.cur + 3);
                } else {
                    this.cur = Math.min(this.max, this.cur + 2);
                }
            },
            appliesTo(nBase) {
                return nBase === '清宵';
            },
            getImpact(cur, action) {
                if (cur <= 0) return '';
                const pct = Math.min(cur, 7) * 7 + Math.max(0, cur - 7) * 2;
                let imp = `+${pct}%基礎`;
                if (rc >= 3 && /重擊|天鈞蕩煞/.test(action)) {
                    imp += `·S3重擊+${cur * 3}%`;
                }
                return imp;
            }
        });
    }

    if (memberSet.has('清宵') || memberSet.has('陸·赫斯')) {
        const jiCapInc = (memberSet.has('清宵') ? 1 : 0)
            + (memberSet.has('陸·赫斯') ? 1 : 0)
            + (memberSet.has('達妮婭') && daniyaMode === 'jixie' ? 1 : 0)
            + (memberSet.has('琳奈') && linnaiMode === 'jixie' ? 1 : 0);
        const maxJixie = Math.max(1, 1 + jiCapInc);
        const targetChar = memberSet.has('清宵') ? '清宵' : '陸·赫斯';
        trackers.push({
            id: memberSet.has('清宵') ? 'qingxiao_jixie' : 'luhesi_jixie',
            char: targetChar,
            label: '集諧·干涉',
            kind: 'debuff',
            unit: '層',
            max: maxJixie,
            cur: isCarryover ? maxJixie : (isOpener ? 0 : Math.min(maxJixie, 2)),
            preUpdate(nBase, text, action, skill) {
                if (/諧度|偏移|處決|浮聲一剎/.test(text)
                    || nBase === '莫寧'
                    || (nBase === '琳奈' && linnaiMode === 'jixie')
                    || (nBase === '達妮婭' && daniyaMode === 'jixie')
                    || (nBase === '清宵' && skill === '共技')
                    || (nBase === '陸·赫斯' && /斬殺|流金/.test(text))) {
                    this.cur = Math.min(this.max, this.cur + 1);
                }
            },
            appliesTo(nBase) {
                return (nBase === '清宵' || nBase === '陸·赫斯') && this.cur > 0;
            },
            getImpact(cur) {
                return cur > 0 ? `${cur}層干涉` : '';
            }
        });
    }

    if (memberSet.has('陸·赫斯')) {
        const rc = rcMap['陸·赫斯'] ?? 0;
        trackers.push({
            id: 'luhesi_zhongju',
            char: '陸·赫斯',
            label: '終局之釋義',
            kind: 'buff',
            unit: '層',
            max: 3,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action) {
                if (nBase === '陸·赫斯' && /斬殺日冕/.test(action)) {
                    this.cur = Math.min(this.max, this.cur + 1);
                }
            },
            appliesTo(nBase, text, action) {
                return nBase === '陸·赫斯' && /於永凍中釋義/.test(action);
            },
            getImpact(cur) {
                if (cur <= 0) return '';
                return rc >= 6 ? `+${cur * 40}%共鳴解放傷害／倍率提升` : `${cur}層強化共鳴解放倍率`;
            },
            postConsume(nBase, text, action) {
                if (nBase === '陸·赫斯' && /於永凍中釋義/.test(action)) {
                    this.cur = 0;
                }
            }
        });
    }

    if (memberSet.has('緋雪')) {
        const rc = rcMap['緋雪'] ?? 0;
        const maxFrost = 10 + (memberSet.has('穗穗') ? 3 : 0) + (memberSet.has('千咲') ? 3 : 0);
        const isSnowRustTrigger = (nBase, text) => {
            const canTrigger = nBase === '緋雪'
                || nBase === '穗穗'
                || nBase === '千咲'
                || nBase === '秧秧·玄翎'
                || (nBase === '洛瑟菈' && luoselaMode === 'shuangjian');
            if (!canTrigger) return false;
            return nBase === '緋雪'
                ? /變奏|普攻|共技|強化重擊|重擊|枯霜|寒簇|預求身|見心|白玉切|落華/.test(text)
                : /霜漸|虛湮|效應|解弦|追光|遺忘|醒春潮|泠泠漱玉聲|翾舞|淥水盈盈|幻象|剪輯|即刻/.test(text);
        };
        const seenSnowRust = new Set(rc >= 3 ? ['S3_self'] : []);
        if (!isOpener) {
            for (const node of grid) {
                if (!node) continue;
                const nBase = getBase(node.char || '');
                const text = `${node.action || ''} ${node.skill || node.skillType || ''}`;
                if (isSnowRustTrigger(nBase, text)) {
                    seenSnowRust.add(nBase);
                }
            }
        }
        trackers.push({
            id: 'feixue_xuerong',
            char: '緋雪',
            label: '雪鏽',
            kind: 'debuff',
            unit: '層',
            max: 3,
            cur: Math.min(3, seenSnowRust.size),
            preUpdate(nBase, text) {
                if (isSnowRustTrigger(nBase, text)) {
                    seenSnowRust.add(nBase);
                    this.cur = Math.min(this.max, seenSnowRust.size);
                }
            },
            appliesTo(nBase) {
                return nBase === '緋雪' && this.cur > 0;
            },
            getImpact(cur) {
                if (cur <= 0) return '';
                let imp = cur >= 3 ? '+40%暴傷/+60%霜凍加深' : (cur === 2 ? '+40%暴傷/+額外霜凍段' : '+40%暴傷/+30%霜凍加深');
                if (rc >= 6) imp += '·S6+25%霜凍終傷';
                return imp;
            }
        });
        trackers.push({
            id: 'feixue_shuangdong',
            char: '緋雪',
            label: '霜凍效應',
            kind: 'debuff',
            unit: '層',
            max: maxFrost,
            cur: isOpener ? 0 : 4,
            preUpdate(nBase, text, action) {
                const m = action.match(/(\d+)\s*層/);
                if (m && /霜漸|霜凍/.test(text)) {
                    this.cur = Math.min(this.max, Math.max(this.cur, Number(m[1])));
                    return;
                }
                if (nBase === '緋雪' || (nBase === '洛瑟菈' && luoselaMode === 'shuangjian') || nBase === '穗穗') {
                    if (/強化重擊|大招|歸刃|追光|遺忘/.test(text)) {
                        this.cur = Math.min(this.max, this.cur + 3);
                    } else if (/效應|霜凍|霜漸|普攻|共技|變奏|霜鋒|枯霜|寒簇/.test(text)) {
                        this.cur = Math.min(this.max, this.cur + 2);
                    }
                }
            },
            appliesTo(nBase) {
                return nBase === '緋雪' || (nBase === '洛瑟菈' && luoselaMode === 'shuangjian');
            },
            getImpact(cur) {
                if (cur >= this.max) return '滿層觸發凍結(結算清零)';
                if (cur >= 10) return '已達10層(可凍結)';
                return cur > 0 ? `${cur}層霜凍` : '';
            },
            postConsume(nBase, text, action) {
                if (this.cur >= this.max || /霜凍效應|凍結/.test(action)) {
                    this.cur = 0;
                }
            }
        });
        trackers.push({
            id: 'feixue_guiren',
            char: '緋雪',
            label: '鍛雪·歸刃',
            kind: 'resource',
            unit: '點',
            max: 3,
            cur: isOpener ? (rc >= 2 ? 3 : 1) : 1,
            preUpdate(nBase, text, action) {
                if (nBase !== '緋雪') return;
                if (/滿3點鍛雪/.test(action)) {
                    this.cur = this.max;
                    return;
                }
                if (/強化重擊|枯霜/.test(action) && !/歸刃|預求我身/.test(action)) {
                    const mult = /×\s*2/.test(action) ? 2 : 1;
                    this.cur = Math.min(this.max, this.cur + mult);
                } else if (/預求身/.test(action) && !/普攻|歸刃|預求我身/.test(action)) {
                    this.cur = Math.min(this.max, this.cur + 1);
                }
            },
            appliesTo(nBase, text, action) {
                return nBase === '緋雪' && /歸刃|預求我身/.test(action) && !/見心/.test(action);
            },
            getImpact(cur, action) {
                if (cur <= 0) return '';
                if (/基礎/.test(action)) {
                    return cur >= 3
                        ? '滿3點必消1~3點'
                        : `短按0消保留 / 長按1~${cur}點精算`;
                }
                if (/滿3點鍛雪/.test(action) || cur >= 3) {
                    return `消耗${Math.min(3, cur)}點·滿蓄歸刃`;
                }
                return `消耗${Math.min(1, cur)}點·歸刃`;
            },
            postConsume(nBase, text, action) {
                if (nBase === '緋雪' && /歸刃|預求我身/.test(action) && !/見心/.test(action)) {
                    if (/基礎/.test(action)) {
                        if (this.cur >= 3) this.cur = Math.max(0, this.cur - 1);
                        return;
                    }
                    const spend = /滿3點鍛雪/.test(action) ? 3 : 1;
                    this.cur = Math.max(0, this.cur - spend);
                }
            }
        });
    }

    if (memberSet.has('洛瑟菈')) {
        const rc = rcMap['洛瑟菈'] ?? 0;
        trackers.push({
            id: 'luosela_zhaopian',
            char: '洛瑟菈',
            label: '照片/銘記',
            kind: 'buff',
            unit: '層',
            max: 3,
            cur: 0,
            preUpdate(nBase, text, action) {
                if (nBase !== '洛瑟菈') return;
                if (/3張照片|滿層/.test(action)) {
                    this.cur = this.max;
                } else if (/變奏|幻象定幀|追光|普攻|溯念留形|剪輯/.test(action)) {
                    this.cur = Math.min(this.max, this.cur + 1);
                }
            },
            appliesTo(nBase, text, action) {
                return nBase === '洛瑟菈' && /斷捨離|記憶宮殿|遺忘/.test(action);
            },
            getImpact(cur, action) {
                if (cur <= 0) return '';
                if (/斷捨離/.test(action)) {
                    return rc >= 6 ? `+${cur * 200}%斷捨離` : `依${cur}張照片轉換底片/變焦`;
                }
                return `消耗${cur}張照片`;
            },
            postConsume(nBase, text, action) {
                if (nBase === '洛瑟菈' && /斷捨離/.test(action)) {
                    this.cur = 0;
                }
            }
        });
    }

    if (memberSet.has('贊妮')) {
        const rc = rcMap['贊妮'] ?? 0;
        trackers.push({
            id: 'zanni_yujin',
            char: '贊妮',
            label: '烈陽餘燼',
            kind: 'debuff',
            unit: '層',
            max: 60,
            cur: isOpener ? 0 : 8,
            preUpdate(nBase, text) {
                if (nBase === '贊妮' || nBase === '菲比' || nBase === '光主' || /光噪/.test(text)) {
                    this.cur = Math.min(this.max, this.cur + 4);
                }
            },
            appliesTo(nBase) {
                return nBase === '贊妮';
            },
            getImpact(cur) {
                return cur > 0 ? `${cur}層餘燼增傷` : '';
            }
        });
        let zanniS6RefillUsed = false;
        trackers.push({
            id: 'zanni_yanguang',
            char: '贊妮',
            label: '焰光',
            kind: 'resource',
            unit: '點',
            max: 150,
            cur: isOpener ? 50 : 100,
            preUpdate(nBase, text, action) {
                if ((nBase === '贊妮' && !/終夜|重斬|大招/.test(action)) || /光噪/.test(text) || nBase === '菲比' || nBase === '光主') {
                    this.cur = Math.min(this.max, this.cur + 25);
                }
            },
            appliesTo(nBase) {
                return nBase === '贊妮';
            },
            getImpact(cur, action) {
                if (cur > 0 && rc >= 3 && /終夜|終絕|大招/.test(action)) {
                    const perPt = rc >= 6 ? 48 : 8;
                    return `S${rc >= 6 ? 6 : 3}+${cur * perPt}%倍率`;
                }
                return cur > 0 ? `${cur}點灼焰` : '';
            },
            postConsume(nBase, text, action) {
                if (nBase === '贊妮' && /終夜|重斬|大招/.test(action)) {
                    this.cur = Math.max(0, this.cur - 50);
                    if (rc >= 6 && !zanniS6RefillUsed && this.cur < 70) {
                        this.cur = Math.min(this.max, this.cur + 70);
                        zanniS6RefillUsed = true;
                    }
                }
            }
        });
    }

    if (memberSet.has('卡提希婭')) {
        const rc = rcMap['卡提希婭'] ?? 0;
        const maxFengshi = 3 + (rc >= 2 ? 3 : 0) + (hasRoverAttr('氣動') ? 3 : 0) + (memberSet.has('千咲') ? 3 : 0);
        let elapsedSinceRefresh = 0;
        trackers.push({
            id: 'katixiya_fengshi',
            char: '卡提希婭',
            label: '風蝕效應',
            kind: 'debuff',
            unit: '層',
            max: maxFengshi,
            cur: (isCarryover && rc >= 1) ? Math.min(maxFengshi, 3) : (isOpener ? 0 : Math.min(maxFengshi, 3)),
            preUpdate(nBase, text, action, skill, node, dt) {
                elapsedSinceRefresh += (dt || 0);
                if (elapsedSinceRefresh >= 15) {
                    this.cur = 0;
                    elapsedSinceRefresh = 0;
                }
                if (nBase === '卡提希婭' && rc >= 6 && /看潮怒風哮之刃/.test(action)) {
                    this.cur = this.max;
                    elapsedSinceRefresh = 0;
                    return;
                }
                if ((nBase === '夏空' || nBase === '千咲' || nBase === '風主' || nBase === '卡提希婭') && !/看潮怒風哮之刃/.test(action)) {
                    this.cur = Math.min(this.max, this.cur + 2);
                    elapsedSinceRefresh = 0;
                }
            },
            appliesTo(nBase) {
                return nBase === '卡提希婭';
            },
            getImpact(cur) {
                if (cur >= 4) return `+${30 + Math.min(3, cur - 3) * 10}%傷`;
                if (cur >= 1) return '+30%傷';
                return '';
            },
            postConsume(nBase, text, action) {
                if (nBase === '卡提希婭' && /看潮怒風哮之刃/.test(action) && rc < 6) {
                    this.cur = 0;
                }
            }
        });
    }

    if (memberSet.has('愛彌斯')) {
        const rc = rcMap['愛彌斯'] ?? 0;
        const maxGuiji = rc >= 6 ? 60 : 30;
        const maxStars = aemMode === 'jubeo' ? 2 : 3;
        const seenStars = new Set();
        trackers.push({
            id: 'aimisi_guiji',
            char: '愛彌斯',
            label: aemMode === 'jubeo' ? '聚爆軌跡' : '震諧軌跡',
            kind: 'debuff',
            unit: '層',
            max: maxGuiji,
            cur: (isCarryover && rc >= 1) ? 5 : (isOpener ? 0 : 3),
            preUpdate(nBase, text) {
                if (nBase === '愛彌斯' || nBase === '琳奈' || nBase === '莫寧' || nBase === '達妮婭' || /偏移|諧度|聚爆/.test(text)) {
                    this.cur = Math.min(this.max, this.cur + (rc >= 6 ? 2 : 1));
                }
            },
            appliesTo(nBase) {
                return nBase === '愛彌斯';
            },
            getImpact(cur) {
                return cur > 0 ? `${cur}層軌跡` : '';
            }
        });
        trackers.push({
            id: 'aimisi_tongbu',
            char: '愛彌斯',
            label: '同步率',
            kind: 'resource',
            unit: '%',
            max: 100,
            cur: isOpener ? (rc >= 1 ? 100 : 20) : 50,
            preUpdate(nBase, text, action) {
                if (nBase === '愛彌斯' && !/星輝破界而來·終結|終結/.test(action)) {
                    if (/過載|重擊·愛彌斯|重擊·機兵|一段蓄力|二段蓄力/.test(action)) {
                        this.cur = Math.min(this.max, this.cur + 25);
                    } else if (/普攻|共技|變奏/.test(text)) {
                        this.cur = Math.min(this.max, this.cur + 20);
                    }
                }
            },
            appliesTo(nBase) {
                return nBase === '愛彌斯';
            },
            getImpact(cur, action) {
                return (cur > 0 && /星輝破界而來·終結|終結/.test(action)) ? '滿同步率終結' : (cur > 0 ? `同步率${cur}%` : '');
            },
            postConsume(nBase, text, action) {
                if (nBase === '愛彌斯' && /星輝破界而來·終結|終結/.test(action)) {
                    this.cur = 0;
                }
            }
        });
        trackers.push({
            id: 'aimisi_stars',
            char: '愛彌斯',
            label: '星與星之間',
            kind: 'buff',
            unit: '層',
            max: maxStars,
            cur: rc >= 3 ? maxStars : 0,
            preUpdate(nBase, text) {
                if (rc >= 3) {
                    this.cur = maxStars;
                    return;
                }
                const matches = aemMode === 'jubeo'
                    ? (nBase === '愛彌斯' || nBase === '達妮婭' || nBase === '夏空' || nBase === '千咲' || /聚爆/.test(text))
                    : (nBase === '愛彌斯' || nBase === '琳奈' || nBase === '莫寧' || /震諧|偏移/.test(text));
                if (matches) {
                    seenStars.add(nBase);
                    this.cur = Math.min(this.max, seenStars.size);
                }
            },
            appliesTo(nBase) {
                return nBase === '愛彌斯' && this.cur > 0;
            },
            getImpact(cur) {
                const per = aemMode === 'jubeo' ? 30 : 20;
                const base = `+${cur * per}%暴傷`;
                return cur >= this.max ? `${base}·終結+25%加深` : base;
            }
        });
    }

    if (memberSet.has('心') || memberSet.has('鎖暝')) {
        const xinRc = rcMap['心'] ?? 0;
        const smRc = rcMap['鎖暝'] ?? 0;
        if (xinMode === 'concerto' || (!memberSet.has('心') && memberSet.has('鎖暝'))) {
            const maxConcGain = 3 + (memberSet.has('心') ? 1 : 0) + ((memberSet.has('心') && xinRc >= 6) ? 1 : 0);
            trackers.push({
                id: 'concerto_gain',
                char: memberSet.has('心') ? '心' : '鎖暝',
                label: '同奏增益',
                kind: 'buff',
                unit: '層',
                max: maxConcGain,
                cur: isOpener ? (memberSet.has('鎖暝') ? 1 : 0) : Math.min(maxConcGain, 2),
                preUpdate(nBase, text) {
                    if (/變奏|同奏|諸相同奏|旋雷破|鎖妄念/.test(text)) {
                        this.cur = Math.min(this.max, this.cur + 1);
                    }
                },
                appliesTo(nBase) {
                    return nBase === '心' || nBase === '鎖暝' || nBase === '莉莉';
                },
                getImpact(cur, action) {
                    if (cur <= 0) return '';
                    if (xinRc >= 3 && /萬闕垂天/.test(action)) {
                        return `+${Math.min(4, cur) * 15}%暴傷`;
                    }
                    if (smRc >= 6 && memberSet.has('鎖暝')) {
                        return `${cur}層同奏(S6+50%)`;
                    }
                    return `${cur}層同奏增益`;
                }
            });
        } else if (memberSet.has('心')) {
            const maxDianci = Math.min(16, 10 + (memberSet.has('穗穗') ? 3 : 0) + (memberSet.has('千咲') ? 3 : 0));
            trackers.push({
                id: 'xin_tingxinyu',
                char: '心',
                label: '霆心域',
                kind: 'buff',
                unit: '層',
                max: 50,
                cur: isOpener ? (xinRc >= 1 ? 50 : 10) : 25,
                preUpdate(nBase, text, action, skill) {
                    if (nBase !== '心' && nBase !== '鎖暝' && nBase !== '莉莉') return;
                    if (/鎮紅塵|鎮寰宇/.test(action)) {
                        this.cur = Math.min(this.max, this.cur + 8);
                    } else if (/普攻|共技|變奏|同奏/.test(`${action} ${skill}`)) {
                        this.cur = Math.min(this.max, this.cur + 5);
                    }
                },
                appliesTo(nBase, text, action) {
                    return nBase === '心' && /萬闕垂天|鎮紅塵|鎮寰宇|踏月歸心|大招|同奏/.test(action);
                },
                getImpact(cur, action) {
                    if (cur <= 0) return '';
                    return /踏月歸心/.test(action) ? `倍率42%×${cur}層` : `${cur}層蓄能`;
                },
                postConsume(nBase, text, action) {
                    if (nBase === '心' && /踏月歸心/.test(action)) {
                        this.cur = 0;
                    }
                }
            });
            let xinDianciDecayAcc = 0;
            trackers.push({
                id: 'xin_dianci',
                char: '心',
                label: '電磁效應',
                kind: 'debuff',
                unit: '層',
                max: maxDianci,
                cur: isOpener ? 0 : 4,
                preUpdate(nBase, text, action, skill, node, dt) {
                    if (this.cur > 0 && dt > 0) {
                        xinDianciDecayAcc += dt;
                        const ticks = Math.floor(xinDianciDecayAcc / 3);
                        if (ticks > 0) {
                            this.cur = Math.max(0, this.cur - ticks);
                            xinDianciDecayAcc -= ticks * 3;
                        }
                    }
                    if (nBase === '心' && /心相心生|疾霆|大招|轉相/.test(text)) {
                        this.cur = this.max;
                        xinDianciDecayAcc = 0;
                        return;
                    }
                    if (nBase === '卜靈' || nBase === '雷主' || nBase === '心') {
                        this.cur = Math.min(this.max, this.cur + 2);
                    }
                },
                appliesTo(nBase) {
                    return nBase === '心';
                },
                getImpact(cur) {
                    return cur > 0 ? `${cur}層電磁` : '';
                },
                postConsume(nBase, text, action) {
                    if (nBase === '心' && /踏月歸心/.test(action)) {
                        this.cur = Math.max(0, this.cur - 1);
                    }
                }
            });
        }
    }

    if (memberSet.has('秧秧·玄翎')) {
        const rc = rcMap['秧秧·玄翎'] ?? 0;
        const maxXuyan = 3 + (memberSet.has('千咲') ? 3 : 0) + (rc >= 3 ? 3 : 0);
        let yyElapsedSinceRefresh = 0;
        trackers.push({
            id: 'yyxl_xuyan',
            char: '秧秧·玄翎',
            label: '虛湮效應',
            kind: 'debuff',
            unit: '層',
            max: maxXuyan,
            cur: isOpener ? 0 : Math.min(maxXuyan, 3),
            preUpdate(nBase, text, action, skill, node, dt) {
                yyElapsedSinceRefresh += (dt || 0);
                if (yyElapsedSinceRefresh >= 15) {
                    this.cur = 0;
                    yyElapsedSinceRefresh = 0;
                }
                if (nBase !== '千咲' && nBase !== '穗穗' && nBase !== '秧秧·玄翎') return;
                if (nBase === '秧秧·玄翎' && /裁羽寂萬音/.test(action)) {
                    this.cur = this.max;
                    yyElapsedSinceRefresh = 0;
                } else if (nBase === '秧秧·玄翎' && /劍式流轉/.test(action)) {
                    this.cur = Math.min(this.max, this.cur + 3);
                    yyElapsedSinceRefresh = 0;
                } else if (/共技|大招|羽劍|蒼劍|重擊|解弦/.test(`${action} ${skill}`)) {
                    this.cur = Math.min(this.max, this.cur + 2);
                    yyElapsedSinceRefresh = 0;
                } else if (/普攻|變奏/.test(`${action} ${skill}`)) {
                    this.cur = Math.min(this.max, this.cur + 1);
                    yyElapsedSinceRefresh = 0;
                }
            },
            appliesTo(nBase) {
                return nBase === '秧秧·玄翎';
            },
            getImpact(cur) {
                const bonus = Math.min(cur, 3) * 10 + Math.min(Math.max(0, cur - 3), 3) * 12;
                return bonus > 0 ? `+${bonus}%加深` : '';
            },
            postConsume(nBase, text, action) {
                if (nBase === '秧秧·玄翎' && /消耗.*虛湮/.test(action)) {
                    this.cur = Math.max(0, this.cur - 2);
                }
            }
        });
    }

    if (memberSet.has('達妮婭')) {
        const rc = rcMap['達妮婭'] ?? 0;
        const maxAnhe = rc >= 3 ? 5 : 3;
        trackers.push({
            id: 'daniya_anhe',
            char: '達妮婭',
            label: '黯核',
            kind: 'resource',
            unit: '枚',
            max: maxAnhe,
            cur: (isOpener && rc >= 3) ? maxAnhe : (isOpener ? 2 : Math.min(maxAnhe, 3)),
            preUpdate(nBase, text, action, skill) {
                if (nBase === '達妮婭' && !/放逐|帷幕終景/.test(action) && /普攻|共技|變奏|重擊/.test(`${action} ${skill}`)) {
                    this.cur = Math.min(this.max, this.cur + 1);
                }
            },
            appliesTo(nBase, text, action) {
                return nBase === '達妮婭' && (
                    /放逐.*(?:第二段|2段)/.test(action)
                    || (rc >= 3 && this.cur >= this.max && /擬態泡泡·布景之形|布景之形.*第4段/.test(action))
                );
            },
            getImpact(cur) {
                return cur > 0 ? `消耗${cur}枚引爆` : '';
            },
            postConsume(nBase, text, action) {
                if (nBase === '達妮婭' && (
                    /放逐.*(?:第二段|2段)/.test(action)
                    || (rc >= 3 && this.cur >= this.max && /擬態泡泡·布景之形|布景之形.*第4段/.test(action))
                )) {
                    this.cur = 0;
                }
            }
        });
        if (daniyaMode === 'jubeo' && rc >= 2) {
            trackers.push({
                id: 'daniya_jianbing',
                char: '達妮婭',
                label: '簡並虛質',
                kind: 'debuff',
                unit: '層',
                max: 10,
                cur: isOpener ? 2 : 5,
                preUpdate(nBase) {
                    if (nBase === '達妮婭') {
                        this.cur = Math.min(this.max, this.cur + 2);
                    }
                },
                appliesTo(nBase) {
                    return nBase === '達妮婭';
                },
                getImpact(cur) {
                    return cur > 0 ? `-${cur}%熱熔抗` : '';
                }
            });
        }
    }

    if (memberSet.has('弗洛洛')) {
        trackers.push({
            id: 'fuluoluo_yuxiang',
            char: '弗洛洛',
            label: '餘響',
            kind: 'buff',
            unit: '層',
            max: 24,
            cur: isOpener ? 10 : 18,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '弗洛洛' || skill === '聲骸' || skill === '聲骸技能' || /聲骸|重擊|共技|譜曲|永生|致命/.test(text)) {
                    this.cur = Math.min(this.max, this.cur + 2);
                }
            },
            appliesTo(nBase) {
                return nBase === '弗洛洛';
            },
            getImpact(cur) {
                return cur > 0 ? `+${(cur * 2.5).toFixed(1)}%暴傷` : '';
            }
        });
    }

    if (memberSet.has('今汐')) {
        const rc = rcMap['今汐'] ?? 0;
        trackers.push({
            id: 'jinxi_shaoguang',
            char: '今汐',
            label: '韶光',
            kind: 'resource',
            unit: '層',
            max: 50,
            cur: isOpener ? (rc >= 2 ? 50 : 20) : 35,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '今汐' && !/驚龍破空/.test(action) && /變奏|共技/.test(`${action} ${skill}`)) {
                    this.cur = Math.min(this.max, this.cur + 6);
                } else if (nBase !== '今汐') {
                    this.cur = Math.min(this.max, this.cur + 4);
                }
            },
            appliesTo(nBase, text, action) {
                return nBase === '今汐' && /驚龍破空/.test(action);
            },
            getImpact(cur, action) {
                if (cur > 0 && /驚龍破空/.test(action)) {
                    const mult = rc >= 6 ? 44.54 * 1.45 : 44.54;
                    return `+${Math.round(cur * mult)}%倍率`;
                }
                return '';
            },
            postConsume(nBase, text, action) {
                if (nBase === '今汐' && /驚龍破空/.test(action)) {
                    this.cur = 0;
                }
            }
        });
        if (rc >= 1) {
            trackers.push({
                id: 'jinxi_jingzhe',
                char: '今汐',
                label: '驚蟄',
                kind: 'buff',
                unit: '層',
                max: 4,
                cur: isOpener ? 0 : 2,
                preUpdate(nBase, text, action, skill) {
                    if (nBase === '今汐' && !/驚龍破空/.test(action) && /普攻|共技/.test(`${action} ${skill}`)) {
                        this.cur = Math.min(this.max, this.cur + 1);
                    }
                },
                appliesTo(nBase, text, action) {
                    return nBase === '今汐' && /驚龍破空/.test(action);
                },
                getImpact(cur) {
                    return cur > 0 ? `+${cur * 20}%增傷` : '';
                },
                postConsume(nBase, text, action) {
                    if (nBase === '今汐' && /驚龍破空/.test(action)) {
                        this.cur = 0;
                    }
                }
            });
        }
    }

    if (memberSet.has('琳奈')) {
        const rc = rcMap['琳奈'] ?? 0;
        if (rc >= 3) {
            trackers.push({
                id: 'linnai_yutiao',
                char: '琳奈',
                label: '預調色',
                kind: 'buff',
                unit: '層',
                max: 25,
                cur: isOpener ? 5 : 15,
                preUpdate(nBase, text, action) {
                    if (!/加色混合/.test(action)) {
                        this.cur = Math.min(this.max, this.cur + 3);
                    }
                },
                appliesTo(nBase) {
                    return nBase === '琳奈';
                },
                getImpact(cur) {
                    return cur > 0 ? `+${cur * 55}%加色` : '';
                },
                postConsume(nBase, text, action) {
                    if (nBase === '琳奈' && /加色混合/.test(action)) {
                        this.cur = 0;
                    }
                }
            });
        }
        if (rc >= 6) {
            trackers.push({
                id: 'linnai_xinzhi',
                char: '琳奈',
                label: '心之彩',
                kind: 'buff',
                unit: '層',
                max: 3,
                cur: isOpener ? 1 : 2,
                preUpdate(nBase, text, action, skill) {
                    if (nBase === '琳奈' && /變奏|共技|大招|躍動集束|空中重擊/.test(`${action} ${skill}`)) {
                        this.cur = Math.min(this.max, this.cur + 1);
                    }
                },
                appliesTo(nBase) {
                    return nBase === '琳奈';
                },
                getImpact(cur) {
                    return cur > 0 ? `+${cur * 30}%傷` : '';
                },
                postConsume(nBase, text, action) {
                    if (nBase === '琳奈' && /虹彩飛濺|視覺衝擊/.test(action)) {
                        this.cur = 0;
                    }
                }
            });
        }
    }

    if (memberSet.has('露西')) {
        trackers.push({
            id: 'lucy_houmen',
            char: '露西',
            label: '網路後門',
            kind: 'buff',
            unit: '層',
            max: 2,
            cur: wavesKilled > 0 ? Math.min(2, wavesKilled) : (isOpener ? 0 : 1),
            preUpdate() {},
            appliesTo(nBase) {
                return nBase === '露西';
            },
            getImpact(cur) {
                if (cur >= 2) return '+25%加深/駭破';
                if (cur === 1) return '+10%加深/駭破';
                return '';
            }
        });
    }

    if (memberSet.has('西格莉卡')) {
        const rc = rcMap['西格莉卡'] ?? 0;
        const seenSigEcho = new Set();
        const sigCastState = { luoselaYiwangCount: 0, prevChar: '' };
        if (!isOpener) {
            for (const gNode of grid) {
                if (!gNode || gNode.isTransitionBlank) continue;
                const keys = resolveMihangEchoCastKeys(gNode, team, env, sigCastState);
                for (const k of keys) seenSigEcho.add(k);
                sigCastState.prevChar = getBase(gNode.char || '');
            }
            sigCastState.luoselaYiwangCount = 0;
            sigCastState.prevChar = '';
        }
        trackers.push({
            id: 'sigrika_yuyi',
            char: '西格莉卡',
            label: '語義的祝福',
            kind: 'buff',
            unit: '層',
            max: 6,
            cur: Math.min(6, seenSigEcho.size),
            preUpdate(nBase, text, action, skill, node) {
                const keys = resolveMihangEchoCastKeys(node, team, env, sigCastState);
                for (const k of keys) seenSigEcho.add(k);
                this.cur = Math.min(this.max, seenSigEcho.size);
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact(cur) {
                if (cur <= 0) return '';
                const base = `登場+${cur * 3}%氣動/聲骸`;
                return cur >= 6 ? `${base}·自身額外+30%` : base;
            }
        });
        trackers.push({
            id: 'sigrika_tianfu',
            char: '西格莉卡',
            label: '「天賦？」',
            kind: 'buff',
            unit: '層',
            max: rc >= 3 ? 4 : 2,
            cur: (isOpener || rc < 3) ? 0 : 2,
            preUpdate(nBase, text, action) {
                if (nBase !== '西格莉卡' && rc < 3) {
                    this.cur = 0;
                    return;
                }
                if (nBase === '西格莉卡' && /符語本源|符語爆破|符語鏈刃|符語日靈/.test(action)) {
                    this.cur = Math.min(this.max, this.cur + 1);
                }
            },
            appliesTo(nBase, text, action) {
                return nBase === '西格莉卡' && /符語|我即語義/.test(action) && this.cur > 0;
            },
            getImpact(cur) {
                return cur > 0 ? `+${cur * 15}%符語加深` : '';
            },
            postConsume(nBase, text, action) {
                if (nBase === '西格莉卡' && /我即語義/.test(action) && rc < 3) {
                    this.cur = 0;
                }
            }
        });
    }

    if (memberSet.has('嘉貝莉娜')) {
        const rc = rcMap['嘉貝莉娜'] ?? 0;
        const seenGalbCats = new Set();
        const seenGalbEchoes = new Set();
        const galbCastState = { luoselaYiwangCount: 0, prevChar: '' };
        trackers.push({
            id: 'galbrena_siyun',
            char: '嘉貝莉娜',
            label: '死運既定',
            kind: 'debuff',
            unit: '層',
            max: 4,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action, skill) {
                if (nBase !== '嘉貝莉娜') return;
                if (/變奏/.test(text)) seenGalbCats.add('變奏');
                else if (/共解|大招/.test(text)) seenGalbCats.add('共解');
                else if (/共技/.test(skill) || /迫近|掠襲|惡翼揚升/.test(action)) seenGalbCats.add('共技');
                else if (/重擊/.test(skill) || /燧發|煉羽|地獄穿行/.test(action)) seenGalbCats.add('重擊');
                else seenGalbCats.add('普攻');
                this.cur = Math.min(this.max, seenGalbCats.size);
            },
            appliesTo(nBase) {
                return nBase === '嘉貝莉娜' && this.cur > 0;
            },
            getImpact(cur) {
                return cur > 0 ? `+${cur * 5}%加深` : '';
            }
        });
        trackers.push({
            id: 'galbrena_yuhuo',
            char: '嘉貝莉娜',
            label: '餘火',
            kind: 'resource',
            unit: '點',
            max: 40,
            cur: isOpener ? 0 : 16,
            preUpdate(nBase, text, action, skill, node) {
                const keys = resolveMihangEchoCastKeys(node, team, env, galbCastState);
                let addedCount = 0;
                for (const k of keys) {
                    if (!seenGalbEchoes.has(k)) {
                        seenGalbEchoes.add(k);
                        addedCount++;
                    }
                }
                if (addedCount > 0) {
                    this.cur = Math.min(this.max, this.cur + 8 * addedCount);
                }
            },
            appliesTo(nBase, text, action) {
                return nBase === '嘉貝莉娜' && /熾天獵殺|煉羽裁決|火獄暴雨|掠襲|罪業當滌|燧發殺戮/.test(action) && this.cur > 0;
            },
            getImpact(cur) {
                if (cur <= 0) return '';
                let imp = `每點提升惡魔位格傷害`;
                if (rc >= 2) imp = `S2+${cur * 2}%暴傷`;
                if (rc >= 6) imp += `·S6+${Number((cur * 0.875).toFixed(1))}%熱熔加深`;
                return imp;
            }
        });
    }

    if (memberSet.has('奧古斯塔')) {
        const rc = rcMap['奧古斯塔'] ?? 0;
        const maxMian = rc >= 6 ? 4 : (rc >= 1 ? 2 : 1);
        trackers.push({
            id: 'augusta_mian',
            char: '奧古斯塔',
            label: '以眾願為冕',
            kind: 'buff',
            unit: '層',
            max: maxMian,
            cur: maxMian,
            preUpdate(nBase, text, action) {
                if (nBase === '奧古斯塔') {
                    if ((rc >= 1 && /變奏|灼金的巡行/.test(action)) || (rc >= 6 && /旋切|升拳/.test(action))) {
                        this.cur = Math.min(this.max, this.cur + 1);
                    }
                } else if (/延奏/.test(text)) {
                    this.cur = Math.min(this.max, this.cur + 1);
                }
            },
            appliesTo(nBase) {
                return nBase === '奧古斯塔' && this.cur > 0;
            },
            getImpact(cur) {
                if (cur <= 0) return '';
                let imp = `+${cur * 15}%導電`;
                if (rc >= 1) imp += `/+${cur * 15}%暴傷`;
                if (rc >= 2) imp += `/+${cur * 20}%暴擊`;
                return imp;
            },
            postConsume(nBase, text, action) {
                if (nBase === '奧古斯塔' && /不朽者之肅/.test(action)) {
                    this.cur = 0;
                }
            }
        });
    }

    if (memberSet.has('景燃')) {
        let usedFirstShield = false;
        trackers.push({
            id: 'jingran_huoxifuxi',
            char: '景燃',
            label: '禍兮福兮',
            kind: 'buff',
            unit: '層',
            max: 60,
            cur: 25,
            preUpdate(nBase, text, action) {
                if (nBase === '景燃' && /劫魄|踏罡/.test(action)) {
                    this.cur = Math.min(this.max, this.cur + 5);
                } else if (nBase !== '景燃' && !usedFirstShield && /護盾|盾/.test(text)) {
                    usedFirstShield = true;
                    this.cur = Math.min(this.max, this.cur + 15);
                }
            },
            appliesTo(nBase) {
                return nBase === '景燃' && this.cur > 0;
            },
            getImpact(cur) {
                return cur > 0 ? `${cur}層生命轉熱熔傷` : '';
            }
        });
    }

    if (memberSet.has('長離')) {
        trackers.push({
            id: 'changli_lihuo',
            char: '長離',
            label: '離火',
            kind: 'resource',
            unit: '層',
            max: 4,
            cur: isOpener ? 1 : 2,
            preUpdate(nBase, text, action) {
                if (nBase !== '長離') return;
                if (/離火照丹心/.test(action)) {
                    this.cur = 4;
                } else if (/心眼·征|心眼·衝/.test(action)) {
                    this.cur = Math.min(this.max, this.cur + 1);
                }
            },
            appliesTo(nBase, text, action) {
                return nBase === '長離' && /焚身以火/.test(action);
            },
            getImpact(cur) {
                return cur > 0 ? `消耗${cur}層離火(+${cur * 5}%熱熔)` : '';
            },
            postConsume(nBase, text, action) {
                if (nBase === '長離' && /焚身以火/.test(action)) {
                    this.cur = 0;
                }
            }
        });
    }

    if (memberSet.has('椿')) {
        trackers.push({
            id: 'chun_lei',
            char: '椿',
            label: '紅椿·蕾',
            kind: 'buff',
            unit: '層',
            max: 10,
            cur: isOpener ? 0 : 4,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '椿' && !/一日花/.test(action) && (/普攻|共技/.test(`${action} ${skill}`) || /紅椿盛綻|黯蕊獵心/.test(action))) {
                    this.cur = Math.min(this.max, this.cur + 2);
                }
            },
            appliesTo(nBase, text, action) {
                return nBase === '椿' && /一日花/.test(action);
            },
            getImpact(cur) {
                return cur > 0 ? `+${cur * 5}%酣夢倍率` : '';
            },
            postConsume(nBase, text, action) {
                if (nBase === '椿' && /一日花/.test(action)) {
                    this.cur = 0;
                }
            }
        });
    }

    // --- Additional Resonator Mechanics & Team/Outro Buff/Debuff Trackers ---
    if (memberSet.has('達妮婭')) {
        const danRc = rcMap['達妮婭'] ?? 0;
        let sbCur = isOpener ? 0 : 1;
        trackers.push({
            id: 'daniya_shangbian',
            char: '達妮婭',
            label: '熵變強化',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: sbCur,
            preUpdate(nBase, text, action) {
                if (nBase === '達妮婭' && /共技|變奏|共解|泡|放逐|帷幕/.test(`${action} ${text}`)) {
                    this.cur = 1;
                }
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact(cur) {
                if (cur <= 0) return '';
                const base = daniyaMode === 'jubeo' ? '+30%熱熔/S2+50%' : '集諧全隊+40%加深';
                return danRc >= 2 && daniyaMode === 'jubeo' ? `${base}·-10%減抗` : base;
            }
        });
    }

    if (memberSet.has('琳奈')) {
        trackers.push({
            id: 'linnai_baozhapentu',
            char: '琳奈',
            label: '爆炸噴塗',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action) {
                if (nBase === '琳奈' && /爆炸噴塗|共解|視覺衝擊|變奏/.test(`${action} ${text}`)) {
                    this.cur = 1;
                }
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact(cur, action, skill, node) {
                if (cur <= 0) return '';
                const nBase = getBase(node?.char || '');
                return nBase && nBase !== '琳奈' ? '全隊+24%傷·延奏全加深+15%/共解+25%' : '全隊+24%傷';
            }
        });
        trackers.push({
            id: 'linnai_guangzhibianran',
            char: '琳奈',
            label: '光致變染',
            kind: 'debuff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action) {
                if (nBase === '琳奈' && /視覺衝擊|光致變染|顏料|光譜解析|虹彩/.test(`${action} ${text}`)) {
                    this.cur = 1;
                }
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact(cur) {
                return cur > 0 ? '顏料掛載(觸發諧度/偏移)' : '';
            }
        });
    }

    if (memberSet.has('尤諾')) {
        const yRc = rcMap['尤諾'] ?? 0;
        trackers.push({
            id: 'younuo_zhusong',
            char: '尤諾',
            label: '蒼白死光的祝頌',
            kind: 'buff',
            unit: '層',
            max: 10,
            cur: isOpener ? 0 : 6,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '尤諾') {
                    if (/變奏|共解|溺失月海/.test(`${action} ${skill}`)) {
                        this.cur = Math.min(this.max, this.cur + 5);
                    } else {
                        this.cur = Math.min(this.max, this.cur + 1);
                    }
                } else if (/護盾|盾/.test(text)) {
                    this.cur = Math.min(this.max, this.cur + 1);
                }
            },
            appliesTo(nBase) {
                return (nBase === '尤諾' || Boolean(getCharMechanics(nBase)?.shield)) && this.cur > 0;
            },
            getImpact(cur) {
                if (cur <= 0) return '';
                const base = `+${cur * 4}%全加深`;
                return (yRc >= 2 && cur >= 10) ? `${base}·S2滿層額外+40%` : base;
            }
        });
    }

    if (memberSet.has('珂萊塔')) {
        const kRc = rcMap['珂萊塔'] ?? 0;
        trackers.push({
            id: 'kelaita_jieli',
            char: '珂萊塔',
            label: '解離',
            kind: 'debuff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '珂萊塔' && /變奏|共技|示我璀璨|末路見行|死兆|致死以終|重擊/.test(`${action} ${skill}`)) {
                    this.cur = 1;
                }
            },
            appliesTo(nBase) {
                return nBase === '珂萊塔' && this.cur > 0;
            },
            getImpact(cur) {
                if (cur <= 0) return '';
                return kRc >= 1 ? '無視18%防·S1+12.5%暴擊' : '無視18%防';
            }
        });
        trackers.push({
            id: 'kelaita_jingzhi',
            char: '珂萊塔',
            label: '可塑晶質',
            kind: 'resource',
            unit: '枚',
            max: 6,
            cur: isOpener ? 0 : 3,
            preUpdate(nBase, text, action, skill) {
                if (nBase !== '珂萊塔') return;
                if (/變奏|共技|示我璀璨/.test(`${action} ${skill}`)) {
                    this.cur = Math.min(this.max, this.cur + 3);
                } else if (/普攻/.test(`${action} ${skill}`) && !/致命|致死|死兆/.test(action)) {
                    this.cur = Math.min(this.max, this.cur + 2);
                }
            },
            appliesTo(nBase, text, action) {
                return nBase === '珂萊塔' && (/末路見行|致死以終|死兆/.test(action) || this.cur > 0);
            },
            getImpact(cur, action) {
                if (/末路見行/.test(action) && cur > 0) return `消耗${cur}枚·進入變彩`;
                return cur > 0 ? `靈萃${cur}枚` : '';
            },
            postConsume(nBase, text, action) {
                if (nBase === '珂萊塔' && /末路見行/.test(action)) {
                    this.cur = 0;
                }
            }
        });
    }

    if (memberSet.has('菲比')) {
        const fbRc = rcMap['菲比'] ?? 0;
        trackers.push({
            id: 'feibi_qishi',
            char: '菲比',
            label: '啟示(聖禱)',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: 1,
            preUpdate() {},
            appliesTo(nBase) {
                return nBase === '菲比';
            },
            getImpact() {
                return fbRc >= 3 ? '+12%衍射·S3+91%重擊' : '+12%衍射';
            }
        });
        trackers.push({
            id: 'feibi_shred',
            char: '菲比',
            label: '菲比·衍射減抗',
            kind: 'debuff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action) {
                if (nBase === '菲比' && /延奏|重擊|星輝|聖禱|共技/.test(`${action} ${text}`)) {
                    this.cur = 1;
                }
            },
            appliesTo(nBase, text, action, skill, node) {
                return this.cur > 0 && getElement(node?.char || '') === '衍射';
            },
            getImpact(cur) {
                return cur > 0 ? '-10%衍射抗' : '';
            }
        });
    }

    if (memberSet.has('千咲')) {
        const qsRc = rcMap['千咲'] ?? 0;
        trackers.push({
            id: 'qianshao_jiaohen',
            char: '千咲',
            label: '虛無絞痕',
            kind: 'debuff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action) {
                if (nBase === '千咲' || /異常|效應|霜漸|風蝕|光噪|電磁|聚爆|虛湮/.test(`${action} ${text}`)) {
                    this.cur = 1;
                }
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact(cur) {
                if (cur <= 0) return '';
                return qsRc >= 2 ? '無視18%防·S2-10%湮滅抗' : '無視18%防';
            }
        });
        trackers.push({
            id: 'qianshao_zhixian',
            char: '千咲',
            label: '虛湮之線',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action) {
                if (nBase === '千咲' && /變奏|共解|即刻|歸無|萬縷|匯終/.test(`${action} ${text}`)) {
                    this.cur = 1;
                }
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact(cur) {
                if (cur <= 0) return '';
                return qsRc >= 2 ? '+20%湮滅/全隊S2+50%全屬傷' : '+20%湮滅/全隊全傷+20%';
            }
        });
        if (!memberSet.has('秧秧·玄翎')) {
            const maxXuyanShared = 3 + 3;
            let sharedXyElapsed = 0;
            trackers.push({
                id: 'shared_xuyan',
                char: '千咲',
                label: '虛湮效應',
                kind: 'debuff',
                unit: '層',
                max: maxXuyanShared,
                cur: isOpener ? 0 : 3,
                preUpdate(nBase, text, action, skill, node, dt) {
                    sharedXyElapsed += (dt || 0);
                    if (sharedXyElapsed >= 15) {
                        this.cur = 0;
                        sharedXyElapsed = 0;
                    }
                    if (nBase === '千咲' || nBase === '穗穗' || /虛湮|效應|解弦|歸無/.test(text)) {
                        this.cur = Math.min(this.max, this.cur + 2);
                        sharedXyElapsed = 0;
                    }
                },
                appliesTo() {
                    return this.cur > 0;
                },
                getImpact(cur) {
                    return cur > 0 ? `-${cur * 2}%防禦` : '';
                }
            });
        }
    }

    if (memberSet.has('布蘭特')) {
        const bRc = rcMap['布蘭特'] ?? 0;
        trackers.push({
            id: 'bulante_ranqing',
            char: '布蘭特',
            label: '燃情',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '布蘭特' && /共解|共技|直到世界盡頭|空中|返場/.test(`${action} ${skill}`)) {
                    this.cur = 1;
                }
            },
            appliesTo(nBase) {
                return nBase === '布蘭特' && this.cur > 0;
            },
            getImpact() {
                return bRc >= 2 ? '空中+15%熱熔·攻轉倍增·S2+30%暴擊' : '空中+15%熱熔·攻轉倍增';
            }
        });
    }

    if (memberSet.has('露帕')) {
        const lpRc = rcMap['露帕'] ?? 0;
        const maxRongguang = 3;
        trackers.push({
            id: 'lupa_rongguang',
            char: '露帕',
            label: '榮光',
            kind: 'buff',
            unit: '層',
            max: maxRongguang,
            cur: isOpener ? 1 : 3,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '露帕' && /共解|榮光|歡酣|重擊|狼咬|銳爪|焰襲/.test(`${action} ${skill}`)) {
                    this.cur = Math.min(this.max, this.cur + 1);
                }
            },
            appliesTo(nBase, text, action, skill, node) {
                return this.cur > 0 && (nBase === '露帕' || getElement(node?.char || '') === '熱熔');
            },
            getImpact(cur) {
                return lpRc >= 2 ? `全隊+${cur * 6}%攻/熱熔·S2+20%熱熔` : `全隊+${cur * 6}%攻/熱熔`;
            }
        });
        trackers.push({
            id: 'lupa_shred',
            char: '露帕',
            label: '追獵·熱熔減抗',
            kind: 'debuff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '露帕' && /共解|圍獵|追獵|你無法逃離/.test(`${action} ${skill}`)) {
                    this.cur = 1;
                }
            },
            appliesTo(nBase, text, action, skill, node) {
                return this.cur > 0 && (nBase === '露帕' || getElement(node?.char || '') === '熱熔');
            },
            getImpact() {
                return '無視/降目標熱熔抗性';
            }
        });
    }

    if (memberSet.has('忌炎')) {
        const jyRc = rcMap['忌炎'] ?? 0;
        trackers.push({
            id: 'jiyan_chuitian',
            char: '忌炎',
            label: '垂天平瀾/蘊風',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '忌炎' && /變奏|攻其不備|共解|破陣|蒼躣八荒|普攻|重擊/.test(`${action} ${skill}`)) {
                    this.cur = 1;
                }
            },
            appliesTo(nBase) {
                return nBase === '忌炎' && this.cur > 0;
            },
            getImpact() {
                let imp = '+10%攻/+12%暴傷';
                if (jyRc >= 2) imp += '·S2+28%攻';
                if (jyRc >= 3) imp += '·S3+16%暴擊/+32%暴傷';
                return imp;
            }
        });
        trackers.push({
            id: 'jiyan_pozhen',
            char: '忌炎',
            label: '破陣值',
            kind: 'resource',
            unit: '點',
            max: 60,
            cur: isOpener ? (jyRc >= 2 ? 30 : 15) : 45,
            preUpdate(nBase, text, action, skill) {
                if (nBase !== '忌炎') return;
                if (/變奏|攻其不備/.test(action) && jyRc >= 2) {
                    this.cur = Math.min(this.max, this.cur + 30);
                } else if (/普攻|共技|槍掃風定/.test(`${action} ${skill}`)) {
                    this.cur = Math.min(this.max, this.cur + 15);
                }
            },
            appliesTo(nBase) {
                return nBase === '忌炎' && this.cur > 0;
            },
            getImpact(cur) {
                return cur >= 30 ? '滿30觸發強化破陣/蒼躣' : `${cur}點破陣蓄能`;
            },
            postConsume(nBase, text, action) {
                if (nBase === '忌炎' && /蒼躣八荒·謀定|破陣/.test(action)) {
                    this.cur = Math.max(0, this.cur - 15);
                }
            }
        });
    }

    if (memberSet.has('卡卡羅')) {
        const kklRc = rcMap['卡卡羅'] ?? 0;
        trackers.push({
            id: 'kakaluo_diexue',
            char: '卡卡羅',
            label: '喋血覺悟',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '卡卡羅' && /仁慈|共解|殺戮武裝|變奏/.test(`${action} ${skill}`)) {
                    this.cur = 1;
                }
            },
            appliesTo(nBase) {
                return nBase === '卡卡羅' && this.cur > 0;
            },
            getImpact() {
                return kklRc >= 3 ? '+10%共解·S3+25%導電' : '+10%共解';
            }
        });
        trackers.push({
            id: 'kakaluo_shayi',
            char: '卡卡羅',
            label: '殺意/殘虐',
            kind: 'resource',
            unit: '層',
            max: 5,
            cur: isOpener ? 2 : 5,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '卡卡羅' && /普攻|共技|變奏/.test(`${action} ${skill}`) && !/死告|仁慈/.test(action)) {
                    this.cur = Math.min(this.max, this.cur + 2);
                }
            },
            appliesTo(nBase) {
                return nBase === '卡卡羅' && this.cur > 0;
            },
            getImpact(cur) {
                return cur >= 5 ? '滿層觸發強化重擊「死告」' : `${cur}層殺戮蓄能`;
            },
            postConsume(nBase, text, action) {
                if (nBase === '卡卡羅' && /死告/.test(action)) {
                    this.cur = 0;
                }
            }
        });
    }

    if (memberSet.has('相里要')) {
        const xlyRc = rcMap['相里要'] ?? 0;
        trackers.push({
            id: 'xiangliyao_ruizhi',
            char: '相里要',
            label: '睿知',
            kind: 'buff',
            unit: '層',
            max: 4,
            cur: isOpener ? 0 : 4,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '相里要' && /共技|共解|應刃|萬方|一相萬殊|思維矩陣/.test(`${action} ${skill}`)) {
                    this.cur = Math.min(this.max, this.cur + 1);
                }
            },
            appliesTo(nBase) {
                return nBase === '相里要' && this.cur > 0;
            },
            getImpact(cur) {
                return xlyRc >= 2 ? `+${cur * 5}%導電·S2+30%暴傷` : `+${cur * 5}%導電`;
            }
        });
        trackers.push({
            id: 'xiangliyao_suanli',
            char: '相里要',
            label: '超算力',
            kind: 'resource',
            unit: '格',
            max: 5,
            cur: isOpener ? 2 : 5,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '相里要' && /共解|思維矩陣|普攻/.test(`${action} ${skill}`)) {
                    this.cur = Math.min(this.max, this.cur + 3);
                }
            },
            appliesTo(nBase) {
                return nBase === '相里要' && this.cur > 0;
            },
            getImpact(cur) {
                return cur >= 5 ? '滿層釋放萬方法則/重構' : `${cur}格超算力`;
            },
            postConsume(nBase, text, action) {
                if (nBase === '相里要' && /萬方法則|一相萬殊/.test(action)) {
                    this.cur = Math.max(0, this.cur - 3);
                }
            }
        });
    }

    if (memberSet.has('安可')) {
        const akRc = rcMap['安可'] ?? 0;
        trackers.push({
            id: 'anke_baozou',
            char: '安可',
            label: '黑咩大暴走',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '安可' && /共解|共技|熱力羊咩|黑咩/.test(`${action} ${skill}`)) {
                    this.cur = 1;
                }
            },
            appliesTo(nBase) {
                return nBase === '安可' && this.cur > 0;
            },
            getImpact() {
                return akRc >= 1 ? '+10%全傷/+10%熱熔·S1+12%熱熔' : '+10%全傷/+10%熱熔';
            }
        });
    }

    if (memberSet.has('坎特蕾拉')) {
        trackers.push({
            id: 'kantelaila_du',
            char: '坎特蕾拉',
            label: '「毒」/迷離',
            kind: 'buff',
            unit: '層',
            max: 2,
            cur: isOpener ? 0 : 2,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '坎特蕾拉' && (skill === '聲骸' || skill === '聲骸技能' || /聲骸|斑駁幻夢|陷溺|感知汲取/.test(text))) {
                    this.cur = Math.min(this.max, this.cur + 1);
                }
            },
            appliesTo(nBase) {
                return nBase === '坎特蕾拉' && this.cur > 0;
            },
            getImpact(cur) {
                return `+${cur * 6}%湮滅·蜃境強化`;
            }
        });
    }

    if (memberSet.has('夏空')) {
        const xkRc = rcMap['夏空'] ?? 0;
        trackers.push({
            id: 'xiakong_yinlv',
            char: '夏空',
            label: '音律/華彩',
            kind: 'buff',
            unit: '層',
            max: 3,
            cur: isOpener ? 1 : 3,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '夏空' && /普攻|共技|變奏|共解|三重華彩/.test(`${action} ${skill}`)) {
                    this.cur = Math.min(this.max, this.cur + 1);
                }
            },
            appliesTo(nBase, text, action, skill, node) {
                return this.cur > 0 && (nBase === '夏空' || getElement(node?.char || '') === '氣動');
            },
            getImpact(cur) {
                return xkRc >= 2 ? `四拍重奏蓄能(${cur}/3)·+24%氣動·S2+40%` : `四拍重奏蓄能(${cur}/3)·+24%氣動`;
            }
        });
    }

    if (memberSet.has('仇遠')) {
        const qyRc = rcMap['仇遠'] ?? 0;
        trackers.push({
            id: 'qiuyuan_zhuzhao',
            char: '仇遠',
            label: '竹照',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action) {
                if (nBase === '仇遠' && /弦歌|割股|忠烈|答劍三連|淋漓醉墨/.test(action)) {
                    this.cur = 1;
                }
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact() {
                return qyRc >= 2 ? '登場+30%聲骸傷·S2+30%聲骸加深' : '登場+30%聲骸傷';
            }
        });
        trackers.push({
            id: 'qiuyuan_wanjun',
            char: '仇遠',
            label: '萬鈞一斷',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            isGenericCoverage: true,
            preUpdate(nBase, text, action, skill, node) {
                if (nBase === '仇遠' && (/萬鈞一斷|共解|大招/.test(`${action} ${skill}`) || node?.keybindStep?.key === 'ULT')) {
                    this.cur = 1;
                }
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact() {
                return '登場+30%暴傷';
            }
        });
        trackers.push({
            id: 'qiuyuan_jinyao',
            char: '仇遠',
            label: '金藥玉饌',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '仇遠' && /聲骸|答劍|萬鈞一斷|不辭遠/.test(`${action} ${skill}`)) {
                    this.cur = 1;
                }
            },
            appliesTo(nBase) {
                return nBase === '仇遠' && this.cur > 0;
            },
            getImpact() {
                return '自身+10%攻';
            }
        });
    }

    if (memberSet.has('蕾貝卡')) {
        const rbRc = rcMap['蕾貝卡'] ?? 0;
        trackers.push({
            id: 'leibeika_gainile',
            char: '蕾貝卡',
            label: '該你了！',
            kind: 'buff',
            unit: '層',
            max: 2,
            cur: isOpener ? 1 : 2,
            preUpdate(nBase, text, action) {
                if (nBase === '蕾貝卡' && /重擊|獵手|鐵膽|變奏/.test(action)) {
                    this.cur = Math.min(this.max, this.cur + 1);
                }
            },
            appliesTo(nBase) {
                return (nBase === '蕾貝卡' || rbRc >= 2) && this.cur > 0;
            },
            getImpact(cur) {
                return rbRc >= 2 ? `+${cur * 10}%攻·全隊全傷/共解+20%攻` : `+${cur * 10}%攻`;
            }
        });
    }

    if (memberSet.has('凌陽')) {
        const lyRc = rcMap['凌陽'] ?? 0;
        trackers.push({
            id: 'lingyang_xingshi',
            char: '凌陽',
            label: '行獅',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '凌陽' && /共解|獅子奮迅|飛身式|重擊/.test(`${action} ${skill}`)) {
                    this.cur = 1;
                }
            },
            appliesTo(nBase) {
                return nBase === '凌陽' && this.cur > 0;
            },
            getImpact() {
                return lyRc >= 3 ? '行獅強化(S3普攻+20%/共技+10%)' : '行獅強化(+50%變奏/衍傷)';
            }
        });
    }

    if (hasRoverAttr('湮滅')) {
        const azRc = rcMap['漂泊者'] ?? 0;
        trackers.push({
            id: 'anzhu_anyong',
            char: '暗主',
            label: '暗湧',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            preUpdate(nBase, text, action, skill, node) {
                if (isNodeChar(node, '暗主') && /暗湧|滅音|臨淵死寂|重擊|共解/.test(`${action} ${skill}`)) {
                    this.cur = 1;
                }
            },
            appliesTo(nBase, text, action, skill, node) {
                return isNodeChar(node, '暗主') && this.cur > 0;
            },
            getImpact() {
                return azRc >= 4 ? '暗湧強化(S4降目標湮滅抗)' : '暗湧強化(+20%湮滅)';
            }
        });
    }

    // Deduplicated team-wide Abnormal Effect Boss Debuffs (for teammates / alt carries)
    if (!memberSet.has('緋雪') && (memberSet.has('穗穗') || (memberSet.has('洛瑟菈') && luoselaMode === 'shuangjian'))) {
        const maxFrost = 10 + (memberSet.has('穗穗') ? 3 : 0) + (memberSet.has('千咲') ? 3 : 0);
        trackers.push({
            id: 'shared_shuangjian',
            char: memberSet.has('洛瑟菈') ? '洛瑟菈' : '穗穗',
            label: '霜漸效應',
            kind: 'debuff',
            unit: '層',
            max: maxFrost,
            cur: isOpener ? 0 : 4,
            preUpdate(nBase, text, action) {
                const m = action.match(/(\d+)\s*層/);
                if (m && /霜漸|霜凍/.test(text)) {
                    this.cur = Math.min(this.max, Math.max(this.cur, Number(m[1])));
                    return;
                }
                if (nBase === '洛瑟菈' || nBase === '穗穗' || /霜漸|霜凍|效應/.test(text)) {
                    this.cur = Math.min(this.max, this.cur + 2);
                }
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact(cur) {
                if (cur >= this.max) return '滿層觸發凍結(結算清零)';
                if (cur >= 10) return '已達10層(可凍結)';
                return `${cur}層霜漸`;
            },
            postConsume(nBase, text, action) {
                if (this.cur >= this.max || /霜凍效應|凍結/.test(action)) {
                    this.cur = 0;
                }
            }
        });
    }

    if (!memberSet.has('卡提希婭') && memberSet.has('夏空')) {
        const maxWind = 3 + (hasRoverAttr('氣動') ? 3 : 0) + (memberSet.has('千咲') ? 3 : 0);
        let elapsedSinceRefresh = 0;
        trackers.push({
            id: 'shared_fengshi',
            char: '夏空',
            label: '風蝕效應',
            kind: 'debuff',
            unit: '層',
            max: maxWind,
            cur: isOpener ? 0 : Math.min(maxWind, 3),
            preUpdate(nBase, text, action, skill, node, dt) {
                elapsedSinceRefresh += (dt || 0);
                if (elapsedSinceRefresh >= 15) {
                    this.cur = 0;
                    elapsedSinceRefresh = 0;
                }
                if (nBase === '夏空' || nBase === '千咲' || nBase === '穗穗') {
                    this.cur = Math.min(this.max, this.cur + 2);
                    elapsedSinceRefresh = 0;
                }
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact(cur) {
                return `${cur}層風蝕持續傷害`;
            }
        });
    }

    if (!memberSet.has('贊妮') && (memberSet.has('菲比') || hasRoverAttr('衍射'))) {
        const feibiRc = rcMap['菲比'] ?? 0;
        const maxGuangzao = 10 + (memberSet.has('千咲') ? 3 : 0);
        let decayAcc = 0;
        let shimmerLock = 0;
        trackers.push({
            id: 'shared_guangzao',
            char: memberSet.has('菲比') ? '菲比' : '光主',
            label: '光噪效應',
            kind: 'debuff',
            unit: '層',
            max: maxGuangzao,
            cur: isOpener ? 0 : 6,
            preUpdate(nBase, text, action, skill, node, dt) {
                if (shimmerLock > 0) {
                    shimmerLock = Math.max(0, shimmerLock - (dt || 0));
                } else if (this.cur > 0 && dt > 0) {
                    decayAcc += dt;
                    const ticks = Math.floor(decayAcc / 3);
                    if (ticks > 0) {
                        this.cur = Math.max(0, this.cur - ticks);
                        decayAcc -= ticks * 3;
                    }
                }
                if (isNodeChar(node, '光主') && /大招|共解|微光/.test(text)) {
                    shimmerLock = 9;
                }
                if (nBase === '菲比' && feibiRc >= 1 && /啟明之誓願|大招|共解/.test(text)) {
                    this.cur = this.max;
                } else if (nBase === '菲比' || isNodeChar(node, '光主') || /光噪/.test(text)) {
                    this.cur = Math.min(this.max, this.cur + 4);
                }
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact(cur) {
                return `${cur}層光噪`;
            }
        });
    }

    if (!(memberSet.has('心') && xinMode === 'dianci') && (memberSet.has('卜靈') || hasRoverAttr('導電'))) {
        const maxEl = Math.min(16, 10 + (memberSet.has('穗穗') ? 3 : 0) + (memberSet.has('千咲') ? 3 : 0));
        let decayAcc = 0;
        trackers.push({
            id: 'shared_dianci',
            char: memberSet.has('卜靈') ? '卜靈' : '雷主',
            label: '電磁效應',
            kind: 'debuff',
            unit: '層',
            max: maxEl,
            cur: isOpener ? 0 : 4,
            preUpdate(nBase, text, action, skill, node, dt) {
                if (this.cur > 0 && dt > 0) {
                    decayAcc += dt;
                    const ticks = Math.floor(decayAcc / 3);
                    if (ticks > 0) {
                        this.cur = Math.max(0, this.cur - ticks);
                        decayAcc -= ticks * 3;
                    }
                }
                if (nBase === '卜靈' || isNodeChar(node, '雷主') || /電磁/.test(text)) {
                    this.cur = Math.min(this.max, this.cur + 2);
                }
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact(cur) {
                return `${cur}層電磁`;
            }
        });
    }

    if ((memberSet.has('達妮婭') && daniyaMode === 'jubeo') || (memberSet.has('愛彌斯') && aemMode === 'jubeo')) {
        const daniyaRc = rcMap['達妮婭'] ?? 0;
        const maxJubao = 10 + (memberSet.has('千咲') ? 3 : 0);
        trackers.push({
            id: 'shared_jubeo',
            char: memberSet.has('愛彌斯') ? '愛彌斯' : '達妮婭',
            label: '聚爆效應',
            kind: 'debuff',
            unit: '層',
            max: maxJubao,
            cur: isOpener ? 0 : 4,
            preUpdate(nBase, text) {
                if (nBase === '達妮婭' || nBase === '愛彌斯' || /聚爆|效應/.test(text)) {
                    this.cur = Math.min(this.max, this.cur + 2);
                }
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact(cur, action) {
                if (cur >= this.max) return '滿層引爆清空';
                if (/引爆.*聚爆|光翼共奏|蝕域/.test(action)) {
                    return (daniyaRc >= 6 && /蝕域/.test(action))
                        ? `S6引爆${cur}層(不移除)`
                        : `引爆${cur}層聚爆`;
                }
                return `${cur}層聚爆`;
            },
            postConsume(nBase, text, action) {
                if (nBase === '達妮婭' && daniyaRc >= 6 && /蝕域/.test(action)) {
                    return;
                }
                if (this.cur >= this.max || /引爆.*聚爆|光翼共奏/.test(action) || (nBase === '達妮婭' && /蝕域/.test(action))) {
                    this.cur = 0;
                }
            }
        });
    }

    // Team-wide Support / Domain / Outro Trackers
    if (memberSet.has('守岸人')) {
        const skRc = rcMap['守岸人'] ?? 0;
        trackers.push({
            id: 'shorekeeper_xingyu',
            char: '守岸人',
            label: '星域階段',
            kind: 'buff',
            unit: '階',
            max: 3,
            cur: isOpener ? 0 : 2,
            isGenericCoverage: true,
            preUpdate(nBase, text, action, skill, node) {
                if (nBase === '守岸人' && (/共解|終末回環/.test(`${action} ${skill}`) || node?.keybindStep?.key === 'ULT')) {
                    this.cur = Math.max(this.cur, 1);
                } else if (/變奏/.test(`${action} ${skill}`) && nBase !== '守岸人' && this.cur >= 1) {
                    this.cur = Math.min(3, this.cur + 1);
                }
            },
            appliesTo(nBase) {
                return nBase !== '守岸人' && this.cur > 0;
            },
            getImpact(cur) {
                const s2 = skRc >= 2 ? '+40%攻/' : '';
                if (cur >= 3) return `${s2}+12.5%暴率/+25%暴傷`;
                if (cur === 2) return `${s2}+12.5%暴率`;
                return skRc >= 2 ? '淺析:+40%攻' : '淺析:持續治療';
            }
        });
        trackers.push({
            id: 'shorekeeper_outro',
            char: '守岸人',
            label: '雙聯合相',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            isGenericCoverage: true,
            preUpdate(nBase, text, action, skill, node) {
                if (nBase === '守岸人' && (/延奏|雙聯合相/.test(`${action} ${skill} ${node?.keybindStep?.variant || ''}`) || node?.keybindStep?.key === 'OUTRO')) {
                    this.cur = 1;
                }
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact() {
                return '全隊+15%全加深';
            }
        });
    }

    if (memberSet.has('莫寧')) {
        const mnRc = rcMap['莫寧'] ?? 0;
        const mnEr = erMap['莫寧'] ?? 100;
        const mnVulnPct = Number(Math.min(40, Math.max(0, mnEr - 100) * 0.25).toFixed(1));
        trackers.push({
            id: 'moning_ganshe',
            char: '莫寧',
            label: '干涉標記',
            kind: 'debuff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            isGenericCoverage: true,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '莫寧' && /共解|共技|干涉|重擊|廣域/.test(`${action} ${skill}`)) {
                    this.cur = 1;
                }
            },
            appliesTo() {
                return this.cur > 0;
            },
            getImpact() {
                const base = mnVulnPct > 0 ? `+${mnVulnPct}%受擊增傷` : '受擊增傷';
                return mnRc >= 2 ? `${base}·S2+暴傷` : base;
            }
        });
        trackers.push({
            id: 'moning_outro',
            char: '莫寧',
            label: '莫寧·延奏',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            isGenericCoverage: true,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '莫寧' && /延奏|共解/.test(`${action} ${skill}`)) this.cur = 1;
            },
            appliesTo(nBase) {
                return nBase !== '莫寧' && this.cur > 0;
            },
            getImpact() {
                return '全隊+25%全加深';
            }
        });
    }

    if (memberSet.has('維里奈')) {
        trackers.push({
            id: 'verina_outro',
            char: '維里奈',
            label: '自然的獻禮/盛放',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            isGenericCoverage: true,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '維里奈' && /共解|重擊|延奏|盛放|草木生長/.test(`${action} ${skill}`)) this.cur = 1;
            },
            appliesTo(nBase) {
                return nBase !== '維里奈' && this.cur > 0;
            },
            getImpact() {
                return '全隊+20%攻/+15%全加深';
            }
        });
    }

    if (memberSet.has('白芷')) {
        trackers.push({
            id: 'baizhi_outro',
            char: '白芷',
            label: '白芷·延奏',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            isGenericCoverage: true,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '白芷' && /共解|延奏|共技/.test(`${action} ${skill}`)) this.cur = 1;
            },
            appliesTo(nBase) {
                return nBase !== '白芷' && this.cur > 0;
            },
            getImpact() {
                return '全隊+15%攻/+15%全加深';
            }
        });
    }

    if (memberSet.has('穗穗')) {
        const ssRc = rcMap['穗穗'] ?? 0;
        trackers.push({
            id: 'suisui_yuying',
            char: '穗穗',
            label: '淥水盈盈',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            isGenericCoverage: true,
            preUpdate(nBase) {
                if (nBase === '穗穗') this.cur = 1;
            },
            appliesTo(nBase) {
                return nBase !== '穗穗' && this.cur > 0;
            },
            getImpact() {
                return ssRc >= 2 ? '全隊+25%加深/+15%攻·S2+50%暴傷' : '全隊+25%加深/+15%攻';
            }
        });
    }

    if (memberSet.has('莉莉')) {
        const llRc = rcMap['莉莉'] ?? 0;
        const maxMengfang = llRc >= 1 ? 2 : 1;
        trackers.push({
            id: 'lili_mengfang',
            char: '莉莉',
            label: '夢芳/薰香綻放',
            kind: 'buff',
            unit: '層',
            max: maxMengfang,
            cur: isOpener ? 1 : maxMengfang,
            isGenericCoverage: true,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '莉莉' && /共解|重擊|延奏|夢芳/.test(`${action} ${skill}`)) {
                    this.cur = maxMengfang;
                }
            },
            appliesTo(nBase) {
                return nBase !== '莉莉' && this.cur > 0;
            },
            getImpact() {
                return llRc >= 2 ? '全隊+25%全加深·加攻/S2雙暴' : '全隊+25%全加深·加攻/聲骸雙暴';
            }
        });
    }

    if (memberSet.has('安娜')) {
        const anRc = rcMap['安娜'] ?? 0;
        const anMode = team?.appliedDualModes?.['安娜'] || 'hengxie';
        trackers.push({
            id: 'anna_yuxue',
            char: '安娜',
            label: '浴血/殘香',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            isGenericCoverage: true,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '安娜' && /延奏|共解|黯月輪舞|殘香|浴血/.test(`${action} ${skill}`)) {
                    this.cur = 1;
                }
            },
            appliesTo(nBase) {
                return nBase !== '安娜' && this.cur > 0;
            },
            getImpact() {
                const base = anMode === 'zhenxie' ? '延奏+15~40%全加深·+40%造傷' : '延奏+15%全/+25%普攻加深·+40%造傷';
                return anRc >= 6 ? `${base}·S6+25%全加深` : (anRc >= 2 ? `${base}·S2強化` : base);
            }
        });
    }

    if (memberSet.has('露希爾')) {
        const luRc = rcMap['露希爾'] ?? 0;
        trackers.push({
            id: 'lucielle_shougan',
            char: '露希爾',
            label: '收杆準備/塑心·同調追緝',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            isGenericCoverage: true,
            preUpdate(nBase, text, action, skill) {
                if (nBase === '露希爾' && /共解|延奏|釣個大的|路見不平/.test(`${action} ${skill}`)) {
                    this.cur = 1;
                }
            },
            appliesTo(nBase) {
                return nBase !== '露希爾' && this.cur > 0;
            },
            getImpact() {
                const base = '全隊+25%全加深·+50%偏諧/最高+40%攻';
                return luRc >= 2 ? `${base}·S2+40%暴傷/+20%偏諧` : (luRc >= 1 ? `${base}·S1全隊雙層` : base);
            }
        });
    }

    if (memberSet.has('卜靈')) {
        const blRc = rcMap['卜靈'] ?? 0;
        trackers.push({
            id: 'buling_outro',
            char: '卜靈',
            label: '雷法·三才合一',
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            isGenericCoverage: true,
            preUpdate(nBase) {
                if (nBase === '卜靈') this.cur = 1;
            },
            appliesTo(nBase) {
                return nBase !== '卜靈' && this.cur > 0;
            },
            getImpact() {
                return blRc >= 6 ? '+15%全加深/共技+50%' : '+15%全加深/共技+25%';
            }
        });
    }

    if (memberSet.has('洛瑟菈')) {
        const lslRc = rcMap['洛瑟菈'] ?? 0;
        if (luoselaMode === 'shuangjian') {
            trackers.push({
                id: 'luosela_outro_shuangjian',
                char: '洛瑟菈',
                label: '洛瑟菈·冷凝減抗',
                kind: 'debuff',
                unit: '層',
                max: 1,
                cur: isOpener ? 0 : 1,
                isGenericCoverage: true,
                preUpdate(nBase) {
                    if (nBase === '洛瑟菈') this.cur = 1;
                },
                appliesTo(nBase, text, action, skill, node) {
                    return this.cur > 0 && getElement(node?.char || '') === '冷凝';
                },
                getImpact() {
                    return lslRc >= 2 ? '-15%冷凝抗/+140%霜漸加深' : '-15%冷凝抗/+60%霜漸加深';
                }
            });
        } else {
            trackers.push({
                id: 'luosela_outro_echo',
                char: '洛瑟菈',
                label: '洛瑟菈·聲骸增傷',
                kind: 'buff',
                unit: '層',
                max: 1,
                cur: isOpener ? 0 : 1,
                isGenericCoverage: true,
                preUpdate(nBase) {
                    if (nBase === '洛瑟菈') this.cur = 1;
                },
                appliesTo(nBase, text, action, skill, node) {
                    const st = node?.skillType || node?.skillMeta?.skillType || skill || '';
                    return nBase !== '洛瑟菈' && this.cur > 0 && (st === '聲骸' || st === '聲骸技能');
                },
                getImpact() {
                    return lslRc >= 2 ? '+65%聲骸傷害' : '+25%聲骸傷害';
                }
            });
        }
    }

    // Specialized Sub-DPS Outro Buff Trackers
    const SUB_OUTRO_DEFS = [
        { char: '散華', id: 'sanhua_outro', label: '散華·延奏', match: (_nb, st) => st === '普攻', impact: '+38%普攻加深' },
        { char: '莫特斐', id: 'motefei_outro', label: '莫特斐·延奏', match: (_nb, st) => st === '重擊', impact: '+38%重擊加深' },
        { char: '折枝', id: 'zhezhi_outro', label: '折枝·延奏', match: (_nb, st, el) => el === '冷凝' || st === '共技', impact: '+25%共技/+20%冷凝加深' },
        { char: '吟霖', id: 'yinlin_outro', label: '吟霖·延奏', match: (_nb, st, el) => el === '導電' || st === '共解', impact: '+25%共解/+20%導電加深' },
        { char: '洛可可', id: 'luokeke_outro', label: '洛可可·延奏', match: (_nb, st, el) => el === '湮滅' || st === '普攻', impact: '+25%普攻/+20%湮滅加深' },
        { char: '燈燈', id: 'dengdeng_outro', label: '燈燈·延奏', match: (_nb, st) => st === '共技', impact: '+38%共技加深' },
        { char: '鑒心', id: 'jianxin_outro', label: '鑒心·延奏', match: (_nb, st) => st === '共解', impact: '+38%共解加深' },
        { char: '桃祈', id: 'taoqi_outro', label: '桃祈·延奏', match: (_nb, st) => st === '共技', impact: '+38%共技加深' },
        { char: '丹瑾', id: 'danjin_outro', label: '丹瑾·延奏', match: (_nb, _st, el) => el === '湮滅', impact: '+23%湮滅加深' },
        { char: '秋水', id: 'qiushui_outro', label: '秋水·延奏', match: (_nb, _st, el) => el === '氣動', impact: '+23%氣動加深' }
    ];
    for (const def of SUB_OUTRO_DEFS) {
        if (!memberSet.has(def.char)) continue;
        trackers.push({
            id: def.id,
            char: def.char,
            label: def.label,
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: isOpener ? 0 : 1,
            isGenericCoverage: true,
            preUpdate(nBase) {
                if (nBase === def.char) this.cur = 1;
            },
            appliesTo(nBase, text, action, skill, node) {
                if (this.cur <= 0 || nBase === def.char) return false;
                const el = node?.element || node?.skillMeta?.element || getElement(node?.char || '');
                const st = node?.skillType || node?.skillMeta?.skillType || skill || '普攻';
                return def.match(nBase, st, el);
            },
            getImpact() {
                return def.impact;
            }
        });
    }

    // Active Matrix Buff Tracker (tag-gated per team & node; omits [矩陣] when no clause applies)
    const activeMatBuff = (() => {
        const cand = appliedMatrixBuff || team?.appliedMatrixBuff || null;
        if (cand && (cand.buffId === 'none' || cand.eligible === false || cand.notApplicable)) return null;
        if (env?.matrixBuffId === 'none') return null;
        if (cand && cand.buffId && cand.name) return cand;
        if (env?.matrixBuffId && env.matrixBuffId !== 'auto') {
            const found = getMatrixBuffMetaById
                ? getMatrixBuffMetaById(env.matrixBuffId, activeWaveVersion)
                : getMatrixBuffsByVersion(activeWaveVersion).find(b => b.id === env.matrixBuffId);
            if (found) return { buffId: found.id, name: found.name };
        }
        return null;
    })();
    if (activeMatBuff) {
        const activeModesByChar = {
            ...(memberSet.has('達妮婭') ? { '達妮婭': daniyaMode } : {}),
            ...(memberSet.has('琳奈') ? { '琳奈': linnaiMode } : {}),
            ...(memberSet.has('愛彌斯') ? { '愛彌斯': aemMode } : {}),
            ...(memberSet.has('洛瑟菈') ? { '洛瑟菈': luoselaMode } : {}),
            ...(memberSet.has('心') ? { '心': xinMode } : {}),
            ...(memberSet.has('安娜') ? { '安娜': team?.appliedDualModes?.['安娜'] || 'hengxie' } : {})
        };
        let hasZhenxieApplier = false;
        let hasHengxieApplier = false;
        let hasJubaoMember = false;
        let hasTeamShieldMember = false;
        const selfShieldSet = new Set();
        let hasEchoDmgMember = false;
        for (const m of rawMembers) {
            const bm = getBase(m);
            const mMode = activeModesByChar[bm] || null;
            const mc = getCharMechanics(m, mMode, rcMap[bm] ?? 0);
            if (!mc) continue;
            if (mc.zhenxieApplier) hasZhenxieApplier = true;
            if (mc.hengxie) hasHengxieApplier = true;
            if (mc.teamShield) hasTeamShieldMember = true;
            if (mc.selfShieldOnly && bm) selfShieldSet.add(bm);
            if (mc.echoDmg) hasEchoDmgMember = true;
        }
        hasJubaoMember = Boolean(teamOffsetCaps.jubeo || grid.some(n => /聚爆/.test(`${n?.action || ''} ${n?.skill || ''}`)));
        const envMatCtx = env?.matrixContext || {};
        const matCtx = {
            teamHasAnomaly: envMatCtx.teamHasAnomaly !== undefined
                ? Boolean(envMatCtx.teamHasAnomaly)
                : Boolean(teamOffsetCaps.anomaly || grid.some(n => n?.skill === '效應' || n?.skillType === '效應')),
            teamHasFrostbite: envMatCtx.teamHasFrostbite !== undefined
                ? Boolean(envMatCtx.teamHasFrostbite)
                : Boolean(teamOffsetCaps.frostbite),
            teamHasJubao: envMatCtx.teamHasJubao !== undefined
                ? Boolean(envMatCtx.teamHasJubao)
                : hasJubaoMember,
            teamHasTuneShift: envMatCtx.teamHasTuneShift !== undefined
                ? Boolean(envMatCtx.teamHasTuneShift)
                : Boolean(teamOffsetCaps.tuneShift || grid.some(n => /偏移/.test(`${n?.action || ''} ${n?.skill || ''} ${n?.skillType || ''}`))),
            teamHasZhenxie: envMatCtx.teamHasZhenxie !== undefined
                ? Boolean(envMatCtx.teamHasZhenxie)
                : Boolean(hasZhenxieApplier || grid.some(n => {
                    const nb = getBase(n?.char || '');
                    return nb !== '莫寧' && nb !== '露希爾' && (n?.skillType === '震諧' || /震諧/.test(`${n?.action || ''} ${n?.skill || ''}`));
                })),
            teamHasHengxie: envMatCtx.teamHasHengxie !== undefined
                ? Boolean(envMatCtx.teamHasHengxie)
                : hasHengxieApplier,
            teamHasHaipo: envMatCtx.teamHasHaipo !== undefined
                ? Boolean(envMatCtx.teamHasHaipo)
                : Boolean(teamOffsetCaps.haipo),
            teamHasTeamShield: envMatCtx.teamHasShield !== undefined
                ? Boolean(envMatCtx.teamHasShield)
                : hasTeamShieldMember,
            selfShieldSet: envMatCtx.teamHasShield !== undefined ? new Set() : selfShieldSet,
            teamHasConcerto: envMatCtx.teamHasConcerto !== undefined
                ? Boolean(envMatCtx.teamHasConcerto)
                : Boolean(teamOffsetCaps.concerto),
            teamHasEchoDmg: envMatCtx.teamHasEchoDmg !== undefined
                ? Boolean(envMatCtx.teamHasEchoDmg)
                : hasEchoDmgMember
        };
        const resolveActiveMatrixClauses = (buffId, nBase, node) => {
            if (!buffId || buffId === 'none' || activeMatBuff.eligible === false || activeMatBuff.notApplicable) return [];
            const effBase = (nBase && nBase !== '未知') ? nBase : getBase(team?.c1 || rawMembers[0] || '');
            const st = node?.skillType || node?.skillMeta?.skillType || node?.skill || '普攻';
            const el = node?.element || node?.skillMeta?.element || getElement(node?.char || team?.c1 || '');
            const isEchoSkill = st === '聲骸' || st === '聲骸技能';
            const isFrostNode = Boolean(node?.skillMeta?.isFrostbite || (matCtx.teamHasFrostbite && st === '效應' && el === '冷凝'));
            const nodeHasShield = matCtx.teamHasTeamShield || matCtx.selfShieldSet.has(effBase);
            switch (buffId) {
                case 'buff_38':
                    return ['算力支援+45%'];
                case 'buff_43': {
                    const clauses = ['通用+20%'];
                    if (st === '共技') clauses.push('共技+20%');
                    return clauses;
                }
                case 'buff_46': {
                    const clauses = [];
                    const isJubaoNode = Boolean(node?.skillMeta?.isJubao || (matCtx.teamHasJubao && st === '效應' && (node?.skillMeta?.anomalyKind === 'jubao' || el === '熱熔')));
                    if (matCtx.teamHasAnomaly) clauses.push('異常+25%');
                    if (matCtx.teamHasJubao && isJubaoNode) clauses.push('聚爆異常+80%');
                    return clauses;
                }
                case 'buff_45': {
                    const clauses = [];
                    if (nodeHasShield) clauses.push('護盾+25%');
                    if (matCtx.teamHasEchoDmg && isEchoSkill) clauses.push('聲骸+65%');
                    if (matCtx.teamHasConcerto) clauses.push('同奏+25%');
                    return clauses;
                }
                case 'buff_44': {
                    const clauses = [];
                    if (matCtx.teamHasTuneShift) clauses.push('諧破全隊+25%');
                    if (matCtx.teamHasHengxie) clauses.push('恆諧全隊+20%/自身+30%');
                    if (matCtx.teamHasZhenxie) clauses.push('震諧+30%');
                    return clauses;
                }
                case 'buff_39': {
                    const clauses = [];
                    if (matCtx.teamHasAnomaly) clauses.push('異常+25%');
                    if (matCtx.teamHasFrostbite && isFrostNode) clauses.push('霜漸異常+80%');
                    return clauses;
                }
                case 'buff_40': {
                    const clauses = [];
                    if (nodeHasShield) clauses.push('護盾+25%');
                    if (matCtx.teamHasEchoDmg && isEchoSkill) clauses.push('聲骸+65%');
                    if (matCtx.teamHasConcerto) clauses.push('同奏+55%');
                    return clauses;
                }
                case 'buff_41': {
                    const clauses = [];
                    if (matCtx.teamHasTuneShift) clauses.push('諧破全隊+25%');
                    if (matCtx.teamHasZhenxie) clauses.push('震諧+30%');
                    return clauses;
                }
                case 'buff_42': {
                    const clauses = ['通用+20%'];
                    if (st === '共解') clauses.push('共解+20%');
                    return clauses;
                }
                case 'buff_37': {
                    const clauses = ['通用+20%'];
                    if (st === '普攻') clauses.push('普攻+20%');
                    return clauses;
                }
                case 'buff_34': {
                    if (!matCtx.teamHasAnomaly) return [];
                    const clauses = ['異常+25%'];
                    if (el === '導電') clauses.push('導電異常+30%');
                    return clauses;
                }
                case 'buff_35': {
                    if (matCtx.teamHasEchoDmg && isEchoSkill) return ['聲骸+40%'];
                    const clauses = [];
                    if (nodeHasShield) clauses.push('護盾+55%');
                    if (matCtx.teamHasConcerto) clauses.push('同奏+55%');
                    return clauses;
                }
                case 'buff_36': {
                    const clauses = [];
                    if (matCtx.teamHasTuneShift) clauses.push('諧破全隊+25%');
                    if (matCtx.teamHasHaipo) clauses.push('駭破+30%');
                    return clauses;
                }
                default:
                    return Number(activeMatBuff.finalMult || 1) > 1.0001
                        ? [`x${Number(activeMatBuff.finalMult).toFixed(2)}`]
                        : [];
            }
        };
        const mbMeta = CLIENT_MATRIX_40_BUFFS?.[activeMatBuff.buffId] || CLIENT_MATRIX_38_BUFFS?.[activeMatBuff.buffId];
        const mbLabel = mbMeta?.name || activeMatBuff.name;
        trackers.push({
            id: 'matrix_active_buff',
            char: '矩陣增益',
            label: `[矩陣] ${mbLabel}`,
            kind: 'buff',
            unit: '層',
            max: 1,
            cur: 1,
            isGenericCoverage: true,
            preUpdate() {},
            appliesTo(nBase, text, action, skill, node) {
                return resolveActiveMatrixClauses(activeMatBuff.buffId, nBase, node).length > 0;
            },
            getImpact(cur, action, skill, node) {
                return resolveActiveMatrixClauses(activeMatBuff.buffId, getBase(node?.char || ''), node).join('/');
            }
        });
    }

    // Matrix Boss Mechanics & DEBUFF Trackers (W1 ~ W4)
    if (env?.enableBossMechanics !== false && effectiveBossIndices.length > 0) {
        if (activeWaveVersion === '4.0' && effectiveBossIndices.includes(1)) {
            const hasTeamHeal = rawMembers.some(m => /^(?:守岸人|維里奈|白芷|穗穗|莫寧|莉莉|卜靈|布蘭特|坎特蕾拉|尤諾|千咲|釉瑚|鑒心|風主|漂泊者·氣動|露希爾|安娜)$/.test(getBase(m)) || m === '風主');
            trackers.push({
                id: 'boss_w1_wuchang',
                char: 'W1無常凶鷺',
                label: 'W1孤影無存',
                kind: 'debuff',
                unit: '層',
                max: 2,
                cur: (teamOffsetCaps.hengxie ? 1 : 0) + (hasTeamHeal ? 1 : 0),
                isGenericCoverage: true,
                preUpdate(nBase, text) {
                    if (/恆諧|恒諧/.test(text)) this.cur = Math.min(this.max, Math.max(this.cur, 1 + (hasTeamHeal ? 1 : 0)));
                },
                appliesTo() { return true; },
                getImpact() {
                    const parts = [];
                    if (teamOffsetCaps.hengxie) parts.push('恆諧+30%');
                    if (hasTeamHeal) parts.push('治療+10%');
                    return parts.length > 0 ? parts.join('·') : '未觸發恆諧/治療易傷';
                }
            });
        }

        if (activeWaveVersion === '4.0' && effectiveBossIndices.includes(2)) {
            trackers.push({
                id: 'boss_w2_haiweixia',
                char: 'W2海維夏',
                label: 'W2海維夏易傷',
                kind: 'debuff',
                unit: '層',
                max: 2,
                cur: teamOffsetCaps.zhenxie ? 2 : 0,
                isGenericCoverage: true,
                preUpdate(nBase, text) {
                    if (/震諧/.test(text)) this.cur = 2;
                },
                appliesTo() { return true; },
                getImpact(cur) {
                    return cur > 0 ? '震諧+100%·偏移破壞+15%' : '未觸發震諧/偏移易傷';
                }
            });
        }

        if (effectiveBossIndices.includes(3)) {
            const bossWaveLabel = 'W3';
            const forcedPojia = env?.bossTuneStacks !== undefined
                ? Math.max(0, Math.min(4, Number(env.bossTuneStacks) || 0))
                : (env?.tuneBreaks !== undefined ? Math.max(0, Math.min(4, Number(env.tuneBreaks) || 0)) : null);
            trackers.push({
                id: 'boss_pojia',
                char: `${bossWaveLabel}飛廉之猩`,
                label: `${bossWaveLabel}破枷之怒`,
                kind: 'debuff',
                unit: '層',
                max: 4,
                cur: forcedPojia !== null ? forcedPojia : 0,
                isGenericCoverage: true,
                preUpdate(nBase, text) {
                    if (forcedPojia !== null) {
                        this.cur = forcedPojia;
                        return;
                    }
                    if (/處決|諧度破壞|震諧/.test(text)) {
                        this.cur = Math.min(this.max, this.cur + 1);
                    }
                },
                appliesTo() {
                    return true;
                },
                getImpact(cur) {
                    if (cur >= 4) return '-50%減傷(已破滿層·1.30x)';
                    if (cur > 0) return `-${cur * 12.5}%減傷(含壁壘${Math.round((0.8 + 0.125 * cur) * 100)}%)`;
                    return '壁壘-20%減傷(未疊破枷)';
                }
            });
        }

        if (effectiveBossIndices.includes(4)) {
            trackers.push({
                id: 'boss_w4_tianyansuxin',
                char: 'W4天演溯心',
                label: '悖謬',
                kind: 'debuff',
                unit: '層',
                max: 2,
                cur: (!isOpener && teamOffsetCaps.concerto) ? 2 : 0,
                isGenericCoverage: true,
                preUpdate(nBase, text) {
                    if (teamOffsetCaps.concerto || /同奏/.test(text)) {
                        this.cur = 2;
                    }
                },
                appliesTo() { return true; },
                getImpact(cur) {
                    if (cur >= 2) return '2層+30%易傷·全抗歸0';
                    if (cur === 1) return '1層+15%易傷';
                    return '未觸發同奏【悖謬】';
                }
            });
        }
    }

    let totalDmg = 0;
    const nodeDmgs = grid.map(n => {
        const d = Math.max(0, parseFloat(n?.dmg) || 0);
        totalDmg += d;
        return d;
    });

    const majorNodes = [];
    const nodeStacksByIndex = {};
    const allCandidates = [];

    const DECAYABLE_ANOMALY_IDS = /^shared_(guangzao|fengshi|shuangjian|jubeo|xuyan|dianci)$|^feixue_shuangdong$|^xin_dianci$|^katixiya_fengshi$|^yyxl_xuyan$/;
    const openerConcerto = new Map();
    let openerHasTongzou = Boolean(teamOffsetCaps.concerto);
    let openerPendingIntro = false;
    let prevTime = null;
    for (let i = 0; i < grid.length; i++) {
        const node = grid[i];
        if (!node) continue;
        const rawNodeTime = parseFloat(node.time);
        const nodeTime = Number.isFinite(rawNodeTime) ? rawNodeTime : (prevTime ?? 0);
        const dt = prevTime === null ? 0 : Math.max(0, nodeTime - prevTime);

        if (node.isTransitionBlank) {
            const blankDt = prevTime === null
                ? Math.max(0, Number(node.blankDuration) || 0)
                : Math.max(Number(node.blankDuration) || 0, dt);
            for (const tr of trackers) {
                if (tr.kind === 'debuff') {
                    if (carryoverFlags?.keepAnomaly && DECAYABLE_ANOMALY_IDS.test(tr.id)) {
                        if (typeof tr.preUpdate === 'function' && blankDt > 0) {
                            tr.preUpdate('__BLANK__', '', '', '', {}, blankDt);
                        }
                    } else {
                        tr.cur = 0;
                    }
                }
                // buff / resource trackers remain intact across the blank transition gap without adding stacks
            }
            nodeStacksByIndex[i] = {
                isTransitionBlank: true,
                blankDuration: blankDt,
                isMajor: false,
                dmgSharePct: 0,
                stacks: [],
                buffStacks: [],
                bossDebuffStacks: [],
                buffText: '轉場空白',
                bossDebuffText: carryoverFlags?.keepAnomaly ? '跨波異常延續' : '新目標重置',
                textLine: `--- 轉場空白 (+${blankDt.toFixed(1)}s) ---`
            };
            prevTime = nodeTime;
            continue;
        }

        const nBase = getBase(node.char || '');
        const action = String(node.action || '');
        const skill = String(node.skill || node.skillType || '');
        const text = `${action} ${skill}`;

        let effectiveAction = action;
        let effectiveSkill = skill;
        let effectiveText = text;
        if (isOpener) {
            const nMc = getCharMechanics(node.char || '', team?.appliedDualModes?.[nBase] || null, rcMap[nBase] ?? 0);
            if (nMc?.concerto || /同奏/.test(text)) openerHasTongzou = true;
            const kbKey = node?.keybindStep?.key || '';
            const kbVar = String(node?.keybindStep?.variant || '');
            const isIntroNode = kbKey === 'INTRO' || /變奏|intro/i.test(text);
            const isExplicitOutro = kbKey === 'OUTRO' || /延奏|outro|雙聯合相|出其不趨|在這一瞬間/i.test(`${text} ${kbVar}`);
            if (isIntroNode) {
                if (!openerHasTongzou && !openerPendingIntro) {
                    effectiveText = text.replace(/變奏/g, '');
                    effectiveAction = action.replace(/變奏/g, '');
                    effectiveSkill = skill === '變奏' ? '普攻' : skill;
                } else {
                    openerPendingIntro = false;
                    openerConcerto.set(nBase, Math.min(100, (openerConcerto.get(nBase) || 0) + 10));
                }
            } else if (isExplicitOutro) {
                if (!openerHasTongzou && (openerConcerto.get(nBase) || 0) <= 0) {
                    effectiveText = text.replace(/延奏/g, '');
                    effectiveAction = action.replace(/延奏/g, '');
                    effectiveSkill = skill === '延奏' ? '普攻' : skill;
                } else {
                    openerConcerto.set(nBase, 0);
                    openerPendingIntro = true;
                }
            } else if (nBase) {
                const nextCon = Math.min(100, (openerConcerto.get(nBase) || 0) + estimateNodeConcertoGain(node, nBase, rcMap));
                openerConcerto.set(nBase, nextCon);
                if (nextCon >= 100) openerPendingIntro = true;
            }
        }

        for (const tr of trackers) {
            if (typeof tr.preUpdate === 'function') {
                tr.preUpdate(nBase, effectiveText, effectiveAction, effectiveSkill, node, dt);
            }
        }

        const applicableStacks = [];
        for (const tr of trackers) {
            if (tr.appliesTo(nBase, effectiveText, effectiveAction, effectiveSkill, node)) {
                const impact = typeof tr.getImpact === 'function' ? tr.getImpact(tr.cur, effectiveAction, effectiveSkill, node) : '';
                const effKind = typeof tr.getKind === 'function' ? tr.getKind(tr.cur, effectiveAction, effectiveSkill, node) : tr.kind;
                applicableStacks.push({
                    id: tr.id,
                    label: tr.label,
                    kind: effKind,
                    current: tr.cur,
                    max: tr.max,
                    unit: tr.unit,
                    impact
                });
            }
        }

        for (const tr of trackers) {
            if (typeof tr.postConsume === 'function') {
                tr.postConsume(nBase, effectiveText, effectiveAction, effectiveSkill, node, dt);
            }
        }
        prevTime = nodeTime;

        const dmg = nodeDmgs[i] || 0;
        const dmgShare = totalDmg > 0 ? dmg / totalDmg : 0;
        const dmgSharePct = Number((dmgShare * 100).toFixed(1));
        const dmgWan = Number((dmg / 10000).toFixed(1));

        const buffStacks = applicableStacks.filter(s => s.kind === 'buff' || s.kind === 'resource');
        const bossDebuffStacks = applicableStacks.filter(s => s.kind === 'debuff');
        const buffText = buffStacks.length > 0 ? buffStacks.map(formatStackBadgeText).join('｜') : '無 (0層)';
        const bossDebuffText = bossDebuffStacks.length > 0 ? bossDebuffStacks.map(formatStackBadgeText).join('｜') : '無 (0層)';
        const textLine = `#${i + 1} ${parseFloat(node.time) || 0}s ${node.char || nBase}「${action}」(佔比 ${dmgSharePct}% · ${dmgWan}w)｜當前BUFF：${buffText}｜BOSS DEBUFF：${bossDebuffText}`;

        nodeStacksByIndex[i] = {
            isMajor: false,
            dmgSharePct,
            stacks: applicableStacks,
            buffStacks,
            bossDebuffStacks,
            buffText,
            bossDebuffText,
            textLine
        };
        if (dmg > 0) {
            allCandidates.push({
                i,
                dmg,
                dmgWan,
                share: dmgShare,
                dmgSharePct,
                node,
                nBase,
                action,
                skill,
                stacks: applicableStacks,
                buffStacks,
                bossDebuffStacks,
                buffText,
                bossDebuffText,
                textLine
            });
        }
    }

    const majorIdxSet = new Set();
    const minTopShare = Math.min(0.05, Math.max(0.012, 1.2 / Math.max(grid.length, 1)));
    for (const c of allCandidates) {
        if (c.share >= 0.08) majorIdxSet.add(c.i);
    }
    const rankedTop4 = [...allCandidates]
        .filter(c => c.share >= minTopShare)
        .sort((a, b) => (b.dmg - a.dmg) || (b.stacks.length - a.stacks.length))
        .slice(0, 4);
    for (const c of rankedTop4) {
        majorIdxSet.add(c.i);
    }

    const coveredTrackerIds = new Set();
    for (const c of allCandidates) {
        if (!majorIdxSet.has(c.i)) continue;
        for (const s of c.stacks) coveredTrackerIds.add(s.id);
    }
    const minCoverageShare = Math.min(minTopShare, 0.02);
    const bestByTracker = new Map();
    for (const c of allCandidates) {
        if (c.share < minCoverageShare) continue;
        for (const s of c.stacks) {
            if (MATRIX_GENERIC_COVERAGE_IDS.has(s.id)) continue;
            const prev = bestByTracker.get(s.id);
            if (!prev || (c.dmg > prev.dmg) || (c.dmg === prev.dmg && c.stacks.length > prev.stacks.length)) {
                bestByTracker.set(s.id, c);
            }
        }
    }
    for (const [trId, bestCand] of bestByTracker.entries()) {
        if (coveredTrackerIds.has(trId)) continue;
        majorIdxSet.add(bestCand.i);
        for (const s of bestCand.stacks) coveredTrackerIds.add(s.id);
    }

    if (majorIdxSet.size === 0 && allCandidates.length > 0) {
        const bestSingle = [...allCandidates].sort((a, b) => b.dmg - a.dmg)[0];
        if (bestSingle) majorIdxSet.add(bestSingle.i);
    }

    for (const c of allCandidates) {
        if (!majorIdxSet.has(c.i)) continue;
        nodeStacksByIndex[c.i].isMajor = true;
        majorNodes.push({
            index: c.i + 1,
            time: parseFloat(c.node.time) || 0,
            char: c.node.char || c.nBase,
            action: c.action,
            skill: c.skill,
            dmgWan: c.dmgWan,
            dmgSharePct: c.dmgSharePct,
            stacks: c.stacks,
            buffStacks: c.buffStacks,
            bossDebuffStacks: c.bossDebuffStacks,
            buffText: c.buffText,
            bossDebuffText: c.bossDebuffText,
            textLine: c.textLine
        });
    }

    const textSummary = formatRotationStackReportText(majorNodes);

    return {
        hasStackMechanics: majorNodes.length > 0,
        hasHighShareOutput: majorNodes.length > 0,
        mechanics: trackers.map(tr => ({
            id: tr.id,
            char: tr.char,
            label: tr.label,
            kind: tr.kind,
            max: tr.max,
            unit: tr.unit
        })),
        majorNodes,
        nodeStacksByIndex,
        textSummary
    };
}
