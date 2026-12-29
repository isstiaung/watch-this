// The setup screen: what's on this computer, what's missing, and how to get it.
// The server does all the looking and testing (toolkit.py). This page shows its answer.

import { get, post } from "/api.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const TICK = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="m2.5 7.5 3 3 6-7"/></svg>';
const CROSS = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 3v5M7 11v.01"/></svg>';
const SDK_PAGE = "https://developer.garmin.com/connect-iq/sdk/";
const SYSTEMS = { mac: "Mac", windows: "Windows", linux: "Linux" };

/** What to say about each thing. `get` returns the steps and link for this computer. */
const ITEMS = {
  java: {
    title: "Java", why: "Garmin's compiler runs on it.", path: "Path to Java",
    get: ({ system, chip }) => (system === "linux" ? { steps: ["Install Java 21 with your package manager.", "Come back to this page."] } : {
      link: ["Get Java from Adoptium", `https://adoptium.net/temurin/releases/?version=21&os=${system}&arch=${chip}&package=jre`],
      steps: [`Download the ${system === "mac" ? ".pkg" : ".msi"} file. It's free.`, "Open it and follow the installer.", "Come back to this page."],
    }),
  },
  sdk: {
    title: "Garmin's SDK", why: "It turns your design into a file your watch can run.", path: "Path to the SDK folder",
    get: ({ system }) => ({
      link: ["Open Garmin's download page", SDK_PAGE],
      steps: [`Read Garmin's licence, then download the SDK Manager for ${SYSTEMS[system]}.`,
        system === "windows" ? "Unzip it, then run sdkmanager.exe." : "Open it.",
        "Finish its setup, then download the newest SDK.", "When it asks to use that SDK, click Yes."],
    }),
  },
  watches: {
    title: "Your watches", why: "Garmin's files say how big each screen is and what it can show.",
    get: () => ({ steps: ["Open Garmin's SDK Manager.", "Go to Devices and download your watch. If it fetches every watch by itself, let it finish.", "Come back to this page."] }),
  },
  key: {
    title: "Your signing key", why: "Every face is signed with a key. Yours stays on this computer.", path: "Path to your key",
    get: () => ({ make: true, steps: [] }),
  },
};
const ORDER = Object.keys(ITEMS);

// view: the server's last answer. busy: the one request in progress, if any.
// untested: something was missing or changed on this visit, so make a test face before leaving.
const state = { view: null, busy: null, untested: false, asked: 0 };

async function ask(busy, path, body) {
  if (state.busy) return null;
  state.busy = busy;
  state.asked++;
  render();
  try {
    const response = path === null ? await get("/api/setup") : await post(path, body);
    const answer = await response.json();
    if (!response.ok) throw new Error(answer.error);
    if (answer.items) {
      state.view = answer;
      state.untested ||= !answer.ready || path === "/api/setup";
    }
    return answer;
  } catch (e) {
    return { error: e instanceof TypeError ? "The app has stopped. Start it again, and carry on in the page it opens." : e.message };
  } finally {
    state.busy = null;
    render();
  }
}

/** Check without disabling anything, so a click that brings someone back to the page still counts. */
async function lookAgain() {
  const { asked } = state;
  const answer = await post("/api/setup/check").then((r) => r.json()).catch(() => null);
  if (!answer?.items || asked !== state.asked) return;  // something was pressed meanwhile, so this is old news
  state.view = answer;
  render();
}

/** Build one thing's row once; its update() changes only what differs, so typing isn't interrupted. */
function row(name) {
  const about = ITEMS[name];
  const mark = el("span", { className: "mark" }), detail = el("p", { className: "detail" }), path = el("p", { className: "path" });
  const steps = el("ol", { className: "steps" }), actions = el("div", { className: "do" }), wrong = el("p", { className: "wrong", role: "alert" });
  const node = el("li", { className: "item" }, mark, el("div", {}, el("h2", { textContent: about.title }), detail, path, actions, steps));
  const say = (answer) => { wrong.textContent = answer?.error ?? ""; return !answer?.error; };
  const use = async (value) => {
    if (say(await ask(name, "/api/setup", { item: name, path: value }))) { other.open = false; input.value = ""; }
  };

  const input = el("input", { type: "text", id: `path-${name}`, autocomplete: "off", spellcheck: false });
  const found = el("ul", { className: "found" }), auto = el("button", { type: "button", className: "link", textContent: "Find it automatically", onclick: () => use(null) });
  const browse = el("button", { type: "button", className: "button", textContent: "Browse", onclick: async () => {
    const answer = await ask(name, "/api/setup/browse", { item: name });
    if (say(answer) && answer?.path) input.value = answer.path;
  } });
  const summary = el("summary"), other = el("details", { className: "other" }, summary, found,
    el("form", { onsubmit: (e) => { e.preventDefault(); use(input.value); } },
      el("label", { htmlFor: input.id, textContent: about.path ?? "" }), input, browse, el("button", { className: "button", textContent: "Use this" })), wrong, auto);
  if (about.path) node.lastChild.append(other);
  else node.lastChild.append(wrong);

  let shape = null;
  node.update = () => {
    const now = state.view.items[name], ok = now.state === "ok", { system } = state.view.computer;
    node.dataset.state = now.state;
    detail.textContent = { ok: now.detail, missing: `Not found yet. ${about.why}`, waiting: now.detail, broken: now.detail || "It isn't working." }[now.state];
    path.textContent = now.state === "missing" ? "" : now.path;
    mark.innerHTML = ok ? TICK : now.state === "broken" ? CROSS : "";
    summary.textContent = ok ? "Use a different one" : name === "key" ? "I already have one" : "It's already on this computer";
    browse.hidden = system === "linux";
    auto.hidden = !now.chosen;
    for (const b of node.querySelectorAll("button")) b.disabled = !!state.busy;
    const next = JSON.stringify([now, name === "sdk" && state.view.items.java.state]);
    if (next === shape) return;
    shape = next;
    const help = ok || now.state === "waiting" ? { steps: [] } : about.get(state.view.computer);
    steps.replaceChildren(...help.steps.map((textContent) => el("li", { textContent })));
    steps.hidden = !help.steps.length;
    actions.replaceChildren(
      ...(help.link ? [el("a", { className: "button", href: help.link[1], target: "_blank", rel: "noreferrer", textContent: help.link[0] })] : []),
      ...(help.make ? [el("button", { type: "button", className: "button", textContent: now.state === "missing" ? "Make my key" : "Make a new key", onclick: async () => say(await ask(name, "/api/setup/key")) })] : []));
    actions.hidden = !actions.children.length;
    found.replaceChildren(...now.found.filter((f) => f.ok && f.path !== now.path).map((f) => el("li", {},
      el("div", {}, el("p", { textContent: f.detail }), el("p", { className: "path", textContent: f.path })),
      el("button", { type: "button", className: "button", textContent: "Use this", ariaLabel: `Use ${f.detail} at ${f.path}`, onclick: () => use(f.path) }))));
  };
  return node;
}

const rows = Object.fromEntries(ORDER.map((name) => [name, row(name)]));

function render() {
  if (!state.view) return;
  const { items } = state.view, working = ORDER.filter((n) => items[n].state === "ok"), all = working.length === ORDER.length;
  if (!$("items").children.length) $("items").append(...ORDER.map((n) => rows[n]));
  ORDER.forEach((n) => rows[n].update());
  const segments = [...$("progress").querySelectorAll("path")];
  segments.forEach((s, i) => s.classList.toggle("on", items[ORDER[i >> 1]]?.state === "ok"));
  $("progress").classList.toggle("done", all);
  const left = ORDER.length - working.length, number = ["", "One thing", "Two things", "Three things", "Four things"];
  $("summary").textContent = all ? "Everything is here." : `${number[left]} left to sort out.`;
  $("start").textContent = state.busy === "test" ? "Making a test face…" : state.untested ? "Make a test face and start" : "Back to your face";
  $("start").disabled = !all || !!state.busy;
  $("check").textContent = state.busy === "check" ? "Checking…" : "Check again";
  $("check").disabled = !!state.busy;
}

$("check").onclick = async () => { $("result").textContent = (await ask("check", "/api/setup/check"))?.error ?? ""; };
$("start").onclick = async () => {
  if (!state.untested) { location.href = "/"; return; }
  $("result").textContent = "";
  const answer = await ask("test", "/api/setup/test");
  if (answer?.error) $("result").textContent = `The test face didn't work.\n${answer.error}`;
  else if (answer?.ready) location.href = "/";
};
// People leave to install something and come back: look again by itself.
addEventListener("focus", () => {
  if (state.view && !state.busy && !state.view.ready) lookAgain();
});

$("progress").innerHTML = await (await fetch("/logo.svg")).text();
const first = await ask("check", null);
if (first?.error) $("summary").textContent = first.error;
