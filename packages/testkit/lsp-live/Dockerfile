# The image `pnpm lsp:live` checks Harness Forge's language-server client in: real servers from npm, nothing of the host.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
RUN npm install -g typescript-language-server@4 typescript@5 pyright@1 && npm cache clean --force
