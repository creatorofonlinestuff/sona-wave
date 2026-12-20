"""SonaWave deterministic AI co-producer endpoint (Vercel Python runtime).

Works with or without an LLM key: the local music-theory engine always
returns a four-part arrangement, and an optional gateway key can enrich it.
"""

from http.server import BaseHTTPRequestHandler
import hashlib
import json
import os
import random
import urllib.request

SCALES = {
    "major": [0, 2, 4, 5, 7, 9, 11],
    "dorian": [0, 2, 3, 5, 7, 9, 10],
    "mixolydian": [0, 2, 4, 5, 7, 9, 10],
    "harmonic-minor": [0, 2, 3, 5, 7, 8, 11],
    "lydian": [0, 2, 4, 6, 7, 9, 11],
    "yaman": [0, 2, 4, 6, 7, 9, 11],
    "bhairav": [0, 1, 4, 5, 7, 8, 11],
    "kafi": [0, 2, 3, 5, 7, 9, 10],
    "bhairavi": [0, 1, 3, 5, 7, 8, 10],
    "charukeshi": [0, 2, 4, 5, 7, 8, 10],
    "kirwani": [0, 2, 3, 5, 7, 8, 11],
}

MOOD_PRESETS = [
    (("yaman", "raga", "ambient", "dawn", "meditat"), "yaman", 66, "Yaman Dawn Pad"),
    (("lofi", "lo-fi", "rain", "night", "himalayan"), "kafi", 78, "Himalayan Rain Lo-Fi"),
    (("indipop", "biddu", "alisha", "synth-pop", "90s"), "dorian", 112, "Breezy Indipop Hook"),
    (("synthwave", "analog", "neon", "80s"), "harmonic-minor", 104, "Analog Synthwave Drive"),
]


def seeded(mood: str) -> random.Random:
    digest = hashlib.sha256(mood.encode("utf-8")).hexdigest()
    return random.Random(int(digest[:12], 16))


def choose_preset(mood: str):
    lowered = mood.lower()
    for keywords, scale, bpm, title in MOOD_PRESETS:
        if any(keyword in lowered for keyword in keywords):
            return scale, bpm, title
    return "major", 96, "Midnight Studio Sketch"


def chord_name(root_midi: int, notes) -> str:
    names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
    third = notes[1] - notes[0]
    fifth = notes[2] - notes[0]
    suffix = "m" if third == 3 else ""
    if third == 3 and fifth == 6:
        suffix = "dim"
    if third == 4 and fifth == 8:
        suffix = "aug"
    return names[root_midi % 12] + suffix


def build(mood: str):
    rng = seeded(mood)
    scale_id, bpm, title = choose_preset(mood)
    scale = SCALES[scale_id]
    root = 60 + rng.randrange(0, 12)
    degrees = [0, 5, 3, 4] if rng.random() > 0.35 else [1, 4, 0, 5]

    progression = []
    for degree in degrees:
        chord_notes = []
        for offset in (0, 2, 4, 6):
            index = degree + offset
            chord_notes.append(root + scale[index % 7] + 12 * (index // 7))
        progression.append(
            {
                "degree": degree,
                "name": chord_name(chord_notes[0], chord_notes),
                "notes": chord_notes,
            }
        )

    steps = 16
    kick = [1 if step in (0, 4, 8, 12) else 0 for step in range(steps)]
    snare = [1 if step in (4, 12) else 0 for step in range(steps)]
    hat = [1 if step % 2 == 0 else 0 for step in range(steps)]
    tabla = [1 if step in (6, 11, 14) else 0 for step in range(steps)]

    bass = [
        {
            "step": step,
            "midi": progression[min(3, step // 4)]["notes"][0] - 24,
            "length": 2 if step % 4 == 0 else 1,
            "velocity": 96 if step % 4 == 0 else 72,
        }
        for step in (0, 2, 3, 6, 8, 10, 11, 14)
    ]

    melody = []
    degree = 4
    step = 0
    while step < steps:
        if rng.random() > 0.3:
            melody.append(
                {
                    "step": step,
                    "midi": root + scale[(degree + 7) % 7] + 24,
                    "length": 1 + int(rng.random() < 0.3),
                    "velocity": 72 + rng.randrange(0, 22),
                }
            )
        degree += rng.randrange(-2, 3)
        step += 1 + rng.randrange(0, 2)

    return {
        "engine": "python",
        "title": title,
        "mood": mood,
        "bpm": bpm,
        "swing": round(0.04 + rng.random() * 0.14, 2),
        "scaleId": scale_id,
        "rootMidi": root,
        "progression": progression,
        "tracks": {
            "drums": {"kick": kick, "snare": snare, "hat": hat, "tabla": tabla},
            "bass": bass,
            "chords": [
                {"step": index * 4, "midi": midi, "length": 4, "velocity": 72}
                for index, chord in enumerate(progression)
                for midi in chord["notes"]
            ],
            "melody": melody,
        },
        "humanization": {"microTiming": 0.03, "velocitySpread": 8},
    }


def ai_enhance(mood: str, base: dict) -> dict:
    """Optionally enrich the deterministic sketch with Gemini when a key exists."""
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        base["ai"] = "algorithmic-fallback"
        return base

    prompt = (
        "You are a music arranger. Given this mood, return ONLY a JSON object with keys "
        "'title' (short evocative title), 'energyArc' (one sentence) and 'productionNotes' "
        "(two short sentences). Mood: " + mood + ". Current sketch: " + base["title"] + "."
    )
    payload = {"contents": [{"parts": [{"text": prompt}]}]}
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        "gemini-2.0-flash:generateContent?key=" + key
    )
    try:
        request = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(request, timeout=8) as response:
            data = json.loads(response.read().decode("utf-8"))
        text = data["candidates"][0]["content"]["parts"][0]["text"]
        start, end = text.find("{"), text.rfind("}")
        if start >= 0 and end > start:
            extra = json.loads(text[start : end + 1])
            base["title"] = str(extra.get("title") or base["title"])
            base["energyArc"] = str(extra.get("energyArc") or "")
            base["productionNotes"] = str(extra.get("productionNotes") or "")
            base["ai"] = "gemini"
            return base
    except Exception:
        pass

    base["ai"] = "algorithmic-fallback"
    return base


class handler(BaseHTTPRequestHandler):
    def _send(self, payload, status=200):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self._send({"engine": "python", "ok": True, "hint": "POST {mood} to /api/py/ai_producer"})

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", 0))
            payload = json.loads(self.rfile.read(length) or b"{}")
        except (ValueError, json.JSONDecodeError):
            payload = {}
        mood = str(payload.get("mood") or "melancholic late-night Himalayan rain lo-fi")
        self._send(ai_enhance(mood, build(mood)))
