# Disposable stand-in for a managed server: Ubuntu LTS with systemd and SSH.
# Development and tests only. Real managed servers are never containers.
# The release is a dated tag of the official image, set in compose.dev.yml:
# noble (24.04) by default, or resolute (26.04) with ZILL_TESTSERVER_UBUNTU.
# The default here is compose.dev.yml's, so the base image is never empty.
ARG UBUNTU_TAG=noble-20261120.1
FROM ubuntu:${UBUNTU_TAG}

# sudo as a real server of the release has it: from 26.04 on, sudo-rs is the
# sudo command, and the original stays as sudo.ws.
RUN . /etc/os-release \
 && if [ "$VERSION_ID" = 24.04 ]; then sudo=sudo; else sudo='sudo sudo-rs'; fi \
 && apt-get update \
 && apt-get install -y --no-install-recommends systemd systemd-sysv openssh-server $sudo python3 curl \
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

# This privileged container shares the kernel's list of program emulators (binfmt_misc)
# with all of Docker. At its start and its stop, systemd would empty the list, and no
# amd64 container on an arm64 machine could start a program any more. Without the mount
# it can't: at a stop it empties the list only where that is mounted.
RUN systemctl mask systemd-binfmt.service proc-sys-fs-binfmt_misc.automount proc-sys-fs-binfmt_misc.mount

STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
