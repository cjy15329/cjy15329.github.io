import { createApp } from 'vue';
import App from './App.vue';
import { glass, mountRefraction } from './glass.js';
import { registerWorker } from './pwa.js';
import './style.css';

createApp(App).directive('glass', glass).mount('#app');
mountRefraction(document.getElementById('app'));
registerWorker();
