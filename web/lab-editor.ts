import { exportScenario } from './projects';
import { tokenInfo } from './token-tools';
import { create, panel } from './ui';
import type { Scenario, Setup, Step } from '../src/core/lab-types';
import type { PlaygroundArtifact, PlaygroundInput, PlaygroundTypeInfo } from '../src/core/playground-types';
import { displayNode, nodeForType, typeMap } from './typed-editor';
import {
  callSigners,
  clockFields,
  box,
  btn,
  dialog,
  field,
  actions,
  input,
  select,
  alertBox,
  warn,
  data,
  send,
  navigate,
  argumentsFor,
  actorOptions,
  display,
  confirmPrivate,
} from './lab-controls';

function resultInput(artifact: PlaygroundArtifact, fnName: string): PlaygroundInput | null {
  const fn = artifact.functions.find((item) => item.name === fnName);
  const output = fn?.outputs[0];
  if (!output) return null;
  const types = typeMap(artifact);
  const node = nodeForType(output.type, types);
  const valueNode = node.kind === 'result' ? node.ok : node;
  if (valueNode.kind === 'void') return null;
  const displayValue = displayNode(valueNode);
  const type: PlaygroundTypeInfo = {
    display: displayValue,
    kind: valueNode.kind === 'primitive' ? 'primitive' : valueNode.kind === 'udt' ? 'udt' : 'complex',
    supported: true,
    node: valueNode,
  };
  return { name: 'Expected', doc: '', type };
}

function outputType(artifact: PlaygroundArtifact, fnName: string): string {
  const inputSpec = resultInput(artifact, fnName);
  return inputSpec?.type.display ?? 'void';
}

export function codeCheck(
  artifact: PlaygroundArtifact,
  name: string,
  setup: Setup,
  original?: Partial<Step>,
) {
  const el = box('lab-stack');
  const child = outputType(artifact, name) === 'address';
  const digestInput = artifact.functions
    .find((fn) => fn.name === name)
    ?.inputs.some((i) => i.type.display === 'BytesN<32>');
  const choices = new Set([
    ...(setup.installations ?? []),
    ...(setup.deployments ?? []).map((plan) => plan.artifactId),
  ]);
  const selected =
    original?.registerChild?.artifactId ?? (original?.expectedCode ? 'art_' + original.expectedCode : '');
  const code = select(
    [['', 'No additional check'], ...Array.from(choices, (id) => [id, id.slice(4)] as [string, string])],
    selected,
  );
  const alias = input(original?.registerChild?.alias ?? '', 'Example · Pair');
  if (child || digestInput || selected) {
    el.append(
      field(
        child ? 'Verify child code after apply' : 'Verify upgraded code after apply',
        code,
        child
          ? 'Register a returned contract only if its address and installed WASM match.'
          : 'For upgrades, choose the expected new digest. The receipt and active code are checked after the write.',
      ),
    );
    if (child) {
      const label = field('New child alias', alias);
      el.append(label);
      const update = () => {
        label.hidden = !code.value;
      };
      code.onchange = update;
      update();
    }
  }
  const read = (): Partial<Step> =>
    !code.value
      ? {}
      : child
        ? { registerChild: { alias: alias.value.trim(), artifactId: code.value } }
        : { expectedCode: code.value.slice(4) };
  return { el, read };
}

function editStep(
  artifacts: { artifact: PlaygroundArtifact }[],
  plans: { alias: string }[],
  setup: Setup,
  steps: Step[],
  index: number,
  done: () => void,
) {
  const env = setup.environment;
  const original = steps[index];
  const form = dialog(
    original ? 'Edit step' : 'Add step',
    'Reads and simulations leave state unchanged. Apply simulates first, then commits privately. Assertions check the result of a read.',
  );
  const actor = actorOptions(env.actors, original?.actor);
  const credentials = callSigners(env, actor, original);
  const deployment = select(
    artifacts.map(({ artifact }, i) => [
      plans[i]?.alias ?? 'contract',
      (plans[i]?.alias ?? 'contract') + ' · ' + artifact.fileName,
    ]),
    original?.deployment ?? plans[0]?.alias,
  );
  const kind = select(
    [
      ['read', 'Read'],
      ['simulate', 'Simulate'],
      ['apply', 'Apply privately'],
      ['assert', 'Assert on read'],
    ],
    original?.kind,
  );
  const fn = select([], original?.fn);
  const params = box('lab-stack'),
    options = box('lab-stack'),
    error = alertBox();
  let args: ReturnType<typeof argumentsFor>;
  let expectation: () => Partial<Step> = () => ({});

  function currentArtifact(): PlaygroundArtifact {
    const found = artifacts.find((_, i) => (plans[i]?.alias ?? 'contract') === deployment.value);
    if (found) return found.artifact;
    throw new Error('Select a deployment in this plan.');
  }

  function drawFunctions(preferred?: string) {
    let artifact: PlaygroundArtifact;
    try {
      artifact = currentArtifact();
    } catch (e) {
      warn(error, e);
      return;
    }
    const callable = artifact.functions.filter((item) => item.callable);
    fn.replaceChildren(...callable.map((item) => new Option(item.signature, item.name)));
    if (preferred && callable.some((item) => item.name === preferred)) fn.value = preferred;
    drawFields();
  }

  function refsFor() {
    return steps.slice(0, index).flatMap((step, i) => {
      if (step.expectFailure || step.kind === 'advance' || step.kind === 'override') return [];
      const stepPlans = setup.deployments ?? [];
      const stepAlias = step.deployment ?? stepPlans[0]?.alias ?? 'contract';
      const foundArtifact = artifacts.find((_, j) => (plans[j]?.alias ?? 'contract') === stepAlias);
      if (!foundArtifact) return [];
      const type = outputType(foundArtifact.artifact, step.fn);
      if (type === 'void') return [];
      return [{ id: step.id, type, name: 'Step ' + (i + 1) + ' · ' + step.fn + ' result' }];
    });
  }

  function drawFields() {
    let artifact: PlaygroundArtifact;
    try {
      artifact = currentArtifact();
    } catch (e) {
      warn(error, e);
      return;
    }
    const f = artifact.functions.find((item) => item.name === fn.value);
    if (!f?.callable) {
      params.replaceChildren(create('p', 'Select a supported function.'));
      args = { el: box(), read: () => [], literal: () => [] };
      drawExpected();
      return;
    }
    const refs = refsFor();
    const initial =
      original?.fn === fn.value && original?.deployment === deployment.value ? original.args : [];
    args = argumentsFor(
      f.inputs,
      env.actors,
      initial,
      refs,
      artifact,
      plans.map((p) => ({ alias: p.alias })),
      tokenInfo(
        artifact,
        deployment.value,
        steps.slice(0, index).filter((s) => s.kind === 'apply'),
      ),
    );
    params.replaceChildren(args.el);
    drawExpected();
  }

  function drawExpected() {
    options.replaceChildren();
    expectation = () => ({});
    let artifact: PlaygroundArtifact;
    try {
      artifact = currentArtifact();
    } catch {
      return;
    }
    const f = artifact.functions.find((item) => item.name === fn.value);
    if (!f) return;
    if (kind.value === 'apply') {
      const check = codeCheck(artifact, fn.value, setup, original?.fn === fn.value ? original : undefined);
      options.append(check.el);
      expectation = check.read;
    }
    if (kind.value === 'assert') {
      const expectedSpec = resultInput(artifact, fn.value);
      if (!expectedSpec) {
        options.append(create('p', 'Select a function with a return value.'));
        return;
      }
      const node = expectedSpec.type.node!;
      const ordered = node.kind === 'primitive' && /^[iu]\d+$/.test(node.name);
      const compare = select(
        ordered
          ? [
              ['eq', 'Equals'],
              ['lt', 'Less than'],
              ['lte', 'At most'],
              ['gt', 'Greater than'],
              ['gte', 'At least'],
            ]
          : [['eq', 'Equals']],
        original?.compare,
      );
      const refs: { id: string; type: string; name: string }[] = [];
      const expected = argumentsFor(
        [expectedSpec],
        env.actors,
        original?.expected ? [original.expected] : [],
        refs,
        artifact,
        plans.map((p) => ({ alias: p.alias })),
      );
      options.append(field('Comparison', compare), expected.el);
      expectation = () => ({ compare: compare.value as Step['compare'], expected: expected.read()[0] });
    } else if (kind.value === 'simulate') {
      const outcome = select(
        [
          ['ok', 'Successful simulation'],
          ['reject', 'Contract rejection'],
        ],
        original?.expectFailure ? 'reject' : 'ok',
      );
      const domain = select(
        [
          ['', 'Any rejection domain'],
          ['contract', 'Contract rejection'],
          ['host', 'Host error'],
          ['authorization', 'Authorization denial'],
          ['any', 'Any domain'],
        ],
        original?.expectError?.domain ?? '',
      );
      const code = input(
        original?.expectError?.code !== undefined ? String(original.expectError.code) : '',
        'Contract error code (optional)',
      );
      const name = input(original?.expectError?.name ?? '', 'Contract error name (optional)');
      const errorFields = box(
        'lab-inline',
        field('Expected error code', code),
        field('Expected error name', name),
        field('Expected error domain', domain),
      );
      const unsigned = create('input');
      unsigned.type = 'checkbox';
      unsigned.checked = !!original?.omitSignature;
      if (setup.environment.signed)
        errorFields.append(
          field(
            setup.environment.cosigned ? 'Omit the second signature' : 'Test a missing signature',
            unsigned,
          ),
        );
      const sync = () => {
        errorFields.hidden = outcome.value !== 'reject';
      };
      outcome.onchange = sync;
      sync();
      options.append(
        field('Expected outcome', outcome, 'A network failure always fails this step.'),
        errorFields,
      );
      expectation = () => {
        if (outcome.value !== 'reject') return {};
        if (unsigned.checked)
          return {
            expectFailure: true,
            omitSignature: true,
            expectError: { domain: 'authorization' as const },
          };
        const expectError: NonNullable<Step['expectError']> = {};
        if (domain.value) expectError.domain = domain.value as NonNullable<Step['expectError']>['domain'];
        if (code.value.trim()) expectError.code = Number(code.value.trim());
        if (name.value.trim()) expectError.name = name.value.trim();
        return { expectFailure: true, ...(Object.keys(expectError).length ? { expectError } : {}) };
      };
    }
  }

  if (!plans.length) {
    form.append(create('p', 'Add a deployment to the plan before editing a step.'));
    return;
  }
  drawFunctions(original?.fn);
  deployment.onchange = () => drawFunctions();
  fn.onchange = drawFields;
  kind.onchange = drawExpected;
  drawExpected();
  form.append(
    box('lab-inline', field('Operation', kind), field('Actor', actor), field('Deployment', deployment)),
    field('Function', fn),
    params,
    original?.walletAuth ? create('p', walletLabel(original)) : credentials.el,
    options,
    error,
    actions(
      btn('Cancel', () => panel.close()),
      btn(
        'Save step',
        () => {
          try {
            currentArtifact();
            const step: Step = {
              id: original?.id ?? crypto.randomUUID(),
              actor: actor.value,
              kind: kind.value as Step['kind'],
              fn: fn.value,
              deployment: deployment.value,
              args: args.read(),
              ...expectation(),
            };
            if (original?.walletAuth && step.fn === original.fn && step.deployment === original.deployment) {
              step.walletAuth = original.walletAuth;
            } else if (!step.omitSignature) Object.assign(step, credentials.read());
            if (step.kind === 'assert' && !step.expected) throw new Error('Choose a function with a result.');
            if (step.expectFailure && step.kind !== 'simulate')
              throw new Error('Expected rejections require a simulation.');
            steps[index] = step;
            panel.close();
            done();
          } catch (e) {
            warn(error, e);
          }
        },
        'primary',
      ),
    ),
  );
}

export function stepSummary(step: Step) {
  if (step.kind === 'override') {
    const change = step.override?.request;
    if (!change) return 'Invalid state override';
    const prefix = 'Override · ';
    switch (change.kind) {
      case 'classic-credit':
        return (
          prefix +
          change.actor +
          ' · ' +
          change.amountStroops +
          ' stroops of ' +
          change.code +
          ' issued by ' +
          change.issuer +
          (change.creditLimit === undefined ? '' : ' · limit ' + change.creditLimit) +
          (change.authorized === undefined ? '' : change.authorized ? ' · authorized' : ' · restricted')
        );
      case 'native-xlm':
        return prefix + change.actor + ' · ' + change.amountStroops + ' stroops of XLM';
      case 'contract-storage':
        return (
          prefix +
          change.contract +
          ' · ' +
          (change.valueXdr === null ? 'delete' : 'write') +
          ' ' +
          change.durability +
          ' key ' +
          change.keyXdr.slice(0, 28)
        );
      case 'sep41-token':
        return prefix + change.contract + ' · ' + change.amount + ' base units for ' + change.address;
      case 'lifetime':
        return (
          prefix +
          (change.restore ? 'restore' : 'extend') +
          ' ' +
          change.entryId.slice(0, 12) +
          (step.override?.liveFor === undefined
            ? ' through ledger ' + change.liveUntilLedgerSeq
            : ' through ledger +' + step.override.liveFor)
        );
    }
  }
  if (step.targetSequence && step.kind === 'advance')
    return 'Advance to ledger ' + step.targetSequence + ' · Unix ' + step.targetTimestamp;
  if (step.kind === 'advance') return 'Advance ' + step.ledgers + ' ledgers · +' + step.seconds + ' seconds';
  const expected = step.expected
    ? ' · ' + (step.compare ?? 'eq') + ' ' + display(step.expected)
    : step.expectFailure
      ? (step.omitSignature ? ' · omit signature · expect rejection' : ' · expect rejection') +
        (step.expectError
          ? ' ' +
            [
              step.expectError.domain ? 'domain=' + step.expectError.domain : '',
              step.expectError.code !== undefined ? '#' + step.expectError.code : '',
              step.expectError.name ?? '',
            ]
              .filter(Boolean)
              .join(' ')
          : '')
      : '';
  const target = step.deployment ? ' · @' + step.deployment : '';
  return (
    step.kind +
    ' · ' +
    step.actor +
    ' · ' +
    step.fn +
    '(' +
    step.args.map(display).join(', ') +
    ')' +
    target +
    (step.walletAuth ? ' · ' + walletLabel(step) : '') +
    (step.authActors?.length ? ' · authorize with ' + step.authActors.join(' + ') : '') +
    (step.signers ? ' · cosigners ' + (step.signers.join(' + ') || 'none') : '') +
    expected +
    (step.registerChild
      ? ' · verify child ' + step.registerChild.alias + ' · ' + step.registerChild.artifactId.slice(4)
      : '') +
    (step.expectedCode ? ' · verify new code ' + step.expectedCode : '')
  );
}

function walletLabel(step: Step) {
  const spec = step.walletAuth;
  if (!spec) return '';
  return (
    spec.alias +
    (spec.delegates
      ? ' · delegates ' + spec.delegates.join(' + ')
      : ' · temporary test authenticator' + (spec.wrongChallenge ? ' · mismatched challenge' : ''))
  );
}

export function reviewScenario(s: Scenario, all: boolean, launch: () => void) {
  const plans = s.setup.deployments ?? [];
  const writes = s.steps.filter((step) => step.kind === 'apply').length;
  confirmPrivate(
    all ? 'Run entire scenario?' : 'Start manual replay?',
    'A fresh worker will deploy ' +
      plans.length +
      ' contract(s) and fund ' +
      s.setup.environment.actors.length +
      ' private actors. ' +
      (all ? writes + ' private write(s) will run automatically.' : 'Each step waits for your click.'),
    [
      s.name + ' · v' + s.version + ' · ' + s.setup.environment.name,
      s.setup.environment.signed
        ? 'Signed actors · fresh addresses per worker'
        : 'Trusted local authorization',
      ...(s.steps.some((step) => step.walletAuth && !step.walletAuth.delegates)
        ? [
            'The wallet constructor’s zero public key is replaced with a fresh private test authenticator key.',
          ]
        : []),
      ...(s.setup.installations ?? []).map((id) => 'Install code only · ' + id.slice(4)),
      ...plans.map(
        (plan) =>
          (plan.testnet ? 'Fork ' + plan.testnet + ' as ' : 'Deploy ') +
          plan.alias +
          ' as ' +
          plan.deployer +
          ' · ' +
          plan.file +
          ' · ' +
          plan.artifactId.slice(4),
      ),
      ...s.steps.map((step, i) => i + 1 + '. ' + stepSummary(step)),
    ],
    all ? 'Run all privately' : 'Start step by step',
    launch,
  );
}

export function scenarioEditor(
  root: HTMLElement,
  artifacts: { artifact: PlaygroundArtifact }[],
  setup: Setup,
  launch: (s: Scenario, all: boolean) => void,
  source?: Scenario,
  recorded: Step[] = [],
  initialName = '',
  catalog: PlaygroundArtifact[] = [],
) {
  const current = data.environments.find((e) => e.id === setup.environment.id);
  // A signed session substitutes ephemeral addresses at launch. Compare the
  // reviewed template, while still detecting edits to funding and roles.
  const env = structuredClone(setup.environment);
  if (!source && current?.signed && env.signed) {
    for (const actor of env.actors) {
      const template = current.actors.find((a) => a.name === actor.name);
      if (template) actor.address = template.address;
    }
  }
  const plans = setup.deployments ?? [];
  // The startup plan is already pinned as ordered deployments and steps.
  const changed =
    !current ||
    JSON.stringify({ ...current, recipe: undefined }) !== JSON.stringify({ ...env, recipe: undefined });
  const steps: Step[] = structuredClone(source?.steps ?? recorded);
  const name = input(source?.name ?? initialName, 'Example · Initial transfer');
  const list = box('lab-stack'),
    error = alertBox();
  const heading = box(
    'lab-card',
    create('strong', 'SCENARIO EDITOR'),
    create('h2', plans[0]?.file ?? env.name),
    create(
      'p',
      env.name + ' · ' + env.actors.map((a) => a.name).join(', ') + ' · Fresh deployment on every replay',
    ),
    field('Scenario name', name),
  );
  const observation = source?.metadata?.quote;
  if (observation && typeof observation === 'object') {
    const details = create('details');
    details.append(
      create('summary', 'Original Reflector observation · private stress inputs below'),
      create('pre', JSON.stringify(observation, null, 2)),
    );
    heading.append(details);
  }
  const adopt = create('input');
  adopt.type = 'checkbox';
  if (changed && current) {
    heading.append(
      create(
        'p',
        'Replays use the saved actors and funding. Save a revision to adopt the latest environment.',
      ),
      field('Use latest environment in this revision', adopt),
      create(
        'code',
        current.actors
          .map((a) => a.name + ' · ' + (a.role ?? '') + ' · ' + a.xlm + ' XLM · ' + a.address)
          .join(' / '),
      ),
    );
    adopt.onchange = draw;
  }
  const save = btn(
    source ? 'Save revision' : 'Save scenario',
    async () => {
      save.disabled = true;
      try {
        const { scenario } = await send('scenario', {
          environmentId: env.id,
          refreshEnvironment: adopt.checked,
          reviewedEnvironment: adopt.checked ? current : env,
          deployments: plans,
          installations: setup.installations,
          ...(setup.faults?.length ? { faults: setup.faults } : {}),
          deployer: setup.deployer,
          constructorArgs: setup.constructorArgs,
          artifactId: setup.artifactId,
          scenario: {
            steps,
            name: name.value,
            id: source?.id,
            version: source?.version,
            metadata: source?.metadata,
            requiredCapabilities: source?.requiredCapabilities,
          },
        });
        navigate('edit/' + scenario!.id);
      } catch (e) {
        warn(error, e);
      } finally {
        save.disabled = false;
      }
    },
    'primary',
  );
  const suite = btn('Use in test suite', async () => {
    if (source) (await import('./suites')).scenarioSuite(source);
  });
  const replay = btn('Step by step', () => launch(source!, false));
  const all = btn('Run all', () => launch(source!, true));
  const download = btn('Export scenario JSON', async () => {
    if (!source) return;
    try {
      await exportScenario(source);
    } catch (e) {
      warn(error, e);
    }
  });
  function clockStep(index: number) {
    const previous = steps[index];
    const form = dialog('Ledger step', 'Advance this worker before the next call.');
    const clock = clockFields(previous);
    const message = alertBox();
    form.append(
      clock.el,
      message,
      actions(
        btn('Cancel', () => panel.close()),
        btn(
          'Save ledger step',
          () => {
            try {
              steps[index] = {
                id: previous?.id ?? crypto.randomUUID(),
                kind: 'advance',
                actor: previous?.actor ?? setup.deployer,
                fn: 'advance',
                args: [],
                ...clock.read(),
              };
              panel.close();
              draw();
            } catch (e) {
              warn(message, e);
            }
          },
          'primary',
        ),
      ),
    );
  }
  function editOverride(index: number) {
    const step = steps[index];
    const draft = structuredClone(step.override);
    if (!draft) return warn(error, Error('Record the missing override again.'));
    const form = dialog(
      'Edit private state change',
      'This change runs in order on each private replay. Saving validates the selected deployment, actors and value.',
    );
    const fields = draft.request;
    const controls: (() => void)[] = [];
    const add = (label: string, initial: string, assign: (value: string) => void) => {
      const control = input(initial);
      form.append(field(label, control));
      controls.push(() => assign(control.value.trim()));
    };
    if (fields.kind === 'contract-storage') {
      add('Storage key XDR', fields.keyXdr, (v) => {
        fields.keyXdr = v;
      });
      add('Value XDR (blank deletes the key)', fields.valueXdr ?? '', (v) => {
        fields.valueXdr = v || null;
      });
    }
    if (fields.kind === 'classic-credit' || fields.kind === 'native-xlm')
      add('Balance in stroops', fields.amountStroops, (v) => {
        fields.amountStroops = v;
      });
    if (fields.kind === 'classic-credit') {
      add('Limit in stroops (blank keeps current)', fields.creditLimit ?? '', (v) => {
        fields.creditLimit = v || undefined;
      });
      const status = select(
        [
          ['', 'Keep current'],
          ['true', 'Authorized'],
          ['false', 'Restricted'],
        ],
        String(fields.authorized ?? ''),
      );
      form.append(field('Authorization', status));
      controls.push(() => {
        fields.authorized = status.value === '' ? undefined : status.value === 'true';
      });
    }
    if (fields.kind === 'sep41-token')
      add('Token balance in base units', fields.amount, (v) => {
        fields.amount = v;
      });
    if (draft.liveFor !== undefined)
      add('Last live ledger offset', String(draft.liveFor), (v) => {
        draft.liveFor = Number(v);
      });
    else if (
      fields.kind === 'lifetime' ||
      (fields.kind === 'contract-storage' && fields.liveUntilLedgerSeq !== undefined)
    )
      add('Last live ledger', String(fields.liveUntilLedgerSeq), (v) => {
        fields.liveUntilLedgerSeq = Number(v);
      });
    form.append(
      create('p', stepSummary(step)),
      actions(
        btn(
          'Update step',
          () => {
            controls.forEach((apply) => apply());
            step.override = draft;
            panel.close();
            draw();
          },
          'primary',
        ),
      ),
    );
  }
  function editAt(index: number) {
    if (steps[index]?.kind === 'override') return editOverride(index);
    if (steps[index]?.kind === 'advance') return clockStep(index);
    const active = structuredClone(plans);
    for (const step of steps.slice(0, index)) {
      if (step.registerChild) {
        active.push({
          ...step.registerChild,
          file: step.registerChild.alias,
          deployer: step.actor,
          constructorArgs: [],
        });
      }
      if (step.expectedCode) {
        const target = active.find((p) => p.alias === (step.deployment ?? plans[0]?.alias));
        if (target) target.artifactId = 'art_' + step.expectedCode;
      }
    }
    const pairs = active.map((plan) => ({
      artifact:
        catalog.find((a) => a.id === plan.artifactId) ??
        artifacts.find((a) => a.artifact.id === plan.artifactId)?.artifact,
    }));
    if (pairs.some((p) => !p.artifact))
      return warn(error, Error('Reattach the verified artifact to edit this step.'));
    editStep(
      pairs.map((p) => ({ artifact: p.artifact! })),
      active,
      { ...setup, environment: adopt.checked && current ? current : env, deployments: active },
      steps,
      index,
      draw,
    );
  }
  function draw() {
    list.replaceChildren();
    if (!steps.length)
      list.append(
        create(
          'p',
          'Add a read, simulation, private write or assertion. Later steps can use earlier results and deployment addresses.',
        ),
      );
    for (const [i, step] of steps.entries()) {
      const up = btn('↑', () => {
        steps.splice(i - 1, 0, ...steps.splice(i, 1));
        draw();
      });
      up.disabled = !i;
      up.setAttribute('aria-label', 'Move step ' + (i + 1) + ' up');
      const down = btn('↓', () => {
        steps.splice(i + 1, 0, ...steps.splice(i, 1));
        draw();
      });
      down.disabled = i === steps.length - 1;
      down.setAttribute('aria-label', 'Move step ' + (i + 1) + ' down');
      const duplicate = btn('Duplicate', () => {
        const copy = structuredClone(step);
        copy.id = crypto.randomUUID();
        steps.splice(i + 1, 0, copy);
        draw();
      });
      duplicate.disabled = steps.length >= 50 || !!step.registerChild;
      duplicate.title = step.registerChild
        ? 'Add a new step with a unique child alias.'
        : 'Duplicate step ' + (i + 1);
      const remove = btn('Remove', () => {
        steps.splice(i, 1);
        draw();
      });
      list.append(
        box(
          'lab-row',
          box('', create('strong', 'STEP ' + (i + 1)), create('code', stepSummary(step))),
          actions(
            up,
            down,
            duplicate,
            btn('Edit', () => editAt(i)),
            remove,
          ),
        ),
      );
    }
    const dirty =
      !source || JSON.stringify(source.steps) !== JSON.stringify(steps) || source.name !== name.value;
    save.disabled = (!dirty && !adopt.checked) || !steps.length;
    suite.disabled = download.disabled = replay.disabled = all.disabled = dirty || adopt.checked;
  }
  name.oninput = draw;
  draw();
  const guide = box(
    'lab-card',
    create('strong', 'HOW REPLAY WORKS'),
    create('h2', 'Fresh state every time'),
    create(
      'p',
      'Save the ordered steps, then choose a manual replay or Run all. The first failed step ends the run and marks the rest skipped. Earlier reports keep their original inputs and deployment receipts.',
    ),
    create(
      'p',
      'Use an argument’s source menu to select a matching earlier output, actor address or deployment address. References are resolved again on every fresh worker.',
    ),
    ...(setup.installations ?? []).map((id) => create('code', 'Install code only · ' + id.slice(4))),
    ...plans.map((plan) =>
      create(
        'code',
        'Deploy ' +
          plan.alias +
          ' as ' +
          plan.deployer +
          ' · ' +
          plan.file +
          ' · ' +
          plan.artifactId.slice(4, 12),
      ),
    ),
    ...env.actors.map((a) => create('code', a.name + ' · ' + a.xlm + ' XLM · ' + a.address)),
  );
  const buttons = actions(
    btn('+ Add step', () => editAt(steps.length)),
    btn('+ Advance ledger', () => clockStep(steps.length)),
    save,
  );
  if (source) buttons.append(replay, all, suite, download);
  root.append(
    box(
      'lab-grid',
      box('lab-stack', heading, box('lab-card', create('h2', 'Ordered steps'), list, error, buttons)),
      guide,
    ),
  );
}
