/* Dungchu — sổ tay giáo viên + quản lý lớp học (điểm danh, học phí, điểm, nhận xét, gọi tên, bịt mắt bắt dê…).
 * Lưu trên Firebase Firestore (đồng bộ mọi máy), có bộ nhớ đệm trên máy để mở nhanh & dùng khi mất mạng.
 *   gvn/settings                 : cài đặt, giờ tiết, thời khoá biểu            (chỉ admin)
 *   gvn/data/days/{YYYY-MM-DD}   : bài dạy & ghi chú từng tiết trong ngày        (chỉ admin)
 *   gvn/data/todos/{id}          : việc cần làm                                 (chỉ admin)
 *   gvn/data/notes/{id}          : ghi chú bài dạy của giáo viên (không theo buổi) (chỉ admin)
 *   gvn_pub/classroom            : lớp, học sinh, điểm danh, học phí, điểm…      (admin ghi, khách xem)
 */
(function () {
  'use strict';
  /* ============================ Tiện ích ============================ */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dkey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fromKey(k) { var a = String(k).split('-').map(Number); return new Date(a[0], a[1] - 1, a[2]); }
  function addDays(k, n) { var d = fromKey(k); d.setDate(d.getDate() + n); return dkey(d); }
  function todayKey() { return dkey(new Date()); }
  function mondayOf(k) { var d = fromKey(k), w = d.getDay(); return addDays(k, w === 0 ? -6 : 1 - w); }
  function diffDays(a, b) { return Math.round((fromKey(b) - fromKey(a)) / 864e5); }
  var WD = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  var WDS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  function dm(k) { var d = fromKey(k); return d.getDate() + '/' + (d.getMonth() + 1); }
  function fmtDate(k, year) { var d = fromKey(k); return WD[d.getDay()] + ', ' + dm(k) + (year ? '/' + d.getFullYear() : ''); }
  function relDate(k) {
    var n = diffDays(todayKey(), k);
    if (n === 0) return 'Hôm nay'; if (n === 1) return 'Ngày mai'; if (n === -1) return 'Hôm qua';
    if (n > 1 && n < 7) return WD[fromKey(k).getDay()];
    return dm(k) + (fromKey(k).getFullYear() !== new Date().getFullYear() ? '/' + fromKey(k).getFullYear() : '');
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function rand(n) { var a = new Uint32Array(1); (window.crypto || window.msCrypto).getRandomValues(a); return a[0] % n; }
  function shuffle(arr) { var a = arr.slice(); for (var i = a.length - 1; i > 0; i--) { var j = rand(i + 1), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function nowMin() { var d = new Date(); return d.getHours() * 60 + d.getMinutes(); }
  function toMin(hm) { var m = /^(\d{1,2}):(\d{2})$/.exec(hm || ''); return m ? +m[1] * 60 + +m[2] : null; }
  function debounce(fn, ms) { var t; return function () { var a = arguments, s = this; clearTimeout(t); t = setTimeout(function () { fn.apply(s, a); }, ms); }; }
  function lines(txt) { return String(txt || '').split(/\r?\n/).map(function (s) { return s.replace(/^\s*\d+[.)]\s*/, '').replace(/\t.*$/, '').trim(); }).filter(Boolean); }

  function money(n) { return Number(n || 0).toLocaleString('vi-VN') + 'đ'; }
  function monthOf(iso) { return String(iso || '').slice(0, 7); }
  function shiftMonth(ym, d) { var a = ym.split('-').map(Number), x = new Date(a[0], a[1] - 1 + d, 1); return x.getFullYear() + '-' + pad(x.getMonth() + 1); }
  function fmtMonth(ym) { var a = String(ym).split('-'); return 'Tháng ' + a[1] + '/' + a[0]; }
  function dmy(k) { var a = String(k || '').split('-'); return a.length === 3 ? a[2] + '/' + a[1] + '/' + a[0] : String(k || ''); }
  function dd(k) { var a = String(k || '').split('-'); return a.length === 3 ? a[2] + '/' + a[1] : ''; }
  function stripVN(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim(); }
  /* Tên người: viết hoa chữ cái đầu mỗi chữ, còn lại viết thường (vd. chử THUỲ dung → Chử Thuỳ Dung) */
  function properName(s) {
    return String(s == null ? '' : s).replace(/[\u00a0\s]+/g, ' ').trim().toLocaleLowerCase('vi')
      .replace(/(^|[\s\-'’(.])(\p{L})/gu, function (m, p, ch) { return p + ch.toLocaleUpperCase('vi'); });
  }
  var VN_COLL = (window.Intl && Intl.Collator) ? new Intl.Collator('vi', { sensitivity: 'base', numeric: true }) : { compare: function (a, b) { return a < b ? -1 : a > b ? 1 : 0; } };
  /* So sánh tên kiểu danh sách lớp Việt Nam: theo Tên trước, rồi đến Họ và tên đệm */
  function cmpVN(a, b) {
    var A = String(a || '').trim().split(/\s+/), B = String(b || '').trim().split(/\s+/);
    return VN_COLL.compare(A[A.length - 1] || '', B[B.length - 1] || '') || VN_COLL.compare(A.join(' '), B.join(' '));
  }
  function safeFile(t) { return stripVN(t).replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, ''); }
  function download(blob, name) { var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000); }
  function loadScript(srcs, globalName) {
    if (window[globalName]) return Promise.resolve(window[globalName]);
    return srcs.reduce(function (p, src) {
      return p.catch(function () {
        return new Promise(function (res, rej) {
          var s = document.createElement('script'); s.src = src;
          s.onload = function () { window[globalName] ? res(window[globalName]) : rej(new Error('no ' + globalName)); };
          s.onerror = rej; document.head.appendChild(s);
        });
      });
    }, Promise.reject());
  }
  function loadXLSX() { return loadScript(['https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js', 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'], 'XLSX'); }
  function loadExcelJS() { return loadScript(['https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js', 'https://unpkg.com/exceljs@4.4.0/dist/exceljs.min.js'], 'ExcelJS'); }
  function loadJSZip() { return loadScript(['https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js', 'https://unpkg.com/jszip@3.10.1/dist/jszip.min.js'], 'JSZip'); }
  /* ============================ Icon ============================ */
  var ICONS = {
    cloud: '<path class="d" d="M7.2 18.5h10.3a4.1 4.1 0 0 0 .5-8.17A6.1 6.1 0 0 0 6.4 9.1a4.7 4.7 0 0 0 .8 9.4z"/>',
    cloudCheck: '<path class="d" d="M7.2 18.5h10.3a4.1 4.1 0 0 0 .5-8.17A6.1 6.1 0 0 0 6.4 9.1a4.7 4.7 0 0 0 .8 9.4z"/><path d="m9.4 13.6 2 2 3.6-3.8"/>',
    school: '<path class="d" d="M4 20.5V11l8-4.5 8 4.5v9.5z"/><path d="M12 6.5V2.8l3 .9-3 1M9.5 20.5v-4.2a2.5 2.5 0 0 1 5 0v4.2M2.8 20.5h18.4"/><circle cx="12" cy="11.4" r="1.4"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    checkCircle: '<circle class="d" cx="12" cy="12" r="8.6"/><path d="m8.2 12.3 2.7 2.7 5-5.2"/>',
    close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    download: '<path d="M12 4v10.5M7.5 10.2 12 14.7l4.5-4.5"/><path class="d" d="M4.5 15.5v2.8a1.7 1.7 0 0 0 1.7 1.7h11.6a1.7 1.7 0 0 0 1.7-1.7v-2.8"/>',
    upload: '<path d="M12 15V4.5M7.5 8.8 12 4.3l4.5 4.5"/><path class="d" d="M4.5 15.5v2.8a1.7 1.7 0 0 0 1.7 1.7h11.6a1.7 1.7 0 0 0 1.7-1.7v-2.8"/>',
    book: '<path class="d" d="M6.5 3.8h11.5v16.4H6.5A2.2 2.2 0 0 1 4.3 18V6a2.2 2.2 0 0 1 2.2-2.2z"/><path d="M4.3 18a2.2 2.2 0 0 1 2.2-2.2H18M8.5 7.8h6"/>',
    sparkle: '<path class="d" d="M12 3.2c.7 4.2 2.6 6.1 6.8 6.8-4.2.7-6.1 2.6-6.8 6.8-.7-4.2-2.6-6.1-6.8-6.8 4.2-.7 6.1-2.6 6.8-6.8z"/><path d="M18.5 15.5c.3 1.6 1 2.3 2.5 2.5-1.5.3-2.2 1-2.5 2.5-.3-1.5-1-2.2-2.5-2.5 1.5-.2 2.2-.9 2.5-2.5z"/>',
    note: '<path class="d" d="M6 3.8h8.5L19 8.3V19a1.2 1.2 0 0 1-1.2 1.2H6A1.2 1.2 0 0 1 4.8 19V5A1.2 1.2 0 0 1 6 3.8z"/><path d="M14.3 3.8v4.6H19M8 12.3h7.5M8 15.8h5"/>',
    pencil: '<path class="d" d="M15.6 4.6a2.1 2.1 0 0 1 3 3L8.4 17.8l-4 1 1-4z"/><path d="m13.8 6.4 3 3"/>',
    warning: '<path class="d" d="M10.4 4.6a1.85 1.85 0 0 1 3.2 0l7 12.2a1.85 1.85 0 0 1-1.6 2.75H5a1.85 1.85 0 0 1-1.6-2.75z"/><path d="M12 9.4v4M12 16.4v.1"/>',
    trash: '<path class="d" d="M6.2 7.2h11.6l-.9 11.6a1.6 1.6 0 0 1-1.6 1.5H8.7a1.6 1.6 0 0 1-1.6-1.5z"/><path d="M4.5 7.2h15M9.5 7V5.2a1.2 1.2 0 0 1 1.2-1.2h2.6a1.2 1.2 0 0 1 1.2 1.2V7M10.2 10.8v5.6M13.8 10.8v5.6"/>',
    refresh: '<path d="M19.5 12a7.5 7.5 0 0 1-13 5.1M4.5 12a7.5 7.5 0 0 1 13-5.1"/><path d="M17.8 3.6v3.6h-3.6M6.2 20.4v-3.6h3.6"/>',
    undo: '<path d="M5.2 9.2A7.5 7.5 0 1 1 4.6 14"/><path d="M4.6 4.8v4.6h4.6"/>',
    clipboard: '<rect class="d" x="5" y="5" width="14" height="15.5" rx="2"/><path d="M9 5V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1zM8.6 11h6.8M8.6 14.6h4.6"/>',
    clock: '<circle class="d" cx="12" cy="12" r="8.6"/><path d="M12 7.2V12l3.2 2"/>',
    pin: '<path class="d" d="M12 21s-6.2-5.6-6.2-10.6a6.2 6.2 0 0 1 12.4 0C18.2 15.4 12 21 12 21z"/><circle cx="12" cy="10.3" r="2.2"/>',
    search: '<circle class="d" cx="10.8" cy="10.8" r="6.3"/><path d="m15.6 15.6 4.6 4.6"/>',
    target: '<circle class="d" cx="12" cy="12" r="8.6"/><circle cx="12" cy="12" r="5"/><circle class="f" cx="12" cy="12" r="1.6"/>',
    calendar: '<rect class="d" x="3.8" y="5.2" width="16.4" height="15" rx="2.2"/><path d="M3.8 9.8h16.4M8.2 3.4v3.4M15.8 3.4v3.4"/><circle class="f" cx="8.5" cy="13.6" r=".9"/><circle class="f" cx="12" cy="13.6" r=".9"/><circle class="f" cx="15.5" cy="13.6" r=".9"/>',
    eye: '<path class="d" d="M2.8 12S6.2 5.8 12 5.8 21.2 12 21.2 12 17.8 18.2 12 18.2 2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.7"/>',
    play: '<path class="f" d="M8 5.6v12.8a.9.9 0 0 0 1.37.77l10.2-6.4a.9.9 0 0 0 0-1.54L9.37 4.83A.9.9 0 0 0 8 5.6z"/>',
    chevronDown: '<path d="m6.5 9.5 5.5 5.5 5.5-5.5"/>',
    gear: '<path class="d" d="M10.3 3.6h3.4l.5 2.4 1.7 1 2.3-.8 1.7 2.9-1.8 1.6v2l1.8 1.6-1.7 2.9-2.3-.8-1.7 1-.5 2.4h-3.4l-.5-2.4-1.7-1-2.3.8-1.7-2.9 1.8-1.6v-2L3.9 9.1l1.7-2.9 2.3.8 1.7-1z"/><circle cx="12" cy="12" r="2.6"/>',
    bulb: '<path class="d" d="M8.6 15.6c-1.6-1.2-2.8-3.1-2.8-5.3a6.2 6.2 0 0 1 12.4 0c0 2.2-1.2 4.1-2.8 5.3v1.6H8.6z"/><path d="M9.4 20.4h5.2M12 13.4V11"/>',
    fullscreen: '<path d="M4.5 9V5.6a1.1 1.1 0 0 1 1.1-1.1H9M15 4.5h3.4a1.1 1.1 0 0 1 1.1 1.1V9M19.5 15v3.4a1.1 1.1 0 0 1-1.1 1.1H15M9 19.5H5.6a1.1 1.1 0 0 1-1.1-1.1V15"/>',
    palette: '<path class="d" d="M12 3.5a8.5 8.5 0 0 0 0 17c1.2 0 1.9-.8 1.9-1.8 0-1.1-.9-1.6-.9-2.6 0-1 .8-1.8 1.8-1.8h2.2a3.5 3.5 0 0 0 3.5-3.5c0-4.2-3.8-7.3-8.5-7.3z"/><circle class="f" cx="7.6" cy="11.4" r="1.25"/><circle class="f" cx="10.2" cy="7.6" r="1.25"/><circle class="f" cx="14.8" cy="7.8" r="1.25"/>',
    home: '<path class="d" d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z"/><path d="M9.5 20.5v-5.5h5v5.5"/>',
    checkSquare: '<rect class="d" x="3.8" y="3.8" width="16.4" height="16.4" rx="4.2"/><path d="m8.2 12.3 2.7 2.7 5-5.2"/>',
    list: '<path d="M9.5 6.5h10.5M9.5 12h10.5M9.5 17.5h10.5"/><circle class="f" cx="5" cy="6.5" r="1.3"/><circle class="f" cx="5" cy="12" r="1.3"/><circle class="f" cx="5" cy="17.5" r="1.3"/>',
    board: '<rect class="d" x="3.5" y="4" width="5" height="16" rx="1.6"/><rect class="d" x="9.5" y="4" width="5" height="11" rx="1.6"/><rect class="d" x="15.5" y="4" width="5" height="13.5" rx="1.6"/>',
    users: '<circle class="d" cx="9" cy="8.5" r="3.5"/><path d="M2.8 19.5c.6-3.4 3.1-5.5 6.2-5.5s5.6 2.1 6.2 5.5"/><path d="M15.5 5.3a3.3 3.3 0 0 1 0 6.4M17.5 14.3c2 .7 3.3 2.5 3.7 5.2"/>',
    wheel: '<circle class="d" cx="12" cy="12" r="8.6"/><path d="M12 3.4v17.2M3.4 12h17.2M5.9 5.9l12.2 12.2M18.1 5.9 5.9 18.1"/><circle class="f" cx="12" cy="12" r="2"/>',
    timer: '<circle class="d" cx="12" cy="13.4" r="7.4"/><path d="M12 9.4v4.2l2.6 1.6M9.5 2.8h5M12 2.8v3.2M18.4 6.6l1.5-1.5"/>',
    logout: '<path d="M14.5 4.5H18a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-3.5"/><path d="M10.5 8 6.5 12l4 4M6.8 12H15"/>',
    chevL: '<path d="m14.5 6-6 6 6 6"/>', chevR: '<path d="m9.5 6 6 6-6 6"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    pause: '<rect class="f" x="6.8" y="5" width="3.6" height="14" rx="1.2"/><rect class="f" x="13.6" y="5" width="3.6" height="14" rx="1.2"/>',
    shuffle: '<path d="M3.5 7h3.2c4.6 0 6 10 10.6 10h3.2M3.5 17h3.2c1.7 0 2.9-1.4 3.9-3.1M13.4 10.1c1-1.7 2.2-3.1 3.9-3.1h3.2M18 4.5 20.5 7 18 9.5M18 14.5l2.5 2.5-2.5 2.5"/>',
    copy: '<rect class="d" x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    flag: '<path class="d" d="M5.5 4.5h11l-2.2 4 2.2 4h-11"/><path d="M5.5 3.5v17"/>',
    tag: '<path class="d" d="M3.8 12.3V5.1a1.3 1.3 0 0 1 1.3-1.3h7.2l8 8a1.3 1.3 0 0 1 0 1.8l-7.2 7.2a1.3 1.3 0 0 1-1.8 0z"/><circle class="f" cx="8.3" cy="8.3" r="1.4"/>',
    dots: '<circle class="f" cx="6" cy="12" r="1.5"/><circle class="f" cx="12" cy="12" r="1.5"/><circle class="f" cx="18" cy="12" r="1.5"/>',
    status: '<circle cx="12" cy="12" r="8"/><path class="f" d="M12 4a8 8 0 0 1 0 16z"/>',
    eyeOff: '<path d="M3.5 3.5l17 17"/><path class="d" d="M6.3 7.3C4 8.9 2.8 12 2.8 12s3.4 6.2 9.2 6.2c1.7 0 3.2-.5 4.4-1.2M10 5.9c.6-.1 1.3-.1 2-.1 5.8 0 9.2 6.2 9.2 6.2s-.8 1.5-2.3 3"/>',
    volume: '<path class="d" d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
    mute: '<path class="d" d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
    text: '<path d="M5 6.5h14M5 12h14M5 17.5h9"/>',
    send: '<path class="d" d="M20.5 3.5 3.8 10.2l6.5 2.6 2.6 6.5z"/><path d="m10.3 12.8 4.4-4.4"/>',
    wallet: '<rect class="d" x="3.5" y="6" width="17" height="13" rx="2.4"/><path d="M3.5 9.5h17M16 14h1.5M6.5 6l8.5-2.5 1.5 2.5"/>',
    award: '<circle class="d" cx="12" cy="9" r="5.5"/><path d="m8.6 13.4-1.6 7.1 5-2.6 5 2.6-1.6-7.1"/>',
    userPlus: '<circle class="d" cx="9.5" cy="8.5" r="3.6"/><path d="M3 19.5c.6-3.4 3.2-5.5 6.5-5.5 1.7 0 3.2.5 4.3 1.5M18 13v6M15 16h6"/>',
    sheet: '<rect class="d" x="4" y="3.5" width="16" height="17" rx="2.2"/><path d="M4 9h16M4 14.5h16M10 9v11.5"/>',
    dice: '<rect class="d" x="3.8" y="3.8" width="16.4" height="16.4" rx="3.6"/><circle class="f" cx="8.4" cy="8.4" r="1.3"/><circle class="f" cx="15.6" cy="15.6" r="1.3"/><circle class="f" cx="12" cy="12" r="1.3"/><circle class="f" cx="15.6" cy="8.4" r="1.3"/><circle class="f" cx="8.4" cy="15.6" r="1.3"/>',
    layers: '<path class="d" d="m12 3.6 8.6 4.6L12 12.8 3.4 8.2z"/><path d="m3.4 12.2 8.6 4.6 8.6-4.6M3.4 16 12 20.6l8.6-4.6"/>',
    calc: '<rect class="d" x="5" y="3" width="14" height="18" rx="2.4"/><path d="M8.5 7h7M8.5 11.5h.1M12 11.5h.1M15.5 11.5h.1M8.5 15h.1M12 15h.1M15.5 15v2.8M8.5 18h.1M12 18h.1"/>',
    back: '<path d="M19 12H5.5M11 6.5 5.5 12l5.5 5.5"/>',
    repeat: '<path d="M4.5 11V9.5a3 3 0 0 1 3-3h12M16.5 3.5l3 3-3 3M19.5 13v1.5a3 3 0 0 1-3 3h-12M7.5 20.5l-3-3 3-3"/>',
    info: '<circle class="d" cx="12" cy="12" r="8.6"/><path d="M12 11v5.2M12 7.8v.1"/>',
    pen: '<path class="d" d="M15.6 4.6a2.1 2.1 0 0 1 3 3L8.4 17.8l-4 1 1-4z"/>',
    history: '<path d="M4.6 12a7.4 7.4 0 1 0 2.2-5.3"/><path d="M4.4 4.6v3.6H8M12 8.2V12l2.6 1.6"/>'
  };
  function ic(n, cls) { return '<svg class="ic' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[n] || '') + '</svg>'; }
  function whale() {
    return '<svg class="whale" viewBox="0 0 64 64" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<g stroke-width="2.5"><path class="rb1" d="M9.5 21 A17.5 17.5 0 0 1 44.5 21"/><path class="rb2" d="M12 21 A15 15 0 0 1 42 21"/><path class="rb3" d="M14.5 21 A12.5 12.5 0 0 1 39.5 21"/><path class="rb4" d="M17 21 A10 10 0 0 1 37 21"/></g>' +
      '<g class="spout" stroke-width="2.2"><path d="M27 30.5 C27 27 27 24.5 27 22.5"/><path d="M27 23.5 C25.6 19.6 22.6 18.6 21 21"/><path d="M27 23.5 C28.4 19.6 31.4 18.6 33 21"/></g>' +
      '<g class="drop"><circle cx="20.6" cy="24.2" r="1.25"/><circle cx="33.4" cy="24.2" r="1.25"/><circle cx="27" cy="18.6" r="1.25"/></g>' +
      '<path class="body" stroke-width="1.4" d="M53.5 37.5 C50.2 33.6 49.8 28.6 51.8 25.6 C54.2 27.6 55.4 30.2 55.9 32.6 C57.6 30 60.2 28.6 62.6 29 C61.6 32.6 58.6 35.8 53.5 37.5 Z"/>' +
      '<path class="body" stroke-width="1.4" d="M6 46 C5 36.5 14 29.5 27 29.5 C38 29.5 45 34 49 38.8 C50.8 41 52.6 39.8 53.8 36.6 C55.4 41.2 52.6 48 45.5 52 C37.5 56.8 19 58 10.5 53.2 C7.4 51.4 6.1 49 6 46 Z"/>' +
      '<path class="belly" stroke-width="1.2" d="M7.2 48 C10.5 54.2 22 57.6 33.5 56.4 C39.8 55.8 44.6 53.4 47.6 50 C39.5 52.2 27.5 52.8 18.5 51.2 C13.6 50.4 9.8 49.4 7.2 48 Z"/>' +
      '<g class="lines" stroke-width="1"><path d="M12 51.6 C19 54.4 30 55 40 53.2"/><path d="M15.5 53.8 C22 55.6 30 55.8 36.5 55"/></g>' +
      '<path class="fin" stroke-width="1.2" d="M29.5 47.6 C32.6 52.2 36.6 55.8 41 56.4 C40.6 52.2 37.2 48.6 33 47.4 Z"/>' +
      '<path class="eye" stroke-width="1.6" d="M12.4 40.6 Q15 43.2 17.6 40.6"/>' +
      '<ellipse class="cheek" cx="15.6" cy="45" rx="2.3" ry="1.3"/>' +
      '<path d="M32 33.5 C36 33.8 40 35.4 42.6 37.6" stroke="#fff" stroke-opacity=".55" stroke-width="1.6"/></svg>';
  }
  function cssRGB(v) { var s = getComputedStyle(document.documentElement).getPropertyValue(v).trim().split(/\s+/); return 'rgb(' + s.join(',') + ')'; }
  // Logo cá voi tô màu theo bảng màu hiện tại (dùng cho favicon và logo trong file Excel)
  function whaleSvgColored() {
    var tmp = document.createElement('div'); tmp.innerHTML = whale();
    var svg = tmp.firstChild; svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); svg.setAttribute('width', '256'); svg.setAttribute('height', '256');
    var map = { rb1: ['stroke', '--a-300'], rb3: ['stroke', '--t-300'], rb4: ['stroke', '--p-300'], spout: ['stroke', '--p-400'], drop: ['fill', '--p-400'],
      lines: ['stroke', '--p-200'], cheek: ['fill', '--a-300'] };
    $$('*', svg).forEach(function (el) {
      var c = el.getAttribute('class'); if (!c) return;
      if (map[c]) el.setAttribute(map[c][0], cssRGB(map[c][1]));
      if (c === 'rb2') el.setAttribute('stroke', '#f3d68c');
      if (c === 'body' || c === 'fin') { el.setAttribute('fill', cssRGB(c === 'fin' ? '--p-400' : '--p-300')); el.setAttribute('stroke', cssRGB('--p-700')); }
      if (c === 'belly') { el.setAttribute('fill', '#fff'); el.setAttribute('stroke', cssRGB('--p-700')); }
      if (c === 'eye') el.setAttribute('stroke', cssRGB('--p-700'));
      el.removeAttribute('class');
    });
    svg.removeAttribute('class');
    return svg.outerHTML;
  }
  function updateFavicon() {
    var fav = document.getElementById('favicon');
    if (fav) fav.href = 'data:image/svg+xml,' + encodeURIComponent(whaleSvgColored());
  }

  // ===== Màu lớp (giữ nguyên bộ màu của web lớp học cũ, tự làm dịu thành pastel) =====
  function hexRgb(h) { h = String(h || '').replace('#', ''); if (h.length === 3) h = h.split('').map(function (x) { return x + x; }).join(''); var n = parseInt(h.padEnd(6, '0').slice(0, 6), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function rgbHex(a) { return '#' + a.map(function (v) { return ('0' + Math.round(Math.max(0, Math.min(255, v))).toString(16)).slice(-2); }).join(''); }
  function mixHex(a, b, t) { var A = hexRgb(a), B = hexRgb(b); return rgbHex(A.map(function (v, i) { return v + (B[i] - v) * t; })); }
  function lumHex(h) { var c = hexRgb(h).map(function (v) { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; }
  function themeFromHex(hex, name) {
    var text = hex, g = 0; while (lumHex(text) > .16 && g++ < 14) text = mixHex(text, '#0F172A', .12);
    return { name: name || 'Màu tự chọn', solid: hex, bg: mixHex(hex, '#FFFFFF', .87), border: mixHex(hex, '#FFFFFF', .66), text: text, badge: mixHex(hex, '#FFFFFF', .78) };
  }
  var CLASS_THEMES = {};
  [['blue', 'Xanh dương', '#3B82F6'], ['mint', 'Xanh ngọc', '#10B981'], ['purple', 'Tím pastel', '#8B5CF6'], ['pink', 'Hồng phấn', '#EC4899'], ['amber', 'Vàng kem', '#F59E0B'],
    ['navy', 'Xanh navy', '#1E3A8A'], ['sky', 'Xanh da trời', '#0EA5E9'], ['cyan', 'Xanh lơ', '#06B6D4'], ['teal', 'Xanh mòng két', '#0D9488'], ['green', 'Xanh lá', '#16A34A'],
    ['lime', 'Xanh nõn chuối', '#65A30D'], ['yellow', 'Vàng chanh', '#EAB308'], ['orange', 'Cam đào', '#F97316'], ['red', 'Đỏ cherry', '#DC2626'], ['rose', 'Hồng đào', '#F43F5E'],
    ['fuchsia', 'Hồng tím', '#C026D3'], ['violet', 'Tím oải hương', '#9333EA'], ['indigo', 'Chàm', '#4F46E5'], ['brown', 'Nâu cà phê', '#92400E'], ['slate', 'Xám tro', '#475569']
  ].forEach(function (x) { CLASS_THEMES[x[0]] = themeFromHex(x[2], x[1]); });
  var THEME_KEYS = Object.keys(CLASS_THEMES);
  var V1_COLOR_MAP = ['blue', 'pink', 'mint', 'amber', 'purple', 'orange', 'teal', 'rose', 'lime', 'indigo', 'sky', 'brown'];
  var GROUP_COLORS = ['#dbeafe', '#fce7f3', '#dcfce7', '#fef3c7', '#ede9fe', '#ffe4d6', '#ccfbf1', '#ffe4e6', '#ecfccb', '#e0e7ff', '#e0f2fe', '#f5ead7'];

  /* ============================ Dữ liệu ============================ */
  var BRAND = 'Dungchu', TAGLINE = 'dungchu nhiều tiền';
  var DEF_PERIODS = [['07:00', '07:45'], ['07:50', '08:35'], ['08:50', '09:35'], ['09:40', '10:25'], ['10:30', '11:15'],
    ['13:30', '14:15'], ['14:20', '15:05'], ['15:20', '16:05'], ['16:10', '16:55'], ['17:00', '17:45']];
  function defSettings() {
    return { title: BRAND, tagline: TAGLINE, name: '', periods: DEF_PERIODS.map(function (p) { return { s: p[0], e: p[1] }; }), morning: 5,
      showSunday: false, timetable: {}, theme: null };
  }
  // Dữ liệu lớp học: giữ đúng cấu trúc của web DungChuDay lớp học cũ để nhập/sao lưu qua lại được
  function emptyRoom() {
    return { settings: { enableFees: true, enablePenalties: false, enableRewards: false }, classes: [], students: [], sessions: [], attendance: {}, payments: {},
      exams: [], scores: {}, progress: {}, penalties: [], subs: {} };
  }
  function normRoom(r) {
    var e = emptyRoom(); r = r || {};
    Object.keys(e).forEach(function (k) { if (r[k] == null || typeof r[k] !== typeof e[k] || Array.isArray(e[k]) !== Array.isArray(r[k])) r[k] = e[k]; });
    r.settings = Object.assign(emptyRoom().settings, r.settings || {});
    delete r.settings.adminPassword; delete r.isSample;
    return r;
  }
  var LKEY = 'gvn_local_v1', UKEY = 'gvn_ui_v1', MKEY = 'gvn_mode';
  var S = { settings: defSettings(), days: {}, todos: {}, notes: {} }, R = emptyRoom();
  function loadLocal() {
    try {
      var v = JSON.parse(localStorage.getItem(LKEY) || 'null');
      if (v) { S.settings = Object.assign(defSettings(), v.settings || {}); S.days = v.days || {}; S.todos = v.todos || {}; S.notes = v.notes || {}; R = normRoom(v.room); }
    } catch (e) {}
    fixBrand();
  }
  function fixBrand() { if (!S.settings.title || S.settings.title === 'Sổ tay dungchu') S.settings.title = BRAND; if (S.settings.tagline == null) S.settings.tagline = TAGLINE; }
  var saveLocal = debounce(function () { try { localStorage.setItem(LKEY, JSON.stringify({ settings: S.settings, days: S.days, todos: S.todos, notes: S.notes, room: R })); } catch (e) {} }, 200);
  function hasContent(st) { return !!((st.settings.classes || []).length || Object.keys(st.settings.timetable || {}).length || Object.keys(st.days).length || Object.keys(st.todos).length || Object.keys(st.notes || {}).length); }
  function roomHasContent(r) { return !!(r && (r.classes.length || r.students.length)); }

  // Bản sổ tay cũ lưu lớp trong settings.classes (học sinh là danh sách tên) → chuyển sang dữ liệu lớp học chung
  function migrateV1() {
    var old = S.settings.classes;
    if (!old || !old.length) { if (old) { delete S.settings.classes; } return false; }
    old.forEach(function (c) {
      var cls = R.classes.find(function (x) { return x.name.toLowerCase() === String(c.name).toLowerCase(); });
      if (!cls) {
        cls = { id: 'cls_' + uid(), name: c.name, theme: V1_COLOR_MAP[(c.color || 0) % V1_COLOR_MAP.length], subject: c.subject || '', scheduleDays: [], regularFee: 0, goldFee: 0, createdAt: todayKey() };
        R.classes.push(cls);
      }
      var have = {}; R.students.filter(function (s) { return s.classId === cls.id; }).forEach(function (s) { have[stripVN(s.name)] = 1; });
      (c.students || []).forEach(function (n) { if (!have[stripVN(n)]) R.students.push({ id: 'st_' + uid(), classId: cls.id, name: n, phone: '', note: '' }); });
    });
    delete S.settings.classes;
    return true;
  }

  var U = { page: 'today', date: todayKey(), week: mondayOf(todayKey()), schedTab: 'week', logClass: '', todoView: 'list', todoTag: '', todoQ: '',
    openTodo: null, toolTab: 'timer', closed: { done: true }, groupSrc: null, wheelSrc: null, groupMode: 'count', groupN: 4, groupLead: true,
    wheelRemove: true, custom: '', sound: true, classId: null, classTab: 'att', attMonth: monthOf(todayKey()), progFilter: 'all', progQ: '', penFilter: 'all', stQ: '', pickMode: 'wheel', noteCls: '', noteQ: '', notesOld: false, hiddenCols: {} };
  try { Object.assign(U, JSON.parse(localStorage.getItem(UKEY) || '{}')); } catch (e) {}
  U.date = todayKey(); U.week = mondayOf(todayKey()); U.openTodo = null; U.attMonth = monthOf(todayKey());
  var saveUI = debounce(function () {
    var keep = {}; ['schedTab', 'todoView', 'closed', 'groupSrc', 'wheelSrc', 'groupMode', 'groupN', 'groupLead', 'wheelRemove', 'custom', 'sound', 'logClass', 'classTab', 'pickMode', 'noteCls', 'notesOld', 'hiddenCols', 'ckScene', 'ckLen'].forEach(function (k) { keep[k] = U[k]; });
    try { localStorage.setItem(UKEY, JSON.stringify(keep)); } catch (e) {}
  }, 300);
  /* ============================ Firebase ============================ */
  var SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';
  var DEF_ADMIN = 'dungchu@dungchuday.app', PW_SUFFIX = '@dcd';
  var mode = 'local', cfg = null, FB = null; // mode: local | cloud | guest — FB = { A (auth), F (firestore), auth, db }
  function isAdmin() { return mode !== 'guest'; }
  var dirty = {}, timers = {}, pending = 0, syncErr = '', firstSync = { s: false, d: false, t: false, r: false, n: false }, settingsExists = null, roomExists = null, migrated = false;

  function validCfg(c) { return !!(c && c.apiKey && c.projectId && !/^(PASTE|YOUR|DÁN)/i.test(String(c.apiKey))); }
  async function loadCfg() {
    try { var r = await fetch('firebase-config.json', { cache: 'no-store' }); if (r.ok) { var j = await r.json(); if (validCfg(j)) return j; } } catch (e) {}
    return validCfg(window.GVN_FIREBASE_CONFIG) ? window.GVN_FIREBASE_CONFIG : null;
  }
  async function initFirebase() {
    if (FB) return FB;
    var m = await Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore.js')]);
    var app = m[0].initializeApp(cfg), F = m[2], db;
    try {
      db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }), experimentalAutoDetectLongPolling: true });
    } catch (e) {
      db = F.initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
    }
    FB = { A: m[1], F: F, auth: m[1].getAuth(app), db: db };
    return FB;
  }
  function fbErr(e) {
    var c = (e && e.code) || '';
    if (/invalid-credential|wrong-password|user-not-found|invalid-login|invalid-email|missing-password/.test(c)) return 'Sai mật khẩu.';
    if (/too-many-requests/.test(c)) return 'Thử sai nhiều lần quá, đợi một lát rồi thử lại nhé.';
    if (/permission-denied/.test(c)) return 'Firebase chưa cho phép truy cập — cần thêm Rules cho "gvn" và "gvn_pub" (xem Cài đặt).';
    if (/network|unavailable|Failed to fetch|import/i.test(c + ' ' + ((e && e.message) || ''))) return 'Không kết nối được Firebase (kiểm tra mạng).';
    return (e && e.message) || 'Lỗi Firebase.';
  }
  function refOf(kind, id) {
    var F = FB.F, db = FB.db;
    if (kind === 'settings') return F.doc(db, 'gvn', 'settings');
    if (kind === 'room') return F.doc(db, 'gvn_pub', 'classroom');
    if (kind === 'day') return F.doc(db, 'gvn', 'data', 'days', id);
    if (kind === 'note') return F.doc(db, 'gvn', 'data', 'notes', id);
    return F.doc(db, 'gvn', 'data', 'todos', id);
  }
  function emptyDay(d) {
    if (!d) return true;
    var slots = d.slots || {};
    return !String(d.memo || '').trim() && !Object.keys(slots).length;
  }
  // Ghi dữ liệu: luôn lưu vào máy, nếu đang dùng Firebase thì gửi lên sau 0.4 giây (gộp các lần gõ)
  function persist(kind, id) {
    if (mode === 'guest') return;
    saveLocal();
    if (mode !== 'cloud') return;
    var key = kind + ':' + (id || '');
    dirty[key] = true;
    clearTimeout(timers[key]);
    timers[key] = setTimeout(function () { flush(kind, id); }, 450);
    setSync();
  }
  function flush(kind, id) {
    var key = kind + ':' + (id || ''), p;
    delete timers[key];
    try {
      if (kind === 'settings') p = FB.F.setDoc(refOf('settings'), clone(S.settings));
      else if (kind === 'room') p = FB.F.setDoc(refOf('room'), Object.assign(clone(R), { updatedAt: Date.now() }));
      else if (kind === 'day') p = emptyDay(S.days[id]) ? FB.F.deleteDoc(refOf('day', id)) : FB.F.setDoc(refOf('day', id), clone(S.days[id]));
      else if (kind === 'todo') p = S.todos[id] ? FB.F.setDoc(refOf('todo', id), clone(S.todos[id])) : FB.F.deleteDoc(refOf('todo', id));
      else if (kind === 'note') p = S.notes[id] ? FB.F.setDoc(refOf('note', id), clone(S.notes[id])) : FB.F.deleteDoc(refOf('note', id));
    } catch (e) { syncErr = fbErr(e); setSync(); return; }
    pending++; setSync();
    // dirty giữ đến khi máy chủ xác nhận → ảnh chụp cũ từ máy khác không ghi đè chữ đang gõ
    p.then(function () { syncErr = ''; }).catch(function (e) { syncErr = fbErr(e); toast(syncErr); })
      .then(function () { pending--; if (!timers[key]) delete dirty[key]; setSync(); });
  }
  function flushAll() { Object.keys(timers).forEach(function (k) { clearTimeout(timers[k]); var i = k.indexOf(':'); flush(k.slice(0, i), k.slice(i + 1)); }); }
  window.addEventListener('pagehide', function () { if (mode === 'cloud') flushAll(); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden' && mode === 'cloud') flushAll(); });

  function listenRoom() {
    FB.F.onSnapshot(refOf('room'), function (snap) {
      roomExists = snap.exists();
      if (snap.exists() && !dirty['room:']) { var d = snap.data(); delete d.updatedAt; R = normRoom(d); }
      firstSync.r = true; afterSnap();
    }, onListenErr);
  }
  function listen() {
    var F = FB.F;
    listenRoom();
    F.onSnapshot(refOf('settings'), { includeMetadataChanges: false }, function (snap) {
      settingsExists = snap.exists();
      if (snap.exists() && !dirty['settings:']) {
        S.settings = Object.assign(defSettings(), snap.data());
        syncTheme();
      }
      firstSync.s = true; afterSnap();
    }, onListenErr);
    F.onSnapshot(F.collection(FB.db, 'gvn', 'data', 'days'), function (snap) {
      var next = {};
      snap.docs.forEach(function (d) { next[d.id] = (dirty['day:' + d.id] && S.days[d.id]) ? S.days[d.id] : d.data(); });
      Object.keys(dirty).forEach(function (k) { if (k.indexOf('day:') === 0) { var id = k.slice(4); if (S.days[id]) next[id] = S.days[id]; } });
      S.days = next; firstSync.d = true; afterSnap();
    }, onListenErr);
    F.onSnapshot(F.collection(FB.db, 'gvn', 'data', 'todos'), function (snap) {
      var next = {};
      snap.docs.forEach(function (d) { next[d.id] = (dirty['todo:' + d.id] && S.todos[d.id]) ? S.todos[d.id] : d.data(); });
      Object.keys(dirty).forEach(function (k) { if (k.indexOf('todo:') === 0) { var id = k.slice(5); if (S.todos[id]) next[id] = S.todos[id]; else delete next[id]; } });
      S.todos = next; firstSync.t = true; afterSnap();
    }, onListenErr);
    F.onSnapshot(F.collection(FB.db, 'gvn', 'data', 'notes'), function (snap) {
      var next = {};
      snap.docs.forEach(function (d) { next[d.id] = (dirty['note:' + d.id] && S.notes[d.id]) ? S.notes[d.id] : d.data(); });
      Object.keys(dirty).forEach(function (k) { if (k.indexOf('note:') === 0) { var id = k.slice(5); if (S.notes[id]) next[id] = S.notes[id]; else delete next[id]; } });
      S.notes = next; firstSync.n = true; afterSnap();
    }, function (e) { firstSync.n = true; afterSnap(); toast('Chưa tải được ghi chú bài dạy: ' + fbErr(e)); });
  }
  var localBeforeCloud = null;
  function afterSnap() {
    if (mode === 'cloud' && firstSync.s && firstSync.d && firstSync.t && firstSync.r && firstSync.n && !migrated) {
      migrated = true;
      // Lần đầu dùng Firebase: nếu trên Firebase chưa có gì mà máy này đã có dữ liệu → đẩy lên
      if (!settingsExists && localBeforeCloud && hasContent(localBeforeCloud.S)) {
        S = localBeforeCloud.S;
        persist('settings');
        Object.keys(S.days).forEach(function (k) { persist('day', k); });
        Object.keys(S.todos).forEach(function (k) { persist('todo', k); });
        Object.keys(S.notes || (S.notes = {})).forEach(function (k) { persist('note', k); });
        toast('Đã đưa dữ liệu trên máy này lên Firebase');
      }
      if (!roomExists && localBeforeCloud && roomHasContent(localBeforeCloud.R)) { R = localBeforeCloud.R; persist('room'); }
      fixBrand();
      if (migrateV1()) { persist('settings'); persist('room'); }
    }
    saveLocal(); setSync(); rerender();
  }
  function onListenErr(e) { syncErr = mode === 'guest' && /permission/.test((e && e.code) || '') ? 'Chế độ khách chưa được bật (cần mở quyền đọc gvn_pub trong Firebase Rules).' : fbErr(e); setSync(); toast(syncErr); }

  function syncState() {
    if (mode === 'local') return { cls: '', text: 'Chỉ lưu trên máy này' };
    if (mode === 'guest') return { cls: firstSync.r ? 'ok' : 'busy', text: firstSync.r ? 'Chế độ khách (chỉ xem)' : 'Đang tải dữ liệu…' };
    if (syncErr) return { cls: 'err', text: syncErr.length > 40 ? 'Lỗi đồng bộ' : syncErr };
    if (!navigator.onLine) return { cls: 'busy', text: 'Mất mạng — sẽ tự đồng bộ lại' };
    if (pending || Object.keys(timers).length) return { cls: 'busy', text: 'Đang lưu…' };
    if (!(firstSync.s && firstSync.d && firstSync.t && firstSync.r && firstSync.n)) return { cls: 'busy', text: 'Đang tải dữ liệu…' };
    return { cls: 'ok', text: 'Đã đồng bộ Firebase' };
  }
  function setSync() {
    var el = $('#sync'); if (!el) return;
    var s = syncState(); el.className = 'sync ' + s.cls; el.title = syncErr || s.text;
    el.innerHTML = '<span class="dot"></span><span>' + esc(s.text) + '</span>';
  }
  window.addEventListener('online', setSync); window.addEventListener('offline', setSync);


  /* Nhập dữ liệu từ web DungChuDay lớp học cũ (Firebase dungchuday-lop-hoc, tài liệu đọc công khai) */
  var OLD_ROOM_URL = 'https://firestore.googleapis.com/v1/projects/dungchuday-lop-hoc/databases/(default)/documents/artifacts/dungchuday-web/public/data/classroom_state/main?key=AIzaSyD7NmkIf9UdegU0bP8IGGRQY9hHdBVITdE';
  function fromFS(v) {
    if (!v || typeof v !== 'object') return null;
    if ('mapValue' in v) { var o = {}, f = v.mapValue.fields || {}; Object.keys(f).forEach(function (k) { o[k] = fromFS(f[k]); }); return o; }
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFS);
    if ('stringValue' in v) return v.stringValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('booleanValue' in v) return v.booleanValue;
    if ('timestampValue' in v) return v.timestampValue;
    return null;
  }
  async function fetchOldRoom() {
    var r = await fetch(OLD_ROOM_URL, { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    var j = await r.json();
    return normRoom(fromFS({ mapValue: { fields: j.fields || {} } }));
  }
  // Gộp dữ liệu lớp học: thêm những gì chưa có (theo id), không xoá gì của bên đang dùng
  function mergeRoom(src) {
    var n = { classes: 0, students: 0 };
    ['classes', 'students', 'sessions', 'exams', 'penalties'].forEach(function (k) {
      var have = {}; R[k].forEach(function (x) { have[x.id] = 1; });
      (src[k] || []).forEach(function (x) { if (x && x.id && !have[x.id]) { R[k].push(x); if (n[k] != null) n[k]++; } });
    });
    ['attendance', 'payments', 'scores', 'progress', 'subs'].forEach(function (k) {
      Object.keys(src[k] || {}).forEach(function (key) { if (R[k][key] == null) R[k][key] = src[k][key]; });
    });
    ['reportCenterName', 'reportCenterSub', 'reportTeacher', 'enableFees', 'enablePenalties', 'enableRewards'].forEach(function (k) { if (src.settings && src.settings[k] != null && R.settings['_set_' + k] == null) R.settings[k] = src.settings[k]; });
    return n;
  }
  /* ============================ Giao diện màu ============================ */
  function syncTheme() {
    var t = S.settings.theme;
    if (t && JSON.stringify(t) !== JSON.stringify(window.AppTheme.load())) { window.AppTheme.set(t); }
  }
  function setTheme(t) {
    window.AppTheme.set(t);
    S.settings.theme = t; persist('settings');
  }
  window.addEventListener('app-theme-change', function () {
    updateFavicon();
    if (U.page === 'tools' && U.toolTab === 'wheel') drawWheel();
    var m = $('#themeModal'); if (m) m.querySelector('.modal-b').innerHTML = themePicker();
    var tp = $('#themeInline'); if (tp) tp.innerHTML = themePicker();
  });

  /* ============================ Toast & modal ============================ */
  var toastT;
  function toast(msg, undo) {
    var el = $('#toast');
    el.innerHTML = esc(msg) + (undo ? '<button class="undo" data-act="undo">Hoàn tác</button>' : '');
    el._undo = undo || null; el.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(function () { el.classList.remove('show'); el._undo = null; }, undo ? 5000 : 2600);
  }
  function openModal(id, title, body, foot, wide) {
    closeModal();
    var bg = document.createElement('div'); bg.className = 'modal-bg'; bg.id = id;
    bg.innerHTML = '<div class="modal' + (wide ? ' wide' : '') + '" role="dialog" aria-modal="true"><div class="modal-h"><h3>' + title + '</h3>' +
      '<button class="btn ghost icon" data-act="closeModal" aria-label="Đóng">' + ic('close') + '</button></div><div class="modal-b">' + body + '</div>' +
      (foot ? '<div class="modal-f">' + foot + '</div>' : '') + '</div>';
    bg.addEventListener('mousedown', function (e) { if (e.target === bg) closeModal(); });
    document.body.appendChild(bg);
    var f = bg.querySelector('[autofocus]'); if (f) setTimeout(function () { f.focus(); }, 30);
    return bg;
  }
  function closeModal() { $$('.modal-bg').forEach(function (m) { m.remove(); }); }

  // Hộp xác nhận (thay cho confirm() của trình duyệt)
  var confirmCb = null;
  function ask(title, msg, okText, onOk, danger) {
    confirmCb = onOk;
    openModal('askModal', esc(title), '<p style="margin:4px 0 6px;line-height:1.6">' + msg + '</p>',
      '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn ' + (danger ? 'danger' : 'pri') + '" data-act="askOk" autofocus>' + esc(okText || 'Đồng ý') + '</button>');
  }
  // Bảng chọn nhỏ nổi cạnh nút (điểm danh, cột ngày…)
  function popover(anchor, html, cls) {
    closePop();
    var p = document.createElement('div'); p.className = 'pop' + (cls ? ' ' + cls : ''); p.id = 'pop'; p.innerHTML = html;
    document.body.appendChild(p);
    var r = anchor.getBoundingClientRect(), pr = p.getBoundingClientRect();
    var top = r.bottom + 6, left = r.left + r.width / 2 - pr.width / 2;
    left = Math.max(10, Math.min(left, innerWidth - pr.width - 10));
    if (top + pr.height > innerHeight - 10) top = Math.max(10, r.top - pr.height - 6);
    p.style.top = top + 'px'; p.style.left = left + 'px';
    var f = p.querySelector('[autofocus]'); if (f) f.focus();
  }
  function closePop() { var p = $('#pop'); if (p) p.remove(); }
  document.addEventListener('mousedown', function (e) { var p = $('#pop'); if (p && !p.contains(e.target) && !e.target.closest('[data-pop]')) closePop(); });
  window.addEventListener('scroll', function (e) { var p = $('#pop'); if (p && e.target && e.target.nodeType === 1 && p.contains(e.target)) return; closePop(); }, { passive: true, capture: true });
  /* ============================ Lịch dạy: dữ liệu ============================ */
  function classes() { return R.classes; }
  function classById(id) { return R.classes.find(function (c) { return c.id === id; }) || null; }
  function classByName(n) { n = String(n || '').trim().toLowerCase(); return R.classes.find(function (c) { return c.name.toLowerCase() === n; }) || null; }
  function hashStr(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }
  function clsTheme(x) {
    var c = typeof x === 'string' ? classByName(x) : x;
    if (c && c.customColor && /^#[0-9a-f]{6}$/i.test(c.customColor)) return themeFromHex(c.customColor);
    if (c && CLASS_THEMES[c.theme]) return CLASS_THEMES[c.theme];
    return CLASS_THEMES[THEME_KEYS[hashStr(String(typeof x === 'string' ? x : (c && c.name) || '')) % 12]];
  }
  function clsColor(x) { var t = clsTheme(x); return [t.bg, t.text, t.border]; }
  function clsBadge(name, small) {
    if (!name) return '<span class="cls" style="background:#eef2f6;color:#64748b">—</span>';
    var t = clsTheme(name);
    return '<span class="cls" style="background:' + t.badge + ';color:' + t.text + (small ? ';font-size:12px;padding:1px 8px' : '') + '">' + esc(name) + '</span>';
  }
  function ensureClass(name) {
    name = String(name || '').trim(); if (!name || classByName(name)) return classByName(name);
    var c = { id: 'cls_' + uid(), name: name, theme: THEME_KEYS[R.classes.length % 12], subject: '', scheduleDays: [], regularFee: 0, goldFee: 0, createdAt: todayKey() };
    R.classes.push(c); persist('room'); return c;
  }
  function sortedClasses() { return R.classes.slice().sort(function (a, b) { return a.name.localeCompare(b.name, 'vi', { numeric: true }); }); }

  /* ----- Lớp học: học sinh, buổi học, học phí (giống web lớp học cũ) ----- */
  var ATT = {
    present: { label: 'Có mặt', short: '✓', bg: '#E8F8F0', text: '#059669', border: '#A7F3D0' },
    gold: { label: 'Buổi vàng', short: '★', bg: '#FFF8DC', text: '#B7791F', border: '#FDE68A' },
    late: { label: 'Đi muộn', short: 'M', bg: '#FEF3C7', text: '#B45309', border: '#FCD34D' },
    excused: { label: 'Có phép', short: 'P', bg: '#E8F4FD', text: '#2563EB', border: '#BFDBFE' },
    absent: { label: 'Không phép', short: 'K', bg: '#FDECEF', text: '#DB2777', border: '#FBCFE8' }
  };
  var LEVELS = {
    excellent: { label: 'Xuất sắc', bg: '#E8F8F0', text: '#059669', border: '#A7F3D0' },
    improving: { label: 'Tiến bộ tốt', bg: '#E8F4FD', text: '#2563EB', border: '#BFDBFE' },
    steady: { label: 'Ổn định', bg: '#F3EEFD', text: '#7C3AED', border: '#DDD6FE' },
    attention: { label: 'Cần chú ý', bg: '#FFF8DC', text: '#B7791F', border: '#FDE68A' },
    support: { label: 'Cần kèm riêng', bg: '#FDECEF', text: '#DB2777', border: '#FBCFE8' }
  };
  var PEN_REASONS = ['Thiếu bài tập về nhà', 'Không thuộc từ vựng / công thức', 'Mất trật tự trong giờ học', 'Đi học muộn nhiều lần', 'Quên sách vở / tài liệu'];
  function stuOf(cid) {
    var l = R.students.filter(function (s) { return s.classId === cid; });
    if (R.settings.stuSort === 'az') l.sort(function (a, b) { return cmpVN(a.name, b.name); });
    return l;
  }
  function sesOf(cid) { return R.sessions.filter(function (s) { return s.classId === cid; }).sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); }); }
  function examsOf(cid) { return R.exams.filter(function (e) { return e.classId === cid; }).sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); }); }
  function visSes(cid, ym) { var all = sesOf(cid); return !ym || ym === 'all' ? all : all.filter(function (s) { return monthOf(s.date) === ym; }); }
  function payKey(sid, ym) { return !ym || ym === 'all' ? sid : sid + '_' + ym; }
  function fees() { return R.settings.enableFees !== false; }
  function clsFees(c) { return fees() && (Number(c.regularFee) > 0 || Number(c.goldFee) > 0); }
  function billing(sid, c, sessions, pk) {
    var b = { reg: 0, gold: 0, late: 0, exc: 0, abs: 0, reward: 0 };
    sessions.forEach(function (s) {
      var r = R.attendance[sid + '_' + s.id]; if (!r) return;
      if (r.reward) b.reward++;
      if (r.status === 'present') b.reg++; else if (r.status === 'late') { b.reg++; b.late++; } else if (r.status === 'gold') b.gold++;
      else if (r.status === 'excused') b.exc++; else if (r.status === 'absent') b.abs++;
    });
    b.total = b.reg + b.gold; b.amount = b.reg * Number(c.regularFee || 0) + b.gold * Number(c.goldFee || 0); b.paid = !!R.payments[pk == null ? sid : pk];
    return b;
  }
  function monthSummary(c, ym) {
    var ss = visSes(c.id, ym), o = { total: 0, paid: 0, unpaidN: 0, sessions: ss.length, students: stuOf(c.id).length };
    stuOf(c.id).forEach(function (st) { var b = billing(st.id, c, ss, payKey(st.id, ym)); o.total += b.amount; if (b.paid) o.paid += b.amount; else if (b.amount > 0) o.unpaidN++; });
    o.unpaid = o.total - o.paid; return o;
  }
  function avgScore(sid, exams) {
    var sum = 0, w = 0;
    exams.forEach(function (ex) { var v = R.scores[sid + '_' + ex.id]; if (v !== undefined && v !== null && v !== '' && !isNaN(Number(v))) { var k = Number(ex.weight || 1); sum += Number(v) * k; w += k; } });
    return w ? Math.round(sum / w * 100) / 100 : null;
  }
  function rankOf(a) {
    if (a === null) return { label: 'Chưa có', bg: '#F1F5F9', text: '#64748B' };
    if (a >= 8) return { label: 'Giỏi', bg: '#E8F8F0', text: '#059669' };
    if (a >= 6.5) return { label: 'Khá', bg: '#E8F4FD', text: '#2563EB' };
    if (a >= 5) return { label: 'Trung bình', bg: '#FFF8DC', text: '#B7791F' };
    return { label: 'Cần cố gắng', bg: '#FDECEF', text: '#DB2777' };
  }
  // Lịch học trong tuần của lớp dạy thêm: [{dow, time}]
  function normDays(days) {
    var m = {}; (days || []).forEach(function (d) { var w = Number(d.dow); if (w >= 0 && w <= 6 && !m[w]) m[w] = { dow: w, time: d.time || '' }; });
    return Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return (a.dow + 6) % 7 - (b.dow + 6) % 7; });
  }
  function parseSchedText(t) {
    var s = stripVN(t), re = /(\d{1,2})\s*[:hg]\s*(\d{2})?|(chu\s*nhat|\bcn\b)|thu\s*([2-7])|\b([2-7])\b/g, days = [], pend = [], inD = false, m;
    while ((m = re.exec(s))) {
      if (m[1] !== undefined) { var tm = pad(Number(m[1])) + ':' + (m[2] || '00'); (pend.length ? pend : days.filter(function (d) { return !d.time; })).forEach(function (d) { d.time = tm; }); pend = []; inD = false; }
      else if (m[3] !== undefined || m[4] !== undefined || (m[5] !== undefined && inD)) {
        var w = m[3] !== undefined ? 0 : Number(m[4] != null ? m[4] : m[5]) - 1;
        if (!days.some(function (d) { return d.dow === w; })) { var d = { dow: w, time: '' }; days.push(d); pend.push(d); } inD = true;
      }
    }
    return normDays(days);
  }
  function schedOf(c) { if (!c) return []; return Array.isArray(c.scheduleDays) ? normDays(c.scheduleDays) : parseSchedText(c.schedule); }
  function schedShort(c) { return schedOf(c).map(function (d) { return WDS[d.dow] + (d.time ? ' ' + d.time : ''); }).join(' · '); }
  function schedLong(c) { var p = schedOf(c).map(function (d) { return WD[d.dow] + (d.time ? ' (' + d.time + ')' : ''); }); return p.length > 1 ? p.slice(0, -1).join(', ') + ' & ' + p[p.length - 1] : p.join(''); }
  function plannedDates(ym, days) {
    var dows = {}; normDays(days).forEach(function (d) { dows[d.dow] = 1; }); if (!Object.keys(dows).length) return [];
    var a = ym.split('-').map(Number), last = new Date(a[0], a[1], 0).getDate(), out = [];
    for (var i = 1; i <= last; i++) { var k = ym + '-' + pad(i); if (dows[fromKey(k).getDay()]) out.push(k); }
    return out;
  }
  function fillMonth(c, ym) {
    var have = {}; sesOf(c.id).forEach(function (s) { have[s.date] = 1; }); var n = 0;
    plannedDates(ym, schedOf(c)).forEach(function (d) { if (!have[d]) { R.sessions.push({ id: 'ses_' + uid(), classId: c.id, date: d, label: '', auto: true }); n++; } });
    return n;
  }
  // Tự tạo cột ngày theo lịch cho mỗi tháng (chỉ một lần/tháng, để buổi đã xoá không bị tạo lại)
  function ensureMonth(c, ym) {
    if (!isAdmin() || !c || !ym || ym === 'all' || !schedOf(c).length) return false;
    c.generatedMonths = Array.isArray(c.generatedMonths) ? c.generatedMonths : [];
    if (c.generatedMonths.indexOf(ym) >= 0) return false;
    var first = sesOf(c.id).map(function (s) { return s.date; }).filter(Boolean)[0];
    var start = monthOf(c.createdAt) || monthOf(first) || monthOf(todayKey());
    if (ym < start) return false;
    fillMonth(c, ym); c.generatedMonths.push(ym); return true;
  }
  function sesTime(s) { var c = classById(s.classId), d = schedOf(c).find(function (x) { return x.dow === fromKey(s.date).getDay(); }); return s.time || (d && d.time) || ''; }
  // Các buổi dạy thêm trong một ngày
  function tutorOn(date) {
    var ch = false; R.classes.forEach(function (c) { if (ensureMonth(c, monthOf(date))) ch = true; });
    if (ch) persist('room');
    return R.sessions.filter(function (s) { return s.date === date && classById(s.classId); })
      .map(function (s) { return { ses: s, cls: classById(s.classId), time: sesTime(s) }; })
      .sort(function (a, b) { return String(a.time).localeCompare(String(b.time)); });
  }
  function attCount(ses) { var st = stuOf(ses.classId), n = 0, ok = 0; st.forEach(function (x) { var r = R.attendance[x.id + '_' + ses.id]; if (r && r.status) { n++; if (r.status !== 'absent' && r.status !== 'excused') ok++; } }); return { marked: n, here: ok, all: st.length }; }
  function prevSession(ses) {
    var list = sesOf(ses.classId).filter(function (s) { return s.date < ses.date && (s.label || s.note); });
    return list[list.length - 1] || null;
  }
  function periodTime(p) { var x = S.settings.periods[p - 1]; return x ? x.s + '–' + x.e : ''; }
  function tplOf(wd) { return (S.settings.timetable || {})[wd] || {}; }
  function effSlots(date) {
    var wd = fromKey(date).getDay(), tpl = tplOf(wd), ov = (S.days[date] || {}).slots || {}, keys = {};
    Object.keys(tpl).forEach(function (k) { keys[k] = 1; }); Object.keys(ov).forEach(function (k) { keys[k] = 1; });
    var out = [];
    Object.keys(keys).forEach(function (p) {
      var t = tpl[p] || null, o = ov[p] || {};
      var cls = o.cls || (t && t.cls) || '';
      if (!cls && !o.lesson && !o.note) return;
      out.push({ p: +p, cls: cls, subj: o.subj != null ? o.subj : (t && t.subj) || '', room: (t && t.room) || '', lesson: o.lesson || '', note: o.note || '',
        done: !!o.done, off: !!o.off, tpl: !!t, extra: !t, changed: !!(t && o.cls && o.cls !== t.cls) });
    });
    return out.sort(function (a, b) { return a.p - b.p; });
  }
  function setSlot(date, p, patch) {
    var d = S.days[date] || (S.days[date] = { slots: {}, memo: '' });
    d.slots = d.slots || {};
    var s = d.slots[p] || (d.slots[p] = {});
    Object.keys(patch).forEach(function (k) { if (patch[k] === '' || patch[k] === false || patch[k] == null) delete s[k]; else s[k] = patch[k]; });
    if (!Object.keys(s).length) delete d.slots[p];
    persist('day', date);
  }
  function prevFor(cls, date, p) {
    if (!cls) return null;
    var keys = Object.keys(S.days).filter(function (k) { return k <= date; }).sort().reverse();
    for (var i = 0; i < keys.length; i++) {
      var sl = effSlots(keys[i]).filter(function (s) { return s.cls === cls && !s.off && (s.lesson || s.note) && (keys[i] < date || s.p < p); }).reverse();
      if (sl.length) return Object.assign({ date: keys[i] }, sl[0]);
    }
    return null;
  }

  /* ============================ Việc cần làm: dữ liệu ============================ */
  var STATUS = { todo: 'Chưa làm', doing: 'Đang làm', done: 'Xong' };
  var PRIO = ['Không', 'Thấp', 'Vừa', 'Cao'];
  function todos() { return Object.keys(S.todos).map(function (k) { return S.todos[k]; }); }
  function saveTodo(t) { S.todos[t.id] = t; persist('todo', t.id); }
  function newTodo(o) {
    var t = Object.assign({ id: uid(), title: '', status: 'todo', due: null, prio: 0, tags: [], notes: '', subs: [], created: Date.now(), doneAt: null }, o || {});
    saveTodo(t); return t;
  }
  function setStatus(t, st) { t.status = st; t.doneAt = st === 'done' ? Date.now() : null; saveTodo(t); }
  function parseQuick(text) {
    var due = null, prio = 0, tags = [], t = ' ' + text + ' ', today = todayKey();
    t = t.replace(/\s#([^\s#@!]+)/g, function (m, g) { tags.push(g); return ' '; });
    t = t.replace(/\s!(cao|gấp|gap)(?=\s)/gi, function () { prio = 3; return ' '; })
      .replace(/\s!(vừa|vua|tb)(?=\s)/gi, function () { prio = 2; return ' '; })
      .replace(/\s!(thấp|thap)(?=\s)/gi, function () { prio = 1; return ' '; })
      .replace(/\s(!{1,3})(?=\s)/g, function (m, g) { prio = g.length === 3 ? 3 : g.length; return ' '; });
    t = t.replace(/\s@(\S+)(?=\s)/g, function (m, g) {
      var x = g.toLowerCase(), wdI = { cn: 0, t2: 1, t3: 2, t4: 3, t5: 4, t6: 5, t7: 6, thu2: 1, thu3: 2, thu4: 3, thu5: 4, thu6: 5, thu7: 6 }, mm;
      if (/^(nay|homnay|hômnay|hn)$/.test(x)) due = today;
      else if (/^(mai|ngaymai|ngàymai)$/.test(x)) due = addDays(today, 1);
      else if (/^(kia|ngaykia|ngàykia)$/.test(x)) due = addDays(today, 2);
      else if (x in wdI) { var cur = fromKey(today).getDay(), n = (wdI[x] - cur + 7) % 7 || 7; due = addDays(today, n); }
      else if ((mm = /^\+(\d{1,3})$/.exec(x))) due = addDays(today, +mm[1]);
      else if ((mm = /^(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?$/.exec(x))) {
        var y = mm[3] ? (+mm[3] < 100 ? 2000 + +mm[3] : +mm[3]) : new Date().getFullYear();
        var d = new Date(y, +mm[2] - 1, +mm[1]);
        if (!mm[3] && dkey(d) < today) d = new Date(y + 1, +mm[2] - 1, +mm[1]);
        if (!isNaN(d)) due = dkey(d);
      } else return m;
      return ' ';
    });
    return { title: t.replace(/\s+/g, ' ').trim(), due: due, prio: prio, tags: tags };
  }
  function dueChip(t) {
    if (!t.due) return '';
    var n = diffDays(todayKey(), t.due), cls = t.status !== 'done' && n < 0 ? ' over' : n === 0 ? ' today' : '';
    return '<span class="chip due' + cls + '">' + ic('calendar') + esc(relDate(t.due)) + '</span>';
  }
  function tagChips(t) { return (t.tags || []).map(function (g) { return '<span class="chip a tagc">#' + esc(g) + '</span>'; }).join(''); }
  function subProg(t) {
    if (!t.subs || !t.subs.length) return '';
    var d = t.subs.filter(function (s) { return s.d; }).length;
    return '<span class="chip g">' + ic('checkSquare') + d + '/' + t.subs.length + '</span>';
  }
  function sortTodos(a, b) { return (b.prio || 0) - (a.prio || 0) || String(a.due || '9999').localeCompare(String(b.due || '9999')) || a.created - b.created; }
  function openTodos() { return todos().filter(function (t) { return t.status !== 'done'; }); }
  function todayTodos() { var k = todayKey(); return openTodos().filter(function (t) { return t.due && t.due <= k; }).sort(sortTodos); }

  /* ============================ Khung trang ============================ */
  var NAV = [
    ['today', 'home', 'Hôm nay'], ['schedule', 'calendar', 'Lịch dạy'], ['todo', 'checkSquare', 'Việc cần làm'], ['notes', 'note', 'Ghi chú bài dạy'],
    ['classes', 'users', 'Lớp học'], ['tools', 'sparkle', 'Công cụ lớp học'], ['settings', 'gear', 'Cài đặt']
  ];
  var GUEST_PAGES = { classes: 1, class: 1, tools: 1 };
  var TOOL_TABS = [['timer', 'timer', 'Đồng hồ đếm ngược'], ['picker', 'wheel', 'Gọi tên ngẫu nhiên'], ['groups', 'shuffle', 'Chia nhóm']];
  function shell() {
    $('#root').innerHTML =
      '<div class="app"><aside class="side" id="side">' +
      '<div class="side-head"><button class="logo-tile" data-act="go" data-page="' + (isAdmin() ? 'today' : 'classes') + '" aria-label="Trang chủ">' + whale() + '</button><div style="min-width:0"><div class="t1" id="appTitle"></div><div class="t2" id="appTag"></div></div></div>' +
      '<nav class="side-nav" id="nav"></nav>' +
      '<div class="side-foot"><div class="sync" id="sync"></div><button class="btn sm pri install-btn" id="installBtn" data-act="installApp" hidden>' + ic('download') + 'Cài Dungchu thành app</button><div class="side-foot-row">' +
      '<button class="btn sm" data-act="themeModal">' + ic('palette') + 'Màu sắc</button>' +
      (mode === 'cloud' ? '<button class="btn sm" data-act="logout">' + ic('logout') + 'Đăng xuất</button>'
        : mode === 'guest' ? '<button class="btn sm" data-act="leaveGuest">' + ic('logout') + 'Thoát</button>'
          : '<button class="btn sm" data-act="goLogin">' + ic('cloud') + 'Đồng bộ</button>') +
      '</div></div></aside><div class="scrim" data-act="closeNav"></div>' +
      '<main class="main"><div class="topbar" id="top"></div><div class="page" id="page"></div></main></div>' +
      '<div class="peek-scrim" data-act="closePeek"></div><aside class="peek" id="peek" aria-label="Chi tiết việc"></aside>';
    showInstall();
    window.addEventListener('scroll', function () { var t = $('#top'); if (t) t.classList.toggle('scrolled', window.scrollY > 4); }, { passive: true });
  }
  function navBtn(on, act, attrs, icon, label, cnt, sub) {
    return '<button class="nav-item' + (sub ? ' sub' : '') + (on ? ' on' : '') + '" data-act="' + act + '" ' + attrs + '>' + (icon || '') + '<span class="nl">' + label + '</span>' + (cnt || '') + '</button>';
  }
  function renderNav() {
    var h = '', todayN = isAdmin() ? todayTodos().length : 0, ym = monthOf(todayKey());
    if (isAdmin()) {
      h += '<div class="nav-label">Sổ tay</div>';
      NAV.slice(0, 4).forEach(function (n) {
        h += navBtn(U.page === n[0], 'go', 'data-page="' + n[0] + '"', ic(n[1]), n[2], n[0] === 'todo' && todayN ? '<span class="cnt">' + todayN + '</span>' : '');
      });
    }
    h += '<div class="nav-label">Lớp học' + (isAdmin() ? '<button class="nav-add" data-act="classNew" title="Tạo lớp mới">' + ic('plus') + '</button>' : '') + '</div>';
    h += navBtn(U.page === 'classes', 'go', 'data-page="classes"', ic('users'), 'Tất cả lớp', '<span class="cnt g">' + R.classes.length + '</span>');
    sortedClasses().forEach(function (c) {
      var t = clsTheme(c), sm = fees() && clsFees(c) ? monthSummary(c, ym) : null;
      h += navBtn(U.page === 'class' && U.classId === c.id, 'openClass', 'data-id="' + c.id + '"', '<i class="dot" style="background:' + t.solid + '"></i>', esc(c.name),
        '<span class="cnt g" title="' + (sm && sm.unpaidN ? sm.unpaidN + ' HS chưa đóng tháng này' : 'Sĩ số') + '">' + stuOf(c.id).length + '</span>', true);
    });
    h += '<div class="nav-label">Trên lớp</div>';
    TOOL_TABS.forEach(function (t) {
      var cnt = t[0] === 'timer' && T.running ? '<span class="cnt" id="navTimer">' + fmtT(T.left) + '</span>' : '';
      h += navBtn(U.page === 'tools' && U.toolTab === t[0], 'go', 'data-page="tools" data-tab="' + t[0] + '"', ic(t[1]), t[2], cnt);
    });
    if (isAdmin()) { h += '<div class="nav-label">Khác</div>' + navBtn(U.page === 'settings', 'go', 'data-page="settings"', ic('gear'), 'Cài đặt'); }
    $('#nav').innerHTML = h;
    $('#appTitle').textContent = S.settings.title || BRAND;
    $('#appTag').textContent = S.settings.tagline != null ? S.settings.tagline : TAGLINE;
    document.title = (T.running ? '⏱ ' + fmtT(T.left) + ' · ' : '') + (S.settings.title || BRAND);
  }
  function topbar(title, sub, actions) {
    $('#top').innerHTML = '<button class="btn icon ghost menu-btn" data-act="openNav" aria-label="Mở menu">' + ic('menu') + '</button>' +
      '<div class="grow"><h1>' + title + '</h1>' + (sub ? '<div class="sub">' + sub + '</div>' : '') + '</div>' + (actions || '');
  }

  var needRender = false;
  function typing() {
    var a = document.activeElement;
    return a && a.closest && a.closest('#page, #peek') && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && /^(text|search|number|)$/.test(a.type || '')) || a.isContentEditable);
  }
  function rerender() {
    if (!$('#page')) return;
    if (typing() || ckBusy()) { needRender = true; renderNav(); return; }
    renderPage();
  }
  document.addEventListener('focusout', function () {
    if (!needRender) return;
    setTimeout(function () { if (needRender && !typing() && !ckBusy()) { needRender = false; renderPage(); } }, 60);
  });

  function renderPage() {
    needRender = false; closePop();
    if (!isAdmin() && !GUEST_PAGES[U.page]) U.page = 'classes';
    if (U.page === 'class' && !classById(U.classId)) U.page = 'classes';
    renderNav(); setSync();
    var p = U.page;
    if (p === 'today') pageToday();
    else if (p === 'schedule') pageSchedule();
    else if (p === 'todo') pageTodo();
    else if (p === 'notes') pageNotes();
    else if (p === 'tools') pageTools();
    else if (p === 'classes') pageClasses();
    else if (p === 'class') pageClass();
    else if (p === 'settings') pageSettings();
    if (U.openTodo) renderPeek();
    autosizeAll();
  }
  function hashFor() {
    if (U.page === 'tools') return '#tools/' + U.toolTab;
    if (U.page === 'class') return '#class/' + U.classId + '/' + U.classTab;
    return '#' + U.page;
  }
  function go(page, tab) {
    if (page === 'tools' && tab) U.toolTab = tab;
    U.page = page;
    var h = hashFor();
    if (location.hash !== h) history.pushState(null, '', h);
    document.body.classList.remove('nav-open');
    renderPage(); window.scrollTo(0, 0); saveUI();
  }
  function openClass(id, tab) { U.classId = id; if (tab) U.classTab = tab; U.attMonth = U.attMonth || monthOf(todayKey()); go('class'); }
  function fromHash() {
    var h = location.hash.replace('#', '').split('/');
    if (h[0] === 'class' && h[1]) { U.page = 'class'; U.classId = h[1]; if (h[2]) U.classTab = h[2]; return; }
    if (NAV.some(function (n) { return n[0] === h[0]; })) { U.page = h[0]; if (h[0] === 'tools' && TOOL_TABS.some(function (t) { return t[0] === h[1]; })) U.toolTab = h[1]; }
    if (!TOOL_TABS.some(function (t) { return t[0] === U.toolTab; })) U.toolTab = 'timer';
  }
  window.addEventListener('popstate', function () { fromHash(); if ($('#page')) renderPage(); });
  window.addEventListener('hashchange', function () { fromHash(); if ($('#page')) renderPage(); });

  function autosize(el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; }
  function autosizeAll() { $$('textarea.auto').forEach(autosize); }

  /* ============================ Trang: Hôm nay ============================ */
  function greet() {
    var h = new Date().getHours();
    return h < 11 ? 'Chào buổi sáng' : h < 13 ? 'Chào buổi trưa' : h < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';
  }
  function lessonRow(date, s, compact) {
    var isToday = date === todayKey(), per = S.settings.periods[s.p - 1] || {}, now = isToday && !s.off && toMin(per.s) != null && nowMin() >= toMin(per.s) && nowMin() <= toMin(per.e);
    var prev = !s.lesson && !s.off ? prevFor(s.cls, date, s.p) : null;
    var meta = [s.subj, s.room ? 'Phòng ' + s.room : ''].filter(Boolean).join(' · ');
    return '<div class="lesson' + (now ? ' now' : '') + (s.done ? ' done' : '') + (s.off ? ' off' : '') + '">' +
      '<div class="when"><div class="p">Tiết ' + s.p + '</div><div class="tm">' + esc(per.s || '') + '</div>' + (now ? '<span class="chip a" style="margin-top:4px">Đang dạy</span>' : '') + '</div>' +
      '<div><div class="l-top">' + clsLink(s.cls) + (meta ? '<span class="meta">' + esc(meta) + '</span>' : '') +
      (s.extra ? '<span class="chip y">Dạy bù / thay</span>' : '') + (s.changed ? '<span class="chip y">Đổi lớp</span>' : '') + (s.off ? '<span class="chip g">Nghỉ</span>' : '') +
      '<span class="grow"></span>' +
      '<button class="btn ghost icon sm" data-act="editSlot" data-date="' + date + '" data-p="' + s.p + '" title="Sửa tiết">' + ic('dots') + '</button>' +
      '<button class="tick' + (s.done ? ' on' : '') + '" data-act="slotDone" data-date="' + date + '" data-p="' + s.p + '" title="' + (s.done ? 'Đánh dấu chưa xong' : 'Đã dạy xong') + '">' + ic('check') + '</button></div>' +
      '<input class="l-in title" data-bind="slot" data-f="lesson" data-date="' + date + '" data-p="' + s.p + '" value="' + esc(s.lesson) + '" placeholder="Dạy bài gì? (vd. Unit 5 – Reading)">' +
      '<textarea class="l-in note auto" rows="1" data-bind="slot" data-f="note" data-date="' + date + '" data-p="' + s.p + '" placeholder="Ghi chú nhanh… (vd. chưa xong bài tập 3)" title="Ghi chú cho tiết này">' + esc(s.note) + '</textarea>' +
      (prev ? '<div class="prev">' + ic('history') + '<div><b>Lần trước</b> · ' + esc(fmtDate(prev.date)) + ' (tiết ' + prev.p + '): ' + esc(prev.lesson || '—') +
        (prev.note ? ' — <i>' + esc(prev.note) + '</i>' : '') + (prev.done ? '' : ' <span class="chip y" style="margin-left:4px">chưa xong</span>') + '</div></div>' : '') +
      '</div></div>';
  }
  function clsLink(name) { var c = classByName(name); return c ? '<button class="cls-link" data-act="openClass" data-id="' + c.id + '" title="Mở lớp">' + clsBadge(name) + '</button>' : clsBadge(name); }
  // Một buổi dạy thêm trong ngày (lấy từ lịch học của lớp): bài dạy, ghi chú, điểm danh nhanh
  function tutorRow(date, it) {
    var s = it.ses, c = it.cls, isToday = date === todayKey(), a = attCount(s), t0 = toMin(it.time);
    var now = isToday && t0 != null && nowMin() >= t0 && nowMin() <= t0 + 120;
    var prev = !s.label ? prevSession(s) : null;
    return '<div class="lesson tutor' + (now ? ' now' : '') + (s.done ? ' done' : '') + '">' +
      '<div class="when"><div class="p">' + esc(it.time || '—') + '</div><div class="tm">Dạy thêm</div>' + (now ? '<span class="chip a" style="margin-top:4px">Đang dạy</span>' : '') + '</div>' +
      '<div><div class="l-top">' + clsLink(c.name) + '<span class="meta">' + a.all + ' HS' + (c.subject ? ' · ' + esc(c.subject) : '') + '</span><span class="grow"></span>' +
      '<button class="btn sm ' + (a.marked ? 'soft' : 'acc') + '" data-act="attQuick" data-id="' + s.id + '" title="Điểm danh buổi này">' + ic('checkSquare') + (a.marked ? 'Có mặt ' + a.here + '/' + a.all : 'Điểm danh') + '</button>' +
      '<button class="tick' + (s.done ? ' on' : '') + '" data-act="sesDone" data-id="' + s.id + '" title="' + (s.done ? 'Đánh dấu chưa xong' : 'Đã dạy xong') + '">' + ic('check') + '</button></div>' +
      '<input class="l-in title" data-bind="ses" data-f="label" data-id="' + s.id + '" value="' + esc(s.label || '') + '" placeholder="Dạy bài gì? (vd. Đề số 3, Unit 6…)">' +
      '<textarea class="l-in note auto" rows="1" data-bind="ses" data-f="note" data-id="' + s.id + '" placeholder="Ghi chú nhanh… (vd. giao BTVN trang 12)">' + esc(s.note || '') + '</textarea>' +
      (prev ? '<div class="prev">' + ic('history') + '<div><b>Buổi trước</b> · ' + esc(fmtDate(prev.date)) + ': ' + esc(prev.label || '—') + (prev.note ? ' — <i>' + esc(prev.note) + '</i>' : '') +
        (prev.done ? '' : ' <span class="chip y" style="margin-left:4px">chưa xong</span>') + '</div></div>' : '') +
      '</div></div>';
  }
  function pageToday() {
    var date = U.date, isToday = date === todayKey(), slots = effSlots(date), tut = tutorOn(date);
    var active = slots.filter(function (s) { return !s.off; });
    var nAll = active.length + tut.length;
    var doneN = active.filter(function (s) { return s.done; }).length + tut.filter(function (x) { return x.ses.done; }).length, tt = todayTodos(), over = tt.filter(function (t) { return t.due < todayKey(); }).length;
    var day = S.days[date] || {};
    topbar(isToday ? 'Hôm nay' : fmtDate(date), isToday ? fmtDate(date, true) : relDate(date),
      '<div class="datenav"><button class="btn icon" data-act="dayShift" data-n="-1" title="Ngày trước">' + ic('chevL') + '</button>' +
      (isToday ? '' : '<button class="btn" data-act="dayToday">Hôm nay</button>') +
      '<input type="date" data-bind="pickDate" value="' + date + '" aria-label="Chọn ngày">' +
      '<button class="btn icon" data-act="dayShift" data-n="1" title="Ngày sau">' + ic('chevR') + '</button></div>');

    var h = '';
    if (isToday) {
      h += '<div class="card hello"><div class="logo-tile" style="background:#fff">' + whale() + '</div><div><h2>' + greet() + (S.settings.name ? ', ' + esc(S.settings.name) : '') + '!</h2>' +
        '<p>' + (nAll ? 'Hôm nay có <b>' + (active.length ? active.length + ' tiết ở trường' : '') + (active.length && tut.length ? ' và ' : '') + (tut.length ? tut.length + ' buổi dạy thêm' : '') + '</b>' + (doneN ? ', đã dạy xong ' + doneN : '') + '.' : 'Hôm nay không có tiết nào.') +
        (tt.length ? ' Còn <b>' + tt.length + ' việc</b> cần làm' + (over ? ' (' + over + ' việc quá hạn)' : '') + '.' : '') + '</p></div></div>';
    }
    h += '<div class="stats">' +
      stat('tone-p', 'calendar', nAll, 'Tiết / buổi dạy') + stat('tone-t', 'checkCircle', doneN + '/' + nAll, 'Đã dạy xong') +
      stat('tone-a', 'checkSquare', tt.length, 'Việc đến hạn') + stat('tone-y', 'warning', over, 'Việc quá hạn') + '</div>';
    h += '<div class="grid g-today"><div class="grid">';
    h += '<section class="card"><div class="card-h"><h2>' + ic('calendar') + 'Lịch dạy ' + (isToday ? 'hôm nay' : 'trong ngày') + '</h2><span class="grow"></span>' +
      '<button class="btn sm soft" data-act="addSlot" data-date="' + date + '">' + ic('plus') + 'Thêm tiết</button></div><div class="card-b">';
    if (!slots.length && !tut.length) {
      h += '<div class="empty">' + ic('calendar') + (Object.keys(S.settings.timetable || {}).length ? 'Không có tiết nào trong ngày này.' : 'Chưa có thời khoá biểu.') +
        '<div class="sp"></div><div class="row" style="justify-content:center">' +
        (Object.keys(S.settings.timetable || {}).length ? '' : '<button class="btn pri" data-act="goTpl">' + ic('pencil') + 'Nhập thời khoá biểu</button>') +
        '<button class="btn" data-act="addSlot" data-date="' + date + '">' + ic('plus') + 'Thêm tiết dạy bù/thay</button></div></div>';
    } else {
      var rows = slots.map(function (s) { return { t: toMin((S.settings.periods[s.p - 1] || {}).s) || 0, h: lessonRow(date, s) }; })
        .concat(tut.map(function (x) { return { t: toMin(x.time) == null ? 1439 : toMin(x.time), h: tutorRow(date, x) }; }));
      h += rows.sort(function (a, b) { return a.t - b.t; }).map(function (r) { return r.h; }).join('');
    }
    h += '</div></section>';
    h += '<section class="card"><div class="card-h"><h2>' + ic('note') + 'Ghi chú trong ngày</h2></div><div class="card-b">' +
      '<textarea class="ta auto" data-bind="memo" data-date="' + date + '" placeholder="Nhắc việc, họp tổ, nhận xét lớp, ý tưởng bài dạy…" style="min-height:90px">' + esc(day.memo || '') + '</textarea></div></section>';
    h += '</div><div class="grid">';
    // Việc cần làm
    var list = isToday ? tt : openTodos().filter(function (t) { return t.due === date; }).sort(sortTodos);
    h += '<section class="card"><div class="card-h"><h2>' + ic('checkSquare') + 'Việc cần làm</h2><span class="grow"></span><button class="btn sm ghost" data-act="go" data-page="todo">Xem tất cả ' + ic('chevR') + '</button></div><div class="card-b">' +
      '<div class="qadd" style="padding:0 0 8px;margin:0;border-bottom:1px dashed var(--line)">' + ic('plus') + '<input data-bind="qaddMini" data-date="' + date + '" placeholder="Thêm việc cho ' + (isToday ? 'hôm nay' : dm(date)) + '… (Enter)"></div>';
    if (!list.length) h += '<div class="empty" style="padding:16px">' + ic('sparkle') + 'Không có việc nào đến hạn. Thảnh thơi!</div>';
    else h += '<div>' + list.map(function (t) { return todoRow(t, true); }).join('') + '</div>';
    h += '</div></section>';
    // Học phí tháng này còn thiếu (lớp dạy thêm)
    if (fees()) {
      var ym = monthOf(todayKey()), owe = R.classes.filter(clsFees).map(function (c) { return { c: c, m: monthSummary(c, ym) }; }).filter(function (x) { return x.m.unpaid > 0; });
      if (owe.length) {
        h += '<section class="card"><div class="card-h"><h2>' + ic('wallet') + 'Học phí ' + fmtMonth(ym).toLowerCase() + '</h2></div><div class="card-b">' +
          owe.map(function (x) { return '<button class="fee-row" data-act="openClass" data-id="' + x.c.id + '" data-tab="att">' + clsBadge(x.c.name, true) + '<span class="hint grow">' + x.m.unpaidN + ' HS chưa đóng</span><b style="color:#DB2777">' + money(x.m.unpaid) + '</b></button>'; }).join('') +
          '</div></section>';
      }
    }
    // Công cụ
    h += '<section class="card"><div class="card-h"><h2>' + ic('sparkle') + 'Công cụ trên lớp</h2></div><div class="card-b"><div class="tool-tiles">' +
      '<button class="tool-tile" data-act="go" data-page="tools" data-tab="timer"><span class="ico" style="background:rgb(var(--p-100));color:rgb(var(--p-700))">' + ic('timer') + '</span>Đồng hồ</button>' +
      '<button class="tool-tile" data-act="go" data-page="tools" data-tab="groups"><span class="ico" style="background:rgb(var(--t-100));color:rgb(var(--t-700))">' + ic('shuffle') + '</span>Chia nhóm</button>' +
      '<button class="tool-tile" data-act="go" data-page="tools" data-tab="picker"><span class="ico" style="background:rgb(var(--a-100));color:rgb(var(--a-700))">' + ic('wheel') + '</span>Gọi tên</button>' +
      '</div></div></section>';
    h += '</div></div>';
    $('#page').innerHTML = h;
  }
  function stat(tone, icon, v, l) { return '<div class="card stat ' + tone + '"><span class="ico">' + ic(icon) + '</span><div><div class="v">' + v + '</div><div class="l">' + l + '</div></div></div>'; }

  /* Hộp sửa một tiết (theo ngày) */
  function slotModal(date, p, isNew) {
    var s = effSlots(date).find(function (x) { return x.p === +p; }) || { p: +p, cls: '', subj: '', lesson: '', note: '', done: false, off: false, tpl: false, extra: true };
    var per = S.settings.periods, opts = '';
    for (var i = 1; i <= per.length; i++) opts += '<option value="' + i + '"' + (i === s.p ? ' selected' : '') + '>Tiết ' + i + ' (' + per[i - 1].s + ')</option>';
    var body = '<div class="hint">' + esc(fmtDate(date, true)) + (s.tpl ? ' · theo thời khoá biểu' : '') + '</div>' +
      '<div class="row" style="gap:12px;align-items:flex-start"><div class="grow"><label class="lbl">Tiết</label><select class="sel" id="mP"' + (isNew ? '' : ' disabled') + '>' + opts + '</select></div>' +
      '<div class="grow"><label class="lbl">Lớp</label><input class="inp" id="mCls" list="clsList" value="' + esc(s.cls) + '" placeholder="vd. 11A2" autofocus>' + clsDatalist() + '</div></div>' +
      '<label class="lbl">Môn / nội dung chung</label><input class="inp" id="mSubj" value="' + esc(s.subj) + '" placeholder="vd. Tiếng Anh">' +
      '<label class="lbl">Bài dạy</label><input class="inp" id="mLesson" value="' + esc(s.lesson) + '" placeholder="vd. Unit 5 – Reading">' +
      '<label class="lbl">Ghi chú</label><textarea class="ta" id="mNote" placeholder="vd. chưa xong phần bài tập 3">' + esc(s.note) + '</textarea>' +
      '<div class="row" style="margin-top:10px;gap:18px"><label class="row" style="gap:6px"><input type="checkbox" id="mDone"' + (s.done ? ' checked' : '') + '> Đã dạy xong</label>' +
      (s.tpl ? '<label class="row" style="gap:6px"><input type="checkbox" id="mOff"' + (s.off ? ' checked' : '') + '> Nghỉ tiết này (chỉ ngày này)</label>' : '') + '</div>';
    var foot = (!isNew ? '<button class="btn danger left" data-act="slotDel" data-date="' + date + '" data-p="' + s.p + '">' + ic('trash') + (s.tpl ? 'Xoá ghi chép' : 'Xoá tiết') + '</button>' : '') +
      '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" data-act="slotSave" data-date="' + date + '" data-p="' + s.p + '" data-new="' + (isNew ? 1 : 0) + '">Lưu</button>';
    openModal('slotModal', isNew ? 'Thêm tiết dạy' : 'Tiết ' + s.p + ' · ' + esc(s.cls || ''), body, foot);
  }
  function clsDatalist() { return '<datalist id="clsList">' + classes().map(function (c) { return '<option value="' + esc(c.name) + '">'; }).join('') + '</datalist>'; }

  /* ============================ Trang: Lịch dạy ============================ */
  function weekDays() {
    var n = S.settings.showSunday ? 7 : 6, out = [];
    for (var i = 0; i < n; i++) out.push(addDays(U.week, i));
    if (!S.settings.showSunday) { var sun = addDays(U.week, 6); if (effSlots(sun).length || R.sessions.some(function (x) { return x.date === sun; })) out.push(sun); }
    return out;
  }
  function pageSchedule() {
    var tab = U.schedTab, actions = '';
    if (tab === 'week') {
      var end = addDays(U.week, 6);
      actions = '<div class="datenav"><button class="btn icon" data-act="weekShift" data-n="-7">' + ic('chevL') + '</button>' +
        (U.week === mondayOf(todayKey()) ? '' : '<button class="btn" data-act="weekToday">Tuần này</button>') +
        '<button class="btn icon" data-act="weekShift" data-n="7">' + ic('chevR') + '</button></div>';
      topbar('Lịch dạy', 'Tuần ' + dm(U.week) + ' – ' + dm(end) + '/' + fromKey(end).getFullYear(), actions);
    } else topbar('Lịch dạy', tab === 'tpl' ? 'Thời khoá biểu cố định hằng tuần' : 'Bài đã dạy & ghi chú theo từng lớp', '');
    var h = '<div class="row" style="margin-bottom:14px"><div class="seg">' +
      segBtn('schedTab', 'week', 'calendar', 'Theo tuần', tab) + segBtn('schedTab', 'log', 'history', 'Nhật ký theo lớp', tab) + segBtn('schedTab', 'tpl', 'pencil', 'Thời khoá biểu', tab) + '</div></div>';
    if (tab === 'week') h += weekView();
    else if (tab === 'tpl') h += tplView();
    else h += logView();
    $('#page').innerHTML = h;
  }
  function segBtn(key, val, icon, label, cur) { return '<button class="' + (cur === val ? 'on' : '') + '" data-act="seg" data-k="' + key + '" data-v="' + val + '">' + (icon ? ic(icon) : '') + label + '</button>'; }
  function periodRows(daysSlots) {
    // chỉ hiện các tiết có dạy trong tuần (nếu trống cả tuần thì hiện tất cả)
    var used = {}; daysSlots.forEach(function (ss) { ss.forEach(function (s) { used[s.p] = 1; }); });
    var all = S.settings.periods.map(function (_, i) { return i + 1; });
    var rows = all.filter(function (p) { return used[p]; });
    return rows.length ? rows : all;
  }
  function weekView() {
    var days = weekDays(), today = todayKey(), dsl = days.map(effSlots), rows = periodRows(dsl), morning = S.settings.morning || 5;
    var cols = '76px repeat(' + days.length + ', minmax(110px, 1fr))';
    var h = '<div class="card week-wrap"><div class="week" style="grid-template-columns:' + cols + '"><div class="hd"></div>';
    days.forEach(function (d) { h += '<div class="hd' + (d === today ? ' today' : '') + '">' + WD[fromKey(d).getDay()] + '<div class="d">' + dm(d) + '</div></div>'; });
    var splitDone = false;
    rows.forEach(function (p, ri) {
      if (ri === 0 && p <= morning) h += '<div class="split">Buổi sáng</div>';
      if (p > morning && !splitDone) { splitDone = true; h += '<div class="split">Buổi chiều</div>'; }
      h += '<div class="pl"><b>Tiết ' + p + '</b>' + esc((S.settings.periods[p - 1] || {}).s || '') + '</div>';
      days.forEach(function (d, di) {
        var s = dsl[di].find(function (x) { return x.p === p; });
        h += '<div class="cell' + (d === today ? ' today' : '') + '">';
        if (s) {
          var col = clsColor(s.cls);
          h += '<button class="slot has' + (s.off ? ' off' : '') + '" style="background:' + col[0] + ';border-color:' + col[0] + '" data-act="editSlot" data-date="' + d + '" data-p="' + p + '">' +
            (s.done ? '<span class="ok">' + ic('checkCircle') + '</span>' : '') + '<div class="c" style="color:' + col[1] + '">' + esc(s.cls) + '</div>' +
            (s.lesson ? '<div class="ls">' + esc(s.lesson) + '</div>' : '') + (s.note ? '<div class="nt">' + ic('note') + esc(s.note) + '</div>' : '') + '</button>';
        } else h += '<button class="slot" data-act="addSlotAt" data-date="' + d + '" data-p="' + p + '" aria-label="Thêm tiết"></button>';
        h += '</div>';
      });
    });
    // Hàng dạy thêm: các buổi của lớp dạy thêm trong tuần
    var tut = days.map(tutorOn);
    {
      h += '<div class="split">Dạy thêm</div><div class="pl"><b>Dạy thêm</b>theo lịch lớp</div>';
      days.forEach(function (d, di) {
        h += '<div class="cell tut' + (d === today ? ' today' : '') + '">' + tut[di].map(function (x) {
          var col = clsColor(x.cls), a = attCount(x.ses);
          return '<button class="slot has" style="background:' + col[0] + ';border-color:' + col[0] + ';min-height:0;margin-bottom:4px" data-act="sesModal" data-id="' + x.ses.id + '">' +
            (x.ses.done ? '<span class="ok">' + ic('checkCircle') + '</span>' : '') + '<div class="c" style="color:' + col[1] + '">' + esc(x.time ? x.time + ' · ' : '') + esc(x.cls.name) + '</div>' +
            (x.ses.label ? '<div class="ls">' + esc(x.ses.label) + '</div>' : '') + (a.marked ? '<div class="nt" style="color:#059669">' + ic('checkSquare') + 'Có mặt ' + a.here + '/' + a.all + '</div>' : '') + '</button>';
        }).join('') + '<button class="slot add-tut" data-act="tutOnce" data-date="' + d + '" title="Thêm buổi dạy thêm ngày này">' + ic('plus') + '</button></div>';
      });
    }
    h += '</div></div><p class="hint" style="margin-top:10px">Bấm vào ô để ghi bài dạy, ghi chú hoặc đánh dấu nghỉ. Ô trống: thêm tiết dạy bù/thay. Hàng <b>Dạy thêm</b>: bấm + để thêm một buổi riêng ngày đó. Lịch cố định (cả dạy thêm) sửa ở tab <b>Thời khoá biểu</b>.</p>';
    return h;
  }
  function tplView() {
    var wds = [1, 2, 3, 4, 5, 6].concat(S.settings.showSunday || R.classes.some(function (c) { return schedOf(c).some(function (d) { return d.dow === 0; }); }) ? [0] : []), per = S.settings.periods, morning = S.settings.morning || 5;
    var h = '<div class="card week-wrap"><div class="week" style="grid-template-columns:76px repeat(' + wds.length + ', minmax(110px, 1fr))"><div class="hd"></div>';
    wds.forEach(function (w) { h += '<div class="hd">' + WD[w] + '</div>'; });
    per.forEach(function (pp, i) {
      var p = i + 1;
      if (p === 1) h += '<div class="split">Buổi sáng</div>';
      if (p === morning + 1) h += '<div class="split">Buổi chiều</div>';
      h += '<div class="pl"><b>Tiết ' + p + '</b>' + esc(pp.s) + '</div>';
      wds.forEach(function (w) {
        var s = tplOf(w)[p];
        h += '<div class="cell">';
        if (s) { var col = clsColor(s.cls); h += '<button class="slot has" style="background:' + col[0] + ';border-color:' + col[0] + '" data-act="tplEdit" data-w="' + w + '" data-p="' + p + '"><div class="c" style="color:' + col[1] + '">' + esc(s.cls) + '</div><div class="ls">' + esc([s.subj, s.room ? 'P.' + s.room : ''].filter(Boolean).join(' · ')) + '</div></button>'; }
        else h += '<button class="slot" data-act="tplEdit" data-w="' + w + '" data-p="' + p + '" aria-label="Thêm"></button>';
        h += '</div>';
      });
    });
    // Dạy thêm: lấy từ lịch học trong tuần của từng lớp
    h += '<div class="split">Dạy thêm (ngoài giờ)</div><div class="pl"><b>Dạy thêm</b>giờ tự chọn</div>';
    wds.forEach(function (w) {
      var list = sortedClasses().map(function (c) { var d = schedOf(c).find(function (x) { return x.dow === w; }); return d ? { c: c, time: d.time } : null; }).filter(Boolean)
        .sort(function (a, b) { return String(a.time).localeCompare(String(b.time)); });
      h += '<div class="cell tut">' + list.map(function (x) {
        var t = clsTheme(x.c);
        return '<button class="slot has" style="background:' + t.bg + ';border-color:' + t.bg + ';min-height:0;margin-bottom:4px" data-act="tutEdit" data-w="' + w + '" data-id="' + x.c.id + '"><div class="c" style="color:' + t.text + '">' + esc(x.time || '--:--') + '</div><div class="ls">' + esc(x.c.name) + '</div></button>';
      }).join('') + '<button class="slot add-tut" data-act="tutEdit" data-w="' + w + '" title="Thêm lớp dạy thêm vào ' + WD[w] + '">' + ic('plus') + '</button></div>';
    });
    h += '</div></div><p class="hint" style="margin-top:10px">Bấm vào ô để đặt lớp cho tiết đó. Hàng <b>Dạy thêm</b>: bấm + để thêm lớp học thêm theo giờ (vd. 18:00) — tự tạo cột điểm danh mỗi buổi. Lịch này lặp lại mỗi tuần và hiện ở trang <b>Hôm nay</b>. Đổi giờ các tiết ở <a href="#settings">Cài đặt</a>.</p>';
    return h;
  }
  function tplModal(w, p) {
    var s = tplOf(w)[p] || { cls: '', subj: '', room: '' };
    var body = '<div class="hint">' + WD[w] + ' · Tiết ' + p + ' (' + periodTime(p) + ')</div>' +
      '<label class="lbl">Lớp</label><input class="inp" id="tCls" list="clsList" value="' + esc(s.cls) + '" placeholder="vd. 11A2" autofocus>' + clsDatalist() +
      '<div class="row" style="gap:12px"><div class="grow"><label class="lbl">Môn</label><input class="inp" id="tSubj" value="' + esc(s.subj) + '" placeholder="vd. Tiếng Anh"></div>' +
      '<div style="width:130px"><label class="lbl">Phòng</label><input class="inp" id="tRoom" value="' + esc(s.room) + '" placeholder="vd. A203"></div></div>' +
      '<label class="lbl">Đặt luôn cho tiết ' + p + ' của các thứ:</label>' +
      '<div class="row" id="tDays" style="margin-top:6px">' + [1, 2, 3, 4, 5, 6, 0].map(function (x) { return '<label class="chip g" style="cursor:pointer"><input type="checkbox" value="' + x + '"' + (x === +w ? ' checked disabled' : '') + '> ' + WDS[x] + '</label>'; }).join('') + '</div>';
    var foot = (s.cls ? '<button class="btn danger left" data-act="tplDel" data-w="' + w + '" data-p="' + p + '">' + ic('trash') + 'Xoá</button>' : '') +
      '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" data-act="tplSave" data-w="' + w + '" data-p="' + p + '">Lưu</button>';
    openModal('tplModal', 'Thời khoá biểu', body, foot);
  }
  function logView() {
    var used = {};
    Object.keys(S.days).forEach(function (d) { effSlots(d).forEach(function (s) { if (s.cls) used[s.cls] = 1; }); });
    R.classes.forEach(function (c) { used[c.name] = 1; });
    var names = Object.keys(used).sort(function (a, b) { return a.localeCompare(b, 'vi', { numeric: true }); });
    if (!names.length) return '<div class="card"><div class="empty">' + ic('history') + 'Chưa có lớp nào. Tạo lớp ở mục <b>Lớp học</b> hoặc nhập thời khoá biểu.</div></div>';
    if (!used[U.logClass]) U.logClass = names[0];
    var h = '<div class="row" style="margin-bottom:12px">' + names.map(function (n) {
      var t = clsTheme(n), on = n === U.logClass;
      return '<button class="cls" style="border:2px solid ' + (on ? t.text : 'transparent') + ';background:' + t.badge + ';color:' + t.text + '" data-act="logClass" data-c="' + esc(n) + '">' + esc(n) + '</button>';
    }).join('') + '</div>';
    return h + classLog(U.logClass);
  }
  // Nhật ký dạy của một lớp: gộp tiết ở trường (sổ tay) và buổi dạy thêm (điểm danh)
  function classLog(name) {
    var items = [], c = classByName(name);
    Object.keys(S.days).forEach(function (d) { effSlots(d).forEach(function (s) { if (s.cls === name && (s.lesson || s.note || s.done || s.off)) items.push({ date: d, k: 'slot', p: s.p, title: s.lesson, note: s.note, done: s.done, off: s.off }); }); });
    if (c) sesOf(c.id).forEach(function (x) { if (x.label || x.note || x.done || attCount(x).marked) items.push({ date: x.date, k: 'ses', id: x.id, title: x.label, note: x.note, done: x.done, att: attCount(x) }); });
    items.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (b.p || 99) - (a.p || 99); });
    var h = '<div class="card"><div class="card-h"><h2>' + clsBadge(name) + '<span>' + items.length + ' buổi đã ghi</span></h2></div><div class="card-b">';
    if (!items.length) h += '<div class="empty">' + ic('note') + 'Chưa ghi bài dạy nào cho lớp này. Ghi ở trang <b>Hôm nay</b> hoặc bấm vào ô trong lịch tuần.</div>';
    items.forEach(function (s) {
      h += '<div class="log-item"><div class="dt"><b>' + esc(fmtDate(s.date)) + '</b>' + (s.k === 'slot' ? 'Tiết ' + s.p : 'Dạy thêm' + (s.att.marked ? ' · ' + s.att.here + '/' + s.att.all + ' HS' : '')) + ' · ' + fromKey(s.date).getFullYear() + '</div><div>' +
        '<div class="row"><b class="grow">' + esc(s.title || '(chưa ghi bài)') + '</b>' + (s.off ? '<span class="chip g">Nghỉ</span>' : s.done ? '<span class="chip t">' + ic('check') + 'Xong</span>' : '<span class="chip y">Chưa xong</span>') +
        (isAdmin() ? (s.k === 'slot' ? '<button class="btn ghost icon sm" data-act="editSlot" data-date="' + s.date + '" data-p="' + s.p + '">' : '<button class="btn ghost icon sm" data-act="sesModal" data-id="' + s.id + '">') + ic('pencil') + '</button>' : '') + '</div>' +
        (s.note ? '<div class="hint" style="color:#7a5a14;margin-top:2px">' + ic('note') + ' ' + esc(s.note) + '</div>' : '') + '</div></div>';
    });
    return h + '</div></div>';
  }
  /* Lịch dạy thêm cố định: đặt lớp + giờ cho một thứ trong tuần */
  function tutModal(w, cid) {
    var c = cid ? classById(cid) : null, d = c ? schedOf(c).find(function (x) { return x.dow === w; }) : null;
    var opts = sortedClasses().map(function (x) { return '<option value="' + x.id + '"' + (c === x ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('');
    openModal('tutM', 'Dạy thêm · ' + WD[w], (c ? '' : '<label class="lbl mt0">Lớp</label><select class="sel" id="tuCls" data-bind="tuCls"><option value="">— Chọn lớp —</option>' + opts + '<option value="__new">+ Tạo lớp mới…</option></select>' +
      '<div id="tuNew" hidden><label class="lbl">Tên lớp mới</label><input class="inp" id="tuName" placeholder="vd. Lớp 9 - BLW"></div>') +
      (c ? '<div class="row">' + clsBadge(c.name) + '</div>' : '') +
      '<label class="lbl">Giờ học</label><input class="inp" type="time" id="tuTime" value="' + esc((d && d.time) || '18:00') + '" style="max-width:160px" autofocus>' +
      '<p class="hint">Lớp sẽ hiện ở trang <b>Hôm nay</b> mỗi ' + WD[w] + ' và tự có cột ngày trong bảng điểm danh.</p>',
      (c ? '<button class="btn danger left" data-act="tutDel" data-w="' + w + '" data-id="' + c.id + '">' + ic('trash') + 'Bỏ ' + WD[w] + '</button>' : '') +
      '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" data-act="tutSave" data-w="' + w + '" data-id="' + (c ? c.id : '') + '">Lưu</button>');
  }
  function onceModal(date) {
    var opts = sortedClasses().map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + '</option>'; }).join('');
    openModal('onceM', 'Thêm buổi dạy thêm · ' + esc(fmtDate(date)), '<label class="lbl mt0">Lớp</label><select class="sel" id="ocCls" data-bind="ocCls">' + opts + '<option value="__new"' + (opts ? '' : ' selected') + '>✎ Lớp khác (tự điền)…</option></select>' +
      '<div id="ocNew"' + (opts ? ' hidden' : '') + '><label class="lbl">Tên lớp / nhóm</label><input class="inp" id="ocName" placeholder="vd. Kèm 1-1 bạn Minh, Lớp 8 nhà cô Lan"><p class="hint">Lớp mới sẽ được thêm vào mục Lớp học để điểm danh, ghi điểm như lớp khác.</p></div>' +
      '<div class="row" style="gap:12px;align-items:flex-end"><div style="flex:0 0 150px"><label class="lbl">Giờ học</label><input class="inp" type="time" id="ocTime" value="' + esc(onceDefTime(opts ? sortedClasses()[0].id : '', date)) + '"></div>' +
      '<div class="grow"><label class="lbl">Bài dạy / tên buổi (tuỳ chọn)</label><input class="inp" id="ocLabel" placeholder="vd. Buổi học bù"></div></div>',
      '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" data-act="onceSave" data-date="' + date + '">Thêm buổi</button>');
  }
  function onceDefTime(cid, date) {
    var c = cid && classById(cid), d = c ? schedOf(c).find(function (x) { return x.dow === fromKey(date).getDay(); }) || schedOf(c)[0] : null;
    return (d && d.time) || '18:00';
  }
  /* ============================ Trang: Việc cần làm ============================ */
  function todoRow(t, mini) {
    return '<div class="trow' + (t.status === 'done' ? ' done' : '') + '" data-act="openTodo" data-id="' + t.id + '"' + (mini ? ' style="padding:9px 0"' : '') + '>' +
      '<button class="ck' + (t.status === 'done' ? ' on' : t.status === 'doing' ? ' doing' : '') + '" data-act="todoCheck" data-id="' + t.id + '" title="Đánh dấu xong">' + ic('check') + '</button>' +
      (t.prio ? '<span class="prio prio-' + t.prio + '" title="Ưu tiên ' + PRIO[t.prio].toLowerCase() + '"></span>' : '') +
      '<span class="tt">' + esc(t.title || 'Không có tiêu đề') + '</span><span class="props">' +
      (t.status === 'doing' && !mini ? '<span class="chip y">Đang làm</span>' : '') + (mini ? '' : tagChips(t)) + subProg(t) + (t.notes ? '<span class="chip g" title="Có ghi chú">' + ic('text') + '</span>' : '') + dueChip(t) + '</span></div>';
  }
  function filteredTodos() {
    var q = U.todoQ.trim().toLowerCase();
    return todos().filter(function (t) {
      if (U.todoTag && (t.tags || []).indexOf(U.todoTag) < 0) return false;
      if (q && (t.title + ' ' + t.notes + ' ' + (t.tags || []).join(' ')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function pageTodo() {
    topbar('Việc cần làm', openTodos().length + ' việc chưa xong', '<div class="seg">' + segBtn('todoView', 'list', 'list', 'Danh sách', U.todoView) + segBtn('todoView', 'board', 'board', 'Bảng', U.todoView) + '</div>');
    var allTags = {}; todos().forEach(function (t) { (t.tags || []).forEach(function (g) { allTags[g] = (allTags[g] || 0) + 1; }); });
    var h = '<div class="card qadd">' + ic('plus') + '<div class="grow"><input id="qadd" data-bind="qadd" placeholder="Thêm việc mới… rồi bấm Enter" autocomplete="off">' +
      '<div class="qadd-preview" id="qprev"></div></div></div>' +
      '<div class="hint" style="margin:-6px 0 14px 4px">Gõ nhanh: <span class="kbd">@mai</span> <span class="kbd">@t6</span> <span class="kbd">@12/12</span> hạn chót · <span class="kbd">#11A2</span> nhãn · <span class="kbd">!!!</span> ưu tiên cao</div>';
    h += '<div class="todo-bar"><div class="row grow"><button class="chip' + (U.todoTag ? ' g' : '') + '" style="border:0;cursor:pointer" data-act="todoTag" data-t="">Tất cả</button>' +
      Object.keys(allTags).sort().map(function (g) { return '<button class="chip' + (U.todoTag === g ? ' a' : ' g') + '" style="border:0;cursor:pointer" data-act="todoTag" data-t="' + esc(g) + '">#' + esc(g) + ' <span style="opacity:.6">' + allTags[g] + '</span></button>'; }).join('') +
      '</div><div style="width:220px;max-width:100%;position:relative"><input class="inp" data-bind="todoQ" value="' + esc(U.todoQ) + '" placeholder="Tìm việc…" style="padding-left:34px">' +
      '<span style="position:absolute;left:11px;top:9px;color:var(--muted)">' + ic('search') + '</span></div></div>';
    h += '<div id="todoBody">' + (U.todoView === 'board' ? boardView() : listView()) + '</div>';
    $('#page').innerHTML = h;
  }
  function listView() {
    var list = filteredTodos(), k = todayKey(), wk = addDays(k, 7);
    var G = [['over', 'Quá hạn', 'warning'], ['today', 'Hôm nay', 'sparkle'], ['tmr', 'Ngày mai', 'calendar'], ['week', '7 ngày tới', 'calendar'], ['later', 'Sau này', 'calendar'], ['none', 'Chưa có hạn', 'list'], ['done', 'Đã xong', 'checkCircle']];
    var buckets = {}; G.forEach(function (g) { buckets[g[0]] = []; });
    list.forEach(function (t) {
      var b = t.status === 'done' ? 'done' : !t.due ? 'none' : t.due < k ? 'over' : t.due === k ? 'today' : t.due === addDays(k, 1) ? 'tmr' : t.due <= wk ? 'week' : 'later';
      buckets[b].push(t);
    });
    if (!list.length) return '<div class="card"><div class="empty">' + ic('checkSquare') + (todos().length ? 'Không có việc nào khớp bộ lọc.' : 'Chưa có việc nào. Gõ vào ô phía trên để thêm việc đầu tiên.') + '</div></div>';
    var h = '';
    G.forEach(function (g) {
      var arr = buckets[g[0]]; if (!arr.length) return;
      arr.sort(g[0] === 'done' ? function (a, b) { return (b.doneAt || 0) - (a.doneAt || 0); } : sortTodos);
      h += '<div class="tgroup' + (U.closed[g[0]] ? ' closed' : '') + '"><button class="tgroup-h" data-act="toggleGroup" data-g="' + g[0] + '">' + ic('chevronDown', 'chev') +
        '<span' + (g[0] === 'over' ? ' style="color:#b4404f"' : '') + '>' + g[1] + '</span><span class="n">' + arr.length + '</span></button>' +
        '<div class="tlist">' + arr.map(function (t) { return todoRow(t); }).join('') + '</div></div>';
    });
    return h;
  }
  function boardView() {
    var list = filteredTodos(), cols = [['todo', 'Chưa làm', '#eef2f6', '#64748b'], ['doing', 'Đang làm', '#fdf3d6', '#8a6412'], ['done', 'Xong', 'rgb(var(--t-100))', 'rgb(var(--t-700))']];
    return '<div class="board">' + cols.map(function (c) {
      var arr = list.filter(function (t) { return (t.status || 'todo') === c[0]; }).sort(c[0] === 'done' ? function (a, b) { return (b.doneAt || 0) - (a.doneAt || 0); } : sortTodos);
      return '<div class="col" data-col="' + c[0] + '"><div class="col-h"><span class="badge" style="background:' + c[2] + ';color:' + c[3] + '">' + c[1] + '</span><span class="n">' + arr.length + '</span></div>' +
        arr.map(function (t) {
          return '<div class="tcard" draggable="true" data-id="' + t.id + '" data-act="openTodo">' +
            '<div class="tt">' + (t.prio ? '<span class="prio prio-' + t.prio + '" style="display:inline-block;margin-right:6px;vertical-align:1px"></span>' : '') + esc(t.title || 'Không có tiêu đề') + '</div>' +
            '<div class="row">' + dueChip(t) + tagChips(t) + subProg(t) + '</div></div>';
        }).join('') +
        '<button class="col-add" data-act="colAdd" data-col="' + c[0] + '">' + ic('plus') + ' Thêm việc</button></div>';
    }).join('') + '</div><p class="hint">Kéo thả thẻ giữa các cột để đổi trạng thái (trên điện thoại: mở thẻ rồi đổi Trạng thái).</p>';
  }
  function renderPeek() {
    var t = S.todos[U.openTodo], el = $('#peek');
    if (!t) { closePeek(); return; }
    var subs = t.subs || [];
    var doneSubs = subs.filter(function (s) { return s.d; }).length;
    el.innerHTML = '<div class="peek-h"><button class="btn ghost icon" data-act="closePeek" title="Đóng">' + ic('chevR') + '</button><span class="grow"></span>' +
      '<button class="btn ghost sm" data-act="todoDup" data-id="' + t.id + '">' + ic('copy') + 'Nhân bản</button>' +
      '<button class="btn ghost sm danger" data-act="todoDel" data-id="' + t.id + '">' + ic('trash') + 'Xoá</button></div>' +
      '<div class="peek-b"><textarea class="peek-title auto" rows="1" data-bind="todoF" data-f="title" placeholder="Không có tiêu đề">' + esc(t.title) + '</textarea>' +
      '<div class="props-tbl">' +
      '<div class="k">' + ic('status') + 'Trạng thái</div><div class="v"><select data-bind="todoF" data-f="status">' + Object.keys(STATUS).map(function (k) { return '<option value="' + k + '"' + (t.status === k ? ' selected' : '') + '>' + STATUS[k] + '</option>'; }).join('') + '</select></div>' +
      '<div class="k">' + ic('calendar') + 'Hạn chót</div><div class="v row" style="flex-wrap:nowrap"><input type="date" data-bind="todoF" data-f="due" value="' + (t.due || '') + '">' + (t.due ? '<button class="btn ghost icon sm" data-act="todoClearDue" title="Bỏ hạn">' + ic('close') + '</button>' : '') + '</div>' +
      '<div class="k">' + ic('flag') + 'Ưu tiên</div><div class="v"><select data-bind="todoF" data-f="prio">' + PRIO.map(function (p, i) { return '<option value="' + i + '"' + ((t.prio || 0) === i ? ' selected' : '') + '>' + p + '</option>'; }).join('') + '</select></div>' +
      '<div class="k">' + ic('tag') + 'Nhãn</div><div class="v"><input data-bind="todoF" data-f="tags" value="' + esc((t.tags || []).join(', ')) + '" placeholder="vd. 11A2, họp tổ"></div>' +
      '<div class="k">' + ic('clock') + 'Tạo lúc</div><div class="v" style="padding:5px 8px;color:var(--muted);font-size:13px">' + new Date(t.created).toLocaleString('vi-VN') + '</div>' +
      '</div>' +
      '<div class="sec-t">Danh sách con' + (subs.length ? '<span class="progress"><i style="width:' + Math.round(doneSubs / subs.length * 100) + '%"></i></span><span style="font-weight:400">' + doneSubs + '/' + subs.length + '</span>' : '') + '</div>' +
      '<div class="subs">' + subs.map(function (s, i) {
        return '<div class="sub-row' + (s.d ? ' done' : '') + '"><button class="ck' + (s.d ? ' on' : '') + '" data-act="subCheck" data-i="' + i + '">' + ic('check') + '</button>' +
          '<input type="text" data-bind="subT" data-i="' + i + '" value="' + esc(s.t) + '" placeholder="Bước nhỏ…"><button class="btn ghost icon sm x" data-act="subDel" data-i="' + i + '">' + ic('close') + '</button></div>';
      }).join('') +
      '<div class="sub-row"><span style="width:20px;text-align:center;color:var(--muted)">' + ic('plus') + '</span><input type="text" data-bind="subNew" placeholder="Thêm bước… (Enter)"></div></div>' +
      '<div class="sec-t">Ghi chú</div><textarea class="ta auto" data-bind="todoF" data-f="notes" placeholder="Chi tiết, link tài liệu, ý tưởng…" style="min-height:140px">' + esc(t.notes) + '</textarea>' +
      '</div>';
    el.classList.add('open'); $('.peek-scrim').classList.add('open');
    $$('textarea.auto', el).forEach(autosize);
  }
  function openPeek(id, focusTitle) {
    U.openTodo = id; renderPeek();
    if (focusTitle) setTimeout(function () { var x = $('.peek-title'); if (x) { x.focus(); } }, 60);
  }
  function closePeek() {
    U.openTodo = null; var el = $('#peek'); if (el) el.classList.remove('open'); var s = $('.peek-scrim'); if (s) s.classList.remove('open');
    if (needRender || U.page === 'todo' || U.page === 'today') renderPage();
  }

  /* ============================ Trang: Công cụ ============================ */
  var T = { total: 300, left: 300, running: false, endAt: 0, label: '', ended: false, lastBeep: -1 };
  var tInt = null;
  function fmtT(s) { s = Math.max(0, Math.ceil(s)); var m = Math.floor(s / 60), x = s % 60; return (m < 10 ? '0' : '') + m + ':' + pad(x); }
  var actx = null;
  function beep(freq, dur, when, vol) {
    if (!U.sound) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      var o = actx.createOscillator(), g = actx.createGain(), t0 = actx.currentTime + (when || 0);
      o.type = 'sine'; o.frequency.value = freq; o.connect(g); g.connect(actx.destination);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol || 0.25, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.start(t0); o.stop(t0 + dur + 0.05);
    } catch (e) {}
  }
  function chime() { [0, .35, .7].forEach(function (w, i) { beep(880 + i * 110, .5, w, .3); beep(1320 + i * 110, .4, w, .12); }); setTimeout(function () { [0, .35, .7].forEach(function (w, i) { beep(880 + i * 110, .5, w, .3); }); }, 1600); }
  function timerTick() {
    if (!T.running) return;
    T.left = (T.endAt - Date.now()) / 1000;
    var sec = Math.ceil(T.left);
    if (sec <= 5 && sec > 0 && sec !== T.lastBeep) { T.lastBeep = sec; beep(660, .12, 0, .15); }
    if (T.left <= 0) { T.left = 0; T.running = false; T.ended = true; clearInterval(tInt); chime(); renderNav(); }
    updTimer();
  }
  function updTimer() {
    var nt = $('#navTimer'); if (nt) nt.textContent = fmtT(T.left);
    document.title = (T.running ? '⏱ ' + fmtT(T.left) + ' · ' : '') + (S.settings.title || 'Sổ tay dungchu');
    var big = $('#tBig'); if (!big) return;
    big.textContent = fmtT(T.left);
    var ring = $('#tRing'), fg = $('#tFg'), C = 2 * Math.PI * 46, frac = T.total ? T.left / T.total : 0;
    fg.style.strokeDasharray = C; fg.style.strokeDashoffset = C * (1 - frac);
    ring.classList.toggle('warn', T.running && T.left <= 30 && T.left > 0);
    ring.classList.toggle('end', T.ended);
    $('#tLab').textContent = T.ended ? 'Hết giờ!' : (T.label || (T.running ? 'Đang chạy' : 'Sẵn sàng'));
    var sb = $('#tStart'); if (sb) sb.innerHTML = T.running ? ic('pause') + 'Tạm dừng' : ic('play') + (T.left < T.total && T.left > 0 ? 'Tiếp tục' : 'Bắt đầu');
  }
  function timerSet(sec) { T.total = Math.max(1, Math.round(sec)); T.left = T.total; T.running = false; T.ended = false; clearInterval(tInt); updTimer(); renderNav(); var p = $('.presets'); if (p) $$('button', p).forEach(function (b) { b.classList.toggle('on', +b.dataset.s === T.total); }); }
  function timerToggle() {
    if (T.running) { T.running = false; T.left = (T.endAt - Date.now()) / 1000; clearInterval(tInt); }
    else { if (T.left <= 0) { T.left = T.total; } T.ended = false; T.running = true; T.lastBeep = -1; T.endAt = Date.now() + T.left * 1000; clearInterval(tInt); tInt = setInterval(timerTick, 200); beep(520, .08, 0, .1); }
    updTimer(); renderNav();
  }
  function pageTools() {
    var tab = U.toolTab;
    topbar(TOOL_TABS.find(function (t) { return t[0] === tab; })[2], 'Bấm nút toàn màn hình để chiếu lên máy chiếu',
      '<button class="btn icon" data-act="sound" title="Âm thanh">' + ic(U.sound ? 'volume' : 'mute') + '</button><button class="btn" data-act="fullscreen">' + ic('fullscreen') + '<span>Toàn màn hình</span></button>');
    var h = '<div class="seg tools-tabs">' + TOOL_TABS.map(function (t) { return segBtn('toolTab', t[0], t[1], t[2].replace(' đếm ngược', '').replace(' ngẫu nhiên', ''), tab); }).join('') + '</div>';
    if (tab === 'timer') h += timerView(); else if (tab === 'groups') h += groupsView(); else h += pickerView();
    $('#page').innerHTML = h;
    if (tab === 'timer') updTimer();
    if (tab === 'picker' && U.pickMode === 'wheel') setTimeout(drawWheel, 0);
    if (tab === 'picker' && U.pickMode === 'catch') catchMount();
  }
  function timerView() {
    var C = 2 * Math.PI * 46;
    return '<div class="card timer-card stage" id="stage"><div class="ring" id="tRing"><svg viewBox="0 0 100 100"><circle class="bg" cx="50" cy="50" r="46" fill="none" stroke-width="5"/>' +
      '<circle class="fg" id="tFg" cx="50" cy="50" r="46" fill="none" stroke-width="5" stroke-linecap="round" style="stroke-dasharray:' + C + ';stroke-dashoffset:0"/></svg>' +
      '<div class="num"><div><div class="big" id="tBig">' + fmtT(T.left) + '</div><div class="lab" id="tLab"></div></div></div></div>' +
      '<div><div class="row" style="margin-bottom:14px"><button class="btn pri lg grow" id="tStart" data-act="tToggle" style="justify-content:center"></button>' +
      '<button class="btn lg" data-act="tReset" title="Đặt lại">' + ic('refresh') + '</button></div>' +
      '<div class="row" style="margin-bottom:14px"><button class="btn grow" data-act="tAdd" data-s="-60" style="justify-content:center">' + ic('minus') + '1 phút</button><button class="btn grow" data-act="tAdd" data-s="60" style="justify-content:center">' + ic('plus') + '1 phút</button></div>' +
      '<label class="lbl">Chọn nhanh</label><div class="presets">' + [60, 120, 180, 300, 420, 600, 900, 1200].map(function (s) { return '<button data-act="tPreset" data-s="' + s + '" class="' + (T.total === s ? 'on' : '') + '">' + s / 60 + "'" + '</button>'; }).join('') + '</div>' +
      '<label class="lbl">Tự đặt</label><div class="tset"><input class="inp" type="number" min="0" max="180" id="tMin" value="' + Math.floor(T.total / 60) + '"><span>phút</span><input class="inp" type="number" min="0" max="59" id="tSec" value="' + T.total % 60 + '"><span>giây</span><button class="btn soft" data-act="tCustom">Đặt</button></div>' +
      '<label class="lbl">Nội dung (hiện dưới đồng hồ)</label><input class="inp" data-bind="tLabel" value="' + esc(T.label) + '" placeholder="vd. Làm bài tập 3 trang 45">' +
      '<p class="hint">Phím tắt: <span class="kbd">Space</span> bắt đầu/dừng · <span class="kbd">R</span> đặt lại · <span class="kbd">F</span> toàn màn hình</p></div></div>';
  }
  // Nguồn tên cho công cụ: một lớp (theo id) hoặc danh sách tự nhập ('')
  function srcSelect(key) {
    autoSrc(key); var cur = U[key];
    return '<select class="sel" data-bind="src" data-k="' + key + '"><option value="">— Danh sách tự nhập —</option>' + sortedClasses().map(function (c) {
      return '<option value="' + c.id + '"' + (cur === c.id ? ' selected' : '') + '>' + esc(/^lớp\b/i.test(c.name) ? c.name : 'Lớp ' + c.name) + ' (' + stuOf(c.id).length + ' HS)</option>';
    }).join('') + '</select>';
  }
  var absent = {}; // đánh dấu vắng tạm thời: absent[nguồn][tên] = 1 (bỏ vắng = 0)
  // Mặc định chọn lớp đang dạy / sắp dạy hôm nay (cả tiết ở trường lẫn buổi dạy thêm)
  function autoSrc(key) {
    if (U[key] != null && (U[key] === '' || classById(U[key]))) return;
    var now = nowMin(), cands = [];
    effSlots(todayKey()).forEach(function (s) { var c = classByName(s.cls), per = S.settings.periods[s.p - 1] || {}; if (!s.off && c) cands.push({ c: c, end: toMin(per.e) }); });
    R.sessions.filter(function (x) { return x.date === todayKey(); }).forEach(function (x) { var c = classById(x.classId), t = toMin(sesTime(x)); if (c) cands.push({ c: c, end: t == null ? null : t + 120 }); });
    var pick = cands.filter(function (x) { return x.end != null && now <= x.end; }).sort(function (a, b) { return a.end - b.end; })[0] || cands[0];
    var cl = sortedClasses().filter(function (c) { return stuOf(c.id).length; });
    U[key] = pick ? pick.c.id : (cl[0] ? cl[0].id : '');
  }
  function srcKey(key) { return U[key] || '_'; }
  function srcNames(key) { autoSrc(key); var cur = U[key]; return cur ? stuOf(cur).map(function (s) { return s.name; }) : lines(U.custom); }
  // Học sinh vắng theo điểm danh hôm nay của lớp đó (Có phép / Không phép)
  function attAbsent(key) {
    var cid = U[key], out = {}; if (!cid) return out;
    R.sessions.filter(function (x) { return x.classId === cid && x.date === todayKey(); }).forEach(function (x) {
      stuOf(cid).forEach(function (st) { var r = R.attendance[st.id + '_' + x.id]; if (r && (r.status === 'absent' || r.status === 'excused')) out[st.name] = 1; });
    });
    return out;
  }
  function isAbsent(key, n) { var m = absent[srcKey(key)] || {}; return m[n] != null ? !!m[n] : !!attAbsent(key)[n]; }
  function presentNames(key) { return srcNames(key).filter(function (n) { return !isAbsent(key, n); }); }
  function namesBlock(key) {
    var cur = U[key], all = srcNames(key), auto = attAbsent(key), nAuto = Object.keys(auto).length;
    var h = '<label class="lbl">Danh sách</label>' + srcSelect(key);
    if (!cur) h += '<textarea class="ta" data-bind="custom" data-k="' + key + '" style="margin-top:8px;min-height:120px" placeholder="Mỗi dòng một tên (dán từ Excel được)">' + esc(U.custom) + '</textarea>';
    if (cur && !all.length) h += '<p class="hint">Lớp này chưa có học sinh. <a href="#class/' + cur + '/students">Thêm học sinh</a></p>';
    if (all.length) h += '<div class="row" style="margin:10px 0 4px"><span class="hint grow">Có mặt <b>' + presentNames(key).length + '</b>/' + all.length + ' · bấm tên để đánh dấu vắng' +
      (nAuto ? ' · đã trừ ' + nAuto + ' bạn vắng theo điểm danh hôm nay' : '') + '</span>' +
      (Object.keys(absent[srcKey(key)] || {}).length ? '<button class="btn sm ghost" data-act="clearAbsent" data-k="' + key + '">Bỏ đánh dấu</button>' : '') + '</div>' +
      '<div class="names" style="max-height:220px;overflow-y:auto">' + all.map(function (n) { return '<button class="name' + (isAbsent(key, n) ? ' off' : '') + '" data-act="absent" data-k="' + key + '" data-n="' + esc(n) + '">' + esc(n) + '</button>'; }).join('') + '</div>';
    return h;
  }
  var lastGroups = null;
  function groupsView() {
    var h = '<div class="grid" style="grid-template-columns:minmax(0,340px) minmax(0,1fr);align-items:start" id="grpGrid"><section class="card"><div class="card-b" style="padding-top:14px">' + namesBlock('groupSrc') +
      '<label class="lbl">Cách chia</label><div class="seg" style="width:100%">' + segBtn('groupMode', 'count', '', 'Số nhóm', U.groupMode) + segBtn('groupMode', 'size', '', 'Số người / nhóm', U.groupMode) + '</div>' +
      '<div class="row" style="margin-top:8px"><button class="btn icon" data-act="gN" data-n="-1">' + ic('minus') + '</button><input class="inp" type="number" min="1" data-bind="groupN" value="' + U.groupN + '" style="width:80px;text-align:center;font-weight:700;font-size:16px">' +
      '<button class="btn icon" data-act="gN" data-n="1">' + ic('plus') + '</button><span class="hint">' + (U.groupMode === 'count' ? 'nhóm' : 'người mỗi nhóm') + '</span></div>' +
      '<label class="row" style="gap:6px;margin-top:12px"><input type="checkbox" data-bind="groupLead"' + (U.groupLead ? ' checked' : '') + '> Chọn ngẫu nhiên nhóm trưởng (in đậm)</label>' +
      '<button class="btn pri lg" style="width:100%;justify-content:center;margin-top:14px" data-act="makeGroups">' + ic('shuffle') + 'Chia nhóm</button></div></section>' +
      '<section class="card stage" id="stage"><div class="card-h"><h2>' + ic('users') + 'Kết quả</h2><span class="grow"></span>' +
      (lastGroups ? '<button class="btn sm" data-act="makeGroups">' + ic('refresh') + 'Chia lại</button><button class="btn sm" data-act="copyGroups">' + ic('copy') + 'Sao chép</button>' : '') + '</div><div class="card-b" id="grpOut">' + groupsOut() + '</div></section></div>';
    return h;
  }
  function groupsOut() {
    if (!lastGroups) return '<div class="empty">' + ic('shuffle') + 'Chọn lớp (hoặc dán danh sách) rồi bấm <b>Chia nhóm</b>.</div>';
    return '<div class="groups">' + lastGroups.map(function (g, i) {
      return '<div class="group" style="background:' + GROUP_COLORS[i % GROUP_COLORS.length] + '"><h4><span>Nhóm ' + (i + 1) + '</span><span style="font-weight:400;opacity:.7">' + g.length + '</span></h4><ol>' +
        g.map(function (n, j) { return '<li' + (U.groupLead && j === 0 ? ' class="lead" title="Nhóm trưởng"' : '') + '>' + esc(n) + (U.groupLead && j === 0 ? ' ★' : '') + '</li>'; }).join('') + '</ol></div>';
    }).join('') + '</div>';
  }
  function makeGroups() {
    var names = shuffle(presentNames('groupSrc'));
    if (names.length < 2) { toast('Cần ít nhất 2 tên để chia nhóm'); return; }
    var n = Math.max(1, +U.groupN || 1), k = U.groupMode === 'count' ? Math.min(n, names.length) : Math.max(1, Math.ceil(names.length / n));
    var gs = []; for (var i = 0; i < k; i++) gs.push([]);
    names.forEach(function (x, i) { gs[i % k].push(x); });
    lastGroups = shuffle(gs).sort(function (a, b) { return b.length - a.length; });
    beep(700, .1, 0, .12); beep(940, .14, .1, .12);
  }

  /* ----- Gọi tên ngẫu nhiên: vòng quay, bốc số, lật thẻ, tính nhanh ----- */
  var PICK_MODES = [['wheel', 'wheel', 'Vòng quay'], ['draw', 'dice', 'Bốc số'], ['cards', 'layers', 'Lật thẻ'], ['math', 'calc', 'Tính nhanh']];
  var P = { called: {}, last: {}, busy: false, rot: 0, cards: {}, math: { level: 'medium', count: 1, problems: [], revealed: false, winner: '', answering: '', wrong: [], acc: 0, runAt: 0, timer: null } };
  function calledOf() { return P.called[srcKey('wheelSrc')] || (P.called[srcKey('wheelSrc')] = []); }
  function pool() { var c = calledOf(), all = presentNames('wheelSrc'); return U.wheelRemove ? all.filter(function (n) { return c.indexOf(n) < 0; }) : all; }
  function markCalled(n) { var c = calledOf(); var i = c.indexOf(n); if (i >= 0) c.splice(i, 1); c.push(n); P.last[srcKey('wheelSrc')] = n; chime(); confetti(); }
  function lastCalled() { return P.last[srcKey('wheelSrc')] || ''; }
  function pickerView() {
    if (U.pickMode === 'catch') return catchView();
    var m = U.pickMode, pl = pool(), called = calledOf(), all = presentNames('wheelSrc');
    var stage = isGame(m) ? gameStage() : m === 'draw' ? stageDraw(pl) : m === 'cards' ? stageCards(all) : m === 'math' ? stageMath(all) : stageWheel(pl);
    return '<div class="wheel-wrap"><section class="card stage" id="stage"><div class="pick-modes">' + PICK_MODES.map(function (x) {
      return '<button class="' + (m === x[0] ? 'on' : '') + '" data-act="pickMode" data-m="' + x[0] + '"' + (P.busy ? ' disabled' : '') + '>' + ic(x[1]) + x[2] + '</button>';
    }).join('') + '</div><div class="pick-stage">' + stage + '</div></section>' +
      '<section class="card"><div class="card-b" style="padding-top:14px">' + namesBlock('wheelSrc') +
      '<label class="row" style="gap:6px;margin-top:12px"><input type="checkbox" data-bind="wheelRemove"' + (U.wheelRemove ? ' checked' : '') + '> Mỗi bạn chỉ gọi một lần trong lượt</label>' +
      '<div class="sec-t" style="margin-top:18px">Đã gọi ' + called.length + '/' + all.length + (called.length ? '<span class="grow"></span><button class="btn sm ghost" data-act="resetCalled">' + ic('refresh') + 'Lượt mới</button>' : '') + '</div>' +
      (called.length ? '<ul class="picked">' + called.slice().reverse().map(function (x, i) { return '<li><span>' + (called.length - i) + '.</span>' + esc(x) + '</li>'; }).join('') + '</ul>' : '<p class="hint">Chưa gọi ai.</p>') +
      '</div></section></div>';
  }
  function resultBox(name, label) { return name ? '<div class="pick-res"><div class="hint">' + (label || 'Xin mời') + '</div><div class="who">' + esc(name) + '</div></div>' : ''; }
  function stageWheel(pl) {
    return '<p class="g-rule">Bấm <b>QUAY</b> (hoặc phím cách) — kim dừng ở tên ai thì người đó lên bảng.</p><div class="wheel-box" id="wheelBox"><canvas id="wheel"></canvas><div class="wheel-pin"></div><button class="wheel-hub" data-act="spin"' + (pl.length ? '' : ' disabled') + '>QUAY</button></div>' +
      '<div id="wheelRes" style="text-align:center;margin-top:14px;min-height:60px">' + (pl.length ? resultBox(lastCalled()) : '<p class="hint">' + (presentNames('wheelSrc').length ? 'Đã gọi hết lượt — bấm “Lượt mới”.' : 'Chưa có tên nào.') + '</p>') + '</div>';
  }
  function stageDraw(pl) {
    var last = lastCalled(), b = P.drawBatch || [], N = P.drawN || 1;
    return '<p class="g-rule">Chọn số bạn cần gọi rồi bấm <b>Bốc số</b> (hoặc phím cách). Máy bốc lần lượt từng bạn.</p>' +
      '<div class="draw"><div class="seg" style="margin-bottom:14px">' + [1, 2, 3, 4, 5].map(function (k) { return '<button class="' + (N === k ? 'on' : '') + '" data-act="drawN" data-n="' + k + '"' + (P.busy ? ' disabled' : '') + '>' + k + ' bạn</button>'; }).join('') + '</div>' +
      '<div class="logo-tile big' + (P.busy ? ' bounce' : '') + '">' + whale() + '</div><div class="hint" id="drawSub" style="margin-top:12px;font-weight:700">' + (last ? 'Xin mời' : 'Bốc số học sinh') + '</div>' +
      '<div class="draw-name" id="drawName">' + esc(last || (pl.length ? 'Ai sẽ lên bảng?' : 'Chưa có tên nào')) + '</div>' +
      (b.length > 1 || (N > 1 && b.length) ? '<div class="names" style="justify-content:center;margin-top:10px" id="drawBatch">' + b.map(function (x, i) { return '<span class="name win">' + (i + 1) + '. ' + esc(x) + '</span>'; }).join('') + '</div>' : '') +
      '<button class="btn pri lg" data-act="drawPick"' + (pl.length && !P.busy ? '' : ' disabled') + ' style="margin-top:18px">' + ic('dice') + 'Bốc ' + (N > 1 ? N + ' bạn' : 'số') + '</button></div>';
  }
  function stageCards(all) {
    var k = srcKey('wheelSrc'), order = P.cards[k];
    if (!order || order.length !== all.length || !all.every(function (n) { return order.indexOf(n) >= 0; })) order = P.cards[k] = shuffle(all);
    if (!all.length) return '<div class="empty">' + ic('layers') + 'Chưa có tên nào.</div>';
    var called = calledOf(), last = lastCalled();
    return '<p class="g-rule">Mời một bạn chọn số lá bài — lật ra tên ai thì người đó lên bảng! <button class="btn sm ghost" data-act="cardsShuffle"' + (P.busy ? ' disabled' : '') + '>' + ic('shuffle') + 'Xáo lại bài</button></p><div class="cards">' + order.map(function (n, i) {
      var open = called.indexOf(n) >= 0;
      return '<button class="fcard' + (open ? ' flipped' : '') + '" data-act="flipCard" data-i="' + i + '"' + (open || P.busy ? ' disabled' : '') + '><span class="fin"><span class="ff back">' + (i + 1) + '</span><span class="ff front' + (n === last ? ' last' : '') + '">' + esc(n) + '</span></span></button>';
    }).join('') + '</div>' + resultBox(last, 'Lá bài vừa lật');
  }
  function rnd(a, b) { return a + rand(b - a + 1); }
  function makeProblem(level) {
    var pick = function (arr) { return arr[rand(arr.length)]; }, a, b, c, d;
    if (level === 'easy') {
      if (rand(2)) { a = rnd(2, 15); b = rnd(2, 20 - a); return { q: a + ' + ' + b, a: a + b }; }
      a = rnd(6, 20); b = rnd(1, a - 1); return { q: a + ' − ' + b, a: a - b };
    }
    if (level === 'medium') {
      var t = pick(['add', 'sub', 'mul', 'div']);
      if (t === 'add') { a = rnd(12, 89); b = rnd(11, 99 - a > 11 ? 99 - a : 11); return { q: a + ' + ' + b, a: a + b }; }
      if (t === 'sub') { a = rnd(30, 99); b = rnd(11, a - 5); return { q: a + ' − ' + b, a: a - b }; }
      if (t === 'mul') { a = rnd(3, 9); b = rnd(3, 12); return { q: a + ' × ' + b, a: a * b }; }
      b = rnd(2, 9); c = rnd(2, 12); return { q: (b * c) + ' : ' + b, a: c };
    }
    var h = pick(['muladd', 'paren', 'divsub', 'mulsub', 'sq']);
    if (h === 'muladd') { a = rnd(6, 15); b = rnd(4, 12); c = rnd(10, 60); return { q: a + ' × ' + b + ' + ' + c, a: a * b + c }; }
    if (h === 'paren') { a = rnd(8, 30); b = rnd(5, 25); c = rnd(2, 6); return { q: '(' + a + ' + ' + b + ') × ' + c, a: (a + b) * c }; }
    if (h === 'divsub') { b = rnd(3, 12); c = rnd(6, 15); d = rnd(1, c - 1); return { q: (b * c) + ' : ' + b + ' − ' + d, a: c - d }; }
    if (h === 'mulsub') { a = rnd(11, 25); b = rnd(3, 8); c = rnd(5, 40); return { q: a + ' × ' + b + ' − ' + c, a: a * b - c }; }
    a = rnd(11, 19); c = rnd(1, 30); return { q: a + '² + ' + c, a: a * a + c };
  }
  // Đồng hồ Tính nhanh: chạy khi ra đề, tạm dừng khi một bạn giơ tay trả lời, chạy tiếp nếu bạn đó sai
  function mathSec() { var m = P.math; return (m.acc + (m.runAt ? Date.now() - m.runAt : 0)) / 1000; }
  function mathElapsed() { return mathSec().toFixed(1); }
  function stopMath() { var m = P.math; if (m.runAt) { m.acc += Date.now() - m.runAt; m.runAt = 0; } if (m.timer) { clearInterval(m.timer); m.timer = null; } }
  function runMath() {
    var m = P.math; if (m.runAt) return; m.runAt = Date.now(); clearInterval(m.timer);
    m.timer = setInterval(function () { var t = $('#mathT'); if (!t) { stopMath(); return; } t.textContent = mathElapsed(); }, 100);
  }
  function stageMath(all) {
    var m = P.math, lv = { easy: 'Dễ (cộng trừ trong 20)', medium: 'Vừa (+ − × : trong 100)', hard: 'Khó (biểu thức 2 phép tính)' };
    var h = '<div class="row" style="justify-content:center;margin-bottom:16px"><select class="sel" style="width:auto" data-bind="mathOpt" data-k="level">' + Object.keys(lv).map(function (k) { return '<option value="' + k + '"' + (m.level === k ? ' selected' : '') + '>' + lv[k] + '</option>'; }).join('') + '</select>' +
      '<select class="sel" style="width:auto" data-bind="mathOpt" data-k="count">' + [1, 3, 5].map(function (n) { return '<option value="' + n + '"' + (m.count === n ? ' selected' : '') + '>' + n + ' phép tính</option>'; }).join('') + '</select>' +
      '<button class="btn pri" data-act="mathNew">' + ic('sparkle') + (m.problems.length ? 'Đề khác' : 'Ra đề') + '</button></div>';
    if (!m.problems.length) return h + '<div class="empty">' + ic('calc') + 'Bấm “Ra đề”: phép tính hiện lên và đồng hồ bắt đầu chạy.<br>Bạn nào giơ tay trước thì bấm tên bạn đó để dừng giờ và nghe trả lời.</div>';
    var done = m.revealed;
    h += '<div style="text-align:center;margin-bottom:12px"><span class="math-timer' + (m.answering ? ' paused' : '') + '"><span id="mathT">' + mathElapsed() + '</span>s</span></div><div class="math-list">' + m.problems.map(function (p, i) {
      return '<div class="math-q">' + (m.problems.length > 1 ? '<span class="n">' + (i + 1) + '</span>' : '') + '<span class="e">' + p.q + ' = ' + (done ? '<b>' + p.a + '</b>' : '<span style="opacity:.35">?</span>') + '</span></div>';
    }).join('') + '</div>';
    if (m.answering) {
      h += '<div class="math-ans"><div class="hint">Đồng hồ tạm dừng ở ' + mathElapsed() + ' giây</div><div class="who-sm">Mời <b>' + esc(m.answering) + '</b> trả lời</div>' +
        '<div class="row" style="justify-content:center;margin-top:10px"><button class="btn lg ok" data-act="mathRight">' + ic('check') + 'Đúng rồi</button><button class="btn lg no" data-act="mathWrong">' + ic('close') + 'Sai – cho bạn khác</button></div></div>';
    } else if (!done) {
      h += '<p class="hint" style="text-align:center;margin-top:16px;font-weight:700">Bạn nào giơ tay trước? Bấm tên để dừng giờ và mời trả lời:</p><div class="names" style="justify-content:center;max-height:150px;overflow-y:auto">' +
        all.map(function (n) { var w = m.wrong.indexOf(n) >= 0; return '<button class="name' + (w ? ' off' : '') + '" data-act="mathPick" data-n="' + esc(n) + '"' + (w ? ' disabled title="Đã trả lời sai"' : '') + '>' + esc(n) + '</button>'; }).join('') + '</div>' +
        '<div style="text-align:center;margin-top:12px"><button class="btn sm ghost" data-act="mathGiveUp">Không ai giải được – xem đáp án</button></div>';
    }
    if (done && m.winner) h += resultBox(m.winner, '🏆 Đúng và nhanh nhất – ' + mathElapsed() + ' giây');
    else if (done) h += '<p class="hint" style="text-align:center;margin-top:14px">Chưa bạn nào trả lời đúng. Bấm “Đề khác” để chơi tiếp.</p>';
    if (m.wrong.length) h += '<p class="hint" style="text-align:center;margin-top:8px">Trả lời sai: ' + m.wrong.map(esc).join(', ') + '</p>';
    return h;
  }
  function refreshPicker() { if (U.page === 'tools' && U.toolTab === 'picker') pageTools(); }
  function drawPick(cont) {
    var pl = pool(); if (!pl.length || (P.busy && !cont)) return;
    if (!cont) P.drawBatch = [];
    var N = P.drawN || 1, b = P.drawBatch;
    if (!U.wheelRemove) pl = pl.filter(function (x) { return b.indexOf(x) < 0; });
    if (!pl.length) { P.busy = false; refreshPicker(); return; }
    var win = pl[rand(pl.length)]; P.busy = true; refreshPicker();
    var delay = 45, el = 0, lim = N > 1 ? 1500 : 2300;
    (function tick() {
      var n = $('#drawName'); if (!n) { P.busy = false; return; }
      el += delay;
      if (el > lim || pl.length === 1) {
        b.push(win); markCalled(win);
        var more = b.length < N && pool().filter(function (x) { return b.indexOf(x) < 0; }).length;
        P.busy = !!more; refreshPicker();
        var x = $('#drawName'); if (x && x.animate) x.animate([{ transform: 'scale(.7)', opacity: 0 }, { transform: 'scale(1.1)', opacity: 1 }, { transform: 'scale(1)' }], 420);
        if (more) setTimeout(function () { drawPick(true); }, 900);
        return;
      }
      n.textContent = pl[rand(pl.length)]; n.style.color = cssRGB(['--p-700', '--a-600', '--t-700'][rand(3)]);
      beep(900, .02, 0, .04); delay = Math.min(260, delay * 1.09); setTimeout(tick, delay);
    })();
  }
  /* Pháo giấy khi chọn được người */
  function confetti() {
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var cv = document.createElement('canvas'), W = innerWidth, H = innerHeight, dpr = devicePixelRatio || 1;
    cv.className = 'confetti'; cv.width = W * dpr; cv.height = H * dpr; (document.fullscreenElement || document.body).appendChild(cv);
    var c = cv.getContext('2d'); c.scale(dpr, dpr);
    var cols = ['--p-400', '--a-400', '--t-400', '--p-300', '--a-300'].map(cssRGB).concat(['#FCD34D', '#F9A8D4']), ps = [];
    for (var i = 0; i < 130; i++) ps.push({ x: W / 2 + (Math.random() - .5) * W * .3, y: H * .45, vx: (Math.random() - .5) * 15, vy: -Math.random() * 15 - 5, r: Math.random() * 6.28, vr: (Math.random() - .5) * .35, w: 6 + Math.random() * 6, h: 4 + Math.random() * 6, c: cols[rand(cols.length)] });
    var t0 = performance.now();
    (function f(now) {
      var k = (now - t0) / 1800; c.clearRect(0, 0, W, H);
      ps.forEach(function (p) { p.vy += .42; p.vx *= .985; p.x += p.vx; p.y += p.vy; p.r += p.vr; c.save(); c.globalAlpha = Math.max(0, 1 - k * k); c.translate(p.x, p.y); c.rotate(p.r); c.fillStyle = p.c; c.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); c.restore(); });
      if (k < 1) requestAnimationFrame(f); else cv.remove();
    })(t0);
  }
  function wheelColors() {
    var r = ['--p-200', '--a-200', '--t-200', '--p-300', '--a-300', '--t-300'];
    return r.map(cssRGB).concat(['#fbe7b5']);
  }
  function drawWheel() {
    var cv = $('#wheel'); if (!cv) return;
    var names = pool(), box = cv.parentNode.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, S0 = Math.max(10, box.width);
    cv.width = S0 * dpr; cv.height = S0 * dpr;
    var c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    var Rr = S0 / 2 - 6, cx = S0 / 2, cy = S0 / 2, n = Math.max(names.length, 1), seg = 2 * Math.PI / n, cols = wheelColors();
    c.clearRect(0, 0, S0, S0);
    c.beginPath(); c.arc(cx, cy, Rr + 4, 0, Math.PI * 2); c.fillStyle = cssRGB('--p-100'); c.fill();
    for (var i = 0; i < n; i++) {
      var a0 = P.rot + i * seg;
      c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, Rr, a0, a0 + seg); c.closePath();
      var col = n === 1 ? cols[0] : cols[i % cols.length];
      if (n > 1 && i === n - 1 && n % cols.length === 1) col = cols[2];
      c.fillStyle = col; c.fill();
      if (n > 1) { c.strokeStyle = '#fff'; c.lineWidth = n > 40 ? 1 : 2; c.stroke(); }
      if (names.length) {
        c.save(); c.translate(cx, cy); c.rotate(a0 + seg / 2);
        var fs = Math.max(9, Math.min(22, Rr * seg * 0.55, Rr / 9));
        c.font = '700 ' + fs + 'px Tahoma, Segoe UI, sans-serif'; c.fillStyle = cssRGB('--p-950'); c.textAlign = 'right'; c.textBaseline = 'middle';
        var label = names[i]; var maxW = Rr * 0.68;
        while (c.measureText(label).width > maxW && label.length > 3) label = label.slice(0, -2) + '…';
        c.fillText(label, Rr - 14, 0); c.restore();
      }
    }
  }
  function wheelIndexAt(rot, n) { var seg = 2 * Math.PI / n, a = ((-rot) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI); return Math.floor(a / seg) % n; }
  function spin() {
    if (P.busy) return;
    var names = pool(); if (!names.length) { toast('Không còn tên nào để quay'); return; }
    var n = names.length, seg = 2 * Math.PI / n, win = rand(n);
    var target = -(win * seg + seg / 2) + (Math.random() - .5) * seg * 0.7;
    var start = P.rot, base = start - (start % (2 * Math.PI)), end = base + 2 * Math.PI * (6 + rand(3)) + ((target % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    if (end - start < 2 * Math.PI * 5) end += 2 * Math.PI;
    var dur = 4200 + rand(1200), t0 = performance.now(), lastIdx = wheelIndexAt(start, n);
    P.busy = true; var res = $('#wheelRes'); if (res) res.innerHTML = '';
    (function frame(now) {
      var k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 4);
      P.rot = start + (end - start) * e; drawWheel();
      var idx = wheelIndexAt(P.rot, n); if (idx !== lastIdx) { lastIdx = idx; beep(1200, .03, 0, .05); }
      if (k < 1 && $('#wheel')) requestAnimationFrame(frame);
      else {
        var who = names[wheelIndexAt(P.rot, n)];
        var r = $('#wheelRes'); if (r) r.innerHTML = resultBox(who);
        setTimeout(function () { P.busy = false; markCalled(who); P.rot = 0; refreshPicker(); }, 1300);
      }
    })(t0);
  }
  window.addEventListener('resize', debounce(function () { if (U.page === 'tools' && U.toolTab === 'picker' && U.pickMode === 'wheel') drawWheel(); }, 120));
  /* ============ Trò chơi chọn người lên bảng: cả nhóm cùng chơi, loại dần còn 1 bạn ============ */
  ICONS.quiz = '<path class="d" d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4A1.5 1.5 0 0 1 4 14.5z"/><path d="M10 8.2a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9v.4"/><circle class="f" cx="12" cy="13.3" r=".9"/>';
  ICONS.duel = '<circle class="d" cx="7.5" cy="12" r="4.2"/><circle class="d" cx="16.5" cy="12" r="4.2"/><path d="M11.2 6.5 12.8 4M12.8 20l-1.6-2.5M12 9.5v5"/>';
  ICONS.bomb = '<circle class="d" cx="10.5" cy="14" r="6.5"/><path d="M15.2 9.3 17 7.5M18.5 3.5v1.6M21 6h-1.6M20.3 4.2l-1.1 1.1"/><path d="M7.5 12.5a3 3 0 0 1 2.5-2"/>';
  ICONS.hash = '<rect class="d" x="3.8" y="3.8" width="16.4" height="16.4" rx="4"/><path d="M10.2 7.5 9.2 16.5M15 7.5l-1 9M7.5 10.5H17M7 13.5h9.5"/>';
  ICONS.race = '<path class="d" d="M3 15.5c2.5 0 3.5-1.5 6-1.5s3.5 1.5 6 1.5 3.5-1.5 6-1.5V20H3z"/><path d="M5 11.5c0-3 2.5-5 6-5 3 0 5 1.6 6 4l2.5-1.5-.5 4c-2 1.5-4.5 2-8 2-3.5 0-6-1-6-3.5zM18 4.5l1.5 2M20.5 5h-2"/><circle class="f" cx="9" cy="10.3" r=".8"/>';
  ICONS.gift = '<rect class="d" x="4" y="9" width="16" height="11" rx="2"/><path d="M3 9h18v3.5H3zM12 9v11M12 9c-1.5-3.5-5.5-4-5.5-1.5S10 9 12 9zm0 0c1.5-3.5 5.5-4 5.5-1.5S14 9 12 9z"/>';
  PICK_MODES.push(['quiz', 'quiz', 'Câu đố'], ['duel', 'duel', 'Oẳn tù tì'], ['bomb', 'bomb', 'Bom nổ'], ['guess', 'hash', 'Số bí mật'], ['race', 'race', 'Đua cá voi'], ['box', 'gift', 'Hộp bí mật']);

  // [câu hỏi, đáp án đúng, 3 đáp án nhiễu]
  var RIDDLES = {
    vn: [
      ['Con gì đầu dê, mình ốc?', 'Con dốc', 'Con dê núi', 'Con ốc sên', 'Con sò'],
      ['Con gì càng to càng nhỏ?', 'Con cua', 'Con voi', 'Con kiến', 'Con cá'],
      ['Cái gì luôn đi lên mà không bao giờ đi xuống?', 'Tuổi tác', 'Thang máy', 'Khinh khí cầu', 'Giá xăng'],
      ['Tháng nào có 28 ngày?', 'Tháng nào cũng có', 'Tháng 2', 'Tháng 2 năm nhuận', 'Không có tháng nào'],
      ['Cái gì của bạn nhưng người khác dùng nhiều hơn bạn?', 'Cái tên', 'Cái bút', 'Điện thoại', 'Quyển vở'],
      ['Cái gì có cổ mà không có miệng?', 'Cái áo', 'Cái chai', 'Con hươu', 'Cái bình'],
      ['Cái gì có răng mà không cắn?', 'Cái lược', 'Con cá sấu', 'Cái kéo', 'Con chó'],
      ['Cái gì có chân mà không đi được?', 'Cái bàn', 'Con rắn', 'Con cá', 'Chiếc xe'],
      ['Quả gì có nhiều mắt nhất?', 'Quả dứa', 'Quả na', 'Quả vải', 'Quả nhãn'],
      ['Cái gì càng lau càng ướt?', 'Cái khăn', 'Cái bàn', 'Cái gương', 'Sàn nhà'],
      ['Cái gì phải đập vỡ rồi mới dùng được?', 'Quả trứng', 'Cái cốc', 'Ống heo', 'Viên phấn'],
      ['Gà trống đẻ một quả trứng trên nóc nhà. Quả trứng lăn về phía nào?', 'Gà trống không đẻ trứng', 'Phía bên trái', 'Phía bên phải', 'Lăn theo chiều gió'],
      ['Đi khắp thế giới mà vẫn nằm yên một góc là gì?', 'Con tem', 'Cái la bàn', 'Quả địa cầu', 'Tấm bản đồ'],
      ['Hôm qua là thứ Hai thì ngày mai là thứ mấy?', 'Thứ Tư', 'Thứ Ba', 'Thứ Năm', 'Chủ nhật'],
      ['Chạy đua, bạn vượt qua người thứ hai. Bạn đang ở vị trí nào?', 'Thứ hai', 'Thứ nhất', 'Thứ ba', 'Về chót'],
      ['Từ nào trong từ điển luôn bị viết sai?', 'Từ "sai"', 'Từ "đúng"', 'Từ "khó"', 'Từ "nghiêng"'],
      ['Số nào lật ngược lại thì giảm đi 3?', 'Số 9', 'Số 6', 'Số 8', 'Số 3'],
      ['Bỏ ngoài nướng trong, ăn ngoài bỏ trong là gì?', 'Bắp ngô', 'Củ khoai', 'Quả chuối', 'Hạt dẻ'],
      ['Con gì đập thì sống, không đập thì chết?', 'Con tim', 'Con muỗi', 'Con ruồi', 'Con gián'],
      ['Nhà nào lạnh nhất?', 'Nhà băng', 'Nhà kho', 'Nhà tắm', 'Nhà bếp'],
      ['Quần gì rộng nhất?', 'Quần đảo', 'Quần ống loe', 'Quần thể', 'Quần đùi'],
      ['Bệnh gì bác sĩ phải bó tay?', 'Gãy tay', 'Đau đầu', 'Cảm cúm', 'Đau bụng'],
      ['Cầu gì không bắc qua sông?', 'Cầu lông', 'Cầu treo', 'Cầu khỉ', 'Cầu tre'],
      ['Biển gì không có nước?', 'Biển báo', 'Biển Đông', 'Biển Chết', 'Biển hồ'],
      ['Lịch gì dài nhất?', 'Lịch sử', 'Lịch treo tường', 'Lịch âm', 'Lịch học'],
      ['Cắt một sợi dây thành 5 đoạn thì cần cắt mấy lần?', '4 lần', '5 lần', '6 lần', '3 lần'],
      ['1 kg bông và 1 kg sắt, cái nào nặng hơn?', 'Bằng nhau', 'Sắt', 'Bông', 'Tuỳ nơi cân'],
      ['5 máy làm 5 sản phẩm hết 5 phút. 100 máy làm 100 sản phẩm hết bao lâu?', '5 phút', '100 phút', '20 phút', '1 phút'],
      ['Đồng hồ đánh 6 tiếng hết 5 giây. Đánh 12 tiếng hết bao lâu?', '11 giây', '10 giây', '12 giây', '6 giây'],
      ['Phòng có 4 góc, mỗi góc 1 con mèo, mỗi con thấy 3 con mèo. Phòng có mấy con mèo?', '4 con', '12 con', '16 con', '3 con'],
      ['Bố của Nam có 3 người con: Tý, Sửu và ai?', 'Nam', 'Dần', 'Mão', 'Hợi'],
      ['Một con đi trước hai con, một con đi sau hai con, một con đi giữa hai con. Có mấy con vịt?', '3 con', '5 con', '4 con', '6 con'],
      ['Có 3 quả táo, bạn lấy đi 2 quả. Bạn có mấy quả?', '2 quả', '1 quả', '3 quả', '0 quả'],
      ['Gấp đôi 25 rồi chia cho một nửa thì được bao nhiêu?', '100', '25', '50', '12,5'],
      ['Gọi đuôi con chó là chân thì con chó có mấy chân?', '4 chân', '5 chân', '3 chân', '6 chân'],
      ['Một gia đình có 6 con trai, mỗi con trai có đúng 1 em gái. Nhà có mấy người con?', '7 người', '12 người', '6 người', '8 người'],
      ['Cái gì đen khi mua về, đỏ khi dùng, xám khi vứt đi?', 'Cục than', 'Củ khoai', 'Que diêm', 'Cây nến'],
      ['Cái gì bạn cho người khác rồi mà vẫn phải giữ?', 'Lời hứa', 'Món quà', 'Cái bút', 'Tiền'],
      ['Xã nào đông dân nhất?', 'Xã hội', 'Xã đảo', 'Xã miền núi', 'Xã ven biển'],
      ['Núi gì bị chặt ra từng khúc?', 'Núi Thái Sơn', 'Núi Bà Đen', 'Núi Ngự Bình', 'Núi Phú Sĩ'],
      ['Cái gì càng nhiều thì càng không nhìn thấy gì?', 'Bóng tối', 'Ánh sáng', 'Cặp kính', 'Nước'],
      ['Cái gì có đầu, có đuôi mà không có mình?', 'Đồng xu', 'Con rắn', 'Con cá', 'Cây bút'],
      ['Bằng cái vung, vùng xuống ao, đào chẳng thấy, lấy chẳng được. Là gì?', 'Bóng mặt trăng', 'Cái nồi', 'Hòn đá', 'Con cá'],
      ['Đàn chim đậu trên cành, thợ săn bắn cái rằm. Hỏi chết mấy con?', '15 con', '1 con', '0 con', '10 con'],
      ['Rồng bay ở đâu và đáp ở đâu?', 'Bay ở Thăng Long, đáp ở Hạ Long', 'Bay ở Huế, đáp ở Đà Nẵng', 'Bay trên trời, đáp xuống biển', 'Bay ở Sa Pa, đáp ở Hà Giang'],
      ['Cái gì càng chia sẻ thì càng nhiều thêm?', 'Niềm vui', 'Tiền', 'Cái bánh', 'Thời gian'],
      ['Cái gì luôn sắp đến mà không bao giờ tới?', 'Ngày mai', 'Mùa hè', 'Tết', 'Cuối tuần'],
      ['Đi thì nằm, đứng cũng nằm, nhưng nằm thì lại đứng. Là cái gì?', 'Bàn chân', 'Cái ghế', 'Con rắn', 'Cái giường'],
      ['Hai người cha, hai người con đi câu, mỗi người được 1 con cá mà chỉ có 3 con. Vì sao?', 'Chỉ có ông, bố và cháu', 'Một người câu trượt', 'Một con cá nhảy mất', 'Có người ăn mất 1 con'],
      ['Bèo mỗi ngày phủ gấp đôi, 10 ngày kín ao. Mấy ngày thì phủ được nửa ao?', '9 ngày', '5 ngày', '8 ngày', '7 ngày'],
      ['Số tiếp theo của dãy 2, 4, 8, 16 là số mấy?', '32', '18', '24', '30'],
      ['Số tiếp theo của dãy 1, 1, 2, 3, 5, 8 là số mấy?', '13', '11', '12', '15'],
      ['Có 9 quả cam, cứ 30 phút ăn 1 quả. Ăn hết 9 quả mất bao lâu?', '4 tiếng', '4 tiếng 30 phút', '5 tiếng', '3 tiếng 30 phút'],
      ['Thang dây buộc vào thuyền, 3 bậc chạm nước. Nước dâng 1 bậc mỗi giờ, sau 2 giờ có mấy bậc ngập?', 'Vẫn 3 bậc', '5 bậc', '1 bậc', '6 bậc'],
      ['Hôm nay là thứ Bảy thì 10 ngày nữa là thứ mấy?', 'Thứ Ba', 'Thứ Hai', 'Thứ Tư', 'Chủ nhật'],
      ['Một nửa của 2 cộng thêm 2 bằng mấy?', '3', '2', '4', '1'],
      ['Từ 1 đến 100 có bao nhiêu chữ số 9?', '20', '10', '11', '19'],
      ['Mua gà 50 nghìn, bán 60 nghìn, mua lại 70 nghìn, bán 80 nghìn. Lời bao nhiêu?', '20 nghìn', '10 nghìn', 'Hoà vốn', '30 nghìn'],
      ['Trái gì không ăn được?', 'Trái đất', 'Trái xoài', 'Trái cam', 'Trái bơ'],
      ['Bàn gì không có chân?', 'Bàn thắng', 'Bàn học', 'Bàn ăn', 'Bàn trà'],
      ['Cây gì không có lá?', 'Cây số', 'Cây bàng', 'Cây xoài', 'Cây lúa'],
      ['Mắt gì không nhìn được?', 'Mắt cá chân', 'Mắt người', 'Mắt chim', 'Mắt mèo'],
      ['Tay gì không cầm được?', 'Tay áo', 'Tay phải', 'Tay trái', 'Tay người'],
      ['Mũi gì không ngửi được?', 'Mũi tên', 'Mũi chó', 'Mũi người', 'Mũi voi'],
      ['Chân gì không đi được?', 'Chân trời', 'Chân trái', 'Chân gà', 'Chân vịt'],
      ['Hoa gì biết ăn, biết nói, biết hát?', 'Hoa hậu', 'Hoa hồng', 'Hoa sen', 'Hoa mai'],
      ['Con gì bay được mà không có cánh?', 'Con diều', 'Con chim', 'Con bướm', 'Con ong'],
      ['Cái gì có rất nhiều chữ mà không biết đọc?', 'Quyển sách', 'Cô giáo', 'Học sinh', 'Cái loa'],
      ['Con gì sáng đi bốn chân, trưa đi hai chân, tối đi ba chân?', 'Con người', 'Con mèo', 'Con gà', 'Con nhện'],
      ['Đường gì không ai đi?', 'Đường kính', 'Đường quốc lộ', 'Đường làng', 'Đường hầm'],
      ['Cái gì có mặt mà không có mắt, có kim mà không khâu?', 'Đồng hồ', 'Cái gối', 'Con nhím', 'Cái áo'],
      ['Không có chân, không có cánh, sao gọi là con? Đó là con gì?', 'Con đường', 'Con rắn', 'Con giun', 'Con cá'],
      ['Có 5 cây nến cháy, gió thổi tắt 2 cây. Cuối cùng còn mấy cây nến?', '2 cây', '3 cây', '5 cây', '0 cây'],
      ['Cái gì đầy lỗ mà vẫn giữ được nước?', 'Miếng bọt biển', 'Cái rổ', 'Cái lưới', 'Cái xô thủng']
    ],
    en: [
      ['What has keys but can\'t open locks?', 'A piano', 'A door', 'A car', 'A map'],
      ['What has hands but can\'t clap?', 'A clock', 'A robot', 'A glove', 'A tree'],
      ['What gets wetter the more it dries?', 'A towel', 'A sponge cake', 'The sun', 'A hair dryer'],
      ['What has a neck but no head?', 'A bottle', 'A giraffe', 'A snake', 'A pen'],
      ['What can you catch but not throw?', 'A cold', 'A ball', 'A fish', 'A bus'],
      ['What has many teeth but can\'t bite?', 'A comb', 'A shark', 'A dog', 'A dentist'],
      ['What goes up but never comes down?', 'Your age', 'A rocket', 'A kite', 'A lift'],
      ['What has one eye but can\'t see?', 'A needle', 'A pirate', 'A camera', 'A cyclops'],
      ['What begins with T, ends with T and has T in it?', 'A teapot', 'A tent', 'A ticket', 'A toilet'],
      ['Which word is spelled wrong in every dictionary?', 'Wrong', 'Dictionary', 'Spelled', 'Every'],
      ['What has legs but doesn\'t walk?', 'A table', 'A snake', 'A fish', 'A worm'],
      ['What can you break without touching it?', 'A promise', 'A glass', 'An egg', 'A window'],
      ['What is full of holes but still holds water?', 'A sponge', 'A bucket', 'A net', 'A cloud'],
      ['What month has 28 days?', 'All of them', 'February', 'Only in leap years', 'None'],
      ['Which letter of the alphabet is a drink?', 'T', 'C', 'B', 'J'],
      ['Which letter of the alphabet is a body of water?', 'C', 'T', 'P', 'O'],
      ['What has words but never speaks?', 'A book', 'A parrot', 'A radio', 'A teacher'],
      ['What runs but never walks?', 'A river', 'A horse', 'A clock', 'A runner'],
      ['The more you take, the more you leave behind. What are they?', 'Footsteps', 'Photos', 'Notes', 'Breaths'],
      ['Which building has the most stories?', 'A library', 'A skyscraper', 'A hotel', 'A school'],
      ['What kind of room has no doors or windows?', 'A mushroom', 'A bathroom', 'A classroom', 'A chat room'],
      ['What starts with E, ends with E and has only one letter in it?', 'An envelope', 'An eye', 'An engine', 'An exercise'],
      ['What can travel around the world while staying in a corner?', 'A stamp', 'A plane', 'A map', 'A spider'],
      ['What has a thumb and four fingers but is not alive?', 'A glove', 'A hand', 'A ring', 'A sock'],
      ['What is always in front of you but can\'t be seen?', 'The future', 'Your nose', 'The air', 'Your phone'],
      ['What belongs to you but other people use it more than you?', 'Your name', 'Your pen', 'Your bike', 'Your bag'],
      ['What has a head and a tail but no body?', 'A coin', 'A snake', 'A comet', 'A fish'],
      ['If you have it, you want to share it. If you share it, you don\'t have it. What is it?', 'A secret', 'Money', 'Food', 'A cold'],
      ['What goes through cities and fields but never moves?', 'A road', 'A bus', 'A river', 'The wind'],
      ['What can fill a room but takes up no space?', 'Light', 'Water', 'Furniture', 'People'],
      ['What has to be broken before you can use it?', 'An egg', 'A glass', 'A promise', 'A window'],
      ['I\'m tall when I\'m young and short when I\'m old. What am I?', 'A candle', 'A tree', 'A person', 'A building'],
      ['What question can you never answer "yes" to?', '"Are you asleep?"', '"Are you hungry?"', '"Do you like English?"', '"Is it Monday?"'],
      ['What is always coming but never arrives?', 'Tomorrow', 'Summer', 'The bus', 'Friday'],
      ['What goes up and down but never moves?', 'Stairs', 'A lift', 'A ball', 'A yo-yo'],
      ['What can you hold in your right hand but never in your left hand?', 'Your left elbow', 'A pen', 'A phone', 'A cup'],
      ['What has cities but no houses, forests but no trees, water but no fish?', 'A map', 'A book', 'A desert', 'A painting'],
      ['Which word becomes shorter when you add two letters to it?', 'Short', 'Long', 'Tall', 'Small'],
      ['What is so fragile that saying its name breaks it?', 'Silence', 'Glass', 'An egg', 'Ice'],
      ['What has a bottom at the top?', 'Your legs', 'A bottle', 'A box', 'A tree'],
      ['What gets bigger the more you take away from it?', 'A hole', 'A cake', 'A pile', 'A bag'],
      ['What has 13 hearts but no other organs?', 'A deck of cards', 'A doctor', 'A hospital', 'A love song'],
      ['What comes once in a minute, twice in a moment, but never in a thousand years?', 'The letter M', 'The letter T', 'A second', 'A birthday'],
      ['Where does "today" come before "yesterday"?', 'In a dictionary', 'In a calendar', 'In a diary', 'On the moon'],
      ['What invention lets you look right through a wall?', 'A window', 'A mirror', 'A camera', 'A door'],
      ['What has lots of eyes but can\'t see?', 'A potato', 'A spider', 'A fly', 'An owl'],
      ['Mary\'s father has five daughters: Nana, Nene, Nini, Nono. What is the fifth daughter\'s name?', 'Mary', 'Nunu', 'Nina', 'Nana'],
      ['If two\'s company and three\'s a crowd, what are four and five?', 'Nine', 'A party', 'A team', 'A family'],
      ['What has one head, one foot and four legs?', 'A bed', 'A table', 'A chair', 'A horse'],
      ['What has a tongue but cannot talk?', 'A shoe', 'A dog', 'A snake', 'A frog'],
      ['What do you call a bear with no teeth?', 'A gummy bear', 'A polar bear', 'A teddy bear', 'A brown bear'],
      ['Which room do ghosts avoid?', 'The living room', 'The bathroom', 'The kitchen', 'The classroom'],
      ['What is orange and sounds like a parrot?', 'A carrot', 'An orange', 'A pumpkin', 'A goldfish'],
      ['What has four legs in the morning, two at noon and three in the evening?', 'A human', 'A cat', 'A chicken', 'A spider'],
      ['What can you put in a bucket to make it lighter?', 'A hole', 'Water', 'Sand', 'Ice'],
      ['What kind of tree can you carry in your hand?', 'A palm', 'An oak', 'A pine', 'A bamboo'],
      ['What starts with a P, ends with an E and has thousands of letters?', 'A post office', 'A page', 'A puzzle', 'A phone']
    ]
  };
  var GAME_INFO = {
    quiz: ['Câu đố loại dần', 'Cả nhóm cùng trả lời một câu đố bằng cách giơ ngón tay (A = 1 … D = 4). Ai sai bị loại. Còn một bạn cuối cùng thì bạn đó lên bảng.'],
    duel: ['Oẳn tù tì đấu loại', 'Máy chia cặp ngẫu nhiên, mỗi cặp oẳn tù tì, thắng thì đi tiếp. Nhà vô địch lên bảng. Có thể để máy oẳn tù tì giúp cho nhanh.'],
    bomb: ['Bom nổ', 'Quả bom nhảy qua tên các bạn rồi nổ bất chợt, ai dính bom bị loại. Bạn sống sót cuối cùng lên bảng. Máy chạy tự động, không cần bấm gì thêm.'],
    race: ['Đua cá voi', 'Mỗi bạn là một chú cá voi trên đường bơi. Bấm xuất phát, cá voi bơi nhanh chậm ngẫu nhiên. Chú nào chạm đích đầu tiên thì bạn đó lên bảng. Mỗi ván chỉ khoảng 8 giây.'],
    box: ['Hộp bí mật', 'Có bao nhiêu bạn thì có bấy nhiêu hộp quà, chỉ một hộp có ngôi sao. Lần lượt từng bạn chọn một hộp để mở. Ai mở trúng ngôi sao thì lên bảng.'],
    guess: ['Số bí mật', 'Máy giấu một số bí mật. Lần lượt từng bạn đoán, máy báo lớn hơn hay nhỏ hơn và thu hẹp khoảng. Ai đoán trúng thì lên bảng.']
  };
  var G = { mode: '', phase: 'setup', sel: {}, bank: 'vn', max: 100, auto: true };
  var bombT = null, raceRaf = 0;
  function isGame(m) { return !!GAME_INFO[m]; }
  function stopBomb() { clearTimeout(bombT); bombT = null; if (raceRaf) { cancelAnimationFrame(raceRaf); raceRaf = 0; } if (G.running) { G.running = false; P.busy = false; } }
  function gReset(mode) { stopBomb(); G = { mode: mode, phase: 'setup', sel: G.sel || {}, bank: G.bank || 'vn', max: G.max || 100, auto: G.auto !== false }; }
  function gSel() { var k = srcKey('wheelSrc'); return G.sel[k] || (G.sel[k] = {}); }
  function gCanPlay(n) { return !(U.wheelRemove && calledOf().indexOf(n) >= 0); }
  function gPlayers() { var s = gSel(); return presentNames('wheelSrc').filter(function (n) { return s[n] && gCanPlay(n); }); }
  function gWin(name, label) { stopBomb(); G.phase = 'done'; G.winner = name; G.winLabel = label; markCalled(name); refreshPicker(); }

  function gameStage() {
    if (G.mode !== U.pickMode) gReset(U.pickMode);
    if (G.phase === 'setup') return gSetup();
    var h = '';
    if (G.phase === 'done') {
      h += resultBox(G.winner, G.winLabel || '🏆 Người được chọn lên bảng') +
        '<div class="row" style="justify-content:center;margin-top:14px"><button class="btn pri" data-act="gAgain">' + ic('refresh') + 'Ván mới, cùng người chơi</button><button class="btn" data-act="gSetup">Chọn lại người chơi</button></div>';
      return h + gTrail();
    }
    h += '<p class="g-rule">' + ({ quiz: 'Ai trả lời sai bị loại — bạn trụ lại cuối cùng lên bảng.', duel: 'Thắng thì đi tiếp — nhà vô địch lên bảng.', bomb: 'Dính bom thì bị loại — bạn sống sót cuối cùng lên bảng.', race: 'Cá voi của ai chạm đích đầu tiên thì bạn đó lên bảng.', box: 'Lần lượt chọn hộp — ai mở trúng ngôi sao ⭐ thì lên bảng.', guess: 'Lần lượt đoán số — ai đoán TRÚNG số bí mật thì lên bảng.' })[G.mode] + '</p>';
    if (G.mode === 'quiz') h += quizStage();
    else if (G.mode === 'duel') h += duelStage();
    else if (G.mode === 'bomb') h += bombStage();
    else if (G.mode === 'race') h += raceStage();
    else if (G.mode === 'box') h += boxStage();
    else h += guessStage();
    return h + '<div style="text-align:center;margin-top:16px"><button class="btn sm ghost" data-act="gSetup"' + (G.running ? ' disabled' : '') + '>' + ic('close') + 'Dừng, chọn lại người chơi</button></div>';
  }
  function gTrail() {
    return G.out && G.out.length ? '<p class="hint" style="text-align:center;margin-top:12px">' + ({ box: 'Mở hộp trống (an toàn): ', race: 'Về sau: ' }[G.mode] || 'Đã bị loại: ') + G.out.map(esc).join(', ') + '</p>' : '';
  }
  function gSetup() {
    var all = presentNames('wheelSrc'), s = gSel(), n = gPlayers().length, inf = GAME_INFO[G.mode];
    if (!all.length) return '<div class="empty">' + ic('users') + 'Chưa có tên nào. Chọn lớp hoặc nhập danh sách ở cột bên phải.</div>';
    var opt = '';
    if (G.mode === 'quiz') opt = '<div class="seg g-opt">' + [['vn', 'Đố mẹo tiếng Việt'], ['en', 'Riddles in English']].map(function (x) { return '<button class="' + (G.bank === x[0] ? 'on' : '') + '" data-act="gOpt" data-k="bank" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>';
    if (G.mode === 'guess') opt = '<div class="seg g-opt">' + [[30, '1 – 30'], [50, '1 – 50'], [100, '1 – 100']].map(function (x) { return '<button class="' + (G.max === x[0] ? 'on' : '') + '" data-act="gOpt" data-k="max" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>';
    return '<div class="g-intro"><b>' + inf[0] + '</b><p>' + inf[1] + '</p>' + opt + '</div>' +
      '<p class="hint" style="text-align:center;font-weight:700;margin:14px 0 8px">Bạn nào muốn lên bảng? Bấm tên các bạn giơ tay (' + n + ' bạn)</p>' +
      '<div class="names g-sel">' + all.map(function (x) { var ok = gCanPlay(x); return '<button class="name' + (s[x] && ok ? ' win' : '') + (ok ? '' : ' off') + '" data-act="gToggle" data-n="' + esc(x) + '"' + (ok ? '' : ' disabled title="Đã được gọi trong lượt này"') + '>' + esc(x) + '</button>'; }).join('') + '</div>' +
      '<div class="row" style="justify-content:center;margin-top:16px"><button class="btn sm ghost" data-act="gAll">Cả lớp</button><button class="btn sm ghost" data-act="gNone">Bỏ chọn</button>' +
      '<button class="btn pri lg" data-act="gStart"' + (n < 2 ? ' disabled title="Cần ít nhất 2 bạn"' : '') + '>' + ic('sparkle') + 'Bắt đầu với ' + n + ' bạn</button></div>';
  }
  function gStart() {
    var pl = gPlayers(); if (pl.length < 2) { toast('Cần ít nhất 2 bạn'); return; }
    G.players = pl.slice(); G.alive = shuffle(pl); G.out = []; G.round = 1; G.phase = 'play'; G.winner = '';
    if (G.mode === 'quiz') { G.used = G.used || {}; quizNext(); }
    else if (G.mode === 'duel') duelPairs();
    else if (G.mode === 'bomb') { G.lit = ''; G.boom = ''; }
    else if (G.mode === 'race') { G.pos = {}; G.alive.forEach(function (n) { G.pos[n] = 0; }); G.raced = false; }
    else if (G.mode === 'box') { G.order = G.alive.slice(); G.turn = 0; G.boxes = G.alive.map(function () { return { open: false, who: '' }; }); G.star = rand(G.boxes.length); G.hist = []; }
    else { G.lo = 1; G.hi = G.max; G.secret = 1 + rand(G.max); G.order = G.alive.slice(); G.turn = 0; G.hist = []; }
    beep(660, .08, 0, .08); refreshPicker();
    if (G.mode === 'bomb' && G.auto) setTimeout(bombGo, 500);
    if (G.mode === 'guess') setTimeout(function () { var i = $('#gGuessIn'); if (i) i.focus(); }, 30);
  }
  function aliveChips(cls, mark) {
    return '<div class="names g-alive">' + G.alive.map(function (n) { return '<span class="name win' + (cls ? ' ' + cls(n) : '') + '">' + esc(n) + '</span>'; }).join('') +
      (G.out || []).map(function (n) { return '<span class="name off">' + esc(n) + '</span>'; }).join('') + '</div>';
  }

  /* ----- Câu đố ----- */
  function quizNext() {
    var bank = RIDDLES[G.bank], key = G.bank, used = G.used[key] || (G.used[key] = {}), free = [];
    bank.forEach(function (_, i) { if (!used[i]) free.push(i); });
    if (!free.length) { G.used[key] = used = {}; free = bank.map(function (_, i) { return i; }); }
    var i = free[rand(free.length)], r = bank[i]; used[i] = 1;
    var opts = shuffle(r.slice(1, 5)); G.q = { q: r[0], opts: opts, ans: opts.indexOf(r[1]) }; G.shown = false; G.mark = {};
  }
  function quizStage() {
    var q = G.q, h = '<div class="g-round">Câu ' + G.round + ' · còn <b>' + G.alive.length + '</b> bạn</div>' +
      '<div class="quiz-q">' + esc(q.q) + '</div><div class="quiz-opts">' + q.opts.map(function (o, i) {
        return '<div class="qo' + (G.shown ? (i === q.ans ? ' ok' : ' dim') : '') + '"><span>' + 'ABCD'[i] + '</span>' + esc(o) + '</div>';
      }).join('') + '</div>';
    if (!G.shown) return h + '<p class="hint" style="text-align:center;margin-top:12px;font-weight:700">Đếm 3 – 2 – 1, cả nhóm cùng giơ ngón tay: A = 1 ngón, B = 2, C = 3, D = 4.</p>' +
      '<div class="row" style="justify-content:center"><button class="btn pri lg" data-act="gReveal">' + ic('eye') + 'Hiện đáp án</button><button class="btn" data-act="gSkip">Đổi câu khác</button></div>' + aliveChips();
    var nm = G.alive.filter(function (n) { return G.mark[n]; }).length;
    return h + '<p class="hint" style="text-align:center;margin-top:14px;font-weight:700">Bấm tên các bạn trả lời <span style="color:#DB2777">sai</span>:</p>' +
      '<div class="names g-sel">' + G.alive.map(function (n) { return '<button class="name' + (G.mark[n] ? ' x' : ' win') + '" data-act="gMark" data-n="' + esc(n) + '">' + esc(n) + '</button>'; }).join('') + '</div>' +
      '<div class="row" style="justify-content:center;margin-top:14px"><button class="btn pri lg" data-act="gElim">' + (nm ? 'Loại ' + nm + ' bạn · câu tiếp' : 'Không ai sai · câu tiếp') + ic('chevR') + '</button></div>' + gTrail();
  }

  /* ----- Oẳn tù tì ----- */
  var RPS = ['✊', '✋', '✌️'], RPS_N = ['Búa', 'Bao', 'Kéo'];
  function duelPairs() {
    var a = shuffle(G.alive); G.pairs = []; G.bye = '';
    if (a.length % 2) G.bye = a.pop();
    for (var i = 0; i < a.length; i += 2) G.pairs.push({ a: a[i], b: a[i + 1], w: '', ha: -1, hb: -1 });
  }
  function duelTitle() { var n = G.alive.length; return n === 2 ? 'Chung kết' : n <= 4 ? 'Bán kết' : 'Vòng ' + G.round + ' · ' + n + ' bạn'; }
  function duelStage() {
    var done = G.pairs.every(function (p) { return p.w; });
    var h = '<div class="g-round">' + duelTitle() + '</div><div class="duel-grid">' + G.pairs.map(function (p, i) {
      var side = function (n, hnd, k) { return '<button class="duel-p' + (p.w ? (p.w === n ? ' won' : ' lost') : '') + '" data-act="gDuelWin" data-i="' + i + '" data-w="' + k + '"' + (G.running ? ' disabled' : '') + '><span class="rps" id="rps' + i + k + '">' + (hnd >= 0 ? RPS[hnd] : '') + '</span><b>' + esc(n) + '</b>' + (hnd >= 0 ? '<i>' + RPS_N[hnd] + '</i>' : '') + '</button>'; };
      return '<div class="match">' + side(p.a, p.ha, 'a') + '<span class="vs">VS</span>' + side(p.b, p.hb, 'b') + '</div>';
    }).join('') + '</div>' + (G.bye ? '<p class="hint" style="text-align:center;margin-top:8px">' + esc(G.bye) + ' được đặc cách vào vòng sau (lẻ người).</p>' : '');
    h += '<div class="row" style="justify-content:center;margin-top:14px">' + (done ? '<button class="btn pri lg" data-act="gDuelNext">' + (G.pairs.length === 1 && !G.bye ? 'Xem nhà vô địch' : 'Vòng tiếp theo') + ic('chevR') + '</button>'
      : '<button class="btn pri lg" data-act="gRps"' + (G.running ? ' disabled' : '') + '>✊ Máy oẳn tù tì giúp</button>') + '</div>' +
      (done ? '' : '<p class="hint" style="text-align:center;margin-top:8px">Hoặc cho các cặp oẳn tù tì thật rồi bấm tên người thắng.</p>') + gTrail();
    return h;
  }
  function duelResolve(p) {
    var a, b; do { a = rand(3); b = rand(3); } while (a === b);
    p.ha = a; p.hb = b; p.w = (a - b + 3) % 3 === 1 ? p.a : p.b;
    var l = p.w === p.a ? p.b : p.a; if (G.out.indexOf(l) < 0) G.out.push(l);
  }
  function rpsAuto() {
    if (G.running) return; var open = G.pairs.filter(function (p) { return !p.w; }); if (!open.length) return;
    G.running = true; P.busy = true; refreshPicker();
    var t0 = Date.now(), iv = setInterval(function () {
      G.pairs.forEach(function (p, i) { if (p.w) return; ['a', 'b'].forEach(function (k) { var e = $('#rps' + i + k); if (e) e.textContent = RPS[rand(3)]; }); });
      beep(500 + rand(300), .03, 0, .04);
      if (Date.now() - t0 > 1200) { clearInterval(iv); open.forEach(duelResolve); G.running = false; P.busy = false; beep(880, .15, 0, .1); refreshPicker(); }
    }, 90);
  }
  function duelNext() {
    G.alive = G.pairs.map(function (p) { return p.w; }).concat(G.bye ? [G.bye] : []);
    if (G.alive.length === 1) { gWin(G.alive[0], '🏆 Nhà vô địch oẳn tù tì – mời lên bảng'); return; }
    G.round++; duelPairs(); refreshPicker();
  }

  /* ----- Bom nổ ----- */
  function bombStage() {
    var h = '<div class="g-round">Còn <b>' + G.alive.length + '</b> bạn' + (G.alive.length > 2 ? '' : ' · trận cuối!') + '</div>' +
      '<div class="bomb-ico' + (G.running ? ' shake' : '') + '">💣</div><div class="bomb-grid" id="gbChips">' +
      G.alive.map(function (n) { return '<span class="bc' + (G.lit === n ? ' lit' : '') + '" data-n="' + esc(n) + '">' + esc(n) + '</span>'; }).join('') +
      G.out.slice().reverse().map(function (n) { return '<span class="bc out">💥 ' + esc(n) + '</span>'; }).join('') + '</div>';
    h += '<div class="row" style="justify-content:center;margin-top:16px">' + (G.running ? '<button class="btn" data-act="gBombStop">' + ic('pause') + 'Dừng sau lần nổ này</button>'
      : '<button class="btn pri lg" data-act="gBombGo">💣 ' + (G.out.length ? 'Nổ tiếp' : 'Châm ngòi') + '</button>') +
      '<label class="row" style="gap:6px"><input type="checkbox" data-bind="gAuto"' + (G.auto ? ' checked' : '') + '> Tự nổ liên tục đến khi còn 1 bạn</label></div>';
    return h;
  }
  function bombGo() {
    if (G.mode !== 'bomb' || G.phase !== 'play' || G.running || G.alive.length < 2) return;
    G.running = true; P.busy = true; G.boom = ''; refreshPicker();
    var dur = 1600 + rand(1600), t0 = Date.now(), cur = '';
    (function hop() {
      var box = $('#gbChips'); if (!box || G.mode !== 'bomb') { stopBomb(); return; }
      var el = Date.now() - t0, cands = G.alive.filter(function (n) { return n !== cur; });
      cur = cands[rand(cands.length)]; G.lit = cur;
      $$('.bc', box).forEach(function (c) { c.classList.toggle('lit', c.dataset.n === cur); });
      if (el < dur) { beep(1000 + rand(400), .03, 0, .05); bombT = setTimeout(hop, 90 + Math.round(170 * el / dur)); return; }
      // Nổ
      beep(90, .5, 0, .35); beep(60, .6, .05, .3);
      var hit = $$('.bc', box).find(function (c) { return c.dataset.n === cur; }); if (hit) { hit.classList.remove('lit'); hit.classList.add('boom'); }
      bombT = setTimeout(function () {
        G.alive = G.alive.filter(function (n) { return n !== cur; }); G.out.push(cur); G.lit = ''; G.running = false; P.busy = false;
        if (G.alive.length === 1) { gWin(G.alive[0], '🏆 Sống sót cuối cùng – mời lên bảng'); return; }
        refreshPicker(); if (G.auto) bombT = setTimeout(bombGo, 650);
      }, 900);
    })();
  }


  /* ----- Đua cá voi ----- */
  function raceStage() {
    var many = G.alive.length > 14;
    return '<div class="race' + (many ? ' compact' : '') + '" id="raceBox">' + G.alive.map(function (n, i) {
      var p = G.pos[n] || 0;
      return '<div class="lane"><span class="ln">' + (i + 1) + '</span><div class="water"><span class="rw" data-n="' + esc(n) + '" style="left:calc(' + (p * 100) + '% - ' + (p * 46) + 'px)"><i>🐳</i><b>' + esc(n) + '</b></span></div><span class="flag">🏁</span></div>';
    }).join('') + '</div><div class="row" style="justify-content:center;margin-top:14px">' +
      '<button class="btn pri lg" data-act="gRaceGo"' + (G.running ? ' disabled' : '') + '>' + (G.running ? 'Đang bơi…' : '🐳 Xuất phát!') + '</button></div>';
  }
  function raceGo() {
    if (G.mode !== 'race' || G.phase !== 'play' || G.running) return;
    G.running = true; P.busy = true; refreshPicker();
    var cd = $('#raceBox'), sp = {}, t0 = 0, last = 0, done = false;
    G.alive.forEach(function (n) { G.pos[n] = 0; sp[n] = .1 + Math.random() * .03; });
    var els = {}; $$('.rw', cd).forEach(function (e) { els[e.dataset.n] = e; });
    var count = 3; (function cdown() {
      var b = $('[data-act="gRaceGo"]'); if (b) b.textContent = count ? count + '…' : 'Bơi!';
      beep(count ? 600 : 1000, .12, 0, .1);
      if (count--) { bombT = setTimeout(cdown, 600); return; }
      raceRaf = requestAnimationFrame(frame);
    })();
    function frame(now) {
      if (!$('#raceBox')) { stopBomb(); return; }
      if (!t0) { t0 = last = now; }
      var dt = Math.min(.05, (now - last) / 1000); last = now; var lead = '', lp = -1;
      G.alive.forEach(function (n) {
        sp[n] += (Math.random() - .5) * .12 * dt * 10; sp[n] = Math.max(.06, Math.min(.2, sp[n]));
        if (Math.random() < .01) sp[n] += .05;
        G.pos[n] = Math.min(1, G.pos[n] + sp[n] * dt);
        if (G.pos[n] > lp) { lp = G.pos[n]; lead = n; }
        var e = els[n]; if (e) { e.style.left = 'calc(' + (G.pos[n] * 100) + '% - ' + (G.pos[n] * 46) + 'px)'; }
      });
      $$('.rw', cd).forEach(function (e) { e.classList.toggle('lead', e.dataset.n === lead); });
      if (lp >= 1 && !done) {
        done = true; raceRaf = 0; G.running = false; P.busy = false; beep(1200, .2, 0, .12);
        var e = els[lead]; if (e) e.classList.add('win');
        bombT = setTimeout(function () { G.out = G.alive.filter(function (x) { return x !== lead; }).sort(function (a, b) { return G.pos[b] - G.pos[a]; }); gWin(lead, '🐳 Về đích đầu tiên – mời lên bảng'); }, 900);
        return;
      }
      raceRaf = requestAnimationFrame(frame);
    }
  }

  /* ----- Hộp bí mật ----- */
  function boxStage() {
    var who = G.order[G.turn];
    return '<div class="g-turn" style="margin-top:0">Lượt của <b>' + esc(who) + '</b> — chọn một hộp</div>' +
      '<div class="boxes">' + G.boxes.map(function (b, i) {
        return '<button class="gbox' + (b.open ? ' open' : '') + '" data-act="gBox" data-i="' + i + '"' + (b.open || G.running ? ' disabled' : '') + '>' +
          (b.open ? '<span class="bi">💨</span><small>' + esc(b.who) + '</small>' : '<span class="bi">🎁</span><b>' + (i + 1) + '</b>') + '</button>';
      }).join('') + '</div>' +
      '<div class="names g-order">' + G.order.map(function (n, i) { var opened = G.boxes.some(function (b) { return b.who === n; }); return '<span class="name' + (i === G.turn ? ' win' : opened ? ' off' : '') + '">' + (i + 1) + '. ' + esc(n) + '</span>'; }).join('') + '</div>';
  }
  function boxOpen(el) {
    var i = +el.dataset.i, b = G.boxes[i]; if (!b || b.open || G.running) return;
    var who = G.order[G.turn]; G.running = true; P.busy = true;
    el.classList.add('shake'); beep(500, .05, 0, .06); beep(700, .05, .12, .06); beep(900, .05, .24, .06);
    bombT = setTimeout(function () {
      G.running = false; P.busy = false;
      if (i === G.star) { el.classList.remove('shake'); el.classList.add('star'); el.innerHTML = '<span class="bi">⭐</span><small>' + esc(who) + '</small>'; bombT = setTimeout(function () { gWin(who, '⭐ Mở trúng ngôi sao – mời lên bảng'); }, 900); return; }
      b.open = true; b.who = who; G.out.push(who); beep(260, .15, 0, .08);
      G.turn = (G.turn + 1) % G.order.length; refreshPicker();
    }, 750);
  }
  /* ----- Số bí mật ----- */
  function guessStage() {
    var who = G.order[G.turn], span = G.max, l = (G.lo - 1) / span * 100, w = (G.hi - G.lo + 1) / span * 100;
    var h = '<div class="g-range">Số bí mật nằm trong khoảng<div class="big"><b>' + G.lo + '</b> – <b>' + G.hi + '</b></div><div class="g-bar"><i style="left:' + l + '%;width:' + w + '%"></i></div></div>' +
      '<div class="g-turn">Lượt của <b>' + esc(who) + '</b></div>' +
      '<div class="row" style="justify-content:center;margin-top:10px"><input class="inp g-in" id="gGuessIn" type="number" min="' + G.lo + '" max="' + G.hi + '" placeholder="' + G.lo + '–' + G.hi + '" inputmode="numeric"><button class="btn pri lg" data-act="gGuess">Đoán</button></div>' +
      '<div class="names g-order">' + G.order.map(function (n, i) { return '<span class="name' + (i === G.turn ? ' win' : '') + '">' + (i + 1) + '. ' + esc(n) + '</span>'; }).join('') + '</div>';
    if (G.hist.length) h += '<ul class="g-hist">' + G.hist.slice().reverse().map(function (x) { return '<li><b>' + esc(x.n) + '</b> đoán ' + x.g + ' → số bí mật ' + (x.d > 0 ? 'lớn hơn ▲' : 'nhỏ hơn ▼') + '</li>'; }).join('') + '</ul>';
    return h;
  }
  function guessDo() {
    var inp = $('#gGuessIn'); if (!inp) return; var v = parseInt(inp.value, 10), who = G.order[G.turn];
    if (isNaN(v) || v < G.lo || v > G.hi) { toast('Đoán một số từ ' + G.lo + ' đến ' + G.hi); inp.focus(); return; }
    if (v === G.secret) { beep(90, .45, 0, .3); gWin(who, '💥 Trúng số bí mật ' + v + ' – mời lên bảng'); return; }
    var d = v < G.secret ? 1 : -1; if (d > 0) G.lo = v + 1; else G.hi = v - 1;
    G.hist.push({ n: who, g: v, d: d }); G.turn = (G.turn + 1) % G.order.length; beep(d > 0 ? 700 : 400, .1, 0, .08);
    refreshPicker(); setTimeout(function () { var i = $('#gGuessIn'); if (i) i.focus(); }, 30);
  }

  var GACT = {
    gToggle: function (el) { var s = gSel(), n = el.dataset.n; if (s[n]) delete s[n]; else s[n] = 1; refreshPicker(); },
    gAll: function () { var s = gSel(); presentNames('wheelSrc').forEach(function (n) { if (gCanPlay(n)) s[n] = 1; }); refreshPicker(); },
    gNone: function () { G.sel[srcKey('wheelSrc')] = {}; refreshPicker(); },
    gOpt: function (el) { G[el.dataset.k] = el.dataset.k === 'max' ? +el.dataset.v : el.dataset.v; refreshPicker(); },
    gStart: gStart,
    gAgain: function () { var s = gSel(); (G.players || []).forEach(function (n) { s[n] = 1; }); gStart(); },
    gSetup: function () { stopBomb(); G.phase = 'setup'; refreshPicker(); },
    gReveal: function () { G.shown = true; beep(880, .12, 0, .08); refreshPicker(); },
    gSkip: function () { quizNext(); refreshPicker(); },
    gMark: function (el) { var n = el.dataset.n; if (G.mark[n]) delete G.mark[n]; else G.mark[n] = 1; refreshPicker(); },
    gElim: function () {
      var bad = G.alive.filter(function (n) { return G.mark[n]; });
      if (bad.length && bad.length === G.alive.length) toast('Cả nhóm cùng sai — không loại ai, câu tiếp!');
      else if (bad.length) { G.alive = G.alive.filter(function (n) { return !G.mark[n]; }); G.out = G.out.concat(bad); beep(220, .2, 0, .1); }
      if (G.alive.length === 1) { gWin(G.alive[0], '🏆 Trả lời đúng đến cuối – mời lên bảng'); return; }
      G.round++; quizNext(); refreshPicker();
    },
    gDuelWin: function (el) {
      var p = G.pairs[+el.dataset.i]; if (!p || G.running) return;
      var w = el.dataset.w === 'a' ? p.a : p.b, l = w === p.a ? p.b : p.a;
      if (p.w === w) { p.w = ''; G.out = G.out.filter(function (x) { return x !== l; }); }
      else { var old = p.w ? (p.w === p.a ? p.b : p.a) : ''; if (old) G.out = G.out.filter(function (x) { return x !== old; }); p.w = w; p.ha = p.hb = -1; if (G.out.indexOf(l) < 0) G.out.push(l); beep(700, .06, 0, .06); }
      refreshPicker();
    },
    gRps: rpsAuto,
    gDuelNext: duelNext,
    gBombGo: bombGo,
    gBombStop: function () { G.auto = false; var b = $('[data-act="gBombStop"]'); if (b) { b.disabled = true; b.textContent = 'Sẽ dừng sau lần nổ này'; } },
    gGuess: guessDo,
    gRaceGo: raceGo,
    gBox: boxOpen
  };
  /* ============ Bịt mắt bắt dê: người bịt mắt xoay ba vòng rồi đi bắt, bắt trúng ai thì người đó lên bảng ============ */
  ICONS.blind = '<circle class="d" cx="12" cy="12" r="8.6"/><path d="M3.6 10.3h16.8v3.2H3.6z"/><path d="M8.6 16.6c1.9 1.3 4.9 1.3 6.8 0"/>';
  PICK_MODES.push(['catch', 'blind', 'Bịt mắt bắt dê']);
  if (!U.ckScene) U.ckScene = 'meadow';
  if (!U.ckLen) U.ckLen = 'mid';
  var CK = { q: {}, pos: {}, log: {}, hide: false, res: null, run: null, raf: 0, last: 0, els: {}, kEl: null, catcher: null, mixScene: '', ro: null, press: null, ord: {}, bob: null, dark: null, cw: 7.5 };
  var CKO = '#33302b';
  // Số giả ngẫu nhiên cố định để hình nền lần nào vẽ cũng giống nhau
  function ckSeed(s) { return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }
  function ckHash(s) { var h = 7; s = String(s); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }
  function ckCloud(x, y, s) { return '<g class="ck-drift"><g transform="translate(' + x + ' ' + y + ') scale(' + s + ')"><path d="M0 7a4 4 0 0 1 4-4 5.5 5.5 0 0 1 10-1.5 4.5 4.5 0 0 1 7.5 3.5 3 3 0 0 1-.5 6H2.5A3 3 0 0 1 0 7z" fill="#fff" stroke="' + CKO + '" stroke-width=".5"/></g></g>'; }
  function ckSun(x, y) {
    var r = '', i, a; for (i = 0; i < 8; i++) { a = i * Math.PI / 4; r += 'M' + (x + Math.cos(a) * 9).toFixed(1) + ' ' + (y + Math.sin(a) * 9).toFixed(1) + 'L' + (x + Math.cos(a) * 11.5).toFixed(1) + ' ' + (y + Math.sin(a) * 11.5).toFixed(1); }
    return '<g class="ck-sun"><circle cx="' + x + '" cy="' + y + '" r="6.5" fill="#ffd45e" stroke="' + CKO + '" stroke-width=".6"/><path d="' + r + '" stroke="' + CKO + '" stroke-width=".6" stroke-linecap="round"/></g>';
  }
  function ckTufts(rnd, n, y0, y1, col) {
    var h = '', i, x, y; for (i = 0; i < n; i++) { x = 4 + rnd() * 152; y = y0 + rnd() * (y1 - y0); h += 'M' + x.toFixed(1) + ' ' + y.toFixed(1) + 'l.8-2.4.8 2.4.8-1.8.6 1.8'; }
    return '<path d="' + h + '" fill="none" stroke="' + col + '" stroke-width=".5" stroke-linecap="round" stroke-linejoin="round"/>';
  }
  function ckDots(rnd, n, y0, y1, cols, r) {
    var h = '', i; for (i = 0; i < n; i++) h += '<circle cx="' + (4 + rnd() * 152).toFixed(1) + '" cy="' + (y0 + rnd() * (y1 - y0)).toFixed(1) + '" r="' + r + '" fill="' + cols[i % cols.length] + '"/>';
    return h;
  }
  function ckBgMeadow() {
    var rnd = ckSeed(11), h = '<rect width="160" height="100" fill="#dcefff"/>' + ckSun(140, 15) + ckCloud(24, 8, 1.1) + ckCloud(80, 14, .8) + ckCloud(108, 5, .9);
    h += '<path d="M0 46C18 34 34 36 50 44S86 33 104 41 140 31 160 39V62H0Z" fill="#bfe0a6" stroke="' + CKO + '" stroke-width=".5"/>';
    h += '<rect x="121" y="39" width="20" height="14" fill="#fff4dc" stroke="' + CKO + '" stroke-width=".5"/><path d="M118 40 131 30.5 144 40Z" fill="#e76f51" stroke="' + CKO + '" stroke-width=".5" stroke-linejoin="round"/><rect x="128.5" y="44.5" width="5" height="8.5" fill="#a5714a" stroke="' + CKO + '" stroke-width=".4"/><rect x="135" y="43" width="4" height="4" fill="#bfe3f5" stroke="' + CKO + '" stroke-width=".4"/>';
    h += '<path d="M13.5 57V41" stroke="' + CKO + '" stroke-width="3.2"/><path d="M13.5 57V41" stroke="#9a6a45" stroke-width="2.2"/>';
    h += '<g fill="#7cc474" stroke="' + CKO + '" stroke-width=".5"><circle cx="8.5" cy="38" r="6"/><circle cx="18.5" cy="37" r="6.5"/><circle cx="13.5" cy="30.5" r="7"/></g><g fill="#ff8fab"><circle cx="10" cy="35" r=".9"/><circle cx="17" cy="31" r=".9"/><circle cx="19" cy="38" r=".9"/></g>';
    var posts = ''; for (var x = 3; x < 160; x += 8) posts += 'M' + x + ' 48.5v9';
    h += '<path d="M0 51H160M0 55H160" stroke="#c89b6d" stroke-width="1"/><path d="' + posts + '" stroke="#9e7048" stroke-width="1.3" stroke-linecap="round"/>';
    h += '<path d="M0 56C30 53 60 57.5 90 55S140 53 160 56V100H0Z" fill="#cdeaa8" stroke="' + CKO + '" stroke-width=".5"/>';
    h += ckTufts(rnd, 46, 60, 98, '#7fb069') + ckDots(rnd, 34, 60, 98, ['#ff8fab', '#ffd45e', '#ffffff'], .8);
    return h;
  }
  function ckBgSea() {
    var rnd = ckSeed(29), h = '<rect width="160" height="100" fill="#a6dbef"/><rect width="160" height="11" fill="#c9ecf7"/>';
    var w = 'M0 11'; for (var x = 0; x < 160; x += 10) w += 'q2.5 -2 5 0t5 0';
    h += '<path d="' + w + '" fill="none" stroke="#fff" stroke-width=".9"/>';
    h += '<g fill="#fff" opacity=".2"><path d="M28 11 20 100H32L38 11Z"/><path d="M78 11 74 100H84L86 11Z"/><path d="M122 11 126 100H138L130 11Z"/></g>';
    h += '<path d="M0 86C30 82 60 88 90 85S140 82 160 86V100H0Z" fill="#f4e2b8" stroke="' + CKO + '" stroke-width=".5"/>';
    h += '<g fill="none" stroke-linecap="round"><g class="ck-sway"><path d="M9 93C5 85 13 79 9 71S13 59 9 51" stroke="' + CKO + '" stroke-width="2.6"/><path d="M9 93C5 85 13 79 9 71S13 59 9 51" stroke="#4fa56f" stroke-width="1.8"/></g>' +
      '<g class="ck-sway d2"><path d="M18 94C15 88 21 83 18 77S21 69 18 63" stroke="' + CKO + '" stroke-width="2.6"/><path d="M18 94C15 88 21 83 18 77S21 69 18 63" stroke="#6cc08b" stroke-width="1.8"/></g>' +
      '<g class="ck-sway d3"><path d="M150 94C146 86 154 80 150 72S154 60 150 54" stroke="' + CKO + '" stroke-width="2.6"/><path d="M150 94C146 86 154 80 150 72S154 60 150 54" stroke="#4fa56f" stroke-width="1.8"/></g></g>';
    h += '<ellipse cx="126" cy="90" rx="9" ry="5" fill="#a9b4c2" stroke="' + CKO + '" stroke-width=".5"/><ellipse cx="135" cy="92" rx="5" ry="3" fill="#bcc6d2" stroke="' + CKO + '" stroke-width=".5"/>';
    h += '<path d="M140 90c-1-6-4-8-6-12m6 12c1-7 4-9 7-13m-7 13v-10" stroke="' + CKO + '" stroke-width="2.6" fill="none" stroke-linecap="round"/><path d="M140 90c-1-6-4-8-6-12m6 12c1-7 4-9 7-13m-7 13v-10" stroke="#ff8fab" stroke-width="1.7" fill="none" stroke-linecap="round"/>';
    h += '<path d="M60 91l1.5-3 1.5 3 3 .5-2.4 2 .6 3-2.7-1.5-2.7 1.5.6-3-2.4-2z" fill="#ffb84d" stroke="' + CKO + '" stroke-width=".4" stroke-linejoin="round"/><path d="M96 93a3 2 0 0 1 6 0z" fill="#fde2e4" stroke="' + CKO + '" stroke-width=".4"/>';
    h += '<g fill="none" stroke="#fff" stroke-width=".45">';
    for (var i = 0; i < 16; i++) h += '<circle class="ck-bub" style="animation-delay:-' + (rnd() * 6).toFixed(1) + 's" cx="' + (6 + rnd() * 148).toFixed(1) + '" cy="' + (80 + rnd() * 8).toFixed(1) + '" r="' + (.6 + rnd() * .9).toFixed(1) + '"/>';
    return h + '</g>';
  }
  function ckBgGarden() {
    var rnd = ckSeed(53), h = '<rect width="160" height="100" fill="#e6f4ff"/>' + ckSun(18, 14) + ckCloud(62, 7, 1) + ckCloud(118, 12, .8);
    var hd = 'M0 46'; for (var x = 0; x < 160; x += 16) hd += 'c3-8 13-8 16 0';
    h += '<path d="' + hd + 'V58H0Z" fill="#8fcf7c" stroke="' + CKO + '" stroke-width=".5"/>';
    var pk = ''; for (x = 2; x < 160; x += 7) pk += '<path d="M' + x + ' 57V47.5l2-2.5 2 2.5V57Z"/>';
    h += '<path d="M0 50H160M0 54H160" stroke="' + CKO + '" stroke-width="1.6"/><path d="M0 50H160M0 54H160" stroke="#fff" stroke-width="1"/><g fill="#fff" stroke="' + CKO + '" stroke-width=".4" stroke-linejoin="round">' + pk + '</g>';
    h += '<path d="M0 56C40 54 80 57 120 55S150 55 160 56V100H0Z" fill="#d3edb3" stroke="' + CKO + '" stroke-width=".5"/>';
    h += '<path d="M70 100C74 88 92 80 100 70S118 60 124 57" fill="none" stroke="#f2e2c0" stroke-width="7" stroke-linecap="round"/>';
    var fl = '', cols = ['#ff6b81', '#ffd45e', '#a29bfe', '#ff9f43', '#ffffff'];
    for (var i = 0; i < 26; i++) { var fx = (i * 6.2 + rnd() * 3).toFixed(1), fy = (93 + rnd() * 4).toFixed(1); fl += '<path d="M' + fx + ' ' + fy + 'v4" stroke="#4f9d5d" stroke-width=".7"/><circle cx="' + fx + '" cy="' + fy + '" r="1.6" fill="' + cols[i % cols.length] + '" stroke="' + CKO + '" stroke-width=".35"/><circle cx="' + fx + '" cy="' + fy + '" r=".5" fill="#f4a300"/>'; }
    h += ckTufts(rnd, 26, 60, 90, '#7fb069') + ckDots(rnd, 18, 60, 90, ['#ff8fab', '#ffd45e', '#ffffff'], .7) + fl;
    h += '<rect x="146" y="40" width="1.4" height="18" fill="#9a6a45" stroke="' + CKO + '" stroke-width=".3"/><path d="M141.5 36.5h10.4v7h-10.4z" fill="#ffb4a2" stroke="' + CKO + '" stroke-width=".4"/><path d="M140 37 146.7 31.5 153.4 37" fill="none" stroke="' + CKO + '" stroke-width=".7" stroke-linejoin="round"/><circle cx="146.7" cy="40" r="1.3" fill="' + CKO + '"/>';
    return h;
  }
  function ckBgSnow() {
    var rnd = ckSeed(71), h = '<rect width="160" height="100" fill="#e7f0fa"/><circle cx="128" cy="14" r="6" fill="#fff6cf" stroke="' + CKO + '" stroke-width=".5"/>';
    h += '<path d="M0 50 24 22 44 46 66 15 92 48 118 24 140 44 160 30V60H0Z" fill="#c7d7ea" stroke="' + CKO + '" stroke-width=".5" stroke-linejoin="round"/>';
    h += '<g fill="#fff" stroke="' + CKO + '" stroke-width=".4" stroke-linejoin="round"><path d="M24 22 18.9 28 22 27 25 29 28.6 27.4Z"/><path d="M66 15 60 22 63.5 21 67 23 71 21Z"/><path d="M118 24 112.6 30.3 116 29 119 31 122 29Z"/></g>';
    function pine(x, s) { return '<g transform="translate(' + x + ' 58) scale(' + s + ')"><rect x="-1" y="-4" width="2" height="4" fill="#8b5e3c"/><path d="M0-26 7-12H-7ZM0-20 9-4H-9Z" fill="#3f7d5c" stroke="' + CKO + '" stroke-width=".5" stroke-linejoin="round"/><path d="M0-26 3-20H-3ZM-6-6h12" stroke="#fff" stroke-width="1" fill="#fff"/></g>'; }
    h += pine(8, 1) + pine(19, .8) + pine(150, 1.1) + pine(140, .7);
    h += '<path d="M0 56C40 52 80 58 120 54S150 55 160 57V100H0Z" fill="#fbfdff" stroke="' + CKO + '" stroke-width=".5"/>';
    h += '<ellipse cx="30" cy="88" rx="16" ry="5" fill="#d6ebf7" stroke="' + CKO + '" stroke-width=".4"/><path d="M22 87.5h6M33 89h7" stroke="#fff" stroke-width=".7" stroke-linecap="round"/>';
    h += '<path d="M118 63a14 12 0 0 1 28 0Z" fill="#fff" stroke="' + CKO + '" stroke-width=".5"/><path d="M120.5 57h23M123.5 53h17M128 51v-4M136 51v-4M126 57v-4M138 57v-4M132 63v-6" stroke="#b7c9da" stroke-width=".4"/><path d="M128 63a4 5 0 0 1 8 0Z" fill="#9fb8cc" stroke="' + CKO + '" stroke-width=".4"/>';
    h += ckDots(rnd, 20, 60, 98, ['#e3edf7'], 1.2);
    h += '<g fill="#fff" stroke="#c9d6e3" stroke-width=".2">';
    for (var i = 0; i < 26; i++) h += '<circle class="ck-flake" style="animation-delay:-' + (rnd() * 8).toFixed(1) + 's" cx="' + (rnd() * 160).toFixed(1) + '" cy="' + (-4 - rnd() * 6).toFixed(1) + '" r="' + (.5 + rnd() * .7).toFixed(1) + '"/>';
    return h + '</g>';
  }
  // Nhân vật (vẽ nhìn sang phải, chân ở đáy khung 100 x 100)
  function ckSvg(inner) { return '<svg viewBox="0 0 100 100" aria-hidden="true"><g stroke="' + CKO + '" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round">' + inner + '</g></svg>'; }
  function ckGoat(c) {
    return ckSvg('<path d="M33 70v24M43 72v23M59 72v23M69 70v24" fill="none"/><path d="M22 57c-6-2-8-8-5-12" fill="none"/><ellipse cx="47" cy="62" rx="28" ry="15" fill="' + c + '"/>' +
      '<path d="M62 52 71 33 83 37 75 58Z" fill="' + c + '"/><path d="M73 26c-3-8-9-12-15-11M80 25c2-8 7-12 13-11" fill="none"/><ellipse cx="80" cy="34" rx="12" ry="10" fill="' + c + '"/>' +
      '<path d="M70 31c-7-1-11 2-12 5 5 1 9 0 12-3z" fill="' + c + '"/><circle cx="83" cy="31" r="2.3" fill="' + CKO + '" stroke="none"/><path d="M88 42c1 6-1 10-3 12-2-3-3-6-3-10" fill="#fff"/>' +
      '<circle cx="72" cy="50" r="3.6" fill="#ffd34d" stroke-width="2.4"/>');
  }
  function ckFish(c) {
    return ckSvg('<path d="M23 60 7 45 9 76Z" fill="' + c + '"/><path d="M44 44q8-13 21-7l-4 9z" fill="' + c + '"/><ellipse cx="52" cy="61" rx="32" ry="20" fill="' + c + '"/>' +
      '<path d="M41 45q-6 16 0 32" fill="none" stroke="#fff" stroke-width="4.5" opacity=".7"/><path d="M52 66q7 9 15 3" fill="' + c + '" stroke-width="2.6"/>' +
      '<circle cx="70" cy="56" r="5.5" fill="#fff" stroke-width="2.4"/><circle cx="71.5" cy="56" r="2.6" fill="' + CKO + '" stroke="none"/><path d="M80 67q-4 3-8 1" fill="none" stroke-width="2.4"/>');
  }
  function ckFly(c) {
    var c2 = c.split('|'), a = c2[0], b = c2[1] || c2[0];
    return ckSvg('<g class="ck-wing"><path d="M50 52C30 18 6 25 13 46c4 12 22 12 37 8Z" fill="' + a + '"/><path d="M50 52C70 18 94 25 87 46c-4 12-22 12-37 8Z" fill="' + a + '"/>' +
      '<path d="M50 56c-16 4-28 20-18 28 10 6 16-10 18-24Z" fill="' + b + '"/><path d="M50 56c16 4 28 20 18 28-10 6-16-10-18-24Z" fill="' + b + '"/>' +
      '<circle cx="27" cy="40" r="4.5" fill="#fff" stroke-width="2"/><circle cx="73" cy="40" r="4.5" fill="#fff" stroke-width="2"/></g>' +
      '<ellipse cx="50" cy="62" rx="4.5" ry="17" fill="' + CKO + '"/><path d="M48 46q-6-12-12-14M52 46q6-12 12-14" fill="none" stroke-width="2.4"/>');
  }
  function ckPeng(c) {
    return ckSvg('<ellipse cx="41" cy="93" rx="8" ry="3.6" fill="#f6a13a"/><ellipse cx="60" cy="93" rx="8" ry="3.6" fill="#f6a13a"/>' +
      '<path d="M50 15C29 15 23 40 25 62s13 30 25 30 24-8 26-30S71 15 50 15Z" fill="#2f3440"/><path d="M50 35c-14 2-16 21-14 35s10 18 14 18 12-4 14-18-0-33-14-35Z" fill="#fff"/>' +
      '<path d="M26 52C15 60 15 70 19 74c4-4 7-10 8-16M74 52c11 8 11 18 7 22-4-4-7-10-8-16" fill="#2f3440"/>' +
      '<circle cx="43" cy="28" r="4" fill="#fff" stroke="none"/><circle cx="57" cy="28" r="4" fill="#fff" stroke="none"/><circle cx="44" cy="28" r="2" fill="' + CKO + '" stroke="none"/><circle cx="58" cy="28" r="2" fill="' + CKO + '" stroke="none"/>' +
      '<path d="M45.5 34h9l-4.5 6.5Z" fill="#f6a13a" stroke-width="2.4"/><path d="M30 44c10 6 30 6 40 0v6c-10 6-30 6-40 0Z" fill="' + c + '" stroke-width="2.6"/><path d="M61 50l4 14 6-2-4-13" fill="' + c + '" stroke-width="2.6"/>');
  }
  // Người bắt: bịt mắt, hai tay đưa ra phía trước (bên phải)
  function ckArms(y1, y2, col, hand) {
    return '<path d="M58 ' + y1 + ' 90 ' + (y1 - 5) + 'M57 ' + y2 + ' 89 ' + (y2 - 1) + '" stroke="' + CKO + '" stroke-width="10"/><path d="M58 ' + y1 + ' 90 ' + (y1 - 5) + 'M57 ' + y2 + ' 89 ' + (y2 - 1) + '" stroke="' + col + '" stroke-width="5"/>' +
      '<circle cx="91" cy="' + (y1 - 5) + '" r="4.6" fill="' + hand + '" stroke-width="2.6"/><circle cx="90" cy="' + (y2 - 1) + '" r="4.6" fill="' + hand + '" stroke-width="2.6"/>';
  }
  function ckBand(y, col) {
    return '<path d="M33 ' + y + ' 69 ' + (y - 2) + ' 69 ' + (y + 7) + ' 33 ' + (y + 9) + 'Z" fill="' + col + '" stroke-width="2.6"/><g class="ck-tails"><path d="M34 ' + (y + 2) + ' 19 ' + (y - 5) + ' 21 ' + (y + 4) + 'ZM34 ' + (y + 6) + ' 20 ' + (y + 11) + ' 25 ' + (y + 15) + 'Z" fill="' + col + '" stroke-width="2.4"/></g>';
  }
  var CK_KID = ckSvg('<path d="M40 70 34 93 42 94 48 72ZM52 72 58 94 66 93 60 70Z" fill="#4a6fa5"/><ellipse cx="37" cy="95" rx="7.5" ry="3.6" fill="#e4572e"/><ellipse cx="63" cy="95" rx="7.5" ry="3.6" fill="#e4572e"/>' +
    '<path d="M35 46q15-7 30 0l2 28q-17 5-34 0Z" fill="#ffd166"/><path d="M41 58h18" stroke="#f4a259" stroke-width="3" fill="none"/>' + ckArms(51, 59, '#f6cfa8', '#f6cfa8') +
    '<circle cx="51" cy="27" r="15.5" fill="#f6cfa8"/><path d="M35.5 25C35 8 66 6 67 23c-7-6-22-6-31.5 2Z" fill="#3b2a20"/>' + ckBand(23, '#e63946') + '<path d="M55 37q5 3 9-1" fill="none" stroke-width="2.4"/><circle cx="62" cy="33" r="2.4" fill="#f4a3b5" stroke="none"/>');
  var CK_WHALE = ckSvg('<path d="M15 52C7 40 2 39 4 33c8 2 12 8 16 14 2-8 8-14 16-14-2 8-8 16-14 22Z" fill="#6fa8dc"/>' +
    '<path d="M17 57C19 32 50 22 74 28c18 5 24 24 18 38-6 14-32 18-52 14-14-3-23-12-23-23Z" fill="#83b9e6"/><path d="M38 78c18 5 42 2 52-12-10 6-32 8-52 4Z" fill="#eef6fc" stroke-width="2.6"/>' +
    '<path d="M52 71c-2 9-10 15-16 13 4-6 8-12 12-16Z" fill="#6fa8dc"/>' +
    '<path d="M63 36c8-3 19-1 28 6l-3 8c-8-6-17-8-27-5Z" fill="#e63946" stroke-width="2.6"/><g class="ck-tails"><path d="M63 38 52 31 55 40ZM62 43 51 46 55 51Z" fill="#e63946" stroke-width="2.4"/></g>' +
    '<path d="M78 61q6 3 12-2" fill="none" stroke-width="2.4"/><circle cx="85" cy="56" r="2.6" fill="#f4a3b5" stroke="none"/><g class="ck-spout"><path d="M60 24c-2-8-6-12-12-12M63 24c2-10 8-12 12-10M61.5 23v-12" fill="none" stroke="#83b9e6" stroke-width="3"/></g>');
  var CK_CAT = ckSvg('<path d="M32 78C14 76 9 58 18 51" fill="none" stroke-width="10"/><path d="M32 78C14 76 9 58 18 51" fill="none" stroke="#f0a04b" stroke-width="5"/>' +
    '<ellipse cx="42" cy="92" rx="8" ry="5" fill="#f0a04b"/><ellipse cx="60" cy="92" rx="8" ry="5" fill="#f0a04b"/><path d="M35 50c0-10 31-10 31 0l2 36c-8 6-28 6-36 0Z" fill="#f0a04b"/>' +
    '<ellipse cx="51" cy="71" rx="10" ry="13" fill="#fde8cf" stroke-width="2.4"/>' + ckArms(55, 63, '#f0a04b', '#fde8cf') +
    '<path d="M38 22 36 5 49 15ZM57 15 69 5 68 22Z" fill="#f0a04b"/><circle cx="52" cy="30" r="17" fill="#f0a04b"/><path d="M47 15l1 5M53 14v6M59 15l-1 5" fill="none" stroke-width="2.2"/>' +
    ckBand(25, '#7b5ea7') + '<path d="M60 39l3 2.5 3-2.5" fill="none" stroke-width="2.2"/><path d="M67 40l12-2M67 43l12 2" stroke-width="1.6" fill="none"/>');
  var CK_BEAR = ckSvg('<ellipse cx="40" cy="92" rx="9" ry="5" fill="#fbfbf8"/><ellipse cx="61" cy="92" rx="9" ry="5" fill="#fbfbf8"/><path d="M31 50c2-10 36-10 38 0l2 36c-9 7-33 7-42 0Z" fill="#fbfbf8"/>' +
    ckArms(55, 63, '#fbfbf8', '#fbfbf8') + '<path d="M33 46c11 5 25 5 36 0v6c-11 5-25 5-36 0Z" fill="#2a9d8f" stroke-width="2.6"/><path d="M40 51l-3 13 6 1 3-12" fill="#2a9d8f" stroke-width="2.6"/>' +
    '<circle cx="38" cy="16" r="5.5" fill="#fbfbf8"/><circle cx="62" cy="15" r="5.5" fill="#fbfbf8"/><circle cx="50" cy="28" r="17" fill="#fbfbf8"/><ellipse cx="63" cy="36" rx="9" ry="6.5" fill="#fff" stroke-width="2.6"/><ellipse cx="69" cy="33" rx="3" ry="2.2" fill="' + CKO + '" stroke="none"/>' +
    ckBand(21, '#e63946') + '<path d="M60 41q4 2 7-1" fill="none" stroke-width="2.2"/>');
  // ---- Các kiểu bắt khác: hình nền ----
  function ckBgYard() {
    var rnd = ckSeed(83), h = '<rect width="160" height="100" fill="#dff3ff"/>' + ckCloud(52, 6, .9) + ckCloud(104, 12, 1.1) + ckCloud(140, 4, .7);
    h += '<path d="M0 44C24 36 44 40 64 45S110 36 132 42 152 40 160 42V58H0Z" fill="#bfe0a6" stroke="' + CKO + '" stroke-width=".5"/>';
    var bb = ''; for (var i = 0; i < 7; i++) { var bx = 4 + i * 3.2 + rnd() * 1.5, top = 14 + rnd() * 12; bb += '<path d="M' + bx.toFixed(1) + ' 58V' + top.toFixed(1) + '" stroke="' + CKO + '" stroke-width="2.1"/><path d="M' + bx.toFixed(1) + ' 58V' + top.toFixed(1) + '" stroke="#8cc63f" stroke-width="1.3"/>'; for (var y = top + 4; y < 52; y += 7) bb += '<path d="M' + bx.toFixed(1) + ' ' + y.toFixed(1) + 'h1.2" stroke="' + CKO + '" stroke-width=".4"/>'; }
    var lv = ''; for (i = 0; i < 16; i++) { var lx = 2 + rnd() * 24, ly = 12 + rnd() * 26, d = rnd() < .5 ? -1 : 1; lv += '<path d="M' + lx.toFixed(1) + ' ' + ly.toFixed(1) + 'q' + (4 * d) + ' -2 ' + (8 * d) + ' 1q' + (-4 * d) + ' 2 ' + (-8 * d) + ' -1z"/>'; }
    h += bb + '<g fill="#7cc474" stroke="' + CKO + '" stroke-width=".35">' + lv + '</g>';
    h += '<path d="M124 56V40h24v16Z" fill="#d9a066" stroke="' + CKO + '" stroke-width=".5"/><path d="M120 41 136 30 152 41Z" fill="#b5651d" stroke="' + CKO + '" stroke-width=".5" stroke-linejoin="round"/><path d="M128 44h16M128 48h16M128 52h16" stroke="#b07a46" stroke-width=".5"/><path d="M133 56v-7a3 3 0 0 1 6 0v7Z" fill="#5c3b1e" stroke="' + CKO + '" stroke-width=".4"/><path d="M130 58l12-8" stroke="#9e7048" stroke-width="1"/>';
    var fen = ''; for (var x = 0; x < 160; x += 4) fen += 'M' + x + ' 48l4 9M' + (x + 4) + ' 48l-4 9';
    h += '<path d="' + fen + '" stroke="#c89b6d" stroke-width=".7"/><path d="M0 48H160M0 57H160" stroke="#9e7048" stroke-width="1.1"/>';
    h += '<path d="M0 56C40 54 80 58 120 55S150 55 160 57V100H0Z" fill="#f1dfb0" stroke="' + CKO + '" stroke-width=".5"/>';
    h += ckDots(rnd, 60, 60, 98, ['#e0b45c', '#d9c08a', '#fff4d6'], .6) + ckTufts(rnd, 16, 60, 98, '#a5b86a');
    h += '<ellipse cx="148" cy="80" rx="9" ry="3" fill="#cfd8dc" stroke="' + CKO + '" stroke-width=".4"/><path d="M141 79.5h14" stroke="#90caf9" stroke-width="1.2"/>';
    return h;
  }
  function ckBgPond() {
    var rnd = ckSeed(97), h = '<rect width="160" height="100" fill="#e3f4ff"/>' + ckSun(22, 10) + ckCloud(70, 4, .8) + ckCloud(120, 8, 1);
    h += '<path d="M0 26C30 18 60 27 90 22S140 18 160 24V35H0Z" fill="#9ed08a" stroke="' + CKO + '" stroke-width=".5"/>';
    h += '<g stroke="' + CKO + '" stroke-width=".5"><path d="M134 28V14" stroke-width="1.6"/><circle cx="134" cy="12" r="6" fill="#6fb35f"/><circle cx="128" cy="15" r="4.5" fill="#7cc474"/><circle cx="140" cy="16" r="4.5" fill="#7cc474"/></g>';
    h += '<rect y="33" width="160" height="67" fill="#86d0c4"/><rect y="62" width="160" height="38" fill="#74c0b5"/><rect y="84" width="160" height="16" fill="#66b0a6"/>';
    var w = 'M0 33'; for (var x = 0; x < 160; x += 8) w += 'q2 -1.4 4 0t4 0';
    h += '<path d="' + w + '" fill="none" stroke="#fff" stroke-width=".8"/>';
    h += '<g fill="none" stroke="#fff" stroke-width=".4" opacity=".6">'; for (var i = 0; i < 9; i++) { var rx = 10 + rnd() * 140, ry = 44 + rnd() * 50; h += '<path d="M' + rx.toFixed(1) + ' ' + ry.toFixed(1) + 'h5M' + (rx + 2).toFixed(1) + ' ' + (ry + 1.5).toFixed(1) + 'h4"/>'; } h += '</g>';
    var pads = [[30, 34.5, 6], [52, 35, 4], [104, 34.5, 5.5], [146, 35, 4.5]];
    pads.forEach(function (p) { h += '<path d="M' + p[0] + ' ' + p[1] + 'm-' + p[2] + ' 0a' + p[2] + ' ' + (p[2] * .32).toFixed(2) + ' 0 1 0 ' + (p[2] * 2) + ' 0L' + p[0] + ' ' + p[1] + 'Z" fill="#5fae5a" stroke="' + CKO + '" stroke-width=".4"/>'; });
    h += '<g stroke="' + CKO + '" stroke-width=".35"><path d="M30 33l-1.6-2.6 1.6.8 1.6-.8Z" fill="#ff9fc0"/><path d="M104 33l-1.6-2.6 1.6.8 1.6-.8Z" fill="#fff"/></g>';
    var rd = ''; for (i = 0; i < 8; i++) { var gx = (i < 4 ? 2 + i * 2.4 : 148 + (i - 4) * 2.6), top = 18 + rnd() * 8; rd += '<path d="M' + gx.toFixed(1) + ' 44V' + top.toFixed(1) + '" stroke="' + CKO + '" stroke-width="1.5"/><path d="M' + gx.toFixed(1) + ' 44V' + top.toFixed(1) + '" stroke="#6b9e3c" stroke-width=".8"/><rect x="' + (gx - .9).toFixed(1) + '" y="' + top.toFixed(1) + '" width="1.8" height="5" rx=".9" fill="#8a5a2b" stroke="' + CKO + '" stroke-width=".35"/>'; }
    h += '<g class="ck-sway">' + rd + '</g>';
    h += '<ellipse cx="40" cy="97" rx="10" ry="4" fill="#8fa3a8" stroke="' + CKO + '" stroke-width=".4"/><ellipse cx="120" cy="98" rx="14" ry="5" fill="#9fb1b5" stroke="' + CKO + '" stroke-width=".4"/>';
    h += '<g fill="none" stroke="#fff" stroke-width=".45">';
    for (i = 0; i < 10; i++) h += '<circle class="ck-bub" style="animation-delay:-' + (rnd() * 6).toFixed(1) + 's" cx="' + (6 + rnd() * 148).toFixed(1) + '" cy="' + (92 + rnd() * 6).toFixed(1) + '" r="' + (.5 + rnd() * .7).toFixed(1) + '"/>';
    return h + '</g>';
  }
  function ckBgBee() {
    var rnd = ckSeed(41), h = '<rect width="160" height="100" fill="#fff6d8"/>' + ckSun(146, 12) + ckCloud(80, 5, .9);
    h += '<path d="M0 30C26 22 50 28 78 26S130 18 160 25V40H0Z" fill="#b9dd96" stroke="' + CKO + '" stroke-width=".5"/>';
    h += '<path d="M0 6C14 8 26 7 40 4" fill="none" stroke="' + CKO + '" stroke-width="3"/><path d="M0 6C14 8 26 7 40 4" fill="none" stroke="#9a6a45" stroke-width="2"/>';
    h += '<g class="ck-sway d3"><path d="M22 7v3" stroke="' + CKO + '" stroke-width=".7"/><g fill="#f4b942" stroke="' + CKO + '" stroke-width=".5"><ellipse cx="22" cy="12" rx="5" ry="2.6"/><ellipse cx="22" cy="16" rx="6.5" ry="2.8"/><ellipse cx="22" cy="20" rx="6" ry="2.8"/><ellipse cx="22" cy="23.6" rx="4" ry="2.2"/></g><circle cx="22" cy="18.5" r="1.3" fill="' + CKO + '"/></g>';
    h += '<path d="M0 36C40 32 80 37 120 34S150 34 160 35V100H0Z" fill="#d3edb3" stroke="' + CKO + '" stroke-width=".5"/>';
    h += ckTufts(rnd, 60, 40, 99, '#7fb069') + ckDots(rnd, 30, 40, 99, ['#ffffff', '#ffd45e'], .6);
    return h;
  }
  function ckBgBubble() {
    var rnd = ckSeed(17), h = '<rect width="160" height="100" fill="#d8f1ff"/>';
    var rc = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#4dabf7', '#9775fa'];
    rc.forEach(function (c, i) { var r = 74 - i * 4; h += '<path d="M' + (80 - r) + ' 96A' + r + ' ' + r + ' 0 0 1 ' + (80 + r) + ' 96" fill="none" stroke="' + c + '" stroke-width="4" opacity=".55"/>'; });
    h += ckCloud(6, 74, 1.3) + ckCloud(130, 76, 1.2) + ckCloud(30, 8, .8) + ckCloud(112, 14, .9);
    h += '<path d="M0 92C40 89 80 93 120 90S150 90 160 91V100H0Z" fill="#9bd47f" stroke="' + CKO + '" stroke-width=".5"/>' + ckTufts(rnd, 26, 93, 99, '#5f9e4a');
    h += '<g stroke="' + CKO + '" stroke-width=".5"><path d="M148 92V78" stroke-width="1.4"/><circle cx="148" cy="77" r="3.4" fill="none" stroke-width="1.2"/><circle cx="148" cy="77" r="3.4" fill="#fff" fill-opacity=".4" stroke="#ff8fab" stroke-width=".6"/></g>';
    return h;
  }
  function ckBgBarn() {
    var rnd = ckSeed(61), h = '<rect width="160" height="100" fill="#e8c08a"/>', pl = '';
    for (var x = 8; x < 160; x += 9) pl += 'M' + x + ' 0V40';
    h += '<path d="' + pl + '" stroke="#c9975e" stroke-width=".7"/><rect width="160" height="5" fill="#a8703f" stroke="' + CKO + '" stroke-width=".5"/>';
    h += '<rect x="108" y="10" width="30" height="20" fill="#cdeeff" stroke="' + CKO + '" stroke-width=".7"/>' + ckSun(130, 16).replace('r="6.5"', 'r="3.5"') + '<path d="M123 10v20M108 20h30" stroke="#a8703f" stroke-width="1.4"/><rect x="108" y="10" width="30" height="20" fill="none" stroke="#a8703f" stroke-width="1.6"/>';
    h += '<path d="M24 5v9" stroke="' + CKO + '" stroke-width=".5"/><path d="M20 14h8l-1 7h-6Z" fill="#f4b942" stroke="' + CKO + '" stroke-width=".5"/><circle cx="24" cy="18" r="1.4" fill="#fff3b0"/>';
    h += '<path d="M0 38C40 35 80 40 120 37S150 37 160 38V100H0Z" fill="#f3d98b" stroke="' + CKO + '" stroke-width=".5"/>';
    var st = ''; for (var i = 0; i < 70; i++) { var sx = rnd() * 156, sy = 42 + rnd() * 56, a = (rnd() - .5) * 3; st += 'M' + sx.toFixed(1) + ' ' + sy.toFixed(1) + 'l3 ' + a.toFixed(1); }
    h += '<path d="' + st + '" stroke="#d7b55a" stroke-width=".5" stroke-linecap="round"/>';
    h += '<g stroke="' + CKO + '" stroke-width=".5"><rect x="-2" y="26" width="20" height="14" rx="2" fill="#e9c46a"/><path d="M0 31h16M0 35h16" stroke="#c9a227"/><rect x="144" y="28" width="18" height="12" rx="2" fill="#e9c46a"/><path d="M146 32h14M146 36h14" stroke="#c9a227"/></g>';
    return h;
  }
  function ckBgRoom() {
    var rnd = ckSeed(23), h = '<rect width="160" height="100" fill="#9aa8e0"/>';
    var wp = ''; for (var i = 0; i < 30; i++) wp += '<circle cx="' + (rnd() * 160).toFixed(1) + '" cy="' + (rnd() * 58).toFixed(1) + '" r=".7"/>';
    h += '<g fill="#b8c3ef">' + wp + '</g>';
    h += '<rect x="10" y="8" width="28" height="22" fill="#1d2550" stroke="' + CKO + '" stroke-width=".7"/><circle cx="30" cy="15" r="4" fill="#fff6cf"/><circle cx="28.4" cy="14" r="3.4" fill="#1d2550"/><g fill="#fff6cf"><circle cx="15" cy="13" r=".6"/><circle cx="20" cy="22" r=".5"/><circle cx="34" cy="25" r=".6"/></g><path d="M24 8v22M10 19h28" stroke="#f4f1e8" stroke-width="1.2"/>';
    h += '<path d="M6 6h8c-1 10 0 18 2 27H6Z" fill="#ff8fab" stroke="' + CKO + '" stroke-width=".5"/><path d="M42 6h-8c1 10 0 18-2 27h10Z" fill="#ff8fab" stroke="' + CKO + '" stroke-width=".5"/><path d="M4 6h40" stroke="#9e7048" stroke-width="1.3"/>';
    h += '<rect x="58" y="12" width="20" height="14" fill="#fff" stroke="' + CKO + '" stroke-width=".5"/><path d="M60 24l5-6 4 4 3-3 4 5Z" fill="#7cc474"/><circle cx="73" cy="16" r="1.6" fill="#ffd45e"/>';
    h += '<rect x="122" y="18" width="30" height="46" fill="#c9915a" stroke="' + CKO + '" stroke-width=".6"/><path d="M137 18v46" stroke="' + CKO + '" stroke-width=".5"/><circle cx="135" cy="42" r=".9" fill="' + CKO + '"/><circle cx="139" cy="42" r=".9" fill="' + CKO + '"/>';
    h += '<path d="M0 58H160V100H0Z" fill="#c9a27a" stroke="' + CKO + '" stroke-width=".5"/>';
    var fl = ''; for (var y = 66; y < 100; y += 8) fl += 'M0 ' + y + 'H160'; h += '<path d="' + fl + '" stroke="#b38a62" stroke-width=".4"/>';
    h += '<ellipse cx="80" cy="82" rx="46" ry="11" fill="#f2b5d4" stroke="' + CKO + '" stroke-width=".5"/><ellipse cx="80" cy="82" rx="38" ry="8" fill="none" stroke="#fff" stroke-width=".6"/>';
    h += '<g stroke="' + CKO + '" stroke-width=".5"><rect x="64" y="48" width="56" height="12" fill="#8d6e63"/><rect x="66" y="40" width="54" height="12" rx="2" fill="#4dabf7"/><rect x="66" y="38" width="12" height="6" rx="2" fill="#fff"/><rect x="118" y="34" width="4" height="26" fill="#8d6e63"/></g>';
    h += '<g stroke="' + CKO + '" stroke-width=".5"><rect x="8" y="50" width="22" height="12" fill="#ffd45e"/><path d="M8 54h22" stroke="#f08c00"/><circle cx="14" cy="48" r="3" fill="#c68b59"/><circle cx="11.8" cy="45.6" r="1.1" fill="#c68b59"/><circle cx="16.2" cy="45.6" r="1.1" fill="#c68b59"/><circle cx="24" cy="48" r="2.6" fill="#e63946"/></g>';
    return h;
  }
  // ---- Các kiểu bắt khác: nhân vật ----
  function ckChick(c) {
    return ckSvg('<path d="M42 84v12M56 84v12M38 96h8M52 96h8" fill="none" stroke="#f08c00" stroke-width="3"/><path d="M22 58 9 50 13 66Z" fill="' + c + '"/><ellipse cx="46" cy="66" rx="27" ry="21" fill="' + c + '"/>' +
      '<circle cx="66" cy="42" r="15" fill="' + c + '"/><path d="M62 28q1-8 6-9M66 29q4-6 9-5" fill="none" stroke-width="2.4"/><path d="M80 40 93 44 80 49Z" fill="#f6a13a" stroke-width="2.4"/>' +
      '<circle cx="71" cy="38" r="2.6" fill="' + CKO + '" stroke="none"/><circle cx="73" cy="47" r="2.4" fill="#f4a3b5" stroke="none"/><path d="M30 62q12 15 27 2" fill="none" stroke-width="2.6"/>');
  }
  var CK_HAWK = ckSvg('<path d="M40 76 32 94 48 88 56 95 58 78Z" fill="#7a4b2e"/><ellipse cx="50" cy="60" rx="19" ry="23" fill="#a86b45"/><ellipse cx="53" cy="66" rx="10" ry="13" fill="#f3e2c7" stroke-width="2.4"/>' +
    '<g class="ck-wing"><path d="M44 52C30 26 10 22 0 30c10 2 14 8 18 14-6-1-10 0-14 3 10 2 18 6 26 13Z" fill="#8d5a3b"/><path d="M58 52C72 26 92 22 100 30c-10 2-14 8-18 14 6-1 10 0 14 3-10 2-18 6-26 13Z" fill="#8d5a3b"/></g>' +
    '<circle cx="62" cy="36" r="12" fill="#f3e2c7"/><path d="M71 31c7 0 10 5 7 11-2-3-5-4-8-4Z" fill="#ffc533" stroke-width="2.4"/><path d="M57 28l11 3" fill="none" stroke-width="2.8"/><circle cx="65" cy="34" r="2.4" fill="' + CKO + '" stroke="none"/>' +
    '<path d="M45 80v9m0 0-4 4m4-4 3 4M57 80v9m0 0-4 4m4-4 3 4" fill="none" stroke="#e0a100" stroke-width="3"/>');
  var CK_HOOK = ckSvg('<path d="M50 0V58" fill="none" stroke-width="3"/><ellipse cx="50" cy="56" rx="7" ry="9" fill="#5c6370"/><path d="M50 64v16c0 13 20 13 20 0v-7" fill="none" stroke="#7d8590" stroke-width="7"/><path d="M70 72l-5 5" stroke="#7d8590" stroke-width="5"/>');
  var CK_BOB = ckSvg('<path d="M50 4V20" fill="none" stroke-width="5"/><path d="M28 50a22 22 0 0 1 44 0Z" fill="#e63946"/><path d="M28 50a22 22 0 0 0 44 0Z" fill="#fff"/><path d="M50 72V92" fill="none" stroke-width="5"/>');
  function ckFlower(c) {
    var pe = ''; for (var i = 0; i < 6; i++) pe += '<ellipse cx="50" cy="19" rx="9.5" ry="13" transform="rotate(' + (i * 60) + ' 50 33)"/>';
    return ckSvg('<path d="M50 100V44" fill="none" stroke="#3f8f4f" stroke-width="6"/><path d="M50 82q-18-2-22-14 16-2 22 10ZM50 70q18-2 22-14-16-2-22 10Z" fill="#6cc08b" stroke-width="2.4"/>' +
      '<g class="ck-head"><g fill="' + c + '">' + pe + '</g><circle cx="50" cy="33" r="9" fill="#ffd45e"/><path d="M46 31h.1M54 31h.1" stroke-width="4"/><path d="M46 36q4 3 8 0" fill="none" stroke-width="2.2"/></g>');
  }
  var CK_BEE = ckSvg('<path d="M18 66 6 69 18 73Z" fill="' + CKO + '"/><ellipse cx="48" cy="66" rx="30" ry="21" fill="#ffd45e"/><path d="M38 47q-6 19 0 38M54 46q-6 21 0 41" fill="none" stroke-width="7"/>' +
    '<circle cx="79" cy="60" r="12" fill="#ffd45e"/><circle cx="83" cy="57" r="3" fill="' + CKO + '" stroke="none"/><path d="M80 66q4 3 8-1" fill="none" stroke-width="2.2"/><path d="M76 49q2-12 8-14M82 50q6-10 12-10" fill="none" stroke-width="2.4"/>' +
    '<g class="ck-wing"><ellipse cx="42" cy="36" rx="11" ry="17" fill="#e8f6ff" transform="rotate(-20 42 40)"/><ellipse cx="57" cy="35" rx="10" ry="15" fill="#e8f6ff" transform="rotate(16 57 40)"/></g>');
  function ckBubble(c) {
    return ckSvg('<circle cx="50" cy="52" r="45" fill="' + c + '" fill-opacity=".22" stroke="' + c + '" stroke-width="3.6"/><path d="M22 40a31 31 0 0 1 20-20" fill="none" stroke="#fff" stroke-width="7"/><circle cx="73" cy="76" r="4.5" fill="#fff" stroke="none"/>');
  }
  function ckNest(front) {
    return front ? '<path d="M10 78c4 14 76 14 80 0" fill="#c8954f"/><path d="M18 84l12-3M34 89l14-4M54 89l12-5M70 85l11-3" fill="none" stroke="#8a5a2b" stroke-width="2"/>' : '<ellipse cx="50" cy="78" rx="40" ry="10" fill="#a87436"/>';
  }
  function ckEgg(c) {
    return ckSvg(ckNest(0) + '<g class="ck-egg"><ellipse cx="50" cy="54" rx="22" ry="28" fill="' + c + '"/><circle cx="42" cy="46" r="2.6" fill="#d9b48f" stroke="none"/><circle cx="56" cy="60" r="2" fill="#d9b48f" stroke="none"/><circle cx="58" cy="42" r="1.6" fill="#d9b48f" stroke="none"/></g>' + ckNest(1));
  }
  function ckHatched(c) {
    return ckSvg(ckNest(0) + '<path d="M29 62c0 24 42 24 42 0l-7 4-7-5-7 5-7-5-7 5Z" fill="' + c + '"/><circle cx="50" cy="48" r="19" fill="#ffd45e"/><circle cx="43" cy="47" r="2.6" fill="' + CKO + '" stroke="none"/><circle cx="57" cy="47" r="2.6" fill="' + CKO + '" stroke="none"/><path d="M46 53h8l-4 5Z" fill="#f6a13a" stroke-width="2.2"/>' +
      '<g class="ck-cap"><path d="M32 30c0-20 36-20 36 0l-6-4-6 5-6-5-6 5Z" fill="' + c + '"/></g>' + ckNest(1));
  }
  var CK_HEN = ckSvg('<path d="M40 80v14M54 80v14M36 95h8M50 95h8" fill="none" stroke="#f08c00" stroke-width="3.4"/><path d="M22 54 8 34 16 50 6 44 18 64Z" fill="#fbfbf8"/><ellipse cx="45" cy="60" rx="27" ry="22" fill="#fbfbf8"/>' +
    '<path d="M28 58q14 16 30 2" fill="none" stroke-width="2.6"/><path d="M60 50 66 28 80 32 74 54Z" fill="#fbfbf8" stroke="none"/><circle cx="72" cy="30" r="13" fill="#fbfbf8"/><path d="M63 19q1-9 6-5 2-8 7-2 5-5 6 3-9 2-19 4Z" fill="#e63946" stroke-width="2.4"/>' +
    '<path d="M84 29 95 33 84 37Z" fill="#f6a13a" stroke-width="2.4"/><path d="M82 39q2 8-3 9-3-4-1-8Z" fill="#e63946" stroke-width="2.2"/><circle cx="76" cy="27" r="2.5" fill="' + CKO + '" stroke="none"/>');
  function ckKid(c) {
    var c2 = c.split('|'), hair = c2[0], shirt = c2[1] || '#7aa6d8';
    return ckSvg('<path d="M20 100c0-24 60-24 60 0Z" fill="' + shirt + '"/><circle cx="50" cy="54" r="24" fill="#f6cfa8"/><path d="M26 52c-2-32 50-34 48 0-8-11-22-13-30-7-6-4-14-1-18 7Z" fill="' + hair + '"/>' +
      '<g class="ck-eyes"><circle cx="42" cy="57" r="3.2" fill="' + CKO + '" stroke="none"/><circle cx="58" cy="57" r="3.2" fill="' + CKO + '" stroke="none"/></g><circle cx="50" cy="68" r="3" fill="#c0392b" stroke-width="2"/><circle cx="36" cy="64" r="3" fill="#f4a3b5" stroke="none"/><circle cx="64" cy="64" r="3" fill="#f4a3b5" stroke="none"/>');
  }
  // Mỗi khung cảnh có một kiểu bắt (kind): chase = bịt mắt đi bắt; còn lại là các kiểu bắt khác
  var CK_SC = {
    meadow: { kind: 'chase', name: 'Đồi cỏ', emo: '🐐', who: 'chú dê', bg: ckBgMeadow, crit: ckGoat, cat: CK_KID, kw: 11, area: [6, 94, 62, 95], home: 74, persp: true, cols: ['#ffffff', '#f4e6cc', '#dcd6cc', '#d9b48f', '#b08a6e', '#9a9a9a'], fx: 'walk' },
    sea: { kind: 'chase', name: 'Đáy biển', emo: '🐟', who: 'chú cá', bg: ckBgSea, crit: ckFish, cat: CK_WHALE, kw: 15, area: [7, 93, 26, 88], home: 52, persp: false, cols: ['#ff9f43', '#feca57', '#ff6b81', '#48dbfb', '#1dd1a1', '#a29bfe', '#f8a5c2'], fx: 'swim' },
    garden: { kind: 'chase', name: 'Vườn hoa', emo: '🦋', who: 'cô bướm', bg: ckBgGarden, crit: ckFly, cat: CK_CAT, kw: 11, area: [6, 94, 36, 90], home: 70, persp: false, cols: ['#ff9ff3|#feca57', '#54a0ff|#9be7ff', '#ff6b6b|#ffd166', '#a29bfe|#fbc4ab', '#1dd1a1|#feca57', '#ff9f43|#ffeaa7'], fx: 'fly' },
    snow: { kind: 'chase', name: 'Xứ tuyết', emo: '🐧', who: 'chú cánh cụt', bg: ckBgSnow, crit: ckPeng, cat: CK_BEAR, kw: 12, area: [6, 94, 62, 95], home: 74, persp: true, cols: ['#e63946', '#f4a261', '#2a9d8f', '#457b9d', '#e9c46a', '#b56576'], fx: 'walk' },
    hawk: { kind: 'swoop', name: 'Diều hâu bắt gà', emo: '🦅', bg: ckBgYard, crit: ckChick, cat: CK_HAWK, kw: 15, area: [6, 94, 62, 95], home: 22, persp: true, pre: .9,
      cols: ['#ffd45e', '#ffe07a', '#f6c453', '#fff1b8', '#ffcf70', '#f4e2b8'], fx: 'walk',
      rule: 'Diều hâu lượn vòng trên trời rồi bất ngờ sà xuống. Gà con của bạn nào bị quắp, bạn đó lên bảng!', go: 'Diều hâu ơi!', got: 'Diều hâu quắp được' },
    hook: { kind: 'hook', name: 'Câu cá', emo: '🎣', bg: ckBgPond, crit: ckFish, cat: CK_HOOK, kw: 4.5, area: [8, 92, 46, 94], home: 54, surf: 33, persp: false, pre: .5,
      cols: ['#ff7f50', '#ffffff', '#ffb347', '#ff6b6b', '#ffe066', '#ff9f43'], fx: 'swim',
      rule: 'Lưỡi câu thả xuống ao, cá bơi lại rỉa mồi rồi bỏ đi. Cá của bạn nào cắn câu, bạn đó lên bảng!', go: 'Thả câu!', got: 'Câu được rồi!' },
    bee: { kind: 'hop', grid: true, name: 'Ong tìm mật', emo: '🐝', bg: ckBgBee, crit: ckFlower, cat: CK_BEE, kw: 6.5, area: [8, 92, 36, 97], home: 20, persp: false, pre: .3, big: 1.25,
      cols: ['#ff8fab', '#ffb4a2', '#a29bfe', '#74c0fc', '#ffa94d', '#f783ac', '#ffffff'], fx: 'bloom',
      rule: 'Chú ong bay từ hoa này sang hoa khác, chậm dần rồi đậu lại. Ong đậu vào hoa của bạn nào, bạn đó lên bảng!', go: 'Bay đi ong ơi!', got: 'Ong đậu vào hoa của' },
    bubble: { kind: 'pop', name: 'Bong bóng', emo: '🌈', bg: ckBgBubble, crit: ckBubble, cat: '', kw: 0, area: [8, 92, 22, 86], home: 50, persp: false, pre: .3, big: 1.45,
      cols: ['#4dabf7', '#9775fa', '#f783ac', '#20c997', '#ffa94d', '#3bc9db'], fx: 'float',
      rule: 'Gió thổi, bong bóng vỡ dần từng quả. Quả còn lại cuối cùng mang tên bạn nào, bạn đó lên bảng!', go: 'Thổi gió!', got: 'Còn lại bong bóng của' },
    egg: { kind: 'hatch', grid: true, name: 'Trứng nở', emo: '🐣', bg: ckBgBarn, crit: ckEgg, cat: CK_HEN, kw: 11, area: [8, 92, 46, 97], home: 40, persp: false, pre: .5, big: 1.3,
      cols: ['#fff8ec', '#f6e7d0', '#efd9bd', '#fffdf7', '#e9d6c0'], fx: 'egg',
      rule: 'Gà mẹ đi quanh các ổ, trứng nào cũng rung rinh. Trứng của bạn nào nở ra gà con, bạn đó lên bảng!', go: 'Trứng ơi nở đi!', got: 'Trứng nở rồi!' },
    seek: { kind: 'seek', name: 'Trốn tìm', emo: '🔦', bg: ckBgRoom, crit: ckKid, cat: '', kw: 0, area: [7, 93, 34, 96], home: 60, persp: true, pre: .4, still: true, big: 1.1,
      cols: ['#3b2a20|#7aa6d8', '#1f1b18|#ff8fab', '#5a3825|#69db7c', '#7a4a2a|#ffd45e', '#2d2a4a|#ffa94d', '#3b2a20|#b197fc', '#1f1b18|#4dabf7'], fx: 'peek',
      rule: 'Phòng tối om, cả lớp đang trốn. Đèn pin rọi khắp nơi rồi dừng lại. Đèn soi trúng bạn nào, bạn đó lên bảng!', go: 'Bật đèn pin!', got: 'Tìm thấy rồi!' }
  };
  Object.keys(CK_SC).forEach(function (k) { CK_SC[k].key = k; });
  var CK_LEN = { short: 4, mid: 7, long: 11 };
  function ckKinds() { var o = []; Object.keys(CK_SC).forEach(function (k) { if (o.indexOf(CK_SC[k].kind) < 0) o.push(CK_SC[k].kind); }); return o; }
  // Bất ngờ: đổi sang một kiểu bắt khác (kiểu bịt mắt thì chọn một khung cảnh bất kỳ)
  function ckRandScene(not) {
    var nk = not && CK_SC[not] ? CK_SC[not].kind : '', ks = ckKinds().filter(function (k) { return k !== nk; }), kind = ks[rand(ks.length)];
    var sc = Object.keys(CK_SC).filter(function (k) { return CK_SC[k].kind === kind; }); return sc[rand(sc.length)];
  }
  function ckKey() { if (U.ckScene === 'mix') return CK.mixScene && CK_SC[CK.mixScene] ? CK.mixScene : (CK.mixScene = ckRandScene()); return CK_SC[U.ckScene] ? U.ckScene : 'meadow'; }
  function ckBusy() { return !!(CK.run && P.busy); }
  function ckAll() { return presentNames('wheelSrc'); }
  function ckOnStage() { var pl = pool(); if (CK.res && pl.indexOf(CK.res.name) < 0 && ckAll().indexOf(CK.res.name) >= 0) pl = pl.concat([CK.res.name]); return pl; }
  function ckQueue() { var k = srcKey('wheelSrc'), q = CK.q[k] || (CK.q[k] = []), all = ckAll(); for (var i = q.length - 1; i >= 0; i--) if (all.indexOf(q[i]) < 0) q.splice(i, 1); return q; }
  function ckNext() { var pl = pool(), q = ckQueue(); for (var i = 0; i < q.length; i++) if (pl.indexOf(q[i]) >= 0) return q[i]; return ''; }
  function ckLog() { var k = srcKey('wheelSrc'); return CK.log[k] || (CK.log[k] = []); }
  // Tên trên bảng tên: lấy tên gọi (chữ cuối), trùng thì lấy hai chữ cuối
  function ckShort(n, all) {
    var w = String(n).trim().split(/\s+/); if (w.length < 2 || String(n).length <= 10) return n;
    var last = w[w.length - 1].toLowerCase(), dup = all.some(function (x) { if (x === n) return false; var ww = String(x).trim().split(/\s+/); return ww[ww.length - 1].toLowerCase() === last; });
    return dup ? w.slice(-2).join(' ') : w[w.length - 1];
  }
  function ckCw(n, sc) { var w = n <= 12 ? 7.5 : Math.max(4.2, 7.5 * Math.sqrt(12 / n)); return w * (sc && sc.big || 1); }
  function ckScale(sc, y) { if (!sc.persp) return 1; var a = sc.area; return .82 + .3 * Math.max(0, Math.min(1, (y - a[2]) / (a[3] - a[2]))); }
  var CKR = .625; // 1% chiều cao khung = 0.625% chiều rộng (khung 16:10)
  function ckDist(a, b) { return Math.hypot(a.x - b.x, (a.y - b.y) * CKR); }
  function ckClampP(sc, p) { var a = sc.area; p.x = Math.max(a[0], Math.min(a[1], p.x)); p.y = Math.max(a[2], Math.min(a[3], p.y)); return p; }
  function ckRandPt(sc) { var a = sc.area; return { x: a[0] + Math.random() * (a[1] - a[0]), y: a[2] + Math.random() * (a[3] - a[2]) }; }
  // Rải chỗ đứng: thử nhiều điểm, lấy điểm xa các bạn khác nhất
  function ckPlace(list, names, key) {
    var sc = CK_SC[key], placed = [];
    names.forEach(function (n) { var p = CK.pos[n]; if (p && p.sc === key && list.indexOf(n) < 0) placed.push(p); });
    var home = { x: 50, y: sc.home };
    list.forEach(function (n) {
      var best = null, bd = -1;
      for (var i = 0; i < 28; i++) {
        var c = ckRandPt(sc), d = sc.kind === 'chase' ? ckDist(c, home) * .8 : 99;
        placed.forEach(function (p) { d = Math.min(d, ckDist(c, p)); });
        if (d > bd) { bd = d; best = c; }
      }
      var p = { x: best.x, y: best.y, tx: best.x, ty: best.y, sc: key, l: Math.random() < .5, wait: Math.random() * 2, sp: .8 + Math.random() * .5 };
      CK.pos[n] = p; placed.push(p);
    });
  }
  // Xếp thành hàng lệch nhau (hoa, ổ trứng); thứ tự theo CK.ord (Trộn: ngẫu nhiên, A–Z: theo tên)
  function ckGrid(names, key) {
    var sc = CK_SC[key], a = sc.area, n = names.length; if (!n) return;
    names.forEach(function (nm) { if (CK.ord[nm] == null) CK.ord[nm] = Math.random(); });
    var list = names.slice().sort(function (x, y) { return CK.ord[x] - CK.ord[y]; });
    var cols = Math.max(1, Math.min(n, Math.ceil(Math.sqrt(n * 2.4)))), rows = Math.ceil(n / cols), cw = (a[1] - a[0]) / cols, rh = (a[3] - a[2]) / rows;
    list.forEach(function (nm, i) {
      var r = Math.floor(i / cols), c = i % cols, inRow = r === rows - 1 ? n - r * cols : cols, off = (cols - inRow) * cw / 2;
      var j = ckHash(nm + key), x = a[0] + off + cw * (c + .5) + (r % 2 ? cw * .18 : -cw * .18) + ((j % 7) - 3) * cw * .03, y = a[2] + rh * (r + 1) - ((j >> 3) % 5) * rh * .04;
      CK.pos[nm] = { x: x, y: y, tx: x, ty: y, sc: key, l: false, wait: 0, sp: 1, grid: n };
    });
  }
  function ckLineUp(names, key) {
    var sc = CK_SC[key], a = sc.area, n = names.length, cols = Math.max(1, Math.ceil(Math.sqrt(n * 2.2))), rows = Math.ceil(n / cols);
    names.forEach(function (nm, i) {
      var r = Math.floor(i / cols), c = i % cols, x = a[0] + 3 + (a[1] - a[0] - 6) * (cols === 1 ? .5 : c / (cols - 1)), y = a[2] + 4 + (a[3] - a[2] - 6) * (rows === 1 ? .5 : r / (rows - 1));
      CK.pos[nm] = { x: x, y: y, tx: x, ty: y, sc: key, l: false, wait: 3 + Math.random() * 3, sp: .8 + Math.random() * .5 };
    });
  }
  function ckColor(n, sc) { return sc.cols[ckHash(n) % sc.cols.length]; }
  function ckPos(el, p, sc, z) {
    el.style.left = p.x.toFixed(2) + '%'; el.style.top = p.y.toFixed(2) + '%';
    el.style.zIndex = z || Math.round(p.y * 10); el.style.setProperty('--s', ckScale(sc, p.y).toFixed(3));
  }
  function ckBanner() {
    if (!CK.res) return '';
    var sc = CK_SC[CK.res.sc] || CK_SC.meadow;
    return '<div class="ck-ban" data-act="ckBanClose"><div class="t">' + (sc.got || 'Bắt được rồi!') + '</div><div class="who">' + esc(CK.res.name) + '</div><div class="s">Mời bạn lên bảng nhé</div></div>';
  }
  function ckMsg() {
    var all = ckAll();
    if (!all.length) return '<div class="ck-msg"><b>Chưa có tên nào</b><span>Chọn lớp hoặc nhập danh sách ở Bàn giáo viên.</span></div>';
    if (!pool().length && !CK.res) return '<div class="ck-msg"><b>Đã bắt hết cả lớp</b><span>Bấm “Lượt mới” để chơi lại từ đầu.</span><button class="btn pri" data-act="ckReset">' + ic('refresh') + 'Lượt mới</button></div>';
    return '';
  }
  function ckStartBtn() {
    var pl = pool(), nx = ckNext(), sc = CK_SC[ckKey()];
    return '<button class="ck-start" id="ckStart" data-act="ckGo"' + (P.busy || !pl.length ? ' disabled' : '') + '>' + (P.busy ? 'Đang bắt…' : sc.go ? sc.go : CK.res ? 'Bắt tiếp nào!' : 'Bắt nào!') + (nx && CK.hide ? '<i class="ck-dot" title="Đã chọn trước"></i>' : '') + '</button>';
  }
  function ckRule(sc) { return sc.rule || 'Người bịt mắt xoay ba vòng rồi đi bắt. Bắt trúng ' + sc.who + ' của bạn nào, bạn đó lên bảng!'; }
  function catchView() {
    var key = ckKey(), sc = CK_SC[key], m = U.pickMode;
    var modes = '<div class="pick-modes">' + PICK_MODES.map(function (x) {
      return '<button class="' + (m === x[0] ? 'on' : '') + '" data-act="pickMode" data-m="' + x[0] + '"' + (P.busy ? ' disabled' : '') + '>' + ic(x[1]) + x[2] + '</button>';
    }).join('') + '</div>';
    return '<div class="ck-wrap' + (CK.hide ? ' hide' : '') + '"><section class="card stage ck-stage" id="stage">' + modes +
      '<div class="pick-stage"><p class="g-rule" id="ckRule">' + ckRule(sc) + '</p>' +
      '<div class="ck-scene ck-' + key + ' k-' + sc.kind + '" id="ckScene"><svg class="ck-bg" viewBox="0 0 160 100" preserveAspectRatio="none" aria-hidden="true">' + sc.bg() + '</svg>' +
      '<div class="ck-field" id="ckField"></div>' + (sc.kind === 'seek' ? '<div class="ck-dark" id="ckDark"></div>' : '') + '<div class="ck-banner" id="ckBanner">' + ckBanner() + '</div>' + ckMsg() +
      (CK.hide ? '<button class="ck-open" data-act="ckPanel" title="Mở lại Bàn giáo viên (phím H)">' + ic('eye') + '<span>Bàn giáo viên</span></button>' : '') + '</div>' +
      '<div class="ck-go">' + ckStartBtn() + '<span class="hint">hoặc bấm <span class="kbd">Space</span></span></div></div></section>' +
      '<section class="card ck-panel" id="ckPanel"' + (CK.hide ? ' hidden' : '') + '>' + ckPanel() + '</section></div>';
  }
  function ckChip(k, dis) { return '<button class="' + (U.ckScene === k ? 'on' : '') + '" data-act="ckScene" data-v="' + k + '"' + dis + '><span>' + CK_SC[k].emo + '</span>' + CK_SC[k].name + '</button>'; }
  function ckPanel() {
    var all = ckAll(), q = ckQueue(), pl = pool(), nx = ckNext(), log = ckLog(), cur = U.wheelSrc, dis = P.busy ? ' disabled' : '';
    var h = '<div class="ck-ph"><span class="ck-badge">Bàn giáo viên</span><span class="ck-warn">Ẩn bàn này trước khi cả lớp nhìn</span></div>';
    h += '<div class="ck-sec"><h3><b>1</b>Danh sách tên <small>(' + all.length + ')</small></h3><div class="ck-tools">' +
      '<button class="btn sm" data-act="ckNum" title="Đổi thành danh sách số thứ tự 1, 2, 3…"' + dis + '>1, 2, 3…</button><button class="btn sm" data-act="ckShuf" title="Xáo chỗ đứng' + (cur ? '' : ' và thứ tự danh sách') + '"' + dis + '>Trộn</button>' +
      '<button class="btn sm" data-act="ckAZ" title="Xếp theo A–Z"' + dis + '>A–Z</button>' + (cur ? '' : '<button class="btn sm" data-act="ckClear"' + dis + '>Xoá</button>') + '</div>' + namesBlock('wheelSrc') + '</div>';
    h += '<div class="ck-sec"><h3><b>2</b>Ai bị bắt tiếp theo?' + (q.length ? '<button class="ck-x" data-act="ckQClear">Xoá</button>' : '') + '</h3>' +
      '<p class="hint">Bấm chọn tên theo thứ tự muốn bắt. Bấm lần nữa để bỏ chọn. Không chọn ai thì máy bắt ngẫu nhiên, công bằng.</p>' +
      (all.length ? '<div class="names ck-q">' + all.map(function (n) {
        var i = q.indexOf(n), ok = pl.indexOf(n) >= 0;
        return '<button class="name' + (i >= 0 ? ' win' : '') + (ok ? '' : ' off') + '" data-act="ckQ" data-n="' + esc(n) + '"' + (ok ? '' : ' disabled title="Đã bị bắt trong lượt này"') + '>' + (i >= 0 ? '<i>' + (i + 1) + '</i>' : '') + esc(n) + '</button>';
      }).join('') + '</div>' : '') +
      '<div class="ck-next">Lần bắt tới: <b>' + (nx ? esc(nx) : 'Ngẫu nhiên') + '</b></div></div>';
    var chase = Object.keys(CK_SC).filter(function (k) { return CK_SC[k].kind === 'chase'; }), other = Object.keys(CK_SC).filter(function (k) { return CK_SC[k].kind !== 'chase'; });
    h += '<div class="ck-sec"><h3><b>3</b>Kiểu bắt và tuỳ chọn</h3>' +
      '<div class="ck-grp"><div class="ck-gt">Bịt mắt đi bắt</div><div class="ck-scenes">' + chase.map(function (k) { return ckChip(k, dis); }).join('') + '</div></div>' +
      '<div class="ck-grp alt"><div class="ck-gt">Kiểu bắt khác</div><div class="ck-scenes">' + other.map(function (k) { return ckChip(k, dis); }).join('') + '</div></div>' +
      '<div class="ck-grp"><div class="ck-scenes"><button class="mix' + (U.ckScene === 'mix' ? ' on' : '') + '" data-act="ckScene" data-v="mix"' + dis + '><span>🎲</span>Bất ngờ</button><span class="hint">Mỗi lượt đổi sang một kiểu bắt khác</span></div></div>' +
      '<label class="row" style="gap:6px;margin-top:10px"><input type="checkbox" data-bind="wheelRemove"' + (U.wheelRemove ? ' checked' : '') + dis + '> Bỏ tên đã bị bắt sau mỗi lượt</label>' +
      '<div class="row ck-len"><span>Độ dài</span><div class="seg">' + [['short', 'Ngắn'], ['mid', 'Vừa'], ['long', 'Dài']].map(function (x) {
        return '<button class="' + (U.ckLen === x[0] ? 'on' : '') + '" data-act="ckLen" data-v="' + x[0] + '"' + dis + '>' + x[1] + '</button>';
      }).join('') + '</div></div>' +
      '<details class="ck-keys"><summary>Chọn bí mật và phím tắt</summary><ul>' +
      '<li><b>Chọn bí mật:</b> giữ phím Shift rồi bấm vào một bạn trong khung (điện thoại: giữ ngón tay lên bạn đó). Bạn đó sẽ bị bắt ở lượt tới. Khi bàn giáo viên đang ẩn, nút Bắt có một chấm nhỏ để cô biết đã chọn.</li>' +
      '<li><span class="kbd">Space</span> bắt · <span class="kbd">H</span> ẩn/hiện bàn giáo viên · <span class="kbd">F</span> toàn màn hình · <span class="kbd">M</span> bật/tắt tiếng</li></ul></details></div>';
    h += '<div class="ck-sec"><h3>Các lần bắt gần đây' + (log.length || calledOf().length ? '<button class="ck-x" data-act="ckReset"' + dis + '>Lượt mới</button>' : '') + '</h3>' +
      (log.length ? '<ul class="picked">' + log.slice().reverse().slice(0, 30).map(function (x, i) {
        var d = new Date(x.t); return '<li><span>' + (log.length - i) + '.</span><b style="flex:1">' + esc(x.n) + '</b><span>' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + '</span></li>';
      }).join('') + '</ul>' : '<p class="hint">Chưa bắt ai.</p>') + '</div>';
    h += '<button class="btn ck-hide" data-act="ckPanel">' + ic('eyeOff') + 'Ẩn bàn &amp; cho lớp xem</button>';
    return h;
  }
  function ckRefreshUI() {
    var p = $('#ckPanel'); if (p && !CK.hide) p.innerHTML = ckPanel();
    var g = $('#ckStart'); if (g) g.outerHTML = ckStartBtn();
    var b = $('#ckBanner'); if (b) b.innerHTML = ckBanner();
    $$('.ck-stage .pick-modes button').forEach(function (x) { x.disabled = !!P.busy; });
  }
  function ckCritSvg(n, sc) { var c = ckColor(n, sc); return sc.kind === 'hatch' && CK.res && CK.res.name === n && CK.res.sc === sc.key ? ckHatched(c) : sc.crit(c); }
  function catchMount() {
    var f = $('#ckField'), scn = $('#ckScene'); if (!f || !scn) return;
    var key = ckKey(), sc = CK_SC[key], names = ckOnStage(), all = ckAll();
    sc.key = key;
    if (sc.grid) { if (names.some(function (n) { var p = CK.pos[n]; return !p || p.sc !== key || p.grid !== names.length; })) ckGrid(names, key); }
    else { var need = names.filter(function (n) { var p = CK.pos[n]; return !p || p.sc !== key; }); if (need.length) ckPlace(need, names, key); }
    CK.cw = ckCw(names.length, sc);
    scn.style.setProperty('--cw', CK.cw.toFixed(2) + '%');
    scn.style.setProperty('--kw', sc.kw + '%');
    var h = names.map(function (n) {
      var cl = CK.res && CK.res.name === n ? ' caught' + (CK.res.sc === key && CK.res.carry ? ' carried' : '') : '';
      if (!cl && CK.pos[n] && CK.pos[n].popped) cl = ' gone';
      return '<div class="ck-c ' + sc.fx + cl + '" data-n="' + esc(n) + '"><div class="ck-b' + (CK.pos[n].l ? ' l' : '') + '">' + ckCritSvg(n, sc) + '</div><span class="ck-tag">' + esc(ckShort(n, all)) + '</span><span class="ck-oh">!</span></div>';
    }).join('');
    var k = CK.catcher; if (!k || k.sc !== key) k = CK.catcher = { x: 50, y: sc.home, l: false, sc: key, hx: 50 };
    if (sc.cat) h += '<div class="ck-k k-' + sc.kind + '" id="ckK"><div class="ck-b' + (k.l ? ' l' : '') + '">' + sc.cat + '</div></div>';
    if (sc.kind === 'hook') h += '<div class="ck-bob" id="ckBob">' + CK_BOB + '</div>';
    f.innerHTML = h;
    CK.els = {}; $$('.ck-c', f).forEach(function (el) { CK.els[el.dataset.n] = el; ckPos(el, CK.pos[el.dataset.n], sc, CK.res && CK.res.name === el.dataset.n ? 2000 : 0); });
    CK.kEl = $('#ckK', f); CK.bob = $('#ckBob', f); CK.dark = $('#ckDark');
    if (CK.kEl) ckPos(CK.kEl, k, sc, ckKZ(sc, k));
    if (CK.dark) { ckLight(k); CK.dark.classList.toggle('found', !!(CK.res && CK.res.sc === key)); }
    ckFont();
    if (window.ResizeObserver) { if (CK.ro) CK.ro.disconnect(); CK.ro = new ResizeObserver(ckFont); CK.ro.observe(scn); }
    ckLoop();
  }
  function ckKZ(sc, k) { return sc.kind === 'swoop' || sc.kind === 'hop' || sc.kind === 'hook' ? 2500 : Math.round(k.y * 10) + 1; }
  function ckLight(k) { if (CK.dark) { CK.dark.style.setProperty('--lx', k.x.toFixed(2) + '%'); CK.dark.style.setProperty('--ly', k.y.toFixed(2) + '%'); } }
  function ckFont() {
    var scn = $('#ckScene'); if (!scn) return;
    var w = scn.clientWidth, n = Object.keys(CK.els).length, k = Math.max(.72, ckCw(n) / 7.5);
    scn.style.setProperty('--fs', Math.max(10, Math.min(30, w * .0165 * k)).toFixed(1) + 'px');
  }
  // Di chuyển p về (tx, ty) với tốc độ sp (% chiều rộng / giây); trả về true khi tới nơi
  function ckMove(p, tx, ty, sp, dt) {
    var dx = tx - p.x, dy = (ty - p.y) * CKR, d = Math.hypot(dx, dy);
    if (d < .15) { p.x = tx; p.y = ty; return true; }
    var s = Math.min(d, sp * dt); p.x += dx / d * s; p.y += dy / d * s / CKR;
    if (Math.abs(dx) > .05) p.l = dx < 0;
    return s >= d - 1e-6;
  }
  function ckSetCls(el, cls, on) { if (el && el.classList.contains(cls) !== on) el.classList.toggle(cls, on); }
  function ckFace(el, p) { var b = el && el.firstChild; if (b && p._l !== p.l) { p._l = p.l; b.classList.toggle('l', !!p.l); } }
  function ckLoop() {
    if (CK.raf) return;
    CK.last = performance.now();
    var step = function (now) {
      CK.raf = 0;
      var f = $('#ckField');
      if (!f || U.page !== 'tools' || U.toolTab !== 'picker' || U.pickMode !== 'catch') { ckAbort(); return; }
      var dt = Math.min(.05, Math.max(0, (now - CK.last) / 1000)); CK.last = now;
      ckStep(dt, now);
      CK.raf = requestAnimationFrame(step);
    };
    CK.raf = requestAnimationFrame(step);
  }
  function ckAbort() { if (CK.run) { CK.run = null; P.busy = false; } if (CK.ro) { CK.ro.disconnect(); CK.ro = null; } }
  // Đi lang thang nhẹ nhàng (lúc chờ)
  function ckWander(p, sc, dt, sp) {
    if (p.wait > 0) { p.wait -= dt; return false; }
    if (ckMove(p, p.tx, p.ty, sp * p.sp, dt)) {
      p.wait = .8 + Math.random() * 2.8;
      var q = ckClampP(sc, { x: p.x + (Math.random() - .5) * 18, y: p.y + (Math.random() - .5) * 22 }); p.tx = q.x; p.ty = q.y; return false;
    }
    return true;
  }
  // Chạy tán loạn khi người bắt tới gần
  function ckFlee(p, sc, k, dt, now, r, xOnly) {
    var dk = xOnly ? Math.abs(p.x - k.x) : ckDist(p, k);
    if (dk < r && (!p.fleeAt || now > p.fleeAt)) {
      var ax = p.x - k.x, ay = xOnly ? (Math.random() - .5) : (p.y - k.y) * CKR, dd = Math.hypot(ax, ay) || 1;
      var tgt = ckClampP(sc, { x: p.x + ax / dd * 24 + (Math.random() - .5) * 8, y: p.y + ay / dd * 24 / CKR + (Math.random() - .5) * 8 });
      p.tx = tgt.x; p.ty = tgt.y; p.fleeAt = now + 450;
    }
    if (ckMove(p, p.tx, p.ty, 11 * p.sp, dt)) { var q = ckRandPt(sc); p.tx = q.x; p.ty = q.y; }
  }
  function ckStep(dt, now) {
    var key = ckKey(), sc = CK_SC[key], run = CK.run, k = CK.catcher;
    if (!k) return;
    var t = run ? (now - run.t0) / 1000 : 0;
    if (run && t >= 0 && run.target && !CK.pos[run.target]) { ckAbort(); return; }
    var fn = CK_STEP[sc.kind] || CK_STEP.chase;
    if (fn(sc, run, k, t, dt, now) === 'done') { ckCatch(now); return; }
    // vật bị bắt đi theo người bắt (diều hâu quắp, lưỡi câu kéo lên)
    if (CK.res && CK.res.carry && CK.res.sc === key) { var cp = CK.pos[CK.res.name]; if (cp) { cp.x = k.x + (sc.kind === 'swoop' ? 0 : .2); cp.y = k.y + (sc.kind === 'swoop' ? CK.cw * 1.6 * .73 - sc.kw * 1.6 * .07 : CK.cw * 1.6 * .62); } }
    if (CK.res && CK.res.toC && CK.res.sc === key) { var bp = CK.pos[CK.res.name]; if (bp) ckMove(bp, 50, 64, 20, dt); }
    if (CK.kEl) { ckFace(CK.kEl, k); ckPos(CK.kEl, k, sc, ckKZ(sc, k)); }
    if (CK.bob) { var by = Math.min(sc.surf, k.y - 9); CK.bob.style.left = k.x.toFixed(2) + '%'; CK.bob.style.top = (by + (run && run.bite ? 1.2 * Math.sin(now / 45) : .5 * Math.sin(now / 400))).toFixed(2) + '%'; }
    if (CK.dark) ckLight(k);
    var names = Object.keys(CK.els), still = sc.still || sc.grid;
    for (var i = 0; i < names.length; i++) {
      var n = names[i], el = CK.els[n], p = CK.pos[n]; if (!p) continue;
      var caught = CK.res && CK.res.name === n;
      if (p.frozen || caught || still) { ckSetCls(el, 'mv', false); if (caught || p.frozen) { ckFace(el, p); ckPos(el, p, sc, 2000); } continue; }
      var mv;
      if (run && t > -1.3 && sc.kind === 'chase') { ckFlee(p, sc, k, dt, now, 17); mv = true; }
      else if (run && t > -.5 && sc.kind === 'swoop') { if (run.p0) ckFlee(p, sc, k, dt, now, 30, true); else ckFlee(p, sc, k, dt, now, 13, true); mv = true; }
      else if (run && t > 0 && sc.kind === 'hook') { mv = ckNibble(p, sc, k, dt, now); }
      else if (run && t > 0 && sc.kind === 'pop') { if (p.popped) continue; mv = ckWander(p, sc, dt, 6); }
      else mv = ckWander(p, sc, dt, sc.kind === 'pop' ? 1.6 : 2.6);
      ckSetCls(el, 'mv', mv); ckFace(el, p); ckPos(el, p, sc);
    }
  }
  // Cá bơi lại rỉa mồi rồi bỏ đi
  function ckNibble(p, sc, k, dt, now) {
    var d = ckDist(p, k);
    if (!p.nib && d < 18 && (!p.nibAt || now > p.nibAt) && Math.random() < dt * 1.5) { p.nib = 1; p.tx = k.x + (p.x < k.x ? -3.5 : 3.5); p.ty = k.y + 1; }
    if (ckMove(p, p.tx, p.ty, (p.nib ? 7 : 4) * p.sp, dt)) {
      if (p.nib) { p.nib = 0; p.nibAt = now + 2500; }
      var q = ckRandPt(sc); p.tx = q.x; p.ty = q.y;
    }
    return true;
  }
  function ckBeepRun(run, now, gap, f0, f1, t, dur) { if (now - run.beepAt > gap) { run.beepAt = now; beep(f0 + Math.max(0, Math.min(1, t / dur)) * (f1 - f0), .05, 0, .06); } }
  // Chuỗi bước nhảy chậm dần, bước cuối dừng đúng đích
  function ckHops(names, target, dur) {
    var iv = [], s = 0, a = .09, r = 1.09; while (s < dur) { iv.push(a); s += a; a *= r; }
    var k = dur / s, seq = [], prev = '';
    for (var i = 0; i < iv.length; i++) {
      var n; if (i === iv.length - 1) n = target;
      else { var tries = 0; do { n = names[rand(names.length)]; tries++; } while (tries < 9 && (n === prev || (i === iv.length - 2 && n === target && names.length > 1))); }
      seq.push(n); prev = n; iv[i] *= k;
    }
    var cum = [], c = 0; iv.forEach(function (x) { c += x; cum.push(c); });
    return { seq: seq, cum: cum };
  }
  function ckHead(p) { return p.y - CK.cw * 1.6 * .66; }
  var CK_STEP = {
    chase: function (sc, run, k, t, dt, now) {
      var kEl = CK.kEl, moving = false;
      if (!run) return;
      if (t < 0) { // xoay ba vòng
        ckSetCls(kEl, 'spin', true);
        if (!run.c1 && t > -1.2) { run.c1 = 1; beep(523, .12, 0, .12); }
        if (!run.c2 && t > -.8) { run.c2 = 1; beep(659, .12, 0, .12); }
        if (!run.c3 && t > -.4) { run.c3 = 1; beep(784, .16, 0, .14); }
      } else {
        ckSetCls(kEl, 'spin', false);
        if (run.phase < 2 && t >= run.dur * .68) { run.phase = 2; var tp = CK.pos[run.target]; tp.frozen = true; run.side = k.x <= tp.x ? 1 : -1; }
        if (run.phase < 2) {
          run.phase = 1;
          if (!run.wp || ckMove(k, run.wp.x, run.wp.y, run.ksp, dt) || now > run.wpUntil) {
            var c, tries = 0; do { c = ckRandPt(sc); tries++; } while (tries < 8 && ckDist(c, k) < 18);
            run.wp = c; run.wpUntil = now + 900 + Math.random() * 900; run.ksp = 13 + Math.random() * 7;
          }
          moving = true; ckBeepRun(run, now, 300, 260, 300, 0, 1);
        } else {
          var p = CK.pos[run.target], off = sc.kw * .42, gx = p.x - run.side * off, gy = p.y + .6;
          gx = Math.max(sc.area[0] - 2, Math.min(sc.area[1] + 2, gx));
          var rem = Math.max(.04, run.dur - t), d = Math.hypot(gx - k.x, (gy - k.y) * CKR);
          ckMove(k, gx, gy, Math.max(4, d / rem), dt); k.l = run.side < 0; moving = true;
          ckBeepRun(run, now, 170, 330, 830, t, run.dur);
          ckSetCls(CK.els[run.target], 'oh', run.dur - t < 1.1);
          if (t >= run.dur) return 'done';
        }
      }
      ckSetCls(kEl, 'mv', moving);
    },
    swoop: function (sc, run, k, t, dt, now) {
      var phase2 = run && t >= run.dur * .72;
      if (!run || t < 0 || !phase2) {
        var fast = run && t >= -.3, w = now / (fast ? 520 : 1700);
        var gx = 50 + (fast ? 38 : 34) * Math.sin(w), gy = (fast ? 17 : 21) + 5 * Math.sin(w * 2);
        if (!run && CK.res && CK.res.carry && CK.res.sc === sc.key) { gx = k.hx + 4 * Math.sin(now / 900); gy = 22 + 2 * Math.sin(now / 600); }
        ckMove(k, gx, gy, fast ? 60 : 16, dt);
        if (run && t < 0 && !run.c1) { run.c1 = 1; beep(1200, .1, 0, .08); beep(1500, .18, .1, .08); }
        if (fast) ckBeepRun(run, now, 260, 300, 340, 0, 1);
        return;
      }
      if (!run.p0) { run.p0 = { x: k.x, y: k.y }; run.t2 = t; CK.pos[run.target].frozen = true; beep(1400, .2, 0, .08); }
      var p = CK.pos[run.target], tx = p.x, ty = p.y - CK.cw * 1.6 * .73 + sc.kw * 1.6 * .07, u = Math.min(1, (t - run.t2) / (run.dur - run.t2)), e = u * u;
      var cx2 = tx, cy2 = run.p0.y, x = (1 - e) * (1 - e) * run.p0.x + 2 * (1 - e) * e * cx2 + e * e * tx, y = (1 - e) * (1 - e) * run.p0.y + 2 * (1 - e) * e * cy2 + e * e * ty;
      k.l = tx < run.p0.x; k.x = x; k.y = y;
      ckSetCls(CK.els[run.target], 'oh', run.dur - t < 1.1);
      ckBeepRun(run, now, 120, 500, 1000, u, 1);
      if (t >= run.dur) { k.hx = Math.max(15, Math.min(85, k.x)); return 'done'; }
    },
    hook: function (sc, run, k, t, dt, now) {
      if (!run || t < 0) {
        if (CK.res && CK.res.carry && CK.res.sc === sc.key) { ckMove(k, k.hx, 14 + Math.sin(now / 700), 22, dt); return; }
        ckMove(k, k.hx || 50, 52 + 1.5 * Math.sin(now / 800), run ? 25 : 6, dt); return;
      }
      if (t < run.dur * .66) {
        if (!run.wp || ckMove(k, run.wp.x, run.wp.y, 10, dt) || now > run.wpUntil) { run.wp = { x: 14 + Math.random() * 72, y: 50 + Math.random() * 34 }; run.wpUntil = now + 1400 + Math.random() * 1200; }
        return;
      }
      var p = CK.pos[run.target];
      if (!run.lock) { run.lock = 1; p.frozen = true; beep(700, .08, 0, .06); }
      var gx = k.x + (p.x < k.x ? -2.2 : 2.2), gy = k.y + 1, rem = Math.max(.05, run.dur - .8 - t), d = Math.hypot(gx - p.x, (gy - p.y) * CKR);
      if (t < run.dur - .8) ckMove(p, gx, gy, Math.max(5, d / rem), dt); else { run.bite = 1; ckMove(p, gx, gy, 20, dt); }
      ckSetCls(CK.els[run.target], 'oh', run.dur - t < 1.1);
      ckBeepRun(run, now, run.bite ? 90 : 220, 400, 900, t, run.dur);
      if (t >= run.dur) { k.hx = k.x; return 'done'; }
    },
    hop: function (sc, run, k, t, dt, now) {
      if (!run || t < 0) {
        if (CK.res && CK.res.sc === sc.key) { var rp = CK.pos[CK.res.name]; if (rp) ckMove(k, rp.x + .5, ckHead(rp) + 1.5 + .6 * Math.sin(now / 300), 20, dt); return; }
        if (!k.wp || ckMove(k, k.wp.x, k.wp.y, 8, dt)) k.wp = { x: 15 + Math.random() * 70, y: 14 + Math.random() * 14 };
        return;
      }
      if (!run.hops) { run.hops = ckHops(Object.keys(CK.els), run.target, run.dur); run.from = { x: k.x, y: k.y }; run.hi = 0; }
      var H = run.hops, i = 0; while (i < H.cum.length - 1 && t > H.cum[i]) i++;
      if (i !== run.hi) {
        var prevN = H.seq[run.hi], pe = CK.els[prevN]; if (pe) ckSetCls(pe, 'lit', false);
        var pp = CK.pos[prevN]; run.from = { x: pp.x + .5, y: ckHead(pp) + 1.5 }; run.hi = i;
        beep(500 + Math.min(1, t / run.dur) * 500, .05, 0, .06);
      }
      var to = CK.pos[H.seq[i]], st = i ? H.cum[i - 1] : 0, u = Math.min(1, (t - st) / (H.cum[i] - st)), tx = to.x + .5, ty = ckHead(to) + 1.5;
      var hgt = Math.min(10, 2 + Math.abs(tx - run.from.x) * .25);
      k.x = run.from.x + (tx - run.from.x) * u; k.y = run.from.y + (ty - run.from.y) * u - Math.sin(Math.PI * u) * hgt; k.l = tx < run.from.x;
      ckSetCls(CK.els[H.seq[i]], 'lit', u > .8);
      if (i === H.seq.length - 1) ckSetCls(CK.els[run.target], 'oh', run.dur - t < 1.1);
      if (t >= run.dur) { ckSetCls(CK.els[run.target], 'lit', false); return 'done'; }
    },
    pop: function (sc, run, k, t, dt, now) {
      if (!run || t < 0) return;
      if (!run.pops) {
        var others = shuffle(Object.keys(CK.els).filter(function (n) { return n !== run.target; })), m = others.length;
        run.pops = others.map(function (n, i) { return { n: n, t: run.dur * .9 * Math.pow((i + 1) / m, 1.55) }; }); run.pi = 0;
      }
      while (run.pi < run.pops.length && run.pops[run.pi].t <= t) {
        var o = run.pops[run.pi++], el = CK.els[o.n]; if (CK.pos[o.n]) CK.pos[o.n].popped = true;
        if (el) { el.classList.add('burst'); }
        beep(650 + rand(500), .04, 0, .07);
      }
      ckSetCls(CK.els[run.target], 'oh', run.dur - t < 1.1);
      if (t >= run.dur) return 'done';
    },
    hatch: function (sc, run, k, t, dt, now) {
      var kEl = CK.kEl;
      if (!run || t < 0) {
        if (!k.wp || ckMove(k, k.wp.x, k.wp.y, 3, dt)) { k.wp = ckRandPt(sc); k.wait = 1 + Math.random() * 2; }
        ckSetCls(kEl, 'mv', true); return;
      }
      var names = Object.keys(CK.els), late = t >= run.dur * .75, rate = late ? 0 : 7 - 5 * t / (run.dur * .75);
      if (!late && Math.random() < rate * dt) { var n = names[rand(names.length)], el = CK.els[n]; if (el && !el.classList.contains('wob')) { el.classList.add('wob'); setTimeout(function () { el.classList.remove('wob'); }, 600); } beep(260 + rand(120), .04, 0, .05); }
      var tEl = CK.els[run.target], tp = CK.pos[run.target];
      if (late) { ckSetCls(tEl, 'wob2', true); if (now - run.beepAt > 200) { run.beepAt = now; beep(330 + 400 * (t - run.dur * .75) / (run.dur * .25), .05, 0, .07); } }
      if (t < run.dur * .6) { if (!run.wp || ckMove(k, run.wp.x, run.wp.y, 9, dt)) run.wp = ckRandPt(sc); }
      else { var gx = tp.x - (k.x <= tp.x ? 1 : -1) * (CK.cw * .5 + sc.kw * .45), rem = Math.max(.05, run.dur - .5 - t), d = Math.hypot(gx - k.x, (tp.y - k.y) * CKR); if (ckMove(k, gx, tp.y, Math.max(3, d / rem), dt)) k.l = tp.x < k.x; }
      ckSetCls(kEl, 'mv', true);
      ckSetCls(tEl, 'oh', run.dur - t < 1.1);
      if (t >= run.dur) { ckSetCls(tEl, 'wob2', false); ckSetCls(kEl, 'mv', false); return 'done'; }
    },
    seek: function (sc, run, k, t, dt, now) {
      if (!run || t < 0) {
        if (CK.res && CK.res.sc === sc.key) { var rp = CK.pos[CK.res.name]; if (rp) ckMove(k, rp.x, rp.y - CK.cw * 1.6 * .5, 30, dt); return; }
        if (!k.wp || ckMove(k, k.wp.x, k.wp.y, run ? 30 : 7, dt)) k.wp = ckRandPt(sc);
        return;
      }
      if (t < run.dur * .7) {
        if (!run.wp || ckMove(k, run.wp.x, run.wp.y, run.ksp, dt) || now > run.wpUntil) { var c, tr = 0; do { c = ckRandPt(sc); c.y -= 4; tr++; } while (tr < 8 && ckDist(c, k) < 20); run.wp = c; run.wpUntil = now + 700 + Math.random() * 700; run.ksp = 28 + Math.random() * 14; }
        ckBeepRun(run, now, 260, 420, 440, 0, 1); return;
      }
      var p = CK.pos[run.target], gx = p.x, gy = p.y - CK.cw * 1.6 * .5, rem = Math.max(.05, run.dur - 1.1 - t), d = Math.hypot(gx - k.x, (gy - k.y) * CKR);
      if (t < run.dur - 1.1) ckMove(k, gx, gy, Math.max(6, d / rem), dt); else { k.x = gx + Math.sin(now / 90) * .4; k.y = gy; }
      ckSetCls(CK.els[run.target], 'oh', run.dur - t < 1.1);
      ckBeepRun(run, now, 180, 420, 900, t, run.dur);
      if (t >= run.dur) return 'done';
    }
  };
  function catchGo() {
    if (P.busy) return;
    var pl = pool();
    if (!pl.length) { toast(ckAll().length ? 'Đã bắt hết lượt này. Bấm “Lượt mới” để chơi lại.' : 'Chưa có tên nào'); return; }
    var q = ckQueue(), target = ckNext();
    if (target) q.splice(q.indexOf(target), 1); else target = pl[rand(pl.length)];
    if (U.ckScene === 'mix') CK.mixScene = ckRandScene(CK.mixScene);
    var sc = CK_SC[ckKey()];
    CK.res = null;
    Object.keys(CK.pos).forEach(function (n) { var p = CK.pos[n]; p.frozen = false; p.popped = false; p.nib = 0; if (CK_SC[p.sc]) { ckClampP(CK_SC[p.sc], p); if (!CK_SC[p.sc].grid) { p.tx = p.x; p.ty = p.y; } } });
    if (CK.catcher && CK.catcher.sc === ckKey() && sc.kind === 'hop') CK.catcher.wp = null;
    P.busy = true;
    CK.run = { t0: performance.now() + (sc.kind === 'chase' ? 1500 : (sc.pre || .5) * 1000), dur: CK_LEN[U.ckLen] || 7, target: target, phase: 0, wp: null, wpUntil: 0, beepAt: 0, ksp: 15 };
    refreshPicker();
  }
  function ckCatch() {
    var run = CK.run, n = run.target, key = ckKey(), sc = CK_SC[key]; CK.run = null; P.busy = false;
    var p = CK.pos[n]; if (p) p.frozen = false;
    CK.res = { name: n, sc: key, carry: sc.kind === 'swoop' || sc.kind === 'hook', toC: sc.kind === 'pop' };
    var lg = ckLog(); lg.push({ n: n, t: Date.now() }); if (lg.length > 60) lg.shift();
    var el = CK.els[n]; if (el) { el.classList.remove('oh', 'mv', 'lit', 'wob', 'wob2'); el.classList.add('caught'); if (CK.res.carry) el.classList.add('carried'); el.style.zIndex = 2000; }
    if (sc.kind === 'hatch' && el) { el.firstChild.innerHTML = ckHatched(ckColor(n, sc)); }
    if (sc.kind === 'hook' && CK.catcher) CK.catcher.hx = CK.catcher.x;
    if (CK.dark) CK.dark.classList.add('found');
    ckSetCls(CK.kEl, 'mv', false); ckSetCls(CK.kEl, 'grab', true);
    setTimeout(function () { ckSetCls(CK.kEl, 'grab', false); }, 1200);
    if (sc.kind === 'hook') { beep(300, .1, 0, .12); beep(600, .1, .08, .12); beep(900, .16, .16, .12); }
    else { beep(220, .12, 0, .14); beep(440, .14, .09, .14); }
    markCalled(n);
    ckRefreshUI();
    if (needRender) setTimeout(function () { if (!P.busy && needRender && !typing()) renderPage(); }, 2500);
  }
  function ckTogglePanel() { CK.hide = !CK.hide; refreshPicker(); }
  function ckSecret(n) {
    if (!n || P.busy) return;
    var q = ckQueue(), i = q.indexOf(n);
    if (i === 0) q.shift(); else { if (i > 0) q.splice(i, 1); q.unshift(n); }
    ckRefreshUI();
  }
  var KACT = {
    ckGo: function () { catchGo(); },
    ckPanel: ckTogglePanel,
    ckBanClose: function () { CK.res = null; var b = $('#ckBanner'); if (b) b.innerHTML = ''; if (P.busy) return; Object.keys(CK.pos).forEach(function (n) { var p = CK.pos[n]; p.popped = false; if (CK_SC[p.sc]) { ckClampP(CK_SC[p.sc], p); p.tx = p.x; p.ty = p.y; } }); catchMount(); ckRefreshUI(); },
    ckScene: function (el) { if (P.busy) return; U.ckScene = el.dataset.v; if (U.ckScene === 'mix') CK.mixScene = ckRandScene(CK.mixScene); CK.res = null; saveUI(); refreshPicker(); },
    ckLen: function (el) { if (P.busy) return; U.ckLen = el.dataset.v; saveUI(); ckRefreshUI(); },
    ckQ: function (el) { if (P.busy) return; var q = ckQueue(), n = el.dataset.n, i = q.indexOf(n); if (i >= 0) q.splice(i, 1); else q.push(n); ckRefreshUI(); },
    ckQClear: function () { CK.q[srcKey('wheelSrc')] = []; ckRefreshUI(); },
    ckReset: function () { if (P.busy) return; var k = srcKey('wheelSrc'); P.called[k] = []; P.last[k] = ''; CK.log[k] = []; CK.res = null; refreshPicker(); },
    ckShuf: function () {
      if (P.busy) return;
      if (!U.wheelSrc) { U.custom = shuffle(lines(U.custom)).join('\n'); saveUI(); }
      var names = ckOnStage(); names.forEach(function (n) { delete CK.pos[n]; CK.ord[n] = Math.random(); }); beep(600, .05, 0, .06); refreshPicker();
    },
    ckAZ: function () {
      if (P.busy) return;
      var cmp = function (a, b) { return a.localeCompare(b, 'vi'); };
      if (!U.wheelSrc) { U.custom = lines(U.custom).sort(cmp).join('\n'); saveUI(); }
      var list = ckOnStage().slice().sort(cmp); list.forEach(function (n, i) { CK.ord[n] = i; });
      if (CK_SC[ckKey()].grid) list.forEach(function (n) { delete CK.pos[n]; }); else ckLineUp(list, ckKey());
      refreshPicker();
    },
    ckNum: function () {
      if (P.busy) return;
      var prev = { src: U.wheelSrc, custom: U.custom }, n = ckAll().length || 30, a = [];
      for (var i = 1; i <= n; i++) a.push(String(i));
      U.wheelSrc = ''; U.custom = a.join('\n'); saveUI(); refreshPicker();
      toast('Đã đổi thành số thứ tự 1 – ' + n, function () { U.wheelSrc = prev.src; U.custom = prev.custom; saveUI(); refreshPicker(); });
    },
    ckClear: function () {
      if (P.busy || U.wheelSrc) return;
      var prev = U.custom; U.custom = ''; saveUI(); refreshPicker();
      toast('Đã xoá danh sách', function () { U.custom = prev; saveUI(); refreshPicker(); });
    }
  };
  // Chọn bí mật: Shift + bấm, hoặc giữ ngón tay lên một bạn trên sân
  document.addEventListener('click', function (e) {
    if (!e.shiftKey || U.pickMode !== 'catch') return;
    var c = e.target.closest && e.target.closest('.ck-c'); if (!c) return;
    e.preventDefault(); ckSecret(c.dataset.n);
  });
  document.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' || U.pickMode !== 'catch') return;
    var c = e.target.closest && e.target.closest('.ck-c'); if (!c) return;
    var n = c.dataset.n; clearTimeout(CK.press);
    CK.press = setTimeout(function () { CK.press = null; ckSecret(n); if (navigator.vibrate) navigator.vibrate(15); }, 550);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) { document.addEventListener(ev, function () { if (CK.press) { clearTimeout(CK.press); CK.press = null; } }); });
  document.addEventListener('contextmenu', function (e) { if (U.pickMode === 'catch' && e.target.closest && e.target.closest('.ck-scene')) e.preventDefault(); });
  document.addEventListener('keydown', function (e) {
    if (U.page !== 'tools' || U.toolTab !== 'picker' || U.pickMode !== 'catch' || $('.modal-bg')) return;
    var t = e.target || {};
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') || t.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space') { e.preventDefault(); if (t.blur && t.tagName === 'BUTTON') t.blur(); catchGo(); }
    else if (e.key === 'h' || e.key === 'H') ckTogglePanel();
    else if (e.key === 'f' || e.key === 'F') ACT.fullscreen();
    else if (e.key === 'm' || e.key === 'M') { U.sound = !U.sound; saveUI(); var sb = $('#top [data-act="sound"]'); if (sb) sb.innerHTML = ic(U.sound ? 'volume' : 'mute'); toast(U.sound ? 'Đã bật tiếng' : 'Đã tắt tiếng'); }
  });

  /* ============================ Lớp học ============================ */
  var CACT = {}; // các hành động của phần lớp học (gộp vào ACT ở dưới)
  function inTimetable(name) { var tt = S.settings.timetable || {}; return Object.keys(tt).some(function (w) { return Object.keys(tt[w]).some(function (p) { return tt[w][p].cls === name; }); }); }

  function pageClasses() {
    var cl = sortedClasses(), ym = monthOf(todayKey()), nSt = R.students.filter(function (s) { return classById(s.classId); }).length;
    topbar('Lớp học', cl.length + ' lớp · ' + nSt + ' học sinh', isAdmin() ? '<button class="btn pri" data-act="classNew">' + ic('plus') + 'Tạo lớp mới</button>' : '');
    var h = '';
    if (!cl.length) {
      $('#page').innerHTML = '<div class="card"><div class="empty">' + ic('users') + (isAdmin() ? 'Chưa có lớp nào.<div class="sp"></div><div class="row" style="justify-content:center">' +
        '<button class="btn soft" data-act="importOld">' + ic('download') + 'Nhập dữ liệu từ web lớp học cũ</button><button class="btn pri" data-act="classNew">' + ic('plus') + 'Tạo lớp mới</button></div>' : 'Chưa có lớp nào.') + '</div></div>';
      return;
    }
    if (fees() && isAdmin()) {
      var tot = 0, unpaid = 0;
      cl.forEach(function (c) { if (clsFees(c)) { var m = monthSummary(c, ym); tot += m.total; unpaid += m.unpaid; } });
      h += '<div class="stats">' + stat('tone-p', 'users', cl.length, 'Lớp') + stat('tone-t', 'userPlus', nSt, 'Học sinh') +
        stat('tone-a', 'wallet', money(tot), 'Học phí ' + fmtMonth(ym).toLowerCase()) + stat('tone-y', 'warning', money(unpaid), 'Còn thiếu tháng này') + '</div>';
    }
    h += '<div class="class-cards">' + cl.map(function (c) {
      var t = clsTheme(c), sts = stuOf(c.id).length, ses = visSes(c.id, ym).length, m = clsFees(c) && isAdmin() ? monthSummary(c, ym) : null;
      var today = R.sessions.find(function (x) { return x.classId === c.id && x.date === todayKey(); });
      var sched = schedShort(c) || (inTimetable(c.name) ? 'Lớp ở trường · theo thời khoá biểu' : 'Chưa đặt lịch học');
      return '<div class="ccard" data-act="openClass" data-id="' + c.id + '" role="button" tabindex="0">' +
        '<div class="ccard-h" style="background:' + t.bg + ';border-color:' + t.border + '"><div class="grow"><div class="ccard-n" style="color:' + t.text + '">' + esc(c.name) + '</div>' +
        '<div class="hint">' + ic('clock') + ' ' + esc(sched) + '</div></div>' +
        (isAdmin() ? '<button class="btn icon sm ghost" data-act="classEdit" data-id="' + c.id + '" title="Sửa lớp">' + ic('pencil') + '</button>' : '') + '</div>' +
        '<div class="ccard-b"><div class="mini"><span class="hint">Sĩ số</span><b>' + sts + ' học sinh</b></div><div class="mini"><span class="hint">' + fmtMonth(ym) + '</span><b>' + ses + ' buổi</b></div></div>' +
        (m ? '<div class="ccard-f"><div><span class="hint">Học phí tháng này</span><div class="money">' + money(m.total) + '</div></div>' + (m.unpaidN ? '<span class="chip y">' + m.unpaidN + ' chưa đóng</span>' : '<span class="chip t">Đã thu đủ</span>') + '</div>' : '') +
        (today ? '<div class="ccard-today">' + ic('calendar') + 'Hôm nay' + (sesTime(today) ? ' ' + sesTime(today) : '') + '</div>' : '') +
        '</div>';
    }).join('') + '</div>';
    $('#page').innerHTML = h;
  }

  var CTABS = [['att', 'checkSquare', 'Điểm danh'], ['exams', 'award', 'Bảng điểm'], ['prog', 'clipboard', 'Nhận xét'], ['pen', 'pencil', 'Chép phạt'], ['students', 'users', 'Học sinh'], ['notes', 'note', 'Ghi chú bài dạy'], ['log', 'history', 'Nhật ký']];
  function pageClass() {
    var c = classById(U.classId), tab = U.classTab;
    if (tab === 'pen' && !R.settings.enablePenalties) tab = U.classTab = 'att';
    if (!CTABS.some(function (x) { return x[0] === tab; })) tab = U.classTab = 'att';
    if (!isAdmin() && (tab === 'log' || tab === 'notes')) tab = U.classTab = 'att';
    var t = clsTheme(c), act = '';
    if (isAdmin()) {
      if (tab === 'att') act = '<button class="btn" data-act="addSes" data-id="' + c.id + '">' + ic('plus') + 'Thêm buổi</button>' + (fees() ? '<button class="btn soft" data-act="exportFee" data-id="' + c.id + '">' + ic('sheet') + 'Excel học phí</button>' : '');
      if (tab === 'exams') act = (examsOf(c.id).length ? '<button class="btn soft" data-act="reportModal" data-id="' + c.id + '" data-content="scores">' + ic('sheet') + 'Xuất Excel bảng điểm</button>' : '') + '<button class="btn soft" data-act="subImport" data-id="' + c.id + '" title="Nhập file Excel kết quả nộp bài: giờ nộp, thời gian làm, điểm, nhận xét">' + ic('upload') + 'Nhập file nộp bài</button><button class="btn pri" data-act="examAdd" data-id="' + c.id + '">' + ic('plus') + 'Thêm cột điểm</button>';
      if (tab === 'notes') act = '<button class="btn pri" data-act="noteNew" data-cls="' + c.id + '">' + ic('plus') + 'Ghi chú mới</button>';
      if (tab === 'pen') act = '<button class="btn pri" data-act="penAdd" data-id="' + c.id + '">' + ic('plus') + 'Giao chép phạt</button>';
      if (tab === 'students') act = '<button class="btn soft" data-act="importSt" data-id="' + c.id + '">' + ic('upload') + 'Nhập danh sách</button><button class="btn pri" data-act="stAdd" data-id="' + c.id + '">' + ic('userPlus') + 'Thêm học sinh</button>';
      act += '<button class="btn icon" data-act="classEdit" data-id="' + c.id + '" title="Sửa lớp: tên, màu, lịch học, học phí">' + ic('gear') + '</button>';
    }
    if (tab === 'prog') act = '<button class="btn pri" data-act="reportModal" data-id="' + c.id + '">' + ic('sheet') + 'Xuất Excel nhận xét</button>' + (isAdmin() ? '<button class="btn icon" data-act="classEdit" data-id="' + c.id + '">' + ic('gear') + '</button>' : '');
    var sched = schedLong(c);
    $('#top').innerHTML = '<button class="btn icon ghost menu-btn" data-act="openNav" aria-label="Mở menu">' + ic('menu') + '</button>' +
      '<div class="grow"><button class="crumb" data-act="go" data-page="classes">' + ic('back') + 'Tất cả lớp</button><h1><i class="dot big" style="background:' + t.solid + '"></i>' + esc(c.name) + '</h1>' +
      '<div class="sub">' + esc(sched || (inTimetable(c.name) ? 'Lớp ở trường · theo thời khoá biểu' : 'Chưa đặt lịch học')) + ' · ' + stuOf(c.id).length + ' học sinh' + (c.subject ? ' · ' + esc(c.subject) : '') + '</div></div>' +
      '<div class="row top-act">' + act + '</div>';
    var h = '<div class="seg ctabs">' + CTABS.filter(function (x) { return (x[0] !== 'pen' || R.settings.enablePenalties) && ((x[0] !== 'log' && x[0] !== 'notes') || isAdmin()); }).map(function (x) {
      return '<button class="' + (tab === x[0] ? 'on' : '') + '" data-act="classTab" data-v="' + x[0] + '">' + ic(x[1]) + (x[0] === 'att' && fees() && clsFees(c) ? 'Điểm danh & học phí' : x[2]) + '</button>';
    }).join('') + '</div>';
    if (tab === 'att') h += attTab(c); else if (tab === 'exams') h += examsTab(c); else if (tab === 'prog') h += progTab(c);
    else if (tab === 'pen') h += penTab(c); else if (tab === 'students') h += studentsTab(c); else if (tab === 'notes') h += notesView(c.id, true); else h += logTab(c);
    $('#page').innerHTML = h;
  }
  function emptyStudents(c) {
    return '<div class="card"><div class="empty">' + ic('users') + 'Lớp chưa có học sinh nào.' + (isAdmin() ? '<div class="sp"></div><div class="row" style="justify-content:center">' +
      '<button class="btn soft" data-act="importSt" data-id="' + c.id + '">' + ic('upload') + 'Nhập danh sách (Excel / dán)</button><button class="btn pri" data-act="stAdd" data-id="' + c.id + '">' + ic('userPlus') + 'Thêm học sinh</button></div>' : '') + '</div></div>';
  }

  /* ----- Ẩn / hiện cột trong bảng (chỉ ẩn khi xem, dữ liệu vẫn giữ nguyên) -----
   * Admin: lưu trong cài đặt (đồng bộ mọi máy). Khách: lưu trên máy đang xem. */
  function hidMap() { var m = isAdmin() ? S.settings.hiddenCols : U.hiddenCols; return m && typeof m === 'object' ? m : {}; }
  function isHid(k, col) { var a = hidMap()[k]; return Array.isArray(a) && a.indexOf(col) >= 0; }
  function setHid(k, col, on, all) {
    var m = Object.assign({}, hidMap()), a = (m[k] || []).filter(function (x) { return all ? false : x !== col; });
    if (on) a.push(col);
    if (a.length) m[k] = a; else delete m[k];
    if (isAdmin()) { S.settings.hiddenCols = m; persist('settings'); } else { U.hiddenCols = m; saveUI(); }
  }
  // Danh sách cột có thể ẩn của một bảng: [mã, tên, chú thích]
  function colsOf(t, c) {
    if (t === 'att') {
      var out = visSes(c.id, U.attMonth || monthOf(todayKey())).map(function (s) { return [s.id, dmy(s.date), s.label || WD[fromKey(s.date).getDay()]]; });
      out.push(['n', 'Số buổi', '']);
      if (fees() && (clsFees(c) || isAdmin())) out.push(['amt', 'Tổng tiền', ''], ['pay', 'Thanh toán', ''], ['msg', 'Báo phí', '']);
      return out;
    }
    return examsOf(c.id).map(function (e) { return [e.id, e.name, dd(e.date) + ' · hệ số ' + (e.weight || 1)]; }).concat([['avg', 'Điểm TB', ''], ['rank', 'Xếp loại', '']]);
  }
  function colBtn(t, c) {
    var k = (t === 'att' ? 'att_' : 'ex_') + c.id, n = colsOf(t, c).filter(function (x) { return isHid(k, x[0]); }).length;
    return '<span class="col-tools">' + (n ? '<button class="chip y" style="border:0;cursor:pointer" data-act="colShowAll" data-k="' + k + '" title="Hiện lại các cột đang ẩn">' + ic('eye') + 'Hiện lại ' + n + ' cột đang ẩn</button>' : '') +
      '<button class="btn sm" data-pop data-act="colPick" data-t="' + t + '" data-id="' + c.id + '" title="Chọn cột muốn ẩn hoặc hiện">' + ic('eyeOff') + 'Ẩn/hiện cột</button></span>';
  }
  function attFoot(nSt, before, feeCols, sum) {
    var lbl = 'Tổng tiền cả lớp:', amt = feeCols.indexOf('amt') >= 0, after = feeCols.length - (amt ? 1 : 0);
    if (!amt) lbl = 'Tổng tiền cả lớp: <b style="color:#059669">' + money(sum.total) + '</b>' + (after ? '' : ' · Đã thu ' + money(sum.paid));
    var h = '<tfoot><tr><td class="sticky">Tổng cộng (' + nSt + ' HS)</td>';
    if (before) h += '<td colspan="' + before + '" class="r hint">' + lbl + '</td>';
    if (amt) h += '<td class="r" style="color:#059669">' + money(sum.total) + '</td>';
    if (after) h += '<td colspan="' + after + '" class="c hint">' + (before || amt ? '' : lbl + ' · ') + 'Đã thu ' + money(sum.paid) + '</td>';
    if (!before && !amt && !after) h += '<td class="hint">' + lbl + '</td>';
    return h + '</tr></tfoot>';
  }
  CACT.colPick = function (el) {
    var t = el.dataset.t, c = classById(el.dataset.id); if (!c) return;
    var k = (t === 'att' ? 'att_' : 'ex_') + c.id, cols = colsOf(t, c);
    popover(el, '<div class="pop-t">Bấm để ẩn / hiện cột</div><div class="col-list">' + cols.map(function (x) {
      var on = !isHid(k, x[0]);
      return '<button class="pop-i col-i' + (on ? '' : ' off') + '" data-act="colTog" data-t="' + t + '" data-id="' + c.id + '" data-k="' + k + '" data-col="' + esc(x[0]) + '">' +
        '<span class="col-ck">' + (on ? ic('check') : '') + '</span><span class="grow"><b>' + esc(x[1]) + '</b>' + (x[2] ? '<i>' + esc(x[2]) + '</i>' : '') + '</span>' + ic(on ? 'eye' : 'eyeOff') + '</button>';
    }).join('') + '</div><div class="pop-sep"></div>' +
      '<button class="pop-i" data-act="colShowAll" data-k="' + k + '">' + ic('eye') + 'Hiện tất cả cột</button>' +
      (t === 'att' ? '<button class="pop-i" data-act="colRecent" data-id="' + c.id + '">' + ic('calendar') + 'Chỉ hiện 4 buổi gần nhất</button>' : '') +
      '<p class="hint" style="margin:6px 8px 2px">Cột ẩn chỉ ẩn khi xem, ' + (t === 'att' ? 'điểm danh và học phí vẫn tính đủ.' : 'điểm vẫn giữ và vẫn tính vào Điểm TB.') + '</p>', 'pop-cols');
  };
  function reopenCols(t, id) { var b = $('[data-act="colPick"][data-t="' + t + '"][data-id="' + id + '"]'); if (b) CACT.colPick(b); }
  CACT.colTog = function (el) {
    var k = el.dataset.k, col = el.dataset.col, sc = ($('#pop .col-list') || {}).scrollTop || 0;
    setHid(k, col, !isHid(k, col)); renderPage(); reopenCols(el.dataset.t, el.dataset.id);
    var l = $('#pop .col-list'); if (l) l.scrollTop = sc;
  };
  CACT.colHide = function (el, e) {
    if (e) e.stopPropagation();
    setHid(el.dataset.k, el.dataset.col, true); closePop(); renderPage();
    toast('Đã ẩn cột (mở lại bằng nút “Ẩn/hiện cột”)', function () { setHid(el.dataset.k, el.dataset.col, false); renderPage(); });
  };
  CACT.colShowAll = function (el) { var open = !!$('#pop .col-list'); setHid(el.dataset.k, null, false, true); renderPage(); if (open) { var m = el.dataset.k.match(/^(att|ex)_(.+)$/); if (m) reopenCols(m[1] === 'att' ? 'att' : 'exams', m[2]); } toast('Đã hiện lại tất cả cột'); };
  CACT.colRecent = function (el) {
    var c = classById(el.dataset.id), k = 'att_' + c.id, ss = visSes(c.id, U.attMonth || monthOf(todayKey())), td = todayKey();
    var past = ss.filter(function (s) { return s.date <= td; }), keep = (past.length ? past : ss).slice(-4).map(function (s) { return s.id; });
    var m = Object.assign({}, hidMap()), a = (m[k] || []).filter(function (x) { return !ss.some(function (s) { return s.id === x; }); });
    ss.forEach(function (s) { if (keep.indexOf(s.id) < 0) a.push(s.id); });
    if (a.length) m[k] = a; else delete m[k];
    if (isAdmin()) { S.settings.hiddenCols = m; persist('settings'); } else { U.hiddenCols = m; saveUI(); }
    closePop(); renderPage(); toast('Đang hiện ' + keep.length + ' buổi gần nhất');
  };

  /* ----- Tab: Điểm danh & học phí ----- */
  function attTab(c) {
    var ym = U.attMonth || monthOf(todayKey());
    if (ensureMonth(c, ym)) persist('room');
    var sts = stuOf(c.id), ses = visSes(c.id, ym), days = schedOf(c), showFee = fees() && (clsFees(c) || isAdmin());
    var planned = ym === 'all' ? [] : plannedDates(ym, days), have = {}; ses.forEach(function (s) { have[s.date] = 1; });
    var missing = planned.filter(function (d) { return !have[d]; }).length;
    var sum = { total: 0, paid: 0 }; sts.forEach(function (st) { var b = billing(st.id, c, ses, payKey(st.id, ym)); sum.total += b.amount; if (b.paid) sum.paid += b.amount; });
    var h = '<div class="card bar"><div class="row"><button class="btn icon" data-act="attMonth" data-m="prev" title="Tháng trước">' + ic('chevL') + '</button>' +
      '<label class="month-pick">' + ic('calendar') + '<span>' + (ym === 'all' ? 'Tất cả các tháng' : fmtMonth(ym)) + '</span><input type="month" data-bind="attMonth" value="' + (ym === 'all' ? monthOf(todayKey()) : ym) + '"></label>' +
      '<button class="btn icon" data-act="attMonth" data-m="next" title="Tháng sau">' + ic('chevR') + '</button>' +
      '<button class="btn sm' + (ym === monthOf(todayKey()) ? ' pri' : '') + '" data-act="attMonth" data-m="now">Tháng này</button><button class="btn sm' + (ym === 'all' ? ' pri' : '') + '" data-act="attMonth" data-m="all">Tất cả</button></div>' +
      '<div class="row"><span class="chip a">' + ses.length + ' buổi' + (ym === 'all' ? '' : ' trong tháng') + '</span>' +
      (days.length ? '<span class="chip g">' + ic('repeat') + esc(schedShort(c)) + '</span>' + (isAdmin() && missing ? '<button class="chip t" style="border:0;cursor:pointer" data-act="syncMonth" data-id="' + c.id + '">' + ic('refresh') + 'Bổ sung ' + missing + ' ngày theo lịch</button>' : '')
        : '<span class="chip y">Chưa chọn thứ học trong tuần' + (isAdmin() ? ' — <a href="#" data-act="classEdit" data-id="' + c.id + '">chọn lịch</a>' : '') + '</span>') + '</div></div>';
    if (showFee) {
      h += '<div class="card bar"><div class="row">' +
        '<label class="fee-in">Buổi thường (✓/M)' + (isAdmin() ? '<input type="number" min="0" step="10000" data-bind="fee" data-f="regularFee" value="' + (c.regularFee || 0) + '">' : '<b>' + money(c.regularFee) + '</b>') + '</label>' +
        '<label class="fee-in gold">Buổi vàng (★)' + (isAdmin() ? '<input type="number" min="0" step="10000" data-bind="fee" data-f="goldFee" value="' + (c.goldFee || 0) + '">' : '<b>' + money(c.goldFee) + '</b>') + '</label></div>' +
        '<div class="row fee-sum"><span>Tổng học phí <b>' + money(sum.total) + '</b></span><span>Đã thu <b style="color:#059669">' + money(sum.paid) + '</b></span><span>Còn thiếu <b style="color:#DB2777">' + money(sum.total - sum.paid) + '</b></span></div></div>';
    }
    if (!sts.length) return h + emptyStudents(c);
    var hk = 'att_' + c.id, vs = ses.filter(function (s) { return !isHid(hk, s.id); }), sh = function (k) { return !isHid(hk, k); };
    var feeCols = showFee ? ['amt', 'pay', 'msg'].filter(sh) : [];
    h += '<div class="legend">Chú thích: ' + Object.keys(ATT).map(function (k) { var a = ATT[k]; return '<span style="background:' + a.bg + ';color:' + a.text + '">' + a.short + ' ' + a.label + '</span>'; }).join('') +
      (R.settings.enableRewards ? '<span style="background:#FFF8DC;color:#B7791F">⭐ Có thưởng</span>' : '') + (isAdmin() ? '<span class="hint">· bấm ô để điểm danh, bấm ngày để sửa buổi</span>' : '') + colBtn('att', c) + '</div>';
    h += '<div class="card tbl-wrap"><table class="tbl att"><thead><tr><th class="sticky">Học sinh</th>' + vs.map(function (s) {
      return '<th class="c"><button class="sh' + (s.date === todayKey() ? ' today' : '') + '"' + (isAdmin() ? ' data-pop data-act="sesHead" data-id="' + s.id + '"' : ' disabled') + ' title="' + esc(s.label || '') + '"><b>' + dd(s.date) + '</b><span>' + esc(s.label || WDS[fromKey(s.date).getDay()]) + '</span></button></th>';
    }).join('') + (sh('n') ? '<th class="c">Số buổi</th>' : '') + feeCols.map(function (k) { return { amt: '<th class="r">Tổng tiền</th>', pay: '<th class="c">Thanh toán</th>', msg: '<th class="c">Báo phí</th>' }[k]; }).join('') + '</tr></thead><tbody>';
    sts.forEach(function (st, i) {
      var b = billing(st.id, c, ses, payKey(st.id, ym));
      h += '<tr><td class="sticky"><div class="sn">' + (i + 1) + '. ' + esc(st.name) + '</div>' + (isAdmin() && st.phone ? '<div class="hint">' + esc(st.phone) + '</div>' : '') + '</td>' +
        vs.map(function (s) {
          var r = R.attendance[st.id + '_' + s.id] || {}, a = r.status ? ATT[r.status] : null;
          return '<td class="c"><button class="att-b"' + (isAdmin() ? ' data-pop data-act="attCell" data-st="' + st.id + '" data-ses="' + s.id + '"' : ' disabled') +
            ' style="' + (a ? 'background:' + a.bg + ';color:' + a.text + ';border-color:' + a.border : '') + '" title="' + (a ? a.label : 'Chưa điểm danh') + '">' + (a ? a.short : '–') +
            (R.settings.enableRewards && r.reward ? '<i class="rw">⭐</i>' : '') + '</button></td>';
        }).join('') +
        (sh('n') ? '<td class="c"><b>' + b.total + '</b>' + (b.gold ? '<span style="color:#B7791F"> (' + b.gold + '★)</span>' : '') + '</td>' : '') +
        feeCols.map(function (k) {
          if (k === 'amt') return '<td class="r"><b>' + money(b.amount) + '</b></td>';
          if (k === 'pay') return '<td class="c"><button class="chip ' + (b.paid ? 't' : 'y') + '" style="border:0;' + (isAdmin() ? 'cursor:pointer' : '') + '"' + (isAdmin() ? ' data-act="paid" data-st="' + st.id + '"' : ' disabled') + '>' + (b.paid ? 'Đã đóng' : 'Chưa đóng') + '</button></td>';
          return '<td class="c"><button class="btn icon sm soft" data-act="feeNotice" data-st="' + st.id + '" title="Tạo tin nhắn báo học phí">' + ic('send') + '</button></td>';
        }).join('') + '</tr>';
    });
    h += '</tbody>' + (showFee ? attFoot(sts.length, vs.length + (sh('n') ? 1 : 0), feeCols, sum) : '') + '</table>';
    if (ses.length && !vs.length) h += '<div class="empty" style="padding:18px">Đang ẩn cả ' + ses.length + ' cột ngày. <a href="#" data-act="colShowAll" data-k="' + hk + '">Hiện lại tất cả</a></div>';
    if (!ses.length) h += '<div class="empty" style="padding:18px">Chưa có buổi học nào' + (ym === 'all' ? '' : ' trong ' + fmtMonth(ym).toLowerCase()) + '.' + (isAdmin() ? (days.length ? ' Bấm “Bổ sung ngày theo lịch” hoặc “Thêm buổi”.' : ' Chọn lịch học cho lớp hoặc bấm “Thêm buổi”.') : '') + '</div>';
    return h + '</div>';
  }
  function setAtt(sid, sesId, status) {
    var k = sid + '_' + sesId, r = R.attendance[k] || {};
    if (!status) { if (r.reward) R.attendance[k] = { reward: true }; else delete R.attendance[k]; }
    else R.attendance[k] = Object.assign({}, r, { status: status });
    persist('room');
  }
  CACT.attCell = function (el) {
    var k = el.dataset.st + '_' + el.dataset.ses, r = R.attendance[k] || {};
    popover(el, '<div class="pop-t">Điểm danh</div>' + Object.keys(ATT).map(function (s) {
      var a = ATT[s]; return '<button class="pop-i' + (r.status === s ? ' on' : '') + '" data-act="attSet" data-st="' + el.dataset.st + '" data-ses="' + el.dataset.ses + '" data-s="' + s + '"><span class="att-dot" style="background:' + a.bg + ';color:' + a.text + ';border-color:' + a.border + '">' + a.short + '</span>' + a.label + '</button>';
    }).join('') + (R.settings.enableRewards ? '<button class="pop-i" data-act="attReward" data-st="' + el.dataset.st + '" data-ses="' + el.dataset.ses + '">⭐ ' + (r.reward ? 'Bỏ thưởng' : 'Cộng thưởng') + '</button>' : '') +
      (r.status ? '<button class="pop-i muted" data-act="attSet" data-st="' + el.dataset.st + '" data-ses="' + el.dataset.ses + '" data-s="">' + ic('close') + 'Xoá điểm danh</button>' : ''));
  };
  CACT.attSet = function (el) { setAtt(el.dataset.st, el.dataset.ses, el.dataset.s); closePop(); renderPage(); };
  CACT.attReward = function (el) { var k = el.dataset.st + '_' + el.dataset.ses, r = R.attendance[k] || {}; r.reward = !r.reward; if (!r.reward && !r.status) delete R.attendance[k]; else R.attendance[k] = r; persist('room'); closePop(); renderPage(); };
  CACT.sesHead = function (el) {
    var s = R.sessions.find(function (x) { return x.id === el.dataset.id; }); if (!s) return;
    popover(el, '<div class="pop-t">Buổi ' + dmy(s.date) + '</div><label class="lbl mt0">Ngày</label><input class="inp" type="date" data-bind="sesHead" data-f="date" data-id="' + s.id + '" value="' + s.date + '">' +
      '<label class="lbl">Tên buổi / bài dạy</label><input class="inp" data-bind="sesHead" data-f="label" data-id="' + s.id + '" value="' + esc(s.label || '') + '" placeholder="vd. Đề số 3">' +
      '<div class="pop-sep"></div><button class="pop-i" data-act="markAll" data-id="' + s.id + '">' + ic('checkCircle') + 'Cả lớp có mặt</button>' +
      '<button class="pop-i" data-act="attQuick" data-id="' + s.id + '">' + ic('checkSquare') + 'Điểm danh nhanh</button>' +
      '<button class="pop-i" data-act="sesModal" data-id="' + s.id + '">' + ic('note') + 'Ghi chú buổi này</button>' +
      '<button class="pop-i" data-act="colHide" data-k="att_' + s.classId + '" data-col="' + s.id + '">' + ic('eyeOff') + 'Ẩn cột này</button>' +
      '<button class="pop-i danger" data-act="sesDel" data-id="' + s.id + '">' + ic('trash') + 'Xoá cột ngày này</button>');
  };
  CACT.markAll = function (el) {
    var s = R.sessions.find(function (x) { return x.id === el.dataset.id; }), n = 0;
    stuOf(s.classId).forEach(function (st) { var k = st.id + '_' + s.id; if (!(R.attendance[k] || {}).status) { R.attendance[k] = Object.assign({}, R.attendance[k] || {}, { status: 'present' }); n++; } });
    persist('room'); closePop(); closeModal(); renderPage(); toast(n ? 'Đã đánh dấu có mặt ' + n + ' học sinh' : 'Cả lớp đã được điểm danh');
  };
  CACT.sesDel = function (el) {
    var id = el.dataset.id, s = R.sessions.find(function (x) { return x.id === id; }); closePop();
    ask('Xoá cột ngày ' + dmy(s.date) + '?', 'Điểm danh của buổi này cũng bị xoá.', 'Xoá', function () {
      R.sessions = R.sessions.filter(function (x) { return x.id !== id; });
      Object.keys(R.attendance).forEach(function (k) { if (k.slice(-id.length - 1) === '_' + id) delete R.attendance[k]; });
      persist('room'); renderPage(); toast('Đã xoá buổi ' + dmy(s.date));
    }, true);
  };
  CACT.addSes = function (el) {
    var c = classById(el.dataset.id);
    openModal('sesAdd', 'Thêm buổi học', '<label class="lbl mt0">Ngày</label><input class="inp" type="date" id="nsDate" value="' + todayKey() + '">' +
      '<label class="lbl">Tên buổi / bài dạy (tuỳ chọn)</label><input class="inp" id="nsLabel" placeholder="vd. Buổi học bù, Đề số 4" autofocus>',
      '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" data-act="sesCreate" data-id="' + c.id + '">Thêm</button>');
  };
  CACT.sesCreate = function (el) {
    var d = $('#nsDate').value; if (!d) return;
    R.sessions.push({ id: 'ses_' + uid(), classId: el.dataset.id, date: d, label: $('#nsLabel').value.trim() });
    persist('room'); closeModal(); if (U.attMonth !== 'all') U.attMonth = monthOf(d); renderPage();
  };
  CACT.syncMonth = function (el) { var n = fillMonth(classById(el.dataset.id), U.attMonth); persist('room'); renderPage(); toast('Đã thêm ' + n + ' ngày theo lịch học'); };
  CACT.attMonth = function (el) {
    var m = el.dataset.m, cur = U.attMonth === 'all' ? monthOf(todayKey()) : U.attMonth;
    U.attMonth = m === 'prev' ? shiftMonth(cur, -1) : m === 'next' ? shiftMonth(cur, 1) : m === 'all' ? 'all' : monthOf(todayKey()); renderPage();
  };
  CACT.paid = function (el) { var k = payKey(el.dataset.st, U.attMonth); if (R.payments[k]) delete R.payments[k]; else R.payments[k] = true; persist('room'); renderPage(); };
  CACT.feeNotice = function (el) {
    var c = classById(U.classId), st = R.students.find(function (x) { return x.id === el.dataset.st; }), ym = U.attMonth, b = billing(st.id, c, visSes(c.id, ym), payKey(st.id, ym));
    var txt = ['THÔNG BÁO HỌC PHÍ - ' + c.name.toUpperCase() + (ym === 'all' ? '' : ' - ' + fmtMonth(ym).toUpperCase()), 'Học sinh: ' + st.name,
      '- Buổi thường: ' + b.reg + ' buổi x ' + money(c.regularFee) + ' = ' + money(b.reg * (c.regularFee || 0))]
      .concat(b.gold ? ['- Buổi vàng: ' + b.gold + ' buổi x ' + money(c.goldFee) + ' = ' + money(b.gold * (c.goldFee || 0))] : [])
      .concat(['- Tổng số buổi: ' + b.total + ' buổi', '=> TỔNG HỌC PHÍ: ' + money(b.amount), 'Trạng thái: ' + (b.paid ? 'Đã thanh toán' : 'Chưa thanh toán'), 'Cảm ơn Quý phụ huynh!']).join('\n');
    openModal('feeModal', 'Báo học phí · ' + esc(st.name), '<textarea class="ta" id="feeTxt" style="min-height:220px">' + esc(txt) + '</textarea><p class="hint">Sửa lại nếu cần rồi sao chép gửi Zalo / tin nhắn cho phụ huynh.</p>',
      '<button class="btn" data-act="closeModal">Đóng</button><button class="btn pri" data-act="copyNotice">' + ic('copy') + 'Sao chép tin nhắn</button>');
  };
  CACT.copyNotice = function () { copy($('#feeTxt').value, 'Đã sao chép tin nhắn báo phí'); };
  CACT.exportFee = async function (el) {
    var c = classById(el.dataset.id), ym = U.attMonth, ses = visSes(c.id, ym), rows = [], gT = 0, gS = 0;
    try { var X = await loadXLSX(); } catch (e) { toast('Không tải được thư viện Excel, kiểm tra mạng nhé'); return; }
    stuOf(c.id).forEach(function (st, i) {
      var b = billing(st.id, c, ses, payKey(st.id, ym)); gT += b.amount; gS += b.total;
      rows.push({ 'STT': i + 1, 'Họ và tên': st.name, 'SĐT': st.phone || '', 'Số buổi thường': b.reg, 'Đơn giá thường': Number(c.regularFee || 0), 'Số buổi vàng': b.gold, 'Đơn giá vàng': Number(c.goldFee || 0), 'Tổng số buổi': b.total, 'Tổng tiền': b.amount, 'Trạng thái': b.paid ? 'Đã đóng' : 'Chưa đóng' });
    });
    rows.push({ 'STT': '', 'Họ và tên': 'TỔNG CỘNG TẤT CẢ', 'SĐT': '', 'Số buổi thường': '', 'Đơn giá thường': '', 'Số buổi vàng': '', 'Đơn giá vàng': '', 'Tổng số buổi': gS, 'Tổng tiền': gT, 'Trạng thái': '' });
    var ws = X.utils.json_to_sheet(rows);
    for (var r = 2; r <= rows.length + 1; r++) ['E', 'G', 'I'].forEach(function (col) { var cell = ws[col + r]; if (cell && cell.t === 'n') { var g = Math.max(0, Math.floor((String(Math.trunc(Math.abs(cell.v))).length - 1) / 3)); cell.z = '0' + '"."000'.repeat(g); } });
    ws['!cols'] = [6, 24, 14, 15, 15, 14, 15, 14, 16, 14].map(function (w) { return { wch: w }; });
    var wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, 'HocPhi');
    X.writeFile(wb, fname('Học phí - ' + c.name + ' - ' + (ym === 'all' ? 'Tất cả các tháng' : 'Tháng ' + ym.slice(5) + '-' + ym.slice(0, 4))) + '.xlsx');
    toast('Đã xuất file Excel học phí');
  };

  /* Điểm danh nhanh một buổi (mở từ Hôm nay, lịch tuần, đầu cột ngày) */
  function attQuickBody(s) {
    var sts = stuOf(s.classId);
    if (!sts.length) return '<div class="empty">Lớp chưa có học sinh.</div>';
    return '<div class="hint" style="margin-bottom:8px">' + esc(fmtDate(s.date, true)) + (s.label ? ' · ' + esc(s.label) : '') + '</div><div class="aq">' + sts.map(function (st, i) {
      var r = R.attendance[st.id + '_' + s.id] || {};
      return '<div class="aq-row"><span class="sn grow">' + (i + 1) + '. ' + esc(st.name) + '</span>' + Object.keys(ATT).map(function (k) {
        var a = ATT[k], on = r.status === k;
        return '<button class="att-b sm" title="' + a.label + '" data-act="aqSet" data-st="' + st.id + '" data-ses="' + s.id + '" data-s="' + k + '" style="' + (on ? 'background:' + a.bg + ';color:' + a.text + ';border-color:' + a.text : 'color:#94a3b8') + '">' + a.short + '</button>';
      }).join('') + '</div>';
    }).join('') + '</div>';
  }
  CACT.attQuick = function (el) {
    closePop(); var s = R.sessions.find(function (x) { return x.id === el.dataset.id; }); if (!s) return; var c = classById(s.classId);
    openModal('aqModal', 'Điểm danh · ' + esc(c.name), '<div id="aqBody">' + attQuickBody(s) + '</div>',
      '<button class="btn left" data-act="markAll" data-id="' + s.id + '">' + ic('checkCircle') + 'Cả lớp có mặt</button><button class="btn" data-act="openClass" data-id="' + c.id + '" data-tab="att">Mở bảng điểm danh</button><button class="btn pri" data-act="closeModal">Xong</button>', true);
  };
  CACT.aqSet = function (el) {
    var k = el.dataset.st + '_' + el.dataset.ses, cur = (R.attendance[k] || {}).status;
    setAtt(el.dataset.st, el.dataset.ses, cur === el.dataset.s ? '' : el.dataset.s);
    var s = R.sessions.find(function (x) { return x.id === el.dataset.ses; }); $('#aqBody').innerHTML = attQuickBody(s); needRender = true;
  };
  CACT.sesModal = function (el) {
    closePop(); var s = R.sessions.find(function (x) { return x.id === el.dataset.id; }); if (!s) return; var c = classById(s.classId), a = attCount(s);
    openModal('sesM', esc(c.name) + ' · ' + esc(fmtDate(s.date)), '<div class="row" style="gap:12px;align-items:flex-end"><div style="flex:0 0 150px"><label class="lbl mt0">Giờ học</label><input class="inp" type="time" id="smTime" value="' + esc(sesTime(s)) + '"></div><div class="grow"><label class="lbl mt0">Bài dạy / tên buổi</label><input class="inp" id="smLabel" value="' + esc(s.label || '') + '" placeholder="vd. Đề số 3" autofocus></div></div>' +
      '<label class="lbl">Ghi chú</label><textarea class="ta" id="smNote" placeholder="vd. giao BTVN trang 12, chưa chữa câu 5">' + esc(s.note || '') + '</textarea>' +
      '<label class="row" style="gap:6px;margin-top:10px"><input type="checkbox" id="smDone"' + (s.done ? ' checked' : '') + '> Đã dạy xong</label>' +
      '<p class="hint">Điểm danh: ' + (a.marked ? a.here + '/' + a.all + ' có mặt' : 'chưa điểm danh') + '</p>',
      '<button class="btn left" data-act="attQuick" data-id="' + s.id + '">' + ic('checkSquare') + 'Điểm danh</button><button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" data-act="sesSave" data-id="' + s.id + '">Lưu</button>');
  };
  CACT.sesSave = function (el) {
    var s = R.sessions.find(function (x) { return x.id === el.dataset.id; });
    s.label = $('#smLabel').value.trim(); var tm = $('#smTime') && $('#smTime').value; if (tm) s.time = tm; else delete s.time; s.note = $('#smNote').value.trim(); if ($('#smDone').checked) s.done = true; else delete s.done;
    persist('room'); closeModal(); renderPage();
  };
  CACT.sesDone = function (el) { var s = R.sessions.find(function (x) { return x.id === el.dataset.id; }); if (s.done) delete s.done; else s.done = true; persist('room'); renderPage(); };

  /* ----- Tab: Bảng điểm ----- */
  function examsTab(c) {
    var sts = stuOf(c.id), ex = examsOf(c.id);
    if (!sts.length) return emptyStudents(c);
    if (!ex.length) return '<div class="card"><div class="empty">' + ic('award') + 'Chưa có cột điểm nào.' + (isAdmin() ? '<div class="sp"></div><div class="row" style="justify-content:center"><button class="btn soft" data-act="subImport" data-id="' + c.id + '">' + ic('upload') + 'Nhập file nộp bài</button><button class="btn pri" data-act="examAdd" data-id="' + c.id + '">' + ic('plus') + 'Thêm cột điểm</button></div>' : '') + '</div></div>';
    var hk = 'ex_' + c.id, vex = ex.filter(function (e) { return !isHid(hk, e.id); }), sh = function (k) { return !isHid(hk, k); };
    var h = '<div class="legend">' + colBtn('exams', c) + '</div>';
    h += '<div class="card tbl-wrap"><table class="tbl"><thead><tr><th class="sticky">Học sinh</th>' + vex.map(function (e) {
      var ss = examSubStats(e, sts);
      return '<th class="c"><div class="exh"><b title="' + esc(e.name) + '">' + esc(e.name) + '</b><span>' + dd(e.date) + ' · hệ số ' + (e.weight || 1) + '</span>' +
        (isAdmin() || e.deadline ? '<button class="exdl' + (e.deadline ? ' on' : '') + '"' + (isAdmin() ? ' data-act="exDeadline" data-id="' + e.id + '"' : ' disabled') + ' title="' + (e.deadline ? 'Hạn nộp ' + fmtTs(e.deadline + ':00', true) : 'Đặt hạn nộp') + '">' + ic('clock') + (e.deadline ? 'Hạn ' + fmtTs(e.deadline + ':00') : 'Hạn nộp') + '</button>' : '') +
        (ss.any ? '<span class="exss">Nộp ' + ss.n + '/' + sts.length + (ss.late ? ' · <i class="late">' + ss.late + ' muộn</i>' : '') + '</span>' : '') + '</div>' +
        '<button class="xh" data-act="colHide" data-k="' + hk + '" data-col="' + e.id + '" title="Ẩn cột này (điểm vẫn giữ nguyên)">' + ic('eyeOff') + '</button>' +
        (isAdmin() ? '<button class="x" data-act="examDel" data-id="' + e.id + '" title="Xoá cột">' + ic('close') + '</button>' : '') + '</th>';
    }).join('') + (sh('avg') ? '<th class="c">Điểm TB</th>' : '') + (sh('rank') ? '<th class="c">Xếp loại</th>' : '') + '</tr></thead><tbody>';
    sts.forEach(function (st, i) {
      var a = avgScore(st.id, ex), rk = rankOf(a);
      h += '<tr><td class="sticky"><button class="sn sn-link" data-act="stuNote" data-id="' + c.id + '" data-st="' + st.id + '" title="Xem nhận xét riêng">' + (i + 1) + '. ' + esc(st.name) + '</button></td>' + vex.map(function (e) {
        var v = R.scores[st.id + '_' + e.id];
        return '<td class="c">' + (isAdmin() ? '<input class="score" type="number" step="0.25" min="0" max="10" data-bind="score" data-k="' + st.id + '_' + e.id + '" value="' + (v == null ? '' : v) + '">' : '<b>' + (v == null || v === '' ? '–' : v) + '</b>') + subCell(st, e) + '</td>';
      }).join('') + (sh('avg') ? '<td class="c"><b>' + (a == null ? '–' : a) + '</b></td>' : '') + (sh('rank') ? '<td class="c"><span class="chip" style="background:' + rk.bg + ';color:' + rk.text + '">' + rk.label + '</span></td>' : '') + '</tr>';
    });
    h += '</tbody></table>' + (ex.length && !vex.length ? '<div class="empty" style="padding:18px">Đang ẩn cả ' + ex.length + ' cột điểm. <a href="#" data-act="colShowAll" data-k="' + hk + '">Hiện lại tất cả</a></div>' : '');
    return h + '</div><div class="row" style="justify-content:space-between;flex-wrap:wrap"><p class="hint" style="margin:0">Điểm TB tính theo hệ số từng cột (kể cả cột đang ẩn). Giỏi ≥ 8 · Khá ≥ 6.5 · Trung bình ≥ 5. Dòng nhỏ dưới điểm là giờ nộp bài (<span style="color:#DB2777">⚠ đỏ = nộp muộn</span>), rê chuột để xem thời gian làm và nhận xét.</p>' + sortSeg() + '</div>';
  }
  CACT.examAdd = function (el) {
    openModal('exM', 'Thêm cột điểm', '<label class="lbl mt0">Tên bài kiểm tra</label><input class="inp" id="exName" placeholder="vd. Kiểm tra 15 phút Unit 5" autofocus>' +
      '<div class="row" style="gap:12px"><div class="grow"><label class="lbl">Ngày</label><input class="inp" type="date" id="exDate" value="' + todayKey() + '"></div>' +
      '<div style="width:120px"><label class="lbl">Hệ số</label><select class="sel" id="exW"><option>1</option><option>2</option><option>3</option></select></div></div>',
      '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" data-act="examSave" data-id="' + el.dataset.id + '">Thêm</button>');
  };
  CACT.examSave = function (el) {
    var n = $('#exName').value.trim(); if (!n) { $('#exName').focus(); return; }
    R.exams.push({ id: 'ex_' + uid(), classId: el.dataset.id, name: n, date: $('#exDate').value, weight: Number($('#exW').value) || 1 });
    persist('room'); closeModal(); renderPage();
  };
  CACT.examDel = function (el) {
    var id = el.dataset.id, e = R.exams.find(function (x) { return x.id === id; });
    ask('Xoá cột điểm “' + e.name + '”?', 'Toàn bộ điểm của cột này sẽ bị xoá.', 'Xoá', function () {
      R.exams = R.exams.filter(function (x) { return x.id !== id; });
      Object.keys(R.scores).forEach(function (k) { if (k.slice(-id.length - 1) === '_' + id) delete R.scores[k]; });
      Object.keys(R.subs || {}).forEach(function (k) { if (k.slice(-id.length - 1) === '_' + id) delete R.subs[k]; });
      persist('room'); renderPage();
    }, true);
  };

  /* ----- Tab: Nhận xét (tiến độ) ----- */
  function progTab(c) {
    var sts = stuOf(c.id); if (!sts.length) return emptyStudents(c);
    var q = stripVN(U.progQ), list = sts.filter(function (st) {
      var p = R.progress[st.id] || { level: 'steady', note: '' };
      return (U.progFilter === 'all' || p.level === U.progFilter) && (!q || stripVN(st.name + ' ' + (p.note || '')).indexOf(q) >= 0);
    });
    var cnt = {}; sts.forEach(function (st) { var l = (R.progress[st.id] || {}).level || 'steady'; cnt[l] = (cnt[l] || 0) + 1; });
    var h = '<div class="card bar"><div class="row"><button class="chip' + (U.progFilter === 'all' ? '' : ' g') + '" style="border:0;cursor:pointer" data-act="progFilter" data-f="all">Tất cả (' + sts.length + ')</button>' +
      Object.keys(LEVELS).map(function (k) { var l = LEVELS[k], on = U.progFilter === k; return '<button class="chip" style="border:1px solid ' + l.border + ';cursor:pointer;background:' + (on ? l.text : l.bg) + ';color:' + (on ? '#fff' : l.text) + '" data-act="progFilter" data-f="' + k + '">' + l.label + ' ' + (cnt[k] || 0) + '</button>'; }).join('') +
      '</div><div class="search"><span>' + ic('search') + '</span><input class="inp" data-bind="progQ" value="' + esc(U.progQ) + '" placeholder="Tìm học sinh / nhận xét…"></div></div>';
    h += '<div class="card"><div class="card-b" style="padding-top:8px">' + (list.length ? list.map(function (st) {
      var p = R.progress[st.id] || { level: 'steady', note: '' }, l = LEVELS[p.level] || LEVELS.steady, idx = sts.indexOf(st) + 1;
      return '<div class="prog-row"><div class="pn"><button class="sn-link" data-act="stuNote" data-id="' + c.id + '" data-st="' + st.id + '" title="Mở nhận xét riêng">' + idx + '. ' + esc(st.name) + ic('chevR') + '</button><button class="chip t" style="border:0;cursor:pointer;margin-top:6px" data-act="reportModal" data-id="' + c.id + '" data-st="' + st.id + '">' + ic('sheet') + 'Phiếu riêng</button></div>' +
        '<div>' + (isAdmin() ? '<select class="lvl" data-bind="prog" data-f="level" data-st="' + st.id + '" style="background:' + l.bg + ';color:' + l.text + ';border-color:' + l.border + '">' +
          Object.keys(LEVELS).map(function (k) { return '<option value="' + k + '"' + (p.level === k || (!p.level && k === 'steady') ? ' selected' : '') + '>' + LEVELS[k].label + '</option>'; }).join('') + '</select>'
          : '<span class="chip" style="background:' + l.bg + ';color:' + l.text + '">' + l.label + '</span>') + '</div>' +
        '<div>' + (isAdmin() ? '<textarea class="ta auto" rows="1" data-bind="prog" data-f="note" data-st="' + st.id + '" placeholder="Nhận xét, tình hình học tập…" style="min-height:76px">' + esc(p.note || '') + '</textarea>' : '<p class="hint" style="margin:4px 0;white-space:pre-wrap">' + esc(p.note || 'Chưa có nhận xét') + '</p>') + '</div></div>';
    }).join('') : '<div class="empty">Không có học sinh phù hợp bộ lọc.</div>') + '</div></div>';
    return h;
  }

  /* Nhận xét riêng một học sinh: khung lớn, có điểm/chuyên cần, chuyển nhanh học sinh trước/sau */
  function stuNoteBody(c, st) {
    var p = R.progress[st.id] || { level: 'steady', note: '' }, lv = LEVELS[p.level] ? p.level : 'steady', ex = examsOf(c.id), a = avgScore(st.id, ex), rk = rankOf(a);
    var abs = 0, exc = 0, late = 0, here = 0; sesOf(c.id).forEach(function (se) { var r = R.attendance[st.id + '_' + se.id]; if (!r || !r.status) return; if (r.status === 'absent') abs++; else if (r.status === 'excused') exc++; else { here++; if (r.status === 'late') late++; } });
    var pen = (R.penalties || []).filter(function (x) { return x.studentId === st.id; }).length;
    var lateN = 0, sc = ex.slice(-6).map(function (e) { var v = R.scores[st.id + '_' + e.id], o = subInfo(st.id, e); if (o.status === 'late') lateN++; return '<span class="sn-sc" title="' + esc(e.name + (o.status ? ' · ' + subLabel(o) + (o.at ? ' · nộp ' + fmtTs(o.at, true) : '') + (o.dur != null ? ' · làm ' + fmtDur(o.dur) : '') + (o.note ? '\n' + o.note : '') : '')) + '"><i>' + esc(e.name) + '</i><b>' + (v == null || v === '' ? '–' : v) + '</b>' + (o.status && o.status !== 'done' && o.status !== 'ontime' ? '<em class="sub-st ' + o.status + '">' + (o.status === 'late' ? 'muộn' : 'chưa nộp') + '</em>' : '') + '</span>'; }).join('');
    return '<div class="sn-stats"><div><span>Điểm TB</span><b>' + (a == null ? '–' : a) + '</b>' + (a == null ? '' : '<em style="background:' + rk.bg + ';color:' + rk.text + '">' + rk.label + '</em>') + '</div>' +
      '<div><span>Đi học</span><b>' + here + '</b><em>buổi</em></div><div><span>Vắng</span><b>' + (abs + exc) + '</b><em>' + exc + ' có phép</em></div><div><span>Đi muộn</span><b>' + late + '</b></div>' + (R.settings.enablePenalties ? '<div><span>Lỗi</span><b>' + pen + '</b></div>' : '') + '</div>' +
      (sc ? '<div class="sn-scs">' + sc + '</div>' : '') +
      '<label class="lbl">Mức độ</label><div class="seg sn-lv">' + Object.keys(LEVELS).map(function (k) { var l = LEVELS[k], on = k === lv; return isAdmin() || on ? '<button class="' + (on ? 'on' : '') + '" style="' + (on ? 'background:' + l.text + ';color:#fff;border-color:' + l.text : 'background:' + l.bg + ';color:' + l.text + ';border-color:' + l.border) + '"' + (isAdmin() ? ' data-act="snLevel" data-st="' + st.id + '" data-v="' + k + '"' : ' disabled') + '>' + l.label + '</button>' : ''; }).join('') + '</div>' +
      '<label class="lbl">Nhận xét</label>' + (isAdmin() ? '<textarea class="ta sn-ta" id="snNote" data-bind="prog" data-f="note" data-st="' + st.id + '" placeholder="Tình hình học tập, điểm mạnh, cần cố gắng, lời nhắn cho phụ huynh…" autofocus>' + esc(p.note || '') + '</textarea><p class="hint">Tự lưu khi gõ. Ctrl/Cmd + ↓ sang bạn tiếp theo.</p>'
        : '<div class="sn-read">' + esc(p.note || 'Chưa có nhận xét') + '</div>');
  }
  function stuNoteModal(cid, sid) {
    var c = classById(cid), sts = stuOf(cid), i = sts.findIndex(function (x) { return x.id === sid; }); if (!c || i < 0) return;
    var st = sts[i], prev = sts[i - 1], next = sts[i + 1];
    openModal('snM', esc((i + 1) + '. ' + st.name) + ' <span class="hint" style="font-weight:500">· ' + esc(c.name) + '</span>', '<div id="snBody">' + stuNoteBody(c, st) + '</div>',
      '<button class="btn left" data-act="stuNote" data-id="' + cid + '" data-st="' + (prev ? prev.id : '') + '"' + (prev ? '' : ' disabled') + '>' + ic('chevL') + 'Trước</button>' +
      '<button class="btn" data-act="stuNote" data-id="' + cid + '" data-st="' + (next ? next.id : '') + '"' + (next ? '' : ' disabled') + ' id="snNext">Sau' + ic('chevR') + '</button>' +
      '<button class="btn" data-act="reportModal" data-id="' + cid + '" data-st="' + st.id + '">' + ic('sheet') + 'Phiếu riêng</button><button class="btn pri" data-act="closeModal">Xong</button>', true);
    var m = $('#snM .modal'); if (m) m.classList.add('sn-modal');
    needRender = true;
  }
  CACT.stuNote = function (el) { if (!el.dataset.st) return; stuNoteModal(el.dataset.id, el.dataset.st); };
  CACT.snLevel = function (el) {
    var pr = R.progress[el.dataset.st] || (R.progress[el.dataset.st] = { level: 'steady', note: '' }); pr.level = el.dataset.v; persist('room');
    var st = R.students.find(function (x) { return x.id === el.dataset.st; }), c = classById(st.classId), ta = $('#snNote'), v = ta && ta.value;
    $('#snBody').innerHTML = stuNoteBody(c, st); if (ta) { var t2 = $('#snNote'); t2.value = v; } needRender = true;
  };
  /* Xuất Excel nhận xét (dùng report-export.js của web lớp học cũ) */
  var REPORT_TYPES = { monthly: 'Nhận xét hàng tháng', mock: 'Nhận xét sau thi thử', midterm: 'Nhận xét giữa kỳ', final: 'Nhận xét cuối kỳ', custom: 'Khác (tự nhập tiêu đề)' };
  function suggestTitle(type, iso, exams, content) {
    var a = String(iso || todayKey()).split('-'), y = a[0], m = a[1], yr = Number(m) >= 8 ? y + '-' + (Number(y) + 1) : (Number(y) - 1) + '-' + y;
    if (content === 'scores') {
      if (type === 'monthly') return 'BẢNG ĐIỂM THÁNG ' + m + '/' + y;
      if (type === 'mock') { var mk0 = exams.filter(function (e) { return /thi\s*th/i.test(e.name); }), l0 = (mk0.length ? mk0 : exams).slice(-1)[0]; return 'KẾT QUẢ THI THỬ' + (l0 ? ' – ' + l0.name.toUpperCase() : ''); }
      if (type === 'midterm') return 'BẢNG ĐIỂM GIỮA KỲ – NĂM HỌC ' + yr;
      if (type === 'final') return 'BẢNG ĐIỂM CUỐI KỲ – NĂM HỌC ' + yr;
      return '';
    }
    if (type === 'monthly') return 'NHẬN XÉT HỌC SINH THÁNG ' + m + '/' + y;
    if (type === 'mock') { var mk = exams.filter(function (e) { return /thi\s*th/i.test(e.name); }), arr = mk.length ? mk : exams, last = arr[arr.length - 1]; return 'NHẬN XÉT KẾT QUẢ THI THỬ' + (last ? ' – ' + last.name.toUpperCase() : ''); }
    if (type === 'midterm') return 'NHẬN XÉT GIỮA KỲ – NĂM HỌC ' + yr;
    if (type === 'final') return 'NHẬN XÉT CUỐI KỲ – NĂM HỌC ' + yr;
    return '';
  }
  /* Đơn vị xuất phiếu (trung tâm / trường): tên, dòng phụ, logo, màu, nhãn ký tên */
  var PH_LOGO = 'logos/phunghung.png';
  function defaultOrgs() {
    var rs = R.settings;
    return [
      { id: 'bw', name: rs.reportCenterName || 'BLUE WHALE EDUCATION', sub: rs.reportCenterSub != null ? rs.reportCenterSub : 'Trung tâm luyện thi Nam Anh', logo: 'whale', color: '#2563EB', accent: '#38BDF8', sign: 'XÁC NHẬN CỦA TRUNG TÂM', match: 'BLW' },
      { id: 'ph', name: 'TRƯỜNG PHỔ THÔNG PHÙNG HƯNG', sub: 'TH – THCS – THPT · Since 2008', logo: PH_LOGO, color: '#3F7D20', accent: '#E8B230', sign: 'XÁC NHẬN CỦA NHÀ TRƯỜNG', match: 'PHS' }
    ];
  }
  function orgs() { return Array.isArray(R.settings.orgs) && R.settings.orgs.length ? R.settings.orgs : defaultOrgs(); }
  function ensureOrgs() { if (!Array.isArray(R.settings.orgs) || !R.settings.orgs.length) R.settings.orgs = defaultOrgs(); return R.settings.orgs; }
  function orgFor(c) {
    var list = orgs(), f = c && c.org ? list.find(function (x) { return x.id === c.org; }) : null; if (f) return f;
    var n = stripVN(c ? c.name : '');
    return list.find(function (x) { return x.match && n.indexOf(stripVN(x.match)) >= 0; }) || list[0];
  }
  function orgLogoSrc(o) { return !o.logo || o.logo === 'whale' ? 'data:image/svg+xml,' + encodeURIComponent(whaleSvgColored()) : o.logo; }
  // Logo → PNG base64 (giữ tỉ lệ) để chèn vào Excel
  function orgPng(o) {
    return new Promise(function (res) {
      var img = new Image(); img.crossOrigin = 'anonymous';
      img.onload = function () {
        try {
          var w = img.naturalWidth || 256, h = img.naturalHeight || 256, k = 320 / Math.max(w, h), cv = document.createElement('canvas');
          cv.width = Math.round(w * k); cv.height = Math.round(h * k); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          res({ b64: cv.toDataURL('image/png').split(',')[1], ratio: w / h });
        } catch (e) { res({ b64: null, ratio: 1 }); }
      };
      img.onerror = function () { res({ b64: null, ratio: 1 }); }; img.src = orgLogoSrc(o);
    });
  }
  function brandOf(o) {
    var col = /^#[0-9a-f]{6}$/i.test(o.color || '') ? o.color : '#2563EB';
    return { brandDark: mixHex(col, '#0F172A', .3), brandMain: col, brandLight: /^#[0-9a-f]{6}$/i.test(o.accent || '') ? o.accent : mixHex(col, '#FFFFFF', .45),
      brandBg: mixHex(col, '#FFFFFF', .92), brandSoft: mixHex(col, '#FFFFFF', .8), signLabel: o.sign || 'XÁC NHẬN CỦA ĐƠN VỊ' };
  }
  function orgPicker(cur, name) {
    return '<div class="orgs">' + orgs().map(function (o) {
      return '<label class="org' + (o.id === cur ? ' on' : '') + '" style="--oc:' + esc(o.color || '#2563EB') + '"><input type="radio" name="' + name + '" value="' + o.id + '"' + (o.id === cur ? ' checked' : '') + ' data-bind="orgPick">' +
        '<img src="' + esc(orgLogoSrc(o)) + '" alt=""><span><b>' + esc(o.name) + '</b><small>' + esc(o.sub || '') + '</small></span></label>';
    }).join('') + '</div>';
  }
  function fname(t) { return String(t || '').replace(/[\\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim(); }
  function reportLabel(type, iso, title, content) {
    var d = String(iso || todayKey()).split('-'), yr = Number(d[1]) >= 8 ? d[0] + '-' + (Number(d[0]) + 1) : (Number(d[0]) - 1) + '-' + d[0];
    if (content === 'scores' && type !== 'custom') return { monthly: 'Bảng điểm tháng ' + d[1] + '-' + d[0], mock: 'Kết quả thi thử ' + d[2] + '-' + d[1] + '-' + d[0], midterm: 'Bảng điểm giữa kỳ ' + yr, final: 'Bảng điểm cuối kỳ ' + yr }[type];
    if (type === 'monthly') return 'Nhận xét tháng ' + d[1] + '-' + d[0];
    if (type === 'mock') return 'Nhận xét sau thi thử ' + d[2] + '-' + d[1] + '-' + d[0];
    if (type === 'midterm') return 'Nhận xét giữa kỳ ' + yr;
    if (type === 'final') return 'Nhận xét cuối kỳ ' + yr;
    var t = String(title || 'Nhận xét').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1);
  }
  CACT.reportModal = function (el) {
    var c = classById(el.dataset.id), sts = stuOf(c.id), ex = examsOf(c.id), one = el.dataset.st || '', rs = R.settings;
    if (!sts.length) { toast('Lớp chưa có học sinh'); return; }
    var ct = el.dataset.content || 'both'; if (ct === 'scores' && !ex.length) { toast('Lớp chưa có cột điểm nào'); return; }
    var body = '<label class="lbl mt0">Nội dung xuất</label><div class="seg rx-ct">' + [['both', 'Điểm + nhận xét'], ['scores', 'Chỉ bảng điểm'], ['comments', 'Chỉ nhận xét']].map(function (x) {
      return '<label class="' + (ct === x[0] ? 'on' : '') + (x[0] === 'scores' && !ex.length ? ' dis' : '') + '"><input type="radio" name="rxCt" value="' + x[0] + '"' + (ct === x[0] ? ' checked' : '') + (x[0] === 'scores' && !ex.length ? ' disabled' : '') + ' data-bind="rxCt" data-id="' + c.id + '">' + x[1] + '</label>';
    }).join('') + '</div>' + (ex.length ? '' : '<p class="hint" style="margin:4px 0 0">Lớp chưa có cột điểm nên chỉ xuất được nhận xét.</p>') + '<div class="row" style="justify-content:space-between"><label class="lbl mt0">Xuất cho đơn vị</label>' + (isAdmin() ? '<a href="#settings" class="hint" data-act="orgManage">Thêm / sửa đơn vị, logo</a>' : '') + '</div>' + orgPicker(orgFor(c).id, 'rxOrg') +
      '<div class="row" style="gap:12px"><div class="grow"><label class="lbl">Loại nhận xét</label><select class="sel" id="rxType" data-bind="rxType" data-id="' + c.id + '">' + Object.keys(REPORT_TYPES).map(function (k) { return '<option value="' + k + '">' + REPORT_TYPES[k] + '</option>'; }).join('') + '</select></div>' +
      '<div class="grow"><label class="lbl">Ngày nhận xét</label><input class="inp" type="date" id="rxDate" data-bind="rxType" data-id="' + c.id + '" value="' + todayKey() + '"></div></div>' +
      '<label class="lbl">Tiêu đề in trên file</label><input class="inp" id="rxTitle" value="' + esc(suggestTitle('monthly', todayKey(), ex, ct)) + '" style="font-weight:700;text-transform:uppercase">' +
      '<label class="lbl">Giáo viên phụ trách (in ở phần ký tên)</label><input class="inp" id="rxTeacher" value="' + esc(rs.reportTeacher || S.settings.name || '') + '" placeholder="vd. Cô Thùy Dung">' +
      '<div class="sec-t">Phạm vi</div><div class="row"><label class="chip g" style="cursor:pointer;padding:6px 12px"><input type="radio" name="rxScope" value="class"' + (one ? '' : ' checked') + ' data-bind="rxScope"> Cả lớp (1 bảng tổng hợp)</label>' +
      '<label class="chip g" style="cursor:pointer;padding:6px 12px"><input type="radio" name="rxScope" value="student"' + (one ? ' checked' : '') + ' data-bind="rxScope"> Phiếu riêng từng học sinh</label></div>' +
      '<div id="rxStu"' + (one ? '' : ' hidden') + '><div class="row" style="margin:8px 0 4px"><span class="hint grow">Chọn học sinh:</span><button class="btn sm ghost" data-act="rxAll" data-v="1">Chọn hết</button><button class="btn sm ghost" data-act="rxAll" data-v="0">Bỏ chọn</button></div>' +
      '<div class="pick-list">' + sts.map(function (st, i) { return '<label><input type="checkbox" class="rxS" value="' + st.id + '"' + (st.id === one ? ' checked' : '') + '> ' + (i + 1) + '. ' + esc(st.name) + '</label>'; }).join('') + '</div>' +
      '<div class="row" style="margin-top:8px"><label class="hint"><input type="radio" name="rxPack" value="zip" checked> Mỗi HS 1 file (tải .zip)</label><label class="hint"><input type="radio" name="rxPack" value="sheets"> Gộp 1 file, mỗi HS 1 trang</label></div></div>' +
      '<div id="rxScoreBox"' + (ct === 'comments' ? ' hidden' : '') + '><div class="sec-t">Điểm số</div><label class="row" style="gap:6px" id="rxScoresRow"' + (ct === 'scores' ? ' hidden' : '') + '><input type="checkbox" id="rxScores"' + (ex.length ? '' : ' disabled') + (ct === 'scores' ? ' checked' : '') + ' data-bind="rxScores"> Đính kèm điểm' + (ex.length ? '' : ' <span class="hint">(lớp chưa có cột điểm)</span>') + '</label>' +
      '<div id="rxEx"' + (ct === 'scores' ? '' : ' hidden') + '><div class="pick-list">' + ex.map(function (e) { return '<label><input type="checkbox" class="rxE" value="' + e.id + '" checked> ' + esc(e.name) + ' <span class="hint">' + dd(e.date) + '</span></label>'; }).join('') + '</div>' +
      '<label class="row" style="gap:6px;margin-top:6px"><input type="checkbox" id="rxAvg" checked> Kèm Điểm TB & Xếp loại</label>' +
      (ex.some(function (e) { return examSubStats(e, stuOf(c.id)).any; }) ? '<label class="row" style="gap:6px;margin-top:6px"><input type="checkbox" id="rxSubs" checked> Kèm tình trạng nộp bài <span class="hint">(giờ nộp, đúng hạn / muộn / chưa nộp, thời gian làm, nhận xét bài)</span></label>' : '') + '</div></div>' +
      '<p class="hint" id="rxName" style="margin-top:14px"></p>';
    openModal('rxModal', 'Xuất file Excel', body, '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" id="rxGo" data-act="runReport" data-id="' + c.id + '">' + ic('download') + 'Xuất file Excel</button>', true);
    rxNamePreview(c.id);
  };
  function rxNamePreview(cid) {
    var c = classById(cid), el = $('#rxName'); if (!el || !c) return;
    var lab = reportLabel($('#rxType').value, $('#rxDate').value, $('#rxTitle').value, rxContent()), st = stuOf(cid)[0];
    var scope = ($('input[name=rxScope]:checked') || {}).value;
    el.innerHTML = 'Tên file: <b>' + esc(scope === 'student' ? fname((st ? st.name : 'Họ và Tên') + ' - ' + c.name + ' - ' + lab) : fname(c.name + ' - ' + lab)) + '.xlsx</b>';
  }
  function rxContent() { return ($('input[name=rxCt]:checked') || {}).value || 'both'; }
  function rxContentChanged(cid) {
    var ct = rxContent(), ex = examsOf(cid);
    $$('.rx-ct label').forEach(function (l) { l.classList.toggle('on', l.querySelector('input').checked); });
    $('#rxScoreBox').hidden = ct === 'comments'; $('#rxScoresRow').hidden = ct === 'scores';
    if (ct === 'scores') { $('#rxScores').checked = true; $('#rxEx').hidden = false; }
    if ($('#rxType').value !== 'custom') $('#rxTitle').value = suggestTitle($('#rxType').value, $('#rxDate').value, ex, ct);
    rxNamePreview(cid);
  }
  CACT.orgManage = function () { closeModal(); go('settings'); setTimeout(function () { var o = $('#orgCard'); if (o) o.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 80); };
  CACT.rxAll = function (el) { $$('.rxS').forEach(function (x) { x.checked = el.dataset.v === '1'; }); };
  function whalePng() {
    return new Promise(function (res) {
      var img = new Image(); img.onload = function () { try { var c = document.createElement('canvas'); c.width = c.height = 256; c.getContext('2d').drawImage(img, 0, 0, 256, 256); res(c.toDataURL('image/png').split(',')[1]); } catch (e) { res(null); } };
      img.onerror = function () { res(null); }; img.src = 'data:image/svg+xml,' + encodeURIComponent(whaleSvgColored());
    });
  }
  CACT.runReport = async function (el) {
    var c = classById(el.dataset.id), btn = $('#rxGo');
    var orgId = ($('input[name=rxOrg]:checked') || {}).value, org = orgs().find(function (o) { return o.id === orgId; }) || orgFor(c);
    var type = $('#rxType').value, title = $('#rxTitle').value.trim() || 'NHẬN XÉT HỌC SINH';
    var content = rxContent(), date = $('#rxDate').value || todayKey(), teacher = $('#rxTeacher').value.trim(), withS = content !== 'comments' && (content === 'scores' || $('#rxScores').checked);
    var chosen = $$('.rxE:checked').map(function (x) { return x.value; }), exams = withS ? examsOf(c.id).filter(function (e) { return chosen.indexOf(e.id) >= 0; }) : [];
    var incAvg = withS && exams.length && $('#rxAvg').checked, withSubs = withS && !!($('#rxSubs') && $('#rxSubs').checked) && exams.some(function (e) { return examSubStats(e, stuOf(c.id)).any; }), scope = ($('input[name=rxScope]:checked') || {}).value || 'class';
    var picked = $$('.rxS:checked').map(function (x) { return x.value; }), pack = ($('input[name=rxPack]:checked') || {}).value || 'zip';
    if (scope === 'student' && !picked.length) { toast('Chọn ít nhất 1 học sinh nhé'); return; }
    if (content === 'scores' && !exams.length) { toast('Chọn ít nhất 1 cột điểm nhé'); return; }
    if (typeof window.buildCommentWorkbook !== 'function') { toast('Thiếu tệp report-export.js'); return; }
    btn.disabled = true; btn.textContent = 'Đang tạo file…';
    try {
      var EX = await loadExcelJS(), lg = await orgPng(org);
      var all = stuOf(c.id), sts = scope === 'student' ? all.filter(function (s) { return picked.indexOf(s.id) >= 0; }) : all, lc = {}, aS = 0, aN = 0;
      var rows = sts.map(function (st) {
        var p = R.progress[st.id] || { level: 'steady', note: '' }, lk = LEVELS[p.level] ? p.level : 'steady'; lc[lk] = (lc[lk] || 0) + 1;
        var avg = incAvg ? avgScore(st.id, exams) : null; if (avg !== null) { aS += avg; aN++; }
        var subs = withSubs ? exams.map(function (e) { var o = subInfo(st.id, e); return o.status ? { status: o.status, label: subLabel(o), at: o.at ? fmtTs(o.at, true) : '', dur: o.dur != null ? fmtDur(o.dur) : '', note: o.note } : null; }) : null;
        var note = p.note || '';
        if (withSubs && content !== 'scores') { var extra = exams.map(function (e, i) { return subs[i] && subs[i].note ? '• ' + e.name + ': ' + subs[i].note : ''; }).filter(Boolean); if (extra.length) note = (note ? note + '\n' : '') + extra.join('\n'); }
        return { name: st.name, scores: exams.map(function (e) { var v = R.scores[st.id + '_' + e.id]; return v === undefined || v === null || v === '' ? null : Number(v); }), avg: avg, rank: incAvg ? rankOf(avg) : null, level: LEVELS[lk], note: note, subs: subs };
      });
      var common = Object.assign({ centerName: org.name, centerSub: org.sub || '', logoRatio: lg.ratio }, brandOf(org), { title: title, teacher: teacher, dateISO: date, logoBase64: lg.b64, className: c.name, schedule: schedLong(c) || c.schedule || '',
        exams: exams.map(function (e) { return { name: e.name, date: e.date, weight: e.weight, deadline: e.deadline ? fmtTs(e.deadline + ':00', true) : '', hasSubs: withSubs && examSubStats(e, stuOf(c.id)).any }; }), includeAvg: !!incAvg, content: content, withSubs: withSubs });
      var MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', d = date.split('-');
      var lab = reportLabel(type, date, title, content), stFile = function (r) { return fname(r.name + ' - ' + c.name + ' - ' + lab) + '.xlsx'; };
      if (scope === 'student') {
        if (rows.length === 1 || pack === 'sheets') {
          var wb = await window.buildStudentWorkbook(EX, common, rows), buf = await wb.xlsx.writeBuffer();
          download(new Blob([buf], { type: MIME }), rows.length === 1 ? stFile(rows[0]) : fname(c.name + ' - ' + (content === 'scores' ? 'Phiếu điểm ' : 'Phiếu nhận xét ') + rows.length + ' HS - ' + lab) + '.xlsx');
        } else {
          var Z = await loadJSZip(), zip = new Z();
          for (var i = 0; i < rows.length; i++) { var w1 = await window.buildStudentWorkbook(EX, common, [rows[i]]); zip.file(stFile(rows[i]), await w1.xlsx.writeBuffer()); }
          download(await zip.generateAsync({ type: 'blob' }), fname(c.name + ' - ' + (content === 'scores' ? 'Phiếu điểm' : 'Phiếu nhận xét') + ' - ' + lab) + '.zip');
        }
      } else {
        var wb2 = await window.buildCommentWorkbook(EX, Object.assign({}, common, { classAvg: aN ? Math.round(aS / aN * 100) / 100 : null, rows: rows,
          levelSummary: Object.keys(LEVELS).filter(function (k) { return lc[k]; }).map(function (k) { return { label: LEVELS[k].label, count: lc[k], text: LEVELS[k].text }; }) }));
        download(new Blob([await wb2.xlsx.writeBuffer()], { type: MIME }), fname(c.name + ' - ' + lab) + '.xlsx');
      }
      if (isAdmin()) { R.settings.reportTeacher = teacher; c.org = org.id; persist('room'); }
      closeModal(); toast(scope === 'student' ? 'Đã xuất ' + rows.length + ' phiếu' : 'Đã xuất file Excel');
    } catch (e) { console.error(e); toast('Không tạo được file Excel. Kiểm tra mạng rồi thử lại.'); btn.disabled = false; btn.textContent = 'Xuất file Excel'; }
  };

  /* ----- Tab: Chép phạt ----- */
  function penTab(c) {
    var all = R.penalties.filter(function (p) { return p.classId === c.id; }), sm = {}; stuOf(c.id).forEach(function (s) { sm[s.id] = s; });
    var list = all.filter(function (p) { return U.penFilter === 'pending' ? !p.completed : U.penFilter === 'done' ? p.completed : true; });
    var h = '<div class="row" style="margin-bottom:12px"><button class="chip' + (U.penFilter === 'all' ? '' : ' g') + '" style="border:0;cursor:pointer" data-act="penFilter" data-f="all">Tất cả (' + all.length + ')</button>' +
      '<button class="chip r" style="border:0;cursor:pointer;' + (U.penFilter === 'pending' ? 'outline:2px solid #DB2777' : '') + '" data-act="penFilter" data-f="pending">Đang nợ (' + all.filter(function (p) { return !p.completed; }).length + ')</button>' +
      '<button class="chip t" style="border:0;cursor:pointer;' + (U.penFilter === 'done' ? 'outline:2px solid #059669' : '') + '" data-act="penFilter" data-f="done">Đã xong (' + all.filter(function (p) { return p.completed; }).length + ')</button></div>';
    if (!list.length) return h + '<div class="card"><div class="empty">' + ic('pencil') + 'Không có mục chép phạt nào.</div></div>';
    return h + '<div class="pen-grid">' + list.map(function (p) {
      var st = sm[p.studentId], pct = Math.min(100, Math.round((p.done || 0) / Math.max(1, p.target) * 100));
      return '<div class="card pen' + (p.completed ? ' done' : '') + '"><div class="row"><b class="grow">' + esc(st ? st.name : 'Học sinh đã xoá') + '</b><span class="chip ' + (p.completed ? 't' : 'r') + '">' + (p.completed ? 'Hoàn thành' : 'Đang nợ') + '</span>' +
        (isAdmin() ? '<button class="btn ghost icon sm" data-act="penDel" data-id="' + p.id + '">' + ic('trash') + '</button>' : '') + '</div>' +
        '<div class="hint">' + esc(p.reason) + ' · ' + dmy(p.date) + '</div><div class="row" style="margin-top:10px"><span class="progress" style="max-width:none"><i style="width:' + pct + '%"></i></span><b>' + (p.done || 0) + '/' + p.target + '</b></div>' +
        (isAdmin() ? '<div class="row" style="margin-top:10px"><button class="btn sm soft" data-act="penStep" data-id="' + p.id + '" data-n="1">+1</button><button class="btn sm soft" data-act="penStep" data-id="' + p.id + '" data-n="5">+5</button><span class="grow"></span>' +
          '<button class="btn sm ' + (p.completed ? '' : 'pri') + '" data-act="penToggle" data-id="' + p.id + '">' + (p.completed ? 'Mở lại' : 'Xong') + '</button></div>' : '') + '</div>';
    }).join('') + '</div>';
  }
  CACT.penAdd = function (el) {
    var sts = stuOf(el.dataset.id); if (!sts.length) { toast('Lớp chưa có học sinh'); return; }
    openModal('penM', 'Giao bài chép phạt', '<label class="lbl mt0">Học sinh</label><select class="sel" id="penSt">' + sts.map(function (s) { return '<option value="' + s.id + '">' + esc(s.name) + '</option>'; }).join('') + '</select>' +
      '<label class="lbl">Lý do</label><input class="inp" id="penReason" placeholder="Nhập lý do…"><div class="row" style="margin-top:6px">' + PEN_REASONS.map(function (r) { return '<button class="chip g" style="border:0;cursor:pointer" data-act="penReason" data-r="' + esc(r) + '">' + esc(r) + '</button>'; }).join('') + '</div>' +
      '<label class="lbl">Số lần cần chép</label><input class="inp" type="number" min="1" id="penTarget" value="10">',
      '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" data-act="penSave" data-id="' + el.dataset.id + '">Giao phạt</button>');
  };
  CACT.penReason = function (el) { $('#penReason').value = el.dataset.r; };
  CACT.penSave = function (el) {
    var r = $('#penReason').value.trim(); if (!r) { $('#penReason').focus(); return; }
    R.penalties.push({ id: 'pen_' + uid(), classId: el.dataset.id, studentId: $('#penSt').value, reason: r, target: Math.max(1, +$('#penTarget').value || 10), done: 0, date: todayKey(), completed: false });
    persist('room'); closeModal(); renderPage();
  };
  CACT.penStep = function (el) { var p = R.penalties.find(function (x) { return x.id === el.dataset.id; }); p.done = Math.min(p.target, (p.done || 0) + +el.dataset.n); if (p.done >= p.target) p.completed = true; persist('room'); renderPage(); };
  CACT.penToggle = function (el) { var p = R.penalties.find(function (x) { return x.id === el.dataset.id; }); p.completed = !p.completed; persist('room'); renderPage(); };
  CACT.penDel = function (el) { var id = el.dataset.id; ask('Xoá mục chép phạt này?', '', 'Xoá', function () { R.penalties = R.penalties.filter(function (x) { return x.id !== id; }); persist('room'); renderPage(); }, true); };
  CACT.penFilter = function (el) { U.penFilter = el.dataset.f; renderPage(); };
  CACT.progFilter = function (el) { U.progFilter = el.dataset.f; renderPage(); };

  /* ----- Tab: Học sinh ----- */
  function studentsTab(c) {
    var sts = stuOf(c.id); if (!sts.length) return emptyStudents(c);
    var bad = sts.filter(function (s) { return properName(s.name) !== s.name; }).length;
    return '<div class="card bar"><div class="row"><b>Tổng số: <span style="color:rgb(var(--p-700))">' + sts.length + '</span> học sinh</b>' + sortSeg() +
      (isAdmin() && bad ? '<button class="btn sm soft" data-act="fixNames" data-id="' + c.id + '" title="Viết hoa chữ cái đầu mỗi chữ, còn lại viết thường">' + ic('pencil') + 'Chuẩn hoá ' + bad + ' tên</button>' : '') + '</div>' +
      '<div class="search"><span>' + ic('search') + '</span><input class="inp" data-bind="stQ" value="' + esc(U.stQ) + '" placeholder="Tìm tên' + (isAdmin() ? ', SĐT, ghi chú' : '') + '…"></div></div>' +
      '<div class="card tbl-wrap"><table class="tbl"><thead><tr><th style="width:50px">STT</th><th>Họ và tên</th>' + (isAdmin() ? '<th>SĐT phụ huynh / HS</th><th>Ghi chú</th><th class="r">Thao tác</th>' : '') + '</tr></thead><tbody id="stBody">' + stRows(c) + '</tbody></table></div>' +
      (isAdmin() ? '<p class="hint">Danh sách này dùng chung cho điểm danh, bảng điểm, nhận xét, gọi tên và chia nhóm.</p>' : '');
  }
  function stRows(c) {
    var q = stripVN(U.stQ), sts = stuOf(c.id);
    var list = sts.filter(function (s) { return !q || stripVN(s.name + ' ' + (isAdmin() ? (s.phone || '') + ' ' + (s.note || '') : '')).indexOf(q) >= 0; });
    if (!list.length) return '<tr><td colspan="5" class="c hint" style="padding:20px">Không tìm thấy.</td></tr>';
    return list.map(function (s) {
      return '<tr><td class="hint">' + (sts.indexOf(s) + 1) + '</td><td><b>' + esc(s.name) + '</b></td>' + (isAdmin() ? '<td>' + esc(s.phone || '') + '</td><td class="hint">' + esc(s.note || '–') + '</td>' +
        '<td class="r"><button class="btn ghost icon sm" data-act="stEdit" data-id="' + s.id + '">' + ic('pencil') + '</button><button class="btn ghost icon sm" data-act="stDel" data-id="' + s.id + '">' + ic('trash') + '</button></td>' : '') + '</tr>';
    }).join('');
  }
  function stForm(s, cid) {
    openModal('stM', s ? 'Sửa học sinh' : 'Thêm học sinh', '<label class="lbl mt0">Họ và tên</label><input class="inp" id="stName" value="' + esc(s ? s.name : '') + '" autofocus>' +
      '<label class="lbl">Số điện thoại phụ huynh / HS</label><input class="inp" id="stPhone" value="' + esc(s ? s.phone || '' : '') + '" inputmode="tel">' +
      '<label class="lbl">Ghi chú</label><input class="inp" id="stNote" value="' + esc(s ? s.note || '' : '') + '" placeholder="vd. Phụ huynh chị Lan">',
      '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" data-act="stSave" data-id="' + (s ? s.id : '') + '" data-c="' + cid + '">' + (s ? 'Lưu' : 'Thêm') + '</button>');
  }
  CACT.stAdd = function (el) { stForm(null, el.dataset.id); };
  CACT.stEdit = function (el) { var s = R.students.find(function (x) { return x.id === el.dataset.id; }); stForm(s, s.classId); };
  CACT.stSave = function (el) {
    var n = properName($('#stName').value); if (!n) { $('#stName').focus(); return; }
    var s = el.dataset.id ? R.students.find(function (x) { return x.id === el.dataset.id; }) : null;
    if (!s) { s = { id: 'st_' + uid(), classId: el.dataset.c }; R.students.push(s); }
    s.name = n; s.phone = $('#stPhone').value.trim(); s.note = $('#stNote').value.trim();
    persist('room'); closeModal(); renderPage();
  };
  CACT.stDel = function (el) {
    var id = el.dataset.id, s = R.students.find(function (x) { return x.id === id; });
    ask('Xoá học sinh ' + s.name + '?', 'Điểm danh, điểm số và nhận xét của bạn này cũng bị xoá.', 'Xoá', function () {
      R.students = R.students.filter(function (x) { return x.id !== id; });
      ['attendance', 'scores', 'subs'].forEach(function (k) { Object.keys(R[k] || {}).forEach(function (key) { if (key.indexOf(id + '_') === 0) delete R[k][key]; }); });
      Object.keys(R.payments).forEach(function (k) { if (k === id || k.indexOf(id + '_') === 0) delete R.payments[k]; });
      delete R.progress[id]; R.penalties = R.penalties.filter(function (p) { return p.studentId !== id; });
      persist('room'); renderPage();
    }, true);
  };
  /* Nhập danh sách học sinh: dán từ Excel/Google Sheets hoặc chọn tệp .xlsx/.csv (tự nhận cột Họ tên, SĐT, Ghi chú) */
  function normCell(v) { return String(v == null ? '' : v).replace(/ /g, ' ').trim(); }
  function phoneDigits(v) { var d = normCell(v).replace(/[\s.\-()]/g, ''); if (!/^\+?\d+$/.test(d)) return ''; d = d.replace(/^\+/, ''); if (d.indexOf('84') === 0 && d.length >= 11) d = '0' + d.slice(2); else if (d.length === 9) d = '0' + d; return /^0\d{9,10}$/.test(d) ? d : ''; }
  function looksPhone(v) { return phoneDigits(v) !== ''; }
  function cleanStName(v) { return normCell(v).replace(/^\s*\d+\s*[.)\-:–]?\s*(?=\p{L})/u, '').replace(/\s+/g, ' ').trim(); }
  function looksName(v) { var t = normCell(v); return t.length >= 2 && /\p{L}/u.test(t) && !/^\d+([.,]\d+)?$/.test(t) && !looksPhone(t); }
  var H_NAME = /^ho\s*(va\s*|&\s*)?(ten|ten dem)$|^ho ten|^ten$|^ten hoc sinh|hoc sinh|^name$|^full ?name$|^student/, H_SKIP = /^(stt|tt|so tt|no\.?|#|ho va ten|ho ten|ten|name|hoc sinh|ho|ho dem)$/;
  var H_PHONE = /sdt|so dien thoai|dien thoai|phone|tel|lien he|zalo|mobile/, H_NOTE = /ghi chu|note|nhan xet|phu huynh|\bph\b|mo ta/;
  function textRows(t) {
    var ls = String(t || '').split(/\r?\n/).filter(function (l) { return l.trim(); }), most = function (ch) { return ls.filter(function (l) { return l.indexOf(ch) >= 0; }).length >= Math.max(1, Math.ceil(ls.length * .5)); };
    var dl = ls.some(function (l) { return l.indexOf('\t') >= 0; }) ? '\t' : most('|') ? '|' : most(';') ? ';' : most(',') ? ',' : null;
    return ls.map(function (l) { return dl ? l.split(dl) : [l]; });
  }
  function parseStudents(raw) {
    var rows = raw.map(function (r) { return r.map(normCell); }).filter(function (r) { return r.some(function (c) { return c; }); });
    if (!rows.length) return [];
    var hi = -1, cols = { names: [], phone: -1, note: -1 };
    for (var i = 0; i < Math.min(rows.length, 15); i++) {
      var h = rows[i].map(stripVN), ho = h.findIndex(function (c) { return /^(ho|ho dem|ho lot|ho va ten dem)$/.test(c); }), te = h.indexOf('ten'), nm = [];
      if (ho >= 0 && te >= 0 && ho !== te) nm = [ho, te].sort(function (a, b) { return a - b; }); else { var n = h.findIndex(function (c) { return H_NAME.test(c); }); if (n >= 0) nm = [n]; }
      if (nm.length) { hi = i; cols.names = nm; cols.phone = h.findIndex(function (c, x) { return H_PHONE.test(c) && nm.indexOf(x) < 0; }); cols.note = h.findIndex(function (c, x) { return H_NOTE.test(c) && nm.indexOf(x) < 0 && x !== cols.phone; }); break; }
    }
    var data = hi >= 0 ? rows.slice(hi + 1) : rows, nc = Math.max.apply(null, [1].concat(data.map(function (r) { return r.length; })));
    var st = []; for (var c = 0; c < nc; c++) { var o = { c: c, nameLike: 0, phone: 0, filled: 0 }; data.forEach(function (r) { var v = normCell(r[c]); if (!v) return; o.filled++; if (looksPhone(v)) o.phone++; else if (looksName(v)) o.nameLike++; }); st.push(o); }
    if (!cols.names.length) { var best = st.filter(function (x) { return x.nameLike; }).sort(function (a, b) { return b.nameLike - a.nameLike || a.c - b.c; })[0]; cols.names = [best ? best.c : 0]; }
    if (cols.phone < 0) { var p = st.filter(function (x) { return x.phone && cols.names.indexOf(x.c) < 0 && x.phone >= x.filled * .5; }).sort(function (a, b) { return b.phone - a.phone; })[0]; if (p) cols.phone = p.c; }
    if (cols.note < 0) { var nn = st.filter(function (x) { return x.nameLike && cols.names.indexOf(x.c) < 0 && x.c !== cols.phone; })[0]; if (nn) cols.note = nn.c; }
    var out = [], seen = {};
    data.forEach(function (r) {
      var name = cleanStName(cols.names.map(function (i) { return r[i] || ''; }).filter(Boolean).join(' ')), phone = cols.phone >= 0 ? (phoneDigits(r[cols.phone]) || normCell(r[cols.phone])) : '', note = cols.note >= 0 ? normCell(r[cols.note]) : '';
      if (cols.phone < 0) { var m = name.match(/^(.*?)[\s,;\-–|]*(\+?\d[\d .\-]{7,13}\d)\s*$/); if (m && looksPhone(m[2])) { name = cleanStName(m[1]); phone = phoneDigits(m[2]); } }
      if (!looksName(name)) return; var k = stripVN(name); if (H_SKIP.test(k) || seen[k]) return; seen[k] = 1; out.push({ name: properName(name), phone: phone, note: note });
    });
    return out;
  }
  var pendingImport = [];
  CACT.importSt = function (el) {
    pendingImport = [];
    openModal('impM', 'Nhập danh sách học sinh', '<p class="hint" style="margin-top:0">Dán các dòng copy từ Excel / Google Sheets / Word, hoặc chọn tệp .xlsx / .csv. Tự nhận cột Họ tên, SĐT, Ghi chú; bỏ qua tên trùng.</p>' +
      '<textarea class="ta" id="impTxt" data-bind="impTxt" style="min-height:150px" placeholder="1. Nguyễn Minh Anh   0912345678&#10;2. Trần Gia Bảo   0987654321" autofocus></textarea>' +
      '<div class="row" style="margin-top:8px"><label class="btn sm">' + ic('upload') + 'Chọn tệp Excel / CSV<input type="file" id="impFile" accept=".xlsx,.xls,.csv,.txt" hidden></label><span class="hint" id="impInfo"></span></div><div id="impPrev"></div>',
      '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" id="impGo" data-act="importGo" data-id="' + el.dataset.id + '" disabled>Nhập vào lớp</button>', true);
  };
  function showImport(list, cid) {
    var have = {}; stuOf(cid).forEach(function (s) { have[stripVN(s.name)] = 1; });
    pendingImport = list.filter(function (s) { return !have[stripVN(s.name)]; });
    var dup = list.length - pendingImport.length;
    $('#impPrev').innerHTML = list.length ? '<p class="hint" style="color:#059669;font-weight:700">Nhận được ' + pendingImport.length + ' học sinh mới' + (dup ? ' (bỏ ' + dup + ' tên đã có trong lớp)' : '') + ':</p>' +
      '<div class="tbl-wrap card" style="max-height:220px;overflow:auto;box-shadow:none"><table class="tbl"><thead><tr><th>#</th><th>Họ tên</th><th>SĐT</th><th>Ghi chú</th></tr></thead><tbody>' +
      pendingImport.map(function (r, i) { return '<tr><td class="hint">' + (i + 1) + '</td><td><b>' + esc(r.name) + '</b></td><td>' + esc(r.phone) + '</td><td class="hint">' + esc(r.note) + '</td></tr>'; }).join('') + '</tbody></table></div>'
      : '<p class="hint" style="color:#DB2777">Chưa nhận ra học sinh nào. Mỗi học sinh nên nằm trên một dòng.</p>';
    $('#impGo').disabled = !pendingImport.length;
  }
  CACT.importGo = function (el) {
    pendingImport.forEach(function (s) { R.students.push({ id: 'st_' + uid(), classId: el.dataset.id, name: s.name, phone: s.phone, note: s.note }); });
    persist('room'); closeModal(); toast('Đã thêm ' + pendingImport.length + ' học sinh'); renderPage();
  };
  async function importFile(input) {
    var f = input.files && input.files[0]; if (!f) return;
    try {
      var rows;
      if (/\.(csv|txt)$/i.test(f.name)) rows = textRows(await f.text());
      else { var X = await loadXLSX(), wb = X.read(await f.arrayBuffer(), { type: 'array' }); rows = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' }); }
      $('#impInfo').textContent = f.name; showImport(parseStudents(rows), $('#impGo').dataset.id);
    } catch (e) { toast('Không đọc được tệp này'); }
  }

  /* ----- Tab: Nhật ký (bài đã dạy + việc cần làm của lớp) ----- */
  function logTab(c) {
    var tag = c.name, list = todos().filter(function (t) { return (t.tags || []).some(function (g) { return g.toLowerCase() === tag.toLowerCase(); }) && t.status !== 'done'; }).sort(sortTodos);
    return '<div class="grid g-today"><div>' + classLog(c.name) + '</div><div><section class="card"><div class="card-h"><h2>' + ic('checkSquare') + 'Việc cần làm của lớp</h2></div><div class="card-b">' +
      '<div class="qadd" style="padding:0 0 8px;margin:0;border-bottom:1px dashed var(--line)">' + ic('plus') + '<input data-bind="qaddClass" data-tag="' + esc(tag) + '" placeholder="Thêm việc cho lớp ' + esc(tag) + '… (Enter)"></div>' +
      (list.length ? list.map(function (t) { return todoRow(t, true); }).join('') : '<div class="empty" style="padding:16px">Không có việc nào gắn nhãn #' + esc(tag) + '.</div>') + '</div></section></div></div>';
  }

  /* ============ Ghi chú bài dạy: ghi riêng một chỗ, không phải mở từng buổi ============ */
  function notesArr() { return Object.keys(S.notes || {}).map(function (k) { return S.notes[k]; }).filter(Boolean); }
  function noteClsName(n) { var c = n.classId && classById(n.classId); return c ? c.name : n.cls || ''; }
  function noteMatch(n, cls) {
    if (cls === '_') { if (n.classId && classById(n.classId)) return false; }
    else if (cls && n.classId !== cls) return false;
    var q = stripVN(U.noteQ || '').trim();
    return !q || stripVN([n.title, n.body, noteClsName(n)].join(' ')).indexOf(q) >= 0;
  }
  function sortNotes(a, b) {
    if (!!a.pin !== !!b.pin) return a.pin ? -1 : 1;
    var d = String(b.date || '').localeCompare(String(a.date || '')); if (d) return d;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  }
  function noteCard(n) {
    var cn = noteClsName(n), yr = n.date && fromKey(n.date).getFullYear() !== new Date().getFullYear();
    return '<div class="note-card' + (n.pin ? ' pin' : '') + '" data-act="noteEdit" data-id="' + n.id + '" role="button" tabindex="0">' +
      '<div class="note-h">' + (cn ? clsBadge(cn, true) : '<span class="chip g">Chung</span>') + (n.date ? '<span class="hint">' + esc(fmtDate(n.date, yr)) + '</span>' : '') + '<span class="grow"></span>' +
      '<button class="btn ghost icon sm note-pin' + (n.pin ? ' on' : '') + '" data-act="notePin" data-id="' + n.id + '" title="' + (n.pin ? 'Bỏ ghim' : 'Ghim lên đầu') + '">' + ic('pin') + '</button></div>' +
      (n.title ? '<div class="note-t">' + esc(n.title) + '</div>' : '') +
      (n.body ? '<div class="note-b">' + esc(n.body) + '</div>' : '') + '</div>';
  }
  // Ghi chú cũ đã ghi theo từng tiết / buổi: gom lại để xem một lượt (chỉ đọc, bấm bút để sửa như trước)
  function oldNotes(cls) {
    var c = cls && cls !== '_' ? classById(cls) : null, items = [], q = stripVN(U.noteQ || '').trim();
    if (cls === '_') return items;
    Object.keys(S.days).forEach(function (d) { effSlots(d).forEach(function (x) { if (x.note && (!c || x.cls === c.name)) items.push({ date: d, cls: x.cls, k: 'slot', p: x.p, title: x.lesson, note: x.note }); }); });
    R.sessions.forEach(function (x) { var xc = classById(x.classId); if (x.note && xc && (!c || xc === c)) items.push({ date: x.date, cls: xc.name, k: 'ses', id: x.id, title: x.label, note: x.note }); });
    return items.filter(function (x) { return !q || stripVN([x.title, x.note, x.cls].join(' ')).indexOf(q) >= 0; })
      .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (b.p || 99) - (a.p || 99); });
  }
  function notesBody(cls, fixed) {
    var list = notesArr().filter(function (n) { return noteMatch(n, cls); }).sort(sortNotes), h = '';
    if (list.length) h += '<div class="note-grid">' + list.map(noteCard).join('') + '</div>';
    else h += '<div class="card"><div class="empty">' + ic('note') + (U.noteQ ? 'Không có ghi chú nào khớp “' + esc(U.noteQ) + '”.' : 'Chưa có ghi chú bài dạy nào' + (fixed ? ' cho lớp này' : '') + '. Bấm <b>Ghi chú mới</b> để ghi: dạy đến đâu, cần nhắc lại gì, ý tưởng cho bài sau…') + '</div></div>';
    if (U.notesOld) {
      var old = oldNotes(cls);
      h += '<div class="card" style="margin-top:14px"><div class="card-h"><h2>' + ic('history') + 'Ghi chú cũ theo tiết / buổi<span class="hint" style="font-weight:400">' + old.length + ' ghi chú</span></h2></div><div class="card-b">' +
        (old.length ? old.map(function (x) {
          return '<div class="log-item"><div class="dt"><b>' + esc(fmtDate(x.date)) + '</b>' + (x.k === 'slot' ? 'Tiết ' + x.p : 'Dạy thêm') + ' · ' + fromKey(x.date).getFullYear() + '</div><div>' +
            '<div class="row">' + (fixed ? '' : clsBadge(x.cls, true)) + '<b class="grow">' + esc(x.title || '(chưa ghi bài)') + '</b>' +
            (x.k === 'slot' ? '<button class="btn ghost icon sm" data-act="editSlot" data-date="' + x.date + '" data-p="' + x.p + '">' : '<button class="btn ghost icon sm" data-act="sesModal" data-id="' + x.id + '">') + ic('pencil') + '</button></div>' +
            '<div class="hint" style="color:#7a5a14;margin-top:2px;white-space:pre-wrap">' + ic('note') + ' ' + esc(x.note) + '</div></div></div>';
        }).join('') : '<div class="empty" style="padding:14px">Không có ghi chú cũ nào.</div>') + '</div></div>';
    }
    return h;
  }
  function notesView(cls, fixed) {
    var h = '<div class="card bar note-bar"><div class="row">';
    if (!fixed) {
      var used = {}; notesArr().forEach(function (n) { if (n.classId) used[n.classId] = 1; });
      var chip = function (v, label, t) {
        var on = (U.noteCls || '') === v;
        return '<button class="cls" style="cursor:pointer;border:2px solid ' + (on ? (t ? t.text : 'rgb(var(--p-600))') : 'transparent') + ';background:' + (t ? t.badge : 'rgb(var(--p-50))') + ';color:' + (t ? t.text : 'rgb(var(--p-800))') + '" data-act="noteCls" data-v="' + v + '">' + esc(label) + '</button>';
      };
      h += chip('', 'Tất cả') + chip('_', 'Chung') + sortedClasses().map(function (c) { return chip(c.id, c.name, clsTheme(c)); }).join('');
    }
    h += '</div><div class="row"><label class="search"><span>' + ic('search') + '</span><input class="inp" data-bind="noteQ" value="' + esc(U.noteQ || '') + '" placeholder="Tìm trong ghi chú…"></label>' +
      '<label class="row hint" style="gap:6px;cursor:pointer"><input type="checkbox" data-bind="notesOld"' + (U.notesOld ? ' checked' : '') + '>Xem cả ghi chú cũ theo tiết / buổi</label></div></div>';
    return h + '<div id="notesBody" data-cls="' + esc(cls || '') + '" data-fixed="' + (fixed ? 1 : 0) + '">' + notesBody(cls || '', fixed) + '</div>';
  }
  function pageNotes() {
    if (U.noteCls && U.noteCls !== '_' && !classById(U.noteCls)) U.noteCls = '';
    var n = notesArr().length;
    topbar('Ghi chú bài dạy', n ? n + ' ghi chú · ghi một chỗ, xem lại nhanh' : 'Ghi một chỗ, xem lại nhanh, không cần mở từng buổi',
      '<button class="btn pri" data-act="noteNew" data-cls="' + (U.noteCls && U.noteCls !== '_' ? U.noteCls : '') + '">' + ic('plus') + 'Ghi chú mới</button>');
    $('#page').innerHTML = notesView(U.noteCls || '', false);
  }
  function noteModal(n, clsId) {
    var cur = n ? (n.classId && classById(n.classId) ? n.classId : '') : (clsId || '');
    var opts = '<option value="">Chung (không theo lớp)</option>' + sortedClasses().map(function (c) { return '<option value="' + c.id + '"' + (c.id === cur ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('');
    openModal('noteM', n ? 'Sửa ghi chú bài dạy' : 'Ghi chú bài dạy mới',
      '<div class="row" style="gap:12px;align-items:flex-end"><div class="grow"><label class="lbl mt0">Lớp</label><select class="sel" id="ntCls">' + opts + '</select></div>' +
      '<div style="flex:0 0 160px"><label class="lbl mt0">Ngày</label><input class="inp" type="date" id="ntDate" value="' + esc(n ? n.date || '' : todayKey()) + '"></div></div>' +
      '<label class="lbl">Bài dạy / tiêu đề</label><input class="inp" id="ntTitle" value="' + esc(n ? n.title || '' : '') + '" placeholder="vd. Unit 5 – Reading, Ôn tập cuối kì I">' +
      '<label class="lbl">Ghi chú</label><textarea class="ta" id="ntBody" rows="8" style="min-height:160px" placeholder="vd. Đã dạy đến bài 3, lớp còn yếu phần phát âm /θ/, tuần sau kiểm tra 15 phút…"' + (n ? '' : ' autofocus') + '>' + esc(n ? n.body || '' : '') + '</textarea>' +
      '<label class="row" style="gap:8px;margin-top:10px;cursor:pointer"><input type="checkbox" id="ntPin"' + (n && n.pin ? ' checked' : '') + '>Ghim lên đầu danh sách</label>',
      (n ? '<button class="btn danger left" data-act="noteDel" data-id="' + n.id + '">' + ic('trash') + 'Xoá</button>' : '') +
      '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" data-act="noteSave" data-id="' + (n ? n.id : '') + '">Lưu</button>', true);
    var b = $('#ntBody'); if (b && !n) b.focus();
  }
  CACT.noteNew = function (el) { noteModal(null, el.dataset.cls || (U.page === 'class' ? U.classId : '')); };
  CACT.noteEdit = function (el, e) { if (e && e.target.closest('[data-act="notePin"]')) return; var n = S.notes[el.dataset.id]; if (n) noteModal(n); };
  CACT.noteSave = function (el) {
    var title = $('#ntTitle').value.trim(), body = $('#ntBody').value.replace(/\s+$/, '');
    if (!title && !body.trim()) { toast('Ghi chú đang trống'); $('#ntBody').focus(); return; }
    var id = el.dataset.id || 'nt_' + uid(), old = S.notes[id] || { id: id, createdAt: Date.now() }, cid = $('#ntCls').value, c = classById(cid);
    var n = Object.assign({}, old, { id: id, title: title, body: body, date: $('#ntDate').value || '', classId: c ? c.id : '', cls: c ? c.name : '', pin: $('#ntPin').checked, updatedAt: Date.now() });
    S.notes[id] = n; persist('note', id); closeModal(); renderPage(); toast(el.dataset.id ? 'Đã lưu ghi chú' : 'Đã thêm ghi chú');
  };
  CACT.notePin = function (el, e) { if (e) e.stopPropagation(); var n = S.notes[el.dataset.id]; if (!n) return; n.pin = !n.pin; n.updatedAt = Date.now(); persist('note', n.id); renderPage(); };
  CACT.noteDel = function (el) {
    var id = el.dataset.id, old = clone(S.notes[id]);
    ask('Xoá ghi chú này?', (old.title ? '“' + old.title + '” ' : '') + 'sẽ bị xoá.', 'Xoá', function () {
      delete S.notes[id]; persist('note', id); renderPage();
      toast('Đã xoá ghi chú', function () { S.notes[id] = old; persist('note', id); renderPage(); });
    }, true);
  };
  CACT.noteCls = function (el) { U.noteCls = el.dataset.v; saveUI(); renderPage(); };

  /* ----- Tạo / sửa lớp ----- */
  var formSched = [], formTheme = { key: 'blue', custom: '' };
  function classModal(c) {
    formSched = c ? schedOf(c).map(function (d) { return { dow: d.dow, time: d.time }; }) : [];
    formTheme = { key: c ? c.theme || 'blue' : THEME_KEYS[R.classes.length % 12], custom: c ? c.customColor || '' : '' };
    var body = '<div class="row" style="gap:12px"><div class="grow"><label class="lbl mt0">Tên lớp</label><input class="inp" id="clName" value="' + esc(c ? c.name : '') + '" placeholder="vd. 11A2 hoặc Lớp 9A1 - Luyện thi 10" autofocus></div>' +
      '<div style="width:170px"><label class="lbl mt0">Môn</label><input class="inp" id="clSubj" value="' + esc(c ? c.subject || '' : '') + '" placeholder="vd. Tiếng Anh"></div></div>' +
      '<label class="lbl">Màu lớp</label><div id="clSw">' + swatchHtml() + '</div>' +
      '<label class="lbl">Lịch học trong tuần <span class="hint" style="font-weight:400">— cho lớp dạy thêm; lớp ở trường thì nhập ở Thời khoá biểu</span></label><div id="clDays">' + daysHtml() + '</div>' +
      (fees() ? '<div class="row" style="gap:12px"><div class="grow"><label class="lbl">Học phí buổi thường (đ)</label><input class="inp" type="number" min="0" step="10000" id="clReg" value="' + (c ? c.regularFee || 0 : 0) + '"></div>' +
        '<div class="grow"><label class="lbl">Học phí buổi vàng (đ)</label><input class="inp" type="number" min="0" step="10000" id="clGold" value="' + (c ? c.goldFee || 0 : 0) + '"></div></div><p class="hint">Để 0 nếu lớp không thu học phí (lớp ở trường).</p>' : '');
    openModal('clM', c ? 'Sửa lớp' : 'Tạo lớp mới', body, (c ? '<button class="btn danger left" data-act="classDel" data-id="' + c.id + '">' + ic('trash') + 'Xoá lớp</button>' : '') +
      '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" data-act="classSave" data-id="' + (c ? c.id : '') + '">' + (c ? 'Lưu' : 'Tạo lớp') + '</button>', true);
  }
  function swatchHtml() {
    return '<div class="swatches">' + THEME_KEYS.map(function (k) { var t = CLASS_THEMES[k]; return '<button class="sw' + (!formTheme.custom && formTheme.key === k ? ' on' : '') + '" style="background:' + t.badge + ';border-color:' + t.bg + '" title="' + t.name + '" data-act="clTheme" data-k="' + k + '"><i style="background:' + t.solid + '"></i></button>'; }).join('') +
      '<label class="sw custom' + (formTheme.custom ? ' on' : '') + '" title="Màu tự chọn" style="' + (formTheme.custom ? 'background:' + themeFromHex(formTheme.custom).badge : '') + '">' + ic('palette') + '<input type="color" data-bind="clCustom" value="' + (formTheme.custom || '#3B82F6') + '"></label></div>';
  }
  function daysHtml() {
    return '<div class="days">' + [1, 2, 3, 4, 5, 6, 0].map(function (w) {
      var d = formSched.find(function (x) { return x.dow === w; });
      return '<div class="day' + (d ? ' on' : '') + '"><button data-act="clDay" data-w="' + w + '">' + WDS[w] + '</button>' + (d ? '<input type="time" data-bind="clTime" data-w="' + w + '" value="' + esc(d.time) + '">' : '') + '</div>';
    }).join('') + '</div>' + (formSched.length > 1 ? '<button class="btn sm ghost" data-act="clTimeAll" style="margin-top:6px">Dùng giờ của buổi đầu cho tất cả</button>' : '');
  }
  CACT.classNew = function () { classModal(null); };
  CACT.classEdit = function (el, e) { if (e) e.stopPropagation(); classModal(classById(el.dataset.id)); };
  CACT.clTheme = function (el) { formTheme = { key: el.dataset.k, custom: '' }; $('#clSw').innerHTML = swatchHtml(); };
  CACT.clDay = function (el) {
    var w = +el.dataset.w, i = formSched.findIndex(function (x) { return x.dow === w; });
    if (i >= 0) formSched.splice(i, 1); else formSched.push({ dow: w, time: (formSched[0] || {}).time || '18:00' });
    formSched = normDays(formSched); $('#clDays').innerHTML = daysHtml();
  };
  CACT.clTimeAll = function () { var t = (formSched[0] || {}).time || ''; formSched.forEach(function (d) { d.time = t; }); $('#clDays').innerHTML = daysHtml(); };
  CACT.classSave = function (el) {
    var n = $('#clName').value.trim(); if (!n) { $('#clName').focus(); return; }
    var c = el.dataset.id ? classById(el.dataset.id) : null, other = classByName(n);
    if (other && other !== c) { toast('Đã có lớp tên này'); return; }
    if (!c) { c = { id: 'cls_' + uid(), createdAt: todayKey() }; R.classes.push(c); }
    var old = c.name, oldDays = JSON.stringify(schedOf(c));
    c.name = n; c.subject = $('#clSubj').value.trim(); c.theme = formTheme.key; if (formTheme.custom) c.customColor = formTheme.custom; else delete c.customColor;
    c.scheduleDays = normDays(formSched); delete c.schedule;
    if ($('#clReg')) { c.regularFee = Math.max(0, +$('#clReg').value || 0); c.goldFee = Math.max(0, +$('#clGold').value || 0); }
    if (oldDays !== JSON.stringify(c.scheduleDays)) c.generatedMonths = []; // lịch đổi → tháng này bổ sung lại ngày còn thiếu
    if (old && old !== n) renameClass(old, n);
    persist('room'); closeModal();
    if (!el.dataset.id) openClass(c.id, 'students'); else renderPage();
  };
  CACT.classDel = function (el) {
    var c = classById(el.dataset.id), n = stuOf(c.id).length;
    ask('Xoá lớp ' + c.name + '?', 'Xoá cả ' + n + ' học sinh, điểm danh, học phí, điểm số, nhận xét của lớp. Thời khoá biểu và ghi chép trong sổ tay vẫn giữ nguyên.', 'Xoá lớp', function () {
      var sids = {}; stuOf(c.id).forEach(function (s) { sids[s.id] = 1; }); var ses = {}; sesOf(c.id).forEach(function (s) { ses[s.id] = 1; }); var exs = {}; examsOf(c.id).forEach(function (e) { exs[e.id] = 1; });
      R.classes = R.classes.filter(function (x) { return x !== c; }); R.students = R.students.filter(function (s) { return !sids[s.id]; });
      R.sessions = R.sessions.filter(function (s) { return !ses[s.id]; }); R.exams = R.exams.filter(function (e) { return !exs[e.id]; });
      R.penalties = R.penalties.filter(function (p) { return p.classId !== c.id; });
      ['attendance', 'scores', 'payments'].forEach(function (k) { Object.keys(R[k]).forEach(function (key) { if (sids[key.split('_').slice(0, 2).join('_')] || sids[key]) delete R[k][key]; }); });
      Object.keys(R.progress).forEach(function (k) { if (sids[k]) delete R.progress[k]; });
      persist('room'); go('classes'); toast('Đã xoá lớp ' + c.name);
    }, true);
  };
  function renameClass(oldN, newN) {
    var tt = S.settings.timetable || {}, chS = false;
    Object.keys(tt).forEach(function (w) { Object.keys(tt[w]).forEach(function (p) { if (tt[w][p].cls === oldN) { tt[w][p].cls = newN; chS = true; } }); });
    if (chS) persist('settings');
    Object.keys(S.days).forEach(function (d) {
      var sl = (S.days[d] || {}).slots || {}, ch = false;
      Object.keys(sl).forEach(function (p) { if (sl[p].cls === oldN) { sl[p].cls = newN; ch = true; } });
      if (ch) persist('day', d);
    });
    todos().forEach(function (t) { var i = (t.tags || []).indexOf(oldN); if (i >= 0) { t.tags[i] = newN; saveTodo(t); } });
    if (U.logClass === oldN) U.logClass = newN;
  }
  CACT.openClass = function (el, e) { if (e && e.target.closest('[data-act="classEdit"]')) return; closeModal(); closePop(); openClass(el.dataset.id, el.dataset.tab); };
  CACT.classTab = function (el) { U.classTab = el.dataset.v; saveUI(); history.replaceState(null, '', hashFor()); renderPage(); };
  CACT.importOld = async function (el) {
    if (!isAdmin()) return;
    el.disabled = true; var t0 = el.innerHTML; el.textContent = 'Đang tải dữ liệu cũ…';
    try {
      var src = await fetchOldRoom(), n = mergeRoom(src);
      persist('room'); renderPage();
      toast(n.classes || n.students ? 'Đã nhập ' + n.classes + ' lớp, ' + n.students + ' học sinh từ web lớp học cũ' : 'Không có gì mới — dữ liệu cũ đã có đủ ở đây');
    } catch (e) { console.error(e); toast('Không lấy được dữ liệu từ web lớp học cũ (kiểm tra mạng).'); el.disabled = false; el.innerHTML = t0; }
  };

  /* Quản lý đơn vị xuất phiếu (Cài đặt) */
  function orgList() {
    return orgs().map(function (o) {
      return '<div class="org-row"><img src="' + esc(orgLogoSrc(o)) + '" alt=""><div class="grow"><b>' + esc(o.name) + '</b><div class="hint">' + esc(o.sub || '') + (o.match ? ' · tự chọn cho lớp có “' + esc(o.match) + '”' : '') + '</div></div>' +
        '<i class="dot big" style="background:' + esc(o.color || '#2563EB') + '"></i><button class="btn sm" data-act="orgEdit" data-id="' + o.id + '">' + ic('pencil') + 'Sửa</button></div>';
    }).join('') + '<button class="btn sm soft" data-act="orgEdit" style="margin-top:8px">' + ic('plus') + 'Thêm đơn vị (trường / trung tâm)</button>';
  }
  var orgLogoDraft = null;
  CACT.orgEdit = function (el) {
    var o = el.dataset.id ? orgs().find(function (x) { return x.id === el.dataset.id; }) : { name: '', sub: '', logo: '', color: '#3F7D20', accent: '', sign: 'XÁC NHẬN CỦA NHÀ TRƯỜNG', match: '' };
    orgLogoDraft = o.logo || '';
    openModal('orgM', el.dataset.id ? 'Sửa đơn vị' : 'Thêm đơn vị', '<div class="org-logo"><img id="orgImg" src="' + esc(orgLogoSrc({ logo: orgLogoDraft })) + '" alt=""><div><label class="btn sm">' + ic('upload') + 'Tải logo lên<input type="file" id="orgFile" accept="image/*" hidden></label>' +
      '<p class="hint">Ảnh PNG/JPG, nên là logo nền trắng hoặc trong suốt.</p></div></div>' +
      '<label class="lbl">Tên đơn vị (dòng to nhất)</label><input class="inp" id="orgName" value="' + esc(o.name) + '" placeholder="vd. TRƯỜNG PHỔ THÔNG PHÙNG HƯNG" autofocus>' +
      '<label class="lbl">Dòng phụ</label><input class="inp" id="orgSub" value="' + esc(o.sub || '') + '" placeholder="vd. TH – THCS – THPT">' +
      '<div class="row" style="gap:12px"><div class="grow"><label class="lbl">Nhãn ô ký bên trái</label><input class="inp" id="orgSign" value="' + esc(o.sign || '') + '"></div>' +
      '<div style="width:110px"><label class="lbl">Màu chính</label><input type="color" class="inp" id="orgColor" value="' + esc(o.color || '#2563EB') + '" style="height:40px;padding:3px"></div>' +
      '<div style="width:110px"><label class="lbl">Màu viền</label><input type="color" class="inp" id="orgAccent" value="' + esc(o.accent || mixHex(o.color || '#2563EB', '#FFFFFF', .45)) + '" style="height:40px;padding:3px"></div></div>' +
      '<label class="lbl">Tự chọn đơn vị này cho lớp có tên chứa</label><input class="inp" id="orgMatch" value="' + esc(o.match || '') + '" placeholder="vd. PHS">',
      (el.dataset.id && orgs().length > 1 ? '<button class="btn danger left" data-act="orgDel" data-id="' + el.dataset.id + '">' + ic('trash') + 'Xoá</button>' : '') +
      '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" data-act="orgSave" data-id="' + (el.dataset.id || '') + '">Lưu</button>');
  };
  function orgFile(input) {
    var f = input.files && input.files[0]; if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      var img = new Image();
      img.onload = function () {
        var k = Math.min(1, 320 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        orgLogoDraft = cv.toDataURL('image/png'); $('#orgImg').src = orgLogoDraft;
      };
      img.src = rd.result;
    };
    rd.readAsDataURL(f);
  }
  CACT.orgSave = function (el) {
    var n = $('#orgName').value.trim(); if (!n) { $('#orgName').focus(); return; }
    var list = ensureOrgs(), o = el.dataset.id ? list.find(function (x) { return x.id === el.dataset.id; }) : null;
    if (!o) { o = { id: 'org_' + uid() }; list.push(o); }
    Object.assign(o, { name: n, sub: $('#orgSub').value.trim(), sign: $('#orgSign').value.trim(), color: $('#orgColor').value, accent: $('#orgAccent').value, match: $('#orgMatch').value.trim(), logo: orgLogoDraft || 'whale' });
    persist('room'); closeModal(); renderPage(); toast('Đã lưu đơn vị ' + n);
  };
  CACT.orgDel = function (el) {
    var id = el.dataset.id;
    ask('Xoá đơn vị này?', 'Các lớp đang dùng sẽ tự chuyển sang đơn vị khác.', 'Xoá', function () {
      R.settings.orgs = ensureOrgs().filter(function (x) { return x.id !== id; }); R.classes.forEach(function (c) { if (c.org === id) delete c.org; });
      persist('room'); renderPage();
    }, true);
  };

  /* ----- Sắp xếp danh sách & chuẩn hoá tên ----- */
  function sortSeg() {
    var az = R.settings.stuSort === 'az';
    return '<div class="seg sm" title="Áp dụng cho mọi lớp: danh sách, điểm danh, bảng điểm, nhận xét và file Excel xuất ra">' +
      '<button class="' + (az ? '' : 'on') + '" data-act="stuSort" data-v="added">Thứ tự nhập</button><button class="' + (az ? 'on' : '') + '" data-act="stuSort" data-v="az">A → Z theo tên</button></div>';
  }
  CACT.stuSort = function (el) {
    R.settings.stuSort = el.dataset.v === 'az' ? 'az' : 'added';
    if (isAdmin()) persist('room'); else saveUI();
    renderPage(); toast(R.settings.stuSort === 'az' ? 'Đã xếp học sinh A → Z theo tên' : 'Đã xếp theo thứ tự nhập');
  };
  CACT.fixNames = function (el) {
    var n = 0; R.students.forEach(function (s) { if (s.classId !== el.dataset.id) return; var p = properName(s.name); if (p && p !== s.name) { s.name = p; n++; } });
    persist('room'); renderPage(); toast('Đã chuẩn hoá ' + n + ' tên');
  };
  /* ============ Nộp bài: nhập file Excel (Azota, Google Forms, LMS…), hạn nộp, đánh dấu muộn ============ */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function isoLocal(y, mo, d, h, mi, s) { return y + '-' + pad2(mo) + '-' + pad2(d) + 'T' + pad2(h || 0) + ':' + pad2(mi || 0) + ':' + pad2(s || 0); }
  /* Đọc thời điểm trong một ô: số ngày kiểu Excel, Date, hoặc chuỗi (10/12/2026 14:05, 2026-12-10 14:05:33, 2:05 PM 10/12/2026…) */
  function cellTime(v) {
    if (v == null || v === '') return '';
    if (v instanceof Date && !isNaN(v)) return isoLocal(v.getFullYear(), v.getMonth() + 1, v.getDate(), v.getHours(), v.getMinutes(), v.getSeconds());
    if (typeof v === 'number') {
      if (v < 20000 || v > 80000) return '';
      var d = new Date(Math.round((v - 25569) * 864e5));
      return isoLocal(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
    }
    var t = String(v).trim(), m = t.match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/), Y, Mo, D, h = 0, mi = 0, s = 0;
    if (m) { Y = +m[1]; Mo = +m[2]; D = +m[3]; if (m[4] != null) { h = +m[4]; mi = +m[5]; s = +(m[6] || 0); } }
    else {
      var dm = t.match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/); if (!dm) return '';
      var a = +dm[1], b = +dm[2]; Y = +dm[3]; if (Y < 100) Y += 2000;
      if (a > 12) { D = a; Mo = b; } else if (b > 12) { Mo = a; D = b; } else { D = a; Mo = b; }
      var tm = t.replace(dm[0], ' ').match(/(\d{1,2})[:h](\d{2})(?::(\d{2}))?\s*(AM|PM|SA|CH|sáng|chiều|tối)?/i);
      if (tm) { h = +tm[1]; mi = +tm[2]; s = +(tm[3] || 0); var ap = (tm[4] || '').toLowerCase(); if (/pm|ch|chiều|tối/.test(ap) && h < 12) h += 12; if (/am|sa|sáng/.test(ap) && h === 12) h = 0; }
    }
    if (!(Mo >= 1 && Mo <= 12 && D >= 1 && D <= 31 && h < 24 && mi < 60)) return '';
    return isoLocal(Y, Mo, D, h, mi, s);
  }
  /* Thời gian làm bài → số phút */
  function cellDur(v, head) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') { if (v > 0 && v < 1) return Math.round(v * 1440 * 10) / 10; return /giay|sec/.test(head || '') ? Math.round(v / 6) / 10 : v; }
    var t = stripVN(v), p = t.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
    if (p) return p[3] != null ? (+p[1]) * 60 + (+p[2]) + (+p[3]) / 60 : (+p[1]) + (+p[2]) / 60;
    var h = t.match(/(\d+(?:[.,]\d+)?)\s*(gio|tieng|h\b|hour|hr)/), mi = t.match(/(\d+(?:[.,]\d+)?)\s*(phut|p\b|m\b|min)/), s = t.match(/(\d+)\s*(giay|s\b|sec)/);
    if (h || mi || s) return (h ? parseFloat(h[1].replace(',', '.')) * 60 : 0) + (mi ? parseFloat(mi[1].replace(',', '.')) : 0) + (s ? +s[1] / 60 : 0);
    var n = parseFloat(t.replace(',', '.')); return isNaN(n) ? null : n;
  }
  function cellScore(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return v >= 0 && v <= 10 ? Math.round(v * 100) / 100 : null;
    var t = String(v).replace(/\s/g, '').replace(',', '.'), f = t.match(/^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/), pc = t.match(/^(\d+(?:\.\d+)?)%$/), n;
    if (f) n = +f[1] / +f[2] * 10; else if (pc) n = +pc[1] / 10; else n = parseFloat(t);
    return isNaN(n) || n < 0 || n > 10 ? null : Math.round(n * 100) / 100;
  }
  function fmtDur(min) {
    if (min == null || isNaN(min)) return '';
    var s = Math.round(min * 60), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60;
    return h ? h + ' giờ ' + (m ? m + ' phút' : '') : m ? m + ' phút' + (ss && m < 10 ? ' ' + ss + ' giây' : '') : ss + ' giây';
  }
  function fmtLate(min) {
    if (min < 60) return Math.max(1, Math.round(min)) + ' phút';
    if (min < 1440) { var h = Math.floor(min / 60), m = Math.round(min % 60); return h + ' giờ' + (m ? ' ' + m + ' phút' : ''); }
    var d = Math.floor(min / 1440), hh = Math.round(min % 1440 / 60); return d + ' ngày' + (hh ? ' ' + hh + ' giờ' : '');
  }
  function tsDate(iso) { var m = String(iso || '').match(/(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/); return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) : null; }
  function fmtTs(iso, withYear) { var m = String(iso || '').match(/(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/); return m ? m[4] + ':' + m[5] + ' ' + m[3] + '/' + m[2] + (withYear ? '/' + m[1] : '') : ''; }
  /* Tình trạng nộp bài của một học sinh với một bài */
  function subInfo(sid, ex) {
    var s = (R.subs || {})[sid + '_' + ex.id], o = { has: !!s, at: s && s.at || '', dur: s ? s.dur : null, note: s && s.note || '', status: '', lateMin: 0 };
    if (s && s.at && ex.deadline) {
      var a = tsDate(s.at), d = tsDate(ex.deadline.length === 16 ? ex.deadline + ':59' : ex.deadline);
      if (a && d) { o.lateMin = (a - d) / 60000; o.status = o.lateMin > 0 ? 'late' : 'ontime'; }
    } else if (s) o.status = 'done';
    else if (ex.deadline) o.status = 'missing';
    return o;
  }
  function subLabel(o) { return o.status === 'late' ? 'Muộn ' + fmtLate(o.lateMin) : o.status === 'ontime' ? 'Đúng hạn' : o.status === 'done' ? 'Đã nộp' : o.status === 'missing' ? 'Chưa nộp' : ''; }
  function examSubStats(ex, sts) {
    var n = 0, late = 0, miss = 0; sts.forEach(function (st) { var o = subInfo(st.id, ex); if (o.has) n++; if (o.status === 'late') late++; if (o.status === 'missing') miss++; });
    return { n: n, late: late, miss: miss, any: n > 0 || !!ex.deadline };
  }
  /* Ô điểm trong Bảng điểm: dòng nhỏ báo giờ nộp / muộn */
  function subCell(st, ex) {
    var o = subInfo(st.id, ex); if (!o.status) return '';
    var tip = [subLabel(o), o.at ? 'Nộp lúc ' + fmtTs(o.at, true) : '', o.dur != null ? 'Làm bài ' + fmtDur(o.dur) : '', o.note ? 'Nhận xét: ' + o.note : ''].filter(Boolean).join('\n');
    return '<span class="sub-st ' + o.status + '" title="' + esc(tip) + '">' + (o.status === 'missing' ? 'Chưa nộp' : (o.status === 'late' ? '⚠ ' : '') + fmtTs(o.at)) + (o.note ? ' 💬' : '') + '</span>';
  }

  /* ----- Hạn nộp của một bài ----- */
  CACT.exDeadline = function (el) {
    var ex = R.exams.find(function (x) { return x.id === el.dataset.id; }); if (!ex) return;
    openModal('dlM', 'Hạn nộp · ' + esc(ex.name), '<label class="lbl mt0">Hạn nộp bài</label><input class="inp" type="datetime-local" id="dlVal" value="' + esc((ex.deadline || '').slice(0, 16)) + '">' +
      '<p class="hint">Bài nộp sau thời điểm này sẽ được đánh dấu <b style="color:#DB2777">Muộn</b>. Học sinh chưa có trong file nộp bài sẽ hiện <b>Chưa nộp</b>.</p>',
      (ex.deadline ? '<button class="btn left danger-t" data-act="dlSave" data-id="' + ex.id + '" data-clear="1">Bỏ hạn nộp</button>' : '') + '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" data-act="dlSave" data-id="' + ex.id + '">Lưu</button>');
  };
  CACT.dlSave = function (el) {
    var ex = R.exams.find(function (x) { return x.id === el.dataset.id; }), v = el.dataset.clear ? '' : $('#dlVal').value;
    if (v) ex.deadline = v; else delete ex.deadline;
    persist('room'); closeModal(); renderPage();
  };

  /* ----- Nhập file kết quả nộp bài ----- */
  var SUB_FIELDS = [
    ['name', 'Họ tên học sinh', true],
    ['at', 'Thời gian nộp', true],
    ['dur', 'Thời gian làm bài'],
    ['start', 'Bắt đầu làm (để tự tính thời gian làm)'],
    ['score', 'Điểm'],
    ['note', 'Nhận xét']
  ];
  var SUB_RX = {
    dur: /thoi gian lam|lam bai trong|thoi gian thuc hien|time spent|time taken|duration|thoi luong|so phut/,
    at: /thoi gian nop|nop luc|nop bai luc|ngay nop|gio nop|thoi diem nop|dau thoi gian|timestamp|submitted|submission|hoan thanh luc|thoi gian hoan thanh|thoi gian ket thuc|ket thuc luc|end time|completed|finish|nop bai$/,
    start: /bat dau|start|thoi gian vao/,
    score: /^diem( so| bai| thi| tong)?$|^diem\b(?!.*danh)|score|grade|points|ket qua|tong diem/,
    note: /nhan xet|comment|feedback|loi phe|ghi chu|danh gia/,
    name: /^(ho\s*(va\s*)?ten|ho ten|ten hoc sinh|hoc sinh|ten hs|ho ten hs|full ?name|name|student( name)?|ten thi sinh|thi sinh)$|ho va ten|ho ten|ten hoc sinh|ten thi sinh/
  };
  var SI = null;
  function siDetect(rows) {
    var best = { hi: -1, map: {}, sc: 0 };
    for (var i = 0; i < Math.min(rows.length, 15); i++) {
      var h = rows[i].map(function (c) { return stripVN(c instanceof Date ? '' : c); }), map = {}, used = {}, sc = 0;
      ['dur', 'at', 'start', 'score', 'note', 'name'].forEach(function (f) {
        var j = h.findIndex(function (c, x) { return c && !used[x] && SUB_RX[f].test(c); }); if (j >= 0) { map[f] = j; used[j] = 1; sc++; }
      });
      var ho = h.findIndex(function (c, x) { return !used[x] && /^(ho|ho dem|ho lot|ho va ten dem)$/.test(c); }), te = h.findIndex(function (c, x) { return !used[x] && c === 'ten'; });
      if (map.name == null && ho >= 0 && te >= 0) { map.name = ho; map.name2 = te; sc++; }
      if (map.name != null && sc > best.sc) best = { hi: i, map: map, sc: sc };
    }
    var data = rows.slice(best.hi + 1), nc = Math.max.apply(null, [1].concat(data.map(function (r) { return r.length; })));
    var stat = function (fn) { var out = []; for (var c = 0; c < nc; c++) { var k = 0, f = 0; data.forEach(function (r) { var v = r[c]; if (v === '' || v == null) return; f++; if (fn(v)) k++; }); out.push(f ? k / f : 0); } return out; };
    var taken = function (c) { return Object.keys(best.map).some(function (k) { return best.map[k] === c; }); };
    if (best.map.name == null) { var nl = stat(function (v) { return typeof v === 'string' && looksName(v) && !cellTime(v); }); var bn = nl.indexOf(Math.max.apply(null, nl)); if (nl[bn] > .5) best.map.name = bn; }
    if (best.map.at == null) { var tl = stat(function (v) { return !!cellTime(v) && (typeof v === 'number' || /:/.test(String(v))); }); for (var c = 0; c < nc; c++) if (tl[c] > .6 && !taken(c)) { best.map.at = c; break; } }
    return best;
  }
  function siHeads() { var h = SI.hi >= 0 ? SI.rows[SI.hi] : []; var nc = Math.max.apply(null, [1].concat(SI.rows.map(function (r) { return r.length; }))), out = []; for (var c = 0; c < nc; c++) out.push(normCell(h[c] instanceof Date ? '' : h[c]) || 'Cột ' + String.fromCharCode(65 + (c % 26))); return out; }
  function siMatch(name, sts) {
    var k = stripVN(cleanStName(name)); if (!k) return '';
    var ex = sts.filter(function (s) { return stripVN(s.name) === k; }); if (ex.length === 1) return ex[0].id;
    var tk = k.split(' '), sub = sts.filter(function (s) { var st = stripVN(s.name).split(' '); return tk.length >= 2 && (tk.every(function (t) { return st.indexOf(t) >= 0; }) || st.every(function (t) { return tk.indexOf(t) >= 0; })); });
    if (sub.length === 1) return sub[0].id;
    var given = sts.filter(function (s) { var st = stripVN(s.name).split(' '); return st[st.length - 1] === tk[tk.length - 1] && tk.length > 1 && st.some(function (t, i) { return i < st.length - 1 && tk.indexOf(t) >= 0; }); });
    return given.length === 1 ? given[0].id : '';
  }
  function siRows() {
    var m = SI.map, sts = stuOf(SI.cid), heads = siHeads(), out = [];
    SI.rows.slice(SI.hi + 1).forEach(function (r, i) {
      var name = m.name != null ? normCell(r[m.name]) + (m.name2 != null ? ' ' + normCell(r[m.name2]) : '') : '';
      name = name.trim(); if (!name || !looksName(name)) return;
      var at = m.at != null ? cellTime(r[m.at]) : '', st = m.start != null ? cellTime(r[m.start]) : '';
      var dur = m.dur != null ? cellDur(r[m.dur], stripVN(heads[m.dur])) : null;
      if (dur == null && at && st) { var a = tsDate(at), b = tsDate(st); if (a && b && a > b) dur = Math.round((a - b) / 600) / 100; }
      var key = 'r' + i, sid = SI.pick[key] != null ? SI.pick[key] : siMatch(name, sts);
      out.push({ key: key, name: name, sid: sid, at: at, start: st, dur: dur, score: m.score != null ? cellScore(r[m.score]) : null, rawScore: m.score != null ? normCell(r[m.score]) : '', note: m.note != null ? normCell(r[m.note]) : '' });
    });
    // Một học sinh nộp nhiều lần → lấy lần nộp cuối cùng
    var last = {}; out.forEach(function (x) { if (!x.sid) return; var p = last[x.sid]; if (!p || (x.at || '') >= (p.at || '')) last[x.sid] = x; });
    out.forEach(function (x) { x.dup = x.sid && last[x.sid] !== x; });
    return out;
  }
  function siStatus(x) {
    if (!x.at) return { cls: 'none', t: 'Không đọc được giờ nộp' };
    if (!SI.deadline) return { cls: 'done', t: 'Đã nộp' };
    var d = tsDate(SI.deadline + ':59'), a = tsDate(x.at), late = (a - d) / 60000;
    return late > 0 ? { cls: 'late', t: 'Muộn ' + fmtLate(late) } : { cls: 'ontime', t: 'Đúng hạn' };
  }
  function siPreview() {
    var list = siRows(), sts = stuOf(SI.cid), got = {}, late = 0, nomatch = 0;
    list.forEach(function (x) { if (x.sid && !x.dup) { got[x.sid] = 1; if (siStatus(x).cls === 'late') late++; } if (!x.sid) nomatch++; });
    var miss = sts.filter(function (s) { return !got[s.id]; });
    var opt = function (sel) { return '<option value="">— Không khớp, bỏ qua —</option>' + sts.map(function (s) { return '<option value="' + s.id + '"' + (s.id === sel ? ' selected' : '') + '>' + esc(s.name) + '</option>'; }).join(''); };
    var h = '<div class="si-sum"><span class="ok">' + Object.keys(got).length + ' bài khớp</span>' + (SI.deadline ? '<span class="late">' + late + ' nộp muộn</span>' : '') + '<span class="miss">' + miss.length + ' chưa nộp</span>' + (nomatch ? '<span class="warn">' + nomatch + ' tên chưa khớp — chọn ở cột "Học sinh trong lớp"</span>' : '') + '</div>';
    h += '<div class="tbl-wrap card si-tbl"><table class="tbl"><thead><tr><th>#</th><th>Tên trong file</th><th>Học sinh trong lớp</th><th>Nộp lúc</th><th>Làm trong</th>' + (SI.map.score != null ? '<th class="c">Điểm</th>' : '') + '<th>Tình trạng</th>' + (SI.map.note != null ? '<th>Nhận xét</th>' : '') + '</tr></thead><tbody>' +
      list.map(function (x, i) {
        var s = siStatus(x);
        return '<tr class="' + (x.dup ? 'si-dup' : '') + '"><td class="hint">' + (i + 1) + '</td><td><b>' + esc(x.name) + '</b></td><td><select class="sel sm' + (x.sid ? '' : ' si-bad') + '" data-bind="siPick" data-k="' + x.key + '">' + opt(x.sid) + '</select></td>' +
          '<td>' + (x.at ? fmtTs(x.at, true) : '<span class="hint">–</span>') + '</td><td>' + (x.dur != null ? fmtDur(x.dur) : '<span class="hint">–</span>') + '</td>' +
          (SI.map.score != null ? '<td class="c"><b>' + (x.score != null ? x.score : '<span class="hint">' + esc(x.rawScore || '–') + '</span>') + '</b></td>' : '') +
          '<td>' + (x.dup ? '<span class="hint">Lần nộp trước (bỏ qua)</span>' : '<span class="sub-st ' + s.cls + '">' + s.t + '</span>') + '</td>' + (SI.map.note != null ? '<td class="hint si-note">' + esc(x.note) + '</td>' : '') + '</tr>';
      }).join('') + '</tbody></table></div>';
    if (miss.length) h += '<p class="hint"><b>Chưa nộp (' + miss.length + '):</b> ' + miss.map(function (s) { return esc(s.name); }).join(', ') + '</p>';
    $('#siPrev').innerHTML = h;
    $('#siGo').disabled = !Object.keys(got).length;
  }
  function siForm() {
    var heads = siHeads(), ex = examsOf(SI.cid);
    var sel = function (f) { return '<select class="sel sm" data-bind="siMap" data-f="' + f + '"><option value="">— Không có —</option>' + heads.map(function (hd, i) { return '<option value="' + i + '"' + (SI.map[f] === i ? ' selected' : '') + '>' + esc(hd) + '</option>'; }).join('') + '</select>'; };
    return '<div class="si-grid">' +
      '<div><div class="sec-t">1. Cột trong file</div><div class="si-map">' + SUB_FIELDS.map(function (f) { return '<label>' + f[1] + (f[2] ? ' <span style="color:#DB2777">*</span>' : '') + '</label>' + sel(f[0]); }).join('') + '</div></div>' +
      '<div><div class="sec-t">2. Lưu vào cột điểm / bài</div><select class="sel" id="siEx" data-bind="siEx"><option value="__new">＋ Tạo bài mới</option>' + ex.map(function (e) { return '<option value="' + e.id + '"' + (SI.exId === e.id ? ' selected' : '') + '>' + esc(e.name) + ' · ' + dd(e.date) + '</option>'; }).join('') + '</select>' +
      '<div id="siNew"' + (SI.exId === '__new' ? '' : ' hidden') + '><div class="row" style="gap:8px;margin-top:8px"><input class="inp grow" id="siExName" value="' + esc(SI.exName) + '" placeholder="Tên bài, vd. Bài tập Unit 5"><input class="inp" type="date" id="siExDate" value="' + esc(SI.exDate) + '" style="width:150px"></div></div>' +
      '<div class="sec-t" style="margin-top:14px">3. Hạn nộp bài là khi nào?</div><input class="inp" type="datetime-local" id="siDl" data-bind="siDl" value="' + esc(SI.deadline) + '">' +
      '<p class="hint" style="margin:6px 0 0">Nộp sau giờ này sẽ bị đánh dấu <b style="color:#DB2777">Muộn</b>. Để trống nếu bài không có hạn.</p>' +
      (SI.map.score != null ? '<label class="row" style="gap:6px;margin-top:10px"><input type="checkbox" id="siScore" checked> Ghi điểm trong file vào cột điểm</label>' : '') + '</div></div>' +
      '<div id="siPrev"></div>';
  }
  CACT.subImport = function (el) {
    var cid = el.dataset.id;
    openModal('siM', 'Nhập kết quả nộp bài', '<p class="hint" style="margin-top:0">Chọn file Excel / CSV xuất từ Azota, Google Forms, Quizizz, Classroom… Web tự nhận cột Họ tên, Thời gian nộp, Thời gian làm, Điểm, Nhận xét; sau đó hỏi hạn nộp để đánh dấu ai nộp muộn.</p>' +
      '<label class="btn pri">' + ic('upload') + 'Chọn file kết quả<input type="file" id="siFile" data-id="' + cid + '" accept=".xlsx,.xls,.csv,.txt" hidden></label> <span class="hint" id="siInfo"></span><div id="siBody"></div>',
      '<button class="btn" data-act="closeModal">Huỷ</button><button class="btn pri" id="siGo" data-act="subSave" disabled>Lưu kết quả</button>', true);
    var m = $('#siM .modal'); if (m) m.classList.add('si-modal');
  };
  async function subFile(input) {
    var f = input.files && input.files[0]; if (!f) return;
    var cid = input.dataset.id, rows;
    $('#siInfo').textContent = 'Đang đọc ' + f.name + '…';
    try {
      if (/\.(csv|txt)$/i.test(f.name)) rows = textRows(await f.text());
      else { var X = await loadXLSX(), wb = X.read(await f.arrayBuffer(), { type: 'array' }); rows = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' }); }
    } catch (e) { $('#siInfo').textContent = ''; toast('Không đọc được file này'); return; }
    rows = rows.filter(function (r) { return r.some(function (c) { return c !== '' && c != null; }); });
    var det = siDetect(rows), base = f.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
    var exist = examsOf(cid).find(function (e) { return stripVN(e.name) === stripVN(base); });
    SI = { cid: cid, rows: rows, hi: det.hi, map: det.map, pick: {}, exId: exist ? exist.id : '__new', exName: base.slice(0, 60), exDate: todayKey(), deadline: exist && exist.deadline ? exist.deadline.slice(0, 16) : todayKey() + 'T23:59' };
    $('#siInfo').textContent = f.name + ' · ' + Math.max(0, rows.length - det.hi - 1) + ' dòng';
    $('#siBody').innerHTML = siForm(); siPreview();
    if (SI.map.name == null || SI.map.at == null) toast('Chưa nhận ra cột ' + (SI.map.name == null ? 'Họ tên' : 'Thời gian nộp') + ', chọn giúp ở mục 1 nhé');
  }
  function siBind(key, el) {
    if (!SI) return false;
    if (key === 'siMap') { var v = el.value === '' ? null : +el.value; if (v == null) delete SI.map[el.dataset.f]; else SI.map[el.dataset.f] = v; if (el.dataset.f === 'name') delete SI.map.name2; SI.pick = {}; var keep = $('#siDl').value; $('#siBody').innerHTML = siForm(); $('#siDl').value = keep; siPreview(); return true; }
    if (key === 'siEx') { SI.exId = el.value; $('#siNew').hidden = el.value !== '__new'; var e = R.exams.find(function (x) { return x.id === el.value; }); if (e && e.deadline) { SI.deadline = e.deadline.slice(0, 16); $('#siDl').value = SI.deadline; siPreview(); } return true; }
    if (key === 'siDl') { SI.deadline = el.value; siPreview(); return true; }
    if (key === 'siPick') { SI.pick[el.dataset.k] = el.value; siPreview(); return true; }
    return false;
  }
  CACT.subSave = function () {
    if (!SI) return;
    var ex;
    if (SI.exId === '__new') {
      var n = ($('#siExName').value || '').trim(); if (!n) { $('#siExName').focus(); toast('Đặt tên cho bài nhé'); return; }
      ex = { id: 'ex_' + uid(), classId: SI.cid, name: n, date: $('#siExDate').value || todayKey(), weight: 1 }; R.exams.push(ex);
    } else ex = R.exams.find(function (x) { return x.id === SI.exId; });
    if (!ex) return;
    SI.deadline = $('#siDl').value; if (SI.deadline) ex.deadline = SI.deadline; else delete ex.deadline;
    R.subs = R.subs || {};
    Object.keys(R.subs).forEach(function (k) { if (k.slice(-ex.id.length - 1) === '_' + ex.id) delete R.subs[k]; });
    var wScore = $('#siScore') && $('#siScore').checked, n2 = 0, late = 0;
    siRows().forEach(function (x) {
      if (!x.sid || x.dup) return;
      var o = {}; if (x.at) o.at = x.at; if (x.dur != null) o.dur = Math.round(x.dur * 100) / 100; if (x.note) o.note = x.note;
      R.subs[x.sid + '_' + ex.id] = o; n2++;
      if (wScore && x.score != null) R.scores[x.sid + '_' + ex.id] = x.score;
      if (subInfo(x.sid, ex).status === 'late') late++;
    });
    var miss = stuOf(SI.cid).length - n2;
    persist('room'); closeModal(); SI = null; U.classTab = 'exams'; renderPage();
    toast('Đã lưu ' + n2 + ' bài' + (ex.deadline ? ' · ' + late + ' muộn' : '') + (miss > 0 ? ' · ' + miss + ' chưa nộp' : ''));
  };
  /* ============================ Trang: Cài đặt ============================ */
  function themePicker() {
    var A = window.AppTheme, cur = A.load(), pr = A.presets;
    var h = '<div class="themes">' + Object.keys(pr).map(function (id) {
      var sw = A.presetSwatches(id);
      return '<button class="theme-opt' + (cur.preset === id ? ' on' : '') + '" data-act="themePick" data-id="' + id + '"><span class="sws">' + sw.map(function (c) { return '<i style="background:' + c + '"></i>'; }).join('') + '</span><b>' + esc(pr[id].vi) + '</b></button>';
    }).join('') + '</div>';
    var cu = cur.custom || { p: '#8bbfe0', a: '#f2a7c3', t: '#94d6b4' };
    h += '<div class="sec-t">Tự phối màu ' + (!cur.preset ? '<span class="chip">đang dùng</span>' : '') + '</div><div class="custom-cols">' +
      '<label>Màu chính<input type="color" data-bind="themeCustom" data-r="p" value="' + cu.p + '"></label>' +
      '<label>Màu nhấn<input type="color" data-bind="themeCustom" data-r="a" value="' + cu.a + '"></label>' +
      '<label>Màu phụ<input type="color" data-bind="themeCustom" data-r="t" value="' + cu.t + '"></label></div>' +
      '<p class="hint">Màu nào chọn cũng được tự làm dịu thành tông pastel. Logo cá voi đổi màu theo.</p>';
    return h;
  }
  var RULES = "rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    function isAdmin() { return request.auth != null && request.auth.token.email == 'dungchu@dungchuday.app'; }\n    function isMember() { return isAdmin() || (request.auth != null && request.auth.token.email == 'guest@dungchuday.app'); }\n    match /dcd_items/{id}  { allow read: if isMember(); allow write: if isAdmin(); }\n    match /dcd_chunks/{id} { allow read: if isMember(); allow write: if isAdmin(); }\n    match /dcd_public/{id} { allow read: if true; allow write: if isAdmin(); }\n    // Dungchu: sổ tay riêng (chỉ admin) + lớp học (khách xem được, chỉ admin sửa)\n    match /gvn/{doc=**} { allow read, write: if isAdmin(); }\n    match /gvn_pub/{doc=**} { allow read: if true; allow write: if isAdmin(); }\n  }\n}";
  function pageSettings() {
    var st = S.settings;
    topbar('Cài đặt', 'Tên web, giờ các tiết, tính năng lớp học, màu sắc, sao lưu', '');
    var h = '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));align-items:start">';
    h += '<section class="card"><div class="card-h"><h2>' + ic('pencil') + 'Chung</h2></div><div class="card-b">' +
      '<div class="row" style="gap:12px"><div class="grow"><label class="lbl mt0">Tên web</label><input class="inp" data-bind="set" data-f="title" value="' + esc(st.title) + '"></div>' +
      '<div class="grow"><label class="lbl mt0">Dòng mô tả dưới tên</label><input class="inp" data-bind="set" data-f="tagline" value="' + esc(st.tagline) + '"></div></div>' +
      '<label class="lbl">Lời chào gọi bạn là</label><input class="inp" data-bind="set" data-f="name" value="' + esc(st.name) + '" placeholder="vd. cô Dung">' +
      '<label class="row" style="gap:6px;margin-top:14px"><input type="checkbox" data-bind="setChk" data-f="showSunday"' + (st.showSunday ? ' checked' : '') + '> Có dạy Chủ nhật</label></div></section>';
    h += installCard();
    h += '<section class="card"><div class="card-h"><h2>' + ic('clock') + 'Giờ các tiết</h2><span class="grow"></span><button class="btn sm ghost" data-act="perReset">Mặc định</button></div><div class="card-b">' +
      '<div class="row" style="margin-bottom:8px"><span class="hint">Buổi sáng gồm</span><input class="inp" type="number" min="0" max="' + st.periods.length + '" data-bind="setNum" data-f="morning" value="' + st.morning + '" style="width:70px"><span class="hint">tiết đầu</span></div>' +
      '<div style="display:grid;grid-template-columns:70px 1fr 1fr 34px;gap:6px 8px;align-items:center">' +
      st.periods.map(function (p, i) {
        return '<b style="font-size:13px;color:rgb(var(--p-800))">Tiết ' + (i + 1) + '</b><input class="inp" type="time" data-bind="per" data-i="' + i + '" data-f="s" value="' + p.s + '"><input class="inp" type="time" data-bind="per" data-i="' + i + '" data-f="e" value="' + p.e + '">' +
          (i === st.periods.length - 1 && i > 0 ? '<button class="btn ghost icon sm" data-act="perDel" title="Bớt tiết">' + ic('close') + '</button>' : '<span></span>');
      }).join('') + '</div><button class="btn sm soft" style="margin-top:10px" data-act="perAdd">' + ic('plus') + 'Thêm tiết</button></div></section>';
    h += '<section class="card"><div class="card-h"><h2>' + ic('users') + 'Tính năng lớp học</h2></div><div class="card-b">' +
      feat('enableFees', 'Tính học phí', 'Đơn giá buổi thường / buổi vàng, thu tiền, báo phí, xuất Excel học phí.') +
      feat('enablePenalties', 'Sổ chép phạt', 'Giao bài chép phạt và theo dõi số lần đã chép.') +
      feat('enableRewards', 'Cộng thưởng (⭐) khi điểm danh', 'Gắn sao thưởng ngay trong bảng điểm danh.') +
      '<div class="sec-t">Dữ liệu web lớp học cũ</div><p class="hint" style="margin-top:0">Lấy lớp, học sinh, điểm danh, học phí, điểm, nhận xét từ web DungChuDay lớp học cũ. Chỉ thêm phần còn thiếu, không xoá gì.</p>' +
      '<button class="btn soft" data-act="importOld">' + ic('download') + 'Nhập dữ liệu từ web lớp học cũ</button></div></section>';
    h += '<section class="card" id="orgCard"><div class="card-h"><h2>' + ic('award') + 'Đơn vị xuất phiếu nhận xét</h2></div><div class="card-b"><p class="hint" style="margin-top:0">Tên, logo, màu in trên file Excel nhận xét. Khi xuất phiếu sẽ chọn đơn vị — mỗi lớp nhớ đơn vị dùng lần trước.</p>' + orgList() + '</div></section>';
    h += '<section class="card"><div class="card-h"><h2>' + ic('image') + 'Ảnh nền màn hình đăng nhập</h2></div><div class="card-b">' +
      '<div class="bg-prev" style="' + (loginBg() ? 'background-image:url(' + loginBg() + ')' : '') + '">' + (loginBg() ? '' : '<span class="hint">Chưa có ảnh nền — đang dùng nền pastel</span>') + '<div class="bg-card"></div></div>' +
      '<div class="row" style="margin-top:10px"><label class="btn soft">' + ic('upload') + 'Tải ảnh nền lên<input type="file" id="bgFile" accept="image/*" hidden></label>' + (loginBg() ? '<button class="btn danger" data-act="bgRemove">' + ic('trash') + 'Bỏ ảnh nền</button>' : '') + '</div>' +
      '<p class="hint">Ảnh ngang (vd. 1920×1080) đẹp nhất. Khung đăng nhập nằm bên trái nên chủ thể ảnh nên lệch sang phải. Ảnh dùng chung cho mọi máy.</p></div></section>';
    h += '<section class="card" style="grid-column:1/-1"><div class="card-h"><h2>' + ic('palette') + 'Màu sắc</h2></div><div class="card-b" id="themeInline">' + themePicker() + '</div></section>';
    h += '<section class="card"><div class="card-h"><h2>' + ic('cloud') + 'Đồng bộ & tài khoản</h2></div><div class="card-b">' +
      (mode === 'cloud' ? '<p style="margin-top:0">Đang lưu trên Firebase (<b>' + esc(cfg.projectId) + '</b>) bằng tài khoản admin. Mở trên máy khác, đăng nhập cùng mật khẩu là có đủ dữ liệu.</p>' +
        '<p class="hint">Phụ huynh / học sinh bấm <b>“Xem với tư cách khách”</b> ở màn hình đăng nhập để xem điểm danh, điểm, nhận xét (chỉ xem; không thấy sổ tay, lịch dạy, việc cần làm, số điện thoại).</p>' +
        '<p class="hint">Nếu báo lỗi quyền truy cập, mở Firebase Console → Firestore → Rules, dán đoạn dưới rồi bấm Publish:</p>' +
        '<textarea class="ta" readonly style="font-family:ui-monospace,Consolas,monospace;font-size:11.5px;min-height:150px">' + esc(RULES) + '</textarea>' +
        '<div class="row" style="margin-top:8px"><button class="btn sm" data-act="copyRules">' + ic('copy') + 'Copy Rules</button><span class="grow"></span><button class="btn sm" data-act="logout">' + ic('logout') + 'Đăng xuất</button></div>'
        : '<p style="margin-top:0">Đang dùng <b>chỉ trên máy này</b> (lưu trong trình duyệt). Đăng nhập để đồng bộ qua Firebase — dữ liệu hiện có sẽ được đưa lên.</p><button class="btn pri" data-act="goLogin">' + ic('cloud') + 'Đăng nhập Firebase</button>') +
      '</div></section>';
    h += '<section class="card"><div class="card-h"><h2>' + ic('download') + 'Sao lưu</h2></div><div class="card-b"><p style="margin-top:0" class="hint">Tải toàn bộ (sổ tay + lớp học) về một tệp .json để cất giữ, hoặc khôi phục từ tệp đã lưu. Nhập được cả tệp sao lưu .json của web lớp học cũ.</p>' +
      '<div class="row"><button class="btn" data-act="exportJson">' + ic('download') + 'Xuất .json</button><button class="btn" data-act="importJson">' + ic('upload') + 'Nhập .json</button>' +
      '<input type="file" id="importFile" accept=".json,application/json" hidden></div></div></section>';
    h += '</div>';
    $('#page').innerHTML = h;
  }

  function feat(k, title, desc) {
    var on = k === 'enableFees' ? R.settings[k] !== false : !!R.settings[k];
    return '<label class="feat"><input type="checkbox" data-bind="roomSet" data-f="' + k + '"' + (on ? ' checked' : '') + '><span><b>' + title + '</b><span class="hint">' + desc + '</span></span></label>';
  }

  /* ===== Cài thành app (PWA) ===== */
  var installEvt = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvt = e; showInstall(); });
  window.addEventListener('appinstalled', function () { installEvt = null; showInstall(); toast('Đã cài Dungchu thành app 🐳'); if (U.page === 'settings') renderPage(); });
  function isStandalone() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
  function showInstall() { var b = $('#installBtn'); if (b) b.hidden = isStandalone() || !installEvt; }
  function installHow() {
    var ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1), safari = /Safari/.test(ua) && !/Chrome|Chromium|Edg|CriOS|FxiOS/.test(ua);
    if (ios) return 'Trên iPhone / iPad: mở web bằng <b>Safari</b>, bấm nút <b>Chia sẻ</b> (ô vuông có mũi tên) → <b>Thêm vào MH chính</b>.';
    if (safari) return 'Trên Safari của Mac: menu <b>Tệp</b> → <b>Thêm vào Dock</b> (macOS Sonoma trở lên).';
    if (/Firefox/.test(ua)) return 'Firefox trên máy tính chưa hỗ trợ cài app. Mở web này bằng <b>Chrome</b> hoặc <b>Edge</b> rồi bấm nút cài.';
    return 'Trên Chrome / Edge: bấm biểu tượng <b>cài đặt</b> (màn hình có mũi tên ↓) ở cuối thanh địa chỉ, hoặc menu <b>⋮</b> → <b>Truyền, lưu và chia sẻ</b> → <b>Cài đặt trang dưới dạng ứng dụng</b>. Trên Android: menu ⋮ → <b>Thêm vào màn hình chính</b>.';
  }
  function installCard() {
    var st = isStandalone();
    return '<section class="card"><div class="card-h"><h2>' + ic('download') + 'Cài thành app trên máy</h2></div><div class="card-b">' +
      '<div class="row" style="gap:14px;align-items:flex-start"><img src="icons/icon-192.png" alt="" width="64" height="64" style="border-radius:16px;flex-shrink:0;box-shadow:0 2px 8px rgba(0,0,0,.08)">' +
      '<div class="grow"><p style="margin:0 0 8px;line-height:1.55">' + (st ? '<b>Bạn đang dùng Dungchu dạng app.</b> ' : '') + 'App mở trong cửa sổ riêng có logo cá voi, ghim được lên thanh tác vụ / Dock / màn hình chính. Dữ liệu vẫn đồng bộ với web qua Firebase, sửa ở đâu cũng cập nhật ở chỗ kia. Mỗi lần mở app sẽ tự lấy bản mới nhất khi có mạng.</p>' +
      (st ? '' : installEvt ? '<button class="btn pri" data-act="installApp">' + ic('download') + 'Cài Dungchu ngay</button>' : '<p class="hint" style="margin:0;line-height:1.6">' + installHow() + '</p>') +
      '</div></div></div></section>';
  }
  CACT.installApp = function () {
    if (installEvt) { var ev = installEvt; ev.prompt(); (ev.userChoice || Promise.resolve({})).then(function (r) { if (r.outcome === 'accepted') installEvt = null; showInstall(); }); return; }
    openModal('instM', 'Cài Dungchu thành app', '<p style="line-height:1.6;margin:0">' + installHow() + '</p>', '<button class="btn pri" data-act="closeModal">Đã hiểu</button>');
  };
  /* ============================ Sự kiện ============================ */
  var ACT = {
    go: function (el) { go(el.dataset.page, el.dataset.tab); },
    openNav: function () { document.body.classList.add('nav-open'); },
    closeNav: function () { document.body.classList.remove('nav-open'); },
    closeModal: closeModal,
    themeModal: function () { openModal('themeModal', 'Chọn bảng màu', themePicker(), '<button class="btn pri" data-act="closeModal">Xong</button>', true); },
    themePick: function (el) { setTheme({ preset: el.dataset.id, custom: window.AppTheme.load().custom }); },
    logout: function () { ask('Đăng xuất?', 'Dữ liệu vẫn nằm trên Firebase, đăng nhập lại là có.', 'Đăng xuất', async function () { flushAll(); try { await FB.A.signOut(FB.auth); } catch (e) {} localStorage.removeItem(LKEY); location.reload(); }); },
    leaveGuest: function () { localStorage.removeItem(MKEY); location.reload(); },
    askOk: function () { var f = confirmCb; confirmCb = null; closeModal(); if (f) f(); },
    openClass: function (el, e) { CACT.openClass(el, e); },
    goLogin: function () { localStorage.removeItem(MKEY); location.reload(); },
    undo: function () { var el = $('#toast'); if (el._undo) { el._undo(); el._undo = null; el.classList.remove('show'); } },
    seg: function (el) { U[el.dataset.k] = el.dataset.v; saveUI(); if (el.dataset.k === 'toolTab') go('tools', el.dataset.v); else renderPage(); },
    // Hôm nay
    dayShift: function (el) { U.date = addDays(U.date, +el.dataset.n); renderPage(); },
    dayToday: function () { U.date = todayKey(); renderPage(); },
    slotDone: function (el) { var s = effSlots(el.dataset.date).find(function (x) { return x.p === +el.dataset.p; }); setSlot(el.dataset.date, el.dataset.p, { done: !(s && s.done) }); renderPage(); },
    editSlot: function (el) { slotModal(el.dataset.date, el.dataset.p, false); },
    addSlot: function (el) {
      var used = effSlots(el.dataset.date).map(function (s) { return s.p; }), p = 1;
      while (used.indexOf(p) >= 0 && p < S.settings.periods.length) p++;
      slotModal(el.dataset.date, p, true);
    },
    addSlotAt: function (el) { slotModal(el.dataset.date, el.dataset.p, true); },
    slotSave: function (el) {
      var date = el.dataset.date, isNew = el.dataset.new === '1', p = isNew ? +$('#mP').value : +el.dataset.p;
      var cls = $('#mCls').value.trim(), cur = effSlots(date).find(function (x) { return x.p === p; });
      if (!cls) { toast('Nhập tên lớp nhé'); $('#mCls').focus(); return; }
      if (isNew && cur && !el.dataset.ok) { el.dataset.ok = 1; el.textContent = 'Ghi đè tiết ' + p + ' (' + cur.cls + ')?'; return; }
      ensureClass(cls);
      var tpl = tplOf(fromKey(date).getDay())[p], subj = $('#mSubj').value.trim();
      setSlot(date, p, { cls: tpl && tpl.cls === cls ? '' : cls, subj: tpl && (tpl.subj || '') === subj ? null : subj, lesson: $('#mLesson').value.trim(), note: $('#mNote').value.trim(),
        done: $('#mDone').checked, off: $('#mOff') ? $('#mOff').checked : false });
      if (!tpl) { var s = S.days[date].slots[p]; if (s && !s.cls) s.cls = cls; }
      closeModal(); renderPage();
    },
    slotDel: function (el) {
      var date = el.dataset.date, p = el.dataset.p, d = S.days[date]; if (!d || !d.slots) { closeModal(); return; }
      var old = clone(d.slots[p] || {}); delete d.slots[p]; persist('day', date); closeModal(); renderPage();
      toast('Đã xoá', function () { S.days[date] = S.days[date] || { slots: {}, memo: '' }; S.days[date].slots[p] = old; persist('day', date); renderPage(); });
    },
    goTpl: function () { U.schedTab = 'tpl'; go('schedule'); },
    // Lịch tuần & TKB
    weekShift: function (el) { U.week = addDays(U.week, +el.dataset.n); renderPage(); },
    weekToday: function () { U.week = mondayOf(todayKey()); renderPage(); },
    tplEdit: function (el) { tplModal(el.dataset.w, el.dataset.p); },
    tutEdit: function (el) { tutModal(+el.dataset.w, el.dataset.id); },
    tutOnce: function (el) { onceModal(el.dataset.date); },
    tutSave: function (el) {
      var w = +el.dataset.w, c = el.dataset.id ? classById(el.dataset.id) : null, t = $('#tuTime').value;
      if (!c) {
        var v = $('#tuCls').value;
        if (v === '__new') { var n = $('#tuName').value.trim(); if (!n) { $('#tuName').focus(); return; } c = classByName(n) || ensureClass(n); }
        else c = classById(v);
        if (!c) { toast('Chọn lớp nhé'); return; }
      }
      var days = schedOf(c).filter(function (x) { return x.dow !== w; }); days.push({ dow: w, time: t });
      c.scheduleDays = normDays(days); delete c.schedule; c.generatedMonths = [];
      persist('room'); closeModal(); renderPage(); toast('Đã đặt ' + c.name + ' vào ' + WD[w] + (t ? ' lúc ' + t : ''));
    },
    tutDel: function (el) {
      var w = +el.dataset.w, c = classById(el.dataset.id);
      c.scheduleDays = schedOf(c).filter(function (x) { return x.dow !== w; }); delete c.schedule;
      persist('room'); closeModal(); renderPage(); toast('Đã bỏ ' + WD[w] + ' khỏi lịch ' + c.name + ' (buổi đã điểm danh vẫn giữ)');
    },
    onceSave: function (el) {
      var d = el.dataset.date, cid = $('#ocCls').value, c;
      if (cid === '__new') { var n = $('#ocName').value.trim(); if (!n) { $('#ocName').focus(); toast('Điền tên lớp nhé'); return; } c = classByName(n) || ensureClass(n); }
      else c = classById(cid);
      if (!c) { toast('Chọn lớp nhé'); return; }
      var t = $('#ocTime').value, ex = R.sessions.find(function (x) { return x.classId === c.id && x.date === d; });
      if (ex && (!t || sesTime(ex) === t)) { toast(c.name + ' đã có buổi ngày ' + dm(d) + (t ? ' lúc ' + t : '')); return; }
      var ses = { id: 'ses_' + uid(), classId: c.id, date: d, label: $('#ocLabel').value.trim() };
      if (t) ses.time = t;
      R.sessions.push(ses);
      persist('room'); closeModal(); renderPage(); toast('Đã thêm buổi ' + c.name + (t ? ' lúc ' + t : '') + ' · ' + dm(d));
    },
    tplSave: function (el) {
      var cls = $('#tCls').value.trim(), w = el.dataset.w, p = el.dataset.p;
      if (!cls) { toast('Nhập tên lớp nhé'); return; }
      ensureClass(cls);
      var v = { cls: cls, subj: $('#tSubj').value.trim(), room: $('#tRoom').value.trim() }, ws = [w];
      $$('#tDays input:checked').forEach(function (x) { if (ws.indexOf(x.value) < 0) ws.push(x.value); });
      var tt = S.settings.timetable || (S.settings.timetable = {});
      ws.forEach(function (x) { tt[x] = tt[x] || {}; tt[x][p] = clone(v); });
      persist('settings'); closeModal(); renderPage();
    },
    tplDel: function (el) { var tt = S.settings.timetable, w = el.dataset.w; if (tt[w]) { delete tt[w][el.dataset.p]; if (!Object.keys(tt[w]).length) delete tt[w]; } persist('settings'); closeModal(); renderPage(); },
    logClass: function (el) { U.logClass = el.dataset.c; saveUI(); renderPage(); },
    // Việc cần làm
    openTodo: function (el) { openPeek(el.dataset.id); },
    closePeek: closePeek,
    todoCheck: function (el, e) {
      e.stopPropagation(); var t = S.todos[el.dataset.id]; if (!t) return;
      setStatus(t, t.status === 'done' ? 'todo' : 'done'); if (t.status === 'done') beep(1046, .12, 0, .1);
      renderPage(); renderNav();
    },
    toggleGroup: function (el) { U.closed[el.dataset.g] = !U.closed[el.dataset.g]; saveUI(); el.parentNode.classList.toggle('closed'); },
    todoTag: function (el) { U.todoTag = el.dataset.t; renderPage(); },
    todoDel: function (el) {
      var id = el.dataset.id, old = clone(S.todos[id]); delete S.todos[id]; persist('todo', id); U.openTodo = null; closePeek(); renderPage();
      toast('Đã xoá “' + (old.title || 'việc') + '”', function () { S.todos[id] = old; persist('todo', id); renderPage(); });
    },
    todoDup: function (el) { var t = clone(S.todos[el.dataset.id]); t.id = uid(); t.created = Date.now(); t.title += ' (bản sao)'; saveTodo(t); openPeek(t.id); rerender(); },
    todoClearDue: function () { var t = S.todos[U.openTodo]; t.due = null; saveTodo(t); renderPeek(); rerender(); },
    subCheck: function (el) { var t = S.todos[U.openTodo], s = t.subs[+el.dataset.i]; s.d = !s.d; saveTodo(t); renderPeek(); rerender(); },
    subDel: function (el) { var t = S.todos[U.openTodo]; t.subs.splice(+el.dataset.i, 1); saveTodo(t); renderPeek(); rerender(); },
    colAdd: function (el) { var t = newTodo({ status: el.dataset.col, doneAt: el.dataset.col === 'done' ? Date.now() : null }); renderPage(); openPeek(t.id, true); },
    // Công cụ
    sound: function () { U.sound = !U.sound; saveUI(); renderPage(); },
    fullscreen: function () { var st = $('#stage'); if (!st) return; if (document.fullscreenElement) document.exitFullscreen(); else if (st.requestFullscreen) st.requestFullscreen().then(function () { setTimeout(drawWheel, 100); }).catch(function () {}); },
    tToggle: timerToggle,
    tReset: function () { timerSet(T.total); },
    tPreset: function (el) { timerSet(+el.dataset.s); var m = $('#tMin'), s = $('#tSec'); if (m) { m.value = Math.floor(T.total / 60); s.value = T.total % 60; } },
    tAdd: function (el) {
      var d = +el.dataset.s;
      if (T.running) { T.endAt = Math.max(Date.now() + 1000, T.endAt + d * 1000); T.total = Math.max(T.total + d, 1); timerTick(); }
      else { T.total = Math.max(1, T.total + d); T.left = Math.max(1, T.left + d); T.ended = false; updTimer(); }
    },
    tCustom: function () { var s = (+$('#tMin').value || 0) * 60 + (+$('#tSec').value || 0); if (s > 0) timerSet(s); },
    absent: function (el) { var key = el.dataset.k, k = srcKey(key), n = el.dataset.n; absent[k] = absent[k] || {}; absent[k][n] = isAbsent(key, n) ? 0 : 1; renderPage(); },
    clearAbsent: function (el) { absent[srcKey(el.dataset.k)] = {}; renderPage(); },
    gN: function (el) { U.groupN = Math.max(1, (+U.groupN || 1) + +el.dataset.n); saveUI(); renderPage(); },
    makeGroups: function () { makeGroups(); renderPage(); },
    copyGroups: function () {
      var txt = lastGroups.map(function (g, i) { return 'Nhóm ' + (i + 1) + ': ' + g.join(', '); }).join('\n');
      copy(txt, 'Đã sao chép kết quả chia nhóm');
    },
    spin: spin,
    pickMode: function (el) { U.pickMode = el.dataset.m; saveUI(); stopMath(); stopBomb(); if (isGame(U.pickMode) && G.mode !== U.pickMode) gReset(U.pickMode); pageTools(); },
    drawPick: function () { drawPick(); },
    drawN: function (el) { P.drawN = +el.dataset.n; P.drawBatch = []; refreshPicker(); },
    cardsShuffle: function () { P.cards[srcKey('wheelSrc')] = null; beep(600, .05, 0, .06); refreshPicker(); },
    resetCalled: function () { P.called[srcKey('wheelSrc')] = []; P.last[srcKey('wheelSrc')] = ''; P.cards[srcKey('wheelSrc')] = null; P.math.winner = ''; pageTools(); },
    flipCard: function (el) {
      if (P.busy) return; var n = P.cards[srcKey('wheelSrc')][+el.dataset.i]; if (!n) return;
      P.busy = true; el.classList.add('flipped'); beep(700, .08, 0, .08);
      setTimeout(function () { P.busy = false; markCalled(n); refreshPicker(); }, 750);
    },
    mathNew: function () {
      var m = P.math, seen = {}; stopMath(); m.problems = []; var g = 0;
      while (m.problems.length < m.count && g++ < 60) { var p = makeProblem(m.level); if (seen[p.q]) continue; seen[p.q] = 1; m.problems.push(p); }
      m.revealed = false; m.winner = ''; m.answering = ''; m.wrong = []; m.acc = 0; m.runAt = 0; refreshPicker(); runMath();
    },
    mathPick: function (el) { var m = P.math; if (m.revealed) return; stopMath(); m.answering = el.dataset.n; beep(660, .1, 0, .1); refreshPicker(); },
    mathRight: function () { var m = P.math; m.winner = m.answering; m.answering = ''; m.revealed = true; markCalled(m.winner); refreshPicker(); },
    mathWrong: function () { var m = P.math; if (m.wrong.indexOf(m.answering) < 0) m.wrong.push(m.answering); m.answering = ''; beep(220, .25, 0, .12); refreshPicker(); runMath(); },
    mathGiveUp: function () { var m = P.math; stopMath(); m.answering = ''; m.revealed = true; refreshPicker(); },
    // Lớp
    perAdd: function () { var p = S.settings.periods, last = p[p.length - 1] || { e: '07:00' }; var m = toMin(last.e) + 5; p.push({ s: pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60), e: pad(Math.floor((m + 45) / 60) % 24) + ':' + pad((m + 45) % 60) }); persist('settings'); renderPage(); },
    perDel: function () { S.settings.periods.pop(); persist('settings'); renderPage(); },
    perReset: function () { ask('Đặt lại giờ các tiết về mặc định?', '', 'Đặt lại', function () { S.settings.periods = defSettings().periods; S.settings.morning = 5; persist('settings'); renderPage(); }); },
    copyRules: function () { copy(RULES, 'Đã copy Firestore Rules'); },
    exportJson: function () {
      download(new Blob([JSON.stringify({ app: 'dungchu', version: 2, exported: new Date().toISOString(), data: { settings: S.settings, days: S.days, todos: S.todos, notes: S.notes, room: R } }, null, 2)], { type: 'application/json' }), 'dungchu-' + todayKey() + '.json');
    },
    importJson: function () { $('#importFile').click(); }
  };
  Object.keys(CACT).forEach(function (k) { if (!ACT[k]) ACT[k] = CACT[k]; });
  // Khách chỉ được xem: chặn mọi thao tác sửa
  var GUEST_OK = { go: 1, openNav: 1, closeNav: 1, closeModal: 1, themeModal: 1, themePick: 1, leaveGuest: 1, openClass: 1, classTab: 1, attMonth: 1, progFilter: 1, penFilter: 1, reportModal: 1, rxAll: 1, runReport: 1, orgPick: 1,
    feeNotice: 1, copyNotice: 1, sound: 1, fullscreen: 1, tToggle: 1, tReset: 1, tPreset: 1, tAdd: 1, tCustom: 1, absent: 1, clearAbsent: 1, gN: 1, makeGroups: 1, copyGroups: 1, spin: 1, pickMode: 1, drawPick: 1, drawN: 1, cardsShuffle: 1, installApp: 1, stuSort: 1,
    resetCalled: 1, flipCard: 1, mathNew: 1, mathPick: 1, mathRight: 1, mathWrong: 1, mathGiveUp: 1, stuNote: 1, undo: 1, colPick: 1, colTog: 1, colHide: 1, colShowAll: 1, colRecent: 1, pwEye: 1, useLocal: 1, useGuest: 1, askOk: 1, seg: 1 };
  Object.keys(GACT).forEach(function (k) { if (!ACT[k]) ACT[k] = GACT[k]; GUEST_OK[k] = 1; });
  Object.keys(KACT).forEach(function (k) { if (!ACT[k]) ACT[k] = KACT[k]; GUEST_OK[k] = 1; });
  function copy(txt, msg) {
    (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { toast(msg); }).catch(function () {
      var ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast(msg); } catch (e) {} ta.remove();
    });
  }

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]'); if (!el) return;
    // không mở việc khi bấm ô tích bên trong hàng
    var f = ACT[el.dataset.act]; if (!f) return;
    if (el.tagName === 'A') e.preventDefault();
    if (!isAdmin() && !GUEST_OK[el.dataset.act]) return;
    f(el, e);
  });
  var saveSettingsSoon = function () { persist('settings'); };
  document.addEventListener('input', function (e) {
    var el = e.target, b = el.dataset && el.dataset.bind; if (!b) return;
    if (el.classList.contains('auto')) autosize(el);
    if (!isAdmin() && !/^(custom|groupN|stQ|progQ|tLabel)$/.test(b)) return;
    switch (b) {
      case 'slot': setSlot(el.dataset.date, el.dataset.p, (function () { var o = {}; o[el.dataset.f] = el.value; return o; })()); break;
      case 'memo': { var d = S.days[el.dataset.date] || (S.days[el.dataset.date] = { slots: {}, memo: '' }); d.memo = el.value; persist('day', el.dataset.date); break; }
      case 'qadd': qPreview(el.value); break;
      case 'todoQ': U.todoQ = el.value; $('#todoBody').innerHTML = U.todoView === 'board' ? boardView() : listView(); break;
      case 'todoF': {
        var t = S.todos[U.openTodo]; if (!t) return; var f = el.dataset.f;
        if (f === 'title' || f === 'notes') { t[f] = el.value; saveTodo(t); needRender = true; }
        else if (f === 'tags') { t.tags = el.value.split(',').map(function (s) { return s.trim().replace(/^#/, ''); }).filter(Boolean); saveTodo(t); needRender = true; }
        break;
      }
      case 'subT': { var t2 = S.todos[U.openTodo]; t2.subs[+el.dataset.i].t = el.value; saveTodo(t2); needRender = true; break; }
      case 'tLabel': T.label = el.value; updTimer(); break;
      case 'custom': U.custom = el.value; saveUI(); break;
      case 'groupN': U.groupN = Math.max(1, +el.value || 1); saveUI(); break;
      case 'ses': { var se = R.sessions.find(function (x) { return x.id === el.dataset.id; }); if (se) { se[el.dataset.f] = el.value; persist('room'); } break; }
      case 'prog': if (el.dataset.f === 'note') { var pr = R.progress[el.dataset.st] || (R.progress[el.dataset.st] = { level: 'steady', note: '' }); pr.note = el.value; persist('room'); } break;
      case 'stQ': U.stQ = el.value; $('#stBody').innerHTML = stRows(classById(U.classId)); break;
      case 'progQ': U.progQ = el.value; break;
      case 'noteQ': U.noteQ = el.value; var nb = $('#notesBody'); if (nb) nb.innerHTML = notesBody(nb.dataset.cls || '', nb.dataset.fixed === '1'); break;
      case 'impTxt': showImport(parseStudents(textRows(el.value)), $('#impGo').dataset.id); break;
      case 'set': S.settings[el.dataset.f] = el.value; persist('settings'); if (el.dataset.f === 'title' || el.dataset.f === 'tagline') renderNav(); break;
    }
  });
  document.addEventListener('change', function (e) {
    var el = e.target, b = el.dataset && el.dataset.bind; if (!b) { if (el.id === 'importFile') doImport(el); if (el.id === 'impFile') importFile(el); if (el.id === 'siFile') subFile(el); if (el.id === 'orgFile') orgFile(el); if (el.id === 'bgFile') bgFile(el); return; }
    if (!isAdmin() && !/^(src|custom|groupLead|wheelRemove|attMonth|progQ|rxType|rxScope|rxScores|rxCt|mathOpt|gAuto|themeCustom|orgPick)$/.test(b)) return;
    if (siBind(b, el)) return;
    switch (b) {
      case 'pickDate': if (el.value) { U.date = el.value; renderPage(); } break;
      case 'todoF': {
        var t = S.todos[U.openTodo]; if (!t) return; var f = el.dataset.f;
        if (f === 'status') setStatus(t, el.value);
        else if (f === 'due') { t.due = el.value || null; saveTodo(t); }
        else if (f === 'prio') { t.prio = +el.value; saveTodo(t); }
        else return;
        renderPeek(); rerender(); break;
      }
      case 'src': U[el.dataset.k] = el.value; saveUI(); if (el.dataset.k === 'groupSrc') lastGroups = null; renderPage(); break;
      case 'progQ': renderPage(); break;
      case 'notesOld': U.notesOld = el.checked; saveUI(); renderPage(); break;
      case 'attMonth': if (el.value) { U.attMonth = el.value; renderPage(); } break;
      case 'fee': { var cf = classById(U.classId); cf[el.dataset.f] = Math.max(0, Number(el.value) || 0); persist('room'); renderPage(); break; }
      case 'score': { var v = el.value.trim(); if (v === '') delete R.scores[el.dataset.k]; else R.scores[el.dataset.k] = Math.max(0, Math.min(10, Number(v))); persist('room'); rerender(); break; }
      case 'prog': if (el.dataset.f === 'level') { var p2 = R.progress[el.dataset.st] || (R.progress[el.dataset.st] = { level: 'steady', note: '' }); p2.level = el.value; persist('room'); renderPage(); } break;
      case 'sesHead': { var sh = R.sessions.find(function (x) { return x.id === el.dataset.id; }); if (sh && (el.dataset.f !== 'date' || el.value)) { sh[el.dataset.f] = el.value.trim(); persist('room'); needRender = true; } break; }
      case 'roomSet': R.settings[el.dataset.f] = el.checked; R.settings['_set_' + el.dataset.f] = 1; persist('room'); renderPage(); break;
      case 'clCustom': formTheme = { key: formTheme.key, custom: el.value }; $('#clSw').innerHTML = swatchHtml(); break;
      case 'clTime': { var dw = formSched.find(function (x) { return x.dow === +el.dataset.w; }); if (dw) dw.time = el.value; break; }
      case 'rxType': { setTimeout(function () { rxNamePreview(el.dataset.id); }, 0); var ty = $('#rxType').value, ex = examsOf(el.dataset.id); if (ty === 'custom') { $('#rxTitle').value = ''; $('#rxTitle').focus(); } else $('#rxTitle').value = suggestTitle(ty, $('#rxDate').value, ex, rxContent());
        if (ty === 'mock' && ex.length && el.id === 'rxType') { var mk = ex.filter(function (e2) { return /thi\s*th/i.test(e2.name); }), pk = (mk.length ? mk : ex).slice(-1)[0]; $('#rxScores').checked = true; $('#rxEx').hidden = false; $$('.rxE').forEach(function (x) { x.checked = x.value === pk.id; }); } break; }
      case 'rxCt': rxContentChanged(el.dataset.id); break;
      case 'rxScope': $('#rxStu').hidden = el.value !== 'student'; rxNamePreview($('#rxGo').dataset.id); break;
      case 'orgPick': $$('.org').forEach(function (x) { x.classList.toggle('on', x.querySelector('input').checked); }); break;
      case 'rxScores': $('#rxEx').hidden = !el.checked; break;
      case 'tuCls': $('#tuNew').hidden = el.value !== '__new'; if (el.value === '__new') $('#tuName').focus(); break;
      case 'ocCls': $('#ocNew').hidden = el.value !== '__new'; if (el.value === '__new') $('#ocName').focus(); else $('#ocTime').value = onceDefTime(el.value, $('.modal [data-act="onceSave"]').dataset.date); break;
      case 'gAuto': G.auto = el.checked; if (G.auto && !G.running) bombGo(); break;
      case 'mathOpt': P.math[el.dataset.k] = el.dataset.k === 'count' ? Number(el.value) : el.value; break;
      case 'custom': renderPage(); break;
      case 'groupLead': U.groupLead = el.checked; saveUI(); renderPage(); break;
      case 'wheelRemove': U.wheelRemove = el.checked; saveUI(); if (U.pickMode === 'catch' && U.page === 'tools') refreshPicker(); break;
      case 'setChk': S.settings[el.dataset.f] = el.checked; persist('settings'); break;
      case 'setNum': S.settings[el.dataset.f] = Math.max(0, +el.value || 0); persist('settings'); break;
      case 'per': S.settings.periods[+el.dataset.i][el.dataset.f] = el.value; persist('settings'); break;
      case 'themeCustom': {
        var cur = window.AppTheme.load(), cu = Object.assign({ p: '#8bbfe0', a: '#f2a7c3', t: '#94d6b4' }, cur.custom || {});
        cu[el.dataset.r] = el.value; setTheme({ preset: null, custom: cu }); break;
      }
    }
  });
  function qPreview(v) {
    var el = $('#qprev'); if (!el) return;
    var q = parseQuick(v);
    el.innerHTML = (q.due ? '<span class="chip">' + ic('calendar') + esc(relDate(q.due)) + '</span>' : '') + (q.prio ? '<span class="chip y">' + ic('flag') + PRIO[q.prio] + '</span>' : '') +
      q.tags.map(function (g) { return '<span class="chip a">#' + esc(g) + '</span>'; }).join('');
  }
  document.addEventListener('keydown', function (e) {
    var el = e.target, b = el.dataset && el.dataset.bind;
    if (e.key === 'ArrowDown' && (e.ctrlKey || e.metaKey) && $('#snNext')) { e.preventDefault(); $('#snNext').click(); return; }
    if (e.key === 'ArrowUp' && (e.ctrlKey || e.metaKey) && $('#snM .modal-f .btn.left')) { e.preventDefault(); $('#snM .modal-f .btn.left').click(); return; }
    if (e.key === ' ' && U.page === 'tools' && U.toolTab === 'picker' && !$('.modal-bg') && !/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test((e.target || {}).tagName || '') && !e.target.isContentEditable) {
      var sm = U.pickMode; if (sm === 'wheel') { e.preventDefault(); spin(); return; } if (sm === 'draw') { e.preventDefault(); drawPick(); return; }
      if (sm === 'bomb' && G.phase === 'play') { e.preventDefault(); bombGo(); return; } if (sm === 'race' && G.phase === 'play') { e.preventDefault(); raceGo(); return; }
    }
    if (e.key === 'Escape') { if ($('.modal-bg')) closeModal(); else if (U.openTodo) closePeek(); else document.body.classList.remove('nav-open'); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      if (b === 'qadd' || b === 'qaddMini' || b === 'qaddClass') {
        e.preventDefault(); var q = parseQuick(el.value); if (!q.title) return;
        if (b === 'qaddMini' && !q.due) q.due = el.dataset.date;
        if (b === 'qaddClass' && q.tags.indexOf(el.dataset.tag) < 0) q.tags.push(el.dataset.tag);
        newTodo({ title: q.title, due: q.due, prio: q.prio, tags: q.tags }); el.value = ''; qPreview('');
        toast('Đã thêm việc'); renderPage(); var again = $('[data-bind="' + b + '"]'); if (again) again.focus(); return;
      }
      if (b === 'subNew' || b === 'subT') {
        e.preventDefault(); var t = S.todos[U.openTodo]; t.subs = t.subs || [];
        if (b === 'subNew') { if (!el.value.trim()) return; t.subs.push({ id: uid(), t: el.value.trim(), d: false }); }
        else t.subs.splice(+el.dataset.i + 1, 0, { id: uid(), t: '', d: false });
        var idx = b === 'subNew' ? -1 : +el.dataset.i + 1;
        saveTodo(t); renderPeek(); needRender = true;
        var target = idx < 0 ? $('[data-bind="subNew"]') : $('[data-bind="subT"][data-i="' + idx + '"]'); if (target) target.focus(); return;
      }
      if (el.classList.contains('peek-title')) { e.preventDefault(); var n = $('[data-bind="subNew"]'); if (n) n.focus(); return; }
      if (el.id === 'tMin' || el.id === 'tSec') { ACT.tCustom(); return; }
      if (b === 'progQ') { e.preventDefault(); renderPage(); var q2 = $('[data-bind="progQ"]'); if (q2) { q2.focus(); q2.setSelectionRange(q2.value.length, q2.value.length); } return; }
      if (el.id === 'tuTime' || el.id === 'tuName') { var tb = $('.modal [data-act="tutSave"]'); if (tb) tb.click(); return; }
      if (el.id === 'gGuessIn') { e.preventDefault(); guessDo(); return; }
      if (el.id === 'ocLabel' || el.id === 'ocName') { var ob = $('.modal [data-act="onceSave"]'); if (ob) ob.click(); return; }
      if (el.id === 'nsLabel') { var sb = $('.modal [data-act="sesCreate"]'); if (sb) sb.click(); return; }
      if (el.id === 'stName' || el.id === 'stPhone' || el.id === 'stNote') { var sb2 = $('.modal [data-act="stSave"]'); if (sb2) sb2.click(); return; }
      if (el.id === 'exName') { ACT.examSave($('.modal [data-act="examSave"]')); return; }
      if (el.id === 'mCls' || el.id === 'mLesson' || el.id === 'tCls' || el.id === 'tSubj' || el.id === 'tRoom') { var sv = $('.modal [data-act="slotSave"], .modal [data-act="tplSave"]'); if (sv) sv.click(); return; }
    }
    if (e.key === 'Backspace' && b === 'subT' && !el.value) {
      e.preventDefault(); var t3 = S.todos[U.openTodo], i3 = +el.dataset.i; t3.subs.splice(i3, 1); saveTodo(t3); renderPeek();
      var prev = $('[data-bind="subT"][data-i="' + (i3 - 1) + '"]') || $('[data-bind="subNew"]'); if (prev) prev.focus(); return;
    }
    // Phím tắt đồng hồ
    if (U.page === 'tools' && U.toolTab === 'timer' && !/INPUT|TEXTAREA|SELECT/.test(el.tagName)) {
      if (e.code === 'Space') { e.preventDefault(); timerToggle(); }
      else if (e.key === 'r' || e.key === 'R') ACT.tReset();
      else if (e.key === 'f' || e.key === 'F') ACT.fullscreen();
    }
    if (U.page === 'tools' && U.toolTab === 'picker' && e.code === 'Space' && !/INPUT|TEXTAREA|SELECT|BUTTON/.test(el.tagName)) { e.preventDefault(); if (U.pickMode === 'wheel') spin(); else if (U.pickMode === 'draw') drawPick(); }
    if (e.key === 'Enter' && el.classList && el.classList.contains('ccard')) { CACT.openClass(el); }
  });
  document.addEventListener('fullscreenchange', function () { if (U.page === 'tools' && U.toolTab === 'picker') setTimeout(drawWheel, 120); });

  // Kéo thả thẻ trong bảng việc
  var dragId = null;
  document.addEventListener('dragstart', function (e) { var c = e.target.closest && e.target.closest('.tcard'); if (!c) return; dragId = c.dataset.id; c.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', dragId); } catch (x) {} });
  document.addEventListener('dragend', function () { dragId = null; $$('.tcard.dragging').forEach(function (c) { c.classList.remove('dragging'); }); $$('.col.drop').forEach(function (c) { c.classList.remove('drop'); }); });
  document.addEventListener('dragover', function (e) { var col = e.target.closest && e.target.closest('.col'); if (!col || !dragId) return; e.preventDefault(); $$('.col.drop').forEach(function (c) { if (c !== col) c.classList.remove('drop'); }); col.classList.add('drop'); });
  document.addEventListener('drop', function (e) {
    var col = e.target.closest && e.target.closest('.col'); if (!col || !dragId) return; e.preventDefault();
    var t = S.todos[dragId]; if (t && t.status !== col.dataset.col) { setStatus(t, col.dataset.col); if (t.status === 'done') beep(1046, .12, 0, .1); }
    dragId = null; renderPage();
  });

  function doImport(input) {
    var f = input.files && input.files[0]; if (!f) return;
    var r = new FileReader();
    r.onload = function () {
      input.value = '';
      try {
        var j = JSON.parse(r.result), d = j.data || j;
        if (Array.isArray(d.classes) && Array.isArray(d.students) && !d.days) {
          var n = mergeRoom(normRoom(d)); persist('room'); renderPage(); toast('Đã nhập ' + n.classes + ' lớp, ' + n.students + ' học sinh'); return;
        }
        if (!d.settings || !d.days || !d.todos) throw new Error('bad');
        ask('Khôi phục từ tệp này?', 'Dữ liệu hiện tại sẽ được thay bằng dữ liệu trong tệp.', 'Khôi phục', function () {
          var oldDays = Object.keys(S.days), oldTodos = Object.keys(S.todos), oldNotes = Object.keys(S.notes || {});
          S = { settings: Object.assign(defSettings(), d.settings), days: d.days, todos: d.todos, notes: d.notes || {} };
          if (d.room) R = normRoom(d.room);
          migrateV1(); fixBrand();
          persist('settings'); persist('room');
          oldDays.concat(Object.keys(S.days)).forEach(function (k) { persist('day', k); });
          oldTodos.concat(Object.keys(S.todos)).forEach(function (k) { persist('todo', k); });
          oldNotes.concat(Object.keys(S.notes)).forEach(function (k) { persist('note', k); });
          syncTheme(); toast('Đã khôi phục dữ liệu'); renderPage();
        });
      } catch (e) { toast('Tệp không đúng định dạng'); }
    };
    r.readAsText(f);
  }

  /* ============================ Đăng nhập & khởi động ============================ */
  /* Ảnh nền màn hình đăng nhập: lưu ở gvn_pub/brand (ai cũng đọc được để hiện trước khi đăng nhập), nhớ sẵn trên máy */
  var BGKEY = 'gvn_login_bg';
  function loginBg() { try { return localStorage.getItem(BGKEY) || ''; } catch (e) { return ''; } }
  function cacheBg(v) { try { if (v) localStorage.setItem(BGKEY, v); else localStorage.removeItem(BGKEY); } catch (e) {} }
  function applyLoginBg() {
    var w = $('#loginWrap'), bg = loginBg(); if (!w) return;
    w.classList.toggle('has-bg', !!bg); w.style.backgroundImage = bg ? 'url(' + bg + ')' : '';
  }
  async function fetchLoginBg() {
    if (!cfg) return;
    try {
      var r = await fetch('https://firestore.googleapis.com/v1/projects/' + cfg.projectId + '/databases/(default)/documents/gvn_pub/brand?key=' + cfg.apiKey, { cache: 'no-store' });
      if (r.status === 404) { cacheBg(''); applyLoginBg(); return; }
      if (!r.ok) return;
      var j = await r.json(), v = j.fields && j.fields.loginBg && j.fields.loginBg.stringValue || '';
      if (v !== loginBg()) { cacheBg(v); applyLoginBg(); }
    } catch (e) {}
  }
  function setLoginBg(v) {
    cacheBg(v);
    if (mode === 'cloud' && FB) FB.F.setDoc(FB.F.doc(FB.db, 'gvn_pub', 'brand'), { loginBg: v || '', updatedAt: Date.now() }).then(function () { toast(v ? 'Đã lưu ảnh nền đăng nhập' : 'Đã bỏ ảnh nền'); }).catch(function (e) { toast(fbErr(e)); });
    else toast(v ? 'Đã lưu ảnh nền (trên máy này)' : 'Đã bỏ ảnh nền');
    renderPage();
  }
  function bgFile(input) {
    var f = input.files && input.files[0]; if (!f) return; input.value = '';
    var rd = new FileReader();
    rd.onload = function () {
      var img = new Image();
      img.onload = function () {
        var k = Math.min(1, 1920 / img.width, 1280 / img.height), cv = document.createElement('canvas');
        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        var q = .82, out = cv.toDataURL('image/jpeg', q);
        while (out.length > 700000 && q > .4) { q -= .08; out = cv.toDataURL('image/jpeg', q); }
        setLoginBg(out);
      };
      img.onerror = function () { toast('Không đọc được ảnh này'); };
      img.src = rd.result;
    };
    rd.readAsDataURL(f);
  }
  ACT.bgRemove = function () { setLoginBg(''); };
  function showLogin(msg) {
    var canCloud = !!cfg;
    var bg = loginBg();
    $('#root').innerHTML = '<div class="login' + (bg ? ' has-bg' : '') + '" id="loginWrap"' + (bg ? ' style="background-image:url(' + bg + ')"' : '') + '><form class="login-card" id="loginForm" autocomplete="on">' +
      '<div class="row" style="gap:14px;flex-wrap:nowrap;margin-bottom:18px"><div class="logo-tile">' + whale() + '</div><div><div class="hint" style="font-weight:700">Chào mừng trở lại</div>' +
      '<h1>' + esc(S.settings.title || BRAND) + '</h1><div class="hint">' + esc(S.settings.tagline != null ? S.settings.tagline : TAGLINE) + '</div></div></div>' +
      (canCloud ? '<label class="lbl" for="pw">Mật khẩu</label><div class="pw"><input class="inp" type="password" id="pw" autocomplete="current-password" placeholder="Mật khẩu admin của dungchuday" autofocus style="padding-right:40px">' +
        '<button type="button" class="eye" data-act="pwEye" aria-label="Hiện mật khẩu">' + ic('eye') + '</button></div>' +
        '<div class="err" id="loginErr">' + esc(msg || '') + '</div>' +
        '<button class="btn pri lg" type="submit" id="loginBtn" style="width:100%;justify-content:center">' + ic('lock') + 'Đăng nhập quản trị</button>' +
        '<div class="or"><span>hoặc</span></div>' +
        '<button class="btn soft lg" type="button" data-act="useGuest" style="width:100%;justify-content:center">' + ic('eye') + 'Xem với tư cách khách (phụ huynh / HS)</button>' +
        '<p class="hint" style="text-align:center;margin:14px 0 0"><a href="#" data-act="useLocal">Dùng tạm trên máy này (không đồng bộ)</a></p>'
        : '<div class="err">Chưa có tệp firebase-config.json nên chỉ lưu được trên máy này.</div><button class="btn pri lg" type="button" data-act="useLocal" style="width:100%;justify-content:center">Mở sổ tay</button>') +
      '</form></div>';
    var form = $('#loginForm');
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var pw = $('#pw').value; if (!pw) { $('#loginErr').textContent = 'Nhập mật khẩu nhé.'; return; }
      var btn = $('#loginBtn'); btn.disabled = true; btn.textContent = 'Đang mở…'; $('#loginErr').textContent = '';
      try {
        await initFirebase();
        var email = cfg.adminEmail || DEF_ADMIN;
        try { await FB.A.signInWithEmailAndPassword(FB.auth, email, pw + PW_SUFFIX); }
        catch (e1) {
          // nếu mật khẩu đã gõ đủ (vd. có sẵn đuôi @dcd hoặc mật khẩu mới dài hơn) thì thử nguyên văn
          if (pw.length >= 6) await FB.A.signInWithEmailAndPassword(FB.auth, email, pw); else throw e1;
        }
        localStorage.removeItem(MKEY); startCloud();
      } catch (err) { $('#loginErr').textContent = fbErr(err); btn.disabled = false; btn.innerHTML = ic('lock') + 'Đăng nhập quản trị'; }
    });
  }
  ACT.pwEye = function (el) { var i = $('#pw'); i.type = i.type === 'password' ? 'text' : 'password'; el.innerHTML = ic(i.type === 'password' ? 'eye' : 'eyeOff'); };
  ACT.useLocal = function () { localStorage.setItem(MKEY, 'local'); startLocal(); };
  ACT.useGuest = async function (el) {
    el.disabled = true;
    try { await initFirebase(); localStorage.setItem(MKEY, 'guest'); startGuest(); }
    catch (e) { el.disabled = false; $('#loginErr').textContent = fbErr(e); }
  };

  function startApp() {
    fromHash(); shell(); renderPage(); updateFavicon();
    setInterval(function () { // làm mới mỗi phút (tiết đang dạy, qua ngày mới)
      var tk = todayKey(); if (U._lastDay && U._lastDay !== tk && U.date === U._lastDay) U.date = tk; U._lastDay = tk;
      if (U.page === 'today' && !typing() && !$('.modal-bg')) renderPage();
    }, 60000); U._lastDay = todayKey();
  }
  function startLocal() { mode = 'local'; if (migrateV1()) saveLocal(); startApp(); }
  function startCloud() {
    mode = 'cloud'; localBeforeCloud = { S: clone(S), R: clone(R) };
    startApp(); listen();
  }
  // Khách: chỉ đọc dữ liệu lớp học (không đọc sổ tay riêng)
  function startGuest() {
    mode = 'guest'; R = emptyRoom(); S.days = {}; S.todos = {}; S.notes = {};
    if (!GUEST_PAGES[U.page]) U.page = 'classes';
    startApp(); listenRoom();
  }
  async function boot() {
    loadLocal(); if (S.settings.theme) syncTheme(); updateFavicon();
    $('#boot').innerHTML = whale();
    cfg = await loadCfg();
    if (!cfg || localStorage.getItem(MKEY) === 'local') { startLocal(); return; }
    try {
      await initFirebase();
      await FB.auth.authStateReady();
      if (FB.auth.currentUser) startCloud();
      else if (localStorage.getItem(MKEY) === 'guest') startGuest();
      else { showLogin(); fetchLoginBg(); }
    } catch (e) { showLogin(fbErr(e)); fetchLoginBg(); }
  }
  ICONS.bookOpen = ICONS.bookOpen || '<path class="d" d="M3.5 5.5c3-.9 5.9-.5 8.5 1.5v12.5c-2.6-2-5.5-2.4-8.5-1.5zM20.5 5.5c-3-.9-5.9-.5-8.5 1.5v12.5c2.6-2 5.5-2.4 8.5-1.5z"/>';
  ICONS.image = '<rect class="d" x="3.5" y="4.5" width="17" height="15" rx="2.4"/><circle class="f" cx="9" cy="10" r="1.6"/><path d="m4 17.5 5-4.6 3.4 3 3-2.6 4.6 4"/>';
  ICONS.lock = ICONS.lock || '<rect class="d" x="5" y="10.4" width="14" height="10" rx="2"/><path d="M8.2 10.4V7.6a3.8 3.8 0 0 1 7.6 0v2.8M12 14.2v2.4"/>';
  ICONS.chevronDown = ICONS.chevronDown || '<path d="m6.5 9.5 5.5 5.5 5.5-5.5"/>';
  boot();
})();

