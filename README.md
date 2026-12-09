# kubernetes-jenkins-lab

Jenkins pipeline ile Minikube üzerinde **Rolling Update** otomasyonu.

Bir Node.js uygulaması her yeni versiyonda Jenkins tarafından build edilir, test edilir, Docker Hub'a gönderilir ve Kubernetes'te 3 Pod üzerinde **kesintisiz** güncellenir. Güncelleme başarısız olursa pipeline kırmızıya döner ve eski sürüm trafik almaya devam eder.

> DevOps Eğitimi — Ders 10 uygulama ödevi: *Jenkins ile Kubernetes Rolling Update Otomasyonu*

---

## İçindekiler

1. [Mimari](#mimari)
2. [Repo yapısı](#repo-yapısı)
3. [Pipeline](#pipeline)
4. [Kubernetes kaynakları](#kubernetes-kaynakları)
5. [Rolling Update nasıl çalışır?](#rolling-update-nasıl-çalışır)
6. [Readiness Probe](#readiness-probe)
7. [Image aktarımı: neden Docker Hub?](#image-aktarımı-neden-docker-hub)
8. [Jenkins ↔ Kubernetes bağlantısı](#jenkins--kubernetes-bağlantısı)
9. [Kurulum](#kurulum)
10. [Doğrulama ve rollback](#doğrulama-ve-rollback)
11. [Başarısız deployment senaryosu](#başarısız-deployment-senaryosu)
12. [Güvenlik notları](#güvenlik-notları)
13. [Bilinen sınırlamalar ve iyileştirmeler](#bilinen-sınırlamalar-ve-iyileştirmeler)
14. [Commit geçmişi](#commit-geçmişi)

---

## Mimari

```
 GitHub: kubernetes-jenkins-lab (app.js V1 -> V2)
    |
    v
 Jenkins (container, host Docker'ını socket ile kullanır)
    Checkout -> Build -> Test -> Deploy
    |                              |
    | docker push                  | kubectl apply + rollout status
    v                              v
 Docker Hub                     Minikube (docker driver, ağ: minikube)
 oguztoy8/jenkins-cicd-demo:N     namespace: devops-egitim
    |                               Deployment jenkins-demo-app (3 Pod)
    +------ image pull ----------> Service jenkins-demo-service (NodePort 30001)
```

| Bileşen | Sürüm |
|---|---|
| Jenkins | 2.580.3 (`jenkins/jenkins:lts-jdk21` + docker CLI + kubectl) |
| Kubernetes | v1.37.0 (minikube v1.39.0, containerd) |
| kubectl | v1.37.3 |
| Node.js | 22 (alpine) |

---

## Repo yapısı

```
.
├── app.js                  # HTTP sunucu: /, /health, 404
├── test/app.test.js        # node:test ile 3 unit test
├── package.json            # npm test -> node --test
├── package-lock.json       # npm ci için kilitli bağımlılıklar
├── Dockerfile              # prod image (npm ci --omit=dev)
├── Dockerfile.test         # test image (dev bağımlılıkları + test/)
├── .dockerignore           # build context'e girmeyenler (kubernetes/, .git, ...)
├── Jenkinsfile             # Checkout -> Build -> Test -> Deploy
├── kubernetes/
│   ├── deployment.yml      # 3 replica, RollingUpdate 1/0, readinessProbe
│   └── service.yml         # NodePort 30001
└── jenkins/
    ├── Dockerfile.jenkins  # Jenkins + docker CLI + kubectl
    ├── compose.yaml        # docker.sock + minikube ağı
    ├── .env.example        # DOCKER_GID
    └── README.md           # Jenkins ortamı kurulumu
```

### Uygulama

| Endpoint | Yanıt |
|---|---|
| `GET /` | `{"message":"Jenkins CI/CD Pipeline Basarili!","version":"2.0.0"}` |
| `GET /health` | `{"status":"UP"}` |
| diğer | `404 {"error":"Not Found"}` |

`app.js`, `require.main === module` kontrolüyle sadece doğrudan çalıştırıldığında port dinler. Testler sunucuyu `require` edip rastgele bir portta (`listen(0)`) açar; port çakışması olmaz.

---

## Pipeline

| Stage | Ne yapar | Başarısızlık durumu |
|---|---|---|
| **Checkout** | `checkout scm`; repo URL ve branch Jenkins job ayarından gelir | — |
| **Build** | `docker build -t jenkins-cicd-demo:${BUILD_NUMBER} .` | Image üretilemezse durur |
| **Test** | `Dockerfile.test` ile test image'ı, `docker run` ile `npm test` | Herhangi bir test fail → pipeline durur, Deploy çalışmaz |
| **Deploy** | Docker Hub'a push → `kubectl apply` → `kubectl rollout status` | Rollout 180 sn içinde tamamlanmazsa stage FAIL |

### Deploy stage adım adım

```bash
IMAGE="$DH_USER/$IMAGE_NAME:$BUILD_NUMBER"

# 1) Image aktarımı
echo "$DH_TOKEN" | docker login -u "$DH_USER" --password-stdin
docker tag "$IMAGE_NAME:$BUILD_NUMBER" "$IMAGE"
docker push "$IMAGE"
docker logout

# 2) İlk deploy veya Rolling Update
sed "s|IMAGE_PLACEHOLDER|$IMAGE|g" kubernetes/deployment.yml | kubectl apply -f -
kubectl apply -f kubernetes/service.yml
kubectl annotate deployment/jenkins-demo-app -n devops-egitim \
  kubernetes.io/change-cause="Jenkins build #$BUILD_NUMBER: $IMAGE" --overwrite

# 3) Sonucu bekle: başarısızsa exit != 0 -> stage FAIL
kubectl rollout status deployment/jenkins-demo-app -n devops-egitim --timeout=180s
```

- **`kubectl apply` declarative çalışır.** "Cluster bu dosya gibi olsun" der: Deployment yoksa oluşturur, varsa sadece farkı uygular. Image değiştiyse bu, Rolling Update'i başlatır.
- **`sed ... | kubectl apply -f -`:** Manifest'te sabit tag yok. Placeholder bellekte değiştirilir; diske değiştirilmiş bir dosya yazılmaz.
- **`change-cause` annotation:** `kubectl rollout history` çıktısında her revizyonun hangi build'den geldiğini gösterir.
- **`rollout status`:** Yeni ReplicaSet'in tüm Pod'ları Ready olana kadar bekler. Bu adım olmasaydı Jenkins, Kubernetes'e "güncelle" deyip sonucuna bakmadan yeşil olurdu.

---

## Kubernetes kaynakları

### Deployment

| Parametre | Değer | Etkisi |
|---|---|---|
| `replicas` | 3 | Her an 3 Pod hedeflenir |
| `strategy.type` | RollingUpdate | Pod'lar kademeli değiştirilir |
| `maxSurge` | 1 | Güncelleme sırasında en fazla 3 + 1 = 4 Pod |
| `maxUnavailable` | 0 | Hazır Pod sayısı hiçbir an 3'ün altına düşmez |
| `readinessProbe` | `GET /health :3000`, 5 sn | Pod trafik almadan önce sağlık kontrolü |

### Deployment → ReplicaSet → Pod

```
Deployment  jenkins-demo-app                  "3 kopya istiyorum, şu image ile"
   └─ ReplicaSet  jenkins-demo-app-<hash>      "bu Pod şablonunun 3 kopyasını tut"
        └─ Pod x3  jenkins-demo-app-<hash>-<rastgele>
```

`<hash>` = `pod-template-hash`, Pod şablonunun özeti. Image (veya şablondaki herhangi bir alan) değişince yeni hash, dolayısıyla yeni bir ReplicaSet oluşur. Eski ReplicaSet silinmez, 0 replica ile **rollback için** saklanır.

### Service

| Parametre | Değer |
|---|---|
| Tip | NodePort |
| Selector | `app: jenkins-demo-app` (Pod etiketiyle aynı) |
| Port zinciri | `192.168.49.2:30001` (nodePort) → Service `:3000` → Pod `:3000` (targetPort) |

Service, Pod'ları isimle değil **etiketle** bulur ve trafiği yalnızca **Ready** Pod'lara gönderir. Pod'lar her güncellemede yeni IP alsa da Service adresi sabit kalır.

---

## Rolling Update nasıl çalışır?

V1 → V2 geçişinde gözlemlenen ReplicaSet sayıları (`kubectl get rs -w`):

| Aşama | V1 Ready | V2 Ready | Toplam Pod |
|---|---|---|---|
| Başlangıç | 3 | 0 | 3 |
| Surge | 3 | 1 | **4** (`maxSurge: 1`) |
| İlk değişim | 2 | 1 | 3 |
| İkinci değişim | 1 | 2 | 3 |
| Tamamlandı | 0 | 3 | 3 |

Akış:

```
yeni Pod aç (maxSurge)
  -> readiness probe geçene kadar bekle
  -> ancak o zaman bir eski Pod'u kapat (maxUnavailable: 0)
  -> tekrarla
```

Ready Pod sayısı hiçbir adımda 3'ün altına düşmedi. Geçiş ~7 saniye sürdü.

> **Not:** Rolling Update tek başına sıfır kesinti garantisi vermez. Bunu sağlayan, `maxUnavailable: 0` + doğru bir readiness probe + uygulamanın SIGTERM'de düzgün kapanmasıdır (bkz. [sınırlamalar](#bilinen-sınırlamalar-ve-iyileştirmeler)).

---

## Readiness Probe

Kubelet her 5 saniyede bir `GET /health` atar. 200–399 arası yanıt gelirse Pod **Ready** (`1/1`) olur.

| Durum | Anlamı |
|---|---|
| `Running` + `1/1` | Container çalışıyor ve trafik alıyor |
| `Running` + `0/1` | Container çalışıyor ama probe başarısız: **trafik almaz**, rollout ilerlemez |

`Running` ≠ `Ready`. Probe başarısız olan bir Pod EndpointSlice'ta `ready=false` olarak işaretlenir ve kube-proxy ona trafik göndermez.

---

## Image aktarımı: neden Docker Hub?

```
Jenkins container --(docker.sock)--> Host Docker Engine   <- image burada üretiliyor
Minikube container --------------->  containerd           <- Pod'lar burada çalışıyor
```

Minikube, host'un Docker Engine'ini değil kendi container runtime'ını (containerd) kullanıyor. Host'ta build edilen image'ı göremiyor. İkisi arasında ortak bir registry gerekiyor:

1. Jenkins image'ı `oguztoy8/jenkins-cicd-demo:${BUILD_NUMBER}` olarak Docker Hub'a push eder.
2. Deployment bu adresi referans alır.
3. Minikube'daki kubelet image'ı Docker Hub'dan çeker.

Repository public olduğu için `imagePullSecrets` gerekmez. Alternatif: `minikube image load` (Jenkins ortamında minikube binary'si gerektirir).

---

## Jenkins ↔ Kubernetes bağlantısı

Jenkins bir container içinde çalıştığı için üç sorunun çözülmesi gerekiyor. Detaylar: [`jenkins/README.md`](jenkins/README.md)

| Sorun | Sebep | Çözüm |
|---|---|---|
| `kubectl` yok | Jenkins image'ında sadece Java var | `Dockerfile.jenkins`: sabit sürüm + sha256 doğrulamalı kubectl |
| API server'a erişilemiyor | Jenkins (`jenkins-lab_default`) ve Minikube (`minikube`) farklı Docker ağlarında; Docker ağlar arası trafiği engeller | `compose.yaml`: Jenkins'i `minikube` ağına da bağla (`external: true`) |
| Host kubeconfig çalışmıyor | Sertifikalar `/home/<user>/.minikube/...` **dosya yolu** olarak referanslı; container'da yok | `kubectl config view --flatten --minify` → sertifikalar dosyaya gömülü → Jenkins **Secret file** credential |

Kubeconfig'siz kubectl varsayılan olarak `localhost:8080`'e bağlanır. Container içinde bu adres **Jenkins'in kendisi**dir; kubectl Kubernetes yerine Jenkins'in login sayfasını alır. "Container içindeki localhost, host değildir" kuralının somut örneği.

---

## Kurulum

### Ön koşullar

- Docker Engine, `docker` grubunda bir kullanıcı
- minikube, kubectl
- Docker Hub hesabı ve **Read & Write** yetkili access token

### 1. Minikube

```bash
minikube start --driver=docker --cpus=2 --memory=3072
kubectl create namespace devops-egitim
```

### 2. Jenkins

```bash
cd jenkins
echo "DOCKER_GID=$(stat -c '%g' /var/run/docker.sock)" > .env
docker compose up -d --build
docker exec jenkins-lab cat /var/jenkins_home/secrets/initialAdminPassword
```

`http://localhost:8080` → önerilen eklentiler → admin kullanıcı.

### 3. Credential'lar

```bash
kubectl config view --flatten --minify > ~/minikube-jenkins.kubeconfig
chmod 600 ~/minikube-jenkins.kubeconfig
```

| Jenkins credential ID | Tür | Değer |
|---|---|---|
| `kubeconfig` | Secret file | `~/minikube-jenkins.kubeconfig` |
| `dockerhub-creds` | Username with password | Docker Hub kullanıcı adı + access token |

### 4. Job

New Item → **Pipeline** → *Pipeline script from SCM* → Git → bu repo → Branch `*/main` → Script Path `Jenkinsfile` → **Build Now**.

---

## Doğrulama ve rollback

```bash
# Durum
kubectl get deploy,rs,pods,svc -n devops-egitim -o wide
kubectl get endpointslices -n devops-egitim

# Erişim
minikube service jenkins-demo-service -n devops-egitim --url
curl http://192.168.49.2:30001
curl http://192.168.49.2:30001/health

# Güncellemeyi canlı izle
kubectl get pods -n devops-egitim -w
kubectl get rs -n devops-egitim -w
while true; do echo "$(date +%T) $(curl -s -m 1 http://192.168.49.2:30001/ || echo HATA)"; sleep 0.5; done

# Geçmiş ve geri dönüş
kubectl rollout history deployment/jenkins-demo-app -n devops-egitim
kubectl rollout undo deployment/jenkins-demo-app -n devops-egitim
kubectl rollout status deployment/jenkins-demo-app -n devops-egitim --timeout=300s
```

### `rollout undo` neden hızlı?

Undo yeni bir ReplicaSet oluşturmaz; 0'da bekleyen önceki ReplicaSet'i tekrar büyütür. Revizyon numarası yeniden atanır (ör. 1 → 3), çünkü numara ReplicaSet'in **en son ne zaman aktif olduğunu** gösterir.

### Undo ≠ kalıcı rollback

`rollout undo` cluster'ı değiştirir ama Git'i değiştirmez. Bir sonraki pipeline çalışması Git'teki sürümü tekrar deploy eder. kubectl bunu şu uyarıyla belirtir:

```
Rolling back will not update the kubectl.kubernetes.io/last-applied-configuration annotation
```

Kalıcı geri dönüş Git'te yapılır (`git revert` → pipeline). Undo acil durum aracıdır.

---

## Başarısız deployment senaryosu

`readinessProbe.path` geçici olarak `/not-ready` yapıldığında (uygulama 404 döner):

| Gözlem | Neden |
|---|---|
| Test stage **yeşil** | Unit testler kodu test eder; hata koddan değil manifest'ten |
| Sadece **1** yeni Pod açıldı | `maxSurge: 1`; ilk Pod Ready olmadan ikincisi açılmaz |
| Yeni Pod `Running 0/1` | `describe`: `Readiness probe failed: HTTP probe failed with statuscode: 404` |
| 3 eski Pod'un **hiçbiri** kapatılmadı | `maxUnavailable: 0` |
| EndpointSlice: yeni Pod `ready=false` | Service trafiği sadece eski Pod'lara gider |
| Uygulama kesintisiz eski sürümü döndü | Yukarıdakilerin toplamı |
| Jenkins: `timed out waiting for the condition` → **FAILURE** | `rollout status --timeout=180s` |
| 600 sn sonra `Progressing=False (ProgressDeadlineExceeded)` | Kubernetes'in kendi `progressDeadlineSeconds` sınırı |

Jenkins'in fail olması cluster'ı değiştirmez; takılan Pod `rollout undo` yapılana kadar `0/1` kalır. Undo yalnızca takılan Pod'u siler, çalışan eski Pod'lar yeniden başlatılmaz.

---

## Güvenlik notları

- **Repoda sır yok.** Kubeconfig ve Docker Hub token yalnızca Jenkins Credentials'ta. `.gitignore`: `.env`, `*.kubeconfig`.
- **`withCredentials`** sırları yalnızca Deploy stage süresince açar ve log'da maskeler (`****`).
- **`--password-stdin`:** Token komut satırı argümanı olarak geçmez (`ps` çıktısında görünmez).
- **`docker logout`** hem stage içinde hem `post { always }` içinde; push fail olsa bile token `~/.docker/config.json`'da kalmaz.
- **Hesap şifresi değil access token:** sadece repo yetkisi, süreli, tek başına iptal edilebilir.

---

## Bilinen sınırlamalar ve iyileştirmeler

| Konu | Durum | İyileştirme |
|---|---|---|
| Kubeconfig yetkisi | `minikube-user`, `system:masters` (cluster-admin) | Namespace'e sınırlı ServiceAccount + Role (least privilege) |
| Docker socket | Jenkins host'ta root eşdeğeri yetkiye sahip (DooD) | Build'leri ayrı agent'larda; Kubernetes'te Kaniko/BuildKit |
| Build'ler controller'da | `agent any`, tek node | Controller executor = 0, ayrı agent |
| Graceful shutdown | Node.js PID 1 olarak SIGTERM'i yakalamıyor; Pod'lar 30 sn sonra SIGKILL ile `Error` durumunda kapanıyor | `app.js`'e SIGTERM handler (`server.close()`) |
| Image tag | Sadece `BUILD_NUMBER`; Jenkins sıfırlanırsa tag çakışabilir | `BUILD_NUMBER-<git sha>` |
| Test sırası | Build → Test (ödev gereği) | Önce test, sonra prod image (fail fast) |
| Cluster ↔ Git senkronu | `rollout undo` sonrası Git ile cluster ayrışabiliyor | GitOps (Argo CD / Flux) |
| Tetikleme | Build Now (manuel) | GitHub webhook |

---

## Commit geçmişi

Repo geçmişi ödevin adımlarını takip eder:

| Commit | Adım |
|---|---|
| `25fdb11` | Uygulama v1.0.0, Dockerfile'lar, testler |
| `cd0b859` | Deployment + Service manifest'leri |
| `46432e2` | Jenkinsfile: Kubernetes Deploy stage |
| `344fb9d` | v2.0.0: Rolling Update |
| `6124ae9` | Bonus: `readinessProbe /not-ready` (kasıtlı hata) |
| `22ec426` | Bonus: `/health` olarak düzeltme |
| `343c684` | Jenkins controller ortamı (`jenkins/`) |