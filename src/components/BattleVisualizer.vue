<!-- src/components/BattleVisualizer.vue -->
<script setup>
import { ref, computed, inject, onUnmounted, watch } from 'vue';
import { MATRIX_MEDAL_THRESHOLDS } from '../data/matrixBuffs.js';

const props = defineProps({
  teams: Array,
  envConfig: Object,
  finalScoreMax: Number,
  finalScoreMin: Number,
  globalTraceMax: Array,
  globalTraceMin: Array
});

const emit = defineEmits(['focus-team-change']);

const t = inject('t') || ((str) => str);
const tDynamic = inject('tDynamic') || t;
const hoverData = ref({ 
  show: false, 
  x: 0, 
  cssX: 0, 
  time: '0.0', 
  scoreMax: 0, 
  scoreMin: 0, 
  diff: 0, 
  bossMax: '', 
  bossMin: '', 
  teamMax: '', 
  teamMin: '', 
  cycleMax: 1, 
  cycleMin: 1,
  phaseMax: '循環軸',
  phaseMin: '循環軸'
});
const zoomState = ref({ active: false, start: 0, end: 0, team: '', teamIndex: null });

const maxTime = computed(() => {
    let t1 = props.globalTraceMax?.length ? props.globalTraceMax[props.globalTraceMax.length-1].globalTime : 120;
    let t2 = props.globalTraceMin?.length ? props.globalTraceMin[props.globalTraceMin.length-1].globalTime : 120;
    return Math.max(t1, t2, 1);
});
const maxScore = computed(() => Math.max(props.finalScoreMax || 1, props.finalScoreMin || 1, 1));

const activeStart = computed(() => zoomState.value.active ? zoomState.value.start : 0);
const activeEnd = computed(() => zoomState.value.active ? zoomState.value.end : maxTime.value);
const activeDuration = computed(() => Math.max(activeEnd.value - activeStart.value, 0.1));

const findFirstScoreAtOrAfter = (tr, targetTime) => {
    if (!tr || tr.length === 0) return 0;
    let low = 0, high = tr.length - 1, ans = -1;
    while (low <= high) {
        const mid = (low + high) >> 1;
        if (tr[mid].globalTime >= targetTime) {
            ans = mid;
            high = mid - 1;
        } else {
            low = mid + 1;
        }
    }
    return ans !== -1 ? (tr[ans]?.currentScore || 0) : 0;
};

const offsetMax = computed(() => zoomState.value.active ? findFirstScoreAtOrAfter(props.globalTraceMax, activeStart.value) : 0);
const offsetMin = computed(() => zoomState.value.active ? findFirstScoreAtOrAfter(props.globalTraceMin, activeStart.value) : 0);

const visibleTraceMax = computed(() => {
    if (!props.globalTraceMax || props.globalTraceMax.length === 0) return [];
    return props.globalTraceMax.filter(pt => pt.globalTime >= activeStart.value && pt.globalTime <= activeEnd.value);
});

const visibleTraceMin = computed(() => {
    if (!props.globalTraceMin || props.globalTraceMin.length === 0) return [];
    return props.globalTraceMin.filter(pt => pt.globalTime >= activeStart.value && pt.globalTime <= activeEnd.value);
});

const activeScoreBounds = computed(() => {
    if (!zoomState.value.active) return { min: 0, max: maxScore.value };
    
    let maxRelative = 0;
    const offMax = offsetMax.value;
    const offMin = offsetMin.value;
    
    visibleTraceMax.value.forEach(pt => {
        maxRelative = Math.max(maxRelative, pt.currentScore - offMax);
    });
    visibleTraceMin.value.forEach(pt => {
        maxRelative = Math.max(maxRelative, pt.currentScore - offMin);
    });

    let padding = maxRelative * 0.1 || 1000;
    return { min: 0, max: maxRelative + padding };
});

const getX = (time) => {
    let pct = (time - activeStart.value) / activeDuration.value;
    return Math.max(0, Math.min(1, pct)) * 100;
};

const getY = (score, offset = 0) => {
    let bounds = activeScoreBounds.value;
    let relativeScore = score - offset;
    let range = bounds.max - bounds.min || 1;
    let pct = (relativeScore - bounds.min) / range;
    pct = Math.max(0, Math.min(1, pct));
    return 100 - (pct * 100);
};

const buildAreaPath = (visibleTrace, offset) => {
    if (visibleTrace.length === 0) return '';
    const startX = getX(visibleTrace[0].globalTime);
    const parts = [`M ${startX},100`];
    for (let i = 0; i < visibleTrace.length; i++) {
        const pt = visibleTrace[i];
        parts.push(`L ${getX(pt.globalTime)},${getY(pt.currentScore, offset)}`);
    }
    const endX = getX(visibleTrace[visibleTrace.length - 1].globalTime);
    parts.push(`L ${endX},100 Z`);
    return parts.join(' ');
};

const buildLinePath = (visibleTrace, offset) => {
    if (visibleTrace.length === 0) return '';
    const parts = new Array(visibleTrace.length);
    for (let i = 0; i < visibleTrace.length; i++) {
        const pt = visibleTrace[i];
        const px = getX(pt.globalTime), py = getY(pt.currentScore, offset);
        parts[i] = i === 0 ? `M ${px},${py}` : `L ${px},${py}`;
    }
    return parts.join(' ');
};

const areaMax = computed(() => buildAreaPath(visibleTraceMax.value, offsetMax.value));
const areaMin = computed(() => buildAreaPath(visibleTraceMin.value, offsetMin.value));
const lineMax = computed(() => buildLinePath(visibleTraceMax.value, offsetMax.value));
const lineMin = computed(() => buildLinePath(visibleTraceMin.value, offsetMin.value));

const xAxisTicks = computed(() => {
    let dur = activeDuration.value; 
    let step = 10;
    if (dur > 600) step = 120;       
    else if (dur > 300) step = 60;   
    else if (dur > 120) step = 30;   
    else if (dur > 60) step = 10;    
    else if (dur > 30) step = 5;     
    else step = 2;                   

    let ticks = []; 
    let start = Math.ceil(activeStart.value / step) * step;
    for (let tVal = start; tVal <= activeEnd.value; tVal += step) { 
        const displayTime = zoomState.value.active ? Math.round((tVal - activeStart.value) * 10) / 10 : tVal;
        ticks.push({ time: tVal, label: displayTime, x: getX(tVal) }); 
    }
    return ticks;
});

const yAxisTicks = computed(() => {
    let b = activeScoreBounds.value; let r = b.max - b.min;
    let prefix = zoomState.value.active ? '+' : '';
    return [
        { label: prefix + Math.round(b.max).toLocaleString(), y: 0 },
        { label: prefix + Math.round(b.min + r * 0.75).toLocaleString(), y: 25 },
        { label: prefix + Math.round(b.min + r * 0.5).toLocaleString(), y: 50 },
        { label: prefix + Math.round(b.min + r * 0.25).toLocaleString(), y: 75 },
        { label: prefix + Math.round(b.min).toLocaleString(), y: 100 }
    ];
});

const scoreThresholds = computed(() => {
    const ver = props.envConfig?.matrixVersion || '4.0';
    return MATRIX_MEDAL_THRESHOLDS[ver] || MATRIX_MEDAL_THRESHOLDS['4.0'];
});

const visibleScoreThresholds = computed(() => {
    const bounds = activeScoreBounds.value;
    const lines = [];
    scoreThresholds.value.forEach((score) => {
        const relativeScore = score - offsetMin.value;
        if (relativeScore >= bounds.min && relativeScore <= bounds.max) {
            lines.push({
                score,
                relativeScore: Math.round(relativeScore),
                yPct: getY(score, offsetMin.value),
                showLabel: true
            });
        }
    });
    let lastLabelY = null;
    for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].yPct > 91 || (lastLabelY !== null && Math.abs(lines[i].yPct - lastLabelY) < 8.0)) {
            lines[i].showLabel = false;
        } else {
            lastLabelY = lines[i].yPct;
        }
    }
    return lines;
});

const getXAxisLabelClass = (x) => {
    if (x <= 1) return 'left-1';
    if (x >= 99) return 'right-1';
    return '-translate-x-1/2';
};

const getXAxisLabelStyle = (x) => {
    if (x <= 1 || x >= 99) return {};
    return { left: `${x}%` };
};

const isXAxisLabelVisible = (x) => !(x > 93 && x < 99);

const getTeamColor = (name) => {
    if (!name || name === '等待' || name === 'Wait') return '#4b5563';
    const colors = ['#6366f1', '#8b5cf6', '#d946ef', '#f43f5e', '#f97316', '#eab308', '#22c55e', '#06b6d4'];
    let hash = 0; for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
    return colors[Math.abs(hash) % colors.length];
};

const teamSegments = computed(() => {
    if (!props.globalTraceMin || props.globalTraceMin.length === 0) return [];
    let segments = [];
    let currentTeam = props.globalTraceMin[0].teamC1;
    let currentStartTime = props.globalTraceMin[0].teamStartTime ?? 0;
    let currentRotId = props.globalTraceMin[0].rotId ?? null;
    let startTime = 0;
    let nonWaitIdx = 0;
    const teamsArr = Array.isArray(props.teams) ? props.teams : [];
    const usedIndices = new Set();
    const resolveTeamIndex = (teamC1, rotId, nonWaitOrdinal) => {
        if (!teamC1 || teamC1 === '等待' || teamC1 === 'Wait') return null;
        if (teamsArr[nonWaitOrdinal] && !usedIndices.has(nonWaitOrdinal) && teamsArr[nonWaitOrdinal].c1 === teamC1 && (!rotId || !teamsArr[nonWaitOrdinal].rotId || teamsArr[nonWaitOrdinal].rotId === rotId)) {
            usedIndices.add(nonWaitOrdinal);
            return nonWaitOrdinal;
        }
        const byRot = rotId ? teamsArr.findIndex((t, idx) => !usedIndices.has(idx) && t && t.c1 === teamC1 && t.rotId === rotId) : -1;
        if (byRot >= 0) {
            usedIndices.add(byRot);
            return byRot;
        }
        const byChar = teamsArr.findIndex((t, idx) => !usedIndices.has(idx) && t && t.c1 === teamC1);
        if (byChar >= 0) {
            usedIndices.add(byChar);
            return byChar;
        }
        return null;
    };
    props.globalTraceMin.forEach((pt) => {
        const ptStart = pt.teamStartTime ?? 0;
        if (pt.teamC1 !== currentTeam || ptStart !== currentStartTime) {
            let endTime = ptStart > startTime ? ptStart : pt.globalTime;
            if (endTime > startTime) {
                const isWait = !currentTeam || currentTeam === '等待' || currentTeam === 'Wait';
                const teamIndex = isWait ? null : resolveTeamIndex(currentTeam, currentRotId, nonWaitIdx++);
                segments.push({ team: currentTeam, rotId: currentRotId, teamIndex, color: getTeamColor(currentTeam), start: startTime, end: endTime, duration: endTime - startTime, widthPct: ((endTime - startTime) / maxTime.value) * 100 });
            }
            currentTeam = pt.teamC1;
            currentStartTime = ptStart;
            currentRotId = pt.rotId ?? null;
            startTime = ptStart;
        } else if (!currentRotId && pt.rotId) {
            currentRotId = pt.rotId;
        }
    });
    const lastPt = props.globalTraceMin[props.globalTraceMin.length - 1];
    if (lastPt && lastPt.globalTime > startTime) {
        const isWait = !currentTeam || currentTeam === '等待' || currentTeam === 'Wait';
        const teamIndex = isWait ? null : resolveTeamIndex(currentTeam, currentRotId, nonWaitIdx++);
        segments.push({ team: currentTeam, rotId: currentRotId, teamIndex, color: getTeamColor(currentTeam), start: startTime, end: lastPt.globalTime, duration: lastPt.globalTime - startTime, widthPct: ((lastPt.globalTime - startTime) / maxTime.value) * 100 });
    }
    return segments;
});

const handleZoom = (seg) => { 
    if (seg.team === '等待' || seg.team === 'Wait') return; 
    zoomState.value = { active: true, start: seg.start, end: seg.end, team: seg.team, teamIndex: seg.teamIndex ?? null }; 
    hoverData.value.show = false;
    emit('focus-team-change', {
        active: true,
        teamIndex: seg.teamIndex ?? null,
        team: seg.team,
        start: seg.start,
        end: seg.end
    });
};
const resetZoom = () => {
    zoomState.value = { active: false, start: 0, end: 0, team: '', teamIndex: null };
    emit('focus-team-change', { active: false, teamIndex: null, team: '', start: 0, end: 0 });
};

const focusTeamByIndex = (teamIndex, fallbackTeamName = '') => {
    const segs = teamSegments.value || [];
    const isPlayableSeg = (seg) => seg && seg.team && seg.team !== '等待' && seg.team !== 'Wait';
    let target = (teamIndex !== null && teamIndex !== undefined)
        ? segs.find(seg => isPlayableSeg(seg) && seg.teamIndex === teamIndex)
        : null;
    if (!target && fallbackTeamName) {
        target = segs.find(seg => isPlayableSeg(seg) && seg.team === fallbackTeamName);
    }
    if (!target) return false;
    handleZoom(target);
    return true;
};

watch(() => props.globalTraceMin, () => {
    if (zoomState.value.active) {
        resetZoom();
    }
});

defineExpose({ resetZoom, focusTeamByIndex });

const findTracePoint = (tr, targetTime) => {
    if (!tr || !tr.length) return { currentScore: 0, currentBoss: '-', teamC1: '-', cycle: 1, phaseName: '循環軸' };
    let low = 0, high = tr.length - 1;
    let res = tr[0];
    while (low <= high) {
        let mid = Math.floor((low + high) / 2);
        if (tr[mid].globalTime <= targetTime) {
            res = tr[mid];
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }
    return res;
};

let mouseMoveRaf = null;
const updateHoverFromClientX = (clientX, currentTarget) => {
    if (clientX == null || !currentTarget || mouseMoveRaf) return;
    mouseMoveRaf = requestAnimationFrame(() => {
        mouseMoveRaf = null;
        if (!currentTarget) return;
        const rect = currentTarget.getBoundingClientRect();
        if (!rect || rect.width <= 0) return;
        let px = (clientX - rect.left) / rect.width; 
        px = Math.max(0, Math.min(1, px));
        let targetTime = activeStart.value + (px * activeDuration.value);
        
        let sMax = findTracePoint(props.globalTraceMax, targetTime);
        let sMin = findTracePoint(props.globalTraceMin, targetTime);
        
        hoverData.value = {
            show: true, 
            x: px * 100, 
            cssX: Math.max(8, Math.min(clientX - rect.left + 15, rect.width - 240)),
            time: targetTime.toFixed(1), 
            teamTime: zoomState.value.active ? Math.max(0, targetTime - activeStart.value).toFixed(1) : null,
            scoreMax: Math.round(sMax.currentScore), 
            scoreMin: Math.round(sMin.currentScore),
            diff: Math.round(sMax.currentScore - sMin.currentScore), 
            bossMax: sMax.currentBoss, 
            bossMin: sMin.currentBoss,
            teamMax: sMax.teamC1, 
            teamMin: sMin.teamC1, 
            cycleMax: sMax.cycle || 1, 
            cycleMin: sMin.cycle || 1,
            phaseMax: sMax.phaseName || '循環軸',
            phaseMin: sMin.phaseName || '循環軸'
        };
    });
};

const handleMouseMove = (e) => {
    updateHoverFromClientX(e.clientX, e.currentTarget);
};

const handleTouchScrub = (e) => {
    const touch = e.touches?.[0] || e.changedTouches?.[0];
    if (touch) updateHoverFromClientX(touch.clientX, e.currentTarget);
};

const stepChartHover = (deltaFrac, currentTarget) => {
    const prevFrac = hoverData.value.show ? (hoverData.value.x / 100) : 0;
    const px = Math.max(0, Math.min(1, prevFrac + deltaFrac));
    const targetTime = activeStart.value + (px * activeDuration.value);
    const sMax = findTracePoint(props.globalTraceMax, targetTime);
    const sMin = findTracePoint(props.globalTraceMin, targetTime);
    const width = currentTarget?.getBoundingClientRect()?.width || 400;
    hoverData.value = {
        show: true,
        x: px * 100,
        cssX: Math.max(8, Math.min(px * width + 15, width - 240)),
        time: targetTime.toFixed(1),
        teamTime: zoomState.value.active ? Math.max(0, targetTime - activeStart.value).toFixed(1) : null,
        scoreMax: Math.round(sMax.currentScore),
        scoreMin: Math.round(sMin.currentScore),
        diff: Math.round(sMax.currentScore - sMin.currentScore),
        bossMax: sMax.currentBoss,
        bossMin: sMin.currentBoss,
        teamMax: sMax.teamC1,
        teamMin: sMin.teamC1,
        cycleMax: sMax.cycle || 1,
        cycleMin: sMin.cycle || 1,
        phaseMax: sMax.phaseName || '循環軸',
        phaseMin: sMin.phaseName || '循環軸'
    };
};

onUnmounted(() => {
    if (mouseMoveRaf !== null) {
        cancelAnimationFrame(mouseMoveRaf);
        mouseMoveRaf = null;
    }
});
</script>

<template>
   <div class="bg-panel md:bg-gray-900 border border-glass md:border-gray-700/85 rounded-2xl md:rounded-xl p-3 sm:p-4 shadow-sm sm:shadow-lg flex flex-col gap-2">
       
       <div class="flex flex-wrap justify-between items-center gap-2 px-1 pb-1.5 border-b border-gray-800">
           <h3 class="text-emerald-400 font-bold text-sm sm:text-base flex items-center gap-2 m-0">
               <span>📈</span> {{ zoomState.active ? `${t('實戰局部檢視：')}${t(zoomState.team)} (${zoomState.start.toFixed(1)}s - ${zoomState.end.toFixed(1)}s)` : t('實戰全波次推演曲線') }}
           </h3>
           <button type="button" @click="resetZoom" 
                   class="flex items-center gap-1.5 px-3 py-1.5 md:py-1 rounded-xl md:rounded-md text-xs font-bold transition-[background-color,color,box-shadow] shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
                   :class="zoomState.active ? 'bg-purple-600 hover:bg-purple-500 text-white shadow-[0_0_10px_rgba(168,85,247,0.4)]' : 'bg-gray-800 text-gray-400 hover:text-gray-200'">
               🌐 {{ t('全域展示視角') }}
           </button>
       </div>

       <div tabindex="0"
            role="region"
            :aria-label="t('實戰全波次推演曲線')"
            class="relative w-full h-60 sm:h-84 bg-[#0a0a0c] rounded-xl md:rounded-lg border border-gray-700 overflow-hidden cursor-crosshair flex flex-col mt-1 touch-pan-y select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            @mousemove="handleMouseMove"
            @pointerdown="handleMouseMove"
            @touchstart.passive="handleTouchScrub"
            @touchmove.passive="handleTouchScrub"
            @keydown.left.prevent="stepChartHover(-0.02, $event.currentTarget)"
            @keydown.right.prevent="stepChartHover(0.02, $event.currentTarget)"
            @keydown.escape="hoverData.show = false"
            @mouseleave="hoverData.show = false">
           
           <!-- 獨立繪圖區（與底部 X 軸標籤帶分離，避免重疊與裁切） -->
           <div class="absolute inset-x-0 top-0 bottom-5">
               <div class="absolute inset-0 opacity-[0.03]" style="background-image: linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px); background-size: 20px 20px;"></div>

               <div class="absolute inset-0 pointer-events-none z-0">
                   <div v-for="tick in xAxisTicks" :key="'gridX'+tick.time"
                        class="absolute top-0 bottom-0 border-l border-gray-700/50"
                        :style="{ left: tick.x + '%' }"></div>
               </div>

               <div class="absolute inset-0 pointer-events-none z-20" style="height: 100%;">
                   <div v-for="tick in yAxisTicks" :key="'gridY'+tick.y"
                        class="absolute w-full border-t border-gray-700/30 flex justify-end"
                        :style="{ top: tick.y + '%' }">
                       <span class="text-[9px] leading-none text-gray-400 font-mono bg-[#0a0a0c]/85 px-1 py-0.5 mr-1 rounded"
                             :class="tick.y === 0 ? 'mt-[2px]' : (tick.y === 100 ? '-translate-y-full -mt-[2px]' : '-translate-y-1/2')">
                           {{ tick.label }}
                       </span>
                   </div>
               </div>

               <div class="absolute inset-0 pointer-events-none z-[15]" style="height: 100%;">
                   <div v-for="(marker, i) in visibleScoreThresholds" :key="'scoreH'+i"
                        class="absolute w-full border-dashed flex justify-start items-start"
                        :class="marker.showLabel ? 'border-t-2 border-rose-500/50' : 'border-t border-rose-500/25'"
                        :style="{ top: marker.yPct + '%' }">
                       <span v-if="marker.showLabel"
                             class="text-[10px] leading-tight text-rose-300 font-bold bg-[#0a0a0c]/90 px-1.5 py-0.5 rounded-br-lg border-b border-r border-rose-500/50 shadow-sm flex gap-1.5 -translate-y-1/2">
                           <span>{{ marker.score.toLocaleString() }} {{ t('獎勵線') }}</span>
                           <span v-if="zoomState.active" class="text-rose-400/80 font-mono text-[9px]">(+{{ marker.relativeScore.toLocaleString() }})</span>
                       </span>
                   </div>
               </div>
               
               <svg preserveAspectRatio="none" viewBox="0 0 100 100" class="absolute inset-0 w-full h-full pb-0 pt-0 z-10">
                   <defs>
                       <linearGradient id="gradMax" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fbbf24" stop-opacity="0.35"/><stop offset="100%" stop-color="#fbbf24" stop-opacity="0.0"/></linearGradient>
                       <linearGradient id="gradMin" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#10b981" stop-opacity="0.45"/><stop offset="100%" stop-color="#10b981" stop-opacity="0.0"/></linearGradient>
                   </defs>
                   <path :d="areaMax" fill="url(#gradMax)" />
                   <path :d="lineMax" fill="none" stroke="#fbbf24" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-dasharray="3,3" />
                   <path :d="areaMin" fill="url(#gradMin)" />
                   <path :d="lineMin" fill="none" stroke="#10b981" stroke-width="2.5" vector-effect="non-scaling-stroke" />
               </svg>

               <div v-if="hoverData.show" class="absolute top-0 bottom-0 border-l border-purple-500/80 border-dashed pointer-events-none z-20" :style="{ left: hoverData.x + '%' }"></div>
           </div>

           <!-- 底部獨立 X 軸標籤帶 -->
           <div class="absolute inset-x-0 bottom-0 h-5 border-t border-gray-800/80 bg-[#0a0a0c]/95 pointer-events-none z-20">
               <template v-for="tick in xAxisTicks" :key="'lblX'+tick.time">
                   <span v-if="isXAxisLabelVisible(tick.x)"
                         class="absolute top-1/2 -translate-y-1/2 text-[9px] text-gray-400 font-mono leading-none whitespace-nowrap"
                         :class="getXAxisLabelClass(tick.x)"
                         :style="getXAxisLabelStyle(tick.x)">
                       {{ tick.label }}s
                   </span>
               </template>
           </div>

           <!-- 桌機浮動資訊面板 -->
           <div v-show="hoverData.show"
                class="hidden md:block absolute top-7 pointer-events-none bg-[#121216]/95 border border-purple-500 rounded-lg p-3 shadow-[0_10px_30px_rgba(0,0,0,0.9)] z-30 min-w-[220px]"
                :style="{ left: hoverData.cssX + 'px' }">
               <div class="text-gray-400 text-xs font-bold border-b border-gray-700 pb-1.5 mb-2 flex justify-between items-center">
                   <span>⏱️ {{ t('當前時間') }}: <span class="text-white font-mono">{{ (zoomState.active && hoverData.teamTime !== null) ? `${hoverData.teamTime}s (${t('全域')} ${hoverData.time}s)` : `${hoverData.time}s` }}</span></span>
                   <span v-if="zoomState.active" class="bg-purple-900/60 text-purple-300 px-1.5 py-0.5 rounded text-[10px] font-bold border border-purple-500/40">
                       {{ t('局部放大') }}
                   </span>
               </div>
               
               <!-- 極限估算 -->
               <div class="flex flex-col mb-2 bg-amber-900/10 p-2 rounded border border-amber-900/30">
                   <div class="flex justify-between items-center mb-1">
                       <span class="text-amber-400 text-[11px] font-bold">📈 {{ t('極限') }} | {{ t(hoverData.teamMax) }}</span>
                       <span class="text-amber-400 font-mono font-bold">{{ hoverData.scoreMax.toLocaleString() }}</span>
                   </div>
                   <div class="text-amber-500 text-[10px] flex justify-between tracking-wide font-medium">
                       <span class="bg-amber-950/60 px-1.5 py-0.5 rounded border border-amber-800/40 text-amber-300 font-bold">
                           {{ tDynamic(hoverData.phaseMax) }} · {{ t('第 {n} 循環').replace('{n}', hoverData.cycleMax) }}
                       </span>
                       <span v-if="zoomState.active" class="text-amber-300 font-mono font-bold self-center">
                           +{{ Math.round(hoverData.scoreMax - offsetMax).toLocaleString() }}
                       </span>
                       <span class="self-center">{{ t('進度') }}: {{ tDynamic(hoverData.bossMax) }}</span>
                   </div>
               </div>
               
               <!-- 保底估算 -->
               <div class="flex flex-col mb-1 bg-emerald-900/10 p-2 rounded border border-emerald-900/30">
                   <div class="flex justify-between items-center mb-1">
                       <span class="text-emerald-400 text-[11px] font-bold">🛡️ {{ t('保底') }} | {{ t(hoverData.teamMin) }}</span>
                       <span class="text-emerald-400 font-mono font-bold">{{ hoverData.scoreMin.toLocaleString() }}</span>
                   </div>
                   <div class="text-emerald-500 text-[10px] flex justify-between tracking-wide font-medium">
                       <span class="bg-emerald-950/60 px-1.5 py-0.5 rounded border border-emerald-800/40 text-emerald-300 font-bold">
                           {{ tDynamic(hoverData.phaseMin) }} · {{ t('第 {n} 循環').replace('{n}', hoverData.cycleMin) }}
                       </span>
                       <span v-if="zoomState.active" class="text-emerald-300 font-mono font-bold self-center">
                           +{{ Math.round(hoverData.scoreMin - offsetMin).toLocaleString() }}
                       </span>
                       <span class="self-center">{{ t('進度') }}: {{ tDynamic(hoverData.bossMin) }}</span>
                   </div>
               </div>
           </div>
       </div>

       <!-- 手機端固定圖表探針條 (手指滑動圖表時不遮擋讀數) -->
       <div class="md:hidden bg-main/70 border border-glass rounded-xl p-2.5 text-[11px] font-mono">
           <div v-if="!hoverData.show" class="text-gray-400 flex items-center justify-between">
               <span>👆 {{ t('在上方曲線點擊或左右滑動，即可查看即時傷害與進度') }}</span>
           </div>
           <div v-else class="flex flex-col gap-1.5">
               <div class="flex items-center justify-between border-b border-gray-800 pb-1">
                   <span class="text-gray-300 font-bold">⏱️ {{ (zoomState.active && hoverData.teamTime !== null) ? `${hoverData.teamTime}s (${t('全域')} ${hoverData.time}s)` : `${hoverData.time}s` }}</span>
                   <span v-if="zoomState.active" class="text-[10px] text-purple-300 bg-purple-900/50 px-1.5 py-0.5 rounded border border-purple-500/40">{{ t('局部放大') }}</span>
               </div>
               <div class="grid grid-cols-2 gap-1.5">
                   <div class="bg-amber-950/25 border border-amber-800/40 rounded-lg px-2 py-1">
                       <div class="flex justify-between text-amber-300 font-bold"><span>📈 {{ t(hoverData.teamMax) }}</span><span>{{ hoverData.scoreMax.toLocaleString() }}</span></div>
                       <div class="text-[10px] text-amber-400/80 truncate">{{ tDynamic(hoverData.phaseMax) }}·C{{ hoverData.cycleMax }} · {{ tDynamic(hoverData.bossMax) }}</div>
                   </div>
                   <div class="bg-emerald-950/25 border border-emerald-800/40 rounded-lg px-2 py-1">
                       <div class="flex justify-between text-emerald-300 font-bold"><span>🛡️ {{ t(hoverData.teamMin) }}</span><span>{{ hoverData.scoreMin.toLocaleString() }}</span></div>
                       <div class="text-[10px] text-emerald-400/80 truncate">{{ tDynamic(hoverData.phaseMin) }}·C{{ hoverData.cycleMin }} · {{ tDynamic(hoverData.bossMin) }}</div>
                   </div>
               </div>
           </div>
       </div>

       <div class="text-[11px] text-gray-400 mt-1 mb-0.5 flex items-center gap-1.5">
           <span class="text-yellow-500">💡</span> {{ t('點擊下方隊伍區塊可放大檢視該隊實戰區間 (動態 Y 軸比例)：') }}
       </div>

       <div class="w-full bg-gray-950 rounded-xl md:rounded-lg border border-gray-700 flex items-stretch overflow-x-auto custom-scrollbar shadow-inner p-1.5 gap-1.5 mt-1">
           <button v-for="(seg, i) in teamSegments" :key="'nav'+i"
                type="button"
                @click="handleZoom(seg)"
                class="h-12 sm:h-[52px] min-w-[88px] shrink-0 overflow-hidden px-1.5 rounded-xl md:rounded-md flex flex-col items-center justify-center relative group transition-[transform,opacity,box-shadow,filter] duration-200 active:scale-95 text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                :class="[
                    (seg.team !== '等待' && seg.team !== 'Wait') ? 'cursor-pointer hover:brightness-125' : '',
                    zoomState.active && (zoomState.teamIndex !== null ? zoomState.teamIndex === seg.teamIndex : zoomState.team === seg.team) ? 'ring-2 ring-purple-500 shadow-[0_0_10px_rgba(168,85,247,0.5)] z-10' : '',
                    zoomState.active && (zoomState.teamIndex !== null ? zoomState.teamIndex !== seg.teamIndex : zoomState.team !== seg.team) ? 'opacity-40 grayscale-[50%]' : 'opacity-100'
                ]"
                :style="{ flex: `${Math.max(seg.widthPct, 1)} 0 88px`, backgroundColor: seg.color + '30' }">
               <div class="absolute top-0 left-0 w-full h-1" :style="{ backgroundColor: seg.color }"></div>
               <span class="w-full text-xs sm:text-[13px] font-bold text-white truncate mt-1 leading-tight">{{ t(seg.team) }}</span>
               <span class="text-[10px] text-gray-400 inline-flex items-center justify-center gap-0.5 font-mono whitespace-nowrap leading-none mt-0.5">⏱️ {{ seg.duration.toFixed(1) }}s</span>
           </button>
       </div>
   </div>
</template>