import { MediaProcessingError } from './media.errors';
import { parseFrameRate, parseProbeOutput } from './probe-output.util';

const VIDEO_STREAM = {
  codec_type: 'video',
  codec_name: 'h264',
  width: 1920,
  height: 1080,
  avg_frame_rate: '30000/1001',
  duration: '12.000000',
};

describe('parseFrameRate', () => {
  it.each([
    ['30000/1001', 29.97],
    ['25/1', 25],
    ['24', 24],
    ['0/0', null],
    [undefined, null],
  ])('parses %s as %s', (rate, expected) => {
    expect(parseFrameRate(rate)).toBe(expected);
  });
});

describe('parseProbeOutput', () => {
  it('maps duration and metadata of video and audio streams', () => {
    const result = parseProbeOutput({
      format: {
        format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
        duration: '12.345000',
        bit_rate: '5000000',
      },
      streams: [VIDEO_STREAM, { codec_type: 'audio', codec_name: 'aac' }],
    });

    expect(result).toEqual({
      durationSeconds: 12.345,
      metadata: {
        container: 'mov,mp4,m4a,3gp,3g2,mj2',
        width: 1920,
        height: 1080,
        frame_rate: 29.97,
        video_codec: 'h264',
        audio_codec: 'aac',
        bit_rate: 5000000,
      },
    });
  });

  it('falls back to the stream duration, then to null', () => {
    const fromStream = parseProbeOutput({
      format: { format_name: 'matroska,webm' },
      streams: [VIDEO_STREAM],
    });
    const unknown = parseProbeOutput({
      format: { format_name: 'matroska,webm', duration: 'N/A' },
      streams: [{ ...VIDEO_STREAM, duration: undefined }],
    });

    expect(fromStream.durationSeconds).toBe(12);
    expect(unknown.durationSeconds).toBeNull();
  });

  it('accepts a video without audio', () => {
    const result = parseProbeOutput({ streams: [VIDEO_STREAM] });

    expect(result.metadata.audio_codec).toBeNull();
  });

  it('rejects a file without a video stream as a permanent failure', () => {
    const cover = { ...VIDEO_STREAM, disposition: { attached_pic: 1 } };

    for (const streams of [[{ codec_type: 'audio' }], [cover], []]) {
      try {
        parseProbeOutput({ streams });
        fail('expected a failure');
      } catch (err) {
        expect(err).toBeInstanceOf(MediaProcessingError);
        expect(err).toMatchObject({ code: 'NO_VIDEO_STREAM', permanent: true });
      }
    }
  });
});
