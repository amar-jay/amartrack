# syntax=docker/dockerfile:1
# Reproducible multi-stage build for Amartrack Studio.
#
# Stages are split so the expensive native engine build depends only on the
# engine sources and third-party code. Editing server/ or web/ reuses the cached
# engine layer instead of recompiling JUCE and Tracktion Engine.

ARG UBUNTU=ubuntu:26.04

# --- Native Tracktion Engine backend ----------------------------------------
FROM ${UBUNTU} AS engine
ARG JOBS=6
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential cmake ninja-build pkg-config git ca-certificates \
    libfreetype-dev libfontconfig1-dev libpng-dev libgl-dev \
    libx11-dev libxcomposite-dev libxcursor-dev libxext-dev libxinerama-dev \
    libxrandr-dev libxrender-dev \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY CMakeLists.txt ./
COPY third_party ./third_party
COPY engine ./engine
RUN cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release && \
    cmake --build build --parallel ${JOBS}

# --- Node server, CLI/SDK, and web studio ------------------------------------
FROM ${UBUNTU} AS node
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    nodejs npm ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY server/package.json server/package-lock.json ./server/
RUN npm --prefix server ci --no-audit --no-fund
COPY web/package.json web/package-lock.json ./web/
RUN npm --prefix web ci --no-audit --no-fund
COPY server ./server
RUN npm --prefix server run build && npm --prefix server prune --omit=dev --no-audit --no-fund
COPY web ./web
RUN npm --prefix web run build

# --- Slim runtime ------------------------------------------------------------
FROM ${UBUNTU} AS runtime
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates libfontconfig1 libfreetype6 libpng16-16t64 nodejs \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=engine /src/build/engine/amartrack-engine_artefacts/Release/amartrack-engine /app/build/engine/amartrack-engine_artefacts/Release/amartrack-engine
COPY --from=node /src/server/package.json /app/server/package.json
COPY --from=node /src/server/node_modules /app/server/node_modules
COPY --from=node /src/server/dist /app/server/dist
COPY --from=node /src/web/dist /app/web/dist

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
