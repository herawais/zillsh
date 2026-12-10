# The installer test (T-051): the test server's Ubuntu with systemd, 24.04 or
# 26.04 as ZILL_TESTSERVER_UBUNTU chooses, where install.sh installs Docker, Nginx
# and Zillsh as on a new server. Development only, run privileged by
# infra/docker/installer-test.sh: never in production.
FROM testserver

# What a real Ubuntu server has and the minimal image lacks: ip and ss.
RUN apt-get update \
 && apt-get install -y --no-install-recommends iproute2 \
 && rm -rf /var/lib/apt/lists/*

# No SSH here: the test drives the container with docker compose exec.
RUN systemctl mask ssh.service ssh.socket

# install.sh clones from the repository mounted at /src, which belongs to the
# host's user: let git read it.
RUN printf '[safe]\n\tdirectory = /src\n' > /etc/gitconfig
