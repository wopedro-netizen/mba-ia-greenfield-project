import { Injectable } from '@nestjs/common';
import { execFile } from 'child_process';
import { MediaProcessingError, PROCESSING_ERROR } from './media.errors';
import {
  parseProbeOutput,
  ProbeOutput,
  ProbeResult,
} from './probe-output.util';

// Only video containers may be opened: playlist formats such as HLS would make
// FFmpeg fetch addresses written inside an uploaded file
const INPUT_RESTRICTIONS = [
  '-format_whitelist',
  'mov,matroska,webm',
  '-protocol_whitelist',
  'http,https,tcp,tls',
];
const PROBE_TIMEOUT_MS = 60_000;
const THUMBNAIL_TIMEOUT_MS = 120_000;
const THUMBNAIL_MAX_WIDTH = 1280;
const THUMBNAIL_POSITION = 0.1;
const PERMANENT_FAILURES = [
  'Invalid data found when processing input',
  'not on whitelist',
  'moov atom not found',
];

interface ProcessOutput {
  stdout: Buffer;
  stderr: string;
}

class ProcessFailure extends Error {
  constructor(readonly stderr: string) {
    super(stderr);
  }
}

function run(
  command: string,
  args: string[],
  timeout: number,
): Promise<ProcessOutput> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { encoding: 'buffer', timeout, maxBuffer: 20 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const errorOutput = stderr.toString();
        if (error) {
          reject(new ProcessFailure(errorOutput || error.message));
        } else {
          resolve({ stdout, stderr: errorOutput });
        }
      },
    );
  });
}

@Injectable()
export class MediaService {
  /** Reads duration and metadata, fetching only the bytes FFmpeg needs. */
  async probe(sourceUrl: string): Promise<ProbeResult> {
    const { stdout } = await this.runSafely(
      'ffprobe',
      [
        '-v',
        'error',
        ...INPUT_RESTRICTIONS,
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        sourceUrl,
      ],
      PROBE_TIMEOUT_MS,
      sourceUrl,
    );
    return parseProbeOutput(JSON.parse(stdout.toString()) as ProbeOutput);
  }

  /** Captures one JPEG frame at 10% of the video, or at its start. */
  async captureThumbnail(
    sourceUrl: string,
    durationSeconds: number | null,
  ): Promise<Buffer> {
    const position = durationSeconds ? durationSeconds * THUMBNAIL_POSITION : 0;
    const frame = await this.captureFrame(sourceUrl, position);
    if (frame.length > 0) return frame;

    const firstFrame =
      position > 0 ? await this.captureFrame(sourceUrl, 0) : frame;
    if (firstFrame.length === 0) {
      throw new MediaProcessingError(
        PROCESSING_ERROR.INVALID_MEDIA,
        true,
        'No frame could be decoded from the video',
      );
    }
    return firstFrame;
  }

  private async captureFrame(
    sourceUrl: string,
    positionSeconds: number,
  ): Promise<Buffer> {
    const { stdout } = await this.runSafely(
      'ffmpeg',
      [
        '-v',
        'error',
        '-nostdin',
        ...INPUT_RESTRICTIONS,
        '-ss',
        positionSeconds.toFixed(3),
        '-i',
        sourceUrl,
        '-frames:v',
        '1',
        '-vf',
        `scale='min(${THUMBNAIL_MAX_WIDTH},iw)':-2`,
        '-q:v',
        '3',
        '-f',
        'image2pipe',
        '-c:v',
        'mjpeg',
        'pipe:1',
      ],
      THUMBNAIL_TIMEOUT_MS,
      sourceUrl,
    );
    return stdout;
  }

  /** Maps process failures, keeping the presigned URL out of every message. */
  private async runSafely(
    command: string,
    args: string[],
    timeout: number,
    sourceUrl: string,
  ): Promise<ProcessOutput> {
    try {
      return await run(command, args, timeout);
    } catch (err) {
      const raw = err instanceof ProcessFailure ? err.stderr : String(err);
      const message = raw.split(sourceUrl).join('<source>').trim();
      const permanent = PERMANENT_FAILURES.some((text) =>
        message.includes(text),
      );
      throw new MediaProcessingError(
        permanent
          ? PROCESSING_ERROR.INVALID_MEDIA
          : PROCESSING_ERROR.PROCESSING_FAILED,
        permanent,
        `${command} failed: ${message.slice(0, 500)}`,
      );
    }
  }
}
