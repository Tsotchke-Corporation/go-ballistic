/**
 * Headless Two-Tab Browser Multiplayer E2E Verification (Go Ballistic)
 *
 * Serves the production `docs/` bundle over localhost HTTP, launches two
 * Chrome tabs into the same PeerCompute room on `metro-city` (3D Destructible
 * Cyber Skyline), and verifies:
 *  - Zero uncaught page/console errors
 *  - Overhauled WebGL 3D city + ocean + UnrealBloomPass canvas renders cleanly
 *  - ULG 2.0 `materials.ulgmb01` SHA-256 verification (`Concrete`) + ViewFrame + RLVR receipt
 *  - Real PeerCompute + BroadcastChannel two-tab peer discovery (`2 Pilots`)
 *  - Live Armory purchase + Energy Shield activation + Baby Nuke impact synced across tabs
 *  - Room chat delivery across tabs
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const docsDir = path.join(repoRoot, "docs");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".ulgmb01": "application/octet-stream",
};

async function loadPlaywright() {
  const candidates = [
    "playwright",
    path.resolve(repoRoot, "../peercompute/node_modules/playwright/index.mjs"),
    path.resolve(repoRoot, "../ulg/node_modules/playwright/index.mjs"),
  ];
  for (const mod of candidates) {
    try {
      const target = mod.startsWith("/") ? pathToFileURL(mod).href : mod;
      return await import(target);
    } catch {
      // try next
    }
  }
  throw new Error("Could not locate Playwright module for E2E verification");
}

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      const safePath = path.normalize(urlPath).replace(/^(\.\.(\/|\\|$))+/, "");
      let filePath = path.join(rootDir, safePath === "/" ? "index.html" : safePath);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(rootDir, "index.html");
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: server.address().port });
    });
  });
}

async function waitForCondition(fn, timeoutMs = 15_000, label = "condition") {
  const start = Date.now();
  let lastVal = null;
  while (Date.now() - start < timeoutMs) {
    lastVal = await fn();
    if (lastVal) return lastVal;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label} (last=${JSON.stringify(lastVal)})`);
}

async function run() {
  if (!fs.existsSync(path.join(docsDir, "index.html"))) {
    throw new Error("docs/index.html missing — run `npm run build` before E2E verification");
  }

  const { chromium } = await loadPlaywright();
  const { server, port } = await startStaticServer(docsDir);
  const baseUrl = `http://127.0.0.1:${port}/`;

  const systemChrome = [
    process.env.CHROME_EXECUTABLE_PATH,
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/snap/bin/chromium",
  ].find((p) => p && fs.existsSync(p));

  const browser = await chromium.launch({
    headless: true,
    ...(systemChrome ? { executablePath: systemChrome } : {}),
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
    ],
  });

  const pageErrors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page1 = await context.newPage();
    const page2 = await context.newPage();

    page1.on("pageerror", (err) => pageErrors.push(`tab1 pageerror: ${err.message}`));
    page2.on("pageerror", (err) => pageErrors.push(`tab2 pageerror: ${err.message}`));
    page1.on("console", (msg) => {
      if (msg.type() === "error" && !msg.text().includes("ERR_CONNECTION")) {
        pageErrors.push(`tab1 console.error: ${msg.text()}`);
      }
    });
    page2.on("console", (msg) => {
      if (msg.type() === "error" && !msg.text().includes("ERR_CONNECTION")) {
        pageErrors.push(`tab2 console.error: ${msg.text()}`);
      }
    });

    const room = "SCORCH-CITY-99";
    await Promise.all([
      page1.goto(`${baseUrl}?room=${room}&planet=metro-city&mode=pvp&firing=realtime&name=Alpha&e2e=1`, {
        waitUntil: "domcontentloaded",
      }),
      page2.goto(`${baseUrl}?room=${room}&planet=metro-city&mode=pvp&firing=realtime&name=Bravo&e2e=1`, {
        waitUntil: "domcontentloaded",
      }),
    ]);

    // 1. Wait for both 3D city arenas to initialize, verify ULGMB01 bank, and discover each other
    const snap1 = await waitForCondition(
      () =>
        page1.evaluate(() => {
          const s = window.__goBallisticDebug?.getSnapshot?.();
          return s && s.connected && s.fromUlgmb01 && s.totalPlayers >= 2 && s.totalBuildings >= 10 ? s : null;
        }),
      20_000,
      "Tab 1 Neo-Metropolis ULG2 + PeerCompute peer discovery",
    );

    const snap2 = await waitForCondition(
      () =>
        page2.evaluate(() => {
          const s = window.__goBallisticDebug?.getSnapshot?.();
          return s && s.connected && s.fromUlgmb01 && s.totalPlayers >= 2 && s.totalBuildings >= 10 ? s : null;
        }),
      20_000,
      "Tab 2 Neo-Metropolis ULG2 + PeerCompute peer discovery",
    );

    // 2. Verify canvas & HUD readouts (2 Pilots + Wind compass)
    const hudCount1 = await page1.locator('[data-testid="hud-player-count"]').textContent();
    if (!hudCount1?.includes("2 Pilots")) {
      throw new Error(`Expected HUD to show '2 Pilots', got '${hudCount1}'`);
    }
    const windText1 = await page1.locator('[data-testid="hud-wind"]').textContent();
    if (!windText1?.includes("WIND")) {
      throw new Error(`Expected active wind HUD on Neo-Metropolis, got '${windText1}'`);
    }

    // 2b. Verify HUD music mute toggle button works and updates aria-pressed cleanly
    const muteBtn = page1.locator('[data-testid="music-mute-btn"]');
    const beforeMute = await muteBtn.getAttribute("aria-pressed");
    if (beforeMute !== "false") {
      throw new Error(`Expected music mute button to start unmuted, got aria-pressed='${beforeMute}'`);
    }
    await muteBtn.click();
    const afterMute = await muteBtn.getAttribute("aria-pressed");
    if (afterMute !== "true") {
      throw new Error(`Expected music mute button to become muted after click, got aria-pressed='${afterMute}'`);
    }
    await muteBtn.click();
    const afterUnmute = await muteBtn.getAttribute("aria-pressed");
    if (afterUnmute !== "false") {
      throw new Error(`Expected music mute button to unmute on second click, got aria-pressed='${afterUnmute}'`);
    }

    // 2c. Verify Neo-Metropolis & Obsidian Iron are full 360° tiny planets with perpendicular buildings
    if (snap1.topology !== "sphere") {
      throw new Error(`Expected Neo-Metropolis to be a full spherical planet, got topology='${snap1.topology}'`);
    }
    const cityBuildings = await page1.evaluate(() =>
      window.__goBallisticDebug?.getBuildingVisualStates?.(),
    );
    if (!Array.isArray(cityBuildings) || cityBuildings.length < 14) {
      throw new Error(`Expected >=14 radial city buildings on Neo-Metropolis, got ${cityBuildings?.length}`);
    }
    for (const b of cityBuildings) {
      if (b.alignmentDot < 0.999 || b.intactFloors !== b.floors) {
        throw new Error(`City spherical building misaligned or broken at spawn: ${JSON.stringify(b)}`);
      }
    }

    // 2d. Desktop controls verification: the gun follows the mouse (without firing), drag-to-orbit stability,
    // wheel zoom, keyboard aim + focus-safe deliberate fire, and hold-to-drive release!
    const targetScreen = await page1.evaluate(() =>
      window.__goBallisticDebug?.getScreenPointForTarget?.(0.42),
    );
    if (!targetScreen) {
      throw new Error("Could not project a visible battlefield target point on Tab 1");
    }
    const beforeClickAim = await page1.evaluate(() => window.__goBallisticDebug.getAimState());
    await page1.mouse.move(targetScreen.clientX, targetScreen.clientY);
    const afterClickAim = await waitForCondition(
      () =>
        page1.evaluate(() => {
          const a = window.__goBallisticDebug?.getAimState?.();
          return a && a.lastAimTarget ? a : null;
        }),
      5_000,
      "Tab 1 gun following the mouse",
    );
    if (afterClickAim.shots !== beforeClickAim.shots) {
      throw new Error(`Moving the mouse must not fire (before=${beforeClickAim.shots}, after=${afterClickAim.shots})`);
    }
    if (afterClickAim.weaponConfig.velocity > afterClickAim.maxVelocityCap) {
      throw new Error(`Mouse aim exceeded maxVelocityCap: ${JSON.stringify(afterClickAim)}`);
    }

    // Drag to orbit must move the camera without swinging the gun or firing
    await page1.mouse.move(640, 300);
    await waitForCondition(() => page1.evaluate((old) => {
      const now = window.__goBallisticDebug.getAimState().weaponConfig;
      return ["heading", "angle", "velocity"].some((k) => now[k] !== old[k]);
    }, afterClickAim.weaponConfig), 8_000, "The gun to follow the mouse to a new point");
    await page1.waitForTimeout(1200);
    const beforeDrag = await page1.evaluate(() => window.__goBallisticDebug.getAimState());
    const camBeforeDrag = beforeDrag.cameraPos;
    const aimBeforeDrag = { ...beforeDrag.weaponConfig };
    await page1.mouse.down();
    await page1.mouse.move(740, 250, { steps: 8 });
    const held = await page1.evaluate(() => window.__goBallisticDebug.getAimState());
    await page1.mouse.up();
    await page1.waitForTimeout(160);
    const afterDrag = await page1.evaluate(() => window.__goBallisticDebug.getAimState());
    const camDelta = Math.hypot(
      afterDrag.cameraPos[0] - camBeforeDrag[0],
      afterDrag.cameraPos[1] - camBeforeDrag[1],
      afterDrag.cameraPos[2] - camBeforeDrag[2],
    );
    if (camDelta < 1.0) {
      throw new Error(`Expected mouse drag to orbit camera, delta=${camDelta}`);
    }
    if (
      held.weaponConfig.heading !== aimBeforeDrag.heading ||
      held.weaponConfig.angle !== aimBeforeDrag.angle ||
      held.weaponConfig.velocity !== aimBeforeDrag.velocity ||
      afterDrag.shots !== beforeClickAim.shots
    ) {
      throw new Error(`Drag-to-orbit altered aimed controls or fired: before=${JSON.stringify(aimBeforeDrag)}, after=${JSON.stringify(held.weaponConfig)}`);
    }

    // Wheel zoom must change camera distance cleanly
    const distBeforeWheel = afterDrag.cameraDist;
    await page1.mouse.move(640, 400);
    await page1.mouse.wheel(0, -320);
    await page1.waitForTimeout(180);
    const afterWheel = await page1.evaluate(() => window.__goBallisticDebug.getAimState());
    if (Math.abs(afterWheel.cameraDist - distBeforeWheel) < 0.5) {
      throw new Error(`Expected mouse wheel to zoom camera (before=${distBeforeWheel}, after=${afterWheel.cameraDist})`);
    }

    // Keyboard fine/normal aim + hold-to-drive & release stop + focus-safe Space
    const hBeforeKey = afterWheel.weaponConfig.heading;
    await page1.keyboard.press("ArrowRight");
    await page1.keyboard.press("Shift+ArrowRight");
    const afterArrow = await page1.evaluate(() => window.__goBallisticDebug.getAimState());
    if (afterArrow.weaponConfig.heading !== (hBeforeKey + 6) % 360) {
      throw new Error(`Expected ArrowRight + Shift+ArrowRight to advance heading by 6 deg: before=${hBeforeKey}, after=${afterArrow.weaponConfig.heading}`);
    }

    const posBeforeDrive = afterArrow.localPos;
    await page1.keyboard.down("KeyW");
    await page1.waitForTimeout(320);
    await page1.keyboard.up("KeyW");
    await page1.waitForTimeout(120);
    const posAfterRelease1 = (await page1.evaluate(() => window.__goBallisticDebug.getAimState())).localPos;
    await page1.waitForTimeout(320);
    const posAfterRelease2 = (await page1.evaluate(() => window.__goBallisticDebug.getAimState())).localPos;
    const driveMoved = Math.hypot(
      posAfterRelease1[0] - posBeforeDrive[0],
      posAfterRelease1[1] - posBeforeDrive[1],
      posAfterRelease1[2] - posBeforeDrive[2],
    );
    const postReleaseDrift = Math.hypot(
      posAfterRelease2[0] - posAfterRelease1[0],
      posAfterRelease2[1] - posAfterRelease1[1],
      posAfterRelease2[2] - posAfterRelease1[2],
    );
    if (driveMoved < 0.15) {
      throw new Error(`Expected holding W to drive tank, moved=${driveMoved}`);
    }
    if (postReleaseDrift > 0.25) {
      throw new Error(`Expected tank to stop after releasing W, postReleaseDrift=${postReleaseDrift}`);
    }

    // Pressing Space while focused on a non-fire HUD button must not fire accidentally
    await page1.getByRole("button", { name: "Center" }).focus();
    await page1.keyboard.press("Space");
    await page1.waitForTimeout(100);
    const shotsAfterBtnSpace = (await page1.evaluate(() => window.__goBallisticDebug.getAimState())).shots;
    if (shotsAfterBtnSpace !== beforeClickAim.shots) {
      throw new Error(`Pressing Space on focused Center button must not fire (shots=${shotsAfterBtnSpace})`);
    }

    // The platform SDK leaves a full-screen frame behind after a defeat.
    const frameCovers = await page1.evaluate(() => {
      const frame = document.createElement("iframe");
      frame.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:9999;display:block";
      document.body.append(frame);
      const covers = document.elementFromPoint(640, 400) === frame;
      frame.remove();
      return covers;
    });
    if (frameCovers) throw new Error("A leftover platform frame can cover the running game");

    // A slider or button used with the mouse must not swallow the keys after it.
    const slider = await page1.locator(".hud-slider-row input").first().boundingBox();
    await page1.mouse.click(slider.x + slider.width * 0.5, slider.y + slider.height / 2);
    const beforeSliderDrive = (await page1.evaluate(() => window.__goBallisticDebug.getAimState())).localPos;
    await page1.keyboard.down("KeyW");
    await page1.waitForTimeout(400);
    await page1.keyboard.up("KeyW");
    const afterSliderDrive = (await page1.evaluate(() => window.__goBallisticDebug.getAimState())).localPos;
    if (Math.hypot(...afterSliderDrive.map((v, i) => v - beforeSliderDrive[i])) < 0.15) {
      throw new Error("Keys stopped driving the tank after a slider was used");
    }
    await page1.locator(".hud-weapon-dock button").first().click();
    await page1.waitForTimeout(150);
    const focusLeft = await page1.evaluate(() => document.activeElement?.tagName);
    if (focusLeft !== "BODY") throw new Error(`A clicked weapon button kept keyboard focus: ${focusLeft}`);

    // Left click fires at the point under the pointer.
    const beforeClickFire = await page1.evaluate(() => window.__goBallisticDebug.getAimState());
    await waitForCondition(async () => {
      await page1.mouse.click(600, 330);
      await page1.waitForTimeout(120);
      return (await page1.evaluate(() => window.__goBallisticDebug.getAimState())).shots > beforeClickFire.shots;
    }, 8_000, "Left click firing");

    const phoneContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const spherePage = await phoneContext.newPage();
    spherePage.on("pageerror", (err) => pageErrors.push(`sphere pageerror: ${err.message}`));
    await spherePage.goto(`${baseUrl}?room=SPHERE-CHECK&planet=obsidian-iron&mode=solo&e2e=1`, {
      waitUntil: "domcontentloaded",
    });
    const sphereBuildings = await waitForCondition(
      () =>
        spherePage.evaluate(() => {
          const list = window.__goBallisticDebug?.getBuildingVisualStates?.();
          return Array.isArray(list) && list.length >= 12 ? list : null;
        }),
      15_000,
      "Obsidian Iron spherical buildings initialization",
    );
    for (const b of sphereBuildings) {
      if (b.alignmentDot < 0.999 || b.intactFloors !== b.floors) {
        throw new Error(`Spherical building misaligned or broken at spawn: ${JSON.stringify(b)}`);
      }
    }
    // Check a loaded, shielded phone layout before testing touch gestures.
    await spherePage.evaluate(() => window.__goBallisticDebug.activateShield("energy-shield"));
    await spherePage.locator(".hud-bar-group:nth-child(3)").waitFor({ timeout: 5000 });
    await spherePage.evaluate(async () => {
      await document.fonts.ready;
      const panels = [".hud-top-left", ".hud-top-right", ".hud-status-strip",
        ".hud-bottom-left", ".hud-bottom-right", ".hud-weapon-dock"];
      const boxes = panels.map((selector) => document.querySelector(selector).getBoundingClientRect());
      boxes.forEach((a, index) => {
        if (!a.width || !a.height || a.left < 0 || a.top < 0 ||
            a.right > innerWidth || a.bottom > innerHeight) {
          throw new Error(`Phone panel outside viewport: ${panels[index]}`);
        }
        for (let j = 0; j < index; j++) {
          const b = boxes[j];
          if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
            throw new Error(`Phone panels overlap: ${panels[index]} and ${panels[j]}`);
          }
        }
      });
    });

    // Phone touch tap-to-aim (deliberate preview without firing) + analog stick hold/release
    const phoneTarget = await spherePage.evaluate(() =>
      window.__goBallisticDebug?.getScreenPointForTarget?.(0.35),
    );
    if (!phoneTarget) {
      throw new Error("Could not project target point on 390x844 phone viewport");
    }
    await spherePage.touchscreen.tap(phoneTarget.clientX, phoneTarget.clientY);
    const phoneAim = await waitForCondition(
      () =>
        spherePage.evaluate(() => {
          const a = window.__goBallisticDebug?.getAimState?.();
          return a && a.lastAimTarget ? a : null;
        }),
      5_000,
      "Phone touch tap-to-aim lock",
    );
    if (phoneAim.shots !== 0) {
      throw new Error(`Phone tap-to-aim must not fire automatically (shots=${phoneAim.shots})`);
    }
    // Hold-and-drag analog joystick on phone via pointer events, then release
    const stickBox = await spherePage.locator('[data-testid="hud-joystick"]').boundingBox();
    const phonePosBeforeStick = phoneAim.localPos;
    const sx = stickBox.x + stickBox.width / 2;
    const sy = stickBox.y + stickBox.height / 2;
    await spherePage.mouse.move(sx, sy);
    await spherePage.mouse.down();
    await spherePage.mouse.move(sx + 28, sy - 20, { steps: 4 });
    await spherePage.waitForTimeout(280);
    await spherePage.mouse.up();
    await spherePage.waitForTimeout(140);
    const phonePosAfter1 = (await spherePage.evaluate(() => window.__goBallisticDebug.getAimState())).localPos;
    await spherePage.waitForTimeout(280);
    const phonePosAfter2 = (await spherePage.evaluate(() => window.__goBallisticDebug.getAimState())).localPos;
    const phoneMoved = Math.hypot(
      phonePosAfter1[0] - phonePosBeforeStick[0],
      phonePosAfter1[1] - phonePosBeforeStick[1],
      phonePosAfter1[2] - phonePosBeforeStick[2],
    );
    const phoneDrift = Math.hypot(
      phonePosAfter2[0] - phonePosAfter1[0],
      phonePosAfter2[1] - phonePosAfter1[1],
      phonePosAfter2[2] - phonePosAfter1[2],
    );
    if (phoneMoved < 0.1) {
      throw new Error(`Expected phone joystick hold-drag to move tank, moved=${phoneMoved}`);
    }
    if (phoneDrift > 0.25) {
      throw new Error(`Expected phone joystick release to stop tank, drift=${phoneDrift}`);
    }

    await spherePage.getByRole("button", { name: "Pause", exact: true }).click();
    await spherePage.getByRole("button", { name: "Main Menu" }).click();
    await spherePage.locator(".menu-title img").evaluate((logo) => logo.decode());
    await spherePage.getByRole("button", { name: /Multiplayer War/i }).click();
    await spherePage.locator(".mp-lobby-card").waitFor({ state: "visible" });
    await spherePage.close();
    await phoneContext.close();

    // 2e. Reloading must bring back one player, and nothing may cover the HUD.
    await page2.reload({ waitUntil: "domcontentloaded" });
    await waitForCondition(
      () => page2.evaluate(() => {
        const s = window.__goBallisticDebug?.getSnapshot?.();
        return s?.connected && s.fromUlgmb01 && s.remotePeerCount === 1 ? s : null;
      }).catch(() => null),
      20_000,
      "Tab 2 back in the room after a reload",
    );
    await waitForCondition(
      () => page1.evaluate(() => window.__goBallisticDebug.getSnapshot().totalPlayers === 2),
      12_000,
      "Tab 1 to drop the player's old session",
    );
    const topElement = await page1.evaluate(() => document.elementFromPoint(60, 20)?.closest(".hud-top-left") ? "hud" : document.elementFromPoint(60, 20)?.outerHTML.slice(0, 120));
    if (topElement !== "hud") throw new Error(`Something covers the top of the HUD: ${topElement}`);

    // 3. Buy a Baby Nuke in economy, activate Energy Shield, and fire into Neo-Metropolis!
    // The click test left craters, and the reloaded tab received them on joining.
    const [cratersBefore1, cratersBefore2] = await Promise.all([page1, page2].map((p) => p.evaluate(() => window.__goBallisticDebug.getSnapshot().craterCount)));
    const boughtAndFired = await page1.evaluate(() => {
      const bought = window.__goBallisticDebug.buyWeapon("baby-nuke");
      const shield = window.__goBallisticDebug.activateShield("energy-shield");
      window.__goBallisticDebug.selectWeapon("baby-nuke");
      window.__goBallisticDebug.setAim({ velocity: 14, angle: 70, heading: 0 });
      const fired = window.__goBallisticDebug.fireWeapon();
      return { bought, shieldHp: shield?.shieldHp || 0, fired };
    });
    if (!boughtAndFired.bought || !boughtAndFired.fired || boughtAndFired.shieldHp <= 0) {
      throw new Error(`Failed economy/shield/fire action: ${JSON.stringify(boughtAndFired)}`);
    }

    // 4. Wait for synchronized ULG2 crater impact on BOTH Tab 1 and Tab 2!
    const after1 = await waitForCondition(
      () =>
        page1.evaluate((before) => {
          const s = window.__goBallisticDebug?.getSnapshot?.();
          return s && s.craterCount > before ? s : null;
        }, cratersBefore1),
      15_000,
      "Tab 1 Baby Nuke crater impact",
    );
    const after2 = await waitForCondition(
      () =>
        page2.evaluate((before) => {
          const s = window.__goBallisticDebug?.getSnapshot?.();
          return s && s.craterCount > before ? s : null;
        }, cratersBefore2),
      15_000,
      "Tab 2 synchronized Baby Nuke crater impact",
    );

    if (!after1.viewFrameValid || !after1.ulgTelemetry?.receipt?.rlvrPass) {
      throw new Error(`ULG2 ViewFrame or RLVR receipt invalid on Tab 1: ${JSON.stringify(after1.ulgTelemetry)}`);
    }
    if (!after1.mpmStats || after1.mpmStats.totalParticlesSpawned <= 0 || after1.mpmStats.peakRecordedShockGPa <= 0) {
      throw new Error(`ULG2 MLS-MPM / Hugoniot blast stats missing on Tab 1: ${JSON.stringify(after1.mpmStats)}`);
    }
    if (!after2.mpmStats || after2.mpmStats.totalParticlesSpawned <= 0) {
      throw new Error(`ULG2 MLS-MPM blast did not spawn on synced Tab 2: ${JSON.stringify(after2.mpmStats)}`);
    }

    // 5. Verify room chat synchronization
    await page1.evaluate(() => window.__goBallisticDebug.sendChat("Scorched Earth 3D online!"));
    const chatDelivered = await waitForCondition(
      () => page2.evaluate(() => document.body.innerText.includes("Comms (1)")),
      8_000,
      "Tab 2 room chat receipt",
    );

    if (pageErrors.length > 0) {
      throw new Error(`Uncaught errors detected:\n${pageErrors.join("\n")}`);
    }

    console.log("[E2E PASS] Go Ballistic Two-Tab Multi-World Multiplayer Verified!");
    console.log("  Tab 1:", {
      peerId: snap1.peerId,
      roomId: snap1.roomId,
      world: snap1.planetId,
      topology: snap1.topology,
      materials: `${after1.ulgTelemetry?.materialSymbol}/${after1.ulgTelemetry?.buildingMaterialSymbol}`,
      buildings: `${after1.intactBuildings}/${after1.totalBuildings}`,
      totalPlayers: snap1.totalPlayers,
      fromUlgmb01: snap1.fromUlgmb01,
      bankSha256: snap1.bankSha256?.slice(0, 16),
      viewFrameValid: after1.viewFrameValid,
      shieldHp: after1.shieldHp,
      cashAfterBuy: after1.cash,
      craterCount: after1.craterCount,
      peakShockGPa: after1.mpmStats.peakRecordedShockGPa,
      mpmParticlesSpawned: after1.mpmStats.totalParticlesSpawned,
      soundSpeedMS: after1.mpmStats.lastSoundSpeedMS,
      rlvrPass: after1.ulgTelemetry?.receipt?.rlvrPass,
    });
    console.log("  Tab 2:", {
      peerId: snap2.peerId,
      roomId: snap2.roomId,
      totalPlayers: snap2.totalPlayers,
      craterCount: after2.craterCount,
      mpmParticlesSpawned: after2.mpmStats.totalParticlesSpawned,
      buildings: `${after2.intactBuildings}/${after2.totalBuildings}`,
      chatDelivered,
    });
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error("[E2E FAIL]", err);
  process.exit(1);
});
