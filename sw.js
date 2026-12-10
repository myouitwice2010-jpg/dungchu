/* Dungchu service worker: luôn lấy bản mới nhất khi có mạng, mất mạng thì mở bản đã lưu.
   Dữ liệu lớp học vẫn đồng bộ qua Firebase như trên web (không đi qua file này). */
var CACHE = 'dungchu-v1';
var SHELL = ['./', 'index.html', 'app.js', 'styles.css', 'theme.js', 'report-export.js', 'firebase-config.json', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'logos/phunghung.png'];
var LIBS = /^https:\/\/(www\.gstatic\.com\/firebasejs|cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com)\//;

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL).catch(function () {}); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var r = e.request; if (r.method !== 'GET') return;
  var u = new URL(r.url);
  if (u.origin === location.origin) {
    // Network-first: hỏi lại máy chủ mỗi lần (bỏ qua bộ nhớ đệm 10 phút của GitHub Pages)
    e.respondWith(fetch(r, { cache: 'no-cache' }).then(function (res) {
      if (res.ok) { var cp = res.clone(); caches.open(CACHE).then(function (c) { c.put(r, cp); }); }
      return res;
    }).catch(function () {
      return caches.match(r, { ignoreSearch: true }).then(function (m) { return m || (r.mode === 'navigate' ? caches.match('index.html') : Response.error()); });
    }));
    return;
  }
  if (LIBS.test(r.url)) {
    // Thư viện ngoài (Firebase SDK, ExcelJS…): dùng bản đã lưu, cập nhật ngầm
    e.respondWith(caches.open(CACHE).then(function (c) {
      return c.match(r).then(function (m) {
        var net = fetch(r).then(function (res) { if (res.ok || res.type === 'opaque') c.put(r, res.clone()); return res; }).catch(function () { return m; });
        return m || net;
      });
    }));
  }
});
