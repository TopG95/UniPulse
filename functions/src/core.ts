import { createHash } from "node:crypto";
import { z } from "zod";
export const areas = (["IT", "Campus", "Study", "Docs", "Finance", "Library", "Science", "Ideas", "Other"] as const);
function validTimestamp(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/);
  if (!match) return false;
  const [, year, month, day, hour, minute, second = "00", zone = "+03:00"] = match;
  const leapDays = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  return Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= leapDays && Number(hour) <= 23 && Number(minute) <= 59 && Number(second) <= 59 && Number.isFinite(Date.parse([year, month, day].join("-") + "T" + [hour, minute, second].join(":") + zone));
}
export const Appeal = z.object({
  appeal_id: z.string().trim().min(1).max(100),
  text: z.string().trim().min(1).max(6000),
  created_at: z.string().max(50).default(""),
  building: z.string().max(250).default(""),
  room: z.string().max(100).default(""),
  author_role: z.string().max(40).default(""),
  channel: z.string().max(40).default(""),
  data_origin: z.string().max(60).default("")
}).strict().superRefine((row, ctx) => {
  if (row.created_at && !validTimestamp(row.created_at)) ctx.addIssue({
    code: "custom",
    message: "Invalid timestamp",
    path: ["created_at"]
  });
});
export type AppealData = z.infer<typeof Appeal>;
export const Classification = z.object({
  appeal_id: z.string(),
  category: z.enum(areas),
  topic: z.string().min(1).max(160),
  explanation: z.string().max(500),
  details: z.object({
    building: z.string().max(250).nullable(),
    room: z.string().max(100).nullable(),
    service: z.string().max(160).nullable(),
    symptom: z.string().max(300),
    event_date: z.string().max(50).nullable()
  })
});
export const Group = z.object({
  title: z.string().min(1).max(200),
  appeal_ids: z.array(z.string()).min(1),
  explanation: z.string().max(1500),
  hypothesis: z.string().max(1000),
  missing_information: z.array(z.string().max(500)).max(10)
});
export const Plan = z.object({
  group_id: z.string(),
  department_id: z.string().nullable(),
  department_reason: z.string().max(1000),
  steps: z.array(z.string().max(800)).min(1).max(8),
  verification: z.array(z.string().max(800)).min(1).max(5)
});
export type Classified = z.infer<typeof Classification>;
export type GroupData = z.infer<typeof Group> & {
  id: string;
};
export type ActionPlan = z.infer<typeof Plan>;
export type Department = {
  department_id: string;
  department_name: string;
  responsibilities: string;
};
export const Overrides = z.object({
  separated: z.array(z.string()).default([]),
  classifications: z.record(z.object({
    category: z.enum(areas),
    topic: z.string().min(1).max(160)
  })).default({})
});
export type OverridesData = z.infer<typeof Overrides>;
export const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function partition(actual: string[], expected: string[]) {
  if (actual.length !== expected.length || new Set(actual).size !== actual.length || actual.some(id => !expected.includes(id))) throw new Error("AI output must account for every source ID exactly once.");
}
export function validateAppeals(input: unknown): AppealData[] {
  const rows = z.array(Appeal).min(1).max(500).parse(input);
  partition(rows.map(r => r.appeal_id), rows.map(r => r.appeal_id));
  return rows;
}
export interface Model {
  generate<T>(name: string, schema: z.ZodType<T>, input: unknown): Promise<T>;
}
function applyClassifications(items: Classified[], rows: AppealData[], overrides: OverridesData) {
  partition(items.map(r => r.appeal_id), rows.map(r => r.appeal_id));
  return items.map(r => ({ ...r, ...overrides.classifications[r.appeal_id] }));
}
function identifyGroups<T extends z.infer<typeof Group>>(groups: T[], rows: AppealData[], overrides: OverridesData) {
  partition(groups.flatMap(g => g.appeal_ids), rows.map(r => r.appeal_id));
  return groups.map(g => {
    if (g.appeal_ids.length > 1 && g.appeal_ids.some(id => overrides.separated.includes(id))) throw new Error("AI group conflicts with reviewer separation.");
    return { ...g, id: hash([...g.appeal_ids].sort()).slice(0, 24) };
  });
}
function validateDepartments(plans: ActionPlan[], departments: Department[]) {
  for (const p of plans) {
    if (p.department_id && !departments.some(d => d.department_id === p.department_id)) throw new Error("AI selected a department outside the directory.");
  }
}
export async function analyzeSmall(model: Model, rows: AppealData[], overrides: OverridesData, departments: Department[]) {
  const result = await model.generate("rapid_analysis", z.object({
    items: z.array(Classification),
    groups: z.array(Group.extend({ plan: Plan.omit({ group_id: true }) }))
  }), {
    task: "Classify every appeal. Group related reports of the same incident by meaning, time and location. Do not merge different buildings, different problems or recurrences days apart. Keep separately marked IDs as singletons and honor category and topic overrides. For each group propose a directory department or null, concrete next steps, and how to verify the fix. Keep the plan brief. Use null for unknown details and distinguish hypotheses from facts. Each input appeal_id must appear once in items and exactly once across the groups.",
    appeals: rows,
    overrides,
    departments
  });
  const classified = applyClassifications(result.items, rows, overrides);
  const identified = identifyGroups(result.groups, rows, overrides);
  const plans = identified.map(g => ({ group_id: g.id, ...g.plan }));
  validateDepartments(plans, departments);
  const groups = identified.map(({ plan, ...group }) => group);
  return { classified, groups, plans };
}
export async function classify(model: Model, rows: AppealData[], overrides: OverridesData) {
  const result = await model.generate("classifications", z.object({
    items: z.array(Classification)
  }), {
    task: "Classify each Russian university appeal. Extract only supported details. Unknown details are null. Preserve every appeal_id.",
    appeals: rows
  });
  return applyClassifications(result.items, rows, overrides);
}
export async function group(model: Model, rows: AppealData[], classified: Classified[], overrides: OverridesData): Promise<GroupData[]> {
  const result = await model.generate("incident_groups", z.object({
    groups: z.array(Group)
  }), {
    task: "Propose possible incidents, keeping every appeal exactly once. Link paraphrases by meaning, time, location and shared event. Different known buildings/rooms, unrelated symptoms and recurrences days apart require separate groups. UComplex availability can corroborate nearby network reports, but its cause remains a hypothesis. Singletons are valid. Each manually separated ID must remain a singleton.",
    appeals: rows.map(r => ({
      appeal_id: r.appeal_id,
      text: r.text,
      created_at: r.created_at,
      building: r.building,
      room: r.room
    })),
    classifications: classified,
    separated: overrides.separated
  });
  return identifyGroups(result.groups, rows, overrides);
}
export async function recommend(model: Model, groups: GroupData[], rows: AppealData[], departments: Department[]) {
  const result = await model.generate("action_plans", z.object({
    plans: z.array(Plan)
  }), {
    task: "For each possible incident propose a suitable department from this directory, concrete ordered steps for staff, and how to verify resolution. Ground steps in actual symptoms and known location. State what requires investigation. Do not invent a confirmed cause, official deadline, payment status or completed action. Return group_id for each group.",
    groups: groups.map(g => ({
      ...g,
      appeals: rows.filter(r => g.appeal_ids.includes(r.appeal_id))
    })),
    departments
  });
  partition(result.plans.map(p => p.group_id), groups.map(g => g.id));
  validateDepartments(result.plans, departments);
  return result.plans;
}
export function reviewSignature(group: GroupData, plan: ActionPlan, classifications: Classified[]) {
  return hash({
    members: [...group.appeal_ids].sort(),
    group,
    plan,
    classifications: classifications.filter(c => group.appeal_ids.includes(c.appeal_id)).sort((a, b) => a.appeal_id.localeCompare(b.appeal_id))
  });
}
