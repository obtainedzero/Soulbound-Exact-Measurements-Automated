/* Soulbound: Exact Range and Movement — Cleave, Spread and Blast areas.
   Adds a button to attack chat cards for weapons with these traits. Clicking it places a 15-ft cone
   (Cleave: from the attacker towards the target; Spread: centred on the target, pointing away from
   the shooter) or a 15-ft circle (Blast: centred on the target) and targets every creature inside,
   so the card's Apply buttons hit all of them.
   Shift-click, or an attack with no target, lets you place the area by hand instead. */
const MODULE = "soulbound-exact-measurement";
const AREA_LENGTH = 15;                                   // feet
const RANGE_MAX = { close: 15, short: 60, medium: 120, long: 200 };
const TRAITS = [
  { key: "cleave", label: "Cleave", shape: "cone", fixedApex: true },
  { key: "spread", label: "Spread", shape: "cone", fixedApex: false },
  { key: "blast",  label: "Blast",  shape: "circle", fixedApex: false }
];

const isGridless = () => canvas.grid.type === CONST.GRID_TYPES.GRIDLESS;
const pxPerFoot = () => canvas.dimensions.distancePixels ?? (canvas.dimensions.size / canvas.dimensions.distance);
const snap = p => (isGridless() ? p : canvas.grid.getSnappedPoint(p, { mode: CONST.GRID_SNAPPING_MODES.VERTEX }));
const coneHalfAngle = () => (Number(game.settings.get(MODULE, "coneAngle")) * Math.PI) / 360;

function bandOf(text) {
  const m = String(text ?? "").toLowerCase().match(/close|short|medium|long/g);
  return m ? m[m.length - 1] : null;
}

function distanceFromToken(token, p) {
  const b = token.bounds;
  const dx = Math.max(b.left - p.x, 0, p.x - b.right);
  const dy = Math.max(b.top - p.y, 0, p.y - b.bottom);
  return Math.hypot(dx, dy) / pxPerFoot();
}

function setTargets(tokens) {
  const ids = tokens.map(t => t.id);
  if (typeof canvas.tokens.setTargets === "function") return canvas.tokens.setTargets(ids, { mode: "replace" });
  for (const t of Array.from(game.user.targets)) t.setTarget(false, { releaseOthers: false, groupSelection: true });
  for (const t of tokens) t.setTarget(true, { releaseOthers: false, groupSelection: true });
}

/* ---------------- Geometry ---------------- */

function conePoints(apex, dir, length, half) {
  const pts = [apex.x, apex.y];
  const n = 24;
  for (let i = 0; i <= n; i++) {
    const a = dir - half + (2 * half * i) / n;
    pts.push(apex.x + Math.cos(a) * length, apex.y + Math.sin(a) * length);
  }
  return pts;
}

function inCone(pt, apex, dir, length, half) {
  const dx = pt.x - apex.x, dy = pt.y - apex.y;
  const d = Math.hypot(dx, dy);
  if (d > length) return false;
  if (d < 1) return true;
  let diff = Math.abs(Math.atan2(dy, dx) - dir);
  if (diff > Math.PI) diff = 2 * Math.PI - diff;
  return diff <= half + 1e-6;
}

// Centres, corners and edge midpoints of every grid square the token occupies
function samplePoints(token) {
  const b = token.bounds;
  const step = isGridless() ? Math.max(b.width, b.height) : canvas.grid.size;
  const nx = Math.max(1, Math.round(b.width / step)), ny = Math.max(1, Math.round(b.height / step));
  const w = b.width / nx, h = b.height / ny, pts = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    for (const [fx, fy] of [[.5, .5], [0, 0], [1, 0], [0, 1], [1, 1], [.5, 0], [.5, 1], [0, .5], [1, .5]]) {
      pts.push({ x: b.left + i * w + fx * w, y: b.top + j * h + fy * h });
    }
  }
  return pts;
}

function circleTouchesRect(c, r, rect) {
  const dx = Math.max(rect.left - c.x, 0, c.x - rect.right);
  const dy = Math.max(rect.top - c.y, 0, c.y - rect.bottom);
  return Math.hypot(dx, dy) < r - 0.5;
}

function tokensInArea(area, attacker, trait) {
  const len = AREA_LENGTH * pxPerFoot();
  let found = canvas.tokens.placeables.filter(t => t.actor && t.visible && (trait.key === "blast" || t !== attacker));
  found = found.filter(t => {
    if (area.center) return circleTouchesRect(area.center, len, t.bounds);
    const b = t.bounds;
    const apexInside = area.apex.x >= b.left && area.apex.x <= b.right && area.apex.y >= b.top && area.apex.y <= b.bottom;
    return apexInside || samplePoints(t).some(pt => inCone(pt, area.apex, area.dir, len, coneHalfAngle()));
  });
  // Cleave only hits enemies
  if (trait.key === "cleave") found = found.filter(t => t.document.disposition !== attacker.document.disposition);
  return found;
}

/* ---------------- Placement ---------------- */

function pickArea({ trait, attacker, limit }) {
  return new Promise(resolve => {
    const len = AREA_LENGTH * pxPerFoot();
    const half = coneHalfAngle();
    const g = new PIXI.Graphics();
    canvas.interface.addChild(g);
    let apex = trait.fixedApex ? { x: attacker.center.x, y: attacker.center.y } : null;
    let done = false;
    const pos = ev => ev.getLocalPosition(canvas.stage);
    const okAt = p => distanceFromToken(attacker, p) <= limit + 0.01;
    const paint = (ok, drawFn) => {
      const c = ok ? 0x4caf50 : 0xd9534f;
      g.clear().lineStyle(3, c, 0.9).beginFill(c, 0.15);
      drawFn();
      g.endFill();
    };
    const dirTo = (a, p) => Math.atan2(p.y - a.y, p.x - a.x);
    const finish = result => {
      if (done) return;
      done = true;
      canvas.stage.off("pointermove", move);
      canvas.stage.off("pointerdown", down);
      canvas.stage.off("rightdown", cancel);
      g.destroy();
      resolve(result);
    };
    const move = ev => {
      const p = pos(ev);
      if (trait.shape === "circle") { const s = snap(p); paint(okAt(s), () => g.drawCircle(s.x, s.y, len)); }
      else if (apex) paint(true, () => g.drawPolygon(conePoints(apex, dirTo(apex, p), len, half)));
      else { const s = snap(p); paint(okAt(s), () => g.drawCircle(s.x, s.y, 6)); }
    };
    const down = ev => {
      if (ev.button !== 0) return;
      const p = pos(ev);
      if (trait.shape === "circle") {
        const s = snap(p);
        if (!okAt(s)) return ui.notifications.warn(`That point is beyond the weapon's range (${limit} ft).`);
        return finish({ center: s });
      }
      if (!apex) {
        const s = snap(p);
        if (!okAt(s)) return ui.notifications.warn(`That point is beyond the weapon's range (${limit} ft).`);
        apex = s;
        ui.notifications.info("Now aim the cone and click to place it.");
        return move(ev);
      }
      finish({ apex, dir: dirTo(apex, p) });
    };
    const cancel = () => finish(null);
    canvas.stage.on("pointermove", move);
    canvas.stage.on("pointerdown", down);
    canvas.stage.on("rightdown", cancel);
    ui.notifications.info(trait.shape === "circle"
      ? "Click to place the 15-ft blast. Right-click to cancel."
      : trait.fixedApex
        ? "Aim the 15-ft cone from the attacker and click to place it. Right-click to cancel."
        : "Click where the 15-ft cone starts. Right-click to cancel.");
  });
}

async function drawAreaRegion(weapon, area) {
  const len = AREA_LENGTH * pxPerFoot();
  const shape = area.center
    ? { type: "circle", x: area.center.x, y: area.center.y, radius: len }
    : { type: "polygon", points: conePoints(area.apex, area.dir, len, coneHalfAngle()).map(Math.round) };
  try {
    const [region] = await canvas.scene.createEmbeddedDocuments("Region", [{
      name: `${weapon.name} (Area)`,
      color: game.user.color?.css ?? "#4caf50",
      shapes: [shape],
      visibility: CONST.REGION_VISIBILITY?.ALWAYS ?? 2,
      flags: { [MODULE]: { source: weapon.uuid } }
    }]);
    const scene = canvas.scene;
    if (region) setTimeout(() => { if (scene?.regions?.has(region.id)) region.delete().catch(() => {}); }, 6000);
  } catch (e) {
    console.warn(`${MODULE} | Could not draw the area`, e);
  }
}

// The creature this attack was aimed at (first target on the attack roll)
function primaryTargetOf(test) {
  try {
    const doc = test.targetTokens?.[0];
    const token = doc?.object ?? canvas.tokens.get(doc?.id);
    return token?.scene === canvas.scene || token?.document?.parent === canvas.scene ? token : null;
  } catch (e) {
    return null;
  }
}

async function placeArea(actor, weapon, trait, { primary = null, manual = false } = {}) {
  const attacker = actor?.getActiveTokens()[0];
  if (!attacker) return ui.notifications.warn("The attacker needs a token on this scene.");
  const traits = weapon.system.traitList ?? {};
  const band = bandOf(traits.range?.rating) ?? bandOf(traits.thrown?.rating);
  const limit = trait.fixedApex ? Infinity : (band ? RANGE_MAX[band] : Infinity);

  let area;
  if (primary && !manual && primary !== attacker) {
    // Automatic: blasts centre on the target. Cleave cones start at the attacker and point at the target.
    // Spread cones point away from the shooter through the target, with the target in the middle of the cone.
    const dir = Math.atan2(primary.center.y - attacker.center.y, primary.center.x - attacker.center.x);
    if (trait.shape === "circle") {
      area = { center: { x: primary.center.x, y: primary.center.y } };
    } else if (trait.key === "spread") {
      const half = (AREA_LENGTH * pxPerFoot()) / 2;
      area = { apex: { x: primary.center.x - Math.cos(dir) * half, y: primary.center.y - Math.sin(dir) * half }, dir };
    } else {
      area = { apex: { x: attacker.center.x, y: attacker.center.y }, dir };
    }
  } else {
    area = await pickArea({ trait, attacker, limit });
    if (!area) return;
  }

  const hit = tokensInArea(area, attacker, trait);
  setTargets(hit);
  await drawAreaRegion(weapon, area);
  ui.notifications.info(`${trait.label}: ${hit.length} creature${hit.length === 1 ? "" : "s"} targeted. Use the Apply buttons on the attack card.`);
}

/* ---------------- Chat card button and setting ---------------- */

Hooks.once("init", () => {
  game.settings.register(MODULE, "coneAngle", {
    name: "Cone angle (degrees)",
    hint: "Width of the Cleave and Spread cones. 90 is a quarter circle; 53 is Foundry's standard template cone.",
    scope: "world", config: true, type: Number, default: 90,
    range: { min: 30, max: 180, step: 1 }
  });
});

Hooks.on("renderChatMessageHTML", (message, html) => {
  try {
    if (!message.system?.context?.rollClass) return;
    const test = message.system.test;
    const weapon = test?.weapon;
    const traits = weapon?.system?.traitList;
    if (!weapon || !traits || Array.isArray(traits) || !test.actor?.isOwner) return;
    const present = TRAITS.filter(t => traits[t.key]);
    if (!present.length) return;

    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:4px;flex-wrap:wrap;margin-top:4px";
    for (const trait of present) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = `Place ${trait.label} ${trait.shape === "cone" ? "cone" : "blast"}`;
      button.title = "Shift-click to place it by hand";
      button.addEventListener("click", ev => placeArea(test.actor, weapon, trait, { primary: primaryTargetOf(test), manual: ev.shiftKey }));
      row.append(button);
    }
    (html.querySelector?.(".message-content") ?? html).append(row);
  } catch (e) {
    // Not an attack card, or the test could not be rebuilt: no buttons
  }
});
