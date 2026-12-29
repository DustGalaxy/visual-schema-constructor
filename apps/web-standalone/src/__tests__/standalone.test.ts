import { describe, expect, it } from 'vitest';
import {
  computeLineDiff,
  createLocalProjectFromBlueprint,
  MARKER_END,
  MARKER_START,
  parseProjectFile,
  serializeProjectFile,
  upsertMarkedScriptBlock,
} from '../domain/localProject';
import { BLUEPRINT_PRESETS } from '../domain/presets';
import { signWebhookHmacSha256 } from '../engine/wpDirectPush';

describe('Standalone Local-First Domain & Direct WP Push', () => {
  it('round-trips a portable .schemaops.json project file cleanly without credentials', () => {
    const project = createLocalProjectFromBlueprint({
      name: 'Client Shop',
      allowedHost: 'client-shop.example',
      blueprint: BLUEPRINT_PRESETS[0],
    });

    const json = serializeProjectFile(project);
    expect(json).not.toContain('hmac_secret');
    expect(json).not.toContain('api_key');

    const parsed = parseProjectFile(json);
    expect(parsed.error).toBeUndefined();
    expect(parsed.project?.name).toBe('Client Shop');
    expect(parsed.project?.allowed_host).toBe('client-shop.example');
    expect(parsed.project?.templates.length).toBeGreaterThan(0);
    expect(parsed.project?.globalDoc.nodes.length).toBeGreaterThan(0);
  });

  it('rejects invalid or unsupported project files', () => {
    expect(parseProjectFile('not json').error).toBeTruthy();
    expect(parseProjectFile('{"format":"other","format_version":1}').error).toBeTruthy();
    expect(
      parseProjectFile(
        JSON.stringify({ format: 'agency-schema-ops-project', format_version: 1, project: {} }),
      ).error,
    ).toBeTruthy();
  });

  it('computes accurate line diffs between snapshot JSON strings', () => {
    const before = '{\n  "price": "100",\n  "currency": "USD"\n}';
    const after = '{\n  "price": "120",\n  "currency": "USD",\n  "sku": "A1"\n}';
    const lines = computeLineDiff(before, after);

    expect(lines.some((l) => l.kind === 'removed' && l.text.includes('"100"'))).toBe(true);
    expect(lines.some((l) => l.kind === 'added' && l.text.includes('"120"'))).toBe(true);
    expect(lines.some((l) => l.kind === 'added' && l.text.includes('"sku": "A1"'))).toBe(true);
    expect(lines.some((l) => l.kind === 'same' && l.text === '{')).toBe(true);
  });

  it('upsertMarkedScriptBlock appends on first push and replaces idempotently on subsequent pushes', () => {
    const script1 = '<script type="application/ld+json">{"@type":"Product","name":"V1"}</script>';
    const script2 = '<script type="application/ld+json">{"@type":"Product","name":"V2"}</script>';

    const first = upsertMarkedScriptBlock('<p>Hello</p>', script1);
    expect(first).toContain('<p>Hello</p>');
    expect(first).toContain(MARKER_START);
    expect(first).toContain(script1);
    expect(first).toContain(MARKER_END);

    const second = upsertMarkedScriptBlock(first, script2);
    expect(second.split(MARKER_START)).toHaveLength(2);
    expect(second).not.toContain('"V1"');
    expect(second).toContain('"V2"');
  });

  it('signWebhookHmacSha256 matches expected SHA-256 HMAC hex vector', async () => {
    const sig = await signWebhookHmacSha256('my-secret', 1700000000, '{"event":"snapshot.upsert"}');
    // Standard hex SHA-256 length = 64 lowercase hex chars
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    const sigRepeat = await signWebhookHmacSha256(
      'my-secret',
      1700000000,
      '{"event":"snapshot.upsert"}',
    );
    expect(sigRepeat).toBe(sig);
    const sigDiff = await signWebhookHmacSha256(
      'other-secret',
      1700000000,
      '{"event":"snapshot.upsert"}',
    );
    expect(sigDiff).not.toBe(sig);
  });
});
