<!-- src/components/AnimatedMatrixIcon.vue -->
<script setup>
defineProps({
  instant: { type: Boolean, default: false },
  idPrefix: { type: String, default: 'mi' },
});
</script>

<template>
  <svg
    viewBox="0 0 100 100"
    xmlns="http://www.w3.org/2000/svg"
    class="matrix-icon-svg overflow-visible select-none"
    :class="{ 'is-instant': instant }"
    aria-hidden="true"
  >
    <defs>
      <filter :id="`${idPrefix}-shadow`" x="-10%" y="-10%" width="120%" height="130%">
        <feDropShadow dx="0" dy="3" stdDeviation="2" flood-color="#000000" flood-opacity="0.5" />
      </filter>

      <linearGradient :id="`${idPrefix}-cyan`" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#00F2FE" />
        <stop offset="100%" stop-color="#4FACFE" />
      </linearGradient>

      <linearGradient :id="`${idPrefix}-magenta`" x1="0%" y1="100%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#FA709A" />
        <stop offset="100%" stop-color="#FEE140" />
      </linearGradient>

      <linearGradient :id="`${idPrefix}-metal`" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#2C3E50" />
        <stop offset="100%" stop-color="#000000" />
      </linearGradient>
    </defs>

    <!-- ① Outer metallic quadrant shells -->
    <g class="mi-shell">
      <path d="M 50 50 L 96 50 A 46 46 0 0 0 50 4 Z" :fill="`url(#${idPrefix}-metal)`" :filter="`url(#${idPrefix}-shadow)`" />
      <path d="M 50 50 L 4 50 A 46 46 0 0 0 50 96 Z" :fill="`url(#${idPrefix}-metal)`" :filter="`url(#${idPrefix}-shadow)`" />
    </g>

    <!-- Base core disc -->
    <g class="mi-base">
      <circle cx="50" cy="50" r="41" fill="#121619" />
    </g>

    <!-- ② Inner dashed calibration orbit -->
    <g class="mi-orbit">
      <circle
        cx="50"
        cy="50"
        r="32"
        fill="none"
        stroke="#34495E"
        stroke-width="1.5"
        stroke-dasharray="4 2"
      />
    </g>

    <!-- ③ Dual harmonic blades -->
    <g class="mi-blades">
      <path
        d="M 41 50 L 16 45 C 8 70, 20 86, 45 86 C 30 80, 24 62, 41 50 Z"
        :fill="`url(#${idPrefix}-magenta)`"
        :filter="`url(#${idPrefix}-shadow)`"
      />
      <path
        d="M 59 50 L 84 55 C 92 30, 80 14, 55 14 C 70 20, 76 38, 59 50 Z"
        :fill="`url(#${idPrefix}-cyan)`"
        :filter="`url(#${idPrefix}-shadow)`"
      />
    </g>

    <!-- Outward resonance pulse wave on core ignition -->
    <g class="mi-pulse-ring">
      <circle
        cx="50"
        cy="50"
        r="36"
        fill="none"
        stroke="#00F2FE"
        stroke-width="1.2"
      />
    </g>

    <!-- ④ Center hexagonal core & cyan diamond -->
    <g class="mi-core">
      <polygon
        points="41,50 45.5,42.206 54.5,42.206 59,50 54.5,57.794 45.5,57.794"
        fill="#0A0F14"
        stroke="#00F2FE"
        stroke-width="1"
      />
      <g class="mi-diamond">
        <polygon
          points="50,47 53,50 50,53 47,50"
          fill="#00F2FE"
        />
      </g>
    </g>
  </svg>
</template>

<style scoped>
.mi-shell,
.mi-base,
.mi-orbit,
.mi-blades,
.mi-pulse-ring,
.mi-core,
.mi-diamond {
  transform-box: fill-box;
  transform-origin: center;
}

.mi-shell {
  animation: miShellEnter 0.5s cubic-bezier(0.22, 1, 0.36, 1) both;
}

.mi-base {
  animation: miBaseEnter 0.3s ease-out 0.05s both;
}

.mi-orbit {
  animation:
    miOrbitEnter 0.62s cubic-bezier(0.22, 1, 0.36, 1) 0.1s both,
    miOrbitIdle 26s linear 0.72s infinite;
}

.mi-blades {
  animation: miBladesEnter 0.56s cubic-bezier(0.22, 1, 0.36, 1) 0.2s both;
}

.mi-pulse-ring {
  opacity: 0;
  animation: miPulseRing 0.55s cubic-bezier(0.16, 1, 0.3, 1) 0.62s both;
}

.mi-core {
  animation: miCoreEnter 0.34s cubic-bezier(0.34, 1.56, 0.64, 1) 0.58s both;
}

.mi-diamond {
  animation: miDiamondPulse 3s ease-in-out 1s infinite;
}

.is-instant .mi-shell,
.is-instant .mi-base,
.is-instant .mi-blades {
  animation: none;
  opacity: 1;
  transform: none;
}

.is-instant .mi-pulse-ring {
  animation: none;
  opacity: 0;
}

.is-instant .mi-core {
  animation: none;
  opacity: 1;
  transform: none;
}

.is-instant .mi-orbit {
  animation: miOrbitIdle 26s linear infinite;
}

.is-instant .mi-diamond {
  animation: miDiamondPulse 3s ease-in-out infinite;
}

@keyframes miShellEnter {
  0% {
    opacity: 0;
    transform: rotate(-42deg) scale(0.82);
  }
  100% {
    opacity: 1;
    transform: rotate(0deg) scale(1);
  }
}

@keyframes miBaseEnter {
  0% {
    opacity: 0;
    transform: scale(0.88);
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
}

@keyframes miOrbitEnter {
  0% {
    opacity: 0;
    transform: rotate(-90deg);
  }
  100% {
    opacity: 1;
    transform: rotate(0deg);
  }
}

@keyframes miOrbitIdle {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@keyframes miBladesEnter {
  0% {
    opacity: 0;
    transform: rotate(-75deg) scale(0.72);
  }
  100% {
    opacity: 1;
    transform: rotate(0deg) scale(1);
  }
}

@keyframes miCoreEnter {
  0% {
    opacity: 0;
    transform: scale(0.25);
  }
  70% {
    opacity: 1;
    transform: scale(1.16);
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
}

@keyframes miPulseRing {
  0% {
    opacity: 0.75;
    transform: scale(0.62);
  }
  100% {
    opacity: 0;
    transform: scale(1.36);
  }
}

@keyframes miDiamondPulse {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.72;
    transform: scale(0.9);
  }
}

@media (prefers-reduced-motion: reduce) {
  .mi-shell,
  .mi-base,
  .mi-orbit,
  .mi-blades,
  .mi-pulse-ring,
  .mi-core,
  .mi-diamond {
    animation: none !important;
  }

  .mi-pulse-ring {
    opacity: 0 !important;
  }
}
</style>
