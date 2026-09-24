/**
 * NexusLaunchpad shared engine — lib/config.js
 * Single config loader used by BOTH desktop + docker providers.
 *
 * Resolution order:
 *  1. NEXUSLAUNCHPAD_CONFIG / NEXUSHUB_CONFIG env var (absolute path) — used by OMV container
 *  2. NEXUSLAUNCHPAD_PROVIDER / NEXUSHUB_PROVIDER=docker -> config.omv.yaml (OMV 53-stack config)
 *  3. config.yaml / config.yml / config.json (desktop default)
 */
const fs = require('fs');
const path = require('path');

let YAML = null;
try { YAML = require('yaml'); } catch {}

const ROOT = path.join(__dirname, '..');
const CANDIDATES = {
  env: process.env.NEXUSLAUNCHPAD_CONFIG || process.env.NEXUSHUB_CONFIG || null,
  omv: path.join(ROOT, 'config.omv.yaml'),
  yaml: path.join(ROOT, 'config.yaml'),
  yml: path.join(ROOT, 'config.yml'),
  example: path.join(ROOT, 'config.example.yaml'),
  json: path.join(ROOT, 'config.json'),
};

function provider() {
  return (process.env.NEXUSLAUNCHPAD_PROVIDER || process.env.NEXUSHUB_PROVIDER || 'windows').toLowerCase();
}

function getConfigFile() {
  if (CANDIDATES.env && fs.existsSync(CANDIDATES.env)) {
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
    console.error('[NexusLaunchpad] Error reading config file:', err.message);
    return { categories: [], services: [] };
  }
}

function saveConfig(config) {
  try {
    const { path: cfgPath, isYaml } = getConfigFile();
    if (isYaml) {
      if (!YAML) throw new Error('yaml dep missing (npm i yaml)');
      fs.writeFileSync(cfgPath, YAML.stringify(config), 'utf8');
    } else {
      fs.writeFileSync(cfgPath, JSON.stringify(config, null, 2), 'utf8');
    }
    return true;
  } catch (err) {
    console.error('[NexusLaunchpad] Error writing config file:', err.message);
    return false;
  }
}

module.exports = { ROOT, provider, getConfigFile, loadConfig, saveConfig };
