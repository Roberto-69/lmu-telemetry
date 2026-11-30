/* LMU Telemetry - modalità ingegnere della traiettoria 2D/3D.
 * Accompagna il pilota curva per curva: fa vedere la curva, si ferma, torna indietro al rallentatore fino al punto
 * dell'errore, lo spiega e chiede se procedere o se servono altre spiegazioni.
 * I conti (chi perde, perché, gomme) arrivano già fatti da compare.js: qui c'è solo il racconto e la regia.
 *
 * create(host): host = {
 *   box, nick, refNick, step, n, accent(colore tuo), purple(colore riferimento),
 *   corners: [{ i, name, real, a, b, apex, start, g, dIn, dOut, finds: [{ tag, txt, adv, key, i, good }], rows, tyre }],
 *   tyres: HTML del riassunto gomme, summary: HTML di cosa lavorare,
 *   play(da, finoA, velocità, finito)  riproduzione: "da" null = continua da dove sono le auto
 *   pause(), moving(), resume(), here() indice della tua auto, close() }
 */
(function () {
  "use strict";
  const sg = (d) => `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(3)}`;

  // "spiegami meglio": perché succede e un esercizio per correggerlo
  const MORE = {
    "Staccata": ["Ogni metro di freno in meno è un metro in cui resti a velocità da rettilineo. Frenare presto dà sicurezza, ma poi si arriva in curva già lenti e si aspetta.",
      "Prendi un riferimento fisso a bordo pista (cartello, cordolo, cambio d'asfalto) e spostalo avanti di 5 m per giro. Quando arrivi lungo all'apice, torna indietro di 5 m: quello è il tuo punto."],
    "Freno": ["All'inizio della staccata l'auto va forte e il carico aerodinamico schiaccia le gomme: è lì che il freno può essere premuto di più. Se premi piano, la frenata si allunga.",
      "Nei primi metri premi deciso, poi alleggerisci mano a mano che la velocità scende: un triangolo, non un rettangolo. Se senti bloccare, il picco va bene ma devi rilasciare prima."],
    "Rilascio freno": ["Finché c'è un po' di freno il peso sta davanti e le gomme anteriori girano meglio. Se lo lasci di colpo prima dell'apice il muso si alza, l'auto allarga e devi aspettare.",
      "Conta mentalmente mentre giri il volante: più volante metti, meno freno tieni, fino ad arrivare a zero vicino all'apice. Provalo prima in una curva lenta."],
    "Senza pedali": ["Quando non freni e non acceleri l'auto rallenta senza motivo. Di solito vuol dire che hai frenato troppo, oppure che non sei sicuro del grip.",
      "Stacca un filo più tardi e tieni il freno leggero fino a quando sei pronto per il gas: un pedale deve sempre lavorare. (Se stavi facendo lift and coast per risparmiare, qui va bene così.)"],
    "Centro curva": ["La velocità minima è quella che paghi di più: pochi km/h a centro curva restano per tutta l'uscita.",
      "Alza la velocità di 2 km/h per giro lasciando prima il freno. Se l'auto allarga verso l'esterno sei al limite: allora il tempo va cercato nella linea, non nella velocità."],
    "Gas": ["Il gas pieno si può dare solo quando il volante si sta raddrizzando. Se sei ancora molto girato, l'auto allarga o pattina e devi aspettare.",
      "Ritarda un filo il punto di corda: l'auto è già dritta verso l'uscita e puoi aprire prima. Apri in modo progressivo, ma una volta sola, senza ripensamenti."],
    "Uscita": ["La velocità con cui esci te la porti per tutto il rettilineo: 3 km/h in uscita valgono molto più di 3 km/h in ingresso.",
      "Prova per qualche giro a entrare un po' più piano e a usare tutta la pista in uscita, fino al cordolo. Se in uscita ti avanza asfalto, potevi andare più forte."],
    "Marcia": ["La marcia cambia quanto spinge il motore e quanto frena quando lasci il gas: troppo corta fa pattinare e agita il posteriore, troppo lunga fa uscire piano.",
      "Prova due giri con una marcia e due con l'altra, guardando solo la velocità a fine rettilineo."],
    "Linea": ["La linea decide quanta strada fai e quanto devi girare. Una linea più rotonda permette più velocità, una più stretta accorcia la strada.",
      "Guarda la linea dell'altro nella vista 3D (trascina per alzare la camera) e cerca tre punti: dove entra, dove tocca l'interno, dove esce. Copiane uno alla volta."],
    "Gomme": ["Una gomma che striscia non gira di più: si scalda e si consuma. Un po' di slittamento è normale e serve per andare forte; oltre quel punto giri il volante e l'auto non risponde.",
      "Quando senti che il muso non gira, togli un po' di volante invece di aggiungerlo: la gomma riprende grip. Poi lavora su una velocità d'ingresso appena più bassa."],
    "Staccata tardi": ["Staccare tardi sembra un guadagno, ma se poi serve una frenata lunga e forte l'auto arriva all'apice troppo lenta e storta: quello che guadagni in staccata lo ripaghi doppio dopo.",
      "Anticipa la staccata di 5 m e usa quello spazio per lasciare il freno prima e più dolcemente. Guarda la velocità minima: deve salire."],
    "Troppo ingresso": ["Entrare più forte allunga la curva: l'auto resta girata più a lungo, il volante è ancora storto quando vorresti accelerare e perdi sul rettilineo.",
      "Togli 2-3 km/h in ingresso, punta un apice un po' più tardi e cerca di dare gas pieno 10 m prima. Se l'uscita migliora, tieni quella linea."],
    "Sovrasterzo": ["Il posteriore scivola quando perde peso: succede se lasci il freno di colpo, se scali troppo presto o se dai gas a volante girato.",
      "Scala una marcia più tardi e muovi i pedali più piano per due giri. Se scivola ancora, può essere l'assetto: senti i consigli di LMU Coach."],
    "Bloccaggio": ["Quando la velocità scende il carico aerodinamico sparisce e la gomma tiene meno: lo stesso pedale che prima andava bene adesso blocca la ruota.",
      "Premi forte subito e poi alleggerisci di continuo fino all'inserimento. Se blocca sempre lo stesso asse, sposta un po' la ripartizione di frenata."],
    "Pattinamento": ["La gomma che pattina si scalda in superficie e spinge meno: senti il motore salire ma l'auto non accelera.",
      "Apri il gas mentre raddrizzi il volante, al 50-70% e poi tutto. Se succede spesso, prova una marcia in più o il TC un punto più alto."],
    "In generale": ["Non c'è un errore grande: sono tanti piccoli dettagli sommati.", "Ripeti la curva al rallentatore e guarda nel riquadro in alto quando cambia il distacco: lì c'è il primo dettaglio da sistemare."],
  };

  function create(host) {
    const { box, corners, step, n } = host;
    let j = 0, st = "run", fx = 0, more = false, timer = 0, onlyLoss = false, seen = new Set(), dead = false;
    const list = () => (onlyLoss ? corners.filter((c) => c.g > 0.02 || c.finds.some((f) => !f.good)) : corners);
    let cs = list();
    const wait = (ms, f) => { clearTimeout(timer); timer = setTimeout(() => !dead && f(), ms); };
    const clampI = (i) => Math.max(0, Math.min(n - 1, Math.round(i)));

    // ---- regia
    function intro() {
      st = "intro";
      host.pause();
      draw();
    }
    // arriva alla curva da dove sono le auto (più veloce se è lontana), poi le riallinea e la fa vedere intera
    function approach() {
      clearTimeout(timer);
      st = "run"; fx = 0; more = false; seen = new Set();
      const c = cs[j], far = c.start - host.here();
      draw();
      if (far * step < 30) return pass();
      host.play(null, c.start, (f) => ((c.start - f) * step > 400 ? 4 : 2), pass);
    }
    function pass() {
      const c = cs[j];
      st = "pass";
      draw();
      const last = Math.max(c.apex + 100 / step, ...c.finds.map((f) => f.i + 30 / step));
      host.play(c.start, clampI(Math.min(c.b, last)), 1, () => {
        if (!c.finds.length) return talk();
        st = "back";
        draw();
        wait(1300, () => show(0));
      });
    }
    // torna indietro e rifà al rallentatore il pezzo fino al punto da spiegare
    function show(k) {
      clearTimeout(timer);
      const c = cs[j], f = c.finds[k];
      fx = k; more = false; st = "back"; seen.add(k);
      draw();
      host.play(clampI(Math.max(c.a, f.i - 80 / step)), clampI(f.i), 0.5, talk);
    }
    function talk() { st = "talk"; draw(); }
    function go(k) {
      clearTimeout(timer);
      j = Math.max(0, Math.min(cs.length - 1, k));
      fx = 0; more = false; seen = new Set();
      pass();
    }
    function next() {
      if (j >= cs.length - 1) { clearTimeout(timer); st = "end"; host.pause(); return draw(); }
      j++;
      approach();
    }
    // altre spiegazioni: prima il perché di questo punto, poi gli altri punti della curva
    function explain() {
      const c = cs[j];
      if (!more && c.finds[fx]) { more = true; return draw(); }
      const k = c.finds.findIndex((_, q) => !seen.has(q));
      if (k >= 0) show(k);
    }
    const left = () => { const c = cs[j]; return (c.finds[fx] && !more) || c.finds.some((_, q) => !seen.has(q)); };

    // ---- disegno
    const btn = (id, txt, cls = "") => `<button data-e="${id}" class="eb ${cls}">${txt}</button>`;
    function head(c) {
      const g = Math.abs(c.g) < 0.005 ? `<span class="eg">pari</span>` : `<span class="eg" style="color:var(--${c.g > 0 ? "red" : "green"})">${c.g > 0 ? "perdi" : "guadagni"} ${Math.abs(c.g).toFixed(3)} s</span>`;
      return `<div class="eh"><i class="ms-k">${c.i + 1}</i><b>${c.name}</b>${g}<span class="en">${j + 1}/${cs.length}</span>${btn("close", "✕", "x")}</div>`;
    }
    function draw() {
      if (dead) return;
      if (!cs.length) {
        box.innerHTML = `<div class="eh"><b>🎧 Ingegnere</b>${btn("close", "✕", "x")}</div><p>Su questo giro non ci sono curve da spiegare.</p>`;
        return;
      }
      const c = cs[j];
      let h = "";
      if (st === "intro") {
        const tot = corners.reduce((s, q) => s + Math.max(0, q.g), 0);
        h = `<div class="eh"><b>🎧 Ingegnere</b>${btn("close", "✕", "x")}</div>
          <p>Ciao <b style="color:var(--accent)">${host.nick}</b>! Facciamo il giro insieme contro <b style="color:var(--purple)">${host.refNick}</b>. A ogni curva mi fermo, torno indietro al rallentatore e ti spiego cosa succede e come migliorare.</p>
          <p class="es">Prima di ogni curva le auto ripartono affiancate: così si vede chi guadagna proprio lì. In curva lasci per strada <b>${tot.toFixed(2)} s</b> in tutto.</p>
          <label class="el"><input type="checkbox" data-e="only" ${onlyLoss ? "checked" : ""}> solo le curve dove c'è qualcosa da migliorare</label>
          <div class="ebs">${btn("start", "Partiamo ▶", "pri")}</div>`;
      } else if (st === "run" || st === "pass" || st === "back") {
        const f = c.finds[fx];
        const t = st === "run" ? "Andiamo alla prossima curva…" : st === "pass" ? "Guarda la curva intera…" : `Torno indietro: guarda bene <b>${f ? f.tag.toLowerCase() : "la curva"}</b> al rallentatore…`;
        h = head(c) + `<p class="es">${t}</p><div class="ebs">${btn("skip", "Salta ⏭")}</div>`;
      } else if (st === "talk") {
        const f = c.finds[fx];
        const chips = c.finds.length > 1 ? `<div class="ec">${c.finds.map((q, k) => `<button data-f="${k}" class="${k === fx ? "on" : ""}${seen.has(k) ? " seen" : ""}${q.good ? " good" : ""}">${q.tag}</button>`).join("")}</div>` : "";
        const sub = Math.abs(c.g) < 0.02 ? `Siete praticamente pari (${sg(c.g)} s).`
          : c.g > 0 ? `In tutta la curva ${sg(c.g)} s: ${sg(c.dIn)} in ingresso, ${sg(c.dOut)} in uscita.`
          : `Qui sei più veloce di ${host.refNick} di ${Math.abs(c.g).toFixed(3)} s.`;
        h = head(c) + `<p class="es">${sub}</p>${chips}`;
        if (f) {
          const m = MORE[f.key];
          h += `<div class="ef${f.good ? " good" : ""}"><span class="eng-t">${f.tag}</span><p>${f.txt}</p><p class="ea">→ ${f.adv}</p></div>`;
          if (more) {
            h += `${m ? `<p><b>Perché:</b> ${m[0]}</p>${f.good ? "" : `<p><b>Come allenarlo:</b> ${m[1]}</p>`}` : ""}
              <table class="et"><thead><tr><th></th><th style="color:var(--accent)">${host.nick}</th><th style="color:var(--purple)">${host.refNick}</th></tr></thead><tbody>${c.rows.map((r) => `<tr><th>${r[0]}</th><td>${r[1]}</td><td>${r[2]}</td></tr>`).join("")}</tbody></table>`;
          }
        } else h += `<div class="ef good"><p>Niente da correggere in questa curva: continua così.</p></div>`;
        if (c.tyre) h += `<p class="es">${c.tyre}</p>`;
        const rest = c.finds.filter((_, q) => !seen.has(q)).length;
        h += `<p class="eq">${left() ? `Tutto chiaro? Procedo, o vuoi altre spiegazioni${rest ? ` (${rest === 1 ? "c'è ancora un punto" : `ci sono ancora ${rest} punti`})` : ""}?` : "Su questa curva ti ho detto tutto. Procedo?"}</p>
          <div class="ebs">${btn("next", j < cs.length - 1 ? "Procedi ▶" : "Fine giro 🏁", "pri")}${left() ? btn("more", more || !f ? "Altro punto" : "Spiegami meglio") : ""}${btn("again", "↺ Rivedi")}${j ? btn("prev", "◀ Curva prima") : ""}</div>`;
      } else {
        const top = corners.filter((q) => q.g > 0.02).sort((p, q) => q.g - p.g).slice(0, 3);
        h = `<div class="eh"><b>🏁 Giro finito</b>${btn("close", "✕", "x")}</div>
          ${top.length ? `<p>Le tre cose da provare nel prossimo giro:</p><ol class="eo">${top.map((q) => { const f = q.finds.find((z) => !z.good); return `<li><b>${q.name}</b> <span style="color:var(--red)">${sg(q.g)} s</span>${f ? `<br>${f.adv}` : ""}</li>`; }).join("")}</ol>` : `<p>Nessuna curva con una perdita importante: gran giro.</p>`}
          ${host.summary}${host.tyres}
          <div class="ebs">${btn("restart", "Ricomincia ↺", "pri")}${btn("close", "Chiudi")}</div>`;
      }
      box.innerHTML = h;
      box.scrollTop = 0;
    }

    function act(id) {
      if (id === "start") { cs = list(); j = 0; if (!cs.length) { draw(); return; } host.play(0, 0, 1, () => {}); approach(); }
      else if (id === "next") next();
      else if (id === "more") explain();
      else if (id === "again") cs[j].finds.length ? show(fx) : pass();
      else if (id === "prev") go(j - 1);
      else if (id === "skip") { if (st === "run") pass(); else if (cs[j].finds.length && st === "pass") show(0); else { clearTimeout(timer); host.pause(); talk(); } }
      else if (id === "restart") { j = 0; intro(); }
      else if (id === "close") host.close();
    }
    const onClick = (e) => {
      const b = e.target.closest("button[data-e],button[data-f]");
      if (!b) return;
      if (b.dataset.f != null) show(+b.dataset.f);
      else act(b.dataset.e);
    };
    const onChange = (e) => { if (e.target.dataset.e === "only") onlyLoss = e.target.checked; };
    box.addEventListener("click", onClick);
    box.addEventListener("change", onChange);
    intro();

    return {
      // ▶ e barra spaziatrice: in corsa ferma/riprende, quando spiega va avanti
      toggle() {
        if (st === "intro") act("start");
        else if (st === "talk") next();
        else if (st === "end") act("restart");
        else if (host.moving()) host.pause();
        else if (!host.resume()) { if (st === "run") approach(); else pass(); }
      },
      // curva scelta dalla mappa o dalle liste
      corner(i) {
        let k = cs.findIndex((c) => c.i === i);
        if (k < 0) { onlyLoss = false; cs = list(); k = cs.findIndex((c) => c.i === i); }
        if (k >= 0) go(k);
      },
      dispose() {
        dead = true;
        clearTimeout(timer);
        box.removeEventListener("click", onClick);
        box.removeEventListener("change", onChange);
        box.innerHTML = "";
      },
    };
  }

  window.LMU_ENGINEER = { create };
})();
