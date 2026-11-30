import { createApp } from 'vue';
import Contact from './Contact.vue';
import '../styles/layer.scss';
import '../styles/pages.scss';

document.documentElement.lang = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'ja';
createApp(Contact).mount('#app');
