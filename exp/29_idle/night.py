import collections as co, csv, datetime as dt, os, re, statistics as st, sys
from pathlib import Path

read = lambda path: list(csv.DictReader(open(path), delimiter='\t'))
window = re.compile(r'(\d\d:\d\d(?::\d\d)?)-(\d\d:\d\d(?::\d\d)?)')
files = [a for a in sys.argv[1:] if not window.fullmatch(a)]
skips = [tuple(map(dt.time.fromisoformat, window.fullmatch(a).groups())) for a in sys.argv[1:] if window.fullmatch(a)]
rows = read(files[0])
for r in rows:
    r['t'] = dt.datetime.fromisoformat(r['time'])
    for k in r.keys() - {'time', 't', 'says', 'tickle', 'top_cpu', 'top_gpu'}: r[k] = float(r[k])

half, grace = os.cpu_count() / 2, dt.timedelta(minutes=2)
rec, work, on, job = [], [], None, {}
for line in open(Path('~/MeetingTranscriber/logs/mt.log').expanduser(), errors='replace'):
    if m := re.match(r'(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)', line):
        t = dt.datetime.fromisoformat(m[1])
        if 'recording started' in line: on = on or t
        elif on and ('recording finished' in line or 'run() - starting' in line): rec, on = rec + [(on, t)], None
        if 'run() - starting' in line: job = {}
        elif j := re.search(r'\) - transcribing id=(\d+)', line): job[j[1]] = t
        elif (j := re.search(r'\) - (?:transcribed|nothing was said|recording failed) id=(\d+)', line)) and j[1] in job: work.append((job.pop(j[1]), t + grace))
rec += [(on, dt.datetime.max)] if on else []
work += [(a, dt.datetime.max) for a in job.values()]

quiet = [r['session_cpu'] < 0.3 and r['session_gpu'] < 3 for r in rows]
for i, r in enumerate(rows):
    r['rec'] = any(a <= r['t'] < b for a, b in rec)
    r['work'] = any(a <= r['t'] < b for a, b in work)
    r['calm'] = all(quiet[max(0, i - 3):i + 1]) and not r['work']
    r['away'] = r['hid_hands_s'] >= 300
    machine = not r['rec'] and r['load'] < half and r['gpu'] < 50
    r['now'] = machine and r['input_s'] >= 300
    r['hands'] = machine and r['away']
    r['cores'] = r['session_cpu'] + r['app_cpu'] + r['other_cpu']
    r['busy'] = not r['rec'] and r['away'] and r['cores'] < half and r['gpu'] < 50
rows = [r for r in rows if not any(a <= r['t'].time() <= b for a, b in skips)]

pct = lambda rs, f: f'{100 * sum(map(f, rs)) / len(rs):.0f}%' if rs else '-'
med = lambda rs, k: f"{st.median(r[k] for r in rs):.1f}" if rs else '-'
source = lambda rs: ', '.join(f'{s} {100 * n / len(rs):.0f}%' for s, n in co.Counter(r['tickle'] for r in rs).most_common(2))
print(f'| hour | samples | recording | app processing | input < 5 min | keys, clicks, scrolls < 5 min | latest input from | calm, not recording | load >= {half:.0f}* | load median* | cores busy median* | GPU >= 50%* | GPU median* | free now | free if keys only* |')
print('|' + '---|' * 15)
by = co.defaultdict(list)
for r in rows: by[r['t'].strftime('%H:00')].append(r)
for h, rs in by.items():
    c = [r for r in rs if r['calm'] and not r['rec']]
    print(f"| {h} | {len(rs)} | {pct(rs, lambda r: r['rec'])} | {pct(rs, lambda r: r['work'])} | {pct(rs, lambda r: r['input_s'] < 300)} | "
          f"{pct(rs, lambda r: not r['away'])} | {source(rs)} | {len(c)} | {pct(c, lambda r: r['load'] >= half)} | {med(c, 'load')} | {med(c, 'cores')} | "
          f"{pct(c, lambda r: r['gpu'] >= 50)} | {med(c, 'gpu')} | {pct(rs, lambda r: r['now'])} | {pct(c, lambda r: r['hands'])} |")
print('\n\\* calm samples outside recording only: no session work in the last two minutes, the app neither processing its own queue nor recording')


def stretch(rs, key):
    best, start = (dt.timedelta(0), None), None
    for a, b in zip(rs, rs[1:] + [None]):
        start = (start or a['t']) if a[key] else None
        if start and a['t'] + dt.timedelta(seconds=30) - start > best[0]: best = (a['t'] + dt.timedelta(seconds=30) - start, start)
        if b and (b['t'] - a['t']).total_seconds() > 90: start = None
    return best


def free(rs, key, label):
    hits = [r for r in rs if r[key]]
    d, a = stretch(rs, key)
    print(f"  {label}: {pct(rs, lambda r: r[key])} of {len(rs)}" + (f", first {hits[0]['t']:%H:%M}, longest {d} from {a:%H:%M}" if hits else ''))


def busiest(rs, field):
    total = co.Counter()
    for r in rs:
        for item in r[field].split():
            if item != '-': total[item.rsplit(':', 1)[0]] += float(item.rsplit(':', 1)[1]) / len(rs)
    return ', '.join(f'{k} {v:.1f}' for k, v in total.most_common(5))


away, calm = [r for r in rows if r['away']], [r for r in rows if r['calm']]
quiet_away = [r for r in away if r['calm'] and not r['rec']]
print(f"\n{len(rows)} samples {rows[0]['t']:%H:%M}-{rows[-1]['t']:%H:%M}; recording {sum(r['rec'] for r in rows) / 2:.0f} min; app processing {sum(r['work'] for r in rows) / 2:.0f} min; calm {len(calm)}")
print('input < 5 min by IOKit HIDIdleTime / CGEventSource any input / keys, clicks, scrolls:',
      pct(rows, lambda r: r['input_s'] < 300), pct(rows, lambda r: r['hid_any_s'] < 300), pct(rows, lambda r: not r['away']))
print(f"owner away (no key press, click or scroll for 5 min): {len(away)} samples" + (f", {away[0]['t']:%H:%M}-{away[-1]['t']:%H:%M}" if away else ''))
if away:
    print(f"  the app's check saw input < 5 min: {pct(away, lambda r: r['input_s'] < 300)}; latest input from: {source(away)}")
    free(away, 'now', 'free by the app\'s check')
    print(f"  recording: {sum(r['rec'] for r in away)} samples, with GPU >= 50% in {sum(r['gpu'] >= 50 for r in away if r['rec'])}")
    print(f"  calm, not recording: {len(quiet_away)}; load >= {half:.0f}: {pct(quiet_away, lambda r: r['load'] >= half)}, median {med(quiet_away, 'load')}; "
          f"cores busy median {med(quiet_away, 'cores')}; GPU >= 50%: {pct(quiet_away, lambda r: r['gpu'] >= 50)}, median {med(quiet_away, 'gpu')}")
    free(quiet_away, 'hands', 'free if only keys, clicks and scrolls count')
    free(quiet_away, 'busy', 'free if, as well, busy processors replaced the load average')
    print(f"  calm with load >= {half:.0f}, mean cores by process:", busiest([r for r in quiet_away if r['load'] >= half], 'top_cpu'))
    print('  calm with GPU >= 50%, mean GPU % by process:', busiest([r for r in quiet_away if r['gpu'] >= 50], 'top_gpu'))
print('mean cores sessions / app / other:', *(f"{st.mean(r[g + '_cpu'] for r in rows):.2f}" for g in ('session', 'app', 'other')))

if len(files) > 1:
    go = read(files[1])
    for g in go: g['t'] = dt.datetime.fromisoformat(g['time'])
    pairs = [(r, g) for r in rows for g in [min(go, key=lambda g: abs(g['t'] - r['t']))] if abs(g['t'] - r['t']) <= dt.timedelta(seconds=15)]
    diff = lambda k: st.median(abs(float(g[k]) - r[k]) for r, g in pairs)
    print(f"cross-check with the Go sampler, {len(pairs)} pairs: median |difference| input {diff('input_s'):.0f} s, load {diff('load'):.2f}, GPU {diff('gpu'):.0f}; same verdict {pct(pairs, lambda p: p[0]['says'] == p[1]['says'])}")
