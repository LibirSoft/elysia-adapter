import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Outcome = 'pass' | 'fail' | 'skip';

export interface ReportCase {
  id: string;
  title: string;
  outcome: Outcome;
  time: number;
}

export const RED_CLASSES = ['ELYSIA-LIMIT', 'OVERSPEC', 'SUITE-BUG'] as const;
export const SYMPTOMS = ['assertion', 'wrong-assertion', 'cascade', 'timeout', 'crash'] as const;

export interface RedEntry {
  class: (typeof RED_CLASSES)[number];
  level: string;
  reason: string;
  evidence: string;
  finding: string;
  symptom: (typeof SYMPTOMS)[number];
}

export interface AreaLedger {
  pass: string[];
  skip: Record<string, string>;
  red: Record<string, RedEntry>;
  pending: Record<string, string>;
}

export interface LedgerMeta {
  phase: 'building' | 'final';
  suite: string;
  tarballSha256: string;
  registered: number;
  versions: Record<string, string>;
  flags: Record<string, string>;
}

export interface Ledger {
  meta: LedgerMeta;
  areas: Record<string, AreaLedger>;
}

export interface CompareResult {
  errors: string[];
  pendingPassing: string[];
  slowest: ReportCase[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function unescapeXml(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (match, entity: string) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(parseInt(entity.slice(2), 16));
    if (entity.startsWith('#')) return String.fromCodePoint(parseInt(entity.slice(1), 10));

    return ENTITIES[entity] ?? match;
  });
}

function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);

  return match ? unescapeXml(match[1]) : undefined;
}

export function parseJunit(xml: string): ReportCase[] {
  const cases: ReportCase[] = [];
  const testcase = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;

  for (const match of xml.matchAll(testcase)) {
    const title = attribute(match[1], 'name') ?? '';
    const id = /^\[(P\d+\.[^\]\s]+)\]/.exec(title)?.[1];

    if (!id) continue;

    const body = match[3] ?? '';
    const outcome: Outcome = /<(failure|error)\b/.test(body) ? 'fail' : /<skipped\b/.test(body) ? 'skip' : 'pass';

    cases.push({ id, title, outcome, time: Number(attribute(match[1], 'time') ?? 0) });
  }

  return cases;
}

export function loadLedger(dir: string): Ledger {
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as LedgerMeta;
  const areas: Record<string, AreaLedger> = {};

  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith('.json') || file === 'meta.json') continue;

    const raw = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Partial<AreaLedger>;

    areas[file.slice(0, -'.json'.length)] = {
      pass: raw.pass ?? [],
      skip: raw.skip ?? {},
      red: raw.red ?? {},
      pending: raw.pending ?? {},
    };
  }

  return { meta, areas };
}

export function evidenceExistsIn(root: string): (path: string) => boolean {
  return (path) => existsSync(join(root, path));
}

const areaOf = (id: string): string => id.split('.')[1];

export function compareLedger(
  cases: ReportCase[],
  ledger: Ledger,
  options: { evidenceExists: (path: string) => boolean },
): CompareResult {
  const errors: string[] = [];
  const byId = new Map<string, ReportCase>();

  for (const scenario of cases) {
    if (byId.has(scenario.id)) errors.push(`duplicate in report: ${scenario.id}`);
    byId.set(scenario.id, scenario);
  }

  if (byId.size !== ledger.meta.registered) {
    errors.push(`registered count: report ${byId.size}, ledger ${ledger.meta.registered}`);
  }

  const listed = new Map<string, number>();
  const pendingPassing: string[] = [];

  const visit = (areaName: string, id: string): ReportCase | undefined => {
    listed.set(id, (listed.get(id) ?? 0) + 1);

    if (areaOf(id) !== areaName) errors.push(`wrong area: ${id} is listed in ${areaName}.json`);

    const scenario = byId.get(id);

    if (!scenario) errors.push(`not registered: ${id} (${areaName}.json)`);

    return scenario;
  };

  for (const [areaName, area] of Object.entries(ledger.areas)) {
    for (const id of area.pass) {
      const scenario = visit(areaName, id);

      if (scenario && scenario.outcome !== 'pass')
        errors.push(`regression: ${id} is pass in the ledger, ${scenario.outcome} in the run`);
    }

    for (const [id, flag] of Object.entries(area.skip)) {
      const scenario = visit(areaName, id);

      if (!(flag in ledger.meta.flags)) errors.push(`no reason for flag ${flag} in meta.json (${id})`);
      if (!scenario) continue;
      if (scenario.outcome !== 'skip') errors.push(`skip did not skip: ${id} (${scenario.outcome})`);
      else if (!scenario.title.includes(`[cap:${flag}]`)) errors.push(`skip title lacks [cap:${flag}]: ${id}`);
    }

    for (const [id, entry] of Object.entries(area.red)) {
      const scenario = visit(areaName, id);

      if (scenario?.outcome === 'pass') errors.push(`red passed: ${id}`);
      if (scenario?.outcome === 'skip') errors.push(`red skipped: ${id}`);

      for (const field of ['class', 'level', 'reason', 'evidence', 'finding', 'symptom'] as const) {
        if (!entry?.[field]) errors.push(`${id}: red entry lacks ${field}`);
      }

      if (entry?.class && !RED_CLASSES.includes(entry.class)) errors.push(`${id}: red entry has an invalid class`);
      if (entry?.symptom && !SYMPTOMS.includes(entry.symptom)) errors.push(`${id}: red entry has an invalid symptom`);
      if (entry?.evidence && !options.evidenceExists(entry.evidence)) {
        errors.push(`${id}: evidence file missing (${entry.evidence})`);
      }
    }

    for (const id of Object.keys(area.pending)) {
      const scenario = visit(areaName, id);

      if (ledger.meta.phase === 'final') errors.push(`pending in phase final: ${id}`);
      if (scenario?.outcome === 'pass') pendingPassing.push(id);
    }
  }

  for (const [id, count] of listed) {
    if (count > 1) errors.push(`listed more than once: ${id}`);
  }

  for (const id of byId.keys()) {
    if (!listed.has(id)) errors.push(`unlisted: ${id}`);
  }

  const slowest = [...byId.values()].sort((a, b) => b.time - a.time).slice(0, 5);

  return { errors, pendingPassing, slowest };
}
