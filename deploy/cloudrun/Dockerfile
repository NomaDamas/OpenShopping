# The demand experiment on Cloud Run (docs/EXPERIMENT_GCP.md). Built on the Mac by scripts/gcp-deploy.sh from a staged context
# of this repo only: server/  engine/ (the in-process engine)  src/lib/  dist/ (the web build)  package.json
# No secrets in the image: keys arrive as env from Secret Manager at run time.
FROM mirror.gcr.io/library/node:22-slim
ENV NODE_ENV=production HOWMUCH_DATA_DIR=/tmp/howmuch NODE_OPTIONS=--disable-warning=ExperimentalWarning
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY src/lib ./src/lib
COPY dist ./dist
COPY engine ./engine
# The app's files belong to root and are read-only for everyone; the service runs as the unprivileged "node" user and writes
# only to /tmp (counters, spend, waitlist, sqlite caches — copied to the state bucket by server/gcs-state.mjs).
RUN chown -R root:root /app && chmod -R a-w,a+rX /app
USER node
EXPOSE 8080
CMD ["node", "server/cloudrun.mjs"]
