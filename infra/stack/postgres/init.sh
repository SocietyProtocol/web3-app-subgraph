#!/bin/bash
# Runs once, on an empty disk. graph-node's own role is no superuser, so what only a superuser may do happens here:
# the extensions, and the right to use postgres_fdw. Afterwards the superuser has no password and can't sign in
# over the network.
set -euo pipefail
psql --set ON_ERROR_STOP=1 --set password="$POSTGRES_PASSWORD" <<'SQL'
create role graph login password :'password';
create database graph owner graph;
\connect graph
create extension pg_trgm;
create extension btree_gist;
create extension postgres_fdw;
create extension pg_stat_statements;
grant usage on foreign data wrapper postgres_fdw to graph;
alter role postgres password null;
SQL
