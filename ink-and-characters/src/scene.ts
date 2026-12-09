import { composeScene } from './landscape/compose';
import { packScene, type Packed } from './render/packed';

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, (s: Packed) => void>();

function getWorker(): Worker | null {
  if (worker || typeof Worker === 'undefined') return worker;
  try {
    worker = new Worker(new URL('./scene.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; scene: Packed }>) => {
      pending.get(e.data.id)?.(e.data.scene);
      pending.delete(e.data.id);
    };
    worker.onerror = () => {
      worker = null;
    };
  } catch {
    worker = null;
  }
  return worker;
}

/** Compose and pack off the main thread when a worker is available; the result is the same either way. */
export function compose(seed: string): Promise<Packed> {
  const w = getWorker();
  if (!w) return Promise.resolve(packScene(composeScene(seed)));
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    w.postMessage({ id, seed });
  });
}
