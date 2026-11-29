import * as repository from "./staff.repository";
import { emitStaffUpdated } from "../../realtime/socket.events";
import { assignApplicationToActiveBoard } from "../editorial-board/editorial-board.service";

export async function getStaffMembers() {
  return repository.findAll();
}

/** Returns staff who remain eligible for assignment to a future board. */
export async function getEligibleStaffMembers() {
  return repository.findEligibleForBoard();
}

export async function getStaffMember(id: string) {

  if (!id) {
    throw new Error("Staff id required");
  }

  return repository.findById(id);
}

export async function createStaffFromApplication(
  applicationId: string,
  section: string,
  role: string,
  audit?: Parameters<typeof assignApplicationToActiveBoard>[1]
) {
  if (!applicationId || !section || !role) {
    throw new Error("applicationId, section, and role are required");
  }

  const result = await assignApplicationToActiveBoard({ applicationId, section, role }, audit);
  return result.staff;
}

export async function deleteStaffMember(id: string, audit?: Parameters<typeof repository.remove>[1]) {
  if (!id) {
    throw new Error("Staff id required");
  }

  const deleted = await repository.remove(id, audit);
  if (!deleted) {
    const err = Object.assign(new Error("Staff member not found"), { statusCode: 404 });
    throw err;
  }
}

export async function updateStaffMember(
  id: string,
  patch: Partial<{
    fullName: string;
    email: string;
    studentId: string | null;
    yearLevel: string | null;
    collegeId: string | null;
    programId: string | null;
    positionId: string | null;
    subRole: string | null;
    assignedSection: string | null;
    assignedRole: string | null;
  }>
) {
  if (!id) {
    throw new Error("Staff id required");
  }

  const updated = await repository.updateById(id, patch ?? {});
  if (!updated) {
    throw Object.assign(new Error("Staff member not found"), { statusCode: 404 });
  }
  await emitStaffUpdated();
  return updated;
}
