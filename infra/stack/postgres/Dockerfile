FROM postgres:18.7@sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc
COPY --chmod=755 init.sh /docker-entrypoint-initdb.d/init.sh
# graph-node wants UTF8 and the locale C
ENV POSTGRES_INITDB_ARGS="--encoding=UTF8 --locale=C --auth-local=peer --auth-host=scram-sha-256"
USER postgres
# Sized for 256 MB of memory. Leave synchronous_commit on: if only the database crashes, graph-node goes on with the next
# block and never reads the lost ones again.
CMD ["postgres", "-c", "shared_buffers=64MB", "-c", "max_connections=40", "-c", "maintenance_work_mem=32MB", \
     "-c", "max_parallel_workers_per_gather=0", "-c", "max_wal_size=512MB", "-c", "wal_level=minimal", \
     "-c", "max_wal_senders=0"]
