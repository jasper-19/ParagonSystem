import { z } from "zod";

export const YEAR_LEVEL_VALUES = [
  '1st_year',
  '2nd_year',
  '3rd_year',
  '4th_year',
] as const;

export type YearLevel = (typeof YEAR_LEVEL_VALUES)[number];

const httpsUrlSchema = z
  .string()
  .url("Invalid portfolio URL")
  .refine(value => new URL(value).protocol === "https:", {
    message: "Portfolio URL must use HTTPS",
  });

// Keep recruitment choices aligned with the public Join position catalog.
const recruitmentSpecializations = {
  writer: ["News", "Sports", "Feature", "Column", "Editorial", "DevCom", "Literary"],
  multimedia: ["Photojournalist", "Video Journalist"],
  creative: ["Cartoonist", "Layout Artist"],
  broadcast: ["News Anchor", "Field Reporter", "Mobile Journalist"],
} as const;

/** Schema for POST /api/applications */
export const createApplicationSchema = z.object({
  fullName: z.string().trim().min(1, "Full name is required").max(255),
  email: z.string().trim().email("Invalid email address").max(320),
  studentId: z.string().trim().min(1, "Student ID is required").max(50),
  yearLevel: z.enum(YEAR_LEVEL_VALUES, { error: () => ({ message: "Invalid year level" }) }),
  collegeId: z.string().min(1, "College is required").max(50),
  programId: z.string().min(1, "Program is required").max(50),
  selectedPositions: z
    .array(
      z.object({
        positionId: z.enum(["writer", "multimedia", "creative", "broadcast"]),
        categories: z
          .array(z.string().trim().min(1).max(100))
          .min(1, "Select at least one specialization")
          .max(20),
      }).refine(({ positionId, categories }) => {
        const allowed: readonly string[] = recruitmentSpecializations[positionId];
        return new Set(categories).size === categories.length && categories.every(category => allowed.includes(category));
      }, { path: ["categories"], message: "Select distinct specializations for this position" })
    )
    .min(1, "At least one position is required")
    .max(10, "Too many selected positions")
    .refine(choices => new Set(choices.map(choice => choice.positionId)).size === choices.length, "Select each position once"),
  motivation: z.string().min(1, "Motivation is required").max(5000),
  // Allow empty string or valid URL (some applicants may not have a portfolio)
  portfolioUrl: z.union([httpsUrlSchema, z.literal("")]).optional(),
  additionalNotes: z.string().max(2000).optional(),
});

/** Schema for PATCH /api/applications/:id/status */
export const updateStatusSchema = z.object({
  status: z.enum([
    "pending",
    "interview_scheduled",
    "interview_completed",
    "accepted",
    "rejected",
  ]),
});

/** Schema for PATCH /api/applications/:id/interview */
export const scheduleInterviewSchema = z.object({
  interviewDate: z.iso.datetime({ offset: true, message: "Interview date must include a timezone offset" }),
});

/** Schema for PATCH /api/applications/:id/interview-notes */
export const interviewNotesSchema = z.object({
  notes: z.string().min(1, "Notes are required").max(5000),
});

/** Schema for PATCH /api/applications/:id/accept (notes are optional) */
export const acceptApplicationSchema = z.object({
  interviewNotes: z.string().max(5000).optional(),
});

/** Schema for PATCH /api/applications/:id/assign */
export const assignApplicationSchema = z.object({
  section: z.string().min(1, "Section is required").max(100),
  role: z.string().min(1, "Role is required").max(100),
});

/** Schema for PATCH /api/applications/settings */
export const updateApplicationSettingsSchema = z
  .object({
    isOpen: z.boolean().optional(),
    applicantPrivacyNotice: z.string().trim().min(20).max(5000).optional(),
    announcement: z
      .string()
      .trim()
      .min(10, "Announcement must be at least 10 characters long")
      .max(500, "Announcement must not exceed 500 characters")
      .optional(),
  })
  .refine(
    data =>
      data.isOpen !== undefined ||
      data.applicantPrivacyNotice !== undefined ||
      data.announcement !== undefined,
    {
      message: "At least one settings field is required",
    }
  );

export const applicationListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  status: z.enum(["all", "pending", "interview_scheduled", "interview_completed", "accepted", "rejected"]).optional(),
  search: z.string().trim().max(255).optional(),
  sort: z.enum(["createdAt", "fullName", "status", "studentId"]).optional(),
  order: z.enum(["asc", "desc"]).optional(),
});
