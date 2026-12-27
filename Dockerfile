# Full multi-stage reproducible build for Amartrack Studio (Tracktion Engine + Server + Web UI)
FROM ubuntu:26.04 AS builder

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential cmake ninja-build pkg-config git ca-certificates curl \
    libfreetype-dev libfontconfig1-dev libpng-dev \
    nodejs npm \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /src
COPY CMakeLists.txt package.json ./
COPY engine ./engine
COPY third_party ./third_party
COPY server ./server
COPY web ./web

# 1. Build C++20 Tracktion Engine backend
RUN cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release && \
    cmake --build build --parallel 6

# 2. Build TypeScript orchestration + MCP server
RUN npm --prefix server ci --no-audit --no-fund || npm --prefix server install --no-audit --no-fund && \
    npm --prefix server run build

# 3. Build React + Vite + WebAudio Studio UI
RUN npm --prefix web ci --no-audit --no-fund || npm --prefix web install --no-audit --no-fund && \
    npm --prefix web run build

# Slim production runtime image
FROM ubuntu:26.04 AS runtime

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates libfontconfig1 libfreetype6 libpng16-16t64 nodejs \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=builder /src/build/engine/amartrack-engine_artefacts/Release/amartrack-engine /app/build/engine/amartrack-engine_artefacts/Release/amartrack-engine
COPY --from=builder /src/server/package.json /app/server/package.json
COPY --from=builder /src/server/dist /app/server/dist
COPY --from=builder /src/server/node_modules /app/server/node_modules
COPY --from=builder /src/web/dist /app/web/dist

ENV AMARTRACK_SERVER_HOST=0.0.0.0
ENV AMARTRACK_SERVER_PORT=48090
ENV AMARTRACK_ENGINE_HOST=0.0.0.0
ENV AMARTRACK_ENGINE_PORT=48080
ENV AMARTRACK_WORKSPACE=/app/.amartrack

EXPOSE 48090 48080
VOLUME ["/app/.amartrack"]

HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:48090/api/engine/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "/app/server/dist/index.js"]
