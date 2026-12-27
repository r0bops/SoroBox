FROM docker:28-cli AS dockercli
FROM node:24
COPY --from=dockercli /usr/local/bin/docker /usr/local/bin/docker
RUN apt-get update && apt-get install -y --no-install-recommends \
    pkg-config libdbus-1-dev libudev-dev ca-certificates curl git build-essential \
    && rm -rf /var/lib/apt/lists/*
ENV PATH="/root/.cargo/bin:${PATH}" CARGO_BUILD_JOBS=3
RUN curl --proto '=https' --tlsv1.2 -fsSL https://sh.rustup.rs -o /tmp/rustup.sh \
    && sh /tmp/rustup.sh -y --profile minimal --default-toolchain 1.95.0 --target wasm32v1-none \
    && rm /tmp/rustup.sh
# Upstream v26.1.0 release asset digests, checked before extraction.
RUN set -eu; arch=$(uname -m); case "$arch" in \
    x86_64) digest=e18d5a7629102e1ccc07241acbcbebfc05b1c02476ce7d3204ba2d7418be5c0c ;; \
    aarch64) digest=5cd2577d296509f05cfd96e9b3e9d8da70967aafd4063bae4da1e01e0132aacc ;; \
    *) exit 1 ;; esac; \
    curl -fsSL --retry 3 "https://github.com/stellar/stellar-cli/releases/download/v26.1.0/stellar-cli-26.1.0-$arch-unknown-linux-gnu.tar.gz" -o /tmp/stellar.tar.gz; \
    echo "$digest  /tmp/stellar.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/stellar.tar.gz -C /usr/local/bin stellar; rm /tmp/stellar.tar.gz; stellar --version
WORKDIR /opt/sorobox
COPY package*.json ./
RUN npm ci
COPY ops/fork.pin ops/
COPY ops/fork/ ops/fork/
COPY ops/fork30/ ops/fork30/
COPY ops/setup-fork.sh ops/setup-playground.sh ops/
RUN --mount=type=cache,target=/root/.cargo/registry \
    bash ops/setup-fork.sh && bash ops/setup-playground.sh && \
    rm -rf .cache/*/target/debug/build .cache/*/target/debug/deps .cache/*/target/debug/incremental
COPY contracts/ contracts/
COPY ops/setup-fixture.sh ops/make-incompatible.mjs ops/fixtures-prepare.mjs ops/
COPY docs/stage-3/fixtures.json docs/stage-3/
RUN --mount=type=cache,target=/root/.cargo/registry \
    bash ops/setup-fixture.sh && npm run fixtures:compatibility && rm -rf contracts/target
COPY . .
RUN npm run build
EXPOSE 5191
CMD ["node", "ops/compose-server.mjs"]
