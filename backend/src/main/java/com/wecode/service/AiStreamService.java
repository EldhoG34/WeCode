package com.wecode.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.wecode.dto.WeCodeDtos.AiStreamRequest;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@Service
public class AiStreamService {

    private static final Logger log = LoggerFactory.getLogger(AiStreamService.class);

    private final ObjectMapper objectMapper;
    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(15))
            .build();
    private final ExecutorService executor = Executors.newCachedThreadPool();

    @Value("${wecode.ai.gemini-api-key:}")
    private String geminiApiKey;

    private static final String DEFAULT_MODEL = "gemini-helium";

    @Value("${wecode.ai.model:" + DEFAULT_MODEL + "}")
    private String modelName;

    public AiStreamService(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public SseEmitter stream(AiStreamRequest req) {
        SseEmitter emitter = new SseEmitter(120_000L);
        executor.execute(() -> runStream(emitter, req));
        return emitter;
    }

    private void runStream(SseEmitter emitter, AiStreamRequest req) {
        try {
            if (geminiApiKey == null || geminiApiKey.isBlank()) {
                sendEvent(emitter, Map.of(
                        "type", "error",
                        "error", "GEMINI_API_KEY is not configured on the Spring Boot backend."
                ));
                emitter.complete();
                return;
            }

            String resolvedModel = normalizeModelName(modelName);
            String endpoint = "https://generativelanguage.googleapis.com/v1beta/models/"
                    + resolvedModel + ":streamGenerateContent?alt=sse";

            Map<String, Object> body = buildGeminiPayload(req);
            String jsonBody = objectMapper.writeValueAsString(body);

            HttpRequest httpReq = HttpRequest.newBuilder()
                    .uri(URI.create(endpoint))
                    .header("Content-Type", "application/json")
                    .header("x-goog-api-key", geminiApiKey.trim())
                    .timeout(Duration.ofSeconds(90))
                    .POST(HttpRequest.BodyPublishers.ofString(jsonBody, StandardCharsets.UTF_8))
                    .build();

            HttpResponse<java.io.InputStream> response =
                    httpClient.send(httpReq, HttpResponse.BodyHandlers.ofInputStream());

            if (response.statusCode() >= 400) {
                String errorBody = "";
                try (java.io.InputStream errStream = response.body()) {
                    errorBody = new String(errStream.readAllBytes(), StandardCharsets.UTF_8);
                } catch (Exception ignored) {
                    // keep empty
                }
                String detail = extractProviderErrorMessage(errorBody);
                String truncated = errorBody.length() > 500 ? errorBody.substring(0, 500) : errorBody;
                log.warn("Gemini API returned status {} for model '{}': {}",
                        response.statusCode(), resolvedModel, truncated);
                String clientError = detail.isEmpty()
                        ? "AI provider returned status " + response.statusCode() + " (model: " + resolvedModel + ")"
                        : "AI provider returned status " + response.statusCode() + ": " + detail;
                sendEvent(emitter, Map.of(
                        "type", "error",
                        "error", clientError
                ));
                emitter.complete();
                return;
            }

            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(response.body(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    if (!line.startsWith("data:")) continue;
                    String data = line.substring(5).trim();
                    if (data.isEmpty() || "[DONE]".equals(data)) continue;
                    JsonNode root = objectMapper.readTree(data);
                    JsonNode parts = root.path("candidates").path(0).path("content").path("parts");
                    if (parts.isArray()) {
                        for (JsonNode part : parts) {
                            String text = part.path("text").asText("");
                            if (!text.isEmpty()) {
                                sendEvent(emitter, Map.of("type", "delta", "text", text));
                            }
                        }
                    }
                }
            }

            sendEvent(emitter, Map.of("type", "done"));
            emitter.complete();
        } catch (Exception ex) {
            log.error("AI stream error", ex);
            try {
                sendEvent(emitter, Map.of("type", "error", "error", "Unable to stream AI response."));
                emitter.complete();
            } catch (Exception ignored) {
                emitter.completeWithError(ex);
            }
        }
    }

    private Map<String, Object> buildGeminiPayload(AiStreamRequest req) {
        String mode = req.mode() == null ? "chat" : req.mode();
        String systemPrompt = "You are the coding assistant inside WeCode. Mode: " + mode
                + ". Give concise, accurate engineering help with clean fenced code blocks when suggesting code.";

        StringBuilder userPrompt = new StringBuilder();
        if (req.fileName() != null && !req.fileName().isBlank()) {
            userPrompt.append("Active file: ").append(req.fileName())
                    .append(" (").append(req.language() == null ? "plaintext" : req.language()).append(")\n");
        }
        if (req.selectedCode() != null && !req.selectedCode().isBlank()) {
            userPrompt.append("Selected code:\n```\n").append(req.selectedCode()).append("\n```\n");
        } else if (req.code() != null && !req.code().isBlank()) {
            String trimmed = req.code().length() > 16000 ? req.code().substring(0, 16000) : req.code();
            userPrompt.append("File contents:\n```\n").append(trimmed).append("\n```\n");
        }
        if (req.lastError() != null && !req.lastError().isBlank()) {
            userPrompt.append("Last error output:\n").append(req.lastError()).append("\n");
        }
        userPrompt.append("\nRequest: ").append(req.prompt());

        List<Map<String, Object>> contents = new ArrayList<>();
        if (req.history() != null) {
            for (AiStreamRequest.HistoryItem item : req.history()) {
                if (item.content() == null || item.content().isBlank()) continue;
                String role = "assistant".equalsIgnoreCase(item.role()) ? "model" : "user";
                contents.add(Map.of(
                        "role", role,
                        "parts", List.of(Map.of("text", item.content()))
                ));
            }
        }
        contents.add(Map.of(
                "role", "user",
                "parts", List.of(Map.of("text", userPrompt.toString()))
        ));

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("systemInstruction", Map.of("parts", List.of(Map.of("text", systemPrompt))));
        body.put("contents", contents);
        return body;
    }

    private String normalizeModelName(String raw) {
        if (raw == null || raw.isBlank()) {
            return DEFAULT_MODEL;
        }
        String trimmed = raw.trim();
        if (trimmed.startsWith("models/")) {
            trimmed = trimmed.substring("models/".length()).trim();
        }
        return trimmed.isEmpty() ? DEFAULT_MODEL : trimmed;
    }

    private String extractProviderErrorMessage(String errorBody) {
        if (errorBody == null || errorBody.isBlank()) {
            return "";
        }
        try {
            JsonNode root = objectMapper.readTree(errorBody);
            String msg = root.path("error").path("message").asText("").trim();
            if (!msg.isEmpty()) {
                return msg.length() > 300 ? msg.substring(0, 300) : msg;
            }
        } catch (Exception ignored) {
            // fallback to empty string if response body isn't JSON
        }
        return "";
    }

    private void sendEvent(SseEmitter emitter, Map<String, Object> payload) throws Exception {
        String json = objectMapper.writeValueAsString(payload);
        emitter.send(SseEmitter.event().data(json));
    }
}
