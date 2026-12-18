import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const SOURCES = [
  '-f',
  'lavfi',
  '-i',
  'testsrc=duration=3:size=640x360:rate=10',
  '-f',
  'lavfi',
  '-i',
  'sine=duration=3',
];

function ffmpeg(args: string[]): void {
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
}

/** Real media files generated with FFmpeg, so tests need no binary fixtures. */
export function generateSampleMedia(): {
  mp4: Buffer;
  webmWithoutDuration: Buffer;
  audioOnly: Buffer;
} {
  const dir = mkdtempSync(join(tmpdir(), 'streamtube-media-'));
  const mp4 = join(dir, 'sample.mp4');
  const audio = join(dir, 'audio.m4a');
  ffmpeg([...SOURCES, '-pix_fmt', 'yuv420p', '-shortest', mp4]);
  ffmpeg(['-f', 'lavfi', '-i', 'sine=duration=2', audio]);
  // Written to a pipe, the muxer cannot go back to write the duration
  const webm = execFileSync('ffmpeg', [
    '-v',
    'error',
    ...SOURCES.slice(0, 4),
    '-c:v',
    'libvpx',
    '-f',
    'webm',
    'pipe:1',
  ]);
  return {
    mp4: readFileSync(mp4),
    webmWithoutDuration: webm,
    audioOnly: readFileSync(audio),
  };
}
