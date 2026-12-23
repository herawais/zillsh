#!/bin/sh
# Puts the images the cluster service runs into /images, where k3s loads them from: the
# runtime image compose built from this checkout, and the others, which the host's
# Docker downloads once and keeps. An image that hasn't changed is left alone.
set -eu

cert_manager=quay.io/jetstack/cert-manager
for image in "$RUNTIME_IMAGE" $(cat /k3s-images.txt) \
  "$cert_manager-controller:v1.22.0" "$cert_manager-webhook:v1.22.0" "$cert_manager-cainjector:v1.22.0" "$cert_manager-acmesolver:v1.22.0" \
  $(sed -n 's/^ *image: //p' /acme.yaml) $(sed -n 's/^ *mailpitImage: \(.*\)@sha256:.*/\1/p' /values.yaml) \
  ghcr.io/cloudnative-pg/cloudnative-pg:1.31.0 $(sed -n 's/^ *imageName: //p' /instances-postgres.yaml); do
  file=/images/$(echo "$image" | tr '/:' '__')
  docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image"
  id=$(docker image inspect -f '{{.Id}}' "$image")
  [ "$(cat "$file.id" 2>/dev/null)" = "$id" ] && [ -f "$file.tar" ] && continue
  echo "Saving $image"
  docker save -o "$file.part" "$image"
  mv "$file.part" "$file.tar"
  echo "$id" >"$file.id"
done
# With this file, k3s loads only the images that changed since it last started.
touch /images/.cache.json
