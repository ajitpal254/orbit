# Orbit on Render — Docker build.
#
# Dashboard: Render → Orbit service → Settings → Environment → Docker,
# Dockerfile path ./Dockerfile. Env vars carry over unchanged.

# Node 24 to match the engines field in package.json.
FROM node:24-slim

ENV NODE_ENV=production

WORKDIR /app

# Install production deps first (layer cache). Dev deps (playwright,
# mongodb-memory-server) are omitted — tests never run in the image.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Runtime code + the committed built frontend (Render never builds
# the frontend; public/ is committed). scripts/ is included so the
# resend-verification runbook still works from Render Shell.
COPY server.js ./
COPY lib ./lib
COPY routes ./routes
COPY models ./models
COPY middleware ./middleware
COPY scripts ./scripts
COPY public ./public

# Run as the unprivileged node user. Render routes traffic to $PORT
# (the app reads process.env.PORT, default 3000); EXPOSE only
# documents the default.
USER node
EXPOSE 3000
CMD ["node", "server.js"]
