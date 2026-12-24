package com.wecode.service;

import com.wecode.domain.entity.Invitation;
import com.wecode.domain.entity.Notification;
import com.wecode.domain.entity.User;
import com.wecode.domain.enums.InvitationStatus;
import com.wecode.domain.enums.NotificationCategory;
import com.wecode.dto.WeCodeDtos.AuthResponse;
import com.wecode.dto.WeCodeDtos.LoginRequest;
import com.wecode.dto.WeCodeDtos.RegisterRequest;
import com.wecode.dto.WeCodeDtos.UpdateProfileRequest;
import com.wecode.dto.WeCodeDtos.UserDto;
import com.wecode.exception.ApiException;
import com.wecode.repository.InvitationRepository;
import com.wecode.repository.NotificationRepository;
import com.wecode.repository.UserRepository;
import com.wecode.security.JwtService;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AuthService {

    private static final String[] AVATAR_COLORS = {
            "#3B82F6", "#0EA5E9", "#14B8A6", "#10B981", "#F59E0B", "#F97316", "#EC4899", "#6366F1"
    };

    private final UserRepository userRepository;
    private final InvitationRepository invitationRepository;
    private final NotificationRepository notificationRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;

    public AuthService(
            UserRepository userRepository,
            InvitationRepository invitationRepository,
            NotificationRepository notificationRepository,
            PasswordEncoder passwordEncoder,
            JwtService jwtService) {
        this.userRepository = userRepository;
        this.invitationRepository = invitationRepository;
        this.notificationRepository = notificationRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
    }

    @Transactional
    public AuthResponse register(RegisterRequest req) {
        String email = req.email().trim().toLowerCase(Locale.ROOT);
        if (userRepository.existsByEmailIgnoreCase(email)) {
            throw new ApiException(HttpStatus.CONFLICT, "An account with this email already exists.");
        }

        String rawHandle = (req.username() != null && !req.username().isBlank())
                ? req.username()
                : email.substring(0, email.indexOf('@'));
        String username = ensureUniqueUsername(normalizeUsername(rawHandle));

        User user = new User();
        user.setEmail(email);
        user.setUsername(username);
        user.setDisplayName(req.displayName().trim());
        user.setPasswordHash(passwordEncoder.encode(req.password()));
        user.setAvatarColor(AVATAR_COLORS[Math.floorMod(email.hashCode(), AVATAR_COLORS.length)]);
        user.setBio("");
        user.setActive(true);
        userRepository.save(user);

        // Attach any pending invitations previously addressed to this email
        List<Invitation> pending = invitationRepository.findIncomingForUser(user.getId(), email);
        for (Invitation inv : pending) {
            if (inv.getInviteeUser() == null) {
                inv.setInviteeUser(user);
                if (inv.getStatus() == InvitationStatus.PENDING) {
                    Notification notif = new Notification();
                    notif.setUser(user);
                    notif.setActor(inv.getInviter());
                    notif.setTopic("room.invitations");
                    notif.setCategory(NotificationCategory.INVITATION);
                    notif.setTitle("Invitation to " + inv.getRoom().getName());
                    notif.setBody(inv.getInviter().getDisplayName() + " invited you as " + inv.getRole() + ".");
                    notif.setRoom(inv.getRoom());
                    notif.setProject(inv.getRoom().getProject());
                    notif.setInvitation(inv);
                    notificationRepository.save(notif);
                }
            }
        }

        return new AuthResponse(jwtService.generateToken(user), toDto(user));
    }

    @Transactional(readOnly = true)
    public AuthResponse login(LoginRequest req) {
        String identifier = req.email().trim().toLowerCase(Locale.ROOT);
        User user = userRepository.findByEmailIgnoreCase(identifier)
                .or(() -> userRepository.findByUsernameIgnoreCase(identifier))
                .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "Invalid email or password."));

        if (!user.isActive() || !passwordEncoder.matches(req.password(), user.getPasswordHash())) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "Invalid email or password.");
        }

        return new AuthResponse(jwtService.generateToken(user), toDto(user));
    }

    @Transactional(readOnly = true)
    public UserDto getProfile(UUID userId) {
        return toDto(requireUser(userId));
    }

    @Transactional
    public UserDto updateProfile(UUID userId, UpdateProfileRequest req) {
        User user = requireUser(userId);
        if (req.displayName() != null && !req.displayName().isBlank()) {
            user.setDisplayName(req.displayName().trim());
        }
        if (req.bio() != null) {
            user.setBio(req.bio().trim());
        }
        if (req.avatarColor() != null) {
            user.setAvatarColor(req.avatarColor());
        }
        return toDto(user);
    }

    @Transactional(readOnly = true)
    public List<UserDto> searchDirectory(String query) {
        String q = query == null ? "" : query.trim();
        return userRepository.searchDirectory(q, PageRequest.of(0, 20))
                .stream()
                .map(this::toDto)
                .toList();
    }

    public User requireUser(UUID userId) {
        return userRepository.findById(userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "User not found."));
    }

    private String normalizeUsername(String raw) {
        String cleaned = raw.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9_.-]", "");
        if (cleaned.length() > 26) {
            cleaned = cleaned.substring(0, 26);
        }
        return cleaned.length() < 2 ? "developer" : cleaned;
    }

    private String ensureUniqueUsername(String base) {
        String candidate = base;
        int suffix = 1;
        while (userRepository.existsByUsernameIgnoreCase(candidate)) {
            candidate = base + suffix;
            suffix++;
        }
        return candidate;
    }

    public UserDto toDto(User u) {
        return new UserDto(
                u.getId(),
                u.getUsername(),
                u.getDisplayName(),
                u.getEmail(),
                u.getAvatarColor(),
                u.getBio(),
                u.getCreatedAt()
        );
    }
}
