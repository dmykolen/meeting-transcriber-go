import ctypes, datetime as dt, os, plistlib, re, subprocess as sp, sys, time

until = dt.datetime.combine(dt.date.today(), dt.time.fromisoformat(sys.argv[1]))
own = '/projects/meeting-transcriber-go/build/Meeting Transcriber.app/'
apart = sys.argv[2:]
groups = ('session', 'app', 'other')
tickle = re.compile(r'(\d+):(\d\d):(\d\d) UserIsActive named: "com\.apple\.iohideventsystem\.queue\.tickle[^"]*?(?:process:([^\s"]+)|product:(.+?) eventType)')
cg = ctypes.CDLL('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
cg.CGEventSourceSecondsSinceLastEventType.argtypes = ctypes.c_int32, ctypes.c_uint32
cg.CGEventSourceSecondsSinceLastEventType.restype = ctypes.c_double
hid_system_state, any_input = 1, 0xFFFFFFFF
hands = dict(key_down=10, flags_changed=12, left_down=1, right_down=3, other_down=25, scroll=22).values()
since = lambda kinds: min(cg.CGEventSourceSecondsSinceLastEventType(hid_system_state, k) for k in kinds)
run = lambda *args: sp.run(args, capture_output=True).stdout
registry = lambda cls: plistlib.loads(run('ioreg', '-r', '-d', '1', '-l', '-a', '-c', cls) or b'<array/>')
first = lambda cls, key: next((e[key] for e in registry(cls) if key in e), None)


def seconds(s):
    d, _, s = s.rpartition('-')
    return int(d or 0) * 86400 + sum(float(x) * 60 ** i for i, x in enumerate(reversed(s.split(':'))))


def snapshot():
    procs, gpu = {}, {}
    for line in run('ps', '-Ao', 'pid=,ppid=,time=,comm=').decode(errors='replace').splitlines():
        pid, ppid, cpu, comm = line.split(None, 3)
        procs[int(pid)] = int(ppid), seconds(cpu), comm
    for c in registry('AGXDeviceUserClient'):
        if m := re.match(r'pid (\d+)', c.get('IOUserClientCreator', '')):
            gpu[int(m[1])] = gpu.get(int(m[1]), 0) + sum(u.get('accumulatedGPUTime', 0) for u in c.get('AppUsage', []))
    return time.time(), procs, gpu


def group(pid, procs, memo):
    if pid not in memo:
        ppid, _, comm = procs[pid]
        memo[pid] = ('session' if any(a in comm if '/' in a else comm.rsplit('/', 1)[-1] == a for a in apart) else
                     'app' if own in comm else
                     group(ppid, procs, memo) if ppid > 1 and ppid in procs else 'other')
    return memo[pid]


print('time', 'input_s', 'load', 'gpu', 'says', 'hid_any_s', 'hid_hands_s', 'tickle', 'tickle_s',
      *(f'{g}_cpu' for g in groups), *(f'{g}_gpu' for g in groups), 'top_cpu', 'top_gpu', sep='\t', flush=True)
t0, p0, g0 = snapshot()
while dt.datetime.now() < until:
    time.sleep(30)
    t1, p1, g1 = snapshot()
    idle = first('IOHIDSystem', 'HIDIdleTime') / 1e9
    load = os.getloadavg()[0]
    busy = (first('IOAccelerator', 'PerformanceStatistics') or {}).get('Device Utilization %', -1)
    says = 'user' if idle < 300 else 'busy' if load >= os.cpu_count() / 2 or busy >= 50 else 'free'
    m = tickle.search(run('pmset', '-g', 'assertions').decode(errors='replace'))
    source, age = ((m[4] or m[5]).replace(' ', '_'), int(m[1]) * 3600 + int(m[2]) * 60 + int(m[3])) if m else ('-', -1)
    memo, cpu, gpu = {}, dict.fromkeys(groups, 0.0), dict.fromkeys(groups, 0.0)
    used = [((c - p0[pid][1] if pid in p0 and p0[pid][2] == comm else c) / (t1 - t0), pid) for pid, (_, c, comm) in p1.items()]
    drew = [(max(0, n - g0.get(pid, 0)) / (t1 - t0) / 1e7, pid) for pid, n in g1.items() if pid in p1]
    for v, pid in used: cpu[group(pid, p1, memo)] += v
    for v, pid in drew: gpu[group(pid, p1, memo)] += v
    name = lambda pid: f"{group(pid, p1, memo)}:{p1[pid][2].rsplit('/', 1)[-1][:28].replace(' ', '_')}"
    top = lambda xs, k, f: ' '.join(f'{name(pid)}:{v:{f}}' for v, pid in sorted(xs, reverse=True)[:k] if v >= 0.2) or '-'
    print(dt.datetime.fromtimestamp(t1).isoformat(timespec='seconds'), f'{idle:.0f}', f'{load:.2f}', f'{busy:.0f}', says,
          f'{since([any_input]):.0f}', f'{since(hands):.0f}', source, age, *(f'{cpu[g]:.2f}' for g in groups),
          *(f'{gpu[g]:.0f}' for g in groups), top(used, 5, '.1f'), top(drew, 3, '.0f'), sep='\t', flush=True)
    t0, p0, g0 = t1, p1, g1
