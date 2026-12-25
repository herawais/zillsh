# The runtime image of Odoo instances in a cluster (decision 0017), herawais/zillsh-odoo:
# their pods and Jobs all run it. It has what a server gets from the Ansible roles, and
# Zillsh's scripts, but no Odoo source: an instance's release brings that. The contract
# with the engine is docs/architecture/runtime-image.md; infra/docker/odoo-test.sh tests it.
#
# A release builds arm64 on amd64 under QEMU, where building crashed once (v0.16.0). So
# the image's own processor only installs packages here; Python is fetched and compiled
# to bytecode, the same for every processor, by the builder's.

# rclone, as in the API's image. It is pinned in five places, changed together in one
# task: here, infra/docker/api.Dockerfile, infra/docker/dev.Dockerfile, install.sh
# (native mode) and infra/ansible/roles/backup/defaults/main.yml (the servers).
FROM scratch AS debs-amd64
ADD --checksum=sha256:9db7ee9b725bce7cdd195b9183449a4c6fb93cad3e6578e70b87c0bc7f6062e9 \
    https://github.com/rclone/rclone/releases/download/v1.76.0/rclone-v1.76.0-linux-amd64.deb /rclone.deb
# wkhtmltopdf with patched Qt, the servers' (infra/ansible/roles/odoo_deps/defaults/main.yml):
# change both together. There is no build for Ubuntu 26.04, so jammy's.
ADD --checksum=sha256:4f723b2691ad8638a9df960e0421d346d7315083e3583a334f33362280ddba15 \
    https://github.com/wkhtmltopdf/packaging/releases/download/0.12.6.1-3/wkhtmltox_0.12.6.1-3.jammy_amd64.deb /wkhtmltox.deb
FROM scratch AS debs-arm64
ADD --checksum=sha256:c486d404ecbc4bb3d54052a0efaf9e652cf0d2c645e4523f7a2aefa112fe029c \
    https://github.com/rclone/rclone/releases/download/v1.76.0/rclone-v1.76.0-linux-arm64.deb /rclone.deb
ADD --checksum=sha256:2095f20256661ebf0983b9311168596c9d012666e21a94bc24f304db6ac69ec5 \
    https://github.com/wkhtmltopdf/packaging/releases/download/0.12.6.1-3/wkhtmltox_0.12.6.1-3.jammy_arm64.deb /wkhtmltox.deb
FROM debs-${TARGETARCH} AS debs

# uv, the servers' version (infra/ansible/roles/uv/defaults/main.yml): change both together.
FROM scratch AS uv-amd64
ADD --checksum=sha256:f5721ccf97321af0b405ca7d615a830a332848e3dfb293bcd93e95c829ab37a9 \
    https://github.com/astral-sh/uv/releases/download/0.13.13/uv-x86_64-unknown-linux-gnu.tar.gz /uv.tar.gz
FROM scratch AS uv-arm64
ADD --checksum=sha256:0fde2c32458c8679c6abfd391a99a3c313527d777859ac2331aa9882bff0aa9e \
    https://github.com/astral-sh/uv/releases/download/0.13.13/uv-aarch64-unknown-linux-gnu.tar.gz /uv.tar.gz
FROM uv-${BUILDARCH} AS uv-build
FROM uv-${TARGETARCH} AS uv-target

# Runs on the builder's processor. uv checks each Python it downloads against its own
# checksums. The Python versions are infra/ansible/roles/odoo_deps/defaults/main.yml's.
FROM --platform=$BUILDPLATFORM ubuntu:resolute-20261123 AS python
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=uv-build /uv.tar.gz /tmp/uv-build.tar.gz
COPY --from=uv-target /uv.tar.gz /tmp/uv-target.tar.gz
ARG BUILDARCH
ARG TARGETARCH
RUN mkdir /tmp/uv /out \
 && tar -xzf /tmp/uv-build.tar.gz -C /tmp/uv --strip-components=1 \
 && tar -xzf /tmp/uv-target.tar.gz -C /out --strip-components=1 --no-same-owner \
 && cpu() { case "$1" in amd64) echo x86_64 ;; arm64) echo aarch64 ;; esac; } \
 && target=$(cpu "$TARGETARCH") build=$(cpu "$BUILDARCH") \
 && for version in 3.10 3.12; do \
      UV_PYTHON_INSTALL_DIR=/opt/zillsh/python /tmp/uv/uv python install --no-bin "cpython-$version-linux-$target-gnu" \
      && UV_PYTHON_INSTALL_DIR=/tmp/python /tmp/uv/uv python install --no-bin "cpython-$version-linux-$build-gnu" \
      && "/tmp/python/cpython-$version-linux-$build-gnu/bin/python$version" -m compileall -qq -j 0 \
           --invalidation-mode unchecked-hash "/opt/zillsh/python/cpython-$version-linux-$target-gnu/lib/python$version" \
      && ln -s "/opt/zillsh/python/cpython-$version-linux-$target-gnu/bin/python$version" "/out/python$version" \
      || exit 1; \
    done \
 && rm -rf /opt/zillsh/python/.lock /opt/zillsh/python/.temp

# Ubuntu 26.04, one of the servers' releases: its own Postgres is 18 and its Nginx can
# follow a name's addresses, which 24.04's can't.
FROM ubuntu:resolute-20261123 AS runtime
# The first two groups are the servers' (infra/ansible/roles/odoo_deps/tasks/main.yml).
# less is for people, in the web shell: psql and git page through it.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      build-essential libpq-dev libldap-dev libsasl2-dev libxml2-dev libxslt1-dev libjpeg-dev libtiff-dev \
      libopenjp2-7-dev zlib1g-dev libfreetype-dev liblcms2-dev libwebp-dev libharfbuzz-dev libfribidi-dev libxcb1-dev \
      git fonts-dejavu-core fonts-noto-cjk \
      ca-certificates less nginx openssh-client postgresql-client-18 tzdata zstd \
 && rm -rf /var/lib/apt/lists/*
RUN --mount=type=bind,from=debs,target=/debs \
    apt-get update \
 && apt-get install -y --no-install-recommends /debs/rclone.deb /debs/wkhtmltox.deb \
 && rm -rf /var/lib/apt/lists/* \
 && userdel --remove ubuntu \
 && useradd --uid 1000 --user-group --home-dir /tmp --no-create-home --shell /bin/bash odoo \
 && install -d -o odoo -g odoo -m 0700 /data /release /releases /source /volume

COPY --from=python /out/ /usr/local/bin/
COPY --from=python /opt/zillsh/python /opt/zillsh/python
# From the Ansible roles, so servers and clusters run the same files.
COPY --chmod=u=rwX,go=rX infra/ansible/roles/odoo_deps/files/zillsh_login/*.py /opt/zillsh/addons/zillsh_login/
COPY --chmod=u=rwX,go=rX infra/ansible/roles/odoo_instance/files/find_modules.py infra/ansible/roles/odoo_instance/files/submodule_ssh.py /opt/zillsh/lib/
COPY --chmod=u=rwX,go=rX infra/ansible/roles/backup/files/dump_versions.py infra/ansible/roles/backup/files/odoo_zip.py /opt/zillsh/lib/
COPY --chmod=u=rwX,go=rX infra/ansible/roles/odoo_instance/files/zillsh-stopped.html /opt/zillsh/www/
COPY --chmod=u=rwX,go=rX infra/docker/odoo/nginx.conf /etc/nginx/nginx.conf
COPY --chmod=0755 infra/docker/odoo/bin/ /opt/zillsh/bin/

# uv uses only the image's own Python. The root filesystem is read-only in a pod, so
# whatever wants a home gets /tmp.
ENV HOME=/tmp LANG=C.UTF-8 PYTHONUNBUFFERED=1 \
    UV_PYTHON_INSTALL_DIR=/opt/zillsh/python UV_PYTHON_DOWNLOADS=never UV_MANAGED_PYTHON=1 UV_LINK_MODE=copy
USER 1000:1000
WORKDIR /tmp
CMD ["/opt/zillsh/bin/run"]
