-- Work order editor drafts and the New Job intake checklist.
-- Idempotent seeds preserve any existing drafts and their edited bodies.
CREATE TABLE IF NOT EXISTS public.work_order_drafts (
  id BIGSERIAL PRIMARY KEY,
  section TEXT NOT NULL,
  title TEXT NOT NULL,
  hint TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_work_order_drafts_section CHECK (section IN ('repair_log','problem_description','work_done','new_job_default')),
  CONSTRAINT chk_work_order_drafts_title CHECK (btrim(title) <> ''),
  CONSTRAINT chk_work_order_drafts_body CHECK (btrim(body) <> '')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_work_order_drafts_seed ON public.work_order_drafts (section, title) WHERE is_default;

INSERT INTO public.work_order_drafts (section, title, hint, body, sort_order, is_default) VALUES
  ($draft$repair_log$draft$, $draft$Initial diagnosis$draft$, $draft$First bench check and findings$draft$, $draft$Status:

- Diagnosis in progress

Work Done:

- Tested the unit and confirmed the reported symptom: [symptom].
- Disassembled the unit and inspected [board/mechanism].
- Found [finding] on [component].$draft$, 10, true),
  ($draft$repair_log$draft$, $draft$Repair / component replacement$draft$, $draft$Recap, belts, parts replaced$draft$, $draft$Status:

- Repair completed; [result]

Work Done:

- Replaced [quantity] [component] on the [board].
- Cleaned and flushed all switches and controls.
- Reassembled the unit and tested it. The unit is working properly.$draft$, 20, true),
  ($draft$repair_log$draft$, $draft$Waiting on parts$draft$, $draft$Part found, not in yet$draft$, $draft$Status:

- Waiting on Part (s)

Work Done:

- Confirmed [component] is faulty and needs replacement.
- Requested [quantity] × [part description].
- Awaiting parts before continuing the repair.$draft$, 30, true),
  ($draft$repair_log$draft$, $draft$Parts arrived$draft$, $draft$Install after parts come in$draft$, $draft$Status:

- Parts installed; [result]

Work Done:

- Parts arrived.
- Replaced [component].
- Reassembled the unit and tested it to confirm proper operation.$draft$, 40, true),
  ($draft$repair_log$draft$, $draft$Start final test$draft$, $draft$Moved onto the test bench$draft$, $draft$Status:

- On Test

Work Done:

- Moved unit from [previous location] to [test-bench location].
- Placed on the test bench to begin testing (following [prior service date] service).$draft$, 50, true),
  ($draft$repair_log$draft$, $draft$Not repairable / estimate$draft$, $draft$Cannot fix, or estimate$draft$, $draft$Status:

- [Not repairable / Estimate prepared; awaiting customer approval]

Work Done:

- Diagnosed [finding].
- [Repair is not feasible because [reason]. / Recommended [repair]; estimated labour [hours] hr plus parts.]$draft$, 60, true),
  ($draft$problem_description$draft$, $draft$No power$draft$, $draft$Dead unit, no lights$draft$, $draft$- No power / no light
- [Possible cause, if noted]$draft$, 10, true),
  ($draft$problem_description$draft$, $draft$One channel / audio fault$draft$, $draft$Missing sound, hum, noise$draft$, $draft$- [No sound / hum / noise / distortion] on the [left/right/both] channel(s)
- [Gets worse as the unit warms up, if noted]$draft$, 20, true),
  ($draft$problem_description$draft$, $draft$Transport / playback$draft$, $draft$Tape, CD, turntable$draft$, $draft$- [Play / fast forward / loading / auto-return / speed] does not work properly
- [Additional symptom]$draft$, 30, true),
  ($draft$problem_description$draft$, $draft$Service and check over$draft$, $draft$Condition unknown$draft$, $draft$Service and check over. Condition unknown; unit looks normal visually and needs full testing.$draft$, 40, true),
  ($draft$problem_description$draft$, $draft$Recap / requested work$draft$, $draft$Customer asks for a service$draft$, $draft$- Check over and service
- [Recap / replace cartridge / inspect belts]
- [Consult customer before any major work, if noted]$draft$, 50, true),
  ($draft$problem_description$draft$, $draft$Multiple symptoms$draft$, $draft$Several faults + service$draft$, $draft$- [Symptom 1]
- [Symptom 2]
- Check over and service$draft$, 60, true),
  ($draft$work_done$draft$, $draft$Full service summary$draft$, $draft$Diagnostic, work, final test$draft$, $draft$Diagnostic:

- [Finding]

Work done:

- [Repair or service performed]
- [Part replaced]

Final test:

- [Functions] tested and working properly$draft$, 10, true),
  ($draft$work_done$draft$, $draft$Turntable service$draft$, $draft$Belt, lube, alignment, speed$draft$, $draft$Diagnostic:

- [Stop / auto-return / speed / channel] issue found
- [Belt, gear, or lubricant condition]

Work done:

- Replaced belt kit
- Lubricated spindle and moving parts
- [Installed replacement 3D printed [part], if done]
- Aligned cartridge and set tracking force and anti-skate
- Calibrated platter speed

Final test:

- Speed set and all functions working properly$draft$, 20, true),
  ($draft$work_done$draft$, $draft$Cassette / tape service$draft$, $draft$Belts, pinch rollers, calibration$draft$, $draft$Work done:

- Replaced belt kit [and pinch roller, if done]
- Treated pinch rollers with rubber renewer
- Cleaned tape path
- Flushed potentiometers and controls

Final test:

- Tape speed calibrated
- Play, FF and REW working properly$draft$, 30, true),
  ($draft$work_done$draft$, $draft$CD / Bose Wave service$draft$, $draft$Capacitor kit, drive service$draft$, $draft$Diagnostic:

- [CD playback / loading] issue found
- [Other functions] checked and found working properly

Work done:

- Replaced capacitor kit on the [mother board / main board]
- Performed CD drive service
- [Installed heatsinks, if done]
- [Repaired broken screw joints, if done]

Final test:

- All CD [and radio] functions tested and working properly$draft$, 40, true),
  ($draft$work_done$draft$, $draft$Power / circuit repair$draft$, $draft$TV or amplifier board$draft$, $draft$- Disassembled and performed diagnostics
- Repaired the [power circuit / board] and tested it
- Reassembled and completed the final test$draft$, 50, true),
  ($draft$work_done$draft$, $draft$Not repairable$draft$, $draft$Customer-facing outcome$draft$, $draft$- [Component] is defective
- Unit is not repairable; [replacement part is not available / repair is not economical]$draft$, 60, true),
  ($draft$new_job_default$draft$, $draft$6-question intake checklist$draft$, $draft$Adds the 6 blank prompt lines$draft$, $draft$1. Main problem: 
2. Side / mode (L/R/Both, input): 
3. When it happens (Always / On & off / Warm-up): 
4. Volume / knobs change it?: 
5. History / parts brought: 
6. Request / call before major work?: $draft$, 10, true)
ON CONFLICT (section, title) WHERE is_default DO NOTHING;
