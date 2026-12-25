import { afterEach, expect, it, vi } from "vitest";
import { APIClient } from "./client";

afterEach(() => vi.restoreAllMocks());

it("sends CRUD routes, section filters, exact bodies and CSRF on PATCH", async () => {
  const client = new APIClient();
  client.setCSRFToken("draft-test-csrf");
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ items: [] }), { status: 200 }));
  const payload = { section: "new_job_default" as const, title: "Checklist", body: "1. Main problem: \n" };
  await client.listWorkOrderDrafts("repair_log");
  await client.createWorkOrderDraft(payload);
  await client.updateWorkOrderDraft(42, payload);
  await client.deleteWorkOrderDraft(42);
  expect(fetchSpy.mock.calls.map(([url]) => String(url))).toEqual([
    "/api/work-order-drafts?section=repair_log", "/api/work-order-drafts", "/api/work-order-drafts/42", "/api/work-order-drafts/42"
  ]);
  expect(fetchSpy.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["GET", "POST", "PATCH", "DELETE"]);
  expect(fetchSpy.mock.calls[2][1]?.body).toBe(JSON.stringify(payload));
  expect((fetchSpy.mock.calls[2][1]?.headers as Headers).get("X-CSRF-Token")).toBe("draft-test-csrf");
});
