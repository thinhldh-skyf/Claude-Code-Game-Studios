#!/usr/bin/env python3
"""Every sound in the game, synthesised from numbers: no recordings, no downloads, no
licences. Run it again and you get the same files, byte for byte, from the same ffmpeg.

Two kinds of output, both mp3 under content/assets/audio (the engine's audio.ts reads
/content/assets/audio/<kind>/<id>.mp3):

  sfx/      one-shots the content plays with {op:"sound"} and the puzzles play directly
            (thud, wood, coin, static). Short, dry-ish, peaks at about -3 dBFS.
  ambient/  one loop per kind of place, 40 s, built to loop with no seam: continuous
            beds are cross-faded end into start, and timed events (a cricket's chirp, a
            drip) are written round the loop so one that runs off the end comes back at
            the start. Mono, quiet (RMS about -27 dBFS); the engine plays them at a share
            of the effects volume (config/game.yaml audio.ambientFactor).

The palette is a Northern Vietnamese village at night in the 1990s: crickets and pond
frogs, wind in a banyan, a well, a pendulum clock in the courtyard house, incense
smoke in a lineage shrine, and from far off the reed horn (kèn) of a funeral band.

Usage: python3 tools/audio/make_sounds.py [only-id ...]
       (no args: everything; with ids, e.g. `bell pond_night`, just those)
Needs numpy, scipy and ffmpeg (with libmp3lame) on PATH or in ~/.local/bin.
"""
import os
import shutil
import subprocess
import sys
import tempfile

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, sosfilt

SR = 44100
OUT = "content/assets/audio"
LOOP_S = 40.0  # ambient loop length; a multiple of the clock's 2 s tick-tock


# ---------------------------------------------------------------- building blocks

def rng(seed):
    return np.random.default_rng(seed)


def secs(n):
    return int(round(n * SR))


def t_axis(dur):
    return np.arange(secs(dur)) / SR


def _sos(kind, f, order):
    nyq = SR / 2
    if kind == "band":
        lo, hi = f
        return butter(order, [max(lo, 10) / nyq, min(hi, nyq * 0.98) / nyq], "band", output="sos")
    return butter(order, min(f, nyq * 0.98) / nyq, kind, output="sos")


def lp(x, f, order=2):
    return sosfilt(_sos("low", f, order), x)


def hp(x, f, order=2):
    return sosfilt(_sos("high", f, order), x)


def bp(x, lo, hi, order=2):
    return sosfilt(_sos("band", (lo, hi), order), x)


def noise(r, n):
    return r.standard_normal(n)


def brown(r, n):
    """Red noise: integrated white, with the drift taken out."""
    x = np.cumsum(r.standard_normal(n))
    x -= lp(x, 8, 1)
    return x / (np.abs(x).max() + 1e-9)


def smooth_random(r, n, rate_hz, lo=0.0, hi=1.0):
    """A slowly wandering control curve between lo and hi (for wind, gusts)."""
    k = max(2, int(n / SR * rate_hz) + 3)
    pts = r.random(k)
    xs = np.linspace(0, n, k)
    curve = np.interp(np.arange(n), xs, pts)
    curve = lp(curve, rate_hz * 1.5, 1)
    curve = (curve - curve.min()) / (curve.max() - curve.min() + 1e-9)
    return lo + (hi - lo) * curve


def env(n, attack, decay, hold=0.0):
    """Linear attack, optional hold, exponential decay (decay = time to -60 dB)."""
    e = np.ones(n)
    a = secs(attack)
    h = secs(hold)
    if a:
        e[:a] = np.linspace(0, 1, a)
    t = (np.arange(n - a - h)) / SR
    e[a + h:] = np.exp(-6.9 * t / max(decay, 1e-4))
    return e


def fade(x, fin=0.005, fout=0.02):
    x = x.copy()
    a, b = secs(fin), secs(fout)
    if a:
        x[:a] *= np.linspace(0, 1, a)
    if b:
        x[-b:] *= np.linspace(1, 0, b)
    return x


def partials(dur, freqs, amps, decays, r=None, detune=0.0):
    """A struck object: decaying sines (modal synthesis)."""
    t = t_axis(dur)
    y = np.zeros_like(t)
    for f, a, d in zip(freqs, amps, decays):
        ph = r.random() * 2 * np.pi if r is not None else 0.0
        y += a * np.sin(2 * np.pi * f * t + ph) * np.exp(-6.9 * t / d)
        if detune:  # a near twin beats against it, like a real bell
            y += a * 0.6 * np.sin(2 * np.pi * f * (1 + detune) * t + ph) * np.exp(-6.9 * t / d)
    return y


def reverb(x, t60=1.2, wet=0.3, tone=4000, seed=7, predelay=0.012):
    """Convolution with a decaying-noise tail; tone darkens the tail."""
    r = rng(seed)
    n = secs(t60)
    tail = noise(r, n) * np.exp(-6.9 * np.arange(n) / n)
    tail = lp(tail, tone, 2)
    tail = np.concatenate([np.zeros(secs(predelay)), tail])
    tail /= np.sqrt(np.sum(tail ** 2))
    y = fftconvolve(x, tail)[: len(x) + len(tail)]
    dry = np.concatenate([x, np.zeros(len(y) - len(x))])
    return (1 - wet) * dry + wet * y


def place(buf, ev, at, circular=False):
    """Mix ev into buf starting at sample `at`; round the end of buf when circular."""
    n = len(buf)
    at = int(at)
    if circular:
        idx = (at + np.arange(len(ev))) % n
        np.add.at(buf, idx, ev)
    else:
        end = min(n, at + len(ev))
        if at < n:
            buf[at:end] += ev[: end - at]
    return buf


def peak(x, db=-3.0):
    return x / (np.abs(x).max() + 1e-12) * 10 ** (db / 20)


def rms_to(x, db):
    return x / (np.sqrt(np.mean(x ** 2)) + 1e-12) * 10 ** (db / 20)


def limit(x, ceiling_db=-1.0):
    """Soft ceiling so a rare loud moment in a bed never clips."""
    c = 10 ** (ceiling_db / 20)
    return np.tanh(x / c) * c


def loop_bed(make, seed, xfade=3.0):
    """Make LOOP_S + xfade seconds with make(r, n) and fold the tail onto the head
    with an equal-power cross-fade, so the loop point is inaudible."""
    n, m = secs(LOOP_S), secs(xfade)
    x = make(rng(seed), n + m)
    out = x[:n].copy()
    k = np.linspace(0, np.pi / 2, m)
    out[:m] = x[:m] * np.sin(k) + x[n:n + m] * np.cos(k)
    return out


# ---------------------------------------------------------------- sound effects
# Each returns a mono float array. Seeds are fixed per sound.

def sfx_pickup():
    r = rng(101)
    n = secs(0.32)
    swish = bp(noise(r, n), 900, 4200) * env(n, 0.04, 0.22)
    thump = partials(0.32, [180, 410], [0.5, 0.2], [0.07, 0.05])
    return fade(peak(swish * 0.7 + thump, -6))


def sfx_bell():
    # A small brass bowl bell (chuông) on the altar: struck once with a wooden stick,
    # long shimmering ring. Partial ratios of a bowl, each with a beating twin.
    r = rng(102)
    f0 = 523.0
    ratios = [1.0, 2.74, 5.12, 8.05, 11.6]
    amps = [1.0, 0.55, 0.32, 0.16, 0.08]
    decays = [5.5, 3.6, 2.2, 1.3, 0.8]
    y = partials(5.5, [f0 * k for k in ratios], amps, decays, r, detune=0.0025)
    n = len(y)
    strike = bp(noise(r, n), 1500, 7000) * env(n, 0.0005, 0.03)
    y = y + strike * 0.6
    return fade(peak(reverb(y, 1.8, 0.22, 5000, 11)[:secs(6.0)], -4), 0.001, 0.4)


def sfx_chime():
    # A puzzle opens: two light metal tones rising a fourth (pentatonic), brief.
    r = rng(103)
    y = np.zeros(secs(2.4))
    for at, f in ((0.0, 1046.5), (0.13, 1396.9)):
        p = partials(2.2, [f, f * 2.76, f * 5.4], [1.0, 0.35, 0.12], [1.9, 0.9, 0.35], r, detune=0.0015)
        place(y, p, secs(at))
    return fade(peak(reverb(y, 1.4, 0.25, 6000, 12)[:len(y)], -6), 0.001, 0.3)


def sfx_trumpet():
    # The kèn of a village funeral band, heard from across the fields: a nasal double
    # reed playing a short pentatonic lament, with scoops between notes.
    r = rng(104)
    notes = [  # (midi, length s, scoop from below in semitones)
        (67, 0.55, 2), (69, 0.35, 0), (72, 0.9, 1.5), (69, 0.4, 0), (67, 0.45, 0),
        (65, 0.4, 0), (67, 1.6, 1),
    ]
    total = sum(n[1] for n in notes) + 0.3
    t_all = np.zeros(secs(total))
    f_curve = np.zeros_like(t_all)
    a_curve = np.zeros_like(t_all)
    pos = 0
    for midi, ln, scoop in notes:
        k = secs(ln)
        f = 440 * 2 ** ((midi - 69) / 12)
        tt = np.arange(k) / SR
        bend = 2 ** (-scoop * np.exp(-tt / 0.06) / 12)
        f_curve[pos:pos + k] = f * bend
        a = np.minimum(1, tt / 0.04) * (0.85 + 0.15 * np.exp(-tt / 0.2))
        a[-secs(0.05):] *= np.linspace(1, 0.35, secs(0.05))
        a_curve[pos:pos + k] = a
        pos += k
    f_curve[pos:] = f_curve[pos - 1]
    a_curve = lp(a_curve, 30, 1)
    vib = 1 + 0.012 * np.sin(2 * np.pi * 5.4 * np.arange(len(t_all)) / SR) * np.minimum(1, np.arange(len(t_all)) / SR / 0.6)
    phase = 2 * np.pi * np.cumsum(f_curve * vib) / SR
    y = np.zeros_like(t_all)
    for h in range(1, 14):  # bright reed: rich odd and even harmonics
        y += (1 / h ** 0.9) * np.sin(h * phase)
    y = y * a_curve
    # nasal formants
    y = 0.6 * bp(y, 1000, 1700, 2) + 0.35 * bp(y, 2300, 3200, 2) + 0.15 * y
    y += 0.02 * bp(noise(r, len(y)), 1200, 3000) * a_curve  # breath
    y = lp(y, 2800, 2)  # distance takes the top off
    y = reverb(y, 2.6, 0.55, 2500, 13, predelay=0.04)
    return fade(peak(y, -7), 0.01, 0.8)


def sfx_winch():
    # The well's windlass: rope over wood, a few slow stick-slip creaks.
    r = rng(105)
    dur = 2.6
    n = secs(dur)
    y = np.zeros(n)
    for at, ln, r0, r1 in ((0.05, 0.75, 22, 48), (0.95, 0.7, 26, 55), (1.8, 0.7, 20, 42)):
        body = stick_slip(r, ln, r0, r1, [310, 760, 1480], decay=0.018)
        place(y, body, secs(at))
    rope = lp(bp(noise(r, n), 300, 1500), 1500) * 0.01 * smooth_random(r, n, 3, 0.3, 1)
    y = lp(reverb(y / (np.abs(y).max() + 1e-9) + rope, 0.6, 0.15, 3000, 14)[:n], 4000, 2)
    return fade(peak(y, -4), 0.01, 0.2)


def sfx_unlock():
    # An old padlock: key turns (scrape), click, and the shackle pops.
    r = rng(106)
    n = secs(0.75)
    y = np.zeros(n)
    k = secs(0.18)
    scrape = bp(noise(r, k), 2000, 6000) * np.linspace(0.3, 1, k) * 0.25
    place(y, scrape, 0)
    click = partials(0.12, [3100, 4700, 6900], [1, 0.6, 0.4], [0.03, 0.02, 0.015], r)
    click += bp(noise(r, len(click)), 3000, 9000) * env(len(click), 0.0003, 0.008) * 0.8
    place(y, click, secs(0.19))
    pop = partials(0.3, [1250, 2650, 3900], [1, 0.5, 0.3], [0.12, 0.08, 0.05], r)
    pop += lp(noise(r, len(pop)), 900) * env(len(pop), 0.0005, 0.03) * 0.5
    place(y, pop * 0.9, secs(0.36))
    rattle = partials(0.2, [2200, 3400], [0.4, 0.3], [0.05, 0.04], r)
    place(y, rattle * 0.5, secs(0.47))
    return fade(peak(reverb(y, 0.4, 0.12, 5000, 15)[:n], -4), 0.002, 0.08)


def sfx_bamboo():
    # Knocking on the bamboo frame of an effigy: two hollow tocks.
    r = rng(107)
    y = np.zeros(secs(0.8))
    for at, f, g in ((0.0, 420, 1.0), (0.22, 455, 0.75)):
        p = partials(0.5, [f, f * 2.6, f * 4.9], [1, 0.5, 0.2], [0.14, 0.07, 0.03], r)
        p += bp(noise(r, len(p)), 800, 4000) * env(len(p), 0.0003, 0.012) * 0.6
        place(y, p * g, secs(at))
    return fade(peak(reverb(y, 0.5, 0.15, 4000, 16)[:len(y)], -4), 0.001, 0.1)


def sfx_tape():
    # A cassette goes into the radio and play is pressed: clack, the mechanism engages,
    # the tape starts to hiss.
    r = rng(108)
    n = secs(1.6)
    y = np.zeros(n)
    clack = partials(0.1, [1900, 3300], [1, 0.6], [0.03, 0.02], r) + bp(noise(r, secs(0.1)), 1500, 6000) * env(secs(0.1), 0.0005, 0.015)
    place(y, clack, 0)
    press = partials(0.12, [1300, 2600], [1, 0.4], [0.04, 0.03], r) + lp(noise(r, secs(0.12)), 1200) * env(secs(0.12), 0.0005, 0.02) * 0.6
    place(y, press * 0.9, secs(0.45))
    k = n - secs(0.5)
    tt = np.arange(k) / SR
    motor = (np.sin(2 * np.pi * 96 * tt) * 0.3 + np.sin(2 * np.pi * 192 * tt) * 0.15) * (1 - np.exp(-tt / 0.15))
    hiss = hp(noise(r, k), 3500) * 0.05 * (1 - np.exp(-tt / 0.2))
    whirr = (lp(motor, 600) * 0.25 + hiss) * np.linspace(1, 0.6, k)
    place(y, whirr, secs(0.5))
    return fade(peak(y, -5), 0.001, 0.3)


def sfx_click():
    r = rng(109)
    p = partials(0.08, [2400, 3900], [1, 0.5], [0.025, 0.015], r)
    p += bp(noise(r, len(p)), 2000, 8000) * env(len(p), 0.0002, 0.006) * 0.7
    return fade(peak(p, -6), 0.0005, 0.02)


def sfx_drawer():
    # A wooden drawer slides out of the medicine cabinet and stops.
    r = rng(110)
    n = secs(0.85)
    k = secs(0.55)
    slide = bp(noise(r, k), 250, 1800) * (0.6 + 0.4 * smooth_random(r, k, 25)) * np.sin(np.linspace(0, np.pi * 0.9, k)) ** 0.5
    y = np.zeros(n)
    place(y, slide * 0.5, 0)
    stop = partials(0.3, [160, 380, 900], [1, 0.6, 0.25], [0.12, 0.08, 0.04], r)
    stop += lp(noise(r, len(stop)), 1500) * env(len(stop), 0.0005, 0.03) * 0.6
    place(y, stop, secs(0.52))
    return fade(peak(reverb(y, 0.4, 0.12, 3000, 17)[:n], -4), 0.005, 0.1)


def sfx_page():
    # One page of an old notebook turns.
    r = rng(111)
    n = secs(0.55)
    tt = np.arange(n) / SR
    sweep = np.zeros(n)
    x = noise(r, n)
    for lo, hi, w in ((600, 2000, 0.6), (2000, 6000, 0.4)):
        sweep += bp(x, lo, hi) * w
    e = np.exp(-((tt - 0.2) / 0.11) ** 2)
    crackle = (r.random(n) > 0.995) * r.standard_normal(n) * 2.0
    crackle = hp(crackle, 2500) * e
    return fade(peak(sweep * e + crackle * 0.4, -7), 0.01, 0.05)


def sfx_paper():
    # Paper handled: dry crinkles.
    r = rng(112)
    n = secs(0.7)
    dens = smooth_random(r, n, 10, 0.0, 1.0) * np.sin(np.linspace(0, np.pi, n))
    grains = (r.random(n) < 0.004 * dens) * r.standard_normal(n)
    y = bp(np.convolve(grains, np.exp(-np.arange(80) / 12), "same"), 1500, 9000)
    y += bp(noise(r, n), 1200, 5000) * dens * 0.05
    return fade(peak(y, -8), 0.005, 0.05)


def sfx_rustle():
    # Something moves behind you: cloth and dry leaves, close, then gone.
    r = rng(113)
    n = secs(1.0)
    e = smooth_random(r, n, 9, 0.2, 1.0) * np.sin(np.linspace(0, np.pi, n)) ** 1.5
    y = bp(noise(r, n), 500, 3500) * e
    grains = (r.random(n) < 0.002 * e) * r.standard_normal(n)
    y += hp(grains, 2000) * 1.5
    return fade(peak(reverb(y, 0.5, 0.2, 3000, 18)[:n], -9), 0.02, 0.1)


def sfx_salt():
    # A pinch of coarse salt scattered on the ground.
    r = rng(114)
    n = secs(0.9)
    tt = np.arange(n) / SR
    dens = np.exp(-tt / 0.25) * np.minimum(1, tt / 0.02)
    grains = (r.random(n) < 0.02 * dens) * (0.5 + r.random(n))
    y = np.zeros(n)
    for lo, hi, w in ((3000, 7000, 1.0), (7000, 12000, 0.6)):
        y += bp(np.convolve(grains, np.exp(-np.arange(30) / 5), "same"), lo, hi) * w
    return fade(peak(y, -8), 0.002, 0.1)


def sfx_step():
    # Two steps on a packed earth path.
    r = rng(115)
    y = np.zeros(secs(1.0))
    for at, g in ((0.0, 1.0), (0.48, 0.85)):
        k = secs(0.28)
        thump = partials(0.28, [85, 160], [1, 0.4], [0.09, 0.06], r)
        grit = bp(noise(r, k), 1200, 5000) * env(k, 0.002, 0.08) * 0.35
        scuff = bp(noise(r, k), 300, 1200) * env(k, 0.01, 0.12) * 0.4
        place(y, (thump + grit + scuff) * g, secs(at))
    return fade(peak(y, -5), 0.002, 0.1)


def sfx_sting():
    # The "something is wrong" cue. Played often, so it is a swell, not a scream:
    # a low hit, a breath of air, and a high tone that bends a semitone sour.
    r = rng(116)
    dur = 2.4
    n = secs(dur)
    tt = np.arange(n) / SR
    hit = np.sin(2 * np.pi * 52 * tt + 3 * np.exp(-tt / 0.05)) * np.exp(-tt / 0.45)
    sw = np.minimum(1, tt / 0.35) * np.exp(-np.maximum(0, tt - 0.35) / 0.7)
    f = 1180 * 2 ** (-np.minimum(tt, 1.2) / 1.2 / 12)
    tone = (np.sin(2 * np.pi * np.cumsum(f) / SR) + 0.6 * np.sin(2 * np.pi * np.cumsum(f * 1.059) / SR)) * sw
    air = bp(noise(r, n), 400, 2500) * sw * 0.5
    y = hit * 0.9 + lp(tone, 3000) * 0.18 + air * 0.25
    return fade(peak(reverb(y, 2.0, 0.35, 3000, 19)[:n], -8), 0.002, 0.4)


def sfx_coin():
    # Three old coins thrown onto a brass tray.
    r = rng(117)
    y = np.zeros(secs(1.3))
    for c in range(3):
        start = 0.02 + c * 0.05 + r.random() * 0.03
        gap, g = 0.12 + r.random() * 0.04, 1.0
        modes = np.array([2650, 4300, 6250, 8100]) * (0.9 + 0.2 * r.random())
        for _ in range(4):
            p = partials(0.6, modes, [1, 0.7, 0.45, 0.3], [0.5, 0.35, 0.25, 0.15], r)
            p += hp(noise(r, len(p)), 4000) * env(len(p), 0.0002, 0.004) * 0.8
            place(y, p * g, secs(start))
            start += gap
            gap *= 0.6
            g *= 0.55
    tray = partials(1.2, [880, 1610], [0.25, 0.12], [0.8, 0.5], r)
    place(y, tray, 0)
    return fade(peak(reverb(y, 0.6, 0.12, 6000, 20)[:len(y)], -5), 0.001, 0.15)


def sfx_static():
    # A short burst of radio static as the dial moves one step.
    r = rng(118)
    n = secs(0.3)
    tt = np.arange(n) / SR
    hiss = bp(noise(r, n), 600, 5000)
    crack = (r.random(n) < 0.003) * r.standard_normal(n) * 4
    whine = np.sin(2 * np.pi * np.cumsum(np.linspace(1900, 1400, n)) / SR) * 0.08
    e = np.minimum(1, tt / 0.01) * np.exp(-tt / 0.15)
    return fade(peak((hiss + hp(crack, 1500) + whine) * e, -9), 0.002, 0.05)


def sfx_thud():
    # Wrong: a dull knock on wood, muted.
    r = rng(119)
    p = partials(0.4, [95, 210, 470], [1, 0.5, 0.15], [0.16, 0.08, 0.04], r)
    p += lp(noise(r, len(p)), 700) * env(len(p), 0.001, 0.03) * 0.5
    return fade(peak(p, -5), 0.001, 0.05)


def sfx_wood():
    # Two wooden blocks swap places: a small, light clack.
    r = rng(120)
    p = partials(0.14, [780, 1850, 3100], [1, 0.5, 0.2], [0.05, 0.03, 0.015], r)
    p += bp(noise(r, len(p)), 1500, 6000) * env(len(p), 0.0003, 0.006) * 0.5
    return fade(peak(p, -8), 0.0005, 0.02)


SFX = {k[4:]: v for k, v in dict(globals()).items() if k.startswith("sfx_")}


# ---------------------------------------------------------------- ambience layers
# Event layers write circularly into an n-sample loop buffer.

def crickets(r, n, count, level, f_range=(3800, 5200), muffle=None):
    """Field crickets: each sings chirps of a few pulses at its own pitch and pace."""
    y = np.zeros(n)
    for _ in range(count):
        f = r.uniform(*f_range)
        pulses = int(r.integers(2, 5))
        pulse_rate = r.uniform(26, 36)
        period = r.uniform(0.45, 0.9)
        gain = level * r.uniform(0.3, 1.0)
        pk = secs(1 / pulse_rate)
        tt = np.arange(pk) / SR
        pulse = np.sin(2 * np.pi * f * tt) * np.sin(np.pi * tt * pulse_rate) ** 2
        chirp = np.concatenate([pulse] * pulses)
        # it sings in runs and rests
        t = r.uniform(0, n / SR)
        end = t + n / SR
        singing = True
        while t < end:
            if singing:
                for _ in range(int(r.integers(6, 25))):
                    place(y, chirp * gain * r.uniform(0.8, 1.0), secs(t), circular=True)
                    t += period * r.uniform(0.95, 1.05)
            else:
                t += r.uniform(1.0, 5.0)
            singing = not singing
    if muffle:
        y = lp(y, muffle, 2)
    return y


def frogs(r, n, count, level):
    """Pond frogs: low pulsed croaks in irregular runs."""
    y = np.zeros(n)
    for _ in range(count):
        f = r.uniform(240, 460)
        rate = r.uniform(18, 40)
        gain = level * r.uniform(0.4, 1.0)
        t = r.uniform(0, n / SR)
        while t < t + 1 and t < (n / SR) * 2:
            for _ in range(int(r.integers(2, 7))):
                ln = r.uniform(0.12, 0.3)
                k = secs(ln)
                tt = np.arange(k) / SR
                am = (0.5 + 0.5 * np.sin(2 * np.pi * rate * tt)) ** 2 * np.sin(np.pi * tt / ln)  # smooth: a square pulse clicks
                c = np.zeros(k)
                for h, a in ((1, 1.0), (2, 0.6), (3, 0.35), (4, 0.2)):
                    c += a * np.sin(2 * np.pi * f * h * tt * (1 - 0.06 * tt / ln))
                c = bp(c * am, 200, 1800)
                place(y, c * gain, secs(t), circular=True)
                t += ln + r.uniform(0.08, 0.35)
            t += r.uniform(4.0, 14.0)
            if t > n / SR * 1.0 + r.uniform(0, 5):
                break
    return y


def wind(r, n, level, lo=150, hi=900, gust_rate=0.08, gustiness=0.7):
    w = brown(r, n) * 0.5 + bp(noise(r, n), lo, hi) * 0.5
    w = bp(w, lo, hi * 1.5)
    g = smooth_random(r, n, gust_rate * 4, 1 - gustiness, 1.0)
    return rms_to(w * g, 0) * level


def leaves(r, n, level, gust=None):
    x = hp(noise(r, n), 1800) + hp((r.random(n) < 0.004) * r.standard_normal(n) * 3, 2500)
    g = gust if gust is not None else smooth_random(r, n, 0.3, 0.2, 1.0)
    return rms_to(x * g ** 2, 0) * level


def water(r, n, level):
    """Gentle lapping at the bank: soft low blobs of noise."""
    y = np.zeros(n)
    t = 0.0
    x = noise(r, secs(1.2))
    while t < n / SR:
        ln = r.uniform(0.25, 0.7)
        k = secs(ln)
        lo = r.uniform(150, 300)
        blob = lp(bp(x[:k] * r.choice([-1, 1]), lo, lo * r.uniform(2.5, 5)), 1100) * np.sin(np.linspace(0, np.pi, k)) ** 2
        place(y, blob * r.uniform(0.4, 1.0), secs(t), circular=True)
        t += r.uniform(0.5, 1.8)
        x = np.roll(x, secs(0.1))
    return rms_to(y, 0) * level


def owl(r, at, level):
    """A distant owl: hoo ... hoo-hoo."""
    out = np.zeros(secs(2.2))
    f = r.uniform(360, 420)
    for off, ln in ((0.0, 0.45), (0.85, 0.25), (1.2, 0.5)):
        k = secs(ln)
        tt = np.arange(k) / SR
        ff = f * (1.04 - 0.06 * tt / ln)
        tone = np.sin(2 * np.pi * np.cumsum(ff) / SR) * np.sin(np.pi * tt / ln) ** 1.5
        place(out, tone, secs(off))
    return reverb(lp(out, 1200), 2.0, 0.5, 1500, 31) * level


def room_tone(r, n, level):
    return rms_to(lp(brown(r, n), 250, 2) + lp(noise(r, n), 1200) * 0.02, 0) * level


def drone(n, freqs, level, beat=0.08, seed=0):
    r = rng(seed)
    tt = np.arange(n) / SR
    y = np.zeros(n)
    for f in freqs:
        ph = r.random() * 2 * np.pi
        y += np.sin(2 * np.pi * f * tt + ph) + 0.7 * np.sin(2 * np.pi * (f + beat) * tt + ph * 2)
    # slow breathing, periodic over the loop so the bed itself loops
    br = 0.75 + 0.25 * np.sin(2 * np.pi * tt * 4 / LOOP_S)
    return rms_to(y * br, 0) * level


def stick_slip(r, ln, rate0, rate1, modes, decay=0.012):
    """Wood creaking under load: friction lets go in slips, each one rings the wood.
    The slip rate glides from rate0 to rate1 Hz; modes are the wood's resonances."""
    k = secs(ln)
    rate = np.linspace(rate0, rate1, k) * (1 + 0.15 * smooth_random(r, k, 8, -1, 1))
    ph = np.cumsum(rate) / SR
    hits = (np.diff(np.floor(ph), prepend=0) > 0) * (0.4 + 0.6 * r.random(k))
    ping = partials(0.06, modes, [1.0, 0.6, 0.3][: len(modes)], [decay * 2, decay * 1.4, decay][: len(modes)], r)
    c = fftconvolve(hits, ping)[:k]
    return c * np.sin(np.linspace(0, np.pi, k)) ** 0.6


def creak(r, level, ln=None):
    ln = ln or r.uniform(0.5, 1.1)
    base = r.uniform(300, 480)
    c = stick_slip(r, ln, r.uniform(18, 30), r.uniform(35, 60), [base, base * 2.3, base * 4.1])
    return lp(c, 3000) / (np.abs(c).max() + 1e-9) * level


def drip(r, level, echo=True):
    """A water drop in the well: a rising blip, with the shaft's slapback echo."""
    k = secs(0.06)
    tt = np.arange(k) / SR
    f = r.uniform(700, 1100) * (1 + 1.2 * tt / 0.06)
    d = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tt / 0.015)
    out = np.zeros(secs(1.6))
    place(out, d, 0)
    if echo:
        for i, (dl, g) in enumerate(((0.11, 0.45), (0.22, 0.25), (0.33, 0.14), (0.44, 0.08))):
            place(out, lp(d, 3000 - i * 500) * g, secs(dl))
        out = reverb(out, 1.4, 0.4, 2500, 41)[:len(out)]
    return out * level


def tick(f_click, f_body, level, seed):
    r = rng(seed)
    p = partials(0.12, [f_click, f_body, f_body * 2.3], [1, 0.6, 0.25], [0.02, 0.05, 0.03], r)
    p += bp(noise(r, len(p)), 2000, 7000) * env(len(p), 0.0002, 0.004) * 0.5
    return p * level


def sprinkle(buf, r, make_event, every, jitter=0.5):
    """Scatter events through the loop, about one per `every` seconds."""
    n = len(buf)
    t = r.uniform(0, every)
    while t < n / SR:
        place(buf, make_event(), secs(t), circular=True)
        t += every * r.uniform(1 - jitter, 1 + jitter)
    return buf


# ---------------------------------------------------------------- ambience loops

def amb_pond_night():
    bed = loop_bed(lambda r, n: wind(r, n, 0.3, 120, 600) + water(r, n, 0.35), 201)
    r = rng(202)
    n = len(bed)
    y = bed + crickets(r, n, 14, 0.35) + crickets(r, n, 30, 0.1, (4200, 5600), muffle=4000)
    y += frogs(r, n, 4, 0.6)
    return y


def amb_village_night():
    def b(r, n):
        g = smooth_random(r, n, 0.25, 0.25, 1.0)
        return wind(r, n, 0.3, 150, 700) + leaves(r, n, 0.12, g)
    bed = loop_bed(b, 211)
    r = rng(212)
    n = len(bed)
    y = bed + crickets(r, n, 10, 0.3) + crickets(r, n, 24, 0.08, (4200, 5600), muffle=3500)
    sprinkle(y, r, lambda: frogs(r, secs(3), 1, 0.25), 14)
    return y


def amb_banyan_wind():
    def b(r, n):
        g = smooth_random(r, n, 0.35, 0.15, 1.0)
        return wind(r, n, 0.75, 100, 900, gust_rate=0.12, gustiness=0.85) * (0.5 + 0.5 * g) + leaves(r, n, 0.45, g)
    bed = loop_bed(b, 221)
    r = rng(222)
    n = len(bed)
    y = bed + crickets(r, n, 5, 0.12, muffle=4500)
    place(y, owl(r, 0, 0.35), secs(11.0), circular=True)
    place(y, owl(r, 0, 0.25), secs(29.5), circular=True)
    sprinkle(y, r, lambda: creak(r, 0.25), 13)
    return y


def amb_house_still():
    bed = loop_bed(lambda r, n: room_tone(r, n, 0.5) + wind(r, n, 0.08, 100, 400), 231)
    r = rng(232)
    n = len(bed)
    y = bed + crickets(r, n, 8, 0.12, muffle=1800)
    sprinkle(y, r, lambda: creak(r, 0.12), 16)
    return y


def amb_courtyard_clock():
    bed = loop_bed(lambda r, n: room_tone(r, n, 0.4) + wind(r, n, 0.12, 120, 500), 241)
    r = rng(242)
    n = len(bed)
    y = bed + crickets(r, n, 9, 0.16, muffle=2500)
    tk, tc = tick(2300, 620, 0.5, 243), tick(1750, 540, 0.45, 244)
    tk, tc = reverb(tk, 0.5, 0.25, 4000, 245), reverb(tc, 0.5, 0.25, 4000, 246)
    for s in range(int(LOOP_S)):  # a pendulum: tick on even seconds, tock on odd
        place(y, tk if s % 2 == 0 else tc, secs(s), circular=True)
    return y


def amb_workshop():
    bed = loop_bed(lambda r, n: room_tone(r, n, 0.45) + wind(r, n, 0.1, 120, 500), 251)
    r = rng(252)
    n = len(bed)
    y = bed + crickets(r, n, 6, 0.1, muffle=2000)

    def flutter():
        k = secs(0.6)
        e = smooth_random(r, k, 20, 0, 1) * np.sin(np.linspace(0, np.pi, k))
        return bp(noise(r, k), 1500, 6000) * e * 0.12

    sprinkle(y, r, flutter, 9)
    sprinkle(y, r, lambda: creak(r, 0.15), 15)
    return y


def amb_well_yard():
    bed = loop_bed(lambda r, n: wind(r, n, 0.2, 120, 600), 261)
    r = rng(262)
    n = len(bed)
    y = bed + crickets(r, n, 10, 0.25) + crickets(r, n, 20, 0.07, (4200, 5600), muffle=3500)
    sprinkle(y, r, lambda: drip(r, 0.35), 2.8, 0.7)
    return y


def amb_shrine():
    def b(r, n):
        return room_tone(r, n, 0.45) + wind(r, n, 0.12, 100, 400)
    bed = loop_bed(b, 271)
    n = len(bed)
    y = bed + drone(n, [110.0, 164.8, 220.5], 0.12, beat=0.1, seed=272)
    r = rng(273)
    y += crickets(r, n, 5, 0.08, muffle=1500)
    return y


def amb_dark_inner():
    def b(r, n):
        rumble = rms_to(lp(brown(r, n), 90, 2), 0) * 0.5
        return room_tone(r, n, 0.35) + rumble
    bed = loop_bed(b, 281)
    n = len(bed)
    y = bed + drone(n, [55.0, 77.8, 116.5], 0.16, beat=0.15, seed=282)
    r = rng(283)
    sprinkle(y, r, lambda: reverb(creak(r, 0.22), 1.5, 0.4, 2000, 284), 10)
    sprinkle(y, r, lambda: drip(r, 0.15), 7.5, 0.6)
    return y


def amb_cemetery():
    def b(r, n):
        g = smooth_random(r, n, 0.3, 0.2, 1.0)
        howl_f = smooth_random(r, n, 0.2, 320, 620)
        base = noise(r, n)
        howl = np.zeros(n)
        # a narrow, wandering resonance gives the wind its whistle
        step = secs(0.05)
        for i in range(0, n, step):
            f = howl_f[i]
            howl[i:i + step] = bp(base[max(0, i - secs(0.2)):i + step], f * 0.94, f * 1.06, 2)[-len(howl[i:i + step]):]
        howl = lp(howl, 1500, 1)
        return wind(r, n, 0.6, 100, 800, 0.1, 0.8) * (0.5 + 0.5 * g) + rms_to(howl * g ** 1.5, 0) * 0.25 + leaves(r, n, 0.25, g)
    bed = loop_bed(b, 291)
    r = rng(292)
    n = len(bed)
    y = bed + crickets(r, n, 4, 0.1, muffle=4000)
    place(y, owl(r, 0, 0.2), secs(23.0), circular=True)
    return y


# Rooms are quieter than the night outside them (RMS dBFS; outdoors -27).
LEVEL = {"house_still": -31, "workshop": -31, "courtyard_clock": -30, "shrine": -30, "dark_inner": -29}

AMBIENT = {k[4:]: v for k, v in dict(globals()).items() if k.startswith("amb_")}


# ---------------------------------------------------------------- output

def ffmpeg():
    for p in (shutil.which("ffmpeg"), os.path.expanduser("~/.local/bin/ffmpeg")):
        if p and os.path.exists(p):
            return p
    sys.exit("ffmpeg not found")


def write_mp3(x, path, bitrate):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    pcm = np.clip(x, -1, 1)
    pcm = (pcm * 32767).astype(np.int16)
    with tempfile.TemporaryDirectory() as d:
        wav = os.path.join(d, "x.wav")
        wavfile.write(wav, SR, pcm)
        subprocess.run(
            [ffmpeg(), "-v", "error", "-y", "-i", wav, "-ac", "1", "-codec:a", "libmp3lame",
             "-b:a", bitrate, "-map_metadata", "-1", "-id3v2_version", "0", "-write_xing", "1", path],
            check=True,
        )


def main(only):
    for name, fn in SFX.items():
        if only and name not in only:
            continue
        x = fn()
        write_mp3(limit(x, -0.5), f"{OUT}/sfx/{name}.mp3", "96k")
        print(f"sfx/{name:10s} {len(x) / SR:5.2f}s  peak {20 * np.log10(np.abs(x).max()):6.1f} dB")
    for name, fn in AMBIENT.items():
        if only and name not in only:
            continue
        x = rms_to(fn(), LEVEL.get(name, -27))
        x = limit(x, -3)
        write_mp3(x, f"{OUT}/ambient/{name}.mp3", "64k")
        print(f"ambient/{name:16s} {len(x) / SR:5.2f}s  rms {20 * np.log10(np.sqrt(np.mean(x ** 2))):6.1f} dB  peak {20 * np.log10(np.abs(x).max()):6.1f} dB")


if __name__ == "__main__":
    main(set(sys.argv[1:]))
