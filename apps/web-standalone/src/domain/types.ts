export type LayerKey = 'global' | 'template' | 'override';

export type EditorTab = LayerKey | 'variables';

export type EditorMode = 'inspector' | 'dsl';

export interface NodeIr {
  id: string;
  '@id'?: string;
  '@type'?: string | string[];
  disabled?: boolean;
  $if?: string;
  fields: Record<string, unknown>;
}

export interface GraphDocument {
  ir_version: number;
  nodes: NodeIr[];
}

export interface RawLayers {
  global: GraphDocument | null;
  template: GraphDocument | null;
  override_doc: GraphDocument | null;
  variables: Record<string, unknown>;
  base_host: string | null;
  is_paginated: boolean;
  previous_price: number | null;
  previous_prices?: Record<string, number>;
}

export type Severity = 'error' | 'warning';

export type GateLayer = 'schema_core' | 'rich_results' | 'security_sanity';

export type GateStatus = 'pass' | 'warning' | 'error';

export interface Diagnostic {
  layer: GateLayer;
  severity: Severity;
  code: string;
  node_id: string | null;
  field: string | null;
  message: string;
}

export interface EmittedSnapshot {
  compiled_jsonld: Record<string, unknown>;
  script: string;
  sha256: string;
  gate_status: GateStatus;
  diagnostics: Diagnostic[];
}

export type CompileOutcome =
  | ({ status: 'emitted' } & EmittedSnapshot)
  | {
      status: 'blocked';
      compiled_jsonld: Record<string, unknown>;
      diagnostics: Diagnostic[];
    };

export interface TypeDef {
  parents: string[];
  description: string;
}

export interface PropDef {
  domains: string[];
  ranges: string[];
  description: string;
}

export interface SchemaVocab {
  version: string;
  types: Record<string, TypeDef>;
  properties: Record<string, PropDef>;
}

export interface TypeRule {
  kind?: 'rich_results' | 'schema_structure';
  verified_at?: string;
  source_url?: string;
  required: string[];
  required_any_of?: string[][];
  recommended: string[];
}

export interface RuleSet {
  version: string;
  types: Record<string, TypeRule>;
}

export interface TemplateEntry {
  id: string;
  name: string;
  matchRule: string;
  doc: GraphDocument;
}

export interface BlueprintPreset {
  id: string;
  name: string;
  description: string;
  baseHost: string;
  isPaginated: boolean;
  previousPrice: number | null;
  global: GraphDocument;
  template: GraphDocument;
  templates?: TemplateEntry[];
  overrideDoc: GraphDocument;
  variables: Record<string, unknown>;
}

export interface DiscoveredPostType {
  slug: string;
  label: string;
  has_archive: boolean;
}

export interface DiscoveredTaxonomy {
  slug: string;
  label: string;
  object_types: string[];
}

export interface DiscoveredField {
  key: string;
  label: string;
  source: string;
  value_type: string;
}

export interface ConnectorDiscovery {
  site_url: string;
  wp_version: string;
  env_type: string;
  webhook_url?: string | null;
  post_types: DiscoveredPostType[];
  taxonomies: DiscoveredTaxonomy[];
  fields: DiscoveredField[];
  updated_at: string;
}

export const MVP_SCHEMA_TYPES = [
  'Organization',
  'LocalBusiness',
  'WebSite',
  'BreadcrumbList',
  'Article',
  'BlogPosting',
  'Product',
  'Service',
  'Person',
  'FAQPage',
] as const;

export const COMMON_VARIABLES = [
  'site.url',
  'page.url',
  'global.brand_name',
  'global.phone',
  'wp.post_title',
  'wp.post_modified',
  'wp.featured_image',
  'wc.price',
  'wc.sale_price',
  'wc.currency',
  'acf.faq_items',
] as const;
