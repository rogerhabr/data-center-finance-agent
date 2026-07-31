import { useState } from 'react';
import type { DealAnalysis } from '../deals/types';
import type { SensitivityRequest } from '../engine/sensitivity';
import { SHEET_DESCRIPTIONS, SHEET_NAMES } from '../excel/sheets';
import type { CheckResult, ModelInputs, ModelResults } from '../engine/types';
import { bytes, usd } from '../format';

interface Props {
  inputs: ModelInputs;
  results: ModelResults;
  checks: readonly CheckResult[];
  appVersion: string;
  deal?: DealAnalysis;
  sensitivity?: SensitivityRequest;
}

interface Delivered {
  fileName: string;
  size: number;
  at: Date;
}


export function ExportStage({ inputs, results, checks, appVersion, deal, sensitivity }: Props) {
  const sheetCount = SHEET_NAMES.length + (deal ? 1 : 0);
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
        '../excel/workbook'
      );
      const at = new Date();
      const wb = buildWorkbook(
        inputs,
        results,
        checks,
        { generatedAt: at, appVersion },
        deal,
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
        <h2>What the file contains</h2>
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
            {`Generate the ${sheetCount === 10 ? 'ten' : 'eleven'}-sheet Excel model`}
          </h2>
          <p>
            Every schedule is written as a live formula reading from the Inputs sheet, so the
            workbook keeps working after you change an assumption in Excel. Debt is sized on funded
            cost rather than on a DSCR target, so there are no circular references and no iterative
            calculation to enable. Three things are fixed at generation because they change the shape
            of the grid rather than a number: the phase row count, the column count from the model
            horizon, and the average drawdown period behind interest during construction.
          </p>
          {deal ? (
            <p className="dealExportNote">
              A tenth sheet carries the attached <b>{deal.label}</b> analysis: the source
              document&rsquo;s assumptions, outputs and sensitivity grids, this model&rsquo;s answer
              for the same case, and the methodology differences between them. Those figures are
              transcribed and fixed at generation — they do not recalculate. The exported file
              inherits the source document&rsquo;s marking: <b>{deal.classification}</b>.
            </p>
          ) : null}
        </div>
        <button type="button" className="actionPrimary excelDownload" onClick={generate} disabled={busy}>
          {busy ? 'Building workbook…' : 'Download .xlsx'}
        </button>
      </div>

      {delivered ? (
        <div className="successPanel">
          <b>{delivered.fileName}</b> generated — {bytes(delivered.size)}, {sheetCount}{' '}
          sheets, {results.periods.length} modelled years. Excel will recalculate the whole workbook
          when it opens.
        </div>
      ) : null}

      {error ? (
        <div className="errorPanel">
          <p>
            <b>The workbook could not be generated.</b>
          </p>
          <p>{error}</p>
          <p>
            Nothing was written to disk. Adjust the inputs and try again — if it repeats, the browser
            console carries the full stack.
          </p>
        </div>
      ) : null}

      <div className="sheetRail">
        {SHEET_NAMES.map((name) => (
          <span key={name}>{name.toUpperCase()}</span>
        ))}
        {deal ? <span className="dealChip">DEAL ANALYSIS</span> : null}
      </div>
    </>
  );
}
