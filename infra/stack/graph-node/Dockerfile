FROM graphprotocol/graph-node:v0.45.0@sha256:b0436347fb24f9ae45b6d3959cac97bf60b3238ad1633a875c118ff86a07a0d3
COPY graph-node.toml /etc/graph-node.toml
COPY --chmod=755 entrypoint.sh /usr/local/bin/entrypoint.sh
COPY --chmod=755 filebase-answers.sh /usr/local/bin/filebase-answers
# Also used by graphman, inside this container
ENV GRAPH_NODE_CONFIG=/tmp/graph-node.toml
USER 1000:1000
ENTRYPOINT ["entrypoint.sh"]
CMD []
