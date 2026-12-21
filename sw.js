/* Service worker di "Campo terreni".
   All'installazione salva TUTTO il guscio dell'app (pagina, script, stile, Leaflet, icone):
   da quel momento l'app si apre senza rete, da qualsiasi schermata, e non dipende da alcun server.
   I dati dell'audit NON passano di qui: stanno in IndexedDB, importati dal file del pacchetto.
   Cambiando VERSION, il telefono scarica la nuova versione quando trova rete. */
var VERSION = 'campo-v1.0.4';
var SHELL = ['./', 'index.html', 'app.js', 'report.js', 'style.css', 'vendor/leaflet.js', 'vendor/leaflet.css', 'vendor/docx.js',
             'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) {
    return Promise.all(SHELL.map(function (u) { return c.add(new Request(u, { cache: 'reload' })); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;   // tessere Esri e simili: gestite dal browser
  e.respondWith(caches.match(r, { ignoreSearch: true }).then(function (hit) {
    if (hit) return hit;
    if (r.mode === 'navigate') return caches.match('index.html');
    return fetch(r);
  }));
});
