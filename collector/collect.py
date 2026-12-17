#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""차트 수집기 (야후 파이낸스 + 네이버 증권, 증권사 API 불필요)

  python collector/collect.py                 관심종목(watchlist.txt) 전체 갱신
  python collector/collect.py 005930 000660   이 종목들을 관심종목에 넣고 수집
  python collector/collect.py --reindex       파일 목록만 다시 정리
  python collector/collect.py --stocks        종목명 목록(검색용) 새로 받기

받는 범위(야후 제공 한도): 일봉 5년, 60분봉 약 2년, 5분봉 최근 약 60일, 1분봉 최근 약 30일.
1분봉·5분봉은 날짜별 파일로 쌓이므로, 꾸준히 실행하면 과거 1분봉이 계속 남는다.
야후 분봉에는 15:00 이후가 없어서, 네이버가 주는 최근 며칠의 1분봉(15:30 종가 단일가 포함)으로 덮어 보강한다.
"""
import sys, os, json, time, re, subprocess, calendar
import datetime as dt
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'data'
BARS = DATA / 'bars'
WATCH = ROOT / 'watchlist.txt'
KST = dt.timezone(dt.timedelta(hours=9))
OPEN_M, CLOSE_M = 540, 930
PAUSE = 0.6  # 요청 사이 쉬는 시간(초). 너무 빠르면 야후가 막는다.

if not sys.stdout.isatty():
    try: sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception: pass


def log(*a):
    print(*a, flush=True)


# ───────── 야후에서 받기 ─────────
_yf = None

def yf():
    """yfinance 를 불러온다. 없으면 한 번 설치를 시도한다."""
    global _yf
    if _yf is not None:
        return _yf
    fake = os.environ.get('TP_FAKE_YF')
    if fake:  # 테스트용 가짜 데이터
        import importlib.util
        spec = importlib.util.spec_from_file_location('fake_yf', fake)
        _yf = importlib.util.module_from_spec(spec); spec.loader.exec_module(_yf)
        return _yf
    try:
        import yfinance
    except ImportError:
        log('yfinance 가 없어 설치합니다 (처음 한 번, 1~2분)…')
        try:
            subprocess.check_call([sys.executable, '-m', 'pip', 'install', '--quiet', '--upgrade', 'yfinance'])
            import yfinance
        except Exception as e:
            log('  설치 실패:', e)
            yfinance = False
    _yf = yfinance
    return _yf


def _rows_from_df(df):
    rows = []
    if df is None or len(df) == 0:
        return rows
    for ts, r in zip(df.index, df[['Open', 'High', 'Low', 'Close', 'Volume']].itertuples(index=False, name=None)):
        o, h, l, c, v = r
        if any(x is None or x != x or x <= 0 for x in (o, h, l, c)):
            continue
        epoch = int(ts.timestamp()) if ts.tzinfo is not None else calendar.timegm(ts.timetuple()) - 9 * 3600
        rows.append((epoch, o, h, l, c, 0 if (v is None or v != v) else int(v)))
    return rows


def _direct(sym, interval, p1, p2):
    """yfinance 없이 야후 차트 주소를 직접 부른다(예비 경로)."""
    import urllib.request
    url = ('https://query1.finance.yahoo.com/v8/finance/chart/%s?period1=%d&period2=%d&interval=%s&includePrePost=false&events=split'
           % (sym, p1, p2, interval))
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'})
    with urllib.request.urlopen(req, timeout=20) as r:
        res = json.loads(r.read().decode('utf-8'))['chart']['result'][0]
    q, rows = res['indicators']['quote'][0], []
    for i, t in enumerate(res.get('timestamp') or []):
        o, h, l, c, v = q['open'][i], q['high'][i], q['low'][i], q['close'][i], q['volume'][i]
        if None in (o, h, l, c) or min(o, h, l, c) <= 0:
            continue
        rows.append((int(t), o, h, l, c, int(v or 0)))
    return rows


def fetch(sym, interval, start, end, tries=2):
    """start, end: KST 날짜(date). end 는 포함. → [(epoch, o, h, l, c, v)]"""
    s = dt.datetime.combine(start, dt.time(0, 0), KST)
    e = dt.datetime.combine(end + dt.timedelta(days=1), dt.time(0, 0), KST)
    m, err = yf(), None
    for attempt in range(tries):
        time.sleep(PAUSE * (1 + attempt * 4))
        try:
            if m:
                df = m.Ticker(sym).history(start=s, end=e, interval=interval, auto_adjust=False, actions=False, prepost=False)
                rows = _rows_from_df(df)
            else:
                rows = _direct(sym, interval, int(s.timestamp()), int(e.timestamp()))
            if rows or attempt == tries - 1:
                return rows
        except Exception as ex:  # 일시적인 차단·끊김은 잠시 뒤 다시
            err = ex
    if err:
        log('    받기 실패(%s %s): %s' % (sym, interval, str(err)[:120]))
    return []


# ───────── 네이버에서 받기(최근 며칠의 1분봉) ─────────
NAVER = {'off': False}
NAVER_PAUSE = 0.3


def _naver_raw(code, start, end):
    """start, end: 'YYYYMMDDHHMM' → [{localDateTime, currentPrice, openPrice, highPrice, lowPrice, accumulatedTradingVolume}]"""
    import urllib.request
    url = 'https://api.stock.naver.com/chart/domestic/item/%s/minute?startDateTime=%s&endDateTime=%s' % (code, start, end)
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
                                               'Referer': 'https://m.stock.naver.com/', 'Accept': 'application/json'})
    with urllib.request.urlopen(req, timeout=15) as r:
        js = json.loads(r.read().decode('utf-8'))
    if not isinstance(js, list):
        raise ValueError('예상과 다른 응답')
    return js


def naver_day(code, ymd):
    """하루치 1분봉 → [(분, 시, 고, 저, 종, 거래량)]. 네이버에 그 날짜가 없으면 []."""
    rows = {}

    def take(js):
        n0 = len(rows)
        for it in js:
            t = str(it.get('localDateTime', ''))
            if len(t) < 12 or t[:8] != str(ymd):
                continue
            m = int(t[8:10]) * 60 + int(t[10:12])
            o, h, l, c = (it.get(k) for k in ('openPrice', 'highPrice', 'lowPrice', 'currentPrice'))
            if None in (o, h, l, c) or min(o, h, l, c) <= 0 or not OPEN_M <= m <= CLOSE_M:
                continue
            rows[m] = (m, px(o), px(h), px(l), px(c), int(it.get('accumulatedTradingVolume') or 0))
        return len(rows) > n0

    hhmm = lambda m: '%d%02d%02d' % (ymd, m // 60, m % 60)
    start = OPEN_M
    for _ in range(12):  # 한 번에 다 오지 않으면 받은 뒤부터 이어서 받는다
        time.sleep(NAVER_PAUSE)
        if not take(_naver_raw(code, hhmm(start), hhmm(CLOSE_M + 10))) or max(rows) >= CLOSE_M:
            break
        start = max(rows) + 1
    for _ in range(12):  # 뒤쪽만 온 경우 앞쪽을 채운다
        if not rows or min(rows) <= OPEN_M + 1:
            break
        time.sleep(NAVER_PAUSE)
        if not take(_naver_raw(code, hhmm(OPEN_M), hhmm(min(rows) - 1))):
            break
    out = [rows[k] for k in sorted(rows)]
    vs = [r[5] for r in out]
    if len(vs) > 30 and all(vs[i] >= vs[i - 1] for i in range(1, len(vs))):  # 누적 거래량으로 올 때는 봉별로 바꾼다
        out = [out[0]] + [out[i][:5] + (vs[i] - vs[i - 1],) for i in range(1, len(out))]
    return out


def naver_fill(code, d, meta, trade_days, today, closed):
    """네이버가 주는 최근 날짜의 1분봉을 날짜별 파일에 덮어쓴다 → (보강한 날짜 수, {날짜: 15시대 봉})"""
    done, late = 0, {}
    if NAVER['off']:
        return done, late
    today_ymd = today.year * 10000 + today.month * 100 + today.day
    for k in range(41):
        day = today - dt.timedelta(days=k)
        ymd = day.year * 10000 + day.month * 100 + day.day
        if ymd <= meta.get('nv_empty', 0):
            break  # 여기부터는 네이버 보관 기간 밖
        if ymd not in trade_days and (ymd != today_ymd or day.weekday() >= 5):
            continue
        path = d / '1' / ('%d.json' % ymd)
        cur = load(path) or {}
        if cur.get('src') == 'n' and cur.get('full'):
            continue
        try:
            rows = naver_day(code, ymd)
        except Exception as e:
            NAVER['off'] = True
            log('    네이버 분봉을 받지 못해 이번에는 야후 분봉만 씁니다: %s' % str(e)[:100])
            break
        if not rows:
            if ymd < today_ymd:
                meta['nv_empty'] = ymd
                break
            continue
        merged = {}
        for i, t in enumerate(cur.get('t', [])):
            merged[t] = (t, cur['o'][i], cur['h'][i], cur['l'][i], cur['c'][i], cur['v'][i])
        for r in rows:
            merged[r[0]] = r
        ms = sorted(merged)
        past = ymd != today_ymd or closed
        out = {'t': ms, 'o': [merged[m][1] for m in ms], 'h': [merged[m][2] for m in ms], 'l': [merged[m][3] for m in ms],
               'c': [merged[m][4] for m in ms], 'v': [merged[m][5] for m in ms], 'full': past}
        if past:
            out['src'] = 'n'
        dump(path, out)
        done += 1
        tail = [merged[m] for m in ms if m >= 900]
        if past and tail:
            late[ymd] = (tail[0][1], max(r[2] for r in tail), min(r[3] for r in tail), tail[-1][4], sum(r[5] for r in tail))
    return done, late


# ───────── 도구 ─────────
def kst_parts(epoch):
    t = time.gmtime(epoch + 9 * 3600)
    return t.tm_year * 10000 + t.tm_mon * 100 + t.tm_mday, t.tm_hour * 60 + t.tm_min


def px(x):
    r = round(x)
    return int(r) if abs(x - r) < 0.005 else round(x, 2)


def dump(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(obj, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    tmp.replace(path)


def load(path, default=None):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except Exception:
        return default


def ymd_date(ymd):
    return dt.date(ymd // 10000, ymd // 100 % 100, ymd % 100)


def windows(days, span=7):
    """날짜 목록을 span 일 이하 구간들로 묶는다(야후는 분봉을 한 번에 8일까지만 준다)."""
    out, cur = [], None
    for d in sorted(days):
        if cur and (d - cur[0]).days < span:
            cur[1] = d
        else:
            cur = [d, d]; out.append(cur)
    return out


# ───────── 종목명 ─────────
def read_master():
    return {r[0]: r for r in (load(DATA / 'stocks.json', []) or [])}


def lookup_name(code):
    """목록에 없는 종목의 한글 이름을 네이버에서 찾아본다(실패해도 무방)."""
    try:
        import urllib.request
        req = urllib.request.Request('https://m.stock.naver.com/api/stock/%s/basic' % code, headers={'User-Agent': 'Mozilla/5.0'})
        with urllib.request.urlopen(req, timeout=8) as r:
            return json.loads(r.read().decode('utf-8')).get('stockName')
    except Exception:
        return None


def update_master():
    """상장법인 목록(KIND)과 ETF 목록(네이버)을 받아 검색용 종목명 파일을 새로 만든다."""
    import urllib.request
    found = {}
    for mkt, label in (('stockMkt', 'KOSPI'), ('kosdaqMkt', 'KOSDAQ')):
        try:  # 실패해도 기존 목록으로 계속 진행한다
            url = 'https://kind.krx.co.kr/corpgeneral/corpList.do?method=download&searchType=13&marketType=' + mkt
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
            html = urllib.request.urlopen(req, timeout=15).read().decode('euc-kr', 'replace')
            for tr in re.findall(r'<tr[^>]*>(.*?)</tr>', html, re.S):
                tds = [re.sub(r'<[^>]+>', '', x).strip() for x in re.findall(r'<td[^>]*>(.*?)</td>', tr, re.S)]
                code = next((x for x in tds[1:4] if re.fullmatch(r'[0-9A-Z]{6}', x)), None)
                if tds and code:
                    found[code] = [code, tds[0], label]
        except Exception:
            pass
    try:
        req = urllib.request.Request('https://finance.naver.com/api/sise/etfItemList.nhn', headers={'User-Agent': 'Mozilla/5.0'})
        js = json.loads(urllib.request.urlopen(req, timeout=15).read().decode('euc-kr', 'replace'))
        for it in js['result']['etfItemList']:
            found.setdefault(it['itemcode'], [it['itemcode'], it['itemname'], 'ETF'])
    except Exception:
        pass
    if len(found) < 500:
        return False
    old = read_master()
    for c, r in old.items():
        found.setdefault(c, r)
    dump(DATA / 'stocks.json', sorted(found.values(), key=lambda r: r[1]))
    log('  종목명 목록 %d개 저장' % len(found))
    return True


# ───────── 관심종목 ─────────
def read_watch():
    codes = []
    if WATCH.exists():
        for line in WATCH.read_text(encoding='utf-8-sig').splitlines():
            m = re.match(r'\s*([0-9A-Za-z]{6})\b', line)
            if m and not line.lstrip().startswith('#') and m.group(1).upper() not in codes:
                codes.append(m.group(1).upper())
    return codes


def add_watch(code, name):
    if code in read_watch():
        return
    txt = WATCH.read_text(encoding='utf-8-sig') if WATCH.exists() else ''
    if txt and not txt.endswith('\n'):
        txt += '\n'
    WATCH.write_text(txt + '%s %s\n' % (code, name or ''), encoding='utf-8')


# ───────── 한 종목 수집 ─────────
def collect_one(code, master, now):
    d = BARS / code
    meta = load(d / 'meta.json', {}) or {}
    today = now.date()
    today_ymd = today.year * 10000 + today.month * 100 + today.day
    closed = now.hour * 60 + now.minute >= CLOSE_M + 30  # 오늘 장이 끝났는가(야후 지연 감안)

    # 1) 야후 종목기호(.KS 코스피 / .KQ 코스닥)와 일봉
    daily, sym = [], meta.get('sym')
    for cand in ([sym] if sym else [code + '.KS', code + '.KQ']):
        daily = fetch(cand, '1d', today - dt.timedelta(days=365 * 5 + 10), today, tries=2 if sym else 1)
        if daily:
            sym = cand
            break
    if not daily:
        if sym:
            log('  %s: 일봉을 받지 못했습니다(잠시 뒤 다시 시도하세요)' % code)
        else:
            log('  %s: 야후에서 찾을 수 없는 종목코드입니다' % code)
        return False
    dd = {}
    for ep, o, h, l, c, v in daily:
        dd[kst_parts(ep)[0]] = (px(o), px(h), px(l), px(c), v)
    old = load(d / 'd.json')
    if old and old.get('d') and len(dd) < len(old['d']) * 0.5:
        log('  %s: 받은 일봉이 너무 적어 기존 일봉을 유지합니다' % code)
        days = old['d']
    else:
        days = sorted(dd)
        dump(d / 'd.json', {'d': days, 'o': [dd[k][0] for k in days], 'h': [dd[k][1] for k in days],
                            'l': [dd[k][2] for k in days], 'c': [dd[k][3] for k in days], 'v': [dd[k][4] for k in days]})
    trade_days = set(days)

    # 2) 60분봉: 약 2년치를 통째로 받고, 예전에 받아 둔 더 오래된 부분은 남긴다
    hrs = fetch(sym, '60m', today - dt.timedelta(days=725), today)
    if hrs:
        oldh = load(d / '60.json') or {}
        merged = {}
        for i, t in enumerate(oldh.get('t', [])):
            merged[t] = (oldh['o'][i], oldh['h'][i], oldh['l'][i], oldh['c'][i], oldh['v'][i])
        for ep, o, h, l, c, v in hrs:
            ymd, m = kst_parts(ep)
            if OPEN_M <= m <= CLOSE_M and (ymd != today_ymd or closed):
                merged[ep] = (px(o), px(h), px(l), px(c), v)
        ts = sorted(merged)
        dump(d / '60.json', {'t': ts, 'o': [merged[k][0] for k in ts], 'h': [merged[k][1] for k in ts],
                             'l': [merged[k][2] for k in ts], 'c': [merged[k][3] for k in ts], 'v': [merged[k][4] for k in ts]})

    # 3) 1분봉(최근 약 30일), 5분봉(최근 약 60일): 아직 없는 날짜만 받아 날짜별 파일로 저장
    def have(iv, ymd):
        f = load(d / iv / ('%d.json' % ymd))
        return bool(f and f.get('full') and f.get('t'))

    got = {}
    for iv, interval, back in (('1', '1m', 28), ('5', '5m', 58)):
        need = []
        for k in range(back + 1):
            day = today - dt.timedelta(days=k)
            ymd = day.year * 10000 + day.month * 100 + day.day
            if ymd not in trade_days and (ymd != today_ymd or day.weekday() >= 5):
                continue
            if have(iv, ymd) or (iv == '5' and have('1', ymd)):
                continue
            need.append(day)
        n = 0
        for a, b in windows(need):
            byday = {}
            for ep, o, h, l, c, v in fetch(sym, interval, a, b):
                ymd, m = kst_parts(ep)
                if OPEN_M <= m <= CLOSE_M:
                    byday.setdefault(ymd, []).append((m, px(o), px(h), px(l), px(c), v))
            for ymd, rows in byday.items():
                if iv == '5' and have('1', ymd):
                    continue
                rows.sort()
                if len(rows) < (30 if iv == '1' else 10) and ymd != today_ymd:
                    continue  # 거의 비어 있는 날은 버린다
                dump(d / iv / ('%d.json' % ymd), {'t': [r[0] for r in rows], 'o': [r[1] for r in rows], 'h': [r[2] for r in rows],
                                                 'l': [r[3] for r in rows], 'c': [r[4] for r in rows], 'v': [r[5] for r in rows],
                                                 'full': ymd != today_ymd or closed})
                n += 1
        got[iv] = n

    # 4) 네이버 1분봉으로 보강(15:00~15:30 포함). 그 날짜들은 60분봉에도 15시 봉을 넣어 준다
    nv, late = naver_fill(code, d, meta, trade_days, today, closed)
    if late:
        hj = load(d / '60.json') or {}
        merged = {}
        for i, t in enumerate(hj.get('t', [])):
            merged[t] = (hj['o'][i], hj['h'][i], hj['l'][i], hj['c'][i], hj['v'][i])
        for ymd, bar in late.items():
            merged[int(dt.datetime(ymd // 10000, ymd // 100 % 100, ymd % 100, 15, 0, tzinfo=KST).timestamp())] = bar
        ts = sorted(merged)
        dump(d / '60.json', {'t': ts, 'o': [merged[k][0] for k in ts], 'h': [merged[k][1] for k in ts],
                             'l': [merged[k][2] for k in ts], 'c': [merged[k][3] for k in ts], 'v': [merged[k][4] for k in ts]})

    name = (master.get(code) or [None, None])[1] or meta.get('name') or lookup_name(code) or code
    mkt = (master.get(code) or [None, None, ''])[2] or ('KOSDAQ' if sym.endswith('.KQ') else 'KOSPI')
    base = {'name': name, 'sym': sym, 'mkt': mkt}
    if meta.get('nv_empty'):
        base['nv_empty'] = meta['nv_empty']
    write_meta(code, base)
    log('  %s %s: 일봉 %d일, 60분봉 %s, 1분봉 +%d일, 5분봉 +%d일, 네이버 1분봉 보강 %d일' % (code, name, len(days), '갱신' if hrs else '실패', got.get('1', 0), got.get('5', 0), nv))
    return True


def write_meta(code, base=None):
    """폴더에 실제로 있는 파일을 보고 meta.json 을 만든다."""
    d = BARS / code
    meta = load(d / 'meta.json', {}) or {}
    if base:
        meta.update(base)
    meta['code'] = code
    meta['days'] = {iv: sorted(int(p.stem) for p in (d / iv).glob('*.json') if p.stem.isdigit()) if (d / iv).is_dir() else [] for iv in ('1', '5')}
    dj = load(d / 'd.json')
    meta['d'] = [dj['d'][0], dj['d'][-1]] if dj and dj.get('d') else None
    dump(d / 'meta.json', meta)
    return meta


def reindex(now):
    master, stocks = read_master(), {}
    if BARS.is_dir():
        for d in sorted(BARS.iterdir()):
            if not (d / 'd.json').exists():
                continue
            m = write_meta(d.name)
            stocks[d.name] = {'name': m.get('name') or (master.get(d.name) or [0, d.name])[1], 'mkt': m.get('mkt', ''), 'd': m.get('d'),
                              'm1': len(m['days']['1']), 'm5': len(m['days']['5'])}
    dump(DATA / 'index.json', {'updated': now.strftime('%Y-%m-%d %H:%M'), 'stocks': stocks})
    return stocks


def update_calendar(now):
    """거래일 달력: 코스피 지수의 일봉 날짜 + 받아 둔 종목들의 일봉 날짜"""
    days = set(load(DATA / 'calendar.json', []) or [])
    today = now.date()
    for ep, *_ in fetch('^KS11', '1d', today - dt.timedelta(days=365 * 5 + 10), today):
        days.add(kst_parts(ep)[0])
    if BARS.is_dir():
        for d in BARS.iterdir():
            dj = load(d / 'd.json')
            if dj and dj.get('d'):
                days.update(dj['d'][-1300:])
    dump(DATA / 'calendar.json', sorted(days))


def main(argv):
    now = dt.datetime.now(KST)
    args = [a for a in argv if not a.startswith('--')]
    DATA.mkdir(exist_ok=True)
    if '--stocks' in argv:
        update_master()
        return 0
    if '--reindex' in argv:
        log('정리 완료: %d종목' % len(reindex(now)))
        return 0
    mark = load(DATA / 'master_try.json', {}) or {}
    if len(read_master()) < 500 and time.time() - mark.get('t', 0) > 20 * 3600:
        dump(DATA / 'master_try.json', {'t': int(time.time())})
        if not update_master():
            log('  (검색용 종목명은 기본 목록으로 진행합니다. 목록에 없는 종목은 종목코드 6자리로 검색하면 됩니다)')
    master = read_master()
    codes = []
    for a in args:
        c = a.strip().upper()
        if not re.fullmatch(r'[0-9A-Z]{6}', c):
            log('종목코드는 6자리여야 합니다:', a)
            continue
        codes.append(c)
    explicit = bool(codes)
    if not explicit:
        codes = read_watch()
    if not codes:
        log('수집할 종목이 없습니다. watchlist.txt 에 종목코드를 한 줄에 하나씩 적으세요.')
        return 1
    log('차트 수집 시작: %d종목 (%s)' % (len(codes), now.strftime('%Y-%m-%d %H:%M')))
    ok = 0
    for c in codes:
        try:
            if collect_one(c, master, now):
                ok += 1
                if explicit:
                    add_watch(c, (load(BARS / c / 'meta.json', {}) or {}).get('name'))
        except Exception as e:
            log('  %s: 오류 %s' % (c, str(e)[:200]))
    update_calendar(now)
    stocks = reindex(now)
    log('끝: 성공 %d / %d종목, 받아 둔 종목 모두 %d개' % (ok, len(codes), len(stocks)))
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
