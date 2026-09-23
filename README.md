# 🚀 Nexus Launchpad
### Unified Workstation & Homelab Command Center

**Nexus Launchpad** is an open-source, ultra-fast, single-engine dashboard and service manager. It provides a centralized command center to control, monitor, organize, and launch your applications across both **Windows desktop workstations** and **Docker homelab infrastructure**.

---

## ⚡ One Unified Engine, Two Deployments

Nexus Launchpad auto-detects its environment via the `NEXUSHUB_PROVIDER` switch (`windows` or `docker`):

| Environment | Purpose | Core Capabilities |
| :--- | :--- | :--- |
| **Windows Workstation** (`localhost:3333`) | Local custom apps, AI models, developer tools | Launches `.bat` files, Python scripts, CLI tools, and background Node daemons; monitors ports; system tray companion. |
| **Docker Homelab / OMV** (`0.0.0.0:3334`) | Server infrastructure, NAS & IoT services | Direct `/var/run/docker.sock` integration; start/stop/restart containers; live container logs; HA add-on links. |

---

## 🌟 Key Features

### 🎛️ Full Interface Customization & In-Browser Editing
- **Add Tabs Directly from the UI**: Click the `+` button in the tabs bar to create new categories on the fly with custom Lucide icons.
- **Drag & Drop Organization**: Easily drag and drop service cards between categories or drag tabs to reorder navigation in real-time.
- **In-Place Editing**: Rename services and manage categories directly with one click.
- **In-Browser YAML Editor**: An edge-to-edge resizable editor (`96vw`/`94vh`) featuring fullscreen mode (`⤢`), font scaling (`A-`/`A+`), 2-space tab indent, syntax checking, and `Ctrl+S` instant save.

### 🏷️ Rich Service Cards & Upstream Project Links
- **Upstream Project Links**: Dedicated quick link icon (`🌐`) pointing directly to the official project repository or documentation (e.g. Lidarr, Jellyfin, Immich, Calibre).
- **Quick Web Launch**: Click on any service logo or title to open the application in a new browser tab.
- **Custom Tags**: Tag services by technology, hardware (`RTX 4070`, `RPi 5`), port, or role for instant fuzzy search.
- **Home Assistant & Add-On Integration**: Native support for smart home services and HA ingress add-ons (e.g. Grocy).

### 📡 Live Telemetry & Control
- **Non-Blocking Telemetry**: Live TCP socket checks report status (`Online · 3ms` vs `Stopped`) with automatic polling.
- **Instant Console & Logs**: View real-time container logs on Docker or capture console output on Windows.
- **Fuzzy Search Hotkey**: Press `/` anywhere to immediately filter across all services, ports, and tags.
- **Zero Heavy Dependencies**: Lightweight backend powered by the Node.js standard library.

---

## 🖥️ Workstation Quick Launch (Windows)

1. **System Tray Launch**:
   Run `start_tray.bat` or launch `NexusLaunchpad.exe` (or `NexusHub.exe`). It nests in your Windows system tray with quick-access controls and launches in your preferred browser (Brave, Chrome, or optimized Edge).
2. **Terminal Launch**:
   ```cmd
   cd C:\path\to\nexusLaunchpad
   node server.js
   ```
3. **URL**: `http://localhost:3333`

---

## 🐳 Homelab Deployment (Docker Compose)

Nexus Launchpad builds directly from GitHub on OMV or Linux servers:

```yaml
services:
  nexushub:
    build:
      context: https://github.com/ygreq/nexusLaunchpad.git#main
      dockerfile: Dockerfile
    container_name: nexushub
    restart: unless-stopped
    ports:
      - "3334:3334"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - /compose:/compose:ro
    environment:
      - NEXUSHUB_PROVIDER=docker
      - NEXUSHUB_CONFIG=/app/config.omv.yaml
```

```bash
docker compose up -d --build
```
- **URL**: `http://<server-ip>:3334`

---

## 📁 Configuration File Structure

Nexus Launchpad supports rich YAML configurations (`config.yaml` for workstation, `config.omv.yaml` for Docker):

```yaml
title: Nexus Launchpad
subtitle: Workstation Command Center
node: "Workstation (GPU · 64GB)"
port: 3333
categories:
  - id: workspace
    name: Tools & Productivity
    icon: layout-grid
    description: Daily driver development tools and dashboards
services:
  - id: calibrecompanion
    name: CalibreCompanion
    category: workspace
    icon: book-open
    logo: /logos/calibrecompanion.png
    projectUrl: "https://github.com/ygreq/nexusLaunchpad"
    description: DAM & asset companion for 3D models, textures, comics & books
    port: 8000
    url: http://localhost:8000
    startCmd: C:\Apps\CalibreCompanion\LaunchCalibreCompanion.bat
    cwd: C:\Apps\CalibreCompanion
    tags: [Calibre, DAM, Port 8000]
```

---

## ☕ Support

If you find this project useful and would like to buy me a coffee:

[![Buy Me a Coffee](https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png)](https://buymeacoffee.com/ygreq)

Direct link: [buymeacoffee.com/ygreq](https://buymeacoffee.com/ygreq)
