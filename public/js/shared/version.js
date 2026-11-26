// mdhub version numbers «X.Y.Z» — code shared by the server, the build and the client.

/** Compare numbers: -1, 0, 1. */
export function compareVersions(a, b) {
  const pa = String(a).split('.').map((x) => parseInt(x, 10) || 0), pb = String(b).split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Next number: last part +1. */
export function bumpPatch(v) {
  const p = String(v).split('.');
  p[p.length - 1] = String((parseInt(p.at(-1), 10) || 0) + 1);
  return p.join('.');
}

/**
 * How the server version relates to ours: { level: 'same'|'old'|'new'|'diff'|'unknown', text }. text — an English source
 * string: this module is shared with the server and does not translate; the client shows it via t(cmp.text).
 */
export function compareBuilds(self, server) {
  if (!server) return null;
  if (!server.version || !server.build) return { level: 'unknown', text: 'the server has MDhub without a version number — update it' };
  if (server.build === self.build) return { level: 'same', text: 'same version' };
  const c = compareVersions(server.version, self.version);
  if (c < 0) return { level: 'old', text: 'the server is outdated' };
  if (c > 0) return { level: 'new', text: 'the server is newer — update MDhub on the PC' };
  return { level: 'diff', text: 'same number, different code — build a new version' };
}
