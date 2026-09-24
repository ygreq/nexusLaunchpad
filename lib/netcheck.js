/**
 * NexusLaunchpad shared engine — lib/netcheck.js
 * Platform-agnostic TCP liveness probe. Used by BOTH providers:
 *  - windows (desktop .bat services on localhost)
 *  - docker  (OMV compose stacks, host = 127.0.0.1 inside container or omv1.local)
 * Zero dependencies (Node stdlib only).
 */
const net = require('net');

function probeSingle(port, host, timeout) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    const socket = new net.Socket();
    let resolved = false;
    socket.setTimeout(timeout);
    socket.on('connect', () => {
      if (!resolved) {
        resolved = true;
        resolve({ online: true, latency: Date.now() - startTime });
        socket.destroy();
      }
    });
    const fail = () => {
      if (!resolved) {
        resolved = true;
        socket.destroy();
        resolve({ online: false, latency: null });
      }
    };
    socket.on('timeout', fail);
    socket.on('error', fail);
    socket.connect(port, host);
  });
}

async function checkPort(port, host = '127.0.0.1', timeout = 500) {
  if (!port) return { online: false, latency: null };
  if (host === '127.0.0.1' || host === 'localhost' || host === '::1') {
    const [r4, r6] = await Promise.all([
      probeSingle(port, '127.0.0.1', timeout),
      probeSingle(port, '::1', timeout)
    ]);
    if (r4.online) return r4;
    if (r6.online) return r6;
    return { online: false, latency: null };
  }
  return probeSingle(port, host, timeout);
}

function hostOf(service, fallback = '127.0.0.1') {
  if (!service || !service.url) return fallback;
  try {
    const u = new URL(service.url);
    if (u.hostname && u.hostname !== 'localhost') return u.hostname;
  } catch {}
  return fallback;
}

module.exports = { checkPort, hostOf };
