/**
 * fast-formula-parser ships no types. Only the surface the evaluator uses is declared.
 */
declare module 'fast-formula-parser' {
  export interface CellRefArg { sheet: string; row: number; col: number }
  export interface RangeRefArg { sheet: string; from: { row: number; col: number }; to: { row: number; col: number } }
  export interface ParserOptions {
    functions?: Record<string, (...args: unknown[]) => unknown>;
    onCell?: (ref: CellRefArg) => unknown;
    onRange?: (ref: RangeRefArg) => unknown;
    onVariable?: (name: string, sheet: string) => unknown;
  }
  export class FormulaError extends Error {
    static VALUE: FormulaError;
    static NUM: FormulaError;
    static DIV0: FormulaError;
    static NA: FormulaError;
    _error: string;
  }
  export default class FormulaParser {
    static FormulaError: typeof FormulaError;
    constructor(options?: ParserOptions);
    functions: Record<string, unknown>;
    parse(formula: string, position: { sheet: string; row: number; col: number }, allowReturnArray?: boolean): unknown;
  }
}
