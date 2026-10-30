import { audit, db } from "./db";
import type { Announcement, AnnouncementCategory } from "./types";

export const ANNOUNCEMENT_LABELS: Record<AnnouncementCategory, string> = {
  GENERAL: "General",
  HR: "HR",
  POLICY: "Policy",
  EVENT: "Event",
  URGENT: "Urgent",
  IT: "IT",
};

export const ANNOUNCEMENT_COLOURS: Record<AnnouncementCategory, string> = {
  GENERAL: "#475569",
  HR: "#0d9488",
  POLICY: "#7c3aed",
  EVENT: "#c2410c",
  URGENT: "#dc2626",
  IT: "#0369a1",
};

export interface AnnouncementView extends Announcement {
  author_name: string | null;
  read_count: number;
  has_read: number;
}

/** Live announcements, newest first, pinned items always on top. */
export function announcements(viewerId: number, includeExpired = false): AnnouncementView[] {
  return db()
    .prepare(
      `SELECT a.*, u.first_name || ' ' || u.last_name AS author_name,
              (SELECT COUNT(*) FROM announcement_reads r WHERE r.announcement_id = a.id) AS read_count,
              EXISTS (SELECT 1 FROM announcement_reads r
                      WHERE r.announcement_id = a.id AND r.user_id = ?) AS has_read
       FROM announcements a
       LEFT JOIN users u ON u.id = a.author_id
       ${includeExpired ? "" : "WHERE a.expires_at IS NULL OR a.expires_at >= date('now')"}
       ORDER BY a.pinned DESC, a.published_at DESC`,
    )
    .all(viewerId) as AnnouncementView[];
}

export function announcementById(id: number, viewerId: number): AnnouncementView | undefined {
  return db()
    .prepare(
      `SELECT a.*, u.first_name || ' ' || u.last_name AS author_name,
              (SELECT COUNT(*) FROM announcement_reads r WHERE r.announcement_id = a.id) AS read_count,
              EXISTS (SELECT 1 FROM announcement_reads r
                      WHERE r.announcement_id = a.id AND r.user_id = ?) AS has_read
       FROM announcements a LEFT JOIN users u ON u.id = a.author_id
       WHERE a.id = ?`,
    )
    .get(viewerId, id) as AnnouncementView | undefined;
}

export function createAnnouncement(
  authorId: number,
  data: { title: string; body: string; category: AnnouncementCategory; pinned: boolean; expiresAt?: string | null },
): number {
  const info = db()
    .prepare(
      `INSERT INTO announcements (title, body, category, pinned, author_id, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(data.title.trim(), data.body.trim(), data.category, data.pinned ? 1 : 0, authorId, data.expiresAt || null);

  audit(authorId, "ANNOUNCEMENT_POSTED", "announcements", info.lastInsertRowid, data.title);
  return Number(info.lastInsertRowid);
}

export function deleteAnnouncement(actorId: number, id: number): void {
  db().prepare(`DELETE FROM announcements WHERE id = ?`).run(id);
  audit(actorId, "ANNOUNCEMENT_DELETED", "announcements", id);
}

export function markRead(announcementId: number, userId: number): void {
  db()
    .prepare(`INSERT OR IGNORE INTO announcement_reads (announcement_id, user_id) VALUES (?, ?)`)
    .run(announcementId, userId);
}

export function unreadCount(userId: number): number {
  return (db()
    .prepare(
      `SELECT COUNT(*) AS n FROM announcements a
       WHERE (a.expires_at IS NULL OR a.expires_at >= date('now'))
         AND NOT EXISTS (SELECT 1 FROM announcement_reads r
                         WHERE r.announcement_id = a.id AND r.user_id = ?)`,
    )
    .get(userId) as { n: number }).n;
}

/** Who has and has not opened an announcement — matters for policy notices. */
export function readReceipts(announcementId: number) {
  return db()
    .prepare(
      `SELECT u.id, u.first_name, u.last_name, u.department, r.read_at
       FROM users u
       LEFT JOIN announcement_reads r ON r.user_id = u.id AND r.announcement_id = ?
       WHERE u.status != 'TERMINATED'
       ORDER BY r.read_at IS NULL, u.first_name`,
    )
    .all(announcementId) as {
    id: number; first_name: string; last_name: string; department: string; read_at: string | null;
  }[];
}
