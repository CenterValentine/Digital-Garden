import { liveDemosExtensionRuntime } from "./client";
import { liveDemosExtensionManifest } from "./manifest";
import type { BuiltInExtension } from "@/lib/extensions/types";

export const liveDemosBuiltInExtension: BuiltInExtension = {
  manifest: liveDemosExtensionManifest,
  runtime: liveDemosExtensionRuntime,
};
