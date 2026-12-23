import { workOrderTotals } from "@/lib/work-order-totals";
"use client";

import { type CSSProperties, type KeyboardEvent, type ReactNode, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { APIError, apiClient } from "@/lib/api/client";
import type { EmailTemplate, LookupOption, PartsPurchaseRequest, RepairLog, WorkOrderDetail } from "@/lib/api/generated/types";
import { useAuth } from "@/lib/auth/auth-context";
import { useAlerts } from "@/lib/alerts/alert-context";
import { Badge } from "@/components/ui/badge";
import { PartsRequestHistory, PartsRequestWarnings } from "@/components/parts-request-audit";
import { Button } from "@/components/ui/button";
import { ChevronDown, Copy, Mail, Paperclip, Share2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Table, Td, Th } from "@/components/ui/table";
import { AIMarkdownEditor } from "@/components/ai-markdown-editor";
import { SingleSearchableDropdown } from "@/components/work-order-dropdowns/single-searchable-dropdown";
import { MultiSearchableDropdown } from "@/components/work-order-dropdowns/multi-searchable-dropdown";
import { cn } from "@/lib/utils";
import { formatPhoneNumber, phoneDigits } from "@/lib/phone";
import { markdownToPlainText, normalizeMarkdownInput } from "@/lib/markdown";
import { DEFAULT_EMAIL_TEMPLATES, renderEmailTemplate, type CustomerEmailTemplateKey } from "@/lib/email-templates";
import { emailHtmlToPlainText, emailTextToHtml, finalizeEmailHtml, sanitizeEmailHtml } from "@/lib/email-html";
import { DEFAULT_EMAIL_PHOTO_LIMITS, extractPhotoUrls, summarizePhotoSelection, type EmailPhoto, type EmailPhotoLimits } from "@/lib/email-photos";
import { useMediaQuery } from "@/lib/use-media-query";
import { isPortalWorkOrderTwoColumn, usePortalWidth } from "@/components/layout/portal-width";
import { AI_EMAIL_DRAFT_QUERY_PARAM, takeAIEmailDraft, type AIEmailDraftHandoff } from "@/lib/ai-tools/email-handoff";
import { AI_TOOLS_PERMISSION, openAIToolsWindow } from "@/lib/ai-tools/access";
import { queueEmailDraft, selectedJobFromDetail } from "@/lib/ai-tools/open-email-drafts";
import { EMAIL_DRAFT_FEATURES_ENABLED } from "@/lib/ai-tools/email-draft-features";
import { useManagementPane } from "@/components/ai-tools/management-pane";
import { EmailPhotoPanel } from "@/components/email-photo-panel";
import { JobPhotosCard } from "@/components/job-photos-card";
import "@mdxeditor/editor/style.css";
import { workNotesEditorContentClassName, workNotesEditorPlugins } from "@/components/work-notes-editor-config";
import { MarkdownContent, type ImageClickHandler } from "@/components/markdown-card";
import { generateDropOffFormPdf, generatePickupFormPdf } from "@/lib/pdf/work-order-forms";
import { DEFAULT_WORK_ORDER_LAYOUT, type WorkOrderLayoutBlockID, normalizeWorkOrderLayout } from "@/lib/work-order-layout";
import { BillingProfilePicker } from "@/components/billing-profile-picker";
import type { BillingProfileItem } from "@/lib/billing-profiles";

// The rich-text editor (TipTap) is only needed when the email dialog opens, so keep it out of the main bundle.
const EmailRichTextEditor = lazy(() => import("@/components/email-rich-text-editor").then((module) => ({ default: module.EmailRichTextEditor })));

function parseLocalDate(value: string) {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const monthIndex = Number(dateOnly[2]) - 1;
    const day = Number(dateOnly[3]);
    return new Date(year, monthIndex, day);
  }

  const dateTime =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(?:Z|[+\-]\d{2}:?\d{2})?$/.exec(value);
  if (dateTime) {
    const year = Number(dateTime[1]);
    const monthIndex = Number(dateTime[2]) - 1;
    const day = Number(dateTime[3]);
    const hour = Number(dateTime[4]);
    const minute = Number(dateTime[5]);
    const second = Number(dateTime[6] ?? '0');
    const millisecond = Number((dateTime[7] ?? '0').padEnd(3, '0'));
    return new Date(year, monthIndex, day, hour, minute, second, millisecond);
  }

  return new Date(value);
}

function formatDateTime(value: string | null) {
  if (!value) return "-";
  const date = parseLocalDate(value);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "short",
    day: "2-digit"
  }).format(date);
}

function formatCurrency(value: number | null) {
  if (value === null || value === undefined) return "-";
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD"
  }).format(value);
}

function formatLocationValue(locationID: number | null, locationShelf: string | null, locationFloor: number | null) {
  if (locationID == null && !locationShelf && locationFloor == null) return "-";
  const shelf = locationShelf?.trim() ? locationShelf : "-";
  const floor = locationFloor == null ? "-" : locationFloor === 0 ? "FLOOR" : String(locationFloor);
  return `${shelf}-${floor}`;
}

function statusClass(statusGroup: "to_do" | "in_progress" | "staged" | "completed" | null | undefined) {
  if (statusGroup === "completed") return "bg-emerald-100 text-emerald-700";
  if (statusGroup === "staged") return "bg-indigo-100 text-indigo-700";
  if (statusGroup === "in_progress") return "bg-amber-100 text-amber-700";
  if (statusGroup === "to_do") return "bg-sky-100 text-sky-700";
  return "bg-muted text-muted-foreground";
}

function fullName(firstName: string | null, lastName: string | null) {
  const name = `${firstName ?? ""} ${lastName ?? ""}`.trim();
  return name || "-";
}

type CustomerEmailTemplate = CustomerEmailTemplateKey;

type CustomerEmailDraft = {
  template: CustomerEmailTemplate;
  to: string;
  subject: string;
  bodyHtml: string;
};

function buildCustomerEmailDraft(item: WorkOrderDetail, template: CustomerEmailTemplate, emailTemplate?: EmailTemplate): CustomerEmailDraft {
  const rendered = renderEmailTemplate(emailTemplate ?? DEFAULT_EMAIL_TEMPLATES[template], item);
  return {
    template,
    to: item.customer.email ?? "",
    subject: rendered.subject,
    bodyHtml: sanitizeEmailHtml(emailTextToHtml(rendered.body))
  };
}

function customerEmailDraftFromAI(item: WorkOrderDetail, aiDraft: AIEmailDraftHandoff): CustomerEmailDraft {
  return {
    template: aiDraft.template,
    to: item.customer.email ?? "",
    subject: aiDraft.subject,
    bodyHtml: sanitizeEmailHtml(emailTextToHtml(aiDraft.body))
  };
}

function detailRow(label: string, value: string) {
  return (
    <div className="grid grid-cols-[130px_minmax(0,1fr)] gap-2 text-sm sm:grid-cols-[170px_minmax(0,1fr)]">
      <p className="text-muted-foreground">{label}</p>
      <p className="min-w-0 break-words [overflow-wrap:anywhere]">{value || "-"}</p>
    </div>
  );
}

function detailRowContent(label: string, value: ReactNode) {
  return (
    <div className="grid grid-cols-[130px_minmax(0,1fr)] gap-2 text-sm sm:grid-cols-[170px_minmax(0,1fr)]">
      <p className="text-muted-foreground">{label}</p>
      <div className="min-w-0 break-words [overflow-wrap:anywhere]">{value}</div>
    </div>
  );
}

function markdownBlock(value: string | null, onImageClick?: ImageClickHandler) {
  return (
    <div className="rounded-md border border-border p-3 text-sm break-words">
      <MarkdownContent value={value} onImageClick={onImageClick} />
    </div>
  );
}

function markdownPlain(value: string | null, onImageClick?: ImageClickHandler) {
  return <MarkdownContent value={value} onImageClick={onImageClick} />;
}

function blankToNull(value: string) {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function parseOptionalNumber(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

function parseLooseNumber(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/[^0-9.-]/g, "");
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isNaN(parsed) ? null : parsed;
}

function parseDecimalInput(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(",", ".");
  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function sanitizeDecimalInput(value: string) {
  const normalized = value.replace(",", ".");
  const cleaned = normalized.replace(/[^0-9.]/g, "");
  const firstDotIndex = cleaned.indexOf(".");
  if (firstDotIndex === -1) return cleaned;
  return `${cleaned.slice(0, firstDotIndex + 1)}${cleaned.slice(firstDotIndex + 1).replace(/\./g, "")}`;
}

function calculateLineSubtotalText(unitPriceValue: string, quantityValue: string): string | null {
  const unitPrice = parseDecimalInput(unitPriceValue);
  const quantity = parseDecimalInput(quantityValue);
  if (unitPrice === null || quantity === null) return null;
  const subtotal = unitPrice * quantity;
  return subtotal.toFixed(2);
}

function todayDateInputValue() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function emailValid(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

const markdownImagePattern = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)|<img[^>]*\s+src=["']([^"']+)["'][^>]*>/g;
const markdownImageWithMetadataPattern = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g;

function extractMarkdownImageURLs(markdown: string) {
  const urls: string[] = [];
  let match: RegExpExecArray | null = markdownImagePattern.exec(markdown);
  while (match) {
    const imageURL = (match[1] || match[2] || "").trim().replace(/^<|>$/g, "");
    if (imageURL) urls.push(imageURL);
    match = markdownImagePattern.exec(markdown);
  }
  markdownImagePattern.lastIndex = 0;
  return urls;
}

function tempMarkdownImageKeyFromURL(url: string) {
  const match = url.match(/markdown-temp\/[^?#\s)"']+/);
  return match ? match[0] : null;
}

function tempMarkdownImageMap(markdown: string) {
  const map = new Map<string, string>();
  for (const imageURL of extractMarkdownImageURLs(markdown)) {
    const key = tempMarkdownImageKeyFromURL(imageURL);
    if (!key) continue;
    if (!map.has(key)) {
      map.set(key, imageURL);
    }
  }
  return map;
}

function tempMarkdownImageSet(markdown: string) {
  return new Set(tempMarkdownImageMap(markdown).keys());
}

function cleanupRemovedTempMarkdownImages(previousMarkdown: string, nextMarkdown: string) {
  const previousMap = tempMarkdownImageMap(previousMarkdown);
  const previous = new Set(previousMap.keys());
  const next = tempMarkdownImageSet(nextMarkdown);
  for (const key of previous) {
    if (next.has(key)) continue;
    const url = previousMap.get(key);
    if (!url) continue;
    void apiClient.deleteMarkdownImage(url).catch(() => {});
  }
}

function cleanupAllTempMarkdownImages(markdown: string) {
  for (const url of tempMarkdownImageSet(markdown)) {
    void apiClient.deleteMarkdownImage(url).catch(() => {});
  }
}

function normalizeMarkdownImageMetadata(markdown: string) {
  return markdown.replace(markdownImageWithMetadataPattern, (_, altText: string, imageURL: string, title: string | undefined) => {
    const normalizedAlt = altText.trim() || "Image";
    const normalizedTitle = (title ?? "").trim() || "Image";
    const escapedAlt = normalizedAlt.replace(/]/g, "\\]");
    const escapedTitle = normalizedTitle.replace(/"/g, '\\"');
    return `![${escapedAlt}](${imageURL} "${escapedTitle}")`;
  });
}

type SectionKey = "equipment" | "work_notes" | "line_items" | "totals" | "customer";

type EquipmentForm = {
  status_id: number | null;
  job_type_id: number | null;
  location_id: number | null;
  item_id: number | null;
  brand_ids: number[];
  model_number: string;
  serial_number: string;
  other_remarks: string;
  remote_control_qty: number;
  cable_qty: number;
  cord_qty: number;
  dvd_vhs_qty: number;
  album_cd_cassette_qty: number;
};

type WorkNotesForm = {
  problem_description: string;
  worker_ids: number[];
  work_done: string;
  payment_method_ids: number[];
};

type TotalsForm = {
  parts_total: string;
  delivery_total: string;
  labour_total: string;
  deposit: string;
};

type LineItemForm = {
  line_item_id: number | null;
  item_name: string;
  unit_price: string;
  quantity_text: string;
  line_total_text: string;
};

type LineItemModalMode = "create" | "edit";

type CustomerForm = {
  first_name: string;
  last_name: string;
  email: string;
  home_phone: string;
  work_phone: string;
  postal_code: string;
  remark: string;
  address_line_1: string;
  address_line_2: string;
  city: string;
  province: string;
};

type FieldErrors = Partial<Record<"deposit" | "email" | "home_phone" | "work_phone", string>>;

type RepairLogForm = {
  repair_date: string;
  hours_used: string;
  details: string;
};

type PartsPurchaseRequestForm = {
  source: "online" | "supplier";
  source_url: string;
  total_price: string;
  actual_paid_total: string;
  item_name: string;
  quantity: string;
};

export default function WorkOrderDetailPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { hasPermission, user } = useAuth();
  const alerts = useAlerts();
  const canEdit = hasPermission("work_orders:update");
  const canEditDiscount = canEdit && hasPermission("work_orders_sensitive:update");
  const canAdminDeleteJob = hasPermission("work_orders:create");
  const canUpdateStatus = hasPermission("work_orders_status:update");
  const canUpdateLocation = hasPermission("work_orders_location:update");
  const canViewSensitive = hasPermission("work_orders_sensitive:read");
  // Same check as canUseAITools(scope): Management (and its API) needs work_orders:update.
  const canDraftEmail = hasPermission(AI_TOOLS_PERMISSION);
  const managementPane = useManagementPane();
  const canReadRepairLogs = hasPermission("repair_logs:read");
  const canCreateRepairLogs = hasPermission("repair_logs:create");
  const canUpdateRepairLogs = hasPermission("repair_logs:update");
  const canDeleteRepairLogs = hasPermission("repair_logs:delete");
  const canReadPartsRequests = hasPermission("parts_purchase_requests:read");
  const canCreatePartsRequests = hasPermission("parts_purchase_requests:create");
  const canUpdatePartsRequests = hasPermission("parts_purchase_requests:update");
  const canApprovePartsRequests = hasPermission("parts_purchase_requests:approve");
  const canDeletePartsRequests = hasPermission("parts_purchase_requests:delete");
  const { referenceId } = useParams();
  const [item, setItem] = useState<WorkOrderDetail | null>(null);
  const [discountType, setDiscountType] = useState<"percent" | "amount" | "">("");
  const [discountValue, setDiscountValue] = useState("");
  const [discountHistory, setDiscountHistory] = useState<import("@/lib/api/generated/types").LabourDiscountAudit[]>([]);
  const [discountHistoryError, setDiscountHistoryError] = useState("");
  const [savingDiscount, setSavingDiscount] = useState(false);
  useEffect(() => {
    if (!item) return;
    setDiscountType(item.labour_discount_type ?? "");
    setDiscountValue(item.labour_discount_value == null ? "" : String(item.labour_discount_value));
    if (canEditDiscount) {
      let cancelled = false;
      setDiscountHistoryError("");
      apiClient.getWorkOrderLabourDiscountHistory(item.reference_id).then((rows) => { if (!cancelled) setDiscountHistory(rows); }).catch(() => { if (!cancelled) setDiscountHistoryError("Could not load discount history."); });
      return () => { cancelled = true; };
    }
  }, [item, canEditDiscount]);
  const [repairLogs, setRepairLogs] = useState<RepairLog[]>([]);
  const [partsRequests, setPartsRequests] = useState<PartsPurchaseRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingExtras, setLoadingExtras] = useState(false);
  const [editingSection, setEditingSection] = useState<SectionKey | null>(null);
  const [savingSection, setSavingSection] = useState<SectionKey | null>(null);
  const [sectionError, setSectionError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [savingRepairLog, setSavingRepairLog] = useState(false);
  const [savingPartsRequest, setSavingPartsRequest] = useState(false);
  const [sendingCustomerEmail, setSendingCustomerEmail] = useState<CustomerEmailTemplate | null>(null);
  const [openingCustomerEmail, setOpeningCustomerEmail] = useState<CustomerEmailTemplate | null>(null);
  const [emailTemplates, setEmailTemplates] = useState<EmailTemplate[] | null>(null);
  const [customerEmailDraft, setCustomerEmailDraft] = useState<CustomerEmailDraft | null>(null);
  const [customerEmailDialogOpen, setCustomerEmailDialogOpen] = useState(false);
  const [emailPhotos, setEmailPhotos] = useState<EmailPhoto[] | null>(null);
  const [emailPhotosLoading, setEmailPhotosLoading] = useState(false);
  const [emailPhotosError, setEmailPhotosError] = useState<string | null>(null);
  const [emailPhotoLimits, setEmailPhotoLimits] = useState<EmailPhotoLimits>(DEFAULT_EMAIL_PHOTO_LIMITS);
  const [selectedEmailPhotoIds, setSelectedEmailPhotoIds] = useState<string[]>([]);
  const emailPhotoRequestRef = useRef(0);
  const loadEmailPhotosRef = useRef<(() => Promise<void>) | null>(null);
  const wideEmailLayout = useMediaQuery("(min-width: 900px)");
  const workOrderTwoColumn = isPortalWorkOrderTwoColumn(usePortalWidth());
  const [completingJob, setCompletingJob] = useState(false);
  const [pickupStatusDialogOpen, setPickupStatusDialogOpen] = useState(false);
  const [pickupOtherStatusID, setPickupOtherStatusID] = useState<number | null>(null);
  const [pickupOtherStatusLabel, setPickupOtherStatusLabel] = useState<string>("");
  const [creatingPickupForm, setCreatingPickupForm] = useState(false);
  const [repairLogModalOpen, setRepairLogModalOpen] = useState(false);
  const [partsRequestModalOpen, setPartsRequestModalOpen] = useState(false);
  const [repairLogDeleteTarget, setRepairLogDeleteTarget] = useState<RepairLog | null>(null);
  const [partsRequestDeleteTarget, setPartsRequestDeleteTarget] = useState<PartsPurchaseRequest | null>(null);
  const [deletingRepairLog, setDeletingRepairLog] = useState(false);
  const [deletingPartsRequest, setDeletingPartsRequest] = useState(false);
  const [workOrderLayout, setWorkOrderLayout] = useState(DEFAULT_WORK_ORDER_LAYOUT);
  const [deleteWorkOrderOpen, setDeleteWorkOrderOpen] = useState(false);
  const [deletingWorkOrder, setDeletingWorkOrder] = useState(false);
  const [creatingWarranty, setCreatingWarranty] = useState(false);
  const [editingRepairLogID, setEditingRepairLogID] = useState<number | null>(null);
  const [editingPartsRequestID, setEditingPartsRequestID] = useState<number | null>(null);
  const [editingPartsRequestUpdatedAt, setEditingPartsRequestUpdatedAt] = useState<string | null>(null);
  const [editingPartsRequestStatus, setEditingPartsRequestStatus] = useState<"draft" | "waiting_approval" | "approved" | "ordered" | "arrived" | "used" | "cancelled" | null>(null);
  const [aiSummary, setAISummary] = useState("");
  const [aiSummaryModel, setAISummaryModel] = useState<string | null>(null);
  const [aiSummaryGeneratedAt, setAISummaryGeneratedAt] = useState<string | null>(null);
  const [aiSummaryLoading, setAISummaryLoading] = useState(false);
  const [aiSummaryError, setAISummaryError] = useState("");
  const [aiSummaryLoadedReference, setAISummaryLoadedReference] = useState<number | null>(null);
  const [paymentMethodOptions, setPaymentMethodOptions] = useState<LookupOption[]>([]);
  const [partsItemPresetOptions, setPartsItemPresetOptions] = useState<LookupOption[]>([]);
  const [noPaymentMethodID, setNoPaymentMethodID] = useState<number | null>(null);
  const [frozenDropdowns, setFrozenDropdowns] = useState<Record<string, boolean>>({});
  const [fullscreenImage, setFullscreenImage] = useState<{ src: string; alt: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!user?.id) {
      setWorkOrderLayout(DEFAULT_WORK_ORDER_LAYOUT);
      return;
    }
    apiClient
      .getWorkOrderLayoutPreference()
      .then((res) => {
        if (!cancelled) setWorkOrderLayout(normalizeWorkOrderLayout(res.value));
      })
      .catch(() => {
        if (!cancelled) setWorkOrderLayout(DEFAULT_WORK_ORDER_LAYOUT);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const [equipmentForm, setEquipmentForm] = useState<EquipmentForm>({
    status_id: null,
    job_type_id: null,
    location_id: null,
    item_id: null,
    brand_ids: [],
    model_number: "",
    serial_number: "",
    other_remarks: "",
    remote_control_qty: 0,
    cable_qty: 0,
    cord_qty: 0,
    dvd_vhs_qty: 0,
    album_cd_cassette_qty: 0
  });
  const [workNotesForm, setWorkNotesForm] = useState<WorkNotesForm>({
    problem_description: "",
    worker_ids: [],
    work_done: "",
    payment_method_ids: []
  });
  const [totalsForm, setTotalsForm] = useState<TotalsForm>({
    parts_total: "",
    delivery_total: "",
    labour_total: "",
    deposit: "0"
  });
  const [lineItemsForm, setLineItemsForm] = useState<LineItemForm[]>([]);
  const [lineItemModalOpen, setLineItemModalOpen] = useState(false);
  const [lineItemModalMode, setLineItemModalMode] = useState<LineItemModalMode>("create");
  const [lineItemFromProfile, setLineItemFromProfile] = useState(false);
  const [lineItemEditIndex, setLineItemEditIndex] = useState<number | null>(null);
  const [lineItemDraft, setLineItemDraft] = useState<LineItemForm>({
    line_item_id: null,
    item_name: "",
    unit_price: "",
    quantity_text: "",
    line_total_text: ""
  });
  const [customerForm, setCustomerForm] = useState<CustomerForm>({
    first_name: "",
    last_name: "",
    email: "",
    home_phone: "",
    work_phone: "",
    postal_code: "",
    remark: "",
    address_line_1: "",
    address_line_2: "",
    city: "",
    province: ""
  });
  const [repairLogForm, setRepairLogForm] = useState<RepairLogForm>({
    repair_date: todayDateInputValue(),
    hours_used: "0",
    details: ""
  });
  const [partsRequestForm, setPartsRequestForm] = useState<PartsPurchaseRequestForm>({
    source: "online",
    source_url: "",
    total_price: "",
    actual_paid_total: "",
    item_name: "",
    quantity: "1"
  });

  const parsedReferenceId = useMemo(() => Number(referenceId), [referenceId]);
  const backToWorkOrders = useMemo(() => {
    const params = new URLSearchParams(location.search);
    const q = params.get("q")?.trim() ?? "";
    const parsedPage = Number(params.get("page"));
    const page = Number.isInteger(parsedPage) && parsedPage > 1 ? String(parsedPage) : "";
    const backParams = new URLSearchParams();
    if (q) {
      backParams.set("q", q);
    }
    if (page) {
      backParams.set("page", page);
    }
    const queryString = backParams.toString();
    return queryString ? `/work-orders?${queryString}` : "/work-orders";
  }, [location.search]);

  const generateAISummary = useCallback(async () => {
    if (!canViewSensitive || !Number.isInteger(parsedReferenceId) || parsedReferenceId <= 0) return;
    setAISummaryLoading(true);
    setAISummaryError("");
    try {
      const res = await apiClient.generateWorkOrderAISummary(parsedReferenceId);
      setAISummary(res.summary);
      setAISummaryModel(res.model);
      setAISummaryGeneratedAt(res.generated_at);
      setAISummaryLoadedReference(parsedReferenceId);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Request failed";
      setAISummaryError(message);
      setAISummary("");
      setAISummaryModel(null);
      setAISummaryGeneratedAt(null);
    } finally {
      setAISummaryLoading(false);
    }
  }, [canViewSensitive, parsedReferenceId]);

  const loadExtras = async (reference: number) => {
    setLoadingExtras(true);
    try {
      const [logsRes, partsRes] = await Promise.all([
        canReadRepairLogs ? apiClient.listRepairLogs(reference) : Promise.resolve({ items: [] }),
        canReadPartsRequests ? apiClient.listPartsPurchaseRequests(reference) : Promise.resolve({ items: [] })
      ]);
      setRepairLogs(logsRes.items);
      setPartsRequests(partsRes.items);
    } catch (err) {
      alerts.error("Failed to load staff logs", err instanceof Error ? err.message : "Request failed");
    } finally {
      setLoadingExtras(false);
    }
  };

  const loadPaymentMethodOptions = useCallback(async () => {
    const items = (await apiClient.listPaymentMethods("")).items;
    setPaymentMethodOptions(items);
    const noPayment = items.find((method) => method.label.trim().toLowerCase() === "no payment");
    if (noPayment) {
      setNoPaymentMethodID(noPayment.id);
    }
    return items;
  }, []);

  const ensureNoPaymentMethodID = useCallback(async () => {
    if (noPaymentMethodID !== null) return noPaymentMethodID;
    const current =
      paymentMethodOptions.find((method) => method.label.trim().toLowerCase() === "no payment") ??
      (await loadPaymentMethodOptions()).find((method) => method.label.trim().toLowerCase() === "no payment");
    if (current) {
      setNoPaymentMethodID(current.id);
      return current.id;
    }
    if (frozenDropdowns["payment_methods"] === true) {
      throw new Error("Payment methods dropdown is frozen. Add a 'No Payment' option from Dropdown first.");
    }
    const created = await apiClient.createPaymentMethod("No Payment");
    setPaymentMethodOptions((prev) => (prev.some((method) => method.id === created.id) ? prev : [...prev, created]));
    setNoPaymentMethodID(created.id);
    return created.id;
  }, [frozenDropdowns, loadPaymentMethodOptions, noPaymentMethodID, paymentMethodOptions]);

  const loadPartsItemPresetOptions = useCallback(async (query: string) => {
    const items = (await apiClient.listPartsItemPresets(query)).items;
    setPartsItemPresetOptions(items);
    return items;
  }, []);

  useEffect(() => {
    if (!hasPermission("work_orders:read")) return;
    apiClient
      .listDropdownManagement()
      .then((res) => {
        const next: Record<string, boolean> = {};
        for (const entry of res.items) {
          next[entry.key] = entry.is_frozen;
        }
        setFrozenDropdowns(next);
      })
      .catch((err) => {
        alerts.error("Failed to load dropdown settings", err instanceof Error ? err.message : "Request failed");
      });
  }, [alerts, hasPermission]);

  const isDropdownFrozen = (key: string) => frozenDropdowns[key] === true;

  useEffect(() => {
    if (!hasPermission("work_orders:read")) return;
    if (!Number.isInteger(parsedReferenceId) || parsedReferenceId <= 0) {
      setLoading(false);
      return;
    }

    setAISummary("");
    setAISummaryModel(null);
    setAISummaryGeneratedAt(null);
    setAISummaryError("");
    setAISummaryLoadedReference(null);

    (async () => {
      setLoading(true);
      try {
        const res = await apiClient.getWorkOrderDetail(parsedReferenceId);
        setItem(res);
        await loadExtras(parsedReferenceId);
      } finally {
        setLoading(false);
      }
    })();
  }, [hasPermission, parsedReferenceId, canReadRepairLogs, canReadPartsRequests]);

  useEffect(() => {
    if (!item) return;
    setEquipmentForm({
      status_id: item.status_id,
      job_type_id: item.job_type_id,
      location_id: item.location_id,
      item_id: item.item_id,
      brand_ids: item.brand_ids ?? [],
      model_number: item.model_number ?? "",
      serial_number: item.serial_number ?? "",
      other_remarks: item.other_remarks ?? "",
      remote_control_qty: item.remote_control_qty,
      cable_qty: item.cable_qty,
      cord_qty: item.cord_qty,
      dvd_vhs_qty: item.dvd_vhs_qty ?? 0,
      album_cd_cassette_qty: item.album_cd_cassette_qty
    });
    setWorkNotesForm((prev) => {
      const nextProblemDescription = item.problem_description ?? "";
      const nextWorkDone = item.work_done ?? "";
      cleanupRemovedTempMarkdownImages(prev.problem_description, nextProblemDescription);
      cleanupRemovedTempMarkdownImages(prev.work_done, nextWorkDone);
      return {
        problem_description: nextProblemDescription,
        worker_ids: item.worker_ids ?? [],
        work_done: nextWorkDone,
        payment_method_ids: item.payment_method_ids ?? []
      };
    });
    setTotalsForm({
      parts_total: item.parts_total == null ? "" : String(item.parts_total),
      delivery_total: item.delivery_total == null ? "" : String(item.delivery_total),
      labour_total: item.labour_total == null ? "" : String(item.labour_total),
      deposit: String(item.deposit)
    });
    setLineItemsForm(
      item.line_items.map((line) => ({
        line_item_id: line.line_item_id,
        item_name: line.item_name ?? "",
        unit_price: line.unit_price == null ? "" : String(line.unit_price),
        quantity_text: line.quantity_text ?? "",
        line_total_text: line.line_total_text ?? ""
      }))
    );
    setCustomerForm({
      first_name: item.customer.first_name ?? "",
      last_name: item.customer.last_name ?? "",
      email: item.customer.email ?? "",
      home_phone: phoneDigits(item.customer.home_phone),
      work_phone: phoneDigits(item.customer.work_phone),
      postal_code: item.customer.postal_code ?? "",
      remark: item.customer.remark ?? "",
      address_line_1: item.customer.address_line_1 ?? "",
      address_line_2: item.customer.address_line_2 ?? "",
      city: item.customer.city ?? "",
      province: item.customer.province ?? ""
    });
  }, [item]);

  useEffect(() => {
    if (!item || !canViewSensitive) return;
    if (aiSummaryLoadedReference === item.reference_id) return;
    void generateAISummary();
  }, [item, canViewSensitive, aiSummaryLoadedReference, generateAISummary]);

  // Arriving from the AI Tools window (?ai_email=1): open the Email Customer
  // dialog with the AI draft prefilled. The draft is consumed once.
  useEffect(() => {
    if (!item || !canViewSensitive) return;
    const params = new URLSearchParams(location.search);
    if (params.get(AI_EMAIL_DRAFT_QUERY_PARAM) !== "1") return;
    params.delete(AI_EMAIL_DRAFT_QUERY_PARAM);
    const search = params.toString();
    navigate({ pathname: location.pathname, search: search ? `?${search}` : "" }, { replace: true });
    const aiDraft = takeAIEmailDraft(item.reference_id);
    if (!aiDraft) return;
    setSelectedEmailPhotoIds([]);
    void loadEmailPhotosRef.current?.();
    setCustomerEmailDraft(customerEmailDraftFromAI(item, aiDraft));
    setCustomerEmailDialogOpen(true);
  }, [item, canViewSensitive, location.pathname, location.search, navigate]);

  if (!hasPermission("work_orders:read")) {
    return null;
  }

  if (loading) {
    return <p>Loading work order...</p>;
  }

  if (!Number.isInteger(parsedReferenceId) || parsedReferenceId <= 0) {
    return (
      <section className="space-y-4">
        <Button variant="outline" asChild>
          <Link to={backToWorkOrders}>Back to Work Orders</Link>
        </Button>
        <p>Invalid work order reference.</p>
      </section>
    );
  }

  if (!item) {
    return (
      <section className="space-y-4">
        <Button variant="outline" asChild>
          <Link to={backToWorkOrders}>Back to Work Orders</Link>
        </Button>
        <p>Work order not found.</p>
      </section>
    );
  }

  const applyCalculatedLineSubtotal = (draft: LineItemForm): LineItemForm => {
    const calculatedSubtotal = calculateLineSubtotalText(draft.unit_price, draft.quantity_text);
    if (calculatedSubtotal === null) return draft;
    return { ...draft, line_total_text: calculatedSubtotal };
  };

  const editParts = parseOptionalNumber(totalsForm.parts_total) ?? 0;
  const editDelivery = parseOptionalNumber(totalsForm.delivery_total) ?? 0;
  const editLabour = parseOptionalNumber(totalsForm.labour_total) ?? 0;
  const editDepositRaw = Number(totalsForm.deposit.trim() || "0");
  const editDeposit = Number.isFinite(editDepositRaw) ? editDepositRaw : 0;
  const editTotals = workOrderTotals({ parts_total: editParts, delivery_total: editDelivery, labour_total: editLabour, deposit: editDeposit, labour_discount_type: discountType || null, labour_discount_value: Number(discountValue) });
  const { subtotal: editSubtotal, hst: editTax, total: editTotal, payable: editTotalPayable } = editTotals;
  const viewTotals = workOrderTotals(item);
  const { subtotal: viewSubtotal, hst: viewTax, total: viewTotal, payable: viewTotalPayable } = viewTotals;
  const saveDiscount = async () => {
    const value = discountType ? Number(discountValue) : null;
    if (discountType && (!discountValue.trim() || value == null || !Number.isFinite(value) || value < 0 || (discountType === "percent" && value > 100) || (discountType === "amount" && (item.labour_total == null || value > item.labour_total)))) {
      setSectionError("Enter a valid discount. Amount discounts cannot exceed saved labour; save labour changes first."); return;
    }
    setSavingDiscount(true); setSectionError("");
    try { setItem(await apiClient.updateWorkOrderLabourDiscount(item.reference_id, discountType || null, value)); }
    catch (err) { setSectionError(err instanceof Error ? err.message : "Could not save labour discount."); }
    finally { setSavingDiscount(false); }
  };
  const discountLabel = (type: string | null, value: number | null) => type === "percent" ? `${value}%` : type === "amount" ? formatCurrency(value) : "None";
  const discountHistoryList = canEditDiscount && <div className="text-xs space-y-1"><p className="font-medium">Discount history</p>{discountHistoryError ? <p role="alert">{discountHistoryError}</p> : discountHistory.length ? discountHistory.map((entry) => <p key={entry.id}>{entry.changed_by_name} · {new Date(entry.changed_at).toLocaleString()} · {discountLabel(entry.old_type, entry.old_value)} → {discountLabel(entry.new_type, entry.new_value)}</p>) : <p>No discount changes.</p>}</div>;
  const openFullscreenImage = (src: string, alt?: string | null) => {
    setFullscreenImage({ src, alt: alt?.trim() || "Image preview" });
  };
  const cancelEditing = () => {
    if (editingSection === "work_notes") {
      cleanupRemovedTempMarkdownImages(workNotesForm.problem_description, item.problem_description ?? "");
      cleanupRemovedTempMarkdownImages(workNotesForm.work_done, item.work_done ?? "");
    }
    setEditingSection(null);
    setSectionError("");
    setFieldErrors({});
  };

  const handleProblemDescriptionChange = (value: string) => {
    const normalizedValue = normalizeMarkdownImageMetadata(value);
    setWorkNotesForm((prev) => {
      cleanupRemovedTempMarkdownImages(prev.problem_description, normalizedValue);
      return { ...prev, problem_description: normalizedValue };
    });
  };

  const handleWorkDoneChange = (value: string) => {
    const normalizedValue = normalizeMarkdownImageMetadata(value);
    setWorkNotesForm((prev) => {
      cleanupRemovedTempMarkdownImages(prev.work_done, normalizedValue);
      return { ...prev, work_done: normalizedValue };
    });
  };

  const openEmailDrafts = () => {
    if (!EMAIL_DRAFT_FEATURES_ENABLED) return;
    queueEmailDraft(selectedJobFromDetail(item), "progress_update");
    if (managementPane.available) managementPane.show();
    else openAIToolsWindow();
  };

  const buildShareContent = () => {
    const url = window.location.origin + "/work-orders/" + item.reference_id;
    const subject = `Humphrey's Work Order #${item.reference_id}`;
    const equipment = [item.item_name, ...item.brand_names, item.model_number]
      .map((value) => value?.trim())
      .filter(Boolean)
      .join(" ");
    const problem = normalizeMarkdownInput(item.problem_description)
      ? markdownToPlainText(item.problem_description).replace(/\s+/g, " ").trim()
      : "";
    const summary = problem.length > 300 ? problem.slice(0, 299).trimEnd() + "…" : problem;
    const text = [
      `Work Order #${item.reference_id}`,
      item.status_name?.trim() ? `Status: ${item.status_name.trim()}` : "",
      equipment ? `Equipment: ${equipment}` : "",
      summary ? `Problem: ${summary}` : "",
      `Link: ${url}`
    ].filter(Boolean).join("\n");
    return { url, subject, text };
  };

  const shareWhatsApp = () => {
    const { text } = buildShareContent();
    window.open("https://wa.me/?text=" + encodeURIComponent(text), "_blank", "noopener,noreferrer");
  };

  const shareEmail = () => {
    const { subject, text } = buildShareContent();
    window.location.href = "mailto:?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(text);
  };

  const shareMore = async () => {
    const { subject, text, url } = buildShareContent();
    try {
      await navigator.share({ title: subject, text, url });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      alerts.error("Failed to share", err instanceof Error ? err.message : "Sharing is unavailable");
    }
  };

  const copyShareLink = async () => {
    const { url } = buildShareContent();
    try {
      await navigator.clipboard.writeText(url);
      alerts.success("Work order link copied");
    } catch (err) {
      alerts.error("Failed to copy", err instanceof Error ? err.message : "Clipboard is unavailable");
    }
  };

  const copyProblemDescription = async () => {
    const text = normalizeMarkdownInput(item.problem_description).trim();
    if (!text) {
      alerts.error("Nothing to copy", "Problem description is empty.");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      alerts.success("Problem description copied");
    } catch (err) {
      alerts.error("Failed to copy", err instanceof Error ? err.message : "Clipboard is unavailable");
    }
  };

  const handleRepairLogDetailsChange = (value: string) => {
    const normalizedValue = normalizeMarkdownImageMetadata(value);
    setRepairLogForm((prev) => {
      cleanupRemovedTempMarkdownImages(prev.details, normalizedValue);
      return { ...prev, details: normalizedValue };
    });
  };

  const generateMarkdown = async (field: "problem_description" | "work_done" | "repair_log", prompt: string, currentMarkdown: string) => {
    const res = await apiClient.generateWorkOrderAIMarkdown(parsedReferenceId, {
      field,
      prompt,
      current_markdown: currentMarkdown
    });
    return normalizeMarkdownInput(res.markdown);
  };

  const proofreadMarkdown = (field: "problem_description" | "work_done" | "repair_log", notes: string, currentMarkdown: string) =>
    generateMarkdown(field, `Proofread and improve grammar/clarity of the current markdown. User notes: ${notes}\n\nUse only the current markdown as the source. Preserve its facts and meaning; do not add work or information from other fields or work-order context. Return the full corrected markdown only.`, currentMarkdown);

  const directlyGenerateWorkDone = async () => {
    const res = await apiClient.generateAIWorkDoneFromRepairLogs(parsedReferenceId);
    return normalizeMarkdownInput(res.work_done);
  };

  const openCreateLineItemModal = () => {
    setLineItemFromProfile(false);
    setLineItemModalMode("create");
    setLineItemEditIndex(null);
    setLineItemDraft(applyCalculatedLineSubtotal({
      line_item_id: null,
      item_name: "",
      unit_price: "",
      quantity_text: "",
      line_total_text: ""
    }));
    setLineItemModalOpen(true);
  };

  const openEditLineItemModal = (line: LineItemForm, index: number) => {
    setLineItemFromProfile(false);
    setLineItemModalMode("edit");
    setLineItemEditIndex(index);
    setLineItemDraft(applyCalculatedLineSubtotal({
      line_item_id: line.line_item_id,
      item_name: line.item_name,
      unit_price: line.unit_price,
      quantity_text: line.quantity_text,
      line_total_text: line.line_total_text
    }));
    setLineItemModalOpen(true);
  };

  const openProfileLineItemModal = (profileItem: BillingProfileItem) => {
    setLineItemFromProfile(true);
    setLineItemModalMode("create");
    setLineItemEditIndex(null);
    setLineItemDraft(applyCalculatedLineSubtotal({
      line_item_id: null,
      item_name: profileItem.name,
      unit_price: profileItem.price ?? "",
      quantity_text: profileItem.quantity ?? "",
      line_total_text: ""
    }));
    setLineItemModalOpen(true);
  };

  const saveEquipment = async () => {
    setSavingSection("equipment");
    setSectionError("");
    try {
      const updated = await apiClient.updateWorkOrderEquipment(parsedReferenceId, {
        status_id: equipmentForm.status_id,
        job_type_id: equipmentForm.job_type_id,
        location_id: equipmentForm.location_id,
        item_id: equipmentForm.item_id,
        brand_ids: equipmentForm.brand_ids,
        model_number: blankToNull(equipmentForm.model_number),
        serial_number: blankToNull(equipmentForm.serial_number),
        other_remarks: blankToNull(equipmentForm.other_remarks),
        remote_control_qty: Math.max(0, equipmentForm.remote_control_qty),
        cable_qty: Math.max(0, equipmentForm.cable_qty),
        cord_qty: Math.max(0, equipmentForm.cord_qty),
        dvd_vhs_qty: Math.max(0, equipmentForm.dvd_vhs_qty),
        album_cd_cassette_qty: Math.max(0, equipmentForm.album_cd_cassette_qty)
      });
      setItem(updated);
      setEditingSection(null);
      alerts.success("Equipment updated");
    } catch (err) {
      setSectionError(err instanceof Error ? err.message : "Failed to save equipment");
      alerts.error("Failed to save equipment", err instanceof Error ? err.message : "Request failed");
    } finally {
      setSavingSection(null);
    }
  };

  const saveStatusAndLocationOnly = async () => {
    setSavingSection("equipment");
    setSectionError("");
    try {
      const updated = await apiClient.updateWorkOrderEquipment(parsedReferenceId, {
        status_id: equipmentForm.status_id,
        job_type_id: equipmentForm.job_type_id,
        location_id: equipmentForm.location_id,
        item_id: equipmentForm.item_id,
        brand_ids: equipmentForm.brand_ids,
        model_number: blankToNull(equipmentForm.model_number),
        serial_number: blankToNull(equipmentForm.serial_number),
        other_remarks: blankToNull(equipmentForm.other_remarks),
        remote_control_qty: Math.max(0, equipmentForm.remote_control_qty),
        cable_qty: Math.max(0, equipmentForm.cable_qty),
        cord_qty: Math.max(0, equipmentForm.cord_qty),
        dvd_vhs_qty: Math.max(0, equipmentForm.dvd_vhs_qty),
        album_cd_cassette_qty: Math.max(0, equipmentForm.album_cd_cassette_qty)
      });
      setItem(updated);
      setEditingSection(null);
      alerts.success("Status/location updated");
    } catch (err) {
      setSectionError(err instanceof Error ? err.message : "Failed to save status/location");
      alerts.error("Failed to save status/location", err instanceof Error ? err.message : "Request failed");
    } finally {
      setSavingSection(null);
    }
  };

  const saveLocationOnly = async () => {
    setSavingSection("equipment");
    setSectionError("");
    try {
      const updated = await apiClient.updateWorkOrderLocation(parsedReferenceId, {
        location_id: equipmentForm.location_id
      });
      setItem(updated);
      setEditingSection(null);
      alerts.success("Location updated");
    } catch (err) {
      setSectionError(err instanceof Error ? err.message : "Failed to save location");
      alerts.error("Failed to save location", err instanceof Error ? err.message : "Request failed");
    } finally {
      setSavingSection(null);
    }
  };

  const setDepositAndFinalPaymentMethods = (depositPaymentMethodID: number | null, finalPaymentMethodID: number | null) => {
    const next: number[] = [];
    if (depositPaymentMethodID !== null) {
      next.push(depositPaymentMethodID);
    }
    if (finalPaymentMethodID !== null) {
      next.push(finalPaymentMethodID);
    }
    setWorkNotesForm((prev) => ({ ...prev, payment_method_ids: next }));
  };

  const handleDepositPaymentMethodChange = async (depositPaymentMethodID: number | null) => {
    const finalPaymentMethodID = workNotesForm.payment_method_ids[1] ?? null;
    if (depositPaymentMethodID === null && finalPaymentMethodID !== null) {
      const fallbackNoPaymentMethodID = await ensureNoPaymentMethodID();
      setDepositAndFinalPaymentMethods(fallbackNoPaymentMethodID, finalPaymentMethodID);
      return;
    }
    setDepositAndFinalPaymentMethods(depositPaymentMethodID, finalPaymentMethodID);
  };

  const handleFinalPaymentMethodChange = async (finalPaymentMethodID: number | null) => {
    let depositPaymentMethodID = workNotesForm.payment_method_ids[0] ?? null;
    if (finalPaymentMethodID !== null && depositPaymentMethodID === null) {
      depositPaymentMethodID = await ensureNoPaymentMethodID();
    }
    setDepositAndFinalPaymentMethods(depositPaymentMethodID, finalPaymentMethodID);
  };

  const completeJob = async () => {
    setCompletingJob(true);
    setSectionError("");
    try {
      const target = await apiClient.getCompleteJobStatusTarget().catch(() => ({ status_id: null }));
      if (target.status_id) {
        const updated = await apiClient.updateWorkOrderStatus(parsedReferenceId, {
          status_id: target.status_id
        });
        setItem(updated);
        setEquipmentForm((prev) => ({ ...prev, status_id: updated.status_id }));
        alerts.success("Job marked as completed");
        return;
      }

      const statuses = await apiClient.listWorkOrderStatuses("");
      const completedStatus =
        statuses.items.find((status) => status.status_group === "completed") ??
        statuses.items.find((status) => status.label.trim().toLowerCase() === "finished") ??
        statuses.items.find((status) => status.label.trim().toLowerCase().includes("finish"));
      if (!completedStatus) {
        alerts.error("Cannot complete job", "No status is configured in the completed group");
        return;
      }

      const updated = await apiClient.updateWorkOrderStatus(parsedReferenceId, {
        status_id: completedStatus.id
      });
      setItem(updated);
      setEquipmentForm((prev) => ({ ...prev, status_id: updated.status_id }));
      alerts.success("Job marked as completed");
    } catch (err) {
      alerts.error("Failed to complete job", err instanceof Error ? err.message : "Request failed");
    } finally {
      setCompletingJob(false);
    }
  };

  const findPickedUpStatus = async () => {
    const statuses = await apiClient.listWorkOrderStatuses("");
    return (
      statuses.items.find((status) => {
        const normalized = status.label.trim().toLowerCase();
        return normalized === "picked up" || normalized.includes("picked up");
      }) ??
      statuses.items.find((status) => status.status_group === "completed") ??
      statuses.items.find((status) => status.label.trim().toLowerCase() === "finished") ??
      statuses.items.find((status) => status.label.trim().toLowerCase().includes("finish")) ??
      null
    );
  };

  const updateStatusAndSync = async (statusID: number) => {
    const updated = await apiClient.updateWorkOrderStatus(parsedReferenceId, {
      status_id: statusID
    });
    setItem(updated);
    setEquipmentForm((prev) => ({ ...prev, status_id: updated.status_id }));
    return updated;
  };

  const openCreatePickupFlow = async () => {
    if (!canUpdateStatus) {
      generatePickupFormPdf(item);
      return;
    }
    setPickupOtherStatusID(null);
    setPickupOtherStatusLabel("");
    try {
      const statuses = await apiClient.listWorkOrderStatuses("");
      const pickedUpStatus = statuses.items.find((status) => {
        const normalized = status.label.trim().toLowerCase();
        return normalized === "picked up" || normalized.includes("picked up");
      });
      if (pickedUpStatus) {
        setPickupOtherStatusID(pickedUpStatus.id);
        setPickupOtherStatusLabel(pickedUpStatus.label);
      }
    } catch {
      // Best effort only; user can still choose manually.
    }
    setPickupStatusDialogOpen(true);
  };

  const createPickupFormWithStatusUpdate = async () => {
    setCreatingPickupForm(true);
    try {
      let nextStatusID = pickupOtherStatusID;
      if (!nextStatusID) {
        const pickedUpStatus = await findPickedUpStatus();
        nextStatusID = pickedUpStatus?.id ?? null;
      }
      if (!nextStatusID) {
        alerts.error("Status required", "Choose a status first.");
        return;
      }
      const updated = await updateStatusAndSync(nextStatusID);
      generatePickupFormPdf(updated);
      alerts.success("Status updated and pickup form created");
      setPickupStatusDialogOpen(false);
    } catch (err) {
      alerts.error("Failed to create pickup form", err instanceof Error ? err.message : "Request failed");
    } finally {
      setCreatingPickupForm(false);
    }
  };

  const createPickupFormWithoutStatusUpdate = () => {
    generatePickupFormPdf(item);
    setPickupStatusDialogOpen(false);
  };

  const loadEmailTemplates = async () => {
    if (emailTemplates) return emailTemplates;
    const res = await apiClient.listEmailTemplates();
    setEmailTemplates(res.items);
    return res.items;
  };

  const loadEmailPhotos = async () => {
    const requestId = ++emailPhotoRequestRef.current;
    setEmailPhotos(null);
    setEmailPhotosError(null);
    setEmailPhotosLoading(true);
    try {
      const res = await apiClient.listWorkOrderEmailPhotos(parsedReferenceId);
      if (requestId !== emailPhotoRequestRef.current) return;
      setEmailPhotos(res.items);
      setEmailPhotoLimits({ maxPhotos: res.max_photos || DEFAULT_EMAIL_PHOTO_LIMITS.maxPhotos, maxTotalBytes: res.max_total_bytes || DEFAULT_EMAIL_PHOTO_LIMITS.maxTotalBytes });
    } catch (err) {
      if (requestId !== emailPhotoRequestRef.current) return;
      setEmailPhotos([]);
      setEmailPhotosError(err instanceof Error ? `Couldn't load photos: ${err.message}` : "Couldn't load photos.");
    } finally {
      if (requestId === emailPhotoRequestRef.current) setEmailPhotosLoading(false);
    }
  };
  loadEmailPhotosRef.current = loadEmailPhotos;

  const openCustomerEmailPreview = async (template: CustomerEmailTemplate) => {
    setOpeningCustomerEmail(template);
    setSelectedEmailPhotoIds([]);
    void loadEmailPhotos();
    // A draft handed over from the AI Tools window takes precedence over the template.
    const aiDraft = takeAIEmailDraft(item.reference_id);
    if (aiDraft) {
      setCustomerEmailDraft(customerEmailDraftFromAI(item, { ...aiDraft, template }));
      setOpeningCustomerEmail(null);
      setCustomerEmailDialogOpen(true);
      return;
    }
    try {
      const templates = await loadEmailTemplates();
      setCustomerEmailDraft(buildCustomerEmailDraft(item, template, templates.find((entry) => entry.key === template)));
    } catch {
      alerts.error("Failed to load email template", "Using the default template for this email.");
      setCustomerEmailDraft(buildCustomerEmailDraft(item, template));
    } finally {
      setOpeningCustomerEmail(null);
      setCustomerEmailDialogOpen(true);
    }
  };

  const sendCustomerEmail = async () => {
    if (!customerEmailDraft) return;
    const email = customerEmailDraft.to.trim();
    if (!email) {
      alerts.error("Customer email missing", "Add an email address to the customer before sending.");
      return;
    }
    if (!emailValid(email)) {
      alerts.error("Customer email invalid", "Fix the customer email address before sending.");
      return;
    }
    const subject = customerEmailDraft.subject.trim();
    const bodyHtml = finalizeEmailHtml(customerEmailDraft.bodyHtml);
    const body = emailHtmlToPlainText(bodyHtml);
    if (!subject) {
      alerts.error("Subject required", "Enter an email subject before sending.");
      return;
    }
    if (!body) {
      alerts.error("Email body required", "Enter an email message before sending.");
      return;
    }
    const photoSummary = summarizePhotoSelection(emailPhotos, selectedEmailPhotoIds, emailPhotoLimits, emailPhotosLoading);
    if (photoSummary.blockedReason) {
      alerts.error("Can't send yet", photoSummary.blockedReason);
      return;
    }

    setSendingCustomerEmail(customerEmailDraft.template);
    try {
      await apiClient.sendWorkOrderCustomerEmail(parsedReferenceId, {
        template: customerEmailDraft.template,
        to: email,
        subject,
        body,
        body_html: bodyHtml,
        ...(selectedEmailPhotoIds.length > 0 ? { photo_ids: selectedEmailPhotoIds } : {})
      });
      alerts.success(customerEmailDraft.template === "job_completed" ? "Job completed email sent" : "Job started email sent");
      setCustomerEmailDialogOpen(false);
      setCustomerEmailDraft(null);
    } catch (err) {
      alerts.error("Failed to send email", err instanceof Error ? err.message : "Request failed");
    } finally {
      setSendingCustomerEmail(null);
    }
  };

  const emailPhotoSummary = summarizePhotoSelection(emailPhotos, selectedEmailPhotoIds, emailPhotoLimits, emailPhotosLoading);
  const emailPhotoPanelProps = {
    photos: emailPhotos,
    placeholderUrls: emailPhotos ? [] : extractPhotoUrls([item.problem_description, item.work_done, ...repairLogs.map((log) => log.details)]),
    loading: emailPhotosLoading,
    error: emailPhotosError,
    limits: emailPhotoLimits,
    selectedIds: selectedEmailPhotoIds,
    onChange: setSelectedEmailPhotoIds,
    disabled: sendingCustomerEmail !== null
  };

  const saveWorkNotes = async () => {
    setSavingSection("work_notes");
    setSectionError("");
    try {
      const updated = await apiClient.updateWorkOrderWorkNotes(parsedReferenceId, {
        problem_description: blankToNull(workNotesForm.problem_description),
        worker_ids: workNotesForm.worker_ids,
        work_done: blankToNull(workNotesForm.work_done)
      });
      setItem(updated);
      setEditingSection(null);
      alerts.success("Work notes updated");
    } catch (err) {
      setSectionError(err instanceof Error ? err.message : "Failed to save notes");
      alerts.error("Failed to save notes", err instanceof Error ? err.message : "Request failed");
    } finally {
      setSavingSection(null);
    }
  };

  const saveLineItems = async (nextLineItems: LineItemForm[], successMessage = "Parts items updated") => {
    setSavingSection("line_items");
    setSectionError("");
    try {
      const payload = nextLineItems.map((line, index) => {
        const unitPrice = parseDecimalInput(line.unit_price);
        if (line.unit_price.trim() !== "" && unitPrice === null) {
          throw new Error(`Line ${index + 1}: Unit price must be a valid number`);
        }
        const quantity = parseDecimalInput(line.quantity_text);
        if (line.quantity_text.trim() !== "" && quantity === null) {
          throw new Error(`Line ${index + 1}: Qty must be a valid number`);
        }
        const parsedLineTotal = parseLooseNumber(line.line_total_text);
        if (line.line_total_text.trim() !== "" && parsedLineTotal === null) {
          throw new Error(`Line ${index + 1}: Line total must be a valid number`);
        }
        return {
          line_item_id: line.line_item_id ?? undefined,
          item_name: blankToNull(line.item_name),
          unit_price: unitPrice,
          quantity_text: blankToNull(line.quantity_text),
          line_total_text: blankToNull(line.line_total_text)
        };
      });
      const updated = await apiClient.updateWorkOrderLineItems(parsedReferenceId, {
        line_items: payload
      });
      setItem(updated);
      setLineItemsForm(
        updated.line_items.map((line) => ({
          line_item_id: line.line_item_id,
          item_name: line.item_name ?? "",
          unit_price: line.unit_price == null ? "" : String(line.unit_price),
          quantity_text: line.quantity_text ?? "",
          line_total_text: line.line_total_text ?? ""
        }))
      );
      alerts.success(successMessage);
    } catch (err) {
      setSectionError(err instanceof Error ? err.message : "Failed to save parts items");
      alerts.error("Failed to save parts items", err instanceof Error ? err.message : "Request failed");
    } finally {
      setSavingSection(null);
    }
  };

  const saveLineItemFromModal = async () => {
    const nextLineDraft = applyCalculatedLineSubtotal(lineItemDraft);
    const next =
      lineItemModalMode === "edit" && lineItemEditIndex !== null
        ? lineItemsForm.map((line, index) => (index === lineItemEditIndex ? nextLineDraft : line))
        : [...lineItemsForm, { ...nextLineDraft, line_item_id: null }];

    setLineItemModalOpen(false);
    setLineItemEditIndex(null);
    await saveLineItems(next, lineItemModalMode === "edit" ? "Parts item updated" : "Parts item added");
  };

  const deleteLineItem = async (index: number) => {
    const next = lineItemsForm.filter((_, rowIndex) => rowIndex !== index);
    await saveLineItems(next, "Parts item deleted");
  };

  const saveTotals = async () => {
    setFieldErrors((prev) => ({ ...prev, deposit: undefined }));
    const delivery = parseOptionalNumber(totalsForm.delivery_total);
    const labour = parseOptionalNumber(totalsForm.labour_total);
    const deposit = Number(totalsForm.deposit.trim() || "0");

    if (Number.isNaN(deposit)) {
      setFieldErrors((prev) => ({ ...prev, deposit: "Assessment fee / Deposit must be a valid number" }));
      alerts.error("Invalid totals", "Assessment fee / Deposit must be a valid number");
      return;
    }

    setSavingSection("totals");
    setSectionError("");
    try {
      await apiClient.updateWorkOrderTotals(parsedReferenceId, {
        delivery_total: delivery,
        labour_total: labour,
        deposit
      });
      const updated = await apiClient.updateWorkOrderWorkNotes(parsedReferenceId, {
        problem_description: blankToNull(workNotesForm.problem_description),
        worker_ids: workNotesForm.worker_ids,
        work_done: blankToNull(workNotesForm.work_done),
        payment_method_ids: workNotesForm.payment_method_ids
      });
      setItem(updated);
      setEditingSection(null);
      alerts.success("Payment breakdown updated");
    } catch (err) {
      setSectionError(err instanceof Error ? err.message : "Failed to save payment breakdown");
      alerts.error("Failed to save payment breakdown", err instanceof Error ? err.message : "Request failed");
    } finally {
      setSavingSection(null);
    }
  };

  const saveCustomer = async () => {
    setFieldErrors((prev) => ({ ...prev, email: undefined, home_phone: undefined, work_phone: undefined }));
    const email = customerForm.email.trim();
    const homePhone = phoneDigits(customerForm.home_phone);
    const workPhone = phoneDigits(customerForm.work_phone);
    const nextErrors: FieldErrors = {};

    if (email && !emailValid(email)) {
      nextErrors.email = "Email format is invalid";
    }
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors((prev) => ({ ...prev, ...nextErrors }));
      const firstError = nextErrors.email ?? nextErrors.home_phone ?? nextErrors.work_phone ?? "Please review the highlighted fields";
      alerts.error("Invalid customer data", firstError);
      return;
    }

    setSavingSection("customer");
    setSectionError("");
    try {
      const updated = await apiClient.updateWorkOrderCustomer(parsedReferenceId, {
        first_name: blankToNull(customerForm.first_name),
        last_name: blankToNull(customerForm.last_name),
        email: blankToNull(email),
        home_phone: blankToNull(homePhone),
        work_phone: blankToNull(workPhone),
        postal_code: blankToNull(customerForm.postal_code),
        remark: blankToNull(customerForm.remark),
        address_line_1: blankToNull(customerForm.address_line_1),
        address_line_2: blankToNull(customerForm.address_line_2),
        city: blankToNull(customerForm.city),
        province: blankToNull(customerForm.province)
      });
      setItem(updated);
      setEditingSection(null);
      alerts.success("Customer updated");
    } catch (err) {
      setSectionError(err instanceof Error ? err.message : "Failed to save customer");
      alerts.error("Failed to save customer", err instanceof Error ? err.message : "Request failed");
    } finally {
      setSavingSection(null);
    }
  };

  const saveRepairLog = async () => {
    if (!canCreateRepairLogs) return;
    const parsedHours = parseDecimalInput(repairLogForm.hours_used);
    const hoursUsed = parsedHours === null ? NaN : parsedHours;
    if (!repairLogForm.details.trim()) {
      alerts.error("Invalid repair log", "Details are required");
      return;
    }
    if (!Number.isFinite(hoursUsed) || hoursUsed < 0) {
      alerts.error("Invalid repair log", "Hours used must be zero or greater");
      return;
    }
    setSavingRepairLog(true);
    try {
      if (editingRepairLogID !== null) {
        await apiClient.updateRepairLog(parsedReferenceId, editingRepairLogID, {
          repair_date: blankToNull(repairLogForm.repair_date),
          hours_used: hoursUsed,
          details: repairLogForm.details.trim()
        });
      } else {
        await apiClient.createRepairLog(parsedReferenceId, {
          repair_date: blankToNull(repairLogForm.repair_date),
          hours_used: hoursUsed,
          details: repairLogForm.details.trim()
        });
      }
      setRepairLogForm({ repair_date: todayDateInputValue(), hours_used: "0", details: "" });
      setEditingRepairLogID(null);
      setRepairLogModalOpen(false);
      await loadExtras(parsedReferenceId);
      alerts.success(editingRepairLogID !== null ? "Repair log updated" : "Repair log added");
    } catch (err) {
      alerts.error(editingRepairLogID !== null ? "Failed to update repair log" : "Failed to add repair log", err instanceof Error ? err.message : "Request failed");
    } finally {
      setSavingRepairLog(false);
    }
  };

  const handlePartsRequestConflict = async (err: unknown) => {
    if (!(err instanceof APIError) || err.status !== 409) return false;
    setPartsRequestModalOpen(false);
    setEditingPartsRequestID(null);
    setEditingPartsRequestStatus(null);
    setEditingPartsRequestUpdatedAt(null);
    alerts.error("Parts request changed", "Another user updated this request. Refreshing the list; reopen it and review the latest details before trying again.");
    await loadExtras(parsedReferenceId);
    return true;
  };

  const savePartsRequest = async (status: "draft" | "waiting_approval") => {
    if (editingPartsRequestID !== null ? !canUpdatePartsRequests : !canCreatePartsRequests) return;
    const quantity = Number(partsRequestForm.quantity.trim());
    const totalPrice = Number(partsRequestForm.total_price.trim() || "0");
    const actualPaidRaw = partsRequestForm.actual_paid_total.trim();
    const actualPaid = actualPaidRaw === "" ? null : Number(actualPaidRaw);
    if (actualPaid !== null && (!Number.isFinite(actualPaid) || actualPaid < 0)) {
      alerts.error("Invalid parts request", "Actual paid must be zero or greater");
      return;
    }
    if (!partsRequestForm.item_name.trim()) {
      alerts.error("Invalid parts request", "Item name is required");
      return;
    }
    if (!Number.isFinite(quantity) || quantity < 1) {
      alerts.error("Invalid parts request", "Quantity must be at least 1");
      return;
    }
    if (!Number.isFinite(totalPrice) || totalPrice < 0) {
      alerts.error("Invalid parts request", "Total price must be zero or greater");
      return;
    }

    const effectiveStatus =
      editingPartsRequestID !== null
        ? status === "waiting_approval"
          ? "waiting_approval"
          : (editingPartsRequestStatus ?? "draft")
        : status;

    setSavingPartsRequest(true);
    try {
      if (editingPartsRequestID !== null) {
        if (!editingPartsRequestUpdatedAt) throw new Error("Refresh and reopen this request before saving.");
        await apiClient.updatePartsPurchaseRequest(parsedReferenceId, editingPartsRequestID, {
          updated_at: editingPartsRequestUpdatedAt,
          source: partsRequestForm.source,
          source_url: blankToNull(partsRequestForm.source_url),
          status: effectiveStatus,
          total_price: totalPrice,
          actual_paid_total: actualPaid,
          item_name: partsRequestForm.item_name.trim(),
          quantity
        });
      } else {
        await apiClient.createPartsPurchaseRequest(parsedReferenceId, {
          source: partsRequestForm.source,
          source_url: blankToNull(partsRequestForm.source_url),
          status: effectiveStatus,
          total_price: totalPrice,
          ...(actualPaid !== null ? { actual_paid_total: actualPaid } : {}),
          item_name: partsRequestForm.item_name.trim(),
          quantity
        });
      }
      setPartsRequestForm({
        source: "online",
        source_url: "",
        total_price: "",
        actual_paid_total: "",
        item_name: "",
        quantity: "1"
      });
      setEditingPartsRequestID(null);
      setEditingPartsRequestStatus(null);
      setEditingPartsRequestUpdatedAt(null);
      setPartsRequestModalOpen(false);
      await loadExtras(parsedReferenceId);
      alerts.success(editingPartsRequestID !== null ? "Parts request updated" : "Parts request added");
    } catch (err) {
      if (await handlePartsRequestConflict(err)) return;
      alerts.error(editingPartsRequestID !== null ? "Failed to update parts request" : "Failed to add parts request", err instanceof Error ? err.message : "Request failed");
    } finally {
      setSavingPartsRequest(false);
    }
  };

  const openCreateRepairLogModal = () => {
    cleanupAllTempMarkdownImages(repairLogForm.details);
    setEditingRepairLogID(null);
    setRepairLogForm({ repair_date: todayDateInputValue(), hours_used: "0", details: "" });
    setRepairLogModalOpen(true);
  };

  const openEditRepairLogModal = (log: RepairLog) => {
    cleanupRemovedTempMarkdownImages(repairLogForm.details, log.details);
    setEditingRepairLogID(log.repair_log_id);
    setRepairLogForm({
      repair_date: log.repair_date ? log.repair_date.slice(0, 10) : "",
      hours_used: String(log.hours_used),
      details: log.details
    });
    setRepairLogModalOpen(true);
  };

  const confirmDeleteRepairLog = async () => {
    if (!repairLogDeleteTarget) return;
    setDeletingRepairLog(true);
    try {
      await apiClient.deleteRepairLog(parsedReferenceId, repairLogDeleteTarget.repair_log_id);
      await loadExtras(parsedReferenceId);
      setRepairLogDeleteTarget(null);
      alerts.success("Repair log deleted");
    } catch (err) {
      alerts.error("Failed to delete repair log", err instanceof Error ? err.message : "Request failed");
    } finally {
      setDeletingRepairLog(false);
    }
  };

  const openCreatePartsRequestModal = () => {
    setEditingPartsRequestID(null);
    setEditingPartsRequestStatus(null);
    setEditingPartsRequestUpdatedAt(null);
    setPartsRequestForm({
      source: "online",
      source_url: "",
      total_price: "",
      actual_paid_total: "",
      item_name: "",
      quantity: "1"
    });
    setPartsRequestModalOpen(true);
  };

  const openEditPartsRequestModal = (request: PartsPurchaseRequest) => {
    setEditingPartsRequestID(request.parts_purchase_request_id);
    setEditingPartsRequestStatus(request.status);
    setEditingPartsRequestUpdatedAt(request.updated_at);
    setPartsRequestForm({
      source: request.source,
      source_url: request.source_url ?? "",
      total_price: String(request.total_price),
      actual_paid_total: request.actual_paid_total == null ? "" : String(request.actual_paid_total),
      item_name: request.item_name,
      quantity: String(request.quantity)
    });
    setPartsRequestModalOpen(true);
  };

  const confirmDeletePartsRequest = async () => {
    if (!partsRequestDeleteTarget) return;
    setDeletingPartsRequest(true);
    try {
      await apiClient.deletePartsPurchaseRequest(parsedReferenceId, partsRequestDeleteTarget.parts_purchase_request_id);
      await loadExtras(parsedReferenceId);
      setPartsRequestDeleteTarget(null);
      alerts.success("Parts request deleted");
    } catch (err) {
      alerts.error("Failed to delete parts request", err instanceof Error ? err.message : "Request failed");
    } finally {
      setDeletingPartsRequest(false);
    }
  };

  const confirmDeleteWorkOrder = async () => {
    setDeletingWorkOrder(true);
    try {
      await apiClient.deleteWorkOrder(parsedReferenceId);
      setDeleteWorkOrderOpen(false);
      alerts.success("Work order deleted");
      navigate(backToWorkOrders);
    } catch (err) {
      alerts.error("Failed to delete work order", err instanceof Error ? err.message : "Request failed");
    } finally {
      setDeletingWorkOrder(false);
    }
  };

  const createWarrantyWorkOrder = async () => {
    if (!canAdminDeleteJob) return;
    if (!item.customer.customer_id) {
      alerts.error("Cannot create warranty", "Current work order has no customer.");
      return;
    }
    setCreatingWarranty(true);
    try {
      const jobTypes = (await apiClient.listJobTypes("")).items;
      const warrantyType = jobTypes.find((option) => option.label.trim().toLowerCase() === "warranty" || option.label.trim().toLowerCase().includes("warranty"));
      if (!warrantyType) {
        throw new Error("Warranty job type not found. Add a 'Warranty' job type first.");
      }

      const firstName = (item.customer.first_name ?? "").trim();
      const lastName = (item.customer.last_name ?? "").trim();
      const customerName = [firstName, lastName].filter(Boolean).join(" ").trim() || `Customer #${item.customer.customer_id}`;

      const created = await apiClient.createWorkOrder({
        creation_mode: "new_job",
        original_job_id: item.reference_id,
        customer_id: item.customer.customer_id,
        customer_updates: {
          name: customerName,
          email: item.customer.email ?? undefined,
          home_phone: phoneDigits(item.customer.home_phone).trim() || undefined,
          work_phone: phoneDigits(item.customer.work_phone).trim() || undefined,
          postal_code: item.customer.postal_code?.trim() || undefined,
          remark: item.customer.remark?.trim() || undefined,
          address_line_1: item.customer.address_line_1?.trim() || undefined,
          address_line_2: item.customer.address_line_2?.trim() || undefined,
          city: item.customer.city?.trim() || undefined,
          province: item.customer.province?.trim() || undefined
        },
        job_type_id: warrantyType.id,
        location_id: item.location_id ?? undefined,
        item_id: item.item_id ?? undefined,
        brand_ids: item.brand_ids ?? [],
        model_number: item.model_number?.trim() || undefined,
        serial_number: item.serial_number?.trim() || undefined,
        remote_control_qty: Math.max(0, item.remote_control_qty),
        cable_qty: Math.max(0, item.cable_qty),
        cord_qty: Math.max(0, item.cord_qty),
        dvd_vhs_qty: Math.max(0, item.dvd_vhs_qty),
        album_cd_cassette_qty: Math.max(0, item.album_cd_cassette_qty),
        deposit: 0
      });

      alerts.success(`Warranty work order #${created.reference_id} created`);
      navigate(`/work-orders/${created.reference_id}${location.search || ""}`);
    } catch (err) {
      alerts.error("Failed to create warranty", err instanceof Error ? err.message : "Request failed");
    } finally {
      setCreatingWarranty(false);
    }
  };

  const updatePartsRequestStatus = async (request: PartsPurchaseRequest, status: PartsPurchaseRequest["status"]) => {
    if (status === "cancelled" && !confirm("Cancel this parts purchase request?")) return;
    try {
      if (!request.updated_at) throw new Error("Refresh this request before changing its status.");
      await apiClient.updatePartsPurchaseRequest(parsedReferenceId, request.parts_purchase_request_id, {
        updated_at: request.updated_at,
        source: request.source,
        source_url: request.source_url,
        status,
        total_price: request.total_price,
        item_name: request.item_name,
        quantity: request.quantity
      });
      await loadExtras(parsedReferenceId);
      alerts.success("Parts request status updated");
    } catch (err) {
      if (await handlePartsRequestConflict(err)) return;
      alerts.error("Failed to update parts request status", err instanceof Error ? err.message : "Request failed");
    }
  };

  const equipmentBlock = (
    <article className="rounded-lg border border-border bg-white p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Equipment</h2>
        {(canEdit || canUpdateStatus || canUpdateLocation) && editingSection !== "equipment" && <Button variant="outline" size="sm" onClick={() => setEditingSection("equipment")}>Edit</Button>}
      </div>

      {editingSection === "equipment" ? (
        <div className="space-y-3">
          {(canEdit || canUpdateStatus) && (
          <SingleSearchableDropdown
            label="Status"
            value={equipmentForm.status_id}
            valueLabel={item.status_name ?? undefined}
            onChange={(value) => setEquipmentForm((prev) => ({ ...prev, status_id: value }))}
            loadOptions={async (q) => (await apiClient.listWorkOrderStatuses(q)).items}
            placeholder="Select status"
            onAddNew={canEdit && !isDropdownFrozen("work_order_statuses") ? (label) => apiClient.createWorkOrderStatus(label) : undefined}
          />
          )}
          <SingleSearchableDropdown
            label="Location"
            value={equipmentForm.location_id}
            valueLabel={
              equipmentForm.location_id === null
                ? "-"
                : equipmentForm.location_id === item.location_id
                  ? formatLocationValue(item.location_id, item.location_shelf, item.location_floor)
                  : undefined
            }
            onChange={(value) => setEquipmentForm((prev) => ({ ...prev, location_id: value }))}
            loadOptions={async (q) => (await apiClient.listLocations(q)).items}
            placeholder="Select location"
            onAddLocation={canEdit && !isDropdownFrozen("locations") ? (payload) => apiClient.createLocation(payload) : undefined}
            allowClear
          />
          {canEdit ? (
            <>
          <SingleSearchableDropdown
            label="Job Type"
            value={equipmentForm.job_type_id}
            valueLabel={item.job_type_name ?? undefined}
            onChange={(value) => setEquipmentForm((prev) => ({ ...prev, job_type_id: value }))}
            loadOptions={async (q) => (await apiClient.listJobTypes(q)).items}
            placeholder="Select job type"
            onAddNew={isDropdownFrozen("job_types") ? undefined : (label) => apiClient.createJobType(label)}
          />
          <SingleSearchableDropdown
            label="Item"
            value={equipmentForm.item_id}
            valueLabel={item.item_name ?? undefined}
            onChange={(value) => setEquipmentForm((prev) => ({ ...prev, item_id: value }))}
            loadOptions={async (q) => (await apiClient.listItems(q)).items}
            placeholder="Select item"
            onAddNew={isDropdownFrozen("items") ? undefined : (label) => apiClient.createItem(label)}
          />
          <MultiSearchableDropdown
            label="Brands"
            values={equipmentForm.brand_ids}
            valueLabels={item.brand_names}
            onChange={(values) => setEquipmentForm((prev) => ({ ...prev, brand_ids: values }))}
            loadOptions={async (q) => (await apiClient.listBrands(q)).items}
            placeholder="Select brands"
            onAddNew={isDropdownFrozen("brands") ? undefined : (label) => apiClient.createBrand(label)}
          />
          <div>
            <label className="mb-1 block text-sm text-muted-foreground">Model</label>
            <Input value={equipmentForm.model_number} onChange={(e) => setEquipmentForm((prev) => ({ ...prev, model_number: e.target.value }))} />
          </div>
          <div>
            <label className="mb-1 block text-sm text-muted-foreground">Serial</label>
            <Input value={equipmentForm.serial_number} onChange={(e) => setEquipmentForm((prev) => ({ ...prev, serial_number: e.target.value }))} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-sm text-muted-foreground">Remote Control Qty</label>
              <Input type="number" min={0} value={equipmentForm.remote_control_qty} onChange={(e) => setEquipmentForm((prev) => ({ ...prev, remote_control_qty: Number(e.target.value || "0") }))} />
            </div>
            <div>
              <label className="mb-1 block text-sm text-muted-foreground">Cable Qty</label>
              <Input type="number" min={0} value={equipmentForm.cable_qty} onChange={(e) => setEquipmentForm((prev) => ({ ...prev, cable_qty: Number(e.target.value || "0") }))} />
            </div>
            <div>
              <label className="mb-1 block text-sm text-muted-foreground">Cord Qty</label>
              <Input type="number" min={0} value={equipmentForm.cord_qty} onChange={(e) => setEquipmentForm((prev) => ({ ...prev, cord_qty: Number(e.target.value || "0") }))} />
            </div>
            <div>
              <label className="mb-1 block text-sm text-muted-foreground">DVD/VHS Qty</label>
              <Input type="number" min={0} value={equipmentForm.dvd_vhs_qty} onChange={(e) => setEquipmentForm((prev) => ({ ...prev, dvd_vhs_qty: Number(e.target.value || "0") }))} />
            </div>
            <div>
              <label className="mb-1 block text-sm text-muted-foreground">Album/CD/Cassette Qty</label>
              <Input type="number" min={0} value={equipmentForm.album_cd_cassette_qty} onChange={(e) => setEquipmentForm((prev) => ({ ...prev, album_cd_cassette_qty: Number(e.target.value || "0") }))} />
            </div>
            <div>
              <label className="mb-1 block text-sm text-muted-foreground">Others</label>
              <Input value={equipmentForm.other_remarks} onChange={(e) => setEquipmentForm((prev) => ({ ...prev, other_remarks: e.target.value }))} />
            </div>
          </div>
            </>
          ) : null}
          <div className="flex gap-2">
            <Button size="sm" onClick={canEdit ? saveEquipment : canUpdateStatus ? saveStatusAndLocationOnly : saveLocationOnly} disabled={savingSection === "equipment"}>{savingSection === "equipment" ? "Saving..." : "Save"}</Button>
            <Button size="sm" variant="outline" onClick={cancelEditing} disabled={savingSection === "equipment"}>Cancel</Button>
          </div>
        </div>
      ) : (
        <>
          {detailRow("Status", item.status_name ?? "-")}
          {detailRow("Job Type", item.job_type_name ?? "-")}
          {detailRow("Location", formatLocationValue(item.location_id, item.location_shelf, item.location_floor))}
          {item.original_job_id
            ? detailRowContent(
                "Original Job",
                <Link
                  className="text-primary underline underline-offset-2"
                  to={`/work-orders/${item.original_job_id}${location.search || ""}`}
                >
                  #{item.original_job_id}
                </Link>
              )
            : null}
          {item.warranty_job_ids && item.warranty_job_ids.length > 0
            ? detailRowContent(
                "Warranty Jobs",
                <div className="flex flex-wrap items-center gap-2">
                  {item.warranty_job_ids.map((jobID) => (
                    <Link key={jobID} className="text-primary underline underline-offset-2" to={`/work-orders/${jobID}${location.search || ""}`}>
                      #{jobID}
                    </Link>
                  ))}
                </div>
              )
            : null}
          {detailRow("Item", item.item_name ?? "-")}
          {detailRow("Brands", item.brand_names.join(", ") || "-")}
          {detailRow("Model", item.model_number ?? "-")}
          {detailRow("Serial", item.serial_number ?? "-")}
          {detailRow("Remote Control", String(item.remote_control_qty))}
          {detailRow("Cable", String(item.cable_qty))}
          {detailRow("Cord", String(item.cord_qty))}
          {detailRow("DVD/VHS", String(item.dvd_vhs_qty ?? 0))}
          {detailRow("Album/CD/Cassette", String(item.album_cd_cassette_qty))}
          {detailRow("Other Remarks", item.other_remarks ?? "-")}
        </>
      )}
    </article>
  );

  const repairLogEditor = (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">{editingRepairLogID !== null ? "Edit Repair Log" : "Add Repair Log"}</h3>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="min-w-0">
          <label className="mb-1 block text-sm text-muted-foreground">Repair Date</label>
          <Input
            type="date"
            className="w-full min-w-0 [-webkit-appearance:none] appearance-none text-left [&::-webkit-date-and-time-value]:text-left"
            value={repairLogForm.repair_date}
            onChange={(e) => setRepairLogForm((prev) => ({ ...prev, repair_date: e.target.value }))}
          />
        </div>
        <div className="min-w-0">
          <label className="mb-1 block text-sm text-muted-foreground">Hours Used</label>
          <Input
            type="text"
            inputMode="decimal"
            value={repairLogForm.hours_used}
            onChange={(e) => setRepairLogForm((prev) => ({ ...prev, hours_used: e.target.value }))}
          />
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block text-sm text-muted-foreground">Details</label>
          <AIMarkdownEditor
            markdown={repairLogForm.details}
            contentEditableClassName={workNotesEditorContentClassName}
            onChange={handleRepairLogDetailsChange}
            plugins={workNotesEditorPlugins}
            onGenerate={(prompt) => proofreadMarkdown("repair_log", prompt, repairLogForm.details)}
            replaceOnGenerate
            onDirectGenerate={() => generateMarkdown("repair_log", "Directly generate a clear, well-formatted repair-log details entry for this work order from the available context. Do not invent repairs or facts. Do not ask questions. Output markdown only.", repairLogForm.details)}
          />
        </div>
        <div className="flex gap-2 md:col-span-2">
          <Button onClick={saveRepairLog} disabled={savingRepairLog}>
            {savingRepairLog ? "Saving..." : editingRepairLogID !== null ? "Save Changes" : "Save Repair Log"}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              cleanupAllTempMarkdownImages(repairLogForm.details);
              setRepairLogModalOpen(false);
              setEditingRepairLogID(null);
            }}
            disabled={savingRepairLog}
          >
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );

  const registeredLayoutBlocks: Partial<Record<WorkOrderLayoutBlockID, ReactNode>> = {};
  // Reload the job photo strip whenever the job text or its repair logs change.
  const jobPhotosRefreshKey = [
    item.updated_at ?? "",
    ...repairLogs.map((log) => `${log.repair_log_id}:${log.updated_at ?? ""}`)
  ].join("|");

  const registerLayoutBlock = (id: WorkOrderLayoutBlockID, node: ReactNode) => {
    registeredLayoutBlocks[id] = node;
    return null;
  };
  const renderLayoutColumn = (column: "left" | "right") => (
    <div className="min-w-0 space-y-4">
      {workOrderLayout.blocks
        .filter((block) => block.column === column)
        .map((block) => registeredLayoutBlocks[block.id] ? <div key={block.id}>{registeredLayoutBlocks[block.id]}</div> : null)}
    </div>
  );
  const renderWorkOrderLayout = () => (
    <>
      {/* Switch on the portal column width (shrinks beside docked Management), not the viewport. */}
      <div data-testid="wo-layout-mobile" className={cn("min-w-0 space-y-4", workOrderTwoColumn && "hidden")}>
        {workOrderLayout.mobileOrder.map((blockID) =>
          registeredLayoutBlocks[blockID] ? <div key={blockID}>{registeredLayoutBlocks[blockID]}</div> : null
        )}
      </div>
      <div
        data-testid="wo-layout-desktop"
        className={cn(
          "gap-4 items-start min-w-0 grid-cols-[minmax(0,var(--wo-left))_minmax(0,var(--wo-right))]",
          workOrderTwoColumn ? "grid" : "hidden"
        )}
        style={{
          "--wo-left": `${workOrderLayout.leftWidth}fr`,
          "--wo-right": `${workOrderLayout.rightWidth}fr`
        } as CSSProperties}
      >
        {renderLayoutColumn("left")}
        {renderLayoutColumn("right")}
      </div>
    </>
  );

  return (
    <section className="min-w-0 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Work Order #{item.reference_id}</h1>
          <p className="text-sm text-muted-foreground">Created {formatDateTime(item.created_at)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge className={statusClass(item.status_group)}>{item.status_name ?? "Unknown"}</Badge>
          {canAdminDeleteJob && (
            <Button
              className="h-auto whitespace-normal py-2 text-center leading-tight"
              variant="outline"
              onClick={() => void createWarrantyWorkOrder()}
              disabled={creatingWarranty}
            >
              {creatingWarranty ? "Creating Warranty..." : "Create Warranty"}
            </Button>
          )}
          {canViewSensitive && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button className="h-auto whitespace-normal py-2 text-center leading-tight" variant="outline" disabled={sendingCustomerEmail !== null || openingCustomerEmail !== null}>
                  <Mail className="mr-2 h-4 w-4" />
                  {sendingCustomerEmail ? "Sending..." : openingCustomerEmail ? "Loading..." : "Email Customer"}
                  <ChevronDown className="ml-2 h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => void openCustomerEmailPreview("job_started")}>Job Started Email</DropdownMenuItem>
                <DropdownMenuItem onClick={() => void openCustomerEmailPreview("job_completed")}>Job Completed Email</DropdownMenuItem>
                {/* Placement per Justin: under the Email Customer list, after a separator, so it reads as a
                    second action (open Management's Customer Email Drafts with this job) rather than a template. */}
                {EMAIL_DRAFT_FEATURES_ENABLED && canDraftEmail && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={openEmailDrafts}>Draft email</DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {canViewSensitive && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button className="h-auto whitespace-normal py-2 text-center leading-tight" variant="outline">
                  Create PDF
                  <ChevronDown className="ml-2 h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => generateDropOffFormPdf(item)}>Create Drop Off Form</DropdownMenuItem>
                <DropdownMenuItem onClick={() => void openCreatePickupFlow()}>Create Pick Up Form</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button variant="outline" asChild>
            <Link to={backToWorkOrders}>Back</Link>
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button className="h-auto whitespace-normal py-2 text-center leading-tight" variant="outline">
                <Share2 className="mr-2 h-4 w-4" />
                Share
                <ChevronDown className="ml-2 h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={shareWhatsApp}>WhatsApp</DropdownMenuItem>
              <DropdownMenuItem onClick={shareEmail}>Email</DropdownMenuItem>
              {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
                <DropdownMenuItem onClick={() => void shareMore()}>More…</DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => void copyShareLink()}>Copy link</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {sectionError && <p className="text-sm text-destructive">{sectionError}</p>}

      {canViewSensitive && (
        <Dialog
          open={customerEmailDialogOpen}
          onOpenChange={(open) => {
            if (!open && sendingCustomerEmail === null) {
              setCustomerEmailDraft(null);
            }
            setCustomerEmailDialogOpen(open);
          }}
        >
          <DialogContent
            className="flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 outline-none focus:outline-none sm:h-[92vh] sm:max-h-[92vh] sm:w-[92vw] sm:max-w-[1280px] sm:rounded-lg"
            // Don't pre-select the To address (and pop the phone keyboard) when the dialog opens.
            onOpenAutoFocus={(event) => event.preventDefault()}
            onEscapeKeyDown={(event) => {
              if (sendingCustomerEmail !== null) event.preventDefault();
            }}
          >
            <div className="safe-area-top shrink-0 px-4 pb-2 pt-4 sm:px-6 sm:pt-6">
              <DialogTitle className="text-lg font-semibold">
                {customerEmailDraft?.template === "job_completed" ? "Job Completed Email" : "Job Started Email"}
              </DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">
                Review and edit the email before sending it to the customer.
              </DialogDescription>
            </div>
            {customerEmailDraft && (
              <>
                <div className="flex min-h-0 flex-1">
                  <div className="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto px-4 py-2 sm:px-6">
                    <div>
                      <label htmlFor="customer-email-to" className="mb-1 block text-sm text-muted-foreground">To</label>
                      <Input
                        id="customer-email-to"
                        type="email"
                        inputMode="email"
                        value={customerEmailDraft.to}
                        onChange={(event) => setCustomerEmailDraft((prev) => prev ? { ...prev, to: event.target.value } : prev)}
                      />
                    </div>
                    <div>
                      <label htmlFor="customer-email-subject" className="mb-1 block text-sm text-muted-foreground">Subject</label>
                      <Input
                        id="customer-email-subject"
                        value={customerEmailDraft.subject}
                        onChange={(event) => setCustomerEmailDraft((prev) => prev ? { ...prev, subject: event.target.value } : prev)}
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="text-sm text-muted-foreground">Message</span>
                        {selectedEmailPhotoIds.length > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                            <Paperclip className="h-3 w-3" />
                            Attached: {selectedEmailPhotoIds.length}
                          </span>
                        )}
                      </div>
                      <Suspense fallback={<div className="h-[50vh] min-h-[280px] rounded-md border border-input bg-white px-3 py-2 text-sm text-muted-foreground">Loading editor...</div>}>
                        {/* Default height fills the dialog (92vh minus header, To/Subject and footer); drag the corner to resize. */}
                        <EmailRichTextEditor
                          className="h-[max(280px,calc(100dvh-330px))] sm:h-[max(280px,calc(92vh-340px))]"
                          value={customerEmailDraft.bodyHtml}
                          disabled={sendingCustomerEmail !== null}
                          onChange={(html) => setCustomerEmailDraft((prev) => prev ? { ...prev, bodyHtml: html } : prev)}
                        />
                      </Suspense>
                    </div>
                    {!wideEmailLayout && (
                      <div className="pb-2">
                        <EmailPhotoPanel layout="stacked" {...emailPhotoPanelProps} />
                      </div>
                    )}
                  </div>
                  {wideEmailLayout && <EmailPhotoPanel layout="side" {...emailPhotoPanelProps} />}
                </div>
                <div className="safe-area-bottom flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-4 pb-4 pt-3 sm:px-6">
                  {emailPhotoSummary.blockedReason && !emailPhotosLoading && (
                    <p role="alert" className="mr-auto min-w-0 flex-1 basis-60 text-sm text-destructive">{emailPhotoSummary.blockedReason}</p>
                  )}
                  <Button
                    variant="outline"
                    onClick={() => {
                      setCustomerEmailDialogOpen(false);
                      setCustomerEmailDraft(null);
                    }}
                    disabled={sendingCustomerEmail !== null}
                  >
                    Cancel
                  </Button>
                  <Button
                    onClick={() => void sendCustomerEmail()}
                    disabled={sendingCustomerEmail !== null || (emailPhotoSummary.blockedReason !== null && !emailPhotosLoading)}
                    title={emailPhotoSummary.blockedReason ?? undefined}
                  >
                    {sendingCustomerEmail ? (selectedEmailPhotoIds.length > 0 ? "Sending with photos..." : "Sending...") : "Send Email"}
                  </Button>
                </div>
              </>
            )}
          </DialogContent>
        </Dialog>
      )}

      {canViewSensitive && canUpdateStatus && (
        <Dialog
          open={pickupStatusDialogOpen}
          onOpenChange={(open) => {
            if (creatingPickupForm) return;
            setPickupStatusDialogOpen(open);
          }}
        >
          <DialogContent className="max-w-lg">
            <DialogTitle className="text-lg font-semibold">Mark Job Status?</DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              Would you like to update the job status before creating the pickup form?
            </DialogDescription>
            <div className="mt-3 space-y-3">
              <SingleSearchableDropdown
                label="Status"
                value={pickupOtherStatusID}
                valueLabel={pickupOtherStatusLabel || undefined}
                onChange={(value) => {
                  setPickupOtherStatusID(value);
                  setPickupOtherStatusLabel("");
                }}
                loadOptions={async (q) => (await apiClient.listWorkOrderStatuses(q)).items}
                placeholder="Choose status"
              />
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="outline" onClick={createPickupFormWithoutStatusUpdate} disabled={creatingPickupForm}>
                  Create Without Updating
                </Button>
                <Button onClick={() => void createPickupFormWithStatusUpdate()} disabled={creatingPickupForm}>
                  Update Status & Create
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}

      <div className="min-w-0">
        <div className="contents">
          {canViewSensitive && registerLayoutBlock("ai_summary", (
            <article className="rounded-lg border border-border bg-white p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-semibold">AI Summary</h2>
                </div>
                <Button size="sm" variant="outline" onClick={() => void generateAISummary()} disabled={aiSummaryLoading}>
                  {aiSummaryLoading ? "Generating..." : aiSummary ? "Refresh" : "Generate"}
                </Button>
              </div>
              {aiSummaryError && <p className="text-sm text-destructive">{aiSummaryError}</p>}
              {!aiSummaryError && aiSummaryLoading && !aiSummary && (
                <p className="text-sm text-muted-foreground">Generating summary...</p>
              )}
              {aiSummary ? (
                <div className="space-y-2">
                  {markdownBlock(aiSummary, openFullscreenImage)}
                </div>
              ) : null}
            </article>
          ))}

          {registerLayoutBlock("work_notes", (
          <article className="rounded-lg border border-border bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Work Notes</h2>
              {canEdit && editingSection !== "work_notes" && <Button variant="outline" size="sm" onClick={() => setEditingSection("work_notes")}>Edit</Button>}
            </div>

            {editingSection === "work_notes" ? (
              <div className="space-y-3">
                <MultiSearchableDropdown
                  label="Technicians"
                  values={workNotesForm.worker_ids}
                  valueLabels={item.worker_names}
                  onChange={(values) => setWorkNotesForm((prev) => ({ ...prev, worker_ids: values }))}
                  loadOptions={async (q) => (await apiClient.listWorkers(q)).items}
                  placeholder="Select technicians"
                  onAddNew={isDropdownFrozen("workers") ? undefined : (label) => apiClient.createWorker(label)}
                />
                <div>
                  <label className="mb-1 block text-sm text-muted-foreground">Problem Description</label>
                  <AIMarkdownEditor
                    markdown={workNotesForm.problem_description}
                    contentEditableClassName={workNotesEditorContentClassName}
                    onChange={handleProblemDescriptionChange}
                    plugins={workNotesEditorPlugins}
                    onGenerate={(prompt) => proofreadMarkdown("problem_description", prompt, workNotesForm.problem_description)}
                    replaceOnGenerate
                    onDirectGenerate={() => generateMarkdown("problem_description", "Directly generate a clear, well-formatted Problem Description for this work order from the available context. Do not invent repairs or facts. Do not ask questions. Output markdown only.", workNotesForm.problem_description)}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm text-muted-foreground">Work Done</label>
                  <AIMarkdownEditor
                    markdown={workNotesForm.work_done}
                    contentEditableClassName={workNotesEditorContentClassName}
                    onChange={handleWorkDoneChange}
                    plugins={workNotesEditorPlugins}
                    onGenerate={(prompt) => proofreadMarkdown("work_done", prompt, workNotesForm.work_done)}
                    replaceOnGenerate
                    onDirectGenerate={directlyGenerateWorkDone}
                  />
                </div>
                <div className="flex gap-2">
                  <Button size="sm" onClick={saveWorkNotes} disabled={savingSection === "work_notes"}>{savingSection === "work_notes" ? "Saving..." : "Save"}</Button>
                  <Button size="sm" variant="outline" onClick={cancelEditing} disabled={savingSection === "work_notes"}>Cancel</Button>
                </div>
              </div>
            ) : (
              <>
                {detailRow("Technicians", item.worker_names.join(", ") || "-")}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm text-muted-foreground">Problem Description</p>
                    <Button size="sm" variant="outline" onClick={() => void copyProblemDescription()}>
                      <Copy className="mr-1 h-4 w-4" />
                      Copy
                    </Button>
                  </div>
                  {markdownBlock(item.problem_description, openFullscreenImage)}
                </div>
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">Work Done</p>
                  {markdownBlock(item.work_done, openFullscreenImage)}
                </div>
                {detailRow("Updated", formatDateTime(item.updated_at))}
              </>
            )}
          </article>
          ))}

          {canViewSensitive && (
          <>
          {registerLayoutBlock("payment_breakdown", (
          <article className="rounded-lg border border-border bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Payment Breakdown</h2>
              <div className="flex flex-wrap gap-2">
                {canEdit && (
                  <Button variant="outline" size="sm" onClick={openCreateLineItemModal}>
                    New Parts Item
                  </Button>
                )}
                {canEdit && editingSection !== "totals" && (
                  <Button variant="outline" size="sm" onClick={() => setEditingSection("totals")}>Edit Payment</Button>
                )}
              </div>
            </div>

            {canEdit && (
              <BillingProfilePicker
                equipmentName={item.item_name}
                onPick={openProfileLineItemModal}
                disabled={savingSection === "line_items"}
              />
            )}

            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">Parts Items</p>
              <div className="overflow-x-auto">
                <Table className="min-w-[640px]">
                  <thead>
                    <tr>
                      <Th>Parts Item</Th>
                      <Th className="w-[140px]">Unit Price</Th>
                      <Th className="w-[140px]">Qty</Th>
                      <Th className="w-[180px]">Subtotal</Th>
                      {canEdit && <Th className="w-[70px]" />}
                    </tr>
                  </thead>
                  <tbody>
                    {lineItemsForm.length === 0 && (
                      <tr>
                        <Td colSpan={canEdit ? 5 : 4}>No parts items.</Td>
                      </tr>
                    )}
                    {lineItemsForm.map((line, index) => (
                      <tr key={line.line_item_id ?? `line-${index}`}>
                        <Td>{line.item_name.trim() || "-"}</Td>
                        <Td>{line.unit_price.trim() ? formatCurrency(parseOptionalNumber(line.unit_price)) : "-"}</Td>
                        <Td>{line.quantity_text.trim() || "-"}</Td>
                        <Td>
                          {line.line_total_text.trim()
                            ? (parseLooseNumber(line.line_total_text) === null
                              ? line.line_total_text
                              : formatCurrency(parseLooseNumber(line.line_total_text)))
                            : "-"}
                        </Td>
                        {canEdit && (
                          <Td>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-lg font-bold text-slate-500 hover:bg-slate-100">⋮</Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onClick={() => openEditLineItemModal(line, index)}>Edit</DropdownMenuItem>
                                <DropdownMenuItem onClick={() => void deleteLineItem(index)}>Delete</DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </Td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            </div>

            {canEdit && (
              <Dialog open={lineItemModalOpen} onOpenChange={setLineItemModalOpen}>
                <DialogContent className="max-w-lg">
                  <DialogTitle className="text-lg font-semibold">{lineItemModalMode === "edit" ? "Edit Parts Item" : "New Parts Item"}</DialogTitle>
                  <DialogDescription className="text-sm text-muted-foreground">
                    {lineItemFromProfile
                      ? "Review the suggested item, then confirm its unit price and quantity before saving."
                      : "Update fields below and save to apply changes to this work order."}
                  </DialogDescription>
                  <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <SingleSearchableDropdown
                        label="Parts Item"
                        value={null}
                        valueLabel={lineItemDraft.item_name || undefined}
                        onChange={(value) => {
                          if (value === null) {
                            setLineItemDraft((prev) => ({ ...prev, item_name: "" }));
                            return;
                          }
                          const selected = partsItemPresetOptions.find((option) => option.id === value);
                          if (!selected) return;
                          setLineItemDraft((prev) => ({ ...prev, item_name: selected.label }));
                        }}
                        loadOptions={loadPartsItemPresetOptions}
                        placeholder="Select parts item"
                        onAddNew={
                          isDropdownFrozen("parts_item_presets")
                            ? undefined
                            : async (label) => {
                              const created = await apiClient.createPartsItemPreset(label);
                              setPartsItemPresetOptions((prev) =>
                                prev.some((option) => option.id === created.id) ? prev : [...prev, created]
                              );
                              setLineItemDraft((prev) => ({ ...prev, item_name: created.label }));
                              return created;
                            }
                        }
                        onAddOther={(value) => setLineItemDraft((prev) => ({ ...prev, item_name: value }))}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm text-muted-foreground">Unit Price</label>
                      <Input
                        type="text"
                        inputMode="decimal"
                        value={lineItemDraft.unit_price}
                        onChange={(e) =>
                          setLineItemDraft((prev) =>
                            applyCalculatedLineSubtotal({ ...prev, unit_price: sanitizeDecimalInput(e.target.value) })
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm text-muted-foreground">Qty</label>
                      <Input
                        type="text"
                        inputMode="decimal"
                        value={lineItemDraft.quantity_text}
                        onChange={(e) =>
                          setLineItemDraft((prev) =>
                            applyCalculatedLineSubtotal({ ...prev, quantity_text: sanitizeDecimalInput(e.target.value) })
                          )
                        }
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-sm text-muted-foreground">Subtotal (auto-calculated)</label>
                      <Input value={lineItemDraft.line_total_text} readOnly disabled />
                    </div>
                    <div className="sm:col-span-2 flex flex-wrap justify-end gap-2">
                      <Button variant="outline" onClick={() => setLineItemModalOpen(false)} disabled={savingSection === "line_items"}>Cancel</Button>
                      <Button onClick={() => void saveLineItemFromModal()} disabled={savingSection === "line_items" || (lineItemFromProfile && ((parseDecimalInput(lineItemDraft.unit_price) ?? -1) < 0 || (parseDecimalInput(lineItemDraft.quantity_text) ?? 0) <= 0))}>
                        {savingSection === "line_items" ? "Saving..." : lineItemModalMode === "edit" ? "Save Changes" : "Add Parts Item"}
                      </Button>
                    </div>
                  </div>
                </DialogContent>
              </Dialog>
            )}

            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">Payment</p>
              {editingSection === "totals" ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <SingleSearchableDropdown
                      label="Assessment fee / Deposit Payment Method"
                      value={workNotesForm.payment_method_ids[0] ?? null}
                      valueLabel={item.payment_method_names[0] ?? undefined}
                      onChange={(value) => { void handleDepositPaymentMethodChange(value); }}
                      loadOptions={loadPaymentMethodOptions}
                      placeholder="Select assessment fee / deposit payment method"
                      onAddNew={isDropdownFrozen("payment_methods") ? undefined : (label) => apiClient.createPaymentMethod(label)}
                    />
                    <SingleSearchableDropdown
                      label="Final Payment Method"
                      value={workNotesForm.payment_method_ids[1] ?? null}
                      valueLabel={item.payment_method_names[1] ?? undefined}
                      onChange={(value) => { void handleFinalPaymentMethodChange(value); }}
                      loadOptions={loadPaymentMethodOptions}
                      placeholder="Select final payment method"
                      onAddNew={isDropdownFrozen("payment_methods") ? undefined : (label) => apiClient.createPaymentMethod(label)}
                    />
                    <div>
                      <label className="mb-1 block text-sm text-muted-foreground">Parts (from line totals)</label>
                      <Input value={totalsForm.parts_total} disabled />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm text-muted-foreground">Delivery</label>
                      <Input value={totalsForm.delivery_total} onChange={(e) => setTotalsForm((prev) => ({ ...prev, delivery_total: e.target.value }))} />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm text-muted-foreground">Labour</label>
                      <Input value={totalsForm.labour_total} onChange={(e) => setTotalsForm((prev) => ({ ...prev, labour_total: e.target.value }))} />
                    </div>
                    {canEditDiscount && <div className="space-y-2">
                      <label className="block text-sm text-muted-foreground" htmlFor="labour-discount-type">Labour discount</label>
                      <div className="flex gap-2">
                        <select id="labour-discount-type" className="rounded border p-2" value={discountType} onChange={(e) => setDiscountType(e.target.value as typeof discountType)}><option value="">None</option><option value="percent">%</option><option value="amount">$</option></select>
                        {discountType && <Input aria-label="Labour discount value" type="number" min="0" max={discountType === "percent" ? 100 : item.labour_total ?? 0} step="0.01" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} />}
                      </div>
                      <Button size="sm" onClick={saveDiscount} disabled={savingDiscount}>{savingDiscount ? "Saving..." : "Save discount"}</Button>
                      {discountHistoryList}
                    </div>}
                    <div>
                      <label className="mb-1 block text-sm text-muted-foreground">Subtotal</label>
                      <Input value={formatCurrency(editSubtotal)} disabled />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm text-muted-foreground">HST (13%)</label>
                      <Input value={formatCurrency(editTax)} disabled />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm text-muted-foreground">Total</label>
                      <Input value={formatCurrency(editTotal)} disabled />
                    </div>
                    <div>
                      <label className="mb-1 block text-sm text-muted-foreground">Assessment fee / Deposit</label>
                      <Input
                        value={totalsForm.deposit}
                        className={cn(fieldErrors.deposit && "border-destructive focus-visible:ring-destructive")}
                        onChange={(e) => {
                          setTotalsForm((prev) => ({ ...prev, deposit: e.target.value }));
                          setFieldErrors((prev) => ({ ...prev, deposit: undefined }));
                        }}
                      />
                      {fieldErrors.deposit && <p className="mt-1 text-xs text-destructive">{fieldErrors.deposit}</p>}
                    </div>
                    <div>
                      <label className="mb-1 block text-sm text-muted-foreground">Total Payable</label>
                      <Input value={formatCurrency(editTotalPayable)} disabled />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={saveTotals} disabled={savingSection === "totals"}>{savingSection === "totals" ? "Saving..." : "Save"}</Button>
                    <Button size="sm" variant="outline" onClick={cancelEditing} disabled={savingSection === "totals"}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <>
                  {detailRow("Assessment fee / Deposit Payment Method", item.payment_method_names[0] ?? "-")}
                  {detailRow("Final Payment Method", item.payment_method_names[1] ?? "-")}
                  {detailRow("Parts", formatCurrency(item.parts_total))}
                  {detailRow("Delivery", formatCurrency(item.delivery_total))}
                  {detailRow("Labour", formatCurrency(item.labour_total))}
                  {item.labour_discount_type && <>{detailRow(`Labour discount (${discountLabel(item.labour_discount_type, item.labour_discount_value)})`, `-${formatCurrency(viewTotals.labourDiscount)}`)}{detailRow("Labour (net)", formatCurrency(viewTotals.netLabour))}</>}
                  {discountHistoryList}
                  {detailRow("Subtotal", formatCurrency(viewSubtotal))}
                  {detailRow("HST (13%)", formatCurrency(viewTax))}
                  {detailRow("Total", formatCurrency(viewTotal))}
                  {detailRow("Assessment fee / Deposit", formatCurrency(item.deposit))}
                  {detailRow("Total Payable", formatCurrency(viewTotalPayable))}
                </>
              )}
            </div>
          </article>
          ))}
          </>
          )}

          {(canReadRepairLogs || canCreateRepairLogs) && (
            registerLayoutBlock("repair_logs", (
            <article className="min-w-0 rounded-lg border border-border bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">Repair Logs</h2>
                <div className="flex flex-wrap items-center gap-2">
                  {loadingExtras && <span className="text-xs text-muted-foreground">Loading...</span>}
                  {canUpdateStatus &&
                    item.status_group !== "completed" && (
                    <Button size="sm" variant="outline" className="h-10 md:h-8" onClick={completeJob} disabled={completingJob}>
                      {completingJob ? "Completing..." : "Complete Job"}
                    </Button>
                    )}
                  {canCreateRepairLogs && (
                    <Button size="sm" className="h-10 md:h-8" onClick={openCreateRepairLogModal}>
                      Add Repair Log
                    </Button>
                  )}
                </div>
              </div>

              <JobPhotosCard
                referenceId={parsedReferenceId}
                canView={canViewSensitive}
                canAdd={canCreateRepairLogs}
                refreshKey={jobPhotosRefreshKey}
                onPhotosSaved={() => loadExtras(parsedReferenceId)}
              />

              {canCreateRepairLogs && repairLogModalOpen && editingRepairLogID === null && (
                <div className="border-t border-border pt-3">{repairLogEditor}</div>
              )}

              {canReadRepairLogs && (
                <div className="relative space-y-4 pl-6">
                  <div className="absolute bottom-0 left-[11px] top-0 w-px bg-border" />
                  {repairLogs.length === 0 && <p className="text-sm text-muted-foreground">No repair logs yet.</p>}
                  {repairLogs.map((log) => (
                    <div key={log.repair_log_id} className="relative">
                      <div className="absolute -left-[19px] top-5 h-4 w-4 rounded-full border-2 border-white bg-primary shadow" />
                      {repairLogModalOpen && editingRepairLogID === log.repair_log_id ? (
                        <div className="rounded-lg border border-border p-3">{repairLogEditor}</div>
                      ) : (
                        <div className="rounded-lg p-2">
                          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-medium">{formatDateTime(log.repair_date)}</p>
                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                              <Badge className="bg-slate-100 text-slate-700">{`${log.hours_used} ${Number(log.hours_used) === 1 ? "hr" : "hrs"}`}</Badge>
                              <span>{log.created_by_name ?? log.created_by_user_id}</span>
                              {(canUpdateRepairLogs || canDeleteRepairLogs) && (
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button variant="ghost" size="sm" className="h-10 w-10 md:h-7 md:w-7 p-0 text-lg font-bold text-slate-500 hover:bg-slate-100">⋮</Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end">
                                    {canUpdateRepairLogs && (
                                      <DropdownMenuItem onClick={() => openEditRepairLogModal(log)}>Edit</DropdownMenuItem>
                                    )}
                                    {canDeleteRepairLogs && (
                                      <DropdownMenuItem onClick={() => setRepairLogDeleteTarget(log)}>Delete</DropdownMenuItem>
                                    )}
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              )}
                            </div>
                          </div>
                          <div className="text-sm leading-6 min-w-0 break-words [overflow-wrap:anywhere]">{markdownPlain(log.details, openFullscreenImage)}</div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </article>
            ))
          )}

          {(canReadPartsRequests || canCreatePartsRequests) && (
            registerLayoutBlock("parts_order", (
            <article className="min-w-0 rounded-lg border border-border bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">Parts Purchase Requests</h2>
                <div className="flex flex-wrap items-center gap-2">
                  {loadingExtras && <span className="text-xs text-muted-foreground">Loading...</span>}
                  {canCreatePartsRequests && (
                    <Button size="sm" className="h-auto whitespace-normal py-2 text-center leading-tight" onClick={openCreatePartsRequestModal}>
                      Add Parts Request
                    </Button>
                  )}
                </div>
              </div>

              {(canCreatePartsRequests || canUpdatePartsRequests) && (
                <Dialog open={partsRequestModalOpen} onOpenChange={setPartsRequestModalOpen}>
                  <DialogContent className="max-w-2xl">
                    <DialogTitle className="text-lg font-semibold">
                      {editingPartsRequestID !== null ? "Edit Parts Purchase Request" : "Create Parts Purchase Request"}
                    </DialogTitle>
                    <DialogDescription className="text-sm text-muted-foreground">
                      Fill details for parts procurement.
                    </DialogDescription>
                    <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-sm text-muted-foreground">Item Name</label>
                        <Input
                          value={partsRequestForm.item_name}
                          onChange={(e) => setPartsRequestForm((prev) => ({ ...prev, item_name: e.target.value }))}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-sm text-muted-foreground">Quantity</label>
                        <Input
                          type="number"
                          min={1}
                          value={partsRequestForm.quantity}
                          onChange={(e) => setPartsRequestForm((prev) => ({ ...prev, quantity: e.target.value }))}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-sm text-muted-foreground">Source</label>
                        <select
                          className="flex h-10 w-full rounded-md border border-input bg-white px-3 py-2 text-sm"
                          value={partsRequestForm.source}
                          onChange={(e) => setPartsRequestForm((prev) => ({ ...prev, source: e.target.value as "online" | "supplier" }))}
                        >
                          <option value="online">Online</option>
                          <option value="supplier">Supplier</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-sm text-muted-foreground">Source URL</label>
                        <Input
                          value={partsRequestForm.source_url}
                          onChange={(e) => setPartsRequestForm((prev) => ({ ...prev, source_url: e.target.value }))}
                          placeholder="https://..."
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-sm text-muted-foreground">Total Price</label>
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={partsRequestForm.total_price}
                          onChange={(e) => setPartsRequestForm((prev) => ({ ...prev, total_price: e.target.value }))}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-sm text-muted-foreground">Actual paid (CAD)</label>
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={partsRequestForm.actual_paid_total}
                          onChange={(e) => setPartsRequestForm((prev) => ({ ...prev, actual_paid_total: e.target.value }))}
                        />
                      </div>
                      <div className="md:col-span-2 flex justify-end gap-2">
                        <Button
                          variant="outline"
                          onClick={() => {
                            setPartsRequestModalOpen(false);
                            setEditingPartsRequestID(null);
                            setEditingPartsRequestStatus(null);
      setEditingPartsRequestUpdatedAt(null);
                          }}
                          disabled={savingPartsRequest}
                        >
                          Cancel
                        </Button>
                        {editingPartsRequestID === null ? (
                          <>
                            <Button variant="outline" onClick={() => savePartsRequest("draft")} disabled={savingPartsRequest}>
                              {savingPartsRequest ? "Saving..." : "Save Draft"}
                            </Button>
                            <Button onClick={() => savePartsRequest("waiting_approval")} disabled={savingPartsRequest}>
                              {savingPartsRequest ? "Saving..." : "Submit"}
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button onClick={() => savePartsRequest("draft")} disabled={savingPartsRequest}>
                              {savingPartsRequest ? "Saving..." : "Save Changes"}
                            </Button>
                            {editingPartsRequestStatus === "draft" && (
                              <Button onClick={() => savePartsRequest("waiting_approval")} disabled={savingPartsRequest}>
                                {savingPartsRequest ? "Saving..." : "Submit"}
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </DialogContent>
                </Dialog>
              )}

              {canReadPartsRequests && (
                <div className="overflow-x-auto">
                <Table className="min-w-[900px]">
                  <thead>
                    <tr>
                      <Th className="w-16 whitespace-nowrap">#</Th>
                      <Th>Item</Th>
                      <Th className="w-[90px]">Qty</Th>
                      <Th className="w-[120px]">Source</Th>
                      <Th className="w-[160px]">Status</Th>
                      <Th className="w-[140px]">Total</Th>
                      <Th>URL</Th>
                      <Th className="w-[180px]">User</Th>
                      {(canUpdatePartsRequests || canDeletePartsRequests) && <Th className="w-[70px]" />}
                    </tr>
                  </thead>
                  <tbody>
                    {partsRequests.length === 0 && (
                      <tr>
                        <Td colSpan={(canUpdatePartsRequests || canDeletePartsRequests) ? 9 : 8}>No parts purchase requests yet.</Td>
                      </tr>
                    )}
                    {partsRequests.map((request) => (
                      <tr key={request.parts_purchase_request_id}>
                        <Td className="whitespace-nowrap tabular-nums">#{request.parts_purchase_request_id}</Td>
                        <Td>{request.item_name}</Td>
                        <Td>{request.quantity}</Td>
                        <Td className="capitalize">{request.source}</Td>
                        <Td>
                          <Badge className="capitalize">{request.status.replace("_", " ")}</Badge>
                          <PartsRequestWarnings flags={request.audit_flags} />
                          {partsStatusDate(request) && <span className="ml-2 text-xs text-muted-foreground">{formatDateTime(partsStatusDate(request))}</span>}
                        </Td>
                        <Td>
                          {formatCurrency(request.total_price)}
                          {request.actual_paid_total != null && (
                            <div className="text-xs text-muted-foreground">Actual paid (CAD): {formatCurrency(request.actual_paid_total)}</div>
                          )}
                        </Td>
                        <Td>
                          {request.source_url ? (
                            <a href={request.source_url} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">
                              Open
                            </a>
                          ) : (
                            "-"
                          )}
                        </Td>
                        <Td>{request.created_by_name ?? request.created_by_user_id}</Td>
                        {(canUpdatePartsRequests || canDeletePartsRequests) && (
                          <Td>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-lg font-bold text-slate-500 hover:bg-slate-100">⋮</Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {canUpdatePartsRequests && (
                                  <DropdownMenuItem onClick={() => openEditPartsRequestModal(request)}>Edit</DropdownMenuItem>
                                )}
                                {canDeletePartsRequests && (
                                  <DropdownMenuItem onClick={() => setPartsRequestDeleteTarget(request)}>Delete</DropdownMenuItem>
                                )}
                                {canUpdatePartsRequests && (
                                  <>
                                    {request.status === "waiting_approval" && canApprovePartsRequests && <DropdownMenuItem onClick={() => updatePartsRequestStatus(request, "approved")}>Approve</DropdownMenuItem>}
                                    {request.status === "approved" && <DropdownMenuItem onClick={() => updatePartsRequestStatus(request, "ordered")}>Mark as Ordered</DropdownMenuItem>}
                                    {request.status === "ordered" && <DropdownMenuItem onClick={() => updatePartsRequestStatus(request, "arrived")}>Mark as Arrived</DropdownMenuItem>}
                                    {request.status === "arrived" && <DropdownMenuItem onClick={() => updatePartsRequestStatus(request, "used")}>Mark as Used</DropdownMenuItem>}
                                    {(["draft", "approved", "ordered", "arrived", "used"].includes(request.status) || (request.status === "waiting_approval" && canApprovePartsRequests)) && <DropdownMenuItem onClick={() => updatePartsRequestStatus(request, "cancelled")}>Cancel</DropdownMenuItem>}
                                  </>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </Td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </Table>
                </div>
              )}
              {canReadPartsRequests && <PartsRequestHistory referenceID={parsedReferenceId} requests={partsRequests} />}
            </article>
            ))
          )}
        </div>

        <div className="contents">
          {registerLayoutBlock("equipment", equipmentBlock)}

          {registerLayoutBlock("customer", (
          <aside className="rounded-lg border border-border bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Customer</h2>
              <div className="flex items-center gap-2">
                {editingSection !== "customer" && item.customer.customer_id !== null && item.customer.customer_id > 0 && (
                  <Button variant="outline" size="sm" asChild>
                    <Link to={`/work-orders?customer_id=${item.customer.customer_id}`}>View Jobs</Link>
                  </Button>
                )}
                {canEdit && canViewSensitive && editingSection !== "customer" && <Button variant="outline" size="sm" onClick={() => setEditingSection("customer")}>Edit</Button>}
              </div>
            </div>

            {editingSection === "customer" && canViewSensitive ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-sm text-muted-foreground">First Name</label>
                    <Input value={customerForm.first_name} onChange={(e) => setCustomerForm((prev) => ({ ...prev, first_name: e.target.value }))} />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm text-muted-foreground">Last Name</label>
                    <Input value={customerForm.last_name} onChange={(e) => setCustomerForm((prev) => ({ ...prev, last_name: e.target.value }))} />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-sm text-muted-foreground">Email</label>
                  <Input
                    type="email"
                    className={cn(fieldErrors.email && "border-destructive focus-visible:ring-destructive")}
                    value={customerForm.email}
                    onChange={(e) => {
                      setCustomerForm((prev) => ({ ...prev, email: e.target.value }));
                      setFieldErrors((prev) => ({ ...prev, email: undefined }));
                    }}
                  />
                  {fieldErrors.email && <p className="mt-1 text-xs text-destructive">{fieldErrors.email}</p>}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-sm text-muted-foreground">Home Phone</label>
                    <Input
                      inputMode="tel"
                      placeholder="5551234567"
                      className={cn(fieldErrors.home_phone && "border-destructive focus-visible:ring-destructive")}
                      value={customerForm.home_phone}
                      onChange={(e) => {
                        setCustomerForm((prev) => ({ ...prev, home_phone: phoneDigits(e.target.value) }));
                        setFieldErrors((prev) => ({ ...prev, home_phone: undefined }));
                      }}
                    />
                    {fieldErrors.home_phone && <p className="mt-1 text-xs text-destructive">{fieldErrors.home_phone}</p>}
                  </div>
                  <div>
                    <label className="mb-1 block text-sm text-muted-foreground">Work Phone</label>
                    <Input
                      inputMode="tel"
                      placeholder="5551234567"
                      className={cn(fieldErrors.work_phone && "border-destructive focus-visible:ring-destructive")}
                      value={customerForm.work_phone}
                      onChange={(e) => {
                        setCustomerForm((prev) => ({ ...prev, work_phone: phoneDigits(e.target.value) }));
                        setFieldErrors((prev) => ({ ...prev, work_phone: undefined }));
                      }}
                    />
                    {fieldErrors.work_phone && <p className="mt-1 text-xs text-destructive">{fieldErrors.work_phone}</p>}
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-sm text-muted-foreground">Address</label>
                  <Input value={customerForm.address_line_1} onChange={(e) => setCustomerForm((prev) => ({ ...prev, address_line_1: e.target.value }))} />
                </div>
                <div>
                  <label className="mb-1 block text-sm text-muted-foreground">Address 2</label>
                  <Input value={customerForm.address_line_2} onChange={(e) => setCustomerForm((prev) => ({ ...prev, address_line_2: e.target.value }))} />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-sm text-muted-foreground">Postal Code</label>
                    <Input value={customerForm.postal_code} onChange={(e) => setCustomerForm((prev) => ({ ...prev, postal_code: e.target.value }))} />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm text-muted-foreground">City</label>
                    <Input value={customerForm.city} onChange={(e) => setCustomerForm((prev) => ({ ...prev, city: e.target.value }))} />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm text-muted-foreground">Province</label>
                    <Input value={customerForm.province} onChange={(e) => setCustomerForm((prev) => ({ ...prev, province: e.target.value }))} />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-sm text-muted-foreground">Remark</label>
                  <Input value={customerForm.remark} onChange={(e) => setCustomerForm((prev) => ({ ...prev, remark: e.target.value }))} />
                </div>
                <div className="flex gap-2">
                  <Button size="sm" onClick={saveCustomer} disabled={savingSection === "customer"}>{savingSection === "customer" ? "Saving..." : "Save"}</Button>
                  <Button size="sm" variant="outline" onClick={cancelEditing} disabled={savingSection === "customer"}>Cancel</Button>
                </div>
              </div>
            ) : (
              <>
                {detailRow("Name", fullName(item.customer.first_name, item.customer.last_name))}
                {canViewSensitive && (
                  <>
                    {detailRow("Email", item.customer.email ?? "-")}
                    {detailRow("Home Phone", formatPhoneNumber(item.customer.home_phone) || "-")}
                    {detailRow("Work Phone", formatPhoneNumber(item.customer.work_phone) || "-")}
                    {detailRow("Postal Code", item.customer.postal_code ?? "-")}
                    {detailRow("Remark", item.customer.remark ?? "-")}
                    {detailRow("Address", item.customer.address_line_1 ?? "-")}
                    {detailRow("Address 2", item.customer.address_line_2 ?? "-")}
                    {detailRow("City", item.customer.city ?? "-")}
                    {detailRow("Province", item.customer.province ?? "-")}
                  </>
                )}
              </>
            )}
          </aside>
          ))}

          {registerLayoutBlock("meta", (
          <aside className="rounded-lg border border-border bg-white p-4 space-y-2">
            <h2 className="font-semibold">Meta</h2>
            {detailRow("Created At", formatDateTime(item.created_at))}
            {detailRow("Updated At", formatDateTime(item.updated_at))}
            {detailRow("Status Updated At", formatDateTime(item.status_updated_at))}
            {detailRow("Status", item.status_name ?? "-")}
          </aside>
          ))}
        </div>

        {renderWorkOrderLayout()}
      </div>

      {canAdminDeleteJob && (
        <article className="rounded-lg border border-destructive/30 bg-white p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-destructive">Danger Zone</h2>
              <p className="text-sm text-muted-foreground">Deleting this job is permanent and cannot be undone.</p>
            </div>
            <Button
              variant="outline"
              className="border-destructive text-destructive hover:bg-destructive/10"
              onClick={() => setDeleteWorkOrderOpen(true)}
            >
              Delete Job
            </Button>
          </div>
        </article>
      )}

      <Dialog
        open={fullscreenImage !== null}
        onOpenChange={(open) => {
          if (!open) setFullscreenImage(null);
        }}
      >
        <DialogContent className="max-w-5xl p-3">
          <DialogTitle className="sr-only">Image Preview</DialogTitle>
          <DialogDescription className="sr-only">{fullscreenImage?.alt ?? "Image preview"}</DialogDescription>
          {fullscreenImage ? (
            <div className="flex max-h-[85vh] items-center justify-center overflow-auto rounded-md">
              <img src={fullscreenImage.src} alt={fullscreenImage.alt} className="max-h-[80vh] w-auto max-w-full object-contain" />
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={repairLogDeleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deletingRepairLog) setRepairLogDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete repair log?</AlertDialogTitle>
            <AlertDialogDescription>This action cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingRepairLog}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDeleteRepairLog} disabled={deletingRepairLog}>
              {deletingRepairLog ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={partsRequestDeleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deletingPartsRequest) setPartsRequestDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete parts request?</AlertDialogTitle>
            <AlertDialogDescription>This action cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingPartsRequest}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDeletePartsRequest} disabled={deletingPartsRequest}>
              {deletingPartsRequest ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={deleteWorkOrderOpen}
        onOpenChange={(open) => {
          if (!open && !deletingWorkOrder) setDeleteWorkOrderOpen(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this job?</AlertDialogTitle>
            <AlertDialogDescription>Are you sure? If deleted, it cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingWorkOrder}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDeleteWorkOrder} disabled={deletingWorkOrder}>
              {deletingWorkOrder ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function partsStatusDate(request: PartsPurchaseRequest): string | null {
  switch (request.status) {
    case "approved": return request.approved_at;
    case "ordered": return request.ordered_at;
    case "arrived": return request.arrived_at;
    case "used": return request.used_at;
    case "cancelled": return request.cancelled_at;
    default: return null;
  }
}
