import { composeScene } from './landscape/compose';

// Composing takes most of a second, so it runs here and the page stays responsive.
self.onmessage = (e: MessageEvent<{ id: number; seed: string }>) => {
  const { id, seed } = e.data;
  const scene = composeScene(seed);
  self.postMessage({ id, scene }, { transfer: [scene.wash.data.buffer, scene.occ.data.buffer] });
};
