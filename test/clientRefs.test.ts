import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, insertWatch, type TestDb } from "./fakeD1";

let db: TestDb;
beforeEach(() => { db = createTestDb(); });

const clients = () => db.sqlite.prepare("SELECT * FROM clients ORDER BY id").all() as any[];
const watches = () => db.sqlite.prepare("SELECT id, recipient_email, client_id, public_ref FROM watches ORDER BY id").all() as any[];
const backfill = () => {
  // Re-runs the migration's backfill against rows inserted afterwards, which
  // is what the application will do on write.
  db.sqlite.exec(`
    INSERT OR IGNORE INTO clients (public_ref, email, email_normalised, created_at)
    SELECT upper(substr(hex(randomblob(8)),1,4)), MIN(recipient_email),
           COALESCE(NULLIF(lower(trim(recipient_email)),''),'(owner)'), datetime('now')
    FROM watches WHERE client_id IS NULL
    GROUP BY COALESCE(NULLIF(lower(trim(recipient_email)),''),'(owner)');
    UPDATE watches SET client_id = (SELECT c.id FROM clients c
      WHERE c.email_normalised = COALESCE(NULLIF(lower(trim(watches.recipient_email)),''),'(owner)'))
      WHERE client_id IS NULL;
    UPDATE watches SET public_ref = upper(substr(hex(randomblob(8)),1,4)) WHERE public_ref IS NULL;`);
};

describe("client & search references", () => {
  it("gives two searches by the same person ONE client", () => {
    // The whole point: a client is a person, not a row. Their searches share
    // a client ref and differ only by search ref.
    insertWatch(db, { id: "w1", recipient_email: "sam@example.com", unsubscribe_token: "t1" });
    insertWatch(db, { id: "w2", recipient_email: "sam@example.com", unsubscribe_token: "t2" });
    backfill();

    const w = watches();
    expect(w[0].client_id).toBe(w[1].client_id);
    expect(w[0].public_ref).not.toBe(w[1].public_ref);
    expect(clients()).toHaveLength(1);
  });

  it("treats differently-cased and padded addresses as the same person", () => {
    // Email as a key needs canonicalising or you get duplicate humans.
    insertWatch(db, { id: "w1", recipient_email: "Sam@Example.com", unsubscribe_token: "t1" });
    insertWatch(db, { id: "w2", recipient_email: "  sam@example.com ", unsubscribe_token: "t2" });
    backfill();
    expect(clients()).toHaveLength(1);
    expect(watches()[0].client_id).toBe(watches()[1].client_id);
  });

  it("keeps different people apart", () => {
    insertWatch(db, { id: "w1", recipient_email: "sam@example.com", unsubscribe_token: "t1" });
    insertWatch(db, { id: "w2", recipient_email: "kim@example.com", unsubscribe_token: "t2" });
    backfill();
    expect(clients()).toHaveLength(2);
    expect(watches()[0].client_id).not.toBe(watches()[1].client_id);
  });

  it("folds every owner-facing watch into a single '(owner)' client", () => {
    // Without the sentinel, SQLite allows many NULLs in a UNIQUE column and
    // the owner would become one client per watch.
    insertWatch(db, { id: "w1", recipient_email: null, unsubscribe_token: "t1" });
    insertWatch(db, { id: "w2", recipient_email: null, unsubscribe_token: "t2" });
    backfill();
    expect(clients()).toHaveLength(1);
    expect(clients()[0].email_normalised).toBe("(owner)");
    expect(watches()[0].client_id).toBe(watches()[1].client_id);
  });

  it("issues refs that are short, uppercase hex and unique", () => {
    for (let i = 0; i < 12; i++) {
      insertWatch(db, { id: "w" + i, recipient_email: `p${i}@example.com`, unsubscribe_token: "t" + i });
    }
    backfill();
    const refs = watches().map((w) => w.public_ref);
    expect(refs.every((r) => /^[0-9A-F]{4}$/.test(r))).toBe(true);
    expect(new Set(refs).size).toBe(refs.length);
    expect(new Set(clients().map((c) => c.public_ref)).size).toBe(12);
  });

  it("keeps the unsubscribe token separate from the public ref", () => {
    // The ref is cosmetic and appears in emails; the token is a credential.
    // Conflating them would make every displayed ref an unsubscribe key.
    insertWatch(db, { id: "w1", recipient_email: "sam@example.com", unsubscribe_token: "t1" });
    backfill();
    const w = watches()[0];
    expect(w.public_ref).not.toBe("t1");
    expect(w.public_ref.length).toBeLessThan(8);
  });
});
