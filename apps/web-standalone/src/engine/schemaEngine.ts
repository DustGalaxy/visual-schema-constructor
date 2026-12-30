import init, {
  compile_and_validate_json,
  get_builtin_vocab_json,
  get_default_rules_json,
} from '../wasm/pkg/schema_wasm.js';
import type { CompileOutcome, RawLayers, RuleSet, SchemaVocab } from '../domain/types';

let initialized = false;
let initPromise: Promise<void> | null = null;
let cachedVocab: SchemaVocab | null = null;
let cachedRules: RuleSet | null = null;

export async function initSchemaEngine(): Promise<void> {
  if (initialized) {
    return;
  }
  if (!initPromise) {
    initPromise = (async () => {
      await init();
      cachedVocab = JSON.parse(get_builtin_vocab_json()) as SchemaVocab;
      cachedRules = JSON.parse(get_default_rules_json()) as RuleSet;
      initialized = true;
    })();
  }
  return initPromise;
}

export function isSchemaEngineReady(): boolean {
  return initialized;
}

export function getVocab(): SchemaVocab | null {
  return cachedVocab;
}

export function getRules(): RuleSet | null {
  return cachedRules;
}

export function compileAndValidate(layers: RawLayers): CompileOutcome {
  if (!initialized) {
    throw new Error('Schema WASM engine is not initialized yet');
  }
  // Pass undefined for default vocab & rules so WASM uses its cached OnceLock full Schema.org vocabulary
  // without re-parsing the full vocabulary JSON on every edit.
  const raw = compile_and_validate_json(JSON.stringify(layers), undefined, undefined);
  return JSON.parse(raw) as CompileOutcome;
}
