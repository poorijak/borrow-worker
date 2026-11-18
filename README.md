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
