import { defineAsyncComponent } from 'vue';

export const DesktopShellAsync = defineAsyncComponent(() => import('./DesktopShell.vue'));
