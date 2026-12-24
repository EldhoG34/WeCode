package com.wecode.controller;

import com.wecode.dto.WeCodeDtos.AuthResponse;
import com.wecode.dto.WeCodeDtos.LoginRequest;
import com.wecode.dto.WeCodeDtos.RegisterRequest;
import com.wecode.dto.WeCodeDtos.UpdateProfileRequest;
import com.wecode.dto.WeCodeDtos.UserDto;
import com.wecode.security.AuthenticatedUser;
import com.wecode.service.AuthService;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private final AuthService authService;

    public AuthController(AuthService authService) {
        this.authService = authService;
    }

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    public AuthResponse register(@Valid @RequestBody RegisterRequest req) {
        return authService.register(req);
    }

    @PostMapping("/login")
    public AuthResponse login(@Valid @RequestBody LoginRequest req) {
        return authService.login(req);
    }

    @GetMapping("/me")
    public Map<String, UserDto> me(@AuthenticationPrincipal AuthenticatedUser auth) {
        return Map.of("user", authService.getProfile(auth.id()));
    }

    @PatchMapping("/profile")
    public Map<String, UserDto> updateProfile(
            @AuthenticationPrincipal AuthenticatedUser auth,
            @Valid @RequestBody UpdateProfileRequest req) {
        return Map.of("user", authService.updateProfile(auth.id(), req));
    }

    @GetMapping("/users")
    public Map<String, List<UserDto>> searchUsers(
            @RequestParam(name = "q", required = false, defaultValue = "") String query) {
        return Map.of("users", authService.searchDirectory(query));
    }
}
