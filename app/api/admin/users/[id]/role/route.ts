/**
 * Admin API - Change User Role
 *
 * PATCH /api/admin/users/[id]/role - Change user's role
 *
 * Owner role required.
 */

import { NextRequest, NextResponse, after } from "next/server";
import { sendRoleChangedEmail } from "@/lib/domain/account-mail";
import { prisma } from "@/lib/database/client";
import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { logAuditAction, handleApiError } from "@/lib/domain/admin/audit";
import {
  offboardN8nAccount,
  roleMayUseN8n,
} from "@/extensions/workflows/server/n8n-access/account";
import {
  AUDIT_ACTIONS,
  type ChangeRoleRequest,
  type ChangeRoleResponse,
} from "@/lib/domain/admin/api-types";

// Valid roles
const VALID_ROLES = ["owner", "admin", "member", "guest"] as const;

// ============================================================
// PATCH /api/admin/users/[id]/role - Change Role
// ============================================================

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireRole("owner");
    const { id: userId } = await params;

    // Parse request body
    const body: ChangeRoleRequest = await request.json();

    // Validate role
    if (!(VALID_ROLES as readonly string[]).includes(body.role)) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: `Invalid role. Must be one of: ${VALID_ROLES.join(", ")}`,
          },
        },
        { status: 400 }
      );
    }

    // Prevent changing your own role
    if (userId === session.user.id) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "FORBIDDEN",
            message: "Cannot change your own role",
          },
        },
        { status: 403 }
      );
    }

    // Get current user
    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      return NextResponse.json(
        {
          success: false,
          error: { code: "NOT_FOUND", message: "User not found" },
        },
        { status: 404 }
      );
    }

    const oldRole = user.role;

    // Check if role is actually changing
    if (oldRole === body.role) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "User already has this role",
          },
        },
        { status: 400 }
      );
    }

    // Update role
    const updated = await prisma.user.update({
      where: { id: userId },
      data: { role: body.role },
    });

    // Losing member access ends their n8n sessions and API key now (flows kept).
    // Never blocks the role change: a failure is recorded in the audit entry.
    let n8nOffboard: string | null = null;
    if (roleMayUseN8n(oldRole) && !roleMayUseN8n(updated.role)) {
      try {
        n8nOffboard = await offboardN8nAccount(userId);
      } catch (error) {
        n8nOffboard = `failed: ${error instanceof Error ? error.message.slice(0, 200) : "unknown"}`;
      }
    }

    // Log audit action
    await logAuditAction(
      session.user.id,
      AUDIT_ACTIONS.CHANGE_USER_ROLE,
      {
        targetUserId: userId,
        oldRole,
        newRole: body.role,
        reason: body.reason || null,
        n8nOffboard,
      },
      request
    );

    after(() =>
      sendRoleChangedEmail(
        { id: updated.id, email: updated.email, username: updated.username },
        oldRole,
        updated.role,
        session.user.id,
      ),
    );

    const response: ChangeRoleResponse = {
      userId: updated.id,
      oldRole,
      newRole: updated.role,
      changedAt: new Date(),
    };

    return NextResponse.json({
      success: true,
      data: response,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
