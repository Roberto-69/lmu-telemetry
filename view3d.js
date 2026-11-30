// Vista 3D della riproduzione (three.js, caricato solo quando si apre il 3D).
// Coordinate del gioco: x = est, z = nord, y = alto. In three.js diventano (x, y, -z), centrate sulla pista.
import * as THREE from "./vendor/three.module.min.js";

const WHEEL_R = 0.36;
const PI = Math.PI;
const wrap = (a) => ((((a + PI) % (2 * PI)) + 2 * PI) % (2 * PI)) - PI;

// ---------------------------------------------------------------- rumore (colline, nuvole e texture sono disegnate al volo: nessuna immagine da scaricare)
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(x, y) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, oct) {
  let s = 0, a = 0.5;
  for (let o = 0; o < oct; o++) { s += a * noise(x, y); x = x * 2.03 + 17; y = y * 2.03 + 31; a *= 0.5; }
  return s;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth01 = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** cfg: { n, step, A, B, mid, loop, drivers: [{ T, P, color, nick }] (mid e P: posizioni chiuse ad anello, closeLap di compare.js; loop = la pista si chiude), trackW, edges (trackEdges di compare.js), colors: { green, red } } */
export function create(canvas, cfg) {
  const { n, step, A, B, mid, drivers, trackW, edges, colors } = cfg;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.82;
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const texs = []; // tutte le texture, per liberarle alla fine

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 4 / 3, 0.4, 2500);
  const HORIZON = [196, 210, 222];
  scene.fog = new THREE.Fog(new THREE.Color(`rgb(${HORIZON})`), 200, 1500);

  // ---------------------------------------------------------------- cielo con nuvole e sole: sfondo e riflessi sulle auto
  const SUN = new THREE.Vector3(0.5, 0.62, 0.38).normalize();
  {
    const w = 1024, h = 512, c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d"), im = g.createImageData(w, h), px = im.data;
    const zen = [58, 108, 176], gnd = [92, 104, 74];
    for (let y = 0; y < h; y++) {
      const el = (0.5 - (y + 0.5) / h) * PI, dy = Math.sin(el), ce = Math.cos(el);
      const up = Math.pow(Math.max(0, dy), 0.55);
      for (let x = 0; x < w; x++) {
        const az = ((x + 0.5) / w - 0.5) * 2 * PI, dx = Math.cos(az) * ce, dz = Math.sin(az) * ce;
        const o = (y * w + x) * 4;
        let cl = 0, lit = 1;
        if (dy > 0.01) {
          const k = 1.5 / (dy + 0.14), d = fbm(dx * k + 9, dz * k + 4, 5);
          cl = smooth01(0.47, 0.66, d) * smooth01(0.01, 0.16, dy) * 0.92;
          lit = 1 - 0.22 * smooth01(0.56, 0.8, d);
        }
        const s = Math.max(0, dx * SUN.x + dy * SUN.y + dz * SUN.z), glow = Math.pow(s, 40) * 0.35 + Math.pow(s, 900) * 2;
        for (let q = 0; q < 3; q++) {
          let v = dy >= 0 ? HORIZON[q] + (zen[q] - HORIZON[q]) * up : HORIZON[q] + (gnd[q] - HORIZON[q]) * smooth01(0.02, 0.18, -dy);
          v += (250 * lit - v) * cl;
          px[o + q] = v + 255 * glow * (q === 2 ? 0.8 : 1);
        }
        px[o + 3] = 255;
      }
    }
    g.putImageData(im, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = t;
    const pm = new THREE.PMREMGenerator(renderer), rt = pm.fromEquirectangular(t);
    scene.environment = rt.texture;
    texs.push(t, rt);
    pm.dispose();
  }

  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x6a6f52, 0.9));
  const sun = new THREE.DirectionalLight(0xfff3e0, 3.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 220 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  // ---------------------------------------------------------------- pista
  const mE = (i) => mid.x[i], mN = (i) => mid.z[i];
  let cE = 0, cN = 0;
  for (let i = 0; i < n; i++) { cE += mE(i); cN += mN(i); }
  cE /= n; cN /= n;
  // altezza: media dei giri che ce l'hanno (tracker dal 29/11/2026), se no piatta
  const withY = drivers.filter((d) => d.P.y);
  const Y = new Float32Array(n);
  if (withY.length) for (let i = 0; i < n; i++) { let s = 0; for (const d of withY) s += d.P.y[i]; Y[i] = s / withY.length; }

  const closed = cfg.loop;
  const lastLen = Math.hypot(mE(n - 1) - mE(0), mN(n - 1) - mN(0)); // pezzo che chiude l'anello
  const idx = (i) => (closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)));
  const segs = closed ? n : n - 1;
  const fe = new Float32Array(n), fn = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = idx(i - 2), b = idx(i + 2);
    const de = mE(b) - mE(a), dn = mN(b) - mN(a), L = Math.hypot(de, dn) || 1;
    fe[i] = de / L; fn[i] = dn / L;
  }
  // punto a distanza o (positiva = destra) dalla linea di mezzo
  const E = (i, o) => mE(i) + fn[i] * o - cE, N = (i, o) => mN(i) - fe[i] * o - cN;

  const canvasTex = (w, h, draw, nearest) => {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    draw(c.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (nearest) t.magFilter = THREE.NearestFilter;
    t.anisotropy = aniso;
    texs.push(t);
    return t;
  };
  const W2 = trackW / 2;
  // bordi: veri se i giri hanno i cordoli dal tracker, se no pista larga trackW
  const real = edges && edges.real;
  const eL = real ? (i) => edges.L[i] : () => -W2, eR = real ? (i) => edges.R[i] : () => W2;
  const add = (geo, mat, shadow) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = !!shadow; scene.add(m); return m; };

  // superficie lungo la pista: per ogni punto una fila di vertici, da sinistra a destra. cols = [(i) => [distanza, altezza]],
  // uv(o, metri, e, n, colonna) → [u, v]; color(i, o) → [r, g, b]; keep(i) sceglie i pezzi
  const rows = segs + 1;
  function surface(cols, uv, color, keep) {
    const C = cols.length, pos = [], uvs = [], col = [], ix = [];
    for (let r = 0; r < rows; r++) {
      const i = idx(r);
      for (let c = 0; c < C; c++) {
        const [o, dy] = cols[c](i), e = E(i, o), q = N(i, o);
        pos.push(e, Y[i] + dy, -q);
        const t = uv(o, r < n ? r * step : (n - 1) * step + lastLen, e, q, c);
        uvs.push(t[0], t[1]);
        if (color) { const k = color(i, o); col.push(k[0], k[1], k[2]); }
      }
      if (r === rows - 1 || (keep && !keep(i))) continue;
      for (let c = 0; c < C - 1; c++) { const a = r * C + c, b = a + C; ix.push(a, a + 1, b + 1, a, b + 1, b); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    if (color) g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(ix);
    g.computeVertexNormals();
    return g;
  }
  // la stessa texture letta a due grandezze: da lontano non si vede il motivo che si ripete
  const twoScale = (mat, k) => {
    mat.onBeforeCompile = (s) => {
      s.fragmentShader = s.fragmentShader.replace("#include <map_fragment>",
        `vec4 tx1 = texture2D(map, vMapUv), tx2 = texture2D(map, vMapUv.yx * ${k} + 0.37);
         diffuseColor.rgb *= mix(tx1.rgb, tx2.rgb, 0.42);`);
    };
    mat.customProgramCacheKey = () => "two" + k;
    return mat;
  };
  // media e minimo mobili lungo la pista
  const blur = (v, w) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) { let s = 0; for (let j = -w; j <= w; j++) s += v[idx(i + j)]; o[i] = s / (2 * w + 1); } return o; };
  const minF = (v, w) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) { let s = Infinity; for (let j = -w; j <= w; j++) s = Math.min(s, v[idx(i + j)]); o[i] = s; } return o; };
  // disegna anche oltre i bordi, così la texture si affianca senza righe
  const wrapDraw = (w, h, x, y, m, f) => { for (const a of x < m ? [0, w] : x > w - m ? [0, -w] : [0]) for (const b of y < m ? [0, h] : y > h - m ? [0, -h] : [0]) f(x + a, y + b); };
  const blotch = (g, w, h, x, y, r, c, al) => wrapDraw(w, h, x, y, r, (X, Z) => {
    const gr = g.createRadialGradient(X, Z, 0, X, Z, r);
    gr.addColorStop(0, `rgba(${c},${al})`); gr.addColorStop(1, `rgba(${c},0)`);
    g.fillStyle = gr; g.fillRect(X - r, Z - r, 2 * r, 2 * r);
  });

  // ---------------------------------------------------------------- asfalto
  const asphalt = canvasTex(512, 512, (g, w, h) => {
    const R = rng(5);
    g.fillStyle = "#747372"; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 60; k++) blotch(g, w, h, R() * w, R() * h, 30 + R() * 60, R() < 0.5 ? "0,0,0" : "255,255,255", 0.05);
    // sassolini chiari e scuri
    for (let k = 0; k < 26000; k++) {
      const s = 0.7 + R() * 1.8, l = R();
      g.fillStyle = l < 0.55 ? `rgba(18,18,20,${0.1 + R() * 0.3})` : `rgba(${l < 0.8 ? "205,203,198" : "178,160,140"},${0.08 + R() * 0.26})`;
      g.fillRect(R() * w, R() * h, s, s);
    }
    // crepe sottili
    g.strokeStyle = "rgba(20,20,22,0.35)"; g.lineWidth = 1;
    for (let k = 0; k < 5; k++) {
      let x = 80 + R() * 350, y = 80 + R() * 350, a = R() * 6.28;
      g.beginPath(); g.moveTo(x, y);
      for (let q = 0; q < 12; q++) { a += (R() - 0.5) * 1.2; x = clamp(x + Math.cos(a) * 8, 4, w - 4); y = clamp(y + Math.sin(a) * 8, 4, h - 4); g.lineTo(x, y); }
      g.stroke();
    }
  });
  // gomma lasciata a terra: più scura attorno alle linee dei piloti e dove si frena; polvere chiara verso i bordi
  const groove = new Float32Array(n), curvS = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const T of [drivers[0].P, drivers[1].P]) s += (T.x[i] - mE(i)) * fn[i] - (T.z[i] - mN(i)) * fe[i];
    groove[i] = s / 2;
    const a = idx(i - 4), b = idx(i + 4);
    curvS[i] = wrap(Math.atan2(fn[b], fe[b]) - Math.atan2(fn[a], fe[a])); // positiva = curva a sinistra
  }
  const brkS = blur(Float32Array.from({ length: n }, (_, i) => Math.max(A.brk[i], B.brk[i])), 4);
  const curvA = blur(curvS.map(Math.abs), 4);
  const LANES = 20, roadCols = [];
  for (let c = 0; c <= LANES; c++) roadCols.push((i) => [eL(i) + ((eR(i) - eL(i)) * c) / LANES, 0]);
  const roadCol = (i, o) => {
    const dark = 0.22 + 0.22 * clamp(brkS[i], 0, 1) + 0.16 * clamp(curvA[i] / 0.4, 0, 1);
    const d = o - groove[i];
    const two = Math.exp(-(((Math.abs(d) - 0.8) / 0.55) ** 2)) + 0.7 * Math.exp(-((d / 2.6) ** 2)); // due strisce di gomma più un alone
    const dust = 0.09 * (1 - smooth01(0.3, 2.2, Math.min(o - eL(i), eR(i) - o)));
    const v = 0.95 * (1 - dark * Math.min(1, two)) + dust + 0.1 * (noise((i * step) / 46, o / 7) - 0.5);
    return [v, v * 0.995, v * (0.985 - dust * 0.5)];
  };
  const roadMat = twoScale(new THREE.MeshStandardMaterial({ map: asphalt, bumpMap: asphalt, bumpScale: 0.6, vertexColors: true, roughness: 0.9, metalness: 0, envMapIntensity: 0.3 }), "0.137");
  add(surface(roadCols, (o, m) => [o / 4, m / 4], roadCol), roadMat, true);

  // linee bianche ai bordi, un po' consumate
  const paintTex = canvasTex(64, 256, (g, w, h) => {
    const R = rng(8);
    g.fillStyle = "#e9e9e6"; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 900; k++) { g.fillStyle = `rgba(90,90,92,${R() * 0.3})`; g.fillRect(R() * w, R() * h, 1 + R() * 3, 1 + R() * 3); }
  });
  const lineMat = new THREE.MeshStandardMaterial({ map: paintTex, roughness: 0.65, envMapIntensity: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const ribbon = (f, d1, d2, dy) => [(i) => [f(i) + d1, dy], (i) => [f(i) + d2, dy]];
  add(surface(ribbon(eL, 0.15, 0.32, 0.01), (o, m, e, q, c) => [c, m / 3]), lineMat, true);
  add(surface(ribbon(eR, -0.32, -0.15, 0.01), (o, m, e, q, c) => [c, m / 3]), lineMat, true);

  // cordoli bianchi e rossi: dove ci sono passate sopra le ruote (giri nuovi) o, a stima, dove la pista gira
  // (almeno ~10° in 40 m). Quelli veri stanno a cavallo del bordo, così la ruota che ci passa sopra è sul cordolo
  const corner = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (Math.abs(curvS[i]) > 0.18) corner[i] = 1;
  const kerbOn = (i) => { for (let j = -2; j <= 2; j++) if (corner[idx(i + j)]) return true; return false; };
  const kerbTex = canvasTex(64, 128, (g, w, h) => {
    const R = rng(3);
    g.fillStyle = "#b91f28"; g.fillRect(0, 0, w, h / 2);
    g.fillStyle = "#e6e4df"; g.fillRect(0, h / 2, w, h / 2);
    for (let k = 0; k < 700; k++) { g.fillStyle = `rgba(40,38,38,${R() * 0.22})`; g.fillRect(R() * w, R() * h, 1 + R() * 2, 1 + R() * 8); } // strisciate di gomma
    g.fillStyle = "rgba(0,0,0,0.28)"; for (let y = 0; y < h; y += h / 4) g.fillRect(0, y, w, 1.5); // dentini
  });
  const kerbMat = new THREE.MeshStandardMaterial({ map: kerbTex, bumpMap: kerbTex, bumpScale: 1, roughness: 0.6, envMapIntensity: 0.5, side: THREE.DoubleSide });
  // profilo: sale piano dalla pista, poi scende sull'erba
  const kerb = (f, sg, d0, d1, keep) => {
    const pr = [[0, 0.015], [0.35, 0.035], [0.8, 0.06], [1, -0.06]].map(([t, h]) => (i) => [f(i) + sg * (d0 + (d1 - d0) * t), h]);
    if (sg < 0) pr.reverse();
    add(surface(pr, (o, m, e, q, c) => [c / 3, m / 2], null, keep), kerbMat, true);
  };
  if (real) {
    const on = (k) => (i) => k[i] && k[idx(i + 1)];
    kerb(eL, -1, -0.5, 0.95, on(edges.kL));
    kerb(eR, 1, -0.5, 0.95, on(edges.kR));
  } else {
    kerb(eL, -1, 0, 1.1, kerbOn);
    kerb(eR, 1, 0, 1.1, kerbOn);
  }

  // ---------------------------------------------------------------- quanto posto c'è ai lati (senza finire su un altro pezzo di pista)
  const HC = 40, cells = new Map();
  for (let i = 0; i < n; i++) {
    const k = Math.floor((mE(i) - cE) / HC) + "," + Math.floor((mN(i) - cN) / HC);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(i);
  }
  // distanza dal punto di pista più vicino (40 = nessuno entro 40 m)
  function nearD(e, q) {
    let b = HC * HC;
    const ce = Math.floor(e / HC), cn = Math.floor(q / HC);
    for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) {
      const l = cells.get(ce + a + "," + (cn + c));
      if (l) for (const i of l) { const x = mE(i) - cE - e, y = mN(i) - cN - q, d = x * x + y * y; if (d < b) b = d; }
    }
    return Math.sqrt(b);
  }
  // metri oltre il bordo: lim = fin dove arriva l'erba, bar = dove sta il guard-rail, grv = larghezza della ghiaia all'esterno delle curve
  function side(sg, f) {
    const lim = new Float32Array(n), want = new Float32Array(n), out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const e0 = Math.abs(f(i));
      let w = 1.2;
      for (let d = 2; d <= 26; d += 2) {
        const o = f(i) + sg * d;
        if (nearD(E(i, o), N(i, o)) < Math.min(38, e0 + d) * 0.93 - 1) break;
        w = d;
      }
      lim[i] = w;
      out[i] = clamp((curvS[i] * sg - 0.12) / 0.2, 0, 1); // lato destro e curva a sinistra = esterno
      want[i] = 9 + 9 * out[i];
    }
    const L = blur(minF(lim, 3), 3), bw = blur(want, 10), gr = blur(blur(out, 8), 5);
    const bar = new Float32Array(n), grv = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      bar[i] = Math.min(bw[i], L[i] - 2.5);
      grv[i] = Math.min(11 * Math.min(1, gr[i] * 1.6), bar[i] - 4.5);
    }
    return { sg, f, lim: L, bar, grv };
  }
  const SIDES = [side(-1, eL), side(1, eR)];

  // ---------------------------------------------------------------- erba
  const grassTex = canvasTex(1024, 1024, (g, w, h) => {
    const R = rng(21);
    g.fillStyle = "#475c30"; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 140; k++) blotch(g, w, h, R() * w, R() * h, 40 + R() * 110, ["46,66,22", "112,118,58", "84,104,44", "128,112,66"][Math.floor(R() * 4)], 0.2);
    // fili d'erba: prima quelli scuri sotto, poi quelli chiari
    for (let k = 0; k < 30000; k++) {
      const x = R() * w, y = R() * h, l = 5 + R() * 12, a = R() * 6.28, v = 0.55 + (k / 30000) * 0.6 + R() * 0.25, dry = R() < 0.12;
      g.strokeStyle = `rgba(${Math.round((dry ? 132 : 76) * v)},${Math.round((dry ? 124 : 112) * v)},${Math.round((dry ? 80 : 54) * v)},0.55)`;
      g.lineWidth = 0.8 + R() * 1.2;
      wrapDraw(w, h, x, y, 18, (X, Z) => { g.beginPath(); g.moveTo(X, Z); g.quadraticCurveTo(X + Math.cos(a) * l * 0.5, Z + Math.sin(a) * l * 0.5, X + Math.cos(a + 0.5) * l, Z + Math.sin(a + 0.5) * l); g.stroke(); });
    }
  });
  const grassMat = twoScale(new THREE.MeshLambertMaterial({ map: grassTex, vertexColors: true, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }), "0.0713");
  const GT = 4.5; // metri coperti da una ripetizione
  const grassCol = (e, q) => {
    const v = 0.95 + fbm(e / 60, q / 60, 3) * 0.75 + noise(e / 9, q / 9) * 0.16, y = noise(e / 130 + 5, q / 130);
    return [v * (0.94 + y * 0.28), v, v * (0.95 - y * 0.12)];
  };
  // [metri oltre il bordo, altezza]: piana fino al guard-rail, poi scende e si infila sotto il terreno
  const VERGE = [
    () => [0.02, -0.02],
    (s, i) => [Math.min(0.9, s.lim[i] * 0.3), -0.05],
    (s, i) => [Math.min(3, s.lim[i] * 0.5), -0.06],
    (s, i) => [Math.max(Math.min(3.5, s.lim[i] * 0.6), s.bar[i] * 0.65), -0.08],
    (s, i) => [Math.max(s.lim[i] * 0.7, s.bar[i] + 0.8), -0.12],
    (s, i) => [s.lim[i], -0.7],
    (s, i) => [s.lim[i] + 1.5, -6],
  ];
  for (const s of SIDES) {
    const cols = VERGE.map((v) => (i) => { const [d, h] = v(s, i); return [s.f(i) + s.sg * d, h]; });
    if (s.sg < 0) cols.reverse();
    add(surface(cols, (o, m, e, q) => [e / GT, q / GT], (i, o) => {
      const d = Math.abs(o - s.f(i)), c = grassCol(E(i, o), N(i, o)), w = 1 - smooth01(0.2, 2.5, d); // erba calpestata accanto alla pista
      const mow = d < s.bar[i] ? (Math.floor((i * step) / 20) % 2 ? 0.05 : -0.05) : 0; // strisce del taglio
      return [c[0] * (1 + w * 0.14 + mow), c[1] * (1 - w * 0.06 + mow), c[2] * (1 - w * 0.02 + mow)];
    }), grassMat, true);
  }

  // ghiaia all'esterno delle curve
  const gravelTex = canvasTex(512, 512, (g, w, h) => {
    const R = rng(14);
    g.fillStyle = "#a3927a"; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 15000; k++) {
      const v = 0.55 + R() * 0.65;
      g.fillStyle = `rgba(${Math.round(186 * v)},${Math.round(168 * v)},${Math.round(142 * v)},0.75)`;
      g.beginPath(); g.ellipse(R() * w, R() * h, 1 + R() * 2.6, 0.8 + R() * 1.8, R() * 3.14, 0, 6.28); g.fill();
    }
  });
  const gravelMat = twoScale(new THREE.MeshLambertMaterial({ map: gravelTex }), "0.117");
  for (const s of SIDES) {
    const G0 = 2.6, wob = (i, k) => (noise((i * step) / 11, k) - 0.5) * 0.9;
    const cols = [(i) => [s.f(i) + s.sg * (G0 + wob(i, 1)), -0.03], (i) => [s.f(i) + s.sg * (G0 + s.grv[i] * 0.5), -0.03], (i) => [s.f(i) + s.sg * (G0 + s.grv[i] + wob(i, 7)), -0.05]];
    if (s.sg < 0) cols.reverse();
    add(surface(cols, (o, m, e, q) => [e / 3, q / 3], null, (i) => s.grv[i] > 1.2 && s.grv[idx(i + 1)] > 1.2), gravelMat, true);
  }

  // ---------------------------------------------------------------- terreno attorno: segue le altezze della pista, più lontano diventa collina
  let x0 = Infinity, x1 = -Infinity, q0 = Infinity, q1 = -Infinity;
  for (let i = 0; i < n; i++) { x0 = Math.min(x0, mE(i) - cE); x1 = Math.max(x1, mE(i) - cE); q0 = Math.min(q0, mN(i) - cN); q1 = Math.max(q1, mN(i) - cN); }
  const MARG = 750;
  x0 -= MARG; x1 += MARG; q0 -= MARG; q1 += MARG;
  const CELL = Math.max(14, Math.sqrt(((x1 - x0) * (q1 - q0)) / 24000));
  const gx = Math.ceil((x1 - x0) / CELL) + 1, gq = Math.ceil((q1 - q0) / CELL) + 1;
  const TH = new Float32Array(gx * gq), TD = new Float32Array(gx * gq); // altezza e distanza dalla pista
  {
    const st = Math.max(1, Math.ceil(n / 700)), px = [], pq = [], py = [];
    for (let i = 0; i < n; i += st) { px.push(mE(i) - cE); pq.push(mN(i) - cN); py.push(Y[i]); }
    const pos = new Float32Array(gx * gq * 3), uv = new Float32Array(gx * gq * 2), col = new Float32Array(gx * gq * 3), ix = [];
    const near = (CELL * 1.7 + 8) ** 2;
    for (let b = 0; b < gq; b++) for (let a = 0; a < gx; a++) {
      const k = b * gx + a, e = x0 + a * CELL, q = q0 + b * CELL;
      let sw = 0, sy = 0, dm = Infinity, low = Infinity;
      for (let p = 0; p < px.length; p++) {
        const dx = px[p] - e, dq = pq[p] - q, d2 = dx * dx + dq * dq + 1, w = 1 / (d2 * d2);
        sw += w; sy += w * py[p];
        if (d2 < dm) dm = d2;
        if (d2 < near && py[p] < low) low = py[p];
      }
      const d = Math.sqrt(dm);
      let h = sy / sw - 1.6 + 0.7 * smooth01(34, 70, d);
      if (low < Infinity) h = Math.min(h, low - 1.5); // mai sopra l'asfalto
      h += smooth01(70, 420, d) * (fbm(e / 260 + 3, q / 260 + 8, 4) - 0.32) * 34 + smooth01(400, 760, d) * 38 * (0.35 + fbm(e / 340, q / 340, 3));
      TH[k] = h; TD[k] = d;
      pos.set([e, h, -q], k * 3); uv.set([e / GT, q / GT], k * 2);
      col.set(grassCol(e, q), k * 3);
      if (a < gx - 1 && b < gq - 1) ix.push(k, k + 1, k + gx + 1, k, k + gx + 1, k + gx);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setIndex(ix);
    g.computeVertexNormals();
    add(g, grassMat, true);
  }
  const bil = (F, e, q) => {
    const u = clamp((e - x0) / CELL, 0, gx - 1.001), v = clamp((q - q0) / CELL, 0, gq - 1.001), a = Math.floor(u), b = Math.floor(v), s = u - a, t = v - b, k = b * gx + a;
    return F[k] * (1 - s) * (1 - t) + F[k + 1] * s * (1 - t) + F[k + gx] * (1 - s) * t + F[k + gx + 1] * s * t;
  };

  // due quadri verticali incrociati, alti 1 (alberi e ciuffi d'erba)
  const crossGeo = () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0, 0, 0, -0.5, 0, 0, 0.5, 0, 1, 0.5, 0, 1, -0.5], 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
    return g;
  };
  // ---------------------------------------------------------------- alberi a boschetti, mai vicino alla pista
  {
    const tree = (seed, pine) => canvasTex(256, 256, (g, w, h) => {
      const R = rng(seed);
      g.fillStyle = "#3c3024"; g.fillRect(w / 2 - 4, h * 0.6, 8, h * 0.4);
      for (let k = 0; k < 1500; k++) {
        let x, y, r;
        if (pine) { const v = R(); y = h * (0.03 + 0.85 * v); x = w / 2 + (R() - 0.5) * w * 0.62 * v * (0.75 + 0.25 * Math.sin(v * 46)); r = 2 + R() * 4; }
        else { const a = R() * 6.28, q = Math.sqrt(R()), lobe = 0.84 + 0.16 * Math.sin(a * 5 + seed); x = w / 2 + Math.cos(a) * q * w * 0.43 * lobe; y = h * 0.5 + Math.sin(a) * q * h * 0.43 * lobe; r = 3 + R() * 7; }
        const li = 0.42 + 1.0 * (k / 1500) * (1 - (y / h) * 0.75) + R() * 0.3;
        g.fillStyle = pine ? `rgb(${44 * li},${66 * li},${40 * li})` : `rgb(${76 * li},${98 * li},${42 * li})`;
        g.beginPath(); g.arc(x, y, r, 0, 6.28); g.fill();
      }
    });
    const geo = crossGeo(), R = rng(77), lists = [[], [], []], o3 = new THREE.Object3D(), c = new THREE.Color();
    let tries = 0, count = 0;
    while (count < 3200 && tries++ < 60000) {
      // la maggior parte lungo la pista, il resto sparsi
      let e, q;
      if (R() < 0.75) { const i = Math.floor(R() * n), o = (R() < 0.5 ? -1 : 1) * (38 + R() * 150); e = E(i, o); q = N(i, o); }
      else { e = x0 + R() * (x1 - x0); q = q0 + R() * (q1 - q0); }
      if (e < x0 || e > x1 || q < q0 || q > q1) continue;
      if (fbm(e / 120 + 40, q / 120, 3) < 0.46 || nearD(e, q) < 37 || bil(TD, e, q) < 38) continue;
      const kind = noise(e / 200, q / 200 + 9) < 0.42 ? 0 : R() < 0.5 ? 1 : 2, hh = (kind ? 7 : 10) + R() * 7;
      lists[kind].push([e, bil(TH, e, q) - 0.4, -q, hh, R() * 6.28, 0.75 + R() * 0.45]);
      count++;
    }
    [tree(4, true), tree(9, false), tree(15, false)].forEach((t, k) => {
      if (!lists[k].length) return;
      const m = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ map: t, alphaTest: 0.45, side: THREE.DoubleSide }), lists[k].length);
      lists[k].forEach(([x, y, z, hh, a, v], j) => {
        o3.position.set(x, y, z); o3.rotation.y = a; o3.scale.set(hh * (k ? 0.95 : 0.6), hh, hh * (k ? 0.95 : 0.6)); o3.updateMatrix();
        m.setMatrixAt(j, o3.matrix); m.setColorAt(j, c.setRGB(v, v, v * 0.95));
      });
      m.frustumCulled = false;
      scene.add(m);
    });
  }

  // ---------------------------------------------------------------- guard-rail con i paletti
  {
    const steel = new THREE.MeshStandardMaterial({ color: 0xa4a9ad, roughness: 0.45, metalness: 0.65, side: THREE.DoubleSide });
    const postMat = new THREE.MeshStandardMaterial({ color: 0x6d7276, roughness: 0.6, metalness: 0.5 });
    const PR = [[0.32, 0], [0.4, 0.07], [0.47, 0], [0.54, 0.07], [0.62, 0], [0.7, 0], [0.78, 0.07], [0.85, 0], [0.92, 0.07], [1.0, 0]]; // due lame ondulate
    const posts = [];
    for (const s of SIDES) {
      const on = (i) => s.bar[i] > 3.2 && s.bar[idx(i + 1)] > 3.2;
      add(surface(PR.map(([h, d]) => (i) => [s.f(i) + s.sg * (s.bar[i] - d), h - 0.08]), () => [0, 0], null, on), steel, true);
      for (let i = 0; i < segs; i++) if (on(i)) { const o = s.f(i) + s.sg * (s.bar[i] + 0.08); posts.push([E(i, o), Y[i] + 0.38, -N(i, o), Math.atan2(fn[i], fe[i])]); }
    }
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(0.09, 1, 0.12), postMat, Math.max(1, posts.length)), o3 = new THREE.Object3D();
    m.count = posts.length;
    posts.forEach(([x, y, z, a], j) => { o3.position.set(x, y, z); o3.rotation.y = a; o3.updateMatrix(); m.setMatrixAt(j, o3.matrix); });
    m.frustumCulled = false;
    scene.add(m);
  }

  // ---------------------------------------------------------------- ciuffi d'erba vicino alla tua auto (si spostano con lei)
  const TUFT_R = 16, TUFT_N = 130;
  const tufts = (() => {
    const t = canvasTex(128, 64, (g, w, h) => {
      const R = rng(31);
      for (let k = 0; k < 90; k++) {
        const x = 8 + R() * (w - 16), l = h * (0.35 + R() * 0.6), v = 0.6 + R() * 0.55;
        g.strokeStyle = `rgb(${122 * v},${150 * v},${74 * v})`; g.lineWidth = 1.5 + R();
        g.beginPath(); g.moveTo(x, h); g.quadraticCurveTo(x, h - l * 0.6, x + (R() - 0.5) * 22, h - l); g.stroke();
      }
    });
    const m = new THREE.InstancedMesh(crossGeo(), new THREE.MeshBasicMaterial({ map: t, alphaTest: 0.4, side: THREE.DoubleSide }), (2 * TUFT_R + 1) * TUFT_N);
    m.frustumCulled = false;
    scene.add(m);
    return m;
  })();
  let tuftAt = -1;
  function placeTufts(ci) {
    if (ci === tuftAt) return;
    tuftAt = ci;
    const o3 = new THREE.Object3D(), c = new THREE.Color();
    let k = 0;
    for (let j = -TUFT_R; j <= TUFT_R; j++) {
      if (!closed && (ci + j < 0 || ci + j > n - 2)) continue;
      const i = idx(ci + j), i2 = idx(i + 1), R = rng(i * 7919 + 13); // sempre gli stessi ciuffi nello stesso punto
      for (let q = 0; q < TUFT_N; q++) {
        const s = SIDES[q & 1], d = 1.3 + R() * R() * 14, f = R(), h = 0.06 + R() * 0.12, a = R() * 3.14, v = 0.75 + R() * 0.4;
        if (d > s.lim[i] - 1.5 || d > s.bar[i] + 3) continue;
        if (s.grv[i] > 0.4 && d > 1.6 && d < s.grv[i] + 3.6) continue;
        const o = s.f(i) + s.sg * d, o2 = s.f(i2) + s.sg * d;
        o3.position.set(E(i, o) * (1 - f) + E(i2, o2) * f, Y[i] * (1 - f) + Y[i2] * f - 0.1, -(N(i, o) * (1 - f) + N(i2, o2) * f));
        o3.rotation.y = a; o3.scale.set(0.3 + h, h, 0.3 + h); o3.updateMatrix();
        tufts.setMatrixAt(k, o3.matrix); tufts.setColorAt(k, c.setRGB(v, v, v));
        k++;
      }
    }
    tufts.count = k;
    tufts.instanceMatrix.needsUpdate = true;
    if (tufts.instanceColor) tufts.instanceColor.needsUpdate = true;
  }

  // ---------------------------------------------------------------- traguardo: fascia a scacchi per terra e portale sopra la pista
  {
    const pos = [];
    const f2 = 3.2; // metri
    const rise = (Y[1] - Y[0]) / (Math.hypot(mE(1) - mE(0), mN(1) - mN(0)) || 1);
    const pt = (o, a) => [mE(0) + fn[0] * o + fe[0] * a - cE, Y[0] + rise * a + 0.02, -(mN(0) - fe[0] * o + fn[0] * a - cN)];
    for (const v of [pt(eL(0), 0), pt(eR(0), 0), pt(eR(0), f2), pt(eL(0), 0), pt(eR(0), f2), pt(eL(0), f2)]) pos.push(...v);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
    const chk = canvasTex(16, 4, (c) => { for (let x = 0; x < 16; x++) for (let y = 0; y < 4; y++) { c.fillStyle = (x + y) % 2 ? "#111" : "#f4f4f4"; c.fillRect(x, y, 1, 1); } }, true);
    g.computeVertexNormals();
    add(g, new THREE.MeshStandardMaterial({ map: chk, roughness: 0.8, envMapIntensity: 0.3, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), true);

    // portale: due pilastri fuori pista e un traversone con gli scacchi; x avanti, z destra come le auto
    const out = (s) => clamp(s.bar[0] - 0.8, 1.2, 3.5), zL = eL(0) - out(SIDES[0]), zR = eR(0) + out(SIDES[1]);
    const W = zR - zL, zc = (zL + zR) / 2, H0 = 7.6, HB = 1.7, TX = 0.7;
    const G = new THREE.Group();
    G.position.set(mE(0) - cE, Y[0], -(mN(0) - cN));
    G.rotation.y = Math.atan2(fn[0], fe[0]);
    const part = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; G.add(m); return m; };
    const dark = new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.5, metalness: 0.4 });
    const whiteM = new THREE.MeshStandardMaterial({ color: 0xe9e9e6, roughness: 0.6 });
    part(new THREE.BoxGeometry(TX, HB, W + 0.9).translate(0, H0 + HB / 2, zc), dark);
    for (const z of [zL, zR]) {
      part(new THREE.BoxGeometry(TX, H0 + 3, 0.7).translate(0, (H0 - 3) / 2, z), dark);
      part(new THREE.BoxGeometry(TX + 0.5, 1.1, 1.1).translate(0, 0.2, z), whiteM); // base
    }
    // pannello: scacchi ai lati e scritta al centro, sulle due facce
    const cw = 2048, ch = Math.round((cw * HB) / W), sq = ch / 4;
    const board = canvasTex(cw, ch, (c) => {
      c.fillStyle = "#0c0d10"; c.fillRect(0, 0, cw, ch);
      c.font = `900 ${Math.round(ch * 0.62)}px 'Titillium Web', sans-serif`;
      c.textAlign = "center"; c.textBaseline = "middle";
      const half = c.measureText("TRAGUARDO").width / 2 + sq;
      for (let y = 0; y < 4; y++) for (let x = 0; (x + 1) * sq < cw / 2 - half; x++) {
        c.fillStyle = (x + y) % 2 ? "#111" : "#f4f4f4";
        c.fillRect(x * sq, y * sq, sq + 0.5, sq + 0.5);
        c.fillRect(cw - (x + 1) * sq, y * sq, sq + 0.5, sq + 0.5);
      }
      c.fillStyle = "#f4f4f4"; c.fillText("TRAGUARDO", cw / 2, ch * 0.54);
    });
    const boardMat = new THREE.MeshStandardMaterial({ map: board, roughness: 0.7, envMapIntensity: 0.4, emissive: 0xffffff, emissiveMap: board, emissiveIntensity: 0.25 });
    for (const s of [1, -1]) part(new THREE.PlaneGeometry(W, HB).rotateY((s * PI) / 2).translate(s * (TX / 2 + 0.01), H0 + HB / 2, zc), boardMat).castShadow = false;
    // bandiere a scacchi sopra i pilastri
    const flagTex = canvasTex(96, 64, (c) => { for (let x = 0; x < 6; x++) for (let y = 0; y < 4; y++) { c.fillStyle = (x + y) % 2 ? "#111" : "#f4f4f4"; c.fillRect(x * 16, y * 16, 16, 16); } });
    const flagMat = new THREE.MeshStandardMaterial({ map: flagTex, roughness: 0.9, side: THREE.DoubleSide });
    for (const z of [zL, zR]) {
      part(new THREE.CylinderGeometry(0.05, 0.05, 3.2, 8).translate(0, H0 + HB + 1.6, z), whiteM);
      const fg = new THREE.PlaneGeometry(2.1, 1.4, 12, 1), p = fg.attributes.position;
      for (let k = 0; k < p.count; k++) { const u = p.getX(k) / 2.1 + 0.5; p.setZ(k, Math.sin(u * 5.5) * 0.16 * u); }
      part(fg.rotateY(-PI / 2).translate(0, H0 + HB + 2.4, z + 1.08), flagMat);
      fg.computeVertexNormals();
    }
    scene.add(G);
  }

  // ---------------------------------------------------------------- traiettorie
  const PED = [new THREE.Color(colors.green), new THREE.Color(0xe8ecf3), new THREE.Color(colors.red)];
  let lineMeshes = [], lineMode = null;
  function buildLines(mode) {
    for (const m of lineMeshes) { scene.remove(m); m.geometry.dispose(); m.material.dispose(); }
    lineMeshes = [];
    drivers.forEach((d, k) => {
      const T = d.T, P = d.P, half = k === 0 ? 0.16 : 0.12, dy = 0.04 + (drivers.length - k) * 0.004;
      const base = new THREE.Color(d.color);
      const right = (i) => {
        const a = idx(i - 1), b = idx(i + 1);
        const he = P.x[b] - P.x[a], hn = P.z[b] - P.z[a], L = Math.hypot(he, hn) || 1;
        return [hn / L, -he / L];
      };
      const pos = [], col = [];
      const pt = (i, s) => { const r = right(i); pos.push(P.x[i] + r[0] * s - cE, Y[i] + dy, -(P.z[i] + r[1] * s - cN)); };
      for (let i = 0; i < segs; i++) {
        const j = idx(i + 1);
        const c = mode === "drv" ? base : PED[T.brk[i] > 0.05 ? 2 : T.thr[i] >= 0.95 ? 0 : 1];
        pt(i, -half); pt(i, half); pt(j, half); pt(i, -half); pt(j, half); pt(j, -half);
        for (let v = 0; v < 6; v++) col.push(c.r, c.g, c.b);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, transparent: true, opacity: 0.82, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3 - k, polygonOffsetUnits: -3 - k }));
      scene.add(m);
      lineMeshes.push(m);
    });
    lineMode = mode;
  }

  // ---------------------------------------------------------------- auto: prototipo stile hypercar (forma inventata, nessun marchio)
  // assi dell'auto: x avanti, y alto, z destra
  const M = (o) => new THREE.MeshStandardMaterial(o);
  const carbon = M({ color: 0x16181b, roughness: 0.42, metalness: 0.35 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x05080d, roughness: 0.04, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.4 });
  const black = M({ color: 0x050506, roughness: 0.9, envMapIntensity: 0.2 });
  const tyre = M({ color: 0x17181a, roughness: 0.82, envMapIntensity: 0.5 });
  const rimMat = M({ color: 0x3a3e45, roughness: 0.3, metalness: 0.85 });
  const mark = M({ color: 0xf0c419, roughness: 0.7 });
  const white = new THREE.MeshPhysicalMaterial({ color: 0xf1f1ee, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.06 });
  const headMat = M({ color: 0xffffff, emissive: 0xf2f6ff, emissiveIntensity: 2.2 });
  const shared = new Set([carbon, glass, black, tyre, rimMat, mark, white, headMat]);

  // unisce più geometrie in una (un solo disegno per materiale)
  const merge = (list) => {
    const p = [], q = [];
    for (const src of list) {
      const g = src.index ? src.toNonIndexed() : src, a = g.attributes.position.array, b = g.attributes.normal.array;
      for (let k = 0; k < a.length; k++) { p.push(a[k]); q.push(b[k]); }
    }
    const o = new THREE.BufferGeometry();
    o.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    o.setAttribute("normal", new THREE.Float32BufferAttribute(q, 3));
    return o;
  };
  // volume liscio lungo x: sezioni [x, mezza larghezza, y sotto, y sopra, spigolo (2 = tondo, 6 = squadrato)]
  function loft(secs, z0 = 0, ROW = 40, RING = 28) {
    const pos = [], ix = [], S = secs.length;
    const cr = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
    for (let r = 0; r <= ROW; r++) {
      const u = (r / ROW) * (S - 1), k = Math.min(S - 2, Math.floor(u)), t = u - k;
      const at = (j, c) => secs[clamp(j, 0, S - 1)][c];
      const [x, w, a, b, e] = [0, 1, 2, 3, 4].map((c) => cr(at(k - 1, c), at(k, c), at(k + 1, c), at(k + 2, c), t));
      for (let m = 0; m < RING; m++) {
        const th = (m / RING) * 2 * PI, co = Math.cos(th), si = Math.sin(th);
        pos.push(x, (a + b) / 2 + ((b - a) / 2) * Math.sign(si) * Math.abs(si) ** (2 / e), z0 + w * Math.sign(co) * Math.abs(co) ** (2 / e));
      }
    }
    for (let r = 0; r < ROW; r++) for (let m = 0; m < RING; m++) {
      const a = r * RING + m, b = r * RING + ((m + 1) % RING), c = a + RING, d = b + RING;
      ix.push(a, b, d, a, d, c);
    }
    // tappi alle due estremità
    for (const end of [0, 1]) {
      const s = secs[end ? S - 1 : 0], c = pos.length / 3, o = end ? ROW * RING : 0;
      pos.push(s[0], (s[2] + s[3]) / 2, z0);
      for (let m = 0; m < RING; m++) { const a = o + m, b = o + ((m + 1) % RING); if (end) ix.push(c, a, b); else ix.push(c, b, a); }
    }
    // facce verso l'esterno
    let vol = 0;
    const V = (k) => [pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2] - z0];
    for (let k = 0; k < ix.length; k += 3) { const p = V(ix[k]), q = V(ix[k + 1]), s = V(ix[k + 2]); vol += p[0] * (q[1] * s[2] - q[2] * s[1]) - p[1] * (q[0] * s[2] - q[2] * s[0]) + p[2] * (q[0] * s[1] - q[1] * s[0]); }
    if (vol < 0) for (let k = 0; k < ix.length; k += 3) { const t = ix[k + 1]; ix[k + 1] = ix[k + 2]; ix[k + 2] = t; }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(ix);
    g.computeVertexNormals();
    return g;
  }
  const box = (w, h, d, x, y, z, rz = 0) => new THREE.BoxGeometry(w, h, d).rotateZ(rz).translate(x, y, z);
  const slab = (pts, depth, z) => {
    const s = new THREE.Shape();
    pts.forEach(([x, y], k) => (k ? s.lineTo(x, y) : s.moveTo(x, y)));
    return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }).translate(0, 0, z - depth / 2);
  };
  const both = (f) => [f(1), f(-1)];
  const XF = 1.52, XR = -1.5, ZW = 0.86; // ruote
  // scocca centrale: muso basso e stretto, poi sale verso l'abitacolo e resta alta sul cofano motore
  const TUB = [[2.5, 0.2, 0.2, 0.28, 3], [2.36, 0.34, 0.16, 0.36, 3], [1.9, 0.42, 0.14, 0.47, 3.2], [1.2, 0.5, 0.12, 0.57, 3.4], [0.6, 0.56, 0.12, 0.66, 3.6], [-0.4, 0.6, 0.12, 0.74, 3.6], [-1.3, 0.56, 0.14, 0.74, 3.2], [-2.1, 0.5, 0.24, 0.66, 3], [-2.38, 0.46, 0.34, 0.6, 3]];
  const paintGeo = merge([
    loft(TUB),
    // parafanghi: davanti alti e staccati dal muso, dietro lunghi fino alla coda
    ...both((s) => loft([[2.42, 0.13, 0.2, 0.34, 3], [2.3, 0.19, 0.16, 0.5, 3.2], [1.95, 0.225, 0.14, 0.7, 3.6], [1.52, 0.235, 0.14, 0.785, 4], [1.05, 0.22, 0.14, 0.7, 3.6], [0.7, 0.16, 0.16, 0.5, 3.2], [0.5, 0.08, 0.2, 0.32, 3]], s * 0.765)),
    ...both((s) => loft([[-0.35, 0.1, 0.3, 0.5, 2.6], [-0.65, 0.19, 0.18, 0.66, 3], [-1.05, 0.23, 0.14, 0.81, 3.6], [-1.5, 0.24, 0.14, 0.865, 4], [-1.95, 0.23, 0.18, 0.83, 3.8], [-2.3, 0.21, 0.34, 0.76, 3.6], [-2.42, 0.19, 0.44, 0.71, 3.4]], s * 0.76)),
    // cofano motore che scende dietro l'abitacolo
    loft([[-0.2, 0.36, 0.6, 1.02, 2.6], [-0.6, 0.35, 0.6, 1.06, 2.5], [-1.1, 0.26, 0.6, 0.99, 2.4], [-1.7, 0.16, 0.6, 0.86, 2.3], [-2.2, 0.08, 0.58, 0.72, 2.2]]),
    slab([[-0.75, 0.98], [-1.15, 1.2], [-2.25, 1.2], [-2.36, 0.64], [-1.7, 0.8]], 0.03, 0), // pinna
    ...both((s) => box(0.14, 0.09, 0.18, 0.6, 0.85, s * 0.66)), // specchi
  ]);
  const paint2Geo = merge([
    ...both((s) => loft([[0.62, 0.1, 0.2, 0.42, 4], [0.4, 0.19, 0.16, 0.56, 4], [-0.3, 0.23, 0.14, 0.6, 4], [-0.9, 0.2, 0.14, 0.56, 4], [-1.1, 0.14, 0.16, 0.5, 4]], s * 0.7)), // fiancate
    ...both((s) => slab([[-1.98, 0.74], [-1.9, 1.22], [-2.5, 1.22], [-2.5, 0.74]], 0.025, s * 0.965)), // paratie dell'ala
  ]);
  const whiteGeo = loft(TUB.slice(0, 6).map(([x, , , b]) => [x - 0.01, 0.085, b - 0.1, b + 0.008, 5])); // striscia sul muso
  const carbonGeo = merge([
    box(4.5, 0.05, 1.78, -0.05, 0.1, 0), // fondo
    loft([[2.62, 0.7, 0.06, 0.085, 5], [2.4, 0.94, 0.055, 0.1, 6], [1.95, 0.96, 0.06, 0.11, 6]]), // splitter
    ...both((s) => box(0.3, 0.02, 0.1, 2.3, 0.34, s * 0.97, -0.3)), // alette
    ...both((s) => box(0.06, 0.03, 0.32, 0.6, 0.82, s * 0.46)), // bracci degli specchi
    loft([[-1.96, 0.96, 1.15, 1.17, 6], [-2.1, 0.96, 1.135, 1.185, 6], [-2.36, 0.96, 1.16, 1.185, 6]]), // ala
    box(0.14, 0.018, 1.92, -2.44, 1.215, 0, -0.35), // flap
    ...both((s) => slab([[-2.0, 0.66], [-1.82, 1.2], [-2.06, 1.25], [-2.2, 1.18], [-2.06, 1.2], [-2.2, 0.66]], 0.025, s * 0.3)), // attacchi a collo di cigno
    box(0.34, 0.3, 1.5, -2.28, 0.34, 0, -0.3), // estrattore
    ...[-0.55, -0.28, 0, 0.28, 0.55].map((z) => box(0.4, 0.22, 0.02, -2.42, 0.25, z)),
    loft([[-0.15, 0.1, 1.04, 1.15, 3], [-0.35, 0.12, 1.02, 1.17, 3], [-0.8, 0.07, 1.0, 1.1, 2.6], [-1.1, 0.03, 0.96, 1.02, 2.4]]), // presa d'aria sul tetto
    box(0.01, 0.2, 0.01, 0.1, 1.2, 0.12), // antenna
  ]);
  const blackGeo = merge([
    ...both((s) => new THREE.CylinderGeometry(0.4, 0.4, 0.03, 32).rotateX(PI / 2).translate(XF, WHEEL_R, s * 0.99)), // passaruota
    ...both((s) => new THREE.CylinderGeometry(0.405, 0.405, 0.03, 32).rotateX(PI / 2).translate(XR, WHEEL_R, s * 0.988)),
    ...[0, 1, 2, 3].flatMap((k) => both((s) => box(0.05, 0.02, 0.26, 1.34 + k * 0.1, 0.785 - Math.abs(k - 1.8) * 0.004, s * 0.765))), // feritoie
    loft([[-0.13, 0.085, 1.055, 1.135, 3], [-0.16, 0.085, 1.055, 1.135, 3]], 0, 2, 16), // bocca della presa d'aria
  ]);
  // abitacolo: parabrezza avvolgente e tetto
  const glassGeo = loft([[1.02, 0.3, 0.52, 0.6, 3], [0.8, 0.4, 0.52, 0.76, 2.8], [0.4, 0.45, 0.55, 0.96, 2.7], [0.0, 0.46, 0.58, 1.06, 2.7], [-0.35, 0.44, 0.6, 1.08, 2.6], [-0.62, 0.38, 0.6, 1.05, 2.5]]);
  const roofGeo = loft([[0.16, 0.2, 1.0, 1.045, 3], [0.0, 0.3, 1.0, 1.075, 3], [-0.35, 0.31, 1.0, 1.1, 3], [-0.75, 0.28, 0.98, 1.065, 3]]);
  const headGeo = merge(both((s) => merge([box(0.05, 0.035, 0.24, 2.23, 0.585, s * 0.77, 0.9), box(0.05, 0.16, 0.03, 2.29, 0.47, s * 0.885, 0.35)])));
  const tailGeo = merge([box(0.03, 0.035, 1.5, -2.445, 0.64, 0), ...both((s) => box(0.03, 0.24, 0.05, -2.5, 1.02, s * 0.965)), ...both((s) => box(0.03, 0.2, 0.06, -2.43, 0.56, s * 0.8)), box(0.03, 0.06, 0.1, -2.5, 0.42, 0)]);

  // ruota: gomma stondata, cerchio a razze doppie, disco del freno
  const HW = 0.165;
  const lathe = (pts, seg) => new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), seg).rotateX(PI / 2);
  const tyreGeo = lathe([[0.235, -HW + 0.01], [0.29, -HW], [0.335, -HW + 0.012], [WHEEL_R - 0.004, -HW + 0.045], [WHEEL_R, -0.06], [WHEEL_R, 0.06], [WHEEL_R - 0.004, HW - 0.045], [0.335, HW - 0.012], [0.29, HW], [0.235, HW - 0.01]], 36);
  const rimGeo = merge([
    lathe([[0.215, -HW + 0.02], [0.245, -HW + 0.006], [0.245, HW - 0.006], [0.215, HW - 0.02]], 32),
    ...[0, 1, 2, 3, 4].flatMap((k) => [-0.16, 0.16].flatMap((d) => [1, -1].map((s) => new THREE.BoxGeometry(0.2, 0.03, 0.025).translate(0.125, 0, s * (HW - 0.035)).rotateZ((k * 2 * PI) / 5 + d)))),
    new THREE.CylinderGeometry(0.05, 0.05, 2 * HW - 0.03, 16).rotateX(PI / 2),
  ]);
  const wellGeo = new THREE.CylinderGeometry(0.235, 0.235, 0.2, 28).rotateX(PI / 2);
  const discGeo = new THREE.CylinderGeometry(0.185, 0.185, 0.235, 28).rotateX(PI / 2);
  const ringGeo = merge([1, -1].map((s) => new THREE.TorusGeometry(0.305, 0.006, 6, 40, PI * 0.55).translate(0, 0, s * (HW - 0.001))));
  const carGeos = [paintGeo, paint2Geo, whiteGeo, carbonGeo, blackGeo, glassGeo, roofGeo, headGeo, tailGeo, tyreGeo, rimGeo, wellGeo, discGeo, ringGeo];
  const mesh = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; return m; };

  function label(text, color) {
    const c = document.createElement("canvas");
    c.width = 512; c.height = 96;
    const g = c.getContext("2d");
    g.font = "700 50px 'Titillium Web', sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.lineWidth = 12; g.strokeStyle = "rgba(0,0,0,0.85)"; g.lineJoin = "round";
    g.strokeText(text, 256, 50);
    g.fillStyle = color; g.fillText(text, 256, 50);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, toneMapped: false, fog: false }));
    s.scale.set(4.4, 0.825, 1);
    s.position.set(0, 2.1, 0);
    s.renderOrder = 10;
    return s;
  }
  function buildCar(color, nick) {
    const body = (c) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.45, metalness: 0.1, envMapIntensity: 0.75, clearcoat: 1, clearcoatRoughness: 0.04 });
    // un po' più scura del colore del pilota: con il sole torna viva
    const paint = body(new THREE.Color(color).multiplyScalar(0.72)), paint2 = body(new THREE.Color(color).multiplyScalar(0.05));
    const brake = M({ color: 0x5a0a0a, emissive: 0xff1a1a, emissiveIntensity: 0.6 });
    const disc = M({ color: 0x2a2523, roughness: 0.6, emissive: 0xff4a10, emissiveIntensity: 0 });
    const g = new THREE.Group(), b = new THREE.Group(); // b: scocca che beccheggia e rolla, le ruote restano a terra
    for (const [geo, mat] of [[paintGeo, paint], [paint2Geo, paint2], [whiteGeo, white], [carbonGeo, carbon], [blackGeo, black], [glassGeo, glass], [roofGeo, paint], [headGeo, headMat], [tailGeo, brake]]) b.add(mesh(geo, mat));
    g.add(b);
    // ruote: le anteriori dentro un perno che sterza
    const wheels = [], pivots = [];
    for (const [x, z, front] of [[XF, ZW, 1], [XF, -ZW, 1], [XR, ZW, 0], [XR, -ZW, 0]]) {
      const w = new THREE.Group(), p = new THREE.Group();
      for (const [geo, mat] of [[tyreGeo, tyre], [rimGeo, rimMat], [wellGeo, black], [discGeo, disc], [ringGeo, mark]]) w.add(mesh(geo, mat));
      p.position.set(x, WHEEL_R, z); p.add(w); g.add(p);
      if (front) pivots.push(p);
      wheels.push(w);
    }
    g.add(label(nick, color));
    scene.add(g);
    return { g, b, wheels, pivots, brake, disc };
  }
  const cars = drivers.map((d) => buildCar(d.color, d.nick));
  // accelerazioni (in g) ricavate dal giro, avanti/indietro e di lato: muovono la scocca
  const dyn = drivers.map(({ T, P }) => {
    const ax = new Float32Array(n), ay = new Float32Array(n);
    for (let i = closed ? 0 : 2; i < (closed ? n : n - 2); i++) {
      const a = idx(i - 2), b = idx(i + 2);
      const v = T.speed[i] / 3.6, dv = (T.speed[b] - T.speed[a]) / 3.6 / (4 * step);
      ax[i] = clamp((v * dv) / 9.81, -4, 2);
      const h1 = Math.atan2(P.z[i] - P.z[a], P.x[i] - P.x[a]), h2 = Math.atan2(P.z[b] - P.z[i], P.x[b] - P.x[i]);
      ay[i] = clamp((v * v * wrap(h2 - h1)) / (2 * step) / 9.81, -4, 4);
    }
    return { ax: blur(ax, 2), ay: blur(ay, 2) };
  });

  // ---------------------------------------------------------------- tifosi: gorilla e scimmie (disegno originale) su una tribunetta
  // dietro il guard-rail, in un punto a caso che cambia ogni volta che si apre il 3D
  const fans = (() => {
    // posti buoni: pista dritta, guard-rail davanti, spazio dietro, lontano dal traguardo; si preferisce dove si va piano
    const spots = [];
    for (const s of SIDES) for (let i = 8; i < n - 8; i++) {
      if (Math.min(i, n - i) * step < 150) continue;
      let ok = true;
      for (let j = -4; j <= 4 && ok; j++) { const k = idx(i + j); ok = s.bar[k] > 3.2 && s.lim[k] - s.bar[k] > 2 && Math.abs(curvS[k]) < 0.14 && Math.abs(s.bar[k] - s.bar[i]) < 0.7; }
      if (!ok) continue;
      const o = s.f(i) + s.sg * (s.bar[i] + 5);
      if (nearD(E(i, o), N(i, o)) < Math.min(38, Math.abs(o)) * 0.9) continue; // dietro non c'è un altro pezzo di pista
      spots.push({ s, i, v: B.speed[i] });
    }
    if (!spots.length) return null;
    spots.sort((a, b) => a.v - b.v);
    const { s, i } = spots[Math.floor(Math.random() * Math.ceil(spots.length * 0.4))];
    const Q = rng(i * 31 + 7);

    // pezzi colorati uniti in un solo disegno
    const join = (list) => {
      const p = [], q = [], c = [], k = new THREE.Color();
      for (const [g0, color] of list) {
        const g = g0.index ? g0.toNonIndexed() : g0, a = g.attributes.position.array, b = g.attributes.normal.array;
        k.set(color);
        for (let v = 0; v < a.length; v++) { p.push(a[v]); q.push(b[v]); }
        for (let v = 0; v < a.length / 3; v++) c.push(k.r, k.g, k.b);
      }
      const o = new THREE.BufferGeometry();
      o.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
      o.setAttribute("normal", new THREE.Float32BufferAttribute(q, 3));
      o.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
      return o;
    };
    const ball = (x, y, z, rx, ry = rx, rz = rx) => new THREE.SphereGeometry(1, 16, 12).scale(rx, ry, rz).translate(x, y, z);
    const dome = (x, y, z, r, h) => new THREE.SphereGeometry(1, 18, 8, 0, 2 * PI, 0, PI / 2).scale(r, h, r).translate(x, y, z);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, envMapIntensity: 0.45, side: THREE.DoubleSide });
    const INK = 0x14161a, EYE = 0xfafafa, TEETH = 0xfdf8ea;

    const root = new THREE.Group(), o0 = s.f(i) + s.sg * (s.bar[i] + 1.1);
    root.position.set(E(i, o0), Y[i], -N(i, o0));
    root.rotation.y = Math.atan2(fn[i], fe[i]) + (s.sg > 0 ? PI : 0); // in locale: x lungo la pista, z verso la pista
    const put = (geo, m = mat, parent = root) => { const q = new THREE.Mesh(geo, m); q.castShadow = q.receiveShadow = true; parent.add(q); return q; };

    // tribunetta di legno a due gradoni
    const TW = 11, wood = 0x9a7446;
    put(join([
      [box(TW, 3.4, 1.4, 0, 0.5 - 1.7, -0.7), 0x7a5a35], [box(TW + 0.1, 0.08, 1.44, 0, 0.52, -0.7), wood],
      [box(TW, 4.2, 1.6, 0, 1.2 - 2.1, -2.2), 0x6d5030], [box(TW + 0.1, 0.08, 1.64, 0, 1.22, -2.2), wood],
      ...both((k) => [box(0.12, 6.4, 0.12, (k * TW) / 2, 3.2, -2.9), 0x5d6065]),
    ]));
    // striscione
    const nick = drivers[0].nick, bw = 1024, bh = 128;
    const ban = canvasTex(bw, bh, (c) => {
      c.fillStyle = "#f6f1df"; c.fillRect(0, 0, bw, bh);
      c.fillStyle = drivers[0].color; c.fillRect(0, 0, bw, 12); c.fillRect(0, bh - 12, bw, 12);
      const t = `FORZA ${nick}!`.toUpperCase();
      let fs = 84;
      do c.font = `900 ${fs}px 'Titillium Web', sans-serif`; while (c.measureText(t).width > bw - 60 && (fs -= 4) > 20);
      c.textAlign = "center"; c.textBaseline = "middle"; c.fillStyle = "#17191d"; c.fillText(t, bw / 2, bh / 2 + 4);
    });
    put(new THREE.PlaneGeometry(TW, (TW * bh) / bw).translate(0, 5.5, -2.82), new THREE.MeshStandardMaterial({ map: ban, roughness: 0.9, side: THREE.DoubleSide }));

    const hue = (k) => drivers[k % drivers.length].color; // cappellini e sciarpe nei colori dei piloti
    const eyes = (x, y, z, r) => both((k) => [[ball(k * x, y, z, r), EYE], [ball(k * x * 0.92, y, z + r * 0.72, r * 0.5), INK], [ball(k * x * 0.92 + r * 0.16, y + r * 0.2, z + r * 1.13, r * 0.15), EYE]]).flat();

    // gorilla: pelo grigio ardesia, faccione chiaro, berretto con la visiera e sciarpa a righe
    function gorilla(c1, c2) {
      const fur = [0x3d434c, 0x4a4642, 0x353c4a][Math.floor(Q() * 3)], skin = 0x9a938c;
      const scarf = [];
      for (let k = 0; k < 12; k++) scarf.push([new THREE.TorusGeometry(0.31, 0.085, 8, 3, (2 * PI) / 12).rotateX(PI / 2).rotateY((k * 2 * PI) / 12).translate(0, 1.43, 0.03), k % 2 ? c1 : "#f2efe6"]);
      for (let k = 0; k < 4; k++) scarf.push([box(0.17, 0.12, 0.05, 0.16, 1.3 - k * 0.12, 0.42 - Math.abs(k - 1) * 0.015), k % 2 ? c1 : "#f2efe6"]);
      const body = join([
        [ball(0, 1.02, 0, 0.56, 0.58, 0.42), fur], [ball(0, 1.28, -0.02, 0.6, 0.3, 0.38), fur], [ball(0, 0.98, 0.2, 0.4, 0.42, 0.26), 0x757068],
        ...both((k) => [[ball(k * 0.28, 0.4, 0, 0.23, 0.36, 0.25), fur], [ball(k * 0.31, 0.1, 0.12, 0.19, 0.1, 0.29), skin], [ball(k * 0.36, 1.74, 0, 0.07, 0.1, 0.06), skin]]).flat(),
        [ball(0, 1.74, 0, 0.35, 0.36, 0.33), fur], [ball(0, 1.75, 0.2, 0.26, 0.2, 0.15), skin],
        [ball(0, 1.6, 0.26, 0.24, 0.17, 0.19), skin], // muso
        [ball(0, 1.56, 0.4, 0.15, 0.085, 0.06), 0x5a1d22], [ball(0, 1.6, 0.425, 0.12, 0.025, 0.04), TEETH], // sorriso aperto
        ...both((k) => [ball(k * 0.045, 1.675, 0.42, 0.028, 0.02, 0.03), INK]),
        ...eyes(0.115, 1.8, 0.3, 0.072),
        [dome(0, 1.9, -0.01, 0.37, 0.27), c1], [ball(0, 1.91, 0.36, 0.26, 0.028, 0.24), c2], [ball(0, 2.17, -0.01, 0.035), c2],
        ...scarf,
      ]);
      const arm = join([[ball(0, 0.24, 0, 0.17, 0.36, 0.17), fur], [ball(0, 0.68, 0.02, 0.16, 0.32, 0.16), fur], [ball(0, 1.0, 0.03, 0.15, 0.15, 0.13), skin]]);
      return { body, arm, ax: 0.5, ay: 1.36, h: 1.0 };
    }
    // scimmia: pelo chiaro, orecchie tonde, coda a ricciolo e berretto con l'elica
    function monkey(c1, c2) {
      const fur = [0xb99a63, 0x8f9299, 0xc7a57c][Math.floor(Q() * 3)], skin = 0xf0d9bd;
      const tail = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0, 0.45, -0.18], [0.1, 0.3, -0.5], [0.32, 0.62, -0.62], [0.36, 0.98, -0.5], [0.18, 1.06, -0.44], [0.16, 0.9, -0.44]].map((a) => new THREE.Vector3(...a))), 24, 0.04, 7);
      const body = join([
        [ball(0, 0.62, 0, 0.25, 0.33, 0.2), fur], [ball(0, 0.6, 0.1, 0.18, 0.24, 0.13), skin], [tail, fur],
        ...both((k) => [[ball(k * 0.13, 0.25, 0, 0.1, 0.25, 0.11), fur], [ball(k * 0.15, 0.06, 0.07, 0.1, 0.06, 0.16), skin], [ball(k * 0.33, 1.2, 0, 0.13, 0.14, 0.05), fur], [ball(k * 0.34, 1.2, 0.03, 0.085, 0.095, 0.04), skin]]).flat(),
        [ball(0, 1.17, 0, 0.28, 0.27, 0.25), fur],
        ...both((k) => [ball(k * 0.09, 1.22, 0.16, 0.12, 0.13, 0.1), skin]), [ball(0, 1.08, 0.18, 0.18, 0.12, 0.13), skin],
        [ball(0, 1.05, 0.28, 0.1, 0.06, 0.045), 0x7a2730], [ball(0, 1.035, 0.305, 0.06, 0.025, 0.03), 0xe98a92], [ball(0, 1.135, 0.305, 0.03, 0.022, 0.02), 0x6b4a3a],
        ...eyes(0.09, 1.24, 0.22, 0.062),
        // berretto a spicchi: due colori
        ...[0, 1, 2, 3, 4, 5].map((k) => [new THREE.SphereGeometry(1, 5, 8, (k * PI) / 3, PI / 3, 0, PI / 2).scale(0.285, 0.22, 0.265).translate(0, 1.27, -0.01), k % 2 ? c1 : c2]),
        [new THREE.CylinderGeometry(0.012, 0.012, 0.1, 6).translate(0, 1.53, -0.01), INK],
      ]);
      const arm = join([[ball(0, 0.17, 0, 0.07, 0.24, 0.07), fur], [ball(0, 0.45, 0.01, 0.065, 0.2, 0.065), fur], [ball(0, 0.65, 0.02, 0.08, 0.08, 0.07), skin]]);
      const prop = join([...both((k) => [ball(k * 0.13, 0, 0, 0.13, 0.015, 0.04), k > 0 ? 0xe23b3b : 0x2f7de1]), [ball(0, 0, 0, 0.03), INK]]);
      return { body, arm, prop, ax: 0.22, ay: 0.82, h: 0.8 };
    }
    // bandierina da sventolare
    const wave = new THREE.PlaneGeometry(0.75, 0.5, 8, 1).translate(0.4, 0, 0);
    for (let k = 0, p = wave.attributes.position; k < p.count; k++) p.setZ(k, Math.sin(p.getX(k) * 8) * 0.05);
    wave.computeVertexNormals();
    const pole = new THREE.CylinderGeometry(0.02, 0.02, 1.1, 6);

    const all = [];
    const addFan = (make, x, y, z, k) => {
      const c1 = hue(k), c2 = k % 2 ? "#f6f1df" : "#20242b", f = make(c1, c2), g = new THREE.Group();
      g.position.set(x, y, z);
      g.rotation.y = (Q() - 0.5) * 0.5;
      const size = 0.92 + Q() * 0.16;
      g.scale.setScalar(size);
      put(f.body, mat, g);
      const arms = [1, -1].map((sd) => { const a = put(f.arm, mat, g); a.position.set(sd * f.ax, f.ay, 0); return a; });
      let prop = null;
      if (f.prop) { prop = put(f.prop, mat, g); prop.position.set(0, 1.58, -0.01); }
      if (k % 3 === 0) { // qualcuno ha la bandiera in mano
        const yh = f.h * 1.02 + (f.prop ? -0.15 : 0);
        put(join([[pole.clone().translate(0, yh + 0.35, 0.04), 0xdad6cc], [wave.clone().translate(0, yh + 0.62, 0.04), c1]]), mat, arms[0]);
      }
      root.add(g);
      all.push({ g, arms, prop, y, ph: Q() * 6.28, sp: 4.5 + Q() * 3, jump: f.prop ? 0.28 : 0.14, kind: Math.floor(Q() * 3) });
    };
    for (let k = 0; k < 5; k++) addFan(gorilla, -4.2 + k * 2.1 + (Q() - 0.5) * 0.3, 1.26, -2.15, k);
    for (let k = 0; k < 6; k++) addFan(monkey, -4.6 + k * 1.84 + (Q() - 0.5) * 0.3, 0.56, -0.75, k + 1);
    scene.add(root);
    canvas.dataset.fans = i; // punto della pista dove stanno (utile per le prove)

    // tifo: saltelli, braccia che si agitano, eliche che girano. Va avanti solo mentre la riproduzione è in moto
    let time = 0;
    function move(dt, eye) {
      const dist = eye.distanceTo(root.position);
      root.visible = dist < 900;
      if (dist > 350) return;
      time += dt;
      for (const f of all) {
        const w = time * f.sp + f.ph, up = Math.abs(Math.sin(w));
        f.g.position.y = f.y + up * f.jump;
        f.g.rotation.z = Math.sin(w * 0.5) * 0.06;
        f.arms.forEach((a, k) => {
          const sd = k ? -1 : 1;
          // ola, pugni al cielo a turno, oppure saluto
          const t = f.kind === 0 ? 0.55 + 0.4 * Math.sin(w) : f.kind === 1 ? 0.35 + 0.55 * Math.max(0, Math.sin(w + k * PI)) : 0.5 + 0.3 * Math.sin(w * 1.6 + k);
          a.rotation.set(f.kind === 1 ? 0.25 : 0, 0, -sd * t);
        });
        if (f.prop) f.prop.rotation.y = time * 14 + f.ph;
      }
    }
    return { move };
  })();

  // ---------------------------------------------------------------- movimento
  // pista chiusa: prima di 0 c'è la fine del giro, dopo n si ricomincia (tra n-1 e n si arriva al traguardo)
  const lerp = (a, f) => {
    f = closed ? ((f % n) + n) % n : Math.max(0, Math.min(n - 1, f));
    const i = Math.min(n - 1, Math.floor(f)), j = idx(i + 1);
    return a[i] + (a[j] - a[i]) * (f - i);
  };
  const target = new THREE.Vector3();
  let camYaw = null, lastW = 0, lastH = 0;

  function place(k, f) {
    const d = drivers[k], T = d.T, P = d.P, c = cars[k];
    const fa = f - 1.2, fb = f + 1.2;
    const he = lerp(P.x, fb) - lerp(P.x, fa), hn = lerp(P.z, fb) - lerp(P.z, fa);
    const slope = (lerp(Y, fb) - lerp(Y, fa)) / (Math.hypot(he, hn) || 1);
    c.g.position.set(lerp(P.x, f) - cE, lerp(Y, f), -(lerp(P.z, f) - cN));
    c.g.rotation.set(0, Math.atan2(hn, he), Math.atan(slope), "YZX");
    const spin = -(f * step) / WHEEL_R;
    for (const w of c.wheels) w.rotation.z = spin;
    const st = -lerp(T.steer, f) * 0.35;
    for (const p of c.pivots) p.rotation.y = st;
    const bk = lerp(T.brk, f);
    c.brake.emissiveIntensity = 0.4 + bk * 2;
    c.disc.emissiveIntensity = bk * 1.6; // dischi che si arroventano in frenata
    c.b.rotation.set(lerp(dyn[k].ay, f) * 0.007, 0, lerp(dyn[k].ax, f) * 0.007); // rollio e beccheggio
  }

  // se il dispositivo fatica in riproduzione (sotto ~30 fotogrammi al secondo) si alleggerisce un passo alla volta:
  // prima la risoluzione, poi i ciuffi d'erba
  let slow = 0, frames = 0;
  function adapt(dt) {
    if (!dt) { frames = slow = 0; return; }
    frames++;
    if (frames < 20) return; // i primi fotogrammi sono sempre più lenti (shader da preparare)
    if (dt > 0.036) slow++;
    if (frames < 80) return;
    if (slow > 35) {
      const pr = renderer.getPixelRatio();
      if (pr > 1) { renderer.setPixelRatio(Math.max(1, pr - 0.5)); }
      else tufts.visible = false;
    }
    frames = slow = 0;
  }

  /** s: { fs: indici (con la virgola) dei piloti, orb, pitch, dist, dt (assente = camera subito al suo posto), mode } */
  function render(s) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (w !== lastW || h !== lastH) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      lastW = w; lastH = h;
    }
    adapt(s.dt);
    if (s.mode !== lineMode) buildLines(s.mode);
    s.fs.forEach((f, k) => place(k, f));

    // camera dietro la tua auto: segue la direzione della pista con un po' di ritardo (niente scatti)
    const T = drivers[0].P, f = s.fs[0];
    const fa = f - 3, fb = f + 3;
    const want = Math.atan2(lerp(T.z, fb) - lerp(T.z, fa), lerp(T.x, fb) - lerp(T.x, fa));
    if (camYaw == null || !s.dt) camYaw = want;
    else camYaw += wrap(want - camYaw) * (1 - Math.exp(-s.dt * 3.5));
    target.copy(cars[0].g.position);
    target.y += 0.9;
    const yaw = camYaw + s.orb, D = s.dist, cp = Math.cos(s.pitch), sp = Math.sin(s.pitch);
    placeTufts(idx(Math.round(f)));
    camera.position.set(target.x - Math.cos(yaw) * cp * D, target.y + sp * D, target.z + Math.sin(yaw) * cp * D);
    camera.position.y = Math.max(camera.position.y, bil(TH, camera.position.x, -camera.position.z) + 2.2); // mai sotto il terreno
    camera.lookAt(target.x + Math.cos(yaw) * D * 0.15, target.y, target.z - Math.sin(yaw) * D * 0.15);
    scene.fog.near = 180 + D;
    scene.fog.far = 1500 + D * 4;
    camera.far = scene.fog.far + 200;
    camera.updateProjectionMatrix();

    if (fans) fans.move(Math.min(0.1, s.dt || 0), camera.position);
    sun.position.copy(target).addScaledVector(SUN, 90);
    sun.target.position.copy(target);
    renderer.render(scene, camera);
  }

  function dispose() {
    const mats = new Set();
    scene.traverse((o) => {
      if (o.geometry && !carGeos.includes(o.geometry)) o.geometry.dispose();
      if (o.material) mats.add(o.material);
      if (o.isInstancedMesh) o.dispose();
    });
    carGeos.forEach((g) => g.dispose());
    mats.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
    shared.forEach((m) => m.dispose());
    texs.forEach((x) => x.dispose());
    renderer.dispose();
  }

  return { render, dispose };
}
