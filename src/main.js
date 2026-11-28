// The VRMXA Hair Editor . VRMXA Avatar Studio's tokens and shell styles, its light and dark looks.
import { createApp } from 'vue';
import App from './App.vue';
import { initLook } from '@/theme.js';
import '@/styles/tokens.css';
import '@/styles/ui.css';

initLook();
createApp(App).mount('#app');
