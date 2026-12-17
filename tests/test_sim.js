// node tests/test_sim.js  — 계좌 로직 점검(가상 데이터 사용)
const Sim = require('../js/sim.js');
const D = require('../js/data.js');
let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) pass++; else { fail++; console.log('  실패:', msg); } }
function near(a, b, tol, msg) { ok(Math.abs(a - b) <= tol, msg + ' (' + a + ' vs ' + b + ')'); }

(async function () {
  D.enableDemo(new Date(2026, 11, 17));
  const cal = D.calendar, last = cal[cal.length - 1];
  ok(last === 20261217, '달력 마지막 날');
  const code = 'V00001';

  // 1) 미래 데이터가 보이지 않는지: 1분봉·5분봉·60분봉 날짜 각각
  for (const idx of [cal.length - 3, cal.length - 30, cal.length - 200]) {
    const day = await D.dayBars(code, cal[idx]);
    ok([1, 5, 60][[cal.length - 3, cal.length - 30, cal.length - 200].indexOf(idx)] === day.iv, '봉 간격 ' + day.iv);
    for (const min of [540, 541, 547, 600, 615, 721, 899, 919, 929, 930]) {
      const vis = Sim.visibleBars(day, min);
      for (const b of vis) {
        const full = day.bars.find(x => x.m === b.m), e = Sim.barEnd(full, day.iv);
        if (e <= min) ok(b.c === full.c && b.h === full.h, '완성된 봉은 그대로');
        else ok(b.h === full.o && b.l === full.o && b.c === full.o && b.v === 0, '진행 중인 봉은 시가만');
      }
      ok(vis.every(b => b.m <= min), '아직 시작 안 한 봉은 없음');
      const p = Sim.priceAt(day, min);
      if (min >= 930) ok(p === day.daily.c, '15:30 가격 = 일봉 종가');
      else ok(p === vis[vis.length - 1].c, '현재가 = 마지막으로 알 수 있는 가격');
    }
  }

  // 2) 매수·매도 금액, 수수료, 세금, 실현손익
  let a = Sim.newAccount({ name: 't', startYmd: cal[cal.length - 100], seed: 10000000 });
  let r = Sim.execBuy(a, code, '가상전자', 100, 70000);
  ok(r.ok && a.cash === 10000000 - 7000000 - 1050, '매수 후 예수금 ' + a.cash);
  r = Sim.execSell(a, code, '가상전자', 40, 75000);
  // 매도 300만, 수수료 450, 세금 6000, 원가 280만, 매수수수료 배분 420
  ok(r.ok && r.trade.fee === 450 && r.trade.tax === 6000, '매도 수수료·세금');
  ok(r.trade.pnl === 3000000 - 450 - 6000 - 2800000 - 420, '실현손익 ' + r.trade.pnl);
  ok(a.pos[code].qty === 60 && Math.round(a.pos[code].cost) === 4200000, '잔여 수량·원가');
  ok(!Sim.execSell(a, code, '', 61, 75000).ok, '보유 초과 매도 거부');
  ok(!Sim.execBuy(a, code, '', 1000, 70000).ok, '예수금 초과 매수 거부');

  // 3) 지정가: 주문 전에 시작한 봉으로는 체결되지 않음, 주문가능 금액 묶임
  a = Sim.newAccount({ name: 't', startYmd: cal[cal.length - 5], seed: 10000000 });
  let day = await D.dayBars(code, a.ymd);
  await Sim.advance(a, D, { ymd: a.ymd, min: 600 });
  const px = Sim.priceAt(day, 600);
  const lowLater = Math.min(...day.bars.filter(b => b.m >= 600).map(b => b.l));
  const lowBefore = Math.min(...day.bars.filter(b => b.m < 600).map(b => b.l));
  ok(Sim.placeLimit(a, { code, name: '가상전자', side: 'B', price: lowLater, qty: 10 }).ok, '지정가 매수 접수');
  ok(Sim.availCash(a) < a.cash, '지정가 매수 금액은 주문가능에서 빠짐');
  let res = await Sim.advance(a, D, { ymd: a.ymd, min: 930 });
  ok(res.fills.length === 1 && res.fills[0].price <= lowLater, '저가에 닿으면 체결');
  ok(res.fills[0].min > 600, '체결 시각은 주문 이후 ' + res.fills[0].min);
  a = Sim.newAccount({ name: 't', startYmd: cal[cal.length - 5], seed: 10000000 });
  await Sim.advance(a, D, { ymd: a.ymd, min: 600 });
  if (lowBefore < lowLater) {
    Sim.placeLimit(a, { code, name: '', side: 'B', price: lowLater - D.tick(lowLater), qty: 10 });
    res = await Sim.advance(a, D, { ymd: a.ymd, min: 930 });
    ok(res.fills.length === 0, '주문 전의 저가로는 체결되지 않음');
  }

  // 4) 날짜 이동: 하루도 빠짐없이 종가 기록, 사서 들고 있기 수익률 대조
  const s = cal.length - 230;
  a = Sim.newAccount({ name: 't', startYmd: cal[s], seed: 10000000, feeRate: 0, taxRate: 0 });
  day = await D.dayBars(code, a.ymd);
  const p0 = Sim.priceAt(day, 540), q = Sim.maxBuyQty(a, p0);
  ok(Sim.execBuy(a, code, '가상전자', q, p0).ok, '시가 매수');
  res = await Sim.advance(a, D, { ymd: 99991231, min: 930 });
  ok(res.end && a.ymd === last && a.min === 930, '마지막 날 15:30 도착');
  ok(a.snaps.length === 230, '종가 기록 수 ' + a.snaps.length);
  const cEnd = await D.closeOn(code, last);
  const eq = Sim.equity(a, () => cEnd).eq;
  near(eq, a.cash + q * cEnd, 0.5, '평가자산');
  near(a.snaps[a.snaps.length - 1].eq, eq, 1, '마지막 기록 = 현재 평가');
  near(Sim.twr(a.snaps), eq / 10000000 - 1, 1e-9, '입출금 없으면 시간가중수익률 = 단순 수익률');

  // 5) 중간 입금·예약 입금
  a = Sim.newAccount({ name: 't', startYmd: 20260115, seed: 5000000, feeRate: 0, taxRate: 0 });
  ok(Sim.addPlan(a, { kind: 'monthly', day: 25, amt: 1000000 }).ok, '매월 입금 등록');
  ok(Sim.addPlan(a, { kind: 'once', ymd: 20260301, amt: 3000000 }).ok, '1회 입금 등록(3/1은 일요일)');
  ok(!Sim.addPlan(a, { kind: 'once', ymd: 20260110, amt: 1 }).ok, '과거 날짜 예약 거부');
  await Sim.advance(a, D, { ymd: 20260302, min: 540 });
  ok(a.flows.filter(f => f.memo === '예약 입금').length === 1 && a.flows.find(f => f.memo === '예약 입금').ymd === 20260302, '휴장일 예약은 다음 거래일에 입금');
  await Sim.advance(a, D, { ymd: 20261217, min: 930 });
  const monthly = a.flows.filter(f => f.memo === '매월 입금');
  ok(monthly.length === 11, '매월 입금 횟수(1/25~11/25) ' + monthly.length);
  ok(Sim.netDeposit(a) === 5000000 + 3000000 + 11000000 && a.cash === Sim.netDeposit(a), '순입금액 = 예수금(거래 없음)');
  near(Sim.twr(a.snaps), 0, 1e-12, '거래가 없으면 입금이 있어도 수익률 0');
  ok(Sim.withdraw(a, 1000000).ok && !Sim.withdraw(a, 1e12).ok, '출금·한도');

  // 6) 중간에 돈을 더 넣었을 때: 시간가중수익률은 종목 수익률과 같아야 함(전액 투자 기준)
  a = Sim.newAccount({ name: 't', startYmd: cal[s], seed: p0 * 10, feeRate: 0, taxRate: 0 });
  Sim.execBuy(a, code, '', 10, p0);
  await Sim.advance(a, D, { ymd: cal[s + 100], min: 600 });
  const d2 = await D.dayBars(code, a.ymd), p1 = Sim.priceAt(d2, 600);
  Sim.deposit(a, p1 * 90, '입금', Sim.equity(a, () => p1).eq);
  ok(Sim.execBuy(a, code, '', 90, p1).ok && a.cash === 0, '추가 입금액 전액 매수');
  await Sim.advance(a, D, { ymd: 99991231, min: 930 });
  const t = Sim.twr(a.snaps), buyHold = cEnd / p0 - 1;
  near(t, buyHold, 1e-9, '중간에 돈을 더 넣어도 시간가중수익률 = 종목 수익률');
  const simple = (100 * cEnd) / Sim.netDeposit(a) - 1;
  ok(Math.abs(simple - buyHold) > 1e-6, '단순 수익률은 입금 시점에 따라 달라짐 ' + simple.toFixed(4) + ' / ' + buyHold.toFixed(4));
  ok(a.snaps.filter(x => !x.pre).length === 230, '입금 표시는 일별 기록 수에 영향 없음');

  // 7) 뒤로는 못 감
  res = await Sim.advance(a, D, { ymd: 20260105, min: 540 });
  ok(!res.moved && a.ymd === last, '과거로 이동 불가');

  console.log(fail ? '실패 ' + fail + '건 / 통과 ' + pass + '건' : '모두 통과 (' + pass + '건)');
  process.exit(fail ? 1 : 0);
})();
