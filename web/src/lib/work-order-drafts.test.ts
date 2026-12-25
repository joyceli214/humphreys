import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/lib/api/client";
import {
  FALLBACK_WORK_ORDER_DRAFTS, NEW_JOB_DEFAULT_FALLBACK, appendDraft, dropBlankPromptLines,
  fetchWorkOrderDrafts, hasIntakeChecklist, invalidateWorkOrderDrafts
} from "./work-order-drafts";

vi.mock("@/lib/api/client", () => ({ apiClient: { listWorkOrderDrafts: vi.fn() } }));
beforeEach(() => { vi.mocked(apiClient.listWorkOrderDrafts).mockReset(); invalidateWorkOrderDrafts(); });

describe("work order draft copy and helpers", () => {
  it("matches all 19 migration seeds verbatim, including every trailing checklist space", () => {
    const migration = readFileSync(resolve(process.cwd(), "../api/migrations/051_work_order_drafts.sql"), "utf8");
    const rows = [...migration.matchAll(/\(\$draft\$(.*?)\$draft\$, \$draft\$(.*?)\$draft\$, \$draft\$(.*?)\$draft\$, \$draft\$([\s\S]*?)\$draft\$, (\d+), true\)/g)]
      .map(([, section, title, hint, body, order]) => ({ section, title, hint, body, sort_order: Number(order) }));
    expect(rows).toHaveLength(19);
    expect(FALLBACK_WORK_ORDER_DRAFTS.map(({ section, title, hint, body, sort_order }) => ({ section, title, hint, body, sort_order }))).toEqual(rows);
    expect(NEW_JOB_DEFAULT_FALLBACK).toBe("1. Main problem: \n2. Side / mode (L/R/Both, input): \n3. When it happens (Always / On & off / Warm-up): \n4. Volume / knobs change it?: \n5. History / parts brought: \n6. Request / call before major work?: ");
    expect(FALLBACK_WORK_ORDER_DRAFTS.find((draft) => draft.title === "Waiting on parts")?.body).toContain("[quantity] × [part description].");
  });

  it("appends with one blank line while preserving the draft and existing leading whitespace", () => {
    expect(appendDraft(" \n\t", "1. Prompt: ")).toBe("1. Prompt: ");
    expect(appendDraft("  Existing  \n\n", "Body \n")).toBe("  Existing\n\nBody \n");
  });

  it("recognizes all checklist label lines, ignoring trailing spaces", () => {
    expect(hasIntakeChecklist(`Notes\n${NEW_JOB_DEFAULT_FALLBACK.replace(/ +$/gm, "")}\nMore`, NEW_JOB_DEFAULT_FALLBACK)).toBe(true);
    expect(hasIntakeChecklist(NEW_JOB_DEFAULT_FALLBACK.split("\n").slice(0, 5).join("\n"), NEW_JOB_DEFAULT_FALLBACK)).toBe(false);
    expect(hasIntakeChecklist("anything", " \n")).toBe(false);
  });

  it("drops only unanswered numbered prompt lines and collapses extra blank lines", () => {
    expect(dropBlankPromptLines(NEW_JOB_DEFAULT_FALLBACK)).toBe("");
    expect(dropBlankPromptLines("1. Problem: Hum\n2. Side: \n3. History:\t\n4. Request: Call first")).toBe("1. Problem: Hum\n4. Request: Call first");
    expect(dropBlankPromptLines("Work done:\n\n1. Blank: \n\n\n- Fixed\n1. A real numbered item\nPlain label:")).toBe("Work done:\n\n- Fixed\n1. A real numbered item\nPlain label:");
    expect(dropBlankPromptLines("  12. Label: \r\n2. Answer: Yes\r\n3. Label:\t")).toBe("2. Answer: Yes");
  });
});

describe("draft cache", () => {
  it("shares in-flight requests, caches responses, and reloads after invalidation", async () => {
    let finish!: (response: { items: typeof FALLBACK_WORK_ORDER_DRAFTS }) => void;
    vi.mocked(apiClient.listWorkOrderDrafts).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const first = fetchWorkOrderDrafts();
    const second = fetchWorkOrderDrafts();
    expect(first).toBe(second);
    expect(apiClient.listWorkOrderDrafts).toHaveBeenCalledTimes(1);
    finish({ items: [] });
    expect(await first).toEqual([]);
    expect(await fetchWorkOrderDrafts()).toEqual([]);
    expect(apiClient.listWorkOrderDrafts).toHaveBeenCalledTimes(1);
    invalidateWorkOrderDrafts();
    vi.mocked(apiClient.listWorkOrderDrafts).mockResolvedValueOnce({ items: FALLBACK_WORK_ORDER_DRAFTS });
    expect(await fetchWorkOrderDrafts()).toEqual(FALLBACK_WORK_ORDER_DRAFTS);
    expect(apiClient.listWorkOrderDrafts).toHaveBeenCalledTimes(2);
  });

  it("returns fallback copy on API failure", async () => {
    vi.mocked(apiClient.listWorkOrderDrafts).mockRejectedValueOnce(new Error("offline"));
    expect(await fetchWorkOrderDrafts()).toEqual(FALLBACK_WORK_ORDER_DRAFTS);
  });

  it("does not repopulate the cache from a request started before invalidation", async () => {
    let finish!: (response: { items: typeof FALLBACK_WORK_ORDER_DRAFTS }) => void;
    vi.mocked(apiClient.listWorkOrderDrafts).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const stale = fetchWorkOrderDrafts();
    invalidateWorkOrderDrafts();
    vi.mocked(apiClient.listWorkOrderDrafts).mockResolvedValueOnce({ items: [] });
    await fetchWorkOrderDrafts();
    finish({ items: FALLBACK_WORK_ORDER_DRAFTS });
    await stale;
    expect(await fetchWorkOrderDrafts()).toEqual([]);
  });
});
