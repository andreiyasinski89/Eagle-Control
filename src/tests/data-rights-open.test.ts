import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  Object.assign(process.env, { DATABASE_URL: "postgresql://x", AUTH_SECRET: "x" });
});
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("@/server/auth", () => ({ auth: async () => null }));
vi.mock("@/server/services/account-access", () => ({ assertAccess: async () => undefined }));

import { OPEN_WITHOUT_ACCESS } from "@/server/http/handler";

// A person whose access is paused must still be able to take their data away and delete the account: every call those two sections make stays open.
describe("what stays open to a person whose access is paused", () => {
  it("covers the subscription, the code by e-mail, the export and the deletion", () => {
    const open = (p: string) => OPEN_WITHOUT_ACCESS.some((o) => p.startsWith(o));
    for (const p of ["/api/v1/account/access", "/api/v1/account/access/subscribe", "/api/v1/account/challenge", "/api/v1/account/export", "/api/v1/account/deletion"]) expect(open(p), p).toBe(true);
    for (const p of ["/api/v1/account/invite", "/api/v1/account/sharing", "/api/v1/workspaces/x"]) expect(open(p), p).toBe(false);
  });

  it("shows the data and deletion sections on the subscription screen", () => {
    const page = readFileSync(join(process.cwd(), "src/app/[locale]/subscription/page.tsx"), "utf8");
    expect(page).toMatch(/<AccountPanel dataOnly/);
  });
});
