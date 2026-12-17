import { create, panel } from './ui';
import type { Scenario, Setup, Step, Environment } from '../src/core/lab-types';
import type { PlaygroundArtifact } from '../src/core/playground-types';
import {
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
  outputType,
  expr,
  display,
  confirmPrivate,
} from './lab-controls';

function editStep(
  artifact: PlaygroundArtifact,
  env: Environment,
  steps: Step[],
  index: number,
  done: () => void,
) {
  const original = steps[index];
  const form = dialog(
    original ? 'Edit step' : 'Add step',
    'Reads and simulations leave state unchanged. Apply simulates first, then commits privately. Assertions check the result of a read.',
  );
  const actor = actorOptions(env.actors, original?.actor);
  const kind = select(
    [
      ['read', 'Read'],
      ['simulate', 'Simulate'],
      ['apply', 'Apply privately'],
      ['assert', 'Assert on read'],
    ],
    original?.kind,
  );
  const fn = select(
    artifact.functions.filter((f) => f.callable).map((f) => [f.name, f.signature]),
    original?.fn,
  );
  const params = box('lab-stack'),
    options = box('lab-stack'),
    error = alertBox();
  const refs = steps
    .slice(0, index)
    .flatMap((step, i) =>
      step.expectFailure
        ? []
        : [
            {
              id: step.id,
              type: outputType(artifact, step.fn),
              name: 'Step ' + (i + 1) + ' · ' + step.fn + ' result',
            },
          ],
    );
  let args: ReturnType<typeof argumentsFor>, expectation: () => Partial<Step>;
  function drawFields() {
    const f = artifact.functions.find((f) => f.name === fn.value)!;
    args = argumentsFor(f.inputs, env.actors, original?.fn === fn.value ? original.args : [], refs);
    params.replaceChildren(args.el);
    drawExpected();
  }
  function drawExpected() {
    options.replaceChildren();
    expectation = () => ({});
    if (kind.value === 'assert') {
      const output = artifact.functions.find((f) => f.name === fn.value)?.outputs[0];
      if (!output || output.type.kind === 'void') {
        options.append(create('p', 'Select a function with a return value.'));
        return;
      }
      const compare = select(
        /^[iu]\d+$/.test(output.type.display)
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
      const expected = argumentsFor(
        [{ name: 'Expected', type: output.type, doc: '' }],
        env.actors,
        original?.expected ? [original.expected] : [],
        refs,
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
      options.append(field('Expected outcome', outcome, 'A network failure always fails this step.'));
      expectation = () => (outcome.value === 'reject' ? { expectFailure: true } : {});
    }
  }
  if (!fn.value) {
    form.append(create('p', 'This interface has no supported functions.'));
    return;
  }
  fn.onchange = drawFields;
  kind.onchange = drawExpected;
  drawFields();
  form.append(
    box('lab-inline', field('Operation', kind), field('Actor', actor)),
    field('Function', fn),
    params,
    options,
    error,
    actions(
      btn('Cancel', () => panel.close()),
      btn(
        'Save step',
        () => {
          const step: Step = {
            id: original?.id ?? crypto.randomUUID(),
            actor: actor.value,
            kind: kind.value as Step['kind'],
            fn: fn.value,
            args: args.read(),
            ...expectation(),
          };
          if (step.kind === 'assert' && !step.expected)
            return warn(error, Error('Choose a function with a result.'));
          steps[index] = step;
          panel.close();
          done();
        },
        'primary',
      ),
    ),
  );
}

export function stepSummary(step: Step) {
  const expected = step.expected
    ? ' · ' + step.compare + ' ' + display(step.expected)
    : step.expectFailure
      ? ' · expect rejection'
      : '';
  return step.kind + ' · ' + step.actor + ' · ' + expr(step) + expected;
}
export function reviewScenario(s: Scenario, all: boolean, launch: () => void) {
  const writes = s.steps.filter((step) => step.kind === 'apply').length;
  confirmPrivate(
    all ? 'Run entire scenario?' : 'Start manual replay?',
    'A fresh worker will deploy ' +
      s.setup.file +
      ' and fund ' +
      s.setup.environment.actors.length +
      ' private actors. ' +
      (all ? writes + ' private write(s) will run automatically.' : 'Each step waits for your click.'),
    [
      s.name + ' · v' + s.version + ' · ' + s.setup.environment.name,
      'Deploy as ' + s.setup.deployer + ' · ' + s.setup.artifactId.slice(4),
      ...s.steps.map((step, i) => i + 1 + '. ' + stepSummary(step)),
    ],
    all ? 'Run all privately' : 'Start step by step',
    launch,
  );
}
export function scenarioEditor(
  root: HTMLElement,
  artifact: PlaygroundArtifact,
  setup: Setup,
  launch: (s: Scenario, all: boolean) => void,
  source?: Scenario,
  recorded: Step[] = [],
) {
  const env = setup.environment;
  const current = data.environments.find((e) => e.id === env.id);
  const changed = JSON.stringify(current) !== JSON.stringify(env);
  const steps: Step[] = structuredClone(source?.steps ?? recorded);
  const name = input(source?.name ?? '', 'Example · Initial transfer');
  const list = box('lab-stack'),
    error = alertBox();
  const heading = box(
    'lab-card',
    create('strong', 'SCENARIO EDITOR'),
    create('h2', artifact.fileName),
    create(
      'p',
      env.name + ' · ' + env.actors.map((a) => a.name).join(', ') + ' · Fresh deployment on every replay',
    ),
    field('Scenario name', name),
  );
  if (changed)
    heading.append(
      create(
        'p',
        'This environment has changed. The saved version can still be replayed. Start a new scenario for the new actors.',
      ),
    );
  const save = btn(
    source ? 'Save revision' : 'Save scenario',
    async () => {
      save.disabled = true;
      try {
        const { scenario } = await send('scenario', {
          environmentId: env.id,
          deployer: setup.deployer,
          constructorArgs: setup.constructorArgs,
          artifactId: setup.artifactId,
          scenario: { steps, name: name.value, id: source?.id, version: source?.version },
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
  const replay = btn('Step by step', () => launch(source!, false));
  const all = btn('Run all', () => launch(source!, true));
  function draw() {
    list.replaceChildren();
    if (!steps.length)
      list.append(
        create(
          'p',
          'Add a read, simulation, private write or assertion. Later steps can use earlier results.',
        ),
      );
    for (const [i, step] of steps.entries()) {
      const up = btn('↑', () => {
        steps.splice(i - 1, 0, ...steps.splice(i, 1));
        draw();
      });
      up.disabled = !i;
      up.setAttribute('aria-label', 'Move step ' + (i + 1) + ' up');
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
            btn('Edit', () => editStep(artifact, env, steps, i, draw)),
            remove,
          ),
        ),
      );
    }
    const dirty =
      !source || JSON.stringify(source.steps) !== JSON.stringify(steps) || source.name !== name.value;
    save.disabled = changed || !dirty || !steps.length;
    replay.disabled = all.disabled = dirty;
  }
  name.oninput = draw;
  draw();
  const guide = box(
    'lab-card',
    create('strong', 'HOW REPLAY WORKS'),
    create('h2', 'Fresh state every time'),
    create(
      'p',
      'Save the ordered steps, then choose a manual replay or Run all. The first failed step ends the run and marks the rest skipped. Earlier reports keep their original inputs.',
    ),
    create(
      'p',
      'Use an argument’s source menu to select a matching earlier output. References stay linked by step ID when you reorder.',
    ),
    create('code', 'Deploy as ' + setup.deployer + ' · ' + setup.constructorArgs.map(display).join(', ')),
    ...env.actors.map((a) => create('code', a.name + ' · ' + a.xlm + ' XLM · ' + a.address)),
  );
  const buttons = actions(
    btn('+ Add step', () => editStep(artifact, env, steps, steps.length, draw)),
    save,
  );
  if (source) buttons.append(replay, all);
  root.append(
    box(
      'lab-grid',
      box('lab-stack', heading, box('lab-card', create('h2', 'Ordered steps'), list, error, buttons)),
      guide,
    ),
  );
}
