FROM debian:trixie-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates clamav clamav-freshclam python3 python3-pil \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --gid 10001 scanner \
 && useradd --uid 10001 --gid 10001 --no-create-home scanner \
 && install -d -o 10001 -g 10001 /scan-socket /signatures
COPY scan.py freshclam.conf /opt/beastyard/
ENV CLAM_DATABASE=/signatures SCANNER_SOCKET=/scan-socket/clam.sock
USER 10001:10001
CMD ["python3", "-B", "/opt/beastyard/scan.py"]
