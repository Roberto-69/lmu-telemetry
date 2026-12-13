/* iRL Telemetry - confronto della telemetria tra due giri migliori.
 * decode(): legge il formato 1 scritto dal tracker (vedi lmu_tracker/trace.py).
 * render(): mappa con microsettori, distacco lungo il giro, velocità, gas, freno, sterzo.
 */
(function () {
  "use strict";

  // ---------------------------------------------------------------- formato dati
  async function decode(row) {
    const bin = Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0));
    const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream("deflate"));
    const dv = new DataView(await new Response(stream).arrayBuffer());
    const n = row.points;
    let off = 8;
    const col = (size, get) => {
      const a = new Float64Array(n);
      for (let i = 0; i < n; i++) a[i] = get(off + i * size);
      off += size * n;
      return a;
    };
    const dt = col(2, (o) => dv.getUint16(o, true));
    const speed = col(2, (o) => dv.getUint16(o, true) / 10);
    const thr = col(1, (o) => dv.getUint8(o) / 255);
    const brk = col(1, (o) => dv.getUint8(o) / 255);
    const steer = col(1, (o) => dv.getInt8(o) / 127);
    const gear = col(1, (o) => dv.getInt8(o));
    const dx = col(2, (o) => dv.getInt16(o, true));
    const dz = col(2, (o) => dv.getInt16(o, true));
    const t = new Float64Array(n), x = new Float64Array(n), z = new Float64Array(n);
    let tt = 0, xx = dv.getInt32(0, true), zz = dv.getInt32(4, true);
    for (let i = 0; i < n; i++) {
      tt += dt[i]; xx += dx[i]; zz += dz[i];
      t[i] = tt / 1000; x[i] = xx / 10; z[i] = zz / 10;
    }
    // altezza in coda (tracker dal 29/11/2026): int32 y0 + int16 dy[n]. Le tracce più vecchie non ce l'hanno
    // poi float32 con i gradi totali del volante (es. 540): serve per lo sterzo in gradi
    let y = null, wheel = null;
    if (dv.byteLength >= off + 4 + 2 * n) {
      y = new Float64Array(n);
      let yy = dv.getInt32(off, true);
      for (let i = 0; i < n; i++) { yy += dv.getInt16(off + 4 + i * 2, true); y[i] = yy / 10; }
      off += 4 + 2 * n;
      if (dv.byteLength >= off + 4) { const w = dv.getFloat32(off, true); if (w >= 90 && w <= 2000) wheel = w; off += 4; }
    }
    // cordoli e bordi pista (tracker dal 30/11/2026): uint8 surface[n] (bit 0-3 ruota sul cordolo ant.sx, ant.dx,
    // post.sx, post.dx; bit 4-7 fuori pista), int16 lateral[n] e edge[n] in decimetri (-32768 = manca)
    let surf = null, lat = null, edge = null;
    if (y && dv.byteLength >= off + 5 * n) {
      surf = new Uint8Array(n); lat = new Float32Array(n); edge = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        surf[i] = dv.getUint8(off + i);
        const a = dv.getInt16(off + n + i * 2, true), b = dv.getInt16(off + 3 * n + i * 2, true);
        lat[i] = a === -32768 ? NaN : a / 10;
        edge[i] = b === -32768 ? NaN : b / 10;
      }
    }
    // slittamento gomme (tracker dal 30/11/2026 sera): uint8 deriva ant. e post. in decimi di grado,
    // int8 scorrimento ant. e post. in % (negativo = ruota che blocca, positivo = pattina)
    let slip = null;
    if (surf) {
      off += 5 * n;
      if (dv.byteLength >= off + 4 * n) {
        const u8 = (k) => Float32Array.from({ length: n }, (_, i) => dv.getUint8(off + k * n + i) / 10);
        const i8 = (k) => Float32Array.from({ length: n }, (_, i) => dv.getInt8(off + k * n + i) / 100);
        slip = { af: u8(0), ar: u8(1), sf: i8(2), sr: i8(3) };
        if (!slip.af.some((v) => v > 0.3)) slip = null; // il gioco non li ha dati
        off += 4 * n;
      }
    }
    // fondo e sconnessioni (tracker 1.3.0, dal 12/12/2026): uint8 altezza da terra minima ant. e post. in mm,
    // uint8 sconnessione in decimi di mm (255 = manca). Il peggio entro ±2,5 m dal punto, non la media
    let ride = null;
    if (surf && dv.byteLength >= off + 3 * n) {
      const u8 = (k, div) => Float32Array.from({ length: n }, (_, i) => { const v = dv.getUint8(off + k * n + i); return v === 255 ? NaN : v / div; });
      ride = { f: u8(0, 1), r: u8(1, 1), b: u8(2, 10) };
      if (!ride.f.some((v, i) => v > 0 || ride.r[i] > 0)) ride = null; // il gioco non l'ha data
    }
    return { n, step: row.step_m, t, speed, thr, brk, steer, gear, x, z, y, wheel, surf, lat, edge, slip, ride };
  }

  // ---------------------------------------------------------------- slittamento delle gomme
  // Per ogni punto: us = gradi di sottosterzo (positivo: le anteriori strisciano più delle posteriori) o di
  // sovrasterzo (negativo); lvl = 0 corretto, 1 al limite, 2 troppo; kind = "u" sotto, "o" sovra, "b" blocca, "p" pattina.
  //  - giri nuovi: dal gioco (deriva ant. - deriva post. e scorrimento delle ruote);
  //  - giri vecchi: stima. Si guarda quanto volante serve per una certa curva quando le gomme lavorano tranquille
  //    (sterzo = p * curvatura + q * accelerazione laterale) e quanto volante IN PIÙ c'è al limite: è volante che non
  //    fa girare l'auto. p = passo / angolo massimo delle ruote, quindi il volante in più diventa gradi alla ruota.
  //    Tutti i giri con la stessa auto usano gli stessi p e q, se no non si potrebbero confrontare.
  const STEER_P = { HY: 12.5, P2: 16, P2E: 16, P3: 13, GT3: 9.5, GT3E: 9.5, GTE: 10 }; // misurato sui giri del gruppo
  const WHEELBASE = 3;
  const US1 = 1.6, US2 = 3, OS1 = 1.8, OS2 = 3, LOCK = 0.12, LOCK2 = 0.2, SPIN = 0.1, SPIN2 = 0.15;
  function pathInfo(T) {
    const n = T.n, H = 3, k = new Float64Array(n), la = new Float64Array(n);
    const sm = (a, w) => Float64Array.from({ length: n }, (_, i) => {
      let s = 0, c = 0;
      for (let j = -w; j <= w; j++) { const q = i + j; if (q >= 0 && q < n) { const g = w + 1 - Math.abs(j); s += a[q] * g; c += g; } }
      return s / c;
    });
    const x = sm(T.x, 2), z = sm(T.z, 2);
    for (let i = H; i < n - H; i++) {
      let d = Math.atan2(z[i + H] - z[i], x[i + H] - x[i]) - Math.atan2(z[i] - z[i - H], x[i] - x[i - H]);
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      k[i] = (-d * 2) / (Math.hypot(x[i + H] - x[i - H], z[i + H] - z[i - H]) || 1); // positivo = curva a destra, come lo sterzo
      la[i] = k[i] * (T.speed[i] / 3.6) ** 2;
    }
    const top = Math.max(6, Float64Array.from(la, Math.abs).sort()[Math.floor(n * 0.97)]);
    return { k, la, st: sm(T.steer, 1), top };
  }
  // p e q di un'auto da tutti i suoi giri
  function steerModel(list, cls) {
    let pts = [];
    for (const { T, I } of list) for (let i = 5; i < T.n - 5; i++) {
      const a = Math.abs(I.la[i]) / I.top;
      if (a > 0.3 && a < 0.75 && T.brk[i] < 0.1 && T.speed[i] > 50) pts.push([I.k[i], I.la[i], I.st[i]]);
    }
    if (pts.length < 30) return null;
    const p0 = STEER_P[cls], lo = p0 ? p0 * 0.8 : 7, hi = p0 ? p0 * 1.25 : 22;
    let p = p0 || 12, q = 0;
    for (let it = 0; it < 4; it++) {
      let a = 0, b = 0, c = 0, d = 0, e = 0;
      for (const [X, Y, s] of pts) { const w = 1 / (Math.abs(X) + 0.002) ** 2; a += w * X * X; b += w * X * Y; c += w * Y * Y; d += w * X * s; e += w * Y * s; }
      const det = a * c - b * b;
      p = Math.max(lo, Math.min(hi, Math.abs(det) > 1e-12 ? (d * c - e * b) / det : p));
      q = Math.max(-0.002, (e - p * b) / (c || 1));
      const err = pts.map(([X, Y, s]) => Math.abs(s - p * X - q * Y) / (Math.abs(p * X + q * Y) + 0.01));
      const med = [...err].sort((u, v) => u - v)[err.length >> 1] || 1;
      pts = pts.filter((_, j) => err[j] < 3 * med);
    }
    return { p, q };
  }
  function slide(T, I, M) {
    const n = T.n, us = new Float32Array(n), lvl = new Uint8Array(n), kind = new Array(n).fill("");
    const set = (i, l, k) => { if (l > lvl[i]) { lvl[i] = l; kind[i] = k; } };
    const S = T.slip;
    let bf = 0, br = 0;
    if (S) { // il raggio della ruota è arrotondato al centimetro: si toglie lo scorrimento medio a ruote libere
      const free = [];
      for (let i = 0; i < n; i++) if (T.brk[i] < 0.02 && Math.abs(T.steer[i]) < 0.04) free.push(i);
      const med = (a) => { const v = free.map((i) => a[i]).sort((u, w) => u - w); return v[v.length >> 1] || 0; };
      bf = med(S.sf); br = med(S.sr);
    }
    for (let i = 3; i < n - 3; i++) {
      const a = Math.abs(I.la[i]) / I.top, turn = a > 0.45 && T.speed[i] > 40;
      if (S) {
        if (turn) us[i] = S.af[i] - S.ar[i];
        if (T.brk[i] > 0.1) { const b = -Math.min(S.sf[i] - bf, S.sr[i] - br); if (b > LOCK) set(i, b > LOCK2 ? 2 : 1, "b"); }
        if (T.thr[i] > 0.3) { const g = S.sr[i] - br; if (g > SPIN) set(i, g > SPIN2 ? 2 : 1, "p"); }
      } else if (M && turn) {
        // il volante arriva un attimo prima della curva: si confronta col massimo (o minimo) nei punti vicini
        const sg = Math.sign(I.la[i]);
        let hi = -Infinity, lo = Infinity;
        for (let j = -2; j <= 3; j++) { const v = (M.p * I.k[i + j] + M.q * I.la[i + j]) * sg; hi = Math.max(hi, v); lo = Math.min(lo, v); }
        const s = I.st[i] * sg, deg = (WHEELBASE / M.p) * (180 / Math.PI);
        us[i] = s > hi ? (s - hi) * deg : s < lo ? (s - lo) * deg : 0;
      }
      if (us[i] > US1) set(i, us[i] > US2 ? 2 : 1, "u");
      else if (us[i] < -OS1) set(i, us[i] < -OS2 ? 2 : 1, "o");
    }
    return { us, lvl, kind, real: !!S };
  }

  // ---------------------------------------------------------------- giro chiuso
  // La traccia si ferma qualche metro prima del traguardo (0-11 m nei giri veri) e all'arrivo l'auto non è mai
  // nello stesso punto della partenza: per disegnare la pista ad anello l'ultimo punto deve portare dritto al primo.
  // Restituisce una copia di x, z, y con il salto (di lato, e in altezza) diviso tra gli ultimi e i primi ~200 m.
  // Solo per disegno e riproduzione: tempi, velocità e confronti usano sempre i dati originali.
  function closeLap(T, n) {
    const x = Float64Array.from(T.x.subarray(0, n)), z = Float64Array.from(T.z.subarray(0, n)), y = T.y ? Float64Array.from(T.y.subarray(0, n)) : null;
    const gx = x[0] - x[n - 1], gz = z[0] - z[n - 1];
    const closed = n > 20 && Math.hypot(gx, gz) < 60; // più lontano di così non è un giro completo: resta aperto
    if (closed) {
      const hx = x[n - 1] - x[n - 4] + x[3] - x[0], hz = z[n - 1] - z[n - 4] + z[3] - z[0], l = Math.hypot(hx, hz) || 1;
      const along = Math.max(2, (gx * hx + gz * hz) / l); // avanti almeno 2 m, se no la pista si ripiega
      const ex = gx - (hx / l) * along, ez = gz - (hz / l) * along, ey = y ? y[0] - y[n - 1] : 0;
      const K = Math.min(40, n >> 2);
      for (let j = 0; j < K; j++) {
        const u = 1 - j / K, w = (u * u * (3 - 2 * u)) / 2;
        x[n - 1 - j] += ex * w; z[n - 1 - j] += ez * w;
        x[j] -= ex * w; z[j] -= ez * w;
        if (y) { y[n - 1 - j] += ey * w; y[j] -= ey * w; }
      }
    }
    return { x, z, y, closed };
  }

  // ---------------------------------------------------------------- bordi pista e cordoli
  // La pista si disegna attorno alla linea di mezzo M tra i giri A e B. Per ogni punto: L e R = distanza
  // (in metri, positiva = destra nel verso di marcia) dei due bordi da M; kL e kR = 1 dove c'è un cordolo.
  // Giri vecchi (senza cordoli dal tracker): pista larga W fissa, real = false, cordoli da disegnare a stima.
  // Giri nuovi: il bordo viene da mTrackEdge (distanza dal centro del gioco al bordo, dal lato dell'auto), il
  // centro da mPathLateral; poi i bordi si spostano perché le ruote sul cordolo stiano sul cordolo, quelle
  // fuori pista fuori, e le altre dentro la pista.
  // M: linea di mezzo già chiusa ad anello (closeLap)
  function trackEdges(n, M, Ts, W) {
    const W2 = W / 2, HALF = 0.85; // metà carreggiata dell'auto (centro ruota)
    const L = new Float32Array(n).fill(-W2), R = new Float32Array(n).fill(W2);
    const kL = new Uint8Array(n), kR = new Uint8Array(n);
    const S = Ts.filter((T) => T.surf && T.n >= n);
    if (!S.length) return { L, R, kL, kR, real: false };
    const mx = (i) => M.x[i], mz = (i) => M.z[i], closed = M.closed;
    const idx = (i) => (closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)));
    // normale destra della linea di mezzo (x = est, z = nord)
    const rx = new Float32Array(n), rz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = idx(i - 2), b = idx(i + 2), fx = mx(b) - mx(a), fz = mz(b) - mz(a), l = Math.hypot(fx, fz) || 1;
      rx[i] = fz / l; rz[i] = -fx / l;
    }
    const Q = S.map((T) => { const q = new Float32Array(n); for (let i = 0; i < n; i++) q[i] = (T.x[i] - mx(i)) * rx[i] + (T.z[i] - mz(i)) * rz[i]; return q; });
    const ok = (v) => v === v; // non NaN
    // media mobile (±w punti) che salta i buchi; poi i buchi si riempiono interpolando
    const smooth = (v, w) => {
      const o = new Float32Array(n).fill(NaN);
      for (let i = 0; i < n; i++) {
        let s = 0, c = 0;
        for (let j = -w; j <= w; j++) { const k = closed ? idx(i + j) : i + j; if (k >= 0 && k < n && ok(v[k])) { s += v[k]; c++; } }
        if (c) o[i] = s / c;
      }
      return o;
    };
    const fill = (v, def) => {
      const good = []; for (let i = 0; i < n; i++) if (ok(v[i])) good.push(i);
      if (!good.length) return v.fill(def);
      for (let i = 0; i < n; i++) {
        if (ok(v[i])) continue;
        let p = good[good.length - 1], q = good[0];
        for (const g of good) { if (g < i) p = g; else { q = g; break; } }
        if (!closed && (p > i || q < i)) { v[i] = v[p > i ? q : p]; continue; }
        const d1 = (i - p + n) % n, d2 = (q - i + n) % n;
        v[i] = d1 + d2 ? v[p] + (v[q] - v[p]) * (d1 / (d1 + d2)) : v[p];
      }
      return v;
    };

    // verso di mPathLateral (il gioco non dice se positivo = destra): quello giusto dà un centro liscio,
    // quello sbagliato raddoppia le serpentine dell'auto
    const rough = (s) => {
      let e = 0;
      S.forEach((T, k) => {
        for (let i = 1; i < n - 1; i++) {
          if (!ok(T.lat[i - 1]) || !ok(T.lat[i]) || !ok(T.lat[i + 1])) continue;
          const u = (j) => Q[k][j] - s * T.lat[j];
          const d = u(i - 1) - 2 * u(i) + u(i + 1);
          e += d * d;
        }
      });
      return e;
    };
    const hasLat = S.some((T) => T.lat.some(ok));
    const sgn = hasLat && rough(-1) < rough(1) ? -1 : 1;

    // centro del gioco (cu) e bordi dal lato di ogni auto
    const cs = new Float32Array(n).fill(NaN), eR = new Float32Array(n).fill(NaN), eL = new Float32Array(n).fill(NaN);
    if (hasLat) {
      const sum = new Float32Array(n), cnt = new Uint8Array(n);
      S.forEach((T, k) => { for (let i = 0; i < n; i++) if (ok(T.lat[i])) { sum[i] += Q[k][i] - sgn * T.lat[i]; cnt[i]++; } });
      for (let i = 0; i < n; i++) if (cnt[i]) cs[i] = sum[i] / cnt[i];
    }
    const cu = fill(smooth(cs, 4), 0);
    if (hasLat) {
      const sR = new Float32Array(n), nR = new Uint8Array(n), sL = new Float32Array(n), nL = new Uint8Array(n);
      S.forEach((T) => {
        for (let i = 0; i < n; i++) {
          const e = Math.abs(T.edge[i]);
          if (!ok(T.lat[i]) || !(e > 3 && e < 30)) continue;
          if (sgn * T.lat[i] >= 0) { sR[i] += e; nR[i]++; } else { sL[i] += e; nL[i]++; }
        }
      });
      // un bordo che nessuno ha visto si prende uguale all'altro (pista simmetrica rispetto al centro)
      for (let i = 0; i < n; i++) {
        const r = nR[i] ? sR[i] / nR[i] : NaN, l = nL[i] ? sL[i] / nL[i] : NaN;
        eR[i] = ok(r) ? r : l; eL[i] = ok(l) ? l : r;
      }
    }
    const hR = fill(smooth(eR, 3), W2), hL = fill(smooth(eL, 3), W2);
    for (let i = 0; i < n; i++) { R[i] = cu[i] + hR[i]; L[i] = cu[i] - hL[i]; }

    // correzioni dalle ruote: dR/dL = di quanto spostare il bordo in quel punto
    const dR = new Float32Array(n), dL = new Float32Array(n);
    const want = (d, i, v) => { if (Math.abs(v) > Math.abs(d[i])) d[i] = v; };
    S.forEach((T, k) => {
      for (let i = 0; i < n; i++) {
        const q = Q[k][i], b = T.surf[i], kerb = b & 15, off = b >> 4;
        if (kerb) {
          // lato del cordolo: quello del bordo più vicino all'auto; se è in mezzo, quello delle ruote
          const dc = q - (L[i] + R[i]) / 2;
          const right = Math.abs(dc) > 1 ? dc > 0 : (kerb & 10) && !(kerb & 5);
          const w = q + (right ? HALF : -HALF); // ruota esterna, sul cordolo
          if (right) { kR[i] = 1; if (w > R[i] + 0.7 || w < R[i] - 0.9) want(dR, i, w - 0.2 - R[i]); }
          else { kL[i] = 1; if (w < L[i] - 0.7 || w > L[i] + 0.9) want(dL, i, w + 0.2 - L[i]); }
        } else if (off) {
          const right = (off & 10) && !(off & 5) ? true : (off & 5) && !(off & 10) ? false : q > (L[i] + R[i]) / 2;
          const w = q + (right ? HALF : -HALF);
          if (right && w < R[i] + 0.3) want(dR, i, w - 0.3 - R[i]);
          if (!right && w > L[i] - 0.3) want(dL, i, w + 0.3 - L[i]);
        } else {
          // tutte le ruote sull'asfalto: l'auto deve stare dentro
          if (q + HALF + 0.3 > R[i] + dR[i]) want(dR, i, q + HALF + 0.3 - R[i]);
          if (q - HALF - 0.3 < L[i] + dL[i]) want(dL, i, q - HALF - 0.3 - L[i]);
        }
      }
    });
    // la correzione si allarga di qualche punto (20 m) per non fare gradini nel bordo
    const spread = (d) => {
      const o = new Float32Array(n);
      for (let i = 0; i < n; i++) for (let j = -4; j <= 4; j++) {
        const k = idx(i + j), v = d[k] * (1 - Math.abs(j) / 5);
        if (Math.abs(v) > Math.abs(o[i])) o[i] = v;
      }
      return o;
    };
    const sR = spread(dR), sL = spread(dL);
    for (let i = 0; i < n; i++) { R[i] += sR[i]; L[i] += sL[i]; if (R[i] - L[i] < 6) { const c = (L[i] + R[i]) / 2; L[i] = c - 3; R[i] = c + 3; } }
    // i cordoli sono più lunghi del tratto in cui ci si passa sopra: ±10 m
    const grow = (m) => { const o = new Uint8Array(n); for (let i = 0; i < n; i++) if (m[i]) for (let j = -2; j <= 2; j++) o[idx(i + j)] = 1; return o; };
    return { L, R, kL: grow(kL), kR: grow(kR), real: true, rx, rz };
  }

  // ---------------------------------------------------------------- microsettori
  // Curve trovate sul giro di riferimento, due tipi:
  //  - frenate: minimo di velocità nei 150 m attorno, con almeno 20 km/h persi nei 400 m prima;
  //  - curve veloci (si alza solo il piede o si tiene giù): minimo nei 60 m attorno, almeno 8 km/h persi,
  //    poi la velocità risale di almeno 5 km/h e lì si sta sterzando davvero.
  // Due curve a meno di 150 m diventano una sola (la più lenta).
  // Ogni microsettore va dal punto più veloce prima della curva a quello prima della curva dopo.
  function microsectors(ref, n) {
    const v = ref.speed;
    const W = Math.max(1, Math.round(150 / ref.step));
    const W2 = Math.max(1, Math.round(60 / ref.step));
    const back = Math.max(1, Math.round(400 / ref.step));
    const lowest = (i, w) => {
      for (let j = Math.max(0, i - w); j <= Math.min(n - 1, i + w); j++) if (v[j] < v[i] || (v[j] === v[i] && j < i)) return false;
      return true;
    };
    const found = [];
    for (let i = 1; i < n - 1; i++) {
      if (!lowest(i, W2)) continue;
      let pre = 0;
      for (let j = Math.max(0, i - back); j < i; j++) pre = Math.max(pre, v[j]);
      const drop = pre - v[i];
      if (drop >= 20 && lowest(i, W)) { found.push(i); continue; }
      if (drop < 8) continue;
      let up = 0;
      for (let j = i + 1; j < Math.min(n, i + back) && v[j] >= v[i]; j++) up = Math.max(up, v[j] - v[i]);
      let st = 0;
      for (let j = Math.max(0, i - 4); j <= Math.min(n - 1, i + 4); j++) st = Math.max(st, Math.abs(ref.steer[j]));
      if (up >= 5 && st > 0.04) found.push(i);
    }
    // curve in pieno (niente calo di velocità): la traiettoria gira di almeno 40° in 200 m.
    // Si guarda la forma della pista e non lo sterzo, che cambia da un'auto all'altra.
    const H = Math.max(2, Math.round(100 / ref.step));
    const hd = (i) => Math.atan2(ref.z[i + 1] - ref.z[i], ref.x[i + 1] - ref.x[i]);
    const T = new Float64Array(n);
    for (let i = H; i < n - 1 - H; i++) {
      let t = hd(i + H) - hd(i - H);
      while (t > Math.PI) t -= 2 * Math.PI;
      while (t < -Math.PI) t += 2 * Math.PI;
      T[i] = Math.abs(t);
    }
    const MINT = (40 * Math.PI) / 180;
    for (let i = H; i < n - 1 - H; i++) {
      if (T[i] < MINT || found.some((f) => Math.abs(f - i) * ref.step < 150)) continue;
      let top = true;
      for (let j = Math.max(0, i - W); j <= Math.min(n - 1, i + W); j++) if (T[j] > T[i] || (T[j] === T[i] && j < i)) { top = false; break; }
      if (top) found.push(i);
    }
    found.sort((a, b) => a - b);
    const mins = [];
    for (const i of found) {
      const last = mins[mins.length - 1];
      if (last != null && (i - last) * ref.step < 150) { if (v[i] < v[last]) mins[mins.length - 1] = i; continue; }
      mins.push(i);
    }
    if (mins.length < 2) {
      const k = 10, out = [];
      for (let i = 0; i < k; i++) out.push({ name: `Tratto ${i + 1}`, a: Math.round((i * (n - 1)) / k), b: Math.round(((i + 1) * (n - 1)) / k), apex: null });
      return out;
    }
    const bounds = [0];
    for (let k = 0; k < mins.length - 1; k++) {
      let best = mins[k];
      for (let j = mins[k]; j <= mins[k + 1]; j++) if (v[j] > v[best]) best = j;
      bounds.push(best);
    }
    bounds.push(n - 1);
    return mins.map((m, k) => ({ name: `Curva ${k + 1}`, a: bounds[k], b: bounds[k + 1], apex: m }));
  }

  // ---------------------------------------------------------------- nomi delle curve
  // Per pista: lunghezza del giro (m) e curve reali come [metri dal traguardo, nome].
  // Le posizioni sono state misurate sui giri veri del gruppo (apice delle curve trovate da microsectors).
  // Una curva trovata prende il nome della curva reale più vicina entro NAME_TOL metri; le altre restano "Curva N".
  const NAME_TOL = 200;
  const SPA = { len: 6982, c: [[280, "La Source"], [1270, "Raidillon"], [2385, "Les Combes"], [2560, "Malmedy"], [2955, "Rivage"], [3160, "Bruxelles"], [3720, "Pouhon"], [4390, "Fagnes"], [4560, "Campus"], [4830, "Stavelot"], [6075, "Blanchimont"], [6690, "Bus Stop"]] };
  const CORNERS = {
    "Autodromo Nazionale Monza": { len: 5781, c: [[975, "Rettifilo"], [2150, "Roggia"], [2555, "Lesmo 1"], [2885, "Lesmo 2"], [3955, "Ascari"], [5195, "Parabolica"]] },
    "Monza Curva Grande Circuit": { len: 5745, c: [[2125, "Roggia"], [2505, "Lesmo 1"], [2845, "Lesmo 2"], [3910, "Ascari"], [5145, "Parabolica"]] },
    "Autodromo Enzo e Dino Ferrari": { len: 4901, c: [[705, "Tamburello"], [1425, "Villeneuve"], [1715, "Tosa"], [2330, "Piratella"], [2855, "Acque Minerali"], [3390, "Variante Alta"], [4135, "Rivazza"]] },
    "Circuit de Spa-Francorchamps": SPA,
    "Circuit de Spa-Francorchamps Endurance": SPA,
    "Circuit de la Sarthe": { len: 13624, c: [[845, "Dunlop"], [1480, "Esses"], [1925, "Tertre Rouge"], [4115, "Playstation"], [6090, "Michelin"], [7740, "Mulsanne"], [9855, "Indianapolis"], [10170, "Arnage"], [11560, "Porsche"], [12245, "Corvette"], [12430, "Maison Blanche"], [13450, "Ford"]] },
    // Bahrain non ha nomi storici: le curve si chiamano col numero ufficiale (Curva 1 … Curva 15)
    "Bahrain International Circuit": { len: 5387, c: [[745, "Curva 1"], [1530, "Curva 4"], [1900, "Curve 5-7"], [2250, "Curva 8"], [2720, "Curve 9-10"], [3450, "Curva 11"], [3835, "Curva 12"], [4110, "Curva 13"], [4915, "Curve 14-15"]] },
    "Daytona International Speedway Road Course": { len: 5734, c: [[460, "Curva 1"], [960, "Int. Horseshoe"], [1770, "Curva 5"], [2155, "West Horseshoe"], [3935, "Bus Stop"]] },
    "Michelin Raceway Road Atlanta": { len: 4084, c: [[465, "Curva 1"], [850, "Esses"], [1420, "Curva 6"], [2155, "Curva 7"], [3530, "Chicane 10"]] },
    "Silverstone National Circuit": { len: 2634, c: [[375, "Copse"], [1050, "Becketts"], [2130, "Luffield"]] },
  };

  // dà il nome reale ai microsettori della pista (se la conosciamo e il giro ha la lunghezza giusta)
  function nameCorners(MS, track, step, n) {
    const t = CORNERS[track];
    if (!t || Math.abs(n * step - t.len) > t.len * 0.03) return;
    // si abbinano prima le coppie più vicine: una curva in più trovata poco prima non ruba il nome a quella giusta
    const pairs = [];
    MS.forEach((m) => {
      if (m.apex == null) return;
      for (const c of t.c) { const d = Math.abs(c[0] - m.apex * step); if (d <= NAME_TOL) pairs.push([d, m, c]); }
    });
    pairs.sort((x, y) => x[0] - y[0]);
    const usedM = new Set(), usedC = new Set();
    for (const [, m, c] of pairs) {
      if (usedM.has(m) || usedC.has(c)) continue;
      usedM.add(m); usedC.add(c); m.real = c[1];
    }
  }

  // ---------------------------------------------------------------- disegno
  const fmt = (t) => {
    const m = Math.floor(t / 60);
    return `${m}:${(t - m * 60).toFixed(3).padStart(6, "0")}`;
  };
  const sign = (d) => (d > 0.0005 ? "+" : d < -0.0005 ? "−" : "");
  const col = (g) => (Math.abs(g) < 0.005 ? "var(--faint)" : g > 0 ? "var(--red)" : "var(--green)");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // colori dei piloti aggiunti oltre a te (giallo) e al riferimento (viola)
  const XC = ["#22d3ee", "#ff8a3d", "#ff6fb5", "#a3e635"];
  // fondo e sconnessioni: sotto BOTTOM_MM di altezza da terra il fondo tocca (come iRL Setup); BUMP_MM = colpo della
  // sospensione da segnare (da verificare in pista con i primi giri veri)
  const BOTTOM_MM = 3, BUMP_MM = 4;
  // livello di ogni punto: 2 il fondo tocca, 1 sconnessione forte, 0 niente (o dato mancante).
  // Sui cordoli il colpo è normale (e i cordoli sono già disegnati): lì conta solo il fondo
  function bottomLevels(T) {
    const R = T.ride;
    if (!R) return null;
    const kerb = (i) => T.surf && T.surf[i] & 15;
    return Uint8Array.from({ length: T.n }, (_, i) => (Math.min(R.f[i], R.r[i]) < BOTTOM_MM ? 2 : R.b[i] >= BUMP_MM && !kerb(i) ? 1 : 0));
  }
  const gearTxt = (g) => (g > 0 ? g + "ª" : g === 0 ? "N" : "R");

  /** me, ref: { trace, nick, lap } ; el: contenitore
   *  opts.extra: altri piloti [{ trace, nick, lap, key }], confrontati anche loro col riferimento
   *  opts.onPickOther(key) cambia il riferimento, opts.onSetExtra(keys) cambia gli altri piloti */
  // opts.solo: un giro da solo, senza riferimento. ref è il giro stesso (così i conti restano gli stessi) ma non si
  // disegna; microsettori e mappa si confrontano con i migliori del gruppo (opts.group).
  function render(el, me, ref, opts = {}) {
    const solo = !!opts.solo;
    if (solo) ref = me;
    const A = me.trace, B = ref.trace;
    if (el._cmpDispose) { el._cmpDispose(); el._cmpDispose = null; } // vista 3D del disegno precedente
    document.documentElement.classList.remove("cmp-full");
    const gen = (el._cmpGen = {}); // ridisegno nello stesso contenitore: la riproduzione vecchia si ferma da sola
    const extra = opts.extra || [];
    // tutti i piloti mostrati: tu, il riferimento, gli altri. Il distacco di ognuno è rispetto al riferimento
    const DR = [
      { T: A, nick: me.nick, c: "var(--accent)", lap: me.lap },
      ...(solo ? [] : [{ T: B, nick: ref.nick, c: "var(--purple)", lap: ref.lap }]),
      ...extra.map((e, j) => ({ T: e.trace, nick: e.nick, c: XC[j % XC.length], lap: e.lap, key: e.key })),
    ];
    const XD = DR.slice(2);
    const n = Math.min(...DR.map((d) => d.T.n));
    const step = B.step;
    // posizioni chiuse ad anello: P di ogni pilota, MID = linea di mezzo tra te e il riferimento
    DR.forEach((d) => (d.P = closeLap(d.T, n)));
    // slittamento delle gomme: il modello dello sterzo si fa con tutti i giri della stessa auto, anche quelli del gruppo
    {
      const shown = solo ? [me] : [me, ref, ...extra];
      const all = [...shown.map((e, j) => ({ T: DR[j].T, car: e.car, cls: e.cls })), ...(opts.group || []).map((g) => ({ T: g.trace, car: g.car, cls: g.cls }))];
      all.forEach((o) => (o.I = pathInfo(o.T)));
      DR.forEach((d, j) => {
        const o = all[j];
        d.S = slide(d.T, o.I, steerModel(o.car ? all.filter((q) => q.car === o.car) : [o], o.cls));
        d.I = o.I;
        d.wear = shown[j].wear || null;
      });
    }
    DR.forEach((d) => (d.bot = bottomLevels(d.T)));
    const hasRide = DR.some((d) => d.bot);
    const PA = DR[0].P, PB = DR[solo ? 0 : 1].P;
    const MID = closeLap({ x: Float64Array.from({ length: n }, (_, i) => (A.x[i] + B.x[i]) / 2), z: Float64Array.from({ length: n }, (_, i) => (A.z[i] + B.z[i]) / 2) }, n);
    const loop = MID.closed && DR.every((d) => d.P.closed);
    // durata del giro per la riproduzione: il tempo ufficiale copre anche i metri tra l'ultimo punto e il traguardo
    DR.forEach((d) => {
      const t = d.T.t[n - 1] - d.T.t[0], g = Math.hypot(d.P.x[0] - d.P.x[n - 1], d.P.z[0] - d.P.z[n - 1]) / Math.max(5, d.T.speed[n - 1] / 3.6);
      d.lt = d.lap > t + 0.002 && d.lap < t + Math.max(1, g * 4) ? d.lap : t + g;
    });
    const D = new Float64Array(n);
    for (let i = 0; i < n; i++) D[i] = A.t[i] - B.t[i];
    const MS = microsectors(B, n);
    MS.forEach((m) => (m.g = D[m.b] - D[m.a]));
    nameCorners(MS, opts.track, step, n);
    const gap = me.lap - ref.lap;

    // migliori del gruppo: per ogni microsettore il più veloce tra tutti i giri con la telemetria (stessa classe).
    // Giro ideale = riferimento + quanto si guadagna in ogni microsettore prendendo il migliore.
    const pool = [
      { T: A, nick: me.nick }, ...(solo ? [] : [{ T: B, nick: ref.nick }]),
      ...extra.map((e) => ({ T: e.trace, nick: e.nick })),
      ...(opts.group || []).map((g) => ({ T: g.trace, nick: g.nick })),
    ].filter((p) => p.T && p.T.n >= n);
    const seg = (T, m) => T.t[m.b] - T.t[m.a];
    let ideal = ref.lap;
    MS.forEach((m) => {
      let best = Infinity, who = "";
      for (const p of pool) { const t = seg(p.T, m); if (t < best - 1e-9) { best = t; who = p.nick; } }
      m.gb = seg(A, m) - best; m.who = who;
      ideal += best - seg(B, m);
    });
    let gm = solo ? "best" : "ref"; // microsettori confrontati col riferimento ("ref") o col migliore del gruppo ("best")
    const gv = (m) => (gm === "ref" ? m.g : m.gb);

    // mappa (vista dall'alto: x a destra, z verso l'alto)
    let mnx = Infinity, mxx = -Infinity, mnz = Infinity, mxz = -Infinity;
    for (let i = 0; i < n; i++) {
      mnx = Math.min(mnx, B.x[i]); mxx = Math.max(mxx, B.x[i]);
      mnz = Math.min(mnz, B.z[i]); mxz = Math.max(mxz, B.z[i]);
    }
    // il riquadro del disegno ha le proporzioni della pista: lo svg la allarga quanto più può nel pannello
    const pad = 16;
    const k = 400 / Math.max(1, mxx - mnx, mxz - mnz);
    const MW = Math.round((mxx - mnx) * k + 2 * pad), MH = Math.round((mxz - mnz) * k + 2 * pad);
    const ox = pad, oy = pad;
    const mx = (i) => ox + (PB.x[i] - mnx) * k;
    const my = (i) => oy + (mxz - PB.z[i]) * k;
    const pts = (a, b) => {
      const s = [];
      const every = Math.max(1, Math.floor((b - a) / 200));
      for (let i = a; i <= b; i += every) s.push(mx(i).toFixed(1) + "," + my(i).toFixed(1));
      s.push(mx(b).toFixed(1) + "," + my(b).toFixed(1));
      if (loop && b === n - 1) s.push(mx(0).toFixed(1) + "," + my(0).toFixed(1)); // chiude l'anello
      return s.join(" ");
    };

    let sel = null, r0 = 0, r1 = n - 1, cur = 0;
    const xLeg = () => XD.map((d) => `<span><i class="sw" style="background:${d.c}"></i>${esc(d.nick)}</span>`).join("");
    const others = opts.others || [];

    // traiettoria: vista ingrandita in metri (X = x, Y = -z), linea di mezzo tra i due giri per la fascia della pista
    const TW = 400, TH = 300, TRACK_W = 13;
    const midX = (i) => MID.x[i], midY = (i) => -MID.z[i];
    const TE = trackEdges(n, MID, DR.map((d) => d.T), TRACK_W);
    let tv = { cx: 0, cy: 0, w: 160 }, tmode = "drv";
    const ZOOMS = [10, 15, 20, 30, 50, 80, 120, 160, 240, 360, 540, 800]; // larghezza della vista in metri
    const circ = (a, b) => { const d = Math.abs(a - b); return Math.min(d, n - d); };

    el.innerHTML = `
      <div class="cmp-head">
        <div class="mini"><div class="k"><span class="sw me"></span>${esc(me.nick)}</div><div class="v">${fmt(me.lap)}</div></div>
        ${solo ? "" : `<div class="mini"><div class="k"><span class="sw ref"></span>${esc(ref.nick)}${opts.refIsRecord ? " · record" : ""}</div><div class="v">${fmt(ref.lap)}</div></div>
        <div class="mini"><div class="k">Distacco</div><div class="v" style="color:${col(gap)}">${sign(gap)}${Math.abs(gap).toFixed(3)}</div></div>`}
        ${others.length ? `<label class="cmp-pick"><span>Confronta con</span><select id="cmpOther">${opts.canSolo ? `<option value="" ${solo ? "selected" : ""}>${solo ? "Scegli un giro…" : "Nessuno: solo questo giro"}</option>` : ""}${optsHtml(others, opts.refKey)}</select></label>` : ""}
      </div>
      ${extraRow()}
      <div class="cmp-top">
        <div class="panel cmp-map"><svg id="cmpMap" viewBox="0 0 ${MW} ${MH}" preserveAspectRatio="xMidYMid meet"></svg>
          <canvas id="cmpMap3d" style="display:none" title="Trascina per girare · rotellina per avvicinare · doppio clic per tornare alla vista iniziale"></canvas>
          <div class="map-tools"><span class="seg" id="mapView"><button data-v="2d" class="on">2D</button><button data-v="3d" title="Pista in 3D con le altezze">3D</button></span>
            <button class="zbtn map-ex" id="mapEx" style="display:none" title="Esagerazione delle altezze"></button></div>
          <div class="map-note" id="mapNote" style="display:none"></div>
          <div class="cmp-steps"><button class="sbtn" data-d="1" aria-label="Avanti di un passo" title="Avanti (→) · tieni premuto per scorrere">▲</button><button class="sbtn" data-d="-1" aria-label="Indietro di un passo" title="Indietro (←) · tieni premuto per scorrere">▼</button></div></div>
        <div class="panel cmp-traj">
          <div class="panel-head"><h2>Traiettoria</h2>
            <div class="traj-tools">
              <button class="pbtn" id="trajPlay" aria-label="Avvia" title="Avvia / ferma la riproduzione (barra spaziatrice): le auto partono insieme dal pallino">▶</button>
              <button class="zbtn spd" id="trajSpd" title="Velocità della riproduzione">1×</button>
              <span class="seg" id="trajView"><button data-v="2d" class="on">2D</button><button data-v="3d" title="Vista 3D: trascina per girare la camera, doppio tocco per rimetterla dietro">3D</button></span>
              <span class="seg" id="trajMode"><button data-c="drv" class="on">Piloti</button><button data-c="ped">Gas/freno</button><button data-c="tyr" title="Quanto strisciano le gomme: verde corretto, giallo al limite, rosso troppo">Gomme</button>${hasRide ? `<button data-c="bot" title="Dove il fondo tocca (rosso) e dove l'auto prende sconnessioni (giallo): confronta le traiettorie">Fondo</button>` : ""}</span>
              <button class="zbtn" data-z="1" aria-label="Allontana">−</button><button class="zbtn" data-z="-1" aria-label="Avvicina">+</button>
                ${solo ? "" : `<button class="zbtn eng-btn" id="trajEng" title="Modalità ingegnere: ti spiega il giro curva per curva">🎧 Ingegnere</button>`}
                <button class="zbtn" id="trajFull" aria-label="Schermo intero" title="Schermo intero (F)">⛶</button>
            </div>
          </div>
          <div class="traj-wrap"><svg id="cmpTraj" viewBox="0 0 ${TW} ${TH}" preserveAspectRatio="xMidYMid meet"></svg>
            <canvas id="cmp3d" style="display:none"></canvas>
            <div class="traj-data" id="trajData" aria-live="off"></div>
            <div class="traj-toast" id="trajToast"></div></div>
          <div class="engm" id="engBox" style="display:none" aria-live="polite"></div>
          <div class="traj-leg" id="trajLeg"></div>
        </div>
        <div class="panel cmp-ms">
          <div class="panel-head"><h2>Microsettori</h2>
            ${solo ? `<span class="hint">contro i migliori del gruppo</span>` : `<span class="seg" id="msMode"><button data-m="ref" class="on" title="Distacco dal riferimento">vs ${esc(ref.nick)}</button><button data-m="best" title="Distacco dal più veloce del gruppo in ogni microsettore">vs migliori</button></span>`}</div>
          <div class="ms-ideal" title="Somma dei microsettori più veloci tra ${pool.length} giri con la telemetria">Giro ideale del gruppo <b>${fmt(ideal)}</b> · tu <span style="color:${col(me.lap - ideal)}">${sign(me.lap - ideal)}${Math.abs(me.lap - ideal).toFixed(3)}</span></div>
          <div id="cmpList"></div>
        </div>
        ${solo ? "" : `<div class="panel cmp-eng">
          <div class="panel-head"><h2>Ingegnere</h2><span class="hint">${esc(me.nick)} contro ${esc(ref.nick)} · tocca una curva per vederla</span></div>
          <div id="cmpEng"></div>
        </div>`}
      </div>
      <div class="cmp-readout" id="cmpRead">Passa sul grafico o trascina il pallino sulla pista per leggere i valori</div>
      <div class="panel cmp-charts" id="cmpCharts"></div>
      <div class="panel cmp-corners">
        <div class="panel-head"><h2>Curva per curva</h2><span class="hint">${solo ? "" : `tu / ${esc(ref.nick)} · `}tocca una riga per ingrandirla</span></div>
        <div class="cc-wrap" id="cmpCorners"></div>
      </div>
      <div class="cmp-legend"><span><i class="sw me"></i>${esc(me.nick)}</span>${solo ? "" : `<span><i class="sw ref"></i>${esc(ref.nick)}</span>`}${xLeg()}<span><i class="sq" style="background:var(--green)"></i>guadagni</span><span><i class="sq" style="background:var(--red)"></i>perdi</span></div>`;

    const pick = document.getElementById("cmpOther");
    if (pick && opts.onPickOther) pick.addEventListener("change", () => opts.onPickOther(pick.value));
    const xKeys = XD.map((d) => d.key);
    const addSel = document.getElementById("cmpAdd");
    if (addSel && opts.onSetExtra) addSel.addEventListener("change", () => addSel.value && opts.onSetExtra([...xKeys, addSel.value]));
    el.querySelectorAll(".xchip button").forEach((b) => b.addEventListener("click", () => opts.onSetExtra && opts.onSetExtra(xKeys.filter((k) => k !== b.dataset.k))));

    // voci dei menu: quelle con lo stesso "group" (stessa categoria, altre categorie) stanno sotto un titolo
    function optsHtml(list, on) {
      const groups = new Map();
      for (const o of list) { const g = o.group || ""; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(o); }
      return [...groups].map(([g, l]) => {
        const s = l.map((o) => `<option value="${esc(o.key)}" ${o.key === on ? "selected" : ""}>${esc(o.label)}</option>`).join("");
        return g ? `<optgroup label="${esc(g)}">${s}</optgroup>` : s;
      }).join("");
    }
    // riga degli altri piloti: un'etichetta per ognuno (× per toglierlo) e il menu per aggiungerne
    function extraRow() {
      if (solo) return "";
      const free = others.filter((o) => o.key !== opts.refKey && !XD.some((d) => d.key === o.key));
      const canAdd = opts.onSetExtra && free.length && XD.length < (opts.maxExtra || XC.length);
      if (!XD.length && !canAdd) return "";
      const chips = XD.map((d) => {
        const g = d.lap - ref.lap;
        return `<span class="xchip"><i class="sw" style="background:${d.c}"></i>${esc(d.nick)} <b>${fmt(d.lap)}</b> <span style="color:${col(g)}">${sign(g)}${Math.abs(g).toFixed(3)}</span>${opts.onSetExtra ? `<button data-k="${esc(d.key)}" aria-label="Togli ${esc(d.nick)}" title="Togli dal confronto">×</button>` : ""}</span>`;
      }).join("");
      const add = canAdd ? `<select id="cmpAdd" aria-label="Aggiungi un pilota al confronto"><option value="">+ Aggiungi pilota</option>${optsHtml(free)}</select>` : "";
      return `<div class="cmp-extra">${chips}${add}</div>`;
    }

    function drawMap() {
      let s = `<polyline points="${pts(0, n - 1)}" fill="none" stroke="var(--line-2)" stroke-width="10" stroke-linejoin="round" stroke-linecap="round"/>`;
      MS.forEach((m, i) => {
        s += `<polyline data-i="${i}" points="${pts(m.a, m.b)}" fill="none" stroke="${col(gv(m))}" stroke-width="${sel === i ? 6 : 4}" stroke-linejoin="round" stroke-linecap="round" opacity="${sel === null || sel === i ? 1 : 0.3}" style="cursor:pointer"><title>${esc(m.real || m.name)}</title></polyline>`;
      });
      MS.forEach((m, i) => {
        if (m.apex == null) return;
        // sulla curva scelta compare anche il nome vero
        const lbl = sel === i && m.real ? `${i + 1} · ${esc(m.real)}` : `${i + 1}`;
        s += `<text x="${(mx(m.apex) + 9).toFixed(1)}" y="${(my(m.apex) - 7).toFixed(1)}" class="cmp-num${sel === i ? " on" : ""}">${lbl}</text>`;
      });
      // traguardo di traverso alla pista
      const fa = (Math.atan2(my(Math.min(3, n - 1)) - my(0), mx(Math.min(3, n - 1)) - mx(0)) * 180) / Math.PI;
      s += `<rect x="${(mx(0) - 2).toFixed(1)}" y="${(my(0) - 9).toFixed(1)}" width="4" height="18" fill="var(--text)" transform="rotate(${fa.toFixed(1)} ${mx(0).toFixed(1)} ${my(0).toFixed(1)})"/>`;
      // modalità Fondo: dove il fondo tocca (rosso) e le sconnessioni (giallo), per te e per il riferimento
      if (tmode === "bot") {
        for (const d of solo ? [DR[0]] : [DR[1], DR[0]]) {
          if (!d.bot) continue;
          for (let a = 0; a < n; a++) {
            const lv = d.bot[a];
            if (!lv || (a > 0 && d.bot[a - 1] === lv)) continue;
            let b = a; while (b + 1 < n && d.bot[b + 1] === lv) b++;
            const c = Math.round((a + b) / 2);
            // fondo = rombo rosso (il pallino tondo è il cursore), sconnessione = pallino giallo; il bordo è del pilota
            const X0 = mx(c).toFixed(1), Y0 = my(c).toFixed(1), tt = `<title>${esc(d.nick)}: ${lv === 2 ? "il fondo tocca" : "sconnessione"} a ${Math.round(c * step)} m</title>`;
            s += lv === 2
              ? `<rect x="${(mx(c) - 4).toFixed(1)}" y="${(my(c) - 4).toFixed(1)}" width="8" height="8" fill="var(--red)" stroke="${d.c}" stroke-width="1.5" transform="rotate(45 ${X0} ${Y0})" pointer-events="none">${tt}</rect>`
              : `<circle cx="${X0}" cy="${Y0}" r="3" fill="#facc15" stroke="${d.c}" stroke-width="1.5" pointer-events="none">${tt}</circle>`;
            a = b;
          }
        }
      }
      // gli altri piloti compaiono sulla mappa solo durante la riproduzione (fermi starebbero tutti sul pallino)
      for (let j = DR.length - 1; j >= 1; j--) s += `<circle id="mapD${j}" r="4.5" fill="${DR[j].c}" stroke="var(--bg)" stroke-width="1.5" style="display:none"/>`;
      s += `<circle id="cmpDot" r="6" cx="${mx(cur).toFixed(1)}" cy="${my(cur).toFixed(1)}" fill="var(--accent)" stroke="var(--bg)" stroke-width="2"/>`;
      document.getElementById("cmpMap").innerHTML = s;
      showViewBox();
      paint3d();
    }

    // ---- traiettoria
    // pista con i bordi e i cordoli veri (giri registrati dal tracker del 30/11/2026)
    function realTrack(pts2) {
      const ex = (o) => (i) => midX(i) + TE.rx[i] * o[i], ey = (o) => (i) => midY(i) - TE.rz[i] * o[i];
      const at = (o, d) => { const v = new Float32Array(n); for (let i = 0; i < n; i++) v[i] = o[i] + d; return v; };
      const lx = ex(TE.L), ly = ey(TE.L), qx = ex(TE.R), qy = ey(TE.R);
      let back = loop ? qx(0).toFixed(2) + "," + qy(0).toFixed(2) + " " : "";
      for (let i = n - 1; i >= 0; i--) back += qx(i).toFixed(2) + "," + qy(i).toFixed(2) + " ";
      let s = `<polygon points="${pts2(lx, ly, 0, n - 1)}${back}" fill="var(--surface-2)" stroke="var(--line-2)" stroke-width="0.8" stroke-linejoin="round"/>`;
      // cordoli: striscia bianca e rossa larga 1,2 m a cavallo del bordo
      for (const [o, k, d] of [[TE.L, TE.kL, 0.15], [TE.R, TE.kR, -0.15]]) {
        const c = at(o, d), cx = ex(c), cy = ey(c);
        for (let a = 0; a < n; a++) {
          if (!k[a] || (a > 0 && k[a - 1])) continue;
          let b = a; while (b + 1 < n && k[b + 1]) b++;
          const p = pts2(cx, cy, Math.max(0, a - 1), Math.min(n - 1, b + 1));
          s += `<polyline points="${p}" fill="none" stroke="#f2f2f2" stroke-width="1.2"/><polyline points="${p}" fill="none" stroke="#d8202a" stroke-width="1.2" stroke-dasharray="1.2 1.2"/>`;
          a = b;
        }
      }
      return s;
    }
    const edgeNote = TE.real ? "bordi e cordoli dal gioco" : "bordi pista indicativi";
    function drawTraj() {
      const pts2 = (fx, fy, a, b) => {
        let s = "";
        for (let i = a; i <= b; i++) s += fx(i).toFixed(2) + "," + fy(i).toFixed(2) + " ";
        if (loop && b === n - 1) s += fx(0).toFixed(2) + "," + fy(0).toFixed(2) + " "; // chiude l'anello
        return s;
      };
      const ax = (i) => PA.x[i], ay = (i) => -PA.z[i], bx = (i) => PB.x[i], by = (i) => -PB.z[i];
      const ln = `fill="none" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"`;
      let s = TE.real ? realTrack(pts2) : `<polyline points="${pts2(midX, midY, 0, n - 1)}" fill="none" stroke="var(--line-2)" stroke-width="${TRACK_W + 0.8}" stroke-linejoin="round"/>
        <polyline points="${pts2(midX, midY, 0, n - 1)}" fill="none" stroke="var(--surface-2)" stroke-width="${TRACK_W}" stroke-linejoin="round"/>`;
      s += `<rect x="${(midX(0) - 0.6).toFixed(2)}" y="${(midY(0) - TRACK_W / 2).toFixed(2)}" width="1.2" height="${TRACK_W}" fill="var(--text)" opacity="0.6"
          transform="rotate(${((Math.atan2(midY(1) - midY(0), midX(1) - midX(0)) * 180) / Math.PI).toFixed(1)} ${midX(0).toFixed(2)} ${midY(0).toFixed(2)})"/>`;
      if (tmode === "drv") {
        for (const d of XD) s += `<polyline points="${pts2((i) => d.P.x[i], (i) => -d.P.z[i], 0, n - 1)}" stroke="${d.c}" stroke-width="2" ${ln}/>`;
        s += `${solo ? "" : `<polyline points="${pts2(bx, by, 0, n - 1)}" stroke="var(--purple)" stroke-width="2.4" ${ln}/>`}
          <polyline points="${pts2(ax, ay, 0, n - 1)}" stroke="var(--accent)" stroke-width="2.4" ${ln}/>`;
      } else {
        // verde gas pieno, rosso freno, bianco rilascio o gas parziale
        // (oppure, per le gomme, verde corretto, giallo al limite, rosso troppo)
        // (oppure, per il fondo, il colore del pilota, giallo sconnessione, rosso il fondo tocca)
        const tyr = tmode === "tyr", bot = tmode === "bot";
        const cat = tyr ? (d, i) => d.S.lvl[i] : bot ? (d, i) => (d.bot ? d.bot[i] : 0) : ({ T }, i) => (T.brk[i] > 0.05 ? 2 : T.thr[i] >= 0.95 ? 0 : 1);
        const PC = ["var(--green)", tyr || bot ? "#facc15" : "#e8ecf3", "var(--red)"];
        const runs = (T, fx, fy, extra) => {
          let out = "", a = 0;
          for (let i = 1; i <= n; i++) {
            if (i < n && cat(T, i) === cat(T, a)) continue;
            const c = bot && cat(T, a) === 0 ? T.c : PC[cat(T, a)];
            out += `<polyline points="${pts2(fx, fy, a, Math.min(i, n - 1))}" stroke="${c}" ${extra} ${ln}${bot && cat(T, a) === 0 ? ` opacity="0.75"` : ""}/>`;
            a = i;
          }
          return out;
        };
        // tu linea piena, il riferimento tratteggiato, gli altri piloti a puntini (sotto a tutti)
        for (const d of XD) s += runs(d, (i) => d.P.x[i], (i) => -d.P.z[i], `stroke-width="1.8" stroke-dasharray="1.5 3.5"`);
        s += (solo ? "" : runs(DR[1], bx, by, `stroke-width="2" stroke-dasharray="5 4"`)) + runs(DR[0], ax, ay, `stroke-width="2.6"`);
      }
      // pallini (il tuo sopra a tutti); nomi e dati stanno fissi nel riquadro a lato
      for (let k = DR.length - 1; k >= 0; k--) s += `<circle id="trajD${k}" fill="${DR[k].c}" stroke="var(--bg)"/>`;
      document.getElementById("cmpTraj").innerHTML = s;
      document.getElementById("trajLeg").innerHTML = (tmode === "drv"
        ? `<span><i class="sw me"></i>${esc(me.nick)}</span>${solo ? "" : `<span><i class="sw ref"></i>${esc(ref.nick)}</span>`}${xLeg()}`
        : tmode === "bot" ? `<span><i class="sq" style="background:var(--red)"></i>il fondo tocca (sotto ${BOTTOM_MM} mm)</span><span><i class="sq" style="background:#facc15"></i>sconnessione (colpo da ${BUMP_MM} mm in su, cordoli esclusi)</span><span>${DR.filter((d) => !d.bot).length ? `senza dati: ${DR.filter((d) => !d.bot).map((d) => esc(d.nick)).join(", ")} (giri del tracker prima della 1.3.0) · ` : ""}${view === "3d" || solo ? "" : `linea piena ${esc(me.nick)}, tratteggio ${esc(ref.nick)}`}</span>`
        : tmode === "tyr" ? `<span><i class="sq" style="background:var(--green)"></i>gomme corrette</span><span><i class="sq" style="background:#facc15"></i>al limite</span><span><i class="sq" style="background:var(--red)"></i>strisciano troppo</span><span>${DR.every((d) => d.S.real) ? "misura del gioco" : "stima da volante e traiettoria"}${view === "3d" || solo ? "" : ` · linea piena ${esc(me.nick)}, tratteggio ${esc(ref.nick)}`}</span>`
        : `<span><i class="sq" style="background:var(--green)"></i>gas pieno</span><span><i class="sq" style="background:#e8ecf3"></i>rilascio / parziale</span><span><i class="sq" style="background:var(--red)"></i>freno</span><span>${view === "3d" || solo ? "" : `linea piena ${esc(me.nick)}, tratteggio ${esc(ref.nick)}${XD.length ? `, puntini ${XD.map((d) => esc(d.nick)).join(" / ")}` : ""}`}</span>`) +
        `<span class="traj-note">${v3err ? "3D non disponibile su questo dispositivo · " : ""}${view === "3d" ? (!v3 ? "caricamento 3D…" : `${hasY ? `${edgeNote} · altezza dal gioco` : "pista piatta: giri registrati senza altezza"} · paesaggio di fantasia`) : edgeNote}</span>`;
      setView(tv.cx, tv.cy, tv.w);
      placeDots();
    }

    function setView(cx, cy, w, quiet) {
      tv = { cx, cy, w };
      const h = (w * TH) / TW;
      const svg = document.getElementById("cmpTraj");
      svg.setAttribute("viewBox", `${(cx - w / 2).toFixed(2)} ${(cy - h / 2).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}`);
      const r = (w / TW) * 6;
      for (let k = 0; k < DR.length; k++) {
        const id = "trajD" + k;
        const c = document.getElementById(id);
        if (c) { c.setAttribute("r", (k === 0 ? r : r * 0.8).toFixed(2)); c.setAttribute("stroke-width", (r / 3).toFixed(2)); }
      }
      if (!quiet) placeDots();
      showViewBox();
    }

    // riquadro tratteggiato sulla mappa intera: la zona mostrata nella traiettoria
    function showViewBox() {
      const rc = document.getElementById("cmpView");
      if (!rc) return;
      const h = (tv.w * TH) / TW;
      rc.setAttribute("x", (ox + (tv.cx - tv.w / 2 - mnx) * k).toFixed(1));
      rc.setAttribute("y", (oy + (mxz + tv.cy - h / 2) * k).toFixed(1));
      rc.setAttribute("width", Math.max(2, tv.w * k).toFixed(1));
      rc.setAttribute("height", Math.max(2, h * k).toFixed(1));
    }

    // riquadro dati fisso: costruito una volta, poi a ogni fotogramma cambiano solo testi e volante.
    // Per ogni pilota: nick nel colore del pallino, distacco, marcia, velocità, volante con i gradi di sterzo
    // volante da F1: impugnature ai lati, luci del limitatore in alto, display con la marcia, pulsanti e manettini
    const REV = ["#22c55e", "#22c55e", "#22c55e", "#ef4444", "#ef4444", "#ef4444", "#3b82f6"];
    const WHEEL_SVG = `<svg viewBox="-18 -18 36 36" class="wheel" aria-hidden="true"><g class="rot">
      <rect x="-15.4" y="-6.8" width="5.6" height="15.4" rx="2.8" fill="#16181d" stroke="currentColor" stroke-width="1.3"/>
      <rect x="9.8" y="-6.8" width="5.6" height="15.4" rx="2.8" fill="#16181d" stroke="currentColor" stroke-width="1.3"/>
      <path d="M-10.4 -6.4 Q0 -9.6 10.4 -6.4 L10.4 6 Q6.2 6.4 4.6 9.6 L-4.6 9.6 Q-6.2 6.4 -10.4 6 Z" fill="#2a2e36" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>
      ${REV.map((c, j) => `<circle cx="${(j - 3) * 1.9}" cy="-6.3" r="0.75" fill="${c}"/>`).join("")}
      <rect x="-4.8" y="-4.4" width="9.6" height="6" rx="0.9" fill="#07090c" stroke="#555c68" stroke-width="0.5"/>
      <text class="wgear" x="0" y="0.3" text-anchor="middle" font-size="5" font-weight="700" fill="#e8ecf3" style="font-family:var(--mono)"></text>
      <circle cx="-7.4" cy="-2.4" r="1" fill="#facc15"/><circle cx="-7.4" cy="1" r="1" fill="#3b82f6"/>
      <circle cx="7.4" cy="-2.4" r="1" fill="#ef4444"/><circle cx="7.4" cy="1" r="1" fill="#e8ecf3"/>
      <circle cx="-2.7" cy="5.6" r="1.4" fill="#9aa3ad" stroke="#16181d" stroke-width="0.5"/><circle cx="2.7" cy="5.6" r="1.4" fill="#9aa3ad" stroke="#16181d" stroke-width="0.5"/>
    </g></svg>`;
    let boxRows = null;
    function buildBox() {
      const box = document.getElementById("trajData");
      if (!box) return;
      box.innerHTML = DR.map((d) => `<i style="background:${d.c}"></i><b style="color:${d.c}">${esc(d.nick)}</b>` +
        `<span class="td-g"></span><span class="td-r"></span><span><span class="td-v"></span><small> km/h</small></span>` +
        `<span class="td-w" style="color:${d.c}" title="${d.T.wheel ? `Volante da ${Math.round(d.T.wheel)}°` : "Gradi del volante non registrati in questo giro: sterzo in percentuale"}">${WHEEL_SVG}<em></em></span><span class="td-s" title="Gomme: ${d.S.real ? "misura del gioco" : "stima da volante e traiettoria"}"></span>`).join("");
      const q = (s) => [...box.querySelectorAll(s)];
      const g = q(".td-g"), r = q(".td-r"), v = q(".td-v"), w = q(".td-w g.rot"), s = q(".td-w em"), m = q(".td-w .wgear"), y = q(".td-s");
      boxRows = DR.map((_, k) => ({ g: g[k], r: r[k], v: v[k], w: w[k], s: s[k], m: m[k], y: y[k] }));
    }
    const setTxt = (e, t) => { if (e.textContent !== t) e.textContent = t; };
    function updateBox() {
      if (!boxRows) buildBox();
      if (!boxRows) return;
      DR.forEach((d, k) => {
        const f = fi(d), row = boxRows[k];
        let ci = Math.round(f), lp = rt == null ? 0 : where(d).lap;
        if (ci >= n) { ci = 0; lp++; } // sul traguardo
        let dd = 0;
        if (solo) dd = 0; // da solo: nessun distacco
        else if (rt == null) dd = k === 1 ? -D[cur] : d.T.t[cur] - B.t[cur]; // il riferimento si confronta con te
        else { const r = DR[k === 1 ? 0 : 1], R = r.T; dd = (d.T.t[ci] - d.T.t[rc0] + lp * d.lt) - (R.t[ci] - R.t[rc0] + lp * r.lt); } // distacco accumulato dalla partenza, giri compresi
        setTxt(row.g, solo ? "" : `${dd >= 0 ? "+" : "−"}${Math.abs(dd).toFixed(3)}`);
        row.g.style.color = col(dd);
        setTxt(row.r, gearTxt(d.T.gear[ci]));
        setTxt(row.m, d.T.gear[ci] > 0 ? String(d.T.gear[ci]) : d.T.gear[ci] === 0 ? "N" : "R"); // marcia sul display del volante
        setTxt(row.v, String(Math.round(lerpA(d.T.speed, f))));
        // volante: gradi veri se il tracker li ha registrati, se no si disegna come un volante da 450°
        const st = lerpA(d.T.steer, f), deg = (st * (d.T.wheel || 450)) / 2;
        row.w.setAttribute("transform", `rotate(${deg.toFixed(1)})`);
        const side = Math.abs(st) < 0.01 ? "" : st > 0 ? " dx" : " sx";
        const tl = d.S.lvl[ci], tc = `td-s l${tl}`;
        setTxt(row.y, tl ? { u: "sottosterzo", o: "sovrasterzo", b: "bloccaggio", p: "pattina" }[d.S.kind[ci]] : "gomme ok");
        if (row.y.className !== tc) row.y.className = tc;
        setTxt(row.s, d.T.wheel ? `${Math.abs(Math.round(deg))}°${side}` : `${Math.round(Math.abs(st) * 100)}%${side}`);
      });
    }

    // dt: secondi dal fotogramma prima (solo in riproduzione, per la camera 3D morbida)
    function placeDots(dt) {
      const set = (id, x, y) => { const c = document.getElementById(id); if (c) { c.setAttribute("cx", x.toFixed(2)); c.setAttribute("cy", y.toFixed(2)); } };
      const f0 = fi(DR[0]);
      set("cmpDot", mxf(f0), myf(f0));
      DR.forEach((d, k) => {
        const f = fi(d);
        if (view === "2d") set("trajD" + k, lerpA(d.P.x, f), -lerpA(d.P.z, f));
        const m = k && document.getElementById("mapD" + k);
        if (m) { const on = rt != null; if ((m.style.display !== "none") !== on) m.style.display = on ? "" : "none"; if (on) set("mapD" + k, mxf(f), myf(f)); }
      });
      updateBox();
      if (view === "3d") render3d(dt);
      if (mview === "3d") renderMap3d();
    }

    // i pallini restano sempre al centro: è la pista a scorrere sotto (in riproduzione segue la tua auto)
    const center = () => {
      if (rt == null) return setView(midX(cur), midY(cur), tv.w);
      const f = fi(DR[0]);
      setView(lerpA(PA.x, f), -lerpA(PA.z, f), tv.w);
    };

    // ---- riproduzione: le auto partono insieme dal punto del pallino e vanno ognuna col suo tempo vero.
    // Sul giro intero non si ferma: quando la tua auto taglia il traguardo tutte ripartono insieme da lì, come a inizio giro.
    // Con una curva scelta finisce in fondo alla curva.
    // Con l'ingegnere (eng) il giro è a pezzi: leg = { to: dove fermarsi, spd: velocità, done: cosa fare dopo }
    let rt = null, rc0 = 0, raf = 0, rlast = 0, rspd = 1, eng = null, leg = null;
    const SPDS = [0.5, 1, 2, 4];
    // f tra n-1 e n = i metri tra l'ultimo punto e il traguardo
    const lerpA = (a, f) => { const i = Math.min(n - 1, Math.floor(f)), j = i + 1 < n ? i + 1 : loop ? 0 : n - 1; return a[i] + (a[j] - a[i]) * (f - i); };
    const mxf = (f) => ox + (lerpA(PB.x, f) - mnx) * k, myf = (f) => oy + (mxz - lerpA(PB.z, f)) * k;
    // indice (con la virgola) dove si trova il pilota quando il suo tempo sul giro è tm
    function idxAt(T, tm) {
      const t = T.t;
      if (tm <= t[0]) return 0;
      if (tm >= t[n - 1]) return n - 1;
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= tm) lo = m; else hi = m; }
      return lo + (tm - t[lo]) / Math.max(1e-6, t[hi] - t[lo]);
    }
    // dove si trova il pilota: indice (con la virgola) e giri completati
    const looping = () => loop && sel === null && !eng;
    function where(d) {
      const t = d.T.t;
      if (!looping()) return { f: idxAt(d.T, t[rc0] + rt), lap: 0 };
      const tm = t[rc0] - t[0] + rt, lap = Math.floor(tm / d.lt), u = tm - lap * d.lt, end = t[n - 1] - t[0];
      return { f: u > end ? n - 1 + Math.min(0.9999, (u - end) / (d.lt - end)) : idxAt(d.T, t[0] + u), lap };
    }
    const fi = (d) => (rt == null ? cur : where(d).f);
    const rEnd = () => (sel !== null && !eng ? r1 : n - 1);
    function playBtn() {
      const b = document.getElementById("trajPlay");
      if (!b) return;
      b.textContent = raf ? "❚❚" : "▶";
      b.classList.toggle("on", !!raf);
      b.setAttribute("aria-label", raf ? "Ferma" : "Avvia");
    }
    function startReplay() {
      const end = rEnd();
      if (rt == null) { rc0 = looping() || cur < end - 2 ? cur : sel !== null ? r0 : 0; rt = 0; }
      else if (!looping() && DR.every((d) => fi(d) >= end - 0.01)) rt = 0; // finita: si riparte dallo stesso punto
      rlast = performance.now();
      raf = requestAnimationFrame(tick);
      playBtn();
    }
    function stopReplay() { cancelAnimationFrame(raf); raf = 0; playBtn(); }
    function exitReplay() { stopReplay(); rt = null; }
    // un fotogramma: solo quello che serve (vista, pallini, riquadro); grafici e testo sotto solo quando cambia il punto
    function tick(now) {
      if (!document.body.contains(el) || el._cmpGen !== gen) { raf = 0; return; }
      const dt = Math.min(0.1, (now - rlast) / 1000);
      rlast = now;
      rt += dt * rspd * (!leg ? 1 : typeof leg.spd === "function" ? leg.spd(fi(DR[0])) : leg.spd);
      let arrived = false;
      if (leg && fi(DR[0]) >= leg.to - 0.01) { rt = A.t[leg.to] - A.t[rc0]; arrived = true; } // fermo esattamente sul punto
      if (looping()) {
        // traguardo della tua auto: nuovo giro per tutti, le distanze si azzerano
        const left = DR[0].lt - (A.t[rc0] - A.t[0]);
        if (rt >= left) { lapDone(); rt = Math.min(rt - left, 0.2); rc0 = 0; }
      }
      const end = rEnd();
      const ri = Math.round(fi(DR[0])), i = looping() ? ri % n : Math.max(0, Math.min(end, ri));
      if (i !== cur) { cur = i; cursorUi(i); }
      if (view === "2d") { const f = fi(DR[0]); setView(lerpA(PA.x, f), -lerpA(PA.z, f), tv.w, true); }
      placeDots(dt);
      if (arrived) { const f = leg.done; leg = null; raf = 0; playBtn(); f(); return; }
      if (!looping() && DR.every((d) => fi(d) >= end - 0.01)) { raf = 0; playBtn(); return; }
      raf = requestAnimationFrame(tick);
    }

    // distacchi di fine giro, mostrati per un attimo mentre le auto ripartono insieme
    let toastT = 0;
    function lapDone() {
      const b = document.getElementById("trajToast");
      if (!b || solo || rc0 !== 0) return; // partiti a metà giro: il distacco non sarebbe quello del giro
      b.innerHTML = `🏁 ${DR.slice(1).map((d) => { const g = d.lt - DR[0].lt; return `<b style="color:${d.c}">${esc(d.nick)}</b> ${g > 0 ? "+" : "−"}${Math.abs(g).toFixed(3)}`; }).join(" · ")} · si riparte insieme`;
      b.classList.add("on");
      clearTimeout(toastT);
      toastT = setTimeout(() => b.classList.remove("on"), 3000);
    }

    // ---- modalità ingegnere (engineer.js)
    function openEng() {
      if (!window.LMU_ENGINEER) return;
      exitReplay();
      if (sel !== null) select(sel);
      const box = document.getElementById("engBox");
      box.style.display = "";
      trajP.classList.add("with-eng");
      document.getElementById("trajEng").classList.add("on");
      if (view !== "3d" && !v3err) setView3("3d");
      eng = window.LMU_ENGINEER.create({
        box, n, step, nick: esc(me.nick), refNick: esc(ref.nick),
        corners: engCorners(), summary: engSummary(), tyres: tyreSummary(),
        play(from, to, spd, done) {
          cancelAnimationFrame(raf);
          if (from != null || rt == null) { rc0 = from != null ? from : cur; rt = 0; }
          leg = { to: Math.max(0, Math.min(n - 1, Math.round(to))), spd, done };
          cur = Math.min(n - 1, Math.round(fi(DR[0])));
          cursorUi(cur);
          if (view === "2d") center(); else placeDots();
          rlast = performance.now();
          raf = requestAnimationFrame(tick);
          playBtn();
        },
        pause: stopReplay,
        moving: () => !!raf,
        resume() { if (rt == null || !leg) return false; rlast = performance.now(); raf = requestAnimationFrame(tick); playBtn(); return true; },
        here: () => fi(DR[0]),
        close: closeEng,
      });
      resize3d();
      if (!trajP.classList.contains("full")) box.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    function closeEng() {
      if (!eng) return;
      eng.dispose();
      eng = leg = null;
      exitReplay();
      document.getElementById("engBox").style.display = "none";
      trajP.classList.remove("with-eng");
      document.getElementById("trajEng").classList.remove("on");
      placeDots();
      resize3d();
    }

    // ---- schermo intero: il pannello della traiettoria riempie lo schermo (dove il browser non lo permette, la pagina)
    const trajP = el.querySelector(".cmp-traj");
    const resize3d = () => requestAnimationFrame(() => { if (!raf) { if (view === "3d") render3d(); else center(); } });
    function setFull(on) {
      trajP.classList.toggle("full", on);
      document.documentElement.classList.toggle("cmp-full", on);
      const b = document.getElementById("trajFull");
      b.classList.toggle("on", on);
      b.textContent = on ? "✕" : "⛶";
      b.setAttribute("aria-label", on ? "Esci dallo schermo intero" : "Schermo intero");
      const fe = document.fullscreenElement || document.webkitFullscreenElement;
      if (on && !fe) { const rq = trajP.requestFullscreen || trajP.webkitRequestFullscreen; if (rq) { const p = rq.call(trajP); if (p && p.catch) p.catch(() => {}); } }
      if (!on && fe) { const p = (document.exitFullscreen || document.webkitExitFullscreen).call(document); if (p && p.catch) p.catch(() => {}); }
      resize3d();
    }
    const onFs = () => {
      if (!document.body.contains(trajP)) { document.removeEventListener("fullscreenchange", onFs); return; }
      if (!document.fullscreenElement && trajP.classList.contains("full")) setFull(false); // uscito con Esc
      else resize3d();
    };
    document.addEventListener("fullscreenchange", onFs);

    // ---- vista 3D (view3d.js con three.js, caricata solo la prima volta che si apre)
    let view = "2d", orb = 0, cpitch = 0.32, czi = 3, v3 = null, v3load = null, v3err = false;
    const CDIST = [6, 9, 13, 18, 26, 38, 55, 80, 120, 180, 260];
    const hasY = DR.some((d) => d.T.y);
    const cssColor = (c) => (c.startsWith("var(") ? getComputedStyle(el).getPropertyValue(c.slice(4, -1)).trim() || "#888" : c);
    function render3d(dt) {
      if (v3) v3.render({ fs: DR.map(fi), orb, pitch: cpitch, dist: CDIST[czi], dt, mode: tmode });
    }
    function load3d() {
      if (v3 || v3load) return;
      v3load = import("./view3d.js").then((m) => {
        if (el._cmpGen !== gen) return;
        v3 = m.create(document.getElementById("cmp3d"), {
          n, step, A, B, mid: MID, loop, trackW: TRACK_W, edges: TE,
          drivers: DR.map((d) => ({ T: d.T, P: d.P, lvl: d.S.lvl, bot: d.bot, color: cssColor(d.c), nick: d.nick })),
          colors: { green: cssColor("var(--green)"), red: cssColor("var(--red)") },
        });
        const prev = el._cmpDispose;
        el._cmpDispose = () => { if (prev) prev(); v3.dispose(); };
        drawTraj();
      }).catch((e) => {
        console.error("Vista 3D non disponibile", e);
        v3err = true;
        setView3("2d");
      });
    }

    function setView3(v) {
      view = v;
      document.getElementById("cmpTraj").style.display = v === "3d" ? "none" : "";
      document.getElementById("cmp3d").style.display = v === "3d" ? "" : "none";
      el.querySelectorAll("#trajView button").forEach((x) => x.classList.toggle("on", x.dataset.v === v));
      if (v === "3d") load3d();
      drawTraj();
    }

    // ---- mappa 3D: la pista intera con le altezze (trackmap3d.js, caricata la prima volta che si accende)
    let mview = "2d", m3 = null, m3load = null, m3err = false;
    const mapY = (() => {
      const w = DR.filter((d) => d.P.y);
      if (!w.length) return null;
      const y = new Float64Array(n);
      for (let i = 0; i < n; i++) { let s = 0; for (const d of w) s += d.P.y[i]; y[i] = s / w.length; }
      return y;
    })();
    function renderMap3d() {
      if (!m3 || mview !== "3d") return;
      const on = rt != null; // gli altri piloti solo in riproduzione, come sulla mappa 2D
      m3.render({ dots: DR.map((d, k) => ({ f: fi(d), color: cssColor(d.c), show: k === 0 || on })) });
      mapNote();
    }
    // altezza della macchina (il tuo pallino) sopra il punto più basso della pista
    const mapYMin = mapY ? mapY.reduce((a, b) => Math.min(a, b), Infinity) : 0;
    function carHeight() {
      return lerpA(mapY, fi(DR[0])) - mapYMin;
    }
    // colori dei microsettori e numeri delle curve, come nella mappa 2D
    function paint3d() {
      if (!m3) return;
      const bg = m3.color(cssColor("var(--bg-2)")), gray = m3.color(cssColor("var(--line-2)"));
      const cols = MS.map((m, i) => {
        const c = m3.color(cssColor(col(gv(m))));
        return sel === null || sel === i ? c : c.lerp(bg, 0.7);
      });
      const at = new Int32Array(n).fill(-1);
      MS.forEach((m, i) => { for (let j = m.a; j < m.b && j < n; j++) at[j] = i; });
      m3.setColors((i) => (at[i] >= 0 ? cols[at[i]] : gray));
      m3.setLabels(MS.map((m, i) => (m.apex == null ? null : { i: m.apex, text: sel === i && m.real ? `${i + 1} · ${m.real}` : `${i + 1}`, on: sel === i })).filter(Boolean));
      renderMap3d();
    }
    function mapNote() {
      const note = document.getElementById("mapNote"), exb = document.getElementById("mapEx");
      const on = mview === "3d";
      note.style.display = on ? "" : "none";
      exb.style.display = on && m3 && mapY && m3.drop > 0.5 ? "" : "none";
      if (!on) return;
      if (!m3) { note.textContent = m3err ? "3D non disponibile su questo dispositivo" : "caricamento 3D…"; return; }
      exb.textContent = `altezze ×${m3.ex}`;
      note.textContent = !mapY ? "pista piatta: giri registrati senza altezza" : `dislivello ${Math.round(m3.drop)} m · macchina a ${Math.round(carHeight())} m${m3.ex > 1 ? ` · altezze esagerate ×${m3.ex}` : ""}`;
    }
    function loadMap3d() {
      if (m3 || m3load) return;
      m3load = import("./trackmap3d.js").then((m) => {
        if (el._cmpGen !== gen) return;
        const css = (v) => cssColor(`var(${v})`);
        m3 = m.create(document.getElementById("cmpMap3d"), {
          n, closed: loop, X: PB.x, Z: PB.z, Y: mapY,
          colors: { base: css("--bg-2"), grid: css("--line"), shadow: "#000000", curtain: css("--muted"), text: css("--text"), muted: css("--muted"), halo: css("--bg") },
        });
        const prev = el._cmpDispose;
        el._cmpDispose = () => { if (prev) prev(); m3.dispose(); };
        paint3d();
        mapNote();
      }).catch((e) => {
        console.error("Mappa 3D non disponibile", e);
        m3err = true;
        mapNote();
      });
    }
    function setMapView(v) {
      mview = v;
      document.getElementById("cmpMap").style.display = v === "3d" ? "none" : "";
      document.getElementById("cmpMap3d").style.display = v === "3d" ? "" : "none";
      el.querySelector(".cmp-map").classList.toggle("is3d", v === "3d");
      el.querySelectorAll("#mapView button").forEach((x) => x.classList.toggle("on", x.dataset.v === v));
      try { localStorage.setItem("lmu-map-view", v); } catch (e) { /* niente memoria: si riparte dal 2D */ }
      if (v === "3d") { loadMap3d(); renderMap3d(); }
      mapNote();
    }

    function fitRange(a, b) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let i = a; i <= b; i++) { x0 = Math.min(x0, midX(i)); x1 = Math.max(x1, midX(i)); y0 = Math.min(y0, midY(i)); y1 = Math.max(y1, midY(i)); }
      // centrata sul pallino: larga abbastanza da contenere tutto il tratto anche da lì
      const cx = midX(cur), cy = midY(cur);
      const w = Math.max(50, Math.max(2 * Math.max(x1 - cx, cx - x0), (2 * Math.max(y1 - cy, cy - y0) * TW) / TH) * 1.1 + TRACK_W);
      setView(cx, cy, w);
    }

    // punto della pista più vicino al dito; a parità preferisce i punti vicini al pallino (tornanti, incroci)
    function nearest(fx, fy, px, py, penalty) {
      let best = cur, bc = Infinity;
      for (let i = 0; i < n; i++) {
        const dx = fx(i) - px, dy = fy(i) - py, p = circ(i, cur) * penalty;
        const c = dx * dx + dy * dy + p * p;
        if (c < bc) { bc = c; best = i; }
      }
      return best;
    }

    // trascinamento su un svg: tocco breve senza movimento = onTap, altrimenti scorre lungo la pista.
    // pan: invece di inseguire il dito si trascina la pista stessa (la vista è sempre centrata sul pallino)
    // startOk(p, scala): se c'è, un tocco che non lo soddisfa viene ignorato (es. sfondo lontano dalla pista)
    function scrub(svg, toIndex, onTap, pan, startOk) {
      let down = null;
      const at = (e) => {
        const p = svg.createSVGPoint();
        p.x = e.clientX; p.y = e.clientY;
        return p.matrixTransform(svg.getScreenCTM().inverse());
      };
      svg.addEventListener("pointerdown", (e) => {
        if (startOk && !startOk(at(e), svg.getScreenCTM().a || 1)) { down = null; return; }
        e.preventDefault(); // niente selezione del testo né scorrimento della pagina durante il trascinamento
        down = { x: e.clientX, y: e.clientY, moved: false, target: e.target, cx: midX(cur), cy: midY(cur), s: svg.getScreenCTM().a || 1 };
        svg.setPointerCapture(e.pointerId);
      });
      svg.addEventListener("pointermove", (e) => {
        if (!down) return;
        if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) return;
        down.moved = true;
        if (pan) { hover(toIndex(down.cx - (e.clientX - down.x) / down.s, down.cy - (e.clientY - down.y) / down.s), "drag"); return; }
        const p = at(e);
        hover(toIndex(p.x, p.y), "drag");
      });
      const up = (e) => {
        if (down && !down.moved && !(onTap && onTap(down.target))) { const p = at(e); hover(toIndex(p.x, p.y), "drag"); }
        down = null;
      };
      svg.addEventListener("pointerup", up);
      svg.addEventListener("pointercancel", () => (down = null));
    }

    // distanza tra le due linee nel punto: più interna / più esterna in curva
    function lateral(i) {
      const L = lateralInfo(i);
      if (L.kind === "same") return "stessa linea";
      if (L.kind === "side") return `${L.d.toFixed(1)} m di lato`;
      return `${L.d.toFixed(1)} m più ${L.kind === "inside" ? "interna" : "esterna"}`;
    }
    // la tua linea rispetto al riferimento: d metri, kind = same | side | inside | outside
    function lateralInfo(i) {
      let bd = Infinity, side = 0, bj = i;
      for (let j = Math.max(0, i - 15); j < Math.min(n - 1, i + 15); j++) {
        const dx = B.x[j + 1] - B.x[j], dz = B.z[j + 1] - B.z[j], L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((A.x[i] - B.x[j]) * dx + (A.z[i] - B.z[j]) * dz) / L2));
        const vx = A.x[i] - (B.x[j] + t * dx), vz = A.z[i] - (B.z[j] + t * dz), d = Math.hypot(vx, vz);
        if (d < bd) { bd = d; side = Math.sign(dx * vz - dz * vx); bj = j; }
      }
      if (bd < 0.3) return { d: bd, kind: "same" };
      const j0 = Math.max(0, bj - 4), j1 = Math.min(n - 1, bj + 4);
      const h1x = B.x[bj] - B.x[j0], h1z = B.z[bj] - B.z[j0], h2x = B.x[j1] - B.x[bj], h2z = B.z[j1] - B.z[bj];
      const turn = Math.asin(Math.max(-1, Math.min(1, (h1x * h2z - h1z * h2x) / ((Math.hypot(h1x, h1z) * Math.hypot(h2x, h2z)) || 1))));
      const curv = turn / Math.max(1, (j1 - j0) * step * 0.5);
      if (Math.abs(curv) < 1 / 400) return { d: bd, kind: "side" };
      return { d: bd, kind: side === Math.sign(curv) ? "inside" : "outside" };
    }

    function drawList() {
      const mxg = Math.max(0.001, ...MS.map((m) => Math.abs(gv(m))));
      const order = [...MS.keys()];
      document.getElementById("cmpList").innerHTML = order.map((i) => {
        const m = MS[i];
        const g = gv(m), w = (Math.abs(g) / mxg) * 50;
        const who = gm === "best" ? `<small class="ms-who">${m.gb < 0.0005 ? "★ sei tu il migliore" : "★ " + esc(m.who)}</small>` : "";
        return `<button class="ms ${sel === i ? "on" : ""}" data-i="${i}">
          <span class="ms-n" title="${esc(m.real || m.name)}"><span>${m.real ? `<i class="ms-k">${i + 1}</i>${esc(m.real)}` : esc(m.name)}</span>${who}</span>
          <span class="ms-bar"><i style="background:${col(g)};${g > 0 ? "left:50%" : "right:50%"};width:${w}%"></i></span>
          <span class="ms-v" style="color:${col(g)}">${sign(g)}${Math.abs(g).toFixed(3)}</span></button>`;
      }).join("");
      document.querySelectorAll("#cmpList .ms").forEach((b) => b.addEventListener("click", () => select(+b.dataset.i)));
    }

    // per ogni curva: dove si frena (metri prima dell'apice), velocità minima, velocità 100 m dopo l'apice
    const W2 = Math.max(1, Math.round(60 / step)), EXIT = Math.round(100 / step);
    function cornerStats(T, m) {
      let bp = null;
      for (let i = m.a; i <= m.apex; i++) if (T.brk[i] > 0.1) { bp = (m.apex - i) * step; break; }
      let vmin = Infinity;
      for (let i = Math.max(0, m.apex - W2); i <= Math.min(n - 1, m.apex + W2); i++) vmin = Math.min(vmin, T.speed[i]);
      return { bp, vmin, vout: T.speed[Math.min(m.b, m.apex + EXIT, n - 1)] };
    }
    function drawCorners() {
      const box = document.getElementById("cmpCorners");
      if (!box) return;
      const kmh = (a, b) => {
        if (solo) return `<b>${Math.round(a)}</b>`;
        const d = a - b, c = Math.abs(d) < 0.5 ? "var(--faint)" : d > 0 ? "var(--green)" : "var(--red)";
        return `<b>${Math.round(a)}</b> / ${Math.round(b)}<small style="color:${c}">${Math.abs(d) < 0.5 ? "=" : (d > 0 ? "+" : "−") + Math.round(Math.abs(d))}</small>`;
      };
      const brake = (a, b) => {
        if (solo) return a == null ? `<span class="cc-none">senza freno</span>` : `<b>${Math.round(a)} m</b>`;
        if (a == null && b == null) return `<span class="cc-none">senza freno</span>`;
        const t = (v) => (v == null ? "—" : Math.round(v) + " m");
        let d = "";
        if (a != null && b != null && Math.abs(a - b) >= 3) d = `<small>${Math.round(Math.abs(a - b))} m ${a < b ? "dopo" : "prima"}</small>`;
        return `<b>${t(a)}</b> / ${t(b)}${d}`;
      };
      const rows = MS.map((m, i) => {
        if (m.apex == null) return "";
        const a = cornerStats(A, m), b = cornerStats(B, m);
        return `<tr class="${sel === i ? "on" : ""}" data-i="${i}">
          <td class="cc-n"><i class="ms-k">${i + 1}</i>${esc(m.real || m.name)}</td>
          <td>${brake(a.bp, b.bp)}</td><td>${kmh(a.vmin, b.vmin)}</td><td>${kmh(a.vout, b.vout)}</td>
          <td class="cc-t" style="color:${col(solo ? m.gb : m.g)}">${sign(solo ? m.gb : m.g)}${Math.abs(solo ? m.gb : m.g).toFixed(3)}</td></tr>`;
      }).join("");
      box.innerHTML = `<table class="cc"><thead><tr><th>Curva</th><th title="Dove inizia la frenata, in metri prima dell'apice">Frenata</th><th>Minima km/h</th><th title="Velocità 100 m dopo l'apice">Uscita km/h</th><th class="cc-t"${solo ? ` title="Distacco dal più veloce del gruppo in quella curva"` : ""}>${solo ? "Dal migliore" : "Tempo"}</th></tr></thead><tbody>${rows}</tbody></table>`;
      box.querySelectorAll("tr[data-i]").forEach((tr) => tr.addEventListener("click", () => {
        select(+tr.dataset.i);
        el.querySelector(".cmp-top").scrollIntoView({ behavior: "smooth", block: "start" });
      }));
    }

    // ---- ingegnere: per ogni curva chi è più lento, perché e cosa fare.
    // I dati sono un punto ogni 5 m: differenze sotto ~8 m di posizione o 3 km/h non si considerano.
    function cornerInfo(T, m) {
      const ap = m.apex, lo = Math.max(0, ap - W2), hi = Math.min(n - 1, ap + W2);
      let bs = null;
      for (let i = m.a; i <= ap; i++) if (T.brk[i] > 0.1) { bs = i; break; }
      let peak = 0, br = null, ip = bs;
      if (bs != null) for (let i = bs; i <= hi; i++) { if (T.brk[i] > peak) { peak = T.brk[i]; ip = i; } if (T.brk[i] > 0.05) br = i; }
      let vmin = Infinity, iv = ap, gear = 99;
      for (let i = lo; i <= hi; i++) { if (T.speed[i] < vmin) { vmin = T.speed[i]; iv = i; } if (T.gear[i] > 0) gear = Math.min(gear, T.gear[i]); }
      let full = null;
      for (let i = iv; i <= m.b; i++) if (T.thr[i] >= 0.95) { full = i; break; }
      let coast = 0, ic = null; // metri senza gas né freno (sopra 60 km/h) fino al gas pieno
      for (let i = m.a; i <= (full ?? m.b); i++) if (T.thr[i] < 0.05 && T.brk[i] < 0.05 && T.speed[i] > 60) { coast += step; if (ic == null) ic = i; }
      return {
        bp: bs == null ? null : (ap - bs) * step, peak, rel: br == null ? null : (ap - br) * step,
        vmin, gear: gear === 99 ? null : gear, full: full == null ? null : (full - ap) * step, coast,
        vout: T.speed[Math.min(m.b, ap + EXIT, n - 1)],
        tIn: T.t[ap] - T.t[m.a], tOut: T.t[m.b] - T.t[ap],
        ib: bs, ip, ir: br, iv, ig: full, ic, // punti della pista, per farli vedere
      };
    }
    // gomme in una curva: metri al limite e oltre, il punto peggiore e in che fase
    function cornerTyre(d, m) {
      const { us, lvl, kind } = d.S, T = d.T, o = { m1: 0, m2: 0, mo: 0, ml: 0, mp: 0, max: 0, i: null };
      for (let i = m.a; i <= m.b; i++) {
        const k = kind[i];
        if (k === "u") { if (lvl[i] === 2) o.m2 += step; else o.m1 += step; }
        if (k === "o") o.mo += step;
        if (k === "b" && lvl[i] === 2) o.ml += step;
        if (k === "p" && lvl[i] === 2) o.mp += step;
        if (us[i] > o.max) { o.max = us[i]; o.i = i; }
      }
      o.v = o.m2 >= 20 ? 2 : o.m2 >= 10 || o.m1 + o.m2 >= 40 ? 1 : 0;
      o.ph = o.i == null ? "mid" : T.brk[o.i] > 0.05 ? "in" : T.thr[o.i] > 0.4 ? "out" : "mid";
      o.first = (k, l = 2) => { for (let i = m.a; i <= m.b; i++) if (kind[i] === k && lvl[i] >= l) return i; return m.apex; };
      return o;
    }
    const TYRE_V = ["corretto", "al limite", "troppo"], TYRE_C = ["var(--green)", "#facc15", "var(--red)"];
    const PHASE = { in: "in ingresso", mid: "a centro curva", out: "in uscita" };
    const US_ADV = {
      in: "Stai ancora frenando con molto volante: togli freno mano a mano che giri, oppure stacca un filo prima. Aggiungere volante non serve.",
      mid: "Porta un po' meno velocità all'inserimento e togli qualche grado di volante: la gomma riprende grip e l'auto gira di più.",
      out: "Apri il gas con il volante più dritto: adesso spingi mentre le anteriori stanno già strisciando.",
    };
    // frasi sulle gomme di S in una curva (tS, tF = cornerTyre): [argomento, cosa succede, consiglio, punto]
    function tyreFinds(tS, tF, sN, fN) {
      const out = [];
      if (tS.v === 2) out.push(["Gomme", `Sottosterzo ${PHASE[tS.ph]}: ${sN} fa strisciare le anteriori per ${Math.round(tS.m2)} m, fino a ${tS.max.toFixed(1)}° di troppo (${fN}: ${tF.m2 ? Math.round(tF.m2) + " m" : "niente"}). Scalda e consuma le anteriori senza girare di più.`, US_ADV[tS.ph], tS.i]);
      if (tS.mo >= 15) out.push(["Gomme", `Sovrasterzo: il posteriore di ${sN} scivola per ${Math.round(tS.mo)} m e va tenuto con il volante. Consuma le posteriori.`, `Sii più dolce con gas e rilascio del freno: il posteriore parte quando il peso si sposta di colpo.`, tS.first("o", 1), "Sovrasterzo"]);
      if (tS.ml >= 5) out.push(["Gomme", `${sN} blocca le ruote in frenata per ${Math.round(tS.ml)} m: si rischia di spiattellare la gomma.`, `Alleggerisci prima il pedale mentre la velocità scende.`, tS.first("b"), "Bloccaggio"]);
      if (tS.mp >= 10) out.push(["Gomme", `${sN} fa pattinare le posteriori in uscita per ${Math.round(tS.mp)} m.`, `Apri il gas più progressivo, o esci con una marcia più lunga.`, tS.first("p"), "Pattinamento"]);
      return out;
    }
    const r5 = (v) => Math.max(5, Math.round(v / 5) * 5);
    const kmhT = (v) => `${Math.round(v)} km/h`;
    // S = chi è più lento nella curva, F = chi è più veloce; sN/fN già pronti per l'HTML.
    // Ritorna [argomento, cosa succede, consiglio] e, se serve, punto della pista e spiegazione lunga (MORE di engineer.js)
    function diagnose(S, F, sN, fN, lat) {
      const out = [];
      const dIn = S.tIn - F.tIn, dOut = S.tOut - F.tOut;
      let overbrake = false;
      if (S.bp != null && F.bp != null) {
        const d = S.bp - F.bp;
        if (d >= 8 && dIn > 0.02) out.push(["Staccata", `${sN} frena ${Math.round(d)} m prima di ${fN} (a ${Math.round(S.bp)} m dall'apice contro ${Math.round(F.bp)} m).`, `Ritarda la staccata di circa ${r5(d / 2)} m, poi avvicinati al punto di ${fN}.`]);
        else if (d <= -8 && S.vmin < F.vmin - 3) {
          overbrake = true;
          out.push(["Staccata", `${sN} stacca ${Math.round(-d)} m più tardi ma all'apice è più lento (${kmhT(S.vmin)} contro ${kmhT(F.vmin)}): la frenata è troppo lunga o troppo forte nel finale.`, `Stacca un filo prima e rilascia il freno più dolcemente: conta la velocità a centro curva, non solo il punto di staccata.`, S.iv, "Staccata tardi"]);
        }
      } else if (S.bp != null && F.bp == null && dIn > 0.02) out.push(["Staccata", `${sN} tocca il freno, ${fN} la fa senza frenare.`, `Prova a farla solo alzando il piede, o con una frenata appena accennata.`]);
      if (S.bp != null && F.bp != null && F.peak - S.peak >= 0.15 && dIn > 0.02) out.push(["Freno", `${sN} preme il freno al massimo al ${Math.round(S.peak * 100)}% contro il ${Math.round(F.peak * 100)}% di ${fN}.`, `Frena più forte subito all'inizio della staccata: così puoi staccare più tardi.`]);
      if (S.rel != null && F.rel != null && S.rel - F.rel >= 10 && S.vmin < F.vmin - 2) out.push(["Rilascio freno", `${sN} lascia il freno ${Math.round(S.rel - F.rel)} m prima di ${fN} (${Math.round(S.rel)} m prima dell'apice).`, `Trascina un filo di freno fino all'inserimento (trail braking): l'auto gira meglio e porti più velocità in curva.`]);
      if (S.coast - F.coast >= 10 && (dIn > 0.02 || dOut > 0.02)) out.push(["Senza pedali", `${sN} fa ${Math.round(S.coast)} m senza gas né freno (${fN}: ${Math.round(F.coast)} m).`, `Passa dal freno al gas senza pause: il tratto "in folle" è tempo perso.`]);
      if (S.vmin < F.vmin - 3 && !overbrake) out.push(["Centro curva", `Velocità minima di ${sN} ${kmhT(S.vmin)} contro ${kmhT(F.vmin)} di ${fN}.`, `Porta più velocità in percorrenza: ${fN} dimostra che la curva tiene ${Math.round(F.vmin - S.vmin)} km/h in più.`]);
      else if (S.vmin > F.vmin + 3 && dOut > 0.03 && S.vout < F.vout - 2) out.push(["Centro curva", `${sN} entra più veloce (${kmhT(S.vmin)} contro ${kmhT(F.vmin)}) ma lo paga in uscita.`, `Sacrifica un po' l'ingresso: con una curva più "a V" riapri prima il gas.`, S.iv, "Troppo ingresso"]);
      if (S.full != null && F.full != null && S.full - F.full >= 10 && dOut > 0.02) out.push(["Gas", `${sN} dà gas pieno ${Math.round(S.full - F.full)} m più tardi di ${fN} (a ${Math.round(S.full)} m dall'apice contro ${Math.round(F.full)} m).`, `Anticipa l'apertura del gas: raddrizza prima il volante per poterlo fare.`]);
      else if (S.full == null && F.full != null && dOut > 0.02) out.push(["Gas", `${sN} non arriva mai a gas pieno nel tratto, ${fN} sì, a ${Math.round(F.full)} m dall'apice.`, `Cerca un'uscita più pulita per poter aprire tutto il gas.`]);
      if (S.vout < F.vout - 3 && dOut > 0.02) out.push(["Uscita", `${sN} esce a ${kmhT(S.vout)} contro ${kmhT(F.vout)} (100 m dopo l'apice): la differenza ce la si porta per tutto il rettilineo.`, `Pensa all'uscita prima che all'ingresso: apice un po' più tardi e gas prima, anche se progressivo.`]);
      if (S.gear != null && F.gear != null && S.gear !== F.gear && (dIn > 0.02 || dOut > 0.02)) out.push(["Marcia", `In curva ${sN} usa la ${S.gear}ª, ${fN} la ${F.gear}ª.`, S.gear < F.gear ? `Prova la ${F.gear}ª: meno pattinamento in uscita.` : `Prova a scalare fino alla ${F.gear}ª: più spinta in uscita.`]);
      if (lat) out.push(lat);
      if (!out.length) out.push(["In generale", `Il tempo si perde un po' ovunque (ingresso ${sign(dIn)}${Math.abs(dIn).toFixed(2)} s, uscita ${sign(dOut)}${Math.abs(dOut).toFixed(2)} s).`, `Guarda le due linee nella Traiettoria: la differenza è nei dettagli.`]);
      return out;
    }
    // tutto su una curva: chi è più lento (slowA = tu), numeri dei due, gomme dei due, cosa dire
    function cornerReport(m) {
      const a = cornerInfo(A, m), b = cornerInfo(B, m), ta = cornerTyre(DR[0], m), tb = cornerTyre(DR[1], m), slowA = m.g > 0;
      const [S, F, sN, fN, tS, tF] = slowA ? [a, b, esc(me.nick), esc(ref.nick), ta, tb] : [b, a, esc(ref.nick), esc(me.nick), tb, ta];
      // linea all'apice (la misura è sempre la tua rispetto al riferimento)
      const L = lateralInfo(m.apex);
      let lat = null;
      if ((L.kind === "inside" || L.kind === "outside") && L.d >= 1.5) {
        const ins = (L.kind === "inside") === slowA;
        lat = ["Linea", `All'apice ${sN} è ${L.d.toFixed(1)} m più ${ins ? "interno" : "esterno"} di ${fN}.`,
          ins ? `Forse chiudi troppo presto: allarga un filo l'ingresso per fare la curva più rotonda.` : `Stringi di più verso l'interno: strada più corta e uscita più dritta.`];
      }
      const tyre = tyreFinds(tS, tF, sN, fN);
      let D2 = diagnose(S, F, sN, fN, lat);
      if (tyre.length && D2[0][0] === "In generale") D2 = [];
      return { a, b, ta, tb, slowA, S, F, sN, fN, D2: [...D2, ...tyre] };
    }
    // usura vera del giro (dal gioco), media ant. e post.
    const wearTxt = (w) => `usura vera del giro: ant. ${((w[0] + w[1]) / 2).toFixed(2)}%, post. ${((w[2] + w[3]) / 2).toFixed(2)}%`;
    function tyreSummary() {
      const rows = DR.slice(0, 2).map((d) => {
        let turn = 0, m2 = 0, m1 = 0, mo = 0;
        for (let i = 0; i < n; i++) {
          if (Math.abs(d.I.la[i]) > 0.45 * d.I.top) turn += step;
          if (d.S.kind[i] === "u") { if (d.S.lvl[i] === 2) m2 += step; else m1 += step; }
          if (d.S.kind[i] === "o") mo += step;
        }
        const pc = (100 * m2) / Math.max(1, turn), v = pc > 8 ? 2 : pc > 3 || (100 * (m1 + m2)) / Math.max(1, turn) > 25 ? 1 : 0;
        const where = MS.filter((m) => m.apex != null).map((m) => ({ m, t: cornerTyre(d, m) })).filter((q) => q.t.v === 2).sort((p, q) => q.t.m2 - p.t.m2).slice(0, 3).map((q) => esc(q.m.real || q.m.name));
        return `<p><b style="color:${d.c}">${esc(d.nick)}</b> sottosterzo <b style="color:${TYRE_C[v]}">${TYRE_V[v]}</b>: anteriori oltre il limite per ${Math.round(m2)} m (${pc.toFixed(0)}% della strada in curva)${mo >= 15 ? `, posteriore che scivola per ${Math.round(mo)} m` : ""}.${where.length ? ` Dove: ${where.join(", ")}.` : ""}${v === 2 ? " Così le anteriori si consumano più del necessario." : ""}${d.wear ? ` <span class="eng-note">(${wearTxt(d.wear)})</span>` : ""}</p>`;
      });
      return `<div class="eng-tyre"><span class="eng-t">Gomme</span>${rows.join("")}<p class="eng-note">${DR.slice(0, 2).every((d) => d.S.real) ? "Slittamento misurato dal gioco." : "Slittamento stimato da volante, velocità e traiettoria: i giri fatti con il tracker nuovo avranno quello vero del gioco."}</p></div>`;
    }
    function engSummary() {
      const tags = {};
      MS.forEach((m) => { if (m.apex != null && m.g > 0.02) new Set(cornerReport(m).D2.map((x) => x[0])).forEach((t) => { if (t !== "In generale") tags[t] = (tags[t] || 0) + 1; }); });
      const top = Object.entries(tags).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([t, q]) => `${t.toLowerCase()} (${q} ${q === 1 ? "curva" : "curve"})`);
      return top.length ? `<p>L'errore che torna più spesso: <b>${top.join(" e ")}</b>.</p>` : "";
    }
    // le curve pronte per l'ingegnere: ogni spiegazione ha il punto della pista dove si vede
    const ENTRY = ["Staccata", "Freno", "Rilascio freno", "Senza pedali"];
    function engCorners() {
      return MS.map((m, i) => ({ m, i })).filter((q) => q.m.apex != null).map(({ m, i }) => {
        const R = cornerReport(m), { a, b, ta, tb, slowA, S, F } = R, ap = m.apex;
        const at = { "Staccata": S.ib, "Freno": S.ip, "Rilascio freno": S.ir, "Senza pedali": S.ic, "Centro curva": S.iv, "Gas": F.ig, "Uscita": Math.min(m.b, ap + EXIT, n - 1) };
        const dIn = a.tIn - b.tIn, dOut = a.tOut - b.tOut;
        const F0 = ([tag, txt, adv, p, key]) => ({ tag, txt, adv, key: key || tag, i: p ?? at[tag] ?? ap });
        let finds = [];
        if (slowA && m.g >= 0.02) finds = R.D2.map(F0);
        else {
          if (m.g <= -0.02) finds = R.D2.filter(([t]) => !["Gomme", "In generale", "Linea", "Marcia"].includes(t)).slice(0, 2).map((x) => ({ ...F0(x), adv: "Qui il vantaggio è tuo: continua così.", good: true }));
          finds.push(...tyreFinds(ta, tb, esc(me.nick), esc(ref.nick)).map(F0));
        }
        // prima l'errore nella fase dove si perde di più, poi gli altri nell'ordine in cui si incontrano
        finds.forEach((f) => (f.i = Math.max(m.a, Math.min(n - 1, f.i))));
        finds.sort((p, q) => p.i - q.i);
        if (slowA && finds.length > 1) {
          const k = finds.findIndex((f) => (dIn >= dOut ? ENTRY : ["Gas", "Uscita", "Centro curva"]).includes(f.tag));
          if (k > 0) finds.unshift(...finds.splice(k, 1));
        }
        const brk = Math.min(...[a.ib, b.ib].filter((v) => v != null), ap);
        const mt = (v) => (v == null ? "—" : Math.round(v) + " m"), dg = (t) => `<span style="color:${TYRE_C[t.v]}">${TYRE_V[t.v]}</span>${t.m1 + t.m2 ? ` · ${Math.round(t.m1 + t.m2)} m` : ""}`;
        const ok = (t) => `<b style="color:${TYRE_C[t.v]}">${TYRE_V[t.v]}</b>`;
        return {
          i, name: esc(m.real || m.name), a: m.a, b: m.b, apex: ap, g: m.g, dIn, dOut, finds,
          start: Math.max(m.a, brk - Math.round(150 / step)),
          rows: [
            ["Frena a (prima dell'apice)", mt(a.bp), mt(b.bp)], ["Freno massimo", Math.round(a.peak * 100) + "%", Math.round(b.peak * 100) + "%"],
            ["Velocità minima", kmhT(a.vmin), kmhT(b.vmin)], ["Marcia", a.gear ?? "—", b.gear ?? "—"],
            ["Gas pieno (dopo l'apice)", mt(a.full), mt(b.full)], ["Uscita", kmhT(a.vout), kmhT(b.vout)], ["Sottosterzo", dg(ta), dg(tb)],
          ],
          tyre: `Gomme: sottosterzo ${ok(ta)} per te, ${ok(tb)} per ${esc(ref.nick)}.${ta.v === 0 && tb.v === 2 ? " Qui le tratti meglio tu." : ""}`,
        };
      });
    }
    function drawEng() {
      const box = document.getElementById("cmpEng");
      if (!box) return;
      const mk = () => ({ loss: 0, inn: 0, out: 0, n: 0, tags: {} });
      const stA = mk(), stB = mk(), items = [];
      MS.forEach((m, i) => {
        if (m.apex == null || Math.abs(m.g) < 0.02) return;
        const { slowA, S, F, sN, D2 } = cornerReport(m), st = slowA ? stA : stB;
        st.loss += Math.abs(m.g); st.n++;
        st.inn += Math.max(0, S.tIn - F.tIn); st.out += Math.max(0, S.tOut - F.tOut);
        new Set(D2.map((x) => x[0])).forEach((t) => { if (t !== "In generale") st.tags[t] = (st.tags[t] || 0) + 1; });
        items.push({ i, m, g: Math.abs(m.g), sN, slowA, D2 });
      });
      items.sort((x, y) => y.g - x.g);
      const who = (st, name, c) => {
        if (!st.n) return `<p><b style="color:${c}">${esc(name)}</b> non perde tempo in nessuna curva.</p>`;
        const top = Object.entries(st.tags).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([t, k]) => `${t.toLowerCase()} (${k} ${k === 1 ? "curva" : "curve"})`);
        return `<p><b style="color:${c}">${esc(name)}</b> perde ${st.loss.toFixed(2)} s in ${st.n} ${st.n === 1 ? "curva" : "curve"}: ${st.inn.toFixed(2)} s in ingresso, ${st.out.toFixed(2)} s in uscita.${top.length ? ` Da lavorare: <b>${top.join(" e ")}</b>.` : ""}</p>`;
      };
      const sum = `<div class="eng-sum">${who(stA, me.nick, "var(--accent)")}${who(stB, ref.nick, "var(--purple)")}${XD.length ? `<p class="eng-note">L'ingegnere confronta solo ${esc(me.nick)} e ${esc(ref.nick)}.</p>` : ""}</div>${tyreSummary()}`;
      box.innerHTML = sum + (items.length ? items.map((it) => `<div class="eng-c${sel === it.i ? " on" : ""}" data-i="${it.i}" role="button" tabindex="0">
          <div class="eng-h"><i class="ms-k">${it.i + 1}</i><span>${esc(it.m.real || it.m.name)}</span><span class="eng-w"><span style="color:${it.slowA ? "var(--accent)" : "var(--purple)"}">${it.sN}</span> perde <b>${it.g.toFixed(3)} s</b></span></div>
          <ul>${it.D2.map(([t, txt, adv]) => `<li><span class="eng-t">${t}</span><span>${txt}<em>→ ${adv}</em></span></li>`).join("")}</ul></div>`).join("")
        : `<p class="eng-note">Nessuna curva con più di 2 centesimi di differenza.</p>`);
      box.querySelectorAll(".eng-c").forEach((c) => {
        const go = () => { if (sel !== +c.dataset.i) select(+c.dataset.i); el.querySelector(".cmp-top").scrollIntoView({ behavior: "smooth", block: "start" }); };
        c.addEventListener("click", go);
        c.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
      });
    }

    let W = 1000;
    const L = 46, R = 8;
    const CH = [
      ...(solo ? [] : [{ id: "d", t: "Distacco (s) · sopra lo zero perdi", h: 120 }]),
      { id: "v", t: "Velocità (km/h)", h: 170 },
      { id: "th", t: "Gas", h: 80 },
      { id: "b", t: "Freno", h: 80 },
      { id: "s", t: "Sterzo · sopra destra, sotto sinistra", h: 100 },
      ...(hasRide ? [
        { id: "rh", t: `Altezza da terra (mm, ruota più bassa) · sotto la linea rossa (${BOTTOM_MM} mm) il fondo tocca`, h: 110 },
        { id: "bp", t: `Sconnessioni (mm, colpo più forte sulle sospensioni) · sopra la linea gialla (${BUMP_MM} mm) si sente`, h: 90 },
      ] : []),
    ];
    const X = (i) => L + ((i - r0) / Math.max(1, r1 - r0)) * (W - L - R);
    const line = (arr, lo, hi, h) => {
      let s = "";
      const every = Math.max(1, Math.floor((r1 - r0) / 700));
      for (let i = r0; i <= r1; i += every) s += (i === r0 ? "M" : "L") + X(i).toFixed(1) + "," + (5 + (1 - (arr[i] - lo) / (hi - lo)) * (h - 10)).toFixed(1);
      return s;
    };

    function drawCharts() {
      const box = document.getElementById("cmpCharts");
      if (!box) return;
      W = Math.max(300, Math.round(box.clientWidth - 24)); // disegno alla larghezza vera: scritte non deformate
      let out = "";
      for (const c of CH) {
        let body = "";
        if (c.id === "d") {
          let lo = -0.02, hi = 0.02;
          const XDl = XD.map((d) => { const a = new Float64Array(n); for (let i = 0; i < n; i++) a[i] = d.T.t[i] - B.t[i]; return a; });
          for (let i = r0; i <= r1; i++) { lo = Math.min(lo, D[i]); hi = Math.max(hi, D[i]); for (const a of XDl) { lo = Math.min(lo, a[i]); hi = Math.max(hi, a[i]); } }
          const padv = (hi - lo) * 0.08; lo -= padv; hi += padv;
          const Y = (v) => 5 + (1 - (v - lo) / (hi - lo)) * (c.h - 10);
          const z = Y(0);
          let pos = `M${X(r0)},${z}`, neg = pos;
          const every = Math.max(1, Math.floor((r1 - r0) / 700));
          for (let i = r0; i <= r1; i += every) {
            pos += `L${X(i).toFixed(1)},${Y(Math.max(0, D[i])).toFixed(1)}`;
            neg += `L${X(i).toFixed(1)},${Y(Math.min(0, D[i])).toFixed(1)}`;
          }
          pos += `L${X(r1)},${z}Z`; neg += `L${X(r1)},${z}Z`;
          body = `<path d="${pos}" fill="var(--red)" opacity="0.28"/><path d="${neg}" fill="var(--green)" opacity="0.28"/>
            <line x1="${L}" x2="${W - R}" y1="${z}" y2="${z}" stroke="var(--line-2)"/>
            ${XDl.map((a, j) => `<path d="${line(a, lo, hi, c.h)}" fill="none" stroke="${XD[j].c}" stroke-width="1.3" opacity="0.9"/>`).join("")}
            <path d="${line(D, lo, hi, c.h)}" fill="none" stroke="var(--text)" stroke-width="1.6"/>
            <text x="${L - 6}" y="${Y(hi) + 12}" text-anchor="end" class="lbl">+${hi.toFixed(2)}</text>
            <text x="${L - 6}" y="${z + 4}" text-anchor="end" class="lbl">0</text>
            <text x="${L - 6}" y="${Y(lo) - 2}" text-anchor="end" class="lbl">${lo.toFixed(2)}</text>`;
        } else if (c.id === "rh" || c.id === "bp") {
          const get = (T) => (!T.ride ? null : c.id === "rh" ? Float32Array.from({ length: T.n }, (_, i) => Math.min(T.ride.f[i], T.ride.r[i])) : T.ride.b);
          const ser = DR.map((d) => ({ a: get(d.T), d })).filter((o) => o.a);
          let hi = c.id === "rh" ? 20 : 8;
          for (const o of ser) for (let i = r0; i <= r1; i++) if (o.a[i] > hi) hi = o.a[i];
          hi = Math.ceil(hi * 1.08);
          const Y = (v) => 5 + (1 - v / hi) * (c.h - 10);
          // i buchi nei dati (NaN) interrompono la linea
          const path = (a) => {
            let p = "", pen = false;
            const every = Math.max(1, Math.floor((r1 - r0) / 700));
            for (let i = r0; i <= r1; i += every) {
              if (!Number.isFinite(a[i])) { pen = false; continue; }
              p += (pen ? "L" : "M") + X(i).toFixed(1) + "," + Y(Math.min(hi, a[i])).toFixed(1);
              pen = true;
            }
            return p;
          };
          const lim = c.id === "rh" ? BOTTOM_MM : BUMP_MM;
          body = (c.id === "rh" ? `<rect x="${L}" y="${Y(BOTTOM_MM).toFixed(1)}" width="${W - L - R}" height="${(c.h - 5 - Y(BOTTOM_MM)).toFixed(1)}" fill="var(--red)" opacity="0.15"/>` : "") +
            `<line x1="${L}" x2="${W - R}" y1="${Y(lim).toFixed(1)}" y2="${Y(lim).toFixed(1)}" stroke="${c.id === "rh" ? "var(--red)" : "#facc15"}" stroke-dasharray="4 3"/>` +
            [...ser].reverse().map((o) => `<path d="${path(o.a)}" fill="none" stroke="${o.d.c}" stroke-width="${o.d === DR[0] || o.d === DR[1] ? 1.6 : 1.3}"${o.d === DR[0] || o.d === DR[1] ? "" : ` opacity="0.9"`}/>`).join("") +
            `<text x="${L - 6}" y="16" text-anchor="end" class="lbl">${hi}</text><text x="${L - 6}" y="${c.h - 4}" text-anchor="end" class="lbl">0</text>` +
            (ser.length < DR.length ? `<text x="${W - R - 6}" y="16" text-anchor="end" class="lbl">senza dati: ${DR.filter((d) => !d.T.ride).map((d) => esc(d.nick)).join(", ")}</text>` : "");
        } else {
          const f = c.id === "v" ? "speed" : c.id === "th" ? "thr" : c.id === "s" ? "steer" : "brk";
          const pair = [B[f], A[f]], xs = XD.map((d) => d.T[f]);
          let lo = c.id === "s" ? -1.05 : 0, hi = 1.05;
          if (c.id === "v") {
            lo = Infinity; hi = -Infinity;
            for (let i = r0; i <= r1; i++) for (const a of [...pair, ...xs]) { lo = Math.min(lo, a[i]); hi = Math.max(hi, a[i]); }
            lo = Math.max(0, lo - 10); hi += 10;
          }
          const mid = 5 + (1 - (0 - lo) / (hi - lo)) * (c.h - 10);
          body = (c.id === "s" ? `<line x1="${L}" x2="${W - R}" y1="${mid}" y2="${mid}" stroke="var(--line-2)"/>` : "") +
            xs.map((a, j) => `<path d="${line(a, lo, hi, c.h)}" fill="none" stroke="${XD[j].c}" stroke-width="1.3" opacity="0.9"/>`).join("") +
            `${solo ? "" : `<path d="${line(pair[0], lo, hi, c.h)}" fill="none" stroke="var(--purple)" stroke-width="1.6"/>`}
            <path d="${line(pair[1], lo, hi, c.h)}" fill="none" stroke="var(--accent)" stroke-width="1.6"/>` +
            (c.id === "s"
              ? `<text x="${L - 6}" y="16" text-anchor="end" class="lbl">Dx</text><text x="${L - 6}" y="${mid + 4}" text-anchor="end" class="lbl">0</text><text x="${L - 6}" y="${c.h - 4}" text-anchor="end" class="lbl">Sx</text>`
              : c.id === "v"
              ? `<text x="${L - 6}" y="16" text-anchor="end" class="lbl">${Math.round(hi)}</text><text x="${L - 6}" y="${c.h - 4}" text-anchor="end" class="lbl">${Math.round(lo)}</text>`
              : `<text x="${L - 6}" y="16" text-anchor="end" class="lbl">100%</text>`);
        }
        out += `<div class="sub-label"><span>${c.t}</span>${c === CH[0] ? `<span>${Math.round(r0 * step)}–${Math.round(r1 * step)} m${sel !== null ? ` · <a href="#" id="cmpAll">giro intero</a>` : ""}</span>` : ""}</div>
          <svg class="cmp-chart" viewBox="0 0 ${W} ${c.h}" width="${W}" height="${c.h}">
            <rect x="${L}" y="0" width="${W - L - R}" height="${c.h}" rx="6" fill="var(--bg-2)"/>${body}
            <line class="cur" x1="-5" x2="-5" y1="0" y2="${c.h}" stroke="var(--text)" stroke-width="1" vector-effect="non-scaling-stroke"/></svg>`;
      }
      box.innerHTML = out;
      const all = document.getElementById("cmpAll");
      if (all) all.addEventListener("click", (e) => { e.preventDefault(); select(sel); });
      box.querySelectorAll("svg.cmp-chart").forEach((s) => {
        const move = (e) => {
          const r = s.getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          const i = Math.max(r0, Math.min(r1, Math.round(r0 + ((px - L) / (W - L - R)) * (r1 - r0))));
          hover(i);
        };
        s.addEventListener("pointermove", move);
        s.addEventListener("pointerdown", move);
      });
      hover(cur, "init");
    }

    // src: "chart" (cursore sui grafici), "drag" (pallino sulla pista), "init"
    function hover(i, src = "chart") {
      if (i == null) return;
      if (src !== "play" && src !== "init" && rt != null) exitReplay(); // toccare grafici o pista ferma la riproduzione
      cur = i;
      if (sel !== null && (i < r0 || i > r1)) { sel = null; r0 = 0; r1 = n - 1; drawMap(); drawList(); drawCorners(); drawEng(); drawCharts(); }
      cursorUi(i);
      if (src !== "init") center(); // sposta la vista e i pallini
      else placeDots();
    }

    // cursore sui grafici e riga di testo sotto la mappa
    function cursorUi(i) {
      document.querySelectorAll("#cmpCharts .cur").forEach((l) => {
        const xx = X(i);
        l.setAttribute("x1", xx); l.setAttribute("x2", xx);
      });
      const st = (v) => (Math.abs(v) < 0.02 ? "0" : `${Math.round(Math.abs(v) * 100)}% ${v > 0 ? "dx" : "sx"}`);
      const br = A.brk[i] > 0.03 || B.brk[i] > 0.03 ? ` · freno ${Math.round(A.brk[i] * 100)}% / ${Math.round(B.brk[i] * 100)}%` : "";
      document.getElementById("cmpRead").textContent = solo
        ? `${Math.round(i * step)} m · ${me.nick} ${Math.round(A.speed[i])} km/h ${gearTxt(A.gear[i])} · gas ${Math.round(A.thr[i] * 100)}% · freno ${Math.round(A.brk[i] * 100)}% · sterzo ${st(A.steer[i])}${hasRide ? ` · fondo ${rideTxt(A)}` : ""}` :
        `${Math.round(i * step)} m · ${me.nick} ${Math.round(A.speed[i])} km/h ${A.gear[i]}ª · ${ref.nick} ${Math.round(B.speed[i])} km/h ${B.gear[i]}ª · Δ ${D[i] >= 0 ? "+" : ""}${D[i].toFixed(3)} s${XD.map((d) => { const x = d.T.t[i] - B.t[i]; return ` · ${d.nick} ${Math.round(d.T.speed[i])} km/h ${gearTxt(d.T.gear[i])} Δ ${x >= 0 ? "+" : ""}${x.toFixed(3)} s`; }).join("")}${br} · sterzo ${st(A.steer[i])} / ${st(B.steer[i])} · linea ${me.nick}: ${lateral(i)}${hasRide ? ` · fondo ${[A, B].map(rideTxt).join(" / ")}` : ""}`;
      function rideTxt(T) {
        const R = T.ride;
        if (!R || !Number.isFinite(R.f[i])) return "—";
        const kerb = T.surf && T.surf[i] & 15 ? " (cordolo)" : "";
        return `ant. ${R.f[i]} post. ${R.r[i]} mm${R.b[i] >= 0.5 ? `, colpo ${R.b[i].toFixed(1)} mm${kerb}` : ""}`;
      }
    }

    function select(i) {
      if (eng) return eng.corner(i); // con l'ingegnere aperto scegliere una curva vuol dire farsela spiegare
      if (rt != null) exitReplay();
      sel = sel === i ? null : i;
      if (sel === null) { r0 = 0; r1 = n - 1; }
      else {
        const m = MS[sel];
        r0 = Math.max(0, m.a - Math.round(60 / step));
        r1 = Math.min(n - 1, m.b + Math.round(20 / step));
        cur = m.apex ?? Math.round((m.a + m.b) / 2);
        fitRange(m.a, m.b);
      }
      drawMap(); drawList(); drawCorners(); drawEng(); drawCharts();
    }

    // partenza: la curva dove si perde di più, già ingrandita
    const worst = MS.reduce((w, m) => (gv(m) > gv(w) ? m : w), MS[0]);
    cur = worst.apex ?? Math.round((worst.a + worst.b) / 2);
    fitRange(Math.max(0, cur - Math.round(120 / step)), Math.min(n - 1, cur + Math.round(120 / step)));
    drawMap(); drawTraj(); drawList(); drawCorners(); drawEng(); drawCharts();
    el.querySelectorAll("#msMode button").forEach((b) => b.addEventListener("click", () => {
      gm = b.dataset.m;
      el.querySelectorAll("#msMode button").forEach((x) => x.classList.toggle("on", x === b));
      drawMap(); drawList();
    }));

    scrub(document.getElementById("cmpMap"), (px, py) => nearest(mx, my, px, py, step * k * 0.05),
      (t) => { if (t.dataset && t.dataset.i != null) { select(+t.dataset.i); return true; } return false; },
      false,
      // sulla mappa conta solo chi tocca vicino alla pista (entro ~28 px): lo sfondo, anche accanto alle frecce, non sposta il pallino
      (p, s) => {
        let b = Infinity;
        for (let i = 0; i < n; i++) b = Math.min(b, (mx(i) - p.x) ** 2 + (my(i) - p.y) ** 2);
        return Math.sqrt(b) * s <= 28;
      });
    scrub(document.getElementById("cmpTraj"), (px, py) => nearest(midX, midY, px, py, step * 0.1), null, true);
    el.querySelectorAll("#trajMode button").forEach((b) => b.addEventListener("click", () => {
      const was = tmode;
      tmode = b.dataset.c;
      el.querySelectorAll("#trajMode button").forEach((x) => x.classList.toggle("on", x === b));
      drawTraj();
      if (was === "bot" || tmode === "bot") drawMap();
    }));
    el.querySelectorAll("#trajView button").forEach((b) => b.addEventListener("click", () => setView3(b.dataset.v)));
    el.querySelectorAll("#mapView button").forEach((b) => b.addEventListener("click", () => setMapView(b.dataset.v)));
    document.getElementById("mapEx").addEventListener("click", () => {
      if (!m3) return;
      m3.setExag(m3.EXS[(m3.EXS.indexOf(m3.ex) + 1) % m3.EXS.length]);
      mapNote();
      renderMap3d();
    });
    // mappa 3D: trascinando si gira, la rotellina avvicina, un tocco sulla pista sposta il pallino
    const cm3 = document.getElementById("cmpMap3d");
    let md = null;
    const touch = new Map(); // dita sulla mappa: con due si avvicina/allontana
    const span = () => { const [p, q] = [...touch.values()]; return Math.hypot(p.x - q.x, p.y - q.y) || 1; };
    cm3.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      cm3.setPointerCapture(e.pointerId);
      touch.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touch.size === 2) { md = { pinch: span(), moved: true }; return; }
      md = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, moved: false };
    });
    cm3.addEventListener("pointermove", (e) => {
      if (touch.has(e.pointerId)) touch.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!md || !m3) return;
      if (md.pinch) {
        if (touch.size < 2) return;
        const d = span();
        m3.zoomBy(md.pinch / d);
        md.pinch = d;
        renderMap3d();
        return;
      }
      if (!md.moved && Math.hypot(e.clientX - md.x, e.clientY - md.y) < 4) return;
      md.moved = true;
      m3.orbit(e.clientX - md.lx, e.clientY - md.ly);
      md.lx = e.clientX; md.ly = e.clientY;
      renderMap3d();
    });
    cm3.addEventListener("pointerup", (e) => {
      touch.delete(e.pointerId);
      if (md && !md.moved && m3) { const i = m3.pick(e.clientX, e.clientY); if (i != null) hover(Math.min(n - 1, i), "drag"); }
      if (!touch.size) md = null;
    });
    cm3.addEventListener("pointercancel", (e) => { touch.delete(e.pointerId); if (!touch.size) md = null; });
    cm3.addEventListener("wheel", (e) => { if (!m3) return; e.preventDefault(); m3.zoomBy(Math.exp(e.deltaY * 0.0012)); renderMap3d(); }, { passive: false });
    cm3.addEventListener("dblclick", () => { if (m3) { m3.reset(); renderMap3d(); } });
    try { if (localStorage.getItem("lmu-map-view") === "3d") setMapView("3d"); } catch (e) { /* niente memoria */ }
    document.getElementById("trajEng")?.addEventListener("click", () => (eng ? closeEng() : openEng()));
    document.getElementById("trajFull").addEventListener("click", () => setFull(!trajP.classList.contains("full")));
    const togglePlay = () => (eng ? eng.toggle() : raf ? stopReplay() : startReplay());
    document.getElementById("trajPlay").addEventListener("click", togglePlay);
    const spdBtn = document.getElementById("trajSpd");
    spdBtn.addEventListener("click", () => {
      rspd = SPDS[(SPDS.indexOf(rspd) + 1) % SPDS.length];
      spdBtn.textContent = (rspd === 0.5 ? "½" : rspd) + "×";
    });
    // 3D: trascinando si gira la camera attorno alla tua auto, doppio tocco la rimette dietro
    const cv3 = document.getElementById("cmp3d");
    let od = null;
    cv3.addEventListener("pointerdown", (e) => { e.preventDefault(); od = { x: e.clientX, y: e.clientY, orb, cpitch }; cv3.setPointerCapture(e.pointerId); });
    cv3.addEventListener("pointermove", (e) => {
      if (!od) return;
      orb = od.orb - (e.clientX - od.x) * 0.008;
      cpitch = Math.max(0.04, Math.min(1.45, od.cpitch + (e.clientY - od.y) * 0.006));
      if (!raf) render3d();
    });
    ["pointerup", "pointercancel"].forEach((ev) => cv3.addEventListener(ev, () => (od = null)));
    cv3.addEventListener("dblclick", () => { orb = 0; cpitch = 0.3; if (!raf) render3d(); });
    el.querySelectorAll(".cmp-traj .zbtn[data-z]").forEach((b) => b.addEventListener("click", () => {
      if (view === "3d") { czi = Math.max(0, Math.min(CDIST.length - 1, czi + +b.dataset.z)); if (!raf) render3d(); return; }
      let z = ZOOMS.findIndex((w) => w >= tv.w - 0.5);
      if (z < 0) z = ZOOMS.length - 1;
      else if (ZOOMS[z] > tv.w + 0.5 && +b.dataset.z > 0) z--; // da una vista "su misura" il primo − porta al livello sopra
      z = Math.max(0, Math.min(ZOOMS.length - 1, z + +b.dataset.z));
      setView(midX(cur), midY(cur), ZOOMS[z]);
    }));
    // avanti/indietro di un campione alla volta; tenendo premuto scorre sempre più veloce
    // il giro è un anello: dal traguardo indietro si va alla fine, dalla fine avanti si riparte
    const nudge = (d) => hover((((cur + d) % n) + n) % n, "drag");
    el.querySelectorAll(".cmp-steps .sbtn").forEach((b) => {
      let t = null;
      const stop = () => { clearTimeout(t); t = null; };
      b.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        const d = +b.dataset.d;
        let k = 0;
        nudge(d);
        const rep = () => { k++; nudge(d); t = setTimeout(rep, k > 20 ? 25 : 70); };
        t = setTimeout(rep, 400);
      });
      ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => b.addEventListener(ev, stop));
    });
    const onKey = (e) => {
      if (!document.body.contains(el)) return window.removeEventListener("keydown", onKey);
      if (e.key === " " && !/^(INPUT|SELECT|TEXTAREA|BUTTON|A)$/.test(document.activeElement?.tagName || "")) { e.preventDefault(); togglePlay(); return; }
      if ((e.key === "f" || e.key === "F") && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || "")) { e.preventDefault(); setFull(!trajP.classList.contains("full")); return; }
      if (e.key === "Escape" && trajP.classList.contains("full")) { setFull(false); return; }
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || "")) return;
      e.preventDefault();
      nudge(e.key === "ArrowLeft" ? -1 : 1);
    };
    if (el._cmpKey) window.removeEventListener("keydown", el._cmpKey); // ridisegno nello stesso contenitore
    el._cmpKey = onKey;
    window.addEventListener("keydown", onKey);
    let lastW = el.clientWidth;
    const onResize = () => {
      if (!document.body.contains(el) || !document.getElementById("cmpCharts")) return window.removeEventListener("resize", onResize);
      if (Math.abs(el.clientWidth - lastW) > 8) { lastW = el.clientWidth; drawCharts(); }
      if (view === "3d" && !raf) render3d();
      if (mview === "3d" && !raf) renderMap3d();
    };
    window.addEventListener("resize", onResize);
  }

  window.LMU_COMPARE = { decode, render, microsectors };
})();
