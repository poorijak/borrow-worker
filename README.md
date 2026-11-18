# borrow-worker

## Deploy on separate servers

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

## One Jenkins pipeline, two LXC targets

The `Jenkinsfile` builds and pushes one production image, then deploys that tag
to the selected LXC targets over SSH. No additional Jenkins job is needed.

1. Install Docker Engine and Docker Compose v2 on both LXC servers. The `deploy`
   user must be able to run Docker. Log in to the registry there if required.
2. Create the application directories and their `.env` files on each server.
   Use separate directories and `.env` files for staging and production.
3. In Jenkins, use **Build with Parameters**:
   - `DEPLOY_SERVICE`: `worker`, `rag`, or `both`.
   - `WORKER_REMOTE_HOST`: existing worker LXC; defaults to `192.168.1.58`.
   - `RAG_REMOTE_HOST`: enter the new RAG LXC's IP or DNS name.
   - `WORKER_APP_DIR` / `RAG_APP_DIR`: directories containing that environment's
     `.env`. The pipeline uploads the matching Compose file automatically.
   Both LXC targets use the Jenkins credential `remote-deploy-borrow-worker`.
   Add its public key to `/home/deploy/.ssh/authorized_keys` on both servers.

`develop` deploys staging (`dev`); `main` deploys production (`prod`) after the
existing approval step. The regular container retains the existing names
`borrow-worker-dev` / `borrow-worker-prod`. RAG uses
`borrow-worker-rag-dev` / `borrow-worker-rag-prod`.

The target directories must contain the correct application secrets before
deployment. Jenkins does not copy `.env` from its workspace. It checks the
Compose configuration and pulls the new image before replacing a running
container. A matching legacy `docker run` container is stopped and recreated
under Compose. The two deploy stages run sequentially; if one fails, previously
deployed targets remain on their deployed versions.

For rollback, select `ACTION=Rollback`, set `ROLLBACK_TAG` and `ROLLBACK_TARGET`,
and choose which service(s) to roll back. Checkout still runs to obtain the
deployment files, but image building is skipped.

After a successful deployment, `.release-worker.env` or
`.release-worker-rag.env` records the deployed image and container name. For
manual operations, use the same Compose project as Jenkins, for example:

```bash
docker compose --env-file .env --env-file .release-worker.env -p borrow-worker-dev -f docker-compose.worker.yaml ps
docker compose --env-file .env --env-file .release-worker-rag.env -p borrow-rag-dev -f docker-compose.rag.yaml logs -f worker-rag
```

The deployment wait verifies that the container starts, not that a queue job has
completed. Inspect worker logs to verify Redis connections and queue consumers.
