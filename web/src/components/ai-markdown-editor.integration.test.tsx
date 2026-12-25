import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "@/lib/api/client";
import { FALLBACK_WORK_ORDER_DRAFTS, invalidateWorkOrderDrafts } from "@/lib/work-order-drafts";
import { AIMarkdownEditor } from "./ai-markdown-editor";
import { workNotesEditorPlugins } from "./work-notes-editor-config";

vi.mock("@/lib/api/client", () => ({ apiClient: { listWorkOrderDrafts: vi.fn() } }));
if (!window.matchMedia) {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() });
}
afterEach(cleanup);

it("opens a Radix menu in the real MDX toolbar and inserts/undoes without remounting the editor", async () => {
  invalidateWorkOrderDrafts();
  vi.mocked(apiClient.listWorkOrderDrafts).mockResolvedValue({ items: FALLBACK_WORK_ORDER_DRAFTS });
  const changed = vi.fn();
  function Editor() {
    const [markdown, setMarkdown] = useState("  Existing text  \n");
    return <AIMarkdownEditor markdown={markdown} onChange={(value) => { changed(value); setMarkdown(value); }} section="problem_description" plugins={workNotesEditorPlugins} />;
  }
  const { container } = render(<Editor />);
  const editable = container.querySelector("[contenteditable='true']");
  const draftButton = await screen.findByRole("button", { name: "Draft", exact: true });
  expect(draftButton.closest(".mdxeditor-toolbar")).not.toBeNull();
  draftButton.focus();
  fireEvent.keyDown(draftButton, { key: "ArrowDown" });
  const menu = await screen.findByRole("menu", { name: "Draft" });
  fireEvent.click(within(menu).getByRole("menuitem", { name: /^No power/ }));
  await screen.findByRole("status");
  expect(changed).toHaveBeenLastCalledWith("  Existing text\n\n- No power / no light\n- [Possible cause, if noted]");
  await waitFor(() => expect(editable?.textContent).toContain("No power / no light"));
  fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Undo" }));
  expect(changed).toHaveBeenLastCalledWith("  Existing text  \n");
  await waitFor(() => expect(editable?.textContent).not.toContain("No power / no light"));
  expect(container.querySelector("[contenteditable='true']")).toBe(editable);
});
