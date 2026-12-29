# Crafter CMS Kubernetes Example Deployments

## Pre-requisites

1. Install kubectl
2. Have a Kubernetes cluster available. For testing the Simple Authoring and Simple Delivery you can used any cluster. If using `minikube`, please run the following commands, to avoid `context deadline exceeded` errors:

- `minikube image pull craftercms/authoring_tomcat:5.0.0-SNAPSHOT`
- `minikube image pull craftercms/authoring_tomcat:5.0.0E-SNAPSHOT`
- `minikube image pull craftercms/delivery_tomcat:5.0.0-SNAPSHOT`
- `minikube image pull craftercms/delivery_tomcat:5.0.0E-SNAPSHOT`
- `minikube image pull craftercms/deployer:5.0.0-SNAPSHOT`
- `minikube image pull craftercms/deployer:5.0.0E-SNAPSHOT`
- `minikube image pull opensearchproject/opensearch:3.9.0`

For the Authoring cluster example, you will need and AWS EKS cluster with the AWS Load Balancer Controller installed: https://docs.aws.amazon.com/eks/latest/userguide/aws-load-balancer-controller.html.

3. Create the `craftercms` namespace: `kubectl create namespace craftercms`

## Deployments

- [Authoring cluster (enterprise only)](authoring/cluster)
- [Simple Authoring with a single instance](authoring/simple)
- [Simple Delivery with 2 instances pulling from an Authoring cluster or a single Authoring](delivery/simple)

## Shared Tokens and Encryption Keys

Management tokens, configuration encryption keys, preview token keys, and Studio access token passwords have no shipped defaults. In single-instance deployments they can be provided via environment variables or generated on first start under `$CRAFTER_DATA_DIR/security/`. Kubernetes probes use `exec` with `/bin/sh` and `curl` (both present in the Tomcat and Deployer images) to read the management token from the container environment, or from `$CRAFTER_DATA_DIR/security/management-tokens.env` when the environment variable is unset, and then call the local management endpoint.

In multi-pod authoring clusters, inject shared values via the `crafter-tokens-and-keys` Kubernetes Secret (see `authoring/cluster/kustomization.yaml`). Replace every `CHANGE_ME` placeholder with a generated value before applying the cluster manifests.

Delivery deployments must receive the same `CRAFTER_ENCRYPTION_KEY`, `CRAFTER_ENCRYPTION_SALT`, and `STUDIO_SITE_MANAGEMENT_TOKEN` as authoring. A fresh delivery install does not generate its own configuration encryption key or salt. Set those values as environment variables, or copy authoring's `$CRAFTER_DATA_DIR/security/configuration-encryption.env` into the delivery data directory.

## Backup and restore on a new host

`crafter.sh backup` includes `$CRAFTER_DATA_DIR/security/`. When restoring onto a new host:

1. Restore the backup with `crafter.sh restore <file>` before the first start.
2. Confirm `$CRAFTER_DATA_DIR/security/` is present, the directory mode is `0700`, and the `.env` files are `0600`.
3. Start the environment. The restored `configuration-encryption.env` supplies the key and salt used by the restored repositories.
4. Configure delivery with the same `CRAFTER_ENCRYPTION_KEY` and `CRAFTER_ENCRYPTION_SALT` as the restored authoring environment.

If a backup was created before `security/` was included, copy the original `security/` directory onto the new host before the first start so the restored repositories keep the matching configuration encryption key and salt. Restore prints a warning when the archive has no `security.tar`.

Startup scripts stop when `crafter-setenv.sh` returns a non-zero status. Upgrades keep an existing `crafter-setenv.sh` by default. If a kept file ends with a failing command, startup stops until that file is updated.
