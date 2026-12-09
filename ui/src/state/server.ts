/** One Spoolman server, however its address is written: scheme, host and port (lower case, default port dropped) and the
 *  path without trailing slashes or the /api/v1 the host strips (core.normalize_base_url). */
export function serverOf(url: string): string {
  const path = (p: string) => p.replace(/\/+$/, "").replace(/\/api\/v1$/i, "").replace(/\/+$/, "");
  try {
    const u = new URL(url.trim());
    return `${u.origin}${path(u.pathname)}`;
  } catch {
    return path(url.trim()).toLowerCase();
  }
}
/** Whether two addresses are the same Spoolman server (an empty or missing address is no server). */
export const sameServer = (a: string | null | undefined, b: string | null | undefined): boolean => !!a?.trim() && !!b?.trim() && serverOf(a) === serverOf(b);
