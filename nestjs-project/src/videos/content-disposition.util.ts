const FALLBACK_NAME = 'video';

// RFC 5987: encodeURIComponent leaves a few characters that must be escaped
function encodeExtValue(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * `Content-Disposition` for a download with any user-given file name: an
 * ASCII `filename` for old clients and the UTF-8 `filename*` for the others.
 */
export function attachmentDisposition(filename: string): string {
  // eslint-disable-next-line no-control-regex
  const safe = filename.replace(/[\u0000-\u001f\u007f"\\]/g, '').trim();
  const name = safe || FALLBACK_NAME;
  const ascii =
    name
      .normalize('NFKD')
      .replace(/[^\u0020-\u007e]/g, '')
      .trim() || FALLBACK_NAME;
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeExtValue(name)}`;
}
