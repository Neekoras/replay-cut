// Imports can finish in the browser cache after cancellation. Only detach
// while loading code, never while an encoder owns frames or output resources.
export async function loadModule(load, signal) {
  signal.throwIfAborted();
  let abort;
  const canceled = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([load(), canceled]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
