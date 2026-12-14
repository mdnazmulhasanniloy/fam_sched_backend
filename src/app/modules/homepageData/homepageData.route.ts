import { Router } from 'express';
import { homepageDataController } from './homepageData.controller';
import auth from '../../middleware/auth';
import { USER_ROLE } from '../user/user.constants';

const router = Router();

router.get(
  '/user-calendar',
  auth(USER_ROLE.user, USER_ROLE.worker, USER_ROLE.admin),
  homepageDataController.calendarData,
);
router.get(
  '/worker-calendar',
  auth(USER_ROLE.user, USER_ROLE.worker, USER_ROLE.admin),
  homepageDataController.WorkerCalendarData,
);

export const homepageDataRoutes = router;
