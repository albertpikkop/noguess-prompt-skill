"""Load one Piper voice once, then time each sentence. Usage: tts_synth.py MODEL JOBS_JSON (run with -I)."""
import json
import statistics
import sys
import time
import wave

from piper import PiperVoice

REPEATS = 3


def main(model_path, jobs_path):
    with open(jobs_path, encoding="utf-8") as handle:
        jobs = json.load(handle)
    started = time.perf_counter()
    voice = PiperVoice.load(model_path)
    load_seconds = time.perf_counter() - started
    results = []
    for job in jobs:
        timings = []
        for _ in range(REPEATS):
            started = time.perf_counter()
            with wave.open(job["wav"], "wb") as wav:
                voice.synthesize_wav(job["text"], wav)
            timings.append(time.perf_counter() - started)
        with wave.open(job["wav"], "rb") as wav:
            audio_seconds = wav.getnframes() / wav.getframerate()
        results.append({**job, "synthSeconds": statistics.median(timings), "audioSeconds": audio_seconds})
    print(json.dumps({"loadSeconds": load_seconds, "results": results}))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
