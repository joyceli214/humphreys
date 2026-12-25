import { apiClient } from "@/lib/api/client";

export const WORK_ORDER_DRAFT_SECTIONS = ["repair_log", "problem_description", "work_done", "new_job_default"] as const;
export type WorkOrderDraftSection = typeof WORK_ORDER_DRAFT_SECTIONS[number];
export type WorkOrderEditorSection = Exclude<WorkOrderDraftSection, "new_job_default">;
export const WORK_ORDER_DRAFT_LABELS: Record<WorkOrderDraftSection, string> = {
  repair_log: "Repair Log",
  problem_description: "Problem Description",
  work_done: "Work Done",
  new_job_default: "New Job default"
};

export type WorkOrderDraftInput = {
  section: WorkOrderDraftSection;
  title: string;
  hint?: string;
  body: string;
};

export type WorkOrderDraft = WorkOrderDraftInput & {
  id: number;
  hint: string;
  sort_order: number;
  is_default: boolean;
  created_at: string;
  updated_at: string;
};

// The approved seed copy is shared with migration 051 (checked by a unit test).
const fallbackSeeds: (WorkOrderDraftInput & { hint: string; sort_order: number })[] = [
  {
    "section": "repair_log",
    "title": "Initial diagnosis",
    "hint": "First bench check and findings",
    "body": "Status:\n\n- Diagnosis in progress\n\nWork Done:\n\n- Tested the unit and confirmed the reported symptom: [symptom].\n- Disassembled the unit and inspected [board/mechanism].\n- Found [finding] on [component].",
    "sort_order": 10
  },
  {
    "section": "repair_log",
    "title": "Repair / component replacement",
    "hint": "Recap, belts, parts replaced",
    "body": "Status:\n\n- Repair completed; [result]\n\nWork Done:\n\n- Replaced [quantity] [component] on the [board].\n- Cleaned and flushed all switches and controls.\n- Reassembled the unit and tested it. The unit is working properly.",
    "sort_order": 20
  },
  {
    "section": "repair_log",
    "title": "Waiting on parts",
    "hint": "Part found, not in yet",
    "body": "Status:\n\n- Waiting on Part (s)\n\nWork Done:\n\n- Confirmed [component] is faulty and needs replacement.\n- Requested [quantity] × [part description].\n- Awaiting parts before continuing the repair.",
    "sort_order": 30
  },
  {
    "section": "repair_log",
    "title": "Parts arrived",
    "hint": "Install after parts come in",
    "body": "Status:\n\n- Parts installed; [result]\n\nWork Done:\n\n- Parts arrived.\n- Replaced [component].\n- Reassembled the unit and tested it to confirm proper operation.",
    "sort_order": 40
  },
  {
    "section": "repair_log",
    "title": "Start final test",
    "hint": "Moved onto the test bench",
    "body": "Status:\n\n- On Test\n\nWork Done:\n\n- Moved unit from [previous location] to [test-bench location].\n- Placed on the test bench to begin testing (following [prior service date] service).",
    "sort_order": 50
  },
  {
    "section": "repair_log",
    "title": "Not repairable / estimate",
    "hint": "Cannot fix, or estimate",
    "body": "Status:\n\n- [Not repairable / Estimate prepared; awaiting customer approval]\n\nWork Done:\n\n- Diagnosed [finding].\n- [Repair is not feasible because [reason]. / Recommended [repair]; estimated labour [hours] hr plus parts.]",
    "sort_order": 60
  },
  {
    "section": "problem_description",
    "title": "No power",
    "hint": "Dead unit, no lights",
    "body": "- No power / no light\n- [Possible cause, if noted]",
    "sort_order": 10
  },
  {
    "section": "problem_description",
    "title": "One channel / audio fault",
    "hint": "Missing sound, hum, noise",
    "body": "- [No sound / hum / noise / distortion] on the [left/right/both] channel(s)\n- [Gets worse as the unit warms up, if noted]",
    "sort_order": 20
  },
  {
    "section": "problem_description",
    "title": "Transport / playback",
    "hint": "Tape, CD, turntable",
    "body": "- [Play / fast forward / loading / auto-return / speed] does not work properly\n- [Additional symptom]",
    "sort_order": 30
  },
  {
    "section": "problem_description",
    "title": "Service and check over",
    "hint": "Condition unknown",
    "body": "Service and check over. Condition unknown; unit looks normal visually and needs full testing.",
    "sort_order": 40
  },
  {
    "section": "problem_description",
    "title": "Recap / requested work",
    "hint": "Customer asks for a service",
    "body": "- Check over and service\n- [Recap / replace cartridge / inspect belts]\n- [Consult customer before any major work, if noted]",
    "sort_order": 50
  },
  {
    "section": "problem_description",
    "title": "Multiple symptoms",
    "hint": "Several faults + service",
    "body": "- [Symptom 1]\n- [Symptom 2]\n- Check over and service",
    "sort_order": 60
  },
  {
    "section": "work_done",
    "title": "Full service summary",
    "hint": "Diagnostic, work, final test",
    "body": "Diagnostic:\n\n- [Finding]\n\nWork done:\n\n- [Repair or service performed]\n- [Part replaced]\n\nFinal test:\n\n- [Functions] tested and working properly",
    "sort_order": 10
  },
  {
    "section": "work_done",
    "title": "Turntable service",
    "hint": "Belt, lube, alignment, speed",
    "body": "Diagnostic:\n\n- [Stop / auto-return / speed / channel] issue found\n- [Belt, gear, or lubricant condition]\n\nWork done:\n\n- Replaced belt kit\n- Lubricated spindle and moving parts\n- [Installed replacement 3D printed [part], if done]\n- Aligned cartridge and set tracking force and anti-skate\n- Calibrated platter speed\n\nFinal test:\n\n- Speed set and all functions working properly",
    "sort_order": 20
  },
  {
    "section": "work_done",
    "title": "Cassette / tape service",
    "hint": "Belts, pinch rollers, calibration",
    "body": "Work done:\n\n- Replaced belt kit [and pinch roller, if done]\n- Treated pinch rollers with rubber renewer\n- Cleaned tape path\n- Flushed potentiometers and controls\n\nFinal test:\n\n- Tape speed calibrated\n- Play, FF and REW working properly",
    "sort_order": 30
  },
  {
    "section": "work_done",
    "title": "CD / Bose Wave service",
    "hint": "Capacitor kit, drive service",
    "body": "Diagnostic:\n\n- [CD playback / loading] issue found\n- [Other functions] checked and found working properly\n\nWork done:\n\n- Replaced capacitor kit on the [mother board / main board]\n- Performed CD drive service\n- [Installed heatsinks, if done]\n- [Repaired broken screw joints, if done]\n\nFinal test:\n\n- All CD [and radio] functions tested and working properly",
    "sort_order": 40
  },
  {
    "section": "work_done",
    "title": "Power / circuit repair",
    "hint": "TV or amplifier board",
    "body": "- Disassembled and performed diagnostics\n- Repaired the [power circuit / board] and tested it\n- Reassembled and completed the final test",
    "sort_order": 50
  },
  {
    "section": "work_done",
    "title": "Not repairable",
    "hint": "Customer-facing outcome",
    "body": "- [Component] is defective\n- Unit is not repairable; [replacement part is not available / repair is not economical]",
    "sort_order": 60
  },
  {
    "section": "new_job_default",
    "title": "6-question intake checklist",
    "hint": "Adds the 6 blank prompt lines",
    "body": "1. Main problem: \n2. Side / mode (L/R/Both, input): \n3. When it happens (Always / On & off / Warm-up): \n4. Volume / knobs change it?: \n5. History / parts brought: \n6. Request / call before major work?: ",
    "sort_order": 10
  }
];

export const FALLBACK_WORK_ORDER_DRAFTS: WorkOrderDraft[] = fallbackSeeds.map((draft, index) => ({
  ...draft,
  id: -(index + 1),
  is_default: true,
  created_at: "",
  updated_at: ""
}));
export const NEW_JOB_DEFAULT_FALLBACK = fallbackSeeds.find((draft) => draft.section === "new_job_default")!.body;

const CACHE_TTL_MS = 60_000;
let cached: { items: WorkOrderDraft[]; expiresAt: number } | undefined;
let inFlight: Promise<WorkOrderDraft[]> | undefined;
let generation = 0;

export function invalidateWorkOrderDrafts() {
  generation += 1;
  cached = undefined;
  inFlight = undefined;
}

export function fetchWorkOrderDrafts(): Promise<WorkOrderDraft[]> {
  if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.items);
  if (inFlight) return inFlight;
  const requestGeneration = generation;
  inFlight = (async () => {
    let items: WorkOrderDraft[];
    try {
      items = (await apiClient.listWorkOrderDrafts()).items;
    } catch {
      items = FALLBACK_WORK_ORDER_DRAFTS;
    }
    if (requestGeneration === generation) {
      cached = { items, expiresAt: Date.now() + CACHE_TTL_MS };
      inFlight = undefined;
    }
    return items;
  })();
  return inFlight;
}

export function appendDraft(existing: string, draftBody: string) {
  return existing.trim() ? existing.replace(/\s+$/, "") + "\n\n" + draftBody : draftBody;
}

export function hasIntakeChecklist(text: string, checklistBody: string) {
  const labels = checklistBody.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const lines = new Set(text.split(/\r?\n/).map((line) => line.trim()));
  return labels.length > 0 && labels.every((line) => lines.has(line));
}

export function dropBlankPromptLines(text: string) {
  return text.split(/\r?\n/).filter((line) => !/^\s*\d+\.\s+.*:\s*$/.test(line)).join("\n").replace(/\n{3,}/g, "\n\n");
}
