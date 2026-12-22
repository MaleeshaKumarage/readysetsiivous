# Development rehearsal only; production promotion requires the separate rollout gate.
FROM maven:3.9.11-eclipse-temurin-21@sha256:6fdc855a6ed81d288ca7ca37ac6ff5e9308b612485c0801d70b25a858c83d237 AS build
WORKDIR /src
COPY pom.xml ./
COPY src ./src
RUN mvn -B -ntp package

# Keycloak 26.8.3 multi-arch index (quay.io tag 26.8.3, checked 2026-12-22).
FROM quay.io/keycloak/keycloak@sha256:d4b6ba7b426d96b94d4b47d631d6eaa435c86a4857785491522aec92c51bc222
COPY --from=build --chown=keycloak:keycloak /src/target/cleaning-identity-extension-0.1.0-dev.jar /opt/keycloak/providers/cleaning-identity-extension.jar
