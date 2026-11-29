// Vista 3D della riproduzione (three.js, caricato solo quando si apre il 3D).
// Coordinate del gioco: x = est, z = nord, y = alto. In three.js diventano (x, y, -z), centrate sulla pista.
import * as THREE from "./vendor/three.module.min.js";

const WHEEL_R = 0.36;
const PI = Math.PI;
const wrap = (a) => ((((a + PI) % (2 * PI)) + 2 * PI) % (2 * PI)) - PI;

/** cfg: { n, step, A, B, drivers: [{ T, color, nick }], trackW, edges (trackEdges di compare.js), colors: { sky, ground, road, edge, green, red } } */
export function create(canvas, cfg) {
  const { n, step, A, B, drivers, trackW, edges, colors } = cfg;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const sky = new THREE.Color(colors.sky);
  scene.background = sky;
  scene.fog = new THREE.Fog(sky, 200, 900);
  const camera = new THREE.PerspectiveCamera(50, 4 / 3, 0.3, 2500);

  scene.add(new THREE.HemisphereLight(0xdde6ff, 0x2a2e35, 1.7));
  const sun = new THREE.DirectionalLight(0xffffff, 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 24, bottom: -24, near: 1, far: 220 });
  sun.shadow.bias = -0.0006;
  scene.add(sun, sun.target);

  // ---------------------------------------------------------------- pista
  const mE = (i) => (A.x[i] + B.x[i]) / 2, mN = (i) => (A.z[i] + B.z[i]) / 2;
  let cE = 0, cN = 0;
  for (let i = 0; i < n; i++) { cE += mE(i); cN += mN(i); }
  cE /= n; cN /= n;
  // altezza: media dei giri che ce l'hanno (tracker dal 29/11/2026), se no piatta
  const withY = drivers.filter((d) => d.T.y && d.T.n >= n);
  const Y = new Float32Array(n);
  if (withY.length) for (let i = 0; i < n; i++) { let s = 0; for (const d of withY) s += d.T.y[i]; Y[i] = s / withY.length; }
  let yMin = Infinity;
  for (let i = 0; i < n; i++) yMin = Math.min(yMin, Y[i]);

  const closed = Math.hypot(mE(n - 1) - mE(0), mN(n - 1) - mN(0)) < step * 3;
  const idx = (i) => (closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)));
  const segs = closed ? n : n - 1;
  const fe = new Float32Array(n), fn = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = idx(i - 2), b = idx(i + 2);
    const de = mE(b) - mE(a), dn = mN(b) - mN(a), L = Math.hypot(de, dn) || 1;
    fe[i] = de / L; fn[i] = dn / L;
  }
  // punto a distanza o (positiva = destra) dalla linea di mezzo, alzato di dy
  const P = (i, o, dy, out) => { out.push(mE(i) + fn[i] * o - cE, Y[i] + dy, -(mN(i) - fe[i] * o - cN)); };

  // striscia lungo la pista tra le distanze o1 e o2 (numeri o funzioni del punto); keep(i) sceglie i pezzi; v = metri / vDiv
  function strip(o1, o2, dy, vDiv, keep) {
    const pos = [], uv = [];
    const f1 = typeof o1 === "function" ? o1 : () => o1, f2 = typeof o2 === "function" ? o2 : () => o2;
    for (let i = 0; i < segs; i++) {
      if (keep && !keep(i)) continue;
      const j = idx(i + 1), v0 = (i * step) / vDiv, v1 = ((i + 1) * step) / vDiv;
      P(i, f1(i), dy, pos); P(i, f2(i), dy, pos); P(j, f2(j), dy, pos);
      P(i, f1(i), dy, pos); P(j, f2(j), dy, pos); P(j, f1(j), dy, pos);
      uv.push(0, v0, 1, v0, 1, v1, 0, v0, 1, v1, 0, v1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    return g;
  }
  const canvasTex = (w, h, draw, nearest) => {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    draw(c.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (nearest) t.magFilter = THREE.NearestFilter;
    t.anisotropy = 4;
    return t;
  };
  const W2 = trackW / 2;
  // bordi: veri se i giri hanno i cordoli dal tracker, se no pista larga trackW
  const real = edges && edges.real;
  const eL = real ? (i) => edges.L[i] : () => -W2, eR = real ? (i) => edges.R[i] : () => W2;
  const off = (e, d) => (i) => e(i) + d;
  const add = (geo, mat, shadow) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = !!shadow; scene.add(m); return m; };

  // asfalto con una grana leggera
  const asphalt = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = colors.road; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 4000; k++) {
      const l = Math.random();
      g.fillStyle = l < 0.5 ? `rgba(0,0,0,${0.18 * Math.random()})` : `rgba(255,255,255,${0.07 * Math.random()})`;
      g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2);
    }
  });
  asphalt.repeat.set(3, 1);
  add(strip(eL, eR, 0, 12), new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.92, metalness: 0, side: THREE.DoubleSide }), true);

  // linee bianche ai bordi
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xd9dde5, roughness: 0.7, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  add(strip(off(eL, 0.15), off(eL, 0.4), 0.01, 4), lineMat, true);
  add(strip(off(eR, -0.4), off(eR, -0.15), 0.01, 4), lineMat, true);

  // cordoli bianchi e rossi: dove ci sono passate sopra le ruote (giri nuovi) o, a stima, dove la pista gira
  // (almeno ~10° in 40 m). Quelli veri stanno a cavallo del bordo, così la ruota che ci passa sopra è sul cordolo
  const corner = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = idx(i - 4), b = idx(i + 4);
    if (Math.abs(wrap(Math.atan2(fn[b], fe[b]) - Math.atan2(fn[a], fe[a]))) > 0.18) corner[i] = 1;
  }
  const kerbOn = (i) => { for (let j = -2; j <= 2; j++) if (corner[idx(i + j)]) return true; return false; };
  const kerbTex = canvasTex(4, 2, (g) => { g.fillStyle = "#d8202a"; g.fillRect(0, 0, 4, 1); g.fillStyle = "#f2f2f2"; g.fillRect(0, 1, 4, 1); }, true);
  const kerbMat = new THREE.MeshStandardMaterial({ map: kerbTex, roughness: 0.6, side: THREE.DoubleSide });
  if (real) {
    const on = (k) => (i) => k[i] && k[idx(i + 1)];
    add(strip(off(eL, -0.9), off(eL, 0.5), 0.03, 2, on(edges.kL)), kerbMat, true);
    add(strip(off(eR, -0.5), off(eR, 0.9), 0.03, 2, on(edges.kR)), kerbMat, true);
  } else {
    add(strip(-W2 - 1.1, -W2, 0.03, 2, kerbOn), kerbMat, true);
    add(strip(W2, W2 + 1.1, 0.03, 2, kerbOn), kerbMat, true);
  }

  // erba ai lati (segue l'altezza della pista) e terreno piatto sotto, per l'orizzonte
  const grass = new THREE.MeshStandardMaterial({ color: colors.ground, roughness: 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 });
  add(strip(real ? off(eL, -26) : -W2 - 26, real ? off(eL, -0.02) : -W2 - 1.1, -0.05, 10), grass, true);
  add(strip(real ? off(eR, 0.02) : W2 + 1.1, real ? off(eR, 26) : W2 + 26, -0.05, 10), grass, true);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(20000, 20000), new THREE.MeshStandardMaterial({ color: colors.ground, roughness: 1 }));
  ground.rotation.x = -PI / 2;
  ground.position.y = yMin - 1.5;
  scene.add(ground);

  // traguardo a scacchi
  {
    const pos = [];
    const f2 = 1.4; // metri
    const pt = (o, a) => [mE(0) + fn[0] * o + fe[0] * a - cE, Y[0] + 0.02, -(mN(0) - fe[0] * o + fn[0] * a - cN)];
    for (const v of [pt(eL(0), 0), pt(eR(0), 0), pt(eR(0), f2), pt(eL(0), 0), pt(eR(0), f2), pt(eL(0), f2)]) pos.push(...v);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
    const chk = canvasTex(16, 2, (c) => { for (let x = 0; x < 16; x++) for (let y = 0; y < 2; y++) { c.fillStyle = (x + y) % 2 ? "#111" : "#f4f4f4"; c.fillRect(x, y, 1, 1); } }, true);
    add(g, new THREE.MeshStandardMaterial({ map: chk, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), true);
  }

  // ---------------------------------------------------------------- traiettorie
  const PED = [new THREE.Color(colors.green), new THREE.Color(0xe8ecf3), new THREE.Color(colors.red)];
  let lineMeshes = [], lineMode = null;
  function buildLines(mode) {
    for (const m of lineMeshes) { scene.remove(m); m.geometry.dispose(); m.material.dispose(); }
    lineMeshes = [];
    drivers.forEach((d, k) => {
      const T = d.T, half = k === 0 ? 0.22 : 0.16, dy = 0.04 + (drivers.length - k) * 0.004;
      const base = new THREE.Color(d.color);
      const right = (i) => {
        const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
        const he = T.x[b] - T.x[a], hn = T.z[b] - T.z[a], L = Math.hypot(he, hn) || 1;
        return [hn / L, -he / L];
      };
      const pos = [], col = [];
      const pt = (i, s) => { const r = right(i); pos.push(T.x[i] + r[0] * s - cE, Y[i] + dy, -(T.z[i] + r[1] * s - cN)); };
      for (let i = 0; i < n - 1; i++) {
        const c = mode === "drv" ? base : PED[T.brk[i] > 0.05 ? 2 : T.thr[i] >= 0.95 ? 0 : 1];
        pt(i, -half); pt(i, half); pt(i + 1, half); pt(i, -half); pt(i + 1, half); pt(i + 1, -half);
        for (let j = 0; j < 6; j++) col.push(c.r, c.g, c.b);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3 - k, polygonOffsetUnits: -3 - k }));
      scene.add(m);
      lineMeshes.push(m);
    });
    lineMode = mode;
  }

  // ---------------------------------------------------------------- auto (prototipo stile Le Mans)
  // assi dell'auto: x avanti, y alto, z destra
  const carbon = new THREE.MeshStandardMaterial({ color: 0x15181e, roughness: 0.5, metalness: 0.3 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x0a1020, roughness: 0.08, metalness: 0.6 });
  const tyre = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.85 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xa9b1bb, roughness: 0.3, metalness: 0.8 });
  const spokeMat = new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.5, metalness: 0.5 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xfff6dc, emissive: 0xfff2cc, emissiveIntensity: 1.2 });
  const shared = new Set([carbon, glass, tyre, rimMat, spokeMat, headMat]);

  const extrude = (pts, depth, bevel) => {
    const s = new THREE.Shape();
    s.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      if (p.length === 4) s.quadraticCurveTo(p[0], p[1], p[2], p[3]);
      else s.lineTo(p[0], p[1]);
    }
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 10 });
    g.translate(0, 0, -depth / 2);
    return g;
  };
  const mesh = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; return m; };
  // scocca vista di lato: fondo, muso basso, cofano, abitacolo, cofano motore alto dietro
  const bodyGeo = extrude([[-2.3, 0.14], [2.2, 0.14], [2.42, 0.16, 2.38, 0.3], [1.75, 0.48], [1.05, 0.6, 0.55, 0.68], [-0.9, 0.76], [-1.8, 0.8, -2.25, 0.86], [-2.32, 0.8], [-2.3, 0.14]], 1.1, 0.1);
  const podGeo = extrude([[-1.15, 0.14], [1.05, 0.14], [1.05, 0.42], [0.2, 0.55], [-1.15, 0.6], [-1.15, 0.14]], 0.34, 0.06);
  const canopyGeo = extrude([[-1.05, 0.7], [-0.6, 1.12, 0.0, 1.13], [0.55, 1.1, 0.88, 0.68], [-1.05, 0.7]], 0.62, 0.08);
  const fenderF = new THREE.CylinderGeometry(0.47, 0.47, 0.46, 20, 1, false, PI / 2, PI).rotateX(PI / 2);
  const fenderR = new THREE.CylinderGeometry(0.48, 0.48, 0.48, 20, 1, false, PI / 2, PI).rotateX(PI / 2);
  const tyreGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.33, 24).rotateX(PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.34, 18).rotateX(PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.46, 0.06, 0.35);
  const finGeo = new THREE.BoxGeometry(1.25, 0.3, 0.05);
  const wingGeo = new THREE.BoxGeometry(0.42, 0.06, 1.95);
  const plateGeo = new THREE.BoxGeometry(0.62, 0.44, 0.04);
  const pylonGeo = new THREE.BoxGeometry(0.12, 0.32, 0.05);
  const splitGeo = new THREE.BoxGeometry(0.5, 0.04, 1.9);
  const diffGeo = new THREE.BoxGeometry(0.36, 0.2, 1.6);
  const headGeo = new THREE.BoxGeometry(0.22, 0.06, 0.3);
  const tailGeo = new THREE.BoxGeometry(0.04, 0.06, 1.55);
  const carGeos = [bodyGeo, podGeo, canopyGeo, fenderF, fenderR, tyreGeo, rimGeo, spokeGeo, finGeo, wingGeo, plateGeo, pylonGeo, splitGeo, diffGeo, headGeo, tailGeo];

  function wheel() {
    const g = new THREE.Group();
    g.add(mesh(tyreGeo, tyre, 0, 0, 0), mesh(rimGeo, rimMat, 0, 0, 0));
    for (let a = 0; a < 3; a++) { const s = mesh(spokeGeo, spokeMat, 0, 0, 0); s.rotation.z = (a * PI) / 3; g.add(s); }
    return g;
  }
  function label(text, color) {
    const c = document.createElement("canvas");
    c.width = 512; c.height = 96;
    const g = c.getContext("2d");
    g.font = "700 50px 'Titillium Web', sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.lineWidth = 10; g.strokeStyle = "rgba(0,0,0,0.75)"; g.lineJoin = "round";
    g.strokeText(text, 256, 50);
    g.fillStyle = color; g.fillText(text, 256, 50);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
    s.scale.set(4.4, 0.825, 1);
    s.position.set(0, 2.1, 0);
    s.renderOrder = 10;
    return s;
  }
  function buildCar(color, nick) {
    const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.32, metalness: 0.35 });
    const paint2 = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.55), roughness: 0.4, metalness: 0.3 });
    const brake = new THREE.MeshStandardMaterial({ color: 0x5a0a0a, emissive: 0xff1a1a, emissiveIntensity: 0.6 });
    const g = new THREE.Group();
    g.add(mesh(bodyGeo, paint, 0, 0, 0));
    g.add(mesh(podGeo, paint2, 0, 0, 0.66), mesh(podGeo, paint2, 0, 0, -0.66));
    g.add(mesh(canopyGeo, glass, -0.05, 0, 0));
    for (const z of [0.8, -0.8]) {
      g.add(mesh(fenderF, paint, 1.5, WHEEL_R, z), mesh(fenderR, paint, -1.45, WHEEL_R, z));
      g.add(mesh(headGeo, headMat, 1.93, 0.6, z));
      g.add(mesh(plateGeo, carbon, -2.2, 0.98, z * 1.22));
    }
    g.add(mesh(finGeo, paint, -1.55, 0.98, 0));
    g.add(mesh(wingGeo, carbon, -2.24, 1.16, 0));
    g.add(mesh(pylonGeo, carbon, -2.12, 0.96, 0.32), mesh(pylonGeo, carbon, -2.12, 0.96, -0.32));
    g.add(mesh(splitGeo, carbon, 2.18, 0.09, 0), mesh(diffGeo, carbon, -2.3, 0.22, 0));
    g.add(mesh(tailGeo, brake, -2.42, 0.74, 0));
    // ruote: le anteriori dentro un perno che sterza
    const wheels = [], pivots = [];
    for (const [x, z, front] of [[1.5, 0.86, 1], [1.5, -0.86, 1], [-1.45, 0.86, 0], [-1.45, -0.86, 0]]) {
      const w = wheel();
      if (front) { const p = new THREE.Group(); p.position.set(x, WHEEL_R, z); p.add(w); g.add(p); pivots.push(p); }
      else { w.position.set(x, WHEEL_R, z); g.add(w); }
      wheels.push(w);
    }
    g.add(label(nick, color));
    scene.add(g);
    return { g, wheels, pivots, brake, own: [paint, paint2, brake] };
  }
  const cars = drivers.map((d) => buildCar(d.color, d.nick));

  // ---------------------------------------------------------------- movimento
  const lerp = (a, f) => {
    f = Math.max(0, Math.min(n - 1, f));
    const i = Math.floor(f), j = Math.min(n - 1, i + 1);
    return a[i] + (a[j] - a[i]) * (f - i);
  };
  const target = new THREE.Vector3();
  let camYaw = null, lastW = 0, lastH = 0;

  function place(k, f) {
    const d = drivers[k], T = d.T, c = cars[k];
    const fa = Math.max(0, f - 1.2), fb = Math.min(n - 1, f + 1.2);
    const he = lerp(T.x, fb) - lerp(T.x, fa), hn = lerp(T.z, fb) - lerp(T.z, fa);
    const slope = (lerp(Y, fb) - lerp(Y, fa)) / (Math.hypot(he, hn) || 1);
    c.g.position.set(lerp(T.x, f) - cE, lerp(Y, f), -(lerp(T.z, f) - cN));
    c.g.rotation.set(0, Math.atan2(hn, he), Math.atan(slope), "YZX");
    const spin = -(f * step) / WHEEL_R;
    for (const w of c.wheels) w.rotation.z = spin;
    const st = -lerp(T.steer, f) * 0.35;
    for (const p of c.pivots) p.rotation.y = st;
    c.brake.emissiveIntensity = 0.5 + lerp(T.brk, f) * 5;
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
    if (s.mode !== lineMode) buildLines(s.mode);
    s.fs.forEach((f, k) => place(k, f));

    // camera dietro la tua auto: segue la direzione della pista con un po' di ritardo (niente scatti)
    const T = drivers[0].T, f = s.fs[0];
    const fa = Math.max(0, f - 3), fb = Math.min(n - 1, f + 3);
    const want = Math.atan2(lerp(T.z, fb) - lerp(T.z, fa), lerp(T.x, fb) - lerp(T.x, fa));
    if (camYaw == null || !s.dt) camYaw = want;
    else camYaw += wrap(want - camYaw) * (1 - Math.exp(-s.dt * 3.5));
    target.copy(cars[0].g.position);
    target.y += 0.9;
    const yaw = camYaw + s.orb, D = s.dist, cp = Math.cos(s.pitch), sp = Math.sin(s.pitch);
    camera.position.set(target.x - Math.cos(yaw) * cp * D, target.y + sp * D, target.z + Math.sin(yaw) * cp * D);
    camera.lookAt(target.x + Math.cos(yaw) * D * 0.15, target.y, target.z - Math.sin(yaw) * D * 0.15);
    scene.fog.near = 150 + D;
    scene.fog.far = 700 + D * 4;
    camera.far = scene.fog.far + 200;
    camera.updateProjectionMatrix();

    sun.position.set(target.x + 30, target.y + 70, target.z + 25);
    sun.target.position.copy(target);
    renderer.render(scene, camera);
  }

  function dispose() {
    const mats = new Set();
    scene.traverse((o) => {
      if (o.geometry && !carGeos.includes(o.geometry)) o.geometry.dispose();
      if (o.material) mats.add(o.material);
    });
    carGeos.forEach((g) => g.dispose());
    mats.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
    shared.forEach((m) => m.dispose());
    renderer.dispose();
  }

  return { render, dispose };
}
