/**
 * Convert a stored avatar (raw S3 key or legacy full URL) to our proxy URL.
 * Key pattern: {stage}/avatars/{userId}/{timestamp}.{ext}
 *
 * The filename is appended as `?v=` so the URL changes whenever the user
 * uploads a new picture — this lets browsers cache the proxy response without
 * ever showing a stale avatar after an upload.
 *
 * Returns the input unchanged for non-S3 images (e.g. OAuth provider URLs).
 */
export function avatarProxyUrl(image: string | null | undefined): string | null {
  if (!image) return null;
  const match = image.match(/avatars\/([^/]+)\/([^/?#]+)/);
  if (match) return `/api/profile-picture/${match[1]}?v=${encodeURIComponent(match[2])}`;
  return image;
}

export function parseMulti(value: string | string[] | undefined): string[] {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value
      .flatMap((v) => v.split(","))
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}
