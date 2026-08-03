import { NumberField, SelectField, TextField, FormSection } from '../components/fields';
import { reviewArchitecture } from '../engine/architecture';
import {
  COOLING,
  ELECTRICAL_REDUNDANCY,
  MECHANICAL_REDUNDANCY,
  REGIONS,
  REGION_GROUPS,
  TIER_LABELS,
} from '../engine/reference';
import type {
  Architecture,
  CoolingKey,
  ElectricalRedundancyKey,
  MechanicalRedundancyKey,
  ModelInputs,
  RegionKey,
} from '../engine/types';
import { num } from '../format';
import type { Patch } from './types';

interface Props {
  inputs: ModelInputs;
  architecture: Architecture;
  patch: Patch;
  onReseed: () => void;
}

export function ArchitectureStage({ inputs, architecture, patch, onReseed }: Props) {
  const t = inputs.technical;
  const cooling = COOLING[t.coolingType];
  const electrical = ELECTRICAL_REDUNDANCY[t.electricalRedundancy];
  const mechanical = MECHANICAL_REDUNDANCY[t.mechanicalRedundancy];
  const region = REGIONS[t.region];
  const review = reviewArchitecture(t, architecture);

  return (
    <>
      <div className={`architectureStatus ${review.alignment === 'aligned' ? '' : review.alignment}`}>
        <div>
          <span>DESIGN REVIEW</span>
          <b>{review.headline}</b>
        </div>
        <p>{review.summary}</p>
      </div>

      <FormSection title="Project and site">
        <TextField
          label="Project name"
          value={t.projectName}
          onChange={(value) => patch('technical', 'projectName', value)}
        />
        <SelectField<RegionKey>
          label="Region"
          value={t.region}
          groups={REGION_GROUPS.map((group) => ({
            label: group.country,
            options: group.keys.map((key) => ({ value: key, label: REGIONS[key].label })),
          }))}
          note={
            <>
              Tariff ${region.tariffUsdPerKwh.toFixed(3)}/kWh · cost index{' '}
              {region.costIndex.toFixed(2)} · tax {region.taxRatePct}% · grid{' '}
              {region.gridIntensityKgPerKwh.toFixed(2)} kg/kWh
              {region.note ? (
                <>
                  <br />
                  {region.note}
                </>
              ) : null}
            </>
          }
          onChange={(value) => patch('technical', 'region', value)}
        />
        <NumberField
          label="Critical IT load at full build-out"
          value={t.itLoadMw}
          unit="MW"
          step={1}
          min={1}
          onChange={(value) => patch('technical', 'itLoadMw', value)}
        />
        <NumberField
          label="Model horizon"
          value={t.horizonYears}
          unit="years"
          step={1}
          min={5}
          max={40}
          onChange={(value) => patch('technical', 'horizonYears', value)}
        />
      </FormSection>

      <FormSection title="Electrical and mechanical architecture">
        <SelectField<ElectricalRedundancyKey>
          label="Electrical redundancy"
          value={t.electricalRedundancy}
          options={Object.values(ELECTRICAL_REDUNDANCY).map((r) => ({
            value: r.key,
            label: r.label,
          }))}
          note={
            <>
              {TIER_LABELS[electrical.tierLevel]} · installs{' '}
              {electrical.factor.toFixed(2)}× critical plant · capex{' '}
              {electrical.costFactor.toFixed(2)}× vs N+1
              <br />
              {electrical.note}
            </>
          }
          onChange={(value) => patch('technical', 'electricalRedundancy', value)}
        />
        <SelectField<MechanicalRedundancyKey>
          label="Mechanical redundancy"
          value={t.mechanicalRedundancy}
          options={Object.values(MECHANICAL_REDUNDANCY).map((r) => ({
            value: r.key,
            label: r.label,
          }))}
          note={
            <>
              {TIER_LABELS[mechanical.tierLevel]} · installs{' '}
              {mechanical.factor.toFixed(2)}× cooling plant · capex{' '}
              {mechanical.costFactor.toFixed(2)}× vs N+1
              <br />
              {mechanical.note}
            </>
          }
          onChange={(value) => patch('technical', 'mechanicalRedundancy', value)}
        />
        <SelectField<CoolingKey>
          label="Cooling topology"
          value={t.coolingType}
          options={Object.values(COOLING).map((c) => ({ value: c.key, label: c.label }))}
          note={`Ceiling ${cooling.maxRackDensityKw} kW/rack · PUE floor ${cooling.pueFloor.toFixed(2)} · WUE ${cooling.wueLitresPerKwh.toFixed(2)} L/kWh`}
          onChange={(value) => patch('technical', 'coolingType', value)}
        />
        <NumberField
          label="Design rack density"
          value={t.rackDensityKw}
          unit="kW/rack"
          step={1}
          min={1}
          note={`${num(architecture.rackCount)} racks at this density`}
          onChange={(value) => patch('technical', 'rackDensityKw', value)}
        />
        <NumberField
          label="Design PUE"
          value={t.pue}
          unit="×"
          step={0.01}
          min={1}
          note={`${region.label} band ${region.puePlausible[0].toFixed(2)}–${region.puePlausible[1].toFixed(2)}`}
          onChange={(value) => patch('technical', 'pue', value)}
        />
        <NumberField
          label="Average IT utilisation"
          value={t.itUtilisationPct}
          unit="%"
          step={1}
          min={1}
          max={100}
          note="Drives energy consumption, not billed capacity"
          onChange={(value) => patch('technical', 'itUtilisationPct', value)}
        />
      </FormSection>

      <FormSection title="Delivery programme">
        <NumberField
          label="Delivery phases"
          value={t.phases}
          unit="count"
          step={1}
          min={1}
          max={12}
          note={`${(t.itLoadMw / Math.max(1, t.phases)).toFixed(1)} MW per phase`}
          onChange={(value) => patch('technical', 'phases', Math.max(1, Math.round(value)))}
        />
        <NumberField
          label="Months between phase starts"
          value={t.phaseSpacingMonths}
          unit="months"
          step={1}
          min={0}
          onChange={(value) => patch('technical', 'phaseSpacingMonths', value)}
        />
        <NumberField
          label="Construction duration per phase"
          value={t.constructionMonths}
          unit="months"
          step={1}
          min={1}
          note={`Final COD month ${architecture.finalCodMonth}`}
          onChange={(value) => patch('technical', 'constructionMonths', value)}
        />
      </FormSection>

      <div className="architectureGrid">
        {review.cards.map((card) => (
          <article key={card.discipline}>
            <span>{card.discipline}</span>
            <h3>{card.title}</h3>
            <p>{card.body}</p>
            <small>{card.footnote}</small>
          </article>
        ))}
      </div>

      <div className="actionBar">
        <div>
          <span>Region and topology reference data</span>
          <b>{region.label}</b>
        </div>
        <button type="button" className="outlineButton" onClick={onReseed}>
          Re-seed cost basis, tariff and tax from reference data
        </button>
      </div>
    </>
  );
}
