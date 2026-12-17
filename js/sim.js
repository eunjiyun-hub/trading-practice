/* 연습 계좌 로직: 주문 체결, 잔고, 입출금, 시간 이동, 수익률 계산
   화면과 분리되어 있어 Node 에서도 그대로 테스트할 수 있다. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Sim = factory();
})(this, function () {
  'use strict';
  var OPEN = 540, CLOSE = 930; // 09:00, 15:30 (분 단위)

  function pct(amt, rate) { return Math.floor(amt * rate + 1e-6); }
  function barEnd(b, iv) { return b.m >= CLOSE ? CLOSE : Math.min(b.m + iv, CLOSE); }

  /* 현재 시각(min)까지 "알 수 있는" 봉만 돌려준다.
     진행 중인 봉은 시가만 공개한다(고가·저가·종가는 아직 미래). */
  function visibleBars(day, min) {
    var out = [];
    if (!day) return out;
    for (var i = 0; i < day.bars.length; i++) {
      var b = day.bars[i];
      if (b.m > min) break;
      if (barEnd(b, day.iv) <= min) out.push({ m: b.m, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
      else out.push({ m: b.m, o: b.o, h: b.o, l: b.o, c: b.o, v: 0, part: true });
    }
    return out;
  }

  /* 현재 시각의 가격. 아직 첫 봉이 시작되지 않았으면 null */
  function priceAt(day, min) {
    if (!day) return null;
    if (min >= CLOSE && day.daily) return day.daily.c;
    var p = null;
    for (var i = 0; i < day.bars.length; i++) {
      var b = day.bars[i];
      if (b.m > min) break;
      p = barEnd(b, day.iv) <= min ? b.c : b.o;
    }
    return p;
  }

  /* 다음으로 새 정보가 나오는 시각(다음 봉 버튼) */
  function nextEvent(day, min) {
    var best = null;
    if (day) {
      for (var i = 0; i < day.bars.length; i++) {
        var b = day.bars[i], e = barEnd(b, day.iv);
        if (b.m > min && (best === null || b.m < best)) best = b.m;
        if (e > min && (best === null || e < best)) best = e;
      }
    }
    if (best === null && min < CLOSE) best = CLOSE;
    return best;
  }

  // ───────── 계좌 ─────────
  function newAccount(o) {
    return {
      id: 'a' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36),
      name: o.name || '연습 계좌',
      startYmd: o.startYmd, ymd: o.startYmd, min: OPEN,
      seed: o.seed, cash: o.seed,
      feeRate: o.feeRate == null ? 0.00015 : o.feeRate,
      taxRate: o.taxRate == null ? 0.002 : o.taxRate,
      pos: {}, orders: [], trades: [], plans: [], snaps: [],
      flows: [{ ymd: o.startYmd, min: OPEN, amt: o.seed, memo: '시작 금액' }],
      seq: 1
    };
  }
  function netDeposit(a) { var s = 0; for (var i = 0; i < a.flows.length; i++) s += a.flows[i].amt; return s; }
  function reservedCash(a) {
    var s = 0;
    a.orders.forEach(function (o) { if (o.side === 'B') s += Math.ceil(o.price * o.qty * (1 + a.feeRate)); });
    return s;
  }
  function reservedQty(a, code) {
    var s = 0;
    a.orders.forEach(function (o) { if (o.side === 'S' && o.code === code) s += o.qty; });
    return s;
  }
  function availCash(a) { return a.cash - reservedCash(a); }
  function availQty(a, code) { return (a.pos[code] ? a.pos[code].qty : 0) - reservedQty(a, code); }
  function maxBuyQty(a, price) { return price > 0 ? Math.max(0, Math.floor(availCash(a) / (price * (1 + a.feeRate)))) : 0; }

  function execBuy(a, code, name, qty, price, kind) {
    qty = Math.floor(qty);
    if (!(qty > 0) || !(price > 0)) return { ok: false, msg: '수량과 가격을 확인하세요' };
    var cost = price * qty, fee = pct(cost, a.feeRate);
    if (cost + fee > availCash(a)) return { ok: false, msg: '주문가능 금액이 부족합니다' };
    a.cash -= cost + fee;
    var p = a.pos[code] || (a.pos[code] = { qty: 0, cost: 0, fee: 0, name: name });
    p.qty += qty; p.cost += cost; p.fee += fee; p.name = name || p.name;
    var t = { id: a.seq++, ymd: a.ymd, min: a.min, code: code, name: name, side: 'B', price: price, qty: qty, fee: fee, tax: 0, pnl: 0, kind: kind || '시장가' };
    a.trades.push(t);
    return { ok: true, trade: t };
  }
  function execSell(a, code, name, qty, price, kind) {
    qty = Math.floor(qty);
    var p = a.pos[code];
    if (!(qty > 0) || !(price > 0)) return { ok: false, msg: '수량과 가격을 확인하세요' };
    if (!p || qty > availQty(a, code)) return { ok: false, msg: '매도가능 수량이 부족합니다' };
    var amt = price * qty, fee = pct(amt, a.feeRate), tax = pct(amt, a.taxRate);
    var r = qty / p.qty, c = p.cost * r, f = p.fee * r;
    var pnl = Math.round(amt - fee - tax - c - f);
    a.cash += amt - fee - tax;
    p.qty -= qty; p.cost -= c; p.fee -= f;
    if (p.qty <= 0) delete a.pos[code];
    var t = { id: a.seq++, ymd: a.ymd, min: a.min, code: code, name: name || (p && p.name), side: 'S', price: price, qty: qty, fee: fee, tax: tax, pnl: pnl, kind: kind || '시장가' };
    a.trades.push(t);
    return { ok: true, trade: t };
  }
  function placeLimit(a, o) {
    var qty = Math.floor(o.qty), price = o.price;
    if (!(qty > 0) || !(price > 0)) return { ok: false, msg: '수량과 가격을 확인하세요' };
    if (o.side === 'B') {
      if (Math.ceil(price * qty * (1 + a.feeRate)) > availCash(a)) return { ok: false, msg: '주문가능 금액이 부족합니다' };
    } else if (qty > availQty(a, o.code)) return { ok: false, msg: '매도가능 수량이 부족합니다' };
    var ord = { id: a.seq++, code: o.code, name: o.name, side: o.side, price: price, qty: qty, ymd: a.ymd, min: a.min };
    a.orders.push(ord);
    return { ok: true, order: ord };
  }
  function cancelOrder(a, id) { a.orders = a.orders.filter(function (o) { return o.id !== id; }); }

  /* eqBefore: 입출금 직전의 평가자산. 넘겨주면 수익률 계산에서 입출금 효과를 정확히 분리한다. */
  function markFlow(a, eqBefore) {
    if (eqBefore != null) a.snaps.push({ ymd: a.ymd, eq: Math.round(eqBefore), net: netDeposit(a), pre: true });
  }
  function deposit(a, amt, memo, eqBefore) {
    amt = Math.floor(amt);
    if (!(amt > 0)) return { ok: false, msg: '금액을 확인하세요' };
    markFlow(a, eqBefore);
    a.cash += amt; a.flows.push({ ymd: a.ymd, min: a.min, amt: amt, memo: memo || '입금' });
    return { ok: true };
  }
  function withdraw(a, amt, eqBefore) {
    amt = Math.floor(amt);
    if (!(amt > 0)) return { ok: false, msg: '금액을 확인하세요' };
    if (amt > availCash(a)) return { ok: false, msg: '출금가능 금액(예수금)이 부족합니다' };
    markFlow(a, eqBefore);
    a.cash -= amt; a.flows.push({ ymd: a.ymd, min: a.min, amt: -amt, memo: '출금' });
    return { ok: true };
  }

  // ───────── 예약 입금 ─────────
  function dim(ym) { var y = Math.floor(ym / 100), m = ym % 100; return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function prevYm(ym) { return ym % 100 === 1 ? ym - 89 : ym - 1; }
  function addPlan(a, p) {
    var plan = { id: a.seq++, kind: p.kind, amt: Math.floor(p.amt), from: a.ymd };
    if (!(plan.amt > 0)) return { ok: false, msg: '금액을 확인하세요' };
    if (p.kind === 'once') {
      if (!(p.ymd > a.ymd)) return { ok: false, msg: '현재 시점 이후의 날짜를 지정하세요' };
      plan.ymd = p.ymd; plan.done = false;
    } else {
      if (!(p.day >= 1 && p.day <= 31)) return { ok: false, msg: '매월 며칠인지 확인하세요' };
      plan.day = Math.floor(p.day); plan.last = 0;
    }
    a.plans.push(plan);
    return { ok: true };
  }
  function removePlan(a, id) { a.plans = a.plans.filter(function (p) { return p.id !== id; }); }
  /* 새 거래일이 시작될 때 호출. 휴장일에 걸린 입금은 그다음 첫 거래일에 들어온다. */
  function duePlans(a) {
    var ym = Math.floor(a.ymd / 100), due = [];
    a.plans.forEach(function (p) {
      if (p.kind === 'once') {
        if (!p.done && p.ymd <= a.ymd) due.push({ p: p, memo: '예약 입금' });
      } else {
        [prevYm(ym), ym].forEach(function (m) {
          var trig = m * 100 + Math.min(p.day, dim(m));
          if (trig > p.from && trig <= a.ymd && p.last < m) due.push({ p: p, memo: '매월 입금', m: m });
        });
      }
    });
    return due;
  }
  function applyPlans(a, eqBefore) {
    duePlans(a).forEach(function (d, i) {
      deposit(a, d.p.amt, d.memo, i === 0 ? eqBefore : null);
      if (d.p.kind === 'once') d.p.done = true; else d.p.last = d.m;
    });
  }
  /* 장 시작 시점(시가 기준)의 평가자산 */
  async function equityAtOpen(a, D) {
    var eq = a.cash, codes = Object.keys(a.pos);
    for (var i = 0; i < codes.length; i++) {
      var p = a.pos[codes[i]], day = await D.dailyDay(codes[i], a.ymd);
      var px = day ? day.daily.o : await D.closeOn(codes[i], a.ymd);
      eq += p.qty * (px == null ? p.cost / p.qty : px);
    }
    return eq;
  }

  // ───────── 지정가 체결 ─────────
  function processBar(a, code, b) {
    var fills = [];
    a.orders.slice().forEach(function (o) {
      if (o.code !== code) return;
      if (!(o.ymd < a.ymd || b.m >= o.min)) return; // 주문 뒤에 시작한 봉만 본다
      var r = null;
      if (o.side === 'B' && b.l <= o.price) {
        cancelOrder(a, o.id);
        r = execBuy(a, code, o.name, o.qty, Math.min(o.price, b.o), '지정가');
      } else if (o.side === 'S' && b.h >= o.price) {
        cancelOrder(a, o.id);
        r = execSell(a, code, o.name, o.qty, Math.max(o.price, b.o), '지정가');
      }
      if (r && r.ok) fills.push(r.trade);
    });
    return fills;
  }

  // ───────── 평가·수익률 ─────────
  function equity(a, priceOf) {
    var stock = 0;
    Object.keys(a.pos).forEach(function (c) {
      var p = a.pos[c], px = priceOf(c);
      stock += p.qty * (px == null ? p.cost / p.qty : px);
    });
    return { cash: a.cash, stock: stock, eq: a.cash + stock };
  }
  /* 시간가중수익률: 입금·출금의 영향을 빼고 운용 성과만 본다(입출금은 그날 장 시작에 반영된 것으로 계산) */
  function twr(snaps, cur) {
    var f = 1, pe = 0, pn = 0, list = cur ? snaps.concat([cur]) : snaps;
    for (var i = 0; i < list.length; i++) {
      var s = list[i], base = pe + (s.net - pn);
      if (base > 0) f *= s.eq / base;
      pe = s.eq; pn = s.net;
    }
    return f - 1;
  }

  async function snapshot(a, D) {
    var eq = a.cash, codes = Object.keys(a.pos);
    for (var i = 0; i < codes.length; i++) {
      var c = await D.closeOn(codes[i], a.ymd), p = a.pos[codes[i]];
      eq += p.qty * (c == null ? p.cost / p.qty : c);
    }
    var s = { ymd: a.ymd, eq: Math.round(eq), net: netDeposit(a) };
    var lastSnap = a.snaps[a.snaps.length - 1];
    if (lastSnap && lastSnap.ymd === a.ymd && !lastSnap.pre) a.snaps[a.snaps.length - 1] = s;
    else a.snaps.push(s);
  }

  async function runDay(a, D, toMin, fast, fills) {
    if (a.orders.length && toMin > a.min) {
      var codes = {}, ev = [];
      a.orders.forEach(function (o) { codes[o.code] = 1; });
      for (var code in codes) {
        var day = fast ? await D.dailyDay(code, a.ymd) : await D.dayBars(code, a.ymd);
        if (!day) continue;
        for (var i = 0; i < day.bars.length; i++) {
          var e = barEnd(day.bars[i], day.iv);
          if (e > a.min && e <= toMin) ev.push({ e: e, code: code, b: day.bars[i] });
        }
      }
      ev.sort(function (x, y) { return x.e - y.e; });
      var keep = a.min;
      for (var k = 0; k < ev.length; k++) {
        a.min = ev[k].e; // 체결 시각 기록용
        var f = processBar(a, ev[k].code, ev[k].b);
        for (var q = 0; q < f.length; q++) fills.push(f[q]);
      }
      a.min = keep;
    }
    a.min = toMin;
    if (toMin >= CLOSE) await snapshot(a, D);
  }

  function nextDay(cal, ymd) {
    var lo = 0, hi = cal.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (cal[mid] <= ymd) lo = mid + 1; else hi = mid; }
    return lo < cal.length ? cal[lo] : null;
  }
  function dayOnOrAfter(cal, ymd) {
    var lo = 0, hi = cal.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (cal[mid] < ymd) lo = mid + 1; else hi = mid; }
    return lo < cal.length ? cal[lo] : null;
  }

  /* 시계를 target 까지 앞으로 돌린다(뒤로는 가지 않는다).
     지나가는 날마다 예약 입금, 지정가 체결, 종가 기준 자산 기록을 처리한다. */
  async function advance(a, D, target) {
    var cal = D.calendar, last = cal[cal.length - 1], fills = [];
    var tY = dayOnOrAfter(cal, target.ymd), tM = Math.max(OPEN, Math.min(CLOSE, target.min));
    if (tY === null) { tY = last; tM = CLOSE; }
    if (tY > target.ymd) tM = OPEN;
    if (tY < a.ymd || (tY === a.ymd && tM <= a.min)) return { moved: false, fills: fills, end: a.ymd === last && a.min >= CLOSE };
    while (a.ymd < tY) {
      await runDay(a, D, CLOSE, a.min === OPEN, fills);
      var n = nextDay(cal, a.ymd);
      if (n === null) break;
      a.ymd = n; a.min = OPEN;
      if (duePlans(a).length) applyPlans(a, await equityAtOpen(a, D));
    }
    if (a.ymd === tY && tM > a.min) await runDay(a, D, tM, false, fills);
    return { moved: true, fills: fills, end: a.ymd === last && a.min >= CLOSE };
  }

  return {
    OPEN: OPEN, CLOSE: CLOSE, barEnd: barEnd, visibleBars: visibleBars, priceAt: priceAt, nextEvent: nextEvent,
    newAccount: newAccount, netDeposit: netDeposit, reservedCash: reservedCash, availCash: availCash, availQty: availQty,
    maxBuyQty: maxBuyQty, execBuy: execBuy, execSell: execSell, placeLimit: placeLimit, cancelOrder: cancelOrder,
    deposit: deposit, withdraw: withdraw, addPlan: addPlan, removePlan: removePlan, applyPlans: applyPlans, duePlans: duePlans,
    processBar: processBar, equity: equity, twr: twr, snapshot: snapshot, advance: advance,
    nextDay: nextDay, dayOnOrAfter: dayOnOrAfter
  };
});
