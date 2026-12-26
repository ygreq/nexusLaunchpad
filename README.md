# <img src="public/brand/nexus-launcher-app-icon.svg" width="36" height="36" align="absmiddle" alt="Nexus Launcher" /> Nexus Launcher
### Unified Workstation & Homelab Command Center

**Nexus Launcher** is an open-source, ultra-fast, single-engine dashboard and service manager. It provides a centralized command center to control, monitor, organize, and launch your applications across both **Windows desktop workstations** and **Docker homelab infrastructure**.

![Nexus Launcher Dashboard](assets/screenshot.png)
<img width="1736" height="1195" alt="image" src="https://github.com/user-attachments/assets/0ed340a8-05f0-41fd-a8a0-24955fa10690" />

---

## ⚡ One Unified Engine, Two Deployments

Nexus Launcher auto-detects its environment via the `NEXUSHUB_PROVIDER` switch (`windows` or `docker`):

| Environment | Purpose | Core Capabilities |
| :--- | :--- | :--- |
| **Windows Workstation** (`localhost:3333`) | Local custom apps, AI models, developer tools | Launches `.bat` files, Python scripts, CLI tools, and background Node daemons; monitors ports; system tray companion. |
| **Docker Homelab / OMV** (`0.0.0.0:3334`) | Server infrastructure, NAS & IoT services | Direct `/var/run/docker.sock` integration; start/stop/restart containers; live container logs; HA add-on links. |

---

## 🌟 Key Features

### 🎛️ Full Interface Customization & In-Browser Editing
- **Individual App Editing**: Edit any service card individually — click the sliders icon (`🎚️`) on any card's action bar to open the full Edit Modal to update name, category, description, ports, URLs, commands, working directory, logos, tags, and runtime flags (`hidden`, `autoOpen`, `exclusive`).
- **Quick Inline Description Editing**: Click directly on any app card's description (or the `+ Add description...` placeholder if empty) to edit and save descriptions inline with instant auto-save and zero page reloads.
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

1. **Desktop Application Launch**:
   Launch `NexusLauncher.exe` (or `start_tray.bat`). It runs as a true native Windows desktop application with an embedded WebView2 runtime, custom window controls, taskbar pinning support, and an integrated system tray companion.
2. **Terminal Launch**:
   ```cmd
   cd C:\path\to\nexusLaunchpad
   node server.js
   ```
3. **URL**: `http://localhost:3333`

---

## 🐳 Homelab Deployment (Docker Compose)

Nexus Launcher builds directly from GitHub on OMV or Linux servers:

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

Nexus Launcher supports rich YAML configurations (`config.yaml` for workstation, `config.omv.yaml` for Docker):

```yaml
title: Nexus Launcher
subtitle: Homelab Command Center
node: "OMV Server (Docker · Homelab)"
port: 3334
categories:
  - id: media
    name: Media & Entertainment
    icon: film
    description: Movies, TV, photos, and streaming stacks
services:
  - id: jellyfin
    name: Jellyfin
    category: media
    provider: docker
    container: jellyfin
    stack: jellyfin
    icon: film
    logo: "https://cdn.jsdelivr.net/gh/selfhst/icons/png/jellyfin.png"
    projectUrl: "https://jellyfin.org"
    description: Movies, TV & live media streaming
    port: 8096
    url: http://localhost:8096
    tags: [media, movies, streaming, Port 8096]
```

### ⚙️ Service Directives & Options Reference

Each entry in the `services:` list accepts the following configuration properties:

| Directive | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `id` | `string` | *(required)* | Unique identifier for the service (used in API routes for start/stop and drag-and-drop). |
| `name` | `string` | *(required)* | Display name shown on the card in the UI. |
| `category` | `string` | *(required)* | ID of the category/tab the card belongs to (defined in the `categories:` section). |
| `description` | `string` | `""` | Short description of the application's role shown on the card. |
| `subtitle` | `string` | `null` | Optional custom subtitle below the title (overrides default port/type label). |
| `icon` | `string` | `"box"` | [Lucide Icons](https://lucide.dev/icons/) icon name (e.g. `book-open`, `cpu`, `film`) or FontAwesome class (`fa-solid fa-...`). |
| `logo` | `string` | `null` | Path to a local logo (`/logos/calibrecompanion.png`) or external URL to an SVG/PNG icon. |
| `projectUrl` | `string` | `null` | URL to the project's official repository or documentation (adds a `🌐` quick-link icon on the card). |
| `port` | `number` | `null` | Primary TCP port monitored via socket ping for live status verification (`Online` vs `Stopped`). |
| `secondaryPort`| `number` | `null` | Optional secondary TCP port monitored by health checks. |
| `url` | `string` | `null` | Web address of the service (e.g. `http://localhost:8000`), used for quick web launch from the UI. |
| `autoOpen` | `boolean` | `true` | **Automatic Browser Launch**: If `true` (and `url` is defined), NexusLauncher automatically opens the URL in the system's default browser once the service becomes online. Set to `false` for standalone desktop apps that manage their own windows (e.g. CalibreCompanion, AudiobookConverter) or background CLI workers without a web interface. |
| `startCmd` | `string` | `null` | Launch command executed on Windows (e.g. `.bat` script, executable, `python script.py`, `npm start`). |
| `stopCmd` | `string` | `null` | Custom termination command. If omitted, shutdown is handled automatically via port release or `killNames`. |
| `cwd` | `string` | `null` | Working directory (*Current Working Directory*) from which the process is launched. Supports Windows environment variables (e.g. `%LOCALAPPDATA%`, `%USERPROFILE%`). |
| `hidden` | `boolean` | `false` | If `true`, the process runs silently in the background without opening a visible CMD window. |
| `exclusive` | `boolean` | `false` | Exclusive runtime mode for heavy resource consumers (VRAM/RAM - e.g. ComfyUI, Ollama, LM Studio). When started, automatically stops any other running services tagged with `exclusive: true`. |
| `killNames` | `array` | `[]` | List of process executable names (e.g. `[ollama.exe]`) to terminate when the Stop command is issued. |
| `tags` | `array` | `[]` | List of tags for fast filtering and searching via the `/` hotkey (e.g. `[Calibre, DAM, Port 8000]`). |
| `provider` | `string` | `"windows"`| Runtime provider: `"windows"` (default for desktop) or `"docker"` (for homelab/OMV servers). |
| `container` | `string` | `null` | Target Docker container name (used only when `provider: docker`). |
| `stack` | `string` | `null` | Associated Docker Compose stack name (used only when `provider: docker`). |

---

## ☕ Support

☕ **Free to use, but not free to maintain. Sponsorship helps keep the project healthy and growing:**

<p>
  <a href="https://www.buymeacoffee.com/ygreq" target="_blank">
    <img src="https://img.shields.io/badge/Buy%20Me%20A%20Coffee-ffdd00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black" height="44" alt="Buy Me A Coffee" />
  </a>
  &nbsp;
  <a href="https://paypal.me/ygreqro" target="_blank">
    <img src="https://img.shields.io/badge/PayPal-00457C?style=for-the-badge&logo=paypal&logoColor=white" height="44" alt="PayPal" />
  </a>
  &nbsp;
  <a href="https://revolut.me/ygreqro" target="_blank">
    <img src="https://img.shields.io/badge/Revolut-191C1F?style=for-the-badge&logo=revolut&logoColor=white" height="44" alt="Revolut" />
  </a>
</p>

Direct links: [buymeacoffee.com/ygreq](https://www.buymeacoffee.com/ygreq) | [paypal.me/ygreqro](https://paypal.me/ygreqro) | [revolut.me/ygreqro](https://revolut.me/ygreqro)
