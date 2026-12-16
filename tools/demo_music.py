"""Render the original Low Water miniatures. Requires NumPy and ffmpeg with libmp3lame.

Run from any directory with python3 tools/demo_music.py. All tones, room reflections,
and percussion are synthesized here, with seeded noise. No external samples.
"""
from pathlib import Path
import subprocess

import numpy as np

RATE = 44100
LENGTH = round(19.2 * RATE)
TAU = 2 * np.pi
MUSIC = Path(__file__).resolve().parents[1] / "demo" / "Music"


def seconds(length):
    return np.arange(round(length * RATE)) / RATE


def oscillator(note):
    return TAU * 440 * 2 ** ((note - 69) / 12)


def gate(time, attack, release):
    return -np.expm1(-time / attack) * np.clip((time[-1] - time) / release, 0, 1)


def keys(note, velocity, glass):
    """Soft tines. High partials die away before the fundamental."""
    t = seconds(3.2)
    phase = oscillator(note) * t + 0.025 * np.sin(TAU * 4.2 * t)
    modulation = velocity * np.exp(-6 * t) * np.sin(2.002 * phase)
    tone = np.sin(phase + 0.58 * modulation)
    tone += 0.28 * np.sin(phase * 2.001) * np.exp(-2 * t)
    tone += 0.15 * np.sin(phase * 3.012) * np.exp(-3 * t)
    if glass:
        tone += 0.22 * np.sin(phase * 4.018) * np.exp(-2.1 * t)
        tone += 0.19 * np.sin(phase * 1.003)
    return tone * velocity * gate(t, 0.006, 0.32) * np.exp(-1.75 * t)


def pad(note, side):
    t = seconds(4.6)
    phase = oscillator(note) * t * (1 + 0.0018 * side)
    phase += 0.17 * np.sin(TAU * 0.8 * t + side)
    tone = np.sin(phase) + 0.15 * np.sin(2 * phase) + 0.07 * np.cos(3 * phase)
    return tone * np.sin(np.pi * t / 4.6) ** 2


def bass(note, length):
    t = seconds(length)
    phase = oscillator(note) * t
    tone = np.sin(phase) + 0.26 * np.sin(2 * phase) + 0.08 * np.sin(3 * phase)
    return tone * gate(t, 0.032, 0.18) * np.exp(-0.54 * t)


def kick():
    t = seconds(0.42)
    phase = TAU * (52 * t + 2.15 * (1 - np.exp(-42 * t)))
    return np.sin(phase) * gate(t, 0.002, 0.08) * np.exp(-11 * t)


def brush(rng, rim=False):
    t = seconds(0.24)
    noise = rng.standard_normal(len(t))
    if rim:
        tone = np.convolve(noise, np.ones(8) / 3, "same")
        tone += np.sin(TAU * 208 * t) * 0.55
        return tone * gate(t, 0.002, 0.05) * np.exp(-22 * t)
    # Taper both ends of the shaker's noise band.
    tone = np.convolve(noise, [0.4, 0.6, 0.1, -0.6, -0.4, -0.1], "same")
    return tone * gate(t, 0.008, 0.05) * np.exp(-38 * t)


def room(signal, rng):
    """Circular convolution carries reflections across the bar line."""
    t = np.arange(LENGTH) / RATE
    ir = rng.standard_normal(LENGTH) * np.exp(-2.4 * t)
    ir *= gate(t, 0.043, 1.0)
    ir = np.convolve(ir, np.ones(6) / 6, "same")
    ir /= np.sqrt(np.sum(ir ** 2)) * 2.25
    return np.fft.irfft(np.fft.rfft(ir) * np.fft.rfft(signal), n=LENGTH)


# Each row is one bar with bass, voicing, and (beat, melody note).
BEACON = [
    (33, [48, 55, 59, 64], [(0, 76), (1.5, 71), (2, 74)]),
    (38, [48, 54, 57, 64], [(0, 69), (2.5, 66)]),
    (36, [47, 52, 55, 62], [(0, 67), (1, 71), (1.5, 74)]),
    (31, [47, 54, 57, 62], [(0.5, 71), (2, 69)]),
    (33, [48, 55, 59, 64], [(0, 76), (1.5, 79), (2, 81)]),
    (38, [48, 54, 57, 64], [(0, 78), (1, 76), (2.5, 74)]),
    (36, [47, 52, 55, 62], [(0, 71), (1.5, 67), (2, 69)]),
    (31, [47, 54, 57, 62], [(0, 71), (1.5, 74)]),
]
TIDE = [
    (31, [47, 54, 57, 62], [(0, 71), (0.55, 74), (1.55, 81), (3, 78)]),
    (35, [50, 54, 57, 62], [(0, 74), (1.55, 69), (3.55, 71)]),
    (40, [50, 55, 59, 66], [(0.55, 78), (1, 79), (2.55, 74)]),
    (33, [48, 55, 59, 62], [(0, 76), (1.55, 72), (2.55, 71), (3, 69)]),
    (31, [47, 54, 57, 62], [(0, 71), (0.55, 74), (1.55, 81), (3, 83)]),
    (35, [50, 54, 57, 62], [(0, 81), (1.55, 78), (3.55, 74)]),
    (36, [47, 52, 55, 62], [(0, 76), (1, 79), (2.55, 74), (3.55, 71)]),
    (38, [48, 54, 57, 64], [(0.55, 69), (1, 66), (2.55, 69)]),
]


def render(score, number, title):
    rng = np.random.default_rng(7200 + number)
    glass = number == 2
    meter = 4 if glass else 3
    beat = LENGTH / RATE / len(score) / meter
    dry = np.zeros((LENGTH, 2))
    wet = np.zeros_like(dry)

    def place(at, wave, gain, pan=0, send=0):
        start = round((at + 0.12) * beat * RATE)
        idx = (np.arange(len(wave)) + start) % LENGTH
        stereo = gain * wave[:, None] * np.sqrt([1 - pan, 1 + pan])
        dry[idx] += stereo
        if send:
            wet[idx] += send * stereo

    for bar, (root, chord, melody) in enumerate(score):
        at = meter * bar
        place(at, bass(root, 2.28), 0.22)
        for j, note in enumerate(chord):
            pan = (j - 1.5) * 0.3
            place(at + 0.025 * j, keys(note, 0.86, False), 0.096, pan, 0.45)
            for side in [-1, 1]:
                place(at - 1, pad(note, side), 0.036, 0.78 * side, 0.33)
        for j, (offset, note) in enumerate(melody):
            sound = keys(note, 1 - 0.11 * (j % 2), glass)
            place(at + offset, sound, 0.15, 0.12 * np.sin(bar + j), 0.74)
            place(at + offset + 0.75, sound, 0.036, -0.61, 0.48)
            place(at + offset + 1.5, sound, 0.018, 0.65, 0.48)
        place(at, kick(), 0.29 if glass else 0.17)
        if glass:
            place(at + 2.55, kick(), 0.22)
            place(at + 2, brush(rng, True), 0.075, -0.08, 0.34)
        else:
            place(at + 1.52, brush(rng, True), 0.032, 0.18, 0.42)
        for step in range(meter):
            place(at + step + 0.55, brush(rng), rng.uniform(0.027, 0.05), 0.33)
            if glass:
                place(at + step, brush(rng), 0.025, -0.33)
    for ch in range(2):
        dry[:, ch] += room(wet[:, ch], rng)
    mix = np.tanh(1.6 * dry)
    mix *= 0.81 / np.max(np.abs(mix))
    # Feather the boundary just before the downbeat to avoid clicks on stop.
    fade = np.linspace(0, 1, int(0.021 * RATE))[:, None]
    mix[:len(fade)] *= fade
    mix[-len(fade):] *= fade[::-1]
    tags = dict(title=title, artist="Mara Vale", album="Low Water",
                album_artist="Mara Vale", track=f"{number}/2", genre="Ambient")
    meta = [arg for key, value in tags.items() for arg in ("-metadata", f"{key}={value}")]
    MUSIC.mkdir(parents=True, exist_ok=True)
    target = MUSIC / f"{title}.mp3"
    subprocess.run([
        "ffmpeg", "-loglevel", "error", "-y", "-f", "f32le", "-ar", str(RATE),
        "-ac", "2", "-i", "pipe:0", "-codec:a", "libmp3lame", "-b:a", "112k",
        "-id3v2_version", "3", *meta, str(target)
    ], input=mix.astype("<f4").tobytes(), check=True)


if __name__ == "__main__":
    render(BEACON, 1, "Before the Beacon")
    render(TIDE, 2, "Glass Tide")
