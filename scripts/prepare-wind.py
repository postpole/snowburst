"""Trim the source wind WAV and render the loop used by Snowburst."""

import argparse
from pathlib import Path
import struct
import wave


TRIM_SECONDS = 2
GAIN_DB = 14
OUTPUT = Path(__file__).resolve().parents[1] / "public/audio/wind-snow.wav"


def render_wind(source_path):
    with wave.open(str(source_path), "rb") as source:
        channels = source.getnchannels()
        sample_rate = source.getframerate()
        sample_width = source.getsampwidth()
        trim_frames = round(TRIM_SECONDS * sample_rate)
        remaining_frames = source.getnframes() - trim_frames
        if sample_width < 2 or remaining_frames <= 0:
            raise ValueError("Expected a PCM WAV with enough audio after 0:02.")
        source.setpos(trim_frames)
        raw = source.readframes(remaining_frames)

    samples = [
        int.from_bytes(raw[i:i + sample_width], "little", signed=True)
        for i in range(0, len(raw), sample_width)
    ]
    gain = 10 ** (GAIN_DB / 20) * 2 ** (16 - 8 * sample_width)
    pcm = [round(sample * gain) for sample in samples]
    if min(pcm) < -32768 or max(pcm) > 32767:
        raise ValueError("The volume boost would clip this source.")

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(OUTPUT), "wb") as target:
        target.setparams((channels, 2, sample_rate, 0, "NONE", "not compressed"))
        target.writeframes(struct.pack(f"<{len(pcm)}h", *pcm))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Path to the original wind WAV")
    render_wind(parser.parse_args().source)
