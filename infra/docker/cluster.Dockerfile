# The development stack's Kubernetes (T-131), the cluster service of compose.dev.yml:
# k3s, with helm to render the chart's rights, and the manifests of CloudNativePG and
# cert-manager. Never in production. k3s and helm are the versions the chart's test runs,
# in compose.dev.yml: change both together, with k3s-images.txt.
FROM alpine/helm:4.3.3 AS helm
FROM rancher/k3s:v1.37.4-k3s1
COPY --from=helm /usr/bin/helm /bin/helm
# Its image is named in cluster/images.sh, and its version in docs/kubernetes.md.
ADD --checksum=sha256:8c21ba315125dc9b32f7c7e91dd25afd417b13865d5d4b1fd924b3387a404520 \
    https://github.com/cloudnative-pg/cloudnative-pg/releases/download/v1.31.0/cnpg-1.31.0.yaml /opt/zillsh/cnpg.yaml
# The same, its images in cluster/images.sh.
ADD --checksum=sha256:31988d40b809e2a07393c3fbcb954601bc262fb50e2c6bfb394f8acf57a348fd \
    https://github.com/cert-manager/cert-manager/releases/download/v1.22.0/cert-manager.yaml /opt/zillsh/cert-manager.yaml
