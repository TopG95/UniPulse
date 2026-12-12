// In-memory Firestore unit double. Firebase emulator checks are a separate integration step.
const {
  test
} = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { APIError } = require("openai");
const documents = new Map();
const snapshot = ref => ({
  exists: documents.has(ref.path),
  data: () => documents.get(ref.path),
  get: key => documents.get(ref.path)?.[key]
});
function ref(path) {
  return {
    path,
    id: path.split("/").at(-1),
    get: async () => snapshot(ref(path)),
    collection: name => collection(path + "/" + name)
  };
}
function collection(path) {
  return {
    doc: id => ref(path + "/" + id),
    get: async () => ({
      docs: [...documents].filter(([p]) => p.startsWith(path + "/") && !p.slice(path.length + 1).includes("/")).map(([p, v]) => ({
        id: p.split("/").at(-1),
        data: () => v,
        get: k => v[k]
      }))
    })
  };
}
function writer() {
  const ops = [];
  return {
    get: async r => snapshot(r),
    set: (r, d, o) => ops.push(() => documents.set(r.path, o?.merge ? {
      ...documents.get(r.path),
      ...d
    } : d)),
    update: (r, d) => ops.push(() => documents.set(r.path, {
      ...documents.get(r.path),
      ...d
    })),
    delete: r => ops.push(() => documents.delete(r.path)),
    commit: async () => {
      ops.forEach(op => op());
    }
  };
}
const db = {
  doc: ref,
  batch: writer,
  runTransaction: async fn => {
    const tx = writer();
    const result = await fn(tx);
    await tx.commit();
    return result;
  }
};
let providerError;
let modelCalls = [];
const classification = row => ({
  appeal_id: row.appeal_id, category: "IT", topic: "Network", explanation: row.text,
  details: { building: null, room: null, service: null, symptom: row.text, event_date: null }
});
const group = row => ({
  title: row.text, appeal_ids: [row.appeal_id], explanation: "Singleton", hypothesis: "Check", missing_information: []
});
const plan = { department_id: "D12", department_reason: "Network", steps: ["Check"], verification: ["Verify"] };
const model = {
  generate: async (name, schema, input) => {
    if (providerError) throw providerError;
    modelCalls.push({ name, ids: input.appeals?.map(row => row.appeal_id) });
    if (name === "rapid_analysis") return schema.parse({
      items: input.appeals.map(classification), groups: input.appeals.map(row => ({ ...group(row), plan }))
    });
    if (name === "classifications") return schema.parse({ items: input.appeals.map(classification) });
    if (name === "incident_groups") return schema.parse({ groups: input.appeals.map(group) });
    return schema.parse({ plans: input.groups.map(g => ({ group_id: g.id, ...plan })) });
  }
};
const original = Module._load;
Module._load = function (name, parent, ...args) {
  const handlers = (options, fn) => fn || options;
  if (name === "firebase-admin/app") return {
    initializeApp() {}
  };
  if (name === "firebase-admin/firestore") return {
    getFirestore: () => db
  };
  if (name === "firebase-admin/functions") return {
    getFunctions: () => ({
      taskQueue: () => ({
        enqueue: async () => {}
      })
    })
  };
  if (name === "firebase-functions/v2") return {
    setGlobalOptions() {}
  };
  if (name === "firebase-functions/v2/https") return {
    onCall: handlers,
    HttpsError: class extends Error {
      constructor(code, message) {
        super(message);
        this.code = code;
      }
    }
  };
  if (name === "firebase-functions/v2/firestore") return {
    onDocumentWritten: handlers
  };
  if (name === "firebase-functions/v2/tasks") return {
    onTaskDispatched: handlers
  };
  if (name === "./model" && parent.filename.endsWith("/lib/index.js")) return {
    configured: () => Boolean(process.env.OPENAI_SECRET_RESOURCE),
    openAIModel: () => model
  };
  return original.call(this, name, parent, ...args);
};
const api = require("../lib/index");
Module._load = original;
const req = (data, uid = "owner") => ({
  auth: {
    uid
  },
  data
});
test("provider failures stop or retry the saved stage with a user-facing status", async t => {
  process.env.OPENAI_SECRET_RESOURCE = "test-only";
  t.after(() => {
    delete process.env.OPENAI_SECRET_RESOURCE;
    providerError = undefined;
  });
  const { datasetId, jobId } = await api.submitAppeals(req({ requestId: "failures", appeals: [row] }));
  const run = { data: { uid: "owner", datasetId, jobId, cursor: 0, dispatch: 0 } };
  const job = () => documents.get(`users/owner/datasets/${datasetId}/jobs/${jobId}`);

  providerError = new APIError(429, { code: "rate_limit_exceeded" }, "Mock rate limit", undefined);
  await assert.rejects(api.analyzeStage(run), /will be retried/);
  assert.equal(job().status, "running");
  assert.equal(job().cursor, 0);
  assert.equal(job().leaseUntil, 0);
  assert.match(job().error, /автоматически повторит/);

  providerError = new APIError(429, { code: "insufficient_quota" }, "Mock quota", undefined);
  await api.analyzeStage(run);
  assert.equal(job().status, "failed");
  assert.match(job().error, /лимит расходов/);
  await api.retryAnalysis(req({ datasetId, jobId }));
  providerError = undefined;
  await api.analyzeStage({ data: { ...run.data, dispatch: 1 } });
  assert.equal(job().status, "completed");
  assert.equal(job().cursor, 1);
  assert.equal(job().error, null);
});
const row = {
  appeal_id: "one",
  text: "Нет сети",
  created_at: "2026-12-11 10:00"
};
test("key-free submission, idempotence, ownership, background publication and stale review", async () => {
  delete process.env.OPENAI_SECRET_RESOURCE;
  await assert.rejects(api.submitAppeals({
    data: {}
  }), e => e.code === "unauthenticated");
  const input = {
    requestId: "request1",
    appeals: [row]
  };
  const submitted = await api.submitAppeals(req(input));
  assert.equal(submitted.status, "awaiting_configuration");
  assert.deepEqual(await api.submitAppeals(req(input)), submitted);
  await assert.rejects(api.submitAppeals(req({
    ...input,
    appeals: [{
      ...row,
      text: "Changed"
    }]
  })), e => e.code === "already-exists");
  await assert.rejects(api.submitAppeals(req({
    requestId: "other",
    datasetId: submitted.datasetId,
    appeals: [row]
  }, "another")), e => e.code === "not-found");
  const base = "users/owner/datasets/" + submitted.datasetId,
    job = base + "/jobs/request1";
  delete documents.get(job).combined; // Legacy jobs continue using their staged pipeline.
  process.env.OPENAI_SECRET_RESOURCE = "test-only";
  await api.retryAnalysis(req({
    datasetId: submitted.datasetId,
    jobId: "request1"
  }));
  for (let cursor = 0; cursor < 3; cursor++) await api.analyzeStage({
    data: {
      uid: "owner",
      datasetId: submitted.datasetId,
      jobId: "request1",
      cursor,
      dispatch: 1
    }
  });
  assert.equal(documents.get(job).status, "completed");
  assert.equal(documents.get(base).analysisJob, "request1");
  const g = (await collection(job + "/groups").get()).docs[0].data();
  await api.saveReview(req({
    datasetId: submitted.datasetId,
    jobId: "request1",
    groupId: g.id,
    signature: g.signature,
    departmentId: "D12",
    status: "clarify"
  }));
  assert.equal(documents.get(base + "/reviews/" + g.signature).status, "clarify");
  await api.correctAppeal(req({
    datasetId: submitted.datasetId,
    revision: 1,
    appealId: "one",
    separated: true
  }));
  await assert.rejects(api.saveReview(req({
    datasetId: submitted.datasetId,
    jobId: "request1",
    groupId: g.id,
    signature: g.signature,
    departmentId: "D12",
    status: "confirmed"
  })), e => e.code === "failed-precondition");
  const next = await api.submitAppeals(req({
    datasetId: submitted.datasetId,
    requestId: "request2",
    appeals: [],
    reanalyze: true
  }));
  assert.equal(next.status, "queued");
  delete documents.get(base + "/jobs/request2").combined;
  await api.analyzeStage({
    data: {
      uid: "owner",
      datasetId: submitted.datasetId,
      jobId: "request2",
      cursor: 0,
      dispatch: 0
    }
  });
  await api.submitAppeals(req({
    datasetId: submitted.datasetId,
    requestId: "request3",
    appeals: [{
      ...row,
      appeal_id: "two"
    }]
  }));
  await api.analyzeStage({
    data: {
      uid: "owner",
      datasetId: submitted.datasetId,
      jobId: "request2",
      cursor: 1,
      dispatch: 0
    }
  });
  assert.equal(documents.get(base + "/jobs/request2").status, "superseded");
});

test("a small submission uses one model call and routing survives the next analysis", async t => {
  process.env.OPENAI_SECRET_RESOURCE = "test-only";
  t.after(() => { delete process.env.OPENAI_SECRET_RESOURCE; });
  modelCalls = [];
  const first = await api.submitAppeals(req({ requestId: "fast1", appeals: [row] }));
  const { datasetId, jobId } = first;
  const run = jobId => api.analyzeStage({ data: { uid: "owner", datasetId, jobId, cursor: 0, dispatch: 0 } });
  const base = "users/owner/datasets/" + datasetId;
  documents.set(base + "/jobs/" + jobId + "/groups/stale-attempt", { title: "Partial result" });
  await run(jobId);
  assert.deepEqual(modelCalls, [{ name: "rapid_analysis", ids: ["one"] }]);
  assert.equal(documents.get(base + "/jobs/" + jobId).status, "completed");
  assert.equal(documents.has(base + "/jobs/" + jobId + "/groups/stale-attempt"), false);
  const [g] = (await collection(base + "/jobs/" + jobId + "/groups").get()).docs.map(d => d.data());
  const transfer = { datasetId, jobId, groupId: g.id, signature: g.signature, departmentId: "D12", status: "confirmed" };
  const result = await api.saveReview(req(transfer));
  assert.deepEqual(result.review.group.appeal_ids, ["one"]);
  assert.deepEqual(await api.saveReview(req(transfer)), result);

  const next = await api.submitAppeals(req({ datasetId, requestId: "fast2", appeals: [{ ...row, appeal_id: "two" }] }));
  await run(next.jobId);
  assert.equal(documents.get(base + "/jobs/fast2").count, 2);
  assert.deepEqual(modelCalls.at(-1), { name: "rapid_analysis", ids: ["two"] });
  assert.deepEqual(documents.get(base + "/reviews/" + g.signature), result.review);
  assert.deepEqual((await collection(base + "/jobs/fast2/appeals").get()).docs.map(d => d.data().appeal_id), ["one", "two"]);
});
