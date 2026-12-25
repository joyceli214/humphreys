import type {
  AuthResponse,
  AISettings,
  CustomerLookupOption,
  DropdownManagementEntry,
  DashboardData,
  EmailCommonContact,
  EmailCommonContactInput,
  EmailPickerContact,
  EmailTemplate,
  EmailTemplateKey,
  LookupOption,
  PartsPurchaseRequest,
  PartsAuditEntry,
  Permission,
  RepairLog,
  Role,
  StaffContact,
  User,
  WorkOrderDetail,
  WorkOrderListItem
} from "@/lib/api/generated/types";
import type { WorkOrderLayout } from "@/lib/work-order-layout";
import type { EmailPhoto } from "@/lib/email-photos";
import type { WorkOrderDraft, WorkOrderDraftInput, WorkOrderDraftSection } from "@/lib/work-order-drafts";
import type {
  AISearchFilters,
  AISearchInterpretResponse,
  AISearchResponse,
  AskInterpretResponse,
  AskNewConversationResponse,
  EmailRewriteAction,
  EmailRewriteResponse,
  EmailDraftResponse,
  EmailDraftType,
  JobSummaryResponse,
  JobSummaryStaleResponse,
  LineItemCatalogResponse,
  MassUpdateApplyResponse,
  MassUpdateExpectedUpdatedAt,
  MassUpdateOp,
  MassUpdatePreviewResponse
} from "@/lib/ai-tools/types";

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "/api";
const LOOKUP_CACHE_TTL_MS = 5 * 60 * 1000;


/**
 * Recipient picker fields for POST /work-orders/:id/customer-email. When any is
 * set, "to" must be empty; the server resolves and enforces the final list.
 */
export type CustomerEmailRecipientFields = {
  /** Send To the customer email on the work order (server default true). */
  to_customer?: boolean;
  /** Active common contact ids. */
  to_contact_ids?: number[];
  cc_contact_ids?: number[];
  /** Typed addresses; only allowed for work_orders:update. */
  to_emails?: string[];
  cc_emails?: string[];
};

export class APIError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "APIError";
  }
}

export class APIClient {
  private accessToken: string | null = null;
  private csrfToken: string | null = null;
  private refreshInFlight: Promise<boolean> | null = null;
  private refreshRequestInFlight: Promise<AuthResponse> | null = null;
  private recentRefresh: { ts: number; data: AuthResponse } | null = null;
  private lookupCache = new Map<string, { ts: number; data: LookupOption[] }>();
  private workOrderLayoutPreference: WorkOrderLayout | null | undefined = undefined;
  private workOrderLayoutPreferenceInFlight: Promise<{ value: WorkOrderLayout | null }> | null = null;

  setAccessToken(token: string | null) {
    this.accessToken = token;
    if (token === null) {
      this.workOrderLayoutPreference = undefined;
      this.workOrderLayoutPreferenceInFlight = null;
    }
  }

  setCSRFToken(token: string | null) {
    this.csrfToken = token;
  }

  private getCookieValue(name: string): string | null {
    if (typeof document === "undefined") return null;
    const prefix = `${name}=`;
    for (const part of document.cookie.split(";")) {
      const cookie = part.trim();
      if (!cookie.startsWith(prefix)) continue;
      const raw = cookie.slice(prefix.length);
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
    return null;
  }

  private getCSRFToken(): string | null {
    const cookieToken = this.getCookieValue("csrf_token");
    if (cookieToken) {
      this.csrfToken = cookieToken;
      return cookieToken;
    }
    return this.csrfToken;
  }

  private async request<T>(path: string, init?: RequestInit, allowRefreshRetry = true): Promise<T> {
    const headers = new Headers(init?.headers);
    if (!(init?.body instanceof FormData) && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    if (this.accessToken) headers.set("Authorization", `Bearer ${this.accessToken}`);
    const csrf = this.getCSRFToken();
    if (csrf && init?.method && ["POST", "PATCH", "DELETE"].includes(init.method.toUpperCase())) {
      headers.set("X-CSRF-Token", csrf);
    }

    const res = await fetch(`${API_BASE}${path}`, {
      ...init,
      credentials: "include",
      headers
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const errMessage = typeof body.error === "string" ? body.error : "";
      const isInvalidToken = res.status === 401 && errMessage === "invalid token";
      const isInvalidCSRF = res.status === 403 && errMessage === "invalid csrf token";

      if (isInvalidCSRF) {
        const latestCSRF = this.getCookieValue("csrf_token");
        if (allowRefreshRetry && latestCSRF) {
          this.csrfToken = latestCSRF;
          return this.request<T>(path, init, false);
        }
      }

      if (allowRefreshRetry && isInvalidToken && path !== "/auth/refresh" && path !== "/auth/login") {
        const didRefresh = await this.refreshAccessToken();
        if (didRefresh) {
          return this.request<T>(path, init, false);
        }
      }

      throw new APIError(body.error ? `${body.error} (${res.status} ${path})` : `Request failed (${res.status} ${path})`, res.status);
    }

    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  login(email: string, password: string) {
    return this.request<AuthResponse>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }).then((auth) => {
      this.csrfToken = auth.csrf_token;
      return auth;
    });
  }

  refresh() {
    const now = Date.now();
    if (this.recentRefresh && now - this.recentRefresh.ts < 3000) {
      return Promise.resolve(this.recentRefresh.data);
    }
    if (this.refreshRequestInFlight) {
      return this.refreshRequestInFlight;
    }

    this.refreshRequestInFlight = this.request<AuthResponse>("/auth/refresh", { method: "POST" }, false)
      .then((auth) => {
        this.csrfToken = auth.csrf_token;
        this.recentRefresh = { ts: Date.now(), data: auth };
        return auth;
      })
      .finally(() => {
        this.refreshRequestInFlight = null;
      });

    return this.refreshRequestInFlight;
  }

  me() {
    return this.request<User>("/auth/me");
  }

  logout() {
    return this.request<void>("/auth/logout", { method: "POST" });
  }

  getWorkOrderLayoutPreference() {
    if (this.workOrderLayoutPreference !== undefined) {
      return Promise.resolve({ value: this.workOrderLayoutPreference });
    }
    if (this.workOrderLayoutPreferenceInFlight) {
      return this.workOrderLayoutPreferenceInFlight;
    }

    this.workOrderLayoutPreferenceInFlight = this.request<{ value: WorkOrderLayout | null }>("/user-preferences/work_order_layout")
      .then((res) => {
        this.workOrderLayoutPreference = res.value;
        return res;
      })
      .finally(() => {
        this.workOrderLayoutPreferenceInFlight = null;
      });
    return this.workOrderLayoutPreferenceInFlight;
  }

  saveWorkOrderLayoutPreference(layout: WorkOrderLayout) {
    return this.request<{ value: WorkOrderLayout }>("/user-preferences/work_order_layout", {
      method: "PATCH",
      body: JSON.stringify({ value: layout })
    }).then((res) => {
      this.workOrderLayoutPreference = res.value;
      return res;
    });
  }

  listUsers(params: URLSearchParams) {
    return this.request<{ items: User[] }>(`/users?${params.toString()}`);
  }

  createUser(payload: { email: string; password: string; full_name: string; status: string; role_ids: string[] }) {
    return this.request<User>("/users", { method: "POST", body: JSON.stringify(payload) });
  }

  updateUser(id: string, payload: { email: string; full_name: string; password?: string }) {
    return this.request<User>(`/users/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
  }

  updateUserStatus(id: string, status: string) {
    return this.request<User>(`/users/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) });
  }

  setUserRoles(id: string, role_ids: string[]) {
    return this.request<User>(`/users/${id}/roles`, { method: "PATCH", body: JSON.stringify({ role_ids }) });
  }

  listRoles() {
    return this.request<{ items: Role[] }>("/roles");
  }

  createRole(payload: { name: string; description: string }) {
    return this.request<Role>("/roles", { method: "POST", body: JSON.stringify(payload) });
  }

  updateRole(id: string, payload: { name: string; description: string }) {
    return this.request<Role>(`/roles/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
  }

  deleteRole(id: string) {
    return this.request<void>(`/roles/${id}`, { method: "DELETE" });
  }

  setRolePermissions(id: string, permission_ids: string[]) {
    return this.request<Role>(`/roles/${id}/permissions`, { method: "PATCH", body: JSON.stringify({ permission_ids }) });
  }

  listResources() {
    return this.request<{ items: Array<{ id: string; name: string; description: string }> }>("/resources");
  }

  listPermissions() {
    return this.request<{ items: Permission[] }>("/permissions");
  }

  listWorkOrders(params: URLSearchParams) {
    return this.request<{ items: WorkOrderListItem[] }>(`/work-orders?${params.toString()}`);
  }

  getDashboard(params: URLSearchParams) {
    return this.request<DashboardData>(`/work-orders/dashboard?${params.toString()}`);
  }

  listWorkOrderCustomers(q = "") {
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    const target = params.size > 0 ? `/work-orders/customers?${params.toString()}` : "/work-orders/customers";
    return this.request<{ items: CustomerLookupOption[] }>(target);
  }

  createWorkOrder(payload: {
    creation_mode?: "new_job" | "stock";
    original_job_id?: number;
    customer_id?: number;
    new_customer?: {
      name: string;
      email?: string;
      home_phone?: string;
      work_phone?: string;
      postal_code?: string;
      remark?: string;
      address_line_1?: string;
      address_line_2?: string;
      city?: string;
      province?: string;
    };
    customer_updates?: {
      name?: string;
      email?: string;
      home_phone?: string;
      work_phone?: string;
      postal_code?: string;
      remark?: string;
      address_line_1?: string;
      address_line_2?: string;
      city?: string;
      province?: string;
    };
    job_type_id?: number;
    location_id?: number;
    item_id?: number;
    brand_ids?: number[];
    model_number?: string;
    serial_number?: string;
    remote_control_qty: number;
    cable_qty: number;
    cord_qty: number;
    dvd_vhs_qty: number;
    album_cd_cassette_qty: number;
    deposit: number;
    deposit_payment_method_id?: number;
  }) {
    return this.request<WorkOrderDetail>("/work-orders", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  getWorkOrderDetail(referenceID: number) {
    return this.request<WorkOrderDetail>(`/work-orders/${referenceID}`);
  }

  generateWorkOrderAISummary(referenceID: number) {
    return this.request<{ summary: string; model: string; generated_at: string }>(`/work-orders/${referenceID}/ai-summary`, {
      method: "POST"
    });
  }

  generateAIWorkDoneFromRepairLogs(referenceID: number) {
    return this.request<{ work_done: string; model: string; generated_at: string }>(`/work-orders/${referenceID}/ai-work-done`, {
      method: "POST"
    });
  }

  generateAIMarkdown(payload: { field: "problem_description" | "work_done" | "repair_log"; prompt: string; current_markdown: string }) {
    return this.request<{ markdown: string; model: string; generated_at: string }>("/work-orders/ai-markdown", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  generateWorkOrderAIMarkdown(
    referenceID: number,
    payload: { field: "problem_description" | "work_done" | "repair_log"; prompt: string; current_markdown: string }
  ) {
    return this.request<{ markdown: string; model: string; generated_at: string }>(`/work-orders/${referenceID}/ai-markdown`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  sendWorkOrderCustomerEmail(
    referenceID: number,
    payload: {
      /** Server send path only knows the customer keys; supplier / shop sends use job_started. */
      template: Extract<EmailTemplateKey, "job_started" | "job_completed">;
      to: string;
      subject: string;
      body: string;
      body_html?: string;
      photo_ids?: string[];
      /** Other jobs of the same customer whose photos may be in photo_ids (multi-job drafts). */
      photo_work_order_ids?: number[];
      /** Cc emails: active staff or common contacts (any address for work_orders:update). */
      cc?: string[];
    } & CustomerEmailRecipientFields
  ) {
    return this.request<{ sent: boolean }>(`/work-orders/${referenceID}/customer-email`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  listEmailStaff() {
    return this.request<{ items: StaffContact[]; max_cc: number }>("/work-orders/email-staff");
  }

  /** Active common contacts for the customer email recipient picker. */
  listEmailPickerContacts() {
    return this.request<{ items: EmailPickerContact[]; max_to: number; max_cc: number }>("/work-orders/email-common-contacts");
  }

  /** All common contacts (incl. inactive) for the Common contacts page. */
  listEmailCommonContacts() {
    return this.request<{ items: EmailCommonContact[]; max_contacts: number }>("/catalog/email-common-contacts");
  }

  createEmailCommonContact(payload: EmailCommonContactInput) {
    return this.request<EmailCommonContact>("/catalog/email-common-contacts", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  updateEmailCommonContact(id: number, payload: Partial<EmailCommonContactInput>) {
    return this.request<EmailCommonContact>(`/catalog/email-common-contacts/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }

  deleteEmailCommonContact(id: number) {
    return this.request<void>(`/catalog/email-common-contacts/${id}`, { method: "DELETE" });
  }

  getUserPreference<T>(key: string) {
    return this.request<{ value: T | null }>(`/user-preferences/${encodeURIComponent(key)}`);
  }

  saveUserPreference<T>(key: string, value: T) {
    return this.request<{ value: T }>(`/user-preferences/${encodeURIComponent(key)}`, {
      method: "PATCH",
      body: JSON.stringify({ value })
    });
  }

  /**
   * Lists a job's photos. `light` returns only links (no email size, width or
   * height) and costs the server almost nothing, so use it for galleries. The
   * default does the real conversion for the email size counter and is heavy.
   */
  listWorkOrderEmailPhotos(referenceID: number, options?: { light?: boolean }) {
    const query = options?.light ? "?light=1" : "";
    return this.request<{ items: EmailPhoto[]; max_photos: number; max_total_bytes: number }>(`/work-orders/${referenceID}/email-photos${query}`);
  }

  deleteWorkOrder(referenceID: number) {
    return this.request<void>(`/work-orders/${referenceID}`, {
      method: "DELETE"
    });
  }

  updateWorkOrderStatus(referenceID: number, payload: { status_id: number | null }) {
    return this.request<WorkOrderDetail>(`/work-orders/${referenceID}/status`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }

  updateWorkOrderEquipment(
    referenceID: number,
    payload: {
      model_number: string | null;
      serial_number: string | null;
      other_remarks: string | null;
      status_id: number | null;
      job_type_id: number | null;
      location_id: number | null;
      item_id: number | null;
      brand_ids: number[];
      remote_control_qty: number;
      cable_qty: number;
      cord_qty: number;
      dvd_vhs_qty: number;
      album_cd_cassette_qty: number;
    }
  ) {
    return this.request<WorkOrderDetail>(`/work-orders/${referenceID}/equipment`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }

  updateWorkOrderLocation(referenceID: number, payload: { location_id: number | null }) {
    return this.request<WorkOrderDetail>(`/work-orders/${referenceID}/location`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }

  updateWorkOrderWorkNotes(
    referenceID: number,
    payload: {
      problem_description: string | null;
      worker_ids: number[];
      work_done: string | null;
      payment_method_ids?: number[];
    }
  ) {
    return this.request<WorkOrderDetail>(`/work-orders/${referenceID}/work-notes`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }

  updateWorkOrderLabourDiscount(referenceID: number, type: "percent" | "amount" | null, value: number | null) {
    return this.request<WorkOrderDetail>(`/work-orders/${referenceID}/labour-discount`, { method: "PATCH", body: JSON.stringify({ type, value }) });
  }

  getWorkOrderLabourDiscountHistory(referenceID: number) {
    return this.request<import("./generated/types").LabourDiscountAudit[]>(`/work-orders/${referenceID}/labour-discount/history`);
  }

  updateWorkOrderTotals(
    referenceID: number,
    payload: {
      delivery_total: number | null;
      labour_total: number | null;
      deposit: number;
    }
  ) {
    return this.request<WorkOrderDetail>(`/work-orders/${referenceID}/totals`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }

  updateWorkOrderLineItems(
    referenceID: number,
    payload: {
      line_items: Array<{
        line_item_id?: number;
        item_name: string | null;
        unit_price: number | null;
        quantity_text: string | null;
        line_total_text: string | null;
      }>;
    }
  ) {
    return this.request<WorkOrderDetail>(`/work-orders/${referenceID}/line-items`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }

  updateWorkOrderCustomer(
    referenceID: number,
    payload: {
      first_name: string | null;
      last_name: string | null;
      email: string | null;
      home_phone: string | null;
      work_phone: string | null;
      postal_code: string | null;
      remark: string | null;
      address_line_1: string | null;
      address_line_2: string | null;
      city: string | null;
      province: string | null;
    }
  ) {
    return this.request<WorkOrderDetail>(`/work-orders/${referenceID}/customer`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }

  listRepairLogs(referenceID: number) {
    return this.request<{ items: RepairLog[] }>(`/work-orders/${referenceID}/repair-logs`);
  }

  createRepairLog(referenceID: number, payload: { repair_date: string | null; hours_used: number; details: string }) {
    return this.request<RepairLog>(`/work-orders/${referenceID}/repair-logs`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  updateRepairLog(referenceID: number, repairLogID: number, payload: { repair_date?: string | null; hours_used?: number; details?: string }) {
    return this.request<RepairLog>(`/work-orders/${referenceID}/repair-logs/${repairLogID}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }

  deleteRepairLog(referenceID: number, repairLogID: number) {
    return this.request<void>(`/work-orders/${referenceID}/repair-logs/${repairLogID}`, {
      method: "DELETE"
    });
  }

  listPartsPurchaseRequests(referenceID: number) {
    return this.request<{ items: PartsPurchaseRequest[] }>(`/work-orders/${referenceID}/parts-purchase-requests`);
  }

  getPartsPurchaseRequestHistory(referenceID: number, partsPurchaseRequestID?: number) {
    const query = partsPurchaseRequestID === undefined ? "" : `?parts_purchase_request_id=${partsPurchaseRequestID}`;
    return this.request<PartsAuditEntry[]>(`/work-orders/${referenceID}/parts-purchase-requests/history${query}`);
  }

  listAllPartsPurchaseRequests() {
    return this.request<{ items: PartsPurchaseRequest[] }>("/parts-purchase-requests");
  }

  createPartsPurchaseRequest(
    referenceID: number,
    payload: {
      source: "online" | "supplier";
      source_url: string | null;
      status: "draft" | "waiting_approval" | "approved" | "ordered" | "arrived" | "used" | "cancelled";
      total_price: number;
      actual_paid_total?: number | null;
      item_name: string;
      quantity: number;
    }
  ) {
    return this.request<PartsPurchaseRequest>(`/work-orders/${referenceID}/parts-purchase-requests`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  updatePartsPurchaseRequest(
    referenceID: number,
    partsPurchaseRequestID: number,
    payload: {
      updated_at: string;
      source: "online" | "supplier";
      source_url: string | null;
      status: "draft" | "waiting_approval" | "approved" | "ordered" | "arrived" | "used" | "cancelled";
      total_price: number;
      actual_paid_total?: number | null;
      item_name: string;
      quantity: number;
    }
  ) {
    return this.request<PartsPurchaseRequest>(`/work-orders/${referenceID}/parts-purchase-requests/${partsPurchaseRequestID}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }

  deletePartsPurchaseRequest(referenceID: number, partsPurchaseRequestID: number) {
    return this.request<void>(`/work-orders/${referenceID}/parts-purchase-requests/${partsPurchaseRequestID}`, {
      method: "DELETE"
    });
  }

  uploadMarkdownImage(file: File) {
    const formData = new FormData();
    formData.append("file", file);
    return this.request<{ url: string }>("/uploads/markdown-image", {
      method: "POST",
      body: formData
    });
  }

  deleteMarkdownImage(url: string) {
    return this.request<void>("/uploads/markdown-image", {
      method: "DELETE",
      body: JSON.stringify({ url })
    });
  }

  listWorkOrderStatuses(q = "") {
    return this.cachedLookup("/catalog/work-order-statuses", q);
  }

  listJobTypes(q = "") {
    return this.cachedLookup("/catalog/job-types", q);
  }

  listItems(q = "") {
    return this.cachedLookup("/catalog/items", q);
  }

  listBrands(q = "") {
    return this.cachedLookup("/catalog/brands", q);
  }

  listCities(province: string, q = "") {
    const params = new URLSearchParams({ province, q });
    return this.request<{ items: LookupOption[] }>(`/catalog/cities?${params.toString()}`);
  }

  listWorkers(q = "") {
    return this.cachedLookup("/catalog/workers", q);
  }

  listPaymentMethods(q = "") {
    return this.cachedLookup("/catalog/payment-methods", q);
  }

  listLocations(q = "") {
    return this.cachedLookup("/catalog/locations", q);
  }

  listPartsItemPresets(q = "") {
    return this.cachedLookup("/catalog/parts-item-presets", q);
  }

  listDropdownManagement() {
    return this.request<{ items: DropdownManagementEntry[] }>("/catalog/dropdown-management");
  }

  listEmailTemplates() {
    return this.request<{ items: EmailTemplate[] }>("/email-templates");
  }

  listWorkOrderDrafts(section?: WorkOrderDraftSection) {
    return this.request<{ items: WorkOrderDraft[] }>(`/work-order-drafts${section ? `?section=${encodeURIComponent(section)}` : ""}`);
  }

  createWorkOrderDraft(payload: WorkOrderDraftInput) {
    return this.request<WorkOrderDraft>("/work-order-drafts", { method: "POST", body: JSON.stringify(payload) });
  }

  updateWorkOrderDraft(id: number, payload: WorkOrderDraftInput) {
    return this.request<WorkOrderDraft>(`/work-order-drafts/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
  }

  deleteWorkOrderDraft(id: number) {
    return this.request<{ deleted: boolean }>(`/work-order-drafts/${id}`, { method: "DELETE" });
  }

  updateEmailTemplate(key: EmailTemplateKey, payload: { subject_template: string; body_template: string }) {
    return this.request<EmailTemplate>(`/email-templates/${key}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }

  sendTestEmailTemplate(payload: { to: string; subject_template: string; body_template: string }) {
    return this.request<{ sent: boolean }>("/email-templates/test", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  getAISettings() {
    return this.request<AISettings>("/ai-settings");
  }

  updateAISettings(payload: {
    openrouter_api_key?: string;
    openrouter_model: string;
    work_order_summary_prompt: string;
    work_done_prompt: string;
  }) {
    return this.request<AISettings>("/ai-settings", {
      method: "PATCH",
      body: JSON.stringify(payload)
    });
  }

  previewAIMassUpdate(instruction: string) {
    return this.request<MassUpdatePreviewResponse>("/ai-tools/mass-update/preview", {
      method: "POST",
      body: JSON.stringify({ instruction })
    });
  }

  applyAIMassUpdate(operations: MassUpdateOp[], expectedUpdatedAt: MassUpdateExpectedUpdatedAt) {
    return this.request<MassUpdateApplyResponse>("/ai-tools/mass-update/apply", {
      method: "POST",
      body: JSON.stringify({ operations, expected_updated_at: expectedUpdatedAt })
    });
  }

  getAILineItemCatalog() {
    return this.request<LineItemCatalogResponse>("/ai-tools/line-item-catalog");
  }

  getAIStaleJobs() {
    return this.request<JobSummaryStaleResponse>("/ai-tools/job-summary/stale");
  }

  generateAIJobSummary() {
    return this.request<JobSummaryResponse>("/ai-tools/job-summary", { method: "POST" });
  }

  interpretAISearch(question: string) {
    return this.request<AISearchInterpretResponse>("/ai-tools/search/interpret", {
      method: "POST",
      body: JSON.stringify({ question })
    });
  }

  runAISearch(filters: AISearchFilters) {
    return this.request<AISearchResponse>("/ai-tools/search", {
      method: "POST",
      body: JSON.stringify({ filters })
    });
  }

  /** Management Ask: classify a chat message. Never writes; reads go through the normal endpoints. */
  interpretAsk(message: string) {
    return this.request<AskInterpretResponse>("/ai-tools/ask/interpret", {
      method: "POST",
      body: JSON.stringify({ message })
    });
  }

  /** Management Ask: end the current conversation on the server (summary + clear) so the next message starts fresh. */
  newAskConversation() {
    return this.request<AskNewConversationResponse>("/ai-tools/ask/new-conversation", {
      method: "POST",
      body: JSON.stringify({})
    });
  }

  /** Management Email ✎ AI help: rewrite a draft body; the server rejects replies that change any {blank}. */
  rewriteEmail(payload: { action: EmailRewriteAction; subject: string; body: string }) {
    return this.request<EmailRewriteResponse>("/ai-tools/email-rewrite", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  /** Pass work_order_ids (1..10 jobs, same customer); work_order_id is the legacy single-job form. */
  draftAICustomerEmail(payload: { work_order_id?: number; work_order_ids?: number[]; type: EmailDraftType; notes: string }) {
    return this.request<EmailDraftResponse>("/ai-tools/email-draft", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  setDropdownFrozen(key: string, isFrozen: boolean) {
    return this.request<void>(`/catalog/dropdown-management/${encodeURIComponent(key)}/freeze`, {
      method: "PATCH",
      body: JSON.stringify({ is_frozen: isFrozen })
    });
  }

  setDropdownOptionActive(key: string, optionID: number, isActive: boolean) {
    const path = this.catalogPathByDropdownKey(key);
    return this.request<void>(`/catalog/dropdown-management/${encodeURIComponent(key)}/options/${optionID}/active`, {
      method: "PATCH",
      body: JSON.stringify({ is_active: isActive })
    }).then(() => {
      if (path) {
        this.invalidateLookupCache(path);
      }
    });
  }

  setDropdownOptionPinned(key: string, optionID: number, isPinned: boolean) {
    const path = this.catalogPathByDropdownKey(key);
    return this.request<void>(`/catalog/dropdown-management/${encodeURIComponent(key)}/options/${optionID}/pinned`, {
      method: "PATCH",
      body: JSON.stringify({ is_pinned: isPinned })
    }).then(() => {
      if (path) {
        this.invalidateLookupCache(path);
      }
    });
  }

  setWorkOrderStatusGroup(optionID: number, statusGroup: "to_do" | "in_progress" | "staged" | "completed") {
    return this.request<void>(`/catalog/dropdown-management/work_order_statuses/options/${optionID}/group`, {
      method: "PATCH",
      body: JSON.stringify({ status_group: statusGroup })
    }).then(() => {
      this.invalidateLookupCache("/catalog/work-order-statuses");
    });
  }

  getCompleteJobStatusTarget() {
    return this.request<{ status_id: number | null }>("/catalog/work-order-statuses/complete-job-target");
  }

  setCompleteJobStatusTarget(statusID: number) {
    return this.request<void>("/catalog/work-order-statuses/complete-job-target", {
      method: "PATCH",
      body: JSON.stringify({ status_id: statusID })
    });
  }

  createWorkOrderStatus(label: string) {
    return this.createLookup("/catalog/work-order-statuses", label);
  }

  createJobType(label: string) {
    return this.createLookup("/catalog/job-types", label);
  }

  createItem(label: string) {
    return this.createLookup("/catalog/items", label);
  }

  createBrand(label: string) {
    return this.createLookup("/catalog/brands", label);
  }

  createCity(province: string, name: string) {
    return this.request<LookupOption>("/catalog/cities", {
      method: "POST",
      body: JSON.stringify({ province, name })
    });
  }

  createWorker(label: string) {
    return this.createLookup("/catalog/workers", label);
  }

  createPaymentMethod(label: string) {
    return this.createLookup("/catalog/payment-methods", label);
  }

  createLocation(payload: { shelf: string; floor: number }) {
    const shelf = payload.shelf.trim();
    return this.request<LookupOption>("/catalog/locations", {
      method: "POST",
      body: JSON.stringify({ shelf, floor: payload.floor })
    }).then((created) => {
      this.invalidateLookupCache("/catalog/locations");
      return created;
    });
  }

  createPartsItemPreset(label: string) {
    return this.createLookup("/catalog/parts-item-presets", label);
  }

  private async refreshAccessToken(): Promise<boolean> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }

    this.refreshInFlight = (async () => {
      try {
        const auth = await this.refresh();
        this.setAccessToken(auth.access_token);
        return true;
      } catch {
        this.setAccessToken(null);
        this.setCSRFToken(null);
        this.recentRefresh = null;
        return false;
      } finally {
        this.refreshInFlight = null;
      }
    })();

    return this.refreshInFlight;
  }

  private async cachedLookup(path: string, query: string): Promise<{ items: LookupOption[] }> {
    const normalized = query.trim().toLowerCase();
    const key = `${path}::${normalized}`;
    const cached = this.lookupCache.get(key);
    const now = Date.now();
    if (cached && now - cached.ts < LOOKUP_CACHE_TTL_MS) {
      return { items: cached.data };
    }

    const params = new URLSearchParams();
    if (normalized) params.set("q", normalized);
    const target = params.size > 0 ? `${path}?${params.toString()}` : path;
    const response = await this.request<{ items: LookupOption[] }>(target);
    this.lookupCache.set(key, { ts: now, data: response.items });
    return response;
  }

  private async createLookup(path: string, label: string): Promise<LookupOption> {
    const created = await this.request<LookupOption>(path, {
      method: "POST",
      body: JSON.stringify({ label })
    });
    this.invalidateLookupCache(path);
    return created;
  }

  private invalidateLookupCache(path: string) {
    const keys = Array.from(this.lookupCache.keys());
    for (const key of keys) {
      if (key.startsWith(`${path}::`)) {
        this.lookupCache.delete(key);
      }
    }
  }

  private catalogPathByDropdownKey(key: string): string | null {
    if (key === "work_order_statuses") return "/catalog/work-order-statuses";
    if (key === "job_types") return "/catalog/job-types";
    if (key === "items") return "/catalog/items";
    if (key === "brands") return "/catalog/brands";
    if (key === "workers") return "/catalog/workers";
    if (key === "payment_methods") return "/catalog/payment-methods";
    if (key === "locations") return "/catalog/locations";
    if (key === "parts_item_presets") return "/catalog/parts-item-presets";
    return null;
  }
}

export const apiClient = new APIClient();
