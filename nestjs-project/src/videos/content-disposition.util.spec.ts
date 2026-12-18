import { attachmentDisposition } from './content-disposition.util';

describe('attachmentDisposition', () => {
  it('keeps plain names', () => {
    expect(attachmentDisposition('clip.mp4')).toBe(
      `attachment; filename="clip.mp4"; filename*=UTF-8''clip.mp4`,
    );
  });

  it('writes accents in UTF-8 and removes them from the ASCII name', () => {
    expect(attachmentDisposition('férias (1).mp4')).toBe(
      `attachment; filename="ferias (1).mp4"; filename*=UTF-8''f%C3%A9rias%20%281%29.mp4`,
    );
  });

  it('removes quotes, backslashes and line breaks', () => {
    const header = attachmentDisposition('a"b\\c\r\nSet-Cookie: x.mp4');

    expect(header).not.toMatch(/[\r\n]/);
    expect(header).toContain('filename="abcSet-Cookie: x.mp4"');
  });

  it('falls back to a generic name', () => {
    expect(attachmentDisposition('"\n')).toContain('filename="video"');
    expect(attachmentDisposition('ビデオ.mp4')).toContain('filename=".mp4"');
  });
});
