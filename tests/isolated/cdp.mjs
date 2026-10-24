// Minimal Chrome DevTools Protocol driver for the isolated Edge harness.
// Local only: disposable profile, loopback debugging port, no real accounts.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

export async function launchEdge({ directory, port = 9342, baseURL }) {
  const edge =
    process.env.TEST_BROWSER_PATH ??
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
  const child = spawn(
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
      "--no-default-browser-check",
      "--remote-debugging-port=" + port,
      "--user-data-dir=" + resolve(directory, "edge-weekly"),
      "about:blank",
    ],
    { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
  );
  let stderr = "";
  child.stderr.on("data", (b) => (stderr += b));
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try {
      target = await (
        await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, {
          method: "PUT",
          signal: AbortSignal.timeout(1000),
        })
      ).json();
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  if (!target)
    throw new Error("Edge debugging endpoint unavailable: " + stderr);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    socket.addEventListener("open", r, { once: true });
    socket.addEventListener("error", j, { once: true });
  });
  let number = 0;
  const pending = new Map();
  const consoleErrors = [];
  socket.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const q = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) q.reject(new Error(m.error.message));
      else q.resolve(m.result);
    } else if (m.method === "Runtime.exceptionThrown")
      consoleErrors.push(
        m.params.exceptionDetails?.exception?.description ?? "exception",
      );
    else if (
      m.method === "Runtime.consoleAPICalled" &&
      m.params.type === "error"
    )
      consoleErrors.push(
        m.params.args.map((a) => a.value ?? a.description).join(" "),
      );
  });
  const command = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = ++number;
      const t = setTimeout(() => {
        pending.delete(id);
        rej(Error("CDP timeout " + method));
      }, 20000);
      pending.set(id, {
        resolve: (v) => (clearTimeout(t), res(v)),
        reject: (e) => (clearTimeout(t), rej(e)),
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
  const wait = async (expression, label, tries = 120) => {
    for (let i = 0; i < tries; i++) {
      try {
        if (await evaluate(expression)) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    const text = await evaluate("document.body.innerText").catch(() => "");
    throw new Error(`Browser timeout ${label}: ${String(text).slice(0, 1500)}`);
  };
  const hydrated =
    "Array.from(document.querySelectorAll('button')).some(e=>Object.keys(e).some(k=>k.startsWith('__reactProps$')))";
  const go = async (path) => {
    const url = baseURL + path;
    await command("Page.navigate", { url });
    await wait(
      `location.href===${JSON.stringify(url)} && document.readyState==='complete'`,
      "navigation " + path,
    );
    await wait(hydrated, "hydration " + path);
  };
  const fill = (selector, value) =>
    evaluate(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Field absent ${selector.replace(/'/g, "")}');const p=e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
  const click = (selector) =>
    evaluate(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Absent ${selector.replace(/'/g, "")}');e.click();})()`,
    );
  const clickText = (text, scope = "button") =>
    evaluate(
      `(()=>{const e=Array.from(document.querySelectorAll(${JSON.stringify(scope)})).find(b=>b.textContent.includes(${JSON.stringify(text)})&&!b.disabled);if(!e)throw Error('No ${scope} with text');e.click();})()`,
    );
  const setFiles = async (selector, files) => {
    const { root } = await command("DOM.getDocument", { depth: -1 });
    const { nodeId } = await command("DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    });
    if (!nodeId) throw new Error("No file input " + selector);
    await command("DOM.setFileInputFiles", { nodeId, files });
  };
  const viewport = (width, height = 900) =>
    command("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 600,
    });
  const shot = async (name) => {
    // Full-page capture would paint the sticky header mid-page; un-stick it.
    await evaluate(
      "(()=>{const s=document.createElement('style');s.id='shot-style';s.textContent='header.sticky{position:static!important}';document.head.append(s);scrollTo(0,0)})()",
    );
    const s = await command("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
    });
    await evaluate("document.getElementById('shot-style')?.remove()");
    writeFileSync(
      resolve(directory, name + ".png"),
      Buffer.from(s.data, "base64"),
    );
  };
  const overflow = () =>
    evaluate(
      // Page must not scroll sideways; elements clipped by a scrolling/hidden
      // overflow ancestor or inside a closed <details> are not page overflow.
      "(()=>{const clipped=e=>{if(e.closest('.sr-only,details:not([open])>:not(summary)'))return true;for(let p=e.parentElement;p&&p!==document.body;p=p.parentElement){const o=getComputedStyle(p).overflowX;if(o==='auto'||o==='scroll'||o==='hidden'||o==='clip')return true;}return false};return {scroll:document.documentElement.scrollWidth,width:innerWidth,bad:[...document.querySelectorAll('main *')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&(r.left<-1||r.right>innerWidth+1)&&!clipped(e)}).slice(0,5).map(e=>e.tagName+'.'+String(e.className).slice(0,40))}})()",
    );
  const login = async (email, password) => {
    await command("Network.clearBrowserCookies");
    await go("/login");
    await wait(
      "!!document.querySelector('input[name=password]')",
      "login form",
    );
    await new Promise((r) => setTimeout(r, 400));
    await fill("input[name=email]", email);
    await fill("input[name=password]", password);
    await evaluate(
      "document.querySelector('input[name=password]').form.requestSubmit()",
    );
    await wait("!location.pathname.startsWith('/login')", "sign-in");
  };
  await command("Page.enable");
  await command("Network.enable");
  await command("Runtime.enable");
  return {
    command,
    evaluate,
    wait,
    go,
    fill,
    click,
    clickText,
    setFiles,
    viewport,
    shot,
    overflow,
    login,
    consoleErrors,
    close() {
      socket.close();
      child.kill();
      writeFileSync(resolve(directory, "edge-weekly.log"), stderr);
    },
  };
}
