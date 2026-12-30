# 3dach-worker: Docker-CLI (startet ODM als Geschwister-Container) + Python für worker.py
FROM docker:27-cli
RUN apk add --no-cache python3
COPY worker.py pvsol.py /
CMD ["python3", "-u", "/worker.py"]
