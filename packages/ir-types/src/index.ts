/**
 * Generated TypeScript definitions and JSON Schema types for the gigi-ui IR.
 * Replaced with schema-generated types in PR-06 (RFC-001 §7.1, D-25).
 */

export const IR_VERSION = 1 as const;

export interface IrHeader {
  readonly ir_version: typeof IR_VERSION;
  readonly app_name: string;
}
