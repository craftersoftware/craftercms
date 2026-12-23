package org.craftercms.studio.impl.v2.service.security;

import org.craftercms.studio.api.v1.exception.ServiceLayerException;
import org.craftercms.studio.api.v1.exception.security.UserExternallyManagedException;
import org.craftercms.studio.api.v1.exception.security.UserNotFoundException;
import org.craftercms.studio.api.v2.dal.PasswordResetToken;
import org.craftercms.studio.api.v2.dal.User;
import org.craftercms.studio.impl.v2.service.security.internal.UserServiceInternalImpl;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.MockitoJUnitRunner;

import java.time.Instant;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.when;

@RunWith(MockitoJUnitRunner.class)
public class UserServiceImplTest {

    private static final String EXTERNALLY_MANAGED_USERNAME = "jwickex";
    private static final String STUDIO_MANAGED_USERNAME = "jwick";
    private static final String NON_EXISTENT_USERNAME = "nonjwick";

    @Mock
    private UserServiceInternalImpl userServiceInternal;

    @Spy
    @InjectMocks
    private UserServiceImpl userService;

    @Before
    public void setup() throws UserNotFoundException, ServiceLayerException {
        User managedUser = new User();
        managedUser.setExternallyManaged(false);
        when(userServiceInternal.getUserByIdOrUsername(-1, STUDIO_MANAGED_USERNAME)).thenReturn(managedUser);

        User externallyManagedUser = new User();
        externallyManagedUser.setExternallyManaged(true);
        when(userServiceInternal.getUserByIdOrUsername(-1, EXTERNALLY_MANAGED_USERNAME)).thenReturn(externallyManagedUser);

        when(userServiceInternal.getUserByIdOrUsername(-1, NON_EXISTENT_USERNAME))
                .thenThrow(new UserNotFoundException());
    }

    @Test
    public void emptyOrUnknownTokenIsInvalidTest() throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
        when(userServiceInternal.findValidPasswordResetToken("unknown")).thenReturn(null);
        assertFalse(userService.validateToken("unknown"));
    }

    @Test
    public void tokenIsInvalidIfUserDoesNotExistTest() {
        when(userServiceInternal.findValidPasswordResetToken("t-missing"))
                .thenReturn(new PasswordResetToken("h", NON_EXISTENT_USERNAME, Instant.now().plusSeconds(300)));
        assertThrows(UserNotFoundException.class, () -> userService.validateToken("t-missing"));
    }

    @Test
    public void tokenIsInvalidIfUserIsExternallyManagedTest() {
        when(userServiceInternal.findValidPasswordResetToken("t-ext"))
                .thenReturn(new PasswordResetToken("h", EXTERNALLY_MANAGED_USERNAME, Instant.now().plusSeconds(300)));
        assertThrows(UserExternallyManagedException.class, () -> userService.validateToken("t-ext"));
    }

    @Test
    public void validTokenTest() throws UserNotFoundException, UserExternallyManagedException, ServiceLayerException {
        when(userServiceInternal.findValidPasswordResetToken("t-valid"))
                .thenReturn(new PasswordResetToken("h", STUDIO_MANAGED_USERNAME, Instant.now().plusSeconds(300)));
        assertTrue(userService.validateToken("t-valid"));
    }
}
