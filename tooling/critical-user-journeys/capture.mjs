#!/usr/bin/env node
/**
 * Walk each journey's flow in a headless browser and take a screenshot for diagram steps.
 *
 * Usage, from the project's root folder:
 *   node tooling/critical-user-journeys/capture.mjs <out>/capture-plan.json [--only J05,J07] [--headed]
 *
 * Uses the project's own Playwright (`playwright` or `@playwright/test` in its node_modules);
 * it installs nothing. Writes <out>/screens/<journey>-<node>.jpg and <out>/screens.json, the
 * manifest render.py reads. With --only, the other journeys keep their earlier screenshots.
 *
 * Plan: see SKILL.md, section "Capture screenshots". Values that are secrets come from
 * {"env": "NAME"} or {"fromFile": "path", "pattern": "regex with one group"}; they are never
 * printed. A failing step stops that journey only; its error and a debug screenshot (in the
 * system's temporary folder, not in <out>) are reported, and the exit code is 1.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const HIGHLIGHT = "3px solid #e11d48";
const STEP_TIMEOUT = 10_000;

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(2);
}

function parseArgs(argv) {
  const args = { plan: null, only: null, headed: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--headed") args.headed = true;
    else if (arg === "--only") args.only = new Set(String(argv[++i] ?? "").split(",").filter(Boolean));
    else if (arg.startsWith("--only=")) args.only = new Set(arg.slice(7).split(",").filter(Boolean));
    else if (!args.plan) args.plan = arg;
    else fail(`unexpected argument ${arg}`);
  }
  if (!args.plan) fail("usage: capture.mjs <capture-plan.json> [--only J05,J07] [--headed]");
  return args;
}

function loadPlaywright() {
  const require = createRequire(join(process.cwd(), "package.json"));
  for (const name of ["playwright", "@playwright/test"]) {
    try {
      const pw = require(name);
      if (pw.chromium) return pw;
    } catch {
      // try the next package
    }
  }
  fail(
    "Playwright is not in this project's dependencies. Run this from the project's root folder, " +
      "or ask the user before installing it.",
  );
}

/** Replace {name} with a saved variable. Unknown names stay as they are. */
function substitute(text, vars) {
  return String(text).replace(/\{([A-Za-z_][\w]*)\}/g, (all, name) => (name in vars ? vars[name] : all));
}

function resolveValue(value, vars) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "object") return substitute(value, vars);
  let result;
  if (value.env) {
    result = process.env[value.env];
    if (result === undefined || result === "") throw new Error(`environment variable ${value.env} is not set`);
  } else if (value.fromFile) {
    const text = readFileSync(resolve(process.cwd(), value.fromFile), "utf8");
    const match = new RegExp(value.pattern, "m").exec(text);
    if (!match) throw new Error(`pattern not found in ${value.fromFile}`);
    result = match[1] ?? match[0];
  } else if (value.random) {
    const hex = randomBytes(4).toString("hex");
    if (value.random === "email") result = `cuj-${hex}@${value.domain ?? "example.test"}`;
    else if (value.random === "password") result = `Cuj-${randomBytes(12).toString("base64url")}`;
    else result = `${value.prefix ?? "cuj-"}${hex}`;
  } else {
    throw new Error("a value object needs env, fromFile or random");
  }
  if (value.save) vars[value.save] = result;
  return result;
}

function describe(spec) {
  if (spec === undefined) return "";
  if (typeof spec === "string") return `text '${spec}'`;
  const parts = [];
  for (const key of ["role", "name", "label", "text", "placeholder", "css", "testId", "hasText", "nth"]) {
    if (spec[key] !== undefined) parts.push(`${key}=${JSON.stringify(spec[key])}`);
  }
  if (spec.within) parts.push(`within(${describe(spec.within)})`);
  return parts.join(" ");
}

function locate(page, spec, vars) {
  if (typeof spec === "string") return page.getByText(substitute(spec, vars)).first();
  const scope = spec.within ? locate(page, spec.within, vars) : page;
  const exact = spec.exact ?? false;
  const text = (key) => substitute(spec[key], vars);
  let loc;
  if (spec.role) loc = scope.getByRole(spec.role, spec.name === undefined ? {} : { name: text("name"), exact });
  else if (spec.label) loc = scope.getByLabel(text("label"), { exact });
  else if (spec.text) loc = scope.getByText(text("text"), { exact });
  else if (spec.placeholder) loc = scope.getByPlaceholder(text("placeholder"), { exact });
  else if (spec.testId) loc = scope.getByTestId(text("testId"));
  else if (spec.css) loc = scope.locator(text("css"));
  else throw new Error(`a locator needs role, label, text, placeholder, testId or css: ${JSON.stringify(spec)}`);
  if (spec.hasText) loc = loc.filter({ hasText: text("hasText") });
  if (spec.nth !== undefined) loc = loc.nth(spec.nth);
  else loc = loc.first();
  return loc;
}

function stepName(step) {
  const action = ["shot", "goto", "click", "fill", "select", "check", "uncheck", "press", "waitFor", "waitForURL", "wait", "save", "shot", "scrollTo"]
    .find((key) => key in step);
  if (!action) return JSON.stringify(step);
  if (action === "goto" || action === "waitForURL" || action === "wait" || action === "press") return `${action} ${step[action]}`;
  if (action === "shot") return `shot ${step.shot}`;
  if (action === "save") return `save ${step.save}`;
  return `${action} ${describe(step[action])}`;
}

async function settle(page) {
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
}

async function runStep(page, step, ctx) {
  const { vars, baseURL } = ctx;
  if ("shot" in step) {
    // First: a shot may also carry scrollTo or highlight.
    await takeShot(page, step, ctx);
  } else if ("goto" in step) {
    await page.goto(new URL(substitute(step.goto, vars), baseURL).toString());
    await settle(page);
  } else if ("click" in step) {
    await locate(page, step.click, vars).click();
    await settle(page);
  } else if ("fill" in step) {
    await locate(page, step.fill, vars).fill(resolveValue(step.value, vars));
  } else if ("select" in step) {
    await locate(page, step.select, vars).selectOption(step.option ?? { label: resolveValue(step.value, vars) });
  } else if ("check" in step) {
    await locate(page, step.check, vars).check();
  } else if ("uncheck" in step) {
    await locate(page, step.uncheck, vars).uncheck();
  } else if ("press" in step) {
    await page.keyboard.press(step.press);
    await settle(page);
  } else if ("waitFor" in step) {
    await locate(page, step.waitFor, vars).waitFor({ state: step.state ?? "visible" });
  } else if ("waitForURL" in step) {
    await page.waitForURL(substitute(step.waitForURL, vars));
    await settle(page);
  } else if ("wait" in step) {
    await page.waitForTimeout(Number(step.wait));
  } else if ("scrollTo" in step) {
    await bringIntoView(locate(page, step.scrollTo, vars), "top");
  } else if ("save" in step) {
    if (!step.fromUrl) throw new Error("save needs fromUrl, a regular expression with one group");
    const address = new URL(page.url());
    const match = new RegExp(step.fromUrl).exec(address.pathname + address.search);
    if (!match) throw new Error(`fromUrl ${step.fromUrl} did not match the current address`);
    vars[step.save] = match[1] ?? match[0];
  } else {
    throw new Error(`unknown step ${JSON.stringify(step)}`);
  }
}

// Sticky headers and bottom bars cover the edges of the viewport, so "visible" isn't enough.
// "top" puts the element a fifth of the way down; "clear" moves it to the middle only when it
// sits near an edge.
async function bringIntoView(locator, position) {
  await locator.scrollIntoViewIfNeeded();
  await locator.evaluate((el, position) => {
    const rect = el.getBoundingClientRect();
    const height = window.innerHeight;
    let delta = 0;
    if (position === "top") delta = rect.top - height * 0.2;
    else if (rect.top < height * 0.15 || rect.bottom > height * 0.85) delta = rect.top + rect.height / 2 - height / 2;
    if (delta) window.scrollTo({ top: window.scrollY + delta, behavior: "instant" });
  }, position);
}

async function retryIfDetached(action) {
  try {
    return await action();
  } catch (error) {
    if (!/not attached|detached/i.test(String(error?.message))) throw error;
    await new Promise((resolve) => setTimeout(resolve, 500));
    return action();
  }
}

async function takeShot(page, step, ctx) {
  const { vars, journey, screensDir, plan, shots } = ctx;
  if (step.scrollTo) await bringIntoView(locate(page, step.scrollTo, vars), "top");
  else if (step.top !== false) await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  const highlighted = step.highlight ? locate(page, step.highlight, vars) : null;
  if (highlighted) {
    // The page may still re-render after an action and replace the element once.
    await retryIfDetached(async () => {
      await bringIntoView(highlighted, "clear");
      await highlighted.evaluate((el, outline) => {
        el.dataset.cujOutline = el.style.outline;
        el.style.outline = outline;
        el.style.outlineOffset = "2px";
      }, HIGHLIGHT);
    });
  }
  await page.waitForTimeout(plan.shotDelay ?? 250);
  const file = `screens/${journey.id}-${step.shot}.jpg`;
  await page.screenshot({
    path: join(screensDir, `${journey.id}-${step.shot}.jpg`),
    type: "jpeg",
    quality: plan.quality ?? 70,
    fullPage: Boolean(step.fullPage),
    animations: "disabled",
    caret: "hide",
  });
  if (highlighted) {
    await highlighted
      .evaluate((el) => {
        el.style.outline = el.dataset.cujOutline ?? "";
        el.style.outlineOffset = "";
        delete el.dataset.cujOutline;
      }, undefined, { timeout: 2_000 })
      .catch(() => {}); // gone after a re-render: nothing to restore
  }
  shots.push({ node: step.shot, file, ...(step.caption ? { caption: step.caption } : {}) });
}

async function newContext(browser, plan, pw, storageState) {
  let options = {};
  if (plan.device) {
    const device = pw.devices[plan.device];
    if (!device) throw new Error(`unknown Playwright device '${plan.device}'`);
    const rest = { ...device };
    delete rest.defaultBrowserType;
    options = rest;
  }
  if (plan.viewport) options.viewport = plan.viewport;
  options.deviceScaleFactor = plan.deviceScaleFactor ?? 2;
  if (plan.locale) options.locale = plan.locale;
  if (plan.timezoneId) options.timezoneId = plan.timezoneId;
  options.colorScheme = plan.colorScheme ?? "light";
  if (storageState) options.storageState = storageState;
  const context = await browser.newContext(options);
  context.setDefaultTimeout(STEP_TIMEOUT);
  if (plan.css) {
    await context.addInitScript((css) => {
      const add = () => {
        const style = document.createElement("style");
        style.textContent = css;
        document.head.append(style);
      };
      if (document.head) add();
      else document.addEventListener("DOMContentLoaded", add);
    }, plan.css);
  }
  return context;
}

async function runSteps(page, steps, ctx) {
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    try {
      await runStep(page, step, ctx);
    } catch (error) {
      if (step.optional) continue;
      const first = String(error?.message ?? error).split("\n")[0];
      const failure = new Error(`step ${index + 1} (${stepName(step)}): ${first}`);
      failure.page = page;
      throw failure;
    }
  }
}

async function debugShot(page, name) {
  const dir = join(tmpdir(), "critical-user-journeys-debug");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${name}.jpg`);
  await page.screenshot({ path, type: "jpeg", quality: 60 }).catch(() => {});
  return path;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const planPath = resolve(args.plan);
  let plan;
  try {
    plan = JSON.parse(readFileSync(planPath, "utf8"));
  } catch (error) {
    fail(`cannot read ${planPath}: ${error.message}`);
  }
  if (!plan.baseURL) fail("the plan needs baseURL");
  if (!Array.isArray(plan.journeys)) fail("the plan needs a journeys list");
  const pw = loadPlaywright();

  const outDir = dirname(planPath);
  const screensDir = join(outDir, "screens");
  const manifestPath = join(outDir, "screens.json");
  mkdirSync(screensDir, { recursive: true });
  const previous = args.only && existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : null;
  const results = previous?.journeys ?? {};
  const selected = plan.journeys.filter((j) => !args.only || args.only.has(j.id));
  if (args.only) {
    const unknown = [...args.only].filter((id) => !plan.journeys.some((j) => j.id === id));
    if (unknown.length) fail(`not in the plan: ${unknown.join(", ")}`);
  }

  const browserName = plan.browser ?? "chromium";
  const browser = await pw[browserName].launch({ headless: !args.headed });
  const vars = { ...(plan.vars ?? {}) };
  const sessions = {};
  let failed = 0;

  async function signedIn(name) {
    if (!name) return null;
    if (sessions[name] !== undefined) {
      if (sessions[name] instanceof Error) throw sessions[name];
      return sessions[name];
    }
    const login = plan.logins?.[name];
    if (!login) throw new Error(`no login named '${name}' in the plan`);
    const context = await newContext(browser, plan, pw, null);
    const page = await context.newPage();
    try {
      await runSteps(page, login.steps ?? [], { vars, baseURL: plan.baseURL, plan, journey: { id: `login-${name}` }, screensDir, shots: [] });
      sessions[name] = await context.storageState();
    } catch (error) {
      const debug = await debugShot(page, `login-${name}`);
      sessions[name] = new Error(`login '${name}' failed at ${error.message} (debug screenshot: ${debug})`);
    } finally {
      await context.close();
    }
    if (sessions[name] instanceof Error) throw sessions[name];
    return sessions[name];
  }

  for (const journey of selected) {
    for (const name of readdirSync(screensDir)) {
      if (name.startsWith(`${journey.id}-`) && name.endsWith(".jpg")) rmSync(join(screensDir, name));
    }
    const shots = [];
    let error = null;
    let context = null;
    try {
      for (const [setupIndex, setup] of (journey.setup ?? []).entries()) {
        const setupContext = await newContext(browser, plan, pw, await signedIn(setup.as));
        const setupPage = await setupContext.newPage();
        try {
          await runSteps(setupPage, setup.steps ?? [], { vars, baseURL: plan.baseURL, plan, journey, screensDir, shots: [] });
        } catch (setupError) {
          const debug = await debugShot(setupPage, `${journey.id}-setup-${setupIndex + 1}`);
          throw new Error(`setup ${setupIndex + 1}, ${setupError.message} (debug screenshot: ${debug})`);
        } finally {
          await setupContext.close();
        }
      }
      const state = await signedIn(journey.as);
      context = await newContext(browser, plan, pw, state);
      const page = await context.newPage();
      try {
        await runSteps(page, journey.steps ?? [], { vars, baseURL: plan.baseURL, plan, journey, screensDir, shots });
      } catch (stepError) {
        const debug = await debugShot(page, journey.id);
        throw new Error(`${stepError.message} (debug screenshot: ${debug})`);
      }
    } catch (journeyError) {
      error = journeyError.message;
      failed += 1;
    } finally {
      if (context) await context.close();
    }
    results[journey.id] = {
      as: journey.as ?? null,
      ...(journey.note ? { note: journey.note } : {}),
      shots,
      error,
    };
    console.log(error ? `${journey.id}: ${shots.length} screenshots, then failed at ${error}` : `${journey.id}: ${shots.length} screenshots`);
  }
  await browser.close();

  const manifest = {
    generated: new Date().toISOString().slice(0, 10),
    baseURL: plan.baseURL,
    device: plan.device ?? (plan.viewport ? `${plan.viewport.width}x${plan.viewport.height}` : "default"),
    journeys: results,
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const total = Object.values(results).reduce((sum, r) => sum + r.shots.length, 0);
  console.log(`wrote ${manifestPath}: ${total} screenshots in ${Object.keys(results).length} journeys, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => fail(error?.stack ?? String(error)));
