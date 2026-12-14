import { getSupportedThinkingLevels } from '@earendil-works/pi-ai/models';
import { directories, authorizedListing, unavailableModel } from './grant.js';

let catalog;

export function bundledModels() {
  catalog ??= fetch(chrome.runtime.getURL('providers/catalog.json')).then(r => r.json())
    .then(items => new Map(items.map(model => [model.id, {
      ...model, thinkingLevels: getSupportedThinkingLevels(model), speedTiers: model.provider === 'openai' ? ['default', 'fast'] : [],
    }]))).catch(error => { catalog = undefined; throw error; });
  return catalog;
}

function openAIModel(id, bundled, listing) {
  const info = listing.capabilities?.[id] || {};
  if (info.input_modalities && !info.input_modalities.includes('text')) return;
  const model = { ...bundled, id, name: listing.names?.[id] || bundled?.name || id,
    provider: 'openai', api: 'openai-responses', baseUrl: 'https://api.openai.com/v1', type: 'chat' };
  if (!bundled) {
    // Subscription listings do not quote API prices. The SDK requires numeric rates.
    model.cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    model.input = ['text'];
    model.reasoning = false;
    model.thinkingLevels = ['off'];
    model.speedTiers = [];
  }
  if (info.context_window > 0) model.contextWindow = info.context_window;
  if (info.input_modalities) model.input = ['text', 'image'].filter(type => info.input_modalities.includes(type));
  if (info.service_tiers || info.additional_speed_tiers) {
    const fast = info.service_tiers?.some(tier => tier.id === 'priority') ?? info.additional_speed_tiers?.includes('fast');
    model.speedTiers = fast ? ['default', 'fast'] : [];
  }
  if (info.supported_reasoning_levels) {
    const efforts = new Set(info.supported_reasoning_levels.map(level => level.effort));
    const levels = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
    model.reasoning = levels.some(level => efforts.has(level));
    model.thinkingLevelMap = { off: efforts.has('none') ? 'none' : null };
    for (const level of levels) model.thinkingLevelMap[level] = efforts.has(level) ? level : null;
    model.thinkingLevels = getSupportedThinkingLevels(model);
  }
  return model;
}

function listedModel(provider, id, listing, byId) {
  const model = byId.get(id);
  if (model && model.provider !== provider) return;
  if (provider === 'openai') return openAIModel(id, model, listing);
  if (model) return { ...model, name: listing.names?.[id] || model.name };
}

export async function authorizeModel({ id, provider }) {
  const [listing, byId] = await Promise.all([authorizedListing(id, provider), bundledModels()]);
  const authorizedModel = listedModel(provider, id, listing, byId);
  if (!authorizedModel) throw unavailableModel(id);
  return { authorizedModel, generation: listing.generation };
}

export async function modelCatalog(mode) {
  const preview = mode === 'preview';
  const listings = await Promise.allSettled(Object.values(directories).map(directory =>
    preview ? directory.cachedAccount() : directory.account(mode === 'refresh')));
  const byId = await bundledModels();
  const models = [];
  let expires;
  for (const [index, provider] of Object.keys(directories).entries()) {
    const result = listings[index];
    if (!result.value) continue;
    expires = Math.min(expires ?? Infinity, result.value.expires);
    for (const id of result.value.modelIds) {
      const model = listedModel(provider, id, result.value, byId);
      if (model) models.push(model);
    }
  }
  const failed = listings.find(result => result.status === 'rejected');
  if (expires === undefined && failed) throw failed.reason;
  return { connected: expires !== undefined || (preview ? null : false), models, expires };
}
