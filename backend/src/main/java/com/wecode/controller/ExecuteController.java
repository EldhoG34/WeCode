package com.wecode.controller;

import com.wecode.domain.entity.CollaborationRoom;
import com.wecode.dto.WeCodeDtos.ExecuteCodeRequest;
import com.wecode.dto.WeCodeDtos.ExecutionResultDto;
import com.wecode.security.AuthenticatedUser;
import com.wecode.service.CodeExecutionService;
import com.wecode.service.EventBusService;
import com.wecode.service.RoomService;
import jakarta.validation.Valid;
import java.util.Map;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/execute")
public class ExecuteController {

    private final CodeExecutionService executionService;
    private final RoomService roomService;
    private final EventBusService eventBusService;

    public ExecuteController(
            CodeExecutionService executionService,
            RoomService roomService,
            EventBusService eventBusService) {
        this.executionService = executionService;
        this.roomService = roomService;
        this.eventBusService = eventBusService;
    }

    @PostMapping
    public Map<String, ExecutionResultDto> execute(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @Valid @RequestBody ExecuteCodeRequest req) {
        UUID projectId = null;
        if (req.roomId() != null) {
            CollaborationRoom room = roomService.requireRoom(req.roomId());
            roomService.requireAccess(room, auth.id());
            projectId = room.getProject().getId();
        }
        ExecutionResultDto result = executionService.execute(req);
        eventBusService.publish(
                "execution.completed",
                result.ok() ? "execution.succeeded" : "execution.failed",
                auth.id(),
                auth.displayName(),
                auth.displayName() + " ran " + (req.fileName() != null ? req.fileName() : result.language()),
                projectId,
                req.roomId(),
                Map.of("language", result.language(), "exitCode", result.exitCode(), "durationMs", result.durationMs())
        );
        return Map.of("result", result);
    }
}
