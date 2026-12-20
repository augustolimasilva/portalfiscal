# Sidecar RTC — Regime Regular

Coloque aqui o JAR oficial `calculadora-rtc-regime-regular` da Receita Federal e atualize o `Dockerfile`.

Subir com:

```bash
docker compose -f infra/docker-compose.yml --profile rtc up -d rtc-regular
```

A porta é publicada apenas em `127.0.0.1:8081`.
