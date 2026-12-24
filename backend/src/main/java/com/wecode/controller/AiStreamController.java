package com.wecode.controller;

import com.wecode.dto.WeCodeDtos.AiStreamRequest;
import com.wecode.security.AuthenticatedUser;
import com.wecode.service.AiStreamService;
import jakarta.validation.Valid;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
@RequestMapping("/api/ai")
public class AiStreamController {

    private final AiStreamService aiStreamService;

    public AiStreamController(AiStreamService aiStreamService) {
        this.aiStreamService = aiStreamService;
    }

    @PostMapping(value = "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter stream(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @Valid @RequestBody AiStreamRequest req) {
        return aiStreamService.stream(req);
    }
}
