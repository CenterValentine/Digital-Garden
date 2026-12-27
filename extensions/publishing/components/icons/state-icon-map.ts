import {
  PencilLine,
  CheckCircle2,
  Clock,
  GlobeLock,
  Archive,
  CircleDashed,
  TriangleAlert,
  OctagonAlert,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { PublishState, ValidationStatus } from "@/lib/database/generated/prisma";

export interface StateIconConfig {
  Icon: LucideIcon;
  /** An ink role: it follows the palette and the surface. The icon and label carry the meaning. */
  color: string;
  label: string;
}

export const PUBLISH_STATE_ICON: Record<PublishState, StateIconConfig> = {
  draft: {
    Icon: PencilLine,
    color: "text-ink-muted",
    label: "Draft",
  },
  published: {
    Icon: CheckCircle2,
    color: "text-ink-accent",
    label: "Live",
  },
  scheduled: {
    Icon: Clock,
    color: "text-ink",
    label: "Scheduled",
  },
  unpublished: {
    Icon: GlobeLock,
    color: "text-ink-muted",
    label: "Unpublished",
  },
  archived: {
    Icon: Archive,
    color: "text-ink-muted",
    label: "Archived",
  },
};

export const PENDING_CHANGES_ICON: StateIconConfig = {
  Icon: CircleDashed,
  color: "text-ink-brand",
  label: "Live, with unpublished edits",
};

export const VALIDATION_ICON: Record<ValidationStatus, StateIconConfig | null> = {
  unchecked: null,
  ok: null,
  warnings: {
    Icon: TriangleAlert,
    color: "text-ink-brand",
    label: "Validation warnings",
  },
  blocked: {
    Icon: OctagonAlert,
    color: "text-ink-danger",
    label: "Validation errors — cannot publish",
  },
};
