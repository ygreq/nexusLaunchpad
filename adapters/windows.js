/**
 * NexusLaunchpad shared engine — adapters/windows.js
 * Desktop provider: .bat / .exe / npm services on Windows.
 * Extracted verbatim from server.js so desktop behaviour is unchanged.
 * server.js now requires this file instead of inlining these functions.
 */
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { checkPort } = require('../lib/netcheck');

function killPort(port) {
  return new Promise((resolve) => {
    if (!port) return resolve(false);
    exec(`netstat -ano | findstr :${port}`, (err, stdout) => {
      if (err || !stdout) return resolve(false);
      const lines = stdout.trim().split('\n');
      const pids = new Set();
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 5 && parts[1].endsWith(`:${port}`) && parts[3] === 'LISTENING') {
          const pid = parts[parts.length - 1];
          if (pid && pid !== '0') pids.add(pid);
        }
      }
      if (pids.size === 0) return resolve(false);
      const list = [...pids].join(' /PID ');
      exec(`taskkill /F /T /PID ${list}`, (killErr, killOut) => {
        resolve(/SUCCESS/i.test(String(killOut || '')));
      });
    });
  });
}

const expandEnv = (str) => (typeof str === 'string' ? str.replace(/%([^%]+)%/g, (_, n) => process.env[n] || _) : str);

function startService(service, hubRoot) {
  if (!service.startCmd) {
    return { success: false, message: 'No start command defined for this service.' };
  }
  const rawCwd = service.cwd || (service.startCmd.includes('\\') ? path.dirname(service.startCmd) : process.cwd());
  const cwd = expandEnv(rawCwd);
  const startCmd = expandEnv(service.startCmd);
  const title = (service.name || 'Service').replace(/["^]/g, '');
  if (service.hidden === true) {
    try {
      const logsDir = path.join(hubRoot, 'logs');
      fs.mkdirSync(logsDir, { recursive: true });
      const logFile = path.join(logsDir, `${service.id}.log`);
      fs.writeFileSync(logFile, `[NexusLaunchpad] Starting ${service.name} at ${new Date().toISOString()}\r\n`, 'utf8');
      const isBat = startCmd.toLowerCase().endsWith('.bat') || startCmd.toLowerCase().endsWith('.cmd');
      const inner = isBat ? `call "${startCmd}"` : `"${startCmd}"`;
      console.log(`[NexusLaunchpad] Spawning hidden: ${inner} in ${cwd} (log: ${logFile})`);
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
  console.log(`[NexusLaunchpad] Spawning: ${cmdLine} in ${cwd}`);
  exec(cmdLine, { cwd, windowsHide: false }, (err) => {
    if (err) console.error(`[NexusLaunchpad] Failed to launch ${service.name}:`, err.message);
  });
  return { success: true, message: `Started ${service.name}` };
}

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
    const cmd = String(service.startCmd || '').trim();
    const batMatch = cmd.match(/([^\\/]+[\\/][^\\/]+\.(bat|cmd))["']?$/i);
    if (batMatch) {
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
    Promise.all(jobs).then((lists) => resolve([...new Set(lists.flat())]));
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
  await Promise.all(pids.map((pid) => taskkillOne(pid, false)));
  await new Promise((r) => setTimeout(r, 5000));
  let survivors = await pidsAlive(pids);
  let denied = false;
  if (survivors.length > 0) {
    const results = await Promise.all(survivors.map((pid) => taskkillOne(pid, true)));
    results.forEach((r) => { if (r.denied) denied = true; });
    survivors = await pidsAlive(pids);
  }
  const aliveSet = new Set(survivors.map(String));
  return { killed: pids.filter((p) => !aliveSet.has(String(p))), alive: survivors, denied };
}

async function stopService(service) {
  if (service.stopCmd) {
    const rawCwd = service.cwd || path.dirname(service.stopCmd);
    const cwd = expandEnv(rawCwd);
    const stopCmd = expandEnv(service.stopCmd);
    const cmdLine = `start "" /b /d "${cwd}" call "${stopCmd}"`;
    console.log(`[NexusLaunchpad] Running stop command for ${service.name}: ${cmdLine}`);
    exec(cmdLine, { cwd });
    return { success: true, message: `Executed stop script for ${service.name}` };
  }
  const ways = [];
  if (service.port) {
    const killed = await killPort(service.port);
    if (service.secondaryPort) await killPort(service.secondaryPort);
    if (killed) ways.push(`port ${service.port}`);
  }
  const win = await killPids(await findServicePids(service));
  if (win.killed.length > 0) ways.push('window');
  if (win.alive.length > 0) {
    const reason = win.denied
      ? `${service.name} refuses to stop (access denied — probably running as Administrator).`
      : `${service.name} still running after stop — close it manually.`;
    return { success: false, message: reason };
  }
  if (ways.length > 0) return { success: true, message: `Stopped ${service.name} (${ways.join(', ')})` };
  return { success: false, message: `No active process found for ${service.name}` };
}

async function stopRivalEngines(service, allServices) {
  if (!service || service.exclusive !== true || !Array.isArray(allServices)) return [];
  const stopped = [];
  for (const other of allServices) {
    if (!other || other.id === service.id || other.exclusive !== true) continue;
    let online = false;
    try { online = (await checkPort(other.port, '127.0.0.1', 500)).online; } catch { online = false; }
    if (!online) continue;
    try {
      const r = await stopService(other);
      if (r.success) stopped.push(other.name);
    } catch (e) { console.error(`[NexusLaunchpad] Failed to stop rival ${other.name}:`, e.message); }
  }
  return stopped;
}

function openFolder(service) {
  const targetDir = service.cwd || (service.startCmd ? path.dirname(service.startCmd) : null);
  if (!targetDir || !fs.existsSync(targetDir)) {
    return { success: false, message: 'Directory does not exist.' };
  }
  exec(`explorer.exe "${targetDir}"`);
  return { success: true, message: `Opened ${targetDir} in File Explorer` };
}

module.exports = {
  name: 'windows',
  killPort, startService, stopService, stopRivalEngines,
  isProcessRunning, findServicePids, openFolder, collectExeNames,
};
