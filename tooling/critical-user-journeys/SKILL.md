---
name: critical-user-journeys
description: Map a product's critical user journeys as Mermaid flow diagrams and render a browsable HTML preview. Use when the user runs /critical-user-journeys, or asks for the critical user journeys, user flows or a journey map of a repository.
disable-model-invocation: true
argument-hint: "[lang=en|pl|uk] [out=<dir>] [md] [yes] [screens[=<url>]] [screens-only]"
---

# Critical user journeys

Arguments: `$ARGUMENTS`

Parse the arguments in any order:
- `lang=<code>`: language of the diagram labels and of the preview's own text. `en` by default. The preview has interface text for `en`, `pl` and `uk`. For another code, write the diagrams in it and keep the preview's text in English.
- `out=<dir>`: output folder, `./critical-user-journeys` by default. Write only into it.
- `md`: also write `critical-user-journeys.md`, the same journeys with fenced Mermaid blocks, which GitHub renders.
- `yes`: skip the confirmation in step 3.
- `screens` or `screens=<url>`: also walk each journey in the running app and attach screenshots to its steps (step 5). `<url>` is the app's address; without it, use the local development server the project documents. Off by default.
- `screens-only`: keep the journeys and diagrams of the previous run, skip steps 2 to 4, and only take the screenshots again (step 5) and render (step 6).

## 1. Read the previous run

If `<out>/critical-user-journeys.json` exists, read it. Keep the IDs and titles that still apply, so the numbering stays stable between runs. New journeys take the next free ID; existing IDs are never renumbered. When a journey is split or merged, the part closest to the old one keeps its ID. If `lang` changed, rewrite the text in the new language and keep the IDs.

## 2. Gather evidence

Build two inventories. Read whichever of these sources exist, and note the ones that are missing. With many documents, read headings and decision sections first, then only the parts you need.

**Decided: what the team has agreed people can do**
1. Goals and personas: `GOALS.md`, `README.md`, product or vision documents. Copy every persona's needs item by item.
2. Hard rules: `PRINCIPLES.md` or similar, mainly the non-negotiable constraints.
3. Domain model: concept descriptions with their lifecycles and invariants, and domain decisions (for example `DOMAIN-MODEL/` and its `decisions/`). Skip superseded decisions. Every decision that says who can do what is a journey or a step in one.
4. Architecture decisions (ADRs), only those that change what people do, such as sign-in methods, notifications or languages.
5. Product specs: views, flows, journeys and use cases, including their lists of states to design.
6. Plans: the roadmap, phase documents with their acceptance criteria, and backlog tasks. Given/When/Then criteria are journey steps.

**Built: what exists in the code**
7. Routes and navigation: `app/**/page.tsx`, `pages/**`, router files, the main navigation component.
8. End-to-end tests: test titles from `e2e/`, `tests/e2e/`, Playwright or Cypress specs. Read titles, not the test code.
9. The UI message catalogue, such as `messages/<lang>.json`: which screens and buttons exist, and their exact wording. Notification texts show which changes people are told about.

## 3. Choose the journeys

A journey is one persona's goal that ends in a visible outcome, such as "miss a class and make it up".
- Split a journey when the persona changes. Merge steps that always happen together.
- These are exclusions, not journeys: screens with no goal of their own (choosing a language), rules that apply to every screen (time zones, translations, security headers), operator tools, and anything the team decided not to build.
- A journey is critical if at least one of these holds: it serves a success criterion; it touches a non-negotiable constraint; a primary persona performs it often; it changes bookings, money or personal data in a way that is hard to undo. Write the reason down.
- **Coverage:** every item of the decided inventory ends up in a journey, as a step in one, or in the exclusions with a reason. A need that nothing describes yet (no decision, plan or code) goes to the exclusions as needing a decision; it is not drawn from a guess.
- Record the evidence for each journey in three lists: `decided` (the documents that establish it), `built` (routes, screens and message keys) and `tests`.
- Status, from reading code and tests, not from running them:
  - `built`: decided, the routes exist, and tests cover the whole flow.
  - `partial`: some steps exist, while others have no test or aren't built yet.
  - `planned`: decided, with nothing in the code yet.
  - `unknown`: code exists without a decision, or the evidence can't tell.

Unless `yes` was given, show the journeys as a table (id, title, persona, status, decided yes or no, tested yes or no, one-line reason), marking new and changed IDs since the previous run, followed by the exclusions with their reasons. Ask the user to keep, merge or drop items before drawing. Continue once they confirm.

## 4. Draw

Generate `<out>/critical-user-journeys.json` with a short Python script kept outside `<out>`, such as in a temporary folder. Mermaid labels are full of double quotes; `json.dump` escapes them reliably, while hand-written JSON tends to break. Schema:

```json
{
  "project": {"name": "Example", "description": "One line."},
  "lang": "en",
  "personas": [{"id": "member", "label": "Member and parent"}],
  "journeys": [
    {
      "id": "J04",
      "title": "Miss a class and make it up",
      "persona": "member",
      "goal": "One sentence on what the person wants.",
      "status": "built",
      "why_critical": ["Changes bookings; the deadline rules must hold"],
      "decided": ["docs/DOMAIN-MODEL/decisions/DMD-...: absence notice before a per-facility deadline"],
      "built": ["src/app/my-week/page.tsx", "messages/en.json: 'I will miss this class'"],
      "tests": [{"file": "e2e/my-week.spec.ts", "title": "the member gives an absence notice in time"}],
      "diagram": ["flowchart TD", "    start([\"Member opens My week\"]) --> next[\"Next class\"]"]
    }
  ],
  "excluded": [
    {"item": "Choosing a language", "source": "PRINCIPLES.md, constraint 5", "reason": "Applies to every screen"}
  ]
}
```

`diagram` is a list of lines, or a single string with newlines.

Diagram rules:
- One diagram per journey, 6 to 18 nodes. If a flow is longer, split it into two journeys and link them in their goals.
- Start with `flowchart TD`. Use `sequenceDiagram` only when two people act at the same moment, such as a contested last place, and `stateDiagram-v2` for a lifecycle.
- Write every label in `lang`. Use UI text exactly as the app shows it in that language, from the message catalogue when there is one.
- Name the rule in every decision node: "Before the notice deadline?", not "Check".
- Follow the decided rules exactly, including what a person is not shown or cannot do.
- Mark steps that are decided but not built yet with `:::planned`, as in `google["Sign in with Google"]:::planned`. The renderer draws them dashed.
- Put each label in double quotes when it contains punctuation.

## 5. Capture screenshots (only with `screens` or `screens-only`)

Walk each journey in the running app and take a phone-size screenshot for its steps. The preview shows them as thumbnails under the diagram, outlines the steps that have one, and opens a screenshot large when a thumbnail or a step is clicked.

Rules:
- **Where:** only the app the user is developing, on a local development host (`localhost`, `127.0.0.1`, `[::1]`, or a name ending in `.localhost` or `.test`), or a test environment the user named in this request. Never production, and never a database that holds real people's data. If the app isn't running, start it the way the project documents, with the preview tool when there is one.
- **Accounts:** only test accounts from the project's seed or fixture files or its demo documentation, or accounts the plan creates with random values on a local host. Never ask for or use a real password. Refer to a password with `{"fromFile": …, "pattern": …}` or `{"env": …}`; never write it into the plan, a command or the chat.
- **Data:** walking a flow changes data (requests sent, notices given). Before capturing, reset the test data with the project's own command if it has one, such as a demo seed, and say which command you ran. If the reset could delete anything but test data, or there is no such command, ask first. Reset again afterwards.
- **Tools:** the runner uses the project's own Playwright and installs nothing. If the project has none, ask before installing it.

**Plan.** Generate `<out>/capture-plan.json` with a short script, as in step 4, and keep it: `screens-only` reuses it. Before writing steps, open the screens in a browser and read their accessibility tree (not screenshots) for roles, names and labels; take button text from the message catalogue. Example:

```json
{
  "baseURL": "http://localhost:3000",
  "device": "Pixel 7",
  "locale": "en-US",
  "css": "nextjs-portal { display: none !important; }",
  "logins": {
    "member": {"steps": [
      {"goto": "/sign-in"},
      {"fill": {"label": "E-mail"}, "value": "member@example.test"},
      {"fill": {"label": "Password"}, "value": {"fromFile": "prisma/seed.ts", "pattern": "member@example\\.test\",\\s*password: \"([^\"]+)\""}},
      {"click": {"role": "button", "name": "Sign in", "exact": true}},
      {"waitForURL": "**/facilities/**"},
      {"save": "facility", "fromUrl": "/facilities/([^/]+)"}
    ]}
  },
  "journeys": [
    {"id": "J05", "as": "member", "steps": [
      {"goto": "/facilities/{facility}/my-week"},
      {"shot": "start", "highlight": {"role": "button", "name": "I'll miss this"}},
      {"click": {"role": "button", "name": "I'll miss this"}},
      {"shot": "intime"}
    ]}
  ]
}
```

- Steps: `goto`, `click`, `fill` with `value`, `select` with `value`, `check`, `uncheck`, `press`, `waitFor`, `waitForURL`, `wait` (milliseconds), `scrollTo`, `save` with `fromUrl` (a regular expression with one group), and `shot`. `optional: true` lets a step fail without stopping the journey.
- Locators: `role` with `name`, `label`, `text`, `placeholder`, `testId` or `css`, plus `exact`, `hasText`, `nth` and `within` (another locator). Without `nth` the first match is used.
- Values: a string, where `{name}` is a saved variable; `{"env": "NAME"}`; `{"fromFile": "path", "pattern": "regex with one group"}`; or `{"random": "email" | "password" | "text"}`, with `"save": "name"` to reuse it later.
- `shot`: the diagram node ID, so each step has at most one screenshot. Optional: `caption` (otherwise the node's own label), `highlight` (outlines the element to press next), `scrollTo` (puts that element near the top of the screen, clear of a sticky header; use it for messages that appear further down), `fullPage`. Without `scrollTo` the screenshot shows the top of the page.
- Plan options: `device` (a Playwright device name) or `viewport`, `deviceScaleFactor` (2 by default), `locale` (so the app shows `lang`), `colorScheme`, `css` (added to every page, for example to hide a development badge), `quality` (JPEG, 70 by default).

Which steps get a screenshot:
- A step that shows a screen or an on-screen message. Skip decision nodes unless the screen itself shows the choice, and skip e-mails, background work and `:::planned` steps.
- Sign in as the journey's persona (`as`, a key of `logins`; `null` for signed-out steps). If no test account has that role, use one that sees the same screen and say so in the journey's `note`, written in `lang`. If none does, leave the journey out of the plan and report it.
- Order the journeys so that earlier ones create what later ones need, or add steps without `shot`. When another persona must prepare something first, give the journey `"setup": [{"as": "coordinator", "steps": [...]}]`; setup runs before the journey and takes no screenshots.

**Run** from the project's root folder: `node tooling/critical-user-journeys/capture.mjs <out>/capture-plan.json`, with `--only J05,J07` to retake some journeys. It writes `<out>/screens/<id>-<node>.jpg` and `<out>/screens.json`, and prints one line per journey. A failing step stops only its journey: fix the plan, using the error and the debug screenshot it names, and retake that journey with `--only`. Open a few screenshots to check that they show the intended screen and only test data.

## 6. Check and render

Run `python3 tooling/critical-user-journeys/render.py <out>/critical-user-journeys.json`, adding `--md` when asked. The script validates the structure and writes `critical-user-journeys.html` next to the JSON. When `<out>/screens.json` exists, it adds the screenshots and warns about missing files and node IDs that aren't in the diagram; the HTML then needs the `screens/` folder next to it. It does not parse Mermaid: a diagram with bad syntax shows an error message in the preview, so open the HTML and fix any diagram that shows one.

## 7. Report

Give the output paths; the number of journeys and the selection rule; the status counts; the coverage (how many decided items became journeys, steps or exclusions); journeys without tests, and code without a decision; sources that were missing; and what was not verified: Mermaid syntax unless you opened the preview, test runs, and the accuracy of statuses. With screenshots, also give how many steps have one, the journeys without any and why, the accounts used in place of a persona, the failing steps, and the reset commands you ran.
