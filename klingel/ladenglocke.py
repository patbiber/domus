#!/usr/bin/env python3
"""Erzeugt ladenglocke.wav: altes Messing-Glöckchen an der Ladentür («Kling-kling-kling»), synthetisch.

Zwei leicht verstimmte Glöckchen werden beim Öffnen der Tür ein paar Mal unregelmässig angeschlagen, jedes mit den
typischen unharmonischen Obertönen einer kleinen Glocke und langem Ausklingen. Nur Python-Standardbibliothek.
Aufruf: python3 klingel/ladenglocke.py  →  energie/www/pi/ladenglocke.wav (dort holt ihn der Monitor-Pi) (Mono, 44,1 kHz, 16 bit, etwa 3 s)
"""
import math
import os
import random
import struct
import wave

RATE = 44100
DAUER = 3.2
# Obertöne einer kleinen Handglocke: Verhältnis zum Grundton, Lautstärke, Abklingzeit (s)
TEILTOENE = [(1.0, 1.0, 1.1), (2.32, 0.55, 0.7), (4.25, 0.35, 0.4), (6.63, 0.2, 0.25), (9.38, 0.1, 0.15)]
GLOCKEN = [1975.0, 2093.0]                     # h'''' und c''''' – zwei Glöckchen am selben Bügel
# Anschläge beim Türöffnen: Zeit (s), Glocke, Stärke – die Tür schwingt aus, die Schläge werden leiser
SCHLAEGE = [(0.00, 0, 1.0), (0.09, 1, 0.8), (0.17, 0, 0.75), (0.30, 1, 0.6), (0.41, 0, 0.5),
            (0.62, 1, 0.38), (0.78, 0, 0.3), (1.05, 1, 0.2), (1.30, 0, 0.12)]


def erzeugen(pfad):
    random.seed(64)
    n = int(RATE * DAUER)
    puffer = [0.0] * n
    for start, g, staerke in SCHLAEGE:
        f0 = GLOCKEN[g] * (1 + random.uniform(-0.002, 0.002))
        s0 = int(start * RATE)
        for verh, amp, tau in TEILTOENE:
            f = f0 * verh
            if f > RATE / 2.2:
                continue
            phase = random.uniform(0, 2 * math.pi)
            schwebung = random.uniform(1.5, 4.0)           # leichtes Wabern wie bei echtem Messing
            for i in range(s0, n):
                t = (i - s0) / RATE
                huelle = math.exp(-t / tau) * min(1.0, t * 2000)   # 0,5 ms Anschlag gegen Knacken
                if t > 0.01 and huelle < 1e-4:
                    break
                puffer[i] += staerke * amp * huelle * math.sin(2 * math.pi * f * t + phase) \
                    * (1 + 0.15 * math.sin(2 * math.pi * schwebung * t))
        klick = int(0.004 * RATE)                            # metallischer Klöppel-Klick
        for i in range(s0, min(n, s0 + klick)):
            puffer[i] += staerke * 0.25 * random.uniform(-1, 1) * (1 - (i - s0) / klick)
    spitze = max(abs(x) for x in puffer)
    ausblenden = int(0.3 * RATE)
    with wave.open(pfad, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        daten = bytearray()
        for i, x in enumerate(puffer):
            if i > n - ausblenden:
                x *= (n - i) / ausblenden
            daten += struct.pack("<h", int(x / spitze * 0.8 * 32767))
        w.writeframes(bytes(daten))


if __name__ == "__main__":
    erzeugen(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "energie", "www", "pi", "ladenglocke.wav"))
