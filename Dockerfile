ARG IMAGE
FROM ${IMAGE}
# The base image's CA stores are only as current as its last release; Java keeps its own.
RUN --mount=type=bind,source=assets/distrust-emsign.sh,target=/tmp/distrust-emsign.sh \
 apt-get update && apt-get install -y --no-install-recommends --only-upgrade ca-certificates && apt-get install -y --no-install-recommends iptables && rm -rf /var/lib/apt/lists/* \
 && ! grep -q MIICTjCCAdOgAwIBAgIKPPYHqWhwDtqLhDAKBggqhkjOPQQDAzBr /etc/ssl/certs/ca-certificates.crt \
 && bash /tmp/distrust-emsign.sh "$JAVA_HOME"
