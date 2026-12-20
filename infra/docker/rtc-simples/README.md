# Sidecar RTC — Simples Nacional

Coloque aqui o JAR oficial `calculadora-rtc-simples-nacional` da Receita Federal e atualize o `Dockerfile`.

Subir com:

```bash
docker compose -f infra/docker-compose.yml --profile rtc up -d rtc-simples
```

A porta é publicada apenas em `127.0.0.1:8082`.
