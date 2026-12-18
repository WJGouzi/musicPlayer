import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/**
 * Dev-server-only CommonJS-to-ESM wrapper for the `server/` (KuGouMusicApi) submodule.
 * During `vite build`, Rollup's built-in commonjs plugin handles `server/`; during `vite dev` / `tauri dev`,
 * this lightweight transform ensures `require(...)` and `module.exports` work natively in Chromium/WebView2.
 */
export function kugouDevCommonjsPlugin(): Plugin {
  const serverDir = path.resolve(__dirname, '..', 'server').replace(/\\/g, '/');

  function resolveRelativeSpec(importerFile: string, spec: string): string {
    if (!spec.startsWith('.')) return spec;
    const baseDir = path.dirname(importerFile);
    const full = path.resolve(baseDir, spec);
    if (fs.existsSync(full) && fs.statSync(full).isDirectory()) {
      return `${spec.replace(/\/$/, '')}/index.js`;
    }
    if (!path.extname(spec) && fs.existsSync(`${full}.js`)) {
      return `${spec}.js`;
    }
    return spec;
  }

  return {
    name: 'melune-kugou-dev-cjs',
    apply: 'serve',
    enforce: 'pre',
    transform(code, id) {
      const cleanId = id.split('?')[0].replace(/\\/g, '/');
      if (!cleanId.startsWith(serverDir + '/') || !cleanId.endsWith('.js')) return null;

      // Strip block & line comments only for static require discovery so JSDoc examples are ignored
      const codeWithoutComments = code
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');

      const specs: string[] = [];
      const specToVar = new Map<string, string>();
      const reqPattern = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
      let match: RegExpExecArray | null;
      while ((match = reqPattern.exec(codeWithoutComments)) !== null) {
        const rawSpec = match[1];
        if (!specToVar.has(rawSpec)) {
          specToVar.set(rawSpec, `__cjs_req_${specs.length}`);
          specs.push(rawSpec);
        }
      }

      const imports = specs
        .map((rawSpec) => {
          const varName = specToVar.get(rawSpec)!;
          const resolved = resolveRelativeSpec(cleanId, rawSpec);
          return `import * as ${varName}_ns from ${JSON.stringify(resolved)};\nconst ${varName} = (${varName}_ns && 'default' in ${varName}_ns) ? ${varName}_ns.default : ${varName}_ns;`;
        })
        .join('\n');

      const requireMapEntries = specs
        .map((rawSpec) => `  ${JSON.stringify(rawSpec)}: ${specToVar.get(rawSpec)}`)
        .join(',\n');

      const wrapped = `${imports}
const __cjs_map = {
${requireMapEntries}
};
function require(id) {
  if (Object.prototype.hasOwnProperty.call(__cjs_map, id)) return __cjs_map[id];
  throw new Error('[melune-kugou-dev-cjs] Unresolved require: ' + id);
}
const module = { exports: {} };
let exports = module.exports;
(function(module, exports, require) {
${code}
})(module, exports, require);
export default module.exports;
`;
      return { code: wrapped, map: null };
    },
  };
}
