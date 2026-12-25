/* Pocket Letras — service worker do modo offline.
   Regra combinada: COM internet, a rede manda (a versão nova entra
   primeiro e a cópia guardada é atualizada); SEM internet, a cópia
   guardada neste aparelho é que abre. Nada de versão velha presa. */
var CACHE = "pocket-letras-shell-v1";
/* cache separado para o SDK do Firebase (login/conta): sem ele, em
   modo avião o script da conta nem carregava e o app abria
   "deslogado", sem as playlists da conta — ver o ramo no fetch */
var CDN_CACHE = "pocket-letras-cdn-v1";

/* a raiz do app: se este worker estiver em assets/, a raiz é a pasta
   acima; se estiver na raiz, é a própria pasta do escopo */
function appRoot() {
  var scope = new URL(self.registration.scope);
  if (/\/assets\/$/.test(scope.pathname)) return new URL("../", scope);
  return scope;
}

function coreUrls() {
  var root = appRoot();
  return [
    root.href,
    new URL("index.html", root).href,
    new URL("assets/igrejinha-hero.webp", root).href,
    new URL("assets/manifest.webmanifest", root).href,
    new URL("assets/icon-192.png", root).href,
    new URL("assets/icon-512.png", root).href,
    new URL("assets/apple-touch-icon.png", root).href
  ];
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE)
      .then(function (cache) { return cache.addAll(coreUrls()); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k.indexOf("pocket-letras-shell-") === 0 && k !== CACHE) return caches.delete(k);
        if (k.indexOf("pocket-letras-cdn-") === 0 && k !== CDN_CACHE) return caches.delete(k);
        return null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  /* SDK do Firebase (conta): os endereços levam a versão fixa no
     caminho (firebasejs/10.12.2/...) e nunca mudam — guarda na
     primeira visita e serve da cópia depois. É o que permite ao
     login restaurar a sessão guardada no aparelho e à conta abrir
     em modo avião (os dados descem da persistência do Firestore).
     A resposta do script clássico é opaca (ok falso): ela também
     vale para guardar e servir. */
  if (url.origin === "https://www.gstatic.com" && url.pathname.indexOf("/firebasejs/") >= 0) {
    event.respondWith(
      caches.open(CDN_CACHE).then(function (cache) {
        return cache.match(req).then(function (cached) {
          if (cached) return cached;
          return fetch(req).then(function (res) {
            if (res && (res.ok || res.type === "opaque")) {
              try { cache.put(req, res.clone()); } catch (e) {}
            }
            return res;
          });
        });
      })
    );
    return;
  }
  if (url.origin !== self.location.origin) return; /* fontes e LRCLIB passam direto */

  /* rede primeiro: online, sempre a versão mais nova; a cópia guardada
     é atualizada a cada visita e só entra em cena quando a rede falha */
  event.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (cache) { cache.put(req, copy); }).catch(function () {});
      }
      return res;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (cached) {
        if (cached) return cached;
        if (req.mode === "navigate") {
          var root = appRoot();
          return caches.match(root.href).then(function (home) {
            if (home) return home;
            return caches.match(new URL("index.html", root).href);
          });
        }
        throw new Error("offline_sem_copia");
      });
    })
  );
});
