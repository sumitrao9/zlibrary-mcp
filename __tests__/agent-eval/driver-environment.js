import { createHash } from 'node:crypto';

// Source groups and limits are documented in driver-environment.md. This records
// the effective launch environment, NOT settings/auth file contents or resolved
// provider state. Never inspect a secret-bearing value, even to hash it.
export const environmentPolicy = {
  codex: {
    values: ['HOME', 'CODEX_HOME', 'OPENAI_BASE_URL', 'CODEX_OSS_BASE_URL', 'CODEX_OSS_PORT'],
    presence: ['OPENAI_API_KEY', 'CODEX_API_KEY'],
  },
};
const stable = (value) =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
const hash = (value) => createHash('sha256').update(stable(value)).digest('hex');
const has = (env, key) => Object.hasOwn(env, key);
export function driverEnvironmentRecord(driver, env) {
  const policy = environmentPolicy[driver];
  if (!policy) throw new Error('unsupported driver environment policy');
  const values = Object.fromEntries(
    policy.values.map((key) => {
      const value = has(env, key) ? env[key] : null;
      if (value !== null && typeof value !== 'string')
        throw new Error('invalid driver environment key ' + key);
      // Endpoint credentials may not be serialized as routing values. Refuse
      // userinfo/query/fragment endpoints, without echoing any part of the value.
      if (value && key.endsWith('BASE_URL')) {
        let url;
        try {
          url = new URL(value);
        } catch {
          throw new Error('invalid driver endpoint key ' + key);
        }
        if (url.username || url.password || url.search || url.hash)
          throw new Error('credential-capable driver endpoint refused: ' + key);
      }
      return [key, value];
    }),
  );
  const presence = Object.fromEntries(policy.presence.map((key) => [key, has(env, key)]));
  const record = { version: 1, driver, values, presence };
  return { ...record, sha256: hash(record) };
}
export function driverEnvironmentErrors(record, driver) {
  try {
    if (!record || record.version !== 1 || record.driver !== driver) throw new Error();
    const policy = environmentPolicy[driver];
    if (
      !policy ||
      stable(Object.keys(record).sort()) !==
        stable(['version', 'driver', 'values', 'presence', 'sha256'].sort())
    )
      throw new Error();
    for (const kind of ['values', 'presence']) {
      if (stable(Object.keys(record[kind]).sort()) !== stable([...policy[kind]].sort()))
        throw new Error();
      if (
        Object.values(record[kind]).some((v) =>
          kind === 'presence' ? typeof v !== 'boolean' : v !== null && typeof v !== 'string',
        )
      )
        throw new Error();
    }
    const env = {
      ...Object.fromEntries(Object.entries(record.values).filter(([, v]) => v !== null)),
      ...Object.fromEntries(
        Object.entries(record.presence)
          .filter(([, v]) => v)
          .map(([key]) => [key, '']),
      ),
    };
    if (stable(driverEnvironmentRecord(driver, env)) !== stable(record)) throw new Error();
    return [];
  } catch {
    return ['missing/invalid driver environment record'];
  }
}
