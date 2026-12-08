import { MAX_TEXT_BYTES, readVerifiedSync, sha256 } from './paths.mjs';

// A registered receipt is locally recorded evidence. Its digest binds the
// selected bytes, while the adapter's guard fields say what the run reported.
export function describeProviderRun(entry, workspace) {
  let state = 'completed';
  let errors = [];
  let evidence = null;
  try {
    const { data } = readVerifiedSync([workspace.root], entry.file, {
      exact: entry.file, singleLink: true, maxBytes: MAX_TEXT_BYTES
    });
    if (sha256(data) !== entry.sha256) throw Error('Receipt digest differs.');
    const doc = JSON.parse(data.toString('utf8'));
    if (doc?.agent !== 'antigravity' || doc.transport !== 'acp' || doc.stopReason !== 'end_turn'
      || doc.profile !== 'review' || doc.evidence?.guardVerified !== true || !Array.isArray(doc.evidence.calls)
      || !doc.evidence.calls.some(call => call?.tool === 'read_file' && call.ok === true)) {
      throw Error('Guard evidence is missing.');
    }
    evidence = 'guarded-review-receipt';
  } catch (error) {
    state = error.code === 'artifact_missing' ? 'unavailable' : 'unreadable';
    errors = [state === 'unavailable' ? 'The registered Antigravity receipt is missing.'
      : 'The registered Antigravity receipt could not be verified against its digest and guard evidence.'];
  }
  const reason = 'This is a registered provider review receipt.';
  return {
    id: entry.id, label: entry.label, kind: 'provider-review', origin: 'observed', from: null,
    workspaceId: workspace.id, workspace: workspace.label, phase: entry.phase, task: entry.task ?? null,
    round: entry.round ?? null, parentRunId: entry.parentRunId ?? null, provider: entry.provider, transport: 'acp',
    owned: false, state, errors, routeEvidence: evidence, failureKind: null, mode: null, toolProfile: evidence ? 'review' : null,
    requestedModel: null, reportedModel: null, attestedModel: null, model: null, startedAt: null, endedAt: null,
    timing: { elapsedMs: null, elapsedBasis: 'Not reported by the registered receipt', activeMs: null, activeBasis: 'not reported' },
    usage: { models: [], total: null, note: 'Usage is not reported by this receipt.', resumeDelta: null, billing: 'Not reported.' },
    agents: [], workers: [], activity: [], plan: [], hostRequests: [],
    actions: { cancel: { allowed: false, reason }, resume: { allowed: false, reason } },
  };
}
