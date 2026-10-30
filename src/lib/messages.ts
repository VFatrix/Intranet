import { audit, db } from "./db";
import { notifyAll } from "./live";

/**
 * Two-way messaging: direct conversations between two people, and groups.
 * Every read and write checks that the person is a member — a conversation
 * id in a URL is never enough on its own.
 */

export const MAX_MESSAGE_LENGTH = 4000;

export interface ConversationSummary {
  id: number;
  kind: "DIRECT" | "GROUP";
  /** For a direct conversation, the other person's name; for a group, its title. */
  title: string;
  /** The other person's id in a direct conversation, for their avatar. */
  counterpart_id: number | null;
  member_count: number;
  last_message_at: string | null;
  last_message_preview: string;
  last_sender_name: string | null;
  unread: number;
}

export interface MessageView {
  id: number;
  conversation_id: number;
  sender_id: number | null;
  sender_name: string;
  body: string;
  created_at: string;
  deleted_at: string | null;
}

export function isMember(conversationId: number, userId: number): boolean {
  return Boolean(
    db()
      .prepare(`SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?`)
      .get(conversationId, userId),
  );
}

export function memberIds(conversationId: number): number[] {
  return (db()
    .prepare(`SELECT user_id FROM conversation_members WHERE conversation_id = ?`)
    .all(conversationId) as { user_id: number }[]).map((r) => r.user_id);
}

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

export function conversationsFor(userId: number): ConversationSummary[] {
  return db()
    .prepare(
      `SELECT c.id, c.kind, c.last_message_at,
              CASE c.kind
                WHEN 'GROUP' THEN c.title
                ELSE COALESCE(o.first_name || ' ' || o.last_name, 'Former colleague')
              END AS title,
              CASE c.kind WHEN 'DIRECT' THEN o.id ELSE NULL END AS counterpart_id,
              (SELECT COUNT(*) FROM conversation_members cm WHERE cm.conversation_id = c.id) AS member_count,
              COALESCE(
                CASE WHEN lm.deleted_at IS NOT NULL THEN 'Message deleted' ELSE lm.body END, ''
              ) AS last_message_preview,
              ls.first_name AS last_sender_name,
              (SELECT COUNT(*) FROM messages um
                WHERE um.conversation_id = c.id
                  AND um.created_at > me.last_read_at
                  AND (um.sender_id IS NULL OR um.sender_id != ?)) AS unread
       FROM conversations c
       JOIN conversation_members me ON me.conversation_id = c.id AND me.user_id = ?
       LEFT JOIN conversation_members om
              ON c.kind = 'DIRECT' AND om.conversation_id = c.id AND om.user_id != ?
       LEFT JOIN users o ON o.id = om.user_id
       LEFT JOIN messages lm ON lm.id = c.last_message_id
       LEFT JOIN users ls ON ls.id = lm.sender_id
       ORDER BY COALESCE(c.last_message_at, c.created_at) DESC`,
    )
    .all(userId, userId, userId) as ConversationSummary[];
}

export function conversation(conversationId: number, userId: number): ConversationSummary | undefined {
  if (!isMember(conversationId, userId)) return undefined;
  return conversationsFor(userId).find((c) => c.id === conversationId);
}

export function membersOf(conversationId: number) {
  return db()
    .prepare(
      `SELECT u.id, u.first_name, u.last_name, u.job_title, d.name AS division_name
       FROM conversation_members cm
       JOIN users u ON u.id = cm.user_id
       LEFT JOIN divisions d ON d.id = u.division_id
       WHERE cm.conversation_id = ?
       ORDER BY u.first_name, u.last_name`,
    )
    .all(conversationId) as {
    id: number; first_name: string; last_name: string; job_title: string; division_name: string | null;
  }[];
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const MESSAGE_SQL = `
  SELECT m.id, m.conversation_id, m.sender_id,
         COALESCE(u.first_name || ' ' || u.last_name, 'Former colleague') AS sender_name,
         CASE WHEN m.deleted_at IS NOT NULL THEN '' ELSE m.body END AS body,
         m.created_at, m.deleted_at
  FROM messages m LEFT JOIN users u ON u.id = m.sender_id
`;

/** The most recent page of a conversation, oldest first. */
export function messagesIn(conversationId: number, userId: number, limit = 60): MessageView[] {
  if (!isMember(conversationId, userId)) return [];
  const rows = db()
    .prepare(`${MESSAGE_SQL} WHERE m.conversation_id = ? ORDER BY m.id DESC LIMIT ?`)
    .all(conversationId, limit) as MessageView[];
  return rows.reverse();
}

/** Only what arrived after a given message — what a live client fetches. */
export function messagesAfter(conversationId: number, userId: number, afterId: number): MessageView[] {
  if (!isMember(conversationId, userId)) return [];
  return db()
    .prepare(`${MESSAGE_SQL} WHERE m.conversation_id = ? AND m.id > ? ORDER BY m.id ASC LIMIT 200`)
    .all(conversationId, afterId) as MessageView[];
}

export function markRead(conversationId: number, userId: number): void {
  db()
    .prepare(
      `UPDATE conversation_members SET last_read_at = datetime('now')
       WHERE conversation_id = ? AND user_id = ?`,
    )
    .run(conversationId, userId);
}

export function unreadMessageCount(userId: number): number {
  return (db()
    .prepare(
      `SELECT COUNT(*) AS n
       FROM messages m
       JOIN conversation_members me ON me.conversation_id = m.conversation_id AND me.user_id = ?
       WHERE m.created_at > me.last_read_at
         AND (m.sender_id IS NULL OR m.sender_id != ?)
         AND me.muted = 0`,
    )
    .get(userId, userId) as { n: number }).n;
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

export function validateBody(body: string): string | null {
  const trimmed = body.trim();
  if (!trimmed) return "Write something first.";
  if (trimmed.length > MAX_MESSAGE_LENGTH) return `Keep a message under ${MAX_MESSAGE_LENGTH} characters.`;
  return null;
}

/**
 * Posts a message and wakes every other member's open stream. Returns the new
 * message so the sender's own view can show it without a round trip.
 */
export function sendMessage(conversationId: number, senderId: number, body: string): MessageView {
  if (!isMember(conversationId, senderId)) throw new Error("You are not part of that conversation.");
  const problem = validateBody(body);
  if (problem) throw new Error(problem);

  const conn = db();
  const trimmed = body.trim();

  const id = conn.transaction(() => {
    const info = conn
      .prepare(`INSERT INTO messages (conversation_id, sender_id, body) VALUES (?, ?, ?)`)
      .run(conversationId, senderId, trimmed);
    const messageId = Number(info.lastInsertRowid);

    conn
      .prepare(`UPDATE conversations SET last_message_at = datetime('now'), last_message_id = ? WHERE id = ?`)
      .run(messageId, conversationId);

    // Sending is reading, as far as the sender's unread count is concerned.
    conn
      .prepare(
        `UPDATE conversation_members SET last_read_at = datetime('now')
         WHERE conversation_id = ? AND user_id = ?`,
      )
      .run(conversationId, senderId);

    return messageId;
  })();

  const message = conn.prepare(`${MESSAGE_SQL} WHERE m.id = ?`).get(id) as MessageView;

  notifyAll(
    memberIds(conversationId).filter((m) => m !== senderId),
    { type: "message", conversationId, messageId: id },
  );

  return message;
}

/** Sender or an administrator may withdraw a message. The row stays. */
export function deleteMessage(messageId: number, actorId: number, isAdmin: boolean): boolean {
  const row = db().prepare(`SELECT sender_id, conversation_id FROM messages WHERE id = ?`).get(messageId) as
    | { sender_id: number | null; conversation_id: number }
    | undefined;
  if (!row) return false;
  if (row.sender_id !== actorId && !isAdmin) return false;

  db().prepare(`UPDATE messages SET deleted_at = datetime('now') WHERE id = ?`).run(messageId);
  notifyAll(memberIds(row.conversation_id), { type: "message", conversationId: row.conversation_id, messageId });
  return true;
}

// ---------------------------------------------------------------------------
// Starting conversations
// ---------------------------------------------------------------------------

/** The one direct conversation between two people, created on first use. */
export function startDirect(userId: number, otherId: number): number {
  if (userId === otherId) throw new Error("You cannot message yourself.");

  const conn = db();
  const other = conn.prepare(`SELECT id FROM users WHERE id = ? AND status != 'TERMINATED'`).get(otherId);
  if (!other) throw new Error("That person is not on the staff.");

  const existing = conn
    .prepare(
      `SELECT c.id FROM conversations c
       JOIN conversation_members a ON a.conversation_id = c.id AND a.user_id = ?
       JOIN conversation_members b ON b.conversation_id = c.id AND b.user_id = ?
       WHERE c.kind = 'DIRECT' LIMIT 1`,
    )
    .get(userId, otherId) as { id: number } | undefined;
  if (existing) return existing.id;

  return conn.transaction(() => {
    const info = conn
      .prepare(`INSERT INTO conversations (kind, created_by) VALUES ('DIRECT', ?)`)
      .run(userId);
    const id = Number(info.lastInsertRowid);
    const add = conn.prepare(`INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)`);
    add.run(id, userId);
    add.run(id, otherId);
    return id;
  })();
}

/** A named group. The creator is always a member. */
export function createGroup(creatorId: number, title: string, memberIdList: number[]): number {
  const name = title.trim();
  if (!name) throw new Error("Give the group a name.");
  if (name.length > 80) throw new Error("Keep the group name under 80 characters.");

  const members = [...new Set([creatorId, ...memberIdList])];
  if (members.length < 2) throw new Error("Add at least one other person.");

  const conn = db();
  const id = conn.transaction(() => {
    const info = conn
      .prepare(`INSERT INTO conversations (kind, title, created_by) VALUES ('GROUP', ?, ?)`)
      .run(name, creatorId);
    const cid = Number(info.lastInsertRowid);
    const add = conn.prepare(
      `INSERT OR IGNORE INTO conversation_members (conversation_id, user_id)
       SELECT ?, id FROM users WHERE id = ? AND status != 'TERMINATED'`,
    );
    for (const m of members) add.run(cid, m);
    return cid;
  })();

  audit(creatorId, "GROUP_CREATED", "conversations", id, `${name}, ${members.length} members`);
  notifyAll(members.filter((m) => m !== creatorId), { type: "message", conversationId: id });
  return id;
}

/** People who can be messaged: everybody still on the staff, except yourself. */
export function messageableStaff(userId: number) {
  return db()
    .prepare(
      `SELECT u.id, u.first_name, u.last_name, u.job_title, u.department, d.name AS division_name, d.code AS division_code
       FROM users u LEFT JOIN divisions d ON d.id = u.division_id
       WHERE u.status != 'TERMINATED' AND u.id != ?
       ORDER BY u.first_name, u.last_name`,
    )
    .all(userId) as {
    id: number; first_name: string; last_name: string; job_title: string;
    department: string; division_name: string | null; division_code: string | null;
  }[];
}
