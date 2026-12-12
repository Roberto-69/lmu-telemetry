// Cache dell'app per aprirla anche senza rete. I dati (Supabase) passano sempre dalla rete.
const CACHE = "lmu-app-v43";
const SHELL = ["./", "index.html", "licenze.html", "styles.css", "app.js", "config.js", "demo.js", "compare.js", "engineer.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/logo-firl.png", "icons/logo-firl-big.png",
  "fonts/fonts.css", "fonts/titillium-web-400-latin.woff2", "fonts/titillium-web-600-latin.woff2", "fonts/titillium-web-700-latin.woff2",
  "fonts/titillium-web-900-latin.woff2", "fonts/jetbrains-mono-latin.woff2"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // Supabase: rete normale (i font dal 12/12/2026 sono nel sito)
  // Prima la rete (così gli aggiornamenti arrivano subito), poi la cache se offline.
  // "no-cache": il browser chiede sempre al server se il file è cambiato (se no non lo riscarica),
  // invece di usare per ~10 minuti la copia tenuta da GitHub Pages.
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
