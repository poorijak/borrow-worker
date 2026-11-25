// =================================================================
// HELPER FUNCTION: ส่ง Notification ไปยัง n8n Webhook
// =================================================================

def sendNotificationToN8n(String status, String stageName, String imageTag, String containerName, String appUrl) {
    script {
        withCredentials([string(credentialsId: 'n8n-webhook', variable: 'N8N_WEBHOOK_URL')]) {
            def payload = [
                project  : env.JOB_NAME,
                stage    : stageName,
                status   : status,
                build    : env.BUILD_NUMBER,
                image    : "${env.DOCKER_REPO}:${imageTag}",
                container: containerName,
                url      : appUrl,
                timestamp: new Date().format("yyyy-MM-dd'T'HH:mm:ssXXX")
            ]
            def body = groovy.json.JsonOutput.toJson(payload)
            try {
                httpRequest acceptType: 'APPLICATION_JSON',
                            contentType: 'APPLICATION_JSON',
                            httpMode: 'POST',
                            requestBody: body,
                            url: N8N_WEBHOOK_URL,
                            validResponseCodes: '200:299'
                echo "n8n webhook (${status}) sent successfully."
            } catch (err) {
                echo "Failed to send n8n webhook (${status}): ${err}"
            }
        }
    }
}

def deployWorker(String service, String targetEnv, String imageTag) {
    def rag = service == 'worker-rag'
    def host = rag ? params.RAG_REMOTE_HOST.trim() : params.WORKER_REMOTE_HOST.trim()
    def directory = rag ? params.RAG_APP_DIR.trim() : params.WORKER_APP_DIR.trim()
    def container = rag ? "borrow-worker-rag-${targetEnv}" : "borrow-worker-${targetEnv}"
    def entryPoint = rag ? 'dist/src/main-rag.js' : 'dist/src/main.js'

    withEnv([
        "DEPLOY_HOST=${host}", "DEPLOY_DIR=${directory}",
        "DEPLOY_IMAGE=${env.DOCKER_REPO}:${imageTag}",
        "DEPLOY_CONTAINER=${container}", "DEPLOY_ENTRY=${entryPoint}"
    ]) {
        sshagent(credentials: [env.SSH_CREDENTIALS_ID]) {
            sh '''
                set -eu
                ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new "$REMOTE_USER@$DEPLOY_HOST" "
                    set -eu
                    test -f '$DEPLOY_DIR/.env'
                    docker pull '$DEPLOY_IMAGE'
                    docker stop --time 300 '$DEPLOY_CONTAINER' || true
                    docker rm '$DEPLOY_CONTAINER' || true
                    docker run -d --name '$DEPLOY_CONTAINER' --init --env-file '$DEPLOY_DIR/.env' --restart unless-stopped --stop-timeout 300 -e NODE_ENV=production -e TZ=Asia/Bangkok --log-opt max-size=10m --log-opt max-file=3 '$DEPLOY_IMAGE' node '$DEPLOY_ENTRY'
                    docker inspect --format '{{.State.Running}}' '$DEPLOY_CONTAINER' | grep -qx true
                    docker ps --filter 'name=$DEPLOY_CONTAINER'
                "
            '''
        }
    }
    sendNotificationToN8n('success', "Deploy ${service} ${targetEnv}", imageTag,
        container, "${host} (${targetEnv})")
}

pipeline {
    agent any

    options {
        skipDefaultCheckout(true)
        disableConcurrentBuilds()
    }

    environment {
        DOCKER_HUB_CREDENTIALS_ID = 'dockerhub-cred'
        DOCKER_REPO = 'poorijak556/borrow-cmm-worker'
        SSH_CREDENTIALS_ID = 'remote-deploy-borrow-worker'
        REMOTE_USER = 'deploy'
    }

    parameters {
        choice(name: 'ACTION', choices: ['Build & Deploy', 'Rollback'], description: 'เลือก Action')
        choice(name: 'DEPLOY_SERVICE', choices: ['both', 'worker', 'rag'], description: 'เลือก deploy worker ปกติ, RAG หรือทั้งคู่')
        string(name: 'WORKER_REMOTE_HOST', defaultValue: '192.168.1.58', description: 'IP/DNS ของ LXC worker ปกติ')
        string(name: 'RAG_REMOTE_HOST', defaultValue: '192.168.1.59', description: 'IP/DNS ของ LXC RAG (ต้องกรอกเมื่อเลือก rag หรือ both)')
        string(name: 'WORKER_APP_DIR', defaultValue: '/home/deploy/apps/borrow-worker', description: 'โฟลเดอร์บน LXC worker ที่มี .env ของ environment นี้')
        string(name: 'RAG_APP_DIR', defaultValue: '/home/deploy/apps/borrow-worker-rag', description: 'โฟลเดอร์บน LXC RAG ที่มี .env ของ environment นี้')
        string(name: 'ROLLBACK_TAG', defaultValue: '', description: 'Image tag ที่เคย push แล้วสำหรับ rollback')
        choice(name: 'ROLLBACK_TARGET', choices: ['dev', 'prod'], description: 'Environment สำหรับ rollback')
    }

    stages {
        stage('Validate targets') {
            steps {
                script {
                    def targets = params.DEPLOY_SERVICE == 'both' ? ['worker', 'rag'] : [params.DEPLOY_SERVICE]
                    targets.each { target ->
                        def host = target == 'rag' ? params.RAG_REMOTE_HOST.trim() : params.WORKER_REMOTE_HOST.trim()
                        def directory = target == 'rag' ? params.RAG_APP_DIR.trim() : params.WORKER_APP_DIR.trim()
                        if (!(host ==~ /[A-Za-z0-9][A-Za-z0-9.-]*/)) {
                            error "กรุณาระบุ IP/DNS ของ ${target} ใน Build parameters"
                        }
                        if (!(directory ==~ /\/[A-Za-z0-9_.\/-]+/)) {
                            error "APP_DIR ของ ${target} ต้องเป็น absolute path และไม่มีช่องว่าง"
                        }
                    }
                    if (params.ACTION == 'Rollback') {
                        if (!(params.ROLLBACK_TAG.trim() ==~ /[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}/)) {
                            error 'กรุณาระบุ ROLLBACK_TAG ที่ถูกต้อง'
                        }
                        env.IMAGE_TAG = params.ROLLBACK_TAG.trim()
                        env.DEPLOY_ENV = params.ROLLBACK_TARGET
                    } else {
                        if (!(env.BRANCH_NAME in ['develop', 'main'])) {
                            error 'Deploy รองรับ branch develop (staging) และ main (production)'
                        }
                        env.DEPLOY_ENV = env.BRANCH_NAME == 'main' ? 'prod' : 'dev'
                    }
                }
            }
        }

        stage('Checkout') {
            steps { checkout scm }
        }

        stage('Build & Push Docker Image') {
            when { expression { params.ACTION == 'Build & Deploy' } }
            options { retry(3) }
            steps {
                script {
                    if (env.BRANCH_NAME == 'main') {
                        env.IMAGE_TAG = sh(script: 'git rev-parse --short HEAD', returnStdout: true).trim()
                    } else {
                        env.IMAGE_TAG = "dev-${env.BUILD_NUMBER}"
                    }
                    docker.withRegistry('https://index.docker.io/v1/', env.DOCKER_HUB_CREDENTIALS_ID) {
                        def image = docker.build("${env.DOCKER_REPO}:${env.IMAGE_TAG}", '--target production .')
                        image.push()
                        if (env.BRANCH_NAME == 'main') image.push('latest')
                    }
                }
            }
        }

        stage('Approval for Production') {
            when { expression { params.ACTION == 'Build & Deploy' && env.DEPLOY_ENV == 'prod' } }
            steps {
                timeout(time: 1, unit: 'HOURS') {
                    input message: "Deploy ${params.DEPLOY_SERVICE} image '${env.IMAGE_TAG}' to PRODUCTION?"
                }
            }
        }

        stage('Deploy regular worker') {
            when { expression { params.DEPLOY_SERVICE in ['worker', 'both'] } }
            steps {
                script { deployWorker('worker', env.DEPLOY_ENV, env.IMAGE_TAG) }
            }
        }

        stage('Deploy RAG worker') {
            when { expression { params.DEPLOY_SERVICE in ['rag', 'both'] } }
            steps {
                script { deployWorker('worker-rag', env.DEPLOY_ENV, env.IMAGE_TAG) }
            }
        }
    }

    post {
        always { cleanWs() }
        failure {
            sendNotificationToN8n('failed', 'Pipeline Failed', env.IMAGE_TAG ?: 'N/A',
                params.DEPLOY_SERVICE ?: 'N/A', env.DEPLOY_ENV ?: 'N/A')
        }
    }
}
