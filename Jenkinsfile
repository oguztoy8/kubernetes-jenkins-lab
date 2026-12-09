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
