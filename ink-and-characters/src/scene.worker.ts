import { composeScene } from './landscape/compose';
import { packScene, transfers } from './render/packed';

// Composing takes most of a second, so it runs here and the page stays responsive. The
// scene goes back packed into typed arrays that move rather than copy (see Packed).
self.onmessage = (e: MessageEvent<{ id: number; seed: string }>) => {
  const { id, seed } = e.data;
  const scene = packScene(composeScene(seed));
  self.postMessage({ id, scene }, { transfer: transfers(scene) });
};
