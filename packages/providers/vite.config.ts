import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin, transformWithOxc } from 'vite';
import { installationKeyName } from './src/installationKey.ts';

function injectedScript(): Plugin {
  return {
    name: 'injected-script',
    apply: 'build',
    enforce: 'post',
    async generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((output) => output.type === 'chunk');
      const [entry] = chunks;

      if (chunks.length !== 1 || !entry?.isEntry || entry.imports.length > 0 || entry.dynamicImports.length > 0) {
        this.error('The injected provider must be a single script without external imports.');
      }

      const wrapper = fileURLToPath(new URL('./src/injected-script.ts', import.meta.url));
      const { code } = await transformWithOxc(await readFile(wrapper, 'utf8'), wrapper);
      this.emitFile({
        type: 'asset',
        fileName: 'injected-script.js',
        source: `const installationKeyName = ${JSON.stringify(installationKeyName)};\nexport const providerScript = ${JSON.stringify(entry.code)};\n${code}`,
      });
    },
  };
}

export default defineConfig({
  plugins: [injectedScript()],
  build: {
    target: 'es2020',
    minify: true,
    sourcemap: 'hidden',
    lib: {
      entry: fileURLToPath(new URL('./src/inpage.ts', import.meta.url)),
      name: 'providers',
      formats: ['iife'],
      fileName: () => 'inpage.js',
    },
  },
});
