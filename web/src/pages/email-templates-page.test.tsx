import React, { forwardRef, useImperativeHandle, useRef } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listEmailTemplates = vi.fn();
const updateEmailTemplate = vi.fn();
const sendTestEmailTemplate = vi.fn();
const listWorkOrderDrafts = vi.fn();
const createWorkOrderDraft = vi.fn();
const updateWorkOrderDraft = vi.fn();
const deleteWorkOrderDraft = vi.fn();
const alerts = { success: vi.fn(), error: vi.fn() };

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    listEmailTemplates: (...a: unknown[]) => listEmailTemplates(...a),
    updateEmailTemplate: (...a: unknown[]) => updateEmailTemplate(...a),
    sendTestEmailTemplate: (...a: unknown[]) => sendTestEmailTemplate(...a),
    listWorkOrderDrafts: (...a: unknown[]) => listWorkOrderDrafts(...a),
    createWorkOrderDraft: (...a: unknown[]) => createWorkOrderDraft(...a),
    updateWorkOrderDraft: (...a: unknown[]) => updateWorkOrderDraft(...a),
    deleteWorkOrderDraft: (...a: unknown[]) => deleteWorkOrderDraft(...a)
  }
}));
vi.mock("@/lib/auth/auth-context", () => ({
  useAuth: () => ({ hasPermission: (p: string) => p === "work_orders:update", user: { email: "tester@shop.test" } })
}));
vi.mock("@/lib/alerts/alert-context", () => ({ useAlerts: () => alerts }));

// The email-draft flag, mutable per test so both states are covered whatever the shipped value is.
const draftFlag = vi.hoisted(() => ({ enabled: false }));
vi.mock("@/lib/ai-tools/email-draft-features", () => ({
  get EMAIL_DRAFT_FEATURES_ENABLED() {
    return draftFlag.enabled;
  }
}));

// MDXEditor does not run in jsdom: a textarea stand-in with the same props.
vi.mock("@mdxeditor/editor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mdxeditor/editor")>();
  const MDXEditor = forwardRef(function MDXEditor(
    { markdown, onChange }: { markdown: string; onChange: (v: string) => void },
    ref: React.Ref<unknown>
  ) {
    const el = useRef<HTMLTextAreaElement>(null);
    useImperativeHandle(ref, () => ({
      setMarkdown: (v: string) => el.current && (el.current.value = v),
      getMarkdown: () => el.current?.value ?? "",
      insertMarkdown: () => undefined,
      focus: () => undefined
    }));
    return <textarea aria-label="Rich text" ref={el} defaultValue={markdown} onChange={(e) => onChange(e.target.value)} />;
  });
  const noop = () => ({});
  const Nothing = () => null;
  return {
    ...actual,
    MDXEditor,
    directivesPlugin: noop,
    linkDialogPlugin: noop,
    linkPlugin: noop,
    listsPlugin: noop,
    markdownShortcutPlugin: noop,
    toolbarPlugin: noop,
    BoldItalicUnderlineToggles: Nothing,
    CreateLink: Nothing,
    ListsToggle: Nothing,
    UndoRedo: Nothing
  };
});
vi.mock("@mdxeditor/editor/style.css", () => ({}));

import EmailTemplatesPage from "@/pages/email-templates-page";
import { DEFAULT_EMAIL_TEMPLATES } from "@/lib/email-templates";
import { FALLBACK_WORK_ORDER_DRAFTS, fetchWorkOrderDrafts, invalidateWorkOrderDrafts } from "@/lib/work-order-drafts";
import { initialTemplateKey } from "@/pages/email-templates-page";

function apiItems() {
  return Object.values(DEFAULT_EMAIL_TEMPLATES).map((t) => ({ ...t, updated_at: "2026-11-11T00:00:00Z" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  draftFlag.enabled = false;
  listEmailTemplates.mockResolvedValue({ items: apiItems() });
  updateEmailTemplate.mockImplementation((key: string, payload: { subject_template: string; body_template: string }) =>
    Promise.resolve({ ...DEFAULT_EMAIL_TEMPLATES[key as keyof typeof DEFAULT_EMAIL_TEMPLATES], ...payload, updated_at: "" })
  );
  sendTestEmailTemplate.mockResolvedValue({ sent: true });
  listWorkOrderDrafts.mockResolvedValue({ items: FALLBACK_WORK_ORDER_DRAFTS });
  createWorkOrderDraft.mockResolvedValue({});
  updateWorkOrderDraft.mockResolvedValue({});
  deleteWorkOrderDraft.mockResolvedValue({ deleted: true });
  invalidateWorkOrderDrafts();
});
afterEach(cleanup);

function renderPage(path = "/email-templates") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <EmailTemplatesPage />
    </MemoryRouter>
  );
}

describe("EmailTemplatesPage while the email-draft features are off", () => {
  it("lists only the Customer group, with no Supplier or Shop headings or items, and the Customer-only description", async () => {
    renderPage();
    const list = await screen.findByRole("navigation", { name: "Templates" });
    const groups = within(list).getAllByRole("group");
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["Customer"]);
    expect(within(groups[0]).getAllByRole("button").map((b) => b.textContent)).toEqual(["Job Started Email", "Job Completed Email"]);
    for (const text of ["Supplier", "Shop", "Parts inquiry", "Order follow-up", "Ask for approval", "Ask for an update"]) {
      expect(within(list).queryByText(text)).toBeNull();
    }
    expect(screen.getByText("Customize Customer emails. Fields you insert fill in from the job.")).toBeInTheDocument();
    expect(screen.queryByText("Customize Customer, Supplier, and Shop emails. Fields you insert fill in from the job.")).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "Job Started Email" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Work Order Drafts" })).toBeInTheDocument();
  });

  it("falls back to the Customer default for ?key= and ?kind= links to hidden templates", async () => {
    for (const path of [
      "/email-templates?key=shop_update",
      "/email-templates?key=supplier_parts_inquiry",
      "/email-templates?kind=supplier",
      "/email-templates?kind=shop"
    ]) {
      renderPage(path);
      expect(await screen.findByRole("heading", { level: 2, name: "Job Started Email" })).toBeInTheDocument();
      expect(screen.queryByRole("note", { name: "Job cards slot" })).toBeNull();
      cleanup();
    }
    // Customer deep links still work.
    renderPage("/email-templates?key=job_completed");
    expect(await screen.findByRole("heading", { level: 2, name: "Job Completed Email" })).toBeInTheDocument();
  });

  it("initialTemplateKey only returns Customer keys", () => {
    expect(initialTemplateKey(new URLSearchParams("key=shop_approval"))).toBe("job_started");
    expect(initialTemplateKey(new URLSearchParams("kind=shop"))).toBe("job_started");
    expect(initialTemplateKey(new URLSearchParams("kind=supplier"))).toBe("job_started");
    expect(initialTemplateKey(new URLSearchParams("kind=customer"))).toBe("job_started");
    expect(initialTemplateKey(new URLSearchParams("key=job_completed"))).toBe("job_completed");
  });
});

describe("EmailTemplatesPage groups while the email-draft features are on", () => {
  beforeEach(() => {
    draftFlag.enabled = true;
  });

  it("initialTemplateKey keeps Supplier and Shop deep links", () => {
    expect(initialTemplateKey(new URLSearchParams("key=shop_approval"))).toBe("shop_approval");
    expect(initialTemplateKey(new URLSearchParams("kind=supplier"))).toBe("supplier_parts_inquiry");
  });

  it("lists Customer, Supplier and Shop groups with no Custom row or Add a draft", async () => {
    renderPage();
    const list = await screen.findByRole("navigation", { name: "Templates" });
    const groups = within(list).getAllByRole("group");
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["Customer", "Supplier", "Shop"]);
    expect(within(groups[0]).getAllByRole("button").map((b) => b.textContent)).toEqual(["Job Started Email", "Job Completed Email"]);
    expect(within(groups[1]).getAllByRole("button").map((b) => b.textContent)).toEqual(["Parts inquiry", "Order follow-up"]);
    expect(within(groups[2]).getAllByRole("button").map((b) => b.textContent)).toEqual(["Ask for approval", "Ask for an update"]);
    expect(screen.queryByRole("button", { name: /^Custom/ })).toBeNull();
    expect(screen.queryByText(/Add a draft/i)).toBeNull();
    expect(screen.getByText("Customize Customer, Supplier, and Shop emails. Fields you insert fill in from the job.")).toBeInTheDocument();
    // Customer still opens first, without a job-card slot.
    expect(screen.getByRole("heading", { level: 2, name: "Job Started Email" })).toBeInTheDocument();
    expect(screen.queryByText("Job cards — added automatically from the jobs you pick")).toBeNull();
  });

  it("deep-links ?key= to a template and ?kind= to the first of that kind", async () => {
    renderPage("/email-templates?key=shop_update");
    expect(await screen.findByRole("heading", { level: 2, name: "Ask for an update" })).toBeInTheDocument();
    expect(screen.getByText("An Update blank for each job")).toBeInTheDocument();
    cleanup();
    renderPage("/email-templates?kind=supplier");
    expect(await screen.findByRole("heading", { level: 2, name: "Parts inquiry" })).toBeInTheDocument();
    expect(screen.getByText("Part and Qty for each job")).toBeInTheDocument();
    cleanup();
    renderPage("/email-templates?key=nope");
    expect(await screen.findByRole("heading", { level: 2, name: "Job Started Email" })).toBeInTheDocument();
  });

  it("shows the locked slot between two editors and saves it back exactly once", async () => {
    renderPage("/email-templates?key=shop_approval");
    const slot = await screen.findByRole("note", { name: "Job cards slot" });
    expect(slot).toHaveTextContent("Job cards — added automatically from the jobs you pick");
    expect(slot).toHaveTextContent("Part, Qty, and Cost");
    expect(slot).toHaveAttribute("contenteditable", "false");
    expect(screen.getByText(/A card for each job \(Part, Qty, Cost\) is added when you write the email/)).toBeInTheDocument();

    const [before, after] = screen.getAllByLabelText("Rich text") as HTMLTextAreaElement[];
    expect(before.value).not.toContain("job_cards");
    expect(after.value).not.toContain("job_cards");
    fireEvent.change(before, { target: { value: "Hi team, please approve." } });
    fireEvent.change(after, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateEmailTemplate).toHaveBeenCalledTimes(1));
    const [key, payload] = updateEmailTemplate.mock.calls[0];
    expect(key).toBe("shop_approval");
    expect(payload.body_template).toBe("Hi team, please approve.\n\n{{job_cards}}");
  });

  it("Reset Default restores the new template's default copy", async () => {
    listEmailTemplates.mockResolvedValue({
      items: apiItems().map((t) => (t.key === "supplier_order_followup" ? { ...t, body_template: "Changed\n\n{{job_cards}}" } : t))
    });
    renderPage("/email-templates?key=supplier_order_followup");
    await screen.findByRole("note", { name: "Job cards slot" });
    await waitFor(() => expect((screen.getAllByLabelText("Rich text")[0] as HTMLTextAreaElement).value).toBe("Changed"));
    fireEvent.click(screen.getByRole("button", { name: "Reset Default" }));
    await waitFor(() =>
      expect((screen.getAllByLabelText("Rich text")[0] as HTMLTextAreaElement).value).toContain("Could you let us know where these parts are")
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateEmailTemplate).toHaveBeenCalled());
    expect(updateEmailTemplate.mock.calls[0][1].body_template).toBe(DEFAULT_EMAIL_TEMPLATES.supplier_order_followup.body_template);
  });
});

describe("Work Order Drafts management", () => {
  it("is shown whether the email-draft features are on or off", async () => {
    for (const enabled of [false, true]) {
      draftFlag.enabled = enabled;
      renderPage();
      expect(screen.getByRole("region", { name: "Work Order Drafts" })).toBeInTheDocument();
      expect(await screen.findByRole("region", { name: "Repair Log" })).toBeInTheDocument();
      cleanup();
    }
  });

  it("renders all four groups below the existing email templates", async () => {
    renderPage();
    const drafts = screen.getByRole("region", { name: "Work Order Drafts" });
    for (const name of ["Repair Log", "Problem Description", "Work Done", "New Job default"]) {
      expect(await within(drafts).findByRole("region", { name })).toBeInTheDocument();
    }
    expect(within(drafts).getByText("First bench check and findings")).toBeInTheDocument();
    expect(within(drafts).getByText("6-question intake checklist")).toBeInTheDocument();
    expect(within(drafts).getAllByRole("button", { name: "Add draft" })).toHaveLength(4);
  });

  it("preselects a section, validates fields, preserves body whitespace, and refreshes the cache after save", async () => {
    await fetchWorkOrderDrafts();
    renderPage();
    const group = await screen.findByRole("region", { name: "Work Done" });
    fireEvent.click(within(group).getByRole("button", { name: "Add draft" }));
    const dialog = screen.getByRole("dialog", { name: "Add draft" });
    expect(within(dialog).getByLabelText("Section")).toHaveValue("work_done");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Title is required.")).toBeInTheDocument();
    expect(within(dialog).getByText("Body is required.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: " New title " } });
    fireEvent.change(within(dialog).getByLabelText("Short hint (optional)"), { target: { value: " Hint " } });
    fireEvent.change(within(dialog).getByLabelText("Body"), { target: { value: "1. Label: \n" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(createWorkOrderDraft).toHaveBeenCalledWith({ section: "work_done", title: "New title", hint: "Hint", body: "1. Label: \n" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const count = listWorkOrderDrafts.mock.calls.length;
    await fetchWorkOrderDrafts();
    expect(listWorkOrderDrafts.mock.calls.length).toBe(count + 1);
  });

  it("loads an existing draft into Edit and requires confirmation before deletion", async () => {
    renderPage();
    let group = await screen.findByRole("region", { name: "New Job default" });
    fireEvent.click(within(group).getByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog", { name: "Edit draft" });
    expect(within(dialog).getByLabelText("Body")).toHaveValue(FALLBACK_WORK_ORDER_DRAFTS[18].body);
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Edited checklist" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateWorkOrderDraft).toHaveBeenCalledWith(-19, expect.objectContaining({ title: "Edited checklist" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    group = await screen.findByRole("region", { name: "New Job default" });
    fireEvent.click(within(group).getByRole("button", { name: "Delete" }));
    expect(deleteWorkOrderDraft).not.toHaveBeenCalled();
    let confirmation = screen.getByRole("alertdialog", { name: "Delete draft?" });
    expect(within(confirmation).getByText(/6-question intake checklist/)).toBeInTheDocument();
    fireEvent.click(within(confirmation).getByRole("button", { name: "Cancel" }));
    expect(deleteWorkOrderDraft).not.toHaveBeenCalled();
    fireEvent.click(within(group).getByRole("button", { name: "Delete" }));
    confirmation = screen.getByRole("alertdialog", { name: "Delete draft?" });
    fireEvent.click(within(confirmation).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleteWorkOrderDraft).toHaveBeenCalledWith(-19));
  });

  it("shows a load error and Retry, then empty groups", async () => {
    listWorkOrderDrafts.mockRejectedValueOnce(new Error("Drafts offline")).mockResolvedValueOnce({ items: [] });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Drafts offline");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getAllByText("No drafts in this group.")).toHaveLength(4));
  });
});
