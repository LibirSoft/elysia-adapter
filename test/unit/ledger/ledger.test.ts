import { describe, expect, it } from 'bun:test';
import { compareLedger, parseJunit, type AreaLedger, type Ledger, type RedEntry } from '../../support/ledger';

const report = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="5">
  <testsuite name="test/conformance.test.ts" file="test/conformance.test.ts" tests="5">
    <testsuite name="routing" tests="3">
      <testcase name="[P1.routing.001] a GET route answers &quot;ok&quot; &amp; more" classname="routing" time="0.012" />
      <testcase name="[P1.routing.002] a POST route answers" classname="routing" time="0.5">
        <failure type="AssertionError" message="expect(received).toBe(expected)">AssertionError</failure>
      </testcase>
      <testcase name="[P1.routing.003] a broken route" classname="routing" time="0.002">
        <error type="TypeError" message="boom">TypeError: boom</error>
      </testcase>
    </testsuite>
    <testsuite name="smoke" tests="2">
      <testcase name="[P1.smoke.001] a neutral controller answers 200" classname="smoke" time="0.001" />
      <testcase name="[P1.smoke.002] a zod legacy validator rejects [cap:optional.zodValidator]" classname="smoke" time="0">
        <skipped />
      </testcase>
    </testsuite>
  </testsuite>
</testsuites>
`;

const red = (overrides: Partial<RedEntry> = {}): RedEntry => ({
  class: 'ELYSIA-LIMIT',
  level: 'E1',
  reason: 'Elysia keeps %2F encoded',
  evidence: 'test/unit/elysia/params.test.ts',
  finding: 'SE-routing-01',
  symptom: 'assertion',
  ...overrides,
});

const area = (overrides: Partial<AreaLedger> = {}): AreaLedger => ({
  pass: [],
  skip: {},
  red: {},
  pending: {},
  ...overrides,
});

const baseLedger = (): Ledger => ({
  meta: {
    phase: 'building',
    suite: '5b8f2a1',
    tarballSha256: 'abc',
    registered: 5,
    versions: {},
    flags: { 'optional.zodValidator': 'legacy dialect is TypeBox' },
  },
  areas: {
    routing: area({
      pass: ['P1.routing.001'],
      red: { 'P1.routing.002': red() },
      pending: { 'P1.routing.003': 'WP-04' },
    }),
    smoke: area({ pass: ['P1.smoke.001'], skip: { 'P1.smoke.002': 'optional.zodValidator' } }),
  },
});

const exists = () => true;

const compare = (ledger: Ledger, xml = report) => compareLedger(parseJunit(xml), ledger, { evidenceExists: exists });

describe('parseJunit', () => {
  it('reads every scenario with its outcome, title and time', () => {
    const cases = parseJunit(report);

    expect(cases.map((c) => [c.id, c.outcome])).toEqual([
      ['P1.routing.001', 'pass'],
      ['P1.routing.002', 'fail'],
      ['P1.routing.003', 'fail'],
      ['P1.smoke.001', 'pass'],
      ['P1.smoke.002', 'skip'],
    ]);
    expect(cases[0].title).toBe('[P1.routing.001] a GET route answers "ok" & more');
    expect(cases[1].time).toBe(0.5);
  });

  it('reads ids with a generated suffix', () => {
    const cases = parseJunit('<testcase name="[P1.exceptions.033.null] a thrown null" time="0.1" />');

    expect(cases[0].id).toBe('P1.exceptions.033.null');
  });
});

describe('compareLedger', () => {
  it('accepts a ledger that matches the report', () => {
    expect(compare(baseLedger()).errors).toEqual([]);
  });

  it('reports a regression: a pass id that did not pass', () => {
    const ledger = baseLedger();
    ledger.areas.routing.pass.push('P1.routing.002');
    delete ledger.areas.routing.red['P1.routing.002'];

    expect(compare(ledger).errors).toContainEqual(expect.stringContaining('regression: P1.routing.002'));
  });

  it('reports a red that turned green', () => {
    const ledger = baseLedger();
    ledger.areas.routing.pass = [];
    ledger.areas.routing.red['P1.routing.001'] = red();

    expect(compare(ledger).errors).toContainEqual(expect.stringContaining('red passed: P1.routing.001'));
  });

  it('reports a red that was skipped', () => {
    const ledger = baseLedger();
    ledger.areas.smoke.skip = {};
    ledger.areas.smoke.red['P1.smoke.002'] = red();

    expect(compare(ledger).errors).toContainEqual(expect.stringContaining('red skipped: P1.smoke.002'));
  });

  it('reports a registered id that no list holds', () => {
    const ledger = baseLedger();
    ledger.areas.routing.pending = {};

    expect(compare(ledger).errors).toContainEqual(expect.stringContaining('unlisted: P1.routing.003'));
  });

  it('reports an id listed twice', () => {
    const ledger = baseLedger();
    ledger.areas.routing.pending['P1.routing.001'] = 'WP-04';

    expect(compare(ledger).errors).toContainEqual(expect.stringContaining('listed more than once: P1.routing.001'));
  });

  it('reports a listed id that is not registered', () => {
    const ledger = baseLedger();
    ledger.areas.routing.pass.push('P1.routing.099');

    expect(compare(ledger).errors).toContainEqual(expect.stringContaining('not registered: P1.routing.099'));
  });

  it('reports an id filed under the wrong area', () => {
    const ledger = baseLedger();
    ledger.areas.routing.pass = [];
    ledger.areas.smoke.pass.push('P1.routing.001');

    expect(compare(ledger).errors).toContainEqual(expect.stringContaining('wrong area: P1.routing.001'));
  });

  it('reports a red entry with a missing or invalid field', () => {
    const ledger = baseLedger();
    ledger.areas.routing.red['P1.routing.002'] = red({ finding: '', class: 'WHATEVER' as RedEntry['class'] });

    const errors = compare(ledger).errors;

    expect(errors).toContainEqual(expect.stringContaining('P1.routing.002: red entry lacks finding'));
    expect(errors).toContainEqual(expect.stringContaining('P1.routing.002: red entry has an invalid class'));
  });

  it('reports a red entry whose evidence file does not exist', () => {
    const errors = compareLedger(parseJunit(report), baseLedger(), { evidenceExists: () => false }).errors;

    expect(errors).toContainEqual(expect.stringContaining('P1.routing.002: evidence file missing'));
  });

  it('reports a pending entry in phase final', () => {
    const ledger = baseLedger();
    ledger.meta.phase = 'final';

    expect(compare(ledger).errors).toContainEqual(expect.stringContaining('pending in phase final: P1.routing.003'));
  });

  it('reports a wrong registered count', () => {
    const ledger = baseLedger();
    ledger.meta.registered = 6;

    expect(compare(ledger).errors).toContainEqual(expect.stringContaining('registered count: report 5, ledger 6'));
  });

  it('reports a skip id that ran', () => {
    const ledger = baseLedger();
    ledger.areas.smoke.pass = [];
    ledger.areas.smoke.skip['P1.smoke.001'] = 'optional.zodValidator';

    expect(compare(ledger).errors).toContainEqual(expect.stringContaining('skip did not skip: P1.smoke.001'));
  });

  it('reports a skip whose title lacks the recorded flag', () => {
    const ledger = baseLedger();
    ledger.areas.smoke.skip['P1.smoke.002'] = 'optional.unixSocket';
    ledger.meta.flags['optional.unixSocket'] = 'reason';

    expect(compare(ledger).errors).toContainEqual(
      expect.stringContaining('skip title lacks [cap:optional.unixSocket]: P1.smoke.002'),
    );
  });

  it('reports a skip flag without a reason in meta.flags', () => {
    const ledger = baseLedger();
    ledger.meta.flags = {};

    expect(compare(ledger).errors).toContainEqual(expect.stringContaining('no reason for flag optional.zodValidator'));
  });

  it('reports a report that carries the same id twice', () => {
    const doubled = report.replace(
      '<testcase name="[P1.smoke.001]',
      '<testcase name="[P1.smoke.001] again" time="0" />\n<testcase name="[P1.smoke.001]',
    );

    expect(compare(baseLedger(), doubled).errors).toContainEqual(
      expect.stringContaining('duplicate in report: P1.smoke.001'),
    );
  });

  it('lists pending ids that now pass without failing, and the slowest scenarios', () => {
    const ledger = baseLedger();
    ledger.areas.routing.pass = [];
    ledger.areas.routing.pending['P1.routing.001'] = 'WP-03';

    const result = compare(ledger);

    expect(result.errors).toEqual([]);
    expect(result.pendingPassing).toEqual(['P1.routing.001']);
    expect(result.slowest[0].id).toBe('P1.routing.002');
  });
});
