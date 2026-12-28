/**
 * Nexus Launcher - Workstation & Homelab Command Center
 * Pure Node.js Standard Library Server (Zero external dependencies)
 * Default Port: 3333
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const url = require('url');
const { exec } = require('child_process');

// --- Single-engine shared core (desktop + OMV docker use the SAME files) ---
const sharedConfig = require('./lib/config');
const { checkPort, hostOf } = require('./lib/netcheck');
const win = require('./adapters/windows');
let dock = null;
try { dock = require('./adapters/docker'); } catch { dock = null; }
const getProvider = () => sharedConfig.provider();
const isDocker = () => getProvider() === 'docker' && !!dock;
const { getConfigFile, loadConfig, saveConfig, writeConfigFile } = sharedConfig;

const PORT = parseInt(process.env.PORT || '3333', 10);
const PUBLIC_DIR = path.join(__dirname, 'public');
// Legacy constants kept for any external refs; resolution lives in lib/config.js.
const CONFIG_YAML = path.join(__dirname, 'config.yaml');
const CONFIG_YML = path.join(__dirname, 'config.yml');
const CONFIG_JSON = path.join(__dirname, 'config.json');

// Kill processes listening on a specific port
function killPort(port) {
  return new Promise((resolve) => {
    if (!port) return resolve(false);

    exec(`netstat -ano | findstr :${port}`, (err, stdout) => {
      if (err || !stdout) return resolve(false);

      const lines = stdout.trim().split('\n');
      const pids = new Set();

      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        // Pattern: TCP 0.0.0.0:8000 0.0.0.0:0 LISTENING 12345
        if (parts.length >= 5 && parts[1].endsWith(`:${port}`) && parts[3] === 'LISTENING') {
          const pid = parts[parts.length - 1];
          if (pid && pid !== '0') {
            pids.add(pid);
          }
        }
      }

      if (pids.size === 0) return resolve(false);

      // /T = kill the whole tree (e.g. llama-server.exe children of the console),
      // otherwise orphans keep the port and VRAM.
      const list = [...pids].join(' /PID ');
      exec(`taskkill /F /T /PID ${list}`, (killErr, killOut) => {
        const out = String(killOut || '');
        // Honest result: SUCCESS vs ERROR (e.g. access denied on elevated apps).
        resolve(/SUCCESS/i.test(out));
      });
    });
  });
}

const expandEnv = (str) => (typeof str === 'string' ? str.replace(/%([^%]+)%/g, (_, n) => process.env[n] || _) : str);

// Start a service via cmd.exe
function startService(service) {
  if (!service.startCmd) {
    return { success: false, message: 'No start command defined for this service.' };
  }

  const rawCwd = service.cwd || (service.startCmd.includes('\\') ? path.dirname(service.startCmd) : process.cwd());
  const cwd = expandEnv(rawCwd);
  const startCmd = expandEnv(service.startCmd);
  const title = (service.name || 'Service').replace(/["^]/g, '');

  // hidden:true = no console window; output goes to logs/<id>.log (Console viewer in UI).
  if (service.hidden === true) {
    try {
      const logsDir = path.join(__dirname, 'logs');
      fs.mkdirSync(logsDir, { recursive: true });
      const logFile = path.join(logsDir, `${service.id}.log`);
      fs.writeFileSync(logFile, `[NexusLauncher] Starting ${service.name} at ${new Date().toISOString()}\r\n`, 'utf8');
      const isBat = startCmd.toLowerCase().endsWith('.bat') || startCmd.toLowerCase().endsWith('.cmd');
      const inner = isBat ? `call "${startCmd}"` : `"${startCmd}"`;
      console.log(`[NexusLauncher] Spawning hidden: ${inner} in ${cwd} (log: ${logFile})`);
      exec(`cmd.exe /d /c "${inner} > "${logFile}" 2>&1"`, { cwd, windowsHide: true });
      return { success: true, message: `Started ${service.name} (hidden, see Console)` };
    } catch (e) {
      return { success: false, message: `Failed to start ${service.name}: ${e.message}` };
    }
  }

  let cmdLine;
  if (startCmd.toLowerCase().endsWith('.bat') || startCmd.toLowerCase().endsWith('.cmd')) {
    cmdLine = `start "${title}" /d "${cwd}" call "${startCmd}"`;
  } else {
    cmdLine = `start "${title}" /d "${cwd}" cmd.exe /c "${startCmd}"`;
  }

  console.log(`[NexusLauncher] Spawning: ${cmdLine} in ${cwd}`);
  exec(cmdLine, { cwd, windowsHide: false }, (err) => {
    if (err) {
      console.error(`[NexusLauncher] Failed to launch ${service.name}:`, err.message);
    }
  });

  return { success: true, message: `Started ${service.name}` };
}

// True when any of the service's processes (direct .exe, killNames) is alive.
// Used for status of port-less desktop apps AND stop targeting.
function collectExeNames(service) {
  const names = new Set();
  const cmd = String((service && service.startCmd) || '');
  const directExe = cmd.match(/([^\\/]+\.exe)["']?$/i);
  if (directExe) names.add(directExe[1]);
  if (service && Array.isArray(service.killNames)) {
    for (const n of service.killNames) {
      if (n && String(n).toLowerCase().endsWith('.exe')) names.add(String(n));
    }
  }
  return [...names];
}

function isProcessRunning(service) {
  const names = collectExeNames(service);
  if (names.length === 0) return Promise.resolve(false);
  const jobs = names.map((exeName) => new Promise((res) => {
    const safe = exeName.replace(/'/g, "''");
    const ps = `Get-CimInstance Win32_Process -Filter 'Name = ''${safe}''' | Select-Object -ExpandProperty ProcessId`;
    exec(`powershell -NoProfile -Command "${ps}"`, (err, stdout) => {
      const pids = String(stdout || '').split(/[\r\n]+/).map((l) => l.trim())
        .filter((pid) => /^\d+$/.test(pid) && pid !== '0' && pid !== String(process.pid));
      res(pids.length > 0);
    });
  }));
  return Promise.all(jobs).then((list) => list.some(Boolean));
}

// Collect PIDs of a service's console windows: by exact window title
// (matches `start "title"`) AND by script path in the command line
// (some .bat files re-title their own window, e.g. `title Foo`).
function findServicePids(service) {
  return new Promise((resolve) => {
    const jobs = [];
    const title = String(service.name || '').replace(/["^]/g, '');
    if (title) {
      jobs.push(new Promise((res) => {
        exec(`tasklist /FI "WINDOWTITLE eq ${title}" /FO CSV /NH`, (err, stdout) => {
          const out = [];
          for (const line of String(stdout || '').split('\n')) {
            const m = line.match(/"[^"]+","(\d+)"/);
            if (m && m[1] && m[1] !== '0' && !out.includes(m[1])) out.push(m[1]);
          }
          res(out);
        });
      }));
    }
    // Unique needle: parentDir\script.bat (basename alone collides: many start.bat)
    const cmd = String(service.startCmd || '').trim();
    const batMatch = cmd.match(/([^\\/]+[\\/][^\\/]+\.(bat|cmd))["']?$/i);
    if (batMatch) {
      // WQL LIKE needs literal backslashes escaped as \\
      const needle = batMatch[1].replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/\[/g, '[[]').replace(/\]/g, '[]]');
      const ps = 'Get-CimInstance Win32_Process -Filter \'CommandLine like \'\'%' + needle + '%\'\'\' | Select-Object -ExpandProperty ProcessId';
      jobs.push(new Promise((res) => {
        exec(`powershell -NoProfile -Command "${ps}"`, (err, stdout) => {
          const out = [];
          for (const line of String(stdout || '').split(/[\r\n]+/)) {
            const pid = line.trim();
            if (/^\d+$/.test(pid) && pid !== '0' && pid !== String(process.pid) && !out.includes(pid)) out.push(pid);
          }
          res(out);
        });
      }));
    }
    // Direct .exe launch (or bat that spawns an exe and exits): match by exe
    // file name, since no console window survives to match by title.
    for (const exeName of collectExeNames(service)) {
      const safe = exeName.replace(/'/g, "''");
      const psExe = `Get-CimInstance Win32_Process -Filter 'Name = ''${safe}''' | Select-Object -ExpandProperty ProcessId`;
      jobs.push(new Promise((res) => {
        exec(`powershell -NoProfile -Command "${psExe}"`, (err, stdout) => {
          const out = [];
          for (const line of String(stdout || '').split(/[\r\n]+/)) {
            const pid = line.trim();
            if (/^\d+$/.test(pid) && pid !== '0' && pid !== String(process.pid) && !out.includes(pid)) out.push(pid);
          }
          res(out);
        });
      }));
    }
    Promise.all(jobs).then((lists) => {
      resolve([...new Set(lists.flat())]);
    });
  });
}

function taskkillOne(pid, force) {
  return new Promise((resolve) => {
    const flag = force ? '/F /T' : '';
    exec(`taskkill ${flag} /PID ${pid}`, (err, stdout) => {
      const out = String(stdout || '') + String((err && err.message) || '');
      resolve({ ok: /SUCCESS/i.test(out), denied: /access is denied/i.test(out) });
    });
  });
}

function pidsAlive(pids) {
  return new Promise((resolve) => {
    if (!pids || pids.length === 0) return resolve([]);
    exec('tasklist /FO CSV /NH', (err, stdout) => {
      const alive = new Set();
      for (const line of String(stdout || '').split('\n')) {
        const m = line.match(/"[^"]+","(\d+)"/);
        if (m && m[1]) alive.add(m[1]);
      }
      resolve(pids.filter((p) => alive.has(String(p))));
    });
  });
}

async function killPids(pids) {
  if (!pids || pids.length === 0) return { killed: [], alive: [], denied: false };
  // Phase 1 — graceful (WM_CLOSE): also closes elevated GUI apps, no elevation needed.
  await Promise.all(pids.map((pid) => taskkillOne(pid, false)));
  await new Promise((r) => setTimeout(r, 5000));
  let survivors = await pidsAlive(pids);
  // Phase 2 — force the whole tree for whatever is left.
  let denied = false;
  if (survivors.length > 0) {
    const results = await Promise.all(survivors.map((pid) => taskkillOne(pid, true)));
    results.forEach((r) => { if (r.denied) denied = true; });
    survivors = await pidsAlive(pids);
  }
  const aliveSet = new Set(survivors.map(String));
  return {
    killed: pids.filter((p) => !aliveSet.has(String(p))),
    alive: survivors,
    denied
  };
}

// Open the service Web UI in the default browser once it actually serves HTTP
// (fire-and-forget; never blocks the API response, no popup-blocker issues).
// Two phases: TCP connect first, then HTTP GET — opening on a bare LISTENING
// socket shows a blank page that needs a manual refresh (the AgyUsageTracker
// complaint), so we wait until the app answers HTTP.
function openWhenOnline(service) {
  if (!service.url) return;
  let host = '127.0.0.1';
  let httpUrl = null;
  try {
    const u = new URL(service.url);
    if (u.hostname && u.hostname !== 'localhost') host = u.hostname;
    if (u.protocol === 'http:' || u.protocol === 'https:') httpUrl = service.url;
  } catch {}
  const tryOpen = () => exec(`start "" "${service.url}"`);
  if (!service.port) { setTimeout(tryOpen, 1500); return; }
  const http = require('http');
  const https = require('https');
  const httpReady = () => new Promise((resolve) => {
    if (!httpUrl) return resolve(true);
    let done = false;
    const finish = (ok) => { if (!done) { done = true; resolve(ok); } };
    try {
      const lib = httpUrl.startsWith('https') ? https : http;
      const req = lib.get(httpUrl, { timeout: 2000 }, (res) => {
        res.resume();
        // Any HTTP answer below 500 means the app is up (even 404 on a subpath).
        finish(res.statusCode < 500);
      });
      req.on('timeout', () => { req.destroy(); finish(false); });
      req.on('error', () => finish(false));
    } catch { finish(false); }
  });
  (async () => {
    for (let i = 0; i < 110; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const st = await checkPort(service.port, host, 500);
      if (st.online) break;
    }
    let st = await checkPort(service.port, host, 500);
    if (!st.online) {
      console.log(`[NexusLauncher] ${service.name} port ${service.port} never came online, not opening browser`);
      return;
    }
    // Port answers — now wait until HTTP serves (max ~30s), then open once.
    for (let i = 0; i < 60; i++) {
      if (await httpReady()) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    st = await checkPort(service.port, host, 500);
    if (st.online) {
      console.log(`[NexusLauncher] Opening ${service.name}: ${service.url}`);
      tryOpen();
    } else {
      console.log(`[NexusLauncher] ${service.name} port ${service.port} went away, not opening browser`);
    }
  })();
}

// Stop a service via custom stop script, port kill, or console-window kill
async function stopService(service) {
  if (service.stopCmd) {
    const rawCwd = service.cwd || path.dirname(service.stopCmd);
    const cwd = expandEnv(rawCwd);
    const stopCmd = expandEnv(service.stopCmd);
    const cmdLine = `start "" /b /d "${cwd}" call "${stopCmd}"`;
    console.log(`[NexusLauncher] Running stop command for ${service.name}: ${cmdLine}`);
    exec(cmdLine, { cwd });
    return { success: true, message: `Executed stop script for ${service.name}` };
  }

  const ways = [];
  if (service.port) {
    const killed = await killPort(service.port);
    if (service.secondaryPort) {
      await killPort(service.secondaryPort);
    }
    if (killed) ways.push(`port ${service.port}`);
  }

  const win = await killPids(await findServicePids(service));
  if (win.killed.length > 0) ways.push('window');
  if (win.alive.length > 0) {
    const reason = win.denied
      ? `${service.name} refuză oprirea (access denied — probabil rulează ca Administrator). Închide-o manual din fereastra ei sau din Task Manager (elevated).`
      : `${service.name} încă rulează după oprire — închide-o manual.`;
    return { success: false, message: reason };
  }

  if (ways.length > 0) {
    return { success: true, message: `Stopped ${service.name} (${ways.join(', ')})` };
  }
  return { success: false, message: `No active process found for ${service.name}` };
}

// Exclusive GPU engines: starting one stops the other ONLINE engines flagged
// `exclusive: true` first (frees VRAM/RAM — only one hungry model at a time).
// Matching is by flag (not category) so ComfyUI (creative-apps) is covered too.
async function stopRivalEngines(service, allServices) {
  if (!service || service.exclusive !== true || !Array.isArray(allServices)) return [];
  const stopped = [];
  for (const other of allServices) {
    if (!other || other.id === service.id || other.exclusive !== true) continue;
    let host = '127.0.0.1';
    try {
      const u = new URL(other.url);
      if (u.hostname && u.hostname !== 'localhost') host = u.hostname;
    } catch {}
    let online = false;
    try {
      online = (await checkPort(other.port, host, 500)).online;
    } catch { online = false; }
    if (!online) continue;
    try {
      const r = await stopService(other);
      console.log(`[NexusLauncher] Exclusive inference: stopped ${other.name}: ${r.message}`);
      if (r.success) stopped.push(other.name);
    } catch (e) {
      console.error(`[NexusLauncher] Failed to stop rival engine ${other.name}:`, e.message);
    }
  }
  return stopped;
}

// Open directory in Windows Explorer
function openFolder(service) {
  let targetDir = service.cwd || (service.startCmd ? path.dirname(service.startCmd) : null);
  if (!targetDir) {
    return { success: false, message: 'Directory does not exist.' };
  }
  targetDir = targetDir.replace(/%([^%]+)%/g, (_, n) => process.env[n] || _);
  if (!fs.existsSync(targetDir)) {
    return { success: false, message: 'Directory does not exist.' };
  }
  exec(`explorer.exe "${targetDir}"`);
  return { success: true, message: `Opened ${targetDir} in File Explorer` };
}

// Open URL in system default browser (bypasses desktop app-mode window isolation)
function openExternalUrl(rawUrl) {
  if (!rawUrl) return { success: false, message: 'No URL provided' };
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { success: false, message: 'Invalid URL protocol' };
    }
  } catch {
    return { success: false, message: 'Invalid URL format' };
  }
  const cleanUrl = rawUrl.replace(/["^|<>]/g, '');
  if (process.platform === 'win32') {
    exec(`start "" "${cleanUrl}"`);
    return { success: true, message: `Opened in default browser: ${cleanUrl}` };
  } else if (process.platform === 'darwin') {
    exec(`open "${cleanUrl}"`);
    return { success: true, message: `Opened in default browser: ${cleanUrl}` };
  } else if (process.platform === 'linux' && process.env.DISPLAY) {
    exec(`xdg-open "${cleanUrl}"`);
    return { success: true, message: `Opened in default browser: ${cleanUrl}` };
  }
  return { success: false, message: 'Desktop browser launch not supported in headless mode' };
}

// MIME types for static assets
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

// HTTP Server
const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost:3333'}`);
  const pathname = parsedUrl.pathname;
  const method = req.method.toUpperCase();

  // Helper for JSON responses
  const sendJson = (data, statusCode = 200) => {
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(JSON.stringify(data));
  };

  // Helper to read request body
  const getBody = () => {
    return new Promise((resolve) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        try {
          resolve(body ? JSON.parse(body) : {});
        } catch {
          resolve({});
        }
      });
    });
  };

  // CORS headers for local development
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // --- API Endpoints ---

  // GET /api/config
  if (method === 'GET' && pathname === '/api/config') {
    return sendJson(loadConfig());
  }

  // GET /api/config/raw - Fetch raw config text for in-browser editor
  if (method === 'GET' && pathname === '/api/config/raw') {
    const { path: cfgPath, isYaml } = getConfigFile();
    try {
      const content = fs.readFileSync(cfgPath, 'utf8');
      return sendJson({ success: true, content, file: cfgPath, isYaml });
    } catch (e) {
      return sendJson({ success: false, error: e.message }, 500);
    }
  }

  // POST /api/config/raw - Validate and save raw config text
  if (method === 'POST' && pathname === '/api/config/raw') {
    const body = await getBody();
    const content = body.content;
    if (typeof content !== 'string') {
      return sendJson({ success: false, error: 'Invalid content format.' }, 400);
    }
    const { path: cfgPath, isYaml } = getConfigFile();
    try {
      if (isYaml) {
        let YAML = null;
        try { YAML = require('yaml'); } catch {}
        if (!YAML) return sendJson({ success: false, error: 'YAML parser library missing on host.' }, 500);
        YAML.parse(content); // Validate YAML syntax
      } else {
        JSON.parse(content); // Validate JSON syntax
      }
      writeConfigFile(cfgPath, content);
      return sendJson({ success: true, message: 'Configuration saved successfully!' });
    } catch (e) {
      return sendJson({ success: false, error: 'Syntax Error: ' + e.message }, 400);
    }
  }

  // POST /api/config/open - Opens active config file in default editor (VS Code, Notepad, etc.)
  if (method === 'POST' && pathname === '/api/config/open') {
    const { path: cfgPath } = getConfigFile();
    if (process.platform === 'win32') {
      exec(`start "" "${cfgPath}"`);
      return sendJson({ success: true, file: cfgPath });
    }
    return sendJson({ success: false, message: 'Running inside container. Use the in-browser editor.', configPath: getConfigFile().path });
  }

  // POST /api/open-url - Opens an external URL in the OS default browser (bypasses app-mode window isolation)
  if (method === 'POST' && pathname === '/api/open-url') {
    const body = await getBody();
    const result = openExternalUrl(body.url);
    return sendJson(result, result.success ? 200 : 400);
  }

  // GET /api/status - Live health ping (windows: TCP+process, docker: container+TCP)
  if (method === 'GET' && pathname === '/api/status') {
    const config = loadConfig();
    const checks = config.services.map(async (svc) => {
      const svcProvider = String(svc.provider || getProvider()).toLowerCase();
      if (svcProvider === 'docker' && isDocker()) {
        return dock.statusOf(svc);
      }
      if (!svc.port) {
        // No port (desktop apps): online = its process is running.
        const running = await isProcessRunning(svc);
        return { id: svc.id, online: running, latency: null };
      }

      // Determine host: if URL contains custom host (e.g. 192.168.1.100), extract it
      const host = hostOf(svc, '127.0.0.1');

      const res = await checkPort(svc.port, host, 500);
      return { id: svc.id, ...res };
    });

    const results = await Promise.all(checks);
    const statusMap = {};
    results.forEach((r) => {
      statusMap[r.id] = { online: r.online, latency: r.latency };
    });
    return sendJson(statusMap);
  }

  // GET /api/docker/status - Diagnostic endpoint for Docker socket & container list
  if (method === 'GET' && pathname === '/api/docker/status') {
    if (!isDocker()) {
      return sendJson({ success: false, provider: getProvider(), message: 'Docker adapter is not active on this host.' });
    }
    const all = await dock.listContainers();
    return sendJson({
      success: true,
      provider: 'docker',
      sock: dock.SOCK,
      sockAvailable: dock.sockAvailable(),
      totalContainers: all.length,
      containers: all.map((c) => ({
        id: (c.Id || '').slice(0, 12),
        names: c.Names,
        state: c.State,
        status: c.Status,
        composeService: c.Labels && c.Labels['com.docker.compose.service'],
        composeProject: c.Labels && c.Labels['com.docker.compose.project'],
        image: c.Image
      }))
    });
  }


  // GET /api/services/:id/logs?lines=N - windows: captured console, docker: container logs
  const logsMatch = pathname.match(/^\/api\/services\/([^/]+)\/logs$/);
  if (method === 'GET' && logsMatch) {
    const serviceId = decodeURIComponent(logsMatch[1]);
    const config = loadConfig();
    const service = config.services.find((s) => s.id === serviceId);
    if (!service) {
      return sendJson({ success: false, message: 'Service not found' }, 404);
    }
    const svcProvider = String(service.provider || getProvider()).toLowerCase();
    if (svcProvider === 'docker' && isDocker()) {
      const params = parsedUrl.searchParams;
      const tail = Math.min(Math.max(parseInt(params.get('lines') || '200', 10) || 200, 1), 2000);
      return sendJson(await dock.containerLogs(service, tail));
    }
    const params = parsedUrl.searchParams;
    const maxLines = Math.min(Math.max(parseInt(params.get('lines') || '200', 10) || 200, 1), 2000);
    const logFile = path.join(__dirname, 'logs', `${service.id}.log`);
    if (!fs.existsSync(logFile)) {
      return sendJson({ success: true, id: service.id, lines: [], message: service.hidden ? 'No console captured yet — start the service first.' : 'Console capture is only available for hidden services (hidden: true).' });
    }
    const content = fs.readFileSync(logFile, 'utf8').split(/\r?\n/);
    return sendJson({ success: true, id: service.id, lines: content.slice(-maxLines) });
  }

  // POST /api/services/:id/start
  const startMatch = pathname.match(/^\/api\/services\/([^/]+)\/start$/);
  if (method === 'POST' && startMatch) {
    const serviceId = startMatch[1];
    const config = loadConfig();
    const service = config.services.find((s) => s.id === serviceId);

    if (!service) {
      return sendJson({ success: false, message: 'Service not found' }, 404);
    }

    const body = await getBody();
    // Docker provider: delegate to Engine API (start/stop via socket).
    const startProvider = String(service.provider || getProvider()).toLowerCase();
    if (startProvider === 'docker' && isDocker()) {
      const result = await dock.startService(service);
      if (result.success && body.open !== false && service.autoOpen !== false && service.url) {
        openWhenOnline(service);
      }
      return sendJson(result);
    }
    // Don't spawn duplicates: if the target itself is already online, leave it alone.
    let targetOnline = false;
    if (service.port) {
      try {
        let host = '127.0.0.1';
        try {
          const u = new URL(service.url);
          if (u.hostname && u.hostname !== 'localhost') host = u.hostname;
        } catch {}
        targetOnline = (await checkPort(service.port, host, 500)).online;
      } catch { targetOnline = false; }
    }
    if (targetOnline) {
      return sendJson({ success: true, message: `${service.name} is already running` });
    }
    // Exclusive inference engines: stop the other online engines first (VRAM/RAM).
    const stoppedOthers = await stopRivalEngines(service, config.services);
    if (stoppedOthers.length > 0) {
      await new Promise((r) => setTimeout(r, 2000)); // grace: let ports/VRAM release
    }
    const result = startService(service);
    if (result.success && stoppedOthers.length > 0) {
      result.message = `Started ${service.name} (stopped: ${stoppedOthers.join(', ')})`;
    }
    if (result.success && body.open !== false && service.autoOpen !== false && service.url) {
      openWhenOnline(service);
    }
    return sendJson(result);
  }

  // POST /api/services/:id/stop
  const stopMatch = pathname.match(/^\/api\/services\/([^/]+)\/stop$/);
  if (method === 'POST' && stopMatch) {
    const serviceId = stopMatch[1];
    const config = loadConfig();
    const service = config.services.find((s) => s.id === serviceId);

    if (!service) {
      return sendJson({ success: false, message: 'Service not found' }, 404);
    }

    const stopProvider = String(service.provider || getProvider()).toLowerCase();
    if (stopProvider === 'docker' && isDocker()) {
      return sendJson(await dock.stopService(service));
    }
    const result = await stopService(service);
    return sendJson(result);
  }

  // POST /api/services/:id/restart (docker provider; windows: stop+start manually)
  const restartMatch = pathname.match(/^\/api\/services\/([^/]+)\/restart$/);
  if (method === 'POST' && restartMatch) {
    const serviceId = decodeURIComponent(restartMatch[1]);
    const config = loadConfig();
    const service = config.services.find((s) => s.id === serviceId);
    if (!service) {
      return sendJson({ success: false, message: 'Service not found' }, 404);
    }
    const rp = String(service.provider || getProvider()).toLowerCase();
    if (rp === 'docker' && isDocker()) {
      return sendJson(await dock.restartService(service));
    }
    return sendJson({ success: false, message: 'Restart is only available for docker services; use Stop then Start.' });
  }

  // POST /api/services/:id/folder
  const folderMatch = pathname.match(/^\/api\/services\/([^/]+)\/folder$/);
  if (method === 'POST' && folderMatch) {
    const serviceId = folderMatch[1];
    const config = loadConfig();
    const service = config.services.find((s) => s.id === serviceId);

    if (!service) {
      return sendJson({ success: false, message: 'Service not found' }, 404);
    }

    const folderProvider = String(service.provider || getProvider()).toLowerCase();
    if (folderProvider === 'docker' && isDocker()) {
      return sendJson(dock.openFolder(service));
    }
    const result = openFolder(service);
    return sendJson(result);
  }

  // POST /api/services/add
  if (method === 'POST' && pathname === '/api/services/add') {
    const newService = await getBody();
    if (!newService.name || !newService.category) {
      return sendJson({ success: false, message: 'Missing name or category' }, 400);
    }
    const config = loadConfig();
    if (!newService.id) {
      newService.id = newService.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    }
    config.services.push(newService);
    saveConfig(config);
    return sendJson({ success: true, service: newService });
  }

  // POST /api/services/:id/delete
  const deleteMatch = pathname.match(/^\/api\/services\/([^/]+)\/delete$/);
  if (method === 'POST' && deleteMatch) {
    const serviceId = deleteMatch[1];
    const body = await getBody();
    const removeContainers = Boolean(body.removeContainers);
    const deleteCompose = Boolean(body.deleteCompose);

    const config = loadConfig();
    const index = config.services.findIndex((s) => s.id === serviceId);

    if (index === -1) {
      return sendJson({ success: false, message: 'Service not found' }, 404);
    }

    const target = config.services[index];
    let dockerResult = null;

    if (removeContainers || deleteCompose) {
      const svcProvider = target.provider || config.provider || 'windows';
      if (svcProvider === 'docker' && isDocker()) {
        dockerResult = await dock.removeServiceStack(target, { removeContainers, deleteCompose });
        if (!dockerResult.success) {
          return sendJson({
            success: false,
            message: dockerResult.message || 'Failed to delete Docker resources',
            docker: dockerResult
          }, 400);
        }
      }
    }

    const removed = config.services.splice(index, 1)[0];
    saveConfig(config);
    console.log(`[NexusLauncher] Deleted service: ${removed.name} (${removed.id})`, dockerResult || '');
    return sendJson({
      success: true,
      message: `Deleted ${removed.name}`,
      service: removed,
      docker: dockerResult
    });
  }

  // GET /api/services/:id - Fetch individual service details
  const svcGetMatch = pathname.match(/^\/api\/services\/([^/]+)$/);
  if (method === 'GET' && svcGetMatch) {
    const serviceId = decodeURIComponent(svcGetMatch[1]);
    const config = loadConfig();
    const service = config.services.find((s) => s.id === serviceId);
    if (!service) {
      return sendJson({ success: false, message: 'Service not found' }, 404);
    }
    return sendJson({ success: true, service });
  }

  // POST /api/services/:id/update (or /edit) - Update individual service configuration
  const svcUpdateMatch = pathname.match(/^\/api\/services\/([^/]+)\/(?:update|edit)$/);
  if (method === 'POST' && svcUpdateMatch) {
    const serviceId = decodeURIComponent(svcUpdateMatch[1]);
    const body = await getBody();
    const config = loadConfig();
    const service = config.services.find((s) => s.id === serviceId);

    if (!service) {
      return sendJson({ success: false, message: 'Service not found' }, 404);
    }

    if (body.name !== undefined) {
      const name = String(body.name).trim();
      if (!name) return sendJson({ success: false, message: 'Service name cannot be empty' }, 400);
      service.name = name;
    }

    if (body.category !== undefined) {
      const cat = String(body.category).trim();
      if (!config.categories.find((c) => c.id === cat)) {
        return sendJson({ success: false, message: 'Category not found' }, 400);
      }
      service.category = cat;
    }

    if (body.description !== undefined) {
      const desc = String(body.description || '').trim();
      if (desc) service.description = desc;
      else delete service.description;
    }

    if (body.port !== undefined) {
      const p = parseInt(body.port, 10);
      if (!isNaN(p) && p > 0) service.port = p;
      else delete service.port;
    }

    if (body.secondaryPort !== undefined) {
      const sp = parseInt(body.secondaryPort, 10);
      if (!isNaN(sp) && sp > 0) service.secondaryPort = sp;
      else delete service.secondaryPort;
    }

    if (body.url !== undefined) {
      const u = String(body.url || '').trim();
      if (u) service.url = u;
      else delete service.url;
    }

    if (body.projectUrl !== undefined) {
      const pu = String(body.projectUrl || '').trim();
      if (pu) {
        service.projectUrl = pu;
        delete service.project;
        delete service.site;
      } else {
        delete service.projectUrl;
        delete service.project;
        delete service.site;
      }
    }

    if (body.startCmd !== undefined) {
      const sc = String(body.startCmd || '').trim();
      if (sc) service.startCmd = sc;
      else delete service.startCmd;
    }

    if (body.stopCmd !== undefined) {
      const sc = String(body.stopCmd || '').trim();
      if (sc) service.stopCmd = sc;
      else delete service.stopCmd;
    }

    if (body.cwd !== undefined) {
      const cwd = String(body.cwd || '').trim();
      if (cwd) service.cwd = cwd;
      else delete service.cwd;
    }

    if (body.icon !== undefined) {
      const ico = String(body.icon || '').trim();
      if (ico) service.icon = ico;
      else delete service.icon;
    }

    if (body.logo !== undefined) {
      const lg = String(body.logo || '').trim();
      if (lg) service.logo = lg;
      else delete service.logo;
    }

    if (body.tags !== undefined) {
      if (Array.isArray(body.tags)) {
        service.tags = body.tags.map((t) => String(t).trim()).filter(Boolean);
      } else if (typeof body.tags === 'string') {
        service.tags = body.tags.split(',').map((t) => t.trim()).filter(Boolean);
      }
      if (!service.tags || service.tags.length === 0) delete service.tags;
    }

    if (body.killNames !== undefined) {
      if (Array.isArray(body.killNames)) {
        service.killNames = body.killNames.map((k) => String(k).trim()).filter(Boolean);
      } else if (typeof body.killNames === 'string') {
        service.killNames = body.killNames.split(/[\r\n,]+/).map((k) => k.trim()).filter(Boolean);
      }
      if (!service.killNames || service.killNames.length === 0) delete service.killNames;
    }

    if (body.hidden !== undefined) {
      if (body.hidden === true || body.hidden === 'true') service.hidden = true;
      else delete service.hidden;
    }

    if (body.exclusive !== undefined) {
      if (body.exclusive === true || body.exclusive === 'true') service.exclusive = true;
      else delete service.exclusive;
    }

    if (body.autoOpen !== undefined) {
      if (body.autoOpen === true || body.autoOpen === 'true') service.autoOpen = true;
      else delete service.autoOpen;
    }

    if (body.favorite !== undefined) {
      if (body.favorite === true || body.favorite === 'true') service.favorite = true;
      else delete service.favorite;
    }

    if (body.collections !== undefined) {
      const validIds = new Set(config.categories.filter((c) => c.kind === 'collection').map((c) => c.id));
      const raw = Array.isArray(body.collections) ? body.collections : [];
      const nextCols = [...new Set(raw.map((id) => String(id).trim()).filter((id) => id && validIds.has(id)))];
      if (nextCols.length > 0) service.collections = nextCols;
      else delete service.collections;
    }

    if (body.provider !== undefined) {
      const prov = String(body.provider || '').trim();
      if (prov) service.provider = prov;
      else delete service.provider;
    }

    if (body.container !== undefined) {
      const ctr = String(body.container || '').trim();
      if (ctr) service.container = ctr;
      else delete service.container;
    }

    saveConfig(config);
    console.log(`[NexusLauncher] Updated service: ${service.name} (${service.id})`);
    return sendJson({ success: true, message: `Updated ${service.name}`, service });
  }

  // POST /api/services/:id/description - Quick endpoint for updating just the description
  const svcDescMatch = pathname.match(/^\/api\/services\/([^/]+)\/description$/);
  if (method === 'POST' && svcDescMatch) {
    const serviceId = decodeURIComponent(svcDescMatch[1]);
    const body = await getBody();
    const config = loadConfig();
    const service = config.services.find((s) => s.id === serviceId);
    if (!service) {
      return sendJson({ success: false, message: 'Service not found' }, 404);
    }
    const desc = String(body.description || '').trim();
    if (desc) {
      service.description = desc;
    } else {
      delete service.description;
    }
    saveConfig(config);
    console.log(`[NexusLauncher] Updated description for ${service.name} (${service.id})`);
    return sendJson({ success: true, service });
  }

  // POST /api/services/:id/move - reassign service to another category (drag & drop)
  const moveMatch = pathname.match(/^\/api\/services\/([^/]+)\/move$/);
  if (method === 'POST' && moveMatch) {
    const serviceId = decodeURIComponent(moveMatch[1]);
    const body = await getBody();
    const config = loadConfig();
    const service = config.services.find((s) => s.id === serviceId);

    if (!service) {
      return sendJson({ success: false, message: 'Service not found' }, 404);
    }
    const targetCat = body.category ? config.categories.find((c) => c.id === body.category) : null;
    if (!targetCat) {
      return sendJson({ success: false, message: 'Target category not found' }, 404);
    }
    if (targetCat.kind === 'collection') {
      return sendJson({ success: false, message: 'Cannot set a collection as the primary category' }, 400);
    }

    const from = service.category;
    service.category = body.category;
    saveConfig(config);
    console.log(`[NexusLauncher] Moved service: ${service.name} (${from} -> ${body.category})`);
    return sendJson({ success: true, message: `Moved ${service.name}`, from, to: body.category });
  }

  // POST /api/services/:id/favorite - toggle per-service favorite flag (Favorites tab)
  const favMatch = pathname.match(/^\/api\/services\/([^/]+)\/favorite$/);
  if (method === 'POST' && favMatch) {
    const serviceId = decodeURIComponent(favMatch[1]);
    const body = await getBody();
    const config = loadConfig();
    const service = config.services.find((s) => s.id === serviceId);

    if (!service) {
      return sendJson({ success: false, message: 'Service not found' }, 404);
    }

    const next = body.favorite !== undefined ? body.favorite : !service.favorite;
    service.favorite = next === true || next === 'true';
    if (!service.favorite) delete service.favorite;
    saveConfig(config);
    console.log(`[NexusLauncher] ${service.favorite ? 'Favorited' : 'Unfavorited'} ${service.name} (${service.id})`);
    return sendJson({ success: true, favorite: Boolean(service.favorite), service });
  }

  // POST /api/services/:id/collection - add/remove/toggle membership in a collection tab
  const colMatch = pathname.match(/^\/api\/services\/([^/]+)\/collection$/);
  if (method === 'POST' && colMatch) {
    const serviceId = decodeURIComponent(colMatch[1]);
    const body = await getBody();
    const config = loadConfig();
    const service = config.services.find((s) => s.id === serviceId);

    if (!service) {
      return sendJson({ success: false, message: 'Service not found' }, 404);
    }
    const collectionId = String(body.collection || '').trim();
    const cat = config.categories.find((c) => c.id === collectionId && c.kind === 'collection');
    if (!cat) {
      return sendJson({ success: false, message: 'Collection not found' }, 404);
    }

    const current = Array.isArray(service.collections) ? [...service.collections] : [];
    const exists = current.includes(collectionId);
    const nextMember = body.member !== undefined ? (body.member === true || body.member === 'true') : !exists;
    let nextCols = current;
    if (nextMember && !exists) nextCols.push(collectionId);
    else if (!nextMember && exists) nextCols = current.filter((id) => id !== collectionId);

    if (nextCols.length > 0) service.collections = nextCols;
    else delete service.collections;
    saveConfig(config);
    console.log(`[NexusLauncher] ${nextMember ? 'Added' : 'Removed'} ${service.name} (${service.id}) ${nextMember ? 'to' : 'from'} collection ${cat.name} (${collectionId})`);
    return sendJson({ success: true, member: nextMember, collections: service.collections || [], service });
  }

  // POST /api/services/order - persist drag&drop order within a category
  if (method === 'POST' && pathname === '/api/services/order') {
    const body = await getBody();
    const config = loadConfig();
    if (!body.category || !Array.isArray(body.order)) {
      return sendJson({ success: false, message: 'Missing category or order array' }, 400);
    }
    if (!config.categories.find((c) => c.id === body.category)) {
      return sendJson({ success: false, message: 'Target category not found' }, 404);
    }
    const known = new Set(config.services.map((s) => s.id));
    const wanted = body.order.filter((id) => known.has(id));
    const rank = new Map(wanted.map((id, i) => [id, i]));
    const INF = 1e9;
    // Deterministic rebuild: same-category services take the requested order,
    // everything else keeps its exact position.
    const mine = config.services.filter((s) => s.category === body.category);
    mine.sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : INF) - (rank.has(b.id) ? rank.get(b.id) : INF));
    let k = 0;
    config.services = config.services.map((s) => (s.category === body.category ? mine[k++] : s));
    saveConfig(config);
    console.log(`[NexusLauncher] Reordered category ${body.category}: ${wanted.join(', ')}`);
    return sendJson({ success: true, message: 'Order saved', order: wanted });
  }

  // POST /api/categories/add
  if (method === 'POST' && pathname === '/api/categories/add') {
    const body = await getBody();
    if (!body.name || !String(body.name).trim()) {
      return sendJson({ success: false, message: 'Missing category name' }, 400);
    }
    const config = loadConfig();
    const id = (body.id || body.name).toLowerCase().trim()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'cat';
    if (config.categories.find((c) => c.id === id)) {
      return sendJson({ success: false, message: 'A category with this id already exists' }, 409);
    }
    const category = {
      id,
      name: String(body.name).trim(),
      icon: body.icon || (body.kind === 'collection' ? 'bookmark' : 'folder'),
      description: String(body.description || '').trim()
    };
    if (body.kind === 'collection') {
      category.kind = 'collection';
    }
    config.categories.push(category);
    saveConfig(config);
    console.log(`[NexusLauncher] Added category: ${category.name} (${category.id})`);
    return sendJson({ success: true, category });
  }

  // POST /api/services/:id/rename
  const svcRenameMatch = pathname.match(/^\/api\/services\/([^/]+)\/rename$/);
  if (method === 'POST' && svcRenameMatch) {
    const serviceId = decodeURIComponent(svcRenameMatch[1]);
    const body = await getBody();
    if (!body.name || !String(body.name).trim()) {
      return sendJson({ success: false, message: 'Missing service name' }, 400);
    }
    const config = loadConfig();
    const service = config.services.find((s) => s.id === serviceId);
    if (!service) {
      return sendJson({ success: false, message: 'Service not found' }, 404);
    }
    service.name = String(body.name).trim();
    saveConfig(config);
    console.log(`[NexusLauncher] Renamed service ${serviceId} -> ${service.name}`);
    return sendJson({ success: true, service });
  }

  // POST /api/categories/order - persist tab order (drag & drop)
  if (method === 'POST' && pathname === '/api/categories/order') {
    const body = await getBody();
    const config = loadConfig();
    const ids = Array.isArray(body.ids) ? body.ids : null;
    if (!ids || ids.length !== config.categories.length ||
        !ids.every((id) => config.categories.find((c) => c.id === id))) {
      return sendJson({ success: false, message: 'Invalid category order' }, 400);
    }
    config.categories.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    saveConfig(config);
    return sendJson({ success: true, order: ids });
  }

  // POST /api/categories/:id/rename
  const catRenameMatch = pathname.match(/^\/api\/categories\/([^/]+)\/rename$/);
  if (method === 'POST' && catRenameMatch) {
    const catId = decodeURIComponent(catRenameMatch[1]);
    const body = await getBody();
    if (!body.name || !String(body.name).trim()) {
      return sendJson({ success: false, message: 'Missing category name' }, 400);
    }
    const config = loadConfig();
    const cat = config.categories.find((c) => c.id === catId);
    if (!cat) {
      return sendJson({ success: false, message: 'Category not found' }, 404);
    }
    cat.name = String(body.name).trim();
    if (body.icon) cat.icon = body.icon;
    if (body.description !== undefined) cat.description = String(body.description);
    saveConfig(config);
    console.log(`[NexusLauncher] Renamed category ${catId} -> ${cat.name}`);
    return sendJson({ success: true, category: cat });
  }

  // POST /api/categories/:id/delete - requires moveTo when services exist
  const catDeleteMatch = pathname.match(/^\/api\/categories\/([^/]+)\/delete$/);
  if (method === 'POST' && catDeleteMatch) {
    const catId = decodeURIComponent(catDeleteMatch[1]);
    const body = await getBody();
    const config = loadConfig();
    const index = config.categories.findIndex((c) => c.id === catId);

    if (index === -1) {
      return sendJson({ success: false, message: 'Category not found' }, 404);
    }

    const targetCat = config.categories[index];
    if (targetCat.kind === 'collection') {
      let removedFrom = 0;
      config.services.forEach((s) => {
        if (Array.isArray(s.collections) && s.collections.includes(catId)) {
          s.collections = s.collections.filter((id) => id !== catId);
          if (s.collections.length === 0) delete s.collections;
          removedFrom++;
        }
      });
      const removed = config.categories.splice(index, 1)[0];
      saveConfig(config);
      console.log(`[NexusLauncher] Deleted collection: ${removed.name} (${removed.id}), removed from ${removedFrom} service(s)`);
      return sendJson({ success: true, message: `Deleted collection ${removed.name}`, category: removed, removedFrom });
    }

    const inCat = config.services.filter((s) => s.category === catId);
    if (inCat.length > 0) {
      if (!body.moveTo) {
        return sendJson({ success: false, message: `Category holds ${inCat.length} service(s). Pick a target category.`, count: inCat.length }, 400);
      }
      if (!config.categories.find((c) => c.id === body.moveTo)) {
        return sendJson({ success: false, message: 'Target category not found' }, 404);
      }
      config.services.forEach((s) => { if (s.category === catId) s.category = body.moveTo; });
    }

    const removed = config.categories.splice(index, 1)[0];
    saveConfig(config);
    console.log(`[NexusLauncher] Deleted category: ${removed.name} (${removed.id}), moved ${inCat.length} service(s)`);
    return sendJson({ success: true, message: `Deleted category ${removed.name}`, category: removed, moved: inCat.length });
  }

  // --- Static Files ---
  let filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);

  // Security: prevent directory traversal
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      // Return 404 for missing static assets instead of falling back to index.html
      if (path.extname(pathname)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not Found');
      }
      // Fallback to index.html for SPA routing
      const indexPath = path.join(PUBLIC_DIR, 'index.html');
      fs.readFile(indexPath, (readErr, content) => {
        if (readErr) {
          res.writeHead(404);
          return res.end('Not Found');
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(content);
      });
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    fs.readFile(filePath, (readErr, content) => {
      if (readErr) {
        res.writeHead(500);
        return res.end('Error loading asset');
      }
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content);
    });
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`=======================================================`);
  console.log(`  🚀 Nexus Launcher is running! [provider=${getProvider()}]`);
  console.log(`  Local URL:  http://localhost:${PORT}`);
  console.log(`  Network:    http://127.0.0.1:${PORT}`);
  console.log(`  Config:     ${getConfigFile().path}`);
  console.log(`=======================================================`);
});

process.on('uncaughtException', (err) => {
  console.error('[NexusLauncher UncaughtException]', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[NexusLauncher UnhandledRejection]', reason);
});
