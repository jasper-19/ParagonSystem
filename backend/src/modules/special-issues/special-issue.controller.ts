import { Request, Response } from "express";
import * as service from "./special-issue.service";
import { auditLog, transactionAuditLog } from "../activity-logs/activity-log.audit";
import { asyncHandler } from "../../utils/asyncHandler";
import { sanitizeValue } from "../../middlewares/sanitize";
import { completeSpecialIssueMutation } from "../../realtime/socket.events";
import type { PdfUploadRequest } from "./special-issue-upload.middleware";
import type {
  SpecialIssueListQuery,
} from "./special-issue.schema";

function validatedListQuery(res: Response): SpecialIssueListQuery {
  return res.locals["validatedQuery"] as SpecialIssueListQuery;
}

function uploadCancellation(req: Request, res: Response) {
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  const onClose = (): void => {
    if (!res.writableFinished) abort();
  };
  req.once("aborted", abort);
  res.once("close", onClose);
  if (req.aborted || res.destroyed) abort();
  return {
    signal: controller.signal,
    dispose: (): void => {
      req.removeListener("aborted", abort);
      res.removeListener("close", onClose);
    },
  };
}

function sendIssueList(
  res: Response,
  result: {
    items: unknown[];
    page: number;
    pageSize: number;
    hasMore: boolean;
  }
): void {
  res.set({
    "X-Page": String(result.page),
    "X-Page-Size": String(result.pageSize),
    "X-Has-More": String(result.hasMore),
  });
  res.json(result.items);
}

/** GET /api/issues */
export const getIssues = asyncHandler(
  async (req: Request, res: Response) => {
    const issues = await service.getPublishedIssues(validatedListQuery(res));
    sendIssueList(res, issues);
  }
);

export const getAdminIssues = asyncHandler(
  async (req: Request, res: Response) => {
    const issues = await service.getAdminIssues(validatedListQuery(res));
    sendIssueList(res, issues);
  }
);

/** GET /api/issues/:slug */
export const getIssueBySlug = asyncHandler(
  async (req: Request, res: Response) => {

    const slug = sanitizeValue(req.params["slug"]) as string;

    const issue = await service.getPublishedIssueBySlug(slug);

    if (!issue) {
      res.status(404).json({ message: "Issue not found" });
      return;
    }

    res.json(issue);
  }
);

export const getAdminIssueBySlug = asyncHandler(
  async (req: Request, res: Response) => {
    const slug = sanitizeValue(req.params["slug"]) as string;
    const issue = await service.getAdminIssueBySlug(slug);
    if (!issue) {
      res.status(404).json({ message: "Issue not found" });
      return;
    }
    res.json(issue);
  }
);

/** GET /api/issues/type/:type */
export const getIssuesByType = asyncHandler(
  async (req: Request, res: Response) => {
    const type = sanitizeValue(req.params["type"]) as string;

    const issues = await service.getIssuesByType(
      type,
      validatedListQuery(res)
    );
    sendIssueList(res, issues);
  }
);

/** POST /api/issues - body validated by Zod middleware */
export const createIssue = asyncHandler(
  async (req: Request, res: Response) => {
    const uploadRequest = req as PdfUploadRequest;
    const cancellation = uploadCancellation(req, res);

    let issue;
    try {
      issue = await completeSpecialIssueMutation(() => service.createIssue(
        req.body,
        uploadRequest.file,
        cancellation.signal
      ));
    } finally {
      cancellation.dispose();
    }
    const issueTitle =
      typeof issue.title === "string" ? issue.title : "Untitled";
    await auditLog(req, "CREATE", "SPECIAL_ISSUES", `Created special issue: ${issueTitle}`, {
      resourceId: issue.id,
      details: { title: issue.title, slug: issue.slug, type: issue.type, status: issue.status },
    });

    res.status(201).json(issue);
  }
);

/** PATCH /api/issues/:id */
export const updateIssue = asyncHandler(
  async (req: Request, res: Response) => {

    const id = sanitizeValue(req.params["id"]) as string;

    const audit = transactionAuditLog(req, 'UPDATE', 'SPECIAL_ISSUES', 'Updated special issue', {
      resourceId: id,
      details: { fields: Object.keys(req.body as Record<string, unknown>), status: req.body.status },
    });
    const issue = await completeSpecialIssueMutation(() => service.updateIssue(id, req.body, audit));

    res.json(issue);
  }
);

export const replaceIssuePdf = asyncHandler(
  async (req: Request, res: Response) => {
    const id = sanitizeValue(req.params["id"]) as string;
    const uploadRequest = req as PdfUploadRequest;
    const cancellation = uploadCancellation(req, res);

    let issue;
    try {
      issue = await completeSpecialIssueMutation(() => service.replaceIssuePdf(
        id,
        uploadRequest.file,
        cancellation.signal
      ));
    } finally {
      cancellation.dispose();
    }

    await auditLog(
      req,
      "REPLACE_PDF",
      "SPECIAL_ISSUES",
      `Replaced Special Issue PDF: ${id}`,
      { resourceId: id }
    );
    res.json(issue);
  }
);

/** PATCH /api/issues/:id/status - body validated by Zod middleware */
export const updateIssueStatus = asyncHandler(
  async (req: Request, res: Response) => {
    const id = sanitizeValue(req.params["id"]) as string;
    const status = (req.body as { status: string }).status;

    const audit = transactionAuditLog(req, 'UPDATE_STATUS', 'SPECIAL_ISSUES', 'Updated special issue status', {
      resourceId: id,
      details: { status },
    });
    const issue = await completeSpecialIssueMutation(() => service.updateIssueStatus(id, status, audit));

    res.json(issue);
  }
);

/** DELETE /api/issues/:id */
export const deleteIssue = asyncHandler(
  async (req: Request, res: Response) => {

    const id = sanitizeValue(req.params["id"]) as string;

    await completeSpecialIssueMutation(() => service.deleteIssue(id));
    await auditLog(req, "DELETE", "SPECIAL_ISSUES", `Deleted special issue: ${id}`, {
      resourceId: id,
    });

    res.status(204).send();
  }
);
