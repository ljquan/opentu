import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acknowledgeAnnouncement,
  hasAnnouncementImage,
  getUnseenActiveAnnouncement,
  hasUnseenAnnouncement,
  isAnnouncementActive,
  PRODUCT_ANNOUNCEMENTS,
  type ProductAnnouncementConfig,
} from './product-announcement-service';

const storageValues = new Map<string, string>();
const productTestContent = {
  content: {
    zh: {
      eyebrow: '公告',
      title: '标题',
      description: '说明',
      detail: '详情',
      actionLabel: '体验',
      imageAlt: '示意图',
    },
    en: {
      eyebrow: 'News',
      title: 'Title',
      description: 'Details',
      detail: 'Verified',
      actionLabel: 'Try',
      imageAlt: 'Poster',
    },
  },
};

beforeEach(() => {
  storageValues.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storageValues.get(key) ?? null,
    setItem: (key: string, value: string) => storageValues.set(key, value),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('product announcement service', () => {
  it('requires distinct nonempty IDs in the static catalog', () => {
    const ids = PRODUCT_ANNOUNCEMENTS.map(({ id }) => id.trim());
    expect(ids).not.toContain('');
    expect(new Set(ids).size).toBe(ids.length);
    expect(PRODUCT_ANNOUNCEMENTS.every(hasAnnouncementImage)).toBe(true);
  });

  it('returns no announcement for an empty catalog', () => {
    expect(getUnseenActiveAnnouncement([])).toBeUndefined();
  });

  it('recognizes an earlier visit and still shows a new ID', () => {
    storageValues.set('opentu:announcement-dismissed:old', 'true');
    const announcements = ['old', 'new'].map((id) => ({
      id,
      image: `${id}.svg`,
      ...productTestContent,
    }));
    expect(getUnseenActiveAnnouncement(announcements)?.id).toBe('new');
  });

  it('does not select an announcement without an image', () => {
    for (const image of [undefined, '', '   ']) {
      const announcement = {
        id: 'missing-image',
        image,
        ...productTestContent,
      };

      expect(hasAnnouncementImage(announcement)).toBe(false);
      expect(getUnseenActiveAnnouncement([announcement])).toBeUndefined();
      const ready = {
        id: 'ready',
        image: 'sample.webp',
        ...productTestContent,
      };
      expect(getUnseenActiveAnnouncement([announcement, ready])).toBe(ready);
      expect(hasUnseenAnnouncement(announcement.id)).toBe(true);
    }
  });

  it('shows an active announcement until it is acknowledged', () => {
    expect(hasUnseenAnnouncement('muse-video-2-0')).toBe(true);

    acknowledgeAnnouncement('muse-video-2-0');

    expect(hasUnseenAnnouncement('muse-video-2-0')).toBe(false);
    expect(
      storageValues.get('opentu:announcement-dismissed:muse-video-2-0')
    ).toBe('true');
    expect(hasUnseenAnnouncement('another-announcement')).toBe(true);
  });

  it('keeps acknowledgement for the current session when storage fails', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('storage disabled');
      },
      setItem: () => {
        throw new Error('storage disabled');
      },
    });

    expect(hasUnseenAnnouncement('storage-fallback')).toBe(true);
    acknowledgeAnnouncement('storage-fallback');
    expect(hasUnseenAnnouncement('storage-fallback')).toBe(false);
  });

  it('honors optional publication windows and rejects invalid dates', () => {
    const announcement: ProductAnnouncementConfig = {
      id: 'scheduled',
      image: '',
      ...productTestContent,
      startsAt: '2026-12-01T00:00:00.000Z',
      endsAt: '2027-01-01T00:00:00.000Z',
    };

    expect(isAnnouncementActive(announcement, Date.parse('2026-12-28'))).toBe(
      true
    );
    expect(isAnnouncementActive(announcement, Date.parse('2027-01-02'))).toBe(
      false
    );
    const now = Date.parse('2026-12-28');
    expect(
      isAnnouncementActive({ ...announcement, startsAt: 'invalid' }, now)
    ).toBe(false);
    expect(
      isAnnouncementActive({ id: 'always', image: '', ...productTestContent })
    ).toBe(true);
  });

  it('selects the first unseen announcement within its publication window', () => {
    const announcements: ProductAnnouncementConfig[] = [
      {
        id: 'expired',
        image: 'expired.svg',
        ...productTestContent,
        endsAt: '2020-01-01T00:00:00.000Z',
      },
      { id: 'current', image: 'current.svg', ...productTestContent },
    ];

    const now = Date.parse('2026-12-28');
    expect(getUnseenActiveAnnouncement(announcements, now)?.id).toBe('current');
  });
});
