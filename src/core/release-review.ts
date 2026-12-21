import { evaluateRegressionPolicy } from './policy.js';
import type { MachineReportV1 } from './reports.js';

import type { LabRun } from './lab-types.js';
import type { ReportComparison } from './inspector.js';

// A green recommendation is scoped to this exact test. Never infer release
// safety from two equivalent failures, a partial report or missing inputs.
export function releaseRecommendation(base: LabRun, candidate: LabRun, comparison: ReportComparison) {
  if (!comparison.comparability.controlled)
    return { status: 'blocked', message: 'Repeat with identical inputs. The comparison is uncontrolled.' };
  if (candidate.state !== 'passed' || candidate.cleanup !== 'Complete')
    return { status: 'hold', message: 'Resolve candidate execution or cleanup failures before release.' };
  if (base.state !== 'passed' || base.cleanup !== 'Complete')
    return { status: 'blocked', message: 'Choose a passing baseline with complete cleanup.' };
  if (!comparison.verdict.matched)
    return { status: 'review', message: 'Review changed behavior and approve or fix the first divergence.' };
  if (comparison.verdict.evidenceGaps.length || [base, candidate].some((run) =>
    !run.entries.length || run.entries.some((step) => step.skipped || step.pending)))
    return { status: 'blocked', message: 'Repeat with complete evidence for every step.' };
  return { status: 'pass', message: 'No regression detected for this scenario. Review the remaining release checks.' };
}

// Browser release checks only compare complete, server-owned reports. The
// broader policy evaluator can also compare manually exported report pairs.
export function reviewSuiteBuild(base: MachineReportV1, candidate: MachineReportV1, pin: { alias: string; sha256: string }) {
  const policy = evaluateRegressionPolicy(base, candidate, undefined, { versionComparison: true });
  const blocked = (message: string) => ({ status: 'blocked', message, policy });
  if (!base.suite?.hash || base.suite.hash !== candidate.suite?.hash ||
      !base.cases.length || base.cases.length !== candidate.cases.length || base.verdict !== 'passed')
    return blocked('Choose a passing baseline for the same suite revision and all its cases.');
  if (candidate.verdict !== 'passed')
    return { status: 'hold', message: 'Resolve failed or incomplete candidate cases before release.', policy };
  for (const item of candidate.cases) {
    const baseline = base.cases.find((c) => c.key === item.key);
    const a = baseline?.report;
    const b = item.report;
    if (baseline?.state !== 'passed' || item.state !== 'passed' || !a || !b ||
        [a, b].some(run => !run.entries.length || run.entries.some(entry => entry.pending || entry.skipped) ||
          run.cleanup !== 'Complete' || run.state !== 'passed' || !run.initialClock ||
          run.stateMode !== 'captured-observations' || run.transport?.upstreamAttempts !== 0 ||
          run.transport.misses || run.transport.denied) ||
        !a.origin?.fixtureHash || a.origin.fixtureHash !== b.origin?.fixtureHash)
      return blocked(item.key + ' needs complete offline runs on the same baseline capture.');
    const original = a.deployments?.find(dep => dep.alias === pin.alias);
    const replacement = b.deployments?.find(dep => dep.alias === pin.alias);
    if (!original?.artifactSha256 || original.artifactSha256 === pin.sha256 ||
        replacement?.artifactSha256 !== pin.sha256 || a.deployments?.length !== b.deployments?.length ||
        a.deployments?.some(dep => {
          const next = b.deployments?.find(other => dep.alias === other.alias);
          return !next || next.contract !== dep.contract || !dep.verifiedCodeSha256 || !next.verifiedCodeSha256 ||
            (dep.alias !== pin.alias && (dep.artifactSha256 !== next.artifactSha256 ||
              dep.verifiedCodeSha256 !== next.verifiedCodeSha256));
        }))
      return blocked(item.key + ' needs verified deployment identities and a change to only ' + pin.alias + '.');
  }
  if (policy.unevaluable.length) return blocked('Resolve missing or conflicting evidence before release.');
  if (policy.verdict !== 'pass')
    return { status: 'review', message: 'Review behavior changes in the listed steps before release.', policy };
  return { status: 'pass', message: 'All cases passed the default behavior checks. Resource budgets require a separate policy.', policy };
}
