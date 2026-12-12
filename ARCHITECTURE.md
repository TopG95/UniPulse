# UniPulse v1 architecture and MVP plan

A university reviewer needs to decide whether several reports warrant one investigation and who should check it. V1 delivers that decision in a portable, Russian-language web app. The smallest complete workflow is **load a fresh file → inspect a proposed incident → verify its evidence → correct the group or route → export the decision**.

## Architecture

```mermaid
flowchart LR
    A[Appeals CSV] --> B[Parse and validate]
    B --> C[Classify text and extract details]
    D[Russian reference phrases] --> C
    C --> E[Group compatible reports]
    F[Department directory] --> G[Review card]
    E --> G
    G -->|Remove or restore a member| E
    G -->|Confirm or request clarification| H[Tab session]
    H --> I[Evidence CSV]
```

| Component | Implementation and reason |
|---|---|
| Distribution | Python's standard library reads the organizer CSVs and bundles scripts, styles, and data into one HTML file. The judge can open it offline on a clean laptop. See [build.py](build.py). |
| File I/O | The bundled MIT-licensed **csv-parse 5.5.5** handles quoting, multiline records, and delimiters. The import boundary validates headers, IDs, text, and supplied timestamps before replacing a dataset. CSV export emits one row per source appeal. See [files.js](src/files.js). |
| Classification | A nearest-prototype classifier uses binary term frequency, inverse document frequency, and cosine similarity. Character trigrams and weighted Russian vocabulary features capture spelling variants, inflections, and domain synonyms. The highest-scoring reference phrase appears in the source card. See [analysis.js](src/analysis.js) and [topics.js](src/topics.js). |
| Incident grouping | The engine compares topic, time, building, room, and service-specific details. It retains single reports, flags secondary evidence, and treats a proposed link as a hypothesis. Group IDs derive from source IDs. |
| Routing | Each reference topic identifies a suggested directory entry and verification action. Cards show the department's responsibilities from the supplied CSV. The reviewer can select another entry and confirm or request clarification. |
| Browser interface | HTML, CSS Grid, native dialogs, and Canvas 2D support the dashboard, evidence drawer, searchable appeals, department directory, and upload preview. The original activity artwork is generated from the current file. See [app.js](src/app.js), [style.css](src/style.css), and [graphics.js](src/graphics.js). |
| Review state | One analyst works in one tab. A session snapshot contains the current dataset, separated appeal IDs, and review decisions. A changed group loses its previous approval. Fresh imports start a new review. |

## How the analysis makes a decision

1. **Keep the source.** Preserve each input ID and message. Normalize a separate copy for analysis, remove common conversational boilerplate, and extract Russian text features, room mentions, building hints, dates, floors, and cohort codes. Keep conflicting room or building evidence visible.
2. **Classify the symptom.** Rank the curated example phrases by weighted cosine similarity. A low score or a close, low-scoring tie produces “Тема требует уточнения”. The vocabulary distinguishes portal availability, sign-in problems, and password recovery, which can lead to different actions.
3. **Propose an incident.** Process rows with specified buildings first, ordered by time within each pass. For room-based incidents require a shared room. For site incidents require a shared known building. Bound the full physical incident span to four hours. Service issues allow up to eight hours with common details or sufficient similarity to the group's reference message. Conflicting known locations, cohorts, or event details block a link. Missing timestamps keep reports separate. These windows are initial engineering choices.
4. **Handle an indirect report.** A room-specific UComplex availability report can join a unique network group when two direct network reports in that room lie within 35 minutes of it. The original UComplex topic stays visible. A separate sign-in or forgotten-password case keeps its own route.
5. **Expose the evidence.** Calculate counts and time span from the actual members. Show the reference phrase, room provenance, known location, and original text. Allow a reviewer to detach a report, restore it, choose the department, or flag the decision for clarification. Export both the suggested and selected department.

## Design decisions

The overview puts the period, total volume, and review queue above detailed navigation. The dark activity panel draws a contour chart whose upper edge represents message volume. Hovering or using the arrow keys reveals the exact date bucket and count. The chart fills gaps for days with zero reports and groups long periods into at most 30 buckets.

The lavender workspace controls, muted topic colors, purpose-drawn icons, and neutral evidence cards keep the visual hierarchy consistent across screens. Topic and status labels accompany the colors. The reviewer can trace an ID, change a decision, and return to the queue on desktop or mobile.

## Delivered MVP and acceptance evidence

| Priority | Outcome | Acceptance check |
|---|---|---|
| P0 · Working pipeline | A fresh anonymized file can be imported and analyzed during the defense. | The 12-appeal jury sample replaces the 500-appeal demo. A duplicate ID fails validation while the current workspace remains available. |
| P0 · Verifiable grouping | Every appeal belongs to exactly one card. | All 500 IDs are accounted for. Network, heating, another building, and another week are exercised in the checks. |
| P0 · Human decision | A reviewer can correct a faulty link and route. | Detach J-03, restore it, change the destination, confirm, then inspect its exported row. |
| P1 · Management overview | A reviewer can find the largest pending incident and drill into source text. | Overview metrics open filtered views. Search by ID, incident title, text, room, or department as appropriate. |
| P1 · Demo presentation | The app opens offline, and the activity art reflects new input. | Desktop and 390-pixel mobile layouts were exercised in WebKit. The browser flow covered import, review, correction, search, directory navigation, and export. |

## What has been measured

The supplied 500 appeals produce **74 multi-report groups and 132 single-report cards** in this build. These counts are model outputs. The organizers did not supply gold incident labels.

The repository includes 58 manually interpreted development examples from the supplied data. The checks run analysis over all 500 records, then score topic predictions and pairs within those 58 examples. The reference vocabulary was developed while inspecting the same synthetic dataset. These figures describe the development sample. [Sample labels](tests/labeled-sample.csv) · [Reproducible checks](tests/check.cjs)

| Measure | Observed |
|---|---|
| Topic classification | 56 of 58 correct, 96.6% |
| Grouping precision | 36 correct links among 36 proposed links, 100% on this sample |
| Grouping recall | 36 recovered links among 44 labeled links, 81.8% on this sample |

The main observed tradeoff is fragmentation. A four-hour window can split a longer-running software incident, and sparse service reports can lack details needed to link them. Unfamiliar Russian phrasing can also lead to an incorrect topic or an abstention. The system infers candidate incidents. A verified root cause requires follow-up by the department.

## Remaining hackathon plan

| When | Deliverable | Completion condition |
|---|---|---|
| Next 45 minutes | An independent evaluation batch | A teammate writes and labels 30–50 new appeals before running the system. Include different buildings sharing a room number, a repeated incident days later, incomplete metadata, and indirect reports. Freeze the labels. |
| Next 45 minutes | A fair time comparison | Two reviewers each triage the same two batches using opposite tool assignments. Time through a verified route and source IDs, including corrections. Record mistakes, median assisted and manual times, and batch sizes. |
| Next 45 minutes | One targeted improvement | Inspect false merges and missed links on development examples. Adjust one feature family or grouping rule and rerun the checks. Keep the independent batch untouched until the final measurement. |
| Final 30 minutes | Rehearsed defense | Run the three-minute demo on the presentation laptop offline. Present the independent quality result, human-review time, one failure case, and the proposed pilot. |

For a ЧГУ pilot, one intake team can review anonymized exports and compare proposed routes against staff decisions. A shared deployment would add authenticated reviewers, persistent case history, and a department-owned routing directory. The classifier interface is the point to trial a local multilingual sentence encoder if unseen paraphrases account for most misses. Compare it with the v1 baseline on frozen labels before adopting it.

Human time savings and performance on a jury-provided file remain unmeasured.

## Cloud AI extension

The **Облачный ИИ** workspace uses authenticated callable functions to save submissions and Firestore listeners to display job progress. Cloud Tasks advances checkpointed classification, grouping, and recommendation stages. OpenAI produces all three outputs. Structured schemas and source-ID coverage checks validate results before a completed run is published.

Source appeals, result groups, human corrections, and review decisions have separate records. Dataset revisions prevent stale jobs from replacing current results. An unavailable provider configuration leaves submissions waiting. The original local analysis remains accessible through the labeled demonstration workspace.

Setup, function interfaces, key activation, and verification limits are recorded in [Cloud setup](docs/CLOUD.md).
