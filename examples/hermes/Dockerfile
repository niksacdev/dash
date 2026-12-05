# The release tag identifies the upstream source used by the native sample.
FROM nousresearch/hermes-agent:v0.23.3@sha256:3e9fe4c6ef36490f43aa0d0d80f9df64e9c92a576eee3042f1a97c8813c05355
WORKDIR /opt/packet-agent
COPY Dockerfile serve.ts tool-scope.ts release.ts owner.ts packet-evidence.ts packet-review-v*.md ./
COPY packet-register/ ./packet-register/
RUN install -d -m 0700 -o 10001 -g 10001 /var/lib/packet-agent
USER 10001:10001
ENTRYPOINT ["/usr/local/bin/node", "serve.ts"]
