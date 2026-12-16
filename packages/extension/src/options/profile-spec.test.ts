import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ProfileSchema } from "@applypilot/shared";
import { clean, formatAuthorized, parseAuthorized, SECTIONS, setIn, type Spec } from "./profile-spec";

const persona = JSON.parse(readFileSync(new URL("../../../../fixtures/profiles/test-persona.json", import.meta.url), "utf8"));

/** Just enough of zod 4's runtime schema shape (`schema.def`) to walk it; avoids a zod dependency here. */
interface ZodLike {
  def: { type: string; innerType?: ZodLike; element?: ZodLike; shape?: Record<string, ZodLike> };
}
declare namespace z {
  type ZodType = ZodLike;
}

/** Unwrap optional/default/array wrappers to reach an object schema's shape. */
function shapeOf(schema: z.ZodType): Record<string, z.ZodType> | null {
  let s: z.ZodType = schema;
  for (let i = 0; i < 6; i++) {
    const def = s.def;
    if (def.type === "object") return def.shape!;
    if (def.innerType) s = def.innerType;
    else if (def.element) s = def.element;
    else return null;
  }
  return null;
}

function checkSpec(specs: Record<string, Spec>, schema: Record<string, z.ZodType>, path: string, missing: string[]) {
  for (const [k, spec] of Object.entries(specs)) {
    const child = schema[k];
    if (!child) {
      missing.push(`${path}${k}`);
      continue;
    }
    const nested = spec.k === "group" ? spec.fields : spec.k === "items" ? spec.item : null;
    if (nested) {
      const shape = shapeOf(child);
      if (!shape) missing.push(`${path}${k} (not an object)`);
      else checkSpec(nested, shape, `${path}${k}.`, missing);
    }
  }
}

describe("profile editor spec", () => {
  it("every editor field exists in ProfileSchema (no drift)", () => {
    const missing: string[] = [];
    for (const s of SECTIONS) checkSpec(s.spec, ProfileSchema.shape as unknown as Record<string, z.ZodType>, "", missing);
    expect(missing).toEqual([]);
  });

  it("covers every editable top-level profile section", () => {
    const covered = new Set(SECTIONS.flatMap((s) => Object.keys(s.spec)));
    const notEdited = Object.keys(ProfileSchema.shape).filter((k) => !covered.has(k));
    expect(notEdited).toEqual(["documents"]); // managed through uploads
  });

  it("clean() turns form state into a profile the schema accepts", () => {
    let p = structuredClone(persona);
    p = setIn(p, ["identity", "preferredName"], "  ");
    p = setIn(p, ["experience", 0, "location"], "");
    p = setIn(p, ["preferences", "willingToRelocate"], undefined);
    p = setIn(p, ["projects"], [...p.projects, { name: "", bullets: [] }]);
    p = setIn(p, ["education", 0, "honors"], ["Dean's List", ""]);
    const out = clean(p) as typeof persona;
    expect(out.identity.preferredName).toBeUndefined();
    expect(out.experience[0].location).toBeUndefined();
    expect(out.education[0].honors).toEqual(["Dean's List"]);
    expect(() => ProfileSchema.parse(out)).not.toThrow();
  });

  it("setIn copies instead of mutating", () => {
    const a = { x: [{ y: 1 }] };
    const b = setIn(a, ["x", 0, "y"], 2);
    expect(a.x[0]!.y).toBe(1);
    expect(b).toEqual({ x: [{ y: 2 }] });
  });

  it("round-trips work authorization lines", () => {
    expect(parseAuthorized("United States: yes\nCanada - no\nnonsense")).toEqual({ "United States": true, Canada: false });
    expect(formatAuthorized({ "United States": true })).toBe("United States: yes");
  });
});
