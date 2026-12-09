/*
 * Export Reel: MediaRecorder on the canvas while the 20 s take plays at 1080 × 1920.
 * Chrome writes WebM without a duration, so players can't show a length or seek;
 * once the recording ends the Duration element is written into the file's Info.
 */
export interface ReelSupport {
  mime: string;
}

export type ReelResult = { ok: true; blob: Blob; seconds: number } | { ok: false; reason: 'cancelled' | 'hidden' | 'error' };

export interface ReelJob {
  /** Stop and keep the file (the take ran to its end). */
  finish(): void;
  /** Stop and throw the recording away. */
  cancel(reason?: 'cancelled' | 'hidden'): void;
  done: Promise<ReelResult>;
}

const TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

export function reelSupport(): ReelSupport | null {
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') return null;
  for (const mime of TYPES) if (MediaRecorder.isTypeSupported(mime)) return { mime };
  return null;
}

export function exportReel(canvas: HTMLCanvasElement, support: ReelSupport, bitsPerSecond = 16_000_000): ReelJob {
  // No frame rate: every drawn frame is captured. With captureStream(60) Chrome samples on a
  // main-thread timer, and each time that timer runs late a drawn frame is skipped (up to one
  // in six in the gate's runs).
  const stream = canvas.captureStream();
  const release = () => {
    for (const t of stream.getTracks()) t.stop();
  };
  let rec: MediaRecorder;
  try {
    rec = new MediaRecorder(stream, { mimeType: support.mime, videoBitsPerSecond: bitsPerSecond });
  } catch (err) {
    release();
    throw err;
  }
  const chunks: Blob[] = [];
  let failure: 'cancelled' | 'hidden' | 'error' | null = null;
  const t0 = performance.now();
  let t1 = 0;
  rec.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  const done = new Promise<ReelResult>((resolve) => {
    rec.onstop = async () => {
      release();
      if (failure) {
        resolve({ ok: false, reason: failure });
        return;
      }
      const seconds = ((t1 || performance.now()) - t0) / 1000;
      const raw = new Blob(chunks, { type: 'video/webm' });
      try {
        const fixed = setWebmDuration(new Uint8Array(await raw.arrayBuffer()), seconds * 1000);
        resolve({ ok: true, blob: fixed ? new Blob([fixed], { type: 'video/webm' }) : raw, seconds });
      } catch {
        resolve({ ok: true, blob: raw, seconds });
      }
    };
    rec.onerror = () => {
      failure = 'error';
      if (rec.state !== 'inactive') rec.stop();
    };
  });
  try {
    rec.start(1000);
  } catch (err) {
    release();
    throw err;
  }
  const stop = () => {
    if (rec.state !== 'inactive') {
      t1 = performance.now();
      rec.stop();
    }
  };
  return {
    finish: stop,
    cancel(reason = 'cancelled') {
      failure ??= reason;
      stop();
    },
    done,
  };
}

/*
 * A minimal EBML edit: find Segment → Info and give it a Duration (float64, in
 * TimecodeScale units, which MediaRecorder leaves at the default of 1 ms). Returns null
 * when the file isn't laid out as expected, and the caller keeps the original.
 */
const ID_SEGMENT = 0x18538067;
const ID_INFO = 0x1549a966;
const ID_DURATION = 0x4489;
const ID_TIMECODE_SCALE = 0x2ad7b1;
const ID_SEEK_HEAD = 0x114d9b74;

function readId(b: Uint8Array, at: number): { id: number; len: number } | null {
  const first = b[at];
  if (first === undefined) return null;
  let len = 1;
  while (len <= 4 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 4) return null;
  let id = 0;
  for (let i = 0; i < len; i++) id = id * 256 + b[at + i];
  return { id, len };
}

function readSize(b: Uint8Array, at: number): { size: number; len: number; unknown: boolean } | null {
  const first = b[at];
  if (first === undefined) return null;
  let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 8) return null;
  let size = first & (0xff >> len);
  let allOnes = size === 0xff >> len;
  for (let i = 1; i < len; i++) {
    size = size * 256 + b[at + i];
    if (b[at + i] !== 0xff) allOnes = false;
  }
  return { size, len, unknown: allOnes };
}

function writeSize(size: number, len: number): Uint8Array {
  const out = new Uint8Array(len);
  let v = size;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = v & 0xff;
    v = Math.floor(v / 256);
  }
  out[0] |= 0x80 >> (len - 1);
  return out;
}

export function setWebmDuration(b: Uint8Array<ArrayBuffer>, durationMs: number): Uint8Array<ArrayBuffer> | null {
  // EBML header, then the Segment.
  const h = readId(b, 0);
  if (!h || h.id !== 0x1a45dfa3) return null;
  const hs = readSize(b, h.len);
  if (!hs) return null;
  let at = h.len + hs.len + hs.size;
  const seg = readId(b, at);
  if (!seg || seg.id !== ID_SEGMENT) return null;
  const ss = readSize(b, at + seg.len);
  if (!ss) return null;
  const segBody = at + seg.len + ss.len;
  const segEnd = ss.unknown ? b.length : Math.min(b.length, segBody + ss.size);
  at = segBody;
  while (at < segEnd) {
    const id = readId(b, at);
    if (!id) return null;
    const sz = readSize(b, at + id.len);
    if (!sz || sz.unknown) return null;
    const body = at + id.len + sz.len;
    // Inserting bytes would move whatever a seek index points at; MediaRecorder writes none.
    if (id.id === ID_SEEK_HEAD) return null;
    if (id.id === ID_INFO) {
      let scale = 1_000_000;
      let p = body;
      while (p < body + sz.size) {
        const cid = readId(b, p);
        const cs = cid && readSize(b, p + cid.len);
        if (!cid || !cs) return null;
        const cbody = p + cid.len + cs.len;
        if (cid.id === ID_DURATION) {
          // Already there: overwrite it in place if it's a float64.
          if (cs.size !== 8) return null;
          const out = b.slice();
          new DataView(out.buffer).setFloat64(cbody, (durationMs * 1_000_000) / scale);
          return out;
        }
        if (cid.id === ID_TIMECODE_SCALE) {
          scale = 0;
          for (let i = 0; i < cs.size; i++) scale = scale * 256 + b[cbody + i];
        }
        p = cbody + cs.size;
      }
      const el = new Uint8Array(11);
      el[0] = 0x44;
      el[1] = 0x89;
      el[2] = 0x88; // size 8, one byte
      new DataView(el.buffer).setFloat64(3, (durationMs * 1_000_000) / scale);
      const newSize = sz.size + el.length;
      if (newSize >= 2 ** (7 * sz.len) - 1) return null;
      const out = new Uint8Array(b.length + el.length);
      out.set(b.subarray(0, at + id.len), 0);
      if (!ss.unknown) {
        if (ss.size + el.length >= 2 ** (7 * ss.len) - 1) return null;
        out.set(writeSize(ss.size + el.length, ss.len), segBody - ss.len);
      }
      out.set(writeSize(newSize, sz.len), at + id.len);
      out.set(b.subarray(body, body + sz.size), body);
      out.set(el, body + sz.size);
      out.set(b.subarray(body + sz.size), body + sz.size + el.length);
      return out;
    }
    at = body + sz.size;
  }
  return null;
}
