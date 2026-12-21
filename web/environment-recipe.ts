import type {
  Argument,
  DeploymentPlan,
  Environment,
  EnvironmentRecipe,
  Setup,
  Step,
} from '../src/core/lab-types';
import type { InstalledCollection } from '../src/core/collection-types';
import { DIGEST } from '../src/core/example-catalog';
import { FAULT_METHODS, type FaultAction, type FaultMethod } from '../src/core/faults';
import savedQuote from '../contracts/reflector-btc-usd.json';
import {
  actions,
  actorOptions,
  alertBox,
  argumentsFor,
  box,
  btn,
  callSigners,
  clockFields,
  data,
  details,
  dialog,
  display,
  field,
  input,
  select,
  send,
  warn,
} from './lab-controls';
import { create, notify, panel } from './ui';
import { playgroundState, refreshPlayground, registerProjectWasm } from './playground';
import { navigateWorkspace } from './routes';
import { resolvePreset, collectionSteps, type Quote } from './presets';

export function setupForRecipe(environment: Environment): Setup | undefined {
  const recipe = environment.recipe;
  const first = recipe?.deployments[0];
  if (!recipe || !first) return;
  return {
    environment,
    artifactId: first.artifactId,
    file: first.file,
    deployer: first.deployer,
    constructorArgs: first.constructorArgs,
    deployments: recipe.deployments,
    installations: recipe.installations,
    faults: recipe.faults,
    ...(recipe.initialSteps.length ? { initialSteps: recipe.initialSteps } : {}),
  };
}

function units(text: string, decimals: number) {
  if (text.length > 48 || !/^\d+(\.\d+)?$/.test(text)) throw Error('Enter a non-negative decimal amount.');
  const [whole, part = ''] = text.split('.');
  if (part.length > decimals) throw Error('Use at most ' + decimals + ' decimal places.');
  return BigInt(whole + part.padEnd(decimals, '0')).toString();
}
function rowSummary(step: Step) {
  if (step.kind === 'advance')
    return step.targetSequence
      ? 'Advance to ' + step.targetSequence + ' · ' + step.targetTimestamp
      : 'Advance ' + step.ledgers + ' ledgers · ' + step.seconds + ' s';
  if (step.override) {
    const r = step.override.request;
    if (r.kind === 'classic-credit')
      return r.actor + ' · ' + r.code + ' issued by ' + r.issuer + ' · ' + r.amountStroops + ' stroops';
    return r.kind;
  }
  return [step.actor, step.deployment + '.' + step.fn + '(' + step.args.map(display).join(', ') + ')'].join(
    ' → ',
  );
}
export function startupSummary(recipe: EnvironmentRecipe) {
  const list = box('lab-stack');
  if (recipe.oracle)
    list.append(
      create(
        'p',
        'BTC/USD · original price ' +
          recipe.oracle.price +
          ' × 10⁻¹⁴ · source ledger ' +
          recipe.oracle.ledger +
          ' · Unix ' +
          recipe.oracle.timestamp,
      ),
      create('code', recipe.oracle.contract),
    );
  for (const [i, step] of recipe.initialSteps.entries())
    list.append(create('code', i + 1 + '. ' + rowSummary(step)));
  return details('Startup steps · ' + recipe.initialSteps.length, list);
}

function oracleSource(source: Quote) {
  return {
    price: source.price,
    ledger: source.simulationLedger,
    timestamp: String(source.sourceTimestamp),
    contract: savedQuote.contract,
  };
}

export async function connectCollection(installed: InstalledCollection, quote?: Quote) {
  const def = installed.definition;
  const id = def.scenarios[0]?.presetRef;
  const resolved = resolvePreset(id, (await refreshPlayground()).artifacts);
  if (
    !resolved ||
    resolved.missing.length ||
    !resolved.definition.requirements.every((r) => def.artifacts.some((a) => a.sha256 === r.digest))
  )
    throw Error('Reinstall the pinned collection artifacts before connecting a contract.');
  const env: Environment = {
    id: '',
    name: (def.name + ' workspace').slice(0, 64),
    actors: resolved.definition.actors.map((actor) => ({ ...actor, address: '' })),
  };
  const steps = collectionSteps(id, Object.fromEntries(def.variables.map((v) => [v.id, v.default])), quote);
  // Only initialize dependencies. The test assertions and failure cases belong to the preset.
  const init =
    id === 'reflector-oracle'
      ? steps.filter((s) => s.id === 'seed')
      : id === 'trustless-work-escrow'
        ? steps.slice(0, 3)
        : steps.filter((s) => s.kind === 'apply').slice(0, 1);
  const recipe: EnvironmentRecipe = {
    version: 1,
    deployments: resolved.deployments,
    installations: resolved.definition.installations,
    initialSteps: init,
    ...(id === 'reflector-oracle' ? { oracle: oracleSource(quote ?? savedQuote) } : {}),
  };
  editRecipe(env, recipe, true);
}

export function editRecipe(environment: Environment, initial = environment.recipe, connecting = false) {
  const form = dialog(
    connecting ? 'Connect a contract' : 'Configure startup',
    'Deployments run in order. Startup steps run after all constructors when you deploy. Saving does not start a worker.',
  );
  panel.style.width = 'min(740px,95vw)';
  const recipe: EnvironmentRecipe = structuredClone(
    initial ?? { version: 1, deployments: [], initialSteps: [] },
  );
  const { deployments, initialSteps } = recipe;
  const linked = new Set<DeploymentPlan>();
  let preferredWasm: string | undefined;
  const actors = environment.actors;
  const name = input(environment.name);
  const list = box('lab-stack'),
    stage = box('lab-stack'),
    error = alertBox();
  const mode = select([
    ['contract', 'Deploy a contract'],
    ['call', 'Call a contract'],
    ['credit', 'Classic credit trustline'],
    ['token', 'Test token and funding'],
    ['oracle', 'Reflector BTC/USD'],
    ['clock', 'Ledger and time'],
    ['fault', 'Relay failure or delay'],
  ]);
  const action = btn('Add to plan', async () => {
    form.inert = true;
    error.textContent = '';
    try {
      await append();
      drawList();
      drawEditor();
    } catch (e) {
      warn(error, e);
    } finally {
      form.inert = false;
    }
  });
  const save = btn(
    'Save startup plan',
    async () => {
      form.inert = true;
      try {
        if (!deployments.length) throw Error('Add at least one deployment to the plan.');
        if (connecting && !deployments.some((d) => linked.has(d)))
          throw Error('Add your contract to the deployment list first.');
        const { environment: saved } = await send('environment', {
          id: environment.id || undefined,
          environment: { ...environment, name: name.value, recipe },
        });
        panel.close();
        notify('Saved startup plan.');
        navigateWorkspace('environments', 'recipe/' + saved!.id, true);
      } catch (e) {
        warn(error, e);
      } finally {
        form.inert = false;
      }
    },
    'primary',
  );
  let append: () => void | Promise<void>;
  const id = () => crypto.randomUUID();
  function row(title: string, remove: () => void) {
    const del = btn('Remove', () => {
      remove();
      drawList();
      drawEditor();
    });
    del.setAttribute('aria-label', 'Remove ' + title);
    return box('recipe-line', create('code', title), del);
  }
  function drawList() {
    list.replaceChildren(create('h3', 'Deployments'));
    for (const [i, d] of deployments.entries()) {
      const item = row(d.alias + ' · ' + d.file, () => deployments.splice(i, 1));
      if (i)
        item.append(
          btn('Move up', () => {
            deployments.splice(i - 1, 0, ...deployments.splice(i, 1));
            drawList();
            drawEditor();
          }),
        );
      list.append(item);
    }
    if (!deployments.length) list.append(create('small', 'Add your WASM or a test dependency below.'));
    if (initialSteps.length) list.append(create('h3', 'After deployment'));
    for (const [i, s] of initialSteps.entries()) {
      const item = row(i + 1 + '. ' + rowSummary(s), () => initialSteps.splice(i, 1));
      if (i)
        item.append(
          btn('Move up', () => {
            initialSteps.splice(i - 1, 0, ...initialSteps.splice(i, 1));
            drawList();
          }),
        );
      list.append(item);
    }
    for (const [i, f] of (recipe.faults ?? []).entries())
      list.append(row(f.method + ' #' + f.ordinal + ' · ' + f.action, () => recipe.faults!.splice(i, 1)));
    if (recipe.oracle)
      list.append(
        create(
          'small',
          'Source · BTC/USD at ledger ' +
            recipe.oracle.ledger +
            ' · ' +
            recipe.oracle.price +
            ' × 10⁻¹⁴ · Unix ' +
            recipe.oracle.timestamp,
        ),
      );
  }
  function available() {
    return playgroundState().artifacts.filter((a) => a.deployment.ready && a.storedBytesVerified);
  }
  async function bundled(digest: string) {
    let art = available().find((a) => a.sha256 === digest);
    if (!art) {
      await send('loadExamples', { digests: [digest] });
      await refreshPlayground();
      art = available().find((a) => a.sha256 === digest);
    }
    if (!art) throw Error('Load the verified example WASM and try again.');
    return art;
  }
  function addDeployment(plan: DeploymentPlan) {
    if (
      !plan.alias.trim() ||
      deployments.some((p) => p.alias === plan.alias) ||
      actors.some((a) => a.name === plan.alias)
    )
      throw Error('Choose an unused deployment alias.');
    deployments.push(plan);
  }
  function write(actor: string, deployment: string, fn: string, args: Argument[]): Step {
    return { id: id(), actor, kind: 'apply', deployment, fn, args };
  }
  function drawEditor() {
    stage.replaceChildren();
    action.disabled = false;
    const actor = actorOptions(actors);
    if (mode.value === 'contract') {
      const file = create('input');
      file.type = 'file';
      file.accept = '.wasm';
      const upload = btn('Save WASM to project', async () => {
        form.inert = true;
        try {
          const selected = file.files?.[0];
          if (!selected) throw Error('Choose a compiled .wasm file first.');
          const artifact = await registerProjectWasm(selected);
          if (!artifact.deployment.ready)
            throw Error('Saved for inspection. This worker cannot deploy the selected WASM.');
          preferredWasm = artifact.id;
          error.replaceChildren();
          drawEditor();
          notify('Saved to Contracts. Choose an alias and add it to the plan.');
        } catch (e) {
          warn(error, e);
        } finally {
          form.inert = false;
        }
      });
      const local = details(
        'Upload local WASM',
        field('Local contract', file, 'Saves a copy in this project, even if you cancel setup.'),
        actions(upload),
      );
      stage.append(local);
      const artifacts = available();
      if (!artifacts.length) {
        local.open = true;
        action.disabled = true;
        return;
      }
      const candidates = artifacts
        .slice()
        .sort(
          (a, b) =>
            Number(deployments.some((d) => d.artifactId === a.id)) -
            Number(deployments.some((d) => d.artifactId === b.id)),
        );
      const picker = select(
        candidates.map((a) => [a.id, a.fileName + ' · ' + a.sha256.slice(0, 8)]),
        preferredWasm,
      );
      const alias = input('MyContract');
      const params = box('lab-stack');
      function renderInputs() {
        const art = candidates.find((a) => a.id === picker.value)!;
        const args = argumentsFor(art.constructor.inputs, actors, [], [], art, deployments);
        params.replaceChildren(args.el);
        append = () => {
          addDeployment({
            artifactId: art.id,
            file: art.fileName,
            alias: alias.value.trim(),
            deployer: actor.value,
            constructorArgs: args.read(),
          });
          linked.add(deployments[deployments.length - 1]);
          preferredWasm = undefined;
        };
      }
      picker.onchange = renderInputs;
      renderInputs();
      stage.append(
        field('Project WASM', picker),
        box('lab-inline', field('Deployment alias', alias), field('Deployer', actor)),
        params,
        create(
          'small',
          'Use a deployment reference in address fields to link an earlier contract. For a separate initializer, add a call after deploying.',
        ),
      );
    } else if (mode.value === 'call') {
      const target = select(
        deployments.map((d) => [d.alias, d.alias]),
        deployments.at(-1)?.alias,
      );
      const fn = select([]),
        params = box('lab-stack');
      const signatures = callSigners(environment, actor);
      function functions() {
        const art = available().find(
          (a) => a.id === deployments.find((d) => d.alias === target.value)?.artifactId,
        );
        const callable = art?.functions.filter((f) => f.callable) ?? [];
        fn.replaceChildren(...callable.map((f) => new Option(f.signature, f.name)));
        action.disabled = !callable.length;
        function render() {
          const method = callable.find((f) => f.name === fn.value);
          if (!method || !art) {
            params.replaceChildren(create('p', 'Add a callable deployment first.'));
            return;
          }
          const args = argumentsFor(method.inputs, actors, [], [], art, deployments);
          params.replaceChildren(args.el);
          append = () => {
            initialSteps.push({
              ...write(actor.value, target.value, fn.value, args.read()),
              ...signatures.read(),
            });
          };
        }
        fn.onchange = render;
        render();
      }
      target.onchange = functions;
      functions();
      stage.append(
        box('lab-inline', field('Deployment', target), field('Caller', actor)),
        field('Startup function', fn),
        params,
        signatures.el,
      );
    } else if (mode.value === 'credit') {
      const issuer = actorOptions(actors, actors[1]?.name);
      const code = input('USD'),
        amount = input('5000'),
        limit = input('10000');
      const auth = select([
        ['yes', 'Authorized'],
        ['no', 'Restricted'],
      ]);
      stage.append(
        box('lab-inline', field('Holder', actor), field('Issuer', issuer)),
        box(
          'lab-inline',
          field('Asset code', code),
          field('Credit balance', amount),
          field('Credit limit', limit),
        ),
        field('Authorization', auth),
      );
      append = () => {
        if (actor.value === issuer.value)
          throw Error('Select a different issuer. Add a second actor in Edit actors & XLM first.');
        initialSteps.push({
          id: id(),
          actor: actor.value,
          kind: 'override',
          fn: 'override',
          args: [],
          override: {
            request: {
              kind: 'classic-credit',
              actor: actor.value,
              issuer: issuer.value,
              code: code.value.trim(),
              authorized: auth.value === 'yes',
              amountStroops: units(amount.value, 7),
              creditLimit: units(limit.value, 7),
            },
          },
        });
      };
    } else if (mode.value === 'token') {
      const alias = input('USDC'),
        amount = input('5000'),
        holder = actorOptions(actors, actors[1]?.name);
      stage.append(
        box('lab-inline', field('Token alias', alias), field('Token admin', actor)),
        box('lab-inline', field('Recipient', holder), field('Mint amount', amount)),
        create(
          'small',
          'Creates a private SEP-41 token with seven decimals. Reuse its alias to fund additional actors.',
        ),
      );
      append = async () => {
        const value = units(amount.value, 7),
          token = alias.value.trim();
        if (!/^[A-Za-z][A-Za-z0-9_]{0,11}$/.test(token))
          throw Error('Use a short token symbol as the alias.');
        const art = await bundled(DIGEST.token04a);
        const existing = deployments.find((d) => d.alias === token);
        if (existing && (existing.artifactId !== art.id || existing.deployer !== actor.value))
          throw Error('Choose the same token admin or use a new alias.');
        if (!existing) {
          addDeployment({
            alias: token,
            file: art.fileName,
            artifactId: art.id,
            deployer: actor.value,
            constructorArgs: [],
          });
          initialSteps.push(
            write(actor.value, token, 'initialize', [
              { actorRef: actor.value },
              { type: 'u32', value: '7' },
              { type: 'string', value: 'Test ' + token },
              { type: 'string', value: token },
            ]),
          );
        }
        initialSteps.push(
          write(actor.value, token, 'mint', [{ actorRef: holder.value }, { type: 'i128', value }]),
        );
      };
    } else if (mode.value === 'oracle') {
      const quotes = select([
        ['', 'Bundled · ledger ' + savedQuote.simulationLedger],
        ...(data.observations ?? [])
          .filter((o) => o.kind === 'reflector-live-capture')
          .map((o): [string, string] => [o.id, o.observedAt]),
      ]);
      const change = input('0'),
        replace = input('', 'Optional USD price'),
        age = input('0');
      stage.append(
        field('BTC/USD source', quotes),
        box('lab-inline', field('Price change (%)', change), field('Quote age (seconds)', age)),
        field(
          'Absolute replacement',
          replace,
          'Overrides the percentage. The local oracle uses 14 decimals. Age is relative to private ledger time.',
        ),
      );
      append = async () => {
        const source: Quote = quotes.value
          ? ((await send('getObservation', { id: quotes.value })).observation as Quote)
          : savedQuote;
        if (!/^-?\d{1,4}(\.\d{1,2})?$/.test(change.value) || !/^\d{1,9}$/.test(age.value))
          throw Error('Enter a percentage and a non-negative age in seconds.');
        const bps = BigInt(Math.round(Number(change.value) * 100));
        const price = replace.value
          ? units(replace.value, 14)
          : ((BigInt(source.price) * (10000n + bps)) / 10000n).toString();
        if (BigInt(price) <= 0n) throw Error('Oracle price must be positive.');
        const art = await bundled(DIGEST.oracle);
        let oracle = deployments.find((d) => d.artifactId === art.id);
        if (!oracle) {
          oracle = {
            alias: 'Oracle',
            artifactId: art.id,
            file: art.fileName,
            deployer: actor.value,
            constructorArgs: [],
          };
          addDeployment(oracle);
        }
        recipe.oracle = oracleSource(source);
        initialSteps.push(
          write(oracle.deployer, oracle.alias, 'put_age', [
            { type: 'i128', value: price },
            { type: 'u64', value: age.value },
          ]),
        );
      };
    } else if (mode.value === 'clock') {
      const clock = clockFields();
      stage.append(clock.el);
      append = () => {
        initialSteps.push({
          id: id(),
          actor: actors[0].name,
          kind: 'advance',
          fn: 'advance',
          args: [],
          ...clock.read(),
        });
      };
    } else {
      const method = select(
        FAULT_METHODS.map((m) => [m, m]),
        'getLedgerEntries',
      );
      const effect = select(['latency', 'timeout', 'dropped-read', 'unavailable'].map((m) => [m, m]));
      const ordinal = input('1'),
        ms = input('250');
      stage.append(
        box('lab-inline', field('Read method', method), field('Response', effect)),
        box('lab-inline', field('Request number', ordinal), field('Delay (ms)', ms)),
      );
      append = () => {
        (recipe.faults ??= []).push({
          id: id(),
          method: method.value as FaultMethod,
          action: effect.value as FaultAction,
          ordinal: Number(ordinal.value),
          ...(effect.value === 'latency' ? { delayMs: Number(ms.value) } : {}),
        });
      };
    }
  }
  mode.onchange = drawEditor;
  drawList();
  drawEditor();
  form.append(
    field('Recipe name', name),
    list,
    field('Add to startup', mode),
    stage,
    actions(action),
    error,
    actions(
      btn('Cancel', () => panel.close()),
      save,
    ),
  );
}
