import type { Integration, Settings } from "../../src/types.ts";
import { checkCompany, hiringLine, type Options } from "./boards.ts";

export { checkCompany, hiringLine } from "./boards.ts";

export function optionsFrom(s: Settings): Options {
  return {
    minIntervalMs: Number(s.min_interval_ms ?? 1000),
    missTtlDays: Number(s.miss_ttl_days ?? 30),
    hitTtlHours: Number(s.hit_ttl_hours ?? 20),
    maxSlugs: Number(s.max_slugs ?? 4),
  };
}

const integration: Integration = {
  actions: {
    /** { company, website? } -> boards found, flagged engineering posts and a plain `line` such as "hiring 2 software engineers". */
    async check(input, settings) {
      const company = String(input.company ?? "").trim();
      if (!company) throw new Error("check needs { company }");
      const website = typeof input.website === "string" && input.website ? input.website : undefined;
      const c = await checkCompany(company, website, optionsFrom(settings));
      return { ...c, line: hiringLine(c) };
    },
  },
};
export default integration;
