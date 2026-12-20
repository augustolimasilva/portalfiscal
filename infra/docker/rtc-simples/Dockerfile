# Placeholder do sidecar RTC Simples Nacional (Java 25).
# Substitua este Dockerfile quando o JAR oficial da Receita Federal estiver disponível.
# Até lá, o serviço fica no profile Compose `rtc` e não sobe no `docker compose up` padrão.
FROM eclipse-temurin:25-jre

WORKDIR /app

# Copie o JAR oficial para este diretório e ajuste o ENTRYPOINT.
# COPY calculadora-rtc-simples-nacional.jar /app/app.jar

EXPOSE 8082

CMD ["sh", "-c", "echo 'RTC Simples JAR ainda não versionado neste repositório. Adicione o artefato oficial em infra/docker/rtc-simples/.' >&2; sleep infinity"]
