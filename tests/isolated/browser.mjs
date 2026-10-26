import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

export async function browserVerification({
  directory,
  png,
  password,
  ids,
  dates,
  pass,
  baseURL = "http://localhost:3114",
  emails,
  rollbackOnly = false,
  smokeOnly = false,
}) {
  const edge =
    process.env.TEST_BROWSER_PATH ??
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
  const process_ = spawn(
    edge,
    [
      "--headless=new",
      "--disable-gpu",
      "--disable-gpu-sandbox",
      "--no-sandbox",
      "--disable-background-networking",
      "--disable-component-update",
      "--no-first-run",
      "--disable-sync",
      "--disable-features=msImplicitSignin",
      "--no-default-browser-check",
      "--remote-debugging-port=9341",
      "--user-data-dir=" + resolve(directory, "edge"),
      "about:blank",
    ],
    { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
  );
  let socket,
    browserError = "";
  process_.stderr.on("data", (b) => (browserError += b));
  try {
    let target;
    for (let i = 0; i < 50; i++) {
      try {
        target = await (
          await fetch("http://127.0.0.1:9341/json/new?about:blank", {
            method: "PUT",
            signal: AbortSignal.timeout(1000),
          })
        ).json();
        if (target) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(target, "Isolated Edge debugging endpoint: " + browserError);
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => {
      socket.addEventListener("open", r, { once: true });
      socket.addEventListener("error", j, { once: true });
    });
    let number = 0;
    const pending = new Map();
    socket.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.id) {
        const q = pending.get(m.id);
        pending.delete(m.id);
        if (q) {
          if (m.error) q.reject(new Error(m.error.message));
          else q.resolve(m.result);
        }
      }
    });
    const command = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++number;
        const timeout = setTimeout(() => {
          pending.delete(id);
          reject(Error("CDP timeout " + method));
        }, 15000);
        pending.set(id, {
          resolve: (v) => {
            clearTimeout(timeout);
            resolve(v);
          },
          reject: (e) => {
            clearTimeout(timeout);
            reject(e);
          },
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    const evaluate = async (expression) => {
      const r = await command("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails)
        throw new Error(
          r.exceptionDetails.exception?.description ?? r.exceptionDetails.text,
        );
      return r.result.value;
    };
    const wait = async (expression, label) => {
      for (let i = 0; i < 80; i++) {
        try {
          if (await evaluate(expression)) return;
        } catch {}
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error(
        "Browser timeout " +
          label +
          ": " +
          (await evaluate("document.body.innerText")).slice(0, 2400) +
          " Alerts: " +
          (await evaluate(
            "Array.from(document.querySelectorAll('[role=alert]')).map(e=>e.textContent).join('; ')",
          )),
      );
    };
    const go = async (path) => {
      const destination = baseURL + path;
      await command("Page.navigate", { url: destination });
      await wait(
        "location.href===" +
          JSON.stringify(destination) +
          " && document.readyState==='complete'",
        "navigation",
      );
      await wait(
        "Array.from(document.querySelectorAll('button')).some(e=>Object.keys(e).some(k=>k.startsWith('__reactProps$')))",
        "client hydration",
      );
    };
    const fill = async (selector, value) =>
      evaluate(
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Field absent');Object.getOwnPropertyDescriptor(e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`,
      );
    const login = async (number) => {
      await command("Network.clearBrowserCookies");
      await go("/login");
      await wait("!!document.querySelector('input[name=password]')", "login");
      await new Promise((r) => setTimeout(r, 500));
      await fill(
        "input[name=email]",
        emails?.[number - 1] ?? "isolated-" + number + "@example.test",
      );
      await fill("input[name=password]", password);
      await evaluate(
        "document.querySelector('input[name=password]').form.requestSubmit()",
      );
      await wait("!location.pathname.startsWith('/login')", "password sign-in");
    };
    const file = async (scope) => {
      const { root } = await command("DOM.getDocument", { depth: -1 });
      const { nodeId } = await command("DOM.querySelector", {
        nodeId: root.nodeId,
        selector: scope + " input[name=screenshot]",
      });
      assert.ok(nodeId);
      await command("DOM.setFileInputFiles", { nodeId, files: [png] });
    };
    // Opens the given day in the weekly report (if not already open), saves
    // steps and explicit workout answers, optionally with a screenshot.
    const report = async (steps, evidence = false, date = dates.today) => {
      const scope = "#day-" + date;
      if (
        !(await evaluate(
          `!!document.querySelector('${scope} input[name=steps]')`,
        ))
      ) {
        await wait(
          `(()=>{const e=document.querySelector('${scope} button[aria-label^="עריכת"],${scope} button[aria-label^="דיווח"]');return e&&Object.keys(e).some(k=>k.startsWith('__reactProps$'));})()`,
          "day edit hydration",
        );
        await evaluate(
          `document.querySelector('${scope} button[aria-label^="עריכת"],${scope} button[aria-label^="דיווח"]').click()`,
        );
      }
      await wait(
        `(()=>{const e=document.querySelector('${scope} input[name=steps]');return e&&Object.keys(e).some(k=>k.startsWith('__reactProps$'));})()`,
        "daily form hydration",
      );
      await fill(scope + " input[name=steps]", String(steps));
      await evaluate(
        `document.querySelector('${scope} input[name=strength][value=true]').click()`,
      );
      await evaluate(
        `document.querySelector('${scope} input[name=aerobic][value=false]').click()`,
      );
      if (evidence) await file(scope);
      await evaluate(
        `document.querySelector('${scope} button[value=close]').click()`,
      );
      await wait(
        `!document.querySelector('${scope} input[name=steps]') && Array.from(document.querySelectorAll('[role=status]')).some(e=>e.textContent.includes('נשמר'))`,
        "daily submission",
      );
    };
    const shot = async (name) => {
      const s = await command("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: true,
      });
      writeFileSync(
        resolve(directory, name + ".png"),
        Buffer.from(s.data, "base64"),
      );
    };
    await command("Page.enable");
    await command("Network.enable");
    if (smokeOnly) {
      await login(4);
      await go("/app?reportWeek=" + dates.today);
      await wait(
        "!!document.querySelector('input[name=steps]')",
        "restored daily reporting",
      );
      assert.equal(
        await evaluate("document.querySelector('input[name=steps]').value"),
        "8500",
      );
      await shot("restored-daily-trainee");
      pass("Restored Edge: daily form reads retained canonical activity");
      await login(2);
      await go("/coach/trainees/" + ids[3] + "?reportWeek=" + dates.week);
      await wait(
        "!!document.querySelector('input[name=steps]')",
        "restored coach reporting",
      );
      pass("Restored Edge: assigned coach has daily reporting access");
      await login(1);
      await go("/admin/pilot?reportWeek=" + dates.week);
      await wait(
        "document.body.innerText.includes('אחריות לדיווח')",
        "restored administrator daily dashboard",
      );
      await shot("restored-daily-admin");
      pass(
        "Restored Edge: daily compliance and attribution dashboard available",
      );
      return;
    }
    if (rollbackOnly) {
      await login(2);
      await go("/coach/trainees/" + ids[3] + "?reportWeek=" + dates.week);
      await wait(
        "!!document.querySelector('input[name=average_daily_steps]')",
        "rollback weekly reporting form",
      );
      assert.equal(
        await evaluate("!!document.querySelector('input[name=steps]')"),
        false,
      );
      await shot("rollback-coach-weekly");
      pass(
        "Rollback Edge: previous weekly coach application loads migrated historical records",
      );
      await go("/coach/trainees/" + ids[4] + "?reportWeek=" + dates.week);
      await wait(
        "!!document.querySelector('input[name=average_daily_steps]')",
        "rollback synthetic weekly draft",
      );
      await fill("input[name=average_daily_steps]", "7777");
      await evaluate(
        "document.querySelector('input[name=average_daily_steps]').form.querySelector('button[value=draft]').click()",
      );
      await wait(
        "Array.from(document.querySelectorAll('[role=status]')).some(e=>e.textContent.includes('הטיוטה נשמרה'))",
        "rollback weekly draft saved",
      );
      pass(
        "Rollback Edge: previous application saves a new synthetic weekly draft against migrated schema",
      );
      await login(1);
      await go("/admin/pilot?reportWeek=" + dates.week);
      await wait(
        "!location.pathname.startsWith('/login')",
        "rollback admin dashboard",
      );
      assert.equal(
        await evaluate("document.body.innerText.includes('Application error')"),
        false,
      );
      await shot("rollback-admin-weekly");
      pass("Rollback Edge: previous weekly administrator dashboard loads");
      await login(4);
      await go("/app?reportWeek=" + dates.week);
      assert.equal(
        await evaluate("!!document.querySelector('input[name=steps]')"),
        false,
      );
      await shot("rollback-trainee-weekly");
      pass(
        "Rollback Edge: prior trainee workflow loads without new daily editing",
      );
      return;
    }
    await login(4);
    await go("/app?reportWeek=" + dates.today);
    await report(0, true, dates.today);
    await shot("trainee-zero");
    pass(
      "Edge: real trainee password login, daily form, screenshot upload and zero submission",
    );
    await login(2);
    await go("/coach/trainees/" + ids[3] + "?reportWeek=" + dates.today);
    await report(8500, false, dates.today);
    await shot("coach-correction");
    pass("Edge: assigned coach corrects trainee-created daily report");
    // Genuine browser backfill for a second assigned trainee without daily data.
    await go("/coach/trainees/" + ids[4] + "?reportWeek=" + dates.week);
    await report(9200, true, dates.week);
    await shot("coach-backfill");
    pass("Edge: coach backfills and uploads for assigned trainee");
    await login(5);
    await go("/app?reportWeek=" + dates.week);
    await report(9100, false, dates.week);
    pass("Edge: trainee corrects coach-created report");
    await login(1);
    await go("/admin/pilot/" + ids[4] + "?reportWeek=" + dates.week);
    // Verification is optional (policy off by default): nothing is pending, so
    // no day opens by itself; the admin opens a day that has a screenshot.
    await wait(
      "Array.from(document.querySelectorAll('[id^=day-]')).some(d=>d.innerText.includes('דווח עם צילום'))",
      "admin day details",
    );
    await evaluate(
      "Array.from(Array.from(document.querySelectorAll('[id^=day-]')).find(d=>d.innerText.includes('דווח עם צילום')).querySelectorAll('button')).find(b=>b.textContent.includes('פרטים')).click()",
    );
    // No pending label; the review control is collapsed and still works.
    await wait(
      "!!document.querySelector('select[name=decision]') && document.body.innerText.includes('לא נבדק ידנית')",
      "admin optional review",
    );
    assert.equal(
      await evaluate("document.body.innerText.includes('ממתין לאימות')"),
      false,
    );
    assert.equal(
      await evaluate(
        "!!document.querySelector('select[name=decision]').closest('details:not([open])')",
      ),
      true,
    );
    assert.equal(
      await evaluate("!!document.querySelector('input[name=steps]')"),
      false,
    );
    await evaluate(
      "document.querySelector('select[name=decision]').closest('details').open=true",
    );
    await evaluate(
      "document.querySelector('select[name=decision]').form.requestSubmit()",
    );
    await wait(
      "!document.querySelector('select[name=decision]')",
      "evidence review",
    );
    await shot("admin-verified");
    pass("Edge: admin reviews current revision; activity is read-only");
    await go("/admin/pilot?reportWeek=" + dates.week);
    await wait(
      "document.body.innerText.includes('כיסוי ימי דיווח') && document.body.textContent.includes('אחריות לדיווח')",
      "admin dashboard",
    );
    await shot("admin-compliance");
    pass("Edge: admin compliance and attribution dashboard loads");
    await login(5);
    await go("/app?reportWeek=" + dates.week);
    await report(9000, false, dates.week);
    await evaluate(
      `Array.from(document.querySelectorAll('#day-${dates.week} button')).find(b=>b.textContent.includes('פרטים')).click()`,
    );
    await wait(
      "document.body.innerText.includes('לא נבדק ידנית')",
      "review status",
    );
    // The new revision is never shown as verified, and never as pending.
    assert.equal(
      await evaluate("document.body.innerText.includes('ממתין לאימות')"),
      false,
    );
    pass(
      "Edge: editing verified activity leaves the new revision unreviewed (not verified, not pending)",
    );
    await login(3);
    await go("/coach/trainees/" + ids[3] + "?reportWeek=" + dates.today);
    await wait(
      "!document.querySelector('input[name=steps]')",
      "unauthorized coach",
    );
    assert.equal(
      await evaluate("!!document.querySelector('input[name=screenshot]')"),
      false,
    );
    pass("Edge: unrelated coach cannot open reporting form");
    await login(2);
    await go("/coach/trainees/" + ids[3] + "?reportWeek=" + dates.week);
    await wait(
      "(()=>{const e=document.querySelector('#conversation input[name=status][value=held]');return e&&Object.keys(e).some(k=>k.startsWith('__reactProps$'));})()",
      "weekly conversation hydration",
    );
    await evaluate(
      "document.querySelector('#conversation input[name=status][value=held]').click()",
    );
    await wait(
      "!!document.querySelector('#conversation input[name=call_date]')",
      "conversation fields",
    );
    await fill("#conversation input[name=call_date]", dates.today);
    await fill("#conversation input[name=duration]", "15");
    await evaluate(
      "document.querySelector('#conversation input[name=method][value=phone]').click()",
    );
    for (const name of ["what_worked", "difficulties", "next_week_goal"])
      await fill(
        "#conversation textarea[name=" + name + "]",
        "Isolated browser coaching test",
      );
    await evaluate(
      "document.querySelector('#conversation input[name=medical_issue][value=false]').click()",
    );
    await evaluate(
      "document.querySelector('#conversation form').requestSubmit()",
    );
    await wait(
      "document.querySelector('#conversation').innerText.includes('שיחה התקיימה')",
      "weekly conversation save",
    );
    await shot("weekly-coaching-preserved");
    pass(
      "Edge: weekly conversation saves on the existing weekly check-in record",
    );
    await evaluate(
      "(()=>{const d=document.querySelector('input[name=average_daily_steps]')?.closest('details');if(d)d.open=true})()",
    );
    await go("/coach/trainees/" + ids[3] + "?reportWeek=" + dates.week);
    await wait(
      "!!document.querySelector('input[name=average_daily_steps]')",
      "historical weekly form",
    );
    await fill("input[name=average_daily_steps]", "12345");
    await evaluate(
      "document.querySelector('input[name=average_daily_steps]').form.querySelector('button[value=draft]').click()",
    );
    await wait(
      "Array.from(document.querySelectorAll('[role=status]')).some(e=>e.textContent.includes('הטיוטה נשמרה'))",
      "historical weekly draft save",
    );
    await shot("historical-weekly-preserved");
    pass(
      "Edge: existing manual weekly report saves separately from canonical daily activity",
    );
    for (const width of [390, 1440]) {
      await command("Emulation.setDeviceMetricsOverride", {
        width,
        height: 900,
        deviceScaleFactor: 1,
        mobile: width === 390,
      });
      assert.equal(
        await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),
        true,
        "No horizontal overflow at " + width,
      );
      await shot("shared-daily-" + width);
    }
    pass("Edge: mobile and desktop layout checks");
  } finally {
    socket?.close();
    process_.kill();
    process_.stderr.destroy();
    writeFileSync(resolve(directory, "edge.log"), browserError);
  }
}
