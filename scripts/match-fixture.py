#!/usr/bin/env python3
"""Generate two synthetic views of the same soccer match and their frame truth."""

import argparse
from array import array
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import wave

from PIL import Image, ImageDraw, ImageFont


TIMEBASE = 30
SAMPLE_RATE = 48000
ID_BITS = 13
CELL = 9
MOMENTS = (("start", 2.4), ("middle", 90.55), ("end", 178.25))
CUES = (2.4, 6.2, 15.7, 30.1, 44.65, 59.3, 74.05, 90.55, 108.8,
        125.2, 142.75, 156.1, 168.9, 178.25)
CUE_DURATION = 0.32
FONT = ImageFont.load_default()


def ffmpeg(*args):
    return ["ffmpeg", "-nostdin", "-v", "error", "-n", "-filter_threads", "2",
            *map(str, args)]


def sample_coordinates(width, height):
    center_x, center_y = width // 2, round(0.15 * height)
    return [[center_x + (bit - ID_BITS // 2) * CELL, center_y]
            for bit in range(ID_BITS)]


def frame_ticks(duration, portrait):
    for ticks in range(duration * TIMEBASE):
        # B alternates five seconds at 15 fps and five seconds at 30 fps.
        if not portrait or ticks % 300 >= 150 or ticks % 2 == 0:
            yield ticks


def match_frame(width, height, portrait, time, frame_id, coordinates):
    frame = Image.new("RGB", (width, height), "#172331")
    draw = ImageDraw.Draw(frame)
    ball_x = 510 + 365 * math.sin(time * 0.27) + 55 * math.sin(time * 1.31)
    ball_y = 310 + 138 * math.sin(time * 0.39 + 0.4) + 35 * math.cos(time * 1.67)
    direction = -1 if portrait else 1
    pan_x = (ball_x - 520) * (0.94 if portrait else 0.64) + 23 * math.sin(time * 0.77)
    pan_y = (ball_y - 310) * (0.65 if portrait else 0.2)

    def project(x, y):
        depth = (y - 310 - pan_y) * direction
        across = (x - 520 - pan_x) * direction
        if portrait:
            return (round(width / 2 + across * (0.76 + depth / 2400) + depth * 0.30),
                    round(height * 0.57 + depth * 1.13))
        return (round(width / 2 + across * (0.62 + depth / 2300) - depth * 0.17),
                round(height * 0.58 + depth * 0.48))

    for x in range(-700, 1700, 90):
        stripe = [project(x, -45), project(x + 90, -45),
                  project(x + 90, 665), project(x, 665)]
        draw.polygon(stripe, fill="#257244" if x % 180 else "#2a8050")

    def line(points):
        draw.line([project(x, y) for x, y in points], fill="#e6f3d9", width=2)

    line([(35, 25), (1005, 25), (1005, 595), (35, 595), (35, 25)])
    line([(520, 25), (520, 595)])
    line([(520 + 79 * math.cos(i * math.tau / 48),
           310 + 79 * math.sin(i * math.tau / 48)) for i in range(49)])
    for goal, inward in ((35, 1), (1005, -1)):
        for depth, half_width in ((135, 125), (45, 62), (-29, 38)):
            edge = goal + inward * depth
            line([(goal, 310 - half_width), (edge, 310 - half_width),
                  (edge, 310 + half_width), (goal, 310 + half_width)])

    players = []
    for i in range(22):
        team, position = divmod(i, 11)
        if position < 3:
            x = ball_x + (position - 1) * 44 + (team - 0.5) * 53 + 28 * math.sin(2.3 * time + i)
            y = ball_y + (position - 1) * 32 + (team - 0.5) * 41 + 22 * math.cos(2.6 * time + i)
        else:
            x = 120 + ((position * 121 + team * 225) % 800) + 47 * math.sin(time * 0.84 + i)
            y = 90 + ((position * 89 + team * 61) % 450) + 36 * math.cos(time * 1.18 + i)
        players.append((*project(x, y), team, round(4 * math.sin(13 * time + i))))

    for x, y, team, stride in sorted(players, key=lambda player: player[1]):
        draw.ellipse((x - 8, y - 3, x + 8, y + 3), fill="#17482f")
        draw.line((x - 2, y - 9, x - 3 + stride, y), fill="#131c2c", width=3)
        draw.line((x + 2, y - 9, x + 3 - stride, y - 1), fill="#131c2c", width=3)
        draw.rounded_rectangle((x - 6, y - 20, x + 6, y - 9), radius=2,
                               fill=("#ffc247" if team else "#f43c57"), outline="#202c3a")
        draw.ellipse((x - 3, y - 26, x + 3, y - 19), fill="#e3b98e")

    x, y = project(ball_x, ball_y)
    draw.ellipse((x - 5, y - 2, x + 5, y + 2), fill="#14492c")
    y -= round(3 + 9 * abs(math.sin(time * 4.9)))
    draw.ellipse((x - 4, y - 4, x + 4, y + 4), fill="white", outline="#141d2e")

    draw.rectangle((11, 10, 171, 32), fill="#131c2c")
    camera = "B / TOUCHLINE" if portrait else "A / GRANDSTAND"
    draw.text((18, 14), f"{camera}  {time:06.2f}", fill="white", font=FONT)
    for label, start in MOMENTS:
        if start <= time < start + 0.75:
            draw.rectangle((10, height - 35, 151, height - 11), fill="#ffe45d")
            draw.text((17, height - 31), f"MOMENT: {label.upper()}", fill="#131c2c", font=FONT)

    first_x, y = coordinates[0]
    last_x, _ = coordinates[-1]
    draw.rectangle((first_x - 7, y - 7, last_x + 7, y + 7), fill="black")
    for bit, (x, y) in enumerate(coordinates):
        if frame_id & (1 << (ID_BITS - bit - 1)):
            draw.rectangle((x - CELL // 2, y - 4, x + CELL // 2, y + 4), fill="white")
    return frame.transpose(Image.Transpose.ROTATE_270) if portrait else frame


def write_audio(path, duration, offset, rate, tone):
    # Shared, time-coded Hann-windowed bursts live well above both carrier tones.
    # Generate the continuous carrier against local time so its 100 ms bins stay exact.
    block_size = SAMPLE_RATE // 10
    carrier = array("h", (round(32767 * 0.22 * math.sin(math.tau * tone * sample / SAMPLE_RATE))
                          for sample in range(block_size)))
    cue_ranges = [(math.ceil((start - offset) * SAMPLE_RATE / rate),
                   math.ceil((start + CUE_DURATION - offset) * SAMPLE_RATE / rate),
                   start, frequency) for start, frequency in sync_cues()]
    with path.open("xb") as file, wave.open(file, "wb") as audio:
        audio.setparams((1, 2, SAMPLE_RATE, duration * SAMPLE_RATE, "NONE", "not compressed"))
        for block in range(0, duration * SAMPLE_RATE, block_size):
            samples = carrier[:]
            for first, last, start, frequency in cue_ranges:
                for sample in range(max(first, block), min(last, block + block_size)):
                    elapsed = offset + sample / SAMPLE_RATE * rate - start
                    envelope = 0.15 * (1 - math.cos(math.tau * elapsed / CUE_DURATION))
                    samples[sample - block] += round(32767 * envelope * math.sin(math.tau * frequency * elapsed))
            if sys.byteorder == "big":
                samples.byteswap()
            audio.writeframesraw(samples.tobytes())


def sync_cues():
    return [(start, 1720 + index * 90) for index, start in enumerate(CUES)]


def encode_view(output, portrait, staging):
    name, width, height = ("b", 360, 640) if portrait else ("a", 640, 360)
    duration, offset, rate, tone = (180, 1, 1.00015, 1100) if portrait else (181, 0, 1, 400)
    coordinates = sample_coordinates(width, height)
    target = output / f"{name}.mp4"
    audio = staging / f"{name}.wav"
    intermediate = staging / "unrotated.mp4"
    write_audio(audio, duration, offset, rate, tone)
    # The pipe has a constant nominal rate. Map B's ordinal back to the actual
    # 30 Hz timeline: each ten-second cycle contains 75 + 150 input pictures.
    video_filter = ["-vf", "setpts=300*floor(N/225)+if(lt(mod(N\\,225)\\,75)\\,"
                    "2*mod(N\\,225)\\,mod(N\\,225)+75)"] if portrait else []
    command = ffmpeg(
        "-threads", 1, "-f", "rawvideo", "-pixel_format", "rgb24", "-video_size", "640x360",
        "-framerate", TIMEBASE, "-i", "-", "-threads", 1, "-i", audio, "-map", "0:v:0", "-map", "1:a:0",
        *video_filter, "-fps_mode", "passthrough", "-enc_time_base:v", "1:30",
        "-video_track_timescale", TIMEBASE, "-pix_fmt", "yuv420p", "-c:v", "libx264",
        "-threads:v", 2, "-preset", "ultrafast", "-crf", 18, "-g", 60, "-bf", 0,
        "-c:a", "aac", "-threads:a", 1, "-b:a", "128k", "-movflags", "+faststart",
        intermediate if portrait else target,
    )
    frames = []
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        for frame_id, ticks in enumerate(frame_ticks(duration, portrait)):
            pts = ticks / TIMEBASE
            world_time = offset + pts * rate
            frame = match_frame(width, height, portrait, world_time, frame_id, coordinates)
            encoder.stdin.write(frame.tobytes())
            frames.append({"id": frame_id, "pts_ticks": ticks, "pts": pts, "world_time": world_time})
        encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError(f"FFmpeg encode failed for {name}")

    if portrait:
        subprocess.run(ffmpeg("-threads", 1, "-display_rotation:v:0", 90, "-i", intermediate,
                              "-map", "0", "-c", "copy", "-video_track_timescale", TIMEBASE,
                              "-movflags", "+faststart", target), check=True)

    return {"file": target.name, "display_width": width, "display_height": height,
            "duration": duration, "world_offset": offset, "world_rate": rate,
            "tone_hz": tone, "sample_coordinates": coordinates, "frames": frames}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("new_dir", type=Path, help="output directory; must not already exist")
    output = parser.parse_args().new_dir
    output.mkdir()
    with tempfile.TemporaryDirectory(dir=output) as staging:
        views = {name: encode_view(output, portrait, Path(staging))
                 for name, portrait in (("a", False), ("b", True))}

    truth = {
        "schema_version": 1,
        "video_ticks_per_second": TIMEBASE,
        "audio_sample_rate": SAMPLE_RATE,
        "id_bit_order": "msb_first",
        "moments": [{"label": label, "world_time": start, "display_duration": 0.75}
                    for label, start in MOMENTS],
        "sync_cues": [{"world_time": start, "duration_world_seconds": CUE_DURATION,
                       "world_frequency_hz": frequency} for start, frequency in sync_cues()],
        "views": views,
    }
    with (output / "ground-truth.json").open("x", encoding="utf-8") as file:
        json.dump(truth, file, separators=(",", ":"), allow_nan=False)
        file.write("\n")


if __name__ == "__main__":
    main()
