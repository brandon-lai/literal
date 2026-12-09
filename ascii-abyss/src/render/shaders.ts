/*
 * The cloud's glyphs. Each instance is one glyph on the ray from its origin (the key camera)
 * through its cell. The vertex shader slides it along that ray (idle drift), sizes it in
 * proportion to its depth, and builds the quad on the current camera's right and up axes.
 * From the key camera those axes are the key camera's own, so every quad covers exactly
 * its cell whatever its depth: the picture is pixel-exact there and drift can't move it.
 */
export const cloudVertex = /* glsl */ `
in vec3 aOrigin;
in vec3 aRay;
in vec4 aMotion;
in float aGlyph;
in vec3 aColor;

uniform float uTime;
uniform float uTake;
uniform vec2 uHalf;
uniform vec3 uRight;
uniform vec3 uUp;
uniform float uFogRel;
uniform float uFogAbs;
uniform float uFogStart;
uniform float uAlign;
uniform float uPxPerUnit;
uniform float uBigPx;
uniform float uGain;
uniform float uArrive;

uniform vec2 uAtlasSize;
uniform float uGrid;
uniform vec2 uPitch;
uniform vec4 uBox;

out vec2 vUv;
out vec3 vColor;
out vec4 vClip;

void main() {
  float inv = aMotion.x + aMotion.y * sin(6.28318530718 * aMotion.z * uTime / uTake + aMotion.w);
  // A new picture arrives out of the abyss: every glyph slides in along its own ray.
  inv = mix(inv * 0.3, inv, uArrive);
  float z = 1.0 / inv;
  vec3 center = aOrigin + aRay * z;
  vec2 halfSize = uHalf * z;
  vec3 p = center + uRight * (position.x * halfSize.x) + uUp * (position.y * halfSize.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);

  // Fog has two parts. The relative part is measured against where the glyph sits for the
  // key camera, so it is exactly 1 there. The abyss part is plain distance fog, lifted as
  // the camera aligns, so the far glyphs fade in the chaos and the picture is whole at the key.
  float dist = length(center - cameraPosition);
  float keyDist = z * length(aRay);
  float fog = exp(-uFogRel * max(0.0, dist - keyDist));
  fog *= mix(exp(-uFogAbs * max(0.0, dist - uFogStart)), 1.0, uAlign);
  // Glyphs that pass close enough to fill the screen fade out instead of flashing.
  float depth = -(viewMatrix * vec4(center, 1.0)).z;
  float px = 2.0 * halfSize.y / max(depth, 1e-3) * uPxPerUnit;
  float big = 1.0 - smoothstep(uBigPx, uBigPx * 3.0, px);
  big *= smoothstep(0.05, 0.4, depth);
  vColor = aColor * (fog * big * uGain * uArrive);
  if (max(vColor.r, max(vColor.g, vColor.b)) < 1e-5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  float col = mod(aGlyph, uGrid);
  float row = floor(aGlyph / uGrid);
  vec2 local = position.xy * 0.5 + 0.5;
  vec2 texel = vec2(col, row) * uPitch + uBox.xy + vec2(local.x, 1.0 - local.y) * uBox.zw;
  vUv = texel / uAtlasSize;
  // The atlas cell this glyph owns, so a box that reaches past it samples nothing.
  vClip = vec4(vec2(col, row) * uPitch, vec2(col + 1.0, row + 1.0) * uPitch) / uAtlasSize.xyxy;
}
`;

export const glyphFragment = /* glsl */ `
uniform sampler2D uAtlas;
uniform float uPxRange;
uniform vec2 uAtlasSize;

in vec2 vUv;
in vec3 vColor;
in vec4 vClip;

float median(vec3 v) {
  return max(min(v.r, v.g), min(max(v.r, v.g), v.b));
}

void main() {
  vec2 inside2 = step(vClip.xy, vUv) * step(vUv, vClip.zw);
  float sd = median(texture(uAtlas, vUv).rgb);
  vec2 unitRange = vec2(uPxRange) / uAtlasSize;
  vec2 screenTexSize = vec2(1.0) / fwidth(vUv);
  float spr = max(0.5 * dot(unitRange, screenTexSize), 1.0);
  float a = clamp(spr * (sd - 0.5) + 0.5, 0.0, 1.0) * inside2.x * inside2.y;
  if (a <= 0.0) discard;
  gl_FragColor = vec4(vColor * a, 1.0);
}
`;

/*
 * Strays belong to no picture. Each flies a closed loop through the void (whole cycles per
 * take, so the take still loops), and they fade out as the camera locks onto the key view.
 */
export const strayVertex = /* glsl */ `
in vec3 aCenter;
in vec3 aRadius;
in vec3 aFreq;
in vec3 aPhase;
in float aSize;
in float aGlyph;
in vec3 aColor;

uniform float uTime;
uniform float uTake;
uniform vec3 uRight;
uniform vec3 uUp;
uniform float uFogAbs;
uniform float uFogStart;
uniform float uPxPerUnit;
uniform float uBigPx;
uniform float uStray;
uniform float uCellAspect;

uniform vec2 uAtlasSize;
uniform float uGrid;
uniform vec2 uPitch;
uniform vec4 uBox;

out vec2 vUv;
out vec3 vColor;
out vec4 vClip;

void main() {
  vec3 center = aCenter + aRadius * sin(6.28318530718 * aFreq * uTime / uTake + aPhase);
  vec2 halfSize = vec2(aSize * 0.5 * uCellAspect, aSize * 0.5);
  vec3 p = center + uRight * (position.x * halfSize.x) + uUp * (position.y * halfSize.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);

  float dist = length(center - cameraPosition);
  float fog = exp(-uFogAbs * max(0.0, dist - uFogStart));
  float depth = -(viewMatrix * vec4(center, 1.0)).z;
  float px = 2.0 * halfSize.y / max(depth, 1e-3) * uPxPerUnit;
  float big = 1.0 - smoothstep(uBigPx, uBigPx * 3.0, px);
  big *= smoothstep(0.05, 0.4, depth);
  vColor = aColor * (fog * big * uStray);
  if (max(vColor.r, max(vColor.g, vColor.b)) < 1e-5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  float col = mod(aGlyph, uGrid);
  float row = floor(aGlyph / uGrid);
  vec2 local = position.xy * 0.5 + 0.5;
  vec2 texel = vec2(col, row) * uPitch + uBox.xy + vec2(local.x, 1.0 - local.y) * uBox.zw;
  vUv = texel / uAtlasSize;
  vClip = vec4(vec2(col, row) * uPitch, vec2(col + 1.0, row + 1.0) * uPitch) / uAtlasSize.xyxy;
}
`;
