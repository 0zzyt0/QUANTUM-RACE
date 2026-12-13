/** GLSL snippets. Original code; value noise + fBm, no third-party shader sources. */

export const NOISE = /* glsl */ `
float qrHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float qrNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(qrHash(i), qrHash(i + vec3(1, 0, 0)), f.x),
        mix(qrHash(i + vec3(0, 1, 0)), qrHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(qrHash(i + vec3(0, 0, 1)), qrHash(i + vec3(1, 0, 1)), f.x),
        mix(qrHash(i + vec3(0, 1, 1)), qrHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float qrFbm(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 5; i++) {
    s += a * qrNoise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}
`;

export const SUN_VERTEX = /* glsl */ `
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vView;
void main() {
  vPos = position;
  vNormal = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}
`;

export const SUN_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
varying vec3 vPos;
varying vec3 vNormal;
varying vec3 vView;
${NOISE}
void main() {
  vec3 p = normalize(vPos) * 3.0;
  float n = qrFbm(p + vec3(0.0, 0.0, uTime * 0.08));
  float cells = qrFbm(p * 2.7 - vec3(uTime * 0.05));
  float heat = clamp(n * 0.75 + cells * 0.45, 0.0, 1.0);
  vec3 deep = vec3(0.85, 0.18, 0.02);
  vec3 hot = vec3(1.0, 0.62, 0.12);
  vec3 white = vec3(1.0, 0.95, 0.8);
  vec3 col = mix(deep, hot, smoothstep(0.25, 0.65, heat));
  col = mix(col, white, smoothstep(0.7, 0.95, heat));
  float rim = pow(1.0 - max(dot(vNormal, vView), 0.0), 2.5);
  col += vec3(1.0, 0.45, 0.1) * rim * 1.5;
  gl_FragColor = vec4(col * (0.9 + uIntensity * 0.7), 1.0);
}
`;

export const STORM_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const STORM_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
uniform float uLayer;
varying vec2 vUv;
${NOISE}
void main() {
  vec2 c = vUv - 0.5;
  float r = length(c) * 2.0;
  float a = atan(c.y, c.x);
  vec3 q = vec3(c * 5.0, uTime * 0.25 + uLayer * 3.1);
  float f = qrFbm(q + qrFbm(q * 1.7 + vec3(uTime * 0.1)) * 1.6);
  float tendrils = qrFbm(vec3(a * 3.0, r * 4.0 - uTime * 0.6, uLayer));
  float body = smoothstep(1.0, 0.25, r) * (0.45 + f * 0.9);
  body += smoothstep(0.55, 1.0, tendrils) * smoothstep(1.0, 0.5, r) * 0.8;
  vec3 col = mix(vec3(0.75, 0.08, 0.05), vec3(1.0, 0.55, 0.12), smoothstep(0.35, 0.8, f));
  col = mix(col, vec3(1.0, 0.2, 0.55), smoothstep(0.7, 1.0, tendrils) * 0.5);
  float alpha = clamp(body * (0.3 + uIntensity * 0.5), 0.0, 1.0) * (0.55 - uLayer * 0.12);
  gl_FragColor = vec4(col * (0.75 + uIntensity * 0.5), alpha);
}
`;

export const PORTAL_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uFlash;
varying vec2 vUv;
${NOISE}
void main() {
  vec2 c = vUv - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;
  float a = atan(c.y, c.x);
  float swirl = sin(a * 6.0 + r * 14.0 - uTime * 3.5) * 0.5 + 0.5;
  float n = qrFbm(vec3(c * 6.0, uTime * 0.4));
  vec3 col = mix(vec3(0.0, 0.85, 1.0), vec3(0.55, 0.36, 0.96), swirl);
  float glow = smoothstep(1.0, 0.0, r) * (0.35 + 0.65 * n) + smoothstep(0.75, 1.0, r) * 0.8;
  gl_FragColor = vec4(col * (0.6 + uFlash * 2.5), clamp(glow * (0.4 + uFlash * 0.6), 0.0, 1.0));
}
`;

export const NEBULA_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const NEBULA_FRAGMENT = /* glsl */ `
varying vec3 vDir;
${NOISE}
void main() {
  float n = qrFbm(vDir * 2.2);
  float m = qrFbm(vDir * 4.5 + vec3(7.0));
  vec3 base = vec3(0.012, 0.03, 0.06);
  vec3 purple = vec3(0.32, 0.14, 0.55) * smoothstep(0.45, 0.85, n);
  vec3 cyan = vec3(0.0, 0.38, 0.5) * smoothstep(0.55, 0.9, m) * 0.6;
  gl_FragColor = vec4(base + (purple + cyan) * 0.55, 1.0);
}
`;

export const POINTS_VERTEX = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
varying float vAlpha;
varying vec3 vColor;
uniform float uScale;
void main() {
  vAlpha = aAlpha;
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / max(-mv.z, 0.1);
  gl_Position = projectionMatrix * mv;
}
`;

export const POINTS_FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 tex = texture2D(uMap, gl_PointCoord);
  gl_FragColor = vec4(vColor * tex.rgb, tex.a * vAlpha);
}
`;
