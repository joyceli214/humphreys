import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/lib/api/client";
import { WORK_ORDER_DRAFT_LABELS, WORK_ORDER_DRAFT_SECTIONS, invalidateWorkOrderDrafts, type WorkOrderDraft } from "@/lib/work-order-drafts";
import { WorkOrderDraftsSection } from "./work-order-drafts-section";

vi.mock("@/lib/api/client", () => ({ apiClient: { listWorkOrderDrafts: vi.fn() } }));
vi.mock("@mdxeditor/editor", async (importOriginal) => ({
  ...await importOriginal<typeof import("@mdxeditor/editor")>(),
  MDXEditor: ({ markdown }: { markdown: string }) => (
    <div className="mdxeditor"><div className="mdxeditor-toolbar" role="toolbar" /><div contentEditable suppressContentEditableWarning>{markdown}</div></div>
  )
}));

const drafts: WorkOrderDraft[] = WORK_ORDER_DRAFT_SECTIONS.map((section, index) => ({
  id: index + 1, section, title: `Draft ${index}`, hint: "", body: "### Heading\n\n- ", sort_order: index, is_default: false, created_at: "", updated_at: ""
}));

beforeEach(() => {
  invalidateWorkOrderDrafts();
  vi.mocked(apiClient.listWorkOrderDrafts).mockResolvedValue({ items: drafts } as never);
});
afterEach(cleanup);

function expectWrappingToolbar() {
  const toolbar = screen.getByRole("toolbar");
  expect(toolbar.closest(".work-order-draft-editor")).not.toBeNull();
  expect(toolbar.closest(".ai-markdown-editor")).toBeNull();
}

describe("WorkOrderDraftsSection body editor", () => {
  it.each(WORK_ORDER_DRAFT_SECTIONS)("uses the wrapping toolbar in Add and Edit dialogs on the %s tab", async (section) => {
    render(<WorkOrderDraftsSection />);
    fireEvent.click(await screen.findByRole("tab", { name: WORK_ORDER_DRAFT_LABELS[section] }));
    fireEvent.click(screen.getByRole("button", { name: "Add draft" }));
    expectWrappingToolbar();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expectWrappingToolbar();
  });

  it("wraps the draft editor toolbar instead of scrolling sideways", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles/globals.css"), "utf8").replace(/\s+/g, " ");
    expect(css).toMatch(/\.work-order-draft-editor \.mdxeditor-toolbar \{[^}]*flex-wrap: wrap;[^}]*overflow-x: visible;/);
    expect(css).toMatch(/\.work-order-draft-editor \.mdxeditor-toolbar > div \{[^}]*flex-wrap: wrap;[^}]*max-width: 100%;/);
  });
});
