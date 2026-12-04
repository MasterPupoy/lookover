import { defineConfig } from 'electron-vite'
import { resolve } from 'node:path'
import { productName } from './package.json'

export default defineConfig({
  main: {},
  preload: {
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/preload/index.ts'),
          guest: resolve('src/preload/guest.ts')
        },
        output: { format: 'cjs', entryFileNames: '[name].cjs' }
      }
    }
  },
  renderer: {
    plugins: [{
      name: 'app-name',
      transformIndexHtml: html => html.replaceAll('%APP_NAME%', productName)
    }]
  }
})
