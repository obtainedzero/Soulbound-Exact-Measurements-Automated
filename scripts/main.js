/* Soulbound: Exact Range and Movement — automates the core book's variant rules. */
const MODULE = "soulbound-exact-measurement";
const SYSTEM = "age-of-sigmar-soulbound";

// Distances in feet, straight from the "Exact Range and Movement" rules.
const RANGES = {
  self:   { optimum: 0,   max: 0 },
  you:    { optimum: 0,   max: 0 },
  close:  { optimum: 5,   max: 15 },
  short:  { optimum: 30,  max: 60 },
  medium: { optimum: 60,  max: 120 },
  long:   { optimum: 120, max: 200 }
};
const SPEEDS = { slow: 15, normal: 30, fast: 60 };
const FREE_MOVE = 15;
const ZONE_RADIUS = 15;
const COLOURS = { free: 0x3fa7e0, move: 0x4caf50, run: 0xf0a030, over: 0xd9534f };

/* ---------------- Helpers ---------------- */

const isGridless = () => canvas.grid.type === CONST.GRID_TYPES.GRIDLESS;
const pxPerFoot = () => canvas.dimensions.distancePixels ?? (canvas.dimensions.size / canvas.dimensions.distance);

// "Range (Medium)", "medium", "Close to Long" -> the furthest band named
function parseBand(text) {
  const m = String(text ?? "").toLowerCase().match(/close|short|medium|long/g);
  return m ? m[m.length - 1] : null;
}

// Centre of the grid square inside `token` nearest to `point` (handles Large+ creatures)
function nearestSquareCentre(token, point) {
  const b = token.bounds;
  const h = isGridless() ? 0 : canvas.grid.size / 2;
  const clamp = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.min(Math.max(v, lo), hi));
  return { x: clamp(point.x, b.left + h, b.right - h), y: clamp(point.y, b.top + h, b.bottom - h) };
}

// Square-to-square distance in feet, using the scene's diagonal rule
function tokenDistance(a, b) {
  const pa = nearestSquareCentre(a, b.center);
  const pb = nearestSquareCentre(b, pa);
  return Math.round(canvas.grid.measurePath([pa, pb]).distance);
}

// Distance in feet from the edge of a token to a point
function pointDistanceFromToken(token, p) {
  const b = token.bounds;
  const dx = Math.max(b.left - p.x, 0, p.x - b.right);
  const dy = Math.max(b.top - p.y, 0, p.y - b.bottom);
  return Math.hypot(dx, dy) / pxPerFoot();
}

// "The spell affects any square it touches": circle overlaps the token's squares
function circleTouchesRect(c, r, rect) {
  const dx = Math.max(rect.left - c.x, 0, c.x - rect.right);
  const dy = Math.max(rect.top - c.y, 0, c.y - rect.bottom);
  return Math.hypot(dx, dy) < r - 0.5;
}

function setTargets(tokens) {
  const ids = tokens.map(t => t.id);
  if (typeof canvas.tokens.setTargets === "function") return canvas.tokens.setTargets(ids, { mode: "replace" });
  for (const t of Array.from(game.user.targets)) t.setTarget(false, { releaseOthers: false, groupSelection: true });
  for (const t of tokens) t.setTarget(true, { releaseOthers: false, groupSelection: true });
}

/* ---------------- Zone spells ---------------- */

// Let the caster click a grid intersection; preview turns red when out of range.
function pickZoneCentre(caster, limit) {
  return new Promise(resolve => {
    const r = ZONE_RADIUS * pxPerFoot();
    const g = new PIXI.Graphics();
    canvas.interface.addChild(g);
    let done = false;
    const snap = p => (isGridless() ? p : canvas.grid.getSnappedPoint(p, { mode: CONST.GRID_SNAPPING_MODES.VERTEX }));
    const draw = p => {
      const ok = pointDistanceFromToken(caster, p) <= limit + 0.01;
      const col = ok ? 0x4caf50 : 0xd9534f;
      g.clear().lineStyle(3, col, 0.9).beginFill(col, 0.15).drawCircle(p.x, p.y, r).endFill();
      return ok;
    };
    const finish = p => {
      if (done) return;
      done = true;
      canvas.stage.off("pointermove", move);
      canvas.stage.off("pointerdown", down);
      canvas.stage.off("rightdown", cancel);
      g.destroy();
      resolve(p);
    };
    const move = ev => draw(snap(ev.getLocalPosition(canvas.stage)));
    const cancel = () => finish(null);
    const down = ev => {
      if (ev.button !== 0) return;
      const p = snap(ev.getLocalPosition(canvas.stage));
      if (!draw(p)) return ui.notifications.warn(`That point is beyond the spell's range (${limit} ft).`);
      finish(p);
    };
    canvas.stage.on("pointermove", move);
    canvas.stage.on("pointerdown", down);
    canvas.stage.on("rightdown", cancel);
    ui.notifications.info("Click a grid intersection to centre the 15-ft zone. Right-click to cancel.");
  });
}

async function drawZoneRegion(item, c, r, instant) {
  try {
    const [region] = await canvas.scene.createEmbeddedDocuments("Region", [{
      name: `${item.name} (Zone)`,
      color: game.user.color?.css ?? "#4caf50",
      shapes: [{ type: "circle", x: c.x, y: c.y, radius: r }],
      visibility: CONST.REGION_VISIBILITY?.ALWAYS ?? 2,
      flags: { [MODULE]: { source: item.uuid } }
    }]);
    // Instant spells: show the zone briefly, then clear it automatically
    if (instant && region) {
      const scene = canvas.scene;
      setTimeout(() => {
        if (scene?.regions?.has(region.id)) region.delete().catch(() => {}); // skip if already cleared
      }, 6000);
    }
  } catch (e) {
    console.warn(`${MODULE} | Could not create zone region`, e);
    ui.notifications.warn("Couldn't draw the zone on the map (you may lack permission to create Regions). Targets were still set.");
  }
}

// Remove every zone this module drew on the current scene (one run at a time)
let clearing = false;
async function clearZones() {
  if (clearing) return;
  clearing = true;
  try {
    const ids = (canvas.scene?.regions ?? []).filter(r => r.flags?.[MODULE]).map(r => r.id);
    if (!ids.length) return ui.notifications.info("There are no spell zones on this scene.");
    await canvas.scene.deleteEmbeddedDocuments("Region", ids);
    ui.notifications.info(`Cleared ${ids.length} spell zone${ids.length === 1 ? "" : "s"}.`);
  } catch (e) {
    console.warn(`${MODULE} | Clearing zones failed`, e);
  } finally {
    clearing = false;
  }
}

async function castIntoZone(actor, power, context) {
  const item = typeof power === "string"
    ? (power.includes(".") ? fromUuidSync(power) : actor.items.get(power))
    : power;
  const caster = canvas?.ready ? actor.getActiveTokens()[0] : null;
  if (!caster || !/zone/i.test(item?.system?.target ?? "")) return true;

  const key = String(item.system.range ?? "").toLowerCase();
  const limit = RANGES[key]?.[game.settings.get(MODULE, "spellRange")] ?? Infinity;
  // Range 0 ("your Zone"): centre on the caster automatically, no clicking
  const centre = limit === 0 ? { x: caster.center.x, y: caster.center.y } : await pickZoneCentre(caster, limit);
  if (!centre) return false;

  const r = ZONE_RADIUS * pxPerFoot();
  let inside = canvas.tokens.placeables.filter(t => t.actor && t.visible && circleTouchesRect(centre, r, t.bounds));
  // "Each enemy in your Zone": only creatures hostile to the caster
  if (/\benem(y|ies)\b/i.test(`${item.system.description ?? ""} ${item.system.effect ?? ""}`)) {
    inside = inside.filter(t => t !== caster && t.document.disposition !== caster.document.disposition);
  }
  setTargets(inside);
  context.targets = inside;

  const keep = game.settings.get(MODULE, "zoneTemplates");
  const unit = item.system.duration?.unit;
  const instant = !unit || unit === "instant";
  if (keep === "all" || (keep === "lasting" && !instant)) await drawZoneRegion(item, centre, r, instant);
  return true;
}

// The sheet calls actor.system.setupSpellTest directly, so wrap the actor data models.
function wrapZoneCasting(method) {
  for (const cls of Object.values(CONFIG.Actor.dataModels ?? {})) {
    const original = cls.prototype?.[method];
    if (typeof original !== "function" || original._sbZoneWrapped) continue;
    const wrapped = async function (power, context = {}, options = {}) {
      if (!(await castIntoZone(this.parent, power, context))) return null;
      return original.call(this, power, context, options);
    };
    wrapped._sbZoneWrapped = true;
    cls.prototype[method] = wrapped;
  }
}

/* ---------------- Movement already made this turn ---------------- */

// Foundry 14 records each recorded movement as waypoints with a per-segment cost and clears
// the record at the start of every combat turn, so the sum is "moved so far this turn".
function movementSpentThisTurn(token) {
  const combat = game.combat;
  if (!combat?.started || !token?.document) return 0;
  if (!combat.combatants.some(c => c.tokenId === token.document.id)) return 0;
  const history = token.document.movementHistory ?? [];
  return history.reduce((sum, w) => sum + (Number(w.cost) || 0), 0);
}

/* ---------------- Difficult terrain ---------------- */

// Regions the GM marked as Difficult Terrain with the system's zone configuration
function isDifficultRegion(region) {
  const f = region.flags?.[SYSTEM] ?? {};
  const flagged = !!f.traits?.difficult || (f.effects ?? []).some(e => e?.system?.transferData?.zone?.traits?.difficult);
  if (!flagged) return false;
  // If the region already has Foundry's own "Modify Movement Cost", Foundry's ruler counts it
  return !region.behaviors?.some(b => b.type === "modifyMovementCost" && !b.disabled);
}

// Extra movement cost along the path to this waypoint: distance travelled inside difficult
// terrain counts double, which is the same as halving Speed there.
function difficultExtraCost(waypoint) {
  try {
    const regions = (canvas.scene?.regions?.filter(isDifficultRegion)) ?? [];
    if (!regions.length) return 0;
    const step = Math.max(canvas.grid.size / 4, 4);
    let extra = 0;
    for (let w = waypoint; w?.previous; w = w.previous) {
      const a = w.previous.center, b = w.center;
      const segCost = (w.measurement?.cost ?? 0) - (w.previous.measurement?.cost ?? 0);
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (segCost <= 0 || !len) continue;
      const n = Math.max(4, Math.ceil(len / step));
      const elevation = w.elevation ?? 0;
      let inside = 0;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const point = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, elevation };
        if (regions.some(r => r.testPoint(point))) inside++;
      }
      extra += segCost * (inside / n);
    }
    return extra;
  } catch (e) {
    console.warn(`${MODULE} | Difficult terrain check failed`, e);
    return 0;
  }
}

// The system lowers a creature's Speed one step while it stands in difficult terrain. The ruler now
// doubles the cost inside the terrain itself, so undo that step to avoid counting it twice.
const SPEED_LEVELS = ["slow", "normal", "fast"];
function footSpeedKey(actor) {
  const speeds = actor?.system?.combat?.speeds;
  const final = speeds?.foot;
  try {
    if (!actor.statuses?.has("difficult") || actor.statuses.has("stunned")) return final;
    const base = SPEED_LEVELS.indexOf(actor._source.system.combat.speeds.foot) + 1;
    const modifier = Number(speeds.modifier) || 0;
    const clamp = v => Math.min(3, Math.max(1, v));
    if (!base || clamp(base + modifier) !== SPEED_LEVELS.indexOf(final) + 1) return final; // another effect set the speed
    return SPEED_LEVELS[clamp(base + modifier + 1) - 1];
  } catch (e) {
    return final;
  }
}

/* ---------------- Movement stages and labels ---------------- */

const LABEL_TEMPLATE = `modules/${MODULE}/templates/waypoint-label.hbs`;
const STAGE_NAMES = { free: "Free move", move: "Move", run: "Run", over: "Too far" };

/** Which step of the movement ladder a total movement cost (in feet) falls in. */
function movementStage(cost, speed) {
  if (cost <= FREE_MOVE) return "free";
  if (cost <= FREE_MOVE + speed) return "move";
  if (cost <= FREE_MOVE + 2 * speed) return "run";
  return "over";
}

/** Distance as shown on the ruler: up to two decimals, no trailing zeros. */
const formatFeet = n => Number(n.toFixed(2)).toLocaleString(game.i18n?.lang);

/* ---------------- Settings, ruler and hooks ---------------- */

Hooks.once("init", () => {
  game.settings.register(MODULE, "enforceMax", {
    name: "Block attacks beyond maximum range",
    hint: "If off, attacks beyond maximum range only take the Accuracy penalty.",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(MODULE, "spellRange", {
    name: "Spell range limit for placing zones",
    hint: "Which of the two range numbers limits where a zone spell can be centred.",
    scope: "world", config: true, type: String, default: "optimum",
    choices: { optimum: "Optimum (first number)", max: "Maximum (second number)" }
  });
  game.settings.register(MODULE, "zoneTemplates", {
    name: "Leave zone templates on the map",
    hint: "Whether the 15-ft circle stays on the map as a Region after a zone spell is cast.",
    scope: "world", config: true, type: String, default: "all",
    choices: { all: "Always (instant spells clear themselves after a few seconds)", lasting: "Only for spells that last longer than an instant", none: "Never" }
  });
  game.settings.register(MODULE, "closePenalty", {
    name: "Ranged attack at Close Range: Accuracy penalty (steps)",
    hint: "Ranged weapons used within 15 ft lose this many steps of Accuracy, unless the weapon has the Close trait or the attacker has the Point Blank Range talent. Set to 0 to turn the rule off. Check the exact penalty in your book.",
    scope: "world", config: true, type: Number, default: 1,
    range: { min: 0, max: 3, step: 1 }
  });
  game.settings.register(MODULE, "meleeRange", {
    name: "Melee weapon range",
    hint: "Close Range table: up to 5 ft is fine, up to 15 ft at Melee -1 step. Adjacent only: melee attacks are blocked beyond 5 ft.",
    scope: "world", config: true, type: String, default: "table",
    choices: { table: "Close Range table (5 ft / 15 ft)", adjacent: "Adjacent only (5 ft)" }
  });
  game.settings.register(MODULE, "movementTotals", {
    name: "Count movement already made this turn",
    hint: "In combat, a new drag continues from the distance the token has already moved this turn, so the colours track your total.",
    scope: "client", config: true, type: Boolean, default: true
  });
  game.settings.register(MODULE, "difficultTerrain", {
    name: "Halve movement in difficult terrain",
    hint: "Distance moved through regions marked as Difficult Terrain (in the Region's Zone configuration) counts double on the movement colours. Flying creatures ignore it.",
    scope: "client", config: true, type: Boolean, default: true
  });
  game.settings.register(MODULE, "movementColours", {
    name: "Colour token movement by Soulbound speed",
    hint: "Blue: free 15 ft. Green: Move. Amber: Run. Red: beyond that.",
    scope: "client", config: true, type: Boolean, default: true
  });

  game.settings.register(MODULE, "movementLabels", {
    name: "Show the movement action next to the token",
    hint: "While dragging, the distance label also names the action: Free move, Move, Run, or Too far, in the same colour as the ruler.",
    scope: "client", config: true, type: Boolean, default: true
  });

  const Base = CONFIG.Token.rulerClass;
  if (!Base) return;

  // Preload our label template (the same mechanism the pf2e system uses to restyle ruler labels)
  try {
    const load = foundry.applications?.handlebars?.loadTemplates ?? globalThis.loadTemplates;
    load?.([LABEL_TEMPLATE]);
  } catch (e) { console.warn(`${MODULE} | could not preload the label template`, e); }

  CONFIG.Token.rulerClass = class SoulboundTokenRuler extends Base {
    /** Use our label template while labels are enabled, otherwise whatever the base ruler uses. */
    static get WAYPOINT_LABEL_TEMPLATE() {
      try {
        if (game.settings.get(MODULE, "movementLabels")) return LABEL_TEMPLATE;
      } catch (e) { /* settings not ready yet */ }
      return super.WAYPOINT_LABEL_TEMPLATE;
    }

    /**
     * Work out where this waypoint sits in the Soulbound movement ladder.
     * @returns {{stage: string, colour: number, cost: number}|null}
     */
    _sbMove(waypoint) {
      const speeds = this.token?.actor?.system?.combat?.speeds;
      const flying = /fly/i.test(waypoint.action ?? "");
      const terrain = !flying && game.settings.get(MODULE, "difficultTerrain");
      const speed = SPEEDS[flying ? speeds?.flight : (terrain ? footSpeedKey(this.token.actor) : speeds?.foot)];
      if (!speed) return null;
      let cost = waypoint.measurement?.cost ?? waypoint.measurement?.distance ?? 0;
      if (terrain) cost += difficultExtraCost(waypoint);
      if (waypoint.stage === "planned" && game.settings.get(MODULE, "movementTotals")) {
        // Start from what this token already moved this turn, unless Foundry already counted it
        let first = waypoint;
        while (first.previous) first = first.previous;
        const startCost = first.measurement?.cost ?? 0;
        cost += Math.max(0, movementSpentThisTurn(this.token) - startCost);
      }
      const stage = movementStage(cost, speed);
      return { stage, colour: COLOURS[stage], cost };
    }

    _sbColour(waypoint) {
      if (!game.settings.get(MODULE, "movementColours")) return null;
      return this._sbMove(waypoint)?.colour ?? null;
    }

    /** Add the action name (Free move / Move / Run / Too far) to the distance label. */
    _getWaypointLabelContext(waypoint, state) {
      const context = super._getWaypointLabelContext(waypoint, state);
      if (!context || typeof context !== "object") return context;
      try {
        if (!game.settings.get(MODULE, "movementLabels")) return context;
        const move = this._sbMove(waypoint);
        if (!move) return context;
        context.sb = {
          stage: move.stage,
          name: STAGE_NAMES[move.stage],
          colour: `#${move.colour.toString(16).padStart(6, "0")}`,
          total: formatFeet(move.cost),
          units: context.units ?? context.cost?.units ?? canvas.grid.units
        };
        context.cssClass = [context.cssClass, "sb-labelled", `sb-${move.stage}`].filter(Boolean).join(" ");
      } catch (e) {
        console.warn(`${MODULE} | could not build the movement label`, e);
      }
      return context;
    }

    _getGridHighlightStyle(waypoint, offset) {
      const style = super._getGridHighlightStyle(waypoint, offset);
      const c = style?.alpha ? this._sbColour(waypoint) : null;
      if (c !== null) style.color = c;
      return style;
    }
    _getSegmentStyle(waypoint) {
      const style = super._getSegmentStyle(waypoint);
      const c = style?.width ? this._sbColour(waypoint) : null;
      if (c !== null) style.color = c;
      return style;
    }
  };
});

Hooks.once("setup", () => {
  wrapZoneCasting("setupSpellTest");
  wrapZoneCasting("setupMiracleTest");
});

const CLOSE_RANGE_FT = 15;
const hasPointBlank = actor => !!actor?.items?.some(i => i.type === "talent" && /point[\s-]?blank/i.test(i.name));

// Weapon attacks: -1 step beyond optimum range, blocked beyond maximum.
// Ranged/thrown weapons use their trait's band; melee weapons use Close Range (Reach: 15 ft / 15 ft).
Hooks.on(`${SYSTEM}:createRollDialog`, dialog => {
  const weapon = dialog.data?.weapon;
  if (!weapon || !canvas?.ready) return;
  const traits = weapon.system?.traitList ?? {};
  let band = parseBand(traits.range?.rating) ?? parseBand(traits.thrown?.rating);
  const melee = !band && weapon.system?.isMelee;
  if (melee) band = "close";
  const target = dialog.data.targets?.[0];
  const attacker = canvas.tokens.get(dialog.data.speaker?.token) ?? dialog.data.actor?.getActiveTokens()[0];
  if (!target || !attacker) return;

  const dist = tokenDistance(attacker, target);

  // Ranged weapons used at Close Range (within 15 ft) lose Accuracy, unless the weapon has the
  // Close trait or the attacker has the Point Blank Range talent.
  const isRanged = !melee && (weapon.system?.isRanged || !!traits.range);
  const steps = Number(game.settings.get(MODULE, "closePenalty"));
  if (isRanged && steps > 0 && dist <= CLOSE_RANGE_FT && !traits.close && !hasPointBlank(dialog.data.actor)) {
    dialog.context.scripts.push({
      label: `Ranged attack at Close Range (${dist} ft): Accuracy −${steps} step${steps === 1 ? "" : "s"}`,
      script: `args.fields.attack -= ${steps}`,
      activate: "return true"
    });
  }

  if (!band) return;
  let { optimum, max } = RANGES[band];
  if (melee && traits.reach) { optimum = 15; max = 15; } // Reach: anything in your Zone (15 ft), no penalty
  else if (melee && game.settings.get(MODULE, "meleeRange") === "adjacent") max = optimum;
  const stat = melee ? "Melee" : "Accuracy";
  if (dist > max && game.settings.get(MODULE, "enforceMax")) {
    ui.notifications.warn(`${target.name} is ${dist} ft away, beyond ${weapon.name}'s maximum range (${max} ft).`);
    dialog.abort = true;
  } else if (dist > optimum) {
    dialog.context.scripts.push({
      label: `Beyond optimum range (${dist} ft): ${stat} −1 step`,
      script: "args.fields.attack -= 1",
      activate: "return true"
    });
  }
});

// GM button in the Token controls: "Clear spell zones"
Hooks.on("getSceneControlButtons", controls => {
  if (!game.user.isGM) return;
  const tool = {
    name: "sbClearZones", order: 100, title: "Clear spell zones", icon: "fa-solid fa-circle-xmark",
    button: true, visible: true, onChange: () => clearZones(), onClick: () => clearZones()
  };
  try {
    if (Array.isArray(controls)) controls.find(c => c.name === "token")?.tools.push(tool);
    else { const t = controls.tokens ?? controls.token; if (t?.tools) t.tools.sbClearZones = tool; }
  } catch (e) {
    console.warn(`${MODULE} | Could not add the Clear spell zones button`, e);
  }
});
