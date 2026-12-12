const {
  test
} = require("node:test");
const assert = require("node:assert/strict");
const {
  validateAppeals,
  classify,
  group,
  recommend,
  reviewSignature
} = require("../lib/core");
const rows = validateAppeals([{
  appeal_id: "a",
  text: "В 305 нет сети",
  building: "A",
  room: "305",
  created_at: "2026-12-11 10:00"
}, {
  appeal_id: "b",
  text: "В 305 не открывается UComplex",
  building: "A",
  room: "305",
  created_at: "2026-12-11 10:10"
}, {
  appeal_id: "c",
  text: "Проектор в 210 сломан",
  building: "A",
  room: "210",
  created_at: "2026-12-11 10:15"
}]);
const overrides = {
  separated: [],
  classifications: {}
};
const classification = rows.map((r, i) => ({
  appeal_id: r.appeal_id,
  category: "IT",
  topic: i === 2 ? "Проектор" : "Доступ к сети",
  explanation: r.text,
  details: {
    building: r.building,
    room: r.room,
    service: null,
    symptom: r.text,
    event_date: null
  }
}));
const fake = value => ({
  generate: async (_name, schema) => schema.parse(value)
});
test("AI classification preserves IDs and explicit human correction", async () => {
  const result = await classify(fake({
    items: classification
  }), rows, {
    ...overrides,
    classifications: {
      a: {
        category: "Campus",
        topic: "Исправлено"
      }
    }
  });
  assert.equal(result[0].topic, "Исправлено");
  await assert.rejects(classify(fake({
    items: [classification[0], classification[0], classification[2]]
  }), rows, overrides), /exactly once/);
});
test("AI grouping checks coverage and reviewer separation", async () => {
  const input = {
    groups: [{
      title: "Сеть 305",
      appeal_ids: ["a", "b"],
      explanation: "Время и место",
      hypothesis: "Возможный сбой",
      missing_information: []
    }, {
      title: "Проектор",
      appeal_ids: ["c"],
      explanation: "Другая проблема",
      hypothesis: "Нужна проверка",
      missing_information: []
    }]
  };
  const groups = await group(fake(input), rows, classification, overrides);
  assert.equal(groups.length, 2);
  await assert.rejects(group(fake(input), rows, classification, {
    ...overrides,
    separated: ["b"]
  }), /separation/);
  await assert.rejects(group(fake({
    groups: [input.groups[0]]
  }), rows, classification, overrides), /exactly once/);
  const plan = {
    group_id: groups[0].id,
    department_id: "D12",
    department_reason: "Сеть",
    steps: ["Проверить подключение в 305"],
    verification: ["Доступ восстановлен и проверен"]
  };
  const result = await recommend(fake({
    plans: [plan]
  }), [groups[0]], rows, [{
    department_id: "D12",
    department_name: "Сеть",
    responsibilities: "Сеть"
  }]);
  assert.deepEqual(result[0].steps, plan.steps);
  await assert.rejects(recommend(fake({
    plans: [{
      ...plan,
      department_id: "invented"
    }]
  }), [groups[0]], rows, []), /directory/);
  assert.notEqual(reviewSignature(groups[0], plan, classification), reviewSignature(groups[0], {
    ...plan,
    steps: ["Уточнить ошибку"]
  }, classification));
});
test("source validation rejects empty text, invalid dates and duplicate IDs", () => {
  assert.throws(() => validateAppeals([{
    appeal_id: "a",
    text: ""
  }]));
  assert.throws(() => validateAppeals([{
    appeal_id: "a",
    text: "x",
    created_at: "invalid"
  }]));
  assert.throws(() => validateAppeals([rows[0], rows[0]]));
  assert.throws(() => validateAppeals([{
    ...rows[0],
    created_at: "2026-02-30 10:00"
  }]));
});
