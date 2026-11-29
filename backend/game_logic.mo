// Mark Vinicius Cherry Tycoon - Game Logic and Formulas
// All calculations based on GDD specifications

import Float "mo:base/Float";
import Int "mo:base/Int";
import Nat "mo:base/Nat";
import Iter "mo:base/Iter";
import Types "types";

module {
  type CherryParcel = Types.CherryParcel;
  type SoilType = Types.SoilType;
  type Infrastructure = Types.Infrastructure;
  type InfrastructureType = Types.InfrastructureType;
  type MarketPrice = Types.MarketPrice;
  type Region = Types.Region;
  type CommuneType = Types.CommuneType;

  // ============================================================================
  // YIELD CALCULATION (GDD Section 1 - Yield Potential Formula)
  // ============================================================================

  // Tree age modifier (from GDD - realistic progression)
  public func getTreeAgeModifier(treeAge: Nat) : ?Float {
    if (treeAge == 0) { ?0.0 }        // Newly planted - no harvest
    else if (treeAge == 1) { ?0.33 }  // Year 1 - 33% yield
    else if (treeAge == 2) { ?0.66 }  // Year 2 - 66% yield
    else if (treeAge >= 3 and treeAge <= 40) { ?1.0 }  // Peak production
    else if (treeAge > 40) { null }   // Trees too old - dead
    else { ?1.0 }
  };



  // ============================================================================
  // ORCHARD MATURATION (plan 004, GEO-05 / GEO-07; PR0: pure functions, not wired yet)
  //
  // Trees are tracked in cohorts (year planted, count) next to the parcel's legacy trees
  // (plantedTrees minus the cohorts, aged by parcel.treeAge). Yield uses mature-equivalent
  // trees (MEq) per hectare and a density factor: the first 100 trees/ha set the base
  // yield, each tree above that adds 1/6 of a mature tree, capped at 1.5 at 400/ha.
  // ============================================================================

  public let TREE_REFERENCE_DENSITY : Float = 100.0; // trees per hectare that set the base yield
  public let TREE_MAX_DENSITY : Float = 400.0;       // trees per hectare, the planting cap
  public let TREE_ABOVE_REFERENCE_DIVISOR : Float = 600.0; // (400 - 100) / 600 = +0.5 at the cap

  // Age of a cohort planted in `yearPlanted` (= seasonNumber / 4 when planted), counted with the
  // same yearly tick as parcel.treeAge. Never negative.
  public func treeCohortAge(seasonNumber: Nat, yearPlanted: Nat) : Nat {
    let year = seasonNumber / 4;
    if (year >= yearPlanted) { year - yearPlanted } else { 0 }
  };

  // Age modifier of one tree of `age` years; a dead tree (over 40) contributes nothing.
  private func treeAgeContribution(age: Nat) : Float {
    switch (getTreeAgeModifier(age)) {
      case (?m) { m };
      case null { 0.0 };
    }
  };

  // Mature-equivalent trees: legacy trees at the parcel's own age plus each cohort at its own age.
  public func matureEquivalentTrees(
    legacyTrees: Nat,
    legacyAge: Nat,
    cohorts: [(Nat, Nat)],
    seasonNumber: Nat
  ) : Float {
    var total = Float.fromInt(legacyTrees) * treeAgeContribution(legacyAge);
    for ((yearPlanted, count) in cohorts.vals()) {
      total += Float.fromInt(count) * treeAgeContribution(treeCohortAge(seasonNumber, yearPlanted));
    };
    total
  };

  // Density factor for `meqPerHa` mature-equivalent trees per hectare: linear up to the reference
  // density (1.0), then 1 + (min(d, 400) - 100) / 600, i.e. 1.5 at 400/ha.
  public func treeDensityFactor(meqPerHa: Float) : Float {
    if (meqPerHa <= TREE_REFERENCE_DENSITY) { meqPerHa / TREE_REFERENCE_DENSITY }
    else {
      let capped = if (meqPerHa > TREE_MAX_DENSITY) { TREE_MAX_DENSITY } else { meqPerHa };
      1.0 + (capped - TREE_REFERENCE_DENSITY) / TREE_ABOVE_REFERENCE_DIVISOR
    }
  };

  // Soil type modifier
  private func getSoilModifier(soilType: SoilType) : Float {
    switch (soilType) {
      case (#SandyClay) { 1.0 };    // optimal
      case (#Clay) { 0.9 };
      case (#Sandy) { 0.85 };
      case (#Waterlogged) { 0.6 };  // worst
    }
  };

  // pH modifier (optimal 6.0-7.0)
  private func getPhModifier(pH: Float) : Float {
    if (pH >= 6.0 and pH <= 7.0) { 1.0 }
    else if (pH >= 5.5 and pH < 6.0) { 0.9 }
    else if (pH > 7.0 and pH <= 7.5) { 0.9 }
    else { 0.7 } // very poor pH
  };

  // Infrastructure modifier
  // ECON-PARITY-01: additive terms (Tractor / Shaker / Sprayer / ColdStorage) are
  // summed onto 1.0 first; GoldenHarvester's compounding 1.05^level multiplies the
  // finished sum last. This used to fold `+=` and `*=` in one pass over the array,
  // so the same equipment gave 1.2525 or 1.2679 depending on purchase order.
  // Mirrored by getInfraModifier in frontend/src/lib/gameLogic.ts.
  private func getInfrastructureModifier(infrastructure: [Infrastructure]) : Float {
    var additive : Float = 1.0;
    var multiplier : Float = 1.0;

    for (infra in infrastructure.vals()) {
      switch (infra.infraType) {
        case (#GoldenHarvester) {
          var multi = 1.0;
          for (i in Iter.range(1, infra.level)) { multi *= 1.05 };
          multiplier *= multi;
        };
        case (#Tractor) { additive += 0.05 * Float.fromInt(infra.level) };
        case (#Shaker) { additive += 0.08 * Float.fromInt(infra.level) };
        case (#Sprayer) { additive += 0.03 * Float.fromInt(infra.level) };
        case (#ColdStorage) { additive += 0.02 * Float.fromInt(infra.level) };
        case (_) { /* other infrastructure doesn't affect yield */ };
      };
    };

    additive * multiplier
  };

  // Fertilizer-type yield modifier (ECON-01, D-01, plan 03-06).
  //
  // Only Synthetic-Intensive carries a yield effect (+5%); Organic-Compatible
  // and Synthetic-Standard are yield-neutral, and so is any string that
  // doesn't match one of the three canonical values (an unfertilized parcel,
  // or one whose applied type was never persisted, falls into this branch).
  // Wire strings are exact and case-sensitive — "OrganicCompatible",
  // "SyntheticStandard", "SyntheticIntensive" — no hyphenation on the wire;
  // hyphenated forms are display labels only (plan 03-07's picker). This
  // function stays pure: it takes a Text and returns a Float, so
  // `calculateYieldPotential` below can remain pure too and the actor
  // (`main.mo`) is responsible for looking up which type was applied to a
  // given parcel and passing the resulting modifier in.
  public func getFertilizerTypeModifier(fertilizerType: Text) : Float {
    switch (fertilizerType) {
      case ("SyntheticIntensive") { 1.05 };
      case ("SyntheticStandard") { 1.0 };
      case ("OrganicCompatible") { 1.0 };
      case (_) { 1.0 };
    }
  };

  // Fertilizer cost and organic rule (ECON-REBALANCE). Every application consumes
  // exactly one inventory unit (see `consumesOrganicTreatment`); the types differ in the
  // cash charged (labour + operations), so the +5% of SyntheticIntensive is paid
  // for instead of free:
  //
  //   type                 labour  ops   total
  //   SyntheticStandard    300     200   500   (the flat price before ECON-REBALANCE)
  //   SyntheticIntensive   480     320   800   (+300 PLN, +60%, for +5% yield)
  //   OrganicCompatible    390     260   650
  //
  // Synthetic types are refused on organic / certified parcels (see main.mo).
  // Mirrored by FERTILIZER_COSTS in frontend/src/lib/gameLogic.ts.
  public func isSyntheticFertilizer(fertilizerType: Text) : Bool {
    fertilizerType == "SyntheticStandard" or fertilizerType == "SyntheticIntensive"
  };

  // ECON-15: which inventory unit an application consumes. OrganicCompatible
  // takes an `organicTreatments`; the synthetic types take a `fertilizers`.
  // Mirrored by `consumesOrganicTreatment` in frontend/src/lib/gameLogic.ts.
  public func consumesOrganicTreatment(fertilizerType: Text) : Bool {
    fertilizerType == "OrganicCompatible"
  };

  public func getFertilizerCost(fertilizerType: Text) : { labor: Nat; operations: Nat } {
    switch (fertilizerType) {
      case ("SyntheticIntensive") { { labor = 480; operations = 320 } };
      case ("OrganicCompatible") { { labor = 390; operations = 260 } };
      case (_) { { labor = 300; operations = 200 } }; // SyntheticStandard; unknown strings are rejected before this is read
    }
  };

  // Main yield calculation: PP = Base × Soil × pH × Fertility × Infrastructure × TreeAge
  // Calculate yield potential based on parcel attributes
  // Calculate yield potential based on parcel attributes
  //
  // `fertilizerTypeMod` (ECON-01, D-01): the caller's own `getFertilizerTypeModifier`
  // result for whichever fertilizer type was last applied to this parcel — this
  // function has no way to look that up itself (it is pure, and the persisted
  // type lives in `main.mo`'s stableParcelFertilizerTypes side-table, not on
  // CherryParcel). Pass 1.0 for a parcel with no known applied type.
  public func calculateYieldPotential(
    parcel: CherryParcel,
    infrastructure: [Infrastructure],
    fertilizerTypeMod: Float
  ) : ?Nat {
    let baseYield = 25.0; // Base yield (tons/ha) - Boosted for testing young trees
    let ageModifier = switch (getTreeAgeModifier(parcel.treeAge)) {
      case null { return null };  // Trees dead (>40 years)
      case (?mod) { mod };
    };
    
    // The original `let baseYield = getBaseYield(parcel.treeAge);` is replaced by the fixed value above.
    let soilMod = getSoilModifier(parcel.soilType);
    let phMod = getPhModifier(parcel.pH);
    let fertilityMod = parcel.fertility;
    let infraMod = getInfrastructureModifier(infrastructure);
    
    // Water level impact
    let waterMod = if (parcel.waterLevel < 0.3) { 0.7 }
                   else if (parcel.waterLevel > 0.8) { 0.85 }
                   else { 1.0 };
    
    // Organic penalty (GDD Section 5: -15% to -25%)
    let organicMod = if (parcel.isOrganic) { 0.8 } else { 1.0 };
    
    // Phase 5.1: Opole DNA — county yield multiplier (GDD §3.1)
    let countyMod = switch (parcel.region.county) {
      case ("Głubczyce") { 1.10 };   // optimal sandy-clay cherry belt
      case ("Opole") { 1.08 };       // strong infrastructure, good soil
      case ("Namysłów") { 1.05 };    // good conditions, slightly cooler
      case (_) { 1.0 };              // no bonus for other counties
    };
    
    // fertilizerTypeMod appended at the end of the chain, after countyMod —
    // multiplication order is numerically load-bearing for TS/Motoko parity
    // (see getInfraModifier's order-sensitivity note in the TS mirror); the
    // TS mirror must append in this same position.
    let totalYield = baseYield * soilMod * phMod * fertilityMod * infraMod * waterMod * organicMod * ageModifier * countyMod * fertilizerTypeMod;
    let yieldPerHa = totalYield * parcel.size;
    
    ?Int.abs(Float.toInt(yieldPerHa * 1000.0)) // convert tons to kg
  };

  // Plan 004 PR1 (GEO-05, GEO-07): yield from the trees on the parcel. Same chain as
  // `calculateYieldPotential` with the parcel-level age term replaced, in the same position,
  // by the density factor of the mature-equivalent trees per hectare. `cohorts` are the
  // parcel's (year planted, count) entries; legacy trees are plantedTrees minus their sum.
  // Returns null when no tree bears (all too young, or dead): the caller rejects the harvest.
  // The old `calculateYieldPotential` stays for Track B (main_mainnet.mo) and the cost estimate.
  public func calculateYieldFromTrees(
    parcel: CherryParcel,
    infrastructure: [Infrastructure],
    fertilizerTypeMod: Float,
    cohorts: [(Nat, Nat)],
    seasonNumber: Nat
  ) : ?Nat {
    var cohortTrees : Nat = 0;
    for ((_, count) in cohorts.vals()) { cohortTrees += count };
    let legacyTrees : Nat = if (parcel.plantedTrees > cohortTrees) { parcel.plantedTrees - cohortTrees } else { 0 };
    let meq = matureEquivalentTrees(legacyTrees, parcel.treeAge, cohorts, seasonNumber);
    if (meq <= 0.0 or parcel.size <= 0.0) { return null };
    let densityMod = treeDensityFactor(meq / parcel.size);

    let baseYield = 25.0; // t/ha at the reference density (GEO-06: re-basing deferred)
    let soilMod = getSoilModifier(parcel.soilType);
    let phMod = getPhModifier(parcel.pH);
    let fertilityMod = parcel.fertility;
    let infraMod = getInfrastructureModifier(infrastructure);
    let waterMod = if (parcel.waterLevel < 0.3) { 0.7 }
                   else if (parcel.waterLevel > 0.8) { 0.85 }
                   else { 1.0 };
    let organicMod = if (parcel.isOrganic) { 0.8 } else { 1.0 };
    let countyMod = switch (parcel.region.county) {
      case ("Głubczyce") { 1.10 };
      case ("Opole") { 1.08 };
      case ("Namysłów") { 1.05 };
      case (_) { 1.0 };
    };
    let totalYield = baseYield * soilMod * phMod * fertilityMod * infraMod * waterMod * organicMod * densityMod * countyMod * fertilizerTypeMod;
    let yieldPerHa = totalYield * parcel.size;
    ?Int.abs(Float.toInt(yieldPerHa * 1000.0))
  };

  // ============================================================================
  // PRICE CALCULATION (GDD Section 1.1)
  // ============================================================================

  // Season sale multiplier (ECON-02, D-03).
  //
  // Anchored proportionally to the existing AI season-demand curve in
  // competitor_logic.mo's `getSeasonDemand` (Spring 30_000 / Summer 80_000 /
  // Autumn 50_000 / Winter 20_000, i.e. roughly 0.6x/1.6x/1.0x/0.4x of the
  // Autumn baseline) but compressed to a gentler player-facing range so a
  // single sale's swing stays a real lever without being punishing. Values
  // locked by D-03: Spring 0.9, Summer 1.15, Autumn 1.0, Winter 0.75.
  public func getSeasonSaleMultiplier(season: Types.Season) : Float {
    switch (season) {
      case (#Spring) { 0.9 };
      case (#Summer) { 1.15 };
      case (#Autumn) { 1.0 };
      case (#Winter) { 0.75 };
    }
  };

  // Retail price: Base × MarketSize × Quality × Organic × Saturation × Season
  public func calculateRetailPrice(
    basePrice: Nat,
    marketSize: Float,
    quality: Nat,
    organicShare: Float, // ECON-22: share of the sold kg that is certified organic stock, 0.0 to 1.0
    saturationMultiplier: Float, // New: 0.5 (saturated) to 1.0 (empty)
    seasonMultiplier: Float // ECON-02: position in the product is numerically irrelevant (D-04) — appended last
  ) : Float {
    let qualityBonus = 1.0 + (Float.fromInt(quality) / 100.0 * 0.3); // up to +30%
    // +40% on the organic kg only. It used to be all-or-nothing on "any parcel certified", so
    // conventional kg were paid the premium too (ECON-22).
    let organicPremium = 1.0 + 0.4 * organicShare;

    let finalPrice = Float.fromInt(basePrice) * marketSize * qualityBonus * organicPremium * saturationMultiplier * seasonMultiplier;
    finalPrice
  };

  // Wholesale price: Base × 0.7 × VolumeDiscount × Saturation × Season × ProcessingFacility
  public func calculateWholesalePrice(
    basePrice: Nat,
    quantity: Nat,
    quality: Nat,
    saturationMultiplier: Float, // New: 0.8 to 1.0
    seasonMultiplier: Float, // ECON-02: same trailing-term convention as calculateRetailPrice; pre-existing volumeBonus thresholds untouched
    hasProcessingFacility: Bool // UX-05 (D-05): +15% for an owner of #ProcessingFacility. Trailing term, after seasonMultiplier (the convention ECON-02 set); multiplication is commutative, so the ordering is documentation, not arithmetic. The caller derives it from the caller's own farm, never from an argument.
  ) : Float {
    let wholesaleMultiplier = 0.7;

    // Volume discount: larger quantities get slightly better price
    let volumeBonus = if (quantity > 10000) { 1.05 }
                      else if (quantity > 5000) { 1.02 }
                      else { 1.0 };

    // Small quality bonus for wholesale
    let qualityBonus = 1.0 + (Float.fromInt(quality) / 100.0 * 0.1); // up to +10%

    // UX-05: the Marketplace card promises "+15% wholesale price" for the 100,000 PLN building.
    let processingBonus = if (hasProcessingFacility) { 1.15 } else { 1.0 };

    let finalPrice = Float.fromInt(basePrice) * wholesaleMultiplier * volumeBonus * qualityBonus * saturationMultiplier * seasonMultiplier * processingBonus;
    finalPrice
  };

  // ============================================================================
  // COST CALCULATION (GDD Section 1.2)
  // ============================================================================

  // Fixed costs per season
  public func getInfrastructureCost(infraType: InfrastructureType) : Nat {
    switch (infraType) {
      case (#SocialFacilities) { 15_000 };
      case (#Warehouse) { 25_000 };
      case (#ColdStorage) { 40_000 };
      case (#Tractor) { 30_000 };
      case (#GoldenHarvester) { 0 }; // Cost handled manually in upgrade_golden_harvester
      case (#Shaker) { 60_000 };
      case (#Sprayer) { 12_000 };
      case (#ProcessingFacility) { 100_000 };
      case (#Pruner) { 18_000 };
    }
  };

  public func getMaintenanceCost(infraType: InfrastructureType) : Nat {
    let basePrice = getInfrastructureCost(infraType);
    let percentage = getMaintenancePercentage(infraType);
    (basePrice * percentage) / 100
  };

  public func getMaintenancePercentage(infraType: InfrastructureType) : Nat {
    switch (infraType) {
      case (#GoldenHarvester or #Tractor or #Shaker or #Sprayer or #Pruner) { 2 }; // Machinery: 2%
      case (#Warehouse or #ColdStorage or #ProcessingFacility or #SocialFacilities) { 1 }; // Buildings: 1%
    }
  };

  // ============================================================================
  // INFRASTRUCTURE WEAR (MAINT-01, added 2026-08-07)
  // ============================================================================
  //
  // Background: `inspectAndRepair` has always advertised "Degradation
  // prevented." but nothing in the backend ever degraded anything — no code
  // path lowered an infra level or raised its upkeep. Worse, the method
  // overwrote `maintenanceCost` with the arbitrary `level * 100`, and that
  // field IS summed by `calculateFixedCosts` and charged every season, so the
  // "repair" silently rewrote recurring upkeep (Shaker L1: 1200 -> 100, a 92%
  // permanent discount; Warehouse L3: 250 -> 300, an increase) and flattened
  // the per-type 1%/2% pricing this module exists to express.
  //
  // This makes the advertised behaviour real, using the field already wired
  // into the cost loop rather than inventing new state:
  //   * upkeep drifts UP each season transition (wear)
  //   * `inspectAndRepair` resets it to the canonical per-type spec value
  //
  //   wear/season = 10% of spec (min 1, so cheap assets still drift)
  //   cap         = 200% of spec (neglect can at most double upkeep)
  //   repair cost = 50% of accumulated wear (MAINT-02, see getRepairCost)
  //
  // MAINT-02 (2026-08-07): repair cost used to be a flat 500 per level point,
  // which made the mechanic dead for every cheap asset. The flat fee does not
  // scale with what a repair is actually worth, and what it is worth is bounded
  // by the spec value:
  //   * A phase cycle is one year and contains 4 season transitions, so wear
  //     accrues at 40% of spec per year and hits the 200% cap after 2.5 years.
  //   * `maintenanceCost` is an annual figure; _advanceSeasonInternal charges
  //     (fixed + variable) / 4 per transition, so an excess of E costs E per
  //     year while it stands.
  //   * `Maintenance` comes round once per year, so the best a player can do is
  //     service ~0.4x spec of wear annually. Compared with never repairing
  //     (a permanent 1.0x spec excess at the cap), that policy is worth about
  //     0.8x spec per year — and NO MORE, because wear restarts immediately.
  // So a flat 500 could never pay back for an asset whose spec upkeep was much
  // under 625 (0.8 x spec > 500): Sprayer 240, Warehouse 250, Pruner 360,
  // ColdStorage 400, SocialFacilities 150 — five of nine types, and Tractor
  // (600 -> worth 480) was marginally negative too. Only Shaker (1200) and
  // ProcessingFacility (1000) justified a service. Charging a fraction of the
  // accrued wear instead makes the trade scale-invariant: identical for a
  // Sprayer and a Processing Plant, and always in the player's favour once
  // anything has actually worn.
  // Worked example — Mechanical Shaker L1 (spec upkeep 1200):
  //   after 1 season of wear -> 1320 annual. Repair costs (1320-1200)/2 = 60.
  //   after a full year      -> 1680 annual. Repair costs 240, and leaving it
  //                             costs 480/year. Clearly worth servicing.
  //   at the 2400 cap        -> repair costs 600 against a 1200/year excess.
  // Same ratios for a Sprayer (spec 240): 12 / 48 / 120. The decision is now
  // cash-flow timing, not whether the mechanic is worth using at all.

  /** Upkeep may never drift above this multiple of the canonical spec value. */
  public func getMaintenanceCap(infraType: InfrastructureType) : Nat {
    getMaintenanceCost(infraType) * 2
  };

  /**
   * One season of wear on a single asset. Returns the new `maintenanceCost`.
   * Monotonically non-decreasing and clamped to `getMaintenanceCap`, so this can
   * be applied every season transition without unbounded cost growth.
   */
  public func degradeMaintenance(infra: Infrastructure) : Nat {
    let spec = getMaintenanceCost(infra.infraType);
    let cap = spec * 2;
    let step = if (spec / 10 == 0) { 1 } else { spec / 10 };
    let next = infra.maintenanceCost + step;
    if (next > cap) { cap } else { next }
  };

  /**
   * How far one asset's upkeep has drifted above its canonical spec value.
   * Saturating: an asset BELOW spec reports 0 rather than a negative excess.
   * (Farms serviced by the pre-MAINT-01 code can sit below spec — that bug
   * wrote `level * 100`. Those are left alone; `degradeMaintenance` is
   * monotonic, so they climb back through spec on their own.)
   */
  public func getMaintenanceExcess(infra: Infrastructure) : Nat {
    let spec = getMaintenanceCost(infra.infraType);
    if (infra.maintenanceCost > spec) { infra.maintenanceCost - spec } else { 0 }
  };

  /**
   * What `inspectAndRepair` charges: half the accumulated wear, summed over the
   * assets that actually have any (MAINT-02). Assets already at spec cost
   * nothing and are skipped, so a repair with nothing to repair is a free
   * no-op rather than a 500 PLN charge for a message.
   *
   * Per asset the charge is `max(1, excess / 2)` — the floor stops integer
   * division from making a 1 PLN drift free to fix. Kept here so the frontend
   * mirror has one canonical definition to match (QUAL-05).
   */
  public func getRepairCost(infrastructure: [Infrastructure]) : Nat {
    var total : Nat = 0;
    for (infra in infrastructure.vals()) {
      let excess = getMaintenanceExcess(infra);
      if (excess > 0) {
        let half = excess / 2;
        total += (if (half == 0) { 1 } else { half });
      };
    };
    total
  };

  public func calculateFixedCosts(infrastructure: [Infrastructure]) : Nat {
    var total : Nat = 0;
    
    // Base administration cost
    total += 0; // Removed base cost to allow early game accumulation
    
    // Infrastructure maintenance
    for (infra in infrastructure.vals()) {
      total += infra.maintenanceCost;
    };
    
    total
  };

  // Variable costs: fertilizers, fuel, labor
  public func calculateVariableCosts(
    parcels: [CherryParcel],
    region: Region,
    hasOrganic: Bool,
    infrastructure: [Infrastructure]
  ) : { labor: Nat; operations: Nat; total: Nat } {
    var labor : Nat = 0;
    var operations : Nat = 0;
    var totalArea : Float = 0.0;
    
    // Calculate labor efficiency from infrastructure
    var laborEfficiency = 1.0;
    for (infra in infrastructure.vals()) {
      switch (infra.infraType) {
        case (#Tractor) { laborEfficiency -= 0.15 * Float.fromInt(infra.level) };
        case (#Shaker) { laborEfficiency -= 0.30 * Float.fromInt(infra.level) };
        case (#Pruner) { laborEfficiency -= 0.10 * Float.fromInt(infra.level) }; // automated trimming, modest labor savings
        case (#SocialFacilities) { laborEfficiency -= 0.05 * Float.fromInt(infra.level) };
        case (_) {};
      };
    };
    if (laborEfficiency < 0.2) { laborEfficiency := 0.2 };

    for (parcel in parcels.vals()) {
      totalArea += parcel.size;
      
      // Fertilizer costs (Operations)
      if (parcel.isOrganic) {
        operations += Int.abs(Float.toInt(parcel.size * 3000.0));
      } else {
        operations += Int.abs(Float.toInt(parcel.size * 1500.0));
      };
      
      // Plant protection (Operations)
      if (parcel.isOrganic) {
        operations += Int.abs(Float.toInt(parcel.size * 2000.0));
      } else {
        operations += Int.abs(Float.toInt(parcel.size * 1000.0));
      };
    };
    
    // Labor costs
    let laborCostBase = totalArea * 8000.0 * region.laborCostMultiplier;
    let laborCostOptimized = laborCostBase * laborEfficiency;
    labor += Int.abs(Float.toInt(laborCostOptimized));
    
    // Fuel costs (Operations)
    operations += Int.abs(Float.toInt(totalArea * 500.0));
    
    // Organic certification (Operations)
    if (hasOrganic) {
      if (totalArea < 5.0) { operations += 1500 }
      else if (totalArea < 20.0) { operations += 1800 }
      else if (totalArea < 50.0) { operations += 2090 }
      else { operations += 2500 };
    };
    
    {
      labor = labor;
      operations = operations;
      total = labor + operations;
    }
  };

  // ============================================================================
  // QUALITY CALCULATION (Orchard Quality Score 0-100)
  // ============================================================================

  public func calculateQualityScore(
    parcel: CherryParcel,
    infrastructure: [Infrastructure]
  ) : Nat {
    var score : Float = 50.0; // base
    
    // Soil quality
    score += getSoilModifier(parcel.soilType) * 10.0;
    score += getPhModifier(parcel.pH) * 10.0;
    score += parcel.fertility * 10.0;
    
    // Water management
    if (parcel.waterLevel >= 0.4 and parcel.waterLevel <= 0.7) {
      score += 10.0;
    };
    
    // Infrastructure bonuses/penalties
    var hasSpray = false;
    var hasColdStorage = false;
    
    for (infra in infrastructure.vals()) {
      switch (infra.infraType) {
        case (#Sprayer) { hasSpray := true; score += 5.0 * Float.fromInt(infra.level) };
        case (#ColdStorage) { hasColdStorage := true; score += 3.0 * Float.fromInt(infra.level) };
        case (#Shaker) { score -= 2.0 * Float.fromInt(infra.level) }; // Mechanical harvesting damages fruit slightly
        case (#Pruner) { score += 4.0 * Float.fromInt(infra.level) }; // healthier canopy, better fruit exposure
        case (_) {};
      };
    };
    
    // Tree age (peak at 7-15 years)
    if (parcel.treeAge >= 7 and parcel.treeAge <= 15) {
      score += 10.0;
    };
    
    // Cap at 100
    let finalScore = if (score > 100.0) { 100.0 } else { score };
    Int.abs(Float.toInt(finalScore))
  };

  // ============================================================================
  // ORGANIC CONVERSION (GDD Section 5)
  // ============================================================================

  public func canCertifyOrganic(
    parcel: CherryParcel,
    currentSeason: Nat
  ) : Bool {
    if (not parcel.isOrganic) { return false };
    if (parcel.organicCertified) { return true };
    
    // Need 2 seasons of conversion
    let seasonsSinceConversion = (currentSeason : Int) - (parcel.organicConversionSeason : Int);
    seasonsSinceConversion >= 2
  };

  // ============================================================================
  // WEATHER IMPACT
  // ============================================================================

  public func applyWeatherImpact(
    baseYield: Nat,
    weather: Types.Weather,
    severity: Float,
    mitigated: Bool
  ) : Nat {
    if (mitigated) { return baseYield };

    let impact = switch (weather) {
      case (#Sunny) { 1.0 };
      case (#Rainy) { 0.95 - (severity * 0.1) }; // slight reduction
      case (#Frost) { 0.6 - (severity * 0.3) };  // major damage
      case (#Drought) { 0.7 - (severity * 0.2) };
      case (#Heatwave) { 0.8 - (severity * 0.15) };
      case (#Flood) { 0.4 - (severity * 0.4) };  // devastating damage
      case (#PestOutbreak) { 0.8 - (severity * 0.3) }; 
      case (#DiseaseOutbreak) { 0.7 - (severity * 0.25) };
    };
    
    Int.abs(Float.toInt(Float.fromInt(baseYield) * impact))
  };

  /**
   * Phase 9.1: Weather/Water Correlation
   * Calculates the water level depletion/replenishment for the next season transition.
   */
  public func calculateNextWaterLevel(
    current: Float, 
    weatherOpt: ?Types.WeatherEvent
  ) : Float {
    // Base seasonal depletion (e.g. 20% loss due to natural absorption/evaporation)
    var nextLevel = current * 0.8;

    switch (weatherOpt) {
      case (?w) {
        let impact = switch (w.weather) {
          case (#Rainy) { 0.15 * w.severity };       // +0% to +15%
          case (#Flood) { 0.30 * w.severity };       // +0% to +30%
          case (#Drought) { -(0.15 * w.severity) };  // -0% to -15%
          case (#Heatwave) { -(0.10 * w.severity) }; // -0% to -10%
          case (_) { 0.0 };
        };
        nextLevel += impact;
      };
      case (null) {};
    };

    // Clamp between 0.0 and 1.0
    if (nextLevel < 0.0) { 0.0 }
    else if (nextLevel > 1.0) { 1.0 }
    else { nextLevel };
  };

  public func applyWeatherQualityImpact(
    baseQuality: Nat,
    weather: Types.Weather,
    severity: Float
  ) : Nat {
    let impact = switch (weather) {
      case (#Sunny) { 0.0 };
      case (#Rainy) { -(severity * 5.0) };    // -0 to -5 points
      case (#Frost) { -(severity * 20.0) };   // -0 to -20 points
      case (#Drought) { -(severity * 10.0) };  // -0 to -10 points
      case (#Heatwave) { -(severity * 15.0) }; // -0 to -15 points
      case (#Flood) { -(severity * 30.0) };    // -0 to -30 points
      case (#PestOutbreak) { -(severity * 25.0) }; 
      case (#DiseaseOutbreak) { -(severity * 40.0) };
    };

    let newQuality = (baseQuality : Int) + Float.toInt(impact);
    if (newQuality < 0) return 0;
    if (newQuality > 100) return 100;
    Int.abs(newQuality)
  };

  // ============================================================================
  // EXPERIENCE AND LEVELING
  // ============================================================================

  public func calculateExperienceGain(
    action: Text,
    quantity: Nat
  ) : Nat {
    switch (action) {
      case ("harvest") { quantity / 100 }; // 1 XP per 100kg
      case ("plant") { quantity * 2 };     // 2 XP per tree
      case ("sell") { quantity / 1000 };   // 1 XP per 1000 PLN
      case ("upgrade") { 50 };             // 50 XP per upgrade
      case (_) { 0 };
    }
  };

  public func getLevelFromExperience(xp: Nat) : Nat {
    // Level = sqrt(XP / 100)
    var level : Nat = 1;
    var threshold : Nat = 100;
    
    while (xp >= threshold and level < 100) {
      level += 1;
      threshold := level * level * 100;
    };
    
    level
  };

  // ============================================================================
  // BANKRUPTCY RISK CALCULATION
  // ============================================================================

  public func estimateSeasonsUntilHarvest(currentSeason : Types.Season) : Nat {
    switch (currentSeason) {
      case (#Winter) { 3 }; // Winter -> Spring -> Summer -> Autumn (harvest in Summer)
      case (#Spring) { 2 }; // Spring -> Summer -> Autumn
      case (#Summer) { 1 }; // Summer -> Autumn
      case (#Autumn) { 4 }; // Harvest just passed, need to survive whole next year
    }
  };

  public func estimateSeasonalCosts(
    parcels: [CherryParcel],
    infrastructure: [Infrastructure],
    hasOrganic: Bool
  ) : Nat {
    let fixed = calculateFixedCosts(infrastructure);
    // Use first parcel's region for variable cost estimation
    let region = if (parcels.size() > 0) parcels[0].region else {
       // Fallback region if no parcels (unlikely for an active player)
       {
         province = #Opolskie;
         county = "Opole";
         commune = "Opole";
         communeType = #Mixed;
         population = 120000;
         marketSize = 0.8;
         laborCostMultiplier = 1.0;
       }
    };
    let variable = calculateVariableCosts(parcels, region, hasOrganic, infrastructure);
    fixed + variable.total
  };

  public func estimateHarvestCosts(
    parcels: [CherryParcel],
    infrastructure: [Infrastructure]
  ) : Nat {
    var totalHarvestCost : Nat = 0;
    for (parcel in parcels.vals()) {
      // Baseline 1.0: this cost estimate has no visibility into which
      // fertilizer type (if any) was applied per parcel (ECON-01, plan 03-06).
      let yieldOpt = calculateYieldPotential(parcel, infrastructure, 1.0);
      switch (yieldOpt) {
        case (?yield) {
          totalHarvestCost += yield * 2; // 2 PLN per kg labor cost
        };
        case null {};
      };
    };
    totalHarvestCost
  };
}
