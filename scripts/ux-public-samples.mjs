// Generate/check a finite, public-only sample catalogue. No database, auth, or broker imports.
// Run: node --experimental-strip-types scripts/ux-public-samples.mjs [--check]
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { computeSignal, runMonteCarloBacktest } from '@alphabot/quant';
import { scenarioDataset, ENGINE } from '../apps/web/src/app/api/v1/ux-lab/experiments/scenarios.ts';
import { PUBLIC_BEHAVIORS, PUBLIC_SCENARIOS, PUBLIC_SEED, publicStrategyConfig } from '../apps/web/src/lib/public-strategy-demo.ts';
const destination = new URL('../apps/web/src/app/ux-lab/sample-data/public-samples.json', import.meta.url);
export function generatePublicSamples() {
  const samples = {}; const datasets = {};
  for (const scenario of Object.keys(PUBLIC_SCENARIOS)) {
    const dataset = scenarioDataset([publicStrategyConfig('balanced')], scenario, PUBLIC_SEED);
    datasets[scenario] = dataset;
    for (const behavior of Object.keys(PUBLIC_BEHAVIORS)) {
      const config = publicStrategyConfig(behavior); const bars = dataset.bars[config.symbols[0]];
      const signal = computeSignal({ closes1h: bars['1h'].map(b => b.close), closes24h: bars['24h'].map(b => b.close), holding: false, entryK: config.stdDevEntryMultiplier });
      const calculation = runMonteCarloBacktest({ profile: config, barsBySymbolTf: dataset.bars, seed: PUBLIC_SEED });
      assert.ok(Object.values(calculation.metrics).every(Number.isFinite));
      samples[`${behavior}.${scenario}`] = { source: 'synthetic', kind: 'precomputed-public-sample', engine: ENGINE, behavior, scenario, seed: PUBLIC_SEED, config, configHash: createHash('sha256').update(JSON.stringify(config)).digest('hex'), dataHash: dataset.dataHash, generatorVersion: dataset.generatorVersion, signal, ...calculation };
    }
  }
  return { formatVersion: 1, description: 'Precomputed synthetic samples from the existing Alphabot engine; not historical performance or account records.', datasets, samples };
}
const content = JSON.stringify(generatePublicSamples(), null, 2) + '\n';
if (process.argv.includes('--check')) { assert.equal(readFileSync(destination, 'utf8'), content, 'Public sample catalogue must match the current engine and generator'); console.log('PASS: all nine public samples reproduce exactly from the existing quant engine and seeded generator.'); }
else { writeFileSync(destination, content); console.log('Generated nine public synthetic samples with seed 42.'); }
