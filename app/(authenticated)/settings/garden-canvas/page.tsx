import { notFound } from "next/navigation";
import { getGardenAccess } from "@/extensions/garden/server/access";
import { GardenCanvasSettings } from "@/extensions/garden/settings/GardenCanvasSettings";

export default async function GardenCanvasSettingsPage() {
  if (!(await getGardenAccess()).allowed) notFound();
  return <GardenCanvasSettings />;
}
