# Voice benchmark

Picks the local speech-to-text model and text-to-speech for the WhatsApp assistant on
ordinary Windows laptops with no graphics card. The numbers that count come from the
`voice-bench` workflow (`windows-latest`, 4 vCPU, no GPU). A developer Mac is not representative.

## Run

In CI: open a pull request touching this folder, or run `voice-bench` from the Actions tab.
Each job writes its table to the run summary and uploads JSON, Markdown and (for TTS) WAV files.

Locally (Node 20+, `ffmpeg`, `ffprobe`; on Mac/Linux also `whisper-cli`; Python 3.12+ for TTS):

```
node stt-bench.mjs --models small,large-v3-turbo-q5_0 --per-lang 2 --mixed 2 --threads 4
node tts-bench.mjs
node --test lib/wer.test.mjs
```

Options for `stt-bench.mjs`: `--models` (names in `models.json`, including `large-v3-turbo` f16),
`--per-lang` (1-12, default 8), `--mixed` (1-5), `--threads` (4), `--beam` (5), `--cache`, `--out`.
Downloads and results go to `<temp>/voice-bench`.

## What it measures

- **WER / CER** per set, pooled over clips. Text is NFC, lowercased, punctuation (including the
  danda) removed; thousands separators are dropped so `4,250` equals `4250`. No number-word or
  spelling normalisation, so digits against spelled-out numbers count as errors.
- **CER, script folded**: Gurmukhi and Devanagari treated as the same letters (approximate).
  whisper often writes Punjabi speech in Devanagari; this separates wrong script from wrong words.
- **Seconds per 10 s of audio** and **per clip**: whisper's total time minus model load, CPU only.
  Each clip is a fresh process. whisper pads to 30 s windows, so short notes look slow per second.
- **Peak RAM**: one extra untimed run per model, on the first clip.
- **hi, pa, en**: language forced. **mixed**: forced `hi`, and again with auto-detect. The score
  uses the closest of three reference spellings (mixed script, Devanagari, romanised); a mix of
  spellings still counts as error, so read CER first.
- **TTS**: median of three syntheses per two-sentence answer, voice load time shown separately.

## Limits

- FLEURS is read speech recorded cleanly, not phone voice notes in a noisy shop.
- There is no Indian-English FLEURS set; `en` is `en_us`.
- The mixed clips are **synthetic** (macOS `say`, voice Lekha), made-up sentences, five only.
  Treat them as a smoke test and add real consented recordings before deciding on Hinglish.
  Rebuild them on macOS with `node clips/generate.mjs`.

## Licences and attribution

- **FLEURS** by Google, [google/fleurs](https://huggingface.co/datasets/google/fleurs), CC BY 4.0
  (Conneau et al., 2022, *FLEURS: Few-shot Learning Evaluation of Universal Representations of
  Speech*). Fetched at run time, not redistributed here.
- **whisper.cpp** (MIT) with OpenAI Whisper weights (MIT).
- **Piper** ([OHF-Voice/piper1-gpl](https://github.com/OHF-Voice/piper1-gpl), GPL-3.0). Weigh the
  GPL before shipping it inside a product.
- **Piper voices** ([rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices)); the
  licence of each voice comes from its training data, per its `MODEL_CARD`:

| voice | training data licence |
|---|---|
| hi_IN-pratham-medium | CC BY-NC-SA 4.0: **non-commercial** |
| hi_IN-priyamvada-medium | CC BY-NC-SA 4.0: **non-commercial** |
| hi_IN-rohan-medium | [IITM IndicTTS licence](https://www.iitm.ac.in/donlab/indictts/downloads/license.pdf): not yet reviewed |
| en_US-ljspeech-medium | public domain (LJ Speech) |

Do not ship a non-commercial voice to business owners.
