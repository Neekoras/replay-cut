"""Compare the synthetic match's decoded highlights with preview pixels and source PTS."""
from array import array
from bisect import bisect_right
import cmath
import json
import math
from pathlib import Path
import subprocess
import sys


def decode(movie, *args):
    return subprocess.check_output(['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-threads', '2',
                                    '-i', movie, *args, 'pipe:1'])


def amplitude(pcm, hz):
    kernel = [cmath.exp(-2j * math.pi * hz * n / 48000) for n in range(4800)]
    return [abs(sum(a * b for a, b in zip(pcm[i:i + 4800], kernel))) / 2400
            for i in range(0, 144000, 4800)]


def check(movie, highlight, truth, traced, near_cut):
    views = truth['views']
    streams = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_streams',
                                                 '-of', 'json', movie]))['streams']
    video, = [s for s in streams if s['codec_type'] == 'video']
    audio, = [s for s in streams if s['codec_type'] == 'audio']
    assert video['codec_name'] == 'h264' and (video['width'], video['height']) == (1280, 720)
    assert audio['codec_name'] == 'aac' and float(audio['start_time']) == 0
    assert abs(float(audio['duration']) - 3) < 0.022 and float(video['duration']) == 3
    times = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'json', movie]))['frames']
    assert len(times) == 90
    pcm = array('f', decode(movie, '-vn', '-ar', '48000', '-ac', '1', '-f', 'f32le'))
    assert len(pcm) >= 144000
    wanted, other = min(amplitude(pcm, 400)), max(amplitude(pcm, 1100))
    assert wanted > 0.15 and other < 0.02, (wanted, other)
    # Locate the shared cue independently of the continuous reference tone.
    origin = highlight['start'] + 1
    cue, = [c for c in truth['sync_cues'] if origin <= c['world_time'] < origin + 3]
    center = cue['world_time'] - origin + cue['duration_world_seconds'] / 2
    kernel = [cmath.exp(-2j * math.pi * cue['world_frequency_hz'] * n / 48000) for n in range(960)]
    peak, measured = max((abs(sum(a * b for a, b in zip(pcm[i - 480:i + 480], kernel))) / 480, i / 48000)
                         for i in range(480, 144000 - 480, 48))
    assert peak > 0.24 and abs(measured - center) < 0.01, ('audio cue', peak, measured, center)
    # At 15% height both views have a 13-bit frame ID. Sample the fitted picture,
    # checking the bars independently so a black strip can't pass as frame zero.
    pixels = decode(movie, '-an', '-vf', 'crop=1280:2:0:108', '-fps_mode', 'passthrough',
                    '-pix_fmt', 'gray', '-f', 'rawvideo')
    assert len(pixels) == 90 * 2560
    ticks = {key: [f['pts_ticks'] for f in view['frames']] for key, view in views.items()}
    previews = {s['frame']: s for s in highlight['samples']}
    probe = near_cut and highlight['start'] != 177
    assert sorted(previews) == ([3, 29, 39, 88] if probe else [3, 39, 88])
    differences = []
    trace = highlight.get('trace', [])
    assert not traced or len(trace) == 90, 'missing frame trace'
    failures = []
    for index, frame in enumerate(times):
        assert abs(float(frame['best_effort_timestamp_time']) - index / 30) < 1e-5
        angle = 'b' if 30 <= index < 84 else 'a'
        view = views[angle]
        row = pixels[index * 2560:index * 2560 + 1280]
        bars = max(row[100:300] + row[980:1180]) < 20
        scale = 720 / view['display_height']
        observed = 0
        for x, _ in view['sample_coordinates']:
            column = round(640 + (x - view['display_width'] / 2) * scale)
            observed = 2 * observed + int(row[column] > 128)
        target = (highlight['start'] + int(angle == 'a')) * 30 + index
        expected = bisect_right(ticks[angle], target) - 1
        stages = {}
        if traced:
            assert trace[index]['angle'] == angle, 'unexpected trace angle'
            stages = {key: trace[index].get(key) for key in ('fitted', 'composite', 'encoder')}
        stages['download'] = observed
        bad = next((key for key, value in stages.items() if value != expected), None)
        if bad or bars != (angle == 'b'):
            failures.append(f'frame {index} ({index / 30:.3f}s), angle {angle}, expected ID {expected}, '
                            f'first mismatch: {bad or "side bars"}, {stages}')
            continue
        if index in previews:
            sample = previews[index]
            assert sample['angle'] == angle and sample['size'] == [view['display_width'], view['display_height']]
            # A browser can display a neighboring source sample at a seek boundary.
            delta = sample['id'] - observed
            if abs(delta) > 1:
                failures.append(f'frame {index} preview ID {sample["id"]}, download ID {observed}')
            differences.append(delta)
    if failures:
        raise AssertionError(f'{len(failures)} picture failures: ' + '; '.join(failures[:5]))
    print(highlight['start'], '90 frames, preview minus export (source frames)', differences,
          'min A', round(wanted, 4), 'max B', round(other, 4), 'cue error ms', round(1000 * (measured - center)))


if __name__ == '__main__':
    pair, *outputs = map(Path, sys.argv[1:])
    if not __debug__ or not outputs:
        sys.exit('Specify PAIR and at least one journey output, without -O')
    truth = json.loads((pair / 'ground-truth.json').read_text())
    failed = False
    for output in outputs:
        report = json.loads((output / 'journey.json').read_text())
        assert report['relinked'] and report['quota'] and report['filler'] > 0
        assert report['interruption']['resumed'] > report['interruption']['stopped']
        assert [h['start'] for h in report['highlights']] == [0, 88, 177]
        for highlight in report['highlights']:
            try:
                check(output / f"{highlight['start']}.mp4", highlight, truth,
                      report.get('traced', False), report.get('nearCut', False))
            except AssertionError as error:
                failed = True
                print(report['engine'], highlight['start'], 'FAIL', str(error) or 'media or preview check failed', file=sys.stderr)
    if failed:
        sys.exit(1)
