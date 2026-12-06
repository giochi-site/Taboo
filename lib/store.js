const roomLifetime = 2 * 60 * 60;
const memory = new Map();
const compareAndSet = [
  "if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end",
  "if ARGV[2] == '' then redis.call('DEL', KEYS[1])",
  "else redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3]) end",
  'return 1',
].join('\n');

async function redis(url, token, command) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(4500),
  });
  if (!response.ok) throw new Error(`Redis HTTP ${response.status}`);
  const { result, error } = await response.json();
  if (error) throw new Error(error);
  return result;
}

function activeEntry(code) {
  const entry = memory.get(code);
  if (entry && entry.expiresAt > Date.now()) return entry;
  memory.delete(code);
}

export function getStore() {
  const { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token } = process.env;
  if (url && token) {
    const prefix = `parola-vietata:${process.env.VERCEL_ENV || 'dev'}:`;
    const run = (...command) => redis(url, token, command);
    return {
      read: code => run('GET', prefix + code),
      create: async (code, raw) => (await run('SET', prefix + code, raw, 'EX', roomLifetime, 'NX')) === 'OK',
      write: async (code, before, after) => (await run('EVAL', compareAndSet, 1, prefix + code, before, after ?? '', roomLifetime)) === 1,
    };
  }
  if (url || token || process.env.VERCEL || process.env.NODE_ENV === 'production') {
    const error = new Error('Configura Redis per attivare le stanze online.');
    error.status = 503;
    throw error;
  }
  const entry = raw => ({ raw, expiresAt: Date.now() + roomLifetime * 1000 });
  return {
    read: code => activeEntry(code)?.raw ?? null,
    create(code, raw) {
      if (activeEntry(code)) return false;
      if (memory.size >= 1000) {
        for (const key of memory.keys()) activeEntry(key);
        if (memory.size >= 1000) return false;
      }
      memory.set(code, entry(raw));
      return true;
    },
    write(code, before, after) {
      if (activeEntry(code)?.raw !== before) return false;
      if (after === null) memory.delete(code);
      else memory.set(code, entry(after));
      return true;
    },
  };
}
