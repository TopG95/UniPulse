import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getFunctions } from "firebase-admin/functions";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { onTaskDispatched } from "firebase-functions/v2/tasks";
import { setGlobalOptions } from "firebase-functions/v2";
import { randomUUID } from "node:crypto";
import { APIError } from "openai";
import { z } from "zod";
import { validateAppeals, hash, Overrides, analyzeSmall, classify, group, recommend, reviewSignature, AppealData, Classified, GroupData, ActionPlan } from "./core";
import { configured, openAIModel } from "./model";
import departments from "./departments.json";
initializeApp();
const region = process.env.FUNCTION_REGION_NAME || "europe-west1";
setGlobalOptions({
  region,
  maxInstances: 3
});
const db = getFirestore();
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
function owner(request: {
  auth?: {
    uid: string;
  };
}) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in to submit appeals.");
  return request.auth.uid;
}
const datasetRef = (uid: string, datasetId: string) => db.doc(`users/${uid}/datasets/${datasetId}`);
const jobRef = (uid: string, datasetId: string, jobId: string) => datasetRef(uid, datasetId).collection("jobs").doc(jobId);
async function sourceRows(ref: FirebaseFirestore.DocumentReference): Promise<AppealData[]> {
  const snapshot = await ref.collection("appeals").get();
  return snapshot.docs.map(d => (d.data() as AppealData)).sort((a, b) => a.appeal_id.localeCompare(b.appeal_id));
}
async function saveRows(ref: FirebaseFirestore.DocumentReference, rows: AppealData[]) {
  for (let start = 0; start < rows.length; start += 200) {
    const batch = db.batch();
    for (const row of rows.slice(start, start + 200)) batch.set(ref.collection("appeals").doc(hash(row.appeal_id)), row);
    await batch.commit();
  }
}
async function readStage(ref: FirebaseFirestore.DocumentReference, cursor: number): Promise<any[]> {
  const stage = ref.collection("stages").doc(String(cursor));
  const checkpoint = await stage.get();
  if (!checkpoint.exists) throw new Error("Missing stage checkpoint.");
  const items = await stage.collection("attempts").doc(checkpoint.get("attempt")).collection("items").get();
  return items.docs.sort((a, b) => a.id.localeCompare(b.id)).map(d => d.data().value);
}
async function writeStage(ref: FirebaseFirestore.DocumentReference, cursor: number, attempt: string, result: unknown) {
  const values = (result as unknown[]);
  const collection = ref.collection("stages").doc(String(cursor)).collection("attempts").doc(attempt).collection("items");
  for (let start = 0; start < values.length; start += 200) {
    const batch = db.batch();
    values.slice(start, start + 200).forEach((value, i) => batch.set(collection.doc(String(start + i).padStart(4, "0")), {
      value
    }));
    await batch.commit();
  }
}
async function publishResult(ref: FirebaseFirestore.DocumentReference, classified: Classified[], groups: GroupData[], plans: ActionPlan[]) {
  const planByGroup = new Map(plans.map(plan => [plan.group_id, plan]));
  const groupRef = ref.collection("groups");
  const stale = (await groupRef.get()).docs.filter(doc => !planByGroup.has(doc.id));
  for (let start = 0; start < stale.length; start += 200) {
    const batch = db.batch();
    for (const doc of stale.slice(start, start + 200)) batch.delete(groupRef.doc(doc.id));
    await batch.commit();
  }
  for (let start = 0; start < classified.length; start += 200) {
    const batch = db.batch();
    for (const entry of classified.slice(start, start + 200)) {
      batch.set(ref.collection("classifications").doc(hash(entry.appeal_id)), entry);
    }
    await batch.commit();
  }
  for (let start = 0; start < groups.length; start += 200) {
    const batch = db.batch();
    for (const g of groups.slice(start, start + 200)) {
      const plan = planByGroup.get(g.id)!;
      batch.set(groupRef.doc(g.id), { ...g, plan, signature: reviewSignature(g, plan, classified) });
    }
    await batch.commit();
  }
}
async function routedAppeals(dataset: FirebaseFirestore.DocumentReference, previousAnalysis?: string) {
  const reviews = await dataset.collection("reviews").get();
  const sent = new Map(reviews.docs.filter(d => d.get("status") === "confirmed" && d.get("departmentId")).map(d => [d.id, d.data()]));
  if (previousAnalysis && [...sent.values()].some(review => !review.group)) {
    const groups = await dataset.collection("jobs").doc(previousAnalysis).collection("groups").get();
    const batch = db.batch();
    let writes = 0;
    for (const doc of groups.docs) {
      const group = doc.data();
      const review = sent.get(group.signature);
      if (!review || review.group) continue;
      batch.update(dataset.collection("reviews").doc(group.signature), { group, jobId: previousAnalysis });
      review.group = group;
      writes++;
    }
    if (writes) await batch.commit();
  }
  return [...new Set([...sent.values()].flatMap(review => (review.group?.appeal_ids || []) as string[]))];
}
export const submitAppeals = onCall({
  timeoutSeconds: 120
}, async request => {
  const uid = owner(request);
  const input = z.object({
    requestId: id,
    datasetId: id.optional(),
    name: z.string().max(180).default("Обращения"),
    appeals: z.array(z.unknown()).max(500),
    reanalyze: z.boolean().default(false)
  }).parse(request.data);
  const newRows = input.reanalyze ? [] : validateAppeals(input.appeals);
  const datasetId = input.datasetId || hash([uid, input.requestId]).slice(0, 24);
  const dataset = datasetRef(uid, datasetId),
    job = jobRef(uid, datasetId, input.requestId);
  const digest = hash(input),
    now = Date.now();
  const reservation = await db.runTransaction(async tx => {
    const [d, j] = await Promise.all([tx.get(dataset), tx.get(job)]);
    if (j.exists) {
      if (j.get("digest") !== digest) throw new HttpsError("already-exists", "Request ID was already used for other data.");
      if (j.get("status") !== "staging") return {
        existing: true,
        status: j.get("status")
      };
    }
    if (input.datasetId && !d.exists) throw new HttpsError("not-found", "Dataset not found.");
    if (d.get("staging") && d.get("staging") !== input.requestId && d.get("stagingUntil") > now) throw new HttpsError("aborted", "Another submission is being saved. Retry shortly.");
    if (j.exists && d.get("revision") !== j.get("baseRevision")) throw new HttpsError("aborted", "Dataset changed. Submit with a new request ID.");
    const baseRevision = d.get("revision") || 0;
    tx.set(dataset, {
      name: d.get("name") || input.name,
      revision: baseRevision,
      staging: input.requestId,
      stagingUntil: now + 120000
    }, {
      merge: true
    });
    tx.set(job, {
      digest,
      status: "staging",
      baseRevision,
      revision: baseRevision + 1,
      createdAt: j.get("createdAt") || now,
      overrides: d.get("overrides") || {
        separated: [],
        classifications: {}
      },
      cursor: 0,
      dispatch: 0
    });
    return {
      existing: false,
      baseRevision,
      prior: (d.get("inputJob") as string | undefined),
      previousAnalysis: d.get("analysisJob") as string | undefined
    };
  });
  if (reservation.existing) return {
    datasetId,
    jobId: job.id,
    status: reservation.status
  };
  try {
    const [previous, routedIds] = reservation.prior ? await Promise.all([
      sourceRows(jobRef(uid, datasetId, reservation.prior)),
      routedAppeals(dataset, reservation.previousAnalysis)
    ]) : [[], []];
    const rows = validateAppeals([...previous, ...newRows]);
    const routed = new Set(routedIds);
    const openRows = rows.filter(row => !routed.has(row.appeal_id));
    await saveRows(job, rows);
    const status = configured() ? "queued" : "awaiting_configuration";
    await db.runTransaction(async tx => {
      const d = await tx.get(dataset);
      if (d.get("staging") !== input.requestId || d.get("revision") !== reservation.baseRevision) throw new HttpsError("aborted", "Dataset changed while saving.");
      tx.update(job, {
        status,
        count: rows.length,
        routedIds,
        combined: openRows.length <= 12 && openRows.reduce((length, row) => length + row.text.length, 0) <= 12000,
        progress: 0
      });
      tx.update(dataset, {
        revision: reservation.baseRevision! + 1,
        inputJob: job.id,
        staging: null,
        updatedAt: Date.now()
      });
    });
    return {
      datasetId,
      jobId: job.id,
      status
    };
  } catch (error) {
    await db.runTransaction(async tx => {
      const d = await tx.get(dataset);
      if (d.get("staging") === input.requestId) tx.update(dataset, {
        staging: null
      });
    });
    throw error;
  }
});
export const retryAnalysis = onCall(async request => {
  const uid = owner(request);
  const data = z.object({
    datasetId: id,
    jobId: id
  }).parse(request.data);
  const ref = jobRef(uid, data.datasetId, data.jobId),
    dataset = datasetRef(uid, data.datasetId);
  return db.runTransaction(async tx => {
    const [job, d] = await Promise.all([tx.get(ref), tx.get(dataset)]);
    if (!job.exists) throw new HttpsError("not-found", "Job not found.");
    if (job.get("revision") !== d.get("revision")) throw new HttpsError("failed-precondition", "Use the current dataset revision.");
    if (!["failed", "awaiting_configuration"].includes(job.get("status"))) return {
      status: job.get("status")
    };
    const status = configured() ? "queued" : "awaiting_configuration";
    tx.update(ref, {
      status,
      error: null,
      attempts: 0,
      dispatch: (job.get("dispatch") || 0) + 1
    });
    return {
      status
    };
  });
});
export const scheduleAnalysis = onDocumentWritten({
  document: "users/{uid}/datasets/{datasetId}/jobs/{jobId}",
  retry: true
}, async event => {
  const data = event.data?.after.data();
  if (data?.status !== "queued") return;
  const taskId = hash([event.params, data.cursor, data.dispatch]);
  try {
    await getFunctions().taskQueue(`locations/${region}/functions/analyzeStage`).enqueue({
      ...event.params,
      cursor: data.cursor,
      dispatch: data.dispatch
    }, {
      id: taskId,
      dispatchDeadlineSeconds: 600
    });
  } catch (error: any) {
    if (!String(error.code).includes("already-exists") && error.code !== 6) throw error;
  }
});
export const analyzeStage = onTaskDispatched({
  secrets: configured() ? ["OPENAI_API_KEY"] : [],
  timeoutSeconds: 540,
  memory: "1GiB",
  retryConfig: {
    maxAttempts: 20,
    minBackoffSeconds: 60,
    maxBackoffSeconds: 300,
    maxRetrySeconds: 3600
  },
  rateLimits: {
    maxConcurrentDispatches: 2
  }
}, async request => {
  const {
    uid,
    datasetId,
    jobId,
    cursor,
    dispatch
  } = request.data;
  const ref = jobRef(uid, datasetId, jobId),
    dataset = datasetRef(uid, datasetId),
    token = randomUUID();
  const claimed = await db.runTransaction(async tx => {
    const [job, d] = await Promise.all([tx.get(ref), tx.get(dataset)]);
    if (!job.exists || job.get("cursor") !== cursor || job.get("dispatch") !== dispatch || ["completed", "superseded", "awaiting_configuration", "failed"].includes(job.get("status"))) return null;
    if (job.get("revision") !== d.get("revision")) {
      tx.update(ref, {
        status: "superseded"
      });
      return null;
    }
    if (job.get("leaseUntil") > Date.now()) throw new Error("Stage is already being processed.");
    if (!configured()) {
      tx.update(ref, {
        status: "awaiting_configuration"
      });
      return null;
    }
    tx.update(ref, {
      status: "running",
      error: null,
      lease: token,
      leaseUntil: Date.now() + 550000
    });
    return job.data()!;
  });
  if (!claimed) return;
  try {
    const routedIds = new Set<string>(claimed.routedIds || []);
    const rows = (await sourceRows(ref)).filter(row => !routedIds.has(row.appeal_id)),
      overrides = Overrides.parse(claimed.overrides);
    const model = openAIModel(),
      classCount = Math.ceil(rows.length / 25);
    const stages = ref.collection("stages");
    let stageResult: unknown = [],
      complete = false;
    if (!rows.length) {
      complete = true;
    } else if (claimed.combined && cursor === 0) {
      const { classified, groups, plans } = await analyzeSmall(model, rows, overrides, departments);
      await publishResult(ref, classified, groups, plans);
      complete = true;
    } else if (cursor < classCount) {
      stageResult = await classify(model, rows.slice(cursor * 25, (cursor + 1) * 25), overrides);
    } else {
      const classDocs = await Promise.all(Array.from({
        length: classCount
      }, (_, i) => readStage(ref, i)));
      const classified = (classDocs.flat() as Classified[]);
      if (cursor === classCount) stageResult = await group(model, rows, classified, overrides);else {
        const groups = (await readStage(ref, classCount) as GroupData[]);
        const planIndex = cursor - classCount - 1;
        const plans = await recommend(model, groups.slice(planIndex * 10, (planIndex + 1) * 10), rows, departments);
        stageResult = plans;
        complete = (planIndex + 1) * 10 >= groups.length;
        if (complete) {
          const previous = await Promise.all(Array.from({
            length: planIndex
          }, (_, i) => readStage(ref, classCount + 1 + i)));
          const allPlans = ([...previous.flat(), ...plans] as ActionPlan[]);
          await publishResult(ref, classified, groups, allPlans);
        }
      }
    }
    await writeStage(ref, cursor, token, stageResult);
    await db.runTransaction(async tx => {
      const [job, d] = await Promise.all([tx.get(ref), tx.get(dataset)]);
      if (job.get("lease") !== token) return;
      tx.set(stages.doc(String(cursor)), {
        attempt: token
      });
      const current = d.get("revision") === claimed.revision;
      tx.update(ref, {
        cursor: cursor + 1,
        status: !current ? "superseded" : complete ? "completed" : "queued",
        progress: complete ? 100 : Math.min(95, Math.round((cursor + 1) / (classCount + 3) * 80)),
        leaseUntil: 0,
        attempts: 0
      });
      if (complete && current) tx.update(dataset, {
        analysisJob: jobId,
        analysisRevision: claimed.revision
      });
    });
  } catch (error) {
    const status = error instanceof APIError ? error.status : undefined;
    const code = error instanceof APIError ? error.code : undefined;
    const message = error instanceof Error && error.message === "AI_KEY_UNAVAILABLE"
      ? "Сервер Firebase не получил сохранённый ключ OpenAI."
      : code && ["insufficient_quota", "credit_balance_exhausted", "project_spend_limit_exceeded", "organization_spend_limit_exceeded"].includes(code)
      ? "Достигнут лимит расходов OpenAI или закончились средства."
      : status === 401 ? "OpenAI отклонил авторизацию. Проверьте сохранённый ключ и доступ к проекту OpenAI."
      : status === 403 || status === 404 ? "OpenAI не предоставил доступ к выбранной модели. Проверьте настройки проекта OpenAI."
      : status === 400 || status === 422 ? "OpenAI отклонил параметры анализа."
      : null;
    console.error("Analysis stage failed", { jobId, cursor, status, reason: message, type: error instanceof Error ? error.name : "Unknown" });
    const retry = await db.runTransaction(async tx => {
      const job = await tx.get(ref);
      if (job.get("lease") !== token) return false;
      const attempts = (job.get("attempts") || 0) + 1;
      const willRetry = !message && attempts < 3;
      tx.update(ref, {
        status: willRetry ? "running" : "failed",
        attempts,
        leaseUntil: 0,
        error: message || (willRetry ? "Этап прервался. Сервер автоматически повторит попытку." : "Не удалось завершить этап ИИ. Нажмите «Повторить анализ».")
      });
      return willRetry;
    });
    // Queue retries keep the same cursor. Completed stages remain checkpointed.
    if (retry) throw new Error("Analysis stage will be retried.");
  }
});
export const saveReview = onCall(async request => {
  const uid = owner(request);
  const data = z.object({
    datasetId: id,
    jobId: id,
    groupId: id,
    signature: z.string().regex(/^[a-f0-9]{64}$/),
    departmentId: z.string(),
    status: z.enum(["pending", "confirmed", "clarify"])
  }).parse(request.data);
  if (data.departmentId && !departments.some(d => d.department_id === data.departmentId)) throw new HttpsError("invalid-argument", "Unknown department.");
  if (data.status === "confirmed" && !data.departmentId) throw new HttpsError("invalid-argument", "Select a department.");
  const dataset = datasetRef(uid, data.datasetId);
  const reviewRef = dataset.collection("reviews").doc(data.signature);
  const review = await db.runTransaction(async tx => {
    const [d, g, existing] = await Promise.all([
      tx.get(dataset), tx.get(jobRef(uid, data.datasetId, data.jobId).collection("groups").doc(data.groupId)), tx.get(reviewRef)
    ]);
    if (existing.get("group")) {
      if (data.status === "confirmed" && data.departmentId === existing.get("departmentId")) return existing.data()!;
      throw new HttpsError("failed-precondition", "Обращение уже передано в подразделение.");
    }
    if (d.get("staging") || d.get("analysisJob") !== data.jobId || d.get("analysisRevision") !== d.get("revision") || g.get("signature") !== data.signature) throw new HttpsError("failed-precondition", "Дождитесь завершения текущего анализа.");
    const entry = {
      departmentId: data.departmentId,
      status: data.status,
      updatedAt: Date.now()
    };
    const record = data.status === "confirmed" ? { ...entry, jobId: data.jobId, group: g.data()! } : entry;
    tx.set(reviewRef, record);
    return record;
  });
  return { saved: true, review };
});
export const correctAppeal = onCall(async request => {
  const uid = owner(request);
  const data = z.object({
    datasetId: id,
    revision: z.number().int(),
    appealId: z.string(),
    separated: z.boolean().optional(),
    classification: z.object({
      category: z.enum(["IT", "Campus", "Study", "Docs", "Finance", "Library", "Science", "Ideas", "Other"]),
      topic: z.string().min(1).max(160)
    }).optional()
  }).parse(request.data);
  const dataset = datasetRef(uid, data.datasetId);
  await db.runTransaction(async tx => {
    const d = await tx.get(dataset);
    if (d.get("revision") !== data.revision || d.get("staging")) throw new HttpsError("aborted", "Dataset is busy. Refresh and retry.");
    const source = await tx.get(jobRef(uid, data.datasetId, d.get("inputJob")).collection("appeals").doc(hash(data.appealId)));
    if (!source.exists) throw new HttpsError("not-found", "Appeal not found.");
    const overrides = Overrides.parse(d.get("overrides") || {});
    if (data.separated !== undefined) {
      const ids = new Set(overrides.separated);
      if (data.separated) ids.add(data.appealId);else ids.delete(data.appealId);
      overrides.separated = [...ids];
    }
    if (data.classification) overrides.classifications = {
      ...overrides.classifications,
      [data.appealId]: data.classification
    };
    // Mark existing analysis stale immediately, before a subsequent reanalysis call.
    tx.update(dataset, {
      overrides,
      revision: data.revision + 1
    });
  });
  return {
    saved: true
  };
});
