import { Router } from 'express';
import { authControllers } from './auth.controller';
import auth from '../../middleware/auth';
import validateRequest from '../../middleware/validateRequest';
import { authValidation } from './auth.validation';
import { USER_ROLE } from '../user/user.constants';

const router = Router();

router.post(
  '/apple-login',
  validateRequest(authValidation.appleLogin),
  authControllers.appleLogin,
);
router.post(
  '/google-login',
  validateRequest(authValidation.googleLogin),
  authControllers.googleLogin,
);

router.post(
  '/login',
  validateRequest(authValidation.loginZodValidationSchema),
  authControllers.login,
);

router.post(
  '/accept-invite',
  validateRequest(authValidation.acceptInviteSchema),
  authControllers.acceptInvite,
);

router.post(
  '/refresh-token',
  validateRequest(authValidation.refreshTokenValidationSchema),
  authControllers.refreshToken,
);
router.post(
  '/generate-new-token',
  auth(USER_ROLE.worker, USER_ROLE.user),
  authControllers.generateNewToken,
);

router.patch(
  '/change-password',
  auth(
    USER_ROLE.super_admin,
    USER_ROLE.sub_admin,
    USER_ROLE.admin,
    USER_ROLE.user,
    USER_ROLE.worker,
  ),
  authControllers.changePassword,
);

router.patch('/forgot-password', authControllers.forgotPassword);
router.patch('/reset-password', authControllers.resetPassword);

router.get('/reset-password-page', authControllers.resetPasswordLink);

// Invite email link target: lets an invited person set a password in the browser.
router.get('/accept-invite-page', (req, res) => {
  res.render('acceptInvitePage', {
    token: typeof req.query.token === 'string' ? req.query.token : '',
  });
});

router.get('/password-reset-success', (req, res) => {
  res.render('successMessage', {
    hadeTitle: 'Password Reset Successful',
    title: 'Password Reset Successful 🎉',
    description:
      'Your password has been updated securely. You can now log in with your new credentials.',
  });
});
export const authRoutes = router;
