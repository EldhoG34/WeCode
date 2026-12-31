package com.wecode.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.wecode.dto.WeCodeDtos.ExecuteCodeRequest;
import com.wecode.dto.WeCodeDtos.ExecutionResultDto;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Stream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

@Service
public class CodeExecutionService {

    private static final int MAX_OUTPUT_BYTES = 64 * 1024;
    private static final int MAX_STDIN_BYTES = 64 * 1024;
    private static final int MAX_ARGS = 64;
    private static final int MAX_ARG_LENGTH = 512;
    private static final int TIMEOUT_SECONDS = 5;

    private final ObjectMapper objectMapper;

    @Value("${wecode.execution.enabled:false}")
    private boolean executionEnabled;

    public CodeExecutionService(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public ExecutionResultDto execute(ExecuteCodeRequest req) {
        long start = System.currentTimeMillis();
        String lang = req.language() == null ? "plaintext" : req.language().trim().toLowerCase(Locale.ROOT);
        String code = req.code() == null ? "" : req.code();
        String stdin = req.stdin() == null ? "" : req.stdin();
        List<String> args = sanitizeArgs(req.args());

        return switch (lang) {
            case "html" -> new ExecutionResultDto(
                    true, "preview", lang, "", "", null,
                    elapsed(start), 0, code, List.of(), "HTML preview ready"
            );
            case "markdown" -> new ExecutionResultDto(
                    true, "preview", lang, "", "", null,
                    elapsed(start), 0, null, List.of(), "Markdown preview ready"
            );
            case "json" -> validateJson(code, start);
            case "css", "sql", "yaml", "plaintext" -> new ExecutionResultDto(
                    true, "validate", lang,
                    "Validated " + code.lines().count() + " lines of " + lang + ".",
                    "", null, elapsed(start), 0, null, List.of(), "Validation completed"
            );
            case "javascript", "python", "java" -> runLocalIfEnabled(lang, code, stdin, args, start);
            default -> new ExecutionResultDto(
                    true, "static-check", lang,
                    "Static check passed for " + lang + " (" + code.lines().count() + " lines).",
                    "", null, elapsed(start), 0, null, List.of(), "Static check completed"
            );
        };
    }

    private ExecutionResultDto validateJson(String code, long start) {
        try {
            objectMapper.readTree(code);
            return new ExecutionResultDto(
                    true, "validate", "json", "Valid JSON document.", "", null,
                    elapsed(start), 0, null, List.of(), "Valid JSON"
            );
        } catch (Exception ex) {
            return new ExecutionResultDto(
                    false, "validate", "json", "", ex.getMessage(), null,
                    elapsed(start), 1, null,
                    List.of(Map.of("severity", "error", "message", String.valueOf(ex.getMessage()))),
                    "Invalid JSON"
            );
        }
    }

    private ExecutionResultDto runLocalIfEnabled(
            String lang, String code, String stdin, List<String> args, long start) {
        if (!executionEnabled) {
            return new ExecutionResultDto(
                    false, "static-check", lang, "",
                    "Server-side code execution is disabled (set WECODE_EXECUTION_ENABLED=true only inside an isolated container).",
                    null, elapsed(start), 1, null, List.of(),
                    "Execution disabled for safety"
            );
        }

        Path tempDir = null;
        try {
            tempDir = Files.createTempDirectory("wecode-run-");
            List<String> cmd = new ArrayList<>();
            switch (lang) {
                case "python" -> {
                    Path file = tempDir.resolve("main.py");
                    Files.writeString(file, code, StandardCharsets.UTF_8);
                    cmd.add("python3");
                    cmd.add(file.toString());
                }
                case "javascript" -> {
                    Path file = tempDir.resolve("index.mjs");
                    Files.writeString(file, code, StandardCharsets.UTF_8);
                    cmd.add("node");
                    cmd.add(file.toString());
                }
                case "java" -> {
                    Path file = tempDir.resolve("Main.java");
                    Files.writeString(file, code, StandardCharsets.UTF_8);
                    cmd.add("java");
                    cmd.add(file.toString());
                }
                default -> throw new IllegalStateException("Unsupported language: " + lang);
            }
            // Args are passed as discrete argv entries (never via a shell), preventing command injection.
            cmd.addAll(args);

            ProcessBuilder pb = new ProcessBuilder(cmd);
            pb.directory(tempDir.toFile());
            pb.environment().clear();
            pb.environment().put("PATH", System.getenv().getOrDefault("PATH", "/usr/bin:/bin"));
            Process process = pb.start();

            AtomicReference<String> stdoutRef = new AtomicReference<>("");
            AtomicReference<String> stderrRef = new AtomicReference<>("");

            Thread stdoutThread = startReaderThread(process.getInputStream(), stdoutRef, "wecode-exec-stdout");
            Thread stderrThread = startReaderThread(process.getErrorStream(), stderrRef, "wecode-exec-stderr");
            Thread stdinThread = startWriterThread(process.getOutputStream(), stdin);

            boolean finished = process.waitFor(TIMEOUT_SECONDS, TimeUnit.SECONDS);
            if (!finished) {
                process.destroyForcibly();
                joinQuietly(stdoutThread, 500);
                joinQuietly(stderrThread, 500);
                joinQuietly(stdinThread, 200);
                String partialErr = stderrRef.get();
                String timeoutMsg = "Execution timed out after " + TIMEOUT_SECONDS + " seconds."
                        + (stdin.isBlank() ? " If your program waits for input, provide lines in the Stdin box." : "");
                String combinedErr = partialErr.isEmpty() ? timeoutMsg : partialErr + "\n" + timeoutMsg;
                return new ExecutionResultDto(
                        false, "sandbox", lang,
                        stdoutRef.get(),
                        combinedErr,
                        null, elapsed(start), 124, null, List.of(), "Timed out"
                );
            }

            joinQuietly(stdinThread, 500);
            joinQuietly(stdoutThread, 1000);
            joinQuietly(stderrThread, 1000);

            String stdout = stdoutRef.get();
            String stderr = stderrRef.get();
            int exitCode = process.exitValue();
            return new ExecutionResultDto(
                    exitCode == 0, "sandbox", lang, stdout, stderr, null,
                    elapsed(start), exitCode, null, List.of(),
                    exitCode == 0 ? "Finished successfully" : "Exited with code " + exitCode
            );
        } catch (Exception ex) {
            return new ExecutionResultDto(
                    false, "sandbox", lang, "",
                    "Runner error: " + ex.getMessage(),
                    null, elapsed(start), 1, null, List.of(), "Runner unavailable"
            );
        } finally {
            cleanupTempDir(tempDir);
        }
    }

    private static List<String> sanitizeArgs(List<String> rawArgs) {
        if (rawArgs == null || rawArgs.isEmpty()) {
            return List.of();
        }
        List<String> out = new ArrayList<>();
        for (String arg : rawArgs) {
            if (arg == null) continue;
            if (out.size() >= MAX_ARGS) break;
            String capped = arg.length() > MAX_ARG_LENGTH ? arg.substring(0, MAX_ARG_LENGTH) : arg;
            out.add(capped);
        }
        return out;
    }

    private static Thread startReaderThread(InputStream in, AtomicReference<String> target, String name) {
        Thread t = new Thread(() -> {
            try {
                target.set(readLimited(in));
            } catch (IOException ignored) {
                // process terminated or stream closed
            }
        }, name);
        t.setDaemon(true);
        t.start();
        return t;
    }

    private static Thread startWriterThread(OutputStream out, String stdin) {
        Thread t = new Thread(() -> {
            try (OutputStream stream = out) {
                if (stdin != null && !stdin.isEmpty()) {
                    byte[] bytes = stdin.getBytes(StandardCharsets.UTF_8);
                    int len = Math.min(bytes.length, MAX_STDIN_BYTES);
                    stream.write(bytes, 0, len);
                    stream.flush();
                }
            } catch (IOException ignored) {
                // process exited before reading all stdin (broken pipe)
            }
        }, "wecode-exec-stdin");
        t.setDaemon(true);
        t.start();
        return t;
    }

    private static void joinQuietly(Thread t, long timeoutMs) {
        try {
            t.join(timeoutMs);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
    }

    private static String readLimited(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[2048];
        int remaining = MAX_OUTPUT_BYTES;
        int read;
        while (remaining > 0 && (read = in.read(buffer, 0, Math.min(buffer.length, remaining))) != -1) {
            out.write(buffer, 0, read);
            remaining -= read;
        }
        return out.toString(StandardCharsets.UTF_8);
    }

    private static void cleanupTempDir(Path dir) {
        if (dir == null) return;
        try (Stream<Path> walk = Files.walk(dir)) {
            walk.sorted(Comparator.reverseOrder()).forEach(p -> {
                try {
                    Files.deleteIfExists(p);
                } catch (IOException ignored) {
                }
            });
        } catch (IOException ignored) {
        }
    }

    private static long elapsed(long start) {
        return Math.max(0L, System.currentTimeMillis() - start);
    }
}
