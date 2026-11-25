# borrow-worker

## Optional manual deployment with Compose

Both workers use the same production image. Each Compose file starts a different
entry point:

| Server | Compose file | Entry point | Module |
| --- | --- | --- | --- |
| Regular worker | `docker-compose.worker.yaml` | `dist/src/main.js` | `AppModule` |
| RAG worker | `docker-compose.rag.yaml` | `dist/src/main-rag.js` | `RagModule` |

### Build and publish the image

Run from this directory on your build machine or CI. Replace the example registry
and tag with your own. Build for the target server's architecture.

```bash
docker build --target production -t registry.example.com/borrow-worker:release-tag .
docker push registry.example.com/borrow-worker:release-tag
```

### Configure each server

Copy the appropriate Compose file and `server.env.example` to its VM, then:

```bash
cp server.env.example .env
```

Edit `.env` to set `WORKER_IMAGE`, the shared database/Redis addresses, and the
credentials required by that worker. The regular worker needs Resend and approval
settings; the RAG worker needs R2 and Jina credentials. Set `JWT_SECRET` to the same
value as the API for modules that use JWT.

Use a private IP or DNS name reachable from both VMs for `DATABASE_URL` and
`REDIS_HOST`. Names such as `pgdb` and `redis` from the API's Docker network do not
resolve across separate servers. `localhost` inside a container refers to that
container. Both workers and the API must connect to the same Redis database and
queue prefix. Allow the worker VMs to reach the configured database/Redis ports.

For a private image registry, run `docker login` on each server before pulling.

### Regular worker VM

```bash
docker compose -f docker-compose.worker.yaml pull
docker compose -f docker-compose.worker.yaml up -d
docker compose -f docker-compose.worker.yaml logs -f worker
```

### RAG worker VM

```bash
docker compose -f docker-compose.rag.yaml pull
docker compose -f docker-compose.rag.yaml up -d
docker compose -f docker-compose.rag.yaml logs -f worker-rag
```

These files do not mount source code or `node_modules` and do not start databases,
Redis, or migrations. Prisma Client is generated when the image is built. To
deploy an update, set the new image tag in `.env`, then run `pull` and `up -d` again.

## Jenkins deployment to two LXC targets

The pipeline builds and pushes one image, then uses SSH to run
`docker pull`, `docker stop`, `docker rm`, and `docker run` on each selected LXC.
It does not use Compose, scp, a separate deployment script, or release env files.

| Target | Default LXC | Container on develop | Entry point |
| --- | --- | --- | --- |
| worker | 192.168.1.58 | borrow-worker-dev | dist/src/main.js |
| rag | 192.168.1.59 | borrow-worker-rag-dev | dist/src/main-rag.js |

Prepare Docker and the application's `.env` on each server. Both servers use the
Jenkins SSH credential `remote-deploy-borrow-worker`; add its public key to
`/home/deploy/.ssh/authorized_keys` on each server. The `deploy` user must be able
to run Docker. Log in to the image registry there if required.

In **Build with Parameters**, select `DEPLOY_SERVICE=worker`, `rag`, or `both`.
Set `WORKER_REMOTE_HOST` / `RAG_REMOTE_HOST` to the LXC addresses and
`WORKER_APP_DIR` / `RAG_APP_DIR` to the directories containing their `.env` files.
Jenkins reads the existing `.env` on the LXC; it does not upload application secrets.

`develop` deploys staging (`dev`). `main` deploys production (`prod`) after the
existing approval step. Use the correct hosts and separate env directories for
each environment. Production container names end in `-prod` instead of `-dev`.

The pipeline pulls the image before stopping the old container. Existing
containers with the target name, including Compose-created containers, are
replaced by `docker run`. The two deploy stages run sequentially; if one fails,
the other target is not automatically rolled back.

For rollback, select `ACTION=Rollback`, set `ROLLBACK_TAG` and `ROLLBACK_TARGET`,
and choose which service(s) to roll back. Image building is skipped.

Inspect the deployed workers directly:

```bash
docker logs -f borrow-worker-dev
docker logs -f borrow-worker-rag-dev
```

The pipeline checks that the container is running immediately after startup.
Inspect logs to verify application startup, Redis connections, and queue consumers.
