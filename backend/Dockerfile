# Multi-stage Dockerfile for deploying WeCode Spring Boot backend on Render
FROM maven:3.9.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
RUN mvn -B -q dependency:go-offline
COPY src ./src
RUN mvn -B -q clean package -DskipTests

FROM eclipse-temurin:21-jre-alpine
WORKDIR /app
RUN addgroup -S wecode && adduser -S wecode -G wecode
COPY --from=build /app/target/*.jar app.jar
RUN chown wecode:wecode app.jar
USER wecode
EXPOSE 8080
ENTRYPOINT ["sh", "-c", "exec java -Dserver.port=${PORT:-8080} -jar app.jar"]
