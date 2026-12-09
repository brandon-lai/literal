// Builds the deployable site in dist/:
//   dist/index.html, dist/404.html and shared files   from site/
//   dist/<path>/                                       each web demo's own Vite build
// Each demo stays its own app (npm run dev in its folder); this only assembles them.
import { execSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';

const DEMOS = [
  { dir: 'ink-and-characters', path: 'ink' },
  { dir: 'ascii-abyss', path: 'abyss' },
];

rmSync('dist', { recursive: true, force: true });
cpSync('site', 'dist', { recursive: true });
for (const { dir, path } of DEMOS) {
  if (!existsSync(`${dir}/node_modules`)) execSync('npm ci', { cwd: dir, stdio: 'inherit' });
  execSync('npm run build', { cwd: dir, stdio: 'inherit' });
  cpSync(`${dir}/dist`, `dist/${path}`, { recursive: true });
}
console.log(`site: dist/ with ${DEMOS.map((d) => `/${d.path}/`).join(', ')}`);
