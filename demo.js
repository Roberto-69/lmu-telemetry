// Dati finti ma realistici per vedere l'app senza giri nel database (?demo=1 oppure pulsante "Demo").
// Producono gli stessi campi della vista v_laps di Supabase.
(function () {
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

  const TRACKS = [
    { name: "Circuit de la Sarthe", len: 13626, base: 204.2, split: [0.19, 0.46, 0.35] },
    { name: "Circuit de Spa-Francorchamps", len: 7004, base: 122.4, split: [0.31, 0.36, 0.33] },
    { name: "Autodromo Nazionale Monza", len: 5793, base: 96.1, split: [0.33, 0.33, 0.34] },
    { name: "Fuji Speedway", len: 4563, base: 88.6, split: [0.38, 0.3, 0.32] },
    { name: "Bahrain International Circuit", len: 5412, base: 106.3, split: [0.3, 0.4, 0.3] },
    { name: "Autodromo Enzo e Dino Ferrari", len: 4909, base: 92.4, split: [0.34, 0.34, 0.32] },
    { name: "Autódromo Internacional do Algarve", len: 4653, base: 91.2, split: [0.33, 0.35, 0.32] },
    { name: "Circuit of the Americas", len: 5513, base: 107.1, split: [0.3, 0.38, 0.32] },
    { name: "Sebring International Raceway", len: 6019, base: 108.4, split: [0.33, 0.34, 0.33] },
    { name: "Lusail International Circuit", len: 5380, base: 100.2, split: [0.34, 0.33, 0.33] },
  ];

  const CARS = [
    { model: "Ferrari 499P 2026", cls: "Hypercar", k: 1.0 },
    { model: "Porsche 963 2026", cls: "Hypercar", k: 1.002 },
    { model: "Toyota GR010 Hybrid 2025", cls: "Hypercar", k: 1.001 },
    { model: "Cadillac V-Series.R 2026", cls: "Hypercar", k: 1.003 },
    { model: "BMW M Hybrid V8 2026", cls: "Hypercar", k: 1.004 },
    { model: "Alpine A424 2025", cls: "Hypercar", k: 1.003 },
    { model: "Peugeot 9X8 2026", cls: "Hypercar", k: 1.005 },
    { model: "Oreca 07 Gibson 2026", cls: "LMP2", k: 1.062 },
    { model: "Ferrari 296 LMGT3 2025", cls: "LMGT3", k: 1.134 },
    { model: "Porsche 911 GT3 R LMGT3 2026", cls: "LMGT3", k: 1.136 },
    { model: "BMW M4 LMGT3 2026", cls: "LMGT3", k: 1.137 },
    { model: "Aston Martin Vantage AMR LMGT3 2025", cls: "LMGT3", k: 1.138 },
    { model: "Corvette Z06 LMGT3.R 2026", cls: "LMGT3", k: 1.135 },
    { model: "McLaren 720S LMGT3 Evo 2026", cls: "LMGT3", k: 1.137 },
  ];

  const DRIVERS = [
    { nick: "SIXTYNINE", skill: 0.004 },
    { nick: "Albo", skill: 0.009 },
    { nick: "Brake_Late", skill: 0.006 },
    { nick: "Ghigo", skill: 0.014 },
    { nick: "Nebbia", skill: 0.011 },
    { nick: "RedLine", skill: 0.007 },
    { nick: "Kappa", skill: 0.018 },
    { nick: "Tox", skill: 0.012 },
  ];

  const TYRES = ["Soft", "Medium", "Medium", "Hard"];

  function generate() {
    const r = rng(6919);
    const now = Date.now();
    const laps = [];
    let id = 1;

    DRIVERS.forEach((d, di) => {
      const driverId = "demo-d" + di;
      const fav = CARS.filter((c) => c.cls === "Hypercar")[Math.floor(r() * 7)];
      const gt3 = CARS.filter((c) => c.cls === "LMGT3")[Math.floor(r() * 6)];
      TRACKS.forEach((t, ti) => {
        if (r() < 0.22 && d.nick !== "SIXTYNINE") return; // non tutti girano ovunque
        const cars = [fav];
        if (r() < 0.45) cars.push(gt3);
        if (r() < 0.18) cars.push(CARS[7]);
        cars.forEach((c) => {
          const carId = CARS.indexOf(c) + 1;
          const sessions = 1 + Math.floor(r() * 4);
          for (let s = 0; s < sessions; s++) {
            const daysAgo = Math.floor(r() * 55) + (sessions - s) * 3;
            const sessionStart = now - daysAgo * 86400000 - Math.floor(r() * 20) * 3600000;
            const learning = (sessions - s - 1) * 0.0025; // si migliora sessione dopo sessione
            const laps_n = 5 + Math.floor(r() * 10);
            const temp = 18 + Math.floor(r() * 22);
            let fuel = 30 + r() * 55;
            let ve = c.cls === "LMP2" ? 0 : 0.55 + r() * 0.45;
            const rain = (s + ti + di) % 7 === 0;   // sessione sul bagnato: gomme Wet, ~9% più lenti
            const tyre = rain ? (TYRES[Math.floor(r() * TYRES.length)], "Wet") : TYRES[Math.floor(r() * TYRES.length)];
            for (let n = 1; n <= laps_n; n++) {
              const pit = n === 1;
              // ultimi giri delle sessioni di prova "di mezzo": lift and coast (più lenti, più piede alzato)
              const lico = s % 3 === 1 && n >= laps_n - 2;
              const noise = (r() - 0.35) * 0.012 + (r() < 0.1 ? r() * 0.02 : 0);
              const lt = t.base * c.k * (1 + d.skill + learning + noise + (pit ? 0.06 : 0) + (lico ? 0.006 : 0) + (rain ? 0.09 : 0));
              const sn = t.split.map((p) => p * (1 + (r() - 0.5) * 0.012));
              const sum = sn.reduce((a, b) => a + b, 0);
              const s1 = (lt * sn[0]) / sum;
              const s2 = (lt * sn[1]) / sum;
              const s3 = lt - s1 - s2;
              const invalid = !pit && r() < 0.1;
              const round3 = (x) => Math.round(x * 1000) / 1000;
              laps.push({
                id: id++,
                driver_id: driverId,
                nick: d.nick,
                track_id: ti + 1,
                track: t.name,
                length_m: t.len,
                track_display: t.name,
                car_id: carId,
                car: c.model,
                car_class: c.cls,
                session_type: s % 3 === 2 ? "qualify" : "practice",
                online: r() < 0.3,
                game_version: 1250,
                lap_no: n,
                lap_time: round3(lt),
                s1: round3(s1),
                s2: round3(s2),
                s3: round3(s3),
                valid: !pit && !invalid,
                invalidated: invalid,
                pit_lap: pit,
                fuel_start: Math.round(fuel * 10) / 10,
                ve_start: Math.round(ve * 1000) / 1000,
                tyre_front: tyre,
                tyre_rear: tyre,
                tyre_wear: pit ? null : [0, 1, 2, 3].map((i) => Math.round(t.len / 1000 * (i < 2 ? 0.16 : 0.12) * (0.85 + r() * 0.3) * 1000) / 1000),
                air_temp: temp - 8,
                track_temp: temp,
                grip_level: Math.min(4, 1 + Math.floor(n / 4)),
                driven_at: new Date(sessionStart + n * lt * 1000).toISOString(),
                ...(lico && !pit && !invalid ? { kind: "lico" } : {}),
                coast_s: pit ? null : Math.round((lico ? 8 + (n % 3) : 2 + (n % 4) * 0.6) * 10) / 10,
                has_trace: !pit && s === sessions - 1,   // telemetria dei giri dell'ultima sessione
              });
              fuel = Math.max(2, fuel - t.len / 1000 * 0.38);
              if (ve) ve = Math.max(0.02, ve - t.len / 1000 * 0.0105);
            }
          }
        });
      });
    });
    return laps.concat(generateF1(id));
  }

  // F1 25 (stagione 2026): stessi campi, con "game", squadra come classe, benzina in kg e batteria
  const F1_TRACKS = [
    { name: "Monza", len: 5793, base: 80.9, split: [0.34, 0.35, 0.31] },
    { name: "Silverstone", len: 5891, base: 87.4, split: [0.33, 0.38, 0.29] },
    { name: "Imola", len: 4909, base: 76.2, split: [0.33, 0.36, 0.31] },
    { name: "Spa-Francorchamps", len: 7004, base: 104.1, split: [0.3, 0.42, 0.28] },
    { name: "Suzuka", len: 5807, base: 89.6, split: [0.36, 0.35, 0.29] },
  ];
  const F1_TEAMS = [
    { model: "McLaren '26", k: 1.0 }, { model: "Ferrari '26", k: 1.001 }, { model: "Mercedes '26", k: 1.0015 },
    { model: "Red Bull Racing '26", k: 1.002 }, { model: "Aston Martin '26", k: 1.006 }, { model: "Williams '26", k: 1.007 },
    { model: "Audi '26", k: 1.009 }, { model: "Cadillac '26", k: 1.012 },
  ];
  const F1_TYRES = ["Soft", "Medium", "Hard"];

  function generateF1(startId) {
    const r = rng(2026);
    const now = Date.now();
    const laps = [];
    let id = startId;
    DRIVERS.slice(0, 6).forEach((d, di) => {
      const team = F1_TEAMS[Math.floor(r() * F1_TEAMS.length)];
      F1_TRACKS.forEach((t, ti) => {
        if (r() < 0.25 && di > 0) return;
        const carId = 101 + F1_TEAMS.indexOf(team);
        const sessions = 1 + Math.floor(r() * 3);
        for (let s = 0; s < sessions; s++) {
          const stype = ["practice", "timetrial", "qualify", "race"][Math.floor(r() * 4)];
          const sessionStart = now - (Math.floor(r() * 30) + (sessions - s) * 2) * 86400000 - Math.floor(r() * 20) * 3600000;
          const lapsN = stype === "qualify" || stype === "timetrial" ? 4 + Math.floor(r() * 3) : 8 + Math.floor(r() * 8);
          let fuel = stype === "race" ? 70 + r() * 20 : stype === "practice" ? 20 + r() * 50 : 6 + r() * 4;
          const tyre = stype === "race" ? F1_TYRES[1 + Math.floor(r() * 2)] : "Soft";
          let ers = 4;
          for (let n = 1; n <= lapsN; n++) {
            const pit = n === 1;
            const noise = (r() - 0.35) * 0.01 + (r() < 0.08 ? r() * 0.02 : 0);
            const lt = t.base * team.k * (1 + d.skill * 0.8 + (sessions - s - 1) * 0.002 + noise + (pit ? 0.07 : 0) + fuel * 0.0003);
            const sn = t.split.map((p) => p * (1 + (r() - 0.5) * 0.01));
            const sum = sn.reduce((a, b) => a + b, 0);
            const round3 = (x) => Math.round(x * 1000) / 1000;
            const s1 = (lt * sn[0]) / sum, s2 = (lt * sn[1]) / sum;
            const invalid = !pit && r() < 0.08;
            const harv = Math.round((7 + r() * 1.5) * 100) / 100;
            const dep = Math.round((harv + (r() - 0.5) * 1.2) * 100) / 100;
            const ersEnd = Math.max(0.2, Math.min(4, ers + harv - dep));
            const used = t.len / 1000 * 0.27;
            laps.push({
              id: id++, game: "f1_25",
              driver_id: "demo-d" + di, nick: d.nick,
              track_id: 101 + ti, track: t.name, length_m: t.len, track_display: t.name,
              car_id: carId, car: team.model, car_class: team.model, car_name: team.model,
              session_type: stype, online: r() < 0.4, game_version: 112,
              lap_no: n, lap_time: round3(lt), s1: round3(s1), s2: round3(s2), s3: round3(lt - s1 - s2),
              valid: !pit && !invalid, invalidated: invalid, pit_lap: pit, stint_lap: n,
              fuel_start: Math.round(fuel * 100) / 100, fuel_end: Math.round(Math.max(0.5, fuel - used) * 100) / 100, fuel_capacity: 110,
              tyre_front: tyre, tyre_rear: tyre, tyre_age: n - 1,
              tyre_wear: pit ? null : [0, 1, 2, 3].map((i) => Math.round((i < 2 ? 1.1 : 0.9) * (0.8 + r() * 0.4) * 1000) / 1000),
              air_temp: 22, track_temp: 31 + Math.floor(r() * 10), weather: r() < 0.8 ? 0 : 1,
              ers_start: Math.round(ers * 1000) / 1000, ers_end: Math.round(ersEnd * 1000) / 1000,
              ers_harvested: harv, ers_deployed: dep, ers_harvest_limit: 8.5,
              overtake_s: Math.round((stype === "race" ? r() * 12 : 0) * 10) / 10,
              aero_straight_s: Math.round((t.len / 1000) * (4.5 + r()) * 10) / 10,
              driven_at: new Date(sessionStart + n * lt * 1000).toISOString(),
              coast_s: pit ? null : Math.round((1 + r() * 2) * 10) / 10,
              has_trace: !pit && s === sessions - 1,
            });
            fuel = Math.max(0.5, fuel - used);
            ers = ersEnd;
          }
        }
      });
    });
    return laps;
  }

  // Telemetria finta del giro migliore: pista inventata (fissa per pista), stile di guida diverso per pilota.
  // Restituisce lo stesso oggetto di LMU_COMPARE.decode().
  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return h >>> 0;
  }
  // setup finti: solo per far vedere l'icona di download nella demo
  function setupHash(p) {
    let h = 7;
    for (const c of `${p.driver_id}|${p.track_id}|${p.car_id}`) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return h;
  }
  function setupInfo(p) {
    const h = setupHash(p);
    if (h % 2) return null;
    const name = `${String(p.car || "Auto").split(" ")[0]} ${String(p.track_display || "Pista").split(" ")[0]} ${["Quali", "Gara", "Endu"][h % 3]}.svm`;
    return { lap_id: p.lap_id, file_name: name, folder: p.track_display || "", saved_at: new Date(Date.now() - (h % 72) * 3600e3).toISOString() };
  }
  function setupFile(r) {
    const h = setupHash(r);
    return {
      file_name: r.setup.file_name,
      content: `VehicleClassSetting="${r.car}"\r\nUpgradeSetting=(0,0,0,0)\r\n//Demo: setup di esempio\r\n\r\n[GENERAL]\r\nNotes="Setup demo di ${r.nick}"\r\nFuelSetting=${40 + (h % 40)}//Carburante\r\n\r\n[FRONTWING]\r\nFWSetting=${h % 10}//Ala anteriore\r\n\r\n[REARWING]\r\nRWSetting=${(h >> 3) % 12}//Ala posteriore\r\n`,
    };
  }

  function trace(row) {
    const len = row.length_m || 5000;
    const STEP = 5;
    const tr = rng(hash("track" + row.track_id));
    // pista: rettilinei e curve con curvatura casuale, chiusa a forza alla fine
    const segs = [];
    let used = 0;
    while (used < len) {
      const straight = 150 + tr() * 650;
      const corner = 60 + tr() * 160;
      const radius = (tr() < 0.75 ? 1 : -1) * (25 + tr() * 140);
      segs.push([straight, 0], [corner, 1 / radius]);
      used += straight + corner;
    }
    const k = len / used;
    let turn = 0;
    segs.forEach((sg) => { sg[0] *= k; turn += sg[0] * sg[1]; });
    const fix = (2 * Math.PI) / turn;
    segs.forEach((sg) => (sg[1] *= fix));
    const n = Math.floor(len / STEP) + 1;
    const curv = new Float64Array(n), corner = new Int32Array(n), head = new Float64Array(n);
    const x = new Float64Array(n), z = new Float64Array(n);
    let si = 0, left = segs[0][0], h = 0, px = 0, pz = 0, cn = 0;
    for (let i = 0; i < n; i++) {
      while (left <= 0 && si < segs.length - 1) { si++; left += segs[si][0]; if (segs[si][1]) cn++; }
      curv[i] = segs[si][1];
      corner[i] = segs[si][1] ? cn : 0;
      h += curv[i] * STEP;
      head[i] = h;
      px += Math.cos(h) * STEP; pz += Math.sin(h) * STEP;
      x[i] = px; z[i] = pz;
      left -= STEP;
    }
    for (let i = 0; i < n; i++) { x[i] -= (px * i) / n; z[i] -= (pz * i) / n; }
    // pilota: aderenza diversa curva per curva, frenata più o meno decisa
    const dr = rng(hash("drv" + row.driver_id + "|" + row.car_id + "|" + row.track_id));
    // traiettoria: largo in ingresso e uscita, dentro a centro curva; ogni pilota taglia in modo diverso
    const avg = (w) => {
      const out = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = -w; j <= w; j++) s += curv[(i + j + n) % n];
        out[i] = s / (2 * w + 1);
      }
      return out;
    };
    const narrow = avg(Math.round(4 + dr() * 4)), wide = avg(Math.round(18 + dr() * 10));
    const cut = 500 + dr() * 500, shift = Math.round((dr() - 0.5) * 6);
    // cordoli e bordi come li manda il tracker: pista larga 14 m attorno al centro, positivo = sinistra
    // (il verso vero del gioco non si sa: il sito lo ricava da solo)
    const surf = new Uint8Array(n), pl = new Float32Array(n), edge = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const j = (i + shift + n) % n;
      const off = 5.5 * Math.tanh((narrow[j] - wide[j]) * cut);
      x[i] += -Math.sin(head[i]) * off;
      z[i] += Math.cos(head[i]) * off;
      pl[i] = off;
      edge[i] = 7 + Math.sin(i / 37) * 1.5;
      if (Math.abs(off) > 5.2) surf[i] = off > 0 ? 5 : 10;
    }
    const lat = [];
    for (let c = 0; c <= cn; c++) lat.push(28 + dr() * 3.5);
    const brakeDecel = 31 + dr() * 6;
    const vmax = 88;
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) v[i] = curv[i] ? Math.min(vmax, Math.sqrt(lat[corner[i]] / Math.abs(curv[i]))) : vmax;
    for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * brakeDecel * STEP));
    const o = new Float64Array(n);
    o[0] = Math.min(v[0], 70);
    for (let i = 0; i < n - 1; i++) {
      const acc = 11 * (1 - o[i] / 95);
      o[i + 1] = Math.min(v[i + 1], Math.sqrt(o[i] ** 2 + 2 * acc * STEP));
    }
    const t = new Float64Array(n);
    for (let i = 1; i < n; i++) t[i] = t[i - 1] + (2 * STEP) / (o[i] + o[i - 1]);
    const scale = (row.best || row.lap_time || t[n - 1]) / (t[n - 1] + STEP / o[n - 1]);
    const speed = new Float64Array(n), thr = new Float64Array(n), brk = new Float64Array(n);
    const steer = new Float64Array(n), gear = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      t[i] *= scale;
      const ms = o[i] / scale;
      speed[i] = ms * 3.6;
      const j = Math.min(i, n - 2);
      const a = (o[j + 1] ** 2 - o[j] ** 2) / (2 * STEP);
      brk[i] = a < -1 ? Math.min(1, -a / brakeDecel) : 0;
      thr[i] = a < -1 ? 0 : a > 0.4 ? 1 : 0.5;
      steer[i] = Math.max(-1, Math.min(1, curv[i] * 30));
      gear[i] = Math.max(1, Math.min(7, Math.ceil(speed[i] / 45)));
    }
    // altezza: colline dolci uguali per tutti i piloti della pista (per la vista 3D)
    const y = new Float64Array(n);
    const h1 = 4 + tr() * 10, h2 = 2 + tr() * 6, p1 = tr() * 6.28, p2 = tr() * 6.28;
    for (let i = 0; i < n; i++) { const a = (2 * Math.PI * i) / n; y[i] = h1 * Math.sin(a * 2 + p1) + h2 * Math.sin(a * 5 + p2); }
    // slittamento finto: le anteriori strisciano quando la curva è al limite, ogni pilota a modo suo
    const push = 0.6 + dr() * 1.6, slip = { af: new Float32Array(n), ar: new Float32Array(n), sf: new Float32Array(n), sr: new Float32Array(n) };
    for (let i = 0; i < n; i++) {
      const g = Math.min(1, (Math.abs(curv[i]) * o[i] * o[i]) / 30);
      slip.af[i] = 5 * g * g * (0.75 + 0.55 * push * Math.max(0, Math.sin(i / 23 + corner[i])));
      slip.ar[i] = 3.6 * g * g;
      slip.sf[i] = -0.07 * brk[i]; slip.sr[i] = thr[i] === 1 ? 0.05 : 0;
    }
    // fondo e sconnessioni finti: buche in punti fissi della pista, larghe 3 m in un punto preciso della carreggiata
    // (chi ci passa sopra le prende, chi sta 2 m più in là no); il carico aerodinamico abbassa l'auto in velocità
    const holes = [];
    for (let q = 0; q < 6; q++) holes.push({ i: Math.floor(tr() * n), off: (tr() - 0.5) * 10, mm: 3 + tr() * 9 });
    const ride = { f: new Float32Array(n), r: new Float32Array(n), b: new Float32Array(n) };
    for (let i = 0; i < n; i++) {
      const aero = 32 * Math.min(1, (o[i] / 90) ** 2);
      let hit = 0;
      for (const hh of holes) if (Math.abs(i - hh.i) <= 1 && Math.abs(pl[i] - hh.off) < 1.5) hit = Math.max(hit, hh.mm);
      if (surf[i]) hit = Math.max(hit, 5);
      ride.f[i] = Math.max(0, Math.round(42 - aero - brk[i] * 8 - hit * 0.8));
      ride.r[i] = Math.max(0, Math.round(48 - aero * 1.1 - hit * 0.6));
      ride.b[i] = Math.round((hit + dr() * 0.8) * 10) / 10;
    }
    return { slip, ride, n, step: STEP, t, speed, thr, brk, steer, gear, x, z, y, wheel: 480, surf, lat: pl, edge };
  }

  window.LMU_DEMO = { generate, trace, setupInfo, setupFile };
})();
