/**
 * Account Settings Page
 */

"use client";

import { SettingsPage } from "@/components/settings/ui";
import { AccountEmailSection } from "@/components/settings/AccountEmailSection";

export default function AccountSettingsPage() {
  return (
    <SettingsPage title="Account" description="Your sign-in address and account security">
      <AccountEmailSection />
    </SettingsPage>
  );
}
