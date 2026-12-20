// Every check returns a list of issues.
//  error  = blocks the next stage / gate
//  warn   = allowed, but shown
//  review = a human must look at it at the next gate (e.g. single-source fact, manual quote, custom scene)
export type Level = 'error' | 'warn' | 'review';
export interface Issue {
  level: Level;
  code: string;
  message: string;
  where?: string;
}
export interface CheckResult {
  check: string;
  ok: boolean; // no errors
  issues: Issue[];
}

export class Collector {
  issues: Issue[] = [];
  constructor(public check: string) {}
  error(code: string, message: string, where?: string) {
    this.issues.push({ level: 'error', code, message, where });
  }
  warn(code: string, message: string, where?: string) {
    this.issues.push({ level: 'warn', code, message, where });
  }
  review(code: string, message: string, where?: string) {
    this.issues.push({ level: 'review', code, message, where });
  }
  /** Run fn, turning thrown validation errors into issues. */
  guard<T>(fn: () => T): T | undefined {
    try {
      return fn();
    } catch (e: any) {
      if (e?.issues) for (const m of e.issues as string[]) this.error('schema', m, e.file);
      else this.error('exception', String(e?.message ?? e));
      return undefined;
    }
  }
  result(): CheckResult {
    return { check: this.check, ok: !this.issues.some((i) => i.level === 'error'), issues: this.issues };
  }
}

export function formatResult(r: CheckResult): string {
  const icon = { error: '✗', warn: '!', review: '👁' } as const;
  const head = `${r.ok ? '✓' : '✗'} ${r.check}${r.issues.length ? '' : ' — all good'}`;
  return [head, ...r.issues.map((i) => `   ${icon[i.level]} [${i.code}] ${i.message}${i.where ? `  (${i.where})` : ''}`)].join('\n');
}
