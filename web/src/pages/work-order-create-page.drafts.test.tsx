import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "@/lib/api/client";
import { FALLBACK_WORK_ORDER_DRAFTS, NEW_JOB_DEFAULT_FALLBACK, invalidateWorkOrderDrafts } from "@/lib/work-order-drafts";
import WorkOrderCreatePage from "./work-order-create-page";
import { MDXEditor, type RealmPlugin } from "@mdxeditor/editor";

const state = vi.hoisted(() => ({ hasPermission: () => true, alerts: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/auth/auth-context", () => ({ useAuth: () => ({ hasPermission: state.hasPermission }) }));
vi.mock("@/lib/alerts/alert-context", () => ({ useAlerts: () => state.alerts }));
vi.mock("@/components/ai-markdown-editor", () => ({
  AIMarkdownEditor: ({ markdown, onChange, plugins }: { markdown: string; onChange: (value: string) => void; plugins: RealmPlugin[] }) => <><textarea aria-label="Problem Description editor" value={markdown} onChange={(event) => onChange(event.target.value)} /><MDXEditor markdown="" plugins={plugins} /></>
}));
vi.mock("@/components/work-order-dropdowns/customer-searchable-dropdown", () => ({
  CustomerSearchableDropdown: ({ onChange }: { onChange: (option: unknown) => void }) => <button type="button" onClick={() => onChange({ id: 1, label: "Test Customer", first_name: "Test", home_phone: "4165550100" })}>Choose customer</button>
}));

beforeEach(() => {
  window.matchMedia ??= vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() });
  invalidateWorkOrderDrafts();
  for (const method of ["listWorkOrders", "listDropdownManagement", "listPaymentMethods", "listItems", "listBrands", "listLocations"] as const) {
    vi.spyOn(apiClient, method).mockResolvedValue({ items: [] });
  }
  vi.spyOn(apiClient, "listWorkOrderDrafts").mockResolvedValue({ items: FALLBACK_WORK_ORDER_DRAFTS });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function openEquipment(path = "/work-orders/new") {
  render(<MemoryRouter initialEntries={[path]}><WorkOrderCreatePage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: "Choose customer" }));
  fireEvent.click(screen.getByRole("button", { name: "Next", exact: true }));
  return screen.findByLabelText("Problem Description editor");
}

describe("New Job draft prefill", () => {
  it("loads the current stored checklist body into an untouched field", async () => {
    vi.mocked(apiClient.listWorkOrderDrafts).mockResolvedValue({ items: FALLBACK_WORK_ORDER_DRAFTS.map((draft) => draft.section === "new_job_default" ? { ...draft, body: "1. Updated prompt: " } : draft) });
    const editor = await openEquipment();
    await waitFor(() => expect(editor).toHaveValue("1. Updated prompt: "));
    expect(apiClient.listWorkOrderDrafts).toHaveBeenCalledTimes(1);
  });

  it("does not overwrite text typed before the drafts arrive, including text subsequently cleared", async () => {
    let finish!: (value: { items: typeof FALLBACK_WORK_ORDER_DRAFTS }) => void;
    vi.mocked(apiClient.listWorkOrderDrafts).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const editor = await openEquipment();
    fireEvent.change(editor, { target: { value: "My own notes" } });
    fireEvent.change(editor, { target: { value: "" } });
    await act(async () => { finish({ items: FALLBACK_WORK_ORDER_DRAFTS }); });
    expect(editor).toHaveValue("");
  });

  it("uses the exact fallback on API failure", async () => {
    vi.mocked(apiClient.listWorkOrderDrafts).mockRejectedValue(new Error("offline"));
    const editor = await openEquipment("/work-orders/create?mode=new_job");
    await waitFor(() => expect(editor).toHaveValue(NEW_JOB_DEFAULT_FALLBACK));
  });

  it("does not prefill stock intake", async () => {
    render(<MemoryRouter initialEntries={["/work-orders/create?mode=stock"]}><WorkOrderCreatePage /></MemoryRouter>);
    expect(await screen.findByLabelText("Problem Description editor")).toHaveValue("");
    expect(apiClient.listWorkOrderDrafts).not.toHaveBeenCalled();
  });
});

it("shows Camera and Gallery in New Job's actual toolbar", async () => {
  window.matchMedia ??= vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() });
  await openEquipment();
  expect(screen.getByRole("button", { name: "Camera: take photos" })).toHaveTextContent("Camera");
  expect(screen.getByRole("button", { name: "Gallery: choose photos" })).toHaveTextContent("Gallery");
  expect(screen.queryByRole("button", { name: "Insert image" })).toBeNull();
});
