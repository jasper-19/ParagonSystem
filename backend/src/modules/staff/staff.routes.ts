import { Router } from "express";
import * as controller from "./staff.controller";
import { adminOnly } from "../../middlewares/requireAdmin";
import { validate, validateParams } from "../../middlewares/validate";
import {
  applicationIdParamSchema,
  idParamSchema,
} from "../../schemas/common.schema";
import {
  createStaffFromApplicationSchema,
  updateStaffSchema,
} from "./staff.schema";

const router = Router();

router.get("/", adminOnly, controller.getStaff);

// Must be declared before /:id to avoid the param route swallowing it
router.get("/eligible-for-board", adminOnly, controller.getEligibleStaff);

router.get("/:id", adminOnly, validateParams(idParamSchema), controller.getStaffById);

router.patch(
  "/:id",
  adminOnly,
  validateParams(idParamSchema),
  validate(updateStaffSchema),
  controller.updateStaff
);

router.post(
  "/from-application/:applicationId",
  adminOnly,
  validateParams(applicationIdParamSchema),
  validate(createStaffFromApplicationSchema),
  controller.createFromApplication
);

router.delete("/:id", adminOnly, validateParams(idParamSchema), controller.deleteStaff);

export default router;
