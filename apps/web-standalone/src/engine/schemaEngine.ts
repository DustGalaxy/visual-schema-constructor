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
let cachedVocabJson: string | undefined;
let cachedRulesJson: string | undefined;

export async function initSchemaEngine(): Promise<void> {
  if (initialized) {
    return;
  }
  if (!initPromise) {
    initPromise = (async () => {
      await init();
      cachedVocabJson = get_builtin_vocab_json();
      cachedRulesJson = get_default_rules_json();
      cachedVocab = JSON.parse(cachedVocabJson) as SchemaVocab;
      cachedRules = JSON.parse(cachedRulesJson) as RuleSet;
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
  const raw = compile_and_validate_json(
    JSON.stringify(layers),
    cachedVocabJson,
    cachedRulesJson,
  );
  return JSON.parse(raw) as CompileOutcome;
}
