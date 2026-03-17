// src/lib/stdin.mjs
export async function readStdin(timeoutMs = 5000) {
  return new Promise((resolve) => {
    let data = '';
    const timer = setTimeout(() => resolve(null), timeoutMs);

    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => {
      clearTimeout(timer);
      try {
        resolve(data.trim() ? JSON.parse(data) : null);
      } catch {
        resolve(null);
      }
    });
    process.stdin.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}
