# Crafter CMS Kubernetes Example Deployments

## Pre-requisites

1. Install kubectl
2. Have a Kubernetes cluster available. For testing the Simple Authoring and Simple Delivery you can used any cluster. If using `minikube`, please run the following commands, to avoid `context deadline exceeded` errors:

- `minikube image pull craftercms/authoring_tomcat:4.7.3`
- `minikube image pull craftercms/authoring_tomcat:4.7.3E`
- `minikube image pull craftercms/delivery_tomcat:4.7.3`
- `minikube image pull craftercms/delivery_tomcat:4.7.3E`
- `minikube image pull craftercms/deployer:4.7.3`
- `minikube image pull craftercms/deployer:4.7.3E`
- `minikube image pull craftercms/git_https_server:4.7.3`
- `minikube image pull craftercms/git_https_server:4.7.3E`
- `minikube image pull opensearchproject/opensearch:3.10.0`

For the Authoring cluster example, you will need and AWS EKS cluster with the AWS Load Balancer Controller installed: https://docs.aws.amazon.com/eks/latest/userguide/aws-load-balancer-controller.html.

3. Create the `craftercms` namespace: `kubectl create namespace craftercms`

## Deployments

- [Authoring cluster (enterprise only)](authoring/cluster)
- [Simple Authoring with a single instance](authoring/simple)
- [Simple Delivery with 2 instances pulling from an Authoring cluster or a single Authoring](delivery/simple)

## Shared Tokens and Encryption Keys

Management tokens, configuration encryption keys, preview token keys, and Studio access token passwords have no shipped defaults. In single-instance deployments they can be provided via environment variables or generated on first start under `$CRAFTER_DATA_DIR/security/`. In multi-pod authoring clusters, inject shared values via the `crafter-tokens-and-keys` Kubernetes Secret (see `authoring/cluster/kustomization.yaml`) and update probe headers to match the configured management tokens. Delivery deployments must receive the same `CRAFTER_ENCRYPTION_KEY`, `CRAFTER_ENCRYPTION_SALT`, and `STUDIO_SITE_MANAGEMENT_TOKEN` as authoring.
