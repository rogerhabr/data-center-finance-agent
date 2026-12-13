import { heatCapacityFromLoadShares } from '../engine/coolingDelivery.js';
import { DateField, DerivedField, NumberField, SelectField, TextField, FormSection } from '../components/fields.js';
import { designDayC } from '../engine/climate.js';
import { reviewArchitecture } from '../engine/architecture.js';
import {
  COOLING_FIELD_LABEL,
  ELECTRICAL_REDUNDANCY,
  MECHANICAL_REDUNDANCY,
  PUE_ANNUAL_LABEL,
  PUE_DESIGN_DAY_LABEL,
  REGIONS,
  REGION_GROUPS,
  TIER_LABELS,
  overallTierLevel,
  pueBandFor,
} from '../engine/reference.js';
import type {
  Architecture,
  CoolingKey,
  ElectricalRedundancyKey,
  MechanicalRedundancyKey,
  ModelInputs,
  RegionKey,
} from '../engine/types.js';
import { AI_PLATFORMS, PLATFORMS_CHECKED_ON, findPlatform } from '../engine/platforms.js';
import { CDU_APPROACH_C } from '../engine/thermal.js';
import { adviceFor, type Advice } from '../engine/advice.js';
import { gapFor, type BenchmarkGap } from '../engine/benchmark.js';
import type { FieldEdit } from '../collab.js';
import { FreeCoolingRubric } from '../components/FreeCoolingRubric.js';
import { HydraulicsRubric } from '../components/HydraulicsRubric.js';
import { coolingTechnologyNote, kwOrUnknown } from './coolingNotes.js';
import type { Patch } from './types.js';
import { COOLING_OPTIONS, coolingProfileFor } from '../engine/coolingProfile.js';

interface Props {
  inputs: ModelInputs;
  architecture: Architecture;
  patch: Patch;
  /** Changing the site moves a seeded design day to the new station. */
  onRegionChange: (region: RegionKey) => void;
  onReseed: () => void;
  /** Sizes the DLC and air totals from a chosen platform. */
  onPlatformChange: (platformId: string) => void;
  /** Seeds the conventional redundancy for a tier. Both stay editable after. */
  onTargetTierChange: (tier: ModelInputs['technical']['targetTierLevel']) => void;
  /** Fills the loop fields with typical values for the chosen topology, on request. */
  onSeedLoops: () => void;
  advice: Advice[];
  /** How far each entered value sits from the reference for this case. */
  gaps: BenchmarkGap[];
  /** Who last changed a field, on a shared model. */
  editOn: (section: string, key: string) => FieldEdit | undefined;
}

export function ArchitectureStage({
  inputs,
  architecture,
  patch,
  onRegionChange,
  onReseed,
  onSeedLoops,
  onPlatformChange,
  onTargetTierChange,
  advice, gaps, editOn }: Props) {
  const t = inputs.technical;
  const cooling = coolingProfileFor(t, architecture.deployment);
  const electrical = ELECTRICAL_REDUNDANCY[t.electricalRedundancy];
  const mechanical = MECHANICAL_REDUNDANCY[t.mechanicalRedundancy];
  const region = REGIONS[t.region];
  // The band `pue-vs-climate` judges against. See the note on the derived PUE field.
  const pueBand = pueBandFor(region, architecture.deployment.liquidHeatSharePct);
  const supportedTier = overallTierLevel(t.electricalRedundancy, t.mechanicalRedundancy);
  const thermal = architecture.thermal;
  const deployment = architecture.deployment;
  const coolingDelivery = architecture.coolingDelivery;
  const airCooling = architecture.airCooling;
  const platform = t.platformId ? findPlatform(t.platformId) : undefined;
  const loopsAreBlank =
    t.tcsSupplyTempC === 0 &&
    t.fwsLiquidSupplyTempC === 0 &&
    t.fwsAirSupplyTempC === 0;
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
          note={`$${region.tariffUsdPerKwh.toFixed(3)}/kWh · index ${region.costIndex.toFixed(2)} · tax ${region.taxRatePct}% · grid ${region.gridIntensityKgPerKwh.toFixed(2)} kg/kWh`}
          onChange={onRegionChange}
        />
        <div className="engField">
          <span>Critical IT load</span>
          <div>
            <b>{(deployment.totalItKw / 1000).toFixed(2)}</b>
            <b>MW</b>
          </div>

        </div>
        <NumberField
          label="Model horizon"
          value={t.horizonYears}
          unit="years"
          step={1}
          min={5}
          max={40}
          advice={adviceFor(advice, 'technical', 'horizonYears')}
            edit={editOn('technical', 'horizonYears')}
            onChange={(value) => patch('technical', 'horizonYears', value)}
        />
      </FormSection>


      <FormSection title="IT load by cooling method" className="loopSection">
        <SelectField<string>
          label="Size from platform"
          value={t.platformId}
          options={[
            { value: '', label: 'Enter manually' },
            ...AI_PLATFORMS.map((p) => ({
              value: p.id,
              label: `${p.vendor} ${p.label} — ${p.rackKw} kW/rack`,
            })),
          ]}
          note={
            platform
              ? `${platform.acceleratorsPerRack} accelerators · ${platform.heatToLiquidPct}% to liquid · ${platform.supportKwPerRack} kW support per rack · ${platform.status}`
              : `Reference checked ${PLATFORMS_CHECKED_ON}`
          }
          onChange={(value) => onPlatformChange(value)}
        />
        <NumberField
          label="DLC racks — total load"
          value={t.dlcLoadKw}
          unit="kW"
          step={100}
          min={0}
          note={`${(t.dlcLoadKw / 1000).toFixed(2)} MW · ${deployment.dlcRacks.toLocaleString()} racks`}
          advice={adviceFor(advice, 'technical', 'dlcLoadKw')}
            edit={editOn('technical', 'dlcLoadKw')}
            onChange={(value) => patch('technical', 'dlcLoadKw', value)}
        />
        <NumberField
          label="DLC rack density"
          value={t.dlcRackKw}
          unit="kW/rack"
          step={10}
          min={0}
          note={
            cooling.maxRackDensityKw > 0
              ? `Max ${cooling.maxRackDensityKw} kW for ${cooling.label}`
              : 'Select a liquid technology'
          }
          advice={adviceFor(advice, 'technical', 'dlcRackKw')}
            edit={editOn('technical', 'dlcRackKw')}
            gap={gapFor(gaps, 'technical', 'dlcRackKw')}
            onChange={(value) => patch('technical', 'dlcRackKw', value)}
        />
        <NumberField
          label="Air-cooled racks — total load"
          value={t.airLoadKw}
          unit="kW"
          step={50}
          min={0}
          note={`${(t.airLoadKw / 1000).toFixed(2)} MW · ${deployment.airRacks.toLocaleString()} racks`}
          edit={editOn('technical', 'airLoadKw')}
            onChange={(value) => patch('technical', 'airLoadKw', value)}
        />
        <NumberField
          label="Air rack density"
          value={t.airRackKw}
          unit="kW/rack"
          step={1}
          min={0}
          note={`${deployment.airRacks.toLocaleString()} racks`}
          advice={adviceFor(advice, 'technical', 'airRackKw')}
            edit={editOn('technical', 'airRackKw')}
            onChange={(value) => patch('technical', 'airRackKw', value)}
        />
        <div className="engField loopImplied">
          <span>Liquid share of heat</span>
          <div>
            <b>{deployment.liquidHeatSharePct.toFixed(0)}%</b>
          </div>
          <span className="fieldNote">
            {deployment.totalRacks.toLocaleString()} racks · avg{' '}
            {deployment.averageRackKw.toFixed(0)} kW
          </span>
        </div>
        {/*
          Delivery capacity, entered. Deliberately next to the loads it is so easily
          confused with: the loads say what the hall cools today, these say what each
          path is built to carry. The two are the same number only on a hall with no
          ramp, and the sum is allowed — expected — to exceed 100%.
        */}
        <NumberField
          label="Liquid cooling — built for"
          value={Math.round(coolingDelivery.liquidShareOfLoadPct * 10) / 10}
          unit="% of IT load"
          step={5}
          min={0}
          note={`${Math.round(coolingDelivery.liquidCapacityKw).toLocaleString()} kW to the liquid loop at ${coolingDelivery.capturePct.toFixed(0)}% capture (${coolingDelivery.captureBasis}) · ${Math.round(coolingDelivery.deployedLiquidKw).toLocaleString()} kW deployed`}
          advice={adviceFor(advice, 'technical', 'liquidCapacityPct')}
          edit={editOn('technical', 'liquidCapacityPct')}
          onChange={(value) => {
            // Entered as a share of the load; stored as the share of heat the plant is sized on.
            const heat = heatCapacityFromLoadShares(value, coolingDelivery.airShareOfLoadPct, coolingDelivery.capturePct);
            patch('technical', 'liquidCapacityPct', Math.round(heat.liquidCapacityPct * 10) / 10);
            patch('technical', 'airCapacityPct', Math.round(heat.airCapacityPct * 10) / 10);
          }}
        />
        <NumberField
          label="Air cooling — built for"
          value={Math.round(coolingDelivery.airShareOfLoadPct * 10) / 10}
          unit="% of IT load"
          step={5}
          min={0}
          note={`${Math.round(coolingDelivery.airCapacityKw).toLocaleString()} kW of air delivery, the air racks plus the liquid racks' residual · ${Math.round(coolingDelivery.deployedAirKw).toLocaleString()} kW deployed`}
          advice={adviceFor(advice, 'technical', 'airCapacityPct')}
          edit={editOn('technical', 'airCapacityPct')}
          onChange={(value) => {
            const heat = heatCapacityFromLoadShares(coolingDelivery.liquidShareOfLoadPct, value, coolingDelivery.capturePct);
            patch('technical', 'airCapacityPct', Math.round(heat.airCapacityPct * 10) / 10);
          }}
        />
        <div className="engField loopImplied">
          {/*
            The IT load is the figure, never the sum of the two capacities. A hall built
            for up to 70% liquid and up to 70% air is still a hall of its IT load: it runs
            any mix of the two up to 100% and never above, and the 40 points they overlap
            are spare delivery plant for the ramp. Headlining the sum (140%) read as a
            facility declared at 140% of its load.
          */}
          <span>IT load · spare for the ramp</span>
          <div>
            <b>{Math.round(coolingDelivery.totalItCoolingKw).toLocaleString()} kW</b>
            {coolingDelivery.overlapPct > 0 ? (
              <span> · {Math.round(coolingDelivery.overlapKw).toLocaleString()} kW spare</span>
            ) : null}
          </div>
          <span className="fieldNote">
            {coolingDelivery.totalItCoolingKw <= 0
              ? 'Enter the rack loads first — the capacities are a share of the total IT cooling requirement.'
              : !coolingDelivery.coversHall
                ? `Below 100%: ${(100 - coolingDelivery.deliveryCapacityPct).toFixed(0)} points of the hall has nothing to cool it.`
                : coolingDelivery.overlapPct > 0
                  ? `Liquid built for up to ${coolingDelivery.liquidShareOfLoadPct.toFixed(0)}% and air for up to ${coolingDelivery.airShareOfLoadPct.toFixed(0)}% of the IT load. In operation they deliver exactly the IT load between them — liquid from ${Math.max(0, 100 - Math.min(100, coolingDelivery.airShareOfLoadPct)).toFixed(0)}% to ${Math.min(100, coolingDelivery.liquidShareOfLoadPct).toFixed(0)}%, air from ${Math.max(0, 100 - Math.min(100, coolingDelivery.liquidShareOfLoadPct)).toFixed(0)}% to ${Math.min(100, coolingDelivery.airShareOfLoadPct).toFixed(0)}%, moved by hand. The ${coolingDelivery.overlapPct.toFixed(0)} points of overlap are extra delivery plant in the halls for that range, never extra load or extra rejection.`
                  : 'Built exactly to the requirement, so neither path has ramp headroom.'}
          </span>
        </div>
      </FormSection>

      {/*
        The air side, as its own rubric.
        
        It earns one because air cooling is two systems against two loads, and because it
        is the whole of the cooling on a hall with no liquid at all — where the fields
        above describe a liquid path that does not exist. Upstream of it: the rack loads
        and the air delivery capacity. Downstream: the fan wall and CRAH counts, the
        mechanical capex they sit in, and the rejection duty the electrical losses join.
      */}
      <FormSection title="Air cooling" className="loopSection">
        <div className="engField loopImplied">
          <span>Air share of IT load</span>
          <div>
            <b>{airCooling.airShareOfItPct.toFixed(0)}%</b>
            {airCooling.allAir ? <span> · all-air hall</span> : null}
          </div>
          <span className="fieldNote">
            {airCooling.dataHallAirLoadKw <= 0
              ? 'No air load entered. Enter the air-cooled rack load above — on a hall with no liquid cooling this is the whole IT load.'
              : airCooling.allAir
                ? `No rack sends heat to a liquid loop, so air carries the whole ${Math.round(airCooling.dataHallAirLoadKw).toLocaleString()} kW. Air cooling capacity must reach 100% on its own; the liquid fields above do not apply.`
                : `${Math.round(airCooling.dataHallAirLoadKw).toLocaleString()} kW of ${Math.round(coolingDelivery.totalItCoolingKw).toLocaleString()} kW on air. Fan walls are sized to the ${Math.round(airCooling.dataHallAirCapacityKw).toLocaleString()} kW of air capacity above, not to this load — they differ wherever the capacities overlap.`}
          </span>
        </div>
        <NumberField
          label="Fan wall unit — sensible duty"
          value={t.fanWallUnitKw}
          unit="kW each"
          step={25}
          min={0}
          note={
            airCooling.fanWalls.totalUnits > 0
              ? `${airCooling.fanWalls.totalUnits} units · ${airCooling.fanWalls.unitsPerSideInstalled} per side on ${airCooling.fanWalls.sides} sides, being ${airCooling.fanWalls.unitsPerSideRequired} required plus one spare. One down leaves ${Math.round(airCooling.fanWalls.capacityPerSideOneDownKw).toLocaleString()} kW against ${Math.round(airCooling.fanWalls.loadPerSideKw).toLocaleString()} kW per side.`
              : 'ESTIMATED default until set. With no duty the model cannot count fan walls, and it will not invent a unit size.'
          }
          advice={adviceFor(advice, 'technical', 'fanWallUnitKw')}
          edit={editOn('technical', 'fanWallUnitKw')}
          onChange={(value) => patch('technical', 'fanWallUnitKw', value)}
        />
        <NumberField
          label="UPS efficiency"
          value={t.upsEfficiencyPct}
          unit="%"
          step={0.5}
          min={0}
          max={100}
          note={
            airCooling.upsLossKw === null
              ? "Not set, so the UPS room heat is unknown — not zero. Take it from the vendor's efficiency curve at your design load factor, not the nameplate figure at full load."
              : `ESTIMATED unless taken from the vendor's efficiency curve at your design load factor. Loss is IT × (1/efficiency − 1), so ${kwOrUnknown(airCooling.upsLossKw)} of heat into the UPS rooms.`
          }
          advice={adviceFor(advice, 'technical', 'upsEfficiencyPct')}
          edit={editOn('technical', 'upsEfficiencyPct')}
          onChange={(value) => patch('technical', 'upsEfficiencyPct', value)}
        />
        <NumberField
          label="Switchgear and distribution loss"
          value={t.switchgearLossPct}
          unit="% of facility"
          step={0.1}
          min={0}
          note={
            airCooling.switchgearLossKw === null
              ? 'Not set, so the switchgear heat is unknown — not zero. No transformer dissipates nothing; take the no-load and load losses off the transformer schedule.'
              : `ESTIMATED unless taken from the transformer schedule. Struck on the facility load, not the IT load, because the switchgear carries the mechanical plant too — ${kwOrUnknown(airCooling.switchgearLossKw)}.`
          }
          advice={adviceFor(advice, 'technical', 'switchgearLossPct')}
          edit={editOn('technical', 'switchgearLossPct')}
          onChange={(value) => patch('technical', 'switchgearLossPct', value)}
        />
        <NumberField
          label="Electrical room CRAH — sensible duty"
          value={t.electricalRoomCrahKw}
          unit="kW each"
          step={10}
          min={0}
          note={
            airCooling.electricalRoomCrahs === null
              ? 'The electrical room load is unknown until the UPS efficiency and the switchgear loss are set, so this bank cannot be sized. This heat is produced whatever the racks are cooled by.'
              : airCooling.electricalRoomCrahs.totalUnits > 0
                ? `${airCooling.electricalRoomCrahs.totalUnits} CRAH against ${kwOrUnknown(airCooling.electricalRoomHeatKw)} of UPS and switchgear loss, being ${airCooling.electricalRoomCrahs.unitsPerSideRequired} required plus one spare.`
                : `${kwOrUnknown(airCooling.electricalRoomHeatKw)} of electrical room heat with no cooling against it. This heat is produced whatever the racks are cooled by.`
          }
          advice={adviceFor(advice, 'technical', 'electricalRoomCrahKw')}
          edit={editOn('technical', 'electricalRoomCrahKw')}
          onChange={(value) => patch('technical', 'electricalRoomCrahKw', value)}
        />
        <SelectField<string>
          label="Electrical rooms rejected by"
          value={t.electricalRoomsOnCentralPlant ? 'central' : 'dx'}
          options={[
            { value: 'central', label: 'Central chilled water plant' },
            { value: 'dx', label: 'Dedicated DX' },
          ]}
          note={
            airCooling.electricalRoomsOnCentralPlant
              ? `The electrical room heat joins the chiller duty, so rejection is ${kwOrUnknown(airCooling.centralRejectionKw)} — the IT load plus the losses. It does not change with the delivery overlap.`
              : `The electrical room heat is rejected outside the chiller duty, so rejection is the ${Math.round(coolingDelivery.totalItCoolingKw).toLocaleString()} kW IT load alone. The DX plant is a separate package.`
          }
          onChange={(value) =>
            patch('technical', 'electricalRoomsOnCentralPlant', value === 'central')
          }
        />
        <div className="engField loopImplied">
          <span>Central plant rejection duty</span>
          <div>
            {airCooling.centralRejectionKw === null ? (
              <b className="isUnknown">unknown</b>
            ) : (
              <>
                <b>{Math.round(airCooling.centralRejectionKw).toLocaleString()}</b> <span>kW</span>
              </>
            )}
          </div>
          <span className="fieldNote">
            {airCooling.centralRejectionKw === null
              ? 'The electrical rooms sit on the central plant and their heat is unknown, so the duty cannot be stated. Set the UPS efficiency and the switchgear loss above. It is unknown rather than zero: reporting a number here would size and price the chiller plant on an input nobody has given.'
              : `${Math.round(coolingDelivery.totalItCoolingKw).toLocaleString()} kW of IT${airCooling.electricalRoomsOnCentralPlant ? ` plus ${kwOrUnknown(airCooling.electricalRoomHeatKw)} of electrical room loss` : ''}. The delivery overlap never enters this figure: it buys delivery plant, and what has to be rejected is what the building makes.`}
          </span>
        </div>
      </FormSection>

      <FormSection title="Electrical and mechanical architecture">
        <SelectField<string>
          label="Target Uptime tier"
          value={String(t.targetTierLevel)}
          options={[
            { value: '0', label: 'No target set' },
            { value: '1', label: 'Tier I' },
            { value: '2', label: 'Tier II' },
            { value: '3', label: 'Tier III' },
            { value: '4', label: 'Tier IV' },
          ]}
          note={`Seeds the usual redundancy · currently supports ${TIER_LABELS[supportedTier]}`}
          onChange={(value) =>
            onTargetTierChange(Number(value) as ModelInputs['technical']['targetTierLevel'])
          }
        />
        <SelectField<ElectricalRedundancyKey>
          label="Electrical redundancy"
          value={t.electricalRedundancy}
          options={Object.values(ELECTRICAL_REDUNDANCY).map((r) => ({
            value: r.key,
            label: r.label,
          }))}
          note={`supports ${TIER_LABELS[electrical.tierLevel]} · ${electrical.factor.toFixed(2)}× plant · ${electrical.costFactor.toFixed(2)}× capex`}
          onChange={(value) => patch('technical', 'electricalRedundancy', value)}
        />
        <SelectField<MechanicalRedundancyKey>
          label="Mechanical redundancy"
          value={t.mechanicalRedundancy}
          options={Object.values(MECHANICAL_REDUNDANCY).map((r) => ({
            value: r.key,
            label: r.label,
          }))}
          note={`supports ${TIER_LABELS[mechanical.tierLevel]} · ${mechanical.factor.toFixed(2)}× plant · ${mechanical.costFactor.toFixed(2)}× capex`}
          onChange={(value) => patch('technical', 'mechanicalRedundancy', value)}
        />
        {/*
          This field selects the liquid technology. It does not set the air/liquid split,
          and the note says so, because the screen previously implied the opposite: the
          options read as a mutually exclusive air-or-liquid choice, and they sit in a
          later section than the two load fields the split is actually derived from. Every
          option but "none" is already a hybrid — cold-plate liquid cooling captures about 80% of
          heat to water and immersion about 95%, never 100%, because switchgear and
          ancillaries stay on air.
        */}
        <SelectField<CoolingKey>
          label={COOLING_FIELD_LABEL}
          value={t.coolingType}
          options={[...COOLING_OPTIONS]}
          note={coolingTechnologyNote(cooling, deployment)}
          advice={adviceFor(advice, 'technical', 'coolingType')}
          onChange={(value) => patch('technical', 'coolingType', value)}
        />
        {/*
          PUE is derived, so there is nothing to type.

          This was a NumberField carrying an entered annual PUE, and the model defaulted to
          using it — which meant an assumption sized the switchgear while the figure
          computed from these very loop temperatures sat two panels away driving nothing.
          The band is still shown, because a derived value outside the band for the climate
          is worth seeing; it is just no longer something anybody can type their way into.
        */}
        <DerivedField
          label={PUE_ANNUAL_LABEL}
          value={architecture.thermal.indicativePue.toFixed(3)}
          unit="×"
          /*
            The band the design check judges against, not the raw climate band.

            `region.puePlausible` is the air-cooled anchor; `pueBandFor` narrows it for how
            much heat this configuration takes to liquid, and that is what `pue-vs-climate`
            tests. Showing the raw one here meant the panel read "1.263× … Dubai band
            1.28–1.55" while the check beside it passed at "1.26 vs 1.15–1.30" — two bands
            for one quantity, disagreeing on the shipped default.
          */
          /*
           * The note names the design-day figure by its term, rather than describing it.
           * The lexicon defines both PUEs and points the reader at this stage for each, and
           * an entry that sends somebody here to find a term the screen never says is the
           * defect the lexicon's own header warns about.
           */
          note={`From the loop temperatures and ${region.label}'s design conditions. ${region.label} band ${pueBand[0].toFixed(2)}–${pueBand[1].toFixed(2)} for this cooling topology. ${PUE_DESIGN_DAY_LABEL} is ${architecture.thermal.designDayPue.toFixed(3)}×, which is what the plant must carry.`}
        />
        <NumberField
          label="Average IT utilisation"
          value={t.itUtilisationPct}
          unit="%"
          step={1}
          min={1}
          max={100}
          note="% of contracted capacity"
          advice={adviceFor(advice, 'technical', 'itUtilisationPct')}
            edit={editOn('technical', 'itUtilisationPct')}
            onChange={(value) => patch('technical', 'itUtilisationPct', value)}
        />
      </FormSection>


      <FormSection title="Cooling loops" className="loopSection">
        <NumberField
          label="Design ambient dry-bulb"
          value={t.designDryBulbC}
          unit="°C"
          step={1}
          note={`${region.label} ASHRAE 0.4% ${designDayC(region.climate)}°C`}
          advice={adviceFor(advice, 'technical', 'designDryBulbC')}
            edit={editOn('technical', 'designDryBulbC')}
            gap={gapFor(gaps, 'technical', 'designDryBulbC')}
            onChange={(value) => patch('technical', 'designDryBulbC', value)}
        />
        <NumberField
          label="TCS supply to cold plates"
          value={t.tcsSupplyTempC}
          unit="°C"
          step={1}
          note={`Min ${CDU_APPROACH_C}°C above FWS supply`}
          edit={editOn('technical', 'tcsSupplyTempC')}
            onChange={(value) => patch('technical', 'tcsSupplyTempC', value)}
        />
        <NumberField
          label="TCS return from cold plates"
          value={t.tcsReturnTempC}
          unit="°C"
          step={1}
          note={
            thermal.tcs.deltaTempC > 0
              ? `ΔT ${thermal.tcs.deltaTempC.toFixed(1)}°C · ${Math.round(thermal.tcs.flowM3PerHour).toLocaleString()} m³/h`
              : 'Return must exceed supply'
          }
          edit={editOn('technical', 'tcsReturnTempC')}
            onChange={(value) => patch('technical', 'tcsReturnTempC', value)}
        />
        <NumberField
          label="FWS supply to CDU"
          value={t.fwsLiquidSupplyTempC}
          unit="°C"
          step={1}
          note={`COP ${thermal.liquidChillerCop.toFixed(2)} · ${Math.round(thermal.liquidFreeCooling.effectiveHours).toLocaleString()} free-cooling h/yr`}
          edit={editOn('technical', 'fwsLiquidSupplyTempC')}
            onChange={(value) => patch('technical', 'fwsLiquidSupplyTempC', value)}
        />
        <NumberField
          label="FWS return from CDU"
          value={t.fwsLiquidReturnTempC}
          unit="°C"
          step={1}
          note={
            thermal.fwsLiquid.deltaTempC > 0
              ? `ΔT ${thermal.fwsLiquid.deltaTempC.toFixed(1)}°C · ${Math.round(thermal.fwsLiquid.flowM3PerHour).toLocaleString()} m³/h`
              : 'Return must exceed supply'
          }
          edit={editOn('technical', 'fwsLiquidReturnTempC')}
            onChange={(value) => patch('technical', 'fwsLiquidReturnTempC', value)}
        />
        <NumberField
          label="FWS supply to CRAHs"
          value={t.fwsAirSupplyTempC}
          unit="°C"
          step={1}
          note={`COP ${thermal.airChillerCop.toFixed(2)} · ${Math.round(thermal.airFreeCooling.effectiveHours).toLocaleString()} free-cooling h/yr`}
          edit={editOn('technical', 'fwsAirSupplyTempC')}
            onChange={(value) => patch('technical', 'fwsAirSupplyTempC', value)}
        />
        <NumberField
          label="FWS return from CRAHs"
          value={t.fwsAirReturnTempC}
          unit="°C"
          step={1}
          note={
            thermal.fwsAir.deltaTempC > 0
              ? `ΔT ${thermal.fwsAir.deltaTempC.toFixed(1)}°C · ${Math.round(thermal.fwsAir.flowM3PerHour).toLocaleString()} m³/h`
              : 'Return must exceed supply'
          }
          edit={editOn('technical', 'fwsAirReturnTempC')}
            onChange={(value) => patch('technical', 'fwsAirReturnTempC', value)}
        />
        <div className="engField loopImplied">
          <span>Implied PUE from these loops</span>
          <div>
            <b>{thermal.indicativePue.toFixed(2)}</b>
          </div>
          <span className="fieldNote">
            {thermal.designDayPue.toFixed(2)} at the design day
          </span>
        </div>
      </FormSection>

      <FreeCoolingRubric inputs={inputs} architecture={architecture} patch={patch} />

      <HydraulicsRubric inputs={inputs} architecture={architecture} patch={patch} />

      <div className="actionBar">
        <div>
          <span>Loop temperatures</span>
          <b>
            {loopsAreBlank
              ? 'Not set'
              : `${t.tcsSupplyTempC}/${t.tcsReturnTempC} TCS · ${t.fwsLiquidSupplyTempC}/${t.fwsLiquidReturnTempC} FWS liquid · ${t.fwsAirSupplyTempC}/${t.fwsAirReturnTempC} FWS air`}
          </b>
        </div>
        <button type="button" className="outlineButton" onClick={onSeedLoops}>
          {loopsAreBlank ? 'Fill' : 'Reset'} to typical for {cooling.label}
        </button>
      </div>

      <FormSection title="Delivery programme">
        <DateField
          label="Contract closing"
          value={t.startDate}
          note="Month zero. Dates every cash flow, which is what XIRR weights by."
          onChange={(value) => patch('technical', 'startDate', value)}
        />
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
          edit={editOn('technical', 'phaseSpacingMonths')}
            onChange={(value) => patch('technical', 'phaseSpacingMonths', value)}
        />
        <NumberField
          label="Construction duration per phase"
          value={t.constructionMonths}
          unit="months"
          step={1}
          min={1}
          note={`Final COD month ${architecture.finalCodMonth}`}
          advice={adviceFor(advice, 'technical', 'constructionMonths')}
            edit={editOn('technical', 'constructionMonths')}
            onChange={(value) => patch('technical', 'constructionMonths', value)}
        />
        <SelectField
          label="Construction spend curve"
          value={t.capexCurve}
          options={[
            { value: 'sCurve', label: 'S-curve (contractor valuation profile)' },
            { value: 'even', label: 'Even (straight line)' },
          ]}
          note={
            t.capexCurve === 'sCurve'
              ? 'Light through enabling works, peaking at structure and MEP, tailing into commissioning.'
              : 'Equal spend every month. Draws cash earlier than a real programme does.'
          }
          onChange={(value) => patch('technical', 'capexCurve', value)}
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
          <span>Reference data</span>
          <b>{region.label}</b>
        </div>
        <button type="button" className="outlineButton" onClick={onReseed}>
          Seed cost basis, tariff and tax
        </button>
      </div>
    </>
  );
}
