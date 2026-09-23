/**
 * NexusHub shared engine — lib/netcheck.js
 * Platform-agnostic TCP liveness probe. Used by BOTH providers:
 *  - windows (desktop .bat services on localhost)
 *  - docker  (OMV compose stacks, host = 127.0.0.1 inside container or omv1.local)
 * Zero dependencies (Node stdlib only).
 */
const net = require('net');

function checkPort(port, host = '127.0.0.1', timeout = 500) {
  return new Promise((resolve) => {
    if (!port) return resolve({ online: false, latency: null });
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

function hostOf(service, fallback = '127.0.0.1') {
  if (!service || !service.url) return fallback;
  try {
    const u = new URL(service.url);
    if (u.hostname && u.hostname !== 'localhost') return u.hostname;
  } catch {}
  return fallback;
}

module.exports = { checkPort, hostOf };
