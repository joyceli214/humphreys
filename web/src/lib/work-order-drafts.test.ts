import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/lib/api/client";
import {
  FALLBACK_WORK_ORDER_DRAFTS, NEW_JOB_DEFAULT_FALLBACK, appendDraft, dropBlankPromptLines,
  fetchWorkOrderDrafts, hasIntakeChecklist, invalidateWorkOrderDrafts, tidyEditorMarkdown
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

const HEADING_CHECKLIST = "### 1. Main problem\n- \n### 2. Side / mode (L/R/Both, input)\n- Answer\n### 3. When it happens (Always / On & off / Warm-up)\n\n### 4. Request [call first]?\n- ";

describe("intake heading format", () => {
  it("recognizes the old numbered checklist after editor normalization", () => {
    // MDXEditor drops trailing spaces from the numbered lines.
    const normalized = "1. Main problem:\n2. Side / mode (L/R/Both, input):\n3. When it happens (Always / On & off / Warm-up):\n4. Volume / knobs change it?:\n5. History / parts brought:\n6. Request / call before major work?:";
    expect(hasIntakeChecklist(normalized, NEW_JOB_DEFAULT_FALLBACK)).toBe(true);
  });

  it("recognizes the heading checklist after editor normalization and once answers are filled in", () => {
    expect(hasIntakeChecklist(HEADING_CHECKLIST, HEADING_CHECKLIST)).toBe(true);
    const edited = "### 1. Main problem\n\n* Hum on the left\n\n### 2. Side / mode (L/R/Both, input)\n\n*\n\n### 3. When it happens (Always / On \\& off / Warm-up)\n\nWarm-up\n\n### 4. Request \\[call first]?\n\n* Yes";
    expect(hasIntakeChecklist(edited, HEADING_CHECKLIST)).toBe(true);
    expect(hasIntakeChecklist("### 1. Main problem\n\n* Hum", HEADING_CHECKLIST)).toBe(false);
    expect(hasIntakeChecklist("1. Main problem\n2. Side / mode (L/R/Both, input)", HEADING_CHECKLIST)).toBe(false);
  });

  it("drops unanswered heading and bold questions and keeps answered ones with their formatting", () => {
    expect(dropBlankPromptLines(HEADING_CHECKLIST).trim()).toBe("");
    const input = [
      "### 1. Main problem", "", "- Hum on the left channel", "",
      "### 2. Side / mode", "", "* Answer", "",
      "### 3. When it happens", "", "*", "",
      "### 4. Volume changes it?", "", "Yes, **louder** when warm", "",
      "**5. History:**", "", "- ", "",
      "**6. Request?**", "Call first", "",
      "## Work Done", "", "- Replaced belt", "",
      "1. Blank: ", "1. Answered: yes", "",
      "#### 7. Parts brought", "- answer"
    ].join("\n");
    expect(dropBlankPromptLines(input)).toBe([
      "### 1. Main problem", "", "- Hum on the left channel", "",
      "### 4. Volume changes it?", "", "Yes, **louder** when warm", "",
      "**6. Request?**", "Call first", "",
      "## Work Done", "", "- Replaced belt", "",
      "1. Answered: yes"
    ].join("\n"));
  });

  it("keeps a non-question heading even when it has no content", () => {
    expect(dropBlankPromptLines("## Notes\n\n### 1. Problem\n\n- Hum")).toBe("## Notes\n\n### 1. Problem\n\n- Hum");
  });
});

const LIVE_QUESTIONS = [
  "Main problem",
  "Which Side / mode / input (L/R/Both, input)",
  "When it happens (Always / On & off / Warm-up)",
  "What makes changes (Volume / knobs ) ?",
  "History brought",
  "Request / call before major work?",
  "Remarks"
];
const LIVE_DEFAULT = LIVE_QUESTIONS.map((q) => `### ${q}\n- `).join("\n\n");
// What MDXEditor saves after an edit: blank lines between blocks, "*" or "-" bullets, escaped "&".
const liveSerialized = (bullet: string, answers: Record<string, string> = {}) => LIVE_QUESTIONS
  .map((q) => `### ${q.replace("&", "\\&")}\n\n${answers[q] ?? bullet}`).join("\n\n");

describe("live New Job default (unnumbered ### questions + empty bullet)", () => {
  it.each([
    ["no blank lines, - bullets", LIVE_QUESTIONS.map((q) => `### ${q}\n- `).join("\n")],
    ["blank lines, - bullets", LIVE_DEFAULT],
    ["reserialized, * bullets", liveSerialized("*")],
    ["reserialized, - bullets", liveSerialized("-")]
  ])("drops every unanswered question with its empty bullet (%s)", (_, body) => {
    expect(dropBlankPromptLines(body).trim()).toBe("");
    expect(dropBlankPromptLines(body, LIVE_DEFAULT).trim()).toBe("");
  });

  it("keeps answered questions with their ### heading and answer, drops the rest", () => {
    const answered = liveSerialized("*", { "Main problem": "* Hum on the left channel", Remarks: "Customer is waiting" })
      .replace("### History brought\n\n*", "### History brought\n\n* Answer");
    expect(dropBlankPromptLines(answered, LIVE_DEFAULT)).toBe("### Main problem\n\n* Hum on the left channel\n\n### Remarks\n\nCustomer is waiting");
    const tight = LIVE_QUESTIONS.map((q) => `### ${q}\n${q === "Remarks" ? "- Call after 5" : "- "}`).join("\n");
    expect(dropBlankPromptLines(tight)).toBe("### Remarks\n- Call after 5");
  });

  it("drops a checklist question whose bullet was deleted only when it matches the checklist", () => {
    const text = "### Main problem\n\n- Hum\n\n### History brought\n\n### Remarks\n\n-";
    expect(dropBlankPromptLines(text, LIVE_DEFAULT)).toBe("### Main problem\n\n- Hum");
    // Without the checklist, an unnumbered heading with nothing under it is not assumed to be a question.
    expect(dropBlankPromptLines(text)).toBe("### Main problem\n\n- Hum\n\n### History brought");
  });

  it("keeps unrelated section headings and their content", () => {
    const sections = "## Work Done\n\n- Replaced belt\n- Cleaned heads\n\n### Parts replaced\n\n* Belt kit\n\n## Notes\n\nCustomer called\n\n### Follow-up\n\n## Diagnostic";
    expect(dropBlankPromptLines(sections, LIVE_DEFAULT)).toBe(sections);
    expect(dropBlankPromptLines(`${sections}\n\n### Main problem\n- \n\n### Remarks\n- Fragile`, LIVE_DEFAULT)).toBe(`${sections}\n\n### Remarks\n- Fragile`);
    // Old numbered-list behavior stays.
    expect(dropBlankPromptLines("1. Main problem: \n2. Side: Left\n\n### Remarks\n-")).toBe("2. Side: Left");
  });

  it("hasIntakeChecklist matches the live format after reserialization and partial answers", () => {
    expect(hasIntakeChecklist(LIVE_DEFAULT, LIVE_DEFAULT)).toBe(true);
    expect(hasIntakeChecklist(liveSerialized("*"), LIVE_DEFAULT)).toBe(true);
    expect(hasIntakeChecklist(liveSerialized("-", { "Main problem": "* Hum", Remarks: "Waiting" }), LIVE_DEFAULT)).toBe(true);
    expect(hasIntakeChecklist(`Customer notes\n\n${liveSerialized("*")}`, LIVE_DEFAULT)).toBe(true);
    expect(hasIntakeChecklist("### Main problem\n\n* Hum\n\n### Remarks\n\n*", LIVE_DEFAULT)).toBe(false);
    expect(hasIntakeChecklist(LIVE_QUESTIONS.join("\n"), LIVE_DEFAULT)).toBe(false);
  });
});

describe("tidyEditorMarkdown", () => {
  it("undoes MDXEditor escaping of placeholders, & and intraword underscores", () => {
    expect(tidyEditorMarkdown("- Requested \\[quantity] × \\[part description].\n- On \\& off\n- part\\_number")).toBe("- Requested [quantity] × [part description].\n- On & off\n- part_number");
    expect(tidyEditorMarkdown("- \\[Repair is not feasible because \\[reason]. / x]")).toBe("- [Repair is not feasible because [reason]. / x]");
  });

  it("keeps escapes that change meaning", () => {
    const kept = "- \\[ ] not a task\n- \\[x\\] not done\n\\[text\\](not-a-link)\n\\&amp; literal\n\\_not emphasis\\_";
    expect(tidyEditorMarkdown(kept)).toBe(kept);
    expect(tidyEditorMarkdown("```\n\\[code]\n```")).toBe("```\n\\[code]\n```");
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
