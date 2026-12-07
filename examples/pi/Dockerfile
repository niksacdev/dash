FROM python:3.13-alpine@sha256:9ef1a599f863231c3d91e941389bfdc4a2d6070557243d54df1a4e57015b960e AS register
COPY hermes/packet-register/__init__.py /source.py
# Produce the sample's public tool results from the same source as the Hermes owner.
COPY pi/export-register.py /export-register.py
RUN python /export-register.py /source.py > /register.json

FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
WORKDIR /opt/packet-agent
ARG NPM_REGISTRY=https://registry.npmjs.org
COPY pi/package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund --registry="$NPM_REGISTRY"
COPY pi/*.ts pi/packet-review-*.md pi/payables-reviewer.md pi/ledger-specialist.md pi/finance-ledger.json pi/Dockerfile pi/tsconfig.json ./
COPY --from=register /register.json ./
RUN npm run typecheck && npm test && npm prune --omit=dev --ignore-scripts --no-audit --no-fund --registry="$NPM_REGISTRY"

FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
WORKDIR /opt/packet-agent
COPY --from=build /opt/packet-agent/node_modules ./node_modules
COPY --from=build /opt/packet-agent/register.json ./
COPY pi/package*.json pi/agent.ts pi/public-text.ts pi/owner.ts pi/owner-store.ts pi/owner-projection.ts pi/owner-reasoning.ts pi/finance-agent.ts pi/finance-receipt.ts pi/position-study.ts pi/payables-reviewer.md pi/ledger-specialist.md pi/finance-ledger.json pi/packet-review-*.md pi/Dockerfile ./
RUN install -d -m 0700 -o node -g node /var/lib/packet-agent
USER node
EXPOSE 8642
CMD ["node","owner.ts"]
