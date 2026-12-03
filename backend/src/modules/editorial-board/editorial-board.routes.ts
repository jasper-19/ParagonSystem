import { Router } from "express";
import * as controller from "./editorial-board.controller";
import { adminOnly } from "../../middlewares/requireAdmin";
import { validate, validateParams } from "../../middlewares/validate";
import {
  boardIdParamSchema,
  boardMemberParamsSchema,
} from "../../schemas/common.schema";
import {
  addBoardMemberSchema,
  assignApplicationToBoardSchema,
  createBoardSchema,
  satisfyBoardSchema,
  updateBoardMemberSchema,
} from "./editorial-board.schema";

const router = Router();

// ---------- Public ----------
router.get("/active", controller.getActiveBoard);

// ---------- Admin ----------
router.get("/active/admin", adminOnly, controller.getActiveBoardAdmin);

router.get("/", adminOnly, controller.getBoards);
router.get("/:boardId", adminOnly, validateParams(boardIdParamSchema), controller.getBoardById);

router.post("/", adminOnly, validate(createBoardSchema), controller.createBoard);

router.put("/:boardId/activate", adminOnly, validateParams(boardIdParamSchema), controller.activateBoard);
router.put(
  "/:boardId/satisfy",
  adminOnly,
  validateParams(boardIdParamSchema),
  validate(satisfyBoardSchema),
  controller.satisfyBoard
);

router.delete("/:boardId", adminOnly, validateParams(boardIdParamSchema), controller.deleteBoard);

// ---------- Members ----------

router.post(
  "/:boardId/assign-application",
  adminOnly,
  validateParams(boardIdParamSchema),
  validate(assignApplicationToBoardSchema),
  controller.assignApplication
);

router.get(
  "/:boardId/members",
  adminOnly,
  validateParams(boardIdParamSchema),
  controller.getMembers
);

router.post(
  "/:boardId/members",
  adminOnly,
  validateParams(boardIdParamSchema),
  validate(addBoardMemberSchema),
  controller.addMember
);

router.patch(
  "/:boardId/members/:memberId",
  adminOnly,
  validateParams(boardMemberParamsSchema),
  validate(updateBoardMemberSchema),
  controller.updateMember
);

router.delete(
  "/:boardId/members/:memberId",
  adminOnly,
  validateParams(boardMemberParamsSchema),
  controller.removeMember
);

router.post(
  "/:boardId/members/:memberId/revoke",
  adminOnly,
  validateParams(boardMemberParamsSchema),
  controller.revokeMember
);

export default router;
