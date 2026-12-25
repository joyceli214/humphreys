import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, FileText, History, PenLine, Sparkles, WandSparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  WORK_ORDER_DRAFT_LABELS,
  fetchWorkOrderDrafts,
  hasIntakeChecklist,
  type WorkOrderDraft,
  type WorkOrderEditorSection
} from "@/lib/work-order-drafts";

export type AIMode = "grammar" | "prompt" | "direct";

type Props = {
  containerRef: RefObject<HTMLDivElement | null>;
  markdown: string;
  section?: WorkOrderEditorSection;
  isNewJob: boolean;
  canProofread: boolean;
  canUseHistory: boolean;
  loading: boolean;
  onAI: (mode: AIMode) => void;
  onDraft: (draft: WorkOrderDraft) => void;
};

function MenuItem({ title, hint, icon: Icon = FileText, ...props }: ComponentProps<typeof DropdownMenu.Item> & {
  title: string;
  hint?: string;
  icon?: typeof FileText;
}) {
  return (
    <DropdownMenu.Item
      className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary data-[disabled]:cursor-default data-[disabled]:text-muted-foreground"
      {...props}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">
        <span className="block font-semibold">{title}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </DropdownMenu.Item>
  );
}

export function AIMarkdownEditorToolbar({ containerRef, markdown, section, isNewJob, canProofread, canUseHistory, loading, onAI, onDraft }: Props) {
  const [aiOpen, setAIOpen] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const [drafts, setDrafts] = useState<WorkOrderDraft[] | null>(null);
  const [bounds, setBounds] = useState({ left: 8, right: window.innerWidth - 8, width: window.innerWidth - 16 });
  const aiTrigger = useRef<HTMLButtonElement>(null);
  const draftTrigger = useRef<HTMLButtonElement>(null);
  const closingWithTab = useRef(false);

  useLayoutEffect(() => {
    const measure = () => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect?.width) setBounds({ left: rect.left, right: rect.right, width: rect.width });
    };
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (containerRef.current) observer?.observe(containerRef.current);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [containerRef]);

  useEffect(() => {
    if (!section) return;
    let active = true;
    void fetchWorkOrderDrafts().then((items) => { if (active) setDrafts(items); });
    return () => { active = false; };
  }, [section, draftOpen]);

  const phone = window.innerWidth < 640;
  const contentProps = (trigger: RefObject<HTMLButtonElement | null>): ComponentProps<typeof DropdownMenu.Content> => ({
    sideOffset: 4,
    align: "start",
    alignOffset: phone ? bounds.left - (trigger.current?.getBoundingClientRect().left ?? bounds.left) : 0,
    collisionPadding: { left: Math.max(8, bounds.left), right: Math.max(8, window.innerWidth - bounds.right), top: 8, bottom: 8 },
    style: { width: phone ? bounds.width : Math.min(360, bounds.width), maxWidth: "calc(100vw - 16px)", maxHeight: "var(--radix-dropdown-menu-content-available-height)" },
    className: "z-[100] overflow-y-auto rounded-lg border border-border bg-white p-1 font-sans shadow-md",
    onKeyDownCapture: (event) => {
      // Radix otherwise traps Tab inside menus. Let it move to the next control.
      if (event.key === "Tab") {
        closingWithTab.current = true;
        event.stopPropagation();
        setAIOpen(false);
        setDraftOpen(false);
      }
    },
    onCloseAutoFocus: (event) => {
      if (closingWithTab.current) {
        event.preventDefault();
        closingWithTab.current = false;
      }
    }
  });

  const items = (drafts ?? []).filter((draft) => draft.section === section).sort((a, b) => a.sort_order - b.sort_order);
  const checklist = section === "problem_description" ? drafts?.find((draft) => draft.section === "new_job_default") : undefined;
  const showChecklist = checklist && !(isNewJob && hasIntakeChecklist(markdown, checklist.body));
  const historyDisabled = isNewJob || !canUseHistory;

  return (
    <div className="ai-editor-tools order-first flex shrink-0 items-center gap-1">
      {(canProofread || canUseHistory) && (
        <DropdownMenu.Root modal={false} open={aiOpen} onOpenChange={setAIOpen}>
          <DropdownMenu.Trigger asChild>
            <Button ref={aiTrigger} type="button" variant="ghost" size="sm" disabled={loading}
              className="ai-editor-trigger gap-1.5 rounded px-2 focus-visible:ring-2"
              onKeyDown={(event) => { if (event.key === "ArrowUp") { event.preventDefault(); setAIOpen(true); } }}>
              <Sparkles className="h-4 w-4" aria-hidden="true" /> AI <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content aria-label="AI" {...contentProps(aiTrigger)}>
              {canProofread && <>
                <MenuItem icon={WandSparkles} title="Grammar check & Reformat" hint="Cleans up the text in this box" onSelect={() => onAI("grammar")} />
                <MenuItem icon={PenLine} title="Custom input" hint="Type what AI should fix" onSelect={() => onAI("prompt")} />
              </>}
              <MenuItem icon={History} title="Quick generate by history" disabled={historyDisabled}
                hint={historyDisabled ? "Not available: new job has no history yet" : "Writes from this job's history"} onSelect={() => onAI("direct")} />
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
      {section && (
        <DropdownMenu.Root modal={false} open={draftOpen} onOpenChange={setDraftOpen}>
          <DropdownMenu.Trigger asChild>
            <Button ref={draftTrigger} type="button" variant="ghost" size="sm"
              className="ai-editor-trigger gap-1.5 rounded px-2 focus-visible:ring-2"
              onKeyDown={(event) => { if (event.key === "ArrowUp") { event.preventDefault(); setDraftOpen(true); } }}>
              <FileText className="h-4 w-4" aria-hidden="true" /> Draft <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content aria-label="Draft" {...contentProps(draftTrigger)}>
              <DropdownMenu.Label className="px-2.5 py-1.5 text-xs font-semibold text-muted-foreground">
                Drafts for {WORK_ORDER_DRAFT_LABELS[section]}{isNewJob ? " (New Job)" : ""}
              </DropdownMenu.Label>
              {showChecklist && <>
                <MenuItem title={checklist.title} hint={checklist.hint} onSelect={() => onDraft(checklist)} />
                <DropdownMenu.Separator className="mx-1.5 my-1 h-px bg-border" />
              </>}
              {items.map((draft) => <MenuItem key={draft.id} title={draft.title} hint={draft.hint} onSelect={() => onDraft(draft)} />)}
              {!drafts && <p className="px-2.5 py-2 text-sm text-muted-foreground">Loading drafts...</p>}
              {drafts && items.length === 0 && <p className="px-2.5 py-2 text-sm text-muted-foreground">No drafts for this section yet.</p>}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
      <span className="ai-editor-divider mx-1 h-4 border-l border-border" aria-hidden="true" />
    </div>
  );
}
