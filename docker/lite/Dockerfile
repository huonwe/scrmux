FROM alpine:latest

ARG TARGETARCH
ARG BINARY_PATH=dist/scrmux-linux-${TARGETARCH}

RUN apk add --no-cache \
    android-tools \
    ffmpeg \
    mesa-va-gallium \
    v4l-utils \
    ca-certificates \
    tzdata \
    && if [ "$TARGETARCH" = "amd64" ] || [ "$(uname -m)" = "x86_64" ]; then \
        apk add --no-cache intel-media-driver onevpl-intel-gpu; \
    fi

WORKDIR /scrmux

COPY --chmod=755 ${BINARY_PATH} ./scrmux

ENV DATA_DIR="./data"

ENTRYPOINT ["./scrmux"]

