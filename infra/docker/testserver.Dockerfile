# Disposable stand-in for a managed server: Ubuntu LTS with systemd and SSH.
# Development and tests only. Real managed servers are never containers.
FROM ubuntu:noble-20261120.1

RUN apt-get update \
 && apt-get install -y --no-install-recommends systemd systemd-sysv openssh-server sudo python3 \
 && rm -rf /var/lib/apt/lists/*

# The management user Zill connects as: passwordless sudo, key-only login.
RUN useradd --create-home --shell /bin/bash zill \
 && echo 'zill ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/zill \
 && chmod 0440 /etc/sudoers.d/zill

# Host key and authorized key come from the keys volume (the keys service in compose.dev.yml).
RUN printf '%s\n' \
      'HostKey /keys/ssh_host_ed25519_key' \
      'AuthorizedKeysFile /keys/authorized_keys' \
      'PasswordAuthentication no' \
      'PermitRootLogin no' \
    > /etc/ssh/sshd_config.d/zill.conf

STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
