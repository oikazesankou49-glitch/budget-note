// Budget Note 2.1: only cache the app shell, never Google or backup requests.
const CACHE='budget-note-v2-20261226-3';
const ROOT=new URL('./',self.location);
const FILES=['./','./index.html','./model.js','./drive.js','./app.js','./manifest.webmanifest','./icon.svg','./icon192.png','./icon512.png'];
const URLS=new Set(FILES.map(x=>new URL(x,ROOT).href));
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('budget-note-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET'||!URLS.has(e.request.url))return;
 e.respondWith(fetch(e.request,{cache:'no-cache'}).then(r=>{
  if(!r.ok)throw Error('network');
  const copy=r.clone();e.waitUntil(caches.open(CACHE).then(c=>c.put(e.request,copy)));return r
 }).catch(async()=> (await caches.match(e.request))||(e.request.mode==='navigate'?await caches.match('./index.html'):null)||Response.error()));
});
