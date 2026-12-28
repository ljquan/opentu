export interface ProductAnnouncementConfig {
  id: string;
  startsAt?: string;
  endsAt?: string;
  image?: string;
  action?: {
    type: 'open-video-model';
    modelId: string;
  };
  content: Record<
    'zh' | 'en',
    {
      eyebrow: string;
      title: string;
      description: string;
      detail: string;
      actionLabel: string;
      imageAlt: string;
    }
  >;
}

export const PRODUCT_ANNOUNCEMENTS: readonly ProductAnnouncementConfig[] = [];

const STORAGE_PREFIX = 'opentu:announcement-dismissed:';
const acknowledgedInSession = new Set<string>();

export function isAnnouncementActive(
  announcement: ProductAnnouncementConfig,
  now = Date.now()
): boolean {
  const startsAt = announcement.startsAt
    ? Date.parse(announcement.startsAt)
    : Number.NEGATIVE_INFINITY;
  const endsAt = announcement.endsAt
    ? Date.parse(announcement.endsAt)
    : Number.POSITIVE_INFINITY;

  return now >= startsAt && now <= endsAt;
}

export function hasUnseenAnnouncement(id: string): boolean {
  if (!id || acknowledgedInSession.has(id)) return false;

  try {
    return globalThis.localStorage?.getItem(STORAGE_PREFIX + id) !== 'true';
  } catch {
    return true;
  }
}

export function hasAnnouncementImage(
  announcement: ProductAnnouncementConfig
): boolean {
  return (
    typeof announcement.image === 'string' &&
    announcement.image.trim().length > 0
  );
}

export function acknowledgeAnnouncement(id: string): void {
  if (!id) return;
  acknowledgedInSession.add(id);

  try {
    globalThis.localStorage?.setItem(STORAGE_PREFIX + id, 'true');
  } catch {}
}

export function getUnseenActiveAnnouncement(
  announcements: readonly ProductAnnouncementConfig[] = PRODUCT_ANNOUNCEMENTS,
  now = Date.now()
): ProductAnnouncementConfig | undefined {
  return announcements.find(
    (announcement) =>
      hasAnnouncementImage(announcement) &&
      isAnnouncementActive(announcement, now) &&
      hasUnseenAnnouncement(announcement.id)
  );
}
