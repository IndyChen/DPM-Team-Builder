<!-- src/components/BuffTimelineChart.vue -->
<script setup>
import { ref, computed, watch, inject } from 'vue';

const props = defineProps({
  data: {
    type: Object,
    required: true
  }
});

const emit = defineEmits(['copy']);
const t = inject('t') || ((s) => s);
const tDynamic = inject('tDynamic') || t;

const selectedPhaseId = ref('');
const selectedNodeIndex = ref(null);
const hoveredNodeIndex = ref(null);

const phases = computed(() => Array.isArray(props.data?.phases) ? props.data.phases : []);

watch(phases, (list) => {
  if (!list || list.length === 0) {
    selectedPhaseId.value = '';
    return;
  }
  if (!list.some(p => p.id === selectedPhaseId.value)) {
    const preferred = list.find(p => p.id === 'full_battle') || list.find(p => p.id === 'loop') || list[0];
    selectedPhaseId.value = preferred.id;
  }
  selectedNodeIndex.value = null;
  hoveredNodeIndex.value = null;
}, { immediate: true });

const activePhase = computed(() => {
  const list = phases.value;
  return list.find(p => p.id === selectedPhaseId.value) || list[0] || null;
});

const canvasMinWidthPx = computed(() => {
  const dur = Math.max(1, Number(activePhase.value?.duration || 25));
  return Math.max(540, Math.round(dur * 14));
});

const inspectedNode = computed(() => {
  const ph = activePhase.value;
  if (!ph || !Array.isArray(ph.nodes) || ph.nodes.length === 0) return null;
  const targetIdx = hoveredNodeIndex.value !== null
    ? hoveredNodeIndex.value
    : selectedNodeIndex.value;
  if (targetIdx !== null) {
    const hit = ph.nodes.find(n => n.index === targetIdx);
    if (hit) return hit;
  }
  // Default to highest-damage node for quick visual inspection
  let best = ph.nodes[0];
  for (const n of ph.nodes) {
    if ((n.dmgWan || 0) > (best.dmgWan || 0)) best = n;
  }
  return best;
});

const activeInspectedPos = computed(() => {
  const nodes = activePhase.value?.nodes || [];
  if (!nodes.length) return -1;
  const targetIdx = inspectedNode.value?.index;
  const pos = nodes.findIndex(n => n.index === targetIdx);
  return pos >= 0 ? pos : 0;
});

const stepInspectedNode = (delta) => {
  const nodes = activePhase.value?.nodes || [];
  if (!nodes.length) return;
  const cur = activeInspectedPos.value >= 0 ? activeInspectedPos.value : 0;
  const next = (cur + delta + nodes.length) % nodes.length;
  hoveredNodeIndex.value = null;
  selectedNodeIndex.value = nodes[next].index;
};

const timeTicks = computed(() => {
  const dur = Math.max(1, Number(activePhase.value?.duration || 25));
  const step = dur <= 16 ? 2 : (dur <= 35 ? 5 : 10);
  const ticks = [];
  for (let v = 0; v <= dur + 0.01; v += step) {
    const clamped = Math.min(dur, v);
    ticks.push({
      val: Number(clamped.toFixed(1)),
      pct: (clamped / dur) * 100
    });
  }
  if (ticks.length === 0 || Math.abs(ticks[ticks.length - 1].val - dur) > 0.4) {
    ticks.push({ val: Number(dur.toFixed(1)), pct: 100 });
  }
  return ticks;
});

const toPct = (sec) => {
  const dur = Math.max(1, Number(activePhase.value?.duration || 25));
  return Math.max(0, Math.min(100, (Number(sec) / dur) * 100));
};

const CHAR_PALETTE = ['#a78bfa', '#34d399', '#38bdf8', '#fbbf24', '#f472b6'];
const charColorMap = computed(() => {
  const ph = activePhase.value;
  const map = new Map();
  if (!ph) return map;
  let ci = 0;
  for (const n of ph.nodes || []) {
    const key = n.baseChar || n.char || '';
    if (key && !map.has(key)) {
      map.set(key, CHAR_PALETTE[ci % CHAR_PALETTE.length]);
      ci++;
    }
  }
  return map;
});

const getCharDotColor = (n) => charColorMap.value.get(n.baseChar || n.char || '') || '#94a3b8';

const getNodeSizePx = (n) => {
  const share = Number(n?.dmgSharePct || 0);
  return Math.max(8, Math.min(18, Math.round(8 + share * 0.45)));
};

const laneBarClasses = (color, isWrapTail = false) => {
  if (isWrapTail) {
    const tailMap = {
      emerald: 'bg-emerald-500/20 border border-dashed border-emerald-400/70 text-emerald-200',
      cyan: 'bg-cyan-500/20 border border-dashed border-cyan-400/70 text-cyan-200',
      sky: 'bg-sky-500/20 border border-dashed border-sky-400/70 text-sky-200',
      amber: 'bg-amber-500/20 border border-dashed border-amber-400/70 text-amber-200',
      purple: 'bg-purple-500/20 border border-dashed border-purple-400/70 text-purple-200'
    };
    return tailMap[color] || tailMap.purple;
  }
  const map = {
    emerald: 'bg-emerald-500/35 border border-emerald-400/70 text-emerald-100',
    cyan: 'bg-cyan-500/35 border border-cyan-400/70 text-cyan-100',
    sky: 'bg-sky-500/45 border border-sky-300/80 text-sky-100',
    amber: 'bg-amber-500/35 border border-amber-400/70 text-amber-100',
    purple: 'bg-purple-500/30 border border-purple-400/60 text-purple-100'
  };
  return map[color] || map.purple;
};
</script>

<template>
  <div v-if="activePhase" class="flex flex-col gap-2.5 text-xs font-mono">
    <!-- Phase Tabs + Copy Button -->
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex flex-nowrap overflow-x-auto no-scrollbar md:flex-wrap items-center gap-1.5 w-full md:w-auto">
        <button v-for="ph in phases" :key="ph.id"
                type="button"
                @click="selectedPhaseId = ph.id; selectedNodeIndex = null; hoveredNodeIndex = null;"
                class="shrink-0 px-3 md:px-2.5 py-1.5 md:py-1 rounded-full md:rounded border text-[11px] font-bold transition-colors"
                :class="activePhase.id === ph.id
                  ? 'bg-cyan-600/80 border-cyan-400 text-white shadow-sm'
                  : 'bg-gray-900/80 border-gray-700 text-gray-300 hover:bg-gray-800'">
          {{ tDynamic(ph.phaseLabel) }} ({{ ph.duration }}s)
        </button>
      </div>
      <button type="button"
              @click="emit('copy')"
              class="bg-cyan-900/60 hover:bg-cyan-800 text-cyan-100 border border-cyan-500/40 px-3 md:px-2.5 py-1.5 md:py-1 rounded-xl md:rounded text-[11px] font-bold transition-colors shrink-0">
        📋 {{ t('複製文字帳本') }}
      </button>
    </div>

    <!-- Character Legend -->
    <div class="flex flex-wrap items-center gap-3 text-[11px] text-gray-300 px-1">
      <div class="flex items-center gap-2">
        <span class="text-gray-500">{{ t('出招節點:') }}</span>
        <span v-for="[ch, col] in charColorMap.entries()" :key="ch" class="inline-flex items-center gap-1">
          <span class="inline-block w-2.5 h-2.5 rounded-full" :style="{ backgroundColor: col }"></span>
          <span>{{ t(ch) }}</span>
        </span>
      </div>
      <div v-if="activePhase.blankGaps?.length" class="inline-flex items-center gap-1 text-rose-300">
        <span class="inline-block w-2.5 h-2.5 bg-rose-500/35 border border-rose-400/70 rounded-sm"></span>
        <span>{{ t('轉場空白期') }}</span>
      </div>
      <div v-if="!activePhase.isOpener" class="inline-flex items-center gap-1 text-gray-400 sm:ml-auto">
        <span class="inline-block w-3 h-2 border border-dashed border-cyan-400/70 bg-cyan-500/20 rounded-sm"></span>
        <span>{{ t('虛線為上輪跨輪延續段') }}</span>
      </div>
      <div class="sm:hidden text-[10px] text-cyan-400/85 w-full flex items-center justify-between pt-1 border-t border-gray-800/60">
        <span>👉 {{ t('時間軸可左右橫滑，點節點或用下方 ◀ ▶ 逐招檢視') }}</span>
      </div>
    </div>

    <!-- Swimlane Gantt Grid -->
    <div class="overflow-x-auto custom-scrollbar bg-[#07090e] border border-gray-800/90 rounded-lg p-1.5 sm:p-2.5">
      <div class="flex flex-col gap-1" :style="{ minWidth: canvasMinWidthPx + 'px' }">
        <!-- Time Ruler Header -->
        <div class="flex items-center">
          <div class="w-24 sm:w-36 shrink-0 sticky left-0 z-30 bg-[#07090e] text-[10px] text-gray-500 pr-2 text-right truncate">{{ t('時間軸 / 泳道') }}</div>
          <div class="flex-1 relative h-5 border-b border-gray-800">
            <span v-for="tk in timeTicks" :key="'tk-'+tk.val"
                  class="absolute top-0 text-[10px] text-gray-400 -translate-x-1/2"
                  :style="{ left: tk.pct + '%' }">
              {{ tk.val }}s
            </span>
          </div>
        </div>

        <!-- Phase Markers Banner (Full Battle Multi-Cycle View) -->
        <div v-if="activePhase.phaseMarkers?.length" class="flex items-center min-h-[20px]">
          <div class="w-24 sm:w-36 shrink-0 sticky left-0 z-30 bg-[#07090e] pr-2 text-right text-[10px] text-gray-500 truncate">
            {{ t('階段分段') }}
          </div>
          <div class="flex-1 relative h-5 bg-gray-900/30 rounded">
            <div v-for="(pm, pmIdx) in activePhase.phaseMarkers" :key="'pm-'+pmIdx"
                 class="absolute top-0 bottom-0 rounded-sm px-1.5 flex items-center justify-center overflow-hidden text-[10px] font-bold whitespace-nowrap"
                 :class="pm.kind === 'opener'
                   ? 'bg-emerald-950/60 border border-emerald-500/50 text-emerald-200'
                   : (pmIdx % 2 === 1
                       ? 'bg-purple-950/60 border border-purple-500/50 text-purple-200'
                       : 'bg-indigo-950/60 border border-indigo-500/50 text-indigo-200')"
                 :style="{
                   left: toPct(pm.start) + '%',
                   width: Math.max(1.5, toPct(pm.end) - toPct(pm.start)) + '%'
                 }"
                 :title="`${tDynamic(pm.label)} (${pm.start}s → ${pm.end}s)`">
              <span class="truncate">{{ tDynamic(pm.label) }}</span>
            </div>
          </div>
        </div>

        <!-- Lanes Canvas Wrapper -->
        <div class="relative flex flex-col gap-1">
          <!-- Row 0: Action Nodes -->
          <div class="flex items-center min-h-[30px] bg-white/[0.02] rounded">
            <div class="w-24 sm:w-36 shrink-0 sticky left-0 z-30 bg-[#07090e] pr-2 text-right text-[10px] sm:text-[11px] font-bold text-gray-200 truncate">
              ⚔️ {{ t('節點') }} ({{ activePhase.nodes.length }})
            </div>
            <div class="flex-1 relative h-7">
              <!-- Vertical gridlines -->
              <div v-for="tk in timeTicks" :key="'gl-'+tk.val"
                   class="absolute top-0 bottom-0 w-px bg-gray-800/60 pointer-events-none"
                   :style="{ left: tk.pct + '%' }"></div>
              <!-- Phase boundary dashed lines -->
              <template v-for="(pm, pmIdx) in (activePhase.phaseMarkers || [])" :key="'pm-line-act-'+pmIdx">
                <div v-if="pm.start > 0"
                     class="absolute top-0 bottom-0 border-l border-dashed border-purple-500/40 pointer-events-none z-10"
                     :style="{ left: toPct(pm.start) + '%' }"></div>
              </template>
              <!-- Transition Blank Bands -->
              <div v-for="(bg, bgIdx) in activePhase.blankGaps" :key="'bg-act-'+bgIdx"
                   class="absolute top-0 bottom-0 bg-rose-500/25 border-x border-rose-400/70 pointer-events-none flex items-center justify-center overflow-hidden"
                   :style="{ left: toPct(bg.start) + '%', width: Math.max(1.2, toPct(bg.end) - toPct(bg.start)) + '%' }"
                   :title="tDynamic(bg.note)">
                <span class="text-[9px] font-bold text-rose-200 whitespace-nowrap px-0.5">+{{ bg.duration }}s</span>
              </div>
              <!-- Inspected Cursor Line -->
              <div v-if="inspectedNode"
                   class="absolute top-0 bottom-0 w-px bg-white/60 pointer-events-none z-10"
                   :style="{ left: toPct(inspectedNode.time) + '%' }"></div>
              <!-- Clickable/Hoverable Node Dots (expanded touch hitbox) -->
              <button v-for="n in activePhase.nodes" :key="'nd-'+n.index"
                      type="button"
                      @mouseenter="hoveredNodeIndex = n.index"
                      @mouseleave="hoveredNodeIndex = null"
                      @click="selectedNodeIndex = n.index"
                      class="group absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-white rounded-full z-20"
                      :class="inspectedNode?.index === n.index ? 'z-30' : ''"
                      :style="{ left: toPct(n.time) + '%' }"
                      :aria-label="`#${n.index} [${n.time}s] ${t(n.char)}「${tDynamic(n.action)}」 (${n.dmgWan}w)`"
                      :title="`#${n.index} [${n.time}s] ${t(n.char)}「${tDynamic(n.action)}」 (${n.dmgWan}w)`">
                <span class="rounded-full transition-transform group-hover:scale-125 pointer-events-none block"
                      :class="inspectedNode?.index === n.index ? 'ring-2 ring-white scale-125' : 'opacity-90'"
                      :style="{
                        width: getNodeSizePx(n) + 'px',
                        height: getNodeSizePx(n) + 'px',
                        backgroundColor: getCharDotColor(n)
                      }"></span>
              </button>
            </div>
          </div>

          <!-- Swimlanes: 0s Pre-Combat / Outros / Ults / Shield / Matrix -->
          <div v-for="lane in activePhase.lanes" :key="lane.id"
               class="flex items-center min-h-[24px] hover:bg-white/[0.03] rounded">
            <div class="w-24 sm:w-36 shrink-0 sticky left-0 z-30 bg-[#07090e] pr-2 text-right text-[10px] sm:text-[11px] text-gray-300 truncate" :title="tDynamic(lane.label)">
              {{ tDynamic(lane.label) }}
            </div>
            <div class="flex-1 relative h-5 bg-gray-900/40 rounded">
              <div v-for="tk in timeTicks" :key="'gl2-'+lane.id+'-'+tk.val"
                   class="absolute top-0 bottom-0 w-px bg-gray-800/45 pointer-events-none"
                   :style="{ left: tk.pct + '%' }"></div>
              <template v-for="(pm, pmIdx) in (activePhase.phaseMarkers || [])" :key="'pm-line-'+lane.id+'-'+pmIdx">
                <div v-if="pm.start > 0"
                     class="absolute top-0 bottom-0 border-l border-dashed border-purple-500/40 pointer-events-none z-10"
                     :style="{ left: toPct(pm.start) + '%' }"></div>
              </template>
              <!-- Transition Blank Bands -->
              <div v-for="(bg, bgIdx) in activePhase.blankGaps" :key="'bg-'+lane.id+'-'+bgIdx"
                   class="absolute top-0 bottom-0 bg-rose-500/20 border-x border-rose-500/45 pointer-events-none z-10"
                   :style="{ left: toPct(bg.start) + '%', width: Math.max(1.2, toPct(bg.end) - toPct(bg.start)) + '%' }"></div>
              <!-- Inspected Cursor Line -->
              <div v-if="inspectedNode"
                   class="absolute top-0 bottom-0 w-px bg-white/45 pointer-events-none z-20"
                   :style="{ left: toPct(inspectedNode.time) + '%' }"></div>
              <!-- Active Intervals -->
              <div v-for="(seg, sIdx) in lane.segments" :key="'seg-'+sIdx"
                   class="absolute top-0.5 bottom-0.5 rounded-sm px-1 flex items-center overflow-hidden text-[9px] font-bold whitespace-nowrap"
                   :class="laneBarClasses(lane.color, seg.isWrapTail)"
                   :style="{
                     left: toPct(seg.start) + '%',
                     width: Math.max(1.5, toPct(seg.end) - toPct(seg.start)) + '%'
                   }"
                   :title="tDynamic(seg.detail || `${lane.label} ${seg.start}s→${seg.end}s`)">
                <span class="truncate">{{ tDynamic(seg.label) }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Hover / Selected Node Inspector Strip -->
    <div v-if="inspectedNode" class="bg-transparent sm:bg-[#0b0f18] border-0 border-t sm:border border-gray-800/80 rounded-none sm:rounded-lg pt-2 px-0 pb-0.5 sm:px-3 sm:py-2 flex flex-col gap-1.5 text-[11px]">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5 min-w-0">
          <div class="inline-flex items-center gap-1 bg-gray-900 border border-gray-700 rounded-xl md:rounded-md p-0.5 shrink-0">
            <button type="button" @click="stepInspectedNode(-1)" class="px-3 md:px-1.5 py-1.5 md:py-0.5 rounded-lg md:rounded bg-gray-800 hover:bg-gray-700 text-gray-200 font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400" :aria-label="t('上一招')" :title="t('上一招')">◀</button>
            <span class="px-1.5 md:px-1 text-[10px] text-gray-300 font-mono">#{{ inspectedNode.index }}</span>
            <button type="button" @click="stepInspectedNode(1)" class="px-3 md:px-1.5 py-1.5 md:py-0.5 rounded-lg md:rounded bg-gray-800 hover:bg-gray-700 text-gray-200 font-bold focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400" :aria-label="t('下一招')" :title="t('下一招')">▶</button>
          </div>
          <span class="text-cyan-300 font-bold">{{ inspectedNode.time }}s</span>
          <span class="text-amber-300 font-bold">{{ t(inspectedNode.char) }}</span>
          <span class="text-white font-bold">「{{ tDynamic(inspectedNode.action) }}」</span>
          <span class="text-gray-400">({{ t(inspectedNode.skillType) }} · {{ inspectedNode.dmgSharePct }}%)</span>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <span class="text-[10px] text-gray-500 font-mono">{{ activeInspectedPos + 1 }}/{{ activePhase.nodes.length }}</span>
          <span class="px-2 py-0.5 rounded bg-amber-950/60 border border-amber-500/40 text-amber-200 font-bold">
            {{ inspectedNode.dmgWan }}w
          </span>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="text-gray-500">{{ t('生效隊友Buff:') }}</span>
        <template v-if="inspectedNode.activeBuffs?.length">
          <span v-for="(b, bi) in inspectedNode.activeBuffs" :key="'ab-'+bi"
                class="px-1.5 py-0.5 rounded border text-[10px]"
                :class="b.category === 'outro'
                  ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                  : (b.category === 'ult_field'
                      ? 'bg-cyan-950/60 border-cyan-500/40 text-cyan-200'
                      : 'bg-amber-950/60 border-amber-500/40 text-amber-200')">
            {{ t(b.caster) }}{{ tDynamic(b.categoryLabel) }} · {{ t('過') }}{{ b.elapsedSec }}s / {{ t('剩') }}{{ b.remainingSec }}s
          </span>
        </template>
        <span v-else class="text-gray-500">{{ t('無') }}</span>

        <span class="px-1.5 py-0.5 rounded border text-[10px]"
              :class="inspectedNode.shieldActive
                ? 'bg-sky-950/60 border-sky-400/50 text-sky-200'
                : 'bg-gray-900 border-gray-700 text-gray-500'">
          🛡️ {{ t('護盾:') }} {{ inspectedNode.shieldActive ? `${t('生效')}(${t('剩')}${inspectedNode.shieldRemainingSec}s)` : t('無') }}
        </span>
        <span v-if="inspectedNode.matrixFlags?.length"
              class="px-1.5 py-0.5 rounded bg-purple-950/60 border border-purple-500/40 text-purple-200 text-[10px]">
          {{ t('矩陣窗:') }} {{ inspectedNode.matrixFlags.map(f => t(f)).join('/') }}
        </span>
      </div>
      <div class="flex flex-wrap gap-x-4 gap-y-0.5 text-[10px] text-gray-300">
        <span><strong class="text-emerald-400">{{ t('Buff機/資源:') }}</strong> {{ tDynamic(inspectedNode.buffText) }}</span>
        <span><strong class="text-fuchsia-400">BOSS DEBUFF:</strong> {{ tDynamic(inspectedNode.bossDebuffText) }}</span>
      </div>
    </div>
  </div>
</template>
