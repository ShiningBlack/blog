import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import { shikiBaziTransformer } from './src/utils/remark-bazi.mjs';

export default defineConfig({
  site: 'https://www.shiningblack.xyz',
  output: 'static',
  trailingSlash: 'ignore',
  prefetch: {
    prefetchAll: true,
    defaultStrategy: 'viewport',
  },
  integrations: [
    sitemap({
      filter: (page) => !page.includes('/admin'),
    }),
  ],
  markdown: {
    shikiConfig: {
      langs: [
        {
          name: 'bazi',
          scopeName: 'source.bazi',
          patterns: [],
        },
      ],
      transformers: [shikiBaziTransformer()],
      themes: {
        light: 'github-light',
        dark: 'github-dark',
      },
    },
  },
  vite: {
    plugins: [tailwindcss()],
  },
});
