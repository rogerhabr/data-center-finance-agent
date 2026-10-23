import { useState } from 'react';
import type { SensitivityRequest } from '../engine/sensitivity.js';
import { SHEET_DESCRIPTIONS, SHEET_NAMES } from '../excel/sheets.js';
import type { CheckResult, ModelInputs, ModelResults } from '../engine/types.js';
import { bytes, usd } from '../format.js';

interface Props {
  inputs: ModelInputs;
  results: ModelResults;
  checks: readonly CheckResult[];
  appVersion: string;
  sensitivity?: SensitivityRequest;
}

interface Delivered {
  fileName: string;
  size: number;
  at: Date;
}


export function ExportStage({ inputs, results, checks, appVersion, sensitivity }: Props) {
  const sheetCount = SHEET_NAMES.length;
  const [busy, setBusy] = useState(false);
  const [delivered, setDelivered] = useState<Delivered | null>(null);
  const [error, setError] = useState<string | null>(null);

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      // The workbook writer carries ExcelJS with it, so it is only fetched when
      // the user actually asks for a file.
      const { buildWorkbook, workbookFileName, workbookToBlob } = await import(
        '../excel/workbook.js'
      );
      const at = new Date();
      const wb = buildWorkbook(
        inputs,
        results,
        checks,
        { generatedAt: at, appVersion },
        sensitivity ? [sensitivity] : [],
      );
      const blob = await workbookToBlob(wb);
      const fileName = workbookFileName(inputs, at);

      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      // Revoke on the next tick so Safari has taken the blob before it is released.
      setTimeout(() => URL.revokeObjectURL(url), 0);

      setDelivered({ fileName, size: blob.size, at });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  /**
   * The case file for an on-demand audit in Claude Code ("audit model X").
   *
   * Inputs only, by design: the audit (scripts/audit/packet.ts) re-runs the
   * engine on them, so it always judges the case on the current engine and
   * never on figures a stale build computed. Saved to the user's machine, never
   * uploaded, so deal data stays where it already is.
   */
  const downloadCase = () => {
    const at = new Date();
    const slug = (inputs.technical.projectName || 'data-center')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    const body = JSON.stringify(
      { format: 'dcfa-case', version: 1, appVersion, exportedAt: at.toISOString(), name: inputs.technical.projectName, inputs },
      null,
      1,
    );
    const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${slug || 'data-center'}.case.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return (
    <>
      <div className="reviewSummary">
        <div>
          <span>WORKBOOK</span>
          <b>{sheetCount} linked sheets</b>
        </div>
        <div>
          <span>YEARS MODELLED</span>
          <b>{results.periods.length}</b>
        </div>
        <div>
          <span>TOTAL FUNDED COST</span>
          <b>{usd(results.capex.total)}</b>
        </div>
        <div>
          <span>STABILISED EBITDA</span>
          <b>{usd(results.stabilisedEbitda)}</b>
        </div>
      </div>

      <section className="formSection">
        <h2>Sheets</h2>
        <div className="sheetList">
          {SHEET_NAMES.map((name, index) => (
            <div key={name}>
              <b>
                {String(index + 1).padStart(2, '0')} {name}
              </b>
              <small>{SHEET_DESCRIPTIONS[name]}</small>
            </div>
          ))}
        </div>
      </section>

      <div className="downloadPanel">
        <div>
          <h2>
            Generate the ten-sheet Excel model
          </h2>
          <p>Every schedule is a live formula reading from the Inputs sheet.</p>
        </div>
        <button type="button" className="actionPrimary excelDownload" onClick={generate} disabled={busy}>
          {busy ? 'Building workbook…' : 'Download .xlsx'}
        </button>
      </div>

      <div className="downloadPanel">
        <div>
          <h2>Case file for an audit</h2>
          <p>
            The inputs of this case, for an independent review in Claude Code: save it, then ask Claude to
            "audit model {inputs.technical.projectName || 'X'}". Stays on this machine.
          </p>
        </div>
        <button type="button" className="actionPrimary" onClick={downloadCase}>
          Download case file
        </button>
      </div>

      {delivered ? (
        <div className="successPanel">
          <b>{delivered.fileName}</b> — {bytes(delivered.size)}, {sheetCount} sheets,{' '}
          {results.periods.length} years.
        </div>
      ) : null}

      {error ? (
        <div className="errorPanel">
          <p>
            <b>The workbook could not be generated.</b>
          </p>
          <p>{error}</p>
          <p>Nothing was written to disk.</p>
        </div>
      ) : null}

      <div className="sheetRail">
        {SHEET_NAMES.map((name) => (
          <span key={name}>{name.toUpperCase()}</span>
        ))}
      </div>
    </>
  );
}
