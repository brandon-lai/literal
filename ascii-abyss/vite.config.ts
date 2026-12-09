import { defineConfig } from 'vite';

export default defineConfig(({ command, isPreview }) => ({
  // Served at /abyss/ on the site, so the build and `npm run preview` of it use that path.
  base: command === 'build' || isPreview ? '/abyss/' : '/',
  server: { port: 5230, strictPort: true },
  preview: { port: 5231, strictPort: true },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
}));
