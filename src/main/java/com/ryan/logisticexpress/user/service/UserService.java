package com.ryan.logisticexpress.user.service;

import com.ryan.logisticexpress.address.dto.AddressResponse;
import com.ryan.logisticexpress.address.entity.Address;
import com.ryan.logisticexpress.address.service.AddressService;
import com.ryan.logisticexpress.common.exception.BadRequestException;
import com.ryan.logisticexpress.common.exception.ConflictException;
import com.ryan.logisticexpress.common.exception.ForbiddenException;
import com.ryan.logisticexpress.common.exception.ResourceNotFoundException;
import com.ryan.logisticexpress.hub.entity.Hub;
import com.ryan.logisticexpress.hub.enums.HubLevel;
import com.ryan.logisticexpress.hub.service.HubOperationService;
import com.ryan.logisticexpress.security.CustomUserDetailsService;
import com.ryan.logisticexpress.user.dto.*;
import com.ryan.logisticexpress.user.entity.ShopProfile;
import com.ryan.logisticexpress.user.entity.StaffProfile;
import com.ryan.logisticexpress.user.entity.User;
import com.ryan.logisticexpress.user.entity.UserCredential;
import com.ryan.logisticexpress.user.entity.UserProfile;
import com.ryan.logisticexpress.user.enums.FinanceScope;
import com.ryan.logisticexpress.user.enums.Role;
import com.ryan.logisticexpress.user.enums.Status;
import com.ryan.logisticexpress.user.repository.ShopProfileRepository;
import com.ryan.logisticexpress.user.repository.StaffProfileRepository;
import com.ryan.logisticexpress.user.repository.UserRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

@Service
public class UserService {

    private final UserRepository userRepository;
    private final ShopProfileRepository shopProfileRepository;
    private final StaffProfileRepository staffProfileRepository;
    private final PasswordEncoder passwordEncoder;
    private final CustomUserDetailsService userDetailsService;
    private final AddressService addressService;
    private final HubOperationService hubOperationService;

    @Autowired
    public UserService(
            UserRepository userRepository,
            ShopProfileRepository shopProfileRepository,
            @Autowired(required = false) StaffProfileRepository staffProfileRepository,
            PasswordEncoder passwordEncoder,
            @Autowired(required = false) CustomUserDetailsService userDetailsService,
            @Autowired(required = false) AddressService addressService,
            @Autowired(required = false) HubOperationService hubOperationService
    ) {
        this.userRepository = userRepository;
        this.shopProfileRepository = shopProfileRepository;
        this.staffProfileRepository = staffProfileRepository;
        this.passwordEncoder = passwordEncoder;
        this.userDetailsService = userDetailsService;
        this.addressService = addressService;
        this.hubOperationService = hubOperationService;
    }

    public UserService(
            UserRepository userRepository,
            ShopProfileRepository shopProfileRepository,
            PasswordEncoder passwordEncoder,
            CustomUserDetailsService userDetailsService
    ) {
        this(userRepository, shopProfileRepository, null, passwordEncoder, userDetailsService, null, null);
    }

    public UserService(
            UserRepository userRepository,
            ShopProfileRepository shopProfileRepository,
            PasswordEncoder passwordEncoder
    ) {
        this(userRepository, shopProfileRepository, null, passwordEncoder, null, null, null);
    }

    @Transactional(readOnly = true)
    public UserProfileResponse getMyProfile(UUID currentUserId) {
        User user = findUserById(currentUserId);
        return UserProfileResponse.from(user);
    }

    @Transactional
    public UserProfileResponse updateMyProfile(UUID currentUserId, UpdateUserProfileRequest request) {
        User user = findUserById(currentUserId);

        String trimmedPhone = request.phone().trim();
        userRepository.findByPhone(trimmedPhone)
                .filter(existing -> !existing.getId().equals(currentUserId))
                .ifPresent(existing -> {
                    throw new ConflictException("PHONE_EXISTS", "Phone number is already in use");
                });

        UserProfile profile = user.getProfile();
        if (profile == null) {
            profile = UserProfile.builder().user(user).build();
            user.setProfile(profile);
        }
        profile.setFullName(request.fullName().trim());
        profile.setPhone(trimmedPhone);
        profile.setAvatarUrl(request.avatarUrl() != null ? request.avatarUrl().trim() : null);

        return UserProfileResponse.from(userRepository.save(user));
    }

    @Transactional(readOnly = true)
    public ShopProfileResponse getShopProfile(UUID currentUserId) {
        User user = findUserById(currentUserId);
        if (!user.hasRole(Role.ROLE_SHOP)) {
            throw new ForbiddenException("NOT_A_SHOP", "User does not have shop privileges");
        }

        ShopProfile shopProfile = shopProfileRepository.findById(currentUserId)
                .orElseThrow(() -> new ResourceNotFoundException("SHOP_NOT_FOUND", "Shop profile not initialized"));
        AddressResponse pickupAddr = (addressService != null && shopProfile.getPickupAddressId() != null)
                ? addressService.getAddressResponse(shopProfile.getPickupAddressId())
                : null;
        return ShopProfileResponse.from(shopProfile, pickupAddr);
    }

    @Transactional
    public ShopProfileResponse updateShopProfile(UUID currentUserId, UpdateShopProfileRequest request) {
        User user = findUserById(currentUserId);
        if (!user.hasRole(Role.ROLE_SHOP)) {
            throw new ForbiddenException("NOT_A_SHOP", "User does not have shop privileges");
        }

        String shopName = request.shopName().trim();

        String bankName = normalize(request.bankName());
        String bankAccountNo = normalize(request.bankAccountNo());
        String bankAccountHolder = normalize(request.bankAccountHolder());
        boolean anyBank = bankName != null || bankAccountNo != null || bankAccountHolder != null;
        boolean allBank = bankName != null && bankAccountNo != null && bankAccountHolder != null;
        if (anyBank && !allBank) {
            throw new BadRequestException("INVALID_BANK_INFO", "Complete bank details required: bank name, account number, and holder");
        }
        if (bankAccountNo != null && !bankAccountNo.matches("^[0-9]{6,20}$")) {
            throw new BadRequestException("INVALID_BANK_ACCOUNT", "Bank account number must be between 6 and 20 digits");
        }

        ShopProfile shopProfile = shopProfileRepository.findById(currentUserId)
                .orElseGet(() -> {
                    ShopProfile sp = ShopProfile.builder().user(user).shopName(shopName).build();
                    user.setShopProfile(sp);
                    return sp;
                });

        // A4 Snapshot rule: when pickupAddress payload is provided, INSERT a new Address snapshot
        AddressResponse resolvedAddress = null;
        if (request.pickupAddress() != null) {
            if (addressService == null) {
                throw new BadRequestException("ADDRESS_SERVICE_UNAVAILABLE", "Address service is required to create pickup address");
            }
            Address created = addressService.createVerifiedAddressSnapshot(request.pickupAddress(), currentUserId);
            shopProfile.setPickupAddressId(created.getId());
            resolvedAddress = AddressResponse.from(created);
        } else if (request.pickupAddressId() != null) {
            if (addressService != null) {
                Address existing = addressService.getAddressOrThrow(request.pickupAddressId());
                resolvedAddress = AddressResponse.from(existing);
            }
            shopProfile.setPickupAddressId(request.pickupAddressId());
        } else {
            shopProfile.setPickupAddressId(null);
        }

        shopProfile.setShopName(shopName);
        shopProfile.setBankName(bankName);
        shopProfile.setBankAccountNo(bankAccountNo);
        shopProfile.setBankAccountHolder(bankAccountHolder);

        ShopProfile saved = shopProfileRepository.save(shopProfile);
        return ShopProfileResponse.from(saved, resolvedAddress);
    }

    public record FinanceAccess(FinanceScope scope, UUID hubId) {
        public boolean isHub() {
            return scope == FinanceScope.HUB;
        }

        public boolean isCentral() {
            return scope == FinanceScope.CENTRAL;
        }
    }

    public static FinanceAccess requireFinanceAccess(User actor) {
        if (actor == null) {
            throw new ForbiddenException("UNAUTHORIZED", "User is unauthenticated");
        }
        if (!actor.hasRole(Role.ROLE_ACCOUNTANT)) {
            throw new ForbiddenException("ACCOUNTANT_REQUIRED", "Chức năng này chỉ dành cho Kế toán");
        }
        StaffProfile sp = actor.getStaffProfile();
        if (sp == null) {
            throw new ForbiddenException("STAFF_PROFILE_REQUIRED", "Tài khoản Kế toán chưa có hồ sơ nhân sự (StaffProfile)");
        }
        FinanceScope scope = sp.getFinanceScope();
        if (scope == null) {
            throw new ForbiddenException("FINANCE_SCOPE_REQUIRED", "Tài khoản Kế toán chưa được khai báo phạm vi tài chính (FinanceScope)");
        }
        if (scope == FinanceScope.HUB && sp.getHubId() == null) {
            throw new ForbiddenException("FINANCE_HUB_REQUIRED", "Kế toán Hub bắt buộc phải được gán Hub phụ trách");
        }
        return new FinanceAccess(scope, scope == FinanceScope.HUB ? sp.getHubId() : null);
    }

    public static FinanceAccess requireHubFinanceAccess(User actor) {
        FinanceAccess access = requireFinanceAccess(actor);
        if (!access.isHub()) {
            throw new ForbiddenException(
                    "HUB_FINANCE_SCOPE_REQUIRED",
                    "Kế toán trung tâm không được xác nhận nhận tiền mặt thay cho thu ngân tại Hub"
            );
        }
        return access;
    }

    public static FinanceAccess requireCentralFinanceAccess(User actor) {
        FinanceAccess access = requireFinanceAccess(actor);
        if (!access.isCentral()) {
            throw new ForbiddenException(
                    "CENTRAL_FINANCE_SCOPE_REQUIRED",
                    "Chức năng đối soát Shop chỉ dành cho Kế toán trung tâm"
            );
        }
        return access;
    }

    @Transactional(readOnly = true)
    public FinanceAccess resolveFinanceAccess(UUID userId) {
        return requireFinanceAccess(findUserById(userId));
    }

    @Transactional(readOnly = true)
    public Optional<UUID> resolveScopedHubIdForActor(UUID actorUserId) {
        if (actorUserId == null) {
            throw new ForbiddenException("UNAUTHORIZED", "User is unauthenticated");
        }
        User actor = findUserById(actorUserId);
        if (actor.hasRole(Role.ROLE_ADMIN)) {
            return Optional.empty();
        }
        if (actor.hasRole(Role.ROLE_ACCOUNTANT) && !actor.hasRole(Role.ROLE_DISPATCHER)) {
            FinanceAccess fa = requireFinanceAccess(actor);
            return fa.isCentral() ? Optional.empty() : Optional.of(fa.hubId());
        }
        UUID staffHubId = actor.getStaffProfile() != null ? actor.getStaffProfile().getHubId() : null;
        if (staffHubId == null) {
            throw new ForbiddenException("HUB_NOT_ASSIGNED", "Tài khoản điều phối chưa được gán Hub.");
        }
        return Optional.of(staffHubId);
    }

    @Transactional(readOnly = true)
    public Optional<Set<UUID>> resolveViewableHubIdsForActor(UUID actorUserId) {
        if (actorUserId == null) {
            throw new ForbiddenException("UNAUTHORIZED", "User is unauthenticated");
        }
        User actor = findUserById(actorUserId);
        if (actor.hasRole(Role.ROLE_ADMIN)) {
            return Optional.empty();
        }
        if (actor.hasRole(Role.ROLE_ACCOUNTANT) && !actor.hasRole(Role.ROLE_DISPATCHER)) {
            FinanceAccess fa = requireFinanceAccess(actor);
            return fa.isCentral() ? Optional.empty() : Optional.of(Set.of(fa.hubId()));
        }
        UUID staffHubId = actor.getStaffProfile() != null ? actor.getStaffProfile().getHubId() : null;
        if (staffHubId == null) {
            throw new ForbiddenException("HUB_NOT_ASSIGNED", "Tài khoản điều phối chưa được gán Hub.");
        }
        Set<UUID> ids = new LinkedHashSet<>();
        ids.add(staffHubId);
        if (hubOperationService != null) {
            Hub hub = hubOperationService.getHubOrThrow(staffHubId);
            if (hub.getLevel() == HubLevel.REGIONAL_HUB) {
                ids.addAll(hubOperationService.listChildHubIds(hub.getId()));
            }
        }
        return Optional.of(Set.copyOf(ids));
    }

    @Transactional(readOnly = true)
    public List<StaffResponse> listStaffForOps(Role role, UUID requestedHubId, UUID actorUserId) {
        Set<UUID> viewableHubIds = resolveViewableHubIdsForActor(actorUserId).orElse(null);
        if (viewableHubIds != null) {
            if (requestedHubId != null) {
                if (!viewableHubIds.contains(requestedHubId)) {
                    throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to this hub");
                }
                return listStaff(role, requestedHubId);
            }
            if (viewableHubIds.size() == 1) {
                return listStaff(role, viewableHubIds.iterator().next());
            }
            return userRepository.findStaffByHubIdsAndRole(viewableHubIds, role).stream()
                    .map(StaffResponse::from)
                    .toList();
        }
        return listStaff(role, requestedHubId);
    }

    @Transactional(readOnly = true)
    public List<?> listStaffForOpsApi(Role role, UUID requestedHubId, UUID actorUserId) {
        User actor = findUserById(actorUserId);
        if (actor.hasRole(Role.ROLE_ADMIN)) {
            return listStaffForOps(role, requestedHubId, actorUserId);
        }
        Set<UUID> viewableHubIds = resolveViewableHubIdsForActor(actorUserId).orElse(null);
        List<User> staff;
        if (viewableHubIds != null) {
            if (requestedHubId != null) {
                if (!viewableHubIds.contains(requestedHubId)) {
                    throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to this hub");
                }
                staff = userRepository.findStaffByHubAndRole(requestedHubId, role);
            } else if (viewableHubIds.size() == 1) {
                staff = userRepository.findStaffByHubAndRole(viewableHubIds.iterator().next(), role);
            } else {
                staff = userRepository.findStaffByHubIdsAndRole(viewableHubIds, role);
            }
        } else if (requestedHubId != null) {
            staff = userRepository.findStaffByHubAndRole(requestedHubId, role);
        } else if (role != null) {
            staff = userRepository.findByRole(role);
        } else {
            staff = userRepository.findAllStaff();
        }
        return staff.stream()
                .filter(u -> u.getStatus() == Status.ACTIVE)
                .map(StaffDirectoryResponse::from)
                .toList();
    }

    @Transactional(readOnly = true)
    public Object getStaffByIdForOpsApi(UUID id, UUID actorUserId) {
        User actor = findUserById(actorUserId);
        if (actor.hasRole(Role.ROLE_ADMIN)) {
            return getStaffByIdForOps(id, actorUserId);
        }
        User target = findUserById(id);
        Set<UUID> viewableHubIds = resolveViewableHubIdsForActor(actorUserId).orElse(null);
        if (viewableHubIds != null && !id.equals(actorUserId)) {
            UUID targetHubId = target.getStaffProfile() != null ? target.getStaffProfile().getHubId() : null;
            if (targetHubId == null || !viewableHubIds.contains(targetHubId)) {
                throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to staff from another hub");
            }
        }
        return StaffDirectoryResponse.from(target);
    }

    @Transactional(readOnly = true)
    public List<StaffResponse> listStaff(Role role, UUID hubId) {
        List<User> staff;
        if (hubId != null) {
            staff = userRepository.findStaffByHubAndRole(hubId, role);
        } else if (role != null) {
            staff = userRepository.findByRole(role);
        } else {
            staff = userRepository.findAllStaff();
        }
        return staff.stream().map(StaffResponse::from).toList();
    }

    @Transactional(readOnly = true)
    public List<StaffResponse> listStaff(Role role) {
        return listStaff(role, null);
    }

    @Transactional(readOnly = true)
    public StaffResponse getStaffByIdForOps(UUID id, UUID actorUserId) {
        User target = findUserById(id);
        Set<UUID> viewableHubIds = resolveViewableHubIdsForActor(actorUserId).orElse(null);
        if (viewableHubIds != null && !id.equals(actorUserId)) {
            UUID targetHubId = target.getStaffProfile() != null ? target.getStaffProfile().getHubId() : null;
            if (targetHubId == null || !viewableHubIds.contains(targetHubId)) {
                throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to staff from another hub");
            }
        }
        return StaffResponse.from(target);
    }

    @Transactional(readOnly = true)
    public StaffResponse getStaffById(UUID id) {
        return StaffResponse.from(findUserById(id));
    }

    @Transactional
    public StaffResponse createStaff(CreateStaffRequest request) {
        String username = request.username().trim().toLowerCase();
        String email = request.email().trim().toLowerCase();
        String phone = request.phone().trim();

        if (userRepository.existsByUsername(username)) {
            throw new ConflictException("USERNAME_EXISTS", "Username already exists");
        }
        if (userRepository.existsByEmail(email)) {
            throw new ConflictException("EMAIL_EXISTS", "Email already exists");
        }
        if (userRepository.existsByPhone(phone)) {
            throw new ConflictException("PHONE_EXISTS", "Phone number already exists");
        }

        boolean hasStaffRole = request.roles().stream().anyMatch(r -> r != Role.ROLE_SHOP);
        if (!hasStaffRole) {
            throw new BadRequestException("INVALID_ROLE", "Staff user must have at least one internal role");
        }
        assertOfficialRoles(request.roles());

        if (request.staffProfile() != null) {
            validateStaffProfileUniqueAndHub(null, request.staffProfile(), request.roles());
        }

        User user = User.builder()
                .username(username)
                .email(email)
                .status(Status.ACTIVE)
                .roles(request.roles())
                .build();

        UserProfile profile = UserProfile.builder()
                .user(user)
                .fullName(request.fullName().trim())
                .phone(phone)
                .build();
        user.setProfile(profile);

        UserCredential credential = UserCredential.builder()
                .user(user)
                .passwordHash(passwordEncoder.encode(request.password()))
                .mustChangePassword(true)
                .build();
        user.setCredential(credential);

        if (request.staffProfile() != null) {
            StaffProfile sp = buildOrUpdateStaffProfile(user, null, request.staffProfile(), request.roles());
            user.setStaffProfile(sp);
        }

        return StaffResponse.from(userRepository.save(user));
    }

    @Transactional
    public StaffResponse updateStaff(UUID id, UpdateStaffRequest request) {
        User user = findUserById(id);
        String phone = request.phone().trim();

        userRepository.findByPhone(phone)
                .filter(existing -> !existing.getId().equals(id))
                .ifPresent(existing -> {
                    throw new ConflictException("PHONE_EXISTS", "Phone number already exists");
                });

        Set<Role> effectiveRoles = (request.roles() != null && !request.roles().isEmpty())
                ? request.roles()
                : user.getRoles();

        if (request.staffProfile() != null) {
            validateStaffProfileUniqueAndHub(id, request.staffProfile(), effectiveRoles);
        }

        UserProfile profile = user.getProfile();
        if (profile == null) {
            profile = UserProfile.builder().user(user).build();
            user.setProfile(profile);
        }
        profile.setFullName(request.fullName().trim());
        profile.setPhone(phone);

        if (request.roles() != null && !request.roles().isEmpty()) {
            assertOfficialRoles(request.roles());
            if (!request.roles().equals(user.getRoles())) {
                user.incrementTokenVersion();
            }
            user.setRoles(request.roles());
        }

        if (request.status() != null) {
            user.setStatus(request.status());
            if (request.status() == Status.DISABLED) {
                user.incrementTokenVersion();
            }
        }

        if (request.staffProfile() != null) {
            StaffProfile sp = buildOrUpdateStaffProfile(user, user.getStaffProfile(), request.staffProfile(), user.getRoles());
            user.setStaffProfile(sp);
        } else {
            if (user.getStaffProfile() != null && !user.hasRole(Role.ROLE_ACCOUNTANT)) {
                user.getStaffProfile().setFinanceScope(null);
            }
            if (user.getStaffProfile() != null && !user.hasRole(Role.ROLE_SHIPPER)) {
                StaffProfile sp = user.getStaffProfile();
                sp.setVehiclePlate(null);
                sp.setMaxCapacityGram(null);
                sp.setMaxOrdersPerShift(null);
            } else if (user.getStaffProfile() != null && user.hasRole(Role.ROLE_SHIPPER)) {
                StaffProfile sp = user.getStaffProfile();
                if (sp.getMaxCapacityGram() == null) {
                    sp.setMaxCapacityGram(50000);
                }
                if (sp.getMaxOrdersPerShift() == null) {
                    sp.setMaxOrdersPerShift(35);
                }
            }
        }

        User saved = userRepository.save(user);
        if (userDetailsService != null) {
            userDetailsService.evictUserAuthState(saved.getId());
        }
        return StaffResponse.from(saved);
    }

    private void assertOfficialRoles(Set<Role> roles) {
        if (roles == null || roles.stream().anyMatch(r -> r == null || !r.isOfficial())) {
            throw new BadRequestException("UNSUPPORTED_ROLE", "Role is outside the 5 supported system roles");
        }
    }

    @Transactional
    public StaffResponse upsertStaffProfileForOps(UUID userId, StaffProfileRequest request, UUID actorUserId) {
        UUID scopedHubId = resolveScopedHubIdForActor(actorUserId).orElse(null);
        if (scopedHubId != null) {
            if (hubOperationService != null) {
                Hub actorHub = hubOperationService.getHubOrThrow(scopedHubId);
                if (actorHub.getLevel() != HubLevel.LOCAL_POST_OFFICE) {
                    throw new ForbiddenException("LOCAL_HUB_REQUIRED", "Only local post office dispatchers can configure shipper profiles");
                }
            }
            User target = findUserById(userId);
            if (!target.hasRole(Role.ROLE_SHIPPER)) {
                throw new ForbiddenException("HUB_ACCESS_DENIED", "Dispatcher can only configure shipper profiles");
            }
            UUID targetHubId = target.getStaffProfile() != null ? target.getStaffProfile().getHubId() : null;
            if (targetHubId != null && !scopedHubId.equals(targetHubId)) {
                throw new ForbiddenException("HUB_ACCESS_DENIED", "You do not have access to configure shipper from another hub");
            }
            if (!scopedHubId.equals(request.hubId())) {
                throw new ForbiddenException("HUB_ACCESS_DENIED", "Dispatcher can only assign shipper to their own hub");
            }
        }
        return upsertStaffProfile(userId, request);
    }

    @Transactional
    public StaffResponse upsertStaffProfile(UUID userId, StaffProfileRequest request) {
        User user = findUserById(userId);
        boolean hasStaffRole = user.getRoles().stream().anyMatch(r -> r != Role.ROLE_SHOP);
        if (!hasStaffRole) {
            throw new BadRequestException("INVALID_ROLE", "Cannot assign staff profile to a non-staff user");
        }
        validateStaffProfileUniqueAndHub(userId, request, user.getRoles());
        StaffProfile existing = user.getStaffProfile();
        if (existing == null && staffProfileRepository != null) {
            existing = staffProfileRepository.findById(userId).orElse(null);
        }
        StaffProfile sp = buildOrUpdateStaffProfile(user, existing, request, user.getRoles());
        user.setStaffProfile(sp);
        if (staffProfileRepository != null) {
            staffProfileRepository.save(sp);
        } else {
            userRepository.save(user);
        }
        return StaffResponse.from(user);
    }

    @Transactional
    public void deleteStaff(UUID id) {
        User user = findUserById(id);
        user.setStatus(Status.DISABLED);
        user.incrementTokenVersion();
        userRepository.save(user);
        if (userDetailsService != null) {
            userDetailsService.evictUserAuthState(user.getId());
        }
    }

    private void validateStaffProfileUniqueAndHub(UUID currentUserId, StaffProfileRequest req, Set<Role> targetRoles) {
        boolean isAccountant = targetRoles != null && targetRoles.contains(Role.ROLE_ACCOUNTANT);
        if (isAccountant) {
            if (req.financeScope() == null) {
                throw new BadRequestException("FINANCE_SCOPE_REQUIRED", "FinanceScope (HUB hoặc CENTRAL) là bắt buộc đối với Kế toán");
            }
            if (req.financeScope() == FinanceScope.HUB) {
                if (req.hubId() == null) {
                    throw new BadRequestException("FINANCE_HUB_REQUIRED", "Kế toán Hub bắt buộc phải được gán Hub");
                }
                if (hubOperationService != null) {
                    hubOperationService.getHubOrThrow(req.hubId());
                }
            }
        } else {
            if (req.hubId() == null) {
                throw new BadRequestException("MISSING_HUB", "Hub ID is required");
            }
            if (hubOperationService != null) {
                Hub hub = hubOperationService.getHubOrThrow(req.hubId());
                if (targetRoles != null && targetRoles.contains(Role.ROLE_SHIPPER)
                        && hub.getLevel() != HubLevel.LOCAL_POST_OFFICE) {
                    throw new BadRequestException(
                            "LOCAL_HUB_REQUIRED_FOR_SHIPPER",
                            "Shipper chỉ được gán vào Bưu cục địa phương (LOCAL_POST_OFFICE)."
                    );
                }
            }
        }
        String empCode = req.employeeCode().trim().toUpperCase();
        if (staffProfileRepository != null) {
            staffProfileRepository.findByEmployeeCode(empCode)
                    .filter(existing -> !existing.getUserId().equals(currentUserId))
                    .ifPresent(existing -> {
                        throw new ConflictException("EMPLOYEE_CODE_EXISTS", "Employee code already exists: " + empCode);
                    });
        }
    }

    private StaffProfile buildOrUpdateStaffProfile(User user, StaffProfile target, StaffProfileRequest req, Set<Role> targetRoles) {
        String empCode = req.employeeCode().trim().toUpperCase();
        boolean isShipper = targetRoles != null && targetRoles.contains(Role.ROLE_SHIPPER);
        boolean isAccountant = targetRoles != null && targetRoles.contains(Role.ROLE_ACCOUNTANT);
        FinanceScope financeScope = isAccountant ? req.financeScope() : null;
        UUID resolvedHubId = (isAccountant && financeScope == FinanceScope.CENTRAL) ? null : req.hubId();
        String plate = isShipper ? normalize(req.vehiclePlate()) : null;
        Integer maxCap = isShipper ? (req.maxCapacityGram() != null ? req.maxCapacityGram() : 50000) : null;
        Integer maxOrders = isShipper ? (req.maxOrdersPerShift() != null ? req.maxOrdersPerShift() : 35) : null;

        if (target == null) {
            return StaffProfile.builder()
                    .userId(user.getId())
                    .user(user)
                    .hubId(resolvedHubId)
                    .financeScope(financeScope)
                    .employeeCode(empCode)
                    .vehiclePlate(plate)
                    .maxCapacityGram(maxCap)
                    .maxOrdersPerShift(maxOrders)
                    .build();
        }
        target.setHubId(resolvedHubId);
        target.setFinanceScope(financeScope);
        target.setEmployeeCode(empCode);
        target.setVehiclePlate(plate);
        target.setMaxCapacityGram(maxCap);
        target.setMaxOrdersPerShift(maxOrders);
        return target;
    }

    @Transactional(readOnly = true)
    public User getUserEntityById(UUID id) {
        return findUserById(id);
    }

    @Transactional(readOnly = true)
    public Optional<UUID> findStaffHubId(UUID userId) {
        if (userId == null) {
            return Optional.empty();
        }
        if (staffProfileRepository != null) {
            return staffProfileRepository.findById(userId).map(StaffProfile::getHubId);
        }
        return userRepository.findById(userId)
                .map(User::getStaffProfile)
                .map(StaffProfile::getHubId);
    }

    @Transactional(readOnly = true)
    public ShopProfile getShopProfileEntityOrThrow(UUID shopUserId) {
        return shopProfileRepository.findById(shopUserId)
                .orElseThrow(() -> new ResourceNotFoundException("SHOP_NOT_FOUND", "Shop profile not found: " + shopUserId));
    }

    @Transactional
    public ShopProfile getShopProfileForUpdateOrThrow(UUID shopUserId) {
        return shopProfileRepository.findByUserIdForUpdate(shopUserId)
                .orElseThrow(() -> new ResourceNotFoundException("SHOP_NOT_FOUND", "Shop profile not found: " + shopUserId));
    }

    @Transactional
    public ShopProfile saveShopProfile(ShopProfile shopProfile) {
        return shopProfileRepository.saveAndFlush(shopProfile);
    }

    private User findUserById(UUID id) {
        if (id == null) {
            throw new BadRequestException("UNAUTHORIZED", "User is unauthenticated");
        }
        return userRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("USER_NOT_FOUND", "User not found"));
    }

    private String normalize(String value) {
        return (value == null || value.isBlank()) ? null : value.trim();
    }
}
