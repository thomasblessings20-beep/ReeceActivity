const CACHE_NAME='2027-election-monitor-shell-v22';
const APP_ROOT=new URL('./',self.location.href);
const APP_SHELL=[new URL('./',self.location.href).href,new URL('./offline.html',self.location.href).href,new URL('./manifest.webmanifest',self.location.href).href,new URL('./icons/app-icon.svg',self.location.href).href];
self.addEventListener('install',event=>{event.waitUntil(caches.open(CACHE_NAME).then(cache=>cache.addAll(APP_SHELL)).then(()=>self.skipWaiting()));});
self.addEventListener('activate',event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE_NAME).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',event=>{
 const request=event.request;
 if(request.method!=='GET')return;
 const url=new URL(request.url);
 if(url.origin!==self.location.origin)return;
 if(request.mode==='navigate'){
  event.respondWith(fetch(request).then(response=>{if(response&&response.ok){const copy=response.clone();caches.open(CACHE_NAME).then(cache=>cache.put(new URL('./',self.location.href).href,copy));}return response;}).catch(async()=> (await caches.match(new URL('./',self.location.href).href)) || (await caches.match(new URL('./offline.html',self.location.href).href))));
 }
});