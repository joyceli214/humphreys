import React from "react";
import { $createParagraphNode, $createTextNode, $getRoot, type LexicalEditor } from "lexical";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listWorkOrderDrafts = vi.fn();
const createWorkOrderDraft = vi.fn();
const updateWorkOrderDraft = vi.fn();
const deleteWorkOrderDraft = vi.fn();
const auth = vi.hoisted(() => ({ scope: ["work_orders:read", "work_orders:update"] as string[] }));

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    listWorkOrderDrafts: (...a: unknown[]) => listWorkOrderDrafts(...a),
    createWorkOrderDraft: (...a: unknown[]) => createWorkOrderDraft(...a),
    updateWorkOrderDraft: (...a: unknown[]) => updateWorkOrderDraft(...a),
    deleteWorkOrderDraft: (...a: unknown[]) => deleteWorkOrderDraft(...a)
  }
}));
vi.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ loading: false, user: { id: "u1" }, scope: auth.scope, hasPermission: (p: string) => auth.scope.includes(p) })
}));
// The shell (auth guard, topbar, sidebar) is covered elsewhere; here it only wraps the page.
vi.mock("@/components/layout/protected-shell", () => ({
  ProtectedShell: ({ children }: { children: React.ReactNode }) => <div data-testid="protected-shell">{children}</div>
}));

if (!window.matchMedia) {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() });
}

import App from "@/App";
import WorkOrderDraftsPage from "@/pages/work-order-drafts-page";
import { NAV_ENTRIES, requiredReadPermissionForPath, visibleNavEntries } from "@/lib/auth/authorization";
import { FALLBACK_WORK_ORDER_DRAFTS, WORK_ORDER_DRAFT_LABELS, fetchWorkOrderDrafts, invalidateWorkOrderDrafts } from "@/lib/work-order-drafts";

const TAB_NAMES = ["Repair Log", "Problem Description", "Work Done", "New Job default"];

beforeEach(() => {
  vi.clearAllMocks();
  auth.scope = ["work_orders:read", "work_orders:update"];
  listWorkOrderDrafts.mockResolvedValue({ items: FALLBACK_WORK_ORDER_DRAFTS });
  createWorkOrderDraft.mockResolvedValue({});
  updateWorkOrderDraft.mockResolvedValue({});
  deleteWorkOrderDraft.mockResolvedValue({ deleted: true });
  invalidateWorkOrderDrafts();
});
afterEach(cleanup);

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/work-order-drafts"]}>
      <WorkOrderDraftsPage />
    </MemoryRouter>
  );
}

/** Types a new paragraph at the end of the real Lexical editor behind the Body field. */
function typeParagraphIntoBody(dialog: HTMLElement, text: string) {
  const editable = within(dialog).getByLabelText("Body") as HTMLElement & { __lexicalEditor: LexicalEditor };
  act(() => editable.__lexicalEditor.update(() => {
    $getRoot().append($createParagraphNode().append($createTextNode(text)));
  }, { discrete: true }));
}

async function openTab(name: string) {
  const tab = await screen.findByRole("tab", { name });
  fireEvent.click(tab);
  return screen.getByRole("tabpanel", { name });
}

describe("Work Order Drafts navigation and route", () => {
  it("sits directly below Email Templates in Config with the same permission", () => {
    const index = NAV_ENTRIES.findIndex((entry) => entry.href === "/email-templates");
    const emailTemplates = NAV_ENTRIES[index];
    expect(NAV_ENTRIES[index + 1]).toEqual({
      href: "/work-order-drafts",
      label: "Work Order Drafts",
      readPermission: emailTemplates.readPermission,
      group: emailTemplates.group
    });
    expect(emailTemplates.readPermission).toBe("work_orders:update");
    expect(emailTemplates.group).toBe("config");
    expect(requiredReadPermissionForPath("/work-order-drafts")).toBe("work_orders:update");
    expect(visibleNavEntries(["work_orders:read"]).some((entry) => entry.href === "/work-order-drafts")).toBe(false);
  });

  it("renders the page at /work-order-drafts inside the protected shell", async () => {
    render(
      <MemoryRouter initialEntries={["/work-order-drafts"]}>
        <App />
      </MemoryRouter>
    );
    const shell = await screen.findByTestId("protected-shell");
    expect(within(shell).getByRole("heading", { level: 1, name: "Work Order Drafts" })).toBeInTheDocument();
    expect(await within(shell).findByRole("tablist", { name: "Draft sections" })).toBeInTheDocument();
  });
});

describe("WorkOrderDraftsPage", () => {
  it("shows a title, description, and four tabs in order with Repair Log selected", async () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Work Order Drafts" })).toBeInTheDocument();
    expect(screen.getByText("Drafts shown in the Draft ▾ menu of work order editors.")).toBeInTheDocument();
    const tablist = await screen.findByRole("tablist", { name: "Draft sections" });
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(TAB_NAMES);
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false", "false", "false"]);
    expect(tabs[0]).toHaveAttribute("tabindex", "0");
    expect(tabs[1]).toHaveAttribute("tabindex", "-1");
    // Tabs wrap on a phone and keep 44 px touch targets on phone and tablet.
    expect(tablist).toHaveClass("flex-wrap");
    for (const tab of tabs) expect(tab).toHaveClass("h-11", "lg:h-9");
  });

  it("shows only the selected section's drafts", async () => {
    renderPage();
    const panel = await openTab("Repair Log");
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    expect(panel).toHaveAttribute("aria-labelledby", screen.getByRole("tab", { name: "Repair Log" }).id);
    expect(await within(panel).findByText("First bench check and findings")).toBeInTheDocument();
    expect(screen.queryByText("6-question intake checklist")).toBeNull();
    const repairCount = FALLBACK_WORK_ORDER_DRAFTS.filter((d) => d.section === "repair_log").length;
    expect(within(panel).getAllByRole("button", { name: "Edit" })).toHaveLength(repairCount);
    expect(screen.getAllByRole("button", { name: "Add draft" })).toHaveLength(1);
  });

  it("switches tabs by click and by arrow keys", async () => {
    renderPage();
    await screen.findByText("First bench check and findings");
    let panel = await openTab("New Job default");
    expect(screen.getByRole("tab", { name: "New Job default" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Repair Log" })).toHaveAttribute("aria-selected", "false");
    expect(within(panel).getByText("6-question intake checklist")).toBeInTheDocument();
    expect(screen.queryByText("First bench check and findings")).toBeNull();

    const tab = screen.getByRole("tab", { name: "New Job default" });
    fireEvent.keyDown(tab, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Repair Log" })).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Repair Log" }));
    fireEvent.keyDown(screen.getByRole("tab", { name: "Repair Log" }), { key: "ArrowLeft" });
    expect(screen.getByRole("tab", { name: "New Job default" })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(screen.getByRole("tab", { name: "New Job default" }), { key: "Home" });
    expect(screen.getByRole("tab", { name: "Repair Log" })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Repair Log" }), { key: "End" });
    panel = screen.getByRole("tabpanel", { name: "New Job default" });
    expect(panel).toBeInTheDocument();
  });

  it("Add draft preselects the selected tab, validates, saves the editor body, and refreshes the cache", async () => {
    await fetchWorkOrderDrafts();
    renderPage();
    await screen.findByText("First bench check and findings");
    const panel = await openTab("Work Done");
    fireEvent.click(within(panel).getByRole("button", { name: "Add draft" }));
    const dialog = screen.getByRole("dialog", { name: "Add draft" });
    expect(within(dialog).getByLabelText("Section")).toHaveValue("work_done");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Title is required.")).toBeInTheDocument();
    expect(within(dialog).getByText("Body is required.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: " New title " } });
    fireEvent.change(within(dialog).getByLabelText("Short hint (optional)"), { target: { value: " Hint " } });
    typeParagraphIntoBody(dialog, "Replaced [part] & tested");
    await waitFor(() => expect(within(dialog).getByLabelText("Body")).toHaveTextContent("Replaced [part] & tested"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    // The editor's \\[ escaping is undone so placeholders stay readable.
    await waitFor(() => expect(createWorkOrderDraft).toHaveBeenCalledWith({ section: "work_done", title: "New title", hint: "Hint", body: "Replaced [part] & tested" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const count = listWorkOrderDrafts.mock.calls.length;
    await fetchWorkOrderDrafts();
    expect(listWorkOrderDrafts.mock.calls.length).toBe(count + 1);
  });

  it("Add draft on the default tab preselects Repair Log", async () => {
    renderPage();
    await screen.findByText("First bench check and findings");
    fireEvent.click(screen.getByRole("button", { name: "Add draft" }));
    expect(within(screen.getByRole("dialog", { name: "Add draft" })).getByLabelText("Section")).toHaveValue("repair_log");
  });

  it("loads an existing draft into Edit and requires confirmation before deletion", async () => {
    renderPage();
    await screen.findByText("First bench check and findings");
    let panel = await openTab("New Job default");
    fireEvent.click(within(panel).getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog", { name: "Edit draft" });
    expect(within(dialog).getByLabelText("Body")).toHaveTextContent("Main problem:");
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Edited checklist" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    // An untouched body is saved byte-for-byte, trailing checklist spaces included.
    await waitFor(() => expect(updateWorkOrderDraft).toHaveBeenCalledWith(-19, expect.objectContaining({ title: "Edited checklist", body: FALLBACK_WORK_ORDER_DRAFTS[18].body })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The selected tab survives the reload after saving.
    panel = await screen.findByRole("tabpanel", { name: "New Job default" });
    await within(panel).findByRole("button", { name: "Delete" });
    fireEvent.click(within(panel).getByRole("button", { name: "Delete" }));
    expect(deleteWorkOrderDraft).not.toHaveBeenCalled();
    let confirmation = screen.getByRole("alertdialog", { name: "Delete draft?" });
    expect(within(confirmation).getByText(/6-question intake checklist/)).toBeInTheDocument();
    fireEvent.click(within(confirmation).getByRole("button", { name: "Cancel" }));
    expect(deleteWorkOrderDraft).not.toHaveBeenCalled();
    fireEvent.click(within(panel).getByRole("button", { name: "Delete" }));
    confirmation = screen.getByRole("alertdialog", { name: "Delete draft?" });
    fireEvent.click(within(confirmation).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleteWorkOrderDraft).toHaveBeenCalledWith(-19));
  });

  it("shows a load error and Retry, then an empty selected section", async () => {
    listWorkOrderDrafts.mockRejectedValueOnce(new Error("Drafts offline")).mockResolvedValueOnce({ items: [] });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Drafts offline");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getAllByText("No drafts in this group.")).toHaveLength(1));
  });

  it("tells users without permission they cannot manage drafts", () => {
    auth.scope = ["work_orders:read"];
    renderPage();
    expect(screen.getByText("You do not have permission to manage work order drafts.")).toBeInTheDocument();
    expect(listWorkOrderDrafts).not.toHaveBeenCalled();
  });
});

const HEADING_BODY = "### 1. Main problem\n- \n### 2. Side / mode (L/R/Both, input):\n- Answer\n\n### 3. When it happens (Always / On & off / Warm-up)\n\n- \n\n**4. Parts [brought]?**\nAnswer_here \n";
const headingDraft = { ...FALLBACK_WORK_ORDER_DRAFTS[18], id: 99, title: "Heading checklist", sort_order: 5, body: HEADING_BODY };

describe("Draft body rich editor", () => {
  beforeEach(() => {
    listWorkOrderDrafts.mockResolvedValue({ items: [...FALLBACK_WORK_ORDER_DRAFTS, headingDraft] });
  });

  it("uses the job formatting editor with only undo/redo, bold/italic/underline, lists and block type", async () => {
    renderPage();
    await screen.findByText("First bench check and findings");
    fireEvent.click(screen.getByRole("button", { name: "Add draft" }));
    const dialog = screen.getByRole("dialog", { name: "Add draft" });
    const body = within(dialog).getByLabelText("Body");
    expect(body).toHaveAttribute("contenteditable", "true");
    expect(body.className).toContain("[&_h4]:font-semibold");
    const toolbar = dialog.querySelector(".mdxeditor-toolbar") as HTMLElement;
    expect(toolbar).not.toBeNull();
    // MDXEditor renders its toolbar toggles as radios inside toggle groups.
    const controls = [...toolbar.querySelectorAll("button")].map((el) => el.getAttribute("aria-label") ?? el.textContent);
    expect(controls).toEqual(["Undo Ctrl+Z", "Redo Ctrl+Y", "Bold", "Italic", "Underline", "Bulleted list", "Numbered list", "Check list", "Block type"]);
    expect(within(toolbar).getByRole("combobox", { name: "Block type" })).toBeInTheDocument();
    expect(toolbar.textContent).not.toMatch(/AI|Draft|Camera|Gallery/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Body is required.")).toBeInTheDocument();
    expect(body).toHaveAttribute("aria-invalid", "true");
    expect(body).toHaveAttribute("aria-describedby", "draft-body-error");
  });

  it("renders saved bodies formatted instead of raw markdown", async () => {
    renderPage();
    await screen.findByText("First bench check and findings");
    let panel = await openTab("New Job default");
    expect(within(panel).getByRole("heading", { level: 3, name: "1. Main problem" })).toBeInTheDocument();
    expect(within(panel).getByText("4. Parts [brought]?").tagName).toBe("STRONG");
    expect(panel.textContent).not.toMatch(/###|\*\*/);
    panel = await openTab("Repair Log");
    expect(within(panel).getByText("Diagnosis in progress").tagName).toBe("LI");
  });

  it.each(["Repair Log", "Problem Description", "Work Done", "New Job default"])("saves an unedited %s body unchanged", async (tab) => {
    renderPage();
    await screen.findByText("First bench check and findings");
    const panel = await openTab(tab);
    fireEvent.click(within(panel).getAllByRole("button", { name: "Edit" })[0]);
    const dialog = screen.getByRole("dialog", { name: "Edit draft" });
    const draft = [...FALLBACK_WORK_ORDER_DRAFTS, headingDraft]
      .filter((d) => WORK_ORDER_DRAFT_LABELS[d.section] === tab).sort((a, b) => a.sort_order - b.sort_order)[0];
    await waitFor(() => expect(within(dialog).getByLabelText("Body").textContent).not.toBe(""));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateWorkOrderDraft).toHaveBeenCalledWith(draft.id, expect.objectContaining({ body: draft.body })));
  });

  it("keeps [placeholders], & and the heading format readable after an edit", async () => {
    renderPage();
    await screen.findByText("First bench check and findings");
    const panel = await openTab("New Job default");
    fireEvent.click(within(panel).getAllByRole("button", { name: "Edit" })[0]);
    const dialog = screen.getByRole("dialog", { name: "Edit draft" });
    await waitFor(() => expect(within(dialog).getByLabelText("Body")).toHaveTextContent("Main problem"));
    typeParagraphIntoBody(dialog, "x");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateWorkOrderDraft).toHaveBeenCalled());
    const saved = updateWorkOrderDraft.mock.calls[0][1].body as string;
    expect(saved).not.toBe(HEADING_BODY);
    expect(saved).toContain("x");
    expect(saved).toContain("### 1. Main problem");
    expect(saved).toContain("### 2. Side / mode (L/R/Both, input):");
    expect(saved).toContain("- Answer");
    expect(saved).toContain("On & off");
    expect(saved).toContain("**4. Parts [brought]?**");
    expect(saved).toContain("Answer_here");
    expect(saved).not.toMatch(/\\[\[\]&_]/);
    expect(saved).not.toMatch(/^\* /m);
    // The empty answer bullets survive as list items.
    expect(saved.match(/^-\s*$/gm)?.length).toBe(2);
  });
});

const LIVE_DEFAULT = ["Main problem", "Which Side / mode / input (L/R/Both, input)", "When it happens (Always / On & off / Warm-up)",
  "What makes changes (Volume / knobs ) ?", "History brought", "Request / call before major work?", "Remarks"].map((q) => `### ${q}\n- `).join("\n\n");

describe("live New Job default in the draft editor", () => {
  beforeEach(() => {
    listWorkOrderDrafts.mockResolvedValue({ items: [{ ...FALLBACK_WORK_ORDER_DRAFTS[18], body: LIVE_DEFAULT }] });
  });

  it.each([["unchanged", false], ["after editing", true]])("keeps every empty bullet under its ### question (%s)", async (_, edit) => {
    renderPage();
    const panel = await openTab("New Job default");
    fireEvent.click(await within(panel).findByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog", { name: "Edit draft" });
    await waitFor(() => expect(within(dialog).getByLabelText("Body")).toHaveTextContent("Remarks"));
    expect(within(dialog).getByLabelText("Body").querySelectorAll("li")).toHaveLength(7);
    if (edit) typeParagraphIntoBody(dialog, "Thanks");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateWorkOrderDraft).toHaveBeenCalled());
    const saved = updateWorkOrderDraft.mock.calls[0][1].body as string;
    if (!edit) expect(saved).toBe(LIVE_DEFAULT);
    expect(saved.match(/^### /gm)).toHaveLength(7);
    expect(saved.match(/^[-*]\s*$/gm)).toHaveLength(7);
    if (edit) expect(saved).toContain("### When it happens (Always / On & off / Warm-up)\n\n-\n\n### What makes changes (Volume / knobs ) ?");
  });
});

