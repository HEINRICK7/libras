import { defineConfig } from 'electron-vite';
import { resolve } from 'path';
import react from '@vitejs/plugin-react-swc';

export default defineConfig({
  main: {
    entry: 'src/main/index.ts',
    vite: {
      build: {
        outDir: 'dist/main',
        sourcemap: true,
        rollupOptions: {
          output: {
            format: 'cjs',
            entryFileNames: 'index.js'
          }
        }
      },
      resolve: {
        alias: {
          '@modules': resolve(__dirname, 'src/modules'),
          '@store': resolve(__dirname, 'src/store'),
          '@services': resolve(__dirname, 'src/services'),
          '@shared': resolve(__dirname, '../packages/common/src'),
          '@src': resolve(__dirname, 'src')
        }
      }
    }
  },
  preload: {
    input: {
      index: resolve(__dirname, 'src/preload/index.ts')
    },
    vite: {
      build: {
        outDir: 'dist/preload',
        sourcemap: true,
        rollupOptions: {
          output: {
            format: 'cjs',
            entryFileNames: 'index.js'
          }
        }
      },
      resolve: {
        alias: {
          '@modules': resolve(__dirname, 'src/modules'),
          '@store': resolve(__dirname, 'src/store'),
          '@services': resolve(__dirname, 'src/services'),
          '@shared': resolve(__dirname, '../packages/common/src'),
          '@src': resolve(__dirname, 'src')
        }
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@modules': resolve(__dirname, 'src/modules'),
        '@store': resolve(__dirname, 'src/store'),
        '@services': resolve(__dirname, 'src/services'),
        '@shared': resolve(__dirname, '../packages/common/src'),
        '@src': resolve(__dirname, 'src')
      }
    },
    plugins: [react()],
    build: {
      outDir: 'dist/renderer',
      sourcemap: true
    }
  }
});
