"""Original soundtrack and sound design for the Overprint launch film, synthesized from nothing.

Every ink is a voice: blue is a low pluck, pink a marimba, yellow a bell, teal an organ, orange a stab.
They arrive one by one, trip over each other, then lock into one groove at the drop.
Times are in beats (120 BPM), the same beat numbers as CUTS in film.js.

    python score.py out.wav        needs numpy and scipy
"""
import sys
import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, resample_poly, sosfilt

SR, BEAT, END = 48000, 0.5, 98
N = int(SR * END * BEAT)
rng = np.random.default_rng(7)
bus = {k: np.zeros((N + SR * 4, 2)) for k in ("drums", "music", "sfx", "verb")}


def hz(note):  # "A4" -> 440
    return 440 * 2 ** (({"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[note[0]] + ("#" in note) - ("b" in note) + 12 * int(note[-1]) - 57) / 12)


def t_(d): return np.arange(int(d * SR)) / SR
def noise(d): return rng.standard_normal(int(d * SR))
def filt(x, f, kind="low", order=2): return sosfilt(butter(order, np.array(f) / (SR / 2), kind, output="sos"), x)


def put(to, x, beat, gain=1.0, pan=0.0, verb=0.0):
    i = int(round(beat * BEAT * SR))
    if i < 0:
        x, i = x[-i:], 0
    x = x.copy(); k = min(48, len(x)); x[:k] *= np.linspace(0, 1, k); x[-240:] *= np.linspace(1, 0, len(x[-240:]))
    a = (pan + 1) * np.pi / 4
    st = np.outer(x, [np.cos(a) * 1.414, np.sin(a) * 1.414]) * gain
    n = min(len(st), len(bus[to]) - i)
    bus[to][i:i + n] += st[:n]
    if verb: bus["verb"][i:i + n] += st[:n] * verb


def sweep(d, f0, f1, q=0.6, curve=1.0):
    """Noise through a band-pass whose centre glides: rollers, slides, whips."""
    x, y, lo, bp = noise(d), np.empty(int(d * SR)), 0.0, 0.0
    f = f0 * (f1 / f0) ** (np.linspace(0, 1, len(x)) ** curve); g = 2 * np.sin(np.pi * np.minimum(f, 7500) / SR)
    for i in range(len(x)):
        lo += g[i] * bp; hi = x[i] - lo - q * bp; bp += g[i] * hi; y[i] = bp
    return y


# ---- Voices, one per ink ----
def blue(f, d=0.9, bright=1.0):
    t = t_(d); return (np.sin(2 * np.pi * f * t + 1.6 * bright * np.exp(-t * 9) * np.sin(4 * np.pi * f * t)) + 0.35 * np.sin(np.pi * f * t)) * np.exp(-t * 4.2)
def pink(f, d=0.7):
    t = t_(d); return np.sin(2 * np.pi * f * t) * np.exp(-t * 7) + 0.4 * np.sin(2 * np.pi * 3.93 * f * t) * np.exp(-t * 22) + 0.12 * np.sin(2 * np.pi * 9.2 * f * t) * np.exp(-t * 50)
def yellow(f, d=1.6):
    t = t_(d); return np.sin(2 * np.pi * f * t + 0.9 * np.exp(-t * 6) * np.sin(2 * np.pi * 2.76 * f * t)) * np.exp(-t * 3.6)
def teal(f, d=1.0):
    t = t_(d); e = np.minimum(1, t / 0.012) * np.exp(-t * 1.4) * np.clip((d - t) / 0.12, 0, 1)
    return sum(a * np.sin(2 * np.pi * f * m * (1 + c) * t) for m, a, c in ((1, 1, 0), (1, .6, .003), (2, .4, 0), (3, .22, .001), (4, .1, 0))) * e * 0.5
def orange(f, d=0.45):
    t = t_(d); x = sum(2 * ((f * c * t + p) % 1) - 1 for c, p in ((1, 0), (1.006, .3), (.994, .6))) / 3
    lo = filt(x, 900); hi = filt(x, 4200); return (lo + (hi - lo) * np.exp(-t * 14)) * np.exp(-t * 6)
VOICE = dict(blue=blue, pink=pink, yellow=yellow, teal=teal, orange=orange)


# ---- The press: drums made of machine noises ----
def kick(d=0.42, f=48, punch=1.0):
    t = t_(d); return np.tanh(1.7 * np.sin(2 * np.pi * (f * t + 5.2 * punch * (1 - np.exp(-t * 34)))) * np.exp(-t * 7.5)) + 0.25 * filt(noise(d), 3000, "high") * np.exp(-t * 300)
def clack(d=0.24):  # the platen closing: our snare
    t = t_(d); return 0.8 * filt(noise(d), [900, 6500], "band") * (np.exp(-t * 26) + 0.6 * np.exp(-np.abs(t - 0.012) * 400)) + 0.5 * np.sin(2 * np.pi * 196 * t) * np.exp(-t * 34)
def paper(d=0.07, f=6500):  # a sheet moving: our hat
    t = t_(d); return filt(noise(d), f, "high") * np.exp(-t * 60)
def tick(f=2400, d=0.05):
    t = t_(d); return np.sin(2 * np.pi * f * t) * np.exp(-t * 160) + 0.5 * filt(noise(d), 4000, "high") * np.exp(-t * 260)
def thud(d=0.6, f=58):  # ink hitting paper
    t = t_(d); return np.sin(2 * np.pi * (f * t + 2.2 * (1 - np.exp(-t * 26)))) * np.exp(-t * 8) + 0.5 * filt(noise(d), 700) * np.exp(-t * 26)
def boom(d=2.6):
    t = t_(d); return np.tanh(2.0 * np.sin(2 * np.pi * (33 * t + 7.5 * (1 - np.exp(-t * 7)))) * np.exp(-t * 1.9))
def crash(d=2.4):
    t = t_(d); return filt(noise(d), 2600, "high") * np.exp(-t * 2.6) * 0.8
def hump(n, p=0.7):  # swell that peaks late
    x = np.linspace(0, 1, n); return np.where(x < p, (x / p) ** 2.2, ((1 - x) / (1 - p)) ** 1.6)

def roller(at, beats, gain=0.3, a=500, b=2600, p0=-0.6, p1=0.6, peak=0.75):
    """A wet roller crossing the stereo field."""
    x = sweep(beats * BEAT, a, b); n = len(x); x *= hump(n, peak) * (1 + 0.35 * np.sin(2 * np.pi * 46 * np.arange(n) / SR))
    for k in range(8): j = slice(k * n // 8, (k + 1) * n // 8); y = np.zeros(n); y[j] = x[j]; put_raw(y, at, gain, p0 + (p1 - p0) * k / 7)
def put_raw(x, beat, gain, pan):
    i = int(round(beat * BEAT * SR)); a = (pan + 1) * np.pi / 4
    if i < 0: x, i = x[-i:], 0
    bus["sfx"][i:i + len(x)] += np.outer(x, [np.cos(a) * 1.414, np.sin(a) * 1.414]) * gain
def hitprint(at, gain=0.6, f=58, verb=0.15): put("sfx", thud(f=f), at, gain, 0, verb)
def rise(a, b, gain=0.3, f0=300, f1=6000):  # ends exactly on b
    x = sweep((b - a) * BEAT, f0, f1, 0.5); put("sfx", x * np.linspace(0, 1, len(x)) ** 2.4, a, gain, 0, 0.1)
def chord(names, at, beats, gain=0.13, voice=teal, verb=0.25):
    for i, n in enumerate(names): put("music", voice(hz(n), beats * BEAT + 0.12), at, gain, -0.5 + i / max(1, len(names) - 1), verb)


# ---- 1. Just you (0-8): one voice, a lot of air ----
air = filt(noise(5.2), [180, 1400], "band"); air *= np.minimum(1, np.arange(len(air)) / SR / 0.9) * np.clip((5.2 - np.arange(len(air)) / SR) / 1.4, 0, 1); put("sfx", air, 0, 0.035)
d = t_(4.4); put("music", (np.sin(2 * np.pi * hz("D2") * d) + 0.4 * np.sin(2 * np.pi * hz("A2") * d)) * np.minimum(1, d / 0.8) * np.clip((4.4 - d) / 1.2, 0, 1), 0, 0.10)
put("sfx", thud(), 0.06, 0.25, 0, 0.3)
rise(0.8, 2.3, 0.30, 180, 2400); roller(2.0, 1.5, 0.22, 2600, 500, -0.5, 0.4, 0.2)
hitprint(3.0, 0.55); put("sfx", tick(1500), 3.0, 0.35)
for at, n in ((3, "D3"), (4, "F3"), (4.5, "A3"), (5.25, "G3")): put("music", blue(hz(n), 1.6), at, 0.42, -0.15, 0.45)
roller(5.9, 0.7, 0.3, 700, 3000, 0.8, 0.3, 0.6); hitprint(6.5, 0.35, 80); put("music", pink(hz("C5")), 6.5, 0.36, 0.35, 0.5); put("music", pink(hz("D5")), 7, 0.36, 0.35, 0.5)
rise(6.9, 8, 0.5)

# ---- 2. Friends (8-20): each voice joins ----
def bar_drums(a, b, clap=True, hats=2, k=0.75):
    for q in range(int((b - a) * 4)):
        at = a + q / 4
        if q % 4 == 0: put("drums", kick(), at, k)
        if clap and q % 8 == 4: put("drums", clack(), at, 0.5, 0.05, 0.12)
        if hats and q % (4 // hats) == 0 and q % 4: put("drums", paper(0.09 if q % 4 == 2 else 0.05), at, 0.34 if q % 4 == 2 else 0.2, 0.3 if q % 2 else -0.25)
for at, f in ((8, 50), (10, 50), (12, 50), (16, 42)): hitprint(at, 0.8, f); put("sfx", crash(1.2), at, 0.12, 0, 0.1)
bar_drums(8, 15, clap=False)
for i, n in enumerate("D3 D3 F3 A3 G3 G3 A3".split()): put("music", blue(hz(n), 0.8), 8 + i, 0.40, -0.2, 0.15)
for at, n in ((8, "A4"), (8.1, "C5"), (8.2, "D5"), (8.3, "F5"), (9, "D5"), (9.5, "C5"), (10.75, "A4"), (11.5, "C5"), (12.75, "D5"), (13.5, "F5"), (14, "D5")): put("music", pink(hz(n)), at, 0.32, 0.3, 0.2)
roller(9.4, 0.65, 0.4, 600, 3400)
for at, n, f in ((10, "D5", 72), (10.5, "F5", 86), (11, "A5", 100)): put("sfx", thud(0.35, f), at, 0.6, 0, 0.1); put("music", yellow(hz(n)), at, 0.24, -0.35, 0.3)
rise(11.2, 12, 0.35)
for at, n in ((12, "F5"), (13, "A5"), (13.25, "C6"), (14, "D6")): put("music", yellow(hz(n)), at, 0.2, -0.35, 0.3)
roller(12.35, 0.7, 0.25, 900, 2600); put("sfx", tick(1300), 13, 0.4); hitprint(13, 0.4, 90)
for i in range(6): put("music", teal(hz(["F4", "A4", "C5"][i % 3]), 0.2), 12.5 + i * 0.5, 0.12, 0.5, 0.2)
rise(14, 16, 0.55, 250, 7000)
for q in range(4): put("drums", clack(0.12), 15 + q / 4, 0.16 + q * 0.08)
bar_drums(16, 20); chord(["F3", "C4", "E4", "A4", "C5"], 16, 2, 0.13); chord(["G3", "D4", "F4", "Bb4"], 18, 2, 0.13)
for at, n in ((16, "F2"), (16.75, "F2"), (17.5, "A2"), (18, "G2"), (18.75, "G2"), (19.5, "C3")): put("music", blue(hz(n), 0.6, 1.6), at, 0.5, 0, 0.05)
for at, n in ((16, "C5"), (16.75, "E5"), (17.5, "G5"), (18, "F5"), (19, "D5")): put("music", pink(hz(n)), at, 0.32, 0.3, 0.2)
roller(18.9, 1.1, 0.35, 500, 3600, -0.7, 0.7)

# ---- 3. Agents (20-28): beads, then the ratchet ----
bar_drums(20, 24); hitprint(20, 0.6)
for i, row in enumerate(("D4", "F4", "A4", "C5")):
    for k in range(6): put("music", (pink if i % 2 else yellow)(hz(row) * [1, 1.5, 2, 1.5, 2, 3][k] / (1 if i % 2 else 1), 0.3), 20.5 + k * 0.25 + (i % 2) * 0.125, 0.10, -0.7 + k * 0.28, 0.12)
for at, n in ((20, "D2"), (20.75, "D2"), (21.5, "F2"), (22, "Bb2"), (22.75, "Bb2"), (23.5, "C3")): put("music", blue(hz(n), 0.6, 1.6), at, 0.5, 0, 0.05)
roller(21.6, 0.8, 0.4, 3000, 500); hitprint(22.25, 0.6, 70); chord(["D4", "F4", "Bb4"], 22.25, 1.4, 0.12)
rise(23.2, 24, 0.3)
for i, (n, m) in enumerate((("D2", "A4"), ("F2", "C5"), ("G2", "D5"), ("A2", "E5"))):  # one clunk per name
    at = 24 + i; hitprint(at, 0.75, 52); put("drums", clack(0.16), at, 0.45); put("music", blue(hz(n), 0.8, 2), at, 0.5, 0, 0.1); put("music", orange(hz(m)), at, 0.22, 0.2, 0.25)
    if i < 3:
        for k in range(5): put("sfx", tick(1700 + 160 * k), at + 0.72 + 0.28 * (k / 5) ** 0.7, 0.22 + 0.05 * k, 0.55)
    for q in (0.25, 0.5): put("drums", paper(), at + q, 0.2, 0.3)
for k in range(12): put("sfx", tick(1800 + 90 * k), 24 + 0.5 * (k / 12) ** 1.8 - 0.02, 0.14, 0.55); put("sfx", tick(1700 + 130 * k), 27.5 + 0.5 * (k / 12) ** 0.6, 0.12 + 0.015 * k, 0.55)

# ---- 4. Collision (28-38): the same three-note phrase, by everyone, never together ----
for j, (v, at, tune, oct_) in enumerate((("blue", 28, 0, "4"), ("pink", 29, 0.35, "5"), ("yellow", 30, -0.4, "5"), ("teal", 30.5, 0.6, "4"), ("orange", 31, -0.7, "4"), ("pink", 31.5, 1.1, "5"))):
    hitprint(at, 0.7, 50 + 7 * j); put("drums", clack(0.16), at, 0.25)
    gap = (0.25, 0.27, 0.23, 0.29, 0.21, 0.31)[j]
    for rep in range(1 + int((35 - at) // 1.31)):
        for k, n in enumerate(("D", "D", "F")): put("music", VOICE[v](hz(n + oct_) * 2 ** (tune / 12), 0.4), at + rep * (1.0 + 0.11 * j) + k * gap, 0.24 if rep == 0 else 0.13, (-0.6, 0.6, -0.2, 0.3, -0.8, 0.8)[j], 0.15)
for i, at in enumerate((32, 32.5, 33, 33.5, 34, 34.5, 34.75, 35)): put("drums", kick(0.3, 52), at, 0.85); put("drums", clack(0.2), at, 0.5, 0.2 * (-1) ** i, 0.1); put("sfx", sweep(0.12, 5000, 700) * np.exp(-t_(0.12) * 20), at, 0.4, 0.5 * (-1) ** i)
for i in range(74): at = 35 + 2.95 * (i / 74) ** 0.72 - 0.2; put("sfx", thud(0.22, 60 + rng.random() * 90), at, 0.22 + 0.002 * i, rng.uniform(-0.8, 0.8)); put("music", VOICE[("blue", "pink", "yellow", "teal", "orange")[i % 5]](hz("D4") * 2 ** (rng.integers(0, 13) / 12 + rng.uniform(-.03, .03)), 0.3), at, 0.10, rng.uniform(-0.8, 0.8), 0.1)
q = 35.0
while q < 37.95: put("drums", clack(0.1), q, 0.18 + 0.16 * (q - 35) / 3); q += 0.25 if q < 36 else 0.125 if q < 37 else 0.0625
rise(34, 38, 0.75, 160, 7000)
t = t_(1.5); put("sfx", np.tanh(1.5 * np.sin(2 * np.pi * (70 * t + 90 * t ** 3))) * (t / 1.5) ** 2, 35, 0.22)
hitprint(38, 0.55, 36, 0)  # then nothing
roller(38.68, 0.32, 0.12, 900, 2600, -0.4, 0.2, 0.8); put("sfx", tick(2500), 39.0, 0.4, 0, 0.5); put("music", yellow(hz("D6"), 0.8), 39, 0.10, 0, 0.7)
x = crash(0.9)[::-1]; put("sfx", x * np.linspace(0, 1, len(x)) ** 2, 40 - 1.8, 0.4)

# ---- 5-8. Register (40-72): one groove ----
CH = {"Bb": (["Bb2", "D4", "F4", "A4", "C5"], "Bb1"), "F": (["F3", "C4", "E4", "A4", "G4"], "F2"), "Dm": (["D3", "A3", "F4", "C5", "E5"], "D2"), "C": (["C3", "G3", "D4", "E4", "B4"], "C2")}
PROG = [(40, "Dm"), (44, "Bb"), (46, "C"), (48, "Bb"), (52, "F"), (56, "Dm"), (60, "C"), (64, "Bb"), (68, "F"), (70, "C")]
HOOK = [(0, "A4", 0), (.75, "C5", 1), (1.5, "D5", 0), (2, "F5", 1), (3, "E5", 0), (3.5, "C5", 1), (4, "D5", 0), (4.75, "A5", 1), (5.5, "G4", 0), (6, "A4", 0), (6.5, "F5", 1), (7, "C5", 0), (7.5, "D5", 1)]
def groove(a, b, lead=True):
    bar_drums(a, b, hats=4, k=0.95)
    for i, (at, c) in enumerate(PROG):
        end = PROG[i + 1][0] if i + 1 < len(PROG) else 72
        if at < a or at >= b: continue
        names, root = CH[c]
        for s in np.arange(at, end, 2):
            for o, m in ((0, 1), (0.75, 1), (1.25, 2), (1.5, 1)): put("music", blue(hz(root) * m, 0.42, 2.2), s + o, 0.62 if m == 1 else 0.34, 0, 0.02)
            for o in (0.5, 1.25): chord(names[1:], s + o, 0.3, 0.085, teal, 0.2)
        chord(names[1:], at, min(end - at, 3), 0.055, teal, 0.35)
    if lead:
        for s in range(int(a), int(b), 8):
            for o, n, who in HOOK:
                if s + o < b: put("music", (pink, yellow)[who](hz(n) * (1, 1)[who]), s + o, (0.36, 0.22)[who], (0.4, -0.4)[who], 0.25)
put("sfx", boom(), 40, 0.95); put("sfx", crash(), 40, 0.4, 0, 0.3); hitprint(40, 0.8, 44)
groove(40, 48, lead=False)
put("sfx", sweep(1.0, 3500, 400) * np.exp(-t_(1.0) * 3), 40, 0.35, -0.2)
roller(42.4, 2.6, 0.22, 350, 1500, 0.8, -0.8, 0.5)
for at, n, v in ((44, "D5", "blue"), (45, "A4", "pink"), (46, "F5", "yellow"), (46.5, "C5", "teal"), (47, "E5", "orange")):  # each plate snaps in with its note
    put("sfx", sweep(0.14, 900, 5000) * np.linspace(0, 1, int(0.14 * SR)) ** 2, at - 0.28, 0.4); put("sfx", tick(1200), at, 0.5, 0, 0.2); hitprint(at, 0.6, 62)
    put("music", VOICE[v](hz(n), 1.2), at, 0.34 if v != "orange" else 0.26, 0, 0.45)
put("sfx", crash(1.4), 47, 0.18, 0, 0.2)
groove(48, 72)
hitprint(48, 0.7)
for at in (49.5, 50, 50.5): put("sfx", sweep(0.16, 7000, 900) * np.exp(-t_(0.16) * 14), at - 0.12, 0.7, 0.3); put("sfx", tick(3100), at, 0.45, 0.2, 0.2); hitprint(at, 0.5, 74)
for i, n in enumerate(("Bb4", "D5", "F5", "A5", "C6")): put("music", pink(hz(n)), 50.75 + i * 0.125, 0.3, -0.6 + 0.3 * i, 0.3)
rise(51.3, 52, 0.3); hitprint(52, 0.8)
for i in range(7): put("sfx", thud(0.18, 110 + 12 * i), 51.95 + i * 0.5 + 0.02, 0.22, -0.7)
for n in range(34):
    at = 52 + n * 0.115 - 0.5 + 0.3
    if at < 56: put("sfx", tick(700 + 40 * (n % 5), 0.04), at, 0.2, 0.75)
rise(55.3, 56, 0.35); hitprint(56, 0.7)
for a, b, p, q2 in ((56.6, 1.4, -0.8, 0.8), (58.2, 1.7, 0.8, -0.8), (60.2, 1.3, -0.8, 0.3)): roller(a, b, 0.2, 700, 1900, p, q2, 0.5)
for at, n in ((58, "D6"), (60, "E6"), (61.5, "F6"), (62, "A6")): put("sfx", tick(2000), at, 0.5, 0, 0.3); put("music", yellow(hz(n)), at, 0.24, 0, 0.6)
hitprint(62, 0.5, 80); rise(63, 64, 0.45); hitprint(64, 0.8); put("sfx", crash(1.6), 64, 0.2, 0, 0.2)
for i in range(4): put("sfx", sweep(0.2, 600, 2600) * hump(int(0.2 * SR), 0.6), 63.9 + 0.12 * i, 0.4, -0.7 + 0.45 * i)
for at in (65, 66, 67): roller(at, 0.75, 0.26, 900, 3000, -0.8, 0.8, 0.6); hitprint(at, 0.4, 84)
for at, n in ((68, "F5"), (68.5, "A5"), (69, "C6")): hitprint(at, 0.45, 90); put("music", pink(hz(n)), at, 0.3, 0, 0.4)
rise(71, 72, 0.5)

# ---- 9. No, no, no (72-78): stops ----
for i, (at, c) in enumerate(((72, "Dm"), (74, "C"), (76, "Bb"))):
    names, root = CH[c]
    put("drums", kick(), at, 1.0); hitprint(at, 0.6); chord(names[1:], at, 0.5, 0.15, orange, 0.25); put("music", blue(hz(root), 0.7, 2.4), at, 0.7)
    for q in (0.5, 0.75): put("drums", paper(), at + q, 0.25, 0.3)
    put("drums", kick(), at + 1, 0.9); put("drums", clack(), at + 1, 0.7, 0, 0.2); put("sfx", sweep(0.22, 5200, 500) * np.exp(-t_(0.22) * 9), at + 1, 0.85, 0.2 * (-1) ** i); put("music", blue(hz(root) * 2, 0.4, 2.4), at + 1, 0.5)
    if i < 2: x = sweep(0.5, 400, 4200); put("sfx", x * hump(len(x), 0.62), at + 1.35, 0.75, 0, 0.1)
# ---- Just us (78-84): the first phrase again, now with company ----
hitprint(78, 0.35, 58, 0.4)
for at, n in ((78, "D3"), (78.75, "F3"), (79.25, "A3")): put("music", blue(hz(n), 1.6), at, 0.42, -0.15, 0.45)
roller(79.4, 0.65, 0.22, 700, 2600, 0.7, 0, 0.7)
hitprint(80, 0.6, 58, 0.3); put("sfx", tick(1500), 80, 0.45, 0, 0.4)
for v, n, p in (("blue", "F2", 0), ("blue", "F3", -.2), ("pink", "C5", .4), ("yellow", "A5", -.4), ("teal", "E4", .1), ("teal", "G4", -.1)): put("music", VOICE[v](hz(n), 2.2), 80, 0.3 if v != "teal" else 0.16, p, 0.6)
rise(81.4, 84, 0.7, 180, 7000)
for q in np.arange(82, 84, 0.25): put("drums", clack(0.1), q, 0.06 + 0.12 * (q - 82), 0, 0.1)

# ---- 10. The name (84-90) ----
put("sfx", boom(2.0), 84, 0.8); put("sfx", crash(), 84, 0.36, 0, 0.3); hitprint(84, 0.8)
bar_drums(84, 89.5, hats=4, k=0.95)
for at, root, names in ((84, "Bb1", ["D4", "F4", "A4", "C5"]), (86, "C2", ["E4", "G4", "B4", "D5"]), (88, "F2", ["C4", "E4", "A4", "G5"])):
    chord(names, at, 1.9, 0.12)
    for o, m in ((0, 1), (0.75, 1), (1.25, 2), (1.5, 1)):
        if at + o < 89.5: put("music", blue(hz(root) * m, 0.45, 2.2), at + o, 0.6 if m == 1 else 0.34)
for k, n in enumerate(("D5", "F5")): put("music", pink(hz(n)), 84 + k * 0.25, 0.4, 0, 0.3); put("music", blue(hz(n) / 2, 0.6), 84 + k * 0.25, 0.4, 0, 0.3)  # mur (together)
for k, n in enumerate(("F5", "A5")): put("music", blue(hz(n) / 2, 0.6), 85 + k * 0.25, 0.45, -0.8, 0.3); put("music", pink(hz(n)), 85.5 + k * 0.25, 0.45, 0.8, 0.3)  # mur, mur (apart)
roller(84.9, 0.5, 0.4, 3600, 900, -0.8, 0.8, 0.3); hitprint(85, 0.6, 70)
for at, n, v, p in ((86, "C4", "orange", -0.6), (86.5, "E4", "teal", 0), (87, "G5", "yellow", 0.6)): hitprint(at, 0.7, 60); roller(at - 0.4, 0.45, 0.3, 600, 2800, p, p * 0.6, 0.8); put("music", VOICE[v](hz(n), 0.9), at, 0.4, p, 0.3)
put("sfx", crash(1.8), 88, 0.28, 0, 0.3); hitprint(88, 0.8, 50); put("sfx", tick(1500), 88, 0.4)
for at, n in ((88, "C6"), (88.75, "A5"), (89.25, "G5")): put("music", yellow(hz(n)), at, 0.26, 0, 0.5)
roller(89.0, 1.05, 0.55, 260, 2400, 0, 0, 0.9)

# ---- 11. End card (90-98) ----
hitprint(90, 0.7, 48, 0.3); put("drums", kick(), 90, 0.8)
chord(["F3", "C4", "E4", "A4"], 90, 3.6, 0.12, teal, 0.5); put("music", blue(hz("F2"), 1.8, 1.4), 90, 0.5)
for at, n in ((91, "A4"), (91.5, "C5"), (92, "G5")): put("music", pink(hz(n)), at, 0.32, 0.25, 0.5); put("sfx", tick(1700), at, 0.18, -0.4, 0.3)
roller(93.2, 0.85, 0.25, 600, 2400, -0.5, 0.2, 0.85)
hitprint(94, 0.6, 52, 0.4); put("sfx", tick(1400), 94, 0.4, 0, 0.4)
for v, n, p in (("blue", "F2", 0), ("blue", "C3", 0), ("pink", "C5", .4), ("yellow", "F5", -.3), ("yellow", "A5", .3), ("teal", "A3", .2), ("teal", "E4", -.2)): put("music", VOICE[v](hz(n), 2.0), 94, 0.32 if v != "teal" else 0.13, p, 0.7)

# ---- Mix ----
def master():
    t = np.arange(len(bus["music"])) / SR; beats = t / BEAT
    # The music ducks under each kick in the grooves.
    duck = np.ones(len(t))
    for a, b in ((8, 15), (16, 24), (40, 72), (84, 89)):
        m = (beats >= a) & (beats < b); duck[m] = 1 - 0.55 * np.exp(-(beats[m] % 1) * 5.5)
    music = bus["music"] * duck[:, None]
    # Loupe: the mix is out of focus until each line is checked.
    focus = np.interp(beats, [55.9, 56, 57.9, 58, 59.9, 60, 61.4, 61.5], [1, 0, 0.12, 0.35, 0.4, 0.65, 0.7, 1])[:, None]
    for k in ("music", "drums"):
        src = music if k == "music" else bus["drums"]; dull = np.stack([filt(src[:, c], 420) for c in (0, 1)], 1); mixd = dull + (src - dull) * focus
        if k == "music": music = mixd
        else: drums = mixd
    n = int(1.9 * SR); e = np.exp(-np.arange(n) / SR * 3.4) * np.minimum(1, np.arange(n) / SR / 0.012)
    wet = np.stack([fftconvolve(filt(bus["verb"][:, c], 180, "high"), filt(rng.standard_normal(n), 5200) * e)[:len(t)] for c in (0, 1)], 1) * 0.055
    cut = np.interp(beats, [37.98, 38.0, 38.7, 38.75], [1, 0.0, 0.0, 1])[:, None]  # the room goes silent with the mud
    # Shelves: keep the lows tight enough for laptop speakers, open the top.
    eq = lambda s, lo, hi: np.stack([s[:, c] - lo * filt(s[:, c], 130, order=1) + hi * filt(s[:, c], 2600, "high", 1) for c in (0, 1)], 1)
    x = eq(drums, 0.25, 0.9) * 0.9 + eq(music, 0.5, 0.8) + eq(bus["sfx"], 0.4, 0.15) * 0.62 + eq(wet, 0.3, 0.4) * cut
    x = np.stack([filt(x[:, c], 32, "high") for c in (0, 1)], 1)[:N]
    # Fader ride: quiet open, held-back collision, full level at the drop and the name.
    ride = np.interp(beats[:N], [0, 7.9, 8, 15.9, 16, 34, 37.9, 38, 40, 72, 77.9, 78, 83.9, 84, 89.5, 90, 98], [-3, -5, -3.5, -3.5, -2.5, -3, -5, -3, 0, 0, 0, -4.5, -5, 0.5, 0.5, -1.5, -1.5])
    x *= 10 ** (ride / 20)[:, None]
    fade = np.interp(beats[:N], [0, 0.03, 95.5, 97.7], [0, 1, 1, 0]); return x * (fade ** 1.5)[:, None]

def loudness(x):  # BS.1770 integrated
    from scipy.signal import lfilter
    y = lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585], x, axis=0); y = lfilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621], y, axis=0)
    w, h = int(.4 * SR), int(.1 * SR); p = np.array([(y[i:i + w] ** 2).mean(0).sum() for i in range(0, len(y) - w, h)]); L = -0.691 + 10 * np.log10(p + 1e-12)
    g = p[L > -70]; g = p[(L > -70) & (L > -0.691 + 10 * np.log10(g.mean()) - 10)]; return -0.691 + 10 * np.log10(g.mean())

def limit(x, ceil=10 ** (-2.8 / 20)):  # look-ahead limiter on 4x oversampled peaks; the margin is for AAC overshoot
    from scipy.ndimage import minimum_filter1d, uniform_filter1d
    pk = np.abs(resample_poly(x, 4, 1, axis=0)).max(1)[:len(x) * 4].reshape(-1, 4).max(1); g = np.minimum(1, ceil / np.maximum(pk, 1e-9)); w = int(0.004 * SR)
    return x * uniform_filter1d(minimum_filter1d(g, 2 * w + 1), w)[:, None]

if __name__ == "__main__":
    x = master(); x *= 10 ** ((-15 - loudness(x)) / 20); x = np.tanh(x * 1.1) / 1.1; y = x
    gain = 10 ** ((-14 - loudness(x)) / 20)
    for _ in range(8): y = limit(x * gain); gain *= 10 ** ((-14 - loudness(y)) / 20)
    peak = 20 * np.log10(np.abs(resample_poly(y, 4, 1, axis=0)).max()); print(f"{loudness(y):.2f} LUFS, {peak:.2f} dBTP, {len(y) / SR:.2f} s")
    assert abs(loudness(y) + 14) < 0.3 and peak < -1
    wavfile.write(sys.argv[1], SR, (y * 32767).astype(np.int16))
