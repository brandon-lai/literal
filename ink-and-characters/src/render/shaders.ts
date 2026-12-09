import { BLEED_GAIN } from '../landscape/brush';
import { FALL_SAMPLES, H } from '../landscape/types';

/*
 * Shared GLSL. The hash is the PCG integer hash from Jarzynski and Olano, "Hash
 * Functions for GPU Rendering" (JCGT 2020); the value noise and everything else are
 * written for this piece.
 */
const COMMON = /* glsl */ `
uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float hash2(ivec2 p, uint salt) {
  return float(pcg(uint(p.x) + pcg(uint(p.y) + salt))) * (1.0 / 4294967295.0);
}
// Value noise in [-0.5, 0.5], zero mean, smooth between lattice points.
float vnoise(vec2 p, uint salt) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  ivec2 c = ivec2(i);
  float a = hash2(c, salt);
  float b = hash2(c + ivec2(1, 0), salt);
  float d = hash2(c + ivec2(0, 1), salt);
  float e = hash2(c + ivec2(1, 1), salt);
  return mix(mix(a, b, u.x), mix(d, e, u.x), u.y) - 0.5;
}
`;

/* ----------------------------------------------------------------- glyphs */

export const GLYPH_VS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aPos;   // x, y, size, rotation
layout(location = 2) in vec4 aP;     // motion parameters, see landscape/anim.ts
layout(location = 3) in vec4 aLook;  // tone, blur, bleed, birth
layout(location = 4) in vec4 aKind;  // atlas layer, motion, paint, depth

precision highp sampler2D;
uniform sampler2D uOcc;  // depth of the frontmost form, 0 farthest to 1 nearest
uniform vec2 uCenter;
uniform float uScale;
uniform vec2 uViewport;
uniform float uZoom;
uniform float uTime;
uniform float uBloom;
// 1 lets the falls' characters deepen up close; the tone gate measures the rest with 0.
uniform float uDeepen;
uniform float uFallX[${FALL_SAMPLES}];
uniform vec2 uFallY;
uniform vec3 uShimmer;
uniform int uHover;
uniform vec2 uSeal;      // stamp opacity, stamp scale
uniform float uCellScale;
uniform float uEmTexels;

out vec2 vUv;
out vec2 vWorld;
flat out vec3 vLayers;   // layer a, layer b, crossfade
flat out vec4 vShade;    // em in px, mip level, opacity, bleed
flat out vec4 vMisc;     // wetness, blur in px, paint, hovered

const float TAU = 6.283185307179586;

float wrapf(float v, float lo, float hi) {
  float s = hi - lo;
  return lo + mod(v - lo, s);
}

float fallX(float y) {
  float n = float(${FALL_SAMPLES - 1});
  float u = clamp((y - uFallY.x) / (uFallY.y - uFallY.x) * n, 0.0, n);
  int i = int(min(n - 1.0, floor(u)));
  return mix(uFallX[i], uFallX[i + 1], u - float(i));
}

void main() {
  float x = aPos.x;
  float y = aPos.y;
  float size = aPos.z;
  float rot = aPos.w;
  int motion = int(aKind.y + 0.5);
  int paint = int(aKind.z + 0.5);
  float alpha = 1.0;
  float layerA = aKind.x;
  float layerB = aKind.x;
  float fade = 0.0;

  if (motion == 1) {
    x = wrapf(x + aP.x * uTime, aP.y, aP.z);
    alpha = smoothstep(aP.y, aP.y + 0.06, x) * (1.0 - smoothstep(aP.z - 0.06, aP.z, x));
    y += 0.0018 * sin(uTime * 0.37 + aP.w);
  } else if (motion == 2) {
    float ny = aP.y + wrapf(y - aP.y + aP.x * uTime, 0.0, aP.z - aP.y);
    if (aP.w > 0.5) x += fallX(ny) - fallX(y);
    y = ny;
    alpha = smoothstep(aP.y, aP.y + 0.02, y) * (1.0 - smoothstep(aP.z - 0.03, aP.z, y));
  } else if (motion == 3) {
    float u = aP.x * 3.0 + uTime * aP.y;
    float i = floor(u);
    float a = mod(i, 3.0);
    float b = mod(a + 1.0, 3.0);
    layerA = a < 0.5 ? uShimmer.x : (a < 1.5 ? uShimmer.y : uShimmer.z);
    layerB = b < 0.5 ? uShimmer.x : (b < 1.5 ? uShimmer.y : uShimmer.z);
    fade = smoothstep(0.65, 1.0, u - i);
  } else if (motion == 4) {
    float w = TAU * aP.y * uTime + aP.z;
    y += aP.x * sin(w);
    rot += aP.w * sin(w + 0.9);
  } else if (motion == 5) {
    x = wrapf(x + aP.x * uTime, -0.05, 1.05);
    y += aP.y * sin(aP.z * uTime + aP.w);
  }
  // Anything that moves goes behind whatever nearer form it passes: mist behind a bank,
  // birds behind the peak. Static glyphs were only ever placed where nothing hides them.
  if (motion == 1 || motion == 2 || motion == 4 || motion == 5) {
    float front = texture(uOcc, vec2(x, y / ${H.toFixed(6)})).r;
    alpha *= 1.0 - smoothstep(0.004, 0.012, front - aKind.w);
  }

  float birth = aLook.w;
  float landed = paint == 2 ? uSeal.x : smoothstep(birth, birth + 0.45, uBloom);
  float wet = paint == 2 ? 0.0 : 1.0 - smoothstep(birth, birth + 1.6, uBloom);
  if (paint == 2) size *= uSeal.y;

  float emPx = size * uScale;
  // Atmospheric softening is a full-view effect; it fades as you zoom so close-ups stay crisp.
  float blurPx = min(1.5, aLook.y * pow(max(uZoom, 1.0), -0.75));

  // Pad the quad on every side by the reach of the filter, a pixel plus any softening (the
  // UVs extrapolate into the cell's empty margin), so the filtered edge of a glyph a few
  // pixels across is never clipped, which would lighten small glyphs as they shrink.
  float cellPx = max(size * uCellScale * uScale, 0.001);
  float pad = (cellPx + 2.0 * max(1.0, 0.5 * (1.0 + blurPx))) / cellPx;
  vec2 c = aCorner * size * uCellScale * pad;
  float cr = cos(rot);
  float sr = sin(rot);
  vec2 w = vec2(x, y) + vec2(c.x * cr - c.y * sr, c.x * sr + c.y * cr);
  vec2 px = (w - uCenter) * uScale + 0.5 * uViewport;
  gl_Position = vec4(px.x / uViewport.x * 2.0 - 1.0, 1.0 - px.y / uViewport.y * 2.0, 0.0, 1.0);

  float lod = max(0.0, log2(uEmTexels / max(emPx, 0.001))) + log2(1.0 + blurPx);
  bool hovered = gl_InstanceID == uHover;
  float tone = aLook.x;
  // From afar the falls are bare paper, their 瀑 and 泉 so pale they only tint it; the ink
  // deepens as the camera comes close enough to read them.
  if (motion == 2) tone = mix(tone, min(0.75, 0.22 + 3.2 * tone), smoothstep(7.0, 26.0, emPx) * uDeepen);
  float opacity = tone * alpha * landed;
  if (hovered) opacity = max(opacity, 0.9 * alpha);

  vUv = aCorner * pad + 0.5;
  vWorld = w;
  vLayers = vec3(layerA, layerB, fade);
  vShade = vec4(emPx, lod, opacity, aLook.z);
  vMisc = vec4(wet, blurPx, float(paint), hovered ? 1.0 : 0.0);
}
`;

export const GLYPH_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;

uniform sampler2DArray uMsdf;
uniform sampler2DArray uCover;
uniform vec3 uInk;
uniform vec3 uPaper;
uniform vec3 uCinnabar;
uniform float uPxRange;
uniform float uEmTexels;
uniform float uCellScale;
uniform float uScale;

in vec2 vUv;
in vec2 vWorld;
flat in vec3 vLayers;
flat in vec4 vShade;
flat in vec4 vMisc;
out vec4 outColor;

${COMMON}

// Coverage from the distance field, antialiased over one pixel plus any softening.
float field(float layer, float emPx, float blurPx) {
  vec3 s = texture(uMsdf, vec3(vUv, layer)).rgb;
  float sd = max(min(s.r, s.g), min(max(s.r, s.g), s.b)) - 0.5;
  float px = sd * uPxRange * emPx / uEmTexels;
  return clamp(px / (1.0 + blurPx) + 0.5, 0.0, 1.0);
}

void main() {
  float emPx = vShade.x;
  float lod = vShade.y;
  float opacity = vShade.z;
  if (opacity <= 0.002) discard;
  // Ink stays on the paper; a form that runs off the edge is cut by it, not drawn on the mount.
  if (vWorld.x < 0.0 || vWorld.x > 1.0 || vWorld.y < 0.0 || vWorld.y > ${H.toFixed(6)}) discard;
  float wet = vMisc.x;
  float blurPx = vMisc.y;
  int paint = int(vMisc.z + 0.5);

  // Far away the mipmapped exact coverage keeps the tone right; close up the distance
  // field keeps corners sharp. Both agree on the ink's area, so the handover is invisible.
  float sharp = smoothstep(56.0, 88.0, emPx);
  // Past the cell's edge a clamped sample repeats the edge texel, and once the glyph is a
  // few pixels across that texel holds ink. Weight the sample by how much of the pixel's
  // footprint lies on the cell, so the glyph keeps the same amount of ink at any size.
  float foot = (1.0 + blurPx) / max(emPx * uCellScale, 0.001);
  vec2 on = clamp((min(vUv + 0.5 * foot, 1.0) - max(vUv - 0.5 * foot, 0.0)) / foot, 0.0, 1.0);
  float onCell = on.x * on.y;
  vec3 a = textureLod(uCover, vec3(vUv, vLayers.x), lod).rgb * onCell;
  vec3 b = vLayers.z > 0.0 ? textureLod(uCover, vec3(vUv, vLayers.y), lod).rgb * onCell : a;
  float covA = a.r;
  float covB = b.r;
  if (sharp > 0.0) {
    covA = mix(covA, field(vLayers.x, emPx, blurPx), sharp);
    if (vLayers.z > 0.0) covB = mix(covB, field(vLayers.y, emPx, blurPx), sharp);
  }
  float cov = mix(covA, covB, vLayers.z);
  vec3 halo = mix(a, b, vLayers.z);

  // Bleed: the glyph's own blurred shape, wider while the ink is wet, broken up by the
  // paper's fibres. The fibre texture fades to its mean once it is too fine to resolve.
  float fibreScale = 0.0016;
  float fibreMix = smoothstep(2.0, 6.0, fibreScale * uScale);
  float fibre = 1.0;
  if (fibreMix > 0.0) {
    fibre = 1.0 + 0.9 * vnoise(vWorld / fibreScale, 7u) + 0.5 * vnoise(vWorld / (fibreScale * 0.37), 11u);
    fibre = mix(1.0, fibre, fibreMix);
  }
  float spread = mix(halo.g, halo.b, wet);
  float bleed = clamp(spread * (vShade.w * ${BLEED_GAIN.toFixed(2)} + wet * 0.28) * fibre, 0.0, 1.0);
  float ink = 1.0 - (1.0 - cov) * (1.0 - bleed);
  float alpha = ink * opacity;

  vec3 col = paint == 0 ? uInk : (paint == 1 ? uPaper : uCinnabar);
  if (paint == 2) {
    // Seal paste never prints evenly.
    alpha *= 0.86 + 0.14 * (vnoise(vWorld / 0.0011, 3u) + 0.5);
  }
  if (vMisc.w > 0.5) col = uCinnabar;
  outColor = vec4(col * alpha, alpha);
}
`;

/* ------------------------------------------------------------------ paper */

// The fullscreen passes read their triangle, (-1,-1) (3,-1) (-1,3), from an attribute
// rather than gl_VertexID: Firefox on macOS emulates attribute 0, and warns, for any
// program without a per-vertex attribute.
export const FULLSCREEN_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec2 aTri;
void main() {
  gl_Position = vec4(aTri, 0.0, 1.0);
}
`;

/*
 * Xuan paper. Real structure: a felt of long bast fibres laid wet in every direction,
 * flocculated into faint clouds, with a fine tooth on the surface. Model: zero-mean
 * value-noise octaves for the formation and the tooth, plus four scales of slightly
 * bent fibres, tapering to nothing at both ends, scattered per cell. Every feature
 * lives on the painting, not the screen, and fades by its size in pixels: fibres keep a
 * half-width of at least 0.55 px and lose contrast in proportion below that, and fade
 * out again once they are more than a couple of pixels wide, when the next finer scale
 * has taken over, so up close the paper is hairlines, never sticks. Octaves vanish
 * below 2 px. Because every term has zero mean, the paper's tone is the same at every
 * zoom.
 */
export const PAPER_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

uniform vec2 uCenter;
uniform float uScale;
uniform vec2 uViewport;
uniform vec3 uPaper;
uniform vec3 uMount;
uniform float uH;
out vec4 outColor;

${COMMON}

float octave(vec2 w, float wavelength, float amp, uint salt) {
  float px = wavelength * uScale;
  if (px <= 2.0) return 0.0;
  return amp * smoothstep(2.0, 8.0, px) * vnoise(w / wavelength, salt);
}

float fibres(vec2 w, float cell, float halfWidth, float amp, uint salt) {
  float cellPx = cell * uScale;
  float hwPx = halfWidth * uScale;
  float vis = smoothstep(2.5, 7.0, cellPx) * (1.0 - smoothstep(1.1, 2.4, hwPx));
  if (vis <= 0.0) return 0.0;
  float contrast = amp * vis * min(1.0, hwPx / 0.55);
  float hw = max(hwPx, 0.55);
  // A fibre adds exactly nothing more than hw + 0.5 px from its curve, and its curve stays
  // within len of its centre along it and |bend| len across it. So a fibre whose centre is
  // farther than that, plus the margin (in cells, rounded up), is skipped: first against
  // the longest, most bent fibre, then against its own shape. Up close this is most of
  // the paper's cost, and the picture is the same.
  float m = (hw + 0.5) / cellPx * 1.001 + 0.001;
  float reach = (0.95 + m) * (0.95 + m) + (0.2375 + m) * (0.2375 + m);
  vec2 g = w / cell;
  ivec2 c = ivec2(floor(g));
  float sum = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      ivec2 k = c + ivec2(i, j);
      for (int f = 0; f < 2; f++) {
        uint s = salt + uint(f) * 101u;
        vec2 o = vec2(float(k.x) + hash2(k, s), float(k.y) + hash2(k, s + 1u));
        vec2 d = g - o;
        float d2 = dot(d, d);
        if (d2 >= reach) continue;
        float len = 0.45 + 0.5 * hash2(k, s + 3u);
        float bend = (hash2(k, s + 5u) - 0.5) * 0.5;
        float along = len + m;
        float across = abs(bend) * len + m;
        if (d2 >= along * along + across * across) continue;
        float ang = hash2(k, s + 2u) * 3.14159265;
        float sign = hash2(k, s + 4u) < 0.5 ? -1.0 : 1.0;
        vec2 dir = vec2(cos(ang), sin(ang));
        float u = dot(d, dir);
        float t = clamp(u, -len, len);
        float q = dir.x * d.y - dir.y * d.x - bend * (t * t - len * len) / len;
        float dist = length(vec2(u - t, q)) * cellPx;
        // The fibre thins out toward both ends.
        float tip = 1.0 - pow(abs(t) / len, 3.0);
        sum += sign * tip * (1.0 - smoothstep(hw - 0.5, hw + 0.5, dist));
      }
    }
  }
  return contrast * sum;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uViewport.y - gl_FragCoord.y);
  vec2 w = uCenter + (px - 0.5 * uViewport) / uScale;
  vec2 out2 = max(max(-w, w - vec2(1.0, uH)), 0.0);
  float outside = length(out2) * uScale;
  if (outside > 0.0) {
    // The mount around the painting, with a soft shadow where the paper lifts off it.
    float shade = 1.0 - 0.28 * exp(-outside / 7.0);
    outColor = vec4(uMount * shade, 1.0);
    return;
  }
  float v = 0.0;
  v += octave(w, 0.09, 0.022, 1u);
  v += octave(w, 0.033, 0.018, 2u);
  v += octave(w, 0.012, 0.014, 3u);
  v += octave(w, 0.0045, 0.012, 4u);
  v += octave(w, 0.0016, 0.012, 5u);
  v += octave(w, 0.0006, 0.010, 6u);
  v += octave(w, 0.00022, 0.008, 7u);
  v += fibres(w, 0.0042, 0.00007, 0.03, 20u);
  v += fibres(w, 0.0012, 0.000022, 0.026, 40u);
  v += fibres(w, 0.00038, 0.0000075, 0.024, 60u);
  v += fibres(w, 0.00012, 0.0000026, 0.02, 80u);
  outColor = vec4(uPaper * (1.0 + v), 1.0);
}
`;

/* ------------------------------------------------------------------- wash */

/*
 * The washes, glazed over the paper with a multiply blend. Each channel of the wash
 * texture is an amount of one pigment; the pigment's filter is mixed in by that amount.
 * Pigment settles unevenly in the paper's fibres, so the amount carries a fine
 * zero-mean granulation that fades out, like the paper's octaves, once it is smaller
 * than a few pixels. During the opening bloom a wash lands after the ink above it,
 * far forms first, timed by the depth texture.
 */
export const WASH_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

uniform vec2 uCenter;
uniform float uScale;
uniform vec2 uViewport;
uniform float uH;
uniform float uBloom;
uniform sampler2D uWash;
uniform sampler2D uOcc;
uniform vec3 uInkF;
uniform vec3 uRockF;
uniform vec3 uRockHighF;
uniform vec3 uEarthF;
uniform vec3 uCoolF;
uniform vec4 uK;
out vec4 outColor;

${COMMON}

float octave(vec2 w, float wavelength, float amp, uint salt) {
  float px = wavelength * uScale;
  return amp * smoothstep(2.0, 8.0, px) * vnoise(w / wavelength, salt);
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uViewport.y - gl_FragCoord.y);
  vec2 w = uCenter + (px - 0.5 * uViewport) / uScale;
  if (w.x < 0.0 || w.x > 1.0 || w.y < 0.0 || w.y > uH) {
    outColor = vec4(1.0);
    return;
  }
  vec2 uv = vec2(w.x, w.y / uH);
  vec4 a = texture(uWash, uv) * uK;
  float depth = texture(uOcc, uv).r;
  a *= smoothstep(0.6 + 1.8 * depth, 1.4 + 1.8 * depth, uBloom);
  a *= 1.0 + octave(w, 0.006, 0.26, 51u) + octave(w, 0.0019, 0.12, 52u);
  a = clamp(a, 0.0, 1.0);
  vec3 rock = mix(uRockHighF, uRockF, smoothstep(0.3, 0.95, w.y));
  vec3 f = mix(vec3(1.0), uInkF, a.r);
  f *= mix(vec3(1.0), rock, a.g);
  f *= mix(vec3(1.0), uEarthF, a.b);
  f *= mix(vec3(1.0), uCoolF, a.a);
  outColor = vec4(f, 1.0);
}
`;

/* ------------------------------------------------------------------- seal */

export const SEAL_VS = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uCenter;
uniform float uScale;
uniform vec2 uViewport;
uniform vec4 uSealBox;   // x, y, side, rotation
uniform float uStampScale;
layout(location = 0) in vec2 aTri;
out vec2 vQ;
out vec2 vWorld;
void main() {
  // The fullscreen triangle, covering seal-local [-1, 1]²; the border spans ±0.5.
  vec2 q = aTri;
  float side = uSealBox.z * uStampScale;
  float cr = cos(uSealBox.w);
  float sr = sin(uSealBox.w);
  vec2 l = q * side;
  vec2 w = uSealBox.xy + vec2(l.x * cr - l.y * sr, l.x * sr + l.y * cr);
  vec2 px = (w - uCenter) * uScale + 0.5 * uViewport;
  gl_Position = vec4(px.x / uViewport.x * 2.0 - 1.0, 1.0 - px.y / uViewport.y * 2.0, 0.0, 1.0);
  vQ = q;
  vWorld = w;
}
`;

/*
 * The seal's square border and the splash from stamping it. These two, with the
 * paper and the washes, are the only marks that are not characters. A carved border
 * wears unevenly, so the line wanders and chips; paste prints mottled.
 */
export const SEAL_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform vec3 uCinnabar;
uniform float uScale;
uniform vec4 uSealBox;
uniform float uStampScale;
uniform float uAlpha;
uniform float uSplash;    // 0 before impact, 1 once the droplets have landed
uniform vec4 uDrops[6];   // x, y, radius in seal units, unused
in vec2 vQ;
in vec2 vWorld;
out vec4 outColor;

${COMMON}

void main() {
  float side = uSealBox.z * uStampScale;
  float aa = 1.0 / (side * uScale);
  vec2 q = vQ;
  float lw = 0.052;
  float edge = max(abs(q.x), abs(q.y));
  float wobble = 0.012 * vnoise(q * 9.0, 31u) + 0.006 * vnoise(q * 31.0, 32u);
  float d = abs(edge - 0.5 + lw + wobble) - lw;
  float border = 1.0 - smoothstep(-aa, aa, d);
  // Chips where the stone has worn.
  border *= smoothstep(0.24, 0.3, vnoise(q * 14.0, 33u) + 0.5);
  float a = border * uAlpha;

  float drops = 0.0;
  for (int i = 0; i < 6; i++) {
    vec4 dr = uDrops[i];
    float r = dr.z * smoothstep(0.0, 1.0, uSplash);
    float dist = length(q - dr.xy) - r * (1.0 + 0.25 * vnoise(q * 40.0 + float(i) * 7.0, 34u));
    drops = max(drops, 1.0 - smoothstep(-aa, aa, dist));
  }
  a = max(a, drops * 0.85 * step(0.001, uSplash));
  a *= 0.86 + 0.14 * (vnoise(vWorld / 0.0011, 3u) + 0.5);
  if (a <= 0.002) discard;
  outColor = vec4(uCinnabar * a, a);
}
`;
