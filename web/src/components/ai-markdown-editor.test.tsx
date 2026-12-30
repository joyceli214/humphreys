import React, { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/lib/api/client";
import { FALLBACK_WORK_ORDER_DRAFTS, NEW_JOB_DEFAULT_FALLBACK, invalidateWorkOrderDrafts } from "@/lib/work-order-drafts";
import { AIMarkdownEditor, GRAMMAR_PROMPT } from "./ai-markdown-editor";

const setMarkdown = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiClient: { listWorkOrderDrafts: vi.fn() } }));
vi.mock("@mdxeditor/editor", async (importOriginal) => ({
  ...await importOriginal<typeof import("@mdxeditor/editor")>(),
  MDXEditor: forwardRef(function Editor({ markdown, onChange }: { markdown: string; onChange: (value: string) => void }, ref: React.Ref<unknown>) {
    const textarea = useRef<HTMLTextAreaElement>(null);
    useImperativeHandle(ref, () => ({ setMarkdown: (value: string) => { setMarkdown(value); if (textarea.current) textarea.current.value = value; } }));
    return <div><div className="mdxeditor-toolbar" role="toolbar" /><textarea ref={textarea} aria-label="Editor" defaultValue={markdown} onChange={(event) => onChange(event.target.value)} /></div>;
  })
}));

function Editor({ initial = "", ...props }: Partial<React.ComponentProps<typeof AIMarkdownEditor>> & { initial?: string }) {
  const [value, setValue] = useState(initial);
  return <AIMarkdownEditor markdown={value} onChange={setValue} section="problem_description" {...props} />;
}

async function openMenu(name: "AI" | "Draft", key = "ArrowDown") {
  const trigger = screen.getByRole("button", { name, exact: true });
  trigger.focus();
  fireEvent.keyDown(trigger, { key });
  return screen.findByRole("menu", { name });
}
async function chooseAI(title: string) {
  const menu = await openMenu("AI");
  fireEvent.click(within(menu).getByRole("menuitem", { name: new RegExp(`^${title}`) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  invalidateWorkOrderDrafts();
  vi.mocked(apiClient.listWorkOrderDrafts).mockResolvedValue({ items: FALLBACK_WORK_ORDER_DRAFTS });
});
afterEach(cleanup);

describe("AI editor menus", () => {
  it("renders both menus and disables history on New Job", async () => {
    render(<Editor isNewJob onGenerate={vi.fn()} />);
    const menu = await openMenu("AI");
    expect(within(menu).getByRole("menuitem", { name: /^Grammar check & Reformat/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /^Custom input/ })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /^Quick generate by history/ })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "AI", exact: true })).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText("NEW")).toBeNull();
  });

  it("shows Draft without AI callbacks and appends then restores exact whitespace with Undo", async () => {
    const before = "  Existing text  \n";
    render(<Editor initial={before} />);
    expect(screen.queryByRole("button", { name: "AI", exact: true })).toBeNull();
    const menu = await openMenu("Draft");
    fireEvent.click(within(menu).getByRole("menuitem", { name: /^No power/ }));
    expect(screen.getByLabelText("Editor")).toHaveValue("  Existing text\n\n- No power / no light\n- [Possible cause, if noted]");
    fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Undo" }));
    expect(screen.getByLabelText("Editor")).toHaveValue(before);
    expect(setMarkdown).toHaveBeenLastCalledWith(before);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("hides the intake checklist only on New Job while it is present", async () => {
    render(<Editor initial={NEW_JOB_DEFAULT_FALLBACK} isNewJob />);
    let menu = await openMenu("Draft");
    expect(within(menu).queryByRole("menuitem", { name: /^6-question/ })).toBeNull();
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.change(screen.getByLabelText("Editor"), { target: { value: "" } });
    menu = await openMenu("Draft");
    fireEvent.click(within(menu).getByRole("menuitem", { name: /^6-question/ }));
    expect(screen.getByLabelText("Editor")).toHaveValue(NEW_JOB_DEFAULT_FALLBACK);
  });

  it("supports ArrowUp opening, arrow navigation, Home/End, Escape focus, and Tab closing", async () => {
    render(<Editor onGenerate={vi.fn()} isNewJob />);
    const menu = await openMenu("AI", "ArrowUp");
    const grammar = within(menu).getByRole("menuitem", { name: /^Grammar/ });
    const custom = within(menu).getByRole("menuitem", { name: /^Custom/ });
    grammar.focus();
    fireEvent.keyDown(grammar, { key: "ArrowDown" });
    await waitFor(() => expect(custom).toHaveFocus());
    fireEvent.keyDown(custom, { key: "End" });
    await waitFor(() => expect(custom).toHaveFocus());
    fireEvent.keyDown(custom, { key: "Home" });
    await waitFor(() => expect(grammar).toHaveFocus());
    fireEvent.keyDown(grammar, { key: "Escape" });
    await waitFor(() => expect(screen.getByRole("button", { name: "AI", exact: true })).toHaveFocus());
    const next = await openMenu("AI");
    fireEvent.keyDown(next, { key: "Tab" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("uses live drafts, and shows an empty section when the API returns none", async () => {
    vi.mocked(apiClient.listWorkOrderDrafts).mockResolvedValue({ items: [] });
    render(<Editor section="repair_log" />);
    const menu = await openMenu("Draft");
    expect(await within(menu).findByText("No drafts for this section yet.")).toBeInTheDocument();
  });

  it("uses the stored checklist title and body", async () => {
    vi.mocked(apiClient.listWorkOrderDrafts).mockResolvedValue({ items: [
      { ...FALLBACK_WORK_ORDER_DRAFTS[18], title: "Updated checklist", body: "1. Updated prompt: " }
    ] });
    render(<Editor />);
    const menu = await openMenu("Draft");
    fireEvent.click(await within(menu).findByRole("menuitem", { name: /^Updated checklist/ }));
    expect(screen.getByLabelText("Editor")).toHaveValue("1. Updated prompt: ");
  });
});

describe("AI editor actions", () => {
  it("runs grammar in one click, drops blank prompt lines, and always replaces", async () => {
    const generate = vi.fn().mockResolvedValue("1. Main problem: \nCorrected text");
    render(<Editor initial="Existing text" onGenerate={generate} />);
    await chooseAI("Grammar check");
    await screen.findByRole("button", { name: "Replace", exact: true });
    expect(generate).toHaveBeenCalledWith(GRAMMAR_PROMPT);
    fireEvent.click(screen.getByRole("button", { name: "Replace", exact: true }));
    expect(screen.getByLabelText("Editor")).toHaveValue("Corrected text");
  });

  it("drops unanswered live New Job questions (### heading + empty bullet) after grammar check", async () => {
    const live = ["Main problem", "Which Side / mode / input (L/R/Both, input)", "History brought", "Remarks"].map((q) => `### ${q}\n- `).join("\n\n");
    vi.mocked(apiClient.listWorkOrderDrafts).mockResolvedValue({ items: [{ ...FALLBACK_WORK_ORDER_DRAFTS[18], body: live }] });
    // The AI answered two, left one empty bullet, and dropped the bullet under "History brought".
    const generate = vi.fn().mockResolvedValue("### Main problem\n\n* Hum on the left\n\n### Which Side / mode / input (L/R/Both, input)\n\n*\n\n### History brought\n\n### Remarks\n\nCustomer waiting\n\n## Notes\n\n- Fragile");
    render(<Editor initial="Existing text" onGenerate={generate} />);
    await chooseAI("Grammar check");
    fireEvent.click(await screen.findByRole("button", { name: "Replace", exact: true }));
    expect(screen.getByLabelText("Editor")).toHaveValue("### Main problem\n\n* Hum on the left\n\n### Remarks\n\nCustomer waiting\n\n## Notes\n\n- Fragile");
  });

  it("keeps answered heading questions and drops unanswered ones after grammar check", async () => {
    expect(GRAMMAR_PROMPT).toMatch(/heading/i);
    expect(GRAMMAR_PROMPT).toMatch(/bold/i);
    const generate = vi.fn().mockResolvedValue("### 1. Main problem\n\n- Hum on the left\n\n### 2. Side\n\n- \n\n### 3. When\n\n- Answer");
    render(<Editor initial="Existing text" onGenerate={generate} />);
    await chooseAI("Grammar check");
    fireEvent.click(await screen.findByRole("button", { name: "Replace", exact: true }));
    expect(screen.getByLabelText("Editor")).toHaveValue("### 1. Main problem\n\n- Hum on the left");
  });

  it("shows the empty message and never calls AI for an empty box", async () => {
    const generate = vi.fn();
    render(<Editor onGenerate={generate} />);
    await chooseAI("Grammar check");
    expect(screen.getByText("This box is empty. Type something first, or use Draft ▾.")).toBeInTheDocument();
    expect(generate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Close AI preview" })).toBeNull();
  });

  it("shows loading and allows retry after an error", async () => {
    let reject!: (error: Error) => void;
    const generate = vi.fn().mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; })).mockResolvedValueOnce("Fixed");
    render(<Editor initial="Text" onGenerate={generate} />);
    await chooseAI("Grammar check");
    expect(screen.getByRole("status")).toHaveTextContent("Creating...");
    reject(new Error("AI offline"));
    expect(await screen.findByRole("alert")).toHaveTextContent("AI offline");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: "Replace", exact: true });
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("keeps Custom input insertion and refine behaviour", async () => {
    const generate = vi.fn().mockResolvedValueOnce("Generated").mockResolvedValueOnce("Refined");
    render(<Editor initial="Existing" onGenerate={generate} />);
    await chooseAI("Custom input");
    fireEvent.change(screen.getByPlaceholderText("What should AI fix or improve?"), { target: { value: "Fix clarity" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByRole("button", { name: "Insert", exact: true });
    fireEvent.click(screen.getByRole("button", { name: "Refine" }));
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(2));
    expect(generate.mock.calls[1][0]).toContain("Previous output:\nGenerated");
    await screen.findByText("Refined");
    fireEvent.click(screen.getByRole("button", { name: "Insert", exact: true }));
    expect(screen.getByLabelText("Editor")).toHaveValue("Refined\n\nExisting");
  });

  it("prepends history output even with replaceOnGenerate", async () => {
    const generate = vi.fn().mockResolvedValue("From history");
    render(<Editor initial="Existing" onDirectGenerate={generate} replaceOnGenerate />);
    const menu = await openMenu("AI");
    expect(within(menu).queryByRole("menuitem", { name: /^Grammar/ })).toBeNull();
    fireEvent.click(within(menu).getByRole("menuitem", { name: /^Quick generate/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Insert", exact: true }));
    expect(screen.getByLabelText("Editor")).toHaveValue("From history\n\nExisting");
  });
});
