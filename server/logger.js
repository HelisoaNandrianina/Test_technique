const clean = (text) => String(text).replace(/(Bearer|Basic)\s+[\w.~+/=-]+/gi, '$1 ***');

const write = (level) => (message, error) => {
  const detail = error ? ` - ${error.message || error}` : '';
  console[level](`${new Date().toISOString()} ${level.toUpperCase()} ${clean(message + detail)}`);
};

export const logger = { info: write('log'), warn: write('warn'), error: write('error') };
