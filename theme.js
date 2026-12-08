(function () {
  'use strict';
  // ===== Pastel theme engine: tạo bảng màu dịu mắt từ 1 sắc độ (hue), không dùng gradient =====
  var KEY = 'gvn_theme_v1';
  var SH = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
  // Độ sáng tương đối mục tiêu cho từng sắc độ -> đảm bảo chữ trắng trên nút 600 vẫn đủ tương phản
  var LUM = { 50: .945, 100: .88, 200: .77, 300: .615, 400: .455, 500: .32, 600: .215, 700: .14, 800: .092, 900: .06, 950: .038 };
  var SAT = { 50: .78, 100: .70, 200: .62, 300: .55, 400: .47, 500: .41, 600: .37, 700: .35, 800: .35, 900: .37, 950: .40 };

  var PRESETS = {
    lime: {"vi": "Vườn chanh", "en": "Lime grove", "p": 81, "a": 204, "t": 39, "s": 1.15},
    slate: {"vi": "Đá xanh", "en": "Blue slate", "p": 216, "a": 170, "t": 36, "s": 0.5},
    terracotta: {"vi": "Đất nung", "en": "Terracotta", "p": 11, "a": 95, "t": 206, "s": 1.15},
    orchid: {"vi": "Hoa lan", "en": "Orchid", "p": 299, "a": 163, "t": 38, "s": 1.15},
    wine: {"vi": "Đỏ rượu", "en": "Burgundy", "p": 350, "a": 38, "t": 290, "s": 1.15},
    ochre: {"vi": "Nắng mật ong", "en": "Honey gold", "p": 41, "a": 162, "t": 14, "s": 1.15},
    cobalt: {"vi": "Lam cobalt", "en": "Cobalt blue", "p": 225, "a": 31, "t": 184, "s": 1.15},
    forest: {"vi": "Rừng thông", "en": "Pine forest", "p": 135, "a": 39, "t": 178, "s": 1.15},
    ocean:    { vi: 'Biển & hoa',  en: 'Ocean bloom', p: 205, a: 340, t: 152, s: 1 },
    blossom:  { vi: 'Hồng phấn',   en: 'Blossom',     p: 338, a: 205, t: 152, s: 1 },
    mint:     { vi: 'Bạc hà',      en: 'Mint',        p: 156, a: 340, t: 205, s: 1 },
    lavender: { vi: 'Oải hương',   en: 'Lavender',    p: 262, a: 330, t: 168, s: 1 },
    peach:    { vi: 'Đào',         en: 'Peach',       p: 18,  a: 192, t: 128, s: 1 },
    lagoon:   { vi: 'Ngọc lam',    en: 'Lagoon',      p: 184, a: 350, t: 95,  s: 1 }
  };
  var DEFAULT = { preset: 'ocean', custom: { p: '#8bbfe0', a: '#f2a7c3', t: '#94d6b4' } };

  function hsl2rgb(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    if (s === 0) return [l, l, l];
    var q = l < .5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    function f(t) { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < .5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; }
    return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
  }
  function lin(c) { return c <= .03928 ? c / 12.92 : Math.pow((c + .055) / 1.055, 2.4); }
  function lum(rgb) { return .2126 * lin(rgb[0]) + .7152 * lin(rgb[1]) + .0722 * lin(rgb[2]); }
  function shade(h, s, target) {
    var lo = 0, hi = 1, rgb;
    for (var i = 0; i < 26; i++) {
      var mid = (lo + hi) / 2; rgb = hsl2rgb(h, s, mid);
      if (lum(rgb) < target) lo = mid; else hi = mid;
    }
    return rgb.map(function (c) { return Math.round(c * 255); });
  }
  function palette(h, mult) {
    var out = {}, hh = ((h % 360) + 360) % 360;
    // xanh lá / vàng chanh trông "gắt" hơn ở cùng độ sáng -> giảm bão hoà cho dịu mắt
    var damp = (hh > 70 && hh < 175) ? .76 : (hh > 40 && hh <= 70) ? .85 : 1;
    SH.forEach(function (k) { out[k] = shade(h, Math.min(1, SAT[k] * (mult || 1) * damp), LUM[k]); });
    return out;
  }
  function hexToHs(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return { h: 205, s: 1 };
    var n = parseInt(m[1], 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0, l = (mx + mn) / 2;
    var s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    if (d) { h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
    return { h: (h + 360) % 360, s: Math.max(.25, Math.min(1.35, s / .55)) };
  }
  function rgbHex(c) { return '#' + c.map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }

  function load() {
    try { var v = JSON.parse(localStorage.getItem(KEY) || 'null'); if (v && (v.preset || v.custom)) return Object.assign({}, DEFAULT, v); } catch (e) {}
    return JSON.parse(JSON.stringify(DEFAULT));
  }
  function save(cfg) { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) {} }

  function rolesOf(cfg) {
    if (cfg.preset && PRESETS[cfg.preset]) {
      var pr = PRESETS[cfg.preset];
      return { p: { h: pr.p, s: pr.s }, a: { h: pr.a, s: pr.s }, t: { h: pr.t, s: pr.s } };
    }
    var c = cfg.custom || DEFAULT.custom;
    return { p: hexToHs(c.p), a: hexToHs(c.a), t: hexToHs(c.t) };
  }

  function apply(cfg) {
    cfg = cfg || load();
    var roles = rolesOf(cfg), st = document.documentElement.style, swatch = {};
    ['p', 'a', 't'].forEach(function (r) {
      var pal = palette(roles[r].h, roles[r].s);
      SH.forEach(function (k) { st.setProperty('--' + r + '-' + k, pal[k].join(' ')); });
      swatch[r] = rgbHex(pal[300]);
    });
    document.documentElement.setAttribute('data-theme', cfg.preset || 'custom');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', 'rgb(' + palette(roles.p.h, roles.p.s)[100].join(',') + ')');
    return swatch;
  }

  function presetSwatches(id) {
    var pr = PRESETS[id];
    return ['p', 'a', 't'].map(function (r) { return rgbHex(palette(pr[r], pr.s)[300]); });
  }

  window.AppTheme = {
    presets: PRESETS, load: load, save: save, apply: apply, palette: palette,
    presetSwatches: presetSwatches, rgbHex: rgbHex, rolesOf: function(c){return rolesOf(c||load());},
    set: function (cfg) { save(cfg); apply(cfg); window.dispatchEvent(new CustomEvent('app-theme-change', { detail: cfg })); }
  };
  apply(load());
})();
