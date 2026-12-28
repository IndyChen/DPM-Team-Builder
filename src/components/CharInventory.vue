<!-- src/components/CharInventory.vue -->
<script setup>
import { ref, computed, reactive, inject, defineAsyncComponent, onMounted, onBeforeUnmount, onUnmounted, watch } from 'vue';
import { globalStore, pushToast, getCardResonanceChain } from '../core/store.js';
import { charData, characterOrder } from '../data/characters.js';
import { avatarStorage } from '../core/avatarStorage.js';

const CharLoadoutModal = defineAsyncComponent(() => import('./CharLoadoutModal.vue'));
const ROVER_SET = new Set(['光主', '暗主', '風主', '雷主', '火主', '冰主']);

const t = inject('t') || ((str) => str);
const tDynamic = inject('tDynamic') || t;
const searchQuery = ref('');

const activeStars = reactive(new Set());
const activeGens = reactive(new Set());

const localTags = ref(JSON.parse(localStorage.getItem('ww_char_custom_tags') || '{}'));
const customAvatars = ref({});
const fileInput = ref(null);
const uploadingChar = ref(null);

const DEFAULT_ROVER_CONFIG = {
    '光主': { name: '光主', attr: '衍射', color: 'text-yellow-400 border-yellow-500/50 bg-yellow-900/30', enabled: true },
    '暗主': { name: '暗主', attr: '湮滅', color: 'text-purple-400 border-purple-500/50 bg-purple-900/30', enabled: true },
    '風主': { name: '風主', attr: '氣動', color: 'text-teal-400 border-teal-500/50 bg-teal-900/30', enabled: true },
    '雷主': { name: '雷主', attr: '導電', color: 'text-violet-400 border-violet-500/50 bg-violet-900/30', enabled: true },
    '火主': { name: '火主', attr: '熱熔', color: 'text-rose-400 border-rose-500/50 bg-rose-900/30', enabled: false },
    '冰主': { name: '冰主', attr: '冷凝', color: 'text-cyan-400 border-cyan-500/50 bg-cyan-900/30', enabled: false }
};

const roverConfig = reactive(
    JSON.parse(localStorage.getItem('ww_rover_config') || 'null') || DEFAULT_ROVER_CONFIG
);

let roverSaveTimer = null;
let roverDirty = false;
const flushRoverConfig = () => {
    if (roverSaveTimer) {
        clearTimeout(roverSaveTimer);
        roverSaveTimer = null;
    }
    if (roverDirty) {
        roverDirty = false;
        try { localStorage.setItem('ww_rover_config', JSON.stringify(roverConfig)); } catch (e) {}
    }
};

watch(roverConfig, () => {
    roverDirty = true;
    if (roverSaveTimer) clearTimeout(roverSaveTimer);
    roverSaveTimer = setTimeout(flushRoverConfig, 250);
}, { deep: true });

const onInvKeyDown = (e) => {
    if (e.key !== 'Escape') return;
    if (cropState.show) closeCrop();
    else if (showAddCharModal.value) showAddCharModal.value = false;
    else if (showTagModal.value) showTagModal.value = false;
    else if (showRoverModal.value) showRoverModal.value = false;
};

const onCropKeyDown = (e) => {
    const step = e.shiftKey ? 24 : 8;
    if (e.key === 'ArrowLeft') { e.preventDefault(); cropState.x -= step; }
    else if (e.key === 'ArrowRight') { e.preventDefault(); cropState.x += step; }
    else if (e.key === 'ArrowUp') { e.preventDefault(); cropState.y -= step; }
    else if (e.key === 'ArrowDown') { e.preventDefault(); cropState.y += step; }
};

if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', flushRoverConfig);
    window.addEventListener('keydown', onInvKeyDown);
}
onBeforeUnmount(() => {
    flushRoverConfig();
    if (typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', flushRoverConfig);
        window.removeEventListener('keydown', onInvKeyDown);
    }
});

const showRoverModal = ref(false);
const openRoverModal = (event) => {
    event.stopPropagation();
    showRoverModal.value = true;
};

const ROVER_VARIANTS = ['光主', '暗主', '風主', '雷主', '火主', '冰主'];

const getCharMeta = (name) => {
  const baseName = ROVER_SET.has(name) ? '漂泊者' : name;
  const baseMeta = charData[baseName] || { rarity: 5, gen: 2, element: '衍射', max: 1 }; 
  if (localTags.value[name] !== undefined) return { ...baseMeta, gen: localTags.value[name] };
  return baseMeta;
};

const availableGens = computed(() => {
  const gens = new Set([1, 2, 3, 4]);
  characterOrder.forEach(c => {
    const meta = getCharMeta(c);
    if (meta.gen !== undefined && meta.gen !== null && meta.gen !== '') gens.add(meta.gen);
  });
  return Array.from(gens).sort((a, b) => {
    const numA = parseFloat(a); const numB = parseFloat(b);
    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
    return String(a).localeCompare(String(b));
  });
});

const filteredCharacters = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return characterOrder.filter(c => {
    const meta = getCharMeta(c);
    const matchSearch = !q || c.toLowerCase().includes(q) || t(c).toLowerCase().includes(q);
    const matchStar = activeStars.size === 0 || activeStars.has(meta.rarity);
    const matchGen = activeGens.size === 0 || activeGens.has(meta.gen);
    return matchSearch && matchStar && matchGen;
  });
});

const toggleFilter = (set, val) => { if (set.has(val)) set.delete(val); else set.add(val); };
const toggleChar = (charName) => { if (globalStore.ownedCharacters.has(charName)) globalStore.ownedCharacters.delete(charName); else globalStore.ownedCharacters.add(charName); };

const isAllSelected = computed(() => globalStore.ownedCharacters.size === characterOrder.length);
const toggleAll = () => { if (isAllSelected.value) globalStore.ownedCharacters.clear(); else characterOrder.forEach(c => globalStore.ownedCharacters.add(c)); };

// ============================
// 🌟 角色實戰裝備與雙專屬槽位 Modal (按需載入 CharLoadoutModal)
// ============================
const showLoadoutModal = ref(false);
const hasOpenedLoadoutModal = ref(false);
const loadoutChar = ref('');

const openLoadoutModal = (charName, event) => {
  if (event) event.stopPropagation();
  loadoutChar.value = charName;
  hasOpenedLoadoutModal.value = true;
  showLoadoutModal.value = true;
};

const getCardRc = (charName) => getCardResonanceChain(charName);

const showTagModal = ref(false);
const tagModalName = ref('');
const tagModalSelectedChars = reactive(new Set());

watch(tagModalName, (newVal) => {
    tagModalSelectedChars.clear();
    const trimmed = String(newVal).trim();
    if (!trimmed) return;
    const parsedNum = parseFloat(trimmed);
    const targetGen = isNaN(parsedNum) ? trimmed : parsedNum;
    characterOrder.forEach(c => {
        if (getCharMeta(c).gen === targetGen) tagModalSelectedChars.add(c);
    });
});

const openTagModal = () => {
    tagModalName.value = '';
    tagModalSelectedChars.clear();
    showTagModal.value = true;
};

const toggleCharForTag = (c) => {
    if (tagModalSelectedChars.has(c)) tagModalSelectedChars.delete(c);
    else tagModalSelectedChars.add(c);
};

const saveTagAssignments = () => {
    const tName = tagModalName.value.trim();
    if (!tName) return;
    const parsedNum = parseFloat(tName);
    const finalTag = isNaN(parsedNum) ? tName : parsedNum;
    characterOrder.forEach(c => {
        const currentTag = getCharMeta(c).gen;
        if (tagModalSelectedChars.has(c)) localTags.value[c] = finalTag;
        else if (currentTag === finalTag) delete localTags.value[c];
    });
    localStorage.setItem('ww_char_custom_tags', JSON.stringify(localTags.value));
    showTagModal.value = false;
};

onMounted(async () => {
    try {
        customAvatars.value = await avatarStorage.getAllAvatars();
    } catch (e) {}
});

const cropState = reactive({ 
    show: false, step: 'crop', imgUrl: '', previewUrl: '', previewBlob: null,
    char: '', scale: 1, x: 0, y: 0, isDragging: false, startX: 0, startY: 0 
});

const triggerAvatarUpload = async (c, event) => {
    event.stopPropagation();
    if (customAvatars.value[c]) {
        if (confirm(t('此角色已有自訂頭像。按「確定」刪除並恢復預設，或按「取消」上傳新圖片。'))) {
            await avatarStorage.deleteAvatar(c);
            delete customAvatars.value[c];
            return;
        }
    }
    uploadingChar.value = c;
    if (fileInput.value) fileInput.value.click();
};

const onFileSelected = (event) => {
    const file = event.target.files[0];
    if (!file || !uploadingChar.value) return;
    if (cropState.imgUrl) {
        URL.revokeObjectURL(cropState.imgUrl);
        cropState.imgUrl = '';
    }
    if (cropState.previewUrl) {
        URL.revokeObjectURL(cropState.previewUrl);
        cropState.previewUrl = '';
    }
    cropState.previewBlob = null;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
        const fitScale = Math.max(192 / img.naturalWidth, 192 / img.naturalHeight);
        cropState.scale = parseFloat(Math.min(10, Math.max(0.1, fitScale)).toFixed(2));
        cropState.imgUrl = url; cropState.char = uploadingChar.value;
        cropState.x = 0; cropState.y = 0; cropState.step = 'crop'; 
        cropState.show = true; event.target.value = ''; 
    };
    img.onerror = () => {
        URL.revokeObjectURL(url);
        event.target.value = '';
    };
    img.src = url;
};

let dragRaf = null;
let pendingDragX = 0;
let pendingDragY = 0;
const startDrag = (e) => {
    cropState.isDragging = true;
    let clientX = e.touches ? e.touches[0].clientX : e.clientX;
    let clientY = e.touches ? e.touches[0].clientY : e.clientY;
    cropState.startX = clientX - cropState.x; cropState.startY = clientY - cropState.y;
};
const onDrag = (e) => {
    if (!cropState.isDragging) return;
    pendingDragX = e.touches ? e.touches[0].clientX : e.clientX;
    pendingDragY = e.touches ? e.touches[0].clientY : e.clientY;
    if (dragRaf !== null) return;
    dragRaf = requestAnimationFrame(() => {
        dragRaf = null;
        if (!cropState.isDragging) return;
        cropState.x = pendingDragX - cropState.startX;
        cropState.y = pendingDragY - cropState.startY;
    });
};
const stopDrag = () => {
    cropState.isDragging = false;
    if (dragRaf !== null) {
        cancelAnimationFrame(dragRaf);
        dragRaf = null;
    }
};
const closeCrop = () => { 
    stopDrag();
    if (cropState.imgUrl) {
        URL.revokeObjectURL(cropState.imgUrl);
        cropState.imgUrl = '';
    }
    if (cropState.previewUrl) {
        URL.revokeObjectURL(cropState.previewUrl);
        cropState.previewUrl = '';
    }
    cropState.previewBlob = null;
    cropState.show = false; 
};

onUnmounted(() => {
    closeCrop();
});
const backToCrop = () => { cropState.step = 'crop'; };

const generatePreview = () => {
    const img = new Image();
    img.onload = () => {
        const SIZE = 256; const canvas = document.createElement('canvas');
        canvas.width = SIZE; canvas.height = SIZE; const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#121216'; ctx.fillRect(0, 0, SIZE, SIZE);
        const uiSize = 192; const ratio = SIZE / uiSize; 
        const w = img.naturalWidth * cropState.scale * ratio;
        const h = img.naturalHeight * cropState.scale * ratio;
        const drawX = (SIZE / 2) + (cropState.x * ratio) - (w / 2);
        const drawY = (SIZE / 2) + (cropState.y * ratio) - (h / 2);
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, drawX, drawY, w, h);
        canvas.toBlob((blob) => {
            if (cropState.previewUrl) URL.revokeObjectURL(cropState.previewUrl);
            cropState.previewBlob = blob; cropState.previewUrl = URL.createObjectURL(blob);
            cropState.step = 'preview';
        }, 'image/jpeg', 0.95);
    };
    img.src = cropState.imgUrl;
};

const confirmCropAndSave = async () => {
    if (!cropState.previewBlob) return;
    const savedUrl = await avatarStorage.saveAvatar(cropState.char, cropState.previewBlob);
    if (savedUrl) customAvatars.value[cropState.char] = savedUrl;
    closeCrop();
};

// 🌟 新增自訂角色系統 (角色定位：生存位 2次 / 一般角色 1次)
const elementOptions = ['衍射', '氣動', '冷凝', '導電', '熱熔', '湮滅'];
const roleTypeOptions = [
    { label: '一般角色 (可用 1 次)', value: 1 },
    { label: '生存位 (可用 2 次)', value: 2 }
];

const showAddCharModal = ref(false);
const newChar = reactive({ name: '', rarity: 5, gen: 4, element: '衍射', roleMax: 1 });

const addCustomCharacter = () => {
    const name = newChar.name.trim(); 
    let genInput = String(newChar.gen).trim();
    if (!name) return pushToast(t('角色名稱不能為空！'), 'warning');
    if (charData[name]) return pushToast(t('該角色已經存在於資料庫中！'), 'warning');
    if (!genInput) genInput = '4';
    const parsedNum = parseFloat(genInput); 
    const finalGen = isNaN(parsedNum) ? genInput : parsedNum;
    const maxUse = parseInt(newChar.roleMax) === 2 ? 2 : 1;

    const localCustomChars = JSON.parse(localStorage.getItem('ww_custom_characters') || '[]');
    localCustomChars.push({ 
        name, 
        rarity: newChar.rarity, 
        gen: finalGen, 
        element: newChar.element,
        max: maxUse 
    });
    localStorage.setItem('ww_custom_characters', JSON.stringify(localCustomChars));

    charData[name] = { 
        rarity: newChar.rarity, 
        gen: finalGen, 
        element: newChar.element, 
        max: maxUse, 
        isCustom: true 
    };
    characterOrder.push(name); 
    globalStore.ownedCharacters.add(name);

    newChar.name = ''; 
    newChar.gen = 4; 
    newChar.element = '衍射';
    newChar.roleMax = 1;
    showAddCharModal.value = false;
};

const deleteCustomCharacter = async (charName, event) => {
    event.stopPropagation();
    if (!confirm(t('確定要刪除自訂角色「{name}」嗎？').replace('{name}', t(charName)))) return;

    let localCustomChars = JSON.parse(localStorage.getItem('ww_custom_characters') || '[]');
    localCustomChars = localCustomChars.filter(c => c.name !== charName);
    localStorage.setItem('ww_custom_characters', JSON.stringify(localCustomChars));

    delete localTags.value[charName]; 
    localStorage.setItem('ww_char_custom_tags', JSON.stringify(localTags.value));
    delete charData[charName];
    const idx = characterOrder.indexOf(charName); 
    if (idx > -1) characterOrder.splice(idx, 1);
    globalStore.ownedCharacters.delete(charName); 
    delete globalStore.charCritRates[charName];

    try {
        await avatarStorage.deleteAvatar(charName);
        if (customAvatars.value[charName]) { 
            URL.revokeObjectURL(customAvatars.value[charName]); 
            delete customAvatars.value[charName]; 
        }
    } catch (e) {}
    if (loadoutChar.value === charName) showLoadoutModal.value = false;
};
</script>

<template>
  <div class="bg-transparent md:surface-panel p-0 md:p-6 rounded-none md:rounded-2xl">
    
    <input type="file" ref="fileInput" class="hidden" accept="image/*" @change="onFileSelected" />

    <div class="sticky top-[calc(3.05rem+env(safe-area-inset-top,0px))] md:static z-20 bg-main/95 md:bg-transparent -mx-2.5 px-2.5 pt-1 pb-2 mb-3 md:mx-0 md:px-0 md:pt-0 md:pb-0 md:mb-0 border-b border-glass/70 md:border-none">
      <div class="flex flex-col md:flex-row justify-between items-start md:items-center mb-2 md:mb-4 gap-2 md:gap-4">
        <div class="hidden md:flex items-center justify-between w-full md:w-auto">
          <h2 class="text-lg sm:text-xl font-black text-gold flex items-center gap-2 m-0 border-none pb-0 tracking-tight">
            <span aria-hidden="true">🎒</span><span>{{ t('角色庫') }}</span>
          </h2>
        </div>
        <div class="flex flex-wrap items-center gap-2 sm:gap-2.5 w-full md:w-auto">
          <div class="flex items-center gap-2 w-full md:w-auto">
            <input v-model="searchQuery" type="text" name="char-search" autocomplete="off" :aria-label="t('搜尋角色')" :placeholder="t('🔍 搜尋角色…')" class="surface-inset text-content rounded-2xl md:rounded-xl px-3.5 md:px-3 py-2.5 md:py-1.5 focus:border-gold focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 text-sm flex-1 md:flex-initial md:w-48 transition-colors">
            <span class="md:hidden shrink-0 text-xs font-mono font-bold surface-card px-2.5 py-2 rounded-2xl text-gray-400 tabular-nums">
              <span class="text-gold">{{ globalStore.ownedCharacters.size }}</span>/{{ characterOrder.length }}
            </span>
          </div>
          <span class="hidden md:inline-flex items-center gap-1.5 text-gray-400 text-xs font-bold surface-inset px-2.5 py-1.5 rounded-xl tabular-nums">{{ t('已擁有') }}：<span class="text-content font-mono">{{ globalStore.ownedCharacters.size }}</span> / <span class="font-mono">{{ characterOrder.length }}</span></span>
          <button type="button" @click="showAddCharModal = true" class="flex-1 md:flex-initial surface-card-interactive text-gold hover:text-white px-3 py-2 md:py-1.5 rounded-xl text-xs font-bold active:scale-95 whitespace-nowrap text-center cursor-pointer">➕ {{ t('新增角色') }}</button>
          <button type="button" @click="toggleAll" class="flex-1 md:flex-initial text-white text-xs px-3 py-2 md:py-1.5 rounded-xl transition-[transform,background-color] active:scale-95 font-bold shadow-sm whitespace-nowrap text-center cursor-pointer" :class="isAllSelected ? 'bg-red-600 hover:bg-red-500' : 'bg-emerald-600 hover:bg-emerald-500'">{{ isAllSelected ? t('全部變暗') : t('一鍵全選') }}</button>
        </div>
      </div>

      <!-- 篩選列 -->
      <div class="md:mb-5 flex items-center bg-transparent md:surface-inset px-0 py-1 md:p-2.5 rounded-none md:rounded-xl">
        <div class="flex items-center gap-1.5 md:gap-2 flex-nowrap overflow-x-auto no-scrollbar md:flex-wrap md:overflow-visible w-full">
          <span class="hidden md:inline text-gray-400 text-xs font-bold px-2 shrink-0">✨ {{ t('篩選') }}：</span>
          <button type="button" @click="toggleFilter(activeStars, 5)" class="shrink-0 px-3.5 md:px-3 py-1.5 md:py-1 rounded-full md:rounded-lg text-xs border font-bold transition-colors cursor-pointer" :class="activeStars.has(5) ? 'bg-amber-600/25 border-amber-400/60 text-amber-300' : 'surface-card-interactive text-gray-400 hover:text-content'">5★</button>
          <button type="button" @click="toggleFilter(activeStars, 4)" class="shrink-0 px-3.5 md:px-3 py-1.5 md:py-1 rounded-full md:rounded-lg text-xs border font-bold transition-colors cursor-pointer" :class="activeStars.has(4) ? 'bg-purple-600/25 border-purple-400/60 text-purple-300' : 'surface-card-interactive text-gray-400 hover:text-content'">4★</button>
          <div class="w-px h-4 bg-glass mx-1 hidden md:block"></div>
          
          <button v-for="g in availableGens" :key="g" type="button" @click="toggleFilter(activeGens, g)" class="shrink-0 px-3.5 md:px-3 py-1.5 md:py-1 rounded-full md:rounded-lg text-xs border font-bold transition-colors cursor-pointer" :class="activeGens.has(g) ? 'bg-blue-600/25 border-blue-400/60 text-blue-300' : 'surface-card-interactive text-gray-400 hover:text-content'">{{ (typeof g === 'number' || !isNaN(g)) ? g + '.X' : t(g) }}</button>
          
          <button type="button" @click="openTagModal" class="shrink-0 md:ml-auto px-3.5 md:px-3 py-1.5 md:py-1 rounded-full md:rounded-lg text-xs border border-dashed border-emerald-500/60 text-emerald-400 hover:bg-emerald-950/50 font-bold transition-colors whitespace-nowrap cursor-pointer">
              ➕ {{ t('新增/管理標籤') }}
          </button>
        </div>
      </div>
    </div>

    <!-- 角色網格清單 (精簡外層：只保留名稱、必要狀態標籤與設定入口) -->
    <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 md:gap-3">
      <div v-for="c in filteredCharacters" :key="c"
           role="button"
           tabindex="0"
           :aria-pressed="globalStore.ownedCharacters.has(c)"
           @click="toggleChar(c)"
           @keydown.enter.self.prevent="toggleChar(c)"
           @keydown.space.self.prevent="toggleChar(c)"
           class="char-card-cv relative group cursor-pointer flex items-center justify-between gap-1.5 sm:gap-2 px-3 py-2.5 sm:py-3 rounded-2xl md:rounded-xl min-w-0 min-h-[54px] md:min-h-0 active:scale-[0.98]" 
           :class="globalStore.ownedCharacters.has(c)
             ? (getCharMeta(c).rarity === 5 ? 'surface-card-interactive border-amber-500/35 hover:border-amber-400/65' : 'surface-card-interactive border-purple-500/35 hover:border-purple-400/65')
             : 'surface-inset border-dashed border-glass/85 hover:border-glass-strong'">
        <div class="flex items-center gap-2 min-w-0">
          <span class="w-2 h-2 rounded-full shrink-0"
                :class="getCharMeta(c).rarity === 5
                  ? (globalStore.ownedCharacters.has(c) ? 'bg-amber-400' : 'bg-amber-500/40')
                  : (globalStore.ownedCharacters.has(c) ? 'bg-purple-400' : 'bg-purple-500/40')"
                aria-hidden="true"></span>
          <span class="font-bold text-xs sm:text-sm tracking-wide truncate" :class="globalStore.ownedCharacters.has(c) ? 'text-content' : 'text-gray-400'">{{ t(c) }}</span>
        </div>
        
        <div class="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <span v-if="getCardRc(c) > 0"
                  class="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/50 text-amber-300 tabular-nums"
                  :title="t('已設定共鳴鏈')">
              S{{ getCardRc(c) }}
            </span>
            <span v-if="globalStore.charLoadouts[c]?.activeSlot === 1"
                  class="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-cyan-500/20 border border-cyan-400/50 text-cyan-300"
                  :title="t('目前啟用槽位 2')">
              {{ t('槽2') }}
            </span>
            <button v-if="c === '漂泊者'" type="button" @click.stop="openRoverModal" 
                    class="bg-yellow-500/20 hover:bg-yellow-500 text-yellow-400 hover:text-black border border-yellow-500/50 text-xs md:text-[10px] w-8 h-8 rounded-xl md:rounded-lg font-black transition-colors flex items-center justify-center cursor-pointer" 
                    :aria-label="t('管理漂泊者可用屬性與開關')"
                    :title="t('管理漂泊者可用屬性與開關')">
                ✨
            </button>
            <button type="button" @click.stop="openLoadoutModal(c, $event)"
                    class="text-xs opacity-100 hover:text-gold surface-inset hover:border-amber-400/50 w-8 h-8 rounded-xl md:rounded-lg transition-colors flex items-center justify-center cursor-pointer"
                    :aria-label="`${t(c)} ${t('實戰裝備與雙專屬槽位')}`"
                    :title="t('角色設定 (共鳴鏈 / 武器 / 聲骸 / 雙槽位 / 頭像)')">
              ⚙️
            </button>
        </div>
      </div>
    </div>

    <!-- 漂泊者可用屬性管理 Modal -->
    <Teleport to="body">
      <div v-if="showRoverModal" role="dialog" aria-modal="true" :aria-label="t('漂泊者可用屬性管理')" class="fixed inset-0 z-[9999] flex items-end md:items-center justify-center p-0 md:p-4 bg-black/80 backdrop-blur-md animate-fade-in">
        <div class="surface-panel w-full max-w-md rounded-t-3xl md:rounded-2xl max-h-[92dvh] border-yellow-500/45 shadow-2xl overflow-hidden flex flex-col pb-safe mobile-sheet-enter">
            <div class="md:hidden flex justify-center pt-2.5 pb-1 shrink-0">
              <span class="w-10 h-1 rounded-full bg-gray-600/70"></span>
            </div>
            <div class="bg-gray-800 px-5 py-3.5 md:py-4 border-b border-gray-700 flex justify-between items-center">
                <h2 class="text-base md:text-lg font-bold text-yellow-400 flex items-center gap-2 m-0"><span aria-hidden="true">✨</span> {{ t('漂泊者可用屬性管理') }}</h2>
                <button type="button" @click="showRoverModal = false" :aria-label="t('關閉')" class="text-gray-400 hover:text-white transition-colors font-bold text-lg w-8 h-8 rounded-full flex items-center justify-center bg-gray-900/60 md:bg-transparent">✖</button>
            </div>
            <div class="p-4 md:p-5 flex flex-col gap-3.5 md:gap-4 overflow-y-auto overscroll-contain custom-scrollbar">
                <div class="text-xs text-gray-400 bg-yellow-900/20 border border-yellow-500/30 p-3 rounded-2xl md:rounded-xl leading-relaxed">
                    {{ t('在此勾選或取消漂泊者開放的屬性型態。') }}
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 md:gap-3">
                    <div v-for="(cfg, key) in roverConfig" :key="key" 
                         role="switch"
                         tabindex="0"
                         :aria-checked="cfg.enabled"
                         :aria-label="t(key)"
                         class="bg-gray-900/80 p-3.5 rounded-2xl md:rounded-xl border transition-[transform,border-color,background-color,opacity] flex justify-between items-center cursor-pointer select-none shadow-sm active:scale-[0.98]"
                         :class="cfg.enabled ? 'border-yellow-500/60 bg-yellow-900/10' : 'border-gray-800 opacity-60'"
                         @click="cfg.enabled = !cfg.enabled"
                         @keydown.enter.prevent="cfg.enabled = !cfg.enabled"
                         @keydown.space.prevent="cfg.enabled = !cfg.enabled">
                        <div class="flex flex-col">
                            <span class="font-black text-sm" :class="cfg.enabled ? 'text-yellow-300' : 'text-gray-400'">{{ t(key) }}</span>
                            <span class="text-[11px] text-gray-500 font-mono">{{ t(cfg.attr) }}{{ t('屬性') }}</span>
                        </div>
                        <span class="md:hidden relative inline-flex h-6 w-11 items-center rounded-full transition-colors shrink-0" :class="cfg.enabled ? 'bg-yellow-500' : 'bg-gray-700'">
                          <span class="inline-block h-4 w-4 transform rounded-full bg-white transition-transform" :class="cfg.enabled ? 'translate-x-6' : 'translate-x-1'"></span>
                        </span>
                        <input type="checkbox" v-model="cfg.enabled" :aria-label="t(key)" @click.stop class="hidden md:block w-5 h-5 accent-yellow-500 rounded cursor-pointer">
                    </div>
                </div>
                <button type="button" @click="showRoverModal = false" class="w-full bg-yellow-600 hover:bg-yellow-500 text-black font-black py-3 rounded-2xl md:rounded-xl transition-[transform,background-color] shadow-lg text-base mt-1 active:scale-[0.98]">
                    ✅ {{ t('完成並儲存屬性設定') }}
                </button>
            </div>
        </div>
      </div>
    </Teleport>

    <!-- 標籤管理 Modal -->
    <Teleport to="body">
        <div v-if="showTagModal" role="dialog" aria-modal="true" :aria-label="t('標籤與分類管理')" class="fixed inset-0 z-[9999] flex items-end md:items-center justify-center bg-black/80 backdrop-blur-sm p-0 md:p-4 animate-fade-in">
            <div class="bg-[#121216] border border-gray-700 p-4 md:p-6 rounded-t-3xl md:rounded-2xl shadow-2xl w-full max-w-[800px] relative flex flex-col gap-3.5 md:gap-5 max-h-[92dvh] pb-safe mobile-sheet-enter">
                <div class="md:hidden flex justify-center -mt-1 pb-0.5 shrink-0">
                  <span class="w-10 h-1 rounded-full bg-gray-600/70"></span>
                </div>
                <div class="flex justify-between items-center border-b border-gray-700 pb-3 shrink-0">
                    <h3 class="text-lg md:text-xl font-bold text-emerald-400 flex items-center gap-2 m-0"><span aria-hidden="true">🏷️</span> {{ t('標籤與分類管理') }}</h3>
                    <button type="button" @click="showTagModal = false" :aria-label="t('關閉')" class="text-gray-400 hover:text-white bg-gray-800 hover:bg-gray-700 w-8 h-8 rounded-full font-bold transition-colors flex items-center justify-center">✖</button>
                </div>
                <div class="flex flex-col gap-3.5 md:gap-4 bg-gray-900/50 p-3.5 md:p-4 rounded-2xl md:rounded-xl border border-gray-800 shrink-0">
                    <div>
                        <span class="block text-gray-300 text-xs font-bold mb-2 flex items-center gap-1">✨ {{ t('快速選取現有標籤：') }}</span>
                        <div class="flex flex-nowrap overflow-x-auto no-scrollbar md:flex-wrap gap-2 pb-0.5">
                            <button v-for="g in availableGens" :key="g" type="button" @click="tagModalName = String(g)"
                                    class="shrink-0 px-3 py-1.5 rounded-full md:rounded-lg text-xs font-bold transition-colors border shadow-sm"
                                    :class="tagModalName === String(g) ? 'bg-emerald-600 border-emerald-400 text-white shadow-sm' : 'surface-card-interactive text-gray-400'">
                                {{ (typeof g === 'number' || !isNaN(g)) ? g + '.X' : t(g) }}
                            </button>
                        </div>
                    </div>
                    <div>
                        <label for="tag-modal-name" class="block text-gray-300 text-xs font-bold mb-1 flex items-center gap-1">✏️ {{ t('或輸入欲編輯、新增的標籤名稱：') }}</label>
                        <input id="tag-modal-name" name="tag-name" autocomplete="off" v-model="tagModalName" type="text" class="w-full bg-[#0a0a0c] text-emerald-300 border border-gray-700 rounded-xl md:rounded-lg px-4 py-2.5 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 font-bold" :placeholder="t('例如：熱熔、4、聯動角色')">
                    </div>
                </div>
                <div class="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar bg-[#0a0a0c] border border-gray-800 rounded-2xl md:rounded-xl p-3 md:p-4 relative">
                    <div v-if="!tagModalName.trim()" class="absolute inset-0 flex flex-col items-center justify-center bg-black/50 backdrop-blur-[2px] z-20 rounded-2xl md:rounded-xl px-4 text-center">
                        <span class="text-emerald-400 text-4xl mb-3 animate-bounce" aria-hidden="true">👆</span>
                        <span class="text-white text-sm md:text-base font-bold tracking-wider">{{ t('請先從上方選擇標籤，或輸入新名稱') }}</span>
                    </div>
                    <div class="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-7 gap-2 md:gap-3">
                        <button v-for="c in characterOrder" :key="c" type="button" @click="tagModalName.trim() ? toggleCharForTag(c) : null"
                             class="flex flex-col items-center justify-center p-2.5 md:p-3 rounded-2xl md:rounded-xl cursor-pointer transition-[transform,border-color,background-color] border-2 select-none active:scale-95"
                             :class="tagModalSelectedChars.has(c) ? 'border-emerald-500 bg-emerald-900/40 shadow-sm' : 'border-transparent bg-gray-800/60 opacity-80'">
                            <div class="w-11 h-11 md:w-12 md:h-12 rounded-full bg-[#121216] border-2 shrink-0 overflow-hidden flex items-center justify-center mb-1.5 md:mb-2"
                                 :class="tagModalSelectedChars.has(c) ? 'border-emerald-400' : 'border-gray-600'">
                                <img v-if="customAvatars[c]" :src="customAvatars[c]" :alt="t(c)" width="48" height="48" class="w-full h-full object-cover" />
                                <span v-else class="text-base md:text-lg font-black" :class="tagModalSelectedChars.has(c) ? 'text-emerald-300' : 'text-gray-500'">{{ String(t(c)).substring(0,1) }}</span>
                            </div>
                            <span class="text-[11px] md:text-xs font-bold text-center leading-tight break-all" :class="tagModalSelectedChars.has(c) ? 'text-emerald-100' : 'text-gray-300'">{{ t(c) }}</span>
                        </button>
                    </div>
                </div>
                <button type="button" @click="saveTagAssignments" :disabled="!tagModalName.trim()" class="w-full shrink-0 bg-emerald-600 hover:bg-emerald-500 disabled:bg-gray-800 disabled:text-gray-600 text-white font-bold py-3 rounded-2xl md:rounded-xl transition-colors shadow-lg text-base md:text-lg">
                    💾 {{ t('儲存標籤設定') }}
                </button>
            </div>
        </div>
    </Teleport>

    <!-- 頭像裁切 Modal -->
    <Teleport to="body">
        <div v-if="cropState.show" role="dialog" aria-modal="true" :aria-label="t('調整頭像顯示範圍')" class="fixed inset-0 z-[9999] flex items-end md:items-center justify-center bg-black/80 backdrop-blur-sm p-0 md:p-4 animate-fade-in">
            <div class="bg-[#121216] border border-gray-700 p-5 md:p-6 rounded-t-3xl md:rounded-2xl shadow-2xl flex flex-col items-center gap-4 relative w-full max-w-sm max-h-[92dvh] pb-safe mobile-sheet-enter">
                <div class="md:hidden flex justify-center -mt-2 pb-0.5 w-full shrink-0">
                  <span class="w-10 h-1 rounded-full bg-gray-600/70"></span>
                </div>
                <button type="button" @click="closeCrop" :aria-label="t('關閉')" class="absolute top-4 right-4 text-gray-400 hover:text-white bg-gray-800/80 w-8 h-8 rounded-full flex items-center justify-center font-bold">✖</button>
                <template v-if="cropState.step === 'crop'">
                    <h3 class="text-lg font-bold text-gold m-0">🖼️ {{ t('調整頭像顯示範圍') }}</h3>
                    <div class="w-48 h-48 border-2 border-dashed border-gray-600 rounded-2xl relative overflow-hidden bg-[#0a0a0c] cursor-move shadow-inner select-none"
                         tabindex="0"
                         :aria-label="t('調整頭像顯示範圍')"
                         @keydown="onCropKeyDown"
                         @mousedown="startDrag" @mousemove="onDrag" @mouseup="stopDrag" @mouseleave="stopDrag"
                         @touchstart.prevent="startDrag" @touchmove.prevent="onDrag" @touchend.prevent="stopDrag">
                        <img :src="cropState.imgUrl" :alt="cropState.char || 'Avatar crop'" width="192" height="192" draggable="false" class="absolute pointer-events-none origin-center max-w-none"
                             :style="{ left: '50%', top: '50%', transform: `translate(calc(-50% + ${cropState.x}px), calc(-50% + ${cropState.y}px)) scale(${cropState.scale})` }" />
                    </div>
                    <div class="w-full flex items-center gap-2 px-2 mt-1">
                        <span class="text-xs text-gray-400" aria-hidden="true">🔍</span>
                        <input type="range" v-model.number="cropState.scale" min="0.1" max="10" step="0.05" :aria-label="t('調整頭像顯示範圍')" class="w-full accent-gold cursor-pointer">
                        <span class="text-xs text-gold font-mono w-10 text-right tabular-nums">{{ cropState.scale.toFixed(2) }}x</span>
                    </div>
                    <div class="flex gap-3 w-full mt-2">
                        <button type="button" @click="closeCrop" class="flex-1 bg-gray-800 hover:bg-gray-700 text-gray-300 py-2.5 md:py-2 rounded-xl md:rounded-lg font-bold">{{ t('取消') }}</button>
                        <button type="button" @click="generatePreview" class="flex-1 bg-blue-600 hover:bg-blue-500 text-white py-2.5 md:py-2 rounded-xl md:rounded-lg font-bold shadow-md">👁️ {{ t('預覽頭像') }}</button>
                    </div>
                </template>
                <template v-else-if="cropState.step === 'preview'">
                    <h3 class="text-lg font-bold text-emerald-400 m-0">✅ {{ t('預覽裁切結果') }}</h3>
                    <div class="w-32 h-32 rounded-full border-4 border-gray-700 overflow-hidden shadow-xl my-3 relative bg-[#121216]">
                        <img :src="cropState.previewUrl" :alt="cropState.char || 'Avatar preview'" width="128" height="128" class="w-full h-full object-cover" />
                    </div>
                    <div class="flex gap-3 w-full mt-2">
                        <button type="button" @click="backToCrop" class="flex-1 bg-gray-800 text-gray-300 py-2.5 md:py-2 rounded-xl md:rounded-lg font-bold">⬅️ {{ t('重新調整') }}</button>
                        <button type="button" @click="confirmCropAndSave" class="flex-1 bg-gold text-black py-2.5 md:py-2 rounded-xl md:rounded-lg font-bold shadow-md">📥 {{ t('確認儲存') }}</button>
                    </div>
                </template>
            </div>
        </div>
    </Teleport>

    <!-- 🌟 新增自訂角色 Modal (含生存位/一般角色選擇) -->
    <Teleport to="body">
        <div v-if="showAddCharModal" role="dialog" aria-modal="true" :aria-label="t('新增自訂角色')" class="fixed inset-0 z-[9999] flex items-end md:items-center justify-center bg-black/80 backdrop-blur-sm p-0 md:p-4 animate-fade-in">
            <div class="bg-[#121216] border border-gray-700 p-4 md:p-6 rounded-t-3xl md:rounded-2xl shadow-2xl w-full max-w-sm relative flex flex-col gap-4 md:gap-5 max-h-[92dvh] overflow-y-auto overscroll-contain pb-safe mobile-sheet-enter">
                <div class="md:hidden flex justify-center -mt-1 pb-0.5 shrink-0">
                  <span class="w-10 h-1 rounded-full bg-gray-600/70"></span>
                </div>
                <div class="flex justify-between items-center border-b border-gray-800 pb-3">
                    <h3 class="text-lg md:text-xl font-bold text-emerald-400 flex items-center gap-2 m-0"><span aria-hidden="true">➕</span> {{ t('新增自訂角色') }}</h3>
                    <button type="button" @click="showAddCharModal = false" :aria-label="t('關閉')" class="text-gray-400 hover:text-white bg-gray-800 hover:bg-gray-700 w-8 h-8 rounded-full font-bold flex items-center justify-center">✖</button>
                </div>
                
                <div class="flex flex-col gap-3.5 md:gap-4">
                    <div>
                        <label for="new-char-name" class="block text-gray-300 text-sm font-bold mb-1.5">{{ t('角色名稱') }}</label>
                        <input id="new-char-name" name="new-char-name" autocomplete="off" v-model="newChar.name" type="text" class="w-full bg-[#0a0a0c] text-white border border-gray-700 rounded-xl md:rounded-lg px-4 py-2.5 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 font-bold" :placeholder="t('請輸入角色名稱')">
                    </div>
                    <div>
                        <label for="new-char-element" class="block text-gray-300 text-sm font-bold mb-1.5">{{ t('共鳴屬性') }}</label>
                        <select id="new-char-element" name="new-char-element" v-model="newChar.element" class="w-full bg-[#0a0a0c] text-white border border-gray-700 rounded-xl md:rounded-lg px-4 py-2.5 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 font-bold cursor-pointer">
                            <option v-for="elem in elementOptions" :key="elem" :value="elem">{{ t(elem) }}</option>
                        </select>
                    </div>
                    <div>
                        <label for="new-char-role" class="block text-gray-300 text-sm font-bold mb-1.5">⏳ {{ t('角色定位 (可用次數)') }}</label>
                        <select id="new-char-role" name="new-char-role" v-model.number="newChar.roleMax" class="w-full bg-[#0a0a0c] text-amber-400 border border-gray-700 rounded-xl md:rounded-lg px-4 py-2.5 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 font-bold cursor-pointer">
                            <option v-for="rOpt in roleTypeOptions" :key="rOpt.value" :value="rOpt.value">{{ t(rOpt.label) }}</option>
                        </select>
                    </div>
                    <div>
                        <label for="new-char-rarity" class="block text-gray-300 text-sm font-bold mb-1.5">{{ t('星級') }}</label>
                        <select id="new-char-rarity" name="new-char-rarity" v-model.number="newChar.rarity" class="w-full bg-[#0a0a0c] text-white border border-gray-700 rounded-xl md:rounded-lg px-4 py-2.5 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 font-bold cursor-pointer">
                            <option value="5">5 ⭐ ({{ t('金色') }})</option>
                            <option value="4">4 ⭐ ({{ t('紫色') }})</option>
                        </select>
                    </div>
                    <div>
                        <label for="new-char-gen" class="block text-gray-300 text-sm font-bold mb-1.5">{{ t('初始分類標籤 / 版本') }}</label>
                        <input id="new-char-gen" name="new-char-gen" autocomplete="off" v-model="newChar.gen" type="text" class="w-full bg-[#0a0a0c] text-white border border-gray-700 rounded-xl md:rounded-lg px-4 py-2.5 focus:border-emerald-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 font-bold" :placeholder="t('例如 3 或輸入文字標籤')">
                    </div>
                </div>

                <button type="button" @click="addCustomCharacter" class="w-full mt-1 bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-3 rounded-2xl md:rounded-xl transition-[transform,background-color] shadow-lg text-base md:text-lg tracking-wider active:scale-[0.98]">
                    ✅ {{ t('確認新增') }}
                </button>
            </div>
        </div>
    </Teleport>

    <CharLoadoutModal
      v-if="hasOpenedLoadoutModal"
      :show="showLoadoutModal"
      :char-name="loadoutChar"
      :has-custom-avatar="!!customAvatars[loadoutChar]"
      :is-custom-char="!!getCharMeta(loadoutChar).isCustom"
      @close="showLoadoutModal = false"
      @upload-avatar="(c, e) => triggerAvatarUpload(c, e)"
      @delete-custom-char="(c, e) => deleteCustomCharacter(c, e)"
    />

  </div>
</template>

<style scoped>
.animate-fade-in { animation: fadeIn 0.2s cubic-bezier(0.4, 0, 0.2, 1) forwards; }
@keyframes fadeIn { from { opacity: 0; transform: scale(0.95); } to { opacity: 1; transform: scale(1); } }
@media (prefers-reduced-motion: reduce) {
  .animate-fade-in { animation: none !important; }
}
.custom-scrollbar::-webkit-scrollbar { width: 6px; height: 6px; }
.custom-scrollbar::-webkit-scrollbar-thumb { background: #374151; border-radius: 10px; }
</style>