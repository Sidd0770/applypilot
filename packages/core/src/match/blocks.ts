import type { Profile, Proposal } from "@applypilot/shared";

const GROUP_NAMES = { experience: ["job", "jobs"], education: ["school", "schools"], projects: ["project", "projects"] } as const;
type Group = keyof typeof GROUP_NAMES;

/**
 * Repeated blocks (Workday "Work Experience 1, 2…"): when the profile has more entries than the page
 * has blocks, say so. ApplyPilot never clicks page buttons, so the user adds the blocks ("Add Another")
 * and fills again; the existing blocks keep their values.
 */
export function repeatBlockWarnings(proposals: Proposal[], profile: Profile): string[] {
  const onPage = new Map<Group, Set<number>>();
  for (const p of proposals) {
    const key = p.source?.kind === "profile" ? p.source.key : "";
    const m = /^(experience|education|projects)\.(\d+)\./.exec(key);
    if (!m) continue;
    const g = m[1] as Group;
    if (!onPage.has(g)) onPage.set(g, new Set());
    onPage.get(g)!.add(Number(m[2]));
  }
  const out: string[] = [];
  for (const [g, idx] of onPage) {
    const have = profile[g].length;
    const shown = idx.size;
    if (have > shown) {
      const [one, many] = GROUP_NAMES[g];
      out.push(
        `Your profile has ${have} ${have === 1 ? one : many} but this page has room for ${shown}. ApplyPilot never clicks page buttons: use the page's "Add Another" button, then fill again.`,
      );
    }
  }
  return out;
}
