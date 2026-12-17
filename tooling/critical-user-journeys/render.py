#!/usr/bin/env python3
"""Validate a critical-user-journeys JSON file and render it as an HTML preview.

Standard library only. Usage:
    python3 render.py <critical-user-journeys.json> [--md] [--check]

Writes critical-user-journeys.html next to the JSON file. With --md it also writes
critical-user-journeys.md, with each diagram in a fenced mermaid block (GitHub renders
these). With --check it only validates the JSON. When screens.json (written by capture.mjs)
is next to the JSON, the screenshots it lists are added to both.
"""

import argparse
import datetime as dt
import html
import json
import re
import sys
from pathlib import Path

SKILL_DIR = Path(__file__).resolve().parent
TEMPLATE = SKILL_DIR / "template.html"
MERMAID_VERSION = "12.3.0"
MERMAID_URL = f"https://cdnjs.cloudflare.com/ajax/libs/mermaid/{MERMAID_VERSION}/mermaid.min.js"
STATUSES = ("built", "partial", "planned", "unknown")
DIAGRAM_STARTS = (
    "flowchart", "graph", "sequenceDiagram", "stateDiagram", "classDiagram",
    "erDiagram", "gantt", "journey", "mindmap", "timeline",
)
STRING_LISTS = ("why_critical", "decided", "built", "sources")
PLANNED_CLASS = "    classDef planned stroke-dasharray: 5 5"

UI = {
    "en": {
        "title": "Critical user journeys",
        "search": "Search journeys",
        "persona": "Persona",
        "allPersonas": "All",
        "status": "Status",
        "allStatuses": "All statuses",
        "built": "Built",
        "partial": "Partly built",
        "planned": "Planned",
        "unknown": "To check",
        "goal": "Goal",
        "details": "Why, evidence and tests",
        "whyCritical": "Why critical",
        "decidedIn": "Decided in",
        "builtIn": "Built in",
        "sources": "Sources",
        "tests": "Tests",
        "noDecision": "No decision found",
        "notBuilt": "Nothing in the code yet",
        "noTests": "No test covers this yet",
        "decidedYes": "Decided",
        "decidedNo": "No decision",
        "testedYes": "Tested",
        "testedNo": "No test",
        "summaryDecided": "With a decision",
        "summaryTested": "With tests",
        "plannedStep": "Dashed steps are decided but not built yet.",
        "excludedTitle": "Not drawn as journeys",
        "excludedIntro": "Decided items that apply to every screen, operator tools, things the team chose not to build, and needs that still wait for a decision.",
        "openFull": "Open full size",
        "close": "Close",
        "diagramError": "This diagram could not be drawn. Check its Mermaid syntax.",
        "generated": "Generated",
        "journeys": "Journeys",
        "shown": "Shown",
        "none": "No journeys match these filters.",
        "screensTitle": "Screens from the app",
        "screensCount": "Steps with a screenshot: {shots} of {steps}",
        "screensTaken": "Screenshots taken {date} at {url}, on a {device} screen.",
        "screensLegend": "Steps with a coloured border have one: click a step or a thumbnail to open it.",
        "screenOf": "{n} / {total}",
        "previous": "Previous",
        "next": "Next",
    },
    "pl": {
        "title": "Krytyczne ścieżki użytkownika",
        "search": "Szukaj ścieżki",
        "persona": "Persona",
        "allPersonas": "Wszystkie",
        "status": "Status",
        "allStatuses": "Wszystkie statusy",
        "built": "Zbudowane",
        "partial": "Częściowo",
        "planned": "Zaplanowane",
        "unknown": "Do sprawdzenia",
        "goal": "Cel",
        "details": "Dlaczego, dowody i testy",
        "whyCritical": "Dlaczego krytyczne",
        "decidedIn": "Ustalone w",
        "builtIn": "Zbudowane w",
        "sources": "Źródła",
        "tests": "Testy",
        "noDecision": "Nie znaleziono decyzji",
        "notBuilt": "Jeszcze nie ma tego w kodzie",
        "noTests": "Nie ma jeszcze testu",
        "decidedYes": "Ustalone",
        "decidedNo": "Brak decyzji",
        "testedYes": "Przetestowane",
        "testedNo": "Bez testu",
        "summaryDecided": "Z decyzją",
        "summaryTested": "Z testami",
        "plannedStep": "Kroki z przerywaną linią są ustalone, ale jeszcze niezbudowane.",
        "excludedTitle": "Nie są ścieżkami",
        "excludedIntro": "Ustalone rzeczy, które dotyczą każdego ekranu, narzędzia operatora, rzeczy, których zespół postanowił nie budować, i potrzeby, które wciąż czekają na decyzję.",
        "openFull": "Otwórz w pełnym rozmiarze",
        "close": "Zamknij",
        "diagramError": "Nie udało się narysować tego diagramu. Sprawdź składnię Mermaid.",
        "generated": "Wygenerowano",
        "journeys": "Ścieżki",
        "shown": "Widoczne",
        "none": "Żadna ścieżka nie pasuje do filtrów.",
        "screensTitle": "Ekrany z aplikacji",
        "screensCount": "Kroki ze zrzutem ekranu: {shots} z {steps}",
        "screensTaken": "Zrzuty ekranu z {date}, z {url}, na ekranie {device}.",
        "screensLegend": "Kroki z kolorową ramką mają zrzut: kliknij krok albo miniaturę, żeby go otworzyć.",
        "screenOf": "{n} / {total}",
        "previous": "Poprzedni",
        "next": "Następny",
    },
    "uk": {
        "title": "Критичні користувацькі сценарії",
        "search": "Пошук сценарію",
        "persona": "Персона",
        "allPersonas": "Усі",
        "status": "Статус",
        "allStatuses": "Усі статуси",
        "built": "Зроблено",
        "partial": "Частково",
        "planned": "Заплановано",
        "unknown": "Перевірити",
        "goal": "Мета",
        "details": "Чому, докази і тести",
        "whyCritical": "Чому критичне",
        "decidedIn": "Погоджено в",
        "builtIn": "Зроблено в",
        "sources": "Джерела",
        "tests": "Тести",
        "noDecision": "Рішення не знайдено",
        "notBuilt": "У коді цього ще немає",
        "noTests": "Тесту ще немає",
        "decidedYes": "Погоджено",
        "decidedNo": "Немає рішення",
        "testedYes": "Протестовано",
        "testedNo": "Без тесту",
        "summaryDecided": "З рішенням",
        "summaryTested": "З тестами",
        "plannedStep": "Пунктирні кроки погоджено, але ще не зроблено.",
        "excludedTitle": "Не є сценаріями",
        "excludedIntro": "Погоджені речі, що стосуються кожного екрана, інструменти оператора, речі, які команда вирішила не робити, і потреби, що ще чекають на рішення.",
        "openFull": "Відкрити на повний розмір",
        "close": "Закрити",
        "diagramError": "Не вдалося намалювати діаграму. Перевірте синтаксис Mermaid.",
        "generated": "Згенеровано",
        "journeys": "Сценарії",
        "shown": "Показано",
        "none": "Жоден сценарій не відповідає фільтрам.",
        "screensTitle": "Екрани застосунку",
        "screensCount": "Кроки зі знімком екрана: {shots} з {steps}",
        "screensTaken": "Знімки екрана від {date}, з {url}, на екрані {device}.",
        "screensLegend": "Кроки з кольоровою рамкою мають знімок: натисніть крок або мініатюру, щоб відкрити його.",
        "screenOf": "{n} / {total}",
        "previous": "Попередній",
        "next": "Наступний",
    },
}


class Problem(Exception):
    """A file that cannot be read or parsed."""


def load(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise Problem(f"cannot read {path}: {error}") from error


def diagram_text(journey: dict) -> str:
    diagram = journey.get("diagram", "")
    if isinstance(diagram, list):
        text = "\n".join(str(line) for line in diagram)
    else:
        text = str(diagram)
    first_line = text.strip().split("\n", 1)[0].strip()
    if (":::planned" in text and first_line.startswith(("flowchart", "graph"))
            and "classDef planned" not in text):
        text = text.rstrip("\n") + "\n" + PLANNED_CLASS
    return text


def personas_of(data: dict) -> list:
    declared = data.get("personas")
    if declared:
        return declared
    seen = []
    for journey in data.get("journeys", []):
        if isinstance(journey, dict) and journey.get("persona") not in seen:
            seen.append(journey.get("persona"))
    return [{"id": persona, "label": persona} for persona in seen]


def is_string_list(value) -> bool:
    return isinstance(value, list) and all(isinstance(item, str) for item in value)


def validate(data: dict) -> list:
    if not isinstance(data, dict):
        return ["top level must be a JSON object"]
    errors = []
    for key in ("lang", "journeys"):
        if key not in data:
            errors.append(f"missing top-level key '{key}'")
    journeys = data.get("journeys", [])
    if not isinstance(journeys, list):
        return errors + ["'journeys' must be a list"]
    personas = {p.get("id") for p in personas_of(data) if isinstance(p, dict)}
    ids = set()
    for index, journey in enumerate(journeys):
        if not isinstance(journey, dict):
            errors.append(f"journeys[{index}] must be an object")
            continue
        label = f"journeys[{index}] ({journey.get('id', '?')})"
        for key in ("id", "title", "persona", "status", "diagram"):
            if not journey.get(key):
                errors.append(f"{label}: missing '{key}'")
        if journey.get("id") in ids:
            errors.append(f"{label}: duplicate id")
        ids.add(journey.get("id"))
        if journey.get("status") not in STATUSES:
            errors.append(f"{label}: status must be one of {', '.join(STATUSES)}")
        if personas and journey.get("persona") not in personas:
            errors.append(f"{label}: persona '{journey.get('persona')}' is not listed in personas")
        for key in STRING_LISTS:
            if key in journey and not is_string_list(journey[key]):
                errors.append(f"{label}: '{key}' must be a list of strings")
        tests = journey.get("tests", [])
        if not isinstance(tests, list) or not all(
                isinstance(t, dict) and isinstance(t.get("file"), str) and isinstance(t.get("title"), str)
                for t in tests):
            errors.append(f"{label}: 'tests' must be a list of {{file, title}} objects")
        text = diagram_text(journey).strip()
        first_line = text.split("\n", 1)[0].strip() if text else ""
        if not first_line.startswith(DIAGRAM_STARTS):
            errors.append(f"{label}: diagram must start with a Mermaid type, such as 'flowchart TD'")
        if "```" in text:
            errors.append(f"{label}: diagram must not contain code fences")
    excluded = data.get("excluded", [])
    if not isinstance(excluded, list):
        errors.append("'excluded' must be a list")
    else:
        for index, item in enumerate(excluded):
            if not (isinstance(item, dict) and item.get("item") and item.get("reason")):
                errors.append(f"excluded[{index}] needs 'item' and 'reason'")
    return errors


def ui_for(lang: str) -> dict:
    return UI.get(lang, UI["en"])


def load_screens(out_dir: Path, data: dict) -> tuple:
    """Read screens.json (written by capture.mjs) next to the JSON, if it is there.

    Returns (meta, shots by journey id, warnings). Screenshots whose file is missing are left
    out; a node that isn't in the diagram is kept but warned about."""
    path = out_dir / "screens.json"
    if not path.exists():
        return None, {}, []
    manifest = load(path)
    warnings = []
    journeys = {j.get("id"): j for j in data.get("journeys", []) if isinstance(j, dict)}
    shots_by_id = {}
    for journey_id, entry in (manifest.get("journeys") or {}).items():
        if journey_id not in journeys:
            warnings.append(f"screens.json: {journey_id} is not a journey; skipped")
            continue
        text = diagram_text(journeys[journey_id])
        kept = []
        for shot in entry.get("shots", []):
            node, file = shot.get("node"), shot.get("file")
            if not node or not file or not (out_dir / file).is_file():
                warnings.append(f"{journey_id}: screenshot {file or '?'} is missing; skipped")
                continue
            if not re.search(rf"(?<![\w-]){re.escape(node)}(?![\w-])", text):
                warnings.append(f"{journey_id}: node '{node}' is not in the diagram")
            kept.append({k: shot[k] for k in ("node", "file", "caption") if shot.get(k)})
        if entry.get("error"):
            warnings.append(f"{journey_id}: capture stopped early: {entry['error']}")
        shots_by_id[journey_id] = {"shots": kept, "note": entry.get("note", "")}
    meta = {key: manifest.get(key, "") for key in ("generated", "baseURL", "device")}
    return meta, shots_by_id, warnings


def html_payload(data: dict, screens: tuple = (None, {}, [])) -> dict:
    meta, shots_by_id, _ = screens
    journeys = []
    for journey in data["journeys"]:
        item = dict(journey)
        item["diagram"] = diagram_text(journey)
        for key in ("goal",):
            item.setdefault(key, "")
        for key in ("why_critical", "decided", "built", "sources", "tests"):
            item.setdefault(key, [])
        captured = shots_by_id.get(journey["id"], {})
        item["screens"] = captured.get("shots", [])
        item["screensNote"] = captured.get("note", "")
        journeys.append(item)
    return {
        "lang": data["lang"],
        "ui": ui_for(data["lang"]),
        "project": data.get("project", {}),
        "personas": personas_of(data),
        "journeys": journeys,
        "excluded": data.get("excluded", []),
        "generated": dt.date.today().isoformat(),
        "screensMeta": meta if shots_by_id else None,
    }


def render_html(data: dict, screens: tuple = (None, {}, [])) -> str:
    payload = html_payload(data, screens)
    blob = json.dumps(payload, ensure_ascii=False)
    blob = (blob.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
                .replace("\u2028", "\\u2028").replace("\u2029", "\\u2029"))
    project = data.get("project", {}).get("name", "")
    title = payload["ui"]["title"]
    if project:
        title = f"{project} · {title}"
    template = TEMPLATE.read_text(encoding="utf-8")
    return (template.replace("__LANG__", html.escape(data["lang"]))
                    .replace("__TITLE__", html.escape(title))
                    .replace("__MERMAID_URL__", html.escape(MERMAID_URL))
                    .replace("__DATA__", blob))


def bullet_list(items: list, empty: str) -> list:
    return [f"  - {item}" for item in items] if items else [f"  - {empty}"]


def render_markdown(data: dict, screens: tuple = (None, {}, [])) -> str:
    _, shots_by_id, _ = screens
    ui = ui_for(data["lang"])
    personas = {p.get("id"): p.get("label", p.get("id")) for p in personas_of(data)}
    project = data.get("project", {}).get("name", "")
    heading = f"{project} · {ui['title']}" if project else ui["title"]
    lines = [f"# {heading}", ""]
    for journey in data["journeys"]:
        tests = [f"{t['file']}: {t['title']}" for t in journey.get("tests", [])]
        lines += [
            f"## {journey['id']} · {journey['title']}",
            "",
            f"- **{ui['persona']}:** {personas.get(journey['persona'], journey['persona'])}",
            f"- **{ui['status']}:** {ui[journey['status']]}",
        ]
        if journey.get("goal"):
            lines.append(f"- **{ui['goal']}:** {journey['goal']}")
        lines.append(f"- **{ui['decidedIn']}:**")
        lines += bullet_list(journey.get("decided", []), ui["noDecision"])
        lines.append(f"- **{ui['builtIn']}:**")
        lines += bullet_list(journey.get("built", []), ui["notBuilt"])
        lines.append(f"- **{ui['tests']}:**")
        lines += bullet_list(tests, ui["noTests"])
        lines += ["", "```mermaid", diagram_text(journey), "```", ""]
        shots = shots_by_id.get(journey["id"], {}).get("shots", [])
        if shots:
            lines += [f"**{ui['screensTitle']}**", ""]
            lines += [f"![{shot.get('caption') or shot['node']}]({shot['file']})" for shot in shots]
            lines.append("")
    excluded = data.get("excluded", [])
    if excluded:
        lines += [f"## {ui['excludedTitle']}", "", ui["excludedIntro"], ""]
        for item in excluded:
            source = f" ({item['source']})" if item.get("source") else ""
            lines.append(f"- **{item['item']}**{source}: {item['reason']}")
        lines.append("")
    return "\n".join(lines)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Render critical user journeys as an HTML preview.")
    parser.add_argument("source", type=Path, help="path to critical-user-journeys.json")
    parser.add_argument("--md", action="store_true", help="also write critical-user-journeys.md")
    parser.add_argument("--check", action="store_true", help="validate only, write nothing")
    args = parser.parse_args(argv)

    try:
        data = load(args.source)
    except Problem as problem:
        print(f"error: {problem}", file=sys.stderr)
        return 2

    errors = validate(data)
    if errors:
        for error in errors:
            print(f"error: {error}", file=sys.stderr)
        return 1
    if data["lang"] not in UI:
        print(f"warning: no interface text for '{data['lang']}'; the preview text is in English",
              file=sys.stderr)
    out_dir = args.source.resolve().parent
    try:
        screens = load_screens(out_dir, data)
    except Problem as problem:
        print(f"error: {problem}", file=sys.stderr)
        return 2
    for warning in screens[2]:
        print(f"warning: {warning}", file=sys.stderr)
    shot_count = sum(len(entry["shots"]) for entry in screens[1].values())
    if args.check:
        print(f"ok: {len(data['journeys'])} journeys, {len(data.get('excluded', []))} exclusions, "
              f"{shot_count} screenshots")
        return 0

    html_path = out_dir / "critical-user-journeys.html"
    html_path.write_text(render_html(data, screens), encoding="utf-8")
    print(f"wrote {html_path}" + (f" with {shot_count} screenshots from screens/" if shot_count else ""))
    if args.md:
        md_path = out_dir / "critical-user-journeys.md"
        md_path.write_text(render_markdown(data, screens), encoding="utf-8")
        print(f"wrote {md_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
