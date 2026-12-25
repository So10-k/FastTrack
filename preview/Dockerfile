FROM debian:trixie-slim
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 HOME=/tmp PYTHONDONTWRITEBYTECODE=1
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3-uno libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui \
    fonts-liberation2 fonts-crosextra-carlito fonts-crosextra-caladea fonts-dejavu-core \
    fonts-noto-core fonts-noto-cjk && \
    rm -rf /var/lib/apt/lists/* && \
    install -d -m 0700 -o 1000 -g 1000 /run/preview
WORKDIR /app
COPY server.py convert.py ./
USER 1000:1000
CMD ["/usr/bin/python3", "-I", "-B", "/app/server.py"]
