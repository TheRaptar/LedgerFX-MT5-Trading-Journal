FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl jq age tar gzip ca-certificates python3 python3-pip python3-venv \
 && python3 -m venv /opt/oci && /opt/oci/bin/pip install --no-cache-dir oci-cli \
 && ln -s /opt/oci/bin/oci /usr/local/bin/oci && rm -rf /var/lib/apt/lists/*
COPY backup.sh restore.sh loop.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/*.sh && mkdir -p /work
ENTRYPOINT ["/usr/local/bin/loop.sh"]
