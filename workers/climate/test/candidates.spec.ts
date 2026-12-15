import { createProjector, validate } from "../src/domain/thermal";
import type { ThermalSample } from "../src/domain/optimizer-types";
import { describe, expect, it, vi } from "vitest";
import {
  CandidateBuilder,
  comfortRequired,
  rulesOnly,
  rulePolicy,
  ruleDecision,
  type CandidateInput,
  type RulePolicyState,
} from "../src/domain/candidates";
import {
  DEFAULT_SETTINGS,
  MINUTE,
  iso,
  type CommandRecord,
  type Trend,
} from "../src/domain/types";
import type { Projection, Projector } from "../src/domain/optimizer-types";
import { insufficient } from "../src/domain/prediction";
import { BASE, reading } from "./harness";

const learning: Projector = {
  status: "learning",
  project: () => null,
  setpointFor: () => null,
};
const projection = (patch: Partial<Projection> = {}): Projection => ({
  minC: Math.min(22, patch.t15C ?? 22, patch.t30C ?? 22, patch.t60C ?? 22),
  maxC: Math.max(22, patch.t15C ?? 22, patch.t30C ?? 22, patch.t60C ?? 22),
  min120C: Math.min(
    patch.minC ?? 22,
    patch.t15C ?? 22,
    patch.t30C ?? 22,
    patch.t60C ?? 22,
  ),
  max120C: Math.max(
    patch.maxC ?? 22,
    patch.t15C ?? 22,
    patch.t30C ?? 22,
    patch.t60C ?? 22,
  ),
  t15C: 22,
  t30C: 22,
  t60C: 22,
  uncertaintyC: 0.2,
  minutesToBandExit: null,
  relativeEnergy: 1,
  ...patch,
});
const ready = (
  project: Projector["project"] = () => projection(),
): Projector => ({
  status: "ready",
  project,
  setpointFor: () => null,
});
const trend = (patch: Partial<Trend> = {}): Trend => ({
  ...insufficient(),
  status: "heuristic",
  windowMinutes: 25,
  coverage: 0.9,
  slopeCPerMinute: -0.03,
  sustainedMinutes: 5,
  prediction15C: 19.7,
  ...patch,
});
function command(
  setpointC = 22,
  ageMinutes = 180,
  power: "on" | "off" = "on",
  mode: "heat" | "cool" = "heat",
): CommandRecord {
  return {
    requestId: "r",
    commandId: "c",
    result: "api_accepted",
    messageJa: "受付",
    source: "automatic",
    desiredState: { power, mode, setpointC, fan: "auto" },
    decisionId: null,
    intentExpiresAt: null,
    preparedAt: iso(BASE - ageMinutes * MINUTE),
    dispatchedAt: iso(BASE - ageMinutes * MINUTE),
    completedAt: iso(BASE - ageMinutes * MINUTE),
    errorCode: null,
    controlRevision: 1,
    commandGeneration: 1,
  };
}
function base(patch: Partial<CandidateInput> = {}): CandidateInput {
  return {
    now: BASE,
    allowed: true,
    paused: false,
    sensor: reading(19),
    sensorUsable: true,
    settings: structuredClone(DEFAULT_SETTINGS),
    capability: { minC: 16, maxC: 32, stepC: 1, verified: true },
    lastCommand: null,
    commandsLastHour: 0,
    dwellMinutes: 6,
    trend: insufficient(),
    projector: learning,
    isSleep: false,
    sleepOptionalCommandsLastHour: 0,
    ...patch,
  };
}
function state(i: CandidateInput): RulePolicyState {
  return {
    season: i.settings.season,
    band: i.settings.comfortBands[i.settings.season][
      i.isSleep ? "sleep" : "day"
    ],
    temperatureC: i.sensor?.temperatureC ?? null,
    estimatedOn:
      i.lastCommand?.result === "api_accepted" &&
      i.lastCommand.desiredState.power === "on" &&
      i.lastCommand.desiredState.mode === i.settings.season,
    trend: i.trend,
  };
}
const ids = (i: CandidateInput) => CandidateBuilder(i).map((c) => c.id);
const choose = (i: CandidateInput) => rulePolicy(CandidateBuilder(i), state(i));

it.each([
  ["paused", { paused: true, monitor: true, allowed: false }],
  ["monitor", { monitor: true, allowed: false }],
  ["permission", { allowed: false, sensor: null }],
  ["sensor_unavailable", { sensor: null }],
  ["sensor_unavailable", { sensorUsable: false }],
  ["sensor_unavailable", { sensor: { ...reading(19), quality: "invalid" } }],
  ["sensor_unavailable", { sensor: reading(19, BASE - 5 * MINUTE - 1) }],
  ["sensor_unavailable", { sensor: reading(19, BASE + 5001) }],
  ["sensor_unavailable", { sensor: { ...reading(19), fetchedAt: "invalid" } }],
  [
    "capability_unverified",
    { capability: { minC: 16, maxC: 32, stepC: 1, verified: false } },
  ],
] as const)("suppression priority: %s", (reason, patch) => {
  const i = base(patch);
  expect(CandidateBuilder(i)).toEqual([
    {
      id: "hold",
      action: "hold",
      desired: null,
      projection: null,
      suppression: { reason, resumeAt: null },
    },
  ]);
  expect(choose(i).reasonCode).toBe("insufficient_data");
  expect(rulesOnly(CandidateBuilder(i))).toBe(true);
});

it("distinguishes ordinary hold and needs no weather for observed need", () => {
  expect(choose(base({ sensor: reading(22) }))).toMatchObject({
    candidateId: "hold",
    reasonCode: "stable",
  });
  expect(choose(base())).toMatchObject({
    candidateId: "on",
    reasonCode: "comfort_risk",
  });
});

describe("observed comfort requirements", () => {
  it.each([4.99, 0])(
    "requires five minutes of out-of-band dwell (%s)",
    (dwellMinutes) => {
      const i = base({ dwellMinutes });
      expect(CandidateBuilder(i)[0]!.suppression).toEqual({
        reason: "dwell",
        resumeAt: BASE + (5 - dwellMinutes) * MINUTE,
      });
      expect(ids(i)).toEqual(["hold"]);
    },
  );
  it("turns on after exactly five minutes and bypasses optional quotas", () => {
    const i = base({
      dwellMinutes: 5,
      commandsLastHour: 3,
      isSleep: true,
      sleepOptionalCommandsLastHour: 1,
    });
    expect(ids(i)).toEqual(["hold", "on"]);
    expect(comfortRequired(CandidateBuilder(i))).toBe(true);
    expect(rulesOnly(CandidateBuilder(i))).toBe(true);
  });
  it("strengthens an accepted setting by one, only after a new observed need", () => {
    expect(ids(base({ lastCommand: command() }))).toEqual(["hold"]);
    const i = base({ lastCommand: command(), reassertNeeded: true });
    expect(CandidateBuilder(i).at(-1)).toMatchObject({
      id: "stronger",
      basis: "need",
      desired: { setpointC: 23 },
    });
  });
  it.each([9, 15, 19.99, 20])(
    "reassert need and setting interval both apply at %s min",
    (age) => {
      const i = base({ lastCommand: command(22, age), reassertNeeded: true });
      expect(ids(i)).toEqual(age < 20 ? ["hold"] : ["hold", "stronger"]);
      if (age < 20)
        expect(CandidateBuilder(i)[0]!.suppression?.reason).toBe(
          "command_interval",
        );
    },
  );
  it.each([24.1, 24.5, 24.51])(
    "weakens excess before considering OFF (%s)",
    (t) => {
      const i = base({ sensor: reading(t), lastCommand: command() });
      expect(CandidateBuilder(i).at(-1)).toMatchObject({
        id: "weaker",
        basis: "excess",
      });
      expect(choose(i).reasonCode).toBe("comfort_risk");
    },
  );
  it("requires the minimum setting and more than +0.5 excess before OFF", () => {
    expect(
      ids(base({ sensor: reading(24.51), lastCommand: command(20) })),
    ).toEqual(["hold", "off"]);
  });
  it("holds on excess when already off or running the opposite season", () => {
    for (const lastCommand of [
      null,
      command(22, 40, "off"),
      command(27, 40, "on", "cool"),
    ])
      expect(ids(base({ sensor: reading(25), lastCommand }))).toEqual(["hold"]);
  });
  it("switches a mismatched mode to this season with an on candidate", () => {
    const i = base({ lastCommand: command(27, 40, "on", "cool") });
    expect(CandidateBuilder(i).at(-1)).toMatchObject({
      id: "on",
      desired: { mode: "heat", setpointC: 22 },
    });
  });
  it("projects a mismatched mode as off in this season", () => {
    const project = vi.fn<Projector["project"]>(() => projection());
    const i = base({
      sensor: reading(22),
      lastCommand: command(27, 40, "on", "cool"),
      projector: ready(project),
    });
    expect(ids(i)).toEqual(["hold"]);
    expect(project).toHaveBeenCalledWith(
      expect.objectContaining({ power: "off", mode: "heat" }),
      expect.objectContaining({ power: "off", mode: "heat" }),
    );
  });
  it.each([29, 30])(
    "stops at the stronger bound and marks no_response after 30 min (%s)",
    (age) => {
      const i = base({
        lastCommand: command(26, age),
        reassertNeeded: true,
        dwellMinutes: 35,
      });
      expect(ids(i)).toEqual(["hold"]);
      expect(CandidateBuilder(i)[0]!.suppression?.reason).toBe(
        age < 30 ? "command_interval" : "no_response",
      );
    },
  );
  it.each([true, false])(
    "keeps the strengthened setpoint inside the band only at night (%s)",
    (isSleep) => {
      const i = base({ reassertNeeded: true, dwellMinutes: 35, isSleep });
      i.settings = structuredClone(i.settings);
      i.settings.comfortBands.heat.sleep = {
        ...i.settings.comfortBands.heat.day,
      };
      const { maxC } = i.settings.comfortBands.heat.day;
      i.lastCommand = command(maxC, 40);
      expect(ids(i)).toEqual(isSleep ? ["hold"] : ["hold", "stronger"]);
    },
  );
  it("does not count time before reaching the bound as no_response", () => {
    const i = base({
      lastCommand: command(26, 40),
      reassertNeeded: true,
      dwellMinutes: 29,
    });
    expect(CandidateBuilder(i)[0]!.suppression?.reason).not.toBe("no_response");
  });
  it("never strengthens an unknown delivery", () => {
    const i = base({
      lastCommand: { ...command(25), result: "outcome_unknown" },
      reassertNeeded: true,
    });
    expect(CandidateBuilder(i).some((c) => c.id === "stronger")).toBe(false);
    i.lastCommand!.dispatchedAt = iso(BASE - 5 * MINUTE);
    expect(CandidateBuilder(i)[0]!.suppression?.reason).toBe("outcome_unknown");
  });
});

describe("send quotas and optional gates", () => {
  it.each([19.99, 20])(
    "requires 20 minutes for power inversion (%s)",
    (age) => {
      expect(ids(base({ lastCommand: command(22, age, "off") }))).toEqual(
        age < 20 ? ["hold"] : ["hold", "on"],
      );
    },
  );
  it("uses a single four-send budget for both ON and OFF", () => {
    for (const patch of [{}, { sensor: reading(25), lastCommand: command() }]) {
      const i = base({
        ...patch,
        commandsLastHour: 4,
        onLimitResumeAt: BASE + 7 * MINUTE,
      });
      expect(CandidateBuilder(i)[0]!.suppression).toEqual({
        reason: "on_limit",
        resumeAt: BASE + 7 * MINUTE,
      });
    }
  });
  it("limits optional OFF to once per six hours, while excess can still stop", () => {
    const i = base({
      coastSafeForOff: true,
      sensor: reading(22),
      lastCommand: command(22, 180),
      projector: ready(),
      lastAutomaticOffAt: BASE - 359 * MINUTE,
    });
    expect(ids(i)).not.toContain("off");
    i.lastAutomaticOffAt = BASE - 360 * MINUTE;
    expect(ids(i)).toContain("off");
    i.lastAutomaticOffAt = BASE - 30 * MINUTE;
    i.sensor = reading(25);
    i.lastCommand = command(20, 180);
    expect(ids(i)).toContain("off");
  });
  it.each([14.99, 15])("optional changes require 15 min (%s)", (age) => {
    expect(
      ids(
        base({
          sensor: reading(22),
          trend: trend({ slopeCPerMinute: 0 }),
          lastCommand: command(22, age),
        }),
      ),
    ).toEqual(age < 15 ? ["hold"] : ["hold", "weaker"]);
  });
  it.each([2, 3])(
    "optional changes reserve a recovery send (%s)",
    (commandsLastHour) => {
      expect(
        ids(
          base({
            sensor: reading(22),
            trend: trend({ slopeCPerMinute: 0 }),
            lastCommand: command(),
            commandsLastHour,
          }),
        ),
      ).toEqual(commandsLastHour < 3 ? ["hold", "weaker"] : ["hold"]);
    },
  );
  it("limits optional sends during sleep to one per hour", () => {
    const i = base({
      sensor: reading(22),
      trend: trend({ slopeCPerMinute: 0 }),
      lastCommand: command(),
      isSleep: true,
      sleepOptionalCommandsLastHour: 1,
      sleepOptionalResumeAt: BASE + 12 * MINUTE,
    });
    expect(CandidateBuilder(i)[0]!.suppression).toEqual({
      reason: "command_interval",
      resumeAt: BASE + 12 * MINUTE,
    });
    i.isSleep = false;
    expect(ids(i)).toContain("weaker");
  });
  it.each([119.99, 120])("OFF requires 120 minutes ON (%s)", (age) => {
    const i = base({
      coastSafeForOff: true,
      sensor: reading(22),
      lastCommand: command(22, age),
      projector: ready((d) =>
        projection({ relativeEnergy: d?.power === "off" ? 0 : 1 }),
      ),
    });
    expect(ids(i).includes("off")).toBe(age >= 120);
  });
  it("does not reset minimum ON duration after a setting-only send", () => {
    const i = base({
      coastSafeForOff: true,
      sensor: reading(22),
      lastCommand: command(22, 20),
      powerChangedAt: BASE - 120 * MINUTE,
      projector: ready(),
    });
    expect(ids(i)).toContain("off");
  });
  it.each([59.99, 60])(
    "accepted OFF waits for observed need and sixty minutes (%s)",
    (age) => {
      const i = base({
        sensor: reading(20.2),
        lastCommand: command(22, age, "off"),
        trend: trend(),
      });
      expect(ids(i)).toEqual(["hold"]);
      i.sensor = reading(19.8);
      expect(ids(i).includes("on")).toBe(age >= 60);
    },
  );
  it("uses accepted power age even when the latest send is older", () => {
    const i = base({
      sensor: reading(20.2),
      lastCommand: command(22, 40, "off"),
      powerChangedAt: BASE - 19 * MINUTE,
      trend: trend(),
    });
    expect(ids(i)).toEqual(["hold"]);
  });
});

describe("candidate projections and predictive fallbacks", () => {
  it("uses null projections while learning and does not offer OFF", () => {
    const i = base({
      sensor: reading(22),
      lastCommand: command(),
      trend: trend({ slopeCPerMinute: 0 }),
      projector: { ...learning, project: () => projection() },
    });
    expect(ids(i)).toEqual(["hold", "weaker"]);
    expect(CandidateBuilder(i).every((c) => c.projection === null)).toBe(true);
    expect(rulesOnly(CandidateBuilder(i))).toBe(false);
  });
  it.each([19.99, 20])(
    "weakening needs a safe need-side t60 bound (%s)",
    (lower) => {
      const i = base({
        sensor: reading(22),
        lastCommand: command(),
        projector: ready((d) =>
          projection({ t60C: d?.setpointC === 21 ? lower + 0.2 : 22 }),
        ),
      });
      expect(ids(i).includes("weaker")).toBe(lower >= 20);
    },
  );
  it.each([45, 45.01])(
    "strengthens for a predicted need exit within 45 min (%s)",
    (exit) => {
      const i = base({
        sensor: reading(22),
        lastCommand: command(),
        projector: ready((d) =>
          d?.power === "on" && d.setpointC === 22
            ? projection({ t60C: 19, minutesToBandExit: exit })
            : projection(),
        ),
      });
      expect(ids(i).includes("stronger")).toBe(exit <= 45);
    },
  );
  it("does not strengthen for a predicted excess exit", () => {
    const i = base({
      sensor: reading(22),
      lastCommand: command(),
      projector: ready(() => projection({ t60C: 25, minutesToBandExit: 20 })),
    });
    expect(ids(i)).not.toContain("stronger");
  });
  it.each([30, 30.01])(
    "turns on for a predicted need exit within 30 min (%s)",
    (exit) => {
      const i = base({
        sensor: reading(22),
        projector: ready((d) =>
          !d || d.power === "off"
            ? projection({ t60C: 19, minutesToBandExit: exit })
            : projection(),
        ),
      });
      expect(ids(i).includes("on")).toBe(exit <= 30);
    },
  );
  it.each([
    { t15C: 19.9 },
    { t30C: 24.1 },
    { t60C: 24.1 },
    { t60C: 20.1 },
    { minutesToBandExit: 55 },
    { minC: 19.9 },
    { maxC: 24.1 },
  ])("active-model paths cannot enable OFF without coast: %s", (patch) => {
    const i = base({
      sensor: reading(22),
      lastCommand: command(),
      projector: ready((d) => projection(d?.power === "off" ? patch : {})),
    });
    expect(ids(i)).not.toContain("off");
  });
  it("attaches projections relative to the same accepted keep state", () => {
    const project = vi.fn<Projector["project"]>(() => projection());
    const i = base({
      sensor: reading(22),
      lastCommand: command(),
      projector: ready(project),
    });
    const candidates = CandidateBuilder(i);
    expect(candidates.every((c) => c.projection !== null)).toBe(true);
    expect(candidates[0]!.desired).toBeNull();
    expect(
      project.mock.calls.every(
        (args) => args[1] === i.lastCommand!.desiredState,
      ),
    ).toBe(true);
  });
  it.each(["on", "stronger"] as const)(
    "falls back to sustained heuristic %s",
    (id) => {
      const i = base({
        sensor: reading(20.2),
        trend: trend(),
        lastCommand: id === "on" ? null : command(),
      });
      expect(ids(i)).toContain(id);
      expect(choose(i).candidateId).toBe(id);
      for (const patch of [
        { windowMinutes: 19 },
        { coverage: 0.79 },
        { sustainedMinutes: 4 },
        { slopeCPerMinute: 0 },
        { prediction15C: 20.1 },
        { kind: "off_response" as const },
      ]) {
        i.trend = trend(patch);
        expect(ids(i)).not.toContain(id);
      }
    },
  );
  it("does not use off_response as a substitute for an OFF projection", () => {
    const i = base({
      sensor: reading(22),
      lastCommand: command(),
      trend: trend({
        status: "calibrated",
        kind: "off_response",
        confirmedOff: true,
        horizonMinutes: 60,
        intervalC: { minC: 21, maxC: 23 },
      }),
    });
    expect(ids(i)).not.toContain("off");
  });
  it("does not bypass an available projection with a contradictory heuristic", () => {
    const i = base({
      sensor: reading(20.2),
      trend: trend(),
      projector: ready(),
    });
    expect(ids(i)).toEqual(["hold"]);
  });
  it("starts at the band-clamped energy target plus offset, ignoring old settings and model inversion", () => {
    const setpointFor = vi.fn(() => 31);
    const i = base({
      lastCommand: command(25, 180, "off"),
      projector: { ...learning, setpointFor },
    });
    expect(CandidateBuilder(i).at(-1)?.desired?.setpointC).toBe(22);
    expect(setpointFor).not.toHaveBeenCalled();
    i.steadyOffsetC = 2;
    expect(CandidateBuilder(i).at(-1)?.desired?.setpointC).toBe(23);
    i.settings.comfortBands.heat.day = { minC: 20, maxC: 21 };
    expect(CandidateBuilder(i).at(-1)?.desired?.setpointC).toBe(21);
  });
});

describe("rule policy", () => {
  it("exports the old function name as an alias and ignores candidate array order", () => {
    expect(ruleDecision).toBe(rulePolicy);
    const i = base({ lastCommand: command(), reassertNeeded: true });
    const candidates = CandidateBuilder(i).reverse();
    expect(rulePolicy(candidates, state(i)).candidateId).toBe("stronger");
  });
  it("chooses a coast OFF by rules without an active-model projection", () => {
    const i = base({
      sensor: reading(22),
      lastCommand: command(),
      coastSafeForOff: true,
    });
    expect(choose(i)).toMatchObject({
      candidateId: "off",
      reasonCode: "energy_opportunity",
    });
  });
  it.each([0.91, 0.9])("holds when savings are below 0.1 (%s)", (energy) => {
    const i = base({
      sensor: reading(22),
      lastCommand: command(22, 20),
      projector: ready((d) =>
        projection({ relativeEnergy: d?.setpointC === 21 ? energy : 1 }),
      ),
    });
    expect(choose(i).candidateId).toBe(energy > 0.9 ? "hold" : "weaker");
  });
  it("rejects cheaper unsafe projections", () => {
    const i = base({
      sensor: reading(22),
      lastCommand: command(22, 20),
      projector: ready((d) =>
        projection(
          d?.setpointC === 21 ? { t30C: 25, relativeEnergy: 0.2 } : {},
        ),
      ),
    });
    expect(ids(i)).toContain("weaker");
    expect(choose(i).candidateId).toBe("hold");
  });
  it("prioritizes a safe projection over an unsafe hold even if it costs more energy", () => {
    const i = base({
      sensor: reading(22),
      lastCommand: command(22, 20),
      projector: ready((d) =>
        d?.setpointC === 23
          ? projection({ relativeEnergy: 1.2 })
          : projection({ t60C: 19, minutesToBandExit: 20 }),
      ),
    });
    expect(choose(i)).toMatchObject({
      candidateId: "stronger",
      reasonCode: "comfort_risk",
    });
  });
  it.each([21.99, 22])(
    "without projections weakens above target +1 (%s)",
    (t) => {
      const i = base({
        sensor: reading(t),
        lastCommand: command(23),
        trend: trend({ slopeCPerMinute: 0 }),
      });
      expect(choose(i).candidateId).toBe(t < 22 ? "hold" : "weaker");
    },
  );
  it("holds without a usable nonnegative trend for energy saving", () => {
    for (const tr of [insufficient(), trend()])
      expect(
        choose(base({ sensor: reading(23), lastCommand: command(), trend: tr }))
          .candidateId,
      ).toBe("hold");
  });
  it("falls back to hold when no safe projection or heuristic move exists", () => {
    const i = base({
      sensor: reading(22),
      lastCommand: command(),
      projector: ready(() => projection({ t60C: 19, minutesToBandExit: 20 })),
    });
    expect(choose(i).candidateId).toBe("hold");
  });
});

describe("cooling mirrors heating and capability boundaries", () => {
  const cool = (patch: Partial<CandidateInput> = {}) => {
    const i = base(patch);
    i.settings.season = "cool";
    return i;
  };
  it.each([
    [29, 27, "steady", 26],
    [24.8, 27, "weaker", 28],
    [24.49, 27, "weaker", 28],
  ] as const)("mirrors observed cooling at %s", (t, setting, id, next) => {
    const i = cool({
      sensor: reading(t),
      lastCommand: command(setting, 40, "on", "cool"),
      reassertNeeded: true,
    });
    expect(CandidateBuilder(i).at(-1)).toMatchObject({
      id,
      desired: { setpointC: next },
    });
  });
  it("uses the cooling stronger bound and no_response", () => {
    const i = cool({
      sensor: reading(29),
      lastCommand: command(23, 40, "on", "cool"),
      reassertNeeded: true,
      dwellMinutes: 30,
    });
    expect(CandidateBuilder(i)[0]!.suppression?.reason).toBe("no_response");
  });
  it("mirrors predictive warming and energy-saving decreasing trends", () => {
    const i = cool({
      sensor: reading(27.8),
      lastCommand: command(27, 40, "on", "cool"),
      trend: trend({ slopeCPerMinute: 0.03, prediction15C: 28.3 }),
    });
    expect(choose(i).candidateId).toBe("stronger");
    i.sensor = reading(26);
    i.lastCommand = command(24, 180, "on", "cool");
    i.trend = trend({ slopeCPerMinute: -0.01, prediction15C: 25.8 });
    expect(choose(i).candidateId).toBe("weaker");
    i.trend.slopeCPerMinute = 0.01;
    expect(choose(i).candidateId).toBe("hold");
  });
  it("uses the upper uncertainty bound for optional cooling weakening", () => {
    const i = cool({
      sensor: reading(26),
      lastCommand: command(27, 40, "on", "cool"),
      projector: ready((d) =>
        projection({
          t15C: 26,
          t30C: 26,
          t60C: d?.setpointC === 28 ? 27.9 : 26,
        }),
      ),
    });
    expect(ids(i)).not.toContain("weaker");
  });
  it("predicts ON in cooling and targets max minus one", () => {
    const setpointFor = vi.fn(() => 26);
    const i = cool({
      sensor: reading(27.8),
      trend: trend({ slopeCPerMinute: 0.03, prediction15C: 28.3 }),
      projector: { ...learning, setpointFor },
    });
    expect(choose(i).candidateId).toBe("on");
    expect(setpointFor).not.toHaveBeenCalled();
    expect(CandidateBuilder(i).at(-1)?.desired?.setpointC).toBe(26);
  });
  it.each([
    [-5, 20],
    [45, 24],
    [2.6, 24],
  ] as const)(
    "clamps learned offset %s into the comfort band at %s",
    (raw, expected) => {
      const i = base({ steadyOffsetC: raw });
      expect(CandidateBuilder(i).at(-1)?.desired?.setpointC).toBe(expected);
    },
  );
  it("keeps one-degree adjustment steps; only steady may jump at capability bounds", () => {
    for (const season of ["heat", "cool"] as const) {
      for (const setpoint of [16, 32]) {
        const i = base({
          sensor: reading(season === "heat" ? 19 : 29),
          lastCommand: command(setpoint, 40, "on", season),
          reassertNeeded: true,
          dwellMinutes: 30,
        });
        i.settings.season = season;
        for (const c of CandidateBuilder(i)) {
          if (c.desired) {
            expect(c.desired.setpointC).toBeGreaterThanOrEqual(16);
            expect(c.desired.setpointC).toBeLessThanOrEqual(32);
            expect(Number.isInteger(c.desired.setpointC)).toBe(true);
            if (c.id !== "steady")
              expect(
                Math.abs(c.desired.setpointC - setpoint),
              ).toBeLessThanOrEqual(1);
          }
        }
      }
    }
  });
  it("rounds fractional comfort limits inward for one-degree settings", () => {
    const heat = base({ lastCommand: command(25), reassertNeeded: true });
    heat.settings.comfortBands.heat.day.maxC = 23.5;
    expect(ids(heat)).not.toContain("stronger");
    heat.sensor = reading(24);
    heat.lastCommand = command(19);
    heat.settings.comfortBands.heat.day.minC = 20.5;
    expect(ids(heat)).toEqual(["hold"]);
    const cooling = cool({
      sensor: reading(29),
      lastCommand: command(24, 40, "on", "cool"),
      reassertNeeded: true,
    });
    cooling.settings.comfortBands.cool.day.minC = 25.5;
    expect(ids(cooling)).not.toContain("stronger");
  });
  it("uses the sleep band explicitly supplied by the integration lane", () => {
    const i = base({ sensor: reading(23.5), lastCommand: command() });
    expect(comfortRequired(CandidateBuilder(i))).toBe(false);
    i.isSleep = true;
    expect(CandidateBuilder(i).at(-1)).toMatchObject({
      id: "weaker",
      basis: "excess",
    });
  });
});

it("active-model holdout cannot authorize OFF without coast", () => {
  const params = {
    leakPerMinute: 0,
    gainCPerMinute: -0.02,
    heat: { kPerMinute: 0.01, offsetC: 0 },
    cool: null,
  };
  let indoorC = 24;
  const samples = Array.from({ length: 300 }, (_, i): ThermalSample => {
    const off = i < 24;
    const sample: ThermalSample = {
      at: BASE - 3 * MINUTE + i * 5 * MINUTE,
      indoorC,
      outdoorC: 5,
      power: off ? "off" : "on",
      mode: off ? null : "heat",
      setpointC: off ? null : 24,
      minutesSinceCommand: 20 + 5 * (off ? i : i - 24),
    };
    indoorC += off ? -0.1 - 0.872 / 12 : 5 * (-0.02 + 0.01 * (24 - indoorC));
    return sample;
  });
  const { metrics, readyModes } = validate(params, samples);
  expect(readyModes).toEqual(["heat"]);
  expect(metrics.byState.heat.p90At60C).toBeCloseTo(0);
  expect(metrics.byState.off.p90At60C).toBeCloseTo(0.872);
  expect(metrics.p90At60C).toBeCloseTo(0.872);
  const projector = createProjector(
    {
      version: "thermal_v1",
      trainedAt: iso(BASE),
      status: "ready",
      readyModes,
      metrics,
      params,
    },
    { indoorC: 21.214, outdoorAt: () => 5, band: { minC: 20, maxC: 24 } },
  );
  const lastCommand = command(24);
  const keep = lastCommand.desiredState;
  const off = projector.project({ ...keep, power: "off" }, keep)!;
  expect(off.minC).toBeCloseTo(20.014);
  expect(off.uncertaintyC).toBeCloseTo(0.872);
  expect(projector.project(null, keep)?.uncertaintyC).toBeCloseTo(0.2);
  expect(
    ids(base({ lastCommand, sensor: reading(21.214), projector })),
  ).not.toContain("off");
});

it("offers only observed recovery while the last acceptance is uncertain", () => {
  const i = base({
    lastCommand: command(),
    uncertain: true,
    projector: ready(),
    sensor: reading(22),
  });
  expect(ids(i)).toEqual(["hold"]);
  i.sensor = reading(19);
  expect(ids(i)).toEqual(["hold", "on"]);
  i.sensor = reading(24.1);
  expect(ids(i)).toEqual(["hold"]);
});

it.each([learning, ready()])(
  "permits excess steady adjustment immediately after recovery with a $status model",
  (projector) => {
    const i = base({
      lastCommand: command(25, 20),
      sensor: reading(25),
      projector,
    });
    expect(CandidateBuilder(i).at(-1)).toMatchObject({
      id: "steady",
      basis: "excess",
      desired: { setpointC: 22 },
    });
  },
);

it("does not offer learning-mode weakening to AI below target + 1 or on a falling trend", () => {
  for (const [t, slope] of [
    [21.9, 0],
    [22, -0.01],
  ] as const)
    expect(
      ids(
        base({
          lastCommand: command(),
          sensor: reading(t),
          trend: trend({ slopeCPerMinute: slope }),
        }),
      ),
    ).toEqual(["hold"]);
});

it("accepts a reading stamped a few ms ahead by the Gateway clock", () => {
  const i = base({ sensor: reading(22, BASE + 200) });
  expect(CandidateBuilder(i)[0]!.suppression).toBeUndefined();
});

it("moves directly to steady on observed need or excess, including multi-degree changes", () => {
  expect(
    CandidateBuilder(
      base({ lastCommand: command(16), sensor: reading(19) }),
    ).at(-1),
  ).toMatchObject({ id: "steady", basis: "need", desired: { setpointC: 22 } });
  expect(
    CandidateBuilder(
      base({ lastCommand: command(30), sensor: reading(25) }),
    ).at(-1),
  ).toMatchObject({
    id: "steady",
    basis: "excess",
    desired: { setpointC: 22 },
  });
});

it.each([119.99, 120])(
  "prevents excess OFF within two hours of automatic ON (%s)",
  (minutes) => {
    const i = base({
      lastCommand: command(20),
      sensor: reading(25),
      powerChangedAt: BASE - minutes * MINUTE,
    });
    expect(ids(i).includes("off")).toBe(minutes >= 120);
  },
);
it.each([
  [19.6, 59.99, false],
  [19.6, 60, true],
  [19.5, 20, false],
  [19.49, 19.99, false],
  [19.49, 20, true],
] as const)(
  "automatic OFF recovery at %s C and %s minutes: %s",
  (temperature, age, allowed) => {
    expect(
      ids(
        base({
          sensor: reading(temperature),
          lastCommand: command(25, age, "off"),
        }),
      ).includes("on"),
    ).toBe(allowed);
  },
);
it.each([29.99, 30])("excess weakening waits thirty minutes (%s)", (age) => {
  expect(
    ids(base({ sensor: reading(25), lastCommand: command(22, age) })).includes(
      "weaker",
    ),
  ).toBe(age >= 30);
});
it("does not stop during sleep without a safe coast estimate", () => {
  const i = base({
    sensor: reading(25),
    isSleep: true,
    lastCommand: command(20, 180),
    projector: ready(),
  });
  expect(ids(i)).not.toContain("off");
  expect(CandidateBuilder(i)[0]!.suppression?.reason).toBe("sleep_off");
  i.sensor = reading(22);
  expect(ids(i)).not.toContain("off");
});
it("band steady bypasses AI/optional quotas, respects manual two hours and the send interval", () => {
  const i = base({
    sensor: reading(21),
    lastCommand: command(25, 15),
    isSleep: true,
    bandChanged: true,
    sleepOptionalCommandsLastHour: 1,
    commandsLastHour: 3,
    lastOptionalAt: BASE - MINUTE,
  });
  const candidates = CandidateBuilder(i);
  expect(candidates.at(-1)).toMatchObject({
    id: "steady",
    basis: "band",
    desired: { setpointC: 22 },
  });
  expect(rulesOnly(candidates)).toBe(true);
  expect(choose(i).candidateId).toBe("steady");
  i.lastManualAt = BASE - 119 * MINUTE;
  expect(ids(i)).toEqual(["hold"]);
  i.lastManualAt = BASE - 120 * MINUTE;
  expect(ids(i)).toContain("steady");
  i.lastCommand = command(25, 14.99);
  expect(ids(i)).toEqual(["hold"]);
  i.lastCommand = command(25, 180, "off");
  i.sensor = reading(20.2);
  i.trend = trend();
  expect(ids(i)).toEqual(["hold"]);
});
it("manual quiet time blocks optional operations but not observed need/excess", () => {
  const i = base({
    sensor: reading(23),
    lastCommand: command(25),
    lastManualAt: BASE - MINUTE,
    trend: trend({ slopeCPerMinute: 0 }),
  });
  expect(ids(i)).toEqual(["hold"]);
  i.sensor = reading(25);
  expect(ids(i)).toContain("steady");
  i.sensor = reading(19);
  i.lastCommand = command(16);
  expect(ids(i)).toContain("steady");
});
it("coast OFF bypasses AI and ignores active-model readiness and holdout", () => {
  const i = base({
    sensor: reading(22),
    lastCommand: command(22, 180),
    coastSafeForOff: true,
  });
  expect(ids(i)).toEqual(["hold", "off"]);
  expect(rulesOnly(CandidateBuilder(i))).toBe(true);
  expect(choose(i).candidateId).toBe("off");
  i.coastSafeForOff = false;
  i.projector = ready(() => projection());
  expect(ids(i)).not.toContain("off");
});
it("sleep excess OFF requires coast safety and an unused night", () => {
  const i = base({
    sensor: reading(25),
    lastCommand: command(20, 180),
    isSleep: true,
  });
  expect(ids(i)).not.toContain("off");
  i.coastSafeForOff = true;
  expect(ids(i)).toContain("off");
  i.sleepOffUsed = true;
  expect(ids(i)).not.toContain("off");
});

it("permits an AI candidate from steady estimates with null projection and no trend yet", () => {
  const i = base({ sensor: reading(23), lastCommand: command(24) });
  expect(CandidateBuilder(i).at(-1)).toMatchObject({
    id: "weaker",
    projection: null,
    expectedSteadyC: 22,
  });
  // No observed trend: deterministic fallback still holds.
  expect(choose(i).candidateId).toBe("hold");
});
it.each([
  { minC: 10, maxC: 12 },
  { minC: 20.2, maxC: 20.8 },
])("holds when the band has no supported integer setting: %s", (band) => {
  const i = base();
  i.settings.comfortBands.heat.day = band;
  expect(ids(i)).toEqual(["hold"]);
  expect(CandidateBuilder(i)[0]!.suppression?.reason).toBe("setpoint_limit");
});

it("keeps every automatic sleep candidate inside its band for all device settings", () => {
  for (const season of ["heat", "cool"] as const) {
    for (const [minC, maxC] of [
      [18, 22],
      [26, 30],
      [20.5, 23.5],
      [16, 32],
    ] as const) {
      for (let setpoint = 16; setpoint <= 32; setpoint++) {
        for (const temperature of [minC - 1, minC, minC + 1, maxC, maxC + 1]) {
          const i = base({
            isSleep: true,
            sensor: reading(temperature),
            dwellMinutes: 60,
            lastCommand: command(setpoint, 180, "on", season),
            reassertNeeded: true,
            projector: ready(),
          });
          i.settings.season = season;
          i.settings.comfortBands[season].sleep = { minC, maxC };
          const candidates = CandidateBuilder(i);
          for (const candidate of candidates) {
            if (!candidate.desired) continue;
            expect(candidate.desired.power).toBe("on");
            expect(candidate.desired.setpointC).toBeGreaterThanOrEqual(minC);
            expect(candidate.desired.setpointC).toBeLessThanOrEqual(maxC);
          }
          if (setpoint < minC || setpoint > maxC) {
            expect(candidates.map((c) => c.id)).toEqual(["hold", "steady"]);
            expect(candidates[1]?.basis).toBe("band");
            expect(rulesOnly(candidates)).toBe(true);
          }
        }
      }
    }
  }
});

it.each(["heat", "cool"] as const)(
  "reasserts %s at the daytime bound only after 60 minutes of stalled recovery",
  (season) => {
    const limit = season === "heat" ? 25 : 24;
    for (const age of [59, 60]) {
      const i = base({
        sensor: reading(season === "heat" ? 19 : 29),
        lastCommand: command(limit, age, "on", season),
        dwellMinutes: 60,
        reassertNeeded: true,
      });
      i.settings.season = season;
      expect(ids(i)).toEqual(age === 59 ? ["hold"] : ["hold", "on"]);
      expect(CandidateBuilder(i).at(-1)?.suppression?.reason).toBe(
        "no_response",
      );
      i.reassertNeeded = false;
      expect(ids(i)).toEqual(["hold"]);
    }
  },
);
