/**
 * PHASE-0.90 S90-Z1 (R-CONTACT-ID, contact-identity@1) - migration 016: `contacts` becomes the identity axis.
 *
 * Every row = one person on ONE channel, keyed (tenant_id, platform, channel_ref, platform_uid):
 *   platform     - lowercase vocabulary of R-CID-5b (`zalo`, `wp`, `messenger`, …); every existing row is Zalo
 *   channel_ref  - the channel that RECEIVED the message (Zalo: the number = account_id)
 *   platform_uid - the id the platform gave that person (Zalo: the UID = user_id)
 *   person_id    - joins rows of the same person; NULL until a proof links them (R-CID-6) - never guessed
 *   phone_e164 / phone_level - an ATTRIBUTE (0 none, 1 claimed, 2 verified), never a key (R-CID-7)
 *
 * Additive: the old PRIMARY KEY (account_id, user_id) stays, so every reader keyed that way keeps working; the backfill
 * only copies values (no row is added or removed). The UNIQUE index is the new key. `person_id` gets an index for the
 * person-scoped reads of small win 2.
 */

const SQLITE_COLUMNS: [string, string][] = [
  ["platform", "TEXT NOT NULL DEFAULT 'zalo'"],
  ["channel_ref", "TEXT NOT NULL DEFAULT ''"],
  ["platform_uid", "TEXT NOT NULL DEFAULT ''"],
  ["person_id", "TEXT NULL"],
  ["phone_e164", "TEXT NULL"],
  ["phone_level", "INTEGER NOT NULL DEFAULT 0"],
];

export const SQLITE_CONTACTS_IDENTITY_COLUMNS = SQLITE_COLUMNS;

export const CONTACTS_IDENTITY_BACKFILL =
  "UPDATE contacts SET channel_ref = account_id, platform_uid = user_id WHERE channel_ref = '' OR platform_uid = ''";

export const SQLITE_CONTACTS_IDENTITY_INDEXES = `
  CREATE UNIQUE INDEX IF NOT EXISTS uq_contacts_identity ON contacts (tenant_id, platform, channel_ref, platform_uid);
  CREATE INDEX IF NOT EXISTS idx_contacts_person ON contacts (tenant_id, person_id);
`;

export const MYSQL_CONTACTS_IDENTITY = [
  `ALTER TABLE contacts
     ADD COLUMN platform VARCHAR(24) NOT NULL DEFAULT 'zalo',
     ADD COLUMN channel_ref VARCHAR(64) NOT NULL DEFAULT '',
     ADD COLUMN platform_uid VARCHAR(190) NOT NULL DEFAULT '',
     ADD COLUMN person_id CHAR(36) NULL,
     ADD COLUMN phone_e164 VARCHAR(20) NULL,
     ADD COLUMN phone_level TINYINT NOT NULL DEFAULT 0;`,
  `${CONTACTS_IDENTITY_BACKFILL};`,
  "CREATE UNIQUE INDEX uq_contacts_identity ON contacts (tenant_id, platform, channel_ref, platform_uid);",
  "CREATE INDEX idx_contacts_person ON contacts (tenant_id, person_id);",
];
