"""Build the portable UniPulse demo with Python's standard library."""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def read_csv(name):
    with (ROOT / "Tasks" / f"UniPulse_CHGU_{name}_v2.csv").open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def build():
    template = (ROOT / "src" / "page.html").read_text(encoding="utf-8")
    dataset = {"appeals": read_csv("appeals"), "departments": read_csv("departments")}
    data = json.dumps(dataset, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    scripts = ["vendor/csv-parse-5.5.5.js", "src/topics.js", "src/solutions.js", "src/analysis.js", "src/files.js",
               "src/graphics.js", "src/cloud.js", "src/memory.js", "src/workspace.js", "src/app.js"]
    compiled = []
    for path in scripts:
        code = (ROOT / path).read_text(encoding="utf-8")
        compiled.append(f"<script>\n{code}\n</script>")
    license_text = (ROOT / "vendor/csv-parse.LICENSE").read_text(encoding="utf-8")
    html = template.replace("/* STYLES */", (ROOT / "src/style.css").read_text(encoding="utf-8"))
    html = html.replace("<!-- SCRIPTS -->", "\n".join(compiled))
    config_path = ROOT / "src" / "firebase-config.json"
    config = json.loads(config_path.read_text()) if config_path.exists() else {}
    config_data = json.dumps(config).replace("<", r"\u003c")
    html = html.replace("<!-- DATA -->", f'<script id="firebase-config" type="application/json">{config_data}</script><!-- DATA -->')
    html = html.replace("<!-- DATA -->", f'<script id="dataset" type="application/json">{data}</script>')
    (ROOT / "index.html").write_text(html + f"\n<!-- csv-parse 5.5.5\n{license_text}\n-->\n", encoding="utf-8")


if __name__ == "__main__":
    build()
