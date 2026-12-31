package com.wecode.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.wecode.dto.WeCodeDtos.ExecuteCodeRequest;
import com.wecode.dto.WeCodeDtos.ExecutionResultDto;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class CodeExecutionServiceTest {

    private final CodeExecutionService service = new CodeExecutionService(new ObjectMapper());

    @Test
    void validatesValidAndInvalidJson() {
        ExecutionResultDto ok = service.execute(new ExecuteCodeRequest("{\"hello\":\"world\"}", "json", UUID.randomUUID(), "data.json"));
        assertTrue(ok.ok());
        assertEquals(0, ok.exitCode());

        ExecutionResultDto bad = service.execute(new ExecuteCodeRequest("{bad json", "json", UUID.randomUUID(), "data.json"));
        assertFalse(bad.ok());
        assertEquals(1, bad.exitCode());
    }

    @Test
    void disablesRuntimeExecutionByDefault() {
        ExecutionResultDto res = service.execute(new ExecuteCodeRequest("print('hi')", "python", null, "main.py"));
        assertFalse(res.ok());
        assertTrue(res.stderr().contains("disabled"));
    }

    @Test
    void returnsHtmlPreview() {
        ExecutionResultDto res = service.execute(new ExecuteCodeRequest("<h1>Hi</h1>", "html", null, "index.html"));
        assertTrue(res.ok());
        assertEquals("preview", res.mode());
        assertEquals("<h1>Hi</h1>", res.previewHtml());
    }

    @Test
    void acceptsStdinAndArgsWhenExecutionDisabled() {
        ExecutionResultDto res = service.execute(new ExecuteCodeRequest(
                "import sys\nprint(input(), sys.argv[1])",
                "python",
                null,
                "main.py",
                "Alice\n",
                java.util.List.of("--fast")
        ));
        assertFalse(res.ok());
        assertTrue(res.stderr().contains("disabled"));
    }
}
