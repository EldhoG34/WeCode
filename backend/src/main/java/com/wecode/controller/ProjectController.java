package com.wecode.controller;

import com.wecode.dto.WeCodeDtos.CreateFileNodeRequest;
import com.wecode.dto.WeCodeDtos.CreateProjectRequest;
import com.wecode.dto.WeCodeDtos.FileNodeDto;
import com.wecode.dto.WeCodeDtos.ProjectDetailDto;
import com.wecode.dto.WeCodeDtos.ProjectSummaryDto;
import com.wecode.dto.WeCodeDtos.UpdateFileNodeRequest;
import com.wecode.dto.WeCodeDtos.UpdateProjectRequest;
import com.wecode.security.AuthenticatedUser;
import com.wecode.service.ProjectService;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/projects")
public class ProjectController {

    private final ProjectService projectService;

    public ProjectController(ProjectService projectService) {
        this.projectService = projectService;
    }

    @GetMapping
    public Map<String, List<ProjectSummaryDto>> listProjects(@AuthenticationPrincipal AuthenticatedUser auth) {
        return Map.of("projects", projectService.listProjects(auth.id()));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createProject(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @Valid @RequestBody CreateProjectRequest req) {
        return projectService.createProjectWithOptionalRoom(auth.id(), req);
    }

    @GetMapping("/{projectId}")
    public Map<String, ProjectDetailDto> getProject(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID projectId) {
        return Map.of("project", projectService.getProject(auth.id(), projectId));
    }

    @PatchMapping("/{projectId}")
    public Map<String, ProjectSummaryDto> updateProject(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID projectId,
            @Valid @RequestBody UpdateProjectRequest req) {
        return Map.of("project", projectService.updateProject(auth.id(), projectId, req));
    }

    @DeleteMapping("/{projectId}")
    public Map<String, Boolean> deleteProject(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID projectId) {
        projectService.deleteProject(auth.id(), projectId);
        return Map.of("ok", true);
    }

    @PostMapping("/{projectId}/nodes")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, FileNodeDto> createNode(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID projectId,
            @Valid @RequestBody CreateFileNodeRequest req) {
        return Map.of("node", projectService.createNode(auth.id(), projectId, req));
    }

    @PatchMapping("/{projectId}/nodes/{nodeId}")
    public Map<String, FileNodeDto> updateNode(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID projectId,
            @PathVariable UUID nodeId,
            @Valid @RequestBody UpdateFileNodeRequest req) {
        return Map.of("node", projectService.updateNode(auth.id(), projectId, nodeId, req));
    }

    @DeleteMapping("/{projectId}/nodes/{nodeId}")
    public Map<String, List<UUID>> deleteNode(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @PathVariable UUID projectId,
            @PathVariable UUID nodeId) {
        return Map.of("deletedIds", projectService.deleteNode(auth.id(), projectId, nodeId));
    }
}
