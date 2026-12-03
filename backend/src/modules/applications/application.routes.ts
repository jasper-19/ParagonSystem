import { Router, type NextFunction, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import * as controller from "./application.controller";
import { validate, validateParams, validateQuery } from "../../middlewares/validate";
import { adminOnly } from "../../middlewares/requireAdmin";
import { idParamSchema } from "../../schemas/common.schema";
import {
  applicationListQuerySchema,
  createApplicationSchema,
  updateStatusSchema,
  scheduleInterviewSchema,
  interviewNotesSchema,
  acceptApplicationSchema,
  assignApplicationSchema,
  updateApplicationSettingsSchema
} from "./application.schema";

const router = Router();

// Stricter rate limit specifically for new application submissions: 5 per hour per IP
const submitLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many application submissions. Please try again later." },
});

// GET    /api/applications/settings  – public: retrieve application settings
router.get("/settings", controller.getApplicationSettings);

// POST   /api/applications  – public: anyone can submit an application
router.post("/", submitLimiter, validate(createApplicationSchema), controller.createApplication);

router.patch("/settings", adminOnly, validate(updateApplicationSettingsSchema), controller.updateApplicationSettings);

router.get("/", adminOnly, validateQuery(applicationListQuerySchema), controller.getApplications);

router.get("/:id", adminOnly, validateParams(idParamSchema), controller.getApplicationById);

router.patch(
  "/:id/status",
  adminOnly,
  validateParams(idParamSchema),
  validate(updateStatusSchema),
  controller.updateStatus
);

router.patch(
  "/:id/interview",
  adminOnly,
  validateParams(idParamSchema),
  validate(scheduleInterviewSchema),
  controller.scheduleInterview
);

router.patch(
  "/:id/interview-complete",
  adminOnly,
  validateParams(idParamSchema),
  controller.markInterviewed
);

router.patch(
  "/:id/interview-notes",
  adminOnly,
  validateParams(idParamSchema),
  validate(interviewNotesSchema),
  controller.addInterviewNotes
);

router.patch(
  "/:id/accept",
  adminOnly,
  validateParams(idParamSchema),
  validate(acceptApplicationSchema),
  controller.acceptApplication
);

router.patch(
  "/:id/reject",
  adminOnly,
  validateParams(idParamSchema),
  (req: Request, _res: Response, next: NextFunction) => {
    req.body ??= {};
    next();
  },
  validate(acceptApplicationSchema),
  controller.rejectApplication
);

router.patch(
  "/:id/assign",
  adminOnly,
  validateParams(idParamSchema),
  validate(assignApplicationSchema),
  controller.assignApplication
);

router.delete("/:id", adminOnly, validateParams(idParamSchema), controller.deleteApplication);

export default router;
