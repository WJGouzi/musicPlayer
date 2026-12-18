import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { compileTemplate, parse as parseSfc } from 'vue/compiler-sfc';
import { useDesktopStore } from '@/desktop/desktopState';
import { DESKTOP_ROUTE_VIEW_MAP, resolveDesktopRouteComponent } from '@/desktop/desktopRouteMap';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf-8');

function collectVueFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectVueFiles(full));
    } else if (entry.name.endsWith('.vue')) {
      out.push(full);
    }
  }
  return out;
}

describe('MELUNE Desktop Shell (Apple Music Tahoe x EchoMusic) & Rust IPC Contract', () => {
  it('compiles all src/desktop Vue SFCs cleanly with ZERO v-html usage', () => {
    const desktopDir = path.join(ROOT, 'src', 'desktop');
    const vueFiles = collectVueFiles(desktopDir);
    expect(vueFiles.length).toBeGreaterThanOrEqual(21);

    for (const file of vueFiles) {
      const source = fs.readFileSync(file, 'utf-8');
      const rel = path.relative(ROOT, file);
      expect(source, `${rel} must NEVER use v-html`).not.toMatch(/\bv-html\b/);

      const parsed = parseSfc(source, { filename: rel });
      expect(parsed.errors, `${rel} SFC parse errors`).toEqual([]);

      if (parsed.descriptor.template) {
        const compiled = compileTemplate({
          source: parsed.descriptor.template.content,
          filename: rel,
          id: rel,
        });
        expect(compiled.errors, `${rel} template compile errors`).toEqual([]);
      }
    }
  });

  it('keeps every tauriBridges.ts IPC command registered in src-tauri/src/lib.rs', () => {
    const bridgeSrc = read('src/platform/tauriBridges.ts');
    const libRs = read('src-tauri/src/lib.rs');

    const matches = [...bridgeSrc.matchAll(/tauriInvoke(?:<[^>]+>)?\(\s*'([a-z0-9_]+)'/g)];
    const commandNames = [...new Set(matches.map((m) => m[1]))];
    expect(commandNames.length).toBeGreaterThanOrEqual(30);

    for (const cmd of commandNames) {
      expect(libRs, `Tauri command "${cmd}" missing in src-tauri/src/lib.rs`).toContain(cmd);
    }
  });

  it('manages 3-in-1 Right Inspector, volume/mute, and immersive stage state cleanly', () => {
    setActivePinia(createPinia());
    const desktop = useDesktopStore();

    expect(desktop.inspectorOpen).toBe(false);
    desktop.toggleInspector('lyrics');
    expect(desktop.inspectorOpen).toBe(true);
    expect(desktop.inspectorTab).toBe('lyrics');

    desktop.toggleInspector('comments');
    expect(desktop.inspectorOpen).toBe(true);
    expect(desktop.inspectorTab).toBe('comments');

    desktop.toggleInspector('comments');
    expect(desktop.inspectorOpen).toBe(false);

    desktop.setVolume(0.6);
    expect(desktop.volume).toBeCloseTo(0.6);
    expect(desktop.muted).toBe(false);

    desktop.toggleMute();
    expect(desktop.muted).toBe(true);
    expect(desktop.volume).toBe(0);

    desktop.toggleMute();
    expect(desktop.muted).toBe(false);
    expect(desktop.volume).toBeCloseTo(0.6);

    desktop.openImmersive('centered');
    expect(desktop.immersiveOpen).toBe(true);
    expect(desktop.immersiveMode).toBe('centered');
    desktop.closeImmersive();
    expect(desktop.immersiveOpen).toBe(false);
  });

  it('maps all 9 core inner routes to native PC views without touching mobile views', () => {
    const requiredRoutes = ['home', 'library', 'search', 'fm', 'rankings', 'daily', 'new-songs', 'recent', 'artist'];
    const fallback = { name: 'MobileFallback' };

    for (const name of requiredRoutes) {
      expect(DESKTOP_ROUTE_VIEW_MAP[name], `Missing PC route mapping for "${name}"`).toBeTruthy();
      const resolved = resolveDesktopRouteComponent({ name }, fallback);
      expect(resolved).toBe(DESKTOP_ROUTE_VIEW_MAP[name]);
      expect(resolved).not.toBe(fallback);
    }

    // Round 4 dedicated PC detail routes map cleanly while mobile-only / extension routes fall back
    expect(DESKTOP_ROUTE_VIEW_MAP.playlist).toBeDefined();
    expect(DESKTOP_ROUTE_VIEW_MAP.album).toBeDefined();
    expect(DESKTOP_ROUTE_VIEW_MAP['rank-detail']).toBeDefined();
    expect(resolveDesktopRouteComponent({ name: 'plugin-page' }, fallback)).toBe(fallback);
  });

  it('keeps DesktopSettingsView 100% pure-PC with ZERO Android-only settings or APK references', () => {
    const settingsVue = read('src/desktop/views/DesktopSettingsView.vue');
    expect(settingsVue).not.toContain('SettingsTabPanel');
    expect(settingsVue).not.toContain('灵动岛');
    expect(settingsVue).not.toContain('电池优化');
    expect(settingsVue).not.toContain('悬浮窗');
    expect(settingsVue).not.toContain('触感反馈');
    expect(settingsVue).not.toMatch(/\bAPK\b/i);
  });
});
