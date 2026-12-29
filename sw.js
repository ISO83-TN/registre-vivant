const CACHE="registre-vivant-v10";
const FILES=["./","fonts.css","fonts/barlow-latin-500-normal.woff2","fonts/barlow-latin-600-normal.woff2","fonts/barlow-latin-700-normal.woff2","fonts/open-sans-latin-400-normal.woff2","fonts/open-sans-latin-600-normal.woff2","fonts/jetbrains-mono-latin-400-normal.woff2","fonts/jetbrains-mono-latin-500-normal.woff2","icon-192.png","icon-512.png","icon-maskable-512.png","index.html","lib/OrbitControls.js","lib/qrcode.min.js","lib/three.min.js","manifest.webmanifest","sites/index.json","sites/tilleuls.json","sites/atelier-berthier.json","sites/brasserie-canal.json","sites/modele.json"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:"reload"})))).then(()=>self.skipWaiting()))});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener("fetch",e=>{if(e.request.method!=="GET")return;
  // La page et les fichiers de sites : réseau d'abord, pour qu'une mise à jour s'affiche tout de suite ; copie hors ligne en secours.
  const u=new URL(e.request.url);
  if(u.origin===location.origin&&(e.request.mode==="navigate"||u.pathname.endsWith("/")||u.pathname.endsWith(".html")||u.pathname.endsWith(".json"))){
    e.respondWith(fetch(e.request,{cache:"no-cache"}).then(r=>{if(r.ok){const cp=r.clone();caches.open(CACHE).then(c=>c.put(e.request,cp))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true}).then(h=>h||caches.match("./",{ignoreSearch:true}))));return}
  e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(hit=>{const net=fetch(e.request).then(r=>{if(r.ok&&new URL(e.request.url).origin===location.origin){const cp=r.clone();caches.open(CACHE).then(c=>c.put(e.request,cp))}return r}).catch(()=>hit);return hit||net}))});
