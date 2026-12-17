/* 차트 데이터 읽기. data/ 폴더의 파일을 필요할 때만 가져와 메모리에 둔다.
   수집된 데이터가 없을 때는 화면을 둘러볼 수 있도록 가상 데이터를 만들어 준다. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.D = factory();
})(this, function () {
  'use strict';
  var OPEN = 540, CLOSE = 930;
  var D = { calendar: [], index: { stocks: {} }, master: [], demo: false, local: false, updated: null };
  var memo = {};
  function once(key, fn) { if (!(key in memo)) memo[key] = fn(); return memo[key]; }
  async function getJSON(path) {
    try { var r = await fetch('data/' + path); if (!r.ok) return null; return await r.json(); }
    catch (e) { return null; }
  }

  // ───────── 날짜 도구 ─────────
  D.ymdOf = function (dt) { return dt.getFullYear() * 10000 + (dt.getMonth() + 1) * 100 + dt.getDate(); };
  D.ts = function (ymd, m) { return Date.UTC(Math.floor(ymd / 10000), Math.floor(ymd / 100) % 100 - 1, ymd % 100, 0, m || 0) / 1000; };
  D.tick = function (p) { return p < 2000 ? 1 : p < 5000 ? 5 : p < 20000 ? 10 : p < 50000 ? 50 : p < 200000 ? 100 : p < 500000 ? 500 : 1000; };

  D.aggregate = function (bars, iv, tf) {
    if (tf <= iv) return bars;
    var out = [], cur = null;
    for (var i = 0; i < bars.length; i++) {
      var b = bars[i], k = Math.floor((b.m - OPEN) / tf) * tf + OPEN;
      if (!cur || cur.m !== k) { cur = { m: k, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }; out.push(cur); }
      else { if (b.h > cur.h) cur.h = b.h; if (b.l < cur.l) cur.l = b.l; cur.c = b.c; cur.v += b.v; }
    }
    return out;
  };

  // ───────── 시작 ─────────
  D.init = async function () {
    var r = await Promise.all([getJSON('index.json?t=' + Date.now()), getJSON('stocks.json'), getJSON('calendar.json?t=' + Date.now())]);
    D.index = r[0] && r[0].stocks ? r[0] : { stocks: {} };
    D.updated = D.index.updated || null;
    D.master = r[1] || [];
    D.calendar = r[2] || [];
    try { var p = await fetch('api/ping'); D.local = p.ok && (await p.json()).local === true; } catch (e) { D.local = false; }
    var codes = Object.keys(D.index.stocks);
    if (codes.length && !D.calendar.length) { var d = await D.daily(codes[0]); if (d) D.calendar = d.d.slice(); }
    return codes.length > 0 && D.calendar.length > 0;
  };
  D.reload = async function () { memo = {}; return D.init(); };
  D.nameOf = function (code) {
    var s = D.index.stocks[code]; if (s && s.name) return s.name;
    for (var i = 0; i < D.master.length; i++) if (D.master[i][0] === code) return D.master[i][1];
    return code;
  };

  // ───────── 파일 읽기 ─────────
  function unpack(o) {
    var n = o.t.length, out = new Array(n);
    for (var i = 0; i < n; i++) out[i] = { m: o.t[i], o: o.o[i], h: o.h[i], l: o.l[i], c: o.c[i], v: o.v[i] };
    return out;
  }
  D.daily = function (code) {
    if (D.demo) return Promise.resolve(demoStock(code).daily);
    return once('d|' + code, async function () {
      var o = await getJSON('bars/' + code + '/d.json');
      return o && o.d && o.d.length ? o : null;
    });
  };
  function hourly(code) {
    return once('h|' + code, async function () {
      var o = await getJSON('bars/' + code + '/60.json'), map = {};
      if (o && o.t) for (var i = 0; i < o.t.length; i++) {
        var k = new Date((o.t[i] + 32400) * 1000), ymd = k.getUTCFullYear() * 10000 + (k.getUTCMonth() + 1) * 100 + k.getUTCDate();
        (map[ymd] || (map[ymd] = [])).push({ m: k.getUTCHours() * 60 + k.getUTCMinutes(), o: o.o[i], h: o.h[i], l: o.l[i], c: o.c[i], v: o.v[i] });
      }
      return map;
    });
  }
  function meta(code) {
    return once('m|' + code, async function () {
      var o = await getJSON('bars/' + code + '/meta.json?t=' + Date.now()), s = { 1: {}, 5: {} };
      if (o && o.days) ['1', '5'].forEach(function (k) { (o.days[k] || []).forEach(function (d) { s[k][d] = 1; }); });
      return s;
    });
  }
  function lowerBound(arr, x) { var lo = 0, hi = arr.length; while (lo < hi) { var mid = (lo + hi) >> 1; if (arr[mid] < x) lo = mid + 1; else hi = mid; } return lo; }

  /* 그날 종가(그날 거래가 없으면 그 전 마지막 종가) */
  D.closeOn = async function (code, ymd) {
    var d = await D.daily(code); if (!d) return null;
    var i = lowerBound(d.d, ymd + 1) - 1;
    return i >= 0 ? d.c[i] : null;
  };
  D.daysBefore = async function (code, ymd, n) {
    var d = await D.daily(code); if (!d) return [];
    var i = lowerBound(d.d, ymd);
    return d.d.slice(Math.max(0, i - n), i);
  };
  D.dailyDay = async function (code, ymd) {
    var d = await D.daily(code); if (!d) return null;
    var i = lowerBound(d.d, ymd);
    if (d.d[i] !== ymd) return null;
    var bar = { o: d.o[i], h: d.h[i], l: d.l[i], c: d.c[i], v: d.v[i] };
    return { ymd: ymd, iv: CLOSE - OPEN, bars: [{ m: OPEN, o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: bar.v }], daily: bar, prevClose: i > 0 ? d.c[i - 1] : null };
  };

  /* 그날 쓸 수 있는 가장 촘촘한 봉. iv = 봉 간격(분): 1, 5, 60 또는 390(일봉만 있는 날) */
  var dayCache = {}, dayKeys = [];
  D.dayBars = function (code, ymd) {
    var key = code + '|' + ymd;
    if (dayCache[key]) return dayCache[key];
    var p = loadDay(code, ymd);
    dayCache[key] = p; dayKeys.push(key);
    if (dayKeys.length > 600) delete dayCache[dayKeys.shift()];
    return p;
  };
  async function loadDay(code, ymd) {
    var base = await D.dailyDay(code, ymd);
    if (D.demo) return demoDay(code, ymd, base);
    var r = await Promise.all([meta(code), hourly(code)]), m = r[0], h = r[1], bars = null, iv = 0, f;
    if (m[1][ymd]) { f = await getJSON('bars/' + code + '/1/' + ymd + '.json'); if (f && f.t && f.t.length) { bars = unpack(f); iv = 1; } }
    if (!bars && m[5][ymd]) { f = await getJSON('bars/' + code + '/5/' + ymd + '.json'); if (f && f.t && f.t.length) { bars = unpack(f); iv = 5; } }
    if (!bars && h[ymd] && h[ymd].length) { bars = h[ymd].map(function (b) { return { m: b.m, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }; }); iv = 60; }
    if (!bars) return base;
    var daily = base ? base.daily : null, prev = base ? base.prevClose : await D.closeOn(code, ymd - 1);
    if (daily) {
      // 액면분할 등으로 예전에 저장한 분봉과 지금 일봉의 가격 단위가 달라졌으면 일봉에 맞춘다
      var k = daily.c / bars[bars.length - 1].c;
      if (k < 0.7 || k > 1.4) bars.forEach(function (b) { b.o = Math.round(b.o * k); b.h = Math.round(b.h * k); b.l = Math.round(b.l * k); b.c = Math.round(b.c * k); b.v = Math.round(b.v / k); });
    }
    return { ymd: ymd, iv: iv, bars: bars, daily: daily, prevClose: prev };
  }
  /* 차트의 지난 날짜용: 60분 이상 주기는 가벼운 60분봉 파일을 먼저 쓴다 */
  D.pastDay = async function (code, ymd, tf) {
    if (!D.demo && tf >= 60) {
      var h = await hourly(code);
      if (h[ymd] && h[ymd].length) return { ymd: ymd, iv: 60, bars: h[ymd] };
    }
    return D.dayBars(code, ymd);
  };

  // ───────── 가상 데이터(둘러보기용) ─────────
  var DEMO = [
    ['V00001', '가상전자', 71500, 0.018, 0.0002], ['V00002', '가상바이오', 184000, 0.034, 0.0006],
    ['V00003', '가상조선', 32850, 0.026, 0.0009], ['V00004', '가상배터리', 412000, 0.030, -0.0004],
    ['V00005', '가상지수ETF', 38450, 0.011, 0.0003]
  ];
  var demoMemo = {};
  function rng(seed) {
    var a = seed >>> 0;
    return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(6.283185307 * r()); }
  function rt(p) { var t = D.tick(p); return Math.max(t, Math.round(p / t) * t); }
  function genMinutes(seed, open, vol, drift) {
    var r = rng(seed), bars = [], p = open, n = 380, trend = 0, left = 0, sd = vol / Math.sqrt(n);
    for (var i = 0; i < n; i++) {
      if (left <= 0) { left = 10 + Math.floor(r() * 50); trend = (r() < 0.35 ? gauss(r) * sd * 0.9 : 0); }
      left--;
      var u = 1 + 1.6 * Math.exp(-i / 25) + 0.9 * Math.exp(-(n - i) / 30);
      var o = rt(p), hi = o, lo = o;
      for (var k = 0; k < 4; k++) { p = p * (1 + (gauss(r) * sd * u / 2) + trend / 4 + drift / n / 4); var q = rt(p); if (q > hi) hi = q; if (q < lo) lo = q; }
      var c = rt(p);
      bars.push({ m: OPEN + i, o: o, h: hi, l: lo, c: c, v: Math.round(u * (400 + 3000 * r() * r()) * (1 + 60 * Math.abs(c - o) / o) * (50000 / open + 0.3)) });
    }
    return bars;
  }
  function demoStock(code) {
    if (demoMemo[code]) return demoMemo[code];
    var def = DEMO.filter(function (x) { return x[0] === code; })[0];
    var s = { daily: { d: [], o: [], h: [], l: [], c: [], v: [] }, seeds: {}, def: def };
    if (!def) return (demoMemo[code] = { daily: null });
    var r = rng(parseInt(code.slice(1), 10) * 7919), p = def[2];
    for (var i = 0; i < D.calendar.length; i++) {
      var ymd = D.calendar[i], seed = Math.floor(r() * 1e9), open = rt(p * (1 + gauss(r) * def[3] * 0.35));
      var bars = genMinutes(seed, open, def[3], def[4]), hi = open, lo = open, v = 0;
      for (var k = 0; k < bars.length; k++) { if (bars[k].h > hi) hi = bars[k].h; if (bars[k].l < lo) lo = bars[k].l; v += bars[k].v; }
      p = bars[bars.length - 1].c;
      s.seeds[ymd] = [seed, open];
      s.daily.d.push(ymd); s.daily.o.push(open); s.daily.h.push(hi); s.daily.l.push(lo); s.daily.c.push(p); s.daily.v.push(v);
    }
    return (demoMemo[code] = s);
  }
  /* 실제 무료 데이터와 같은 조건을 흉내 낸다: 최근 약 30일은 1분봉, 60일은 5분봉, 그 이전은 60분봉 */
  function demoDay(code, ymd, base) {
    var s = demoStock(code);
    if (!base || !s.seeds || !s.seeds[ymd]) return base;
    var bars = genMinutes(s.seeds[ymd][0], s.seeds[ymd][1], s.def[3], s.def[4]);
    var age = D.calendar.length - 1 - lowerBound(D.calendar, ymd), iv = age < 21 ? 1 : age < 42 ? 5 : 60;
    return { ymd: ymd, iv: iv, bars: D.aggregate(bars, 1, iv), daily: base.daily, prevClose: base.prevClose };
  }
  D.enableDemo = function (today) {
    D.demo = true; memo = {}; dayCache = {}; dayKeys = []; demoMemo = {};
    var cal = [], dt = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    while (cal.length < 520) { var w = dt.getDay(); if (w !== 0 && w !== 6) cal.unshift(D.ymdOf(dt)); dt.setDate(dt.getDate() - 1); }
    D.calendar = cal;
    D.index = { stocks: {} };
    D.master = DEMO.map(function (x) { return [x[0], x[1], '가상']; });
    DEMO.forEach(function (x) { D.index.stocks[x[0]] = { name: x[1], mkt: '가상' }; });
  };

  return D;
});
