import assert from 'node:assert/strict';
import test from 'node:test';
import { authorizedListing, directories } from '../extension/providers/grant.js';

const { account, cachedAccount, invalidateAccount } = directories.openai;

function memoryStorage() {
  const storage = {};
  return {
    async get(key) { return { [key]: storage[key] }; },
    async set(value) { Object.assign(storage, value); },
    async remove(key) { delete storage[key]; },
  };
}

test('account listings remain browsable during refresh and sends use the verified login', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let generation = 1, connected = true, gate, fetching;
  const calls = [];
  globalThis.chrome = {
    runtime: { async sendNativeMessage(_host, { op }) {
      op = op.replace(/^v2-/, '');
      calls.push(op);
      if (op === 'status') return { selected: 'reader', connected, generation };
      fetching?.resolve();
      await gate?.promise;
      return { connected, modelIds: ['model-' + generation], names: {} };
    } },
    storage: { local: memoryStorage() },
  };
  try {
    await invalidateAccount();
    assert.deepEqual((await account()).modelIds, ['model-1']);
    calls.length = 0;
    assert.equal((await authorizedListing('model-1')).generation, 1);
    assert.deepEqual(calls, []);
    await assert.rejects(authorizedListing('missing'), { code: 'MODEL_UNAVAILABLE' });

    now += 60 * 60 * 1000;
    gate = Promise.withResolvers();
    const refresh = account(true);
    const send = authorizedListing('model-1');
    assert.deepEqual((await cachedAccount()).modelIds, ['model-1']);
    gate.resolve();
    await refresh;
    assert.equal((await send).generation, 1);
    assert.equal(calls.filter(op => op === 'models').length, 1);

    generation++;
    await account(true);
    await assert.rejects(authorizedListing('model-1'), { code: 'MODEL_UNAVAILABLE' });
    assert.equal((await authorizedListing('model-2')).generation, 2);

    // Discard the result of a refresh that was already in flight at logout.
    now += 60 * 60 * 1000;
    gate = Promise.withResolvers();
    fetching = Promise.withResolvers();
    const lateRequest = account(true);
    await fetching.promise;
    await invalidateAccount();
    gate.resolve();
    await assert.rejects(lateRequest, /account changed/);
    assert.equal(await cachedAccount(), undefined);

    connected = false;
    assert.equal(await account(true), null);
    assert.equal(await cachedAccount(), undefined);
    await assert.rejects(authorizedListing('model-2'), /Reconnect/);
  } finally { delete globalThis.chrome; }
});

test('an account refresh discovers new text models and updates capabilities without rebuilding', async t => {
  const { authorizeModel, modelCatalog } = await import('../extension/providers/catalog.js');
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  let listing = { modelIds: ['original'] };
  globalThis.chrome = {
    runtime: {
      getURL: path => path,
      async sendNativeMessage(_host, { op }) {
        if (op === 'v2-deepseek-status') return { connected: false };
        if (op === 'v2-status') return { connected: true, selected: 'reader', generation: 1 };
        return { connected: true, ...listing };
      },
    },
    storage: { local: memoryStorage() },
  };
  try {
    await invalidateAccount();
    const [original] = (await modelCatalog('refresh')).models;
    assert.equal(original.name, 'original');
    assert.deepEqual(original.input, ['text']);
    assert.deepEqual(original.thinkingLevels, ['off']);
    assert.deepEqual(original.speedTiers, []);
    listing = { modelIds: ['new', 'audio'], capabilities: {
      new: { additional_speed_tiers: ['fast'], supported_reasoning_levels: [{ effort: 'high' }] },
      audio: { input_modalities: ['audio'] },
    } };
    assert.deepEqual((await modelCatalog('refresh')).models, [original]);
    now += 5 * 60 * 1000;
    const { models } = await modelCatalog('refresh');
    assert.deepEqual(models.map(model => model.id), ['new']);
    assert.deepEqual(models[0].speedTiers, ['default', 'fast']);
    assert.deepEqual(models[0].thinkingLevels, ['high']);
    assert.deepEqual((await modelCatalog('preview')).models, models);
    await assert.rejects(authorizeModel(original), { code: 'MODEL_UNAVAILABLE' });
    listing.capabilities.new = { service_tiers: [], supported_reasoning_levels: [] };
    now += 5 * 60 * 1000;
    const { authorizedModel } = await authorizeModel(models[0]);
    assert.deepEqual(authorizedModel.speedTiers, []);
    assert.deepEqual(authorizedModel.thinkingLevels, ['off']);
  } finally {
    await invalidateAccount();
    delete globalThis.chrome;
  }
});
