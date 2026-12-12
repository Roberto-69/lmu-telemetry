// Mappa 3D della pista intera (three.js, caricato solo quando si accende il 3D sulla mappa).
// La pista è un nastro colorato per microsettore, alzato secondo le altezze del gioco (esagerate a scelta).
// Sotto c'è la sua ombra piatta sul piano e una "tenda" che la collega al nastro: si legge subito dove sale e dove scende.
// Coordinate del gioco: x = est, z = nord, y = alto. In three.js diventano (x, y, -z), centrate sulla pista.
import * as THREE from "./vendor/three.module.min.js";

const PI = Math.PI;

/** cfg: { n, closed (la pista si chiude ad anello), X, Z, Y (null = pista piatta), colors: { base, grid, shadow, curtain, text, halo } } */
export function create(canvas, cfg) {
  const { n, X, Z, Y, colors } = cfg;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 4 / 3, 1, 100000);

  // centro e grandezza della pista
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, yMin = Infinity, yMax = -Infinity;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); z0 = Math.min(z0, Z[i]); z1 = Math.max(z1, Z[i]);
    if (Y) { yMin = Math.min(yMin, Y[i]); yMax = Math.max(yMax, Y[i]); }
  }
  if (!Y) yMin = yMax = 0;
  const cE = (x0 + x1) / 2, cN = (z0 + z1) / 2;
  const S = Math.max(50, x1 - x0, z1 - z0); // lato più lungo in metri
  const drop = yMax - yMin; // dislivello
  const RW = Math.max(8, S / 90); // larghezza del nastro: si deve vedere anche con la pista intera
  const LIFT = S * 0.012; // a ×1 il punto più basso sta poco sopra il piano, così la tenda c'è sempre
  // esagerazione automatica: il dislivello disegnato vale circa il 6% del lato della pista (tra ×1 e ×5)
  const EXS = [1, 2, 3, 5];
  const auto = drop > 0.5 ? EXS.reduce((b, e) => (Math.abs(Math.log((drop * e) / (S * 0.06))) < Math.abs(Math.log((drop * b) / (S * 0.06))) ? e : b), 1) : 1;
  let ex = auto;

  const closed = cfg.closed;
  const idx = (i) => (closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)));
  const segs = closed ? n : n - 1;
  const fe = new Float32Array(n), fn = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = idx(i - 2), b = idx(i + 2);
    const de = X[b] - X[a], dn = Z[b] - Z[a], L = Math.hypot(de, dn) || 1;
    fe[i] = de / L; fn[i] = dn / L;
  }
  const H = (i) => (LIFT + (Y ? Y[i] - yMin : 0)) * ex; // sale tutta la pista in proporzione, anche il punto più basso
  // punto a distanza o (positiva = destra) dalla linea, all'altezza h
  const P = (i, o, h, out) => { out.push(X[i] + fn[i] * o - cE, h, -(Z[i] - fe[i] * o - cN)); };

  // tre geometrie con la stessa forma (2 triangoli per tratto): nastro, tenda, ombra. Si rifanno quando cambia l'esagerazione
  const ribbonGeo = new THREE.BufferGeometry(), curtainGeo = new THREE.BufferGeometry(), shadowGeo = new THREE.BufferGeometry(), edgeGeo = new THREE.BufferGeometry();
  function buildShape() {
    const rp = [], cp = [], sp = [], ep = [];
    for (let i = 0; i < segs; i++) {
      const j = idx(i + 1), hi = H(i), hj = H(j);
      P(i, -RW / 2, hi, rp); P(i, RW / 2, hi, rp); P(j, RW / 2, hj, rp);
      P(i, -RW / 2, hi, rp); P(j, RW / 2, hj, rp); P(j, -RW / 2, hj, rp);
      // bordo scuro un po' più largo e appena sotto, come il contorno della mappa 2D
      const E = RW / 2 + RW * 0.22, hd = -S * 0.0008;
      P(i, -E, hi + hd, ep); P(i, E, hi + hd, ep); P(j, E, hj + hd, ep);
      P(i, -E, hi + hd, ep); P(j, E, hj + hd, ep); P(j, -E, hj + hd, ep);
      P(i, 0, hi, cp); P(i, 0, 0, cp); P(j, 0, 0, cp);
      P(i, 0, hi, cp); P(j, 0, 0, cp); P(j, 0, hj, cp);
      P(i, -RW * 0.35, 0.5, sp); P(i, RW * 0.35, 0.5, sp); P(j, RW * 0.35, 0.5, sp);
      P(i, -RW * 0.35, 0.5, sp); P(j, RW * 0.35, 0.5, sp); P(j, -RW * 0.35, 0.5, sp);
    }
    for (const [g, p] of [[ribbonGeo, rp], [curtainGeo, cp], [shadowGeo, sp], [edgeGeo, ep]]) {
      g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
      g.computeBoundingSphere();
    }
  }
  buildShape();
  // tenda: più scura in basso
  {
    const c = [];
    const top = new THREE.Color(colors.curtain), bot = new THREE.Color(colors.curtain).multiplyScalar(0.25);
    for (let i = 0; i < segs; i++) for (const t of [top, bot, bot, top, bot, top]) c.push(t.r, t.g, t.b);
    curtainGeo.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
  }
  const ribbonCol = new Float32Array(segs * 18);
  ribbonGeo.setAttribute("color", new THREE.BufferAttribute(ribbonCol, 3));

  const ribbon = new THREE.Mesh(ribbonGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  const edge = new THREE.Mesh(edgeGeo, new THREE.MeshBasicMaterial({ color: colors.halo, side: THREE.DoubleSide }));
  const curtain = new THREE.Mesh(curtainGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.45, depthWrite: false }));
  const shadow = new THREE.Mesh(shadowGeo, new THREE.MeshBasicMaterial({ color: colors.shadow, side: THREE.DoubleSide, transparent: true, opacity: 0.6, depthWrite: false }));
  curtain.renderOrder = 1;
  scene.add(edge, ribbon, curtain, shadow);

  // traguardo: fascia a scacchi di traverso alla pista (si rifà con l'esagerazione)
  const finGeo = new THREE.BufferGeometry();
  {
    const col = [];
    for (let c = 0; c < 8; c++) for (let r = 0; r < 2; r++) for (let v = 0; v < 6; v++) { const k = (c + r) % 2 ? 0.02 : 1; col.push(k, k, k); }
    finGeo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  }
  scene.add(new THREE.Mesh(finGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })));
  function buildFinish() {
    const p = [], half = RW * 1.15, q = (2 * half) / 8, h = H(0) + S * 0.001;
    const pt = (o, a) => p.push(X[0] + fn[0] * o + fe[0] * a - cE, h, -(Z[0] - fe[0] * o + fn[0] * a - cN));
    for (let c = 0; c < 8; c++) for (let r = 0; r < 2; r++) {
      const o = -half + c * q, a = (r - 1) * q;
      pt(o, a); pt(o + q, a); pt(o + q, a + q); pt(o, a); pt(o + q, a + q); pt(o, a + q);
    }
    finGeo.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    finGeo.computeBoundingSphere();
  }
  buildFinish();

  // piano con la griglia (un quadretto ogni 100 m)
  const half = Math.ceil((S * 0.62) / 100) * 100;
  const base = new THREE.Mesh(new THREE.PlaneGeometry(half * 2, half * 2), new THREE.MeshBasicMaterial({ color: colors.base, transparent: true, opacity: 0.55, depthWrite: false }));
  base.rotation.x = -PI / 2;
  base.renderOrder = -2;
  const grid = new THREE.GridHelper(half * 2, Math.round((half * 2) / 100), colors.grid, colors.grid);
  grid.material.transparent = true;
  grid.material.opacity = 0.5;
  grid.material.depthWrite = false;
  grid.position.y = 0.2;
  grid.renderOrder = -1;
  scene.add(base, grid);

  // ---------------------------------------------------------------- etichette e pallini (grandezza fissa sullo schermo)
  const spriteTex = (w, h, draw) => {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    draw(c.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const sprite = (tex, w, h, order) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false }));
    s.userData.size = [w, h];
    s.renderOrder = order;
    scene.add(s);
    return s;
  };
  let labels = [];
  function setLabels(list) {
    for (const s of labels) { scene.remove(s); s.material.map.dispose(); s.material.dispose(); }
    labels = list.map((l) => {
      const fs = 44, pad = 10;
      const meas = document.createElement("canvas").getContext("2d");
      meas.font = `700 ${fs}px ui-monospace, monospace`;
      const w = Math.ceil(meas.measureText(l.text).width) + pad * 2, h = fs + pad;
      const tex = spriteTex(w, h, (g) => {
        g.font = `700 ${fs}px ui-monospace, monospace`;
        g.textAlign = "center"; g.textBaseline = "middle";
        g.lineWidth = 9; g.lineJoin = "round"; g.strokeStyle = colors.halo;
        g.strokeText(l.text, w / 2, h / 2 + 2);
        g.fillStyle = l.on ? colors.text : colors.muted;
        g.fillText(l.text, w / 2, h / 2 + 2);
      });
      const s = sprite(tex, w, h, 5);
      s.userData.i = l.i;
      s.userData.k = l.on ? 1.1 : 1;
      return s;
    });
    placeLabels();
  }
  // bandierina a scacchi piantata sul traguardo
  const flag = sprite(spriteTex(96, 112, (g) => {
    g.fillStyle = colors.text; g.fillRect(6, 4, 7, 106);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 4; y++) { g.fillStyle = (x + y) % 2 ? "#111" : "#f4f4f4"; g.fillRect(13 + x * 15, 6 + y * 15, 15, 15); }
    g.lineWidth = 3; g.strokeStyle = colors.halo; g.strokeRect(13, 6, 75, 60);
  }), 96, 112, 6);
  flag.center.set(0.1, 0); // l'asta poggia sul traguardo
  flag.userData.k = 1.9;
  function placeLabels() {
    const p0 = [];
    P(0, 0, H(0), p0);
    flag.position.set(p0[0], p0[1], p0[2]);
    for (const s of labels) {
      const i = s.userData.i, p = [];
      P(i, 0, H(i), p);
      s.position.set(p[0], p[1], p[2]);
      s.center.set(-0.15, -0.35); // a destra e sopra la curva, come nella mappa 2D
    }
  }
  const dotTex = new Map();
  const dot = (color) => {
    if (!dotTex.has(color)) dotTex.set(color, spriteTex(64, 64, (g) => {
      g.beginPath(); g.arc(32, 32, 26, 0, 2 * PI);
      g.fillStyle = color; g.fill();
      g.lineWidth = 8; g.strokeStyle = colors.halo; g.stroke();
    }));
    return sprite(dotTex.get(color), 64, 64, 10);
  };
  let dots = [];
  // asta verticale sotto il tuo pallino: dal piano alla pista
  const stickGeo = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 0, 1, 0], 3));
  const stick = new THREE.Line(stickGeo, new THREE.LineBasicMaterial({ color: colors.text, transparent: true, opacity: 0.7 }));
  scene.add(stick);

  // ---------------------------------------------------------------- colori
  /** col(i): colore (THREE.Color) del tratto i */
  function setColors(col) {
    for (let i = 0; i < segs; i++) {
      const c = col(i);
      for (let v = 0; v < 6; v++) { const o = i * 18 + v * 3; ribbonCol[o] = c.r; ribbonCol[o + 1] = c.g; ribbonCol[o + 2] = c.b; }
    }
    ribbonGeo.attributes.color.needsUpdate = true;
  }

  // ---------------------------------------------------------------- camera: gira attorno al centro della pista
  let yaw = 0, pitch = 0.75, zoom = 1, lastW = 0, lastH = 0;
  const target = new THREE.Vector3(0, 0, 0);
  function orbit(dx, dy) {
    yaw -= dx * 0.008;
    pitch = Math.max(0.12, Math.min(1.5, pitch + dy * 0.006));
  }
  function zoomBy(f) { zoom = Math.max(0.15, Math.min(2.5, zoom * f)); }
  function reset() { yaw = 0; pitch = 0.75; zoom = 1; }
  function setExag(e) {
    ex = e;
    buildShape();
    buildFinish();
    placeLabels();
    fitKey = "";
  }

  const lerp = (a, f) => { const i = Math.min(n - 1, Math.floor(f)), j = idx(i + 1); return a[i] + (a[j] - a[i]) * (f - i); };
  const Hf = (f) => { const i = Math.min(n - 1, Math.floor(f)), j = idx(i + 1); return H(i) + (H(j) - H(i)) * (f - i); };

  function put(D) {
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    camera.position.set(target.x + Math.sin(yaw) * cp * D, target.y + sp * D, target.z + Math.cos(yaw) * cp * D);
    camera.lookAt(target);
    camera.near = Math.max(1, D / 200);
    camera.far = D * 4;
    camera.updateProjectionMatrix();
  }
  // si prova una distanza, si guarda quanto spazio occupa la pista sullo schermo e si corregge (3 giri bastano)
  let fitKey = "", fitD = S * 2;
  function fit() {
    let D = S * 2;
    const v = new THREE.Vector3(), every = Math.max(1, Math.floor(n / 300));
    for (let it = 0; it < 3; it++) {
      put(D);
      let m = 0;
      for (let i = 0; i < n; i += every) {
        for (const h of [H(i), 0]) {
          v.set(X[i] - cE, h, -(Z[i] - cN)).project(camera);
          m = Math.max(m, Math.abs(v.x), Math.abs(v.y));
        }
      }
      D *= m / 0.9;
    }
    return D;
  }

  /** s: { dots: [{ f: indice con la virgola, color }] (il primo è il tuo) } */
  function render(s) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (w !== lastW || h !== lastH) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      lastW = w; lastH = h;
    }
    // pallini: si rifanno solo se cambia il numero o i colori
    const key = s.dots.map((d) => d.color).join();
    if (dots.key !== key) {
      for (const d of dots) { scene.remove(d); d.material.dispose(); }
      dots = s.dots.map((d) => dot(d.color));
      dots.key = key;
    }
    s.dots.forEach((d, k) => {
      const sp = dots[k];
      sp.position.set(lerp(X, d.f) - cE, Hf(d.f), -(lerp(Z, d.f) - cN));
      sp.userData.k = k === 0 ? 1.25 : 0.95;
      sp.visible = d.show !== false;
      sp.renderOrder = 10 + (s.dots.length - k); // il tuo sopra a tutti
    });
    if (dots[0]) {
      stick.position.set(dots[0].position.x, 0, dots[0].position.z);
      stick.scale.y = Math.max(0.01, dots[0].position.y);
    }

    // camera: alla distanza che fa entrare tutta la pista nel riquadro da questo angolo, poi lo zoom
    target.y = ((LIFT + drop) * auto) / 2; // fermo quando cambia l'esagerazione: il piano resta lì e si vede salire la pista
    const fk = `${yaw},${pitch},${camera.aspect},${ex}`;
    if (fitKey !== fk) { fitD = fit(); fitKey = fk; }
    put(fitD * zoom);
    const fov = (camera.fov * PI) / 180;

    // grandezza degli sprite in pixel, uguale a ogni zoom e su ogni schermo
    const px = (2 * Math.tan(fov / 2)) / h;
    for (const sp2 of [...labels, flag, ...dots]) {
      const [sw, sh] = sp2.userData.size, hp = (dots.includes(sp2) ? 14 : 15) * (sp2.userData.k || 1); // pallini 14 px, scritte ~15 px
      sp2.scale.set(hp * (sw / sh) * px, hp * px, 1);
    }
    renderer.render(scene, camera);
  }

  // tratto della pista sotto il punto dello schermo (nastro o tenda), null se nessuno
  const ray = new THREE.Raycaster();
  function pick(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), camera);
    const hit = ray.intersectObjects([ribbon, edge, curtain], false)[0];
    if (hit) return Math.floor(hit.faceIndex / 2) % n;
    // vicino al nastro ma non sopra: il punto della pista più vicino sullo schermo (entro 28 px)
    let best = null, bd = 28 * 28;
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i += 2) {
      v.set(X[i] - cE, H(i), -(Z[i] - cN)).project(camera);
      const dx = ((v.x + 1) / 2) * r.width - (clientX - r.left), dy = ((1 - v.y) / 2) * r.height - (clientY - r.top);
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  function dispose() {
    const mats = new Set();
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) mats.add(o.material);
    });
    mats.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
    dotTex.forEach((t) => t.dispose());
    renderer.dispose();
  }

  const color = (c) => new THREE.Color(c);
  return { render, setColors, setLabels, setExag, orbit, zoomBy, reset, pick, dispose, color, drop, EXS, get ex() { return ex; } };
}
