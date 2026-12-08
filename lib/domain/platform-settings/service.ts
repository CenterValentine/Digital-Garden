import "server-only";

/**
 * Read and write instance-wide switches (registry: ./registry.ts).
 * Reads are uncached on purpose: they gate paid work, and turning a switch
 * off must take effect on the very next request.
 */

import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";
import {
  PLATFORM_SETTINGS,
  resolvePlatformSetting,
  type PlatformSettingKey,
  type PlatformSettingValue,
} from "./registry";

/**
 * Never throws: a database that can't answer (the table not migrated yet, a
 * blip) reads as the DEFAULT — and every paid switch defaults to off. Before
 * this, an unmigrated PlatformSetting table made every garden_demo_render
 * call fail instead of falling back (2026-12-08).
 */
export async function getPlatformSetting<K extends PlatformSettingKey>(key: K): Promise<PlatformSettingValue<K>> {
  try {
    const row = await prisma.platformSetting.findUnique({ where: { key } });
    return resolvePlatformSetting(key, row?.value);
  } catch {
    return resolvePlatformSetting(key, undefined);
  }
}

export interface PlatformSettingState {
  key: PlatformSettingKey;
  value: unknown;
  isDefault: boolean;
  updatedAt: string | null;
}

export async function listPlatformSettings(): Promise<PlatformSettingState[]> {
  const keys = Object.keys(PLATFORM_SETTINGS) as PlatformSettingKey[];
  const rows = await prisma.platformSetting.findMany({ where: { key: { in: keys } } });
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return keys.map((key) => {
    const row = byKey.get(key);
    return {
      key,
      value: resolvePlatformSetting(key, row?.value),
      isDefault: !row,
      updatedAt: row ? row.updatedAt.toISOString() : null,
    };
  });
}

/** Validates against the registry schema; throws on a bad value. Returns the previous value. */
export async function setPlatformSetting<K extends PlatformSettingKey>(
  key: K,
  value: unknown,
  /** Null when the system changed it (the spend webhook). */
  updatedById: string | null,
): Promise<{ previous: PlatformSettingValue<K>; value: PlatformSettingValue<K> }> {
  const parsed = (PLATFORM_SETTINGS[key].schema as unknown as { parse: (v: unknown) => unknown }).parse(value);
  const previous = await getPlatformSetting(key);
  const json = parsed as unknown as Prisma.InputJsonValue;
  await prisma.platformSetting.upsert({
    where: { key },
    update: { value: json, updatedById },
    create: { key, value: json, updatedById },
  });
  return { previous, value: parsed as PlatformSettingValue<K> };
}
