# ==============================================================================
# Nexus Hub — Docker Container Image
# Multi-platform: amd64 / arm64
# Single-engine: Node.js 22 Alpine (Zero native dependencies, pure stdlib + yaml)
# ==============================================================================
FROM node:22-alpine

WORKDIR /app

# Install dependencies
COPY package*.json ./
RUN npm install --omit=dev && npm cache clean --force

# Copy application source code
COPY server.js ./
COPY lib/ ./lib/
COPY adapters/ ./adapters/
COPY public/ ./public/
# Default config (empty); mount your own config.omv.yaml over it
COPY config.example.yaml ./config.omv.yaml

# Default environment configuration for Docker / OMV
ENV NODE_ENV=production \
    PORT=3334 \
    NEXUSHUB_PROVIDER=docker \
    NEXUSHUB_CONFIG=/app/config.omv.yaml \
    DOCKER_SOCK=/var/run/docker.sock \
    COMPOSE_DIR=/compose

# Expose internal HTTP port
EXPOSE 3334

# Start server
CMD ["node", "server.js"]
