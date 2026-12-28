// Plain x.y.z versions only (no pre-release tags): a release is newer or it is not.
const RE = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/

export function parseVersion(v) {
  const m = RE.exec(String(v || ''))
  return m ? m.slice(1).map(Number) : null
}

export const isVersion = v => !!parseVersion(v)

// <0, 0 or >0. A version that does not parse counts as the oldest.
export function compareVersions(a, b) {
  const x = parseVersion(a) || [-1, -1, -1]
  const y = parseVersion(b) || [-1, -1, -1]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

export const maxVersion = (...vs) => vs.filter(isVersion).reduce((m, v) => (compareVersions(v, m) > 0 ? v : m), '0.0.0')
