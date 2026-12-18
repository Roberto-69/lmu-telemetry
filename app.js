/* iRL Telemetry - app classifiche
 * Dati: viste Supabase v_pb (giri migliori), v_pb_archive, v_laps, tabella lap_traces (telemetria),
 * funzione reset_leaderboards (con PIN). Solo lettura con chiave publishable, tranne il reset.
 * Se il database non è ancora aggiornato (002_telemetria_reset.sql) usa le viste di prima, senza telemetria.
 * Pagine: #giri/<chiave> lista giri, #confronto/<chiave>[/<chiave>] telemetria, #reset, #pulizia (spazio e pulizia giri), #tracker (programma da scaricare),
 * #cancella/<id giro> cancella un tempo (con il PIN del reset).
 * Demo: ?demo=1 oppure pulsante, con dati generati da demo.js.
 */
(function () {
  "use strict";

  const cfg = window.LMU_CONFIG;
  const $app = document.getElementById("app");
  const $status = document.getElementById("status");
  const $updated = document.getElementById("updated");
  const $refresh = document.getElementById("refresh");
  const $dbUsage = document.getElementById("dbUsage");
  const $trkVer = document.getElementById("trkVer");
  const $footGame = document.getElementById("footGame");
  const $footReset = document.getElementById("footReset");

  // Categorie mostrate nel selettore (id usato anche come classe CSS per il colore)
  const CLASSES = ["HY", "P2", "P2E", "P3", "GT3", "GT3E"];
  const CLASS_LABEL = { HY: "Hypercar", P2: "LMP2", P2E: "LMP2 ELMS", P3: "LMP3", GT3: "LMGT3", GT3E: "LMGT3 ELMS", GTE: "LMGTE", OTHER: "Altro" };
  // Il gioco scrive le classi come "Hyper", "LMP2_ELMS", "GT3"...: le riconduce a un id fisso
  function clsId(raw) {
    const s = String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const elms = s.includes("ELMS");
    if (s.includes("HYPER") || s === "LMH" || s === "LMDH") return "HY";
    if (s.includes("LMP2") || s === "P2") return elms ? "P2E" : "P2";
    if (s.includes("LMP3") || s === "P3") return "P3";
    if (s.includes("GT3")) return elms ? "GT3E" : "GT3";
    if (s.includes("GTE")) return "GTE";
    return "OTHER";
  }
  // ---------------------------------------------------------------- giochi (010_f1.sql)
  // Le viste mandano "game" ('lmu' o 'f1_25'); prima del 010 non c'è e tutto è LMU.
  // La sezione #lmu mostra solo LMU, la sezione #f1 solo F1: piste, piloti, giri e reset separati.
  const GAME_NAME = { lmu: "Le Mans Ultimate", f1_25: "F1 25" };
  const gameOf = (x) => (x && x.game) || "lmu";
  const isF1 = () => state.game === "f1_25";
  // link a una pagina della sezione in cui si è (#giri/... per LMU, #f1/giri/... per la F1)
  const H = (p) => (isF1() ? "#f1/" : "#") + p;
  const homeHref = () => (isF1() ? "#f1" : "#lmu");
  // Nella F1 la "classe" è la squadra (car_class = "McLaren '26"): id "F1:<squadra>", colore della squadra
  const TEAM_COLORS = [
    ["mercedes", "#27f4d2"], ["ferrari", "#e8002d"], ["red bull", "#3671c6"], ["williams", "#64c4ff"],
    ["aston martin", "#229971"], ["alpine", "#0093cc"], ["rb", "#6692ff"], ["racing bulls", "#6692ff"],
    ["haas", "#b6babd"], ["mclaren", "#ff8000"], ["sauber", "#52e252"], ["audi", "#c8102e"], ["cadillac", "#c9b27c"],
  ];
  function teamColor(name) {
    const s = String(name || "").toLowerCase().replace(/\s*'\d+$/, "");
    const hit = TEAM_COLORS.find(([k]) => s === k || s.startsWith(k + " "));
    return hit ? hit[1] : "#8a8f98";
  }
  const clsOf = (x) => (gameOf(x) === "f1_25" ? "F1:" + (x.car_class || "") : clsId(x.car_class));
  const isTeam = (id) => String(id).startsWith("F1:");
  // colore di pallino, barra e badge: le classi LMU lo prendono dal CSS, le squadre da qui
  function clsStyle(id) {
    if (!isTeam(id)) return "";
    const c = teamColor(id.slice(3));
    const light = parseInt(c.slice(1, 3), 16) * 0.3 + parseInt(c.slice(3, 5), 16) * 0.59 + parseInt(c.slice(5, 7), 16) * 0.11 > 150;
    return ` style="background:${c};${light ? "color:#111" : ""}"`;
  }
  const clsLabel = (id) => (isTeam(id) ? id.slice(3) || "Squadra" : CLASS_LABEL[id] || id);
  // Giro "da qualifica": appena usciti dai box (gomme fresche) e con carburante o energia per pochi giri.
  // I giri per cui bastano si calcolano da quanto si è consumato in quel giro; vale il più basso tra
  // carburante ed energia virtuale. Sui giri delle qualifiche vere restano 1-6 giri, nei giri di passo 7 o più.
  const QUALI_STINT = 10, QUALI_FUEL_LAPS = 6;
  function qualiInfo(l) {
    if (!l || l.stint_lap == null || l.stint_lap > QUALI_STINT) return null;
    const left = (a, b) => (a > 0 && b != null && a > b ? a / (a - b) : null);
    const v = [left(num(l.fuel_start), num(l.fuel_end)), left(num(l.ve_start), num(l.ve_end))].filter((x) => x != null);
    if (!v.length) return null;
    const laps = Math.min(...v);
    return laps <= QUALI_FUEL_LAPS ? { stint: l.stint_lap, laps } : null;
  }
  const licoBadge = (l) => (l && l.kind === "lico"
    ? `<span class="badge lico" title="Lift and coast: consumo sotto il normale e piede alzato più del solito${l.coast_s != null ? ` (${num(l.coast_s).toFixed(1)} s nel giro)` : ""}">LICO</span>` : "");
  const qualiBadge = (q) => (!q ? "" : q.session
    ? `<span class="badge quali" title="Giro fatto in qualifica. Non è un tempo di passo gara.">QUALI</span>`
    : `<span class="badge quali" title="Giro da qualifica: ${q.stint}° giro dall'uscita dai box, carburante per circa ${Math.max(1, Math.round(q.laps)) === 1 ? "1 giro" : Math.round(q.laps) + " giri"}. Non è un tempo di passo gara.">QUALI</span>`);
  // Tipo del giro, come la colonna "kind" del database (006_passo_qualifica.sql): in qualifica = qualifica,
  // in gara = passo, in prova decide qualiInfo. Se il database lo manda già si usa quello.
  // "lico" (lift and coast) lo decide solo il database (007_lico_telemetria_giornata.sql).
  const KINDS = { pace: "Passo", quali: "Qualifica", lico: "Lico" };
  // nella F1 niente lico
  const kindsHere = () => (isF1() ? { pace: KINDS.pace, quali: KINDS.quali } : KINDS);
  // Giro sul bagnato = gomme da pioggia (016: lo dice il database; prima del 016 e nella demo dal nome delle gomme)
  const WET_RE = /wet|rain|inter/i;
  const isWet = (l) => (typeof l.wet === "boolean" ? l.wet : WET_RE.test(l.tyre_front || "") || WET_RE.test(l.tyre_rear || ""));
  const WETS = { dry: "Asciutto", wet: "Bagnato", all: "Tutti" };
  // gomma blu con la W (variante C scelta dal titolare il 18/12/2026)
  const wetMark = (on = true) => (on ? `<span class="wet-tyre" title="Giro sul bagnato (gomme da pioggia)">W</span>` : "");
  function kindOf(l) {
    if (KINDS[l.kind]) return l.kind;
    if (l.session_type === "qualify" || l.session_type === "timetrial") return "quali";
    if (l.session_type === "race") return "pace";
    return qualiInfo(l) ? "quali" : "pace";
  }
  // Badge QUALI di un giro: con i dettagli di carburante se ci sono
  const lapQuali = (l) => (kindOf(l) !== "quali" ? null : qualiInfo(l) || { session: true });
  // v_pb non ha stint e consumo del giro: si prendono dai giri stessi
  async function withQuali(pb) {
    const ids = [...new Set(pb.map((p) => p.lap_id).filter((x) => x != null))];
    if (!ids.length) return pb;
    try {
      const rows = [];
      for (let i = 0; i < ids.length; i += 150) rows.push(...(await api(`v_laps?select=id,stint_lap,fuel_end,ve_end&id=in.(${ids.slice(i, i + 150).join(",")})`)));
      const by = new Map(rows.map((x) => [x.id, x]));
      return pb.map((p) => { const x = by.get(p.lap_id); return x ? { ...p, stint_lap: x.stint_lap, fuel_end: x.fuel_end, ve_end: x.ve_end } : p; });
    } catch {
      return pb; // senza questi dati niente badge, il resto funziona
    }
  }
  // Giri migliori della F1: batteria, sorpasso, aerodinamica, età gomme e meteo (colonne del 010, non in v_pb)
  const F1_COLS = "id,fuel_capacity,ers_start,ers_end,ers_harvested,ers_deployed,ers_harvest_limit,overtake_s,aero_straight_s,tyre_age,weather";
  async function withF1(pb) {
    const ids = [...new Set(pb.filter((p) => gameOf(p) === "f1_25").map((p) => p.lap_id).filter((x) => x != null))];
    if (!ids.length) return pb;
    try {
      const rows = [];
      for (let i = 0; i < ids.length; i += 150) rows.push(...(await api(`v_laps?select=${F1_COLS}&id=in.(${ids.slice(i, i + 150).join(",")})`)));
      const by = new Map(rows.map((x) => [x.id, x]));
      return pb.map((p) => { const x = by.get(p.lap_id); return x ? { ...x, ...p } : p; });
    } catch {
      return pb;
    }
  }
  async function withSetups(pb) {
    try {
      const rows = await api("lap_setups?select=lap_id,file_name,folder,saved_at");
      const by = new Map(rows.map((x) => [x.lap_id, x]));
      return pb.map((p) => (by.has(p.lap_id) ? { ...p, setup: by.get(p.lap_id) } : p));
    } catch {
      return pb;
    }
  }
  function saveText(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const SETUP_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 2v8m0 0L4.8 6.8M8 10l3.2-3.2M3 12.5h10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const clsBadge = (id) => `<span class="badge cls ${isTeam(id) ? "TEAM" : esc(id)}"${clsStyle(id)}>${esc(clsLabel(id))}</span>`;
  const SESSION_IT = { practice: "Prove", qualify: "Qualifica", race: "Gara", warmup: "Warm-up", testday: "Test", timetrial: "Time Trial" };
  const WEATHER_IT = ["Sereno", "Poche nuvole", "Coperto", "Pioggia leggera", "Pioggia forte", "Temporale"];
  const fuelUnit = (l) => (gameOf(l) === "f1_25" ? "kg" : "L");
  const mj = (x) => (x == null ? "—" : num(x).toFixed(2) + " MJ");
  const GRIP_IT = ["Verde", "Bassa", "Media", "Alta", "Satura"];

  const params = new URLSearchParams(location.search);
  const saved = (() => { try { return JSON.parse(localStorage.getItem("lmu-ui") || "{}"); } catch { return {}; } })();

  const state = {
    mode: params.has("demo") ? "demo" : "live",
    game: "lmu",         // gioco della sezione aperta (o dell'ultima aperta, sulla home)
    byGame: saved.byGame || {},  // pista e classe scelte nell'altro gioco
    carFilter: null,     // { game, name, re }: solo l'auto della sfida (bottone del pannello sfida)
    tab: saved.tab || "board",
    trackId: saved.trackId ?? null,
    cls: CLASS_LABEL[saved.cls] ? saved.cls : "all",
    kind: KINDS[saved.kind] ? saved.kind : "pace",   // classifica passo o qualifica
    perDriver: saved.perDriver ?? true,
    wet: WETS[saved.wet] ? saved.wet : "all",        // classifica asciutto, bagnato o tutti (mista)
    me: saved.me || {},                               // gioco -> id del pilota scelto con "Sono io"
    selKey: null,
    data: null,
    raw: null,           // dati grezzi dell'ultimo caricamento (per aggiungere i giri nuovi)
    moves: new Map(),    // chiave riga -> { gain, at }: posizioni guadagnate di recente
    seenAt: new Map(),   // id giro -> quando l'app l'ha visto arrivare
    history: new Map(),
    laps: new Map(),     // tutti i giri per chiave pilota|pista|auto
    traces: new Map(),   // telemetria decodificata per chiave
    challenge: {},       // gioco -> sfida della settimana (null se il database non ce l'ha)
    feedLaps: {},        // gioco -> giri degli ultimi giorni per Ultime sessioni
    totals: {},          // gioco -> { wins, laps }: vittorie delle sfide e giri per mese, che non si cancellano mai
    lapRows: new Map(),  // giri singoli aperti in telemetria (#confronto/giro:<id>)
    view: null,          // { type: "giri" | "confronto" | "reset", key, ref }
    era: null,           // id del reset da cui vedere l'archivio (null = classifica attuale)
    validOnly: false,
    openLap: null,
  };

  // trackId e cls in cima restano quelli di LMU (come prima); quelli della F1 stanno in byGame
  function persist() {
    try {
      state.byGame[state.game] = { trackId: state.trackId, cls: state.cls };
      const lmu = state.byGame.lmu || {};
      localStorage.setItem("lmu-ui", JSON.stringify({ tab: state.tab, trackId: lmu.trackId ?? null, cls: lmu.cls || "all", kind: state.kind, perDriver: state.perDriver, wet: state.wet, me: state.me, byGame: { f1_25: state.byGame.f1_25 } }));
    } catch { /* non importa */ }
  }
  // Cambio di sezione: pista e classe scelte restano per ciascun gioco
  function useGame(g) {
    if (state.game === g) return;
    state.byGame[state.game] = { trackId: state.trackId, cls: state.cls };
    const s = state.byGame[g] || {};
    state.game = g;
    state.trackId = s.trackId ?? null;
    state.cls = s.cls || "all";
    state.selKey = null;
    state.moves.clear();
    if (state.era) {
      // si stava guardando un archivio dell'altro gioco: si ricarica la classifica attuale
      state.era = null;
      state.needLoad = true;
      clearCaches();
    }
  }

  // ---------------------------------------------------------------- utilità
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

  function fmtLap(t) {
    if (t == null || !isFinite(t)) return "--:--.---";
    const m = Math.floor(t / 60);
    const s = t - m * 60;
    return `${m}:${s.toFixed(3).padStart(6, "0")}`;
  }
  function fmtSec(t) {
    if (t == null || !isFinite(t)) return "--.---";
    return t >= 60 ? fmtLap(t) : t.toFixed(3);
  }
  function fmtGap(d) {
    if (d == null || !isFinite(d)) return "";
    if (Math.abs(d) < 0.0005) return "—";
    return (d > 0 ? "+" : "−") + Math.abs(d).toFixed(3);
  }
  function ago(iso) {
    const d = (Date.now() - new Date(iso).getTime()) / 1000;
    if (d < 60) return "ora";
    if (d < 3600) return `${Math.floor(d / 60)} min fa`;
    if (d < 86400) return `${Math.floor(d / 3600)} h fa`;
    if (d < 86400 * 2) return "ieri";
    if (d < 86400 * 30) return `${Math.floor(d / 86400)} gg fa`;
    return new Date(iso).toLocaleDateString("it-IT", { day: "2-digit", month: "short" });
  }
  const km = (m) => (m ? (m / 1000).toLocaleString("it-IT", { maximumFractionDigits: 3 }) + " km" : "");
  const pct = (x) => (x == null ? "—" : Math.round(x * 100) + "%");

  // ---------------------------------------------------------------- dati
  async function api(path) {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/${path}`, { headers: { apikey: cfg.publishableKey } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  async function rpc(fn, body) {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: cfg.publishableKey, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  const comboKey = (x) => `${x.driver_id}|${x.track_id}|${x.car_id}`;
  // Chiave di una riga di classifica: il passo tiene la chiave di prima (link e posizioni salvate restano validi)
  const rowKey = (x) => comboKey(x) + ({ quali: "|Q", lico: "|L" }[kindOf(x)] || "") + (isWet(x) ? "|W" : "");
  const enc = encodeURIComponent;

  // Stessa logica delle viste SQL, per la demo
  function aggregate(laps) {
    const groups = new Map();
    for (const l of laps) {
      if (!l.valid) continue;
      const k = rowKey(l);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(l);
    }
    const pb = [];
    const best = [];
    for (const list of groups.values()) {
      const b = list.reduce((a, x) => (x.lap_time < a.lap_time || (x.lap_time === a.lap_time && x.driven_at < a.driven_at) ? x : a));
      const s = [0, 1, 2].map((i) => Math.min(...list.map((x) => x["s" + (i + 1)])));
      pb.push({
        ...b,
        best_lap: b.lap_time, best_s1: s[0], best_s2: s[1], best_s3: s[2],
        theoretical: Math.round((s[0] + s[1] + s[2]) * 1000) / 1000,
        valid_laps: list.length, last_driven: list.reduce((a, x) => (x.driven_at > a ? x.driven_at : a), ""),
        lap_id: b.id, has_trace: true, era_id: 0, is_current: true, kind: kindOf(b),
      });
    }
    const recent = [...laps].sort((a, b) => (a.driven_at < b.driven_at ? 1 : -1)).slice(0, 400);
    return { pb, recent, resets: [], legacy: false };
  }

  const Live = {
    async overview() {
      const recentP = api("v_laps?select=*&order=driven_at.desc&limit=400");
      try {
        const [pb, resets] = await Promise.all([
          state.era ? api(`v_pb_archive?select=*&archived_by=eq.${state.era}`) : api("v_pb?select=*&is_current=is.true"),
          api("resets?select=*&order=id.desc"),
        ]);
        const [pbQ, pbS] = await Promise.all([withQuali(pb).then(withF1), withSetups(pb)]);
        const sm = new Map(pbS.filter((p) => p.setup).map((p) => [p.lap_id, p.setup]));
        return { pb: pbQ.map((p) => (sm.has(p.lap_id) ? { ...p, setup: sm.get(p.lap_id) } : p)), recent: await recentP, resets, legacy: false };
      } catch (e) {
        if (state.era) throw e;
        // database non ancora aggiornato: viste di prima, niente telemetria / archivio / reset
        const [pb, best] = await Promise.all([api("v_personal_best?select=*"), api("v_best_laps?select=*")]);
        const bm = new Map(best.map((b) => [comboKey(b), b]));
        const merged = pb.map((p) => {
          const b = bm.get(comboKey(p)) || {};
          return { ...b, ...p, lap_id: b.id, has_trace: false, era_id: 0, kind: "pace" };
        });
        return { pb: merged, recent: await recentP, resets: [], legacy: true };
      }
    },
    history(r) {
      const kind = state.data.legacy ? "" : `&kind=eq.${r.kind}` + (state.data.hasWet ? `&wet=is.${r.wet}` : "");
      return api(`v_laps?select=lap_time,driven_at,valid&driver_id=eq.${r.driver_id}&track_id=eq.${r.track_id}&car_id=eq.${r.car_id}${kind}&valid=is.true&order=driven_at.asc&limit=1000`);
    },
    laps(r) {
      const era = state.data.legacy ? "" : `&era_id=eq.${r.era}`;
      return api(`v_laps?select=*&driver_id=eq.${r.driver_id}&track_id=eq.${r.track_id}&car_id=eq.${r.car_id}${era}&order=driven_at.desc&limit=5000`);
    },
    async trace(r) {
      const rows = await api(`lap_traces?select=lap_id,step_m,points,data&lap_id=eq.${r.lapId}`);
      if (!rows.length) throw new Error("telemetria mancante");
      return window.LMU_COMPARE.decode(rows[0]);
    },
    // usura gomme dei giri (id → 4 percentuali): manca nei giri vecchi
    async wear(ids) {
      const rows = await api(`v_laps?select=id,tyre_wear&id=in.(${ids.map(enc).join(",")})`);
      return new Map(rows.map((l) => [String(l.id), wearList(l)]));
    },
    async setup(r) {
      const rows = await api(`lap_setups?select=file_name,content&lap_id=eq.${r.lapId}`);
      if (!rows.length) throw new Error("setup mancante");
      return rows[0];
    },
    reset(body) {
      return rpc("reset_leaderboards", body);
    },
    deleteLap(body) {
      return rpc("delete_lap", body);
    },
    usage() {
      return rpc("db_usage", {});
    },
    purge(body) {
      return rpc("purge_laps", body);
    },
    async challenge(game) {
      const res = await rpc("weekly_challenge", { p_game: game });
      if (res?.current?.id) {
        try {
          const x = await api(`challenges?select=car_match&id=eq.${res.current.id}`);
          res.current.car_match = x[0]?.car_match || null;
        } catch { /* senza 012: vale il nome esatto */ }
      }
      return res;
    },
    // Giri degli ultimi giorni, solo le colonne che servono alla pagina Ultime sessioni (a blocchi di 1000)
    async feed(game) {
      const cols = "id,driver_id,nick,track_id,track,track_display,car_id,car,car_class,game,session_uid,session_type,lap_no,lap_time,valid,pit_lap,stint_lap,fuel_start,fuel_end,ve_start,ve_end,kind,coast_s,driven_at,has_trace";
      const since = new Date(Date.now() - FEED_DAYS * 86400000).toISOString();
      const out = [];
      for (let i = 0; i < 10; i++) {
        const rows = await api(`v_laps?select=${cols}&game=eq.${game}&driven_at=gte.${enc(since)}&order=driven_at.desc,id.desc&limit=1000&offset=${i * 1000}`);
        out.push(...rows);
        if (rows.length < 1000) break;
      }
      return out;
    },
    // Tutte le sfide con un vincitore: la tabella non si svuota mai (né reset né pulizia mensile)
    wins(game) {
      return api(`challenges?select=week_start,winner_driver,winner_nick&game=eq.${game}&winner_nick=not.is.null&order=week_start.desc`);
    },
    // Giri fatti per pilota e mese (014_contatori_per_sempre.sql): restano anche quando i giri si cancellano
    lapCounts(game) {
      return api(`lap_counts?select=driver_id,nick,month,laps&game=eq.${game}&order=month.desc`);
    },
  };

  let demoLaps = null;
  const Demo = {
    async overview() {
      demoLaps = demoLaps || window.LMU_DEMO.generate();
      const out = aggregate(demoLaps);
      out.pb.forEach((p) => { const s = gameOf(p) === "lmu" && window.LMU_DEMO.setupInfo(p); if (s) p.setup = s; });
      return out;
    },
    async history(r) {
      return demoLaps
        .filter((l) => l.valid && l.driver_id === r.driver_id && l.track_id === r.track_id && l.car_id === r.car_id && kindOf(l) === r.kind)
        .sort((a, b) => (a.driven_at < b.driven_at ? -1 : 1));
    },
    async laps(r) {
      return demoLaps
        .filter((l) => l.driver_id === r.driver_id && l.track_id === r.track_id && l.car_id === r.car_id)
        .sort((a, b) => (a.driven_at < b.driven_at ? 1 : -1));
    },
    async setup(r) {
      return window.LMU_DEMO.setupFile(r);
    },
    async trace(r) {
      return window.LMU_DEMO.trace({ track_id: r.track_id, driver_id: r.driver_id, car_id: r.car_id, length_m: r.lap.length, best: r.best });
    },
    async wear(ids) {
      return new Map((demoLaps || []).filter((l) => ids.includes(l.id)).map((l) => [String(l.id), wearList(l)]));
    },
    async reset() {
      return { ok: false, error: "demo" };
    },
    async deleteLap() {
      return { ok: false, error: "demo" };
    },
    async usage() {
      const MB = 1048576;
      return { used_bytes: 98 * MB, limit_bytes: 500 * MB, laps: 4210, traces: 180, laps_bytes: 9 * MB, traces_bytes: 61 * MB, month_purge: 2650 };
    },
    async purge() {
      return { ok: false, error: "demo" };
    },
    // sfida finta: pista e auto scelte dalla settimana dell'anno, tempi inventati dai giri migliori della demo
    async challenge(game) {
      const rows = aggregate(demoLaps.filter((l) => gameOf(l) === game)).pb;
      if (!rows.length) return { ok: true };
      const mon = new Date(); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
      const wk = Math.floor(mon.getTime() / 604800000);
      const a = rows[wk % rows.length], b = rows[(wk * 7 + 3) % rows.length];
      const lead = [...new Map(rows.filter((x) => x.track_id === a.track_id).map((x) => [x.driver_id, x])).values()]
        .map((x, i) => ({ nick: x.nick, driver_id: x.driver_id, lap_time: Math.round(num(x.best_lap) * (1.004 + ((i * 37) % 11) / 1000) * 1000) / 1000 }))
        .sort((x, y) => x.lap_time - y.lap_time).slice(0, 6);
      const day = 86400000;
      return {
        ok: true,
        current: { id: wk, week_start: mon.toLocaleDateString("sv-SE"), ends_at: new Date(mon.getTime() + 7 * day).toISOString(), track_id: a.track_id, track: a.track_display, length_m: a.length_m, car_id: a.car_id, car: a.car, car_class: a.car_class, game, leaders: lead.slice(1) },
        previous: { id: wk - 1, week_start: new Date(mon.getTime() - 7 * day).toLocaleDateString("sv-SE"), track: b.track_display, car: b.car, car_class: b.car_class, game, winner_nick: b.nick, winner_time: num(b.best_lap) },
        demo: true,
      };
    },
    async feed(game) {
      return demoLaps.filter((l) => gameOf(l) === game);
    },
    // le ultime 6 settimane, con la stessa regola del vincitore "della settimana scorsa" qui sopra
    async wins(game) {
      const rows = aggregate(demoLaps.filter((l) => gameOf(l) === game)).pb;
      if (!rows.length) return [];
      const mon = new Date(); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
      const wk = Math.floor(mon.getTime() / 604800000);
      return [0, 1, 2, 3, 4, 5].map((i) => {
        const b = rows[((wk - i) * 7 + 3) % rows.length];
        return { week_start: new Date(mon.getTime() - (i + 1) * 604800000).toLocaleDateString("sv-SE"), winner_driver: b.driver_id, winner_nick: b.nick };
      });
    },
    async lapCounts(game) {
      const out = new Map();
      for (const l of demoLaps.filter((x) => gameOf(x) === game)) {
        const month = lapMonth(l.driven_at), k = l.driver_id + month;
        if (!out.has(k)) out.set(k, { driver_id: l.driver_id, nick: l.nick, month, laps: 0 });
        out.get(k).laps++;
      }
      return [...out.values()];
    },
  };
  const source = () => (state.mode === "demo" ? Demo : Live);

  function build(raw) {
    const game = state.game;
    const mine = (x) => gameOf(x) === game;
    const pb = raw.pb.filter(mine), recent = raw.recent.filter(mine), resets = (raw.resets || []).filter(mine), legacy = raw.legacy;
    const rows = pb.map((p) => {
      const key = rowKey(p);
      const kind = kindOf(p);
      const lap = p;
      return {
        key,
        driver_id: p.driver_id, nick: p.nick,
        track_id: p.track_id, track: p.track_display,
        car_id: p.car_id, car: p.car, cls: clsOf(p), rawCls: p.car_class, game,
        best: num(p.best_lap),
        pbS: [num(p.best_s1), num(p.best_s2), num(p.best_s3)],
        theo: num(p.theoretical),
        laps: p.valid_laps, last: p.last_driven,
        era: p.era_id ?? 0, lapId: p.lap_id, hasTrace: !!p.has_trace, kind, setup: p.setup || null, wet: isWet(p),
        quali: kind === "quali" ? qualiInfo(p) || { session: true } : null,
        lap: {
          s: [num(lap.s1), num(lap.s2), num(lap.s3)],
          fuel: num(lap.fuel_start), fuelCap: num(lap.fuel_capacity), ve: num(lap.ve_start), tyre: lap.tyre_front,
          ers: [num(lap.ers_start), num(lap.ers_harvested), num(lap.ers_deployed)], overtake: num(lap.overtake_s),
          aero: num(lap.aero_straight_s), tyreAge: lap.tyre_age, weather: lap.weather,
          trackTemp: num(lap.track_temp), airTemp: num(lap.air_temp), grip: lap.grip_level,
          session: lap.session_type, online: lap.online, version: lap.game_version,
          when: lap.driven_at, length: num(lap.length_m),
        },
      };
    });

    const tracks = new Map();
    for (const r of rows) {
      if (!tracks.has(r.track_id)) tracks.set(r.track_id, { id: r.track_id, name: r.track, length: r.lap.length, rows: [], last: "" });
      const t = tracks.get(r.track_id);
      t.rows.push(r);
      if (r.last > t.last) t.last = r.last;
      if (!t.length && r.lap.length) t.length = r.lap.length;
    }
    const trackList = [...tracks.values()].sort((a, b) => (a.last < b.last ? 1 : -1));
    const maxLen = Math.max(...trackList.map((t) => t.length || 0), 1);
    return { game, rows, tracks: trackList, maxLen, recent, resets, legacy: !!legacy, hasWet: pb.some((p) => typeof p.wet === "boolean"), byKey: new Map(rows.map((r) => [r.key, r])) };
  }

  // ---------------------------------------------------------------- live
  // Ogni pochi secondi chiede solo i giri con id più alto dell'ultimo visto: se non c'è niente
  // di nuovo la risposta è "[]". Quando arriva un giro scarica solo i record toccati da quel giro.
  const LIVE_POLL_MS = 4000;
  const FULL_RELOAD_MS = 5 * 60000;   // ricarica completa di sicurezza (telemetrie, ban, reset)
  const ON_TRACK_MS = 6 * 60000;      // "in pista" se ha chiuso un giro negli ultimi 6 minuti
  const MOVE_SHOW_MS = 3 * 60000;     // per quanto restano le frecce delle posizioni
  const FLASH_MS = 8000;              // evidenziazione della riga appena migliorata
  let lastFull = 0;
  let polling = false;

  async function pollLive() {
    if (polling || state.mode !== "live" || state.era || state.view || !state.raw || state.raw.legacy) return;
    if (document.visibilityState !== "visible") return;
    if (Date.now() - lastFull > FULL_RELOAD_MS) return load(true);
    polling = true;
    try {
      const raw = state.raw;
      const lastId = raw.recent.reduce((m, l) => Math.max(m, l.id || 0), 0);
      const fresh = await api(`v_laps?select=*&id=gt.${lastId}&order=id.asc&limit=200`);
      if (!fresh.length || state.raw !== raw || state.era || state.view) return;
      const now = Date.now();
      for (const l of fresh) state.seenAt.set(l.id, now);
      const combos = [...new Map(fresh.filter((l) => l.valid).map((l) => [comboKey(l), l])).values()];
      if (combos.length) {
        const or = combos.map((l) => `and(driver_id.eq.${l.driver_id},track_id.eq.${l.track_id},car_id.eq.${l.car_id})`).join(",");
        const pbs = await withF1(await withQuali(await api(`v_pb?select=*&is_current=is.true&or=(${or})`)));
        const byKey = new Map(raw.pb.map((p) => [rowKey(p), p]));
        for (const p of pbs) byKey.set(rowKey(p), p);
        raw.pb = [...byKey.values()];
      }
      raw.recent = [...fresh.reverse(), ...raw.recent].slice(0, 400);
      applyData(raw, true);
      if (state.totals[state.game]) loadTotals(state.game);
    } catch {
      /* rete assente: riprova al giro successivo */
    } finally {
      polling = false;
    }
  }

  // Confronta la classifica di prima con quella nuova, con i filtri che sta usando chi guarda
  function markMoves(prev, next) {
    const now = Date.now();
    const id = (r) => (state.perDriver ? r.driver_id : r.key);
    for (const t of next.tracks) {
      const old = prev.tracks.find((x) => x.id === t.id);
      if (!old) continue;
      const before = new Map(boardRows(old).map((r, i) => [id(r), { pos: i, best: r.best }]));
      boardRows(t).forEach((r, i) => {
        const b = before.get(id(r));
        if (!b) state.moves.set(r.key, { gain: null, at: now });
        else if (r.best < b.best - 0.0005) state.moves.set(r.key, { gain: b.pos - i, at: now });
      });
    }
    for (const [k, m] of state.moves) if (now - m.at > MOVE_SHOW_MS) state.moves.delete(k);
  }

  // Pilota -> ultimo giro, per chi ha girato negli ultimi minuti
  function onTrackNow() {
    const res = new Map();
    if (state.mode !== "live" || state.era || !state.data) return res;
    const now = Date.now();
    for (const l of state.data.recent) {
      if (res.has(l.driver_id)) continue;
      let at = new Date(l.driven_at).getTime();
      if (at > now + 60000) at = 0; // orologio del PC avanti: non ci si fida
      at = Math.max(at, state.seenAt.get(l.id) || 0);
      if (now - at < ON_TRACK_MS) res.set(l.driver_id, l);
    }
    return res;
  }

  // ---------------------------------------------------------------- posizioni guadagnate/perse
  // Il browser ricorda, per ogni classifica (pista + tipo), i giri migliori visti l'ultima volta e
  // quelli di prima dell'ultimo cambiamento. Le frecce confrontano con la classifica di PRIMA
  // DELL'ULTIMO CAMBIAMENTO: restano finché quella classifica non cambia di nuovo, anche se la si
  // guarda spesso (prima confrontavano con l'ultima visita e si vedevano una volta sola).
  const POS_KEY = "lmu-pos";
  const boardOf = (r) => `${r.track_id}|${r.kind}`;

  const posKey = () => POS_KEY + (isF1() ? "-f1" : "");
  function readPos() {
    try { return JSON.parse(localStorage.getItem(posKey()) || "null"); } catch { return null; }
  }
  function writePos(v) {
    try { localStorage.setItem(posKey(), JSON.stringify(v)); } catch { /* non importa */ }
  }
  function boardsOf(rows) {
    const out = {};
    for (const r of rows) (out[boardOf(r)] ||= {})[r.key] = r.best;
    return out;
  }
  function sameBoard(a, b) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => b[k] != null && Math.abs(a[k] - b[k]) < 0.0005);
  }
  // Dal formato di prima (una foto unica di tutte le piste) a una foto per classifica
  function migratePos(old, resetId, rows) {
    const s = { v: 2, reset: resetId, seen: {}, base: {} };
    if (!old || old.reset !== resetId) return s;
    for (const r of rows) {
      const b = boardOf(r);
      const seen = old.seen?.best?.[r.key];
      const base = old.base?.best?.[r.key];
      if (seen != null) (s.seen[b] ||= {})[r.key] = seen;
      if (base != null) ((s.base[b] ||= { at: old.base.at, best: {} }).best)[r.key] = base;
    }
    return s;
  }

  function updateBaseline(raw) {
    state.base = null;
    if (state.era) return;
    if (state.mode === "demo") {
      // la demo finge che l'ultimo cambiamento sia arrivato con l'ultimo quarto dei giri
      const mineLaps = demoLaps.filter((l) => gameOf(l) === state.game);
      const dates = mineLaps.map((l) => l.driven_at).sort();
      const cut = dates[Math.floor(dates.length * 0.75)];
      const old = build(aggregate(mineLaps.filter((l) => l.driven_at < cut)));
      state.base = {};
      for (const [b, best] of Object.entries(boardsOf(old.rows))) state.base[b] = { at: Date.parse(cut), best };
      return;
    }
    const resetId = raw.resets?.[0]?.id ?? 0;
    const now = Date.now();
    let s = readPos();
    if (!s || s.v !== 2 || s.reset !== resetId) s = migratePos(s, resetId, state.data.rows); // dopo un reset si riparte da zero
    for (const [b, best] of Object.entries(boardsOf(state.data.rows))) {
      const prev = s.seen[b];
      if (prev && !sameBoard(prev, best)) s.base[b] = { at: now, best: prev }; // la classifica è cambiata
      s.seen[b] = best;
    }
    writePos(s);
    state.base = s.base;
  }
  const baseFor = (track) => state.base?.[`${track.id}|${state.kind}`] || null;

  // Posizione di ogni riga (pilota o pilota+auto, come la classifica) nella classifica di allora
  function basePositions(track) {
    const b = baseFor(track);
    if (!b) return null;
    const base = b.best;
    let rows = byWet(track.rows.filter((r) => r.kind === state.kind && inFilter(r) && base[r.key] != null), (r) => base[r.key])
      .map((r) => ({ id: state.perDriver ? r.driver_id : r.key, best: base[r.key] }));
    if (state.perDriver) {
      const by = new Map();
      for (const r of rows) if (!by.has(r.id) || r.best < by.get(r.id).best) by.set(r.id, r);
      rows = [...by.values()];
    }
    rows.sort((a, b) => a.best - b.best);
    const m = new Map(rows.map((r, i) => [r.id, i]));
    m.at = b.at;
    return m;
  }

  function moveHtml(r, pos, before) {
    if (!before) return "";
    const when = new Date(before.at).toLocaleString("it-IT", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
    const was = before.get(state.perDriver ? r.driver_id : r.key);
    if (was == null) return `<span class="move new" title="Nuovo in classifica rispetto a prima del cambiamento del ${when}">NEW</span>`;
    const d = was - pos;
    if (!d) return "";
    const n = Math.abs(d);
    return d > 0
      ? `<span class="move up" title="${n} posizion${n === 1 ? "e guadagnata" : "i guadagnate"} rispetto a prima del cambiamento del ${when}">▲${n}</span>`
      : `<span class="move down" title="${n} posizion${n === 1 ? "e persa" : "i perse"} rispetto a prima del cambiamento del ${when}">▼${n}</span>`;
  }

  // ---------------------------------------------------------------- classifica
  // Righe che passano i filtri: classe scelta e, se aperta dalla sfida, solo quell'auto (con l'anno)
  function inFilter(r) {
    if (state.cls !== "all" && r.cls !== state.cls) return false;
    const f = state.carFilter;
    return !f || f.game !== state.game || (f.re.test(r.car) && (!f.cls || r.rawCls === f.cls));
  }
  // Asciutto / Bagnato / Tutti. Con Tutti per ogni pilota + auto vale il migliore dei due giri,
  // con i settori migliori e i giri di tutti e due (bestOf: per le posizioni di prima del cambiamento).
  function byWet(rows, bestOf = (r) => r.best) {
    if (state.wet !== "all") return rows.filter((r) => r.wet === (state.wet === "wet"));
    const by = new Map();
    for (const r of rows) {
      const k = r.driver_id + "|" + r.car_id;
      const o = by.get(k);
      if (!o) { by.set(k, r); continue; }
      const [a, b] = bestOf(r) < bestOf(o) ? [r, o] : [o, r];
      const pbS = a.pbS.map((s, i) => (s == null ? b.pbS[i] : b.pbS[i] == null ? s : Math.min(s, b.pbS[i])));
      by.set(k, { ...a, pbS, theo: pbS.every((s) => s != null) ? pbS[0] + pbS[1] + pbS[2] : a.theo, laps: (a.laps || 0) + (b.laps || 0), last: a.last > b.last ? a.last : b.last });
    }
    return [...by.values()];
  }
  function boardRows(track) {
    let rows = byWet(track.rows.filter((r) => r.kind === state.kind && inFilter(r)));
    if (state.perDriver) {
      const byDriver = new Map();
      for (const r of rows) {
        const cur = byDriver.get(r.driver_id);
        if (!cur || r.best < cur.best) byDriver.set(r.driver_id, r);
      }
      rows = [...byDriver.values()];
    }
    return rows.sort((a, b) => a.best - b.best);
  }

  function renderBoard() {
    const d = state.data;
    if (!d.tracks.length) return renderEmpty();

    if (state.cls !== "all" && isTeam(state.cls) !== isF1()) state.cls = "all"; // classe dell'altro gioco
    let track = d.tracks.find((t) => t.id === state.trackId) || d.tracks[0];
    state.trackId = track.id;
    const carF = state.carFilter && state.carFilter.game === state.game ? state.carFilter : null;
    const rows = boardRows(track);
    if (!rows.find((r) => r.key === state.selKey)) state.selKey = rows[0]?.key ?? null;

    const leader = rows[0];
    const bestSec = [0, 1, 2].map((i) => Math.min(...rows.map((r) => r.pbS[i] ?? Infinity)));
    const groupIdeal = bestSec.every(isFinite) ? bestSec.reduce((a, b) => a + b, 0) : null;
    const totalLaps = rows.reduce((a, r) => a + (r.laps || 0), 0);
    const classesHere = new Set(track.rows.map((r) => r.cls));
    // Le 6 categorie fisse, più eventuali altre (es. LMGTE) solo se presenti nei dati
    // Nella F1: le squadre che hanno girato, in ordine di nome
    const extra = [...new Set(d.rows.map((r) => r.cls))].filter((c) => !CLASSES.includes(c));
    const clsList = isF1() ? extra.sort((a, b) => a.localeCompare(b, "it")) : [...CLASSES, ...extra];
    const live = onTrackNow();
    const liveHere = [...live.values()].filter((l) => l.track_id === track.id);

    const trackCards = d.tracks.map((t) => {
      const tr = byWet(t.rows.filter((r) => r.kind === state.kind && inFilter(r)));
      const rec = tr.reduce((a, r) => (!a || r.best < a.best ? r : a), null);
      const drivers = new Set(t.rows.map((r) => r.driver_id)).size;
      const nOn = [...live.values()].filter((l) => l.track_id === t.id).length;
      return `
        <button class="track-card ${t.id === track.id ? "active" : ""}" data-track="${esc(t.id)}">
          <div class="t-name" title="${esc(t.name)}">${esc(t.name)}</div>
          <div class="len-bar"><i style="width:${Math.round(((t.length || 0) / d.maxLen) * 100)}%"></i></div>
          <div class="t-meta"><span>${km(t.length)}</span>${nOn ? `<span class="on-track">${nOn} in pista</span>` : `<span>${drivers} pilot${drivers === 1 ? "a" : "i"}</span>`}</div>
          <div class="t-meta"><span class="t-rec">${rec ? fmtLap(rec.best) : "—"}</span><span>${rec ? esc(rec.nick) : ""}</span></div>
        </button>`;
    }).join("");

    const clsButtons = [["all", "Tutte"], ...clsList.map((c) => [c, clsLabel(c)])]
      .map(([v, label]) => `<button data-cls="${esc(v)}" class="${state.cls === v ? "active" : ""}" ${v !== "all" && !classesHere.has(v) ? "disabled title='Nessun tempo su questa pista'" : ""}>${v !== "all" ? `<span class="dot ${isTeam(v) ? "TEAM" : v}"${clsStyle(v)}></span>` : ""}${esc(label)}</button>`)
      .join("");

    // Il viola va sul settore più veloce tra quelli mostrati (giri migliori): il miglior settore
    // assoluto (bestSec) può venire da un altro giro e allora non comparirebbe mai in tabella.
    const shownBest = [0, 1, 2].map((i) => Math.min(...rows.map((r) => r.lap.s[i] ?? Infinity)));
    const me = state.me[state.game] || null;
    const before = baseFor(track) ? basePositions(track) : null;
    const body = rows.map((r, i) => {
      const gap = i === 0 ? null : r.best - leader.best;
      const secs = r.lap.s.map((s, si) => {
        let c = "";
        if (s != null && Math.abs(s - shownBest[si]) < 0.0005) c = "purple";
        else if (s != null && r.pbS[si] != null && Math.abs(s - r.pbS[si]) < 0.0005) c = "green";
        return `<td class="r col-sec"><span class="sec ${c}">${fmtSec(s)}</span></td>`;
      }).join("");
      const mv = state.moves.get(r.key);
      const flash = mv && Date.now() - mv.at < FLASH_MS ? "flash" : "";
      const onT = live.get(r.driver_id);
      const dot = onT && onT.track_id === r.track_id ? `<span class="live-dot" title="In pista ora · ${esc(onT.car)}"></span>` : "";
      const isMe = r.driver_id === me;
      return `
        <tr data-key="${esc(r.key)}" class="${r.key === state.selKey ? "sel" : ""} ${flash} ${isMe ? "me" : ""}">
          <td class="pos ${i < 3 ? "p" + (i + 1) : ""}">${i + 1}</td>
          <td><div class="driver"><span class="cls-bar ${isTeam(r.cls) ? "TEAM" : esc(r.cls)}"${clsStyle(r.cls)}></span><div style="min-width:0">
            <div class="nick">${esc(r.nick)}${isMe ? `<span class="me-tag">TU</span>` : ""}${moveHtml(r, i, before)}${dot}</div><div class="car">${esc(r.car)}</div></div></div></td>
          <td class="r"><span class="time-c">${r.setup ? `<button class="setup-dl" data-setup="${esc(r.key)}" title="Scarica l'ultimo setup salvato da ${esc(r.nick)} per questa pista e auto: ${esc(r.setup.file_name)}${r.setup.saved_at ? ` · salvato il ${new Date(r.setup.saved_at).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })}` : ""}" aria-label="Scarica il setup">${SETUP_ICON}</button>` : ""}${wetMark(r.wet && state.wet !== "wet")}<span class="time">${fmtLap(r.best)}</span></span></td>
          <td class="r"><span class="gap">${i === 0 ? "" : fmtGap(gap)}</span></td>
          ${secs}
          <td class="r col-ideal"><span class="ideal">${fmtLap(r.theo)}</span></td>
          <td class="r col-laps"><span class="gap">${r.laps}</span></td>
          <td class="r col-when"><span class="gap">${ago(r.last)}</span></td>
        </tr>`;
    }).join("");

    // la pagina si ridisegna da sola quando arriva un giro: non perdere lo scorrimento delle piste
    const prevScroll = $app.querySelector(".tracks")?.scrollLeft || 0;
    $app.innerHTML = `
      <div id="chBanner"></div>
      <div class="tracks-head">
        <div class="section-label">Piste</div>
        <select id="trackPick" aria-label="Scegli la pista">${[...d.tracks].sort((a, b) => a.name.localeCompare(b.name, "it"))
          .map((t) => `<option value="${esc(t.id)}" ${t.id === track.id ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>
      </div>
      <div class="tracks-wrap">
        <button class="tr-arrow l" data-dir="-1" aria-label="Piste precedenti">‹</button>
        <div class="tracks">${trackCards}</div>
        <button class="tr-arrow r" data-dir="1" aria-label="Piste successive">›</button>
      </div>

      <div class="filters">
        <div class="seg" id="cls">${clsButtons}</div>
        ${carF ? `<span class="car-filter" title="Classifica della pista con solo l'auto della sfida della settimana">Solo <b>${esc(carF.name)}</b><button id="carFilterX" aria-label="Togli il filtro" title="Torna alla classifica di tutte le auto">×</button></span>` : ""}
        ${wetSegHtml(track)}
        <label class="switch"><input type="checkbox" id="perDriver" ${state.perDriver ? "checked" : ""}>Solo la miglior auto di ogni pilota</label>
        ${eraSelectHtml()}
        ${meSelectHtml()}
      </div>

      <section class="hero">
        <div>
          <div class="section-label" style="margin:0 0 4px">${state.era ? `<span class="badge arch">ARCHIVIO</span> ` : ""}${carF ? "Sfida della settimana · " + esc(carF.name) : state.cls === "all" ? (isF1() ? "Tutte le squadre" : "Tutte le classi") : esc(clsLabel(state.cls))}</div>
          <h1>${esc(track.name)}</h1>
          <div class="h-sub">${km(track.length)} · ${rows.length} in classifica · ${totalLaps} giri validi</div>
          ${liveHere.length ? `<div class="h-live"><span class="live-dot"></span>In pista ora: ${liveHere.map((l) => esc(l.nick)).join(", ")}</div>` : ""}
        </div>
        <div class="stat"><div class="k">Record</div><div class="v">${leader ? fmtLap(leader.best) : "—"}</div><div class="d">${leader ? esc(leader.nick) + " · " + esc(leader.car) : ""}</div></div>
        <div class="stat"><div class="k">Ideale del gruppo</div><div class="v purple">${fmtLap(groupIdeal)}</div><div class="d">migliori settori di tutti</div></div>
        <div class="stat"><div class="k">Ultima attività</div><div class="v" style="font-size:18px">${track.last ? ago(track.last) : "—"}</div><div class="d">${track.last ? new Date(track.last).toLocaleString("it-IT", { dateStyle: "medium", timeStyle: "short" }) : ""}</div></div>
      </section>

      <div class="grid">
        <div class="panel">
          <div class="panel-head"><div class="ph-left"><h2>Classifica</h2>${kindSegHtml(track)}</div><span class="hint"><span class="sec purple">viola</span> = settore migliore · <span class="sec green">verde</span> = record personale${baseFor(track) ? ` · <span class="move up">▲</span><span class="move down" style="margin-left:2px">▼</span> = posizioni guadagnate/perse con l'ultimo cambiamento` : ""}</span></div>
          ${rows.length ? `
          <div style="overflow-x:auto">
          <table class="board">
            <thead><tr>
              <th>#</th><th>Pilota</th><th class="r">Tempo</th><th class="r">Distacco</th>
              <th class="r col-sec">S1</th><th class="r col-sec">S2</th><th class="r col-sec">S3</th>
              <th class="r col-ideal">Ideale</th><th class="r col-laps">Giri</th><th class="r col-when">Quando</th>
            </tr></thead>
            <tbody>${body}</tbody>
          </table></div>` : `<div class="empty" style="padding:40px">Nessun giro ${{ quali: "da qualifica", lico: "in lift and coast" }[state.kind] || "di passo"}${{ dry: " all'asciutto", wet: " sul bagnato" }[state.wet] || ""}${carF ? " con questa auto" : state.cls === "all" ? "" : isF1() ? " con questa squadra" : " in questa classe"} su questa pista.</div>`}
        </div>
        <div class="side">
          <div class="panel" id="detail">${renderDetailHtml(rows, leader)}</div>
          <div class="panel" id="challenge" hidden></div>
        </div>
      </div>`;

    const $tracks = $app.querySelector(".tracks");
    if ($tracks) $tracks.scrollLeft = prevScroll;
    bindBoard(rows, leader);
    loadHistory();
    if (state.challenge[state.game] === undefined && !state.challengeLoading?.[state.game]) {
      (state.challengeLoading ||= {})[state.game] = true;
      loadChallenge(state.game).finally(() => { state.challengeLoading[state.game] = false; });
    }
    fillChallenge();
  }

  // Asciutto / Bagnato / Tutti, con quanti sono in ciascuna (con i filtri attuali)
  function wetSegHtml(track) {
    const SUN = `<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="3" fill="currentColor"/><path stroke="currentColor" stroke-width="1.4" d="M6 0v2M6 10v2M0 6h2M10 6h2M1.8 1.8l1.4 1.4M8.8 8.8l1.4 1.4M1.8 10.2l1.4-1.4M8.8 3.2l1.4-1.4"/></svg>`;
    const DROP = `<svg viewBox="0 0 12 15" aria-hidden="true"><path fill="currentColor" d="M6 0C6 0 0 7 0 10a6 5 0 0 0 12 0C12 7 6 0 6 0z"/></svg>`;
    const tip = { dry: "Solo i giri con gomme da asciutto", wet: "Solo i giri con gomme da pioggia", all: "Il giro migliore di ognuno, asciutto o bagnato (la gomma blu segna quelli sul bagnato)" };
    const was = state.wet;
    const count = (w) => {
      state.wet = w;
      const rows = byWet(track.rows.filter((r) => r.kind === state.kind && inFilter(r)));
      state.wet = was;
      return state.perDriver ? new Set(rows.map((r) => r.driver_id)).size : rows.length;
    };
    return `<div class="seg wet" id="wet">${Object.entries(WETS).map(([w, label]) => {
      const n = count(w);
      return `<button data-wet="${w}" class="${state.wet === w ? "active" : ""}" title="${tip[w]}" ${w === "wet" && !n && state.wet !== "wet" ? "disabled" : ""}>${{ dry: SUN, wet: DROP }[w] || ""}${label} <span class="n">${n}</span></button>`;
    }).join("")}</div>`;
  }

  // "Sono io": il proprio nome si colora in classifica (scelto su questo PC o telefono, per gioco)
  function meSelectHtml() {
    const me = state.me[state.game] || "";
    const drivers = [...new Map(state.data.rows.map((r) => [r.driver_id, r.nick])).entries()].sort((a, b) => a[1].localeCompare(b[1], "it"));
    if (me && !drivers.some(([id]) => id === me)) drivers.push([me, "(non in classifica)"]);
    return `<label class="me-pick" title="Il tuo nome si colora in classifica. Resta su questo PC o telefono">Sono io:
      <select id="mePick"><option value="">—</option>${drivers.map(([id, nick]) => `<option value="${esc(id)}" ${id === me ? "selected" : ""}>${esc(nick)}</option>`).join("")}</select></label>`;
  }

  // Scelta tra classifica passo e qualifica, con quanti sono in ciascuna (con i filtri attuali)
  function kindSegHtml(track) {
    const count = (k) => {
      const rows = byWet(track.rows.filter((r) => r.kind === k && inFilter(r)));
      return state.perDriver ? new Set(rows.map((r) => r.driver_id)).size : rows.length;
    };
    const tip = isF1() ? {
      pace: "Giri di prova e di gara con la benzina normale",
      quali: "Giri in qualifica e in Time Trial, e giri di prova appena usciti dai box con benzina per 6 giri o meno",
    } : {
      pace: "Giri di prova e di gara con il carburante normale",
      quali: "Giri in qualifica, e giri di prova appena usciti dai box con carburante per 6 giri o meno",
      lico: "Lift and coast: giri con consumo sotto il normale e più piede alzato del solito (tracker aggiornato)",
    };
    return `<div class="seg kind" id="kind">${Object.entries(kindsHere()).map(([k, label]) =>
      `<button data-kind="${k}" class="${state.kind === k ? "active" : ""}" title="${tip[k]}">${label} <span class="n">${count(k)}</span></button>`).join("")}</div>`;
  }

  function renderDetailHtml(rows, leader) {
    const r = rows.find((x) => x.key === state.selKey);
    if (!r) return `<div class="empty" style="padding:40px">Seleziona un pilota</div>`;
    const isLeader = r === leader;
    const deltas = r.lap.s.map((s, i) => (s != null && leader.lap.s[i] != null ? s - leader.lap.s[i] : null));
    const maxAbs = Math.max(0.25, ...deltas.filter((x) => x != null).map(Math.abs));
    const potential = r.best != null && r.theo != null ? r.best - r.theo : null;

    const sectorRows = deltas.map((d, i) => {
      const w = d == null ? 0 : Math.min(50, (Math.abs(d) / maxAbs) * 50);
      const cls = d == null ? "" : Math.abs(d) < 0.0005 ? "zero" : d > 0 ? "slow" : "fast";
      return `
        <div class="sector-row">
          <span class="s-n">S${i + 1}</span>
          <div class="delta-track">${cls === "slow" || cls === "fast" ? `<i class="${cls}" style="width:${w}%"></i>` : ""}</div>
          <span class="delta-val ${cls}">${isLeader ? fmtSec(r.lap.s[i]) : d == null ? "—" : fmtGap(d)}</span>
        </div>`;
    }).join("");

    const lap = r.lap;
    const f1 = r.game === "f1_25";
    const fuelMax = f1 ? lap.fuelCap || 110 : 100;
    const chips = [
      lap.tyre && `<span class="chip">Gomme <b>${esc(lap.tyre)}</b></span>`,
      lap.tyreAge != null && `<span class="chip">Gomme di <b>${lap.tyreAge} ${lap.tyreAge === 1 ? "giro" : "giri"}</b></span>`,
      lap.weather != null && `<span class="chip">Meteo <b>${WEATHER_IT[lap.weather] ?? lap.weather}</b></span>`,
      lap.trackTemp != null && `<span class="chip">Pista <b>${Math.round(lap.trackTemp)}°C</b></span>`,
      lap.airTemp != null && `<span class="chip">Aria <b>${Math.round(lap.airTemp)}°C</b></span>`,
      lap.grip != null && `<span class="chip">Grip <b>${GRIP_IT[lap.grip] ?? lap.grip}</b></span>`,
      lap.session && `<span class="chip">${esc(SESSION_IT[lap.session] || lap.session)}${lap.online ? " · online" : ""}</span>`,
      lap.when && `<span class="chip">${new Date(lap.when).toLocaleDateString("it-IT", { day: "2-digit", month: "short", year: "numeric" })}</span>`,
    ].filter(Boolean).join("");

    return `
      <div class="panel-head"><h2>Dettaglio</h2>${clsBadge(r.cls)}</div>
      <div class="detail">
        <div class="d-head">
          <div><div class="nick">${esc(r.nick)}</div><div class="car">${esc(r.car)}</div></div>
          <div class="d-time"><span class="time">${qualiBadge(r.quali)}${r.kind === "lico" ? licoBadge({ kind: "lico" }) : ""}${wetMark(r.wet)}${fmtLap(r.best)}</span><span class="gap">${isLeader ? "Record della pista" : fmtGap(r.best - leader.best) + " dal primo"}</span></div>
        </div>
        ${detailActionsHtml(r)}

        <div>
          <div class="sub-label"><span>${isLeader ? "Settori del giro record" : "Settori rispetto al primo"}</span><span>${isLeader ? "" : esc(leader.nick)}</span></div>
          ${sectorRows}
        </div>

        <div class="ideal-box">
          <div class="mini"><div class="k">Giro ideale</div><div class="v accent">${fmtLap(r.theo)}</div></div>
          <div class="mini"><div class="k">Potenziale</div><div class="v">${potential == null ? "—" : potential < 0.0005 ? "0.000" : "−" + potential.toFixed(3)}</div></div>
        </div>

        <div class="fuel">
          <div class="sub-label"><span>Al momento del giro migliore</span></div>
          <div class="gauge-row"><span>Benzina</span><div class="gauge"><i style="width:${lap.fuel == null ? 0 : Math.min(100, (lap.fuel / fuelMax) * 100)}%"></i></div><b>${lap.fuel == null ? "—" : lap.fuel.toFixed(1) + (f1 ? " kg" : " L")}</b></div>
          ${lap.ve ? `<div class="gauge-row"><span>Energia</span><div class="gauge ve"><i style="width:${Math.min(100, lap.ve * 100)}%"></i></div><b>${pct(lap.ve)}</b></div>` : ""}
          ${f1 ? f1EnergyHtml(lap) : ""}
          <div class="chips" style="margin-top:6px">${chips}</div>
        </div>

        <div>
          <div class="sub-label"><span>Progressi</span><span id="histInfo"></span></div>
          <div id="chart"><div class="loading" style="padding:30px"><div class="spinner"></div></div></div>
        </div>
      </div>`;
  }

  // Batteria del giro migliore F1: carica a inizio giro, recuperata e usata nel giro, sorpasso, aerodinamica
  function f1EnergyHtml(lap) {
    const [start, harv, dep] = lap.ers;
    if (start == null && harv == null && dep == null && lap.overtake == null) return "";
    const max = Math.max(harv || 0, dep || 0, 0.1);
    const bar = (label, v, cls, tip) => `<div class="gauge-row" title="${tip}"><span>${label}</span><div class="gauge ${cls}"><i style="width:${v == null ? 0 : Math.min(100, (v / max) * 100)}%"></i></div><b>${mj(v)}</b></div>`;
    return `<div class="sub-label" style="margin-top:8px"><span>Batteria nel giro</span><span>${start == null ? "" : "a inizio giro " + mj(start)}</span></div>
      ${bar("Recuperata", harv, "ers-in", "Energia recuperata in frenata e dal motore nel giro")}
      ${bar("Usata", dep, "ers-out", "Energia della batteria usata per spingere nel giro")}
      <div class="chips" style="margin-top:6px">
        ${lap.overtake != null ? `<span class="chip" title="Secondi con il sorpasso (Overtake Mode) attivo">Sorpasso <b>${lap.overtake.toFixed(1)} s</b></span>` : ""}
        ${lap.aero != null ? `<span class="chip" title="Secondi con l'aerodinamica attiva in modalità rettilineo">Aero rettilineo <b>${lap.aero.toFixed(1)} s</b></span>` : ""}
      </div>`;
  }

  async function loadHistory() {
    const r = state.data.byKey.get(state.selKey);
    const $chart = document.getElementById("chart");
    if (!r || !$chart) return;
    let laps = state.history.get(r.key);
    if (!laps) {
      try {
        laps = await source().history(r);
        state.history.set(r.key, laps);
      } catch {
        $chart.innerHTML = `<div class="hint" style="color:var(--faint)">Storico non disponibile</div>`;
        return;
      }
    }
    if (state.selKey !== r.key) return; // nel frattempo è stato selezionato un altro
    $chart.innerHTML = chartSvg(laps.map((l) => ({ t: num(l.lap_time), at: new Date(l.driven_at).getTime() })));
    const info = document.getElementById("histInfo");
    if (info) info.textContent = `${laps.length} giri validi`;
  }

  function chartSvg(points) {
    if (points.length < 2) return `<div class="hint" style="color:var(--faint);font-size:13px">Servono almeno 2 giri per il grafico</div>`;
    const W = 340, H = 150, L = 46, R = 8, T = 10, B = 22;
    const ts = points.map((p) => p.t);
    const minT = Math.min(...ts);
    const p90 = [...ts].sort((a, b) => a - b)[Math.floor(ts.length * 0.9)] || Math.max(...ts);
    const maxT = Math.max(minT + 0.5, p90);
    const x0 = points[0].at, x1 = points[points.length - 1].at;
    const sx = (at) => L + ((at - x0) / Math.max(1, x1 - x0)) * (W - L - R);
    const sy = (t) => T + ((Math.min(t, maxT) - minT) / (maxT - minT)) * (H - T - B);

    let pb = Infinity;
    const step = [];
    for (const p of points) {
      if (p.t < pb) {
        if (step.length) step.push([sx(p.at), sy(pb)]);
        pb = p.t;
        step.push([sx(p.at), sy(pb)]);
      }
    }
    step.push([sx(x1), sy(pb)]);
    const path = step.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    const area = path + ` L ${sx(x1).toFixed(1)} ${H - B} L ${step[0][0].toFixed(1)} ${H - B} Z`;
    const dots = points.map((p) => `<circle class="dot-lap" cx="${sx(p.at).toFixed(1)}" cy="${sy(p.t).toFixed(1)}" r="2" opacity="${p.t > maxT ? 0.25 : 0.55}"/>`).join("");
    const pbDots = step.slice(0, -1).filter((_, i) => i % 2 === 0 || i === 0).map((p) => `<circle class="pb-dot" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3"/>`).join("");
    const d = (at) => new Date(at).toLocaleDateString("it-IT", { day: "2-digit", month: "short" });

    return `
      <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Andamento dei tempi">
        <defs><linearGradient id="pbGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd100" stop-opacity="0.22"/><stop offset="1" stop-color="#ffd100" stop-opacity="0"/></linearGradient></defs>
        <line class="axis" x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}"/>
        <text class="lbl" x="${L - 6}" y="${T + 4}" text-anchor="end">${fmtLap(minT)}</text>
        <text class="lbl" x="${L - 6}" y="${H - B}" text-anchor="end">${fmtLap(maxT)}</text>
        <text class="lbl" x="${L}" y="${H - 6}">${d(x0)}</text>
        <text class="lbl" x="${W - R}" y="${H - 6}" text-anchor="end">${d(x1)}</text>
        <path class="area" d="${area}"/>
        ${dots}
        <path class="pb-line" d="${path}"/>
        ${pbDots}
      </svg>`;
  }

  function bindBoard(rows, leader) {
    const pickTrack = (id, show) => {
      state.trackId = isNaN(+id) ? id : +id;
      state.selKey = null;
      persist();
      render();
      // scelta dalla lista: la scheda della pista viene portata in vista
      if (show) $app.querySelector(".track-card.active")?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    };
    $app.querySelectorAll("[data-track]").forEach((b) => b.addEventListener("click", () => pickTrack(b.dataset.track)));
    const tp = document.getElementById("trackPick");
    if (tp) tp.addEventListener("change", () => pickTrack(tp.value, true));
    // frecce: scorrono di quasi una schermata di piste; spariscono quando da quella parte non c'è altro
    const strip = $app.querySelector(".tracks");
    if (strip) {
      const arrows = $app.querySelectorAll(".tr-arrow");
      const upd = () => {
        const max = strip.scrollWidth - strip.clientWidth;
        arrows.forEach((a) => a.classList.toggle("off", +a.dataset.dir < 0 ? strip.scrollLeft <= 2 : strip.scrollLeft >= max - 2));
      };
      arrows.forEach((a) => a.addEventListener("click", () => strip.scrollBy({ left: +a.dataset.dir * Math.max(220, strip.clientWidth * 0.8), behavior: "smooth" })));
      strip.addEventListener("scroll", upd, { passive: true });
      requestAnimationFrame(upd);
    }
    $app.querySelectorAll("[data-cls]").forEach((b) =>
      b.addEventListener("click", () => { state.cls = b.dataset.cls; state.carFilter = null; state.selKey = null; persist(); render(); })
    );
    document.getElementById("carFilterX")?.addEventListener("click", () => { state.carFilter = null; state.selKey = null; render(); });
    $app.querySelectorAll("[data-kind]").forEach((b) =>
      b.addEventListener("click", () => { state.kind = b.dataset.kind; state.selKey = null; persist(); render(); })
    );
    const pd = document.getElementById("perDriver");
    if (pd) pd.addEventListener("change", () => { state.perDriver = pd.checked; persist(); render(); });
    $app.querySelectorAll("[data-wet]").forEach((b) =>
      b.addEventListener("click", () => { state.wet = b.dataset.wet; state.selKey = null; persist(); render(); })
    );
    const mp = document.getElementById("mePick");
    if (mp) mp.addEventListener("change", () => { state.me = { ...state.me, [state.game]: mp.value || undefined }; persist(); render(); });
    const era = document.getElementById("era");
    if (era) era.addEventListener("change", () => {
      state.era = era.value ? +era.value : null;
      state.selKey = null;
      state.moves.clear();
      clearCaches();
      load();
    });
    $app.querySelectorAll("[data-setup]").forEach((b) =>
      b.addEventListener("click", async (e) => {
        e.stopPropagation(); // non seleziona la riga
        const r = rows.find((x) => x.key === b.dataset.setup);
        if (!r || b.classList.contains("busy")) return;
        b.classList.add("busy");
        try {
          const f = await source().setup(r);
          saveText(f.file_name, f.content);
        } catch {
          b.classList.add("err");
          b.title = "Setup non disponibile, riprova più tardi";
        } finally {
          b.classList.remove("busy");
        }
      })
    );
    $app.querySelectorAll("tr[data-key]").forEach((tr) =>
      tr.addEventListener("click", () => {
        state.selKey = tr.dataset.key;
        $app.querySelectorAll("tr[data-key]").forEach((x) => x.classList.toggle("sel", x === tr));
        document.getElementById("detail").innerHTML = renderDetailHtml(rows, leader);
        loadHistory();
        if (window.innerWidth <= 1100) document.getElementById("detail").scrollIntoView({ behavior: "smooth", block: "start" });
      })
    );
  }

  // ---------------------------------------------------------------- sfida della settimana (011_sfide.sql)
  // Ogni lunedì il database estrae per ciascun gioco una pista e un'auto a caso: vince il giro valido più
  // veloce della settimana. Il banner del vincitore della settimana prima resta da lunedì a mercoledì.
  const CH_BANNER_DAYS = 3;
  const TROPHY = `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M18 8h28v6h10v6c0 8-6 14-13 15-2 5-6 8-9 9v6h8l2 6H20l2-6h8v-6c-3-1-7-4-9-9-7-1-13-7-13-15v-6h10zm0 12h-4c0 4 2 8 5 9-1-3-1-6-1-9zm28 0c0 3 0 6-1 9 3-1 5-5 5-9z" fill="currentColor"/></svg>`;
  async function loadChallenge(game) {
    try {
      const res = await source().challenge(game);
      state.challenge[game] = res && res.ok ? res : null;
    } catch {
      state.challenge[game] = null; // database senza 011_sfide.sql
    }
    if (state.game === game && state.section !== "home" && !state.view && state.tab === "board") fillChallenge();
  }
  const fmtDay = (d) => new Date(d + "T12:00:00").toLocaleDateString("it-IT", { day: "numeric", month: "short" });
  function endsIn(iso) {
    const ms = new Date(iso).getTime() - Date.now();
    if (ms <= 0) return "finita";
    const d = Math.floor(ms / 86400000), h = Math.floor((ms % 86400000) / 3600000), m = Math.floor((ms % 3600000) / 60000);
    return "finisce tra " + (d ? `${d} g ${h} h` : h ? `${h} h ${m} min` : `${m} min`);
  }
  const chClass = (c) => clsOf({ game: c.game, car_class: c.car_class });
  // Le auto che valgono per la sfida: la regola del database (car_match, espressione di Postgres) in JS
  function carRegex(c) {
    if (c.car_match) {
      try { return new RegExp(c.car_match.replace(/\\[mM]/g, "\\b"), "i"); } catch { /* sotto: nome esatto */ }
    }
    const exact = new RegExp("^" + String(c.car).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$", "i");
    return exact;
  }
  function challengeHtml(ch) {
    const c = ch?.current;
    if (!c) return `<div class="panel-head"><h2>Sfida della settimana</h2></div><div class="ch-empty">La prima sfida si estrae quando il gruppo avrà girato su qualche pista.</div>`;
    const lead = c.leaders || [];
    const best = lead[0] ? num(lead[0].lap_time) : null;
    const onTrack = state.data?.tracks.some((t) => t.id === c.track_id);
    const p = ch.previous;
    return `
      <div class="panel-head"><h2>Sfida della settimana</h2><span class="hint">${esc(endsIn(c.ends_at))}</span></div>
      <div class="ch">
        <div class="ch-card">
          <div class="ch-k">Dal ${esc(fmtDay(c.week_start))} · estratte a caso tra tutte le piste e le auto del gioco</div>
          <div class="ch-track">${esc(c.track)}</div>
          <div class="ch-car">${clsBadge(chClass(c))}${c.car !== c.car_class ? `<span>${esc(c.car)}</span>` : ""}</div>
        </div>
        ${lead.length ? `<ol class="ch-lead">${lead.slice(0, 6).map((x, i) => `
          <li class="${i === 0 ? "first" : ""}"><span class="pos">${i + 1}</span><span class="nick">${esc(x.nick)}</span>
            <span class="time">${fmtLap(num(x.lap_time))}</span><span class="gap">${i ? fmtGap(num(x.lap_time) - best) : ""}</span></li>`).join("")}</ol>`
          : `<div class="ch-empty">Nessuno ci ha ancora provato: il primo giro valido prende il comando.</div>`}
        <div class="ch-actions">${onTrack ? `<button class="btn ghost sm" id="chGo">Classifica di quest'auto su questa pista</button>` : ""}</div>
        ${p && p.winner_nick ? `<div class="ch-prev">${TROPHY}<span>Settimana scorsa: <b>${esc(p.winner_nick)}</b> · ${esc(p.track)} · ${esc(p.car)} · <span class="mono">${fmtLap(num(p.winner_time))}</span></span></div>` : ""}
      </div>`;
  }
  function bannerHtml(ch) {
    const p = ch?.previous, c = ch?.current;
    if (!p || !p.winner_nick) return "";
    // da lunedì a mercoledì (la demo lo mostra sempre); chiuso con la X non torna
    const start = c ? new Date(c.week_start + "T00:00:00").getTime() : 0;
    if (!ch.demo && (!c || Date.now() - start > CH_BANNER_DAYS * 86400000)) return "";
    if (localStorage.getItem(`lmu-ch-${p.game}-${p.id}`)) return "";
    const end = new Date(new Date(p.week_start + "T12:00:00").getTime() + 6 * 86400000).toISOString().slice(0, 10);
    return `
      <section class="ch-banner" data-ch="${esc(p.game)}-${esc(p.id)}">
        <div class="ch-b-trophy">${TROPHY}</div>
        <div class="ch-b-text">
          <div class="ch-b-k">Sfida della settimana · ${esc(fmtDay(p.week_start))} – ${esc(fmtDay(end))}</div>
          <div class="ch-b-w">Vinta da <b>${esc(p.winner_nick)}</b></div>
          <div class="ch-b-d">${esc(p.track)} · ${esc(p.car)} · <span class="mono">${fmtLap(num(p.winner_time))}</span></div>
        </div>
        <button class="ch-b-x" aria-label="Chiudi" title="Chiudi">×</button>
      </section>`;
  }
  function fillChallenge() {
    const ch = state.challenge[state.game];
    const $p = document.getElementById("challenge"), $b = document.getElementById("chBanner");
    if (!$p || !$b) return;
    $p.hidden = ch === undefined || ch === null;
    if (!$p.hidden) $p.innerHTML = challengeHtml(ch);
    $b.innerHTML = ch ? bannerHtml(ch) : "";
    document.getElementById("chGo")?.addEventListener("click", () => {
      state.trackId = ch.current.track_id;
      state.cls = "all";
      state.carFilter = { game: ch.current.game, name: ch.current.car, re: carRegex(ch.current), cls: ch.current.car_class || null };
      state.selKey = null;
      persist();
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    $b.querySelector(".ch-b-x")?.addEventListener("click", () => {
      try { localStorage.setItem("lmu-ch-" + $b.querySelector(".ch-banner").dataset.ch, "1"); } catch { /* non importa */ }
      $b.innerHTML = "";
    });
  }

  // ---------------------------------------------------------------- ultime sessioni: il diario del gruppo
  // Giorno per giorno chi è stato online e, solo se ci sono, i record di pista e personali che ha fatto. I record si aprono sempre in
  // telemetria (resta per sempre); gli altri giri, toccando il pilota, solo finché la loro telemetria c'è.
  const FEED_DAYS = 7;
  async function loadFeed(game) {
    if (state.feedLoading?.[game]) return;
    (state.feedLoading ||= {})[game] = true;
    try {
      state.feedLaps[game] = await source().feed(game);
    } catch {
      state.feedLaps[game] = state.feedLaps[game] || []; // senza rete: restano gli ultimi giri già scaricati
    } finally {
      state.feedLoading[game] = false;
    }
    if (state.game === game && state.section !== "home" && !state.view && state.tab === "feed" && state.data) renderFeed();
  }
  function renderFeed() {
    const d = state.data;
    if (!state.feedLaps[state.game]) loadFeed(state.game);
    // giri degli ultimi giorni più quelli arrivati in diretta
    const byId = new Map();
    for (const l of [...(state.feedLaps[state.game] || []), ...d.recent]) {
      const old = byId.get(l.id);
      byId.set(l.id, old?.has_trace && !l.has_trace ? { ...l, has_trace: true } : l);
    }
    const today = eveningOf(new Date().toISOString());
    const first = eveningOf(new Date(Date.now() - (FEED_DAYS - 1) * 86400000).toISOString());
    const laps = [...byId.values()].filter((l) => eveningOf(l.driven_at) >= first);
    if (!laps.length && !d.rows.length) return renderEmpty();

    // record della pista: il migliore per classe e tipo di giro, come nella pagina Piloti
    const rec = new Map();
    for (const r of d.rows) {
      const k = `${r.track_id}|${r.cls}|${r.kind}`;
      if (!rec.has(k) || r.best < rec.get(k).best) rec.set(k, r);
    }
    const isRec = (r) => rec.get(`${r.track_id}|${r.cls}|${r.kind}`) === r;
    const recIds = new Set([...rec.values()].map((r) => r.lapId)), pbIds = new Set(d.rows.map((r) => r.lapId));
    const telHref = (id) => H("confronto/" + enc("giro:" + id));

    const days = new Map(); // giorno -> pilota -> i suoi giri
    for (const l of laps) {
      const day = eveningOf(l.driven_at);
      if (!days.has(day)) days.set(day, new Map());
      const m = days.get(day);
      if (!m.has(l.driver_id)) m.set(l.driver_id, { id: l.driver_id, nick: l.nick, laps: [], last: "" });
      const x = m.get(l.driver_id);
      x.laps.push(l);
      if (l.driven_at > x.last) x.last = l.driven_at;
    }
    const yesterday = eveningOf(new Date(Date.now() - 86400000).toISOString());
    const dayName = (day) => (day === today ? "Oggi" : day === yesterday ? "Ieri" : eveningLabel(day));

    const lapsHtml = (list) => {
      const groups = new Map(); // stessa sessione, pista e auto
      for (const l of [...list].sort((a, b) => (a.driven_at < b.driven_at ? -1 : 1))) {
        const k = `${l.session_uid}|${l.track_id}|${l.car_id}`;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(l);
      }
      return `<div class="feed-laps">${[...groups.values()].reverse().map((g) => {
        const ok = g.filter((x) => x.valid), clean = ok.filter((x) => !x.pit_lap);
        const top = (clean.length ? clean : ok).reduce((a, x) => (!a || num(x.lap_time) < num(a.lap_time) ? x : a), null);
        const l = g[0];
        return `<h3>${esc(l.track_display || l.track)} · ${esc(l.car)} ${clsBadge(clsOf(l))}<small>${esc(SESSION_IT[l.session_type] || l.session_type || "")}</small></h3>` + g.map((x) => {
          const t = num(x.lap_time);
          const body = `<span class="lap-n">Giro ${x.lap_no ?? "—"}</span>
            <span class="tags">${recIds.has(x.id) ? `<span class="badge rec">RECORD</span>` : pbIds.has(x.id) ? `<span class="badge pb">PERSONALE</span>` : x === top ? `<span class="badge">MIGLIORE</span>` : ""}${x.pit_lap ? `<span class="badge">BOX</span>` : !x.valid ? `<span class="badge bad">NON VALIDO</span>` : ""}${x.valid ? qualiBadge(lapQuali(x)) + licoBadge(x) : ""}</span>
            <span class="time ${x.valid ? "" : "invalid"}">${fmtLap(t)}</span>
            <span class="gap">${x.valid && x !== top ? fmtGap(t - num(top.lap_time)) : ""}</span>`;
          return x.has_trace ? `<a href="${telHref(x.id)}" title="Apri la telemetria di questo giro">${body}<span class="go">Telemetria →</span></a>` : `<div>${body}<span class="go"></span></div>`;
        }).join("");
      }).join("")}</div>`;
    };

    const panels = [...days.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([day, m]) => {
      const items = [...m.values()].sort((a, b) => (a.last < b.last ? 1 : -1)).map((x) => {
        const bests = d.rows.filter((r) => r.driver_id === x.id && r.lap.when && eveningOf(r.lap.when) === day)
          .sort((a, b) => (a.lap.when < b.lap.when ? 1 : -1));
        // prima i record di pista, poi quelli solo personali (un record di pista è già anche personale)
        const recs = bests.filter(isRec), pbs = bests.filter((r) => !isRec(r));
        const done = [
          recs.length ? `<b class="w-rec">${recs.length > 1 ? `${recs.length} nuovi record` : "un nuovo record"}${pbs.length ? " di pista" : ""}</b>` : "",
          pbs.length ? `<b class="w-pb">${pbs.length > 1 ? `${pbs.length} record personali` : "un record personale"}</b>` : "",
        ].filter(Boolean);
        const what = done.length ? ` e ha stabilito ${done.join(" e ")}!` : "";
        const sid = day + "|" + x.id, open = state.openSession === sid;
        const recHtml = [...recs, ...pbs].map((r) => {
          const body = `${isRec(r) ? `<span class="badge rec">RECORD</span>` : `<span class="badge pb">PERSONALE</span>`}
            <span class="fr-w">${esc(r.track)} · ${esc(r.car)} ${clsBadge(r.cls)} · ${KINDS[r.kind].toLowerCase()}</span><span class="time">${fmtLap(r.best)}</span>`;
          return r.hasTrace ? `<a href="${telHref(r.lapId)}" title="Apri la telemetria del record${isRec(r) ? "" : " personale"}">${body}<span class="go">Telemetria →</span></a>` : `<div>${body}<span class="go"></span></div>`;
        }).join("");
        return `
          <li class="${open ? "open" : ""} ${recs.length ? "top" : pbs.length ? "pb" : ""}" data-s="${esc(sid)}" role="button" tabindex="0" aria-expanded="${open}" title="${open ? "Chiudi i giri" : "Mostra i giri"}">
            <div class="fd-line"><b class="nick">${esc(x.nick)}</b> è stato online${what}</div>
            <span class="when">${day === today ? ago(x.last) : new Date(x.last).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })} · ${x.laps.length} ${x.laps.length === 1 ? "giro" : "giri"}</span>
            ${recHtml ? `<div class="feed-recs">${recHtml}</div>` : ""}
            ${open ? lapsHtml(x.laps) : ""}
          </li>`;
      }).join("");
      return `<div class="panel ev"><div class="panel-head"><h2>${esc(dayName(day))}</h2><span class="hint">${day === today ? "" : m.size === 1 ? "1 pilota collegato" : `${m.size} piloti collegati`}</span></div><ul class="feed">${items}</ul></div>`;
    }).join("");
    const n = days.get(today)?.size || 0;
    const count = `<div class="feed-count">${!n ? "Oggi non si è ancora collegato nessuno" : n === 1 ? "Oggi si è collegato <b>1</b> pilota!" : `Oggi si sono collegati <b>${n}</b> piloti!`}</div>`;
    $app.innerHTML = count + (panels || `<div class="empty" style="padding:40px"><p>Nessuno online negli ultimi ${FEED_DAYS} giorni.</p></div>`)
      + `<p class="foot-note">Ultimi ${FEED_DAYS} giorni, il giorno cambia alle 6 del mattino. Tocca un pilota per vedere i suoi giri. La telemetria dei record, anche personali, resta per sempre, quella degli altri giri fino alle 10 del mattino dopo.</p>`;
    $app.querySelectorAll(".feed li").forEach((li) => {
      const toggle = () => { state.openSession = state.openSession === li.dataset.s ? null : li.dataset.s; renderFeed(); };
      li.addEventListener("click", (e) => { if (!e.target.closest("a, .feed-laps")) toggle(); });
      li.addEventListener("keydown", (e) => {
        if (e.target !== li || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        toggle();
        [...$app.querySelectorAll(".feed li")].find((x) => x.dataset.s === li.dataset.s)?.focus();
      });
    });
  }

  // ---------------------------------------------------------------- piloti
  // Mese di un giro come nel database: cambia il giorno 1 alle 6 del mattino, ora italiana
  const lapMonth = (at) => new Date(new Date(at).getTime() - 6 * 3600000).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }).slice(0, 7) + "-01";
  // Contatori che non si cancellano mai: sfide della settimana vinte e giri fatti
  async function loadTotals(game) {
    if (state.totalsLoading?.[game]) return;
    (state.totalsLoading ||= {})[game] = true;
    const old = state.totals[game];
    try {
      // prima la sfida: è quella chiamata che conferma nel database il vincitore della settimana appena finita
      if (state.challenge[game] === undefined) await loadChallenge(game);
      // se il database non ha ancora il 011 o il 014, o manca la rete, resta l'ultimo conteggio (o niente)
      const [wins, laps] = await Promise.all([
        source().wins(game).catch(() => old?.wins || null),
        source().lapCounts(game).catch(() => old?.laps || null),
      ]);
      // vale solo chi ha vinto una settimana finita (ora italiana), non chi è in testa adesso
      const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
      const over = (w) => new Date(Date.parse(w.week_start + "T00:00:00Z") + 7 * 86400000).toISOString().slice(0, 10) <= today;
      state.totals[game] = { wins: wins && wins.filter(over), laps };
    } finally {
      state.totalsLoading[game] = false;
    }
    if (state.game === game && state.section !== "home" && !state.view && state.tab === "drivers" && state.data) renderDrivers();
  }
  function renderDrivers() {
    const d = state.data;
    if (!state.totals[state.game]) loadTotals(state.game);
    const { wins, laps } = state.totals[state.game] || {};
    if (!d.rows.length && !wins?.length && !laps?.length) return renderEmpty();
    const drivers = new Map();
    for (const r of d.rows) {
      if (!drivers.has(r.driver_id)) drivers.set(r.driver_id, { nick: r.nick, rows: [], laps: 0, last: "" });
      const x = drivers.get(r.driver_id);
      x.rows.push(r);
      x.laps += r.laps || 0;
      if (r.last > x.last) x.last = r.last;
    }
    // Vittorie e giri restano per sempre: chi ne ha ma non ha più tempi in classifica (reset) ha comunque la sua
    // scheda. Se il pilota è stato tolto dal database vale il nick.
    const cardOf = (id, nick) => {
      const low = nick.toLowerCase();
      if (!drivers.has(id)) id = [...drivers].find(([, x]) => x.nick.toLowerCase() === low)?.[0] ?? (id || "nick:" + low);
      if (!drivers.has(id)) drivers.set(id, { nick, rows: [], laps: 0, last: "" });
      return id;
    };
    const add = (m, k, n) => m.set(k, (m.get(k) || 0) + n);
    const winCount = new Map(), lapsAll = new Map(), lapsMonth = new Map();
    const month = lapMonth(Date.now());
    const monthName = new Date(month + "T12:00:00").toLocaleDateString("it-IT", { month: "long" });
    for (const c of laps || []) {
      const id = cardOf(c.driver_id, c.nick);
      add(lapsAll, id, c.laps);
      if (c.month === month) add(lapsMonth, id, c.laps);
    }
    for (const w of wins || []) add(winCount, cardOf(w.winner_driver, w.winner_nick), 1);
    const sum = (m) => [...m.values()].reduce((a, n) => a + n, 0);
    const int = (n) => (n || 0).toLocaleString("it-IT", { useGrouping: "always" });
    // Record di pista per classe vinti (passo, qualifica e lico contano ognuno come un record)
    const rec = new Map();
    for (const r of d.rows) {
      const k = `${r.track_id}|${r.cls}|${r.kind}`;
      if (!rec.has(k) || r.best < rec.get(k).best) rec.set(k, r);
    }
    const recCount = new Map();
    for (const r of rec.values()) recCount.set(r.driver_id, (recCount.get(r.driver_id) || 0) + 1);

    const cards = [...drivers.entries()]
      .sort((a, b) => (recCount.get(b[0]) || 0) - (recCount.get(a[0]) || 0) || b[1].laps - a[1].laps)
      .map(([id, x]) => {
        const tracks = new Set(x.rows.map((r) => r.track_id)).size;
        const carCount = new Map();
        x.rows.forEach((r) => carCount.set(r.car, (carCount.get(r.car) || 0) + (r.laps || 0)));
        const fav = [...carCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
        return `
          <div class="dcard">
            <div class="top">
              <div class="avatar">${esc(x.nick.slice(0, 1).toUpperCase())}</div>
              <div style="min-width:0"><div class="name" title="${esc(x.nick)}">${esc(x.nick)}</div><div class="meta">${x.last ? `attivo ${ago(x.last)}` : "nessun tempo in classifica"}</div><div class="meta" title="${esc(fav)}">${esc(fav) || "&nbsp;"}</div></div>
            </div>
            <div class="dstats${laps ? " four" : ""}">
              <div class="mini"><div class="k">Record</div><div class="v" style="color:var(--purple)">${recCount.get(id) || 0}</div></div>
              <div class="mini"><div class="k">Piste</div><div class="v">${tracks}</div></div>
              ${laps ? `<div class="mini" title="Tutti i giri fatti, anche non validi: non si azzera mai"><div class="k">Giri totali</div><div class="v">${int(lapsAll.get(id))}</div></div>
              <div class="mini" title="Tutti i giri fatti questo mese, anche non validi"><div class="k">Giri ${monthName}</div><div class="v">${int(lapsMonth.get(id))}</div></div>`
              : `<div class="mini"><div class="k">Giri</div><div class="v">${x.laps}</div></div>`}
            </div>
            ${wins ? `<div class="dwins${winCount.get(id) ? " has" : ""}">${TROPHY}<span>Sfide della settimana vinte</span><b>${winCount.get(id) || 0}</b></div>` : ""}
          </div>`;
      }).join("");
    $app.innerHTML = `<div class="section-label">Piloti del gruppo · ordinati per record di pista (${isF1() ? "per squadra, passo e qualifica" : "per classe, passo, qualifica e lico"})${laps ? ` · giri del gruppo: ${int(sum(lapsAll))} in totale, ${int(sum(lapsMonth))} a ${monthName}` : ""}</div><div class="drivers">${cards}</div>`;
  }

  // ---------------------------------------------------------------- pagine (#giri, #confronto, #reset)
  function parseHash() {
    let parts = decodeURIComponent(location.hash.slice(1)).split("/");
    // #f1, #f1/giri/<chiave>, #f1/confronto/...: le stesse pagine di LMU, con i dati della F1
    const f1 = parts[0] === "f1";
    if (f1) parts = parts.slice(1);
    const [type, a, b, ...more] = parts;
    state.view = ["giri", "confronto", "reset", "cancella", "pulizia", "tracker"].includes(type) ? { type, key: a || null, ref: b || null, more: more.filter(Boolean) } : null;
    // sezioni: senza hash la home (logo e scelta del gioco), #f1 il gioco F1, tutto il resto è LMU
    state.section = f1 ? "f1" : state.view || type === "lmu" ? "lmu" : "home";
    if (state.section !== "home") useGame(f1 ? "f1_25" : "lmu");
    state.openLap = null;
  }
  function goHome() {
    history.pushState(null, "", location.pathname + location.search + homeHref());
    state.view = null;
    state.section = isF1() ? "f1" : "lmu";
    render();
  }
  function clearCaches() {
    state.history.clear();
    state.laps.clear();
    state.traces.clear();
    state.lapRows.clear();
  }

  function eraSelectHtml() {
    const d = state.data;
    if (!d.resets.length) return "";
    const opts = d.resets.map((x) => {
      const when = new Date(x.created_at).toLocaleDateString("it-IT", { day: "2-digit", month: "short", year: "numeric" });
      return `<option value="${x.id}" ${state.era === x.id ? "selected" : ""}>Archivio: prima di «${esc(x.label)}» · ${esc(x.car_class ? clsLabel(clsId(x.car_class)) : "tutte le classi")} · ${when}</option>`;
    }).join("");
    return `<label class="era"><span>Classifica</span><select id="era"><option value="">Attuale</option>${opts}</select></label>`;
  }

  function detailActionsHtml(r) {
    const d = state.data;
    if (d.legacy) return "";
    const peers = d.rows.filter((x) => x.track_id === r.track_id && x.kind === r.kind && x.hasTrace && x.key !== r.key);
    const lapsBtn = state.era ? "" : `<a class="btn ghost sm" href="${H("giri/" + enc(r.key))}">Tutti i giri</a>`;
    let tel;
    if (!r.hasTrace) tel = `<span class="d-note">Telemetria: arriva con il prossimo record personale</span>`;
    else if (!peers.length) tel = `<span class="d-note">Telemetria pronta: manca un altro pilota con cui confrontarla</span>`;
    else tel = `<a class="btn sm" href="${H("confronto/" + enc(r.key))}">Confronta telemetria</a>`;
    const del = state.mode === "live" && r.lapId != null ? `<a class="btn ghost sm del" href="${H("cancella/" + enc(r.lapId))}">Cancella tempo</a>` : "";
    return `<div class="d-actions">${lapsBtn}${tel}${del}</div>`;
  }

  function viewHead(title, sub) {
    return `<div class="view-head"><a class="back" href="${homeHref()}">← ${{ feed: "Ultime sessioni", drivers: "Piloti" }[state.tab] || "Classifiche"}</a>
      <div><h1>${title}</h1>${sub ? `<div class="h-sub">${sub}</div>` : ""}</div></div>`;
  }
  function renderMissing() {
    $app.innerHTML = viewHead("Non trovato") + `<div class="empty" style="padding:40px"><p>Questo pilota non è più nella classifica che stai guardando.</p></div>`;
  }

  // Serata = data locale con cambio giorno alle 6 del mattino (come la pulizia nel database)
  const eveningOf = (iso) => new Date(new Date(iso).getTime() - 6 * 3600000).toLocaleDateString("sv-SE");
  const eveningLabel = (day) => new Date(day + "T12:00:00").toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });

  async function renderLaps() {
    const r = state.data.byKey.get(state.view.key);
    if (!r) return renderMissing();
    const head = viewHead(`${esc(r.nick)} · tutti i giri`, `${esc(r.track)} · ${esc(r.car)} ${clsBadge(r.cls)} · migliore ${KINDS[r.kind].toLowerCase()} ${fmtLap(r.best)}`);
    let laps = state.laps.get(r.key);
    if (!laps) {
      $app.innerHTML = head + `<div class="loading"><div class="spinner"></div>Carico i giri…</div>`;
      try {
        laps = (await source().laps(r)).map((l) => ({ ...l, lap_time: num(l.lap_time), s1: num(l.s1), s2: num(l.s2), s3: num(l.s3) }));
        state.laps.set(r.key, laps);
      } catch {
        $app.innerHTML = head + `<div class="empty" style="padding:40px"><p>Giri non disponibili. Controlla la connessione e riprova.</p></div>`;
        return;
      }
      if (state.view?.type !== "giri" || state.view.key !== r.key) return;
    }

    const shown = state.validOnly ? laps.filter((l) => l.valid) : laps;
    const evenings = new Map();
    for (const l of shown) {
      const k = eveningOf(l.driven_at);
      if (!evenings.has(k)) evenings.set(k, []);
      evenings.get(k).push(l);
    }
    const valid = laps.filter((l) => l.valid);
    const avg = valid.length ? valid.reduce((a, l) => a + l.lap_time, 0) / valid.length : null;
    const wears = laps.map(wearAvg).filter((w) => w != null);
    const wearMean = wears.length ? wears.reduce((a, w) => a + w, 0) / wears.length : null;

    const groups = [...evenings.entries()].map(([day, list]) => {
      list.sort((a, b) => (a.driven_at < b.driven_at ? -1 : 1));
      const clean = list.filter((l) => l.valid && !l.pit_lap);
      const bestSec = [1, 2, 3].map((i) => Math.min(...clean.map((l) => l["s" + i] ?? Infinity)));
      const bestEv = clean.length ? Math.min(...clean.map((l) => l.lap_time)) : null;
      const rowsHtml = list.map((l) => {
        const isPb = l.id === r.lapId;
        const tc = isPb ? "purple" : l.valid && bestEv != null && Math.abs(l.lap_time - bestEv) < 0.0005 ? "green" : "";
        const secs = [1, 2, 3].map((i) => {
          const v = l["s" + i];
          const g = l.valid && !l.pit_lap && v != null && Math.abs(v - bestSec[i - 1]) < 0.0005;
          return `<td class="r col-sec"><span class="sec ${g ? "green" : ""}">${fmtSec(v)}</span></td>`;
        }).join("");
        const used = l.fuel_start != null && l.fuel_end != null ? Math.max(0, l.fuel_start - l.fuel_end) : null;
        const f1 = gameOf(l) === "f1_25";
        const wear = wearAvg(l);
        const tags = (l.pit_lap ? `<span class="badge">BOX</span>` : "") + (!l.valid && !l.pit_lap ? `<span class="badge bad">NON VALIDO</span>` : "") + (isPb ? `<span class="badge rec">MIGLIORE</span>` : "") + (l.valid ? qualiBadge(lapQuali(l)) + licoBadge(l) : "") + (l.has_trace ? `<span class="badge tel" title="Telemetria disponibile: tocca il giro">TEL</span>` : "");
        const open = state.openLap === l.id;
        const del = l.valid && state.mode === "live" ? `<a class="btn ghost sm del" href="${H("cancella/" + enc(l.id))}">Cancella questo giro</a>` : "";
        const tel = l.has_trace ? `<a class="btn sm" href="${H("confronto/" + enc("giro:" + l.id))}">Telemetria del giro</a>` : "";
        const extra = open ? `<tr class="lap-ex"><td colspan="${f1 ? 10 : 9}"><div class="chips">${lapChips(l)}${tel}${del}</div></td></tr>` : "";
        return `<tr class="lap-row ${l.valid ? "" : "inv"} ${open ? "open" : ""}" data-lap="${esc(l.id)}">
            <td><span class="lap-n">${l.lap_no ?? "—"}</span>${tags}</td>
            <td class="r"><span class="time ${tc}">${fmtLap(l.lap_time)}</span></td>
            <td class="r"><span class="gap">${l.valid ? (isPb ? "" : fmtGap(l.lap_time - r.best)) : ""}</span></td>
            ${secs}
            <td class="r col-tyre">${wetMark(isWet(l))}<span class="gap">${esc(l.tyre_front || "—")}</span></td>
            <td class="r col-fuel"><span class="gap">${used == null ? "—" : used.toFixed(f1 ? 2 : 1) + " " + fuelUnit(l)}</span></td>
            ${f1 ? `<td class="r col-ers"><span class="gap" title="Energia recuperata / usata nel giro">${l.ers_harvested == null && l.ers_deployed == null ? "—" : `+${num(l.ers_harvested ?? 0).toFixed(1)} / −${num(l.ers_deployed ?? 0).toFixed(1)}`}</span></td>` : ""}
            <td class="r col-wear"><span class="gap">${wear == null ? "—" : fmtWear(wear)}</span></td>
          </tr>${extra}`;
      }).join("");
      return `<div class="panel ev">
          <div class="panel-head"><h2>${esc(eveningLabel(day))}</h2><span class="hint">${list.length} giri · migliore ${fmtLap(bestEv)}</span></div>
          <div style="overflow-x:auto"><table class="board laps">
            <thead><tr><th>Giro</th><th class="r">Tempo</th><th class="r">Distacco</th><th class="r col-sec">S1</th><th class="r col-sec">S2</th><th class="r col-sec">S3</th><th class="r col-tyre">Gomme</th><th class="r col-fuel">Benzina</th>${isF1() ? `<th class="r col-ers" title="Batteria: MJ recuperati / usati nel giro">Batteria MJ</th>` : ""}<th class="r col-wear" title="Gomma consumata nel giro, media delle 4 gomme">Usura</th></tr></thead>
            <tbody>${rowsHtml}</tbody></table></div></div>`;
    }).join("");

    const exported = new Date().toLocaleString("it-IT", { dateStyle: "long", timeStyle: "short" });
    $app.innerHTML = head + `
      <div class="print-only print-head">${GAME_NAME[state.game]} · esportato il ${esc(exported)}${state.validOnly ? " · solo giri validi" : ""}
        · viola = giro migliore, verde = migliore della serata, barrato = non valido</div>
      <div class="lap-stats">
        <div class="mini"><div class="k">Giro migliore</div><div class="v" style="color:var(--purple)">${fmtLap(r.best)}</div></div>
        <div class="mini"><div class="k">Giri</div><div class="v">${laps.length}</div></div>
        <div class="mini"><div class="k">Media validi</div><div class="v">${fmtLap(avg)}</div></div>
        ${wearMean != null ? `<div class="mini"><div class="k">Usura media al giro</div><div class="v">${fmtWear(wearMean)}</div></div>` : ""}
        <div class="mini"><div class="k">Serate</div><div class="v">${new Set(laps.map((l) => eveningOf(l.driven_at))).size}</div></div>
      </div>
      <div class="filters">
        <label class="switch"><input type="checkbox" id="validOnly" ${state.validOnly ? "checked" : ""}>Solo giri validi</label>
        <span class="hint"><span class="sec purple">viola</span> giro migliore · <span class="sec green">verde</span> migliore della serata · tocca un giro per i dettagli</span>
        <button class="btn ghost sm" id="lapsPdf">Esporta PDF</button>
      </div>
      ${groups || `<div class="empty" style="padding:40px"><p>Nessun giro da mostrare.</p></div>`}
      <p class="foot-note">I giri si azzerano il giorno 1 di ogni mese; il giro migliore resta per sempre. La telemetria dei giri (TEL) resta fino alle 10 del mattino dopo, quella dei giri migliori per sempre.</p>`;

    document.getElementById("validOnly").addEventListener("change", (e) => { state.validOnly = e.target.checked; renderLaps(); });
    // PDF: la finestra di stampa del browser ("Salva come PDF"), con un foglio di stile chiaro (@media print).
    // Il titolo della pagina diventa il nome proposto per il file.
    document.getElementById("lapsPdf").addEventListener("click", () => {
      const title = document.title;
      const day = new Date().toLocaleDateString("sv-SE");
      document.title = `iRL ${isF1() ? "F1 " : ""}giri - ${r.nick} - ${r.track} - ${r.car} - ${day}`.replace(/[\\/:*?"<>|]/g, "");
      const restore = () => { document.title = title; window.removeEventListener("afterprint", restore); };
      window.addEventListener("afterprint", restore);
      window.print();
      setTimeout(restore, 1000); // alcuni browser non mandano afterprint
    });
    $app.querySelectorAll("tr.lap-row").forEach((tr) => tr.addEventListener("click", () => {
      const id = isNaN(+tr.dataset.lap) ? tr.dataset.lap : +tr.dataset.lap;
      state.openLap = state.openLap === id ? null : id;
      renderLaps();
    }));
  }

  // Usura gomme del giro: array di 4 percentuali (ant. sx, ant. dx, post. sx, post. dx)
  function wearList(l) {
    const w = Array.isArray(l.tyre_wear) ? l.tyre_wear.map(num) : null;
    return w && w.length === 4 && w.every((x) => x != null && isFinite(x)) ? w : null;
  }
  function wearAvg(l) {
    const w = wearList(l);
    return w ? (w[0] + w[1] + w[2] + w[3]) / 4 : null;
  }
  const fmtWear = (x) => (x < 1 ? x.toFixed(2) : x.toFixed(1)) + "%";

  function lapChips(l) {
    const used = (a, b, f) => (a != null && b != null ? f(a, b) : null);
    const w = wearList(l);
    return [
      `<span class="chip">${esc(SESSION_IT[l.session_type] || l.session_type || "")}${l.online ? " · online" : ""}</span>`,
      `<span class="chip">Ora <b>${new Date(l.driven_at).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}</b></span>`,
      l.tyre_front && `<span class="chip">Gomme <b>${esc(l.tyre_front)}${l.tyre_rear && l.tyre_rear !== l.tyre_front ? " / " + esc(l.tyre_rear) : ""}</b></span>`,
      l.fuel_start != null && `<span class="chip">Benzina <b>${num(l.fuel_start).toFixed(1)} → ${l.fuel_end != null ? num(l.fuel_end).toFixed(1) : "—"} ${fuelUnit(l)}</b></span>`,
      l.ers_start != null && `<span class="chip">Batteria <b>${mj(l.ers_start)} → ${mj(l.ers_end)}</b></span>`,
      (l.ers_harvested != null || l.ers_deployed != null) && `<span class="chip" title="${l.ers_harvest_limit != null ? "Limite di recupero del giro " + mj(l.ers_harvest_limit) : ""}">Recuperata <b>${mj(l.ers_harvested)}</b> Usata <b>${mj(l.ers_deployed)}</b></span>`,
      l.overtake_s != null && `<span class="chip">Sorpasso <b>${num(l.overtake_s).toFixed(1)} s</b></span>`,
      l.aero_straight_s != null && `<span class="chip" title="Aerodinamica attiva in modalità rettilineo">Aero rettilineo <b>${num(l.aero_straight_s).toFixed(1)} s</b></span>`,
      l.tyre_age != null && `<span class="chip">Gomme di <b>${l.tyre_age} giri</b></span>`,
      l.weather != null && `<span class="chip">Meteo <b>${WEATHER_IT[l.weather] ?? l.weather}</b></span>`,
      l.ve_start ? `<span class="chip">Energia <b>${pct(num(l.ve_start))} → ${pct(num(l.ve_end))}</b>${used(l.ve_start, l.ve_end, (a, b) => ` (−${((a - b) * 100).toFixed(1)}%)`) || ""}</span>` : "",
      w && `<span class="chip">Usura gomme <b>AS ${fmtWear(w[0])} · AD ${fmtWear(w[1])} · PS ${fmtWear(w[2])} · PD ${fmtWear(w[3])}</b></span>`,
      l.stint_lap != null && `<span class="chip">Giro stint <b>${l.stint_lap}</b></span>`,
      l.coast_s != null && `<span class="chip" title="Secondi con gas e freno a zero sopra i 72 km/h">Piede alzato <b>${num(l.coast_s).toFixed(1)} s</b></span>`,
      (l.tc != null || l.abs != null) && `<span class="chip">TC <b>${l.tc ?? "—"}</b> ABS <b>${l.abs ?? "—"}</b></span>`,
      l.track_temp != null && `<span class="chip">Pista <b>${Math.round(l.track_temp)}°C</b> Aria <b>${l.air_temp != null ? Math.round(l.air_temp) : "—"}°C</b></span>`,
      l.grip_level != null && `<span class="chip">Grip <b>${GRIP_IT[l.grip_level] ?? l.grip_level}</b></span>`,
    ].filter(Boolean).join("");
  }

  async function getTrace(r) {
    if (state.traces.has(r.key)) return state.traces.get(r.key);
    const t = await source().trace(r);
    state.traces.set(r.key, t);
    return t;
  }

  // Un giro qualsiasi con la sua telemetria (giri di oggi): diventa una "riga" come quelle della classifica.
  // Il riferimento proposto è il giro migliore dello stesso pilota, stesso tipo.
  async function lapRow(id) {
    if (state.lapRows.has(id)) return state.lapRows.get(id);
    let l = null;
    for (const list of state.laps.values()) l = l || list.find((x) => String(x.id) === String(id));
    if (!l && state.mode === "demo") l = (demoLaps || []).find((x) => String(x.id) === String(id));
    if (!l && state.mode !== "demo") l = (await api(`v_laps?select=*&id=eq.${enc(id)}`))[0];
    if (!l) return null;
    const best = state.data.byKey.get(rowKey(l));
    const row = {
      key: "giro:" + l.id, nick: `${l.nick} · giro ${l.lap_no ?? ""}`.trim(), driver_id: l.driver_id,
      track_id: l.track_id, track: l.track_display || l.track, car_id: l.car_id, car: l.car, cls: clsOf(l),
      best: num(l.lap_time), lapId: l.id, hasTrace: !!l.has_trace, kind: kindOf(l), era: l.era_id ?? 0, game: gameOf(l),
      lap: { length: num(l.length_m) }, own: best && best.lapId !== l.id && best.hasTrace ? best : null,
    };
    state.lapRows.set(id, row);
    return row;
  }

  const MAX_EXTRA = 4;
  async function renderCompare() {
    const v = state.view;
    const d = state.data;
    let r = d.byKey.get(v.key);
    if (!r && String(v.key).startsWith("giro:")) {
      $app.innerHTML = viewHead("Telemetria del giro") + `<div class="loading"><div class="spinner"></div>Carico il giro…</div>`;
      try { r = await lapRow(v.key.slice(5)); } catch { r = null; }
      if (state.view !== v) return;
    }
    if (!r) return renderMissing();
    // si confronta solo con lo stesso tipo di giro (passo con passo, qualifica con qualifica)
    const peers = d.rows.filter((x) => x.track_id === r.track_id && x.kind === r.kind && x.hasTrace && x.key !== r.key && x.lapId !== r.lapId).sort((a, b) => a.best - b.best);
    const classRec = Math.min(...d.rows.filter((x) => x.track_id === r.track_id && x.kind === r.kind && x.cls === r.cls).map((x) => x.best));
    // un giro singolo (giro:<id>) si apre da solo: il confronto lo sceglie chi guarda, dal menu
    const single = String(r.key).startsWith("giro:");
    const solo = single && !(v.ref && d.byKey.get(v.ref)?.hasTrace);
    const ref = solo ? null : (v.ref && d.byKey.get(v.ref)) || r.own || peers.find((x) => x.cls === r.cls) || peers[0];
    const head = viewHead(`Telemetria · ${esc(r.nick)}${ref ? " vs " + esc(ref.nick) : ""}`, `${esc(r.track)} · ${esc(r.car)}${ref && ref.car !== r.car ? " / " + esc(ref.car) : ""}`);
    if (!r.hasTrace || (!ref && !solo)) {
      $app.innerHTML = head + `<div class="empty" style="padding:40px"><p>${!r.hasTrace ? (r.own !== undefined ? "La telemetria di questo giro non c'è più: si tiene fino alle 10 del mattino dopo, quella dei record per sempre." : "Per questo giro migliore non c'è la telemetria: arriva con il prossimo record personale fatto con il tracker aggiornato.") : "Nessun altro giro con la telemetria su questa pista con cui confrontarlo."}</p></div>`;
      return;
    }
    $app.innerHTML = head + `<div id="cmp"><div class="loading"><div class="spinner"></div>Carico la telemetria…</div></div>`;
    // altri piloti oltre al riferimento (#confronto/io/rif/altro1/altro2…), al massimo MAX_EXTRA
    const extra = solo ? [] : [...new Set(v.more || [])].map((k) => d.byKey.get(k))
      .filter((x) => x && x.hasTrace && x.track_id === r.track_id && x.kind === r.kind && x.key !== r.key && x.key !== ref.key).slice(0, MAX_EXTRA);
    // tutto il gruppo della stessa classe, per il giro ideale: se una telemetria non arriva si va avanti senza
    const shown = new Set([r.key, ref?.key, ...extra.map((x) => x.key)]);
    const group = peers.filter((x) => x.cls === r.cls && !shown.has(x.key)).slice(0, 20);
    const groupP = Promise.allSettled(group.map(getTrace));
    const lapsP = source().laps(r).catch(() => []);
    const wearP = source().wear([r, ref, ...extra].filter(Boolean).map((x) => x.lapId).filter((x) => x != null)).catch(() => new Map());
    let A, B, E, G, myLaps, WR;
    try {
      [A, B, ...E] = await Promise.all([getTrace(r), solo ? null : getTrace(ref), ...extra.map(getTrace)]);
      [G, myLaps, WR] = await Promise.all([groupP, lapsP, wearP]);
    } catch (e) {
      const unsupported = typeof DecompressionStream === "undefined";
      document.getElementById("cmp").innerHTML = `<div class="empty" style="padding:40px"><p>${unsupported ? "Questo browser è troppo vecchio per leggere la telemetria: aggiorna Chrome o Safari." : "Telemetria non disponibile. Controlla la connessione e riprova."}</p></div>`;
      return;
    }
    if (state.view !== v) return;
    const carOf = (x) => ({ car: x.car, cls: x.cls, wear: WR.get(String(x.lapId)) || null });
    window.LMU_COMPARE.render(document.getElementById("cmp"),
      { trace: A, nick: r.nick, lap: r.best, ...carOf(r) },
      solo ? null : { trace: B, nick: ref.nick, lap: ref.best, ...carOf(ref) },
      {
        solo, canSolo: single,
        refKey: ref?.key,
        track: r.track,
        refIsRecord: !solo && Math.abs(ref.best - classRec) < 0.0005 && ref.cls === r.cls,
        // prima la stessa categoria, poi le altre (nella F1 sono le squadre: un elenco solo)
        others: [...new Set([...(r.own ? [r.own] : []), ...peers.filter((p) => p.cls === r.cls), ...peers])].map((p) => ({ key: p.key, group: isF1() ? "" : p.cls === r.cls ? "Stessa categoria" : "Altre categorie", label: `${p.nick}${p === r.own ? " (suo migliore)" : ""} · ${p.car} · ${fmtLap(p.best)}` })),
        extra: extra.map((x, i) => ({ trace: E[i], nick: x.nick, lap: x.best, key: x.key, ...carOf(x) })),
        group: group.map((x, i) => G[i].status === "fulfilled" ? { trace: G[i].value, nick: x.nick, car: x.car, cls: x.cls } : null).filter(Boolean),
        maxExtra: MAX_EXTRA,
        onPickOther: (k) => !k ? go(null, []) : go(k, extra.map((x) => x.key).filter((x) => x !== k)),
        onSetExtra: (keys) => go(ref.key, keys),
      });
    const cons = document.createElement("div");
    cons.className = "panel cmp-cons";
    cons.innerHTML = consistency(myLaps);
    document.getElementById("cmp").appendChild(cons);
    function go(refKey, keys) {
      location.hash = H(`confronto/${[r.key, refKey, ...keys].filter(Boolean).map(enc).join("/")}`);
    }
  }

  // Costanza: sui giri validi di questa combinazione (gli ultimi 40) quanto si resta lontani dal proprio
  // migliore in ogni settore. Tanta perdita media = tempo perso per errori, non per mancanza di velocità.
  function consistency(laps) {
    const ok = (laps || []).filter((l) => l.valid && !l.pit_lap && num(l.lap_time) > 0 && num(l.s1) > 0 && num(l.s2) > 0 && num(l.s3) > 0).slice(0, 40);
    const head = `<div class="panel-head"><h2>Costanza</h2><span class="hint">tuoi ultimi ${ok.length} giri validi</span></div>`;
    if (ok.length < 3) return head + `<div class="cons-note">Servono almeno 3 giri validi con i tempi dei settori.</div>`;
    const rows = [["Giro", (l) => num(l.lap_time)], ["Settore 1", (l) => num(l.s1)], ["Settore 2", (l) => num(l.s2)], ["Settore 3", (l) => num(l.s3)]].map(([name, f]) => {
      const v = ok.map(f).sort((a, b) => a - b);
      const best = v[0], mean = v.reduce((a, b) => a + b, 0) / v.length;
      const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
      const med = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
      return { name, best, med, sd, loss: mean - best };
    });
    const sec = rows.slice(1), worst = sec.reduce((w, x) => (x.loss > w.loss ? x : w), sec[0]);
    const near = ok.filter((l) => num(l.lap_time) - rows[0].best <= 0.5).length;
    const t = (x) => (x >= 60 ? fmtLap(x) : x.toFixed(3));
    return head + `<div class="cc-wrap"><table class="cc"><thead><tr><th></th><th>Migliore</th><th>Mediana</th><th title="Deviazione standard: quanto cambiano i tempi da un giro all'altro">Variabilità</th><th class="cc-t">Persi in media</th></tr></thead><tbody>${
      rows.map((x) => `<tr class="${x === worst ? "on" : ""}"><td class="cc-n">${x.name}</td><td><b>${t(x.best)}</b></td><td>${t(x.med)}</td><td>±${x.sd.toFixed(3)}</td><td class="cc-t" style="color:var(--red)">+${x.loss.toFixed(3)}</td></tr>`).join("")
    }</tbody></table></div>
      <div class="cons-note">Dove perdi di più tra un giro e l'altro: <b>${worst.name.toLowerCase()}</b> (+${worst.loss.toFixed(3)} s di media rispetto al tuo migliore). Giri entro mezzo secondo dal tuo migliore: <b>${near} su ${ok.length}</b>.</div>`;
  }

  function renderReset() {
    const d = state.data;
    const head = viewHead("Reset classifiche", "Quando un aggiornamento del gioco cambia la fisica o il BoP");
    if (isF1()) {
      $app.innerHTML = viewHead("Reset classifiche F1") + `<div class="empty" style="padding:40px"><p>Il reset delle classifiche della F1 non c'è ancora: per ora si possono resettare solo quelle di Le Mans Ultimate.</p></div>`;
      return;
    }
    if (state.mode === "demo" || d.legacy) {
      $app.innerHTML = head + `<div class="empty" style="padding:40px"><p>${state.mode === "demo" ? "Non disponibile nella demo." : "Prima va eseguito l'aggiornamento del database (002_telemetria_reset.sql)."}</p></div>`;
      return;
    }
    // Il reset lavora sul nome di classe del gioco (es. "Hyper"), mostrato col nome leggibile
    const classes = [...new Set(d.rows.map((r) => r.rawCls))].filter(Boolean).sort();
    $app.innerHTML = head + `
      <div class="panel reset">
        <div class="reset-body" id="rsBody">
          <p>Le classifiche scelte ripartono da zero. I record di adesso <b>non vengono cancellati</b>: restano consultabili dal menu <b>Classifica → Archivio</b>.</p>
          <label>Cosa azzerare<select id="rsClass"><option value="">Tutte le classi</option>${classes.map((c) => `<option value="${esc(c)}">Solo ${esc(clsLabel(clsId(c)))}</option>`).join("")}</select></label>
          <label>Nome del reset<input id="rsLabel" maxlength="60" placeholder="Patch 1.3" autocomplete="off"></label>
          <label>PIN<input id="rsPin" type="password" inputmode="numeric" maxlength="12" autocomplete="off"></label>
          <div class="rs-msg" id="rsMsg"></div>
          <div class="rs-actions"><button class="btn" id="rsCheck">Continua</button></div>
        </div>
      </div>`;
    const $msg = document.getElementById("rsMsg");
    const say = (t, bad = true) => { $msg.textContent = t; $msg.className = "rs-msg " + (bad ? "bad" : "good"); };
    const errText = (res) => {
      if (res.error === "wrong_pin") return `PIN sbagliato. Tentativi rimasti: ${res.remaining}.`;
      if (res.error === "locked") return `Troppi tentativi sbagliati: reset bloccato fino alle ${new Date(res.until).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}.`;
      if (res.error === "no_pin") return "PIN non ancora impostato: impostalo dal SQL Editor con set_reset_pin.";
      if (res.error === "class") return "Classe non trovata.";
      return "Errore: riprova.";
    };
    const btn = document.getElementById("rsCheck");
    btn.addEventListener("click", async () => {
      const body = {
        p_pin: document.getElementById("rsPin").value.trim(),
        p_class: document.getElementById("rsClass").value || null,
        p_label: document.getElementById("rsLabel").value.trim() || null,
        p_confirm: false,
      };
      if (!/^[0-9]{6,12}$/.test(body.p_pin)) return say("Il PIN è di 6-12 cifre.");
      btn.disabled = true;
      say("Controllo il PIN…", false);
      let res;
      try { res = await source().reset(body); } catch { btn.disabled = false; return say("Server non raggiungibile."); }
      btn.disabled = false;
      if (!res.ok) return say(errText(res));
      const scope = body.p_class ? `della classe ${body.p_class}` : "di tutte le classi";
      document.getElementById("rsBody").innerHTML = `
        <div class="rs-confirm">
          <h2>Confermi il reset?</h2>
          <p>Verranno archiviati <b>${res.records}</b> giri migliori ${esc(scope)}${body.p_label ? ` con il nome «${esc(body.p_label)}»` : ""}. Da adesso le classifiche ${esc(scope)} ripartono da zero.</p>
          <div class="rs-msg" id="rsMsg2"></div>
          <div class="rs-actions"><button class="btn danger" id="rsGo">Sì, resetta</button><a class="btn ghost" href="${homeHref()}">Annulla</a></div>
        </div>`;
      const go = document.getElementById("rsGo");
      go.addEventListener("click", async () => {
        go.disabled = true;
        const $m2 = document.getElementById("rsMsg2");
        let done;
        try { done = await source().reset({ ...body, p_confirm: true }); } catch { go.disabled = false; $m2.textContent = "Server non raggiungibile."; $m2.className = "rs-msg bad"; return; }
        if (!done.ok) { go.disabled = false; $m2.textContent = errText(done); $m2.className = "rs-msg bad"; return; }
        document.getElementById("rsBody").innerHTML = `<div class="rs-confirm"><h2>Reset fatto</h2>
          <p>Le classifiche ${esc(scope)} ripartono da zero. I ${done.records} record di prima sono nell'archivio.</p>
          <div class="rs-actions"><a class="btn" href="${homeHref()}">Vai alle classifiche</a></div></div>`;
        clearCaches();
        state.era = null;
        state.reloadOnHome = true; // i dati si ricaricano tornando alle classifiche
      });
    });
  }

  // Cancella un giro preciso: il server lo segna "non valido"; se era il migliore sale il migliore rimasto
  function pinErrText(res) {
    if (res.error === "wrong_pin") return `PIN sbagliato. Tentativi rimasti: ${res.remaining}.`;
    if (res.error === "locked") return `Troppi tentativi sbagliati: bloccato fino alle ${new Date(res.until).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}.`;
    if (res.error === "no_pin") return "PIN non ancora impostato: impostalo dal SQL Editor con set_reset_pin.";
    if (res.error === "missing") return "Giro non trovato (forse è già stato cancellato).";
    if (res.error === "not_valid") return "Questo giro è già non valido: non è in classifica.";
    if (res.error === "demo") return "Non disponibile nella demo.";
    return "Errore: riprova.";
  }

  function renderDelete() {
    const lapId = Number(state.view.key);
    const head = viewHead("Cancella tempo", "Per togliere un tempo sbagliato dalla classifica");
    if (state.mode === "demo" || state.data.legacy || !Number.isFinite(lapId)) {
      $app.innerHTML = head + `<div class="empty" style="padding:40px"><p>${state.mode === "demo" ? "Non disponibile nella demo." : "Non disponibile."}</p></div>`;
      return;
    }
    const r = state.data.rows.find((x) => x.lapId === lapId);
    const what = r ? `il tempo <b>${fmtLap(r.best)}</b> di <b>${esc(r.nick)}</b> (${esc(r.track)} · ${esc(r.car)})` : "questo giro";
    $app.innerHTML = head + `
      <div class="panel reset">
        <div class="reset-body" id="dlBody">
          <p>Stai per cancellare ${what}. Il giro diventa <b>non valido</b>: se era il giro migliore, al suo posto sale il miglior giro rimasto del pilota.</p>
          <label>PIN (lo stesso del reset)<input id="dlPin" type="password" inputmode="numeric" maxlength="12" autocomplete="off"></label>
          <div class="rs-msg" id="dlMsg"></div>
          <div class="rs-actions"><button class="btn" id="dlCheck">Continua</button><a class="btn ghost" href="${homeHref()}">Annulla</a></div>
        </div>
      </div>`;
    const $msg = document.getElementById("dlMsg");
    const say = (t, bad = true) => { $msg.textContent = t; $msg.className = "rs-msg " + (bad ? "bad" : "good"); };
    const btn = document.getElementById("dlCheck");
    const $pin = document.getElementById("dlPin");
    $pin.focus();
    $pin.addEventListener("keydown", (e) => { if (e.key === "Enter") btn.click(); });
    btn.addEventListener("click", async () => {
      const body = { p_pin: $pin.value.trim(), p_lap_id: lapId, p_confirm: false };
      if (!/^[0-9]{6,12}$/.test(body.p_pin)) return say("Il PIN è di 6-12 cifre.");
      btn.disabled = true;
      say("Controllo il PIN…", false);
      let res;
      try { res = await source().deleteLap(body); } catch (e) { btn.disabled = false; return say(/HTTP 404/.test(e.message) ? "Prima va eseguito l'aggiornamento del database (004_cancella_tempi.sql)." : "Server non raggiungibile."); }
      btn.disabled = false;
      if (!res.ok) return say(pinErrText(res));
      const when = new Date(res.driven_at).toLocaleString("it-IT", { dateStyle: "medium", timeStyle: "short" });
      const after = !res.is_best
        ? "Non è il giro migliore: il tempo in classifica non cambia."
        : res.next != null
          ? `In classifica al suo posto va il suo miglior giro rimasto: <b>${fmtLap(num(res.next))}</b>.`
          : "Non ha altri giri validi: esce da questa classifica.";
      document.getElementById("dlBody").innerHTML = `
        <div class="rs-confirm">
          <h2>Confermi?</h2>
          <p>Cancello il giro <b>${fmtLap(num(res.lap_time))}</b> di <b>${esc(res.nick)}</b> · ${esc(res.track)} · ${esc(res.car)} · ${esc(when)}.</p>
          <p>${after}</p>
          <div class="rs-msg" id="dlMsg2"></div>
          <div class="rs-actions"><button class="btn danger" id="dlGo">Sì, cancella</button><a class="btn ghost" href="${homeHref()}">Annulla</a></div>
        </div>`;
      const go = document.getElementById("dlGo");
      go.addEventListener("click", async () => {
        go.disabled = true;
        const $m2 = document.getElementById("dlMsg2");
        let done;
        try { done = await source().deleteLap({ ...body, p_confirm: true }); } catch { go.disabled = false; $m2.textContent = "Server non raggiungibile."; $m2.className = "rs-msg bad"; return; }
        if (!done.ok) { go.disabled = false; $m2.textContent = pinErrText(done); $m2.className = "rs-msg bad"; return; }
        const msg = done.removed ? "Il pilota esce da questa classifica." : done.new_best != null ? `Nuovo giro migliore del pilota: ${fmtLap(num(done.new_best))}.` : "La classifica è aggiornata.";
        document.getElementById("dlBody").innerHTML = `<div class="rs-confirm"><h2>Tempo cancellato</h2>
          <p>${esc(msg)}</p>
          <div class="rs-actions"><a class="btn" href="${homeHref()}">Vai alle classifiche</a></div></div>`;
        clearCaches();
        state.reloadOnHome = true; // i dati si ricaricano tornando alle classifiche
      });
    });
  }

  // ---------------------------------------------------------------- spazio sul server e pulizia giri
  const mb = (b) => Math.round(num(b) / 1048576).toLocaleString("it-IT") + " MB";

  // Contatore in alto: spazio occupato dal database / limite del piano gratuito di Supabase
  async function loadUsage() {
    try {
      state.usage = await source().usage();
    } catch {
      state.usage = null; // database senza 009_spazio_pulizia.sql, o server non raggiungibile
    }
    const u = state.usage;
    $dbUsage.hidden = !u;
    if (!u) return;
    const p = Math.min(1, num(u.used_bytes) / num(u.limit_bytes));
    $dbUsage.className = "usage " + (p >= 0.9 ? "bad" : p >= 0.7 ? "warn" : "ok");
    $dbUsage.querySelector("i").style.width = Math.max(3, Math.round(p * 100)) + "%";
    $dbUsage.querySelector(".usage-txt").textContent = `${mb(u.used_bytes)} / ${mb(u.limit_bytes)}`;
    if (state.view?.type === "pulizia") renderPurge();
  }

  // Versioni dei programmi: ognuno ha le sue Release nel repository pubblico ("tracker-v", "dashboard-v",
  // "ingegnere-v", vedi irl_tracker/updater.py); fino alla 1.7.0 Dashboard e Ingegnere stavano in quelle del tracker.
  // Sul sito sempre due per programma: la più nuova e la precedente. Una Release segnata "pre-release" su GitHub è
  // ritirata: non compare qui e i tracker non la installano
  const PROGRAMS = [
    { name: "iRL Tracker", tags: ["tracker-v"], files: ["iRL-Tracker.exe", "LMU-Tracker.exe"], what: "manda i giri" },
    { name: "iRL Dashboard", tags: ["dashboard-v", "tracker-v"], files: ["iRL-Dashboard.exe"], what: "i dati sopra il cruscotto" },
    { name: "iRL Ingegnere", tags: ["ingegnere-v", "tracker-v"], files: ["iRL-Ingegnere.exe"], what: "i consigli a voce" },
  ];
  const RELEASES_PAGE = "https://github.com/Roberto-69/lmu-telemetry/releases";
  async function loadTrackerVersion() {
    try {
      const res = await fetch("https://api.github.com/repos/Roberto-69/lmu-telemetry/releases?per_page=100");
      if (!res.ok) throw new Error("HTTP " + res.status);
      const rels = (await res.json()).filter((r) => !r.draft && !r.prerelease);
      state.trackers = PROGRAMS.map((p) => ({
        ...p,
        list: rels.map((r) => {
          const tag = p.tags.find((t) => r.tag_name.startsWith(t));
          const v = tag && /^(\d+)\.(\d+)\.(\d+)$/.exec(r.tag_name.slice(tag.length));
          const exe = v && p.files.map((f) => r.assets.find((a) => a.name === f)).find(Boolean);
          // le note di una Release del tracker parlano del tracker: per gli altri due non si mostrano
          return exe && { v: v.slice(1).map(Number), exe: exe.browser_download_url, size: exe.size, at: r.published_at, notes: tag === p.tags[0] ? r.body || "" : "" };
        }).filter(Boolean).sort((a, b) => b.v[0] - a.v[0] || b.v[1] - a.v[1] || b.v[2] - a.v[2]).slice(0, 2),
      })).filter((p) => p.list.length);
      const trk = state.trackers.find((p) => p.name === "iRL Tracker");
      if (trk) {
        $trkVer.textContent = "Tracker " + trk.list[0].v.join(".");
        $trkVer.hidden = false;
      }
    } catch {
      state.trackers = []; // senza GitHub la versione in alto resta nascosta
    }
    if (state.view?.type === "tracker") renderTracker();
  }

  function renderTracker() {
    const head = viewHead("Programmi", "Ognuno ha la sua versione: quella nuova e la precedente");
    const list = state.trackers;
    if (!list) {
      $app.innerHTML = head + `<div class="loading"><div class="spinner"></div>Cerco le versioni…</div>`;
      return;
    }
    if (!list.length) {
      $app.innerHTML = head + `<div class="empty" style="padding:40px"><p>Non riesco a leggere le versioni adesso. <a class="foot-link" href="${RELEASES_PAGE}" target="_blank" rel="noopener">Aprile su GitHub</a>.</p></div>`;
      return;
    }
    const card = (p, t, i) => `
      <div class="panel reset trk">
        <div class="reset-body">
          <div class="trk-head"><h2>${p.name} ${t.v.join(".")}</h2><span class="badge ${i ? "" : "rec"}">${i ? "PRECEDENTE" : "NUOVA"}</span></div>
          <p>${p.what} · ${new Date(t.at).toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" })} · ${Math.round(t.size / 1048576)} MB</p>
          <p>${esc(t.notes)}</p>
          <div class="rs-actions"><a class="btn${i ? " ghost" : ""}" href="${esc(t.exe)}">Scarica la ${t.v.join(".")}</a></div>
        </div>
      </div>`;
    $app.innerHTML = head + list.map((p) => `<div class="trk-list">${p.list.map((t, i) => card(p, t, i)).join("")}</div>`).join("") + `
      <div class="panel reset trk-help">
        <div class="reset-body">
          <h2>Di solito non serve scaricare niente</h2>
          <p>Il tracker si aggiorna da solo, a gioco chiuso, e aggiorna anche iRL Dashboard e iRL Ingegnere se li hai, ognuno solo quando ne esce una versione più nuova della tua. Per averla subito, anche col gioco aperto: clic destro sull'icona e <b>Aggiorna ora</b> (nella 1.5.1 e nelle precedenti la voce si chiama "Cerca aggiornamenti" e aspetta che chiudi il gioco).</p>
          <h2>Se la versione nuova ti dà problemi</h2>
          <ol>
            <li>Clic destro sull'icona del tracker vicino all'orologio e metti la spunta a <b>Non aggiornare in automatico</b>.</li>
            <li>Dallo stesso menu scegli <b>Esci</b>.</li>
            <li>Scarica qui la versione precedente e mettila al posto di quella che avevi, con lo stesso nome (es. <b>iRL-Tracker.exe</b>).</li>
            <li>Aprila: login e giri restano. Se Windows avvisa, <b>Ulteriori informazioni</b> e poi <b>Esegui comunque</b>.</li>
          </ol>
          <p>Quando il problema è risolto togli la spunta: si aggiorna da solo.</p>
        </div>
      </div>`;
  }

  function renderPurge() {
    const head = viewHead("Spazio e pulizia giri", "Il giorno 1 di ogni mese si fa da sola: qui si può fare prima");
    const u = state.usage;
    if (!u) {
      $app.innerHTML = head + `<div class="empty" style="padding:40px"><p>${state.mode === "demo" ? "Non disponibile nella demo." : "Prima va eseguito l'aggiornamento del database (009_spazio_pulizia.sql)."}</p></div>`;
      return;
    }
    if (document.getElementById("pgBody")?.dataset.busy) return; // non ridisegnare mentre si sta confermando
    const p = Math.round((num(u.used_bytes) / num(u.limit_bytes)) * 100);
    $app.innerHTML = head + `
      <div class="panel reset">
        <div class="reset-body" id="pgBody">
          <div class="pg-usage">
            <div class="pg-big mono">${mb(u.used_bytes)} <span>/ ${mb(u.limit_bytes)} · ${p}%</span></div>
            <div class="usage-bar big ${p >= 90 ? "bad" : p >= 70 ? "warn" : "ok"}"><i style="width:${Math.max(2, Math.min(100, p))}%"></i></div>
            <div class="pg-rows">
              <span>Giri salvati <b>${num(u.laps).toLocaleString("it-IT")}</b> · ${mb(u.laps_bytes)}</span>
              <span>Telemetrie <b>${num(u.traces).toLocaleString("it-IT")}</b> · ${mb(u.traces_bytes)}</span>
              <span>Giri dei mesi passati (non migliori) <b>${num(u.month_purge).toLocaleString("it-IT")}</b></span>
            </div>
          </div>
          <p>La pulizia cancella i giri che <b>non</b> sono un giro migliore, con la loro telemetria. I giri migliori di ogni classifica e la loro telemetria <b>restano sempre</b>. Spariscono dalle liste "Tutti i giri" e dai grafici dei progressi.</p>
          <label>Cosa cancellare<select id="pgScope">
            <option value="month">Come il giorno 1: i giri dei mesi passati</option>
            <option value="all">Tutti i giri, tranne quelli della serata di oggi</option>
          </select></label>
          <label>PIN (lo stesso di "Cancella tempo")<input id="pgPin" type="password" inputmode="numeric" maxlength="12" autocomplete="off"></label>
          <div class="rs-msg" id="pgMsg"></div>
          <div class="rs-actions"><button class="btn" id="pgCheck">Continua</button><a class="btn ghost" href="${homeHref()}">Annulla</a></div>
        </div>
      </div>`;
    const $body = document.getElementById("pgBody");
    const $msg = document.getElementById("pgMsg");
    const say = (t, bad = true) => { $msg.textContent = t; $msg.className = "rs-msg " + (bad ? "bad" : "good"); };
    const btn = document.getElementById("pgCheck");
    const $pin = document.getElementById("pgPin");
    $pin.addEventListener("keydown", (e) => { if (e.key === "Enter") btn.click(); });
    btn.addEventListener("click", async () => {
      const scope = document.getElementById("pgScope").value;
      const body = { p_pin: $pin.value.trim(), p_scope: scope, p_confirm: false };
      if (!/^[0-9]{6,12}$/.test(body.p_pin)) return say("Il PIN è di 6-12 cifre.");
      btn.disabled = true;
      say("Controllo il PIN…", false);
      let res;
      try { res = await source().purge(body); } catch (e) { btn.disabled = false; return say(/HTTP 404/.test(e.message) ? "Prima va eseguito l'aggiornamento del database (009_spazio_pulizia.sql)." : "Server non raggiungibile."); }
      btn.disabled = false;
      if (!res.ok) return say(pinErrText(res));
      if (!res.laps) return say("Non c'è niente da cancellare: restano solo giri migliori o giri recenti.", false);
      const until = new Date(res.cutoff).toLocaleString("it-IT", { dateStyle: "medium", timeStyle: "short" });
      $body.dataset.busy = "1";
      $body.innerHTML = `
        <div class="rs-confirm">
          <h2>Confermi la pulizia?</h2>
          <p>Cancello <b>${num(res.laps).toLocaleString("it-IT")}</b> giri fatti prima del <b>${esc(until)}</b> che non sono giri migliori, con la loro telemetria. Non si può annullare.</p>
          <div class="rs-msg" id="pgMsg2"></div>
          <div class="rs-actions"><button class="btn danger" id="pgGo">Sì, cancella</button><a class="btn ghost" href="${homeHref()}">Annulla</a></div>
        </div>`;
      const go = document.getElementById("pgGo");
      const $m2 = document.getElementById("pgMsg2");
      go.addEventListener("click", async () => {
        go.disabled = true;
        $m2.textContent = "Cancello…";
        $m2.className = "rs-msg good";
        let done;
        try { done = await source().purge({ ...body, p_confirm: true }); } catch { go.disabled = false; $m2.textContent = "Server non raggiungibile."; $m2.className = "rs-msg bad"; return; }
        if (!done.ok) { go.disabled = false; $m2.textContent = pinErrText(done); $m2.className = "rs-msg bad"; return; }
        $body.innerHTML = `<div class="rs-confirm"><h2>Pulizia fatta</h2>
          <p>Cancellati <b>${num(done.laps).toLocaleString("it-IT")}</b> giri${done.traces ? ` e ${num(done.traces).toLocaleString("it-IT")} telemetrie scadute` : ""}.</p>
          <p>Il contatore in alto può scendere di poco: il database tiene lo spazio liberato e lo riusa per i giri nuovi, quindi per un bel po' non cresce. Per farlo scendere davvero: SQL Editor di Supabase, <code>vacuum full public.lap_traces, public.laps;</code></p>
          <div class="rs-actions"><a class="btn" href="${homeHref()}">Vai alle classifiche</a></div></div>`;
        clearCaches();
        state.reloadOnHome = true; // i dati si ricaricano tornando alle classifiche
        loadUsage();
      });
    });
  }

  // ---------------------------------------------------------------- generale
  function renderEmpty() {
    if (isF1()) {
      $app.innerHTML = `
      <div class="empty">
        <img src="icons/icon-192.png" alt="" width="64" height="64" style="border-radius:16px;opacity:.9">
        <h2>Nessun giro di F1 ancora</h2>
        <p>Qui arriveranno classifiche, telemetria e batteria dei giri di F1 25 (stagione 2026), mandati da <b>iRL Tracker</b>.</p>
        <button class="btn" id="goDemo">Guarda la demo</button>
      </div>`;
      document.getElementById("goDemo").addEventListener("click", () => setMode("demo"));
      return;
    }
    $app.innerHTML = `
      <div class="empty">
        <img src="icons/icon-192.png" alt="" width="64" height="64" style="border-radius:16px;opacity:.9">
        <h2>Nessun giro ancora</h2>
        <p>Avvia <b>iRL-Tracker</b>, scendi in pista e fai qualche giro: i tempi compariranno qui da soli.</p>
        <button class="btn" id="goDemo">Guarda la demo</button>
      </div>`;
    document.getElementById("goDemo").addEventListener("click", () => setMode("demo"));
  }

  // ---------------------------------------------------------------- home: logo grande e scelta del gioco
  function renderHome() {
    const raw = state.raw;
    const meta = (g, none) => {
      if (!raw || raw.legacy) return none;
      const pb = raw.pb.filter((p) => gameOf(p) === g);
      return pb.length ? `${new Set(pb.map((p) => p.track_id)).size} piste · ${new Set(pb.map((p) => p.driver_id)).size} piloti` : none;
    };
    const lmuMeta = meta("lmu", "Classifiche e telemetria");
    const f1Meta = meta("f1_25", "In arrivo");
    $app.innerHTML = `
      <section class="home">
        <img src="icons/logo-firl-big.png" alt="iRL Championship - Italian Racing League" class="home-logo" width="1400" height="373">
        <div class="home-sub">I tempi del gruppo</div>
        <div class="home-games">
          <a class="game-btn lmu" href="#lmu" aria-label="Le Mans Ultimate: ${esc(lmuMeta)}">
            <svg class="g-art" viewBox="0 0 400 220" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
              <defs>
                <linearGradient id="gaNight" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d1a33"/><stop offset="1" stop-color="#05070c"/></linearGradient>
                <linearGradient id="gaBeam" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".9"/></linearGradient>
              </defs>
              <rect width="400" height="220" fill="url(#gaNight)"/>
              <path d="M150 220 C 250 170, 300 110, 420 95 L 420 140 C 320 150, 280 190, 230 220 Z" fill="#141b29"/>
              <path class="ga-streak" d="M170 214 C 260 168, 310 120, 420 106" stroke="url(#gaBeam)" stroke-width="3" fill="none"/>
              <path class="ga-streak s2" d="M205 218 C 285 178, 320 136, 420 124" stroke="#ff3b30" stroke-opacity=".8" stroke-width="2.5" fill="none"/>
              <path class="ga-streak s3" d="M190 216 C 275 172, 315 128, 420 115" stroke="url(#gaBeam)" stroke-opacity=".5" stroke-width="1.5" fill="none"/>
              <g class="ga-stars" fill="#fff"><circle cx="250" cy="30" r="1"/><circle cx="330" cy="18" r="1.2"/><circle cx="380" cy="48" r=".8"/><circle cx="290" cy="60" r=".7"/><circle cx="360" cy="80" r=".9"/></g>
            </svg>
            <span class="g-classes" aria-hidden="true"><i class="hy"></i><i class="p2"></i><i class="gt"></i></span>
            <span class="g-tag">Endurance · multiclasse</span>
            <span class="g-name">Le Mans<br>Ultimate</span>
            <span class="g-foot"><span class="g-meta">${esc(lmuMeta)}</span><span class="g-go">Entra →</span></span>
          </a>
          <a class="game-btn f1" href="#f1" aria-label="F1 25: ${esc(f1Meta)}">
            <svg class="g-art" viewBox="0 0 400 220" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
              <defs>
                <linearGradient id="gaDay" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1a1d26"/><stop offset="1" stop-color="#2a0d10"/></linearGradient>
                <pattern id="gaKerb" width="28" height="14" patternUnits="userSpaceOnUse" patternTransform="skewX(-25)"><rect width="14" height="14" fill="#e8202a"/><rect x="14" width="14" height="14" fill="#f2f2f2"/></pattern>
              </defs>
              <rect width="400" height="220" fill="url(#gaDay)"/>
              <path d="M140 220 Q 300 200 420 60 L 420 220 Z" fill="#11141b"/>
              <path d="M140 220 Q 300 200 420 60" stroke="url(#gaKerb)" stroke-width="12" fill="none"/>
              <path class="ga-line" d="M210 220 Q 330 180 420 92" stroke="#fff" stroke-opacity=".35" stroke-width="1.5" stroke-dasharray="6 8" fill="none"/>
              <g class="ga-tyres" fill="none" stroke-width="5">
                <circle cx="262" cy="40" r="15" stroke="#e8202a"/><circle cx="300" cy="40" r="15" stroke="#ffd100"/><circle cx="338" cy="40" r="15" stroke="#f2f2f2"/>
              </g>
            </svg>
            <span class="g-tag">Monoposto · stagione 2026</span>
            <span class="g-name">F1 25</span>
            <span class="g-foot"><span class="g-meta">${esc(f1Meta)}</span><span class="g-go">Entra →</span></span>
          </a>
        </div>
        <p class="home-legal">iRL Championship è un progetto amatoriale, gratuito e senza scopo di lucro, non ufficiale.
          Non è affiliato, collegato, sponsorizzato né approvato da Motorsport Games, Studio 397, Electronic Arts,
          Codemasters, Formula One Licensing B.V., Automobile Club de l'Ouest (ACO) o FIA WEC.
          Le Mans Ultimate, EA SPORTS F1 25, F1, Le Mans e tutti i marchi, nomi e loghi collegati appartengono ai
          rispettivi proprietari e sono citati solo per indicare il gioco a cui si riferiscono i tempi.
          <a href="licenze.html" class="foot-link">Dettagli</a></p>
      </section>`;
  }

  function render() {
    document.body.dataset.section = state.section;
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", !state.view && t.dataset.tab === state.tab));
    // nome del prodotto sempre "iRL Telemetry"; il gioco è solo la sezione ("iRL TELEMETRY · F1 25")
    const $brandGame = document.querySelector(".brand-game");
    $brandGame.hidden = state.section === "home";
    document.title = state.section === "home" ? "iRL Telemetry" : `iRL Telemetry · ${GAME_NAME[state.game]}`;
    if (state.section === "home") return renderHome();
    $brandGame.textContent = GAME_NAME[state.game].toUpperCase();
    $footGame.textContent = GAME_NAME[state.game];
    $footReset.href = H("reset");
    if (state.view?.type === "tracker") return renderTracker(); // non servono i tempi
    if (state.needLoad) { state.needLoad = false; state.data = null; load(); }
    if (!state.data) {
      $app.innerHTML = `<div class="loading"><div class="spinner"></div>Carico i tempi…</div>`;
      return;
    }
    if (state.data.game !== state.game) {
      // cambio di sezione: stessi dati scaricati, si rifà solo la classifica del gioco giusto
      state.data = build(state.raw);
      updateBaseline(state.raw);
    }
    if (isF1() && state.kind === "lico") state.kind = "pace";
    if (state.view?.type === "giri") renderLaps();
    else if (state.view?.type === "confronto") renderCompare();
    else if (state.view?.type === "reset") renderReset();
    else if (state.view?.type === "cancella") renderDelete();
    else if (state.view?.type === "pulizia") renderPurge();
    else if (state.tab === "feed") renderFeed();
    else if (state.tab === "drivers") renderDrivers();
    else renderBoard();
  }

  function setStatus() {
    if (state.mode === "demo") {
      $status.className = "status demo";
      $status.innerHTML = `DEMO <a href="?" style="color:inherit;opacity:.7;margin-left:4px">esci</a>`;
    } else {
      $status.className = "status live";
      $status.textContent = "LIVE";
    }
  }

  function setMode(mode) {
    state.mode = mode;
    const url = new URL(location.href);
    if (mode === "demo") url.searchParams.set("demo", "1");
    else url.searchParams.delete("demo");
    history.replaceState(null, "", url);
    clearCaches();
    state.trackId = null;
    state.era = null;
    load();
  }

  function applyData(raw, compare) {
    const prev = state.data;
    state.raw = raw;
    state.data = build(raw);
    updateBaseline(raw);
    if (compare && prev && prev.game === state.data.game && state.mode === "live" && !state.era) markMoves(prev, state.data);
    setStatus();
    $updated.textContent = `Aggiornato alle ${new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
    // nelle pagine di dettaglio non si ridisegna: i dati nuovi si vedono tornando alla classifica
    if (!state.view || !compare) render();
  }

  async function load(silent) {
    lastFull = Date.now();
    $refresh.classList.add("spin");
    if (!silent && !state.data && state.section !== "home") $app.innerHTML = `<div class="loading"><div class="spinner"></div>Carico i tempi…</div>`;
    loadUsage();
    try {
      const raw = await source().overview();
      // sfida: quella del gioco aperto si aggiorna sul posto, quella dell'altro si ricarica quando si apre
      for (const g of Object.keys(state.challenge)) if (g !== state.game || !silent) delete state.challenge[g];
      for (const g of Object.keys(state.feedLaps)) if (g !== state.game || !silent) delete state.feedLaps[g];
      for (const g of Object.keys(state.totals)) if (g !== state.game || !silent) delete state.totals[g];
      applyData(raw, !!silent);
      if (silent && state.feedLaps[state.game]) loadFeed(state.game);
      if (silent && state.section !== "home") loadChallenge(state.game).then(() => { if (state.totals[state.game]) loadTotals(state.game); });
    } catch (e) {
      $status.className = "status error";
      $status.textContent = "OFFLINE";
      if (!state.data && state.section !== "home") {
        $app.innerHTML = `<div class="empty"><h2>Server non raggiungibile</h2><p>Controlla la connessione e riprova.</p>
          <div style="display:flex;gap:8px"><button class="btn" id="retry">Riprova</button><button class="btn ghost" id="goDemo">Guarda la demo</button></div></div>`;
        document.getElementById("retry").addEventListener("click", () => load());
        document.getElementById("goDemo").addEventListener("click", () => setMode("demo"));
      }
    } finally {
      $refresh.classList.remove("spin");
    }
  }

  document.querySelectorAll(".tab").forEach((t) =>
    t.addEventListener("click", () => {
      state.tab = t.dataset.tab;
      persist();
      if (state.view || state.section === "home") goHome();
      else render();
    })
  );
  $refresh.addEventListener("click", () => { clearCaches(); load(true); });
  window.addEventListener("hashchange", () => {
    parseHash();
    window.scrollTo(0, 0);
    if (!state.view && state.reloadOnHome) {
      state.reloadOnHome = false;
      state.data = null;
      return load();
    }
    render();
  });
  parseHash();
  render();
  setInterval(pollLive, LIVE_POLL_MS);
  // tornando sull'app (telefono sbloccato, scheda riaperta) controlla subito
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pollLive(); });

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  load();
  loadTrackerVersion();
})();
