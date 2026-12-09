# Jenkins ile Kubernetes Rolling Update Otomasyonu

**Öğrenci: Mustafa Oğuz Toy**

**Tarih: 9 Aralık 2026**

**GitHub:** [https://github.com/oguztoy8/kubernetes-jenkins-lab](https://github.com/oguztoy8/kubernetes-jenkins-lab)  

**Docker Hub:** https://hub.docker.com/r/oguztoy8/jenkins-cicd-demo

---

---

## Ortam

| Bileşen | Sürüm / Değer |
| --- | --- |
| Donanım | Lenovo ThinkBook 14 G6 (x86_64) |
| OS | Ubuntu 26.04.1 LTS, kernel 7.0.0 |
| Docker Engine | 29.8.1 |
| Docker Compose | v5.5.1 |
| Jenkins | 2.580.3 (container: `jenkins-lab`, `jenkins/jenkins:lts-jdk21` tabanlı) |
| kubectl (host) | v1.37.3 |
| minikube | v1.39.0, driver: docker |
| Kubernetes (cluster) | v1.37.0 |
| Container runtime (minikube) | containerd 2.3.4 |
| Minikube kaynakları | 2 CPU, 3072 MB RAM |
| kubectl (Jenkins içinde) |  |
| Image aktarım yöntemi | Docker Hub (public repo: `oguztoy8/jenkins-cicd-demo`) |

### Mimari

```
GitHub: oguztoy8/kubernetes-jenkins-lab (app.js V1 -> V2)
   |
   v
Jenkins (container, host Docker'ı socket ile kullanır)
   Checkout -> Build -> Test -> Deploy
   |                               |
   | docker push                   | kubectl apply / rollout status
   v                               v
Docker Hub                      Minikube (docker container, ağ: minikube)
oguztoy8/jenkins-cicd-demo:N      namespace: devops-egitim
   |                                Deployment jenkins-demo-app (3 Pod)
   +------ image pull ----------->  Service jenkins-demo-service (NodePort 30001)
```

**Neden Docker Hub?** Jenkins image'ı host'taki Docker Engine'de üretiyor. Minikube ise kendi container'ı içinde ayrı bir runtime (containerd) kullanıyor, host'taki image'ları göremiyor. Image'ın cluster'a ulaşması için ortak bir registry gerekiyor.

---

## Adım 0 — Kurulum: kubectl ve minikube

### 0.1 kubectl

**Komutlar:**

```bash
cd /tmp
curl -LO "https://dl.k8s.io/release/$(curl -Ls https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl"
curl -LO "https://dl.k8s.io/release/$(curl -Ls https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl.sha256"
echo "$(cat kubectl.sha256)  kubectl" | sha256sum --check
sudo install -o root -g root -m 0755 kubectl /usr/local/bin/kubectl
kubectl version --client
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image.png)

### 0.2 minikube

**Komutlar:**

```bash
curl -LO https://github.com/kubernetes/minikube/releases/latest/download/minikube-linux-amd64
sudo install minikube-linux-amd64 /usr/local/bin/minikube
minikube version
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%201.png)

---

## Adım 1 — Repository Hazırlığı

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%202.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%203.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%204.png)

---

## Görev 1 — Minikube Ortamı

### 1.1 Cluster başlatma ve node doğrulama

**Komutlar:**

```bash
minikube start --driver=docker --cpus=2 --memory=3072
minikube status
kubectl get nodes -o wide
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%205.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%206.png)

**Ekran görüntüsü:** *(minikube start çıktısı)*

**Açıklama:** Minikube docker driver ile başlatıldı; Kubernetes node'u host'taki Docker'da çalışan `minikube` adlı bir container. `minikube start`, kubeconfig'i (`~/.kube/config`) otomatik yazıp kubectl'i cluster'a bağladı. Tek node `minikube`: `Ready`, `control-plane`, v1.37.0, runtime containerd 2.3.4, IP `192.168.49.2`.

### 1.2 Namespace oluşturma

**Komutlar:**

```bash
kubectl get namespaces
kubectl create namespace devops-egitim
kubectl get namespace devops-egitim
kubectl get all -n devops-egitim
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%207.png)

- İlk komut varsayılan namespace'leri listeler: `default`, `kube-system` (cluster bileşenleri), `kube-public`, `kube-node-lease`.
- `create` → `namespace/devops-egitim created`
- `get all` → `No resources found in devops-egitim namespace.` Namespace boş; Deployment ve Service'i Jenkins oluşturacak.

---

## Görev 2 — Deployment (`kubernetes/deployment.yml`)

**Dosya:**

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: jenkins-demo-app
  namespace: devops-egitim
spec:
  replicas: 3                  # 3 uygulama Pod'u
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 1              # Güncelleme sırasında en fazla 1 ek Pod (toplam en fazla 4)
      maxUnavailable: 0        # Hazır Pod sayısı hiçbir an 3'ün altına düşmez
  selector:
    matchLabels:
      app: jenkins-demo-app    # Bu Deployment hangi Pod'ları yönetir?
  template:                    # Pod kalıbı
    metadata:
      labels:
        app: jenkins-demo-app  # selector ile AYNI olmak zorunda
    spec:
      containers:
        - name: jenkins-demo-app
          image: IMAGE_PLACEHOLDER   # Jenkins, sed ile gerçek image'la değiştirecek
          ports:
            - containerPort: 3000
          readinessProbe:
            httpGet:
              path: /health
              port: 3000
            periodSeconds: 5         # 5 sn'de bir kontrol

```

**Açıklama:**

maxSurge ve maxUnavailable ikisi birden 0 olsaydı Kubernetes ne fazladan Pod açabilir ne de eskisini kapatabilirdi; rollout kilitlenirdi.

---

## Görev 3 — Service (`kubernetes/service.yml`)

**Dosya:**

```yaml
apiVersion: v1
kind: Service
metadata:
  name: jenkins-demo-service
  namespace: devops-egitim
spec:
  type: NodePort
  selector:
    app: jenkins-demo-app       # Deployment'taki Pod etiketiyle aynı
  ports:
    - port: 3000                # Service portu (cluster içi)
      targetPort: 3000          # Pod/container portu
      nodePort: 30001           # Node'un dışarıya açtığı port

```

**Açıklama:** Service, Pod'ları `app: jenkins-demo-app` etiketiyle seçiyor; bu değer Deployment'ın `selector.matchLabels` ve Pod şablonundaki `labels` ile aynı. Trafik zinciri: `192.168.49.2:30001` (nodePort) → Service `:3000` (port) → Pod `:3000` (targetPort). V1 deploy sonrası EndpointSlice'ta 3 Pod IP'sinin görünmesi eşleşmenin kanıtı.

---

## Görev 4 — Jenkins Pipeline Entegrasyonu

### 4.1 Jenkins ortamına kubectl kurulumu

• `https://github.com/oguztoy8/kubernetes-jenkins-lab/blob/main/jenkins/Dockerfile.jenkins`

**Değişiklik (`Dockerfile.jenkins`):**

```docker
FROM jenkins/jenkins:lts-jdk21

USER root

# Docker'ın resmi reposundan SADECE CLI (daemon değil). Daemon host'ta zaten var.
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates curl && \
    install -m 0755 -d /etc/apt/keyrings && \
    curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc && \
    chmod a+r /etc/apt/keyrings/docker.asc && \
    . /etc/os-release && \
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian ${VERSION_CODENAME} stable" \
      > /etc/apt/sources.list.d/docker.list && \
    apt-get update && \
    apt-get install -y --no-install-recommends docker-ce-cli docker-buildx-plugin docker-compose-plugin && \
    rm -rf /var/lib/apt/lists/*

# kubectl: cluster sürümüyle uyumlu (v1.37.x), sabit sürüm + checksum doğrulaması.
ARG KUBECTL_VERSION=v1.37.3
RUN ARCH=$(dpkg --print-architecture) && \
    curl -fsSLo /usr/local/bin/kubectl "https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/${ARCH}/kubectl" && \
    echo "$(curl -fsSL https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/${ARCH}/kubectl.sha256)  /usr/local/bin/kubectl" | sha256sum -c - && \
    chmod 0755 /usr/local/bin/kubectl

USER jenkins

```

**Doğrulama:**

```bash
docker exec jenkins-lab kubectl version --client
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%208.png)

### 4.2 Jenkins ↔ Minikube ağ bağlantısı

• `https://github.com/oguztoy8/kubernetes-jenkins-lab/blob/main/jenkins/compose.yaml`

**Komutlar:**

```jsx
# 1) Kubeconfig yokken kubectl (4.1'den)
docker exec jenkins-lab kubectl get nodes
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%209.png)

```bash
# 2) Jenkins minikube ağında DEĞİLKEN API'ye erişim
docker network disconnect minikube jenkins-lab
docker exec jenkins-lab curl -sk -m 5 https://192.168.49.2:8443/version
echo "exit=$?"
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2010.png)

```jsx
# 3) compose.yaml ile ağa bağla
docker compose up -d --force-recreate

# 4) Jenkins minikube ağındayken API'ye erişim
docker exec jenkins-lab curl -sk -m 5 https://192.168.49.2:8443/version
echo "exit=$?"

docker inspect jenkins-lab --format '{{range $k,$v := .NetworkSettings.Networks}}{{$k}} -> {{$v.IPAddress}}{{"\n"}}{{end}}'
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2011.png)

**Çıktı:**

```
# 1) kubectl get nodes -> Kubernetes yerine Jenkins'in login sayfası döndü
Error from server (Forbidden): <html>...
Authentication required
You are authenticated as: anonymous
Permission you need to have (but didn't): hudson.model.Hudson.Read
...</html>

# 2) Ağ bağlantısı yokken
exit=28

# 3) docker compose up
 ✔ Container jenkins-lab Started

# 4) Ağlar
jenkins-lab_default -> 172.19.0.2
minikube -> 192.168.49.3

# 5) Ağ bağlantısı varken
{
  "major": "1",
  "minor": "37",
  "gitVersion": "v1.37.0",
  "platform": "linux/amd64"
  ...
}
exit=0
```

**Açıklama:** Jenkins container'ında kubeconfig olmadığı için kubectl varsayılan `localhost:8080` adresine bağlandı. Container içinde localhost container'ın kendisi olduğu için istek Jenkins'e gitti. Minikube'un API server'ı (`192.168.49.2:8443`) ayrı bir Docker ağında olduğundan Jenkins ona ulaşamıyordu (timeout). Jenkins container'ı compose ile `minikube` ağına da bağlandı; `/version` isteği başarılı oldu.`exit=28` curl'ün timeout kodudur: paketler minikube ağına ulaşamadı. Bağlantıdan sonra Jenkins minikube ağında `192.168.49.3` IP'sini aldı ve API server'a (`.2`) doğrudan erişebildi.

### 4.3 Kubeconfig (Jenkins Credential)

**Komutlar:**

```bash
# 1) Host kubeconfig'i: sertifikalar dosya yolu olarak referanslanıyor
kubectl config view --minify

# 2) Sertifikaları dosyanın içine gömülü, tek dosyalık kubeconfig üret
kubectl config view --flatten --minify > ~/minikube-jenkins.kubeconfig
chmod 600 ~/minikube-jenkins.kubeconfig
grep -E 'server:|certificate-authority|client-certificate|client-key' ~/minikube-jenkins.kubeconfig | cut -c1-70

# 3) Jenkins container'ı içinde geçici test
docker cp ~/minikube-jenkins.kubeconfig jenkins-lab:/tmp/kc
docker exec jenkins-lab kubectl --kubeconfig /tmp/kc get nodes
docker exec jenkins-lab kubectl --kubeconfig /tmp/kc get ns devops-egitim
docker exec jenkins-lab rm /tmp/kc
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2012.png)

```jsx
# 1) Flatten ÖNCESİ: dosya yolları (container'da bu yollar yok)
    certificate-authority: /home/oguztoy/.minikube/ca.crt
    server: https://192.168.49.2:8443
    client-certificate: /home/oguztoy/.minikube/profiles/minikube/client.crt
    client-key: /home/oguztoy/.minikube/profiles/minikube/client.key

# 2) Flatten SONRASI: sertifikalar base64 olarak gömülü (kısaltılmış)
    certificate-authority-data: LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0tCk
    server: https://192.168.49.2:8443
    client-certificate-data: LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0tCk1JS
    client-key-data: LS0tLS1CRUdJTiBSU0EgUFJJVkFURSBLRVktLS0tLQpNSUlFb

# 3) Jenkins container'ı içinden
NAME       STATUS   ROLES           AGE   VERSION
minikube   Ready    control-plane   23h   v1.37.0

NAME            STATUS   AGE
devops-egitim   Active   22h
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2013.png)

**Açıklama:** Host'taki kubeconfig, sertifikaları `/home/oguztoy/.minikube/...` dosya yollarıyla referanslıyor. Bu yollar Jenkins container'ında olmadığı için dosya olduğu gibi kullanılamaz. `kubectl config view --flatten --minify` ile yalnızca minikube context'ini içeren ve sertifikaları base64 olarak dosyanın içine gömen tek bir kubeconfig üretildi. Container içinde geçici olarak test edildi (`get nodes`, `get ns` başarılı), sonra silindi. Dosya cluster'a admin erişimi veren bir private key içerdiği için GitHub'a yüklenmedi; repo dizini dışında `chmod 600` ile tutuldu ve Jenkins'e **Secret file** credential (`kubeconfig`) olarak eklendi. Pipeline bu dosyayı `withCredentials` ile sadece Deploy süresince geçici olarak kullanacak.

### 4.4 Yetki kontrolü (Jenkins ortamından)

**Komutlar:**

```bash
pipeline {
    agent any
    stages {
        stage('K8s Baglanti Testi') {
            steps {
                withCredentials([file(credentialsId: 'kubeconfig', variable: 'KUBECONFIG')]) {
                    sh '''
                        echo "KUBECONFIG dosyasi: $KUBECONFIG"
                        kubectl config current-context
                        kubectl get nodes
                        kubectl get pods -n devops-egitim
                        kubectl auth can-i patch deployments -n devops-egitim
                        kubectl auth can-i create deployments -n devops-egitim
                        kubectl auth can-i create services -n devops-egitim
                        kubectl auth can-i patch services -n devops-egitim
                    '''
                }
            }
        }
    }
}
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2014.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2015.png)

```jsx
Masking supported pattern matches of $KUBECONFIG
+ echo KUBECONFIG dosyasi: ****
+ kubectl config current-context
minikube
+ kubectl get nodes
minikube   Ready    control-plane   23h   v1.37.0
+ kubectl get pods -n devops-egitim
No resources found in devops-egitim namespace.
+ kubectl auth can-i patch deployments -n devops-egitim
yes
+ kubectl auth can-i create deployments -n devops-egitim
yes
+ kubectl auth can-i create services -n devops-egitim
yes
+ kubectl auth can-i patch services -n devops-egitim
yes
Finished: SUCCESS

# kubectl auth whoami
Username   minikube-user
Groups     [system:masters system:authenticated]
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2016.png)

Kontroller Jenkins'in kendi pipeline'ında, `kubeconfig` Secret file credential'ı `withCredentials` ile `KUBECONFIG` değişkenine bağlanarak çalıştırıldı. Jenkins credential değerini log'da maskeledi (`****`). Deploy aşamasının ihtiyaç duyduğu dört yetki (deployment ve service için create/patch) `yes` döndü. Kullanıcı `system:masters` grubunda, yani cluster-admin olduğu için yetkiler geniş. Gerçek ortamda Jenkins'e yalnızca `devops-egitim` namespace'iyle sınırlı bir ServiceAccount ve Role verilir (least privilege).

### 4.5 Docker Hub repository ve credential

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2017.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2018.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2019.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2020.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2021.png)

**Açıklama:**

Docker Hub'da `oguztoy8/jenkins-cicd-demo` adında **public** bir repository oluşturuldu. Minikube image'ı buradan çekeceği için repo public seçildi; private olsaydı her Pod'un image çekebilmesi için ek bir `imagePullSecrets` tanımı gerekirdi.

Jenkins'in push yapabilmesi için hesap şifresi yerine **Personal Access Token** kullanıldı (`jenkins-lab`, Read & Write, 30 gün geçerli). Token sadece repo okuma/yazma yetkisi taşıyor, hesap ayarlarına erişemiyor. İstenildiğinde diğer sistemleri etkilemeden tek başına iptal edilebiliyor ve süresi dolunca kendiliğinden geçersiz oluyor.

Token, Jenkins'e **Username with password** türünde `dockerhub-creds` ID'siyle eklendi. Jenkins değeri şifreli saklıyor ve arayüzde bir daha göstermiyor (`oguztoy8/******`). Pipeline'da `withCredentials` ile sadece Deploy stage süresince kullanılıyor ve log'da maskeleniyor.

Host'ta yapılan `docker login`, kimlik bilgisini `~/.docker/config.json` dosyasında şifresiz sakladığı ve push işlemini Jenkins yaptığı için `docker logout` ile kaldırıldı.

### 4.6 Jenkinsfile

**Dosya:**

```groovy
pipeline {
    agent any

    options {
        skipDefaultCheckout(true)
        timestamps()
        timeout(time: 20, unit: 'MINUTES')
        buildDiscarder(logRotator(numToKeepStr: '10'))
        disableConcurrentBuilds()
    }

    environment {
        IMAGE_NAME     = 'jenkins-cicd-demo'
        K8S_NAMESPACE  = 'devops-egitim'
        K8S_DEPLOYMENT = 'jenkins-demo-app'
    }

    stages {
        stage('Checkout') {
            steps {
                checkout scm
                sh 'git log -1 --oneline'
            }
        }

        stage('Build') {
            steps {
                sh 'docker build -t ${IMAGE_NAME}:${BUILD_NUMBER} .'
            }
        }

        stage('Test') {
            steps {
                sh 'docker build -f Dockerfile.test -t ${IMAGE_NAME}-test:${BUILD_NUMBER} .'
                sh 'docker run --rm ${IMAGE_NAME}-test:${BUILD_NUMBER}'
            }
            post {
                always { sh 'docker rmi ${IMAGE_NAME}-test:${BUILD_NUMBER} || true' }
            }
        }

        stage('Deploy') {
            steps {
                withCredentials([
                    usernamePassword(credentialsId: 'dockerhub-creds',
                                     usernameVariable: 'DH_USER',
                                     passwordVariable: 'DH_TOKEN'),
                    file(credentialsId: 'kubeconfig', variable: 'KUBECONFIG')
                ]) {
                    sh '''
                        set -e
                        IMAGE="$DH_USER/$IMAGE_NAME:$BUILD_NUMBER"

                        # 1) Image aktarımı: Docker Hub'a push
                        echo "$DH_TOKEN" | docker login -u "$DH_USER" --password-stdin
                        docker tag "$IMAGE_NAME:$BUILD_NUMBER" "$IMAGE"
                        docker push "$IMAGE"
                        docker logout

                        # 2) İlk deploy / Rolling Update
                        sed "s|IMAGE_PLACEHOLDER|$IMAGE|g" kubernetes/deployment.yml | kubectl apply -f -
                        kubectl apply -f kubernetes/service.yml
                        kubectl annotate deployment/$K8S_DEPLOYMENT -n $K8S_NAMESPACE \
                          kubernetes.io/change-cause="Jenkins build #$BUILD_NUMBER: $IMAGE" --overwrite

                        # 3) Rollout sonucu: başarısızsa exit != 0 -> stage FAIL
                        kubectl rollout status deployment/$K8S_DEPLOYMENT -n $K8S_NAMESPACE --timeout=180s
                        kubectl get deploy,rs,pods -n $K8S_NAMESPACE -o wide
                    '''
                }
            }
        }
    }

    post {
        success { echo "SUCCESS: ${IMAGE_NAME}:${BUILD_NUMBER} Kubernetes'te." }
        failure { echo 'FAILED: Console Output ve kubectl describe ciktilarini kontrol edin.' }
        always {
            sh 'docker logout || true'
            cleanWs()
        }
    }
}

```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2022.png)

**Açıklama:** Deploy stage'deki `docker rm`/`docker run` komutları kaldırıldı. Image `BUILD_NUMBER` ile etiketlenip Docker Hub'a push ediliyor. `sed` ile `IMAGE_PLACEHOLDER` gerçek image adıyla değiştirilip `kubectl apply` ile uygulanıyor: ilk çalıştırmada Deployment oluşturuluyor, sonrakilerde image değiştiği için Rolling Update başlıyor. `kubectl annotate` ile her revizyona build numarası yazılıyor. `kubectl rollout status --timeout=180s`, tüm Pod'lar Ready olana kadar bekliyor; süre içinde tamamlanmazsa exit 1 döndürüyor. `set -e` ve Jenkins'in hata durumunda duran `sh` adımı nedeniyle Deploy stage başarısız oluyor (Bonus'ta gözlendi). kubeconfig ve Docker Hub token'ı `withCredentials` ile yalnızca bu stage süresince kullanılıyor.
****

---

## İlk Deploy — V1 (1.0.0)

### Jenkins build

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2023.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2024.png)

### Kubernetes 3/3 Ready

**Komutlar:**

```bash
kubectl get deploy,rs,pods,svc -n devops-egitim -o wide
```

**Çıktı:**

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2025.png)

### Uygulamaya erişim

**Komutlar:**

```bash
minikube service jenkins-demo-service -n devops-egitim --url
curl http://192.168.49.2:30001
curl http://192.168.49.2:30001/health
for i in $(seq 1 6); do curl -s http://192.168.49.2:30001/ ; echo; done
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2026.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2027.png)

---

## Görev 5 — Rolling Update (V1 → V2) ve Rollback

### 5.1 Versiyon değişikliği

**Terminal 1: Pod değişimi**

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2028.png)

**Terminal 2: ReplicaSet sayıları** 

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2029.png)

**Terminal 3: Kesinti var mı?**

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2030.png)

#### Versiyon değişikliği

Dördüncü bir terminalde:

```jsx
cd ~/projects/kubernetes-jenkins-lab
sed -i "s/const VERSION = '1.0.0'/const VERSION = '2.0.0'/" app.js
git diff
git commit -am "v2.0.0: rolling update testi"
git push
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2031.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2032.png)

### 5.2 Pod değişiminin gözlemi

**Komut:**

```bash
kubectl get pods -n devops-egitim -w
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2033.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2034.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2035.png)

| Aşama | V1 Pod | V2 Pod | Not |
| --- | --- | --- | --- |
| Başlangıç | 3 | 0 | `798fc94679 3 3 3` |
| (Surge) | 3 | 1 | V2 `ksx6z` 1/1; toplam 4 Pod (maxSurge=1) |
| İlk değişim | 2 | 1 | V1 `2f29f` Terminating |
| İkinci değişim | 1 | 2 | V1 `gwd45` Terminating |
| Tamamlandı | 0 | 3 | `8c97595b8 3 3 3`, `798fc94679 0 0 0` |

Image değişince Pod şablonu değişti ve yeni bir ReplicaSet (`8c97595b8`) oluşturuldu. maxSurge=1 nedeniyle önce 1 yeni Pod açıldı (geçici olarak 4 Pod). maxUnavailable=0 ve readiness probe nedeniyle her eski Pod, yeni Pod Ready (1/1) olduktan **sonra** kapatıldı; hazır Pod sayısı hiç 3'ün altına düşmedi. Geçiş ~7 saniye sürdü. Eski ReplicaSet silinmedi, 0 replica ile rollback için saklandı.

Gözlem: Eski Pod'lar `Terminating` → ~30 sn sonra `Error` durumuna geçti. Node.js PID 1 olarak SIGTERM'i yakalamadığı için Kubernetes 30 sn'lik `terminationGracePeriodSeconds` sonunda SIGKILL gönderdi. Terminating Pod'lar Service'ten çıkarıldığı için trafik etkilenmedi.

### 5.3 V2 doğrulama

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2036.png)

**Çıktı:**

```
+ docker push oguztoy8/jenkins-cicd-demo:2
44136fa355b3: Already exists
916b0eb93fde: Layer already exists
...
a3578b7b6cfd: Pushed
912971211a0a: Pushed
2: digest: sha256:24861c1dc4d1...
+ kubectl apply -f -
deployment.apps/jenkins-demo-app configured
service/jenkins-demo-service unchanged
Waiting for deployment "jenkins-demo-app" rollout to finish: 1 out of 3 new replicas have been updated...
Waiting for deployment "jenkins-demo-app" rollout to finish: 2 out of 3 new replicas have been updated...
Waiting for deployment "jenkins-demo-app" rollout to finish: 1 old replicas are pending termination...
deployment "jenkins-demo-app" successfully rolled out
```

**Komutlar:**

```bash
kubectl get deployment jenkins-demo-app -n devops-egitim \
  -o jsonpath='{.spec.template.spec.containers[0].image}'
kubectl get pods -n devops-egitim

```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2037.png)

### 5.4 Rollout history

**Komut:**

```bash
kubectl rollout history deployment/jenkins-demo-app -n devops-egitim
```

**Çıktı:**

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2038.png)

```

```

### 5.5 Rollback (V2 → V1)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2039.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2040.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2041.png)

```jsx
kubectl rollout undo deployment/jenkins-demo-app -n devops-egitim
kubectl rollout status deployment/jenkins-demo-app -n devops-egitim --timeout=300s
kubectl get deployment jenkins-demo-app -n devops-egitim \
  -o jsonpath='{.spec.template.spec.containers[0].image}'; echo
curl http://192.168.49.2:30001
kubectl rollout history deployment/jenkins-demo-app -n devops-egitim
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2042.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2043.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2044.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2045.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2046.png)

**Açıklama:**

> `kubectl rollout undo`, Deployment'ı önceki revizyona döndürdü. Yeni bir ReplicaSet oluşturulmadı; V1'in 0 replica ile saklanan ReplicaSet'i (`798fc94679`) tekrar 3'e büyütüldü, V2'nin ReplicaSet'i (`8c97595b8`) 0'a indi. Geri dönüş de aynı RollingUpdate kurallarıyla yapıldı (maxSurge=1, maxUnavailable=0): her V2 Pod'u, yeni V1 Pod'u Ready olduktan sonra kapatıldı. 0.5 sn aralıklı curl döngüsünde hiç hata görülmedi; yanıt 18:49:07–08 arasında `2.0.0`'dan `1.0.0`'a geçti.
> 
> 
> `rollout history`'de revizyon 1 kayboldu ve 3 olarak göründü: revizyon numarası ReplicaSet'in en son ne zaman aktif olduğunu gösterir, aynı Pod şablonu tekrar kullanıldığında yeni numara alır.
> 
> `kubectl` bir uyarı verdi: undo, `kubectl apply`'ın tuttuğu `last-applied-configuration` kaydını güncellemiyor. Cluster `1.0.0` çalıştırırken Git'teki kod `2.0.0`; bir sonraki pipeline çalışmasında V2 tekrar deploy edilir. `rollout undo` acil müdahale için uygundur; kalıcı geri dönüş Git'te (`git revert`) yapılmalıdır.
> 

---

## Bonus — Başarısız Deployment (Readiness Hatası)

### B.1 Hata senaryosu

**Değişiklik:** `readinessProbe.httpGet.path: /health` → `/not-ready`

**404 doğrulaması:**

```bash
curl -i http://192.168.49.2:30001/not-ready
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2047.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2048.png)

### Terminalleri sırayla aç (build'den ÖNCE)

**Terminal 1: Pod durumu**

```bash
kubectl get pods -n devops-egitim -w
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2049.png)

**Terminal 2: ReplicaSet sayıları**

```bash
kubectl get rs -n devops-egitim -w
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2050.png)

**Terminal 3: Kesinti kontrolü** (build bitene kadar açık kalsın)

```bash
while true; do echo "$(date +%T)$(curl -s -m1 http://192.168.49.2:30001/|| echo HATA)"; sleep 0.5; done
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2051.png)

Üçü de çalışırken Jenkins → `kubernetes-jenkins-lab` → **Şimdi Yapılandır** (build #3).

### B.2 Rollout hatası

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2052.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2053.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2054.png)

**Console Output (özet):**

```

```

**Pod durumu:**

```bash
kubectl get deploy,rs,pods -n devops-egitim -o wide

kubectl get endpointslices -n devops-egitim

NEWPOD=$(kubectl get pods -n devops-egitim --no-headers | awk '$2=="0/1"{print $1; exit}')
echo "Takilan Pod: $NEWPOD"
kubectl describe pod "$NEWPOD" -n devops-egitim | tail -n 15

kubectl get deployment jenkins-demo-app -n devops-egitim \
  -o jsonpath='{range .status.conditions[*]}{.type}={.status} ({.reason}){"\n"}{end}'
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2055.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2056.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2057.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2058.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2059.png)

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2060.png)

**Açıklama:** 

Readiness probe path'i `/not-ready` yapıldı; uygulama bu adrese 404 döndüğü için yeni Pod hiçbir zaman Ready olmadı. Unit testler (`/health` → UP) değişmediği için **Test stage başarılı** geçti: hata koddan değil deployment konfigürasyonundan kaynaklanıyordu.

maxSurge=1 nedeniyle sadece **1 yeni Pod** açıldı (`54cbfb85db-rvpp8`). Durumu `Running` ama `0/1`: container çalışıyor, readiness probe başarısız. `describe` çıktısında ilk denemede `connection refused` (uygulama henüz açılmamıştı), sonraki 62 denemede `HTTP probe failed with statuscode: 404` görüldü.

maxUnavailable=0 nedeniyle yeni Pod Ready olmadan **hiçbir eski Pod kapatılmadı**: V1 ReplicaSet'i `3/3/3` kaldı, Deployment `READY 3/3, AVAILABLE 3`. EndpointSlice'ta yeni Pod `ready=false` olarak işaretlendi; Service trafiği sadece hazır V1 Pod'larına gönderdi. Uygulama tüm süre boyunca erişilebilir kaldı ve `1.0.0` döndü.

Jenkins'teki `kubectl rollout status --timeout=180s` süresi dolunca `timed out waiting for the condition` hatasıyla exit 1 döndü ve Deploy stage başarısız oldu. Jenkins'in fail olması cluster'ı değiştirmedi; takılan Pod rollback'e kadar `0/1` durumda kaldı. Kubernetes'in kendi sınırı (`progressDeadlineSeconds`, 600 sn) dolunca Deployment `Progressing=False (ProgressDeadlineExceeded)` durumuna geçti.

**Docker lab'ı ile karşılaştırma:** Docker'da önce eski container silinip sonra yenisi başlatıldığı için bozuk sürüm ~23 sn canlıda kalmıştı. Kubernetes'te readiness probe + maxUnavailable=0 sayesinde bozuk sürüm hiç trafik almadı.

### B.3 Rollback ve düzeltme

**Komutlar:**

```bash
kubectl rollout undo deployment/jenkins-demo-app -n devops-egitim
kubectl rollout status deployment/jenkins-demo-app -n devops-egitim --timeout=120s
kubectl get rs,pods -n devops-egitim
kubectl rollout history deployment/jenkins-demo-app -n devops-egitim
```

**Çıktı:**

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2061.png)

---

Kubernetes'in `progressDeadlineSeconds` süresi (600 sn) dolunca Deployment `Progressing=False (ProgressDeadlineExceeded)` durumuna geçti; `Available=True` olduğu için servis ayaktaydı.

`kubectl rollout undo` ile önceki revizyona (V1) dönüldü. V1 Pod'ları zaten 3/3 Ready olarak çalıştığı için **hiçbiri yeniden başlatılmadı** (AGE 38m değişmedi); sadece Ready olamayan yeni Pod (`54cbfb85db-rvpp8`) silindi ve bozuk ReplicaSet 0'a indi. Kullanıcı tarafında hiçbir kesinti olmadı.

`rollout history`'de V1'in revizyonu 3'ten 5'e geçti. Başarısız deploy (revizyon 4, Jenkins build #3) kayıtta kaldı.

## Düzeltme:

### Son adım: Kaynağı düzelt ve Git ile cluster'ı eşitle

```bash
sed -i 's|path: /not-ready|path: /health|' kubernetes/deployment.yml
grep -n "path:" kubernetes/deployment.yml
git commit -am "bonus: readinessProbe /health olarak duzeltildi"
git push
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2062.png)

Jenkins → **Şimdi Yapılandır** (build #4). Sonra:

```bash
kubectl get deploy,rs,pods -n devops-egitim -o wide
curl http://192.168.49.2:30001
kubectl rollout history deployment/jenkins-demo-app -n devops-egitim
```

![image.png](Jenkins%20ile%20Kubernetes%20Rolling%20Update%20Otomasyonu/image%2063.png)

#### maxSurge

> Rolling update sırasında, istenen replica sayısının (3) **üzerine** en fazla kaç ek Pod açılabileceğini belirler. `maxSurge: 1` ile güncelleme sırasında en fazla 4 Pod bulunabilir. Kubernetes yeni sürümü, eski bir Pod'u kapatmadan **önce** fazladan bir Pod olarak başlatır; böylece kapasite düşmeden geçiş yapılır. Bedeli, geçiş süresince bir Pod'luk ek kaynak kullanımıdır.
> 
> 
> **Gözlem:** V1 → V2 geçişinde ilk V2 Pod'u (`ksx6z`) Ready olduğunda 3 V1 Pod'u hâlâ çalışıyordu: toplam 4 Pod. Bonus senaryosunda da yalnızca 1 yeni Pod açıldı; o Ready olamadığı için ikinci Pod hiç oluşturulmadı.
> 

#### maxUnavailable

> Rolling update sırasında istenen replica sayısının **altına** en fazla kaç Pod inilebileceğini belirler. `maxUnavailable: 0` ile hazır Pod sayısı hiçbir an 3'ün altına düşmez: eski bir Pod ancak yerine gelen yeni Pod Ready olduktan sonra kapatılır. `maxSurge` ile `maxUnavailable` aynı anda 0 olamaz (`kubectl explain` çıktısı); öyle olsaydı Kubernetes ne yeni Pod açabilir ne eskisini kapatabilirdi.
> 
> 
> **Gözlem:** ReplicaSet sayıları her adımda V1 READY + V2 READY ≥ 3 kaldı. Bonus senaryosunda yeni Pod hiç Ready olmadığı için 3 V1 Pod'unun hiçbiri kapatılmadı; uygulama kesintisiz `1.0.0` döndü.
> 

#### Readiness Probe

> Kubelet'in, bir Pod'un trafik almaya hazır olup olmadığını düzenli aralıklarla kontrol etmesini sağlar. Burada her 5 saniyede bir `GET /health :3000` isteği atılıyor; 200–399 arası cevap gelirse Pod `Ready` (1/1) sayılıyor. Probe başarısız olursa Pod çalışmaya devam eder (`Running`) ama `0/1` olarak işaretlenir: Service'in endpoint listesinde `ready=false` olur ve trafik almaz. Rolling update de readiness'e bağlıdır; yeni Pod Ready olmadan rollout ilerlemez.
> 
> 
> **Gözlem:** Bonus'ta probe `/not-ready` yapılınca yeni Pod `Running 0/1` kaldı; `describe` çıktısında 62 kez `statuscode: 404` görüldü. EndpointSlice'ta `10.244.0.14 ready=false` olarak işaretlendi. Rollout takıldı, Jenkins'in `rollout status` adımı 180 sn sonra fail oldu, Kubernetes 600 sn sonra `ProgressDeadlineExceeded` verdi. Bozuk sürüm hiçbir an trafik almadı.
> 
> **Docker lab'ı ile fark:** Readiness probe ve rolling update olmadan (`docker rm` + `docker run`), sağlık kontrolünü geçemeyen bir sürüm ~23 sn boyunca canlıda kalmıştı.
> 

#### Image aktarımı nasıl sağlandı?

> Jenkins, image'ı host makinedeki Docker Engine'de üretiyor (Docker socket üzerinden). Minikube ise kendi container'ı içinde ayrı bir container runtime (containerd) kullandığı için host'taki image'ları göremiyor. Bu yüzden ortak bir registry olarak **Docker Hub** kullanıldı:
> 
> 1. **Build** stage'i `jenkins-cicd-demo:${BUILD_NUMBER}` image'ını üretir.
> 2. **Deploy** stage'i `dockerhub-creds` credential'ı (Personal Access Token) ile `docker login --password-stdin` yapar, image'ı `oguztoy8/jenkins-cicd-demo:${BUILD_NUMBER}` olarak etiketleyip push eder, ardından `docker logout` yapar.
> 3. `deployment.yml`'deki `IMAGE_PLACEHOLDER`, `sed` ile bu image adıyla değiştirilip `kubectl apply` ile uygulanır.
> 4. Minikube'daki kubelet image'ı Docker Hub'dan çeker (`describe` çıktısı: `Successfully pulled image "oguztoy8/jenkins-cicd-demo:3"`).
> 
> Repository public olduğu için Pod'ların image çekmek için ek bir `imagePullSecrets` tanımına ihtiyacı olmadı. Push edilen digest, Build stage'inde üretilen manifest digest'iyle aynı; yani cluster'a giden image birebir Jenkins'in build ve test ettiği image. Build'ler arasında base image katmanları tekrar gönderilmedi (`Layer already exists`); sadece değişen uygulama katmanı push edildi.
>