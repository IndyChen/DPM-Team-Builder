// src/main.js
import { createApp } from 'vue';
import './style.css';
import App from './App.vue';
import { currentLang, initI18n } from './core/i18n.js';

if (currentLang.value === 'zh-TW') {
  createApp(App).mount('#app');
} else {
  initI18n().then(() => {
    createApp(App).mount('#app');
  });
}
