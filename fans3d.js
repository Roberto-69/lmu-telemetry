// I tifosi della vista 3D: cinque scimmie in stile "foto del gruppo" (gorilla, scimpanzé e orango vestiti da strada).
// Tutto modellato al volo: visi scolpiti con volumi fusi tra loro, pelo a strati, vestiti con pieghe, fumo colorato.
// Nessuna immagine da scaricare. Misure in metri; in locale x = di lato, y = alto, z = verso la pista.
import * as THREE from "./vendor/three.module.min.js";

const PI = Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ss = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
function hash3(x, y, z) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise3(x, y, z) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), f = (t) => t * t * (3 - 2 * t), u = f(x - X), v = f(y - Y), w = f(z - Z);
  const l = (a, b, t) => a + (b - a) * t, c = (i, j, k) => hash3(X + i, Y + j, Z + k);
  return l(l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v), l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
const fbm3 = (x, y, z) => noise3(x, y, z) * 0.6 + noise3(x * 2.1 + 5, y * 2.1, z * 2.1) * 0.28 + noise3(x * 4.3, y * 4.3 + 9, z * 4.3) * 0.12;

// ---------------------------------------------------------------- volumi: ellissoidi fusi, superficie trovata dal centro verso l'esterno
// prim: [x, y, z, rx, ry, rz, fusione] (specchiata se x ≠ 0 e "both"); fusione negativa = scava
function ell(px, py, pz, e) {
  const x = px - e[0], y = py - e[1], z = pz - e[2];
  const a = x / e[3], b = y / e[4], c = z / e[5], k0 = Math.sqrt(a * a + b * b + c * c);
  const d = x / (e[3] * e[3]), f = y / (e[4] * e[4]), g = z / (e[5] * e[5]), k1 = Math.sqrt(d * d + f * f + g * g);
  return k1 < 1e-6 ? -Math.min(e[3], e[4], e[5]) : (k0 * (k0 - 1)) / k1;
}
const field = (prims) => {
  const P = prims.flatMap((p) => (p[0] ? [p, [-p[0], ...p.slice(1)]] : [p]));
  return (x, y, z) => {
    let d = 1e3;
    for (const p of P) {
      const e = ell(x, y, z, p), k = Math.abs(p[6]);
      if (p[6] > 0) { const h = clamp(0.5 + (0.5 * (d - e)) / k, 0, 1); d = mix(d, e, h) - k * h * (1 - h); }
      else { const h = clamp(0.5 - (0.5 * (d + e)) / k, 0, 1); d = mix(d, -e, h) + k * h * (1 - h); }
    }
    return d;
  };
};
/** superficie a stella attorno a C; shape(x,y,z) → spostamento verso fuori; look(x,y,z) → { c: [r,g,b], f: lunghezza del pelo } */
function sculpt(F, C, R, nu, nv, pow, shape, look) {
  const pos = [], col = [], fur = [], ix = [];
  const vert = (dx, dy, dz) => {
    let r = R;
    for (let k = 0; k < 40; k++) { const d = F(C[0] + dx * r, C[1] + dy * r, C[2] + dz * r); if (Math.abs(d) < R * 0.0006) break; r -= d * 0.85; if (r < 0.01) { r = 0.01; break; } }
    let x = C[0] + dx * r, y = C[1] + dy * r, z = C[2] + dz * r;
    const l = look(x, y, z);
    r += shape ? shape(x, y, z) : 0;
    pos.push(C[0] + dx * r, C[1] + dy * r, C[2] + dz * r);
    col.push(l.c[0], l.c[1], l.c[2]);
    fur.push(l.f || 0);
  };
  vert(0, 0, 1); // il polo è davanti: i punti sono più fitti sul viso
  for (let i = 1; i < nu; i++) {
    const t = PI * Math.pow(i / nu, pow), s = Math.sin(t), c = Math.cos(t);
    for (let j = 0; j < nv; j++) { const a = (j / nv) * 2 * PI; vert(s * Math.cos(a), s * Math.sin(a), c); }
  }
  vert(0, 0, -1);
  const id = (i, j) => (i === 0 ? 0 : i === nu ? 1 + (nu - 1) * nv : 1 + (i - 1) * nv + (j % nv));
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    if (i < nu - 1) ix.push(id(i, j), id(i + 1, j), id(i + 1, j + 1));
    if (i > 0) ix.push(id(i, j), id(i + 1, j + 1), id(i, j + 1));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("furL", new THREE.Float32BufferAttribute(fur, 1));
  g.setIndex(ix);
  g.computeVertexNormals();
  return g;
}
// tubo con raggio e colore variabili (braccia, gambe)
function sweep(pts, rad, color, nu = 40, nv = 20) {
  const cv = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
  const fr = cv.computeFrenetFrames(nu, false), pos = [], col = [], ix = [], v = new THREE.Vector3();
  for (let i = 0; i <= nu; i++) {
    const t = i / nu, c = cv.getPointAt(t);
    for (let j = 0; j < nv; j++) {
      const a = (j / nv) * 2 * PI;
      v.copy(fr.normals[i]).multiplyScalar(Math.cos(a)).addScaledVector(fr.binormals[i], Math.sin(a));
      const r = rad(t, c.x + v.x * 0.07, c.y + v.y * 0.07, c.z + v.z * 0.07);
      const x = c.x + v.x * r, y = c.y + v.y * r, z = c.z + v.z * r, k = color(t, x, y, z);
      pos.push(x, y, z); col.push(k[0], k[1], k[2]);
    }
  }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = i * nv + j, b = i * nv + ((j + 1) % nv); ix.push(a, b, b + nv, a, b + nv, a + nv); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(ix);
  g.computeVertexNormals();
  return g;
}

const rgb = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const mixC = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const mulC = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const camo = (cols) => {
  const C = cols.map(rgb);
  return (x, y, z) => {
    const a = noise3(x * 13 + 3, y * 17, z * 13) * 0.7 + noise3(x * 29, y * 34, z * 29 + 4) * 0.3, b = noise3(x * 15 + 40, y * 19 + 7, z * 15) * 0.7 + noise3(x * 31 + 9, y * 33, z * 31) * 0.3;
    return a > 0.6 ? C[1] : b > 0.6 ? C[2] : b < 0.36 ? C[3] : C[0];
  };
};
const plain = (h) => { const c = rgb(h); return (x, y, z) => mulC(c, 0.9 + 0.2 * noise3(x * 60, y * 60, z * 60)); };
const fold = (x, y, z) => -Math.abs(noise3(x * 9 + 2, y * 15, z * 9) - 0.5) * 0.034 + (noise3(x * 22, y * 30, z * 22) - 0.5) * 0.008;

// unisce geometrie con i colori per vertice
function join(list) {
  const p = [], q = [], c = [];
  for (const [g0, color] of list) {
    const g = g0.index ? g0.toNonIndexed() : g0, a = g.attributes.position.array, b = g.attributes.normal.array, own = g.attributes.color, k = color != null ? rgb(color) : null;
    for (let v = 0; v < a.length; v++) { p.push(a[v]); q.push(b[v]); }
    for (let v = 0; v < a.length / 3; v++) k ? c.push(k[0], k[1], k[2]) : c.push(own.array[v * 3], own.array[v * 3 + 1], own.array[v * 3 + 2]);
  }
  const o = new THREE.BufferGeometry();
  o.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  o.setAttribute("normal", new THREE.Float32BufferAttribute(q, 3));
  o.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
  return o;
}
const ball = (x, y, z, rx, ry = rx, rz = rx, w = 18, h = 14) => new THREE.SphereGeometry(1, w, h).scale(rx, ry, rz).translate(x, y, z);
// scatola stondata (denti)
function rbox(x, y, z, rx, ry, rz) {
  const g = new THREE.SphereGeometry(1, 10, 8), p = g.attributes.position, f = (v) => Math.sign(v) * Math.pow(Math.abs(v), 0.5);
  for (let i = 0; i < p.count; i++) p.setXYZ(i, f(p.getX(i)) * rx + x, f(p.getY(i)) * ry + y, f(p.getZ(i)) * rz + z);
  g.computeVertexNormals();
  return g;
}
const tube = (pts, r, seg = 24, rs = 8) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), seg, r, rs);
const both = (f) => [f(1), f(-1)];

// ---------------------------------------------------------------- teste (unità: il cranio è largo circa 1.8)
const HEADS = {
  chimp: {
    prims: [[0, 0.36, -0.15, 0.86, 0.84, 0.92, 0.1], [0, 0.0, 0.42, 0.6, 0.6, 0.45, 0.3], [0, 0.33, 0.62, 0.6, 0.13, 0.2, 0.16], [0.3, 0.12, 0.86, 0.2, 0.15, 0.17, -0.14],
      [0.46, -0.16, 0.5, 0.26, 0.26, 0.26, 0.22], [0, -0.47, 0.78, 0.68, 0.44, 0.56, 0.2], [0, -0.78, 0.55, 0.5, 0.3, 0.46, 0.2], [0, -0.05, 1.02, 0.17, 0.1, 0.09, 0.1], [0.085, -0.1, 1.16, 0.06, 0.04, 0.08, -0.05]],
    skin: 0xb98362, dark: 0x6b4432, fur: 0x1d1613, beard: 0x3c2c24, face: [0.72, 0.74, -0.24], fl: 0.17,
  },
  gorilla: {
    prims: [[0, 0.42, -0.25, 1.0, 0.9, 0.98, 0.1], [0, 1.0, -0.35, 0.34, 0.5, 0.62, 0.4], [0, 0.02, 0.4, 0.74, 0.6, 0.5, 0.3], [0, 0.34, 0.8, 0.8, 0.19, 0.24, 0.14], [0.35, 0.1, 1.0, 0.24, 0.14, 0.22, -0.12],
      [0.6, -0.15, 0.45, 0.34, 0.38, 0.34, 0.25], [0, -0.52, 0.82, 0.72, 0.44, 0.56, 0.2], [0, -0.86, 0.5, 0.64, 0.34, 0.52, 0.22],
      [0, 0.02, 0.98, 0.2, 0.24, 0.24, 0.16], [0.2, -0.15, 1.22, 0.21, 0.15, 0.16, 0.08], [0.17, -0.17, 1.39, 0.11, 0.075, 0.12, -0.06], [0, -0.1, 1.38, 0.05, 0.16, 0.1, -0.08]],
    skin: 0x4b4d54, dark: 0x1f2025, fur: 0x17181b, beard: 0x22242a, face: [0.8, 0.78, -0.3], fl: 0.2,
  },
  orang: {
    prims: [[0, 0.34, -0.15, 0.8, 0.84, 0.88, 0.1], [0, 0, 0.4, 0.58, 0.62, 0.42, 0.3], [0, 0.3, 0.6, 0.5, 0.1, 0.18, 0.16], [0.27, 0.12, 0.82, 0.18, 0.15, 0.16, -0.13],
      [0.78, -0.02, 0.3, 0.3, 0.56, 0.18, 0.2], [0, -0.5, 0.76, 0.66, 0.5, 0.56, 0.22], [0, -0.96, 0.56, 0.46, 0.36, 0.44, 0.22], [0, -0.04, 0.88, 0.14, 0.09, 0.08, 0.1], [0.06, -0.09, 0.97, 0.045, 0.035, 0.05, -0.05]],
    skin: 0xa8714f, dark: 0x5f3b2b, fur: 0x86401a, beard: 0xa2521f, face: [0.86, 0.78, -0.26], fl: 0.28,
  },
};
/** spec: { kind, mouth: { y, w, h, curve, grin, open } } → { head, extra (denti, occhi, orecchie…) } */
function buildHead(spec, N) {
  const K = HEADS[spec.kind], F = field(K.prims), M = spec.mouth;
  const skin = rgb(K.skin), dark = rgb(K.dark), fur = rgb(K.fur), beard = rgb(K.beard), gor = spec.kind === "gorilla", lip = mixC(skin, rgb(gor ? 0x1a1a1e : 0x7a3c36), gor ? 0.6 : 0.45), inside = rgb(gor ? 0x0c0b0d : 0x2a0c0d);
  const ym = (x) => M.y + M.curve * x * x, hh = (x) => M.h * Math.sqrt(Math.max(0, 1 - (x / M.w) ** 2));
  const edge = (x, y) => (Math.abs(x) < M.w ? Math.abs(y - ym(x)) - hh(x) : Math.hypot(Math.abs(x) - M.w, y - ym(M.w)));
  const skinAt = (x, y, z) => {
    const j = (noise3(x * 5 + 7, y * 5, z * 5) - 0.5) * 0.28, e = (x / K.face[0]) ** 2 + ((y - K.face[2]) / K.face[1]) ** 2;
    return ss(1.12 + j, 0.86 + j, e) * ss(0.0, 0.3, z);
  };
  const shape = (x, y, z) => {
    let d = 0;
    const s = skinAt(x, y, z);
    if (z > 0.35) {
      const e = edge(x, y);
      d -= ss(0.0, 0.05, -e) * (M.open ? 0.3 : M.grin ? 0.12 : 0.05);
      d += 0.035 * Math.exp(-(((e - 0.035) / 0.05) ** 2)); // labbra
      if (M.grin) d -= 0.03 * Math.exp(-(((edge(x * 0.86, y) - 0.2) / 0.035) ** 2)) * ss(0.25, 0.5, Math.abs(x)); // piega del sorriso
    }
    // rughe e pori sulla pelle
    d += s * ((noise3(x * 10, y * 22, z * 10) - 0.5) * 0.02 + (noise3(x * 38, y * 38, z * 38) - 0.5) * 0.008);
    return d;
  };
  const look = (x, y, z) => {
    const s = skinAt(x, y, z), n = fbm3(x * 4, y * 4, z * 4);
    let c = mixC(skin, dark, clamp((n - 0.42) * 1.6, 0, 0.75));
    c = mixC(c, dark, 0.6 * ss(0.3, 0.1, Math.hypot(Math.abs(x) - 0.3, (y - 0.13) * 1.2))); // occhiaie
    c = mixC(c, mixC(skin, rgb(gor ? 0x70727a : 0xd98c74), 0.5), 0.3 * ss(0.4, 0.1, Math.hypot(Math.abs(x) - 0.48, y + 0.18)));
    c = mulC(c, 0.8 + 0.4 * noise3(x * 30, y * 30, z * 30));
    c = mulC(c, 1 - 0.45 * ss(0.06, 0.0, Math.hypot(Math.abs(x) - 0.1, y + 0.16)) * ss(0.8, 1, z)); // narici
    if (z > 0.35) {
      const e = edge(x, y);
      c = mixC(c, lip, 0.8 * Math.exp(-(((e - 0.02) / 0.04) ** 2)));
      c = mixC(c, inside, ss(0.0, 0.04, -e));
      if (!M.grin && !M.open) c = mixC(c, mulC(dark, 0.4), Math.exp(-((e / 0.018) ** 2)));
    }
    const hair = mulC(mixC(fur, beard, ss(-0.4, -0.95, y) * ss(-0.2, 0.3, z)), 0.75 + 0.5 * noise3(x * 8, y * 4, z * 8));
    // pelo corto dove comincia, lungo sulla barba
    return { c: mixC(hair, c, s), f: s > 0.55 ? 0 : (1 - s / 0.55) * K.fl * (1 + 0.7 * ss(-0.5, -1, y)) };
  };
  const geo = sculpt(F, [0, -0.12, 0.08], 2.4, N, Math.round(N * 1.2), 1.2, shape, look);
  // profondità della superficie davanti, nel punto (x, y)
  const front = (x, y) => { let z = 2.2; for (let k = 0; k < 40; k++) { const d = F(x, y, z); if (Math.abs(d) < 0.001) break; z -= d * 0.8; if (z < -1) break; } return z; };
  const gloss = [], flesh = [];
  if (M.grin || M.open) {
    const T = M.open ? 6 : 8;
    for (const up of [1, -1]) for (let k = 0; k < T; k++) {
      const x = ((k + 0.5) / T - 0.5) * 2 * M.w * 0.84, h = hh(x), th = M.open ? 0.1 : Math.max(0.03, h * 0.5), canine = Math.abs(Math.abs(k - (T - 1) / 2) - (T / 2 - 1.5)) < 0.6;
      const y = ym(x) + up * (M.open ? h - 0.07 : h * 0.5), z = front(x, y);
      gloss.push([rbox(x, y - (canine ? up * 0.02 : 0), z - (M.open ? 0.1 : 0.065), (M.w * 0.8) / T, th * (canine ? 1.2 : 1), 0.045), [0xe9dfc4, 0xe2d4b4, 0xefe6d0][k % 3]]);
    }
    flesh.push([ball(0, ym(0), front(0, ym(0)) - (M.open ? 0.32 : 0.2), M.w * 0.85, M.h * 0.9, 0.08), 0x3a0f12]);
    if (M.open) flesh.push([ball(0, ym(0) - M.h * 0.45, front(0, ym(0)) - 0.2, M.w * 0.5, M.h * 0.35, 0.16), 0xb04a52]);
  }
  // occhi
  const ex = spec.kind === "gorilla" ? 0.3 : 0.28, ey = spec.kind === "gorilla" ? 0.13 : 0.14, ez = front(ex, ey) - 0.06;
  for (const s of [1, -1]) {
    gloss.push([ball(s * ex, ey, ez, 0.105), spec.kind === "gorilla" ? 0x5b4030 : 0xcfc2ac], [ball(s * ex * 0.98, ey - 0.005, ez + 0.066, 0.052), 0x6a3511], [ball(s * ex * 0.98, ey - 0.005, ez + 0.096, 0.025), 0x060404]);
    // palpebra sopra: pesante nel gorilla arrabbiato
    const lid = new THREE.SphereGeometry(0.122, 16, 10, 0, 2 * PI, 0, PI * (spec.angry ? 0.42 : 0.32)).rotateZ(spec.angry ? s * 0.42 : -s * 0.08).rotateX(0.5).translate(s * ex, ey, ez);
    const low = new THREE.SphereGeometry(0.12, 16, 8, 0, 2 * PI, PI * 0.72, PI * 0.28).rotateX(-0.25).translate(s * ex, ey, ez);
    flesh.push([lid, K.dark], [low, K.dark]);
  }
  // orecchie
  const er = spec.kind === "chimp" ? 0.3 : spec.kind === "gorilla" ? 0.17 : 0.14, earX = spec.kind === "gorilla" ? 0.98 : 0.9;
  for (const s of [1, -1]) {
    const E = (g) => g.rotateY(s * 0.9).translate(s * earX, 0.12, 0.02);
    flesh.push([E(new THREE.TorusGeometry(er * 0.78, er * 0.2, 8, 22).scale(0.82, 1.1, 0.9)), K.skin], [E(ball(0, 0, -0.02, er * 0.68, er * 0.9, er * 0.16)), K.dark], [E(new THREE.TorusGeometry(er * 0.42, er * 0.12, 6, 16, PI * 1.2).scale(0.8, 1.1, 0.8)), K.skin]);
  }
  return { geo, gloss, flesh, front, K };
}

// ---------------------------------------------------------------- accessori (stesse unità della testa)
const capDome = (o, squash = 1) => { // calotta appoggiata al cranio
  const g = new THREE.SphereGeometry(1, 40, 16, 0, 2 * PI, 0, PI * 0.5);
  return g.scale(o.rx, o.ry * squash, o.rz);
};
function backCap(color, trim) { // berretto girato al contrario: cinturino davanti, visiera dietro
  const c = [], G = (g) => g.rotateX(-0.2).translate(0, 0.5, -0.16);
  c.push([G(capDome({ rx: 0.98, ry: 0.78, rz: 1.04 })), color]);
  c.push([G(new THREE.CylinderGeometry(0.985, 0.97, 0.16, 40, 1, true).scale(1, 1, 1.06).translate(0, -0.06, 0)), color]);
  for (let k = 0; k < 6; k++) { // cuciture
    const a = (k * PI) / 3, pts = [];
    for (let q = 0; q <= 10; q++) { const t = (q / 10) * PI * 0.5; pts.push([Math.cos(a) * Math.sin(t) * 0.987, Math.cos(t) * 0.787, Math.sin(a) * Math.sin(t) * 1.047]); }
    c.push([G(tube(pts, 0.008, 20, 5)), trim]);
  }
  c.push([G(ball(0, 0.79, 0, 0.06, 0.03, 0.06)), color]);
  c.push([G(ball(0, 0.16, 0.985, 0.26, 0.17, 0.1)), 0x15100e], [G(tube([[-0.3, 0.02, 1.0], [0, 0.0, 1.07], [0.3, 0.02, 1.0]], 0.035)), trim]); // apertura col cinturino
  c.push([G(new THREE.SphereGeometry(1, 28, 6, 0, 2 * PI, 0, PI * 0.5).scale(0.72, 0.1, 0.75).rotateX(-0.12).translate(0, -0.06, -1.15)), color]);
  return c;
}
function beanie(color) {
  const pts = [];
  for (let q = 0; q <= 20; q++) { const t = (q / 20) * PI * 0.5; pts.push(new THREE.Vector2(Math.max(0.001, Math.sin(t)) * 1.03, Math.cos(t) * 1.12)); }
  const g = new THREE.LatheGeometry(pts, 120), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getZ(i), p.getX(i)), k = 1 + 0.016 * Math.cos(a * 30) + 0.02 * (noise3(p.getX(i) * 4, p.getY(i) * 4, p.getZ(i) * 4) - 0.5); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
  g.computeVertexNormals();
  const b = new THREE.TorusGeometry(1.0, 0.13, 14, 120).rotateX(PI / 2).scale(1.02, 1.7, 1.02), q = b.attributes.position;
  for (let i = 0; i < q.count; i++) { const a = Math.atan2(q.getZ(i), q.getX(i)), k = 1 + 0.014 * Math.cos(a * 30); q.setX(i, q.getX(i) * k); q.setZ(i, q.getZ(i) * k); }
  b.computeVertexNormals();
  const G = (x) => x.rotateX(-0.22).translate(0, 0.62, -0.2);
  return [[G(g), color], [G(b), color]];
}
function bucket(color, band) {
  const P = (a) => a.map(([r, y]) => new THREE.Vector2(r, y)), G = (g) => g.rotateX(-0.06).translate(0, 0.5, -0.1);
  return [[G(new THREE.LatheGeometry(P([[0.001, 0.82], [0.5, 0.82], [0.72, 0.8], [0.8, 0.74], [0.86, 0.4], [0.93, 0.06], [0.95, 0], [1.16, -0.16], [1.42, -0.32], [1.45, -0.36], [1.4, -0.36], [1.12, -0.2], [0.93, -0.04]]), 48).scale(1, 1, 1.04)), color],
    [G(new THREE.CylinderGeometry(0.93, 0.965, 0.14, 48, 1, true).scale(1.005, 1, 1.045).translate(0, 0.08, 0)), band],
    ...[1.1, 1.22, 1.34].map((r) => [G(new THREE.TorusGeometry(r, 0.007, 5, 60).rotateX(PI / 2).scale(1, 1, 1.04).translate(0, -0.11 - (r - 1.1) * 0.72, 0)), band])];
}
function hood(color) {
  const g = new THREE.SphereGeometry(1, 44, 30, 0, 2 * PI, PI * 0.28, PI * 0.72).rotateX(PI / 2), p = g.attributes.position; // aperto davanti
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + (noise3(x * 3, y * 3 + 4, z * 3) - 0.5) * 0.09 - Math.abs(noise3(x * 5, y * 5, z * 5) - 0.5) * 0.06; p.setXYZ(i, x * k * 1.12, y * k * 1.32, z * k * 1.25); }
  g.computeVertexNormals();
  const rim = new THREE.TorusGeometry(0.79, 0.07, 12, 60).scale(1.1, 1.3, 1).translate(0, 0, 0.8);
  const G = (x) => x.rotateX(-0.16).translate(0, 0.2, -0.18);
  return [[G(g), color], [G(rim), color]];
}
// occhiali: forma = goccia (aviatore) o rettangolo; restituisce montatura e lenti
function shades(H, o) {
  const y = o.y ?? 0.13, z = Math.max(H.front(0.3, y), H.front(0, 0.33) - 0.05) + 0.1, frame = [], lens = [];
  for (const s of [1, -1]) {
    const pts = [];
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * 2 * PI, c = Math.cos(a), q = Math.sin(a), e = o.square ? 0.5 : 1;
      let x = Math.sign(c) * Math.abs(c) ** e * o.w, yy = Math.sign(q) * Math.abs(q) ** e * o.h;
      if (!o.square && q < 0) { x *= 1 - 0.15 * Math.abs(q); x += s * 0.03 * Math.abs(q); } // goccia
      pts.push([x, yy]);
    }
    const bend = (x) => -0.35 * Math.max(0, s * x + 0.1) ** 2;
    const at = ([x, yy]) => [s * o.x + x, y + yy, z + bend(x)];
    frame.push([new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...at(p))), true), 60, o.t, 8, true), o.frame]);
    const pos = [], ix = [], R = 6;
    for (let r = 0; r <= R; r++) for (const p of pts) { const t = r / R, v = at([p[0] * t, p[1] * t]); pos.push(v[0], v[1], v[2] + 0.07 * (1 - t * t)); }
    for (let r = 0; r < R; r++) for (let k = 0; k < 24; k++) { const a = r * 24 + k, b = r * 24 + ((k + 1) % 24); ix.push(a, a + 24, b + 24, a, b + 24, b); }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); g.computeVertexNormals();
    lens.push([g, o.lens]);
    frame.push([tube([[s * (o.x + o.w), y + o.h * 0.5, z - 0.08], [s * 0.86, y + 0.1, 0.5], [s * 0.98, y + 0.06, 0.0]], o.t * 0.9), o.frame]); // stanghetta
  }
  frame.push([tube([[-(o.x - o.w) * 1.02, y + o.h * 0.25, z], [0, y + o.h * 0.4, z + 0.05], [(o.x - o.w) * 1.02, y + o.h * 0.25, z]], o.t), o.frame]);
  if (!o.square) frame.push([tube([[-o.x, y + o.h * 0.98, z], [0, y + o.h * 1.02, z + 0.05], [o.x, y + o.h * 0.98, z]], o.t * 0.8), o.frame]);
  return { frame, lens };
}

// ---------------------------------------------------------------- i cinque
const CAMO_SAND = camo([0xb3a17c, 0x8a7a56, 0xd0c19c, 0x6a5f47]), CAMO_WOOD = camo([0x4c4a2c, 0x2c2a1e, 0x6f6238, 0x1c1c16]), CAMO_GREEN = camo([0x2f4630, 0x1c2c20, 0x456044, 0x121a14]);
const CAST = [
  // gorilla arrabbiato: berretto di lana nero, giacca mimetica
  { kind: "gorilla", angry: true, x: -1.45, row: 1, hs: 0.255, w: 1.5, mouth: { y: -0.62, w: 0.5, h: 0.014, curve: -0.3 }, hat: () => beanie(0x1b1c1e), coat: CAMO_WOOD, sleeve: CAMO_WOOD, tee: 0x17181b, open: 0.045, zip: 0x6a6350, pants: 0x23252a, arms: ["fist", "down"] },
  // gorilla col cappuccio viola, occhiali a specchio e sigaro
  { kind: "gorilla", x: 1.45, row: 1, hs: 0.255, w: 1.48, mouth: { y: -0.64, w: 0.48, h: 0.02, curve: -0.08 }, hat: () => hood(0x4b2f86), coat: plain(0x4b2f86), sleeve: plain(0x4b2f86), tee: 0x231640, open: 0.012, zip: 0x2a1a4e, strings: 0xcfc8dc, pants: 0x1f2126, cigar: true, glass: { x: 0.4, w: 0.34, h: 0.26, t: 0.02, frame: 0xc9ad6a, lens: 0x6a4fc0 }, arms: ["down", "fist"] },
  // scimpanzé col berretto rosso girato e la catena d'oro
  { kind: "chimp", x: -3.0, row: 0, hs: 0.23, w: 1.14, mouth: { y: -0.54, w: 0.5, h: 0.12, curve: 0.5, grin: true }, hat: () => backCap(0xb3141c, 0x2a2a2c), coat: plain(0x1a1b20), sleeve: plain(0x1a1b20), tee: 0x24252a, open: 0.06, zip: 0x3a3b40, pants: 0x2b3850, chain: true, glass: { x: 0.36, w: 0.31, h: 0.19, t: 0.032, frame: 0x0b0b0c, lens: 0x0c0d10, square: true }, arms: ["up", "wave"] },
  // scimpanzé col berretto giallo, cuffie e gilet rosso
  { kind: "chimp", x: 0, row: 0, hs: 0.24, w: 1.2, mouth: { y: -0.55, w: 0.55, h: 0.16, curve: 0.5, grin: true }, hat: () => backCap(0xe0a012, 0xb37a08), coat: plain(0x9c1b1c), sleeve: CAMO_SAND, tee: 0xd9d8d4, open: 0.085, zip: 0xb88a1c, strings: 0xd9d2c0, snaps: true, pants: 0x31405c, phones: true, glass: { x: 0.35, w: 0.31, h: 0.24, t: 0.02, frame: 0x6a4526, lens: 0xc06a12 }, arms: ["fist", "up"] },
  // orango che urla, cappello da pescatore e occhiali dorati
  { kind: "orang", x: 3.0, row: 0, hs: 0.235, w: 1.22, mouth: { y: -0.62, w: 0.36, h: 0.3, curve: 0.2, open: true }, hat: () => bucket(0x4a5a2a, 0x39471f), coat: CAMO_GREEN, sleeve: CAMO_GREEN, tee: 0x15181a, open: 0.06, zip: 0x57502f, pants: 0x2a2c26, glass: { x: 0.33, w: 0.27, h: 0.25, t: 0.018, frame: 0xc9a44e, lens: 0xd08a1a }, arms: ["wave", "up"] },
];

/** cfg: { canvasTex(w, h, draw), rnd, look (di quanto si girano verso le auto che arrivano), rows } → { group, update(dt, distanza) } ; i piedi della fila davanti sono a y = front[0], z = front[1] (idem dietro) */
export function createFans({ canvasTex, rows, rnd, look = 0 }) {
  const group = new THREE.Group();
  const S = THREE.MeshStandardMaterial;
  const clothM = new S({ vertexColors: true, roughness: 0.95, envMapIntensity: 0.35, side: THREE.DoubleSide });
  const skinM = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.58, envMapIntensity: 0.5, clearcoat: 0.12, clearcoatRoughness: 0.5, side: THREE.DoubleSide });
  const glossM = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.22, clearcoat: 0.8, clearcoatRoughness: 0.15, envMapIntensity: 0.6 });
  const lensM = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.06, metalness: 0.75, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.3, side: THREE.DoubleSide });
  const metalM = new S({ vertexColors: true, roughness: 0.28, metalness: 0.85, envMapIntensity: 1.1 });
  // pelo: la stessa superficie disegnata a strati sempre più fuori, ogni strato tiene solo i peli che arrivano fin lì
  const furM = new S({ vertexColors: true, roughness: 0.9, envMapIntensity: 0.3 });
  furM.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float furL; attribute float shell; varying float vShell; varying float vFur; varying vec3 vBase;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvShell = shell; vFur = furL; vBase = position; transformed += normal * furL * shell + vec3(0.0, -0.75, -0.12) * furL * shell * shell;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vShell; varying float vFur; varying vec3 vBase;\nfloat fh(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }")
      .replace("#include <map_fragment>", `if (vFur < 0.004) discard;
        vec3 q = vBase * vec3(46.0, 30.0, 46.0); vec3 id = floor(q); float h = fh(id + 91.0);
        vec3 w = fract(q) - 0.5; float len = 0.3 + 0.7 * h;
        if (vShell > len || length(w) > 0.78 * (1.0 - vShell / len) + 0.07) discard;
        diffuseColor.rgb *= mix(0.5, 1.7, vShell) * (0.7 + 0.6 * h);`);
  };
  for (const m of [clothM, skinM, furM]) m.color.setScalar(1.55); // di lontano si devono leggere i colori
  const SHELLS = 9;
  const shells = []; // si vedono solo da vicino
  const actors = [];

  for (const c of CAST) {
    const me = new THREE.Group(), [fy, fz] = rows[c.row];
    me.position.set(c.x + (rnd() - 0.5) * 0.15, fy - 0.29 * 1.25, fz); // gambe corte da scimmia
    me.rotation.y = look + (rnd() - 0.5) * 0.35 - c.x * 0.05;
    const add = (list, mat, parent) => { if (!list.length) return null; const m = new THREE.Mesh(list.length === 1 && list[0][1] == null ? list[0][0] : join(list), mat); m.castShadow = m.receiveShadow = true; parent.add(m); return m; };
    const K = HEADS[c.kind], W = c.w;

    // ---- busto vestito
    const body = new THREE.Group();
    me.add(body);
    // massicci: spalle larghe, petto e pancia pieni
    const tF = field([[0, 1.2, 0, 0.33 * W, 0.28, 0.23 * W, 0.12], [0.14 * W, 1.22, 0.07 * W, 0.17 * W, 0.16, 0.17 * W, 0.12], [0, 0.94, 0.05, 0.325 * W, 0.29, 0.275 * W, 0.14], [0.31 * W, 1.34, -0.01, 0.15 * W, 0.14, 0.15 * W, 0.12], [0.14 * W, 1.44, -0.04, 0.13 * W, 0.12, 0.12 * W, 0.12], [0, 1.5, 0, 0.15 * W, 0.14, 0.15 * W, 0.1], [0, 1.44, -0.16, 0.23 * W, 0.11, 0.14, 0.08], [0, 0.78, 0.01, 0.3 * W, 0.13, 0.24 * W, 0.12]]);
    const tFront = (x, y) => { let z = 0.9; for (let k = 0; k < 30; k++) { const d = tF(x, y, z); if (d < 0.001 || z < 0) break; z -= d * 0.8; } return z; };
    const tee = rgb(c.tee), zip = rgb(c.zip);
    const openW = (y) => c.open * (0.7 + 0.9 * ss(0.8, 1.45, y));
    const torso = sculpt(tF, [0, 1.12, 0], 1.1, 70, 96, 1, (x, y, z) => {
      const e = z > 0 ? Math.abs(x) - openW(y) : 1;
      return fold(x, y, z) * (e < 0 ? 0.6 : 1) + (e < 0 ? -0.022 : 0.005 * Math.exp(-((e / 0.02) ** 2)));
    }, (x, y, z) => {
      const e = z > 0 ? Math.abs(x) - openW(y) : 1;
      let k = e < -0.004 ? mulC(tee, 0.92 + 0.16 * noise3(x * 50, y * 50, z * 50)) : c.coat(x, y, z);
      if (Math.abs(e - 0.004) < 0.009) k = mulC(zip, Math.floor(y * 130) % 2 ? 0.75 : 1.1);
      if (y < 0.74) k = mulC(k, 0.72); // elastico in fondo
      if (Math.hypot(x, z) < 0.1 && y > 1.5) k = rgb(K.dark);
      const crease = Math.abs(noise3(x * 9 + 2, y * 15, z * 9) - 0.5); // ombra nelle pieghe
      return { c: mulC(k, 0.72 + 0.28 * ss(0.22, 0.04, crease)) };
    });
    const cloth = [[torso, null]], metal = [], plastic = [], skin = [];
    // gambe e scarpe
    const pants = plain(c.pants);
    for (const s of [1, -1]) {
      cloth.push([sweep([[s * 0.13 * W, 0.84, 0], [s * 0.22 * W, 0.6, 0.07], [s * 0.2 * W, 0.4, 0]], (t, x, y, z) => mix(0.19, 0.13, t) * W + fold(x, y * 1.4, z) * 1.3, (t, x, y, z) => pants(x, y, z), 26, 18), null]);
      plastic.push([ball(s * 0.2 * W, 0.36, 0.06, 0.085, 0.07, 0.17), 0xd8d8d6], [ball(s * 0.2 * W, 0.325, 0.06, 0.092, 0.035, 0.18), 0x202022]);
    }
    if (c.strings) for (const s of [1, -1]) {
      const sx = s * (openW(1.3) + 0.035);
      cloth.push([tube([[s * 0.1, 1.48, tFront(s * 0.1, 1.48)], [sx, 1.35, tFront(sx, 1.35) + 0.012], [sx * 1.02, 1.2, tFront(sx, 1.2) + 0.012], [sx, 1.08, tFront(sx, 1.08) + 0.012]], 0.008, 20, 6), c.strings]);
    }
    if (c.snaps) for (const y of [1.28, 1.14, 1.0, 0.86]) metal.push([ball(openW(y) + 0.04, y, tFront(openW(y) + 0.045, y), 0.016, 0.016, 0.012), 0xb8b4aa]);
    if (c.chain) {
      const cv = new THREE.CatmullRomCurve3([[-0.13, 1.5], [-0.15, 1.34], [0, 1.16], [0.15, 1.34], [0.13, 1.5]].map(([x, y]) => [x, y, tFront(x, y) + 0.016]).map((p) => new THREE.Vector3(...p)));
      for (let k = 0; k <= 34; k++) { const p = cv.getPointAt(k / 34); metal.push([new THREE.TorusGeometry(0.014, 0.0055, 6, 10).rotateY(k % 2 ? PI / 2 : 0).rotateZ(0.6).translate(p.x, p.y, p.z), 0xe0aa3a]); }
    }

    // ---- braccia: manica e mano
    const arms = c.arms.map((pose, k) => {
      const s = k ? -1 : 1, a = new THREE.Group();
      a.position.set(s * 0.35 * W, 1.36, 0);
      a.scale.setScalar(1.18); // braccia lunghe
      const pts = pose === "down" ? [[0, 0, 0], [s * 0.1, -0.16, 0.0], [s * 0.13, -0.32, 0.03], [s * 0.1, -0.46, 0.14], [s * 0.05, -0.54, 0.22]]
        : pose === "fist" ? [[0, 0, 0], [s * 0.16, 0.02, 0.08], [s * 0.28, 0.02, 0.16], [s * 0.28, 0.2, 0.24], [s * 0.26, 0.37, 0.27]]
        : [[0, 0, 0], [s * 0.14, 0.11, 0.02], [s * 0.25, 0.22, 0.05], [s * 0.27, 0.4, 0.09], [s * 0.26, 0.57, 0.11]];
      const r0 = 0.15 * W, r1 = 0.092 * W;
      add([[sweep(pts, (t, x, y, z) => (mix(r0, r1, t) + 0.018 * W * Math.exp(-(((t - 0.68) / 0.16) ** 2))) * (t > 0.93 ? 0.9 : 1) * Math.sqrt(Math.min(1, t / 0.1 + 0.01)) + fold(x * 1.2, y, z) * 1.4 + 0.004 * Math.sin(t * 46), (t, x, y, z) => mulC(t > 0.93 ? mulC(c.sleeve(x, y, z), 0.6) : c.sleeve(x, y, z), 0.75 + 0.25 * ss(0.2, 0.03, Math.abs(noise3(x * 11 + 2, y * 15, z * 11) - 0.5))), 44, 22), null]], clothM, a);
      // mano: palmo e dita
      const end = new THREE.Vector3(...pts[4]), dir = end.clone().sub(new THREE.Vector3(...pts[3])).normalize(), h = new THREE.Group(), list = [], fist = pose !== "up" && pose !== "wave", hc = K.fur === 0x86401a ? K.fur : K.dark, hp = K.skin;
      list.push([ball(0, 0.045 * W, 0, 0.05 * W, 0.062 * W, 0.03 * W), hc], [ball(0, 0.045 * W, 0.014, 0.042 * W, 0.052 * W, 0.024 * W), hp]);
      for (let f = 0; f < 4; f++) {
        const x = (f - 1.5) * 0.025 * W, L = [0.07, 0.085, 0.08, 0.062][f] * W, sp = (f - 1.5) * 0.012;
        list.push([tube(fist ? [[x, 0.09 * W, 0], [x, 0.125 * W, 0.014], [x, 0.12 * W, 0.05 * W], [x, 0.075 * W, 0.048 * W]] : [[x, 0.085 * W, 0], [x + sp, 0.085 * W + L * 0.5, 0.006], [x + sp * 2, 0.085 * W + L, 0.02]], 0.0135 * W, 10, 8), hc], [ball(fist ? x : x + sp * 2, fist ? 0.075 * W : 0.085 * W + L, fist ? 0.048 * W : 0.02, 0.0135 * W), hc]);
      }
      list.push([tube([[s * -0.04 * W, 0.03 * W, 0.01], [s * -0.075 * W, 0.065 * W, 0.025], [s * (fist ? -0.03 : -0.085) * W, 0.1 * W, fist ? 0.06 * W : 0.035]], 0.0155 * W, 10, 8), hc]);
      add(list, skinM, h);
      h.position.copy(end);
      h.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      h.scale.setScalar(1.38);
      a.add(h);
      body.add(a);
      return { a, pose, s };
    });
    add(cloth, clothM, body); add(metal, metalM, body); add(plastic, glossM, body);

    // ---- testa
    const H = buildHead(c, 84), head = new THREE.Group();
    const headY = 1.74 + (c.kind === "gorilla" ? 0.06 : 0);
    head.position.set(0, headY, 0.14);
    head.scale.setScalar(c.hs);
    const hm = new THREE.Mesh(H.geo, skinM);
    hm.castShadow = hm.receiveShadow = true;
    head.add(hm);
    const fg = new THREE.InstancedBufferGeometry();
    // solo i triangoli col pelo
    const all = H.geo.index.array, fl = H.geo.attributes.furL.array, keep = [];
    for (let k = 0; k < all.length; k += 3) if (fl[all[k]] > 0.004 || fl[all[k + 1]] > 0.004 || fl[all[k + 2]] > 0.004) keep.push(all[k], all[k + 1], all[k + 2]);
    fg.setIndex(keep);
    for (const k of ["position", "normal", "color", "furL"]) fg.setAttribute(k, H.geo.attributes[k]);
    fg.setAttribute("shell", new THREE.InstancedBufferAttribute(Float32Array.from({ length: SHELLS }, (_, k) => (k + 1) / SHELLS), 1));
    fg.instanceCount = SHELLS;
    const fm = new THREE.Mesh(fg, furM);
    fm.frustumCulled = false;
    head.add(fm); shells.push(fm);
    const hard = H.gloss, frames = [];
    add(H.flesh, skinM, head);
    add(c.hat(), clothM, head);
    if (c.glass) { const g = shades(H, c.glass); frames.push(...g.frame); add(g.lens, lensM, head); }
    if (c.phones) {
      hard.push([new THREE.TorusGeometry(1.14, 0.07, 12, 60, PI).scale(1, 1.12, 1.5).translate(0, 0.16, -0.1), 0x17181b]);
      for (const s of [1, -1]) {
        hard.push([new THREE.CylinderGeometry(0.34, 0.38, 0.2, 30).rotateZ(PI / 2).translate(s * 1.1, 0.06, -0.06), 0x17181b], [new THREE.CylinderGeometry(0.29, 0.33, 0.12, 30).rotateZ((s * -PI) / 2).translate(s * 1.23, 0.06, -0.06), 0xe08a12], [new THREE.CylinderGeometry(0.16, 0.2, 0.06, 24).rotateZ((s * -PI) / 2).translate(s * 1.31, 0.06, -0.06), 0x1b1c20]);
        hard.push([new THREE.TorusGeometry(0.3, 0.1, 10, 28).rotateY(PI / 2).translate(s * 0.98, 0.06, -0.06), 0x0f1012]);
      }
      hard.push([tube([[1.05, -0.28, -0.05], [1.25, -1.2, 0.5], [1.0, -2.0, 1.0], [0.8, -3.2, 1.15]], 0.022, 30, 6), 0x0d0d0e]);
    }
    if (c.cigar) {
      const z = H.front(0.18, -0.62) - 0.05, G = (g) => g.rotateX(PI / 2).rotateY(0.45).rotateX(0.12).translate(0.2, -0.64, z);
      hard.push([G(new THREE.CylinderGeometry(0.075, 0.07, 0.62, 16).translate(0, 0.24, 0)), 0x5a3214], [G(new THREE.CylinderGeometry(0.078, 0.078, 0.07, 16).translate(0, 0.2, 0)), 0xb8892e], [G(new THREE.CylinderGeometry(0.06, 0.076, 0.07, 16).translate(0, 0.585, 0)), 0x8d8782]);
    }
    add(hard, glossM, head); add(frames, metalM, head);
    body.add(head);
    me.scale.setScalar(1.25);
    group.add(me);
    actors.push({ body, head, headY, arms, ph: rnd() * 6.28, sp: 3.4 + rnd() * 1.6, cool: c.kind === "gorilla" });
  }

  // ---------------------------------------------------------------- fumogeni colorati dietro
  const puffT = canvasTex(256, 256, (g, w, h) => {
    const im = g.createImageData(w, h), d = im.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = x / w - 0.5, v = y / h - 0.5, r = Math.hypot(u, v) * 2, n = fbm3(u * 7 + 3, v * 7, 2) * 0.65 + fbm3(u * 18, v * 18, 7) * 0.35, o = (y * w + x) * 4;
      const l = 165 + 190 * (fbm3(u * 9, v * 9 + 4, 5) - 0.4) - v * 60;
      d[o] = d[o + 1] = d[o + 2] = clamp(l, 60, 255);
      d[o + 3] = 255 * ss(1.0, 0.2, r + (0.5 - n) * 1.3) * 0.75;
    }
    g.putImageData(im, 0, 0);
  });
  const COL = [0x8a3fd0, 0xe0261c, 0xe0261c, 0x2a86e6, 0x35b548];
  const puffs = [];
  for (let k = 0; k < 40; k++) {
    const b = k % 5, m = new THREE.SpriteMaterial({ map: puffT, color: COL[b], transparent: true, depthWrite: false });
    const s = new THREE.Sprite(m);
    group.add(s);
    puffs.push({ s, m, x: (b - 2) * 2.2, t: rnd(), d: 0.8 + rnd() * 0.5, o: rnd() * 2 - 1, rot: (rnd() - 0.5) * 1.2, r0: rnd() * 6.28 });
  }
  const smoke = (dt) => {
    for (const p of puffs) {
      p.t = (p.t + dt * 0.11 * p.d) % 1;
      const t = p.t;
      p.s.position.set(p.x + p.o * (0.4 + t * 1.3) + t * 0.6, rows[1][0] + 0.2 + t * 4.6, rows[1][1] - 0.75 - 0.4 * Math.abs(p.o));
      p.s.scale.setScalar(1.2 + t * 2.9);
      p.m.rotation = p.r0 + p.rot * t;
      p.m.opacity = 0.85 * ss(0, 0.12, t) * ss(1, 0.45, t);
    }
  };

  let time = 0;
  function pose() {
    for (const f of actors) {
      const w = time * f.sp + f.ph, up = Math.max(0, Math.sin(w * 1.4));
      f.body.position.y = up * (f.cool ? 0.015 : 0.09);
      f.body.rotation.set(Math.sin(w * 0.7) * 0.025, Math.sin(w * 0.35) * 0.08, Math.sin(w * 0.7) * (f.cool ? 0.02 : 0.045));
      f.head.rotation.set(Math.sin(w * 1.4) * (f.cool ? 0.07 : 0.05), Math.sin(w * 0.4 + 1) * 0.28, Math.sin(w * 0.7) * 0.06);
      for (const { a, pose: p, s } of f.arms) {
        if (p === "up") a.rotation.set(Math.sin(w * 1.4 + s) * 0.16, 0, s * (Math.sin(w * 0.7) * 0.16 - 0.02));
        else if (p === "wave") a.rotation.set(0, 0, s * (0.1 + Math.sin(w * 2) * 0.32));
        else if (p === "fist") a.rotation.set(-0.15 - Math.max(0, Math.sin(w * 1.4)) * 0.45, 0, s * 0.1);
        else a.rotation.set(Math.sin(w * 0.7) * 0.05, 0, s * 0.04);
      }
    }
  }
  pose(); smoke(0);
  /** dt: secondi (0 = fermi); dist: metri dalla camera */
  function update(dt, dist) {
    for (const m of shells) m.visible = dist < 70;
    if (!dt || dist > 350) return;
    time += dt;
    pose(); smoke(dt);
  }
  return { group, update };
}
