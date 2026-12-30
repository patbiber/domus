# 3dach-wecker: Python + ssh-Client (zum Ausschalten des Render-PCs). Benutzer mit UID 1000, sonst verweigert ssh.
FROM python:3.13-alpine
RUN apk add --no-cache openssh-client && adduser -D -u 1000 wecker
