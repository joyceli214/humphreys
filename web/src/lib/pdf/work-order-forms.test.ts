import { describe, expect, it } from "vitest";
import type jsPDF from "jspdf";
import type { WorkOrderDetail } from "@/lib/api/generated/types";
import { markdownToPlainText } from "@/lib/markdown";
import { buildDropOffFormPdf } from "./work-order-forms";

// Real intake example (heading checklist, unanswered "###" and "*" at the end).
const intakeExample =
  "### Main problem\n\n* cd not working&#x20;\n\n### Which Side / mode / input (L/R/Both, input)\n\n* na\n\n### When it happens (Always / On & off / Warm-up)\n\n* all time&#x20;\n\n### What makes changes (Volume / knobs )?\n\n* na&#x20;\n\n### History brought\n\n* orignal owner - not worked on before&#x20;\n\n###\n\n### Remarks\n\n*";

const fullChecklist = [
  ["Main problem", "No sound from the left channel, right channel is fine"],
  ["Which Side / mode / input (L/R/Both, input)", "Left, all inputs including phono and aux"],
  ["When it happens (Always / On & off / Warm-up)", "On & off, usually after 10 minutes of play"],
  ["What makes changes (Volume / knobs )?", "Tapping the balance knob brings it back briefly"],
  ["History brought", "Original owner, serviced once in 2015 at another shop"],
  ["Customer expectations", "Full service and clean all controls"],
  ["Remarks", "Customer will pick up on Saturday, call before starting work"]
]
  .map(([q, a]) => `### ${q}\n\n* ${a}`)
  .join("\n\n");

function workOrder(overrides: Partial<WorkOrderDetail> = {}): WorkOrderDetail {
  return {
    labour_discount_type: null,
    labour_discount_value: null,
    labour_discount_amount: 0,
    reference_id: 31627,
    original_job_id: null,
    warranty_job_ids: [],
    created_at: "2026-12-01",
    updated_at: "2026-12-02",
    status_id: null,
    status_key: null,
    status_name: null,
    status_group: null,
    status_updated_at: null,
    job_type_id: null,
    job_type_key: null,
    job_type_name: null,
    location_id: null,
    location_code: null,
    location_shelf: null,
    location_floor: null,
    customer: {
      first_name: "Test",
      last_name: "Customer",
      address_line_1: "1 Main St",
      address_line_2: null,
      city: "Newmarket",
      postal_code: "L3Y1A1",
      email: "test@example.com",
      home_phone: null,
      work_phone: null,
      remark: null
    } as WorkOrderDetail["customer"],
    item_id: null,
    item_name: "CD Player",
    brand_ids: [],
    brand_names: ["Sony"],
    model_number: "CDP-1",
    serial_number: "123",
    other_remarks: null,
    remote_control_qty: 0,
    cable_qty: 0,
    cord_qty: 0,
    dvd_vhs_qty: 0,
    album_cd_cassette_qty: 0,
    problem_description: intakeExample,
    worker_ids: [],
    worker_names: [],
    work_done: "",
    payment_method_ids: [],
    payment_method_names: [],
    parts_total: null,
    delivery_total: null,
    labour_total: null,
    deposit: 0,
    line_items: [],
    ...overrides
  };
}

function pageContent(doc: jsPDF, pageNumber: number) {
  const pages = (doc.internal as unknown as { pages: string[][] }).pages;
  return pages[pageNumber].join("\n");
}

function unescapePdf(value: string) {
  // jsPDF writes Helvetica text in WinAnsi, where "•" is byte 0x95.
  return value.replace(/\\([()\\])/g, "$1").replace(/\x95/g, "•");
}

function pageStrings(doc: jsPDF, pageNumber: number) {
  return [...pageContent(doc, pageNumber).matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => unescapePdf(m[1]));
}

function allStrings(doc: jsPDF) {
  const out: string[] = [];
  for (let page = 1; page <= doc.getNumberOfPages(); page += 1) out.push(...pageStrings(doc, page));
  return out;
}

// Text blocks emitted after a box title, with their leading (TL, in pt) and lines.
function boxBlocks(doc: jsPDF, title: string) {
  const blocks: { leading: number; lines: string[] }[] = [];
  for (let page = 1; page <= doc.getNumberOfPages(); page += 1) {
    const content = pageContent(doc, page);
    const btBlocks = content.split(/\nBT\n/).slice(1);
    btBlocks.forEach((block, index) => {
      const strings = [...block.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => unescapePdf(m[1]));
      if (strings.length === 1 && (strings[0] === title || strings[0] === `${title} (cont.)`)) {
        const next = btBlocks[index + 1];
        const leading = Number(/([\d.]+) TL/.exec(next)?.[1]);
        const lines = [...next.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => unescapePdf(m[1]));
        blocks.push({ leading, lines });
      }
    });
  }
  return blocks;
}

describe("generateDropOffFormPdf (buildDropOffFormPdf)", () => {
  it("uses the Pick Up Form's tight 1.08 line height in both boxes", () => {
    const doc = buildDropOffFormPdf(workOrder({ work_done: "Cleaned laser\n\nReplaced belt" }));
    const problem = boxBlocks(doc, "Problem Description");
    const workDone = boxBlocks(doc, "Work Done / Notes");
    expect(problem).toHaveLength(1);
    expect(workDone).toHaveLength(1);
    // 10pt font * 1.08
    expect(problem[0].leading).toBeCloseTo(10.8, 3);
    expect(workDone[0].leading).toBeCloseTo(10.8, 3);
  });

  it("drops blank lines from the boxes (compactNoteLines)", () => {
    const doc = buildDropOffFormPdf(workOrder({ work_done: "Cleaned laser\n\n\nReplaced belt" }));
    const problem = boxBlocks(doc, "Problem Description")[0].lines;
    expect(problem.slice(0, 4)).toEqual(["Main problem", "• cd not working", "Which Side / mode / input (L/R/Both, input)", "• na"]);
    expect(problem.every((line) => line.trim().length > 0)).toBe(true);
    expect(boxBlocks(doc, "Work Done / Notes")[0].lines).toEqual(["Cleaned laser", "Replaced belt"]);
  });

  it("keeps an empty Work Done box as '-' and keeps both boxes stacked", () => {
    const doc = buildDropOffFormPdf(workOrder());
    const strings = allStrings(doc);
    expect(boxBlocks(doc, "Work Done / Notes")[0].lines).toEqual(["-"]);
    expect(strings.indexOf("Problem Description")).toBeLessThan(strings.indexOf("Work Done / Notes"));
    // Unanswered questions are still printed.
    expect(strings).toContain("Remarks");
  });

  it("fits the real intake example with empty Work Done on one page, with no stray markers", () => {
    const doc = buildDropOffFormPdf(workOrder());
    expect(doc.getNumberOfPages()).toBe(1);
    const boxLines = [...boxBlocks(doc, "Problem Description"), ...boxBlocks(doc, "Work Done / Notes")].flatMap((b) => b.lines);
    expect(boxLines.some((s) => s.includes("#"))).toBe(false);
    expect(boxLines.some((s) => /^\s*[*•]\s*$/.test(s))).toBe(false);
    expect(boxLines).toContain("• orignal owner - not worked on before");
    const strings = allStrings(doc);
    expect(strings.some((s) => s.startsWith("Generated: "))).toBe(true);
  });

  it("fits a fully answered 7-question checklist on one page", () => {
    const doc = buildDropOffFormPdf(workOrder({ problem_description: fullChecklist }));
    expect(doc.getNumberOfPages()).toBe(1);
    const lines = boxBlocks(doc, "Problem Description")[0].lines;
    expect(lines).toHaveLength(14);
    expect(lines).toContain("Remarks");
  });

  it("paginates long content with (cont.), repeats the header, and loses no text", () => {
    const problem = Array.from({ length: 120 }, (_, i) => `Problem line ${i + 1}`).join("\n\n");
    const workDone = Array.from({ length: 90 }, (_, i) => `Work line ${i + 1}`).join("\n");
    const doc = buildDropOffFormPdf(workOrder({ problem_description: problem, work_done: workDone }));
    const pages = doc.getNumberOfPages();
    expect(pages).toBeGreaterThan(2);

    for (let page = 1; page <= pages; page += 1) {
      const strings = pageStrings(doc, page);
      expect(strings).toContain("Customer Drop Off Form");
      expect(strings).toContain("Humphreys Audio and Vintage Audio Repair");
    }

    const problemBlocks = boxBlocks(doc, "Problem Description");
    const workBlocks = boxBlocks(doc, "Work Done / Notes");
    expect(problemBlocks.length).toBeGreaterThan(1);
    expect(problemBlocks.flatMap((b) => b.lines)).toEqual(Array.from({ length: 120 }, (_, i) => `Problem line ${i + 1}`));
    expect(workBlocks.flatMap((b) => b.lines)).toEqual(Array.from({ length: 90 }, (_, i) => `Work line ${i + 1}`));
    problemBlocks.forEach((b) => expect(b.leading).toBeCloseTo(10.8, 3));

    const all = allStrings(doc);
    expect(all).toContain("Problem Description (cont.)");
    expect(all).toContain("Work Done / Notes (cont.)");
    expect(pageStrings(doc, pages).some((s) => s.startsWith("Generated: "))).toBe(true);
  });
});

describe("markdownToPlainText (Drop Off Form intake text)", () => {
  it("does not print bare heading markers or empty answer bullets", () => {
    const lines = markdownToPlainText(intakeExample).split("\n");
    expect(lines.some((line) => line.includes("#"))).toBe(false);
    expect(lines.some((line) => /^\s*[*•]\s*$/.test(line))).toBe(false);
    expect(lines).toContain("Remarks");
    expect(lines).toContain("• orignal owner - not worked on before");
  });
});
