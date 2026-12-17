/* 화면: 종목 · 차트/주문 · 잔고 · 내역 · 계좌 */
(function () {
  'use strict';
  var OPEN = Sim.OPEN, CLOSE = Sim.CLOSE, UP = '#e0323c', DOWN = '#2563eb';
  var SPEEDS = [1, 10, 15, 20, 60, 120, 300, 600];
  var TFS = [[1, '1분'], [5, '5분'], [15, '15분'], [60, '60분'], ['D', '일']];
  var WD = ['일', '월', '화', '수', '목', '금', '토'];
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  var KEY = 'tp.v1';
  var S = { accounts: [], cur: null, code: null, tf: 1, speed: 20 };
  var ui = { view: 'stocks', playing: false, busy: false, acc: 0, P: {}, chart: null, eqChart: null, side: 'B', type: 'M', q: '', hist: 'T', sig: '', head: '', seq: 0, line: null };

  // ───────── 도구 ─────────
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function won(n) { return Math.round(n).toLocaleString('ko-KR'); }
  function sgn(n) { return (n > 0 ? '+' : '') + won(n); }
  function pct(r) { return (r > 0 ? '+' : '') + (r * 100).toFixed(2) + '%'; }
  function cls(n) { return n > 0 ? 'up' : n < 0 ? 'down' : 'flat'; }
  function hm(m) { return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + (m % 60)).slice(-2); }
  function ymdStr(y) { return Math.floor(y / 10000) + '.' + ('0' + Math.floor(y / 100) % 100).slice(-2) + '.' + ('0' + y % 100).slice(-2); }
  function ymdIso(y) { return ymdStr(y).replace(/\./g, '-'); }
  function isoYmd(s) { return parseInt(String(s).replace(/-/g, ''), 10); }
  function wd(y) { return WD[new Date(Math.floor(y / 10000), Math.floor(y / 100) % 100 - 1, y % 100).getDay()]; }
  function num(s) { var v = parseInt(String(s).replace(/[^0-9]/g, ''), 10); return isNaN(v) ? 0 : v; }
  function ivName(iv) { return iv === 1 ? '1분봉' : iv === 5 ? '5분봉' : iv === 60 ? '60분봉' : iv ? '일봉' : '없음'; }
  function acct() { for (var i = 0; i < S.accounts.length; i++) if (S.accounts[i].id === S.cur) return S.accounts[i]; return null; }
  function load() { try { var o = JSON.parse(localStorage.getItem(KEY)); if (o && o.accounts) S = o; } catch (e) {} }
  var saveT = null;
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} }
  function saveSoon() { if (!saveT) saveT = setTimeout(function () { saveT = null; save(); }, 1500); }
  var toastT = null;
  function toast(msg) { var t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 2600); }
  function modal(html) { var m = $('#modal'); m.innerHTML = '<div class="sheet">' + html + '</div>'; m.hidden = false; }
  function closeModal() { $('#modal').hidden = true; $('#modal').innerHTML = ''; }
  function ask(msg, yesLabel, onYes) {
    modal('<h3>확인</h3><p>' + esc(msg) + '</p><div class="row2" style="margin-top:14px"><button class="btn ghost" id="k-no" type="button">취소</button><button class="btn" id="k-yes" type="button">' + esc(yesLabel) + '</button></div>');
    $('#k-no').onclick = closeModal;
    $('#k-yes').onclick = function () { closeModal(); onYes(); };
  }
  function moneyInput(el) { el.addEventListener('input', function () { var v = num(el.value); el.value = v ? won(v) : ''; }); }
  function lowerBound(arr, x) { var lo = 0, hi = arr.length; while (lo < hi) { var mid = (lo + hi) >> 1; if (arr[mid] < x) lo = mid + 1; else hi = mid; } return lo; }

  // ───────── 시세 ─────────
  async function quote(code) {
    var a = acct(); if (!a) return null;
    var day = await D.dayBars(code, a.ymd);
    var px = Sim.priceAt(day, a.min), prev = day ? day.prevClose : await D.closeOn(code, a.ymd - 1);
    var q = { day: day, live: px != null, price: px != null ? px : prev, prev: prev, iv: day ? day.iv : null };
    ui.P[code] = q;
    return q;
  }
  function priceOf(code) { var q = ui.P[code]; return q ? q.price : null; }
  async function loadHeld() { var a = acct(); if (!a) return; var c = Object.keys(a.pos); for (var i = 0; i < c.length; i++) await quote(c[i]); }
  function totals() {
    var a = acct(), e = Sim.equity(a, priceOf), net = Sim.netDeposit(a);
    var cur = { ymd: a.ymd, eq: e.eq, net: net }, last = a.snaps[a.snaps.length - 1];
    var t = Sim.twr(a.snaps, last && last.ymd === a.ymd && !last.pre && a.min >= CLOSE ? null : cur);
    var real = 0; a.trades.forEach(function (x) { real += x.pnl; });
    return { eq: e.eq, cash: e.cash, stock: e.stock, net: net, pl: e.eq - net, ret: net > 0 ? (e.eq - net) / net : 0, twr: t, real: real };
  }

  // ───────── 상단 ─────────
  function renderTop() {
    var a = acct();
    $('#demo-bar').hidden = !D.demo;
    $('#t-acct').textContent = a ? a.name : '연습 계좌 만들기';
    if (!a) { $('#t-eq').textContent = '-'; $('#t-ret').textContent = ''; $('#t-date').textContent = '-'; $('#t-time').textContent = '--:--'; $('#t-state').textContent = ''; return; }
    var t = totals();
    $('#t-eq').textContent = won(t.eq);
    $('#t-ret').textContent = pct(t.ret); $('#t-ret').className = 'ret ' + cls(t.pl);
    $('#t-date').textContent = ymdStr(a.ymd) + ' (' + wd(a.ymd) + ')';
    $('#t-time').textContent = hm(a.min);
    var last = D.calendar[D.calendar.length - 1];
    $('#t-state').textContent = a.ymd === last && a.min >= CLOSE ? '마지막 시점' : a.min >= CLOSE ? '장 마감' : '';
    var pb = $('#c-play'); pb.textContent = ui.playing ? '❚❚' : '▶'; pb.classList.toggle('on', ui.playing);
  }
  function setPlaying(on) { ui.playing = on; ui.acc = 0; renderTop(); }

  // ───────── 시간 이동 ─────────
  async function move(target, showBusy) {
    var a = acct(); if (!a || ui.busy) return;
    ui.busy = true;
    if (showBusy) $('#busy').hidden = false;
    try {
      var r = await Sim.advance(a, D, target);
      if (r.fills.length) toast('지정가 체결: ' + r.fills.map(function (f) { return f.name + ' ' + (f.side === 'B' ? '매수 ' : '매도 ') + won(f.qty) + '주 @' + won(f.price); }).join(', '));
      if (r.end && ui.playing) { setPlaying(false); toast('받아 둔 차트의 마지막 시점입니다'); }
    } catch (e) { console.error(e); toast('이동 중 오류: ' + e.message); setPlaying(false); }
    ui.busy = false; $('#busy').hidden = true;
    await refresh(); saveSoon();
  }
  function tickTarget(dm) {
    var a = acct();
    if (a.min >= CLOSE) { var n = Sim.nextDay(D.calendar, a.ymd); return n ? { ymd: n, min: OPEN } : null; }
    return { ymd: a.ymd, min: Math.min(CLOSE, a.min + dm) };
  }
  function tick() {
    if (!ui.playing || ui.busy || !acct()) return;
    ui.acc += S.speed * 0.2 / 60;
    if (ui.acc < 1) return;
    var dm = Math.floor(ui.acc); ui.acc -= dm;
    var t = tickTarget(dm);
    if (!t) { setPlaying(false); toast('받아 둔 차트의 마지막 시점입니다'); return; }
    move(t);
  }
  async function nextBar() {
    var a = acct(); if (!a) return;
    var code = S.code || Object.keys(a.pos)[0], day = code ? await D.dayBars(code, a.ymd) : null;
    var e = a.min >= CLOSE ? null : Sim.nextEvent(day, a.min);
    if (e == null) { var n = Sim.nextDay(D.calendar, a.ymd); if (!n) return toast('받아 둔 차트의 마지막 시점입니다'); return move({ ymd: n, min: OPEN }); }
    move({ ymd: a.ymd, min: e });
  }
  function nextDayBtn() {
    var a = acct(); if (!a) return;
    var n = Sim.nextDay(D.calendar, a.ymd);
    if (!n) { if (a.min < CLOSE) return move({ ymd: a.ymd, min: CLOSE }); return toast('받아 둔 차트의 마지막 시점입니다'); }
    move({ ymd: n, min: OPEN });
  }
  function jumpModal() {
    var a = acct(); if (!a) return;
    var last = D.calendar[D.calendar.length - 1];
    modal('<h3>날짜 이동</h3><p>지금 ' + ymdStr(a.ymd) + ' ' + hm(a.min) + ' 에서 앞으로만 이동합니다. 지나가는 동안 보유 종목은 그대로 들고 가고, 걸어 둔 지정가 주문과 예약 입금은 그 사이에 처리됩니다.</p>' +
      '<div class="form"><div class="f"><label>이동할 날짜 (그날 09:00 로 이동)</label><input id="j-date" type="date" min="' + ymdIso(a.ymd) + '" max="' + ymdIso(last) + '" value="' + ymdIso(Sim.nextDay(D.calendar, a.ymd) || a.ymd) + '"></div>' +
      '<p class="hint" id="j-res"></p>' +
      '<div class="row2" style="margin-top:12px"><button class="btn ghost" id="j-cancel">취소</button><button class="btn" id="j-go">이동</button></div>' +
      '<button class="btn line wide" id="j-end" style="margin-top:8px">마지막 시점(' + ymdStr(last) + ' 15:30)까지 한 번에</button></div>');
    async function res() {
      var y = isoYmd($('#j-date').value), d = Sim.dayOnOrAfter(D.calendar, y), el = $('#j-res');
      if (!el) return;
      if (!d) { el.textContent = '받아 둔 차트 범위를 벗어난 날짜입니다.'; return; }
      var txt = d !== y ? '휴장일이라 다음 거래일 ' + ymdStr(d) + ' 로 이동합니다. ' : '';
      if (S.code) { var day = await D.dayBars(S.code, d); txt += D.nameOf(S.code) + '의 이 날짜 차트: ' + ivName(day && day.iv); }
      if ($('#j-res')) $('#j-res').textContent = txt;
    }
    $('#j-date').addEventListener('change', res); res();
    $('#j-cancel').onclick = closeModal;
    $('#j-go').onclick = function () { var y = isoYmd($('#j-date').value); if (!y || y <= a.ymd) return toast('현재 시점 이후의 날짜를 고르세요'); closeModal(); setPlaying(false); move({ ymd: y, min: OPEN }, true); };
    $('#j-end').onclick = function () { closeModal(); setPlaying(false); move({ ymd: 99991231, min: CLOSE }, true).then(function () { go('balance'); }); };
  }

  // ───────── 화면 전환 ─────────
  function killCharts() {
    if (ui.chart) { ui.chart.remove(); ui.chart = null; ui.line = null; }
    if (ui.eqChart) { ui.eqChart.remove(); ui.eqChart = null; }
  }
  function go(view) {
    ui.view = view; killCharts();
    $$('#tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.view === view); });
    window.scrollTo(0, 0);
    render();
  }
  function needAcct() {
    return '<div class="card empty"><b>연습 계좌가 없습니다</b>시작일과 시작 금액을 정해 계좌를 먼저 만드세요.<div style="margin-top:14px"><button class="btn" data-go="account">계좌 만들기</button></div></div>';
  }
  function noData() {
    var h = '<div class="card empty"><b>아직 받아 둔 차트가 없습니다</b>';
    if (D.local) h += '아래 검색창에서 종목을 찾아 [차트 받기]를 누르면 이 PC에 저장됩니다.';
    else h += 'GitHub의 자동 수집이 한 번 끝나면 여기에 종목이 나타납니다.<br>그 전에 화면을 먼저 보고 싶으면 가상 데이터로 둘러볼 수 있습니다.<div style="margin-top:14px"><button class="btn" id="demo-on">가상 데이터로 둘러보기</button></div>';
    return h + '</div>';
  }
  function render() {
    var v = $('#view'), a = acct(), has = Object.keys(D.index.stocks).length > 0;
    if (ui.view === 'stocks') return viewStocks(v, has);
    if (ui.view === 'account') return viewAccount(v, has);
    if (!has) { v.innerHTML = noData(); return; }
    if (!a) { v.innerHTML = needAcct(); return; }
    if (ui.view === 'chart') return viewChart(v);
    if (ui.view === 'balance') return viewBalance(v);
    if (ui.view === 'history') return viewHistory(v);
  }
  async function refresh() {
    await loadHeld();
    renderTop();
    if (ui.view === 'chart' && ui.chart) await updateChartView();
    else if (ui.view === 'balance') viewBalance($('#view'), true);
    else if (ui.view === 'stocks') fillStockPrices();
  }

  // ───────── 종목 ─────────
  function viewStocks(v, has) {
    v.innerHTML = (has ? '' : noData()) +
      '<div class="card pad"><input id="s-q" type="search" placeholder="종목명 또는 종목코드 검색" value="' + esc(ui.q) + '" autocomplete="off"></div>' +
      '<div class="card list" id="s-list"></div>';
    $('#s-q').addEventListener('input', function (e) { ui.q = e.target.value; stockList(); });
    stockList();
  }
  function stockList() {
    var a = acct(), q = ui.q.trim().toUpperCase(), st = D.index.stocks, rows = [], seen = {};
    Object.keys(st).forEach(function (c) {
      var n = st[c].name || c;
      if (!q || c.indexOf(q) >= 0 || n.toUpperCase().indexOf(q) >= 0) { rows.push([c, n, st[c].mkt || '', true]); seen[c] = 1; }
    });
    rows.sort(function (x, y) { var hx = a && a.pos[x[0]] ? 0 : 1, hy = a && a.pos[y[0]] ? 0 : 1; return hx - hy || x[1].localeCompare(y[1], 'ko'); });
    if (q && !D.demo) {
      var extra = [];
      for (var i = 0; i < D.master.length && extra.length < 40; i++) {
        var m = D.master[i];
        if (!seen[m[0]] && (m[0].indexOf(q) >= 0 || m[1].toUpperCase().indexOf(q) >= 0)) { extra.push([m[0], m[1], m[2] || '', false]); seen[m[0]] = 1; }
      }
      rows = rows.concat(extra);
      if (/^[0-9A-Z]{6}$/.test(q) && !seen[q]) rows.push([q, '종목코드 ' + q, '', false]);
    }
    var h = rows.map(function (r) {
      var own = a && a.pos[r[0]] ? ' <span class="tag own">보유</span>' : '';
      return '<button class="row" type="button" data-code="' + esc(r[0]) + '" data-has="' + (r[3] ? 1 : 0) + '"><div class="l"><b>' + esc(r[1]) + own + '</b><small>' + esc(r[0]) + (r[2] ? ' · ' + esc(r[2]) : '') + '</small></div>' +
        (r[3] ? '<div class="r"><b class="px num">&nbsp;</b><small class="chg">&nbsp;</small></div>' : '<div class="r"><span class="tag">차트 없음</span></div>') + '</button>';
    }).join('');
    $('#s-list').innerHTML = h || '<div class="empty">' + (q ? '검색 결과가 없습니다. 종목코드 6자리를 그대로 입력해도 됩니다.' : '받아 둔 종목이 없습니다.') + '</div>';
    fillStockPrices();
  }
  async function fillStockPrices() {
    if (!acct()) return;
    var rows = $$('#s-list .row[data-has="1"]');
    for (var i = 0; i < rows.length; i++) {
      var el = rows[i], q = await quote(el.dataset.code);
      if (!el.isConnected || !q || q.price == null) continue;
      var d = q.prev ? q.price - q.prev : 0;
      $('.px', el).textContent = won(q.price); $('.px', el).className = 'px num ' + cls(d);
      $('.chg', el).textContent = q.prev ? pct(d / q.prev) : ''; $('.chg', el).className = 'chg ' + cls(d);
    }
  }
  function addStockModal(code, name) {
    var h = '<h3>' + esc(name) + ' <small style="color:#8b95a1">' + esc(code) + '</small></h3>';
    if (D.local) {
      h += '<p>이 종목의 차트를 지금 받아 이 PC에 저장합니다. 1~2분 걸립니다.</p><pre id="a-log" hidden></pre><div class="row2" style="margin-top:12px"><button class="btn ghost" id="a-cancel">닫기</button><button class="btn" id="a-get">차트 받기</button></div>';
    } else {
      var m = /^([^.]+)\.github\.io$/.exec(location.hostname), repo = location.pathname.split('/')[1];
      h += '<p>이 종목은 아직 차트를 받아 두지 않았습니다.</p><p><b>추가 방법</b>: GitHub 저장소의 <code>watchlist.txt</code> 파일에 <code>' + esc(code) + '</code> 를 한 줄 추가하고 저장하면, 몇 분 뒤 자동으로 수집되어 목록에 나타납니다.</p>';
      if (m && repo) h += '<p><a class="btn line wide" target="_blank" rel="noopener" href="https://github.com/' + esc(m[1]) + '/' + esc(repo) + '/edit/main/watchlist.txt">watchlist.txt 열기</a></p>';
      h += '<p class="hint">집 PC에서 실행 중이라면 이 창에 [차트 받기] 버튼이 나옵니다.</p><button class="btn ghost wide" id="a-cancel" style="margin-top:8px">닫기</button>';
    }
    modal(h);
    $('#a-cancel').onclick = closeModal;
    if ($('#a-get')) $('#a-get').onclick = async function () {
      var b = $('#a-get'), log = $('#a-log'); b.disabled = true; b.textContent = '받는 중…';
      try {
        var r = await fetch('api/collect?code=' + encodeURIComponent(code), { method: 'POST' }), o = await r.json();
        if (!$('#a-log')) return;
        log.hidden = false; log.textContent = o.log || '';
        if (o.ok) {
          await D.reload(); toast('차트를 받았습니다');
          if (D.index.stocks[code]) { closeModal(); S.code = code; save(); go(acct() ? 'chart' : 'account'); return; }
        }
        b.textContent = '다시 시도'; b.disabled = false;
      } catch (e) { log.hidden = false; log.textContent = '실패: ' + e.message; b.textContent = '다시 시도'; b.disabled = false; }
    };
  }

  // ───────── 차트·주문 ─────────
  function viewChart(v) {
    var a = acct();
    if (!S.code || !D.index.stocks[S.code]) S.code = Object.keys(D.index.stocks)[0];
    var name = D.nameOf(S.code);
    v.innerHTML = '<div class="cv">' +
      '<section class="card quote c-quote"><div class="q-name"><b>' + esc(name) + '</b><span>' + esc(S.code) + '</span></div><div class="q-price"><b id="q-px" class="num">-</b><span id="q-chg"></span></div><div class="q-sub" id="q-sub"></div></section>' +
      '<section class="card c-chart"><div class="tfs">' + TFS.map(function (t) { return '<button type="button" data-tf="' + t[0] + '"' + (String(S.tf) === String(t[0]) ? ' class="on"' : '') + '>' + t[1] + '</button>'; }).join('') + '<span class="res" id="q-res"></span></div><div id="chart"></div>' +
      '<div class="legend"><span><i style="background:#f59e0b"></i>5</span><span><i style="background:#8b5cf6"></i>20</span><span><i style="background:#10b981"></i>60 이동평균</span><span style="margin-left:auto">▲ 매수 ▼ 매도</span></div>' +
      '<div class="quick"><span>빠른 시장가</span><select id="k-pct" aria-label="비중"><option value="0.1">10%</option><option value="0.25" selected>25%</option><option value="0.5">50%</option><option value="1">100%</option></select><button class="btn sm red" type="button" data-quick="B">매수</button><button class="btn sm blue" type="button" data-quick="S">매도</button></div></section>' +
      '<section class="card pad order c-order">' +
      '<div class="seg side"><button type="button" data-side="B">매수</button><button type="button" data-side="S">매도</button></div>' +
      '<div class="seg type" style="margin-top:8px"><button type="button" data-type="M">시장가</button><button type="button" data-type="L">지정가</button></div>' +
      '<div class="f" id="o-prow"><label>가격</label><div class="stepper"><button type="button" data-step="-1">−</button><input id="o-price" inputmode="numeric" autocomplete="off"><button type="button" data-step="1">+</button></div></div>' +
      '<div class="f"><label>수량</label><div class="stepper"><button type="button" data-qstep="-1">−</button><input id="o-qty" inputmode="numeric" autocomplete="off" placeholder="0"><button type="button" data-qstep="1">+</button></div></div>' +
      '<div class="chips"><button type="button" data-pct="0.1">10%</button><button type="button" data-pct="0.25">25%</button><button type="button" data-pct="0.5">50%</button><button type="button" data-pct="1">최대</button></div>' +
      '<dl class="kv"><dt id="o-availk">주문가능</dt><dd id="o-avail">-</dd><dt>주문금액</dt><dd id="o-amt">-</dd><dt>수수료·세금</dt><dd id="o-fee">-</dd><dt>보유</dt><dd id="o-hold">-</dd></dl>' +
      '<div class="note" id="o-note"></div><button class="btn wide" id="o-go" type="button">매수</button></section>' +
      '<section class="card c-open"><div class="pad" style="padding-bottom:4px"><h3>미체결 주문</h3></div><div class="list" id="o-open"></div></section></div>';
    moneyInput($('#o-price')); moneyInput($('#o-qty'));
    $('#o-price').addEventListener('input', orderInfo); $('#o-qty').addEventListener('input', orderInfo);
    var el = $('#chart');
    ui.chart = LightweightCharts.createChart(el, {
      autoSize: true,
      layout: { background: { color: '#ffffff' }, textColor: '#4e5968', fontSize: 11 },
      grid: { vertLines: { color: '#f2f4f6' }, horzLines: { color: '#f2f4f6' } },
      rightPriceScale: { borderColor: '#e5e8eb' },
      timeScale: { borderColor: '#e5e8eb', timeVisible: true, secondsVisible: false, rightOffset: 4 },
      crosshair: { mode: 0 },
      handleScroll: { vertTouchDrag: false },
      localization: { locale: 'ko-KR', priceFormatter: function (p) { return Math.round(p).toLocaleString('ko-KR'); } }
    });
    var c = ui.chart;
    ui.cs = c.addCandlestickSeries({ upColor: UP, downColor: DOWN, borderUpColor: UP, borderDownColor: DOWN, wickUpColor: UP, wickDownColor: DOWN, priceFormat: { type: 'price', precision: 0, minMove: 1 } });
    ui.cs.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.24 } });
    ui.vs = c.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false });
    c.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    var lo = { lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };
    ui.ma = [[5, '#f59e0b'], [20, '#8b5cf6'], [60, '#10b981']].map(function (m) { return [m[0], c.addLineSeries(Object.assign({ color: m[1] }, lo))]; });
    ui.sig = ''; ui.head = ''; ui.len = 0;
    orderUi();
    updateChartView();
  }
  function orderUi() {
    $$('.seg.side button').forEach(function (b) { b.classList.toggle('on', b.dataset.side === ui.side); });
    $$('.seg.type button').forEach(function (b) { b.classList.toggle('on', b.dataset.type === ui.type); });
    $('#o-prow').style.display = ui.type === 'L' ? '' : 'none';
    var g = $('#o-go'); g.textContent = (ui.type === 'L' ? '지정가 ' : '시장가 ') + (ui.side === 'B' ? '매수' : '매도'); g.className = 'btn wide ' + (ui.side === 'B' ? 'red' : 'blue');
    if (ui.type === 'L' && !num($('#o-price').value)) { var p = priceOf(S.code); if (p) $('#o-price').value = won(p); }
    orderInfo();
  }
  function orderPrice() { return ui.type === 'L' ? num($('#o-price').value) : (priceOf(S.code) || 0); }
  function orderInfo() {
    var a = acct(); if (!a || !$('#o-go')) return;
    var q = ui.P[S.code], px = orderPrice(), qty = num($('#o-qty').value), amt = px * qty, pos = a.pos[S.code];
    var fee = Math.floor(amt * a.feeRate + 1e-6) + (ui.side === 'S' ? Math.floor(amt * a.taxRate + 1e-6) : 0);
    $('#o-availk').textContent = ui.side === 'B' ? '주문가능' : '매도가능';
    $('#o-avail').textContent = ui.side === 'B' ? won(Sim.availCash(a)) + '원 · 최대 ' + won(Sim.maxBuyQty(a, px)) + '주' : won(Sim.availQty(a, S.code)) + '주';
    $('#o-amt').textContent = qty ? won(amt) + '원' : '-';
    $('#o-fee').textContent = qty ? won(fee) + '원' : '-';
    if (pos && q && q.price != null) { var pl = pos.qty * q.price - pos.cost; $('#o-hold').innerHTML = won(pos.qty) + '주 · 평단 ' + won(pos.cost / pos.qty) + ' · <span class="' + cls(pl) + '">' + sgn(pl) + ' (' + pct(pl / pos.cost) + ')</span>'; }
    else $('#o-hold').textContent = '없음';
    var note = '';
    if (!q || !q.day) note = '이 날짜에는 이 종목의 차트가 없어 주문할 수 없습니다.';
    else if (!q.live) note = '아직 오늘 첫 거래가 시작되지 않았습니다.';
    $('#o-note').textContent = note;
    $('#o-go').disabled = !!note;
  }
  /* 차트 바로 아래 버튼: 주문가능 금액(매수)·보유 수량(매도)의 일정 비율을 지금 가격에 바로 체결 */
  async function quickOrder(side) {
    var a = acct(), code = S.code, name = D.nameOf(code), q = await quote(code), f = parseFloat($('#k-pct').value);
    if (!q || !q.day || !q.live) return toast('지금은 주문할 수 없습니다');
    var qty = Math.floor((side === 'B' ? Sim.maxBuyQty(a, q.price) : Sim.availQty(a, code)) * f);
    if (!qty) return toast(side === 'B' ? '주문가능 금액이 부족합니다' : '매도할 수량이 없습니다');
    var r = side === 'B' ? Sim.execBuy(a, code, name, qty, q.price) : Sim.execSell(a, code, name, qty, q.price);
    if (!r.ok) return toast(r.msg);
    if (a.min >= CLOSE) await Sim.snapshot(a, D);
    toast(name + ' ' + (side === 'B' ? '매수 ' : '매도 ') + won(qty) + '주 체결 @' + won(q.price) + (side === 'S' ? ' · 실현손익 ' + sgn(r.trade.pnl) : ''));
    ui.sig = ''; save(); refresh();
  }
  async function submitOrder() {
    var a = acct(), code = S.code, name = D.nameOf(code), q = await quote(code);
    if (!q || !q.day || !q.live) return toast('지금은 주문할 수 없습니다');
    var qty = num($('#o-qty').value), cur = q.price, r;
    if (!qty) return toast('수량을 입력하세요');
    if (ui.type === 'M') r = ui.side === 'B' ? Sim.execBuy(a, code, name, qty, cur) : Sim.execSell(a, code, name, qty, cur);
    else {
      var lp = num($('#o-price').value);
      if (!lp) return toast('가격을 입력하세요');
      if (a.min >= CLOSE) return toast('장 마감 후에는 지정가 주문을 낼 수 없습니다');
      if (ui.side === 'B' && lp >= cur) r = Sim.execBuy(a, code, name, qty, cur, '지정가');
      else if (ui.side === 'S' && lp <= cur) r = Sim.execSell(a, code, name, qty, cur, '지정가');
      else { r = Sim.placeLimit(a, { code: code, name: name, side: ui.side, price: lp, qty: qty }); if (r.ok) { toast('지정가 주문을 걸었습니다. 가격이 닿으면 체결됩니다'); $('#o-qty').value = ''; save(); return refresh(); } }
    }
    if (!r.ok) return toast(r.msg);
    if (a.min >= CLOSE) await Sim.snapshot(a, D);
    toast(name + ' ' + (r.trade.side === 'B' ? '매수 ' : '매도 ') + won(r.trade.qty) + '주 체결 @' + won(r.trade.price) + (r.trade.side === 'S' ? ' · 실현손익 ' + sgn(r.trade.pnl) : ''));
    $('#o-qty').value = ''; ui.sig = ''; save(); refresh();
  }

  var past = {};
  function mk(ymd, b) { return { time: D.ts(ymd, b.m), open: b.o, high: b.h, low: b.l, close: b.c, v: b.v }; }
  async function pastAgg(code, ymd, tf) {
    var k = code + '|' + ymd + '|' + tf + '|' + (D.demo ? 1 : 0);
    if (past[k]) return past[k];
    var day = await D.pastDay(code, ymd, tf), out = [];
    if (day) out = D.aggregate(day.bars, day.iv, tf).map(function (b) { return mk(ymd, b); });
    past[k] = out; return out;
  }
  async function buildSeries(a, code, tf) {
    var today = await D.dayBars(code, a.ymd), out = [], vis = today ? Sim.visibleBars(today, a.min) : [];
    function push(b) { if (!out.length || b.time > out[out.length - 1].time) out.push(b); }
    if (tf === 'D') {
      var d = await D.daily(code); if (!d) return out;
      var i = lowerBound(d.d, a.ymd);
      for (var k = Math.max(0, i - 400); k < i; k++) push({ time: D.ts(d.d[k], 0), open: d.o[k], high: d.h[k], low: d.l[k], close: d.c[k], v: d.v[k] });
      if (today && a.min >= CLOSE && today.daily) push({ time: D.ts(a.ymd, 0), open: today.daily.o, high: today.daily.h, low: today.daily.l, close: today.daily.c, v: today.daily.v });
      else if (vis.length) {
        var t = { time: D.ts(a.ymd, 0), open: vis[0].o, high: vis[0].h, low: vis[0].l, close: vis[vis.length - 1].c, v: 0 };
        vis.forEach(function (b) { if (b.h > t.high) t.high = b.h; if (b.l < t.low) t.low = b.l; t.v += b.v; });
        push(t);
      }
      return out;
    }
    var prev = await D.daysBefore(code, a.ymd, { 1: 2, 5: 5, 15: 10, 60: 40 }[tf]);
    var parts = await Promise.all(prev.map(function (y) { return pastAgg(code, y, tf); }));
    parts.forEach(function (p) { p.forEach(push); });
    if (today) {
      D.aggregate(vis, today.iv, tf).forEach(function (b) { push(mk(a.ymd, b)); });
      if (a.min >= CLOSE && today.daily && vis.length) {
        var L = out[out.length - 1], c = today.daily.c;
        out[out.length - 1] = { time: L.time, open: L.open, high: Math.max(L.high, c), low: Math.min(L.low, c), close: c, v: L.v };
      }
    }
    return out;
  }
  function sma(bars, n) {
    var out = [], s = 0;
    for (var i = 0; i < bars.length; i++) { s += bars[i].close; if (i >= n) s -= bars[i - n].close; if (i >= n - 1) out.push({ time: bars[i].time, value: s / n }); }
    return out;
  }
  async function updateChartView() {
    var a = acct(), code = S.code, tf = S.tf, my = ++ui.seq;
    var q = await quote(code), bars = await buildSeries(a, code, tf);
    if (my !== ui.seq || !ui.chart || ui.view !== 'chart') return;
    // 시세
    var d = q.prev && q.price != null ? q.price - q.prev : 0;
    $('#q-px').textContent = q.price != null ? won(q.price) : '-'; $('#q-px').className = 'num ' + cls(d);
    $('#q-chg').textContent = q.prev && q.price != null ? sgn(d) + ' (' + pct(d / q.prev) + ')' : ''; $('#q-chg').className = cls(d);
    var vis = q.day ? Sim.visibleBars(q.day, a.min) : [], o = '', hi = 0, lo = 0, vol = 0;
    if (a.min >= CLOSE && q.day && q.day.daily) { o = q.day.daily.o; hi = q.day.daily.h; lo = q.day.daily.l; vol = q.day.daily.v; }
    else if (vis.length) { o = vis[0].o; hi = vis[0].h; lo = vis[0].l; vis.forEach(function (b) { if (b.h > hi) hi = b.h; if (b.l < lo) lo = b.l; vol += b.v; }); }
    $('#q-sub').innerHTML = vis.length ? '<span>시가 ' + won(o) + '</span><span>고가 ' + won(hi) + '</span><span>저가 ' + won(lo) + '</span><span>거래량 ' + won(vol) + '</span>' : '<span>전일 종가 ' + (q.prev ? won(q.prev) : '-') + '</span>';
    $('#q-res').textContent = '이 날짜 차트: ' + ivName(q.iv);
    // 차트
    var last = bars[bars.length - 1], head = code + '|' + tf + '|' + (bars.length ? bars[0].time : 0);
    var sig = head + '|' + bars.length + '|' + (last ? last.time + ',' + last.high + ',' + last.low + ',' + last.close + ',' + last.v : '') + '|' + a.trades.length;
    if (sig !== ui.sig) {
      var vd = function (b) { return { time: b.time, value: b.v, color: b.close >= b.open ? 'rgba(224,50,60,.45)' : 'rgba(37,99,235,.45)' }; };
      var cd = function (b) { return { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close }; };
      if (head !== ui.head || bars.length < ui.len || !ui.len) {
        var edge = head.split('|').slice(0, 2).join('|') === ui.head.split('|').slice(0, 2).join('|') && ui.chart.timeScale().scrollPosition() > -2;
        ui.cs.setData(bars.map(cd)); ui.vs.setData(bars.map(vd));
        if (head.split('|').slice(0, 2).join('|') !== ui.head.split('|').slice(0, 2).join('|')) ui.chart.timeScale().setVisibleLogicalRange({ from: Math.max(-2, bars.length - 110), to: bars.length + 4 });
        else if (edge) ui.chart.timeScale().scrollToRealTime();
      } else {
        for (var i = Math.max(0, ui.len - 1); i < bars.length; i++) { ui.cs.update(cd(bars[i])); ui.vs.update(vd(bars[i])); }
      }
      ui.ma.forEach(function (m) { m[1].setData(sma(bars, m[0])); });
      // 내 매매 표시
      var marks = [];
      a.trades.forEach(function (t) {
        if (t.code !== code || !bars.length) return;
        var tt = D.ts(t.ymd, tf === 'D' ? 0 : t.min), lo2 = 0, hi2 = bars.length;
        while (lo2 < hi2) { var mid = (lo2 + hi2) >> 1; if (bars[mid].time <= tt) lo2 = mid + 1; else hi2 = mid; }
        if (lo2 === 0) return;
        marks.push({ time: bars[lo2 - 1].time, position: t.side === 'B' ? 'belowBar' : 'aboveBar', color: t.side === 'B' ? UP : DOWN, shape: t.side === 'B' ? 'arrowUp' : 'arrowDown', text: (t.side === 'B' ? '매수 ' : '매도 ') + won(t.price) });
      });
      marks.sort(function (x, y) { return x.time - y.time; });
      ui.cs.setMarkers(marks);
      ui.sig = sig; ui.head = head; ui.len = bars.length;
    }
    var pos = a.pos[code], avg = pos ? Math.round(pos.cost / pos.qty) : null;
    if (ui.avg !== avg || !ui.line) {
      if (ui.line) { ui.cs.removePriceLine(ui.line); ui.line = null; }
      if (avg) ui.line = ui.cs.createPriceLine({ price: avg, color: '#6b7684', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: '평단' });
      ui.avg = avg;
    }
    orderInfo(); openOrders();
  }
  function openOrders() {
    var a = acct(), el = $('#o-open'); if (!el) return;
    el.innerHTML = a.orders.length ? a.orders.map(function (o) {
      return '<div class="row"><div class="l"><b><span class="' + (o.side === 'B' ? 'up' : 'down') + '">' + (o.side === 'B' ? '매수' : '매도') + '</span> ' + esc(o.name) + '</b><small>' + ymdStr(o.ymd) + ' ' + hm(o.min) + ' 주문 · ' + won(o.price) + '원 × ' + won(o.qty) + '주</small></div><button class="btn sm ghost" type="button" data-cancel="' + o.id + '">취소</button></div>';
    }).join('') : '<div class="empty" style="padding:14px">걸어 둔 지정가 주문이 없습니다.</div>';
  }

  // ───────── 잔고 ─────────
  function viewBalance(v, soft) {
    var a = acct(), t = totals(), codes = Object.keys(a.pos);
    var rows = codes.map(function (c) {
      var p = a.pos[c], px = priceOf(c), val = p.qty * (px == null ? p.cost / p.qty : px), pl = val - p.cost;
      return '<button class="row" type="button" data-open="' + esc(c) + '"><div class="l"><b>' + esc(p.name || D.nameOf(c)) + '</b><small>' + won(p.qty) + '주 · 평단 ' + won(p.cost / p.qty) + ' · 현재 ' + (px == null ? '-' : won(px)) + '</small></div><div class="r"><b class="num">' + won(val) + '</b><small class="' + cls(pl) + '">' + sgn(pl) + ' (' + pct(pl / p.cost) + ')</small></div></button>';
    }).join('');
    var last = D.calendar[D.calendar.length - 1], end = a.ymd === last && a.min >= CLOSE;
    var sum = '<div class="lbl" style="font-size:12px;color:#8b95a1">' + (end ? '최종 결과 · ' : '') + ymdStr(a.startYmd) + ' 시작 → ' + ymdStr(a.ymd) + ' ' + hm(a.min) + ' 기준</div><div class="big">' + won(t.eq) + '<span style="font-size:15px;font-weight:500"> 원</span></div>' +
      '<div class="pl ' + cls(t.pl) + '">' + sgn(t.pl) + '원 (' + pct(t.ret) + ')</div>' +
      '<div class="grid2"><div><span>예수금</span><b>' + won(t.cash) + '</b></div><div><span>주식 평가금액</span><b>' + won(t.stock) + '</b></div>' +
      '<div><span>넣은 돈 합계</span><b>' + won(t.net) + '</b></div><div><span>실현손익(수수료·세금 뺀)</span><b class="' + cls(t.real) + '">' + sgn(t.real) + '</b></div>' +
      '<div><span>수익률(넣은 돈 대비)</span><b class="' + cls(t.ret) + '">' + pct(t.ret) + '</b></div><div><span>시간가중수익률</span><b class="' + cls(t.twr) + '">' + pct(t.twr) + '</b></div></div>' +
      '<p class="hint">넣은 돈 대비 수익률은 (총자산 − 넣은 돈) ÷ 넣은 돈입니다. 시간가중수익률은 중간에 돈을 더 넣거나 뺀 효과를 빼고 매매 성과만 본 값입니다.</p>';
    if (soft && $('#b-sum')) { $('#b-sum').innerHTML = sum; $('#b-list').innerHTML = rows || '<div class="empty">보유 종목이 없습니다.</div>'; drawEq(); return; }
    v.innerHTML = '<div class="cols"><section class="card pad sum" id="b-sum">' + sum + '</section>' +
      '<section class="card"><div class="pad" style="padding-bottom:4px"><h3>자산 추이<small>매일 종가 기준 · 회색은 넣은 돈</small></h3></div><div id="eqchart"></div></section></div>' +
      '<section class="card" style="margin-top:10px"><div class="pad" style="padding-bottom:4px"><h3>보유 종목</h3></div><div class="list" id="b-list">' + (rows || '<div class="empty">보유 종목이 없습니다.</div>') + '</div></section>';
    ui.eqChart = LightweightCharts.createChart($('#eqchart'), {
      autoSize: true, layout: { background: { color: '#ffffff' }, textColor: '#4e5968', fontSize: 11 },
      grid: { vertLines: { visible: false }, horzLines: { color: '#f2f4f6' } }, rightPriceScale: { borderColor: '#e5e8eb' }, timeScale: { borderColor: '#e5e8eb' },
      handleScroll: { vertTouchDrag: false }, localization: { locale: 'ko-KR', priceFormatter: function (p) { return Math.round(p).toLocaleString('ko-KR'); } }
    });
    ui.eqNet = ui.eqChart.addLineSeries({ color: '#b0b8c1', lineWidth: 1, lineType: 1, priceLineVisible: false, lastValueVisible: false });
    ui.eqLine = ui.eqChart.addAreaSeries({ lineColor: '#1b2b4b', topColor: 'rgba(27,43,75,.18)', bottomColor: 'rgba(27,43,75,0)', lineWidth: 2, priceLineVisible: false });
    ui.eqN = -1;
    drawEq();
  }
  function drawEq() {
    var a = acct(); if (!ui.eqChart) return;
    var pts = a.snaps.filter(function (s) { return !s.pre; }), t = totals();
    var e = pts.map(function (s) { return { time: D.ts(s.ymd, 0), value: s.eq }; }), n = pts.map(function (s) { return { time: D.ts(s.ymd, 0), value: s.net }; });
    if (!pts.length || pts[pts.length - 1].ymd !== a.ymd) { e.push({ time: D.ts(a.ymd, 0), value: Math.round(t.eq) }); n.push({ time: D.ts(a.ymd, 0), value: t.net }); }
    ui.eqLine.setData(e); ui.eqNet.setData(n);
    if (ui.eqN !== e.length) { ui.eqChart.timeScale().fitContent(); ui.eqN = e.length; }
  }

  // ───────── 내역 ─────────
  function viewHistory(v) {
    var a = acct(), h = '<div class="card pad"><div class="seg"><button type="button" data-hist="T" class="' + (ui.hist === 'T' ? 'on' : '') + '">체결 ' + a.trades.length + '</button><button type="button" data-hist="F" class="' + (ui.hist === 'F' ? 'on' : '') + '">입출금 ' + a.flows.length + '</button></div></div><div class="card list">';
    if (ui.hist === 'T') {
      h += a.trades.slice().reverse().map(function (t) {
        return '<div class="row"><div class="l"><b><span class="' + (t.side === 'B' ? 'up' : 'down') + '">' + (t.side === 'B' ? '매수' : '매도') + '</span> ' + esc(t.name) + '</b><small>' + ymdStr(t.ymd) + ' ' + hm(t.min) + ' · ' + t.kind + ' · ' + won(t.price) + '원 × ' + won(t.qty) + '주</small></div><div class="r"><b class="num">' + won(t.price * t.qty) + '</b><small>' + (t.side === 'S' ? '<span class="' + cls(t.pnl) + '">손익 ' + sgn(t.pnl) + '</span> · ' : '') + '비용 ' + won(t.fee + t.tax) + '</small></div></div>';
      }).join('') || '<div class="empty">체결 내역이 없습니다.</div>';
    } else {
      h += a.flows.slice().reverse().map(function (f) {
        return '<div class="row"><div class="l"><b>' + esc(f.memo) + '</b><small>' + ymdStr(f.ymd) + ' ' + hm(f.min) + '</small></div><div class="r"><b class="num ' + cls(f.amt) + '">' + sgn(f.amt) + '</b></div></div>';
      }).join('');
    }
    v.innerHTML = h + '</div>' + (a.trades.length ? '<button class="btn line wide" id="h-csv" type="button">체결 내역 엑셀용 파일(CSV)로 저장</button>' : '');
  }
  function download(name, text, type) {
    var u = URL.createObjectURL(new Blob([text], { type: type })), l = document.createElement('a');
    l.href = u; l.download = name; document.body.appendChild(l); l.click(); l.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 2000);
  }
  function csv() {
    var a = acct(), rows = [['일자', '시각', '종목코드', '종목명', '구분', '주문', '단가', '수량', '금액', '수수료', '세금', '실현손익']];
    a.trades.forEach(function (t) { rows.push([ymdIso(t.ymd), hm(t.min), t.code, t.name, t.side === 'B' ? '매수' : '매도', t.kind, t.price, t.qty, t.price * t.qty, t.fee, t.tax, t.side === 'S' ? t.pnl : '']); });
    download(a.name + ' 체결내역.csv', '\ufeff' + rows.map(function (r) { return r.map(function (x) { return '"' + String(x).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n'), 'text/csv');
  }

  // ───────── 계좌 ─────────
  var AMT = [[1000000, '+100만'], [5000000, '+500만'], [10000000, '+1천만'], [50000000, '+5천만']];
  function chips(target) { return '<div class="chips">' + AMT.map(function (x) { return '<button type="button" data-add="' + x[0] + '" data-target="' + target + '">' + x[1] + '</button>'; }).join('') + '</div>'; }
  function viewAccount(v, has) {
    var a = acct(), cal = D.calendar, h = '';
    if (!has) h += noData();
    if (a) {
      h += '<div class="cols"><section class="card pad form"><h3>' + esc(a.name) + '<small>' + ymdStr(a.startYmd) + ' 시작 · 시작 금액 ' + won(a.seed) + '원</small></h3>' +
        '<div class="f"><label>입금·출금 금액 (지금 시점 ' + ymdStr(a.ymd) + ' ' + hm(a.min) + ' 에 반영)</label><input id="m-amt" inputmode="numeric" placeholder="0" autocomplete="off">' + chips('m-amt') + '</div>' +
        '<div class="row2" style="margin-top:10px"><button class="btn" id="m-in" type="button">입금</button><button class="btn ghost" id="m-out" type="button">출금</button></div>' +
        '<p class="hint">예수금 ' + won(a.cash) + '원 · 지금까지 넣은 돈 ' + won(Sim.netDeposit(a)) + '원</p></section>' +
        '<section class="card pad form"><h3>예약 입금<small>앞으로 정해진 날에 자동으로 입금</small></h3>' +
        '<div class="list" style="margin:0 -14px">' + (a.plans.map(function (p) {
          var d = p.kind === 'once' ? ymdStr(p.ymd) + (p.done ? ' (입금됨)' : '') : '매월 ' + p.day + '일';
          return '<div class="row"><div class="l"><b>' + d + '</b><small>' + won(p.amt) + '원</small></div><button class="btn sm ghost" type="button" data-plan="' + p.id + '">삭제</button></div>';
        }).join('') || '<div class="empty" style="padding:10px">예약된 입금이 없습니다.</div>') + '</div>' +
        '<div class="row2" style="margin-top:8px"><div><label>방식</label><select id="p-kind"><option value="once">날짜 지정 1회</option><option value="monthly">매월</option></select></div>' +
        '<div id="p-when"><label>날짜</label><input id="p-date" type="date" min="' + ymdIso(a.ymd) + '"></div></div>' +
        '<div class="f"><label>금액</label><input id="p-amt" inputmode="numeric" placeholder="0" autocomplete="off">' + chips('p-amt') + '</div>' +
        '<button class="btn wide ghost" id="p-add" type="button" style="margin-top:10px">예약 추가</button></section></div>';
    }
    if (S.accounts.length) {
      h += '<section class="card" style="margin-top:10px"><div class="pad" style="padding-bottom:4px"><h3>연습 계좌 목록</h3></div><div class="list">' + S.accounts.map(function (x) {
        return '<div class="row"><button type="button" class="l" data-acct="' + x.id + '" style="text-align:left;flex:1"><b>' + esc(x.name) + (x.id === S.cur ? ' <span class="tag own">사용 중</span>' : '') + '</b><small>' + ymdStr(x.startYmd) + ' 시작 · 지금 ' + ymdStr(x.ymd) + ' ' + hm(x.min) + '</small></button>' +
          '<button class="btn sm ghost" type="button" data-reset="' + x.id + '">처음부터</button><button class="btn sm ghost" type="button" data-del="' + x.id + '">삭제</button></div>';
      }).join('') + '</div></section>';
    }
    if (has) {
      var def = cal[Math.max(0, cal.length - 230)];
      h += '<section class="card pad form" style="margin-top:10px"><h3>새 연습 계좌 만들기</h3>' +
        '<div class="f"><label>계좌 이름</label><input id="n-name" maxlength="20" value="연습 ' + (S.accounts.length + 1) + '"></div>' +
        '<div class="row2"><div class="f"><label>시작일 (09:00 부터)</label><input id="n-date" type="date" min="' + ymdIso(cal[0]) + '" max="' + ymdIso(cal[cal.length - 1]) + '" value="' + ymdIso(def) + '"></div>' +
        '<div class="f"><label>시작 금액 (시드)</label><input id="n-seed" inputmode="numeric" value="10,000,000" autocomplete="off"></div></div>' + chips('n-seed') +
        '<div class="row2"><div class="f"><label>매매 수수료율 (%)</label><input id="n-fee" inputmode="decimal" value="0.015"></div><div class="f"><label>매도 세금 (%)</label><input id="n-tax" inputmode="decimal" value="0.20"></div></div>' +
        '<p class="hint">받아 둔 차트: ' + ymdStr(cal[0]) + ' ~ ' + ymdStr(cal[cal.length - 1]) + '. 시간은 앞으로만 흐릅니다. 다른 시작일로 다시 해 보려면 계좌를 하나 더 만드세요.</p>' +
        '<button class="btn wide" id="n-go" type="button" style="margin-top:10px">계좌 만들기</button></section>';
    }
    h += '<section class="card pad" style="margin-top:10px"><h3>백업 · 데이터</h3><div class="row2"><button class="btn ghost" id="x-exp" type="button">내 계좌 내보내기</button><button class="btn ghost" id="x-imp" type="button">가져오기</button></div><input id="x-file" type="file" accept="application/json,.json" hidden>' +
      '<p class="hint">연습 기록은 이 기기의 브라우저에만 저장됩니다. PC에서 하던 것을 핸드폰에서 이어 하려면 내보낸 파일을 핸드폰에서 가져오세요.</p>' +
      '<p class="hint">' + (D.demo ? '지금은 가상 데이터입니다.' : '차트 종목 ' + Object.keys(D.index.stocks).length + '개' + (D.updated ? ' · 마지막 수집 ' + esc(D.updated) : '')) + (D.local ? ' · 집 PC 실행 중' : '') + '</p>' +
      (D.local ? '<button class="btn line wide" id="x-all" type="button" style="margin-top:6px">받아 둔 종목 전체 새로 받기</button>' : '') +
      (D.demo ? '<button class="btn line wide" id="demo-off" type="button" style="margin-top:6px">가상 데이터 끝내기</button>' : '') +
      '<details class="help"><summary>사용법</summary>' +
      '<p><b>시간</b> ▶ 를 누르면 시간이 흐릅니다. 배속 1은 실제 속도(1분에 1분), 60은 1초에 1분, 600은 1초에 10분입니다. [다음 봉]은 한 칸, [다음 날]은 다음 거래일 09:00, [날짜 이동]은 원하는 날짜로 건너뜁니다.</p>' +
      '<p><b>미래는 보이지 않습니다</b> 차트에는 지금 시각까지 끝난 봉만 그려지고, 진행 중인 봉은 시가만 보입니다.</p>' +
      '<p><b>주문</b> 시장가는 지금 보이는 가격에 바로 체결됩니다. 지정가는 걸어 둔 뒤 시작하는 봉의 저가(매수)·고가(매도)가 닿으면 체결됩니다.</p>' +
      '<p><b>차트 간격</b> 무료 데이터의 한계로 날짜에 따라 다릅니다. 수집한 날 기준 최근 약 30일은 1분봉, 60일은 5분봉, 그 이전 약 2년은 60분봉, 더 이전은 일봉입니다. 수집을 계속하면 1분봉이 날마다 쌓입니다.</p>' +
      '<p><b>종가</b> 15:30 가격은 그날 일봉 종가입니다. 장 마감 뒤에도 그 종가로 시장가 매매를 할 수 있습니다.</p></details></section>';
    v.innerHTML = h;
    ['#m-amt', '#p-amt', '#n-seed'].forEach(function (s) { if ($(s)) moneyInput($(s)); });
    if ($('#p-kind')) $('#p-kind').addEventListener('change', function (e) {
      $('#p-when').innerHTML = e.target.value === 'once' ? '<label>날짜</label><input id="p-date" type="date" min="' + ymdIso(acct().ymd) + '">' : '<label>매월 며칠</label><input id="p-day" inputmode="numeric" value="25">';
    });
  }
  function eqNow() { return Sim.equity(acct(), priceOf).eq; }
  function createAccount() {
    var y = isoYmd($('#n-date').value), seed = num($('#n-seed').value), cal = D.calendar;
    var fee = parseFloat($('#n-fee').value), tax = parseFloat($('#n-tax').value);
    if (!y || y < cal[0] || y > cal[cal.length - 1]) return toast('시작일은 받아 둔 차트 범위 안에서 고르세요');
    if (!(seed > 0)) return toast('시작 금액을 입력하세요');
    if (!(fee >= 0 && fee < 5) || !(tax >= 0 && tax < 5)) return toast('수수료율·세율을 확인하세요');
    var d = Sim.dayOnOrAfter(cal, y);
    var a = Sim.newAccount({ name: $('#n-name').value.trim() || '연습 계좌', startYmd: d, seed: seed, feeRate: fee / 100, taxRate: tax / 100 });
    S.accounts.push(a); S.cur = a.id; ui.P = {}; setPlaying(false); save();
    toast((d !== y ? '휴장일이라 ' + ymdStr(d) + ' 부터 시작합니다. ' : '') + '계좌를 만들었습니다');
    go(Object.keys(D.index.stocks).length ? 'chart' : 'stocks');
    refresh();
  }
  function resetAccount(id) {
    var i = S.accounts.findIndex(function (x) { return x.id === id; }), o = S.accounts[i]; if (!o) return;
    ask('"' + o.name + '" 계좌를 시작일(' + ymdStr(o.startYmd) + ')로 되돌립니다. 매매 기록이 모두 지워집니다.', '처음부터 다시', function () {
      var a = Sim.newAccount({ name: o.name, startYmd: o.startYmd, seed: o.seed, feeRate: o.feeRate, taxRate: o.taxRate });
      a.id = o.id;
      a.plans = o.plans.map(function (p) { var c = Object.assign({}, p); c.from = o.startYmd; if (c.kind === 'once') c.done = false; else c.last = 0; return c; });
      a.seq = o.seq;
      S.accounts[i] = a; ui.P = {}; setPlaying(false); save(); render(); refresh();
    });
  }

  // ───────── 이벤트 ─────────
  document.addEventListener('click', function (e) {
    var t = e.target.closest('button,a'); if (!t) { if (e.target.id === 'modal') closeModal(); return; }
    var d = t.dataset, a = acct();
    if (d.view) return go(d.view);
    if (d.go) return go(d.go);
    if (t.id === 'acct-btn') return go('account');
    if (t.id === 'c-play') { if (!a) return go('account'); return setPlaying(!ui.playing); }
    if (t.id === 'c-bar') { setPlaying(false); return nextBar(); }
    if (t.id === 'c-day') { setPlaying(false); return nextDayBtn(); }
    if (t.id === 'c-jump') return a ? jumpModal() : go('account');
    if (t.id === 'demo-on') return startDemo();
    if (t.id === 'demo-off') { localStorage.removeItem('tp.demoOn'); location.href = location.pathname; return; }
    if (d.code) {
      if (d.has === '1') { S.code = d.code; save(); return go('chart'); }
      return addStockModal(d.code, $('b', t).textContent);
    }
    if (d.open) { S.code = d.open; save(); return go('chart'); }
    if (d.tf) { S.tf = d.tf === 'D' ? 'D' : parseInt(d.tf, 10); save(); $$('.tfs button').forEach(function (b) { b.classList.toggle('on', b === t); }); return updateChartView(); }
    if (d.side) { ui.side = d.side; return orderUi(); }
    if (d.type) { ui.type = d.type; return orderUi(); }
    if (d.step) { var p = num($('#o-price').value) || priceOf(S.code) || 0, tk = D.tick(p); $('#o-price').value = won(Math.max(tk, Math.round(p / tk) * tk + tk * parseInt(d.step, 10))); return orderInfo(); }
    if (d.qstep) { $('#o-qty').value = won(Math.max(0, num($('#o-qty').value) + parseInt(d.qstep, 10))) || ''; if ($('#o-qty').value === '0') $('#o-qty').value = ''; return orderInfo(); }
    if (d.pct) { var f = parseFloat(d.pct), mq = ui.side === 'B' ? Sim.maxBuyQty(a, orderPrice()) : Sim.availQty(a, S.code), qv = Math.floor(mq * f); $('#o-qty').value = qv ? won(qv) : ''; return orderInfo(); }
    if (t.id === 'o-go') return submitOrder();
    if (d.quick) return quickOrder(d.quick);
    if (d.cancel) { Sim.cancelOrder(a, parseInt(d.cancel, 10)); save(); toast('주문을 취소했습니다'); return refresh(); }
    if (d.hist) { ui.hist = d.hist; return render(); }
    if (t.id === 'h-csv') return csv();
    if (d.add) { var el = $('#' + d.target); el.value = won(num(el.value) + parseInt(d.add, 10)); return; }
    if (t.id === 'm-in' || t.id === 'm-out') {
      var amt = num($('#m-amt').value), r = t.id === 'm-in' ? Sim.deposit(a, amt, '입금', eqNow()) : Sim.withdraw(a, amt, eqNow());
      if (!r.ok) return toast(r.msg);
      (a.min >= CLOSE ? Sim.snapshot(a, D) : Promise.resolve()).then(function () { save(); toast(won(amt) + '원 ' + (t.id === 'm-in' ? '입금' : '출금')); render(); renderTop(); });
      return;
    }
    if (t.id === 'p-add') {
      var kind = $('#p-kind').value, pr = Sim.addPlan(a, kind === 'once' ? { kind: 'once', ymd: isoYmd($('#p-date').value), amt: num($('#p-amt').value) } : { kind: 'monthly', day: num($('#p-day').value), amt: num($('#p-amt').value) });
      if (!pr.ok) return toast(pr.msg);
      save(); toast('예약했습니다'); return render();
    }
    if (d.plan) { Sim.removePlan(a, parseInt(d.plan, 10)); save(); return render(); }
    if (d.acct) { S.cur = d.acct; ui.P = {}; setPlaying(false); save(); render(); return refresh(); }
    if (d.reset) return resetAccount(d.reset);
    if (d.del) {
      var o = S.accounts.filter(function (x) { return x.id === d.del; })[0];
      if (!o) return;
      return ask('"' + o.name + '" 계좌를 삭제합니다. 되돌릴 수 없습니다.', '삭제', function () {
        S.accounts = S.accounts.filter(function (x) { return x.id !== d.del; });
        if (S.cur === d.del) S.cur = S.accounts.length ? S.accounts[0].id : null;
        ui.P = {}; setPlaying(false); save(); render(); refresh();
      });
    }
    if (t.id === 'n-go') return createAccount();
    if (t.id === 'x-exp') return download('트레이딩 연습 계좌 ' + ymdIso(D.ymdOf(new Date())) + '.json', JSON.stringify(S), 'application/json');
    if (t.id === 'x-imp') return $('#x-file').click();
    if (t.id === 'x-all') return collectAll(t);
  });
  document.addEventListener('change', function (e) {
    if (e.target.id === 'c-speed') { S.speed = parseInt(e.target.value, 10); ui.acc = 0; save(); }
    if (e.target.id === 'x-file' && e.target.files[0]) {
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var o = JSON.parse(rd.result); if (!o.accounts) throw new Error('형식이 다릅니다');
          o.accounts.forEach(function (x) { var i = S.accounts.findIndex(function (y) { return y.id === x.id; }); if (i >= 0) S.accounts[i] = x; else S.accounts.push(x); });
          if (!S.cur && S.accounts.length) S.cur = S.accounts[0].id;
          save(); toast('계좌 ' + o.accounts.length + '개를 가져왔습니다'); render(); refresh();
        } catch (err) { toast('가져오기 실패: ' + err.message); }
      };
      rd.readAsText(e.target.files[0]);
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.code === 'Space' && !/INPUT|SELECT|TEXTAREA|BUTTON/.test(document.activeElement.tagName) && acct()) { e.preventDefault(); setPlaying(!ui.playing); }
    if (e.key === 'Escape') closeModal();
  });
  async function collectAll(btn) {
    btn.disabled = true; btn.textContent = '받는 중… (종목 수에 따라 몇 분)';
    try { var r = await fetch('api/collect', { method: 'POST' }), o = await r.json(); await D.reload(); toast(o.ok ? '새로 받았습니다' : '일부 실패했습니다'); }
    catch (e) { toast('실패: ' + e.message); }
    render(); refresh();
  }
  function startDemo() {
    localStorage.setItem('tp.demoOn', '1'); KEY = 'tp.demo.v1'; S = { accounts: [], cur: null, code: null, tf: 1, speed: 20 }; load();
    D.enableDemo(new Date()); ui.P = {}; past = {};
    $('#c-speed').value = S.speed; renderTop(); go(acct() ? 'chart' : 'account'); refresh();
  }

  // ───────── 시작 ─────────
  async function boot() {
    $('#c-speed').innerHTML = SPEEDS.map(function (s) { return '<option value="' + s + '">' + s + '배속</option>'; }).join('');
    var has = await D.init(), wantDemo = window.TP_DEMO || /[?&]demo/.test(location.search) || (!has && localStorage.getItem('tp.demoOn'));
    if (wantDemo) { KEY = 'tp.demo.v1'; D.enableDemo(new Date()); has = true; }
    load();
    if (S.cur && !acct()) S.cur = S.accounts.length ? S.accounts[0].id : null;
    // 받아 둔 차트가 늘어나 달력이 길어졌을 수 있으므로 계좌 시각이 달력 밖이면 맞춘다
    S.accounts.forEach(function (a) { if (D.calendar.length && a.ymd > D.calendar[D.calendar.length - 1]) { a.ymd = D.calendar[D.calendar.length - 1]; a.min = CLOSE; } });
    if (SPEEDS.indexOf(S.speed) < 0) S.speed = 20;
    $('#c-speed').value = S.speed;
    renderTop();
    go(!has ? 'stocks' : !acct() ? 'account' : 'chart');
    await refresh();
    setInterval(tick, 200);
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', function () { if (document.hidden) { save(); if (ui.playing) setPlaying(false); } });
  }
  boot();
})();
