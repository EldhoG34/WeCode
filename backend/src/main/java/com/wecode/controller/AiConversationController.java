package com.wecode.controller;

import com.wecode.dto.WeCodeDtos.AiConversationDto;
import com.wecode.dto.WeCodeDtos.AiMessageDto;
import com.wecode.dto.WeCodeDtos.CreateAiConversationRequest;
import com.wecode.dto.WeCodeDtos.CreateAiMessageRequest;
import com.wecode.security.AuthenticatedUser;
import com.wecode.service.AiConversationService;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/ai/conversations")
public class AiConversationController {

    private final AiConversationService aiConversationService;

    public AiConversationController(AiConversationService aiConversationService) {
        this.aiConversationService = aiConversationService;
    }

    @GetMapping
    public List<AiConversationDto> listConversations(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @RequestParam(name = "roomId", required = false) UUID roomId) {
        return aiConversationService.listConversations(auth.id(), roomId);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public AiConversationDto createConversation(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @Valid @RequestBody CreateAiConversationRequest req) {
        return aiConversationService.createConversation(auth.id(), req);
    }

    @GetMapping("/{conversationId}/messages")
    public List<AiMessageDto> listMessages(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID conversationId) {
        return aiConversationService.listMessages(auth.id(), conversationId);
    }

    @PostMapping("/{conversationId}/messages")
    @ResponseStatus(HttpStatus.CREATED)
    public AiMessageDto appendMessage(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID conversationId,
            @Valid @RequestBody CreateAiMessageRequest req) {
        return aiConversationService.appendMessage(auth.id(), conversationId, req);
    }

    @DeleteMapping("/{conversationId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void deleteConversation(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID conversationId) {
        aiConversationService.deleteConversation(auth.id(), conversationId);
    }
}
