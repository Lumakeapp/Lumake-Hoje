const CACHE_NAME = "lumake-v3.0";
const urlsToCache = [
    "./",
    "./index.html",
    "./script.js",
    "https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@24,400,0,0",
    "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js",
    "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js"
];

self.addEventListener("install", (event) => {
    console.log("🔄 Service Worker instalando...");
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            console.log("✅ Cache aberto, adicionando arquivos...");
            return cache.addAll(urlsToCache);
        }).catch((err) => {
            console.log("❌ Erro ao adicionar arquivos ao cache:", err);
        })
    );
});

self.addEventListener("fetch", (event) => {
    event.respondWith(
        caches.match(event.request).then((response) => {
            if (response) {
                return response;
            }
            return fetch(event.request).then((response) => {
                if (!response || response.status !== 200 || response.type !== 'basic') {
                    return response;
                }
                const responseToCache = response.clone();
                caches.open(CACHE_NAME).then((cache) => {
                    cache.put(event.request, responseToCache);
                });
                return response;
            }).catch((err) => {
                console.log("❌ Erro ao buscar:", err);
                return new Response("Offline - Conteúdo não disponível", {
                    status: 503,
                    statusText: "Offline",
                    headers: new Headers({ 'Content-Type': 'text/plain' })
                });
            });
        })
    );
});

self.addEventListener("activate", (event) => {
    console.log("✅ Service Worker ativado!");
    const cacheWhitelist = [CACHE_NAME];
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames.map((cacheName) => {
                    if (cacheWhitelist.indexOf(cacheName) === -1) {
                        console.log("🗑️ Removendo cache antigo:", cacheName);
                        return caches.delete(cacheName);
                    }
                })
            );
        })
    );
});
