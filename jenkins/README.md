# Jenkins controller ortamı

Jenkins (container) + docker CLI (DooD) + kubectl v1.37.3.

## Çalıştırma sırası

```bash
minikube start --driver=docker --cpus=2 --memory=3072   # 'minikube' Docker ağı oluşur
cd jenkins
echo "DOCKER_GID=$(stat -c '%g' /var/run/docker.sock)" > .env
docker compose up -d --build
```

`compose.yaml`, `minikube` ağını `external: true` olarak kullanır; minikube çalışmadan Jenkins başlamaz.

## Gerekli Jenkins credential'ları

| ID | Tür | İçerik |
|---|---|---|
| `kubeconfig` | Secret file | `kubectl config view --flatten --minify` çıktısı |
| `dockerhub-creds` | Username with password | Docker Hub kullanıcı adı + access token |

Kubeconfig ve token repoya eklenmez.
