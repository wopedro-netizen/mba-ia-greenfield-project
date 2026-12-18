/** Sends one part to its presigned URL, as a browser would. */
export async function putPart(url: string, body: Buffer): Promise<number> {
  const response = await fetch(url, {
    method: 'PUT',
    body: new Uint8Array(body),
  });
  return response.status;
}
