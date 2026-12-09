# Disposable stand-in for a managed server: Ubuntu LTS with systemd and SSH.
# Development and tests only. Real managed servers are never containers.
FROM ubuntu:noble-20261120.1

RUN apt-get update \
 && apt-get install -y --no-install-recommends systemd systemd-sysv openssh-server sudo python3 curl \
 && rm -rf /var/lib/apt/lists/*

# The management user Zillsh connects as: the image's own `ubuntu` user, as on Ubuntu
# cloud servers, with passwordless sudo and key-only login. Not `zill`: its private
# group would clash with the instances' shared group of that name.
RUN echo 'ubuntu ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/ubuntu \
 && chmod 0440 /etc/sudoers.d/ubuntu \
 && install -d -m 0700 -o ubuntu -g ubuntu /home/ubuntu/.ssh

# The host key and the dev key come from the keys volume (the keys service in
# compose.dev.yml). Keys added to ~/.ssh/authorized_keys work too, as on a real server.
RUN printf '%s\n' \
      'HostKey /keys/ssh_host_ed25519_key' \
      'AuthorizedKeysFile /keys/authorized_keys .ssh/authorized_keys' \
      'PasswordAuthentication no' \
      'PermitRootLogin no' \
    > /etc/ssh/sshd_config.d/zill.conf

STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
