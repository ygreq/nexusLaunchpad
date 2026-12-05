/**
 * NexusLauncher shared engine - lib/config.js
 * Single config loader used by BOTH desktop + docker providers.
 *
 * Resolution order:
 *  1. NEXUSLAUNCHER_CONFIG / NEXUSLAUNCHPAD_CONFIG / NEXUSHUB_CONFIG env var (absolute path) - used by OMV container
 *  2. NEXUSLAUNCHER_PROVIDER / NEXUSLAUNCHPAD_PROVIDER / NEXUSHUB_PROVIDER=docker -> config.omv.yaml (OMV 53-stack config)
 *  3. config.yaml / config.yml / config.json (desktop default)
 */
const fs = require('fs');
const path = require('path');

let YAML = null;
try { YAML = require('yaml'); } catch {}

const ROOT = path.join(__dirname, '..');
const CANDIDATES = {
  env: process.env.NEXUSLAUNCHER_CONFIG || process.env.NEXUSLAUNCHPAD_CONFIG || process.env.NEXUSHUB_CONFIG || null,
  backup: process.env.NEXUSLAUNCHER_CONFIG_BACKUP || process.env.NEXUSLAUNCHPAD_CONFIG_BACKUP || process.env.NEXUSHUB_CONFIG_BACKUP || null,
  omv: path.join(ROOT, 'config.omv.yaml'),
  yaml: path.join(ROOT, 'config.yaml'),
  yml: path.join(ROOT, 'config.yml'),
  example: path.join(ROOT, 'config.example.yaml'),
  json: path.join(ROOT, 'config.json'),
};

function provider() {
  return (process.env.NEXUSLAUNCHER_PROVIDER || process.env.NEXUSLAUNCHPAD_PROVIDER || process.env.NEXUSHUB_PROVIDER || 'windows').toLowerCase();
}

/**
 * An explicitly-configured NEXUSLAUNCHER_CONFIG is authoritative and must never be
 * silently ignored. Previously this only won if the file already existed, so a missing
 * or broken bind-mount made every save land in the image-baked config inside the
 * container's writable layer — silently lost on the next rebuild.
 */
function ensureEnvConfig() {
  const dir = path.dirname(CANDIDATES.env);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    console.log('[NexusLauncher] Created config dir:', dir);
  }
  if (fs.existsSync(CANDIDATES.env)) return;
  if (fs.existsSync(CANDIDATES.omv)) {
    fs.copyFileSync(CANDIDATES.omv, CANDIDATES.env);
    console.log('[NexusLauncher] Seeded config from baked default:', CANDIDATES.env);
  } else {
    fs.writeFileSync(CANDIDATES.env, 'categories: []\nservices: []\n', 'utf8');
    console.log('[NexusLauncher] No default found, created empty config:', CANDIDATES.env);
  }
}

function getConfigFile() {
  if (CANDIDATES.env) {
    // Best-effort: on failure we still return the configured path so callers fail
    // loudly on write instead of quietly persisting to a throwaway path.
    try {
      ensureEnvConfig();
    } catch (err) {
      console.error('[NexusLauncher] Could not prepare configured config path:', err.message);
    }
    return { path: CANDIDATES.env, isYaml: !CANDIDATES.env.endsWith('.json') };
  }
  if (provider() === 'docker' && fs.existsSync(CANDIDATES.omv)) {
    return { path: CANDIDATES.omv, isYaml: true };
  }
  if (fs.existsSync(CANDIDATES.yaml)) return { path: CANDIDATES.yaml, isYaml: true };
  if (fs.existsSync(CANDIDATES.yml)) return { path: CANDIDATES.yml, isYaml: true };
  if (fs.existsSync(CANDIDATES.example)) {
    try {
      fs.copyFileSync(CANDIDATES.example, CANDIDATES.yaml);
      return { path: CANDIDATES.yaml, isYaml: true };
    } catch {}
  }
  return { path: CANDIDATES.json, isYaml: false };
}

function loadConfig() {
  try {
    const { path: cfgPath, isYaml } = getConfigFile();
    const raw = fs.readFileSync(cfgPath, 'utf8');
    if (isYaml) {
      if (!YAML) throw new Error('yaml dep missing (npm i yaml)');
      return YAML.parse(raw);
    }
    return JSON.parse(raw);
  } catch (err) {
    console.error('[NexusLauncher] Error reading config file:', err.message);
    return { categories: [], services: [] };
  }
}

/**
 * Mirror the live config to NEXUSLAUNCHER_CONFIG_BACKUP (a directory). The live file
 * lives in the omv_docker repo, which gets renamed, synced and restored; this copy is
 * what survives. Best-effort — never let backup trouble fail a real save.
 */
function mirrorBackup(cfgPath) {
  const dir = CANDIDATES.backup;
  if (!dir || dir === path.dirname(cfgPath)) return;
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, path.basename(cfgPath));
    if (path.resolve(dest) === path.resolve(cfgPath)) return;
    fs.copyFileSync(cfgPath, dest);
  } catch (err) {
    console.error('[NexusLauncher] Config backup mirror failed:', err.message);
  }
}

/**
 * Write via temp file + rename so an interrupted save can never leave a truncated
 * or half-written config behind. rename() is atomic within a filesystem.
 */
function writeConfigFile(cfgPath, content) {
  const tmp = cfgPath + '.tmp';
  fs.writeFileSync(tmp, content, 'utf8');
  try {
    fs.renameSync(tmp, cfgPath);
  } catch (err) {
    // Single-file Docker bind mounts (e.g. ./config.omv.yaml:/app/config.omv.yaml)
    // cannot have their mountpoint inode replaced via rename(), returning EBUSY/EXDEV.
    if (err.code === 'EBUSY' || err.code === 'EXDEV' || err.code === 'EPERM') {
      fs.writeFileSync(cfgPath, content, 'utf8');
      try { fs.unlinkSync(tmp); } catch (_) {}
    } else {
      throw err;
    }
  }
  mirrorBackup(cfgPath);
}

function saveConfig(config) {
  try {
    const { path: cfgPath, isYaml } = getConfigFile();
    if (isYaml) {
      if (!YAML) throw new Error('yaml dep missing (npm i yaml)');
      writeConfigFile(cfgPath, YAML.stringify(config));
    } else {
      writeConfigFile(cfgPath, JSON.stringify(config, null, 2));
    }
    return true;
  } catch (err) {
    console.error('[NexusLauncher] Error writing config file:', err.message);
    return false;
  }
}

module.exports = { ROOT, provider, getConfigFile, loadConfig, saveConfig, writeConfigFile };
