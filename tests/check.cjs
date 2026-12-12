// Run from any directory with Node 18+.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root, name), "utf8");
const ctx = vm.createContext({});
for (const file of ["vendor/csv-parse-5.5.5.js", "src/topics.js", "src/solutions.js", "src/analysis.js", "src/files.js", "src/graphics.js", "src/memory.js", "src/workspace.js"]) {
  vm.runInContext(read(file), ctx, {filename: file});
}
const {Analysis, Files, Solutions, topics, parse} = vm.runInContext(
  "({Analysis,Files,Solutions,topics:[...catalog,otherTopic],parse:csv_parse_sync.parse})", ctx
);
for (const topic of topics) {
  assert.ok(Solutions[topic.id]?.steps.length >= 2, topic.id + " needs actionable steps");
  assert.ok(Solutions[topic.id]?.verification.trim(), topic.id + " needs a resolution check");
}
const readData = name => Files.read(read(name));
const groupOf = (analysis, id) => {
  const group = analysis.groups.find(g => g.rows.some(row => row.appeal_id === id));
  assert.ok(group, "missing " + id);
  return group;
};

const raw = readData("Tasks/UniPulse_CHGU_appeals_v2.csv");
const departments = parse(read("Tasks/UniPulse_CHGU_departments_v2.csv"), {bom:true, columns:true});
const demo = Analysis.analyze(raw);
const members = demo.groups.flatMap(g => g.rows.map(r => r.appeal_id));
assert.equal(members.length, 500);
assert.equal(new Set(members).size, 500);
assert.equal(departments.length, 14);
for (const g of demo.groups) {
  assert.ok(!g.topic.dept || departments.some(d => d.department_id === g.topic.dept));
  assert.ok(new Set(g.rows.map(r => r.place.building).filter(Boolean)).size <= 1);
  assert.ok(new Set(g.rows.map(r => r.place.room).filter(Boolean)).size <= 1);
}
assert.equal(groupOf(demo,"UP-0301"), groupOf(demo,"UP-0299"));
assert.notEqual(groupOf(demo,"UP-0299"), groupOf(demo,"UP-0457"));
assert.notEqual(groupOf(demo,"UP-0299"), groupOf(demo,"UP-0296"));
assert.equal(groupOf(demo,"UP-0005"), groupOf(demo,"UP-0002"));

const jury = readData("examples/jury-sample.csv");
const fresh = Analysis.analyze(jury);
const group = id => groupOf(fresh,id);
assert.equal(group("J-01"), group("J-02"));
assert.equal(group("J-01"), group("J-03"));
assert.equal(group("J-01").rows.length, 3);
assert.equal(group("J-03").rows.find(r=>r.appeal_id==="J-03").context, true);
assert.equal(group("J-02").rows.find(r=>r.appeal_id==="J-02").place.roomFrom, "текст обращения");
assert.equal(group("J-05"), group("J-06"));
assert.equal(group("J-08"), group("J-09"));
for (const id of ["J-04","J-07","J-10","J-11","J-12"]) assert.equal(group(id).rows.length,1,id);
assert.equal(group("J-12").topic.id, "other");
const split = Analysis.analyze(jury,new Set(["J-03"]));
assert.equal(groupOf(split,"J-03").rows.length,1);
assert.equal(groupOf(split,"J-03").topic.dept,"D11");
assert.equal(groupOf(split,"J-01").rows.length,2);

// Campus memory compares incident start dates in Moscow, preserving each group.
const memory = vm.runInContext("CampusMemory", ctx);
const patterns = rows => memory.find(Analysis.analyze(rows).groups);
const [network] = memory.find(demo.groups);
assert.equal(network.room, "3-21");
assert.equal(network.topic.id, "network");
assert.equal(network.count, 34);
assert.equal(network.span, 12);
assert.deepEqual(Array.from(network.days, d => d.rows.length), [1, 25, 8]);
assert.deepEqual(Array.from(network.days, d => new Date(d.day * 86400000).toISOString().slice(0, 10)),
  ["2026-11-26", "2026-12-02", "2026-12-08"]);
assert.equal(memory.find(fresh.groups).length, 1);
const [room417] = memory.find(fresh.groups);
assert.equal(room417.span, 6);
assert.deepEqual(Array.from(room417.days.flatMap(d => d.rows), r => r.appeal_id), ["J-01","J-02","J-03","J-11"]);
assert.equal(memory.find(split.groups)[0].count, 3);
assert.equal(patterns([...jury].reverse())[0].key, room417.key);
const pair = change => patterns([jury[0], { ...jury[10], ...change }]);
assert.equal(pair({ building: "Корпус Б" }).length, 0);
assert.equal(pair({ building: "" }).length, 0);
assert.equal(pair({ room: "418" }).length, 0);
assert.equal(pair({ room: "418", text: "В 418 нет сети" }).length, 0);
assert.equal(pair({ text: jury[4].text }).length, 0);
assert.equal(pair({ created_at: "" }).length, 0);
assert.equal(pair({ created_at: "2026-12-11T20:59:00Z" }).length, 0);
assert.equal(pair({ created_at: "2026-12-11T21:00:00Z" })[0].span, 1);
assert.equal(pair({ created_at: "2027-01-10 09:05" })[0].span, 30);
assert.equal(pair({ created_at: "2027-01-11 09:05" }).length, 0);
assert.equal(patterns([{...jury[0],created_at:"2026-12-11 23:58"}, {...jury[10],created_at:"2026-12-12 00:03"}]).length, 0);
assert.equal(patterns([...jury,{...jury[10],appeal_id:"later",created_at:"2027-02-12 10:00"}])[0].count,4);
for (const t of topics.filter(t => t.scope === "room")) {
  const sample = fresh.groups.map(g => ({...g,topic:t}));
  assert.ok(memory.find(sample)[0].check, "missing recurrence check for " + t.id);
}

const reversed = Analysis.analyze([...jury].reverse());
for (const row of jury) assert.equal(groupOf(reversed,row.appeal_id).id,group(row.appeal_id).id);

const noSite = {...jury[0],appeal_id:"X",building:""};
const known = Analysis.analyze([jury[0],jury[3],noSite]);
assert.equal(groupOf(known,"X").rows.length,1);
const sameRoomDifferentTextSite = Analysis.analyze([
  {...jury[0],building:"",text:"В корпусе 3 в 417 пропал интернет."},
  {...jury[1],building:"",text:"В корпусе 4 в 417 пропал интернет."}
]);
assert.equal(sameRoomDifferentTextSite.groups.length,2);
const conflict = Analysis.analyze([jury[0], {...jury[1],room:"218"}]);
assert.equal(conflict.groups.length,2);
assert.ok(groupOf(conflict,"J-02").root.place.conflict);
assert.equal(Analysis.stamp("2026-12-11T09:05:00+03:00"),Analysis.stamp("2026-12-11 09:05"));
assert.equal(Analysis.stamp("2026-12-11T21:23:00.000Z"),Analysis.stamp("2026-12-12 00:23"));
assert.ok(Number.isNaN(Analysis.stamp("2026-02-30 10:00")));
assert.equal(Files.read('\uFEFFID;Текст\r\n"T-1";"две строки\nи ""кавычки"""')[0].text,'две строки\nи "кавычки"');
assert.throws(()=>Files.read("appeal_id,text\na,1\na,2"), /Повторяющийся/);
assert.throws(()=>Files.read("appeal_id,text,created_at\na,1,wrong"), /Дата/);
assert.throws(()=>Files.read("id,wrong\na,1"), /Нужны/);
const exported=parse(Files.report(fresh.groups,{[group("J-01").id]:{status:"confirmed",dept:"D12"}},departments),{columns:true,bom:true});
assert.equal(exported.length,jury.length);
assert.equal(exported.find(r=>r.appeal_id==="J-03").review_status,"confirmed");
assert.equal(exported.find(r=>r.appeal_id==="J-03").department_id,"D12");
assert.equal(exported.find(r=>r.appeal_id==="J-03").text,jury[2].text);
assert.ok(exported.every(r=>r.problem && r.recommendation));
const portalReport = exported.find(r => r.appeal_id === "J-03");
assert.equal(portalReport.group_solution_steps, Solutions.network.steps.join("\n"));
assert.equal(portalReport.appeal_solution_steps, Solutions.portal.steps.join("\n"));
assert.equal(portalReport.group_resolution_check, Solutions.network.verification);
assert.equal(portalReport.appeal_resolution_check, Solutions.portal.verification);

// The same external ID can appear in the local CSV and two independent cloud uploads.
const combine = vm.runInContext("combineWorkspace", ctx);
const firstBook = { id: "first", reviews: {} };
const secondBook = { id: "second", reviews: {} };
const incident = {
  id: demo.groups[0].id, signature: "wifi", title: "Нет доступа", appeal_ids: ["UP-0001", "extra"],
  plan: { department_id: "D12", steps: ["Проверить сеть"], verification: ["Открыть сайт"] }
};
const wifi = { book: firstBook, row: { appeal_id: "UP-0001", text: "Сбой Wi-Fi", created_at: "2026-12-12 09:35" },
  classification: { category: "IT", topic: "Сеть" } };
const cloud = { entries: [wifi], groups: [], sent: [] };
assert.equal(combine(demo, cloud).rows.length, 501);
const other = { book: secondBook, row: { appeal_id: "UP-0001", text: "Справка" }, progress: "В очереди" };
cloud.entries.push({ ...wifi, row: { ...wifi.row, appeal_id: "extra" } }, other);
cloud.groups.push({ book: firstBook, group: incident });
const live = combine(demo, cloud);
assert.equal(live.rows.length, 503);
assert.equal(live.rows[0].topic.title, "Сеть");
assert.equal(live.rows[3], demo.rows[0]);
assert.equal(live.rows[0].cloud.size, 2);
assert.equal(live.ungrouped.length, 1);
assert.equal(live.ungrouped[0].text, "Справка");
assert.equal(live.groups.length, demo.groups.length + 1);
assert.equal(live.pending.length, 3);
const assignment = { ...cloud.groups.pop(), status: "confirmed", departmentId: "D11" };
firstBook.reviews.wifi = assignment;
cloud.sent.push(assignment);
cloud.entries[0].assignment = cloud.entries[1].assignment = assignment;
const transferred = combine(demo, cloud);
assert.equal(transferred.pending.length, 1);
assert.equal(transferred.rows.length, 503);
assert.equal(transferred.groups[0].decision.dept, "D11");
assert.equal(combine(demo, cloud).rows.length, 503);
assert.equal(demo.rows.length, 500);
const combinedCSV = parse(Files.report(transferred.groups, {}, departments, transferred.ungrouped), {columns:true,bom:true});
assert.equal(combinedCSV.length, 503);
assert.equal(combinedCSV.filter(r => r.appeal_id === "UP-0001").length, 3);
assert.equal(combinedCSV.find(r => r.text === "Сбой Wi-Fi").group_solution_steps, "Проверить сеть");
assert.equal(combinedCSV.find(r => r.text === "Справка").review_status, "В очереди");
assert.equal(combinedCSV.filter(r => r.review_status === "confirmed").length, 2);

// A second upload may use the same ID. Only analyzed groups count, and
// routing the first report must not remove or double-count it.
const one = {book:firstBook,group:{...incident,appeal_ids:["UP-0001"]}};
const two = {book:secondBook,group:{...one.group,signature:"wifi-next"}};
const history = {
  entries:[{...wifi,row:{...wifi.row,building:"3",room:"305"}},
    {...wifi,book:secondBook,row:{...wifi.row,building:"3",room:"305",created_at:"2026-12-18 08:00"},
      classification:{category:"IT",topic:"Нет доступа в интернет через Wi-Fi"}}],
  groups:[two],sent:[one]
};
const historyResult = () => combine({rows:[],groups:[]}, history).recurrences;
assert.equal(historyResult()[0].count, 2);
assert.equal(historyResult()[0].span, 6);
assert.equal(historyResult()[0].count, 2);
history.entries[1].classification.category = "Docs";
assert.equal(historyResult().length, 0);
history.entries[1].classification = null;
assert.equal(historyResult().length, 0);
history.groups = [];
assert.equal(historyResult().length, 0);
console.log("Passed campus memory, date limits, place, topic and cloud history checks.");

// Score the selected labels against the full-dataset analysis. Independent of the engine.
const gold = parse(read("tests/labeled-sample.csv"),{columns:true});
const rowById=new Map(demo.rows.map(r=>[r.appeal_id,r]));
let correct=0,tp=0,fp=0,fn=0;
for (let i=0;i<gold.length;i++) {
  const a=gold[i];
  assert.ok(rowById.has(a.appeal_id));
  if (rowById.get(a.appeal_id).topic.id===a.topic) correct++;
  for (const b of gold.slice(i+1)) {
    const same=groupOf(demo,a.appeal_id)===groupOf(demo,b.appeal_id);
    const expected=a.incident===b.incident;
    if(same&&expected) tp++;
    if(same&&!expected) fp++;
    if(!same&&expected) fn++;
  }
}
console.log("Passed import, evidence, isolation, review, partition, shared workspace, and export checks.");
console.log("Bundled dataset:",members.length,"appeals,",demo.groups.length,"cards,",demo.groups.filter(g=>g.rows.length>1).length,"linked groups.");
console.log("Development sample:",gold.length,"appeals. Topic accuracy",correct+"/"+gold.length+". Pairwise TP",tp,"FP",fp,"FN",fn+".");
console.log("Pairwise precision", (100*tp/(tp+fp)).toFixed(1)+"%, recall",(100*tp/(tp+fn)).toFixed(1)+"%.");
