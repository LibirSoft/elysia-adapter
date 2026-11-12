export function normalizeLeadingSlash(path: string): string {
  return path.startsWith('/') ? path : `/${path}`;
}
