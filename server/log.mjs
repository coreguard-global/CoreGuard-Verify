// Structured logging.
//
// One JSON object per line, never a secret and never a request body. stdout is the
// application log, stderr is reserved for warnings and errors so a log collector can
// split them without parsing the message. PI_LOG_LEVEL=debug|info|warn|error and
// PI_LOG_REQUESTS=0 are the only knobs.

const LEVELS = Object.freeze({ debug: 10, info: 20, warn: 30, error: 40 });

const threshold = (() => {
  const value = String(process.env.PI_LOG_LEVEL || 'info').toLowerCase();
  return LEVELS[value] ?? LEVELS.info;
})();

export const LOG_REQUESTS = String(process.env.PI_LOG_REQUESTS || '1').trim() !== '0';

/**
 * @param {'debug'|'info'|'warn'|'error'} level
 * @param {string} event   a stable, low-cardinality name such as "http.request"
 * @param {object} [fields] scalar fields only; undefined ones are dropped
 */
export function log(level, event, fields = {}) {
  const numeric = LEVELS[level] ?? LEVELS.info;
  if (numeric < threshold) return;
  const record = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) record[key] = value;
  }
  // Fixed fields are written last so a caller cannot shadow the envelope.
  const line = JSON.stringify({ ...record, ts: new Date().toISOString(), level, event });
  const stream = numeric >= LEVELS.error ? process.stderr : process.stdout;
  stream.write(line + '\n');
}
