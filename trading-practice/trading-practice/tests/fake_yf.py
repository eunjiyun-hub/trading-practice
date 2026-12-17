"""테스트용 가짜 yfinance: 야후와 같은 모양(DataFrame, 보관 기간 제한)으로 가상 시세를 돌려준다."""
import datetime as dt, math, random
import pandas as pd
KST = dt.timezone(dt.timedelta(hours=9))
KNOWN = {'005930.KS': 71500, '000660.KS': 182000, '247540.KQ': 98000, '^KS11': 2600}
HOLIDAYS = {dt.date(2026, 10, 9), dt.date(2026, 12, 25)}
calls = []

def _minute_path(sym, day):
    rnd = random.Random(hash((sym, day.toordinal())) & 0xffffffff)
    base = KNOWN[sym] * (1 + 0.25 * math.sin(day.toordinal() / 40.0)) * (1 + 0.1 * math.sin(day.toordinal() / 7.0))
    p, out = base * (1 + rnd.gauss(0, 0.004)), []
    for m in range(540, 920):
        o = p; p = p * (1 + rnd.gauss(0, 0.0012)); hi = max(o, p) * (1 + abs(rnd.gauss(0, 0.0004))); lo = min(o, p) * (1 - abs(rnd.gauss(0, 0.0004)))
        out.append((m, round(o, -2), round(hi, -2), round(lo, -2), round(p, -2), rnd.randint(100, 5000)))
    out.append((930, out[-1][4], out[-1][4] + 100, out[-1][4] - 100, out[-1][4] + 100, 90000))  # 종가 단일가
    return out

class Ticker:
    def __init__(self, sym): self.sym = sym
    def history(self, start=None, end=None, interval='1d', **kw):
        calls.append((self.sym, interval, start, end))
        cols = ['Open', 'High', 'Low', 'Close', 'Volume']
        if self.sym not in KNOWN: return pd.DataFrame(columns=cols)
        now = dt.datetime.now(KST)
        limit = {'1m': 30, '5m': 60, '60m': 730}.get(interval)
        if limit and (now - start).days >= limit: raise Exception('%s data not available: requested range must be within the last %d days' % (interval, limit))
        if interval in ('1m', '5m') and (end - start).days > 8: raise Exception('Only 8 days worth of granularity data are allowed per request')
        step = {'1m': 1, '5m': 5, '60m': 60}.get(interval)
        idx, rows, day = [], [], start.date()
        while day < end.date() and day <= now.date():
            if day.weekday() < 5 and day not in HOLIDAYS:
                mins = _minute_path(self.sym, day)
                if day == now.date(): mins = [r for r in mins if r[0] <= now.hour * 60 + now.minute - 20]
                if step is None:
                    if mins:
                        idx.append(pd.Timestamp(dt.datetime.combine(day, dt.time(0, 0), KST)))
                        rows.append((mins[0][1], max(r[2] for r in mins), min(r[3] for r in mins), mins[-1][4], sum(r[5] for r in mins)))
                else:
                    use = [r for r in mins if r[0] < 920] if interval != '1m' else mins   # 야후 분봉은 마감 단일가가 빠지는 경우가 많다
                    b = {}
                    for r in use: b.setdefault(540 + (r[0] - 540) // step * step, []).append(r)
                    for k in sorted(b):
                        g = b[k]
                        idx.append(pd.Timestamp(dt.datetime.combine(day, dt.time(k // 60, k % 60), KST)))
                        rows.append((g[0][1], max(r[2] for r in g), min(r[3] for r in g), g[-1][4], sum(r[5] for r in g)))
            day += dt.timedelta(days=1)
        df = pd.DataFrame(rows, columns=cols, index=pd.DatetimeIndex(idx))
        if len(df) > 3: df.iloc[2, 0] = float('nan')   # 결측 행이 섞여 와도 걸러내는지
        return df
