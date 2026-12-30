'use strict';
// Keeps the page on the phone, and shows messages while it is closed.

const VERSION = 'mir-f25428587f'; // set by "npm run phone": another one for every change
const FILES = ['./', './index.html', './style.css', './app.js', './ui.js', './atom.js', './line.js', './talk.js', './files.js', './jobs.js', './settings.js', './voice.js', './markdown.js', './format.js', './adpcm.js',
  './wire/wire.js', './wire/wire_bg.wasm', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION)
  .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((all) => Promise.all(all.filter((k) => k.startsWith('mir-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then((c) => c.match(e.request.mode === 'navigate' ? './index.html' : e.request, { ignoreSearch: true })).then((r) => r || fetch(e.request)));
});

self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* shown all the same: a phone takes the right away otherwise */ }
  const { title = 'MIR', body = '', talk = '', view = '' } = m;
  e.waitUntil(self.registration.showNotification(title, { body, icon: './icon-192.png', badge: './icon-192.png', tag: talk || view || undefined, renotify: !!(talk || view), data: { talk, view } })
    .then(() => self.registration.getNotifications()).then((l) => self.navigator.setAppBadge && self.navigator.setAppBadge(l.length)).catch(() => {}));
});
self.addEventListener('notificationclick', (e) => {
  const { talk, view } = e.notification.data || {};
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (l) => {
    const c = l.find((x) => x.url.startsWith(self.registration.scope));
    if (!c) return self.clients.openWindow(talk ? `./#talk=${talk}` : view ? `./#${view}` : './');
    await c.focus();
    return c.postMessage({ go: { talk, view } });
  }));
});
