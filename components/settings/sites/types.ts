export interface SiteRow {
  id: string;
  slug: string;
  displayName: string;
  isPersonal: boolean;
  /** "" when it is the origin you are on; null when it has no address. */
  publicUrl: string | null;
}
