FROM node:22-alpine AS frontend-builder

WORKDIR /frontend

COPY frontend/package.json frontend/package-lock.json /frontend/
RUN npm ci

COPY frontend/index.html frontend/tsconfig.json frontend/tsconfig.app.json frontend/tsconfig.node.json frontend/vite.config.ts /frontend/
COPY shared /shared
COPY frontend/public /frontend/public
COPY frontend/src /frontend/src
RUN npm run build


FROM rust:1-slim AS film35-builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    git \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN git init /tmp/negs \
    && cd /tmp/negs \
    && git remote add origin https://github.com/noahhaasis/negs.git \
    && git fetch --depth 1 origin 91bf26d8420ce77f8a6cd957af82519fdc088b91 \
    && git checkout FETCH_HEAD

COPY backend/film35_cli /tmp/negs/crates/film35-cli
RUN sed -i 's|"crates/spektrafilm-io",|"crates/spektrafilm-io",\n    "crates/film35-cli",|' /tmp/negs/Cargo.toml \
    && cargo build --release --manifest-path /tmp/negs/Cargo.toml -p film35-cli --bin film35


FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    FRONTEND_DIST_DIR=/app/frontend_dist \
    FILM35_CLI_PATH=/usr/local/bin/film35 \
    FILM35_DATA_DIR=/opt/film35/data

RUN apt-get update && apt-get install -y --no-install-recommends \
    libimage-exiftool-perl \
    curl \
    sqlite3 \
    fonts-dejavu-core \
    fonts-wqy-microhei \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY backend/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

COPY --from=film35-builder /tmp/negs/target/release/film35 /usr/local/bin/film35
COPY --from=film35-builder /tmp/negs/data/borders/35mm/material.png /opt/film35/data/borders/35mm/material.png
COPY modal_worker/profiles/house_calibration.json /app/house_calibration.json
COPY shared /app/shared
COPY backend/alembic.ini /app/alembic.ini
COPY backend/alembic /app/alembic
COPY backend/app /app/app
COPY --from=frontend-builder /frontend/dist /app/frontend_dist

EXPOSE 8090

CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port ${APP_PORT:-8090} --workers 1"]
