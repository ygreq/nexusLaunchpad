/**
 * NexusLauncher shared engine - adapters/docker.js
 * OMV provider: Docker Engine via unix socket, zero dependencies.
 *
 * Service schema (config.omv.yaml):
 *   - id: jellyfin
 *     provider: docker
 *     container: jellyfin          # container_name in compose
 *     stack: jellyfin_v2           # compose/<stack>/<stack>.yml
 *     port: 1000
 *     url: http://omv1.local:1000
 *
 * Env:
 *   DOCKER_SOCK=/var/run/docker.sock  (default)
 *   COMPOSE_DIR=/compose              (OMV compose root, default)
 *   NEXUSHUB_PROVIDER=docker
 */
const fs = require('fs');
const http = require('http');
const { checkPort, hostOf } = require('../lib/netcheck');

const SOCK = process.env.DOCKER_SOCK || '/var/run/docker.sock';
const COMPOSE_DIR = process.env.COMPOSE_DIR || '/compose';

let negotiatedApiPrefix = null;

function rawSockRequest(method, fullPath, body = null) {
  return new Promise((resolve, reject) => {
    const opts = {
      socketPath: SOCK,
      path: fullPath,
      method,
      headers: { 'Content-Type': 'application/json' },
    };
    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', (err) => {
      console.error(`[NexusLauncher/docker] Socket error on ${method} ${fullPath}:`, err.message);
      reject(err);
    });
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function getApiPrefix() {
  if (negotiatedApiPrefix !== null) return negotiatedApiPrefix;
  try {
    const res = await rawSockRequest('GET', '/version');
    if (res.status === 200) {
      const parsed = JSON.parse(res.body || '{}');
      if (parsed.ApiVersion) {
        negotiatedApiPrefix = `/v${parsed.ApiVersion}`;
        console.log(`[NexusLauncher/docker] Connected to Docker socket (${SOCK}). Daemon API: ${negotiatedApiPrefix}`);
        return negotiatedApiPrefix;
      }
    }
  } catch (err) {
    console.warn(`[NexusLauncher/docker] /version check failed (${err.message}). Falling back to unversioned API.`);
  }
  negotiatedApiPrefix = '';
  return negotiatedApiPrefix;
}

async function sockRequest(method, apiPath, body = null, query = '') {
  const prefix = await getApiPrefix();
  let fullPath = `${prefix}${apiPath}${query}`;
  try {
    let r = await rawSockRequest(method, fullPath, body);
    // If versioned request failed with 400 (e.g. version mismatch), retry unversioned
    if (r.status === 400 && prefix !== '') {
      console.warn(`[NexusLauncher/docker] Request ${fullPath} got 400. Retrying unversioned: ${apiPath}${query}`);
      negotiatedApiPrefix = '';
      fullPath = `${apiPath}${query}`;
      r = await rawSockRequest(method, fullPath, body);
    }
    return r;
  } catch (err) {
    // If prefix failed with error, try unversioned as fallback
    if (prefix !== '') {
      negotiatedApiPrefix = '';
      return rawSockRequest(method, `${apiPath}${query}`, body);
    }
    throw err;
  }
}

async function listContainers() {
  try {
    const r = await sockRequest('GET', '/containers/json', null, '?all=1');
    if (r.status !== 200) {
      console.error(`[NexusLauncher/docker] /containers/json status ${r.status}: ${r.body}`);
      return [];
    }
    return JSON.parse(r.body || '[]');
  } catch (e) {
    console.error(`[NexusLauncher/docker] Failed to list containers from ${SOCK}:`, e.message);
    return [];
  }
}

function matchId(service, c) {
  if (!c) return false;
  const rawNames = (c.Names || []).map((n) => n.replace(/^\//, '').toLowerCase());
  if (c.Name) rawNames.push(String(c.Name).replace(/^\//, '').toLowerCase());

  const labels = c.Labels || {};
  const composeService = (labels['com.docker.compose.service'] || '').toLowerCase();
  const composeProject = (labels['com.docker.compose.project'] || '').toLowerCase();
  const image = (c.Image || '').toLowerCase();

  const candidates = [
    service.container,
    service.id,
    service.name,
    service.stack
  ].filter(Boolean).map((s) => String(s).toLowerCase().trim());

  for (const cand of candidates) {
    // Exact match
    if (rawNames.includes(cand)) return true;
    if (composeService && composeService === cand) return true;
    if (composeProject && composeProject === cand) return true;

    // Compose container naming patterns: <project>_<service>_<num> or <project>-<service>-<num>
    for (const name of rawNames) {
      if (name === cand ||
          name.startsWith(`${cand}-`) ||
          name.startsWith(`${cand}_`) ||
          name.endsWith(`-${cand}`) ||
          name.endsWith(`_${cand}`) ||
          name.includes(`-${cand}-`) ||
          name.includes(`_${cand}_`)) {
        return true;
      }
    }

    // Substring fallback for names with 4+ chars
    if (cand.length >= 4) {
      if (rawNames.some(name => name.includes(cand))) return true;
      if (composeService && composeService.includes(cand)) return true;
      if (image && image.includes(cand)) return true;
    }
  }

  return false;
}

async function containerState(service) {
  const all = await listContainers();
  const hit = all.find((c) => matchId(service, c));
  if (!hit) return { found: false, running: false, raw: null, totalDetected: all.length };
  return { found: true, running: hit.State === 'running', raw: hit, totalDetected: all.length };
}

async function startService(service) {
  const all = await listContainers();
  const hit = all.find((c) => matchId(service, c));
  if (!hit) {
    const names = all.map(c => (c.Names || []).map(n => n.replace(/^\//, '')).join(',')).filter(Boolean).slice(0, 10).join('; ');
    return {
      success: false,
      message: `Container not found for ${service.name}. Detected ${all.length} container(s) on host${all.length > 0 ? ` (e.g. ${names})` : ' (Docker socket returned 0 containers - check /var/run/docker.sock mount)'}`
    };
  }
  if (hit.State === 'running') {
    return { success: true, message: `${service.name} is already running` };
  }
  const r = await sockRequest('POST', `/containers/${hit.Id}/start`);
  if (r.status === 204 || r.status === 304) {
    const matchedName = hit.Names && hit.Names[0] ? hit.Names[0].replace(/^\//, '') : hit.Id.slice(0, 12);
    return { success: true, message: `Started ${service.name} (${matchedName})` };
  }
  return { success: false, message: `Docker start failed (${r.status}): ${r.body.slice(0, 200)}` };
}

async function stopService(service) {
  const all = await listContainers();
  const hit = all.find((c) => matchId(service, c));
  if (!hit) {
    const names = all.map(c => (c.Names || []).map(n => n.replace(/^\//, '')).join(',')).filter(Boolean).slice(0, 10).join('; ');
    return {
      success: false,
      message: `Container not found for ${service.name}. Detected ${all.length} container(s) on host${all.length > 0 ? ` (e.g. ${names})` : ' (Docker socket returned 0 containers - check /var/run/docker.sock mount)'}`
    };
  }
  if (hit.State !== 'running') {
    return { success: false, message: `${service.name} is already stopped (State: ${hit.State})` };
  }
  const r = await sockRequest('POST', `/containers/${hit.Id}/stop`, null, '?t=10');
  if (r.status === 204 || r.status === 304) {
    const matchedName = hit.Names && hit.Names[0] ? hit.Names[0].replace(/^\//, '') : hit.Id.slice(0, 12);
    return { success: true, message: `Stopped ${service.name} (${matchedName})` };
  }
  return { success: false, message: `Docker stop failed (${r.status}): ${r.body.slice(0, 200)}` };
}

async function restartService(service) {
  const all = await listContainers();
  const hit = all.find((c) => matchId(service, c));
  if (!hit) {
    return { success: false, message: `Container not found for ${service.name}` };
  }
  const r = await sockRequest('POST', `/containers/${hit.Id}/restart`, null, '?t=10');
  if (r.status === 204) {
    const matchedName = hit.Names && hit.Names[0] ? hit.Names[0].replace(/^\//, '') : hit.Id.slice(0, 12);
    return { success: true, message: `Restarted ${service.name} (${matchedName})` };
  }
  return { success: false, message: `Docker restart failed (${r.status})` };
}

async function containerLogs(service, tail = 200) {
  const st = await containerState(service);
  if (!st.found) return { success: false, message: `Container not found for ${service.name}`, lines: [] };
  try {
    const r = await sockRequest('GET', `/containers/${st.raw.Id}/logs`, null, `?stdout=1&stderr=1&tail=${tail}`);
    const clean = r.body.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').split('\n').slice(-tail);
    return { success: true, id: service.id, lines: clean };
  } catch (e) {
    return { success: false, message: e.message, lines: [] };
  }
}

// Status probe: docker state wins, TCP port confirms serving HTTP.
// Mirrors desktop /api/status shape { id: { online, latency, container } }.
async function statusOf(service) {
  const st = await containerState(service);
  if (!service.port) {
    return { id: service.id, online: st.running, latency: null, container: st.running ? 'running' : 'stopped' };
  }
  const host = hostOf(service, '127.0.0.1');
  const tcp = await checkPort(service.port, host, 500);
  const online = tcp.online || st.running;
  return { id: service.id, ...tcp, online, container: st.found ? st.raw.State : 'missing' };
}

function openFolder(service) {
  // No Explorer on OMV — return compose file path so UI can display/copy it.
  const stack = service.stack || service.id;
  const p = `${COMPOSE_DIR}/${stack}`;
  return { success: true, message: p, path: p, note: 'compose directory on OMV host' };
}

async function removeServiceStack(service, { removeContainers = false, deleteCompose = false } = {}) {
  const stackName = String(service.stack || service.id || '').trim();
  const isSelf =
    service.id === 'nexuslauncher-self' ||
    service.id === 'nexuslaunchpad-self' ||
    stackName.toLowerCase() === 'nexuslauncher' ||
    stackName.toLowerCase() === 'nexuslaunchpad' ||
    String(service.container || '').toLowerCase() === 'nexuslauncher' ||
    String(service.container || '').toLowerCase() === 'nexuslaunchpad';

  if (isSelf) {
    return { success: false, message: 'Cannot remove Nexus Launcher container or compose stack from within itself.' };
  }

  const removedContainers = [];
  const errors = [];
  const warnings = [];

  if (removeContainers) {
    const all = await listContainers();
    const stackLower = service.stack ? String(service.stack).toLowerCase().trim() : '';
    const seen = new Set();
    const targets = [];

    for (const c of all) {
      if (!c || !c.Id || seen.has(c.Id)) continue;
      const names = (c.Names || []).map((n) => n.replace(/^\//, '').toLowerCase());
      if (names.includes('nexuslauncher') || names.includes('nexuslaunchpad')) continue;

      const composeProject = ((c.Labels || {})['com.docker.compose.project'] || '').toLowerCase();
      if ((stackLower && composeProject === stackLower) || matchId(service, c)) {
        seen.add(c.Id);
        targets.push(c);
      }
    }

    for (const c of targets) {
      const cname = c.Names && c.Names[0] ? c.Names[0].replace(/^\//, '') : c.Id.slice(0, 12);
      try {
        if (c.State === 'running') {
          await sockRequest('POST', `/containers/${c.Id}/stop`, null, '?t=10');
        }
        const delRes = await sockRequest('DELETE', `/containers/${c.Id}`, null, '?force=1');
        if (delRes.status === 204 || delRes.status === 200) {
          removedContainers.push(cname);
        } else {
          errors.push(`Failed to remove ${cname} (${delRes.status}): ${String(delRes.body || '').slice(0, 120)}`);
        }
      } catch (err) {
        errors.push(`Error removing ${cname}: ${err.message}`);
      }
    }

    if (targets.length === 0) {
      warnings.push('No matching Docker containers found on host');
    }
  }

  let deletedComposePath = null;
  if (deleteCompose) {
    if (!stackName || !/^[a-zA-Z0-9._-]+$/.test(stackName) || stackName === '.' || stackName === '..') {
      errors.push(`Unsafe or missing stack name: "${stackName}"`);
    } else {
      const baseDir = path.resolve(COMPOSE_DIR);
      const targetDir = path.resolve(baseDir, stackName);
      if (!targetDir.startsWith(baseDir + path.sep)) {
        errors.push(`Refusing to delete path outside ${baseDir}`);
      } else if (!fs.existsSync(targetDir)) {
        warnings.push(`Compose folder not found: ${targetDir}`);
      } else {
        try {
          fs.rmSync(targetDir, { recursive: true, force: true });
          deletedComposePath = targetDir;
        } catch (err) {
          if (err.code === 'EROFS' || err.code === 'EACCES') {
            errors.push(`Cannot delete ${targetDir} (${err.code}). Ensure ${COMPOSE_DIR} is mounted read-write (not :ro) in nexuslauncher.yml.`);
          } else {
            errors.push(`Failed to delete ${targetDir}: ${err.message}`);
          }
        }
      }
    }
  }

  if (errors.length > 0) {
    return { success: false, message: errors.join('; '), removedContainers, deletedComposePath, warnings };
  }

  return { success: true, removedContainers, deletedComposePath, warnings };
}

function sockAvailable() {
  try { fs.accessSync(SOCK, fs.constants.R_OK | fs.constants.W_OK); return true; }
  catch { return false; }
}

module.exports = {
  name: 'docker',
  SOCK, COMPOSE_DIR,
  listContainers, containerState,
  startService, stopService, restartService, containerLogs,
  removeServiceStack,
  statusOf, openFolder, sockAvailable,
};
