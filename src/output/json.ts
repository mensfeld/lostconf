/**
 * JSON output formatter
 */

import type { ValidationResult } from '../core/types.js';
import type { Formatter } from './formatter.js';

/** JSON formatter */
export const jsonFormatter: Formatter = {
  format(result: ValidationResult): string {
    // The JSON schema is findings and summary; failed configs go to stderr
    return JSON.stringify({ findings: result.findings, summary: result.summary }, null, 2);
  }
};

/** Create JSON formatter */
export function createJsonFormatter(): Formatter {
  return jsonFormatter;
}
