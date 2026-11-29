// Mark Vinicius Cherry Tycoon - Main Backend Canister
// Complete game implementation based on GDD specifications

import HashMap "mo:base/HashMap";
import Principal "mo:base/Principal";
import Buffer "mo:base/Buffer";
import Text "mo:base/Text";
import Nat "mo:base/Nat";
import Array "mo:base/Array";
import Iter "mo:base/Iter";
import Int "mo:base/Int";
import Time "mo:base/Time";
import Debug "mo:base/Debug";
import Float "mo:base/Float";

import Types "types";
import GameLogic "game_logic";
import HiringLogic "hiring_logic";
import EventLogic "event_logic";
import CompetitorLogic "competitor_logic";
import StorageLogic "storage_logic";
import MarketLogic "market_logic";
import AnalyticsLogic "analytics_logic";
import LeaderboardLogic "leaderboard_logic";
import AccessControl "authorization/access-control";
import MixinAuthorization "authorization/MixinAuthorization";
import AuctionLogic "auction_logic";
import RiskLogic "risk_logic";
import SportsLogic "sports_logic";

actor CherryTycoon {
  
  
  // Type aliases
  type PlayerFarm = Types.PlayerFarm;
  type CherryParcel = Types.CherryParcel;
  type Infrastructure = Types.Infrastructure;
  type Inventory = Types.Inventory;
  type Statistics = Types.Statistics;
  type Season = Types.Season;
  type Weather = Types.Weather;
  type SaleType = Types.SaleType;
  type SoilType = Types.SoilType;
  type Province = Types.Province;
  type Region = Types.Region;
  type CommuneType = Types.CommuneType;
  type InfrastructureType = Types.InfrastructureType;
  type GameResult<T, E> = Types.Result<T, E>;
  type GameError = Types.GameError;
  type SeasonReport = Types.SeasonReport;
  type YearlyReport = Types.YearlyReport;
  type ParcelEconomics = Types.ParcelEconomics;

  // Authorization system
  let accessControlState = AccessControl.initState();

  public shared ({ caller }) func _initializeAccessControlWithSecret(userSecret : Text) : async () {
    await MixinAuthorization._initializeAccessControlWithSecret(accessControlState, caller, userSecret);
  };

  public query ({ caller }) func getCallerUserRole() : async AccessControl.UserRole {
    MixinAuthorization.getCallerUserRole(accessControlState, caller);
  };

  public shared ({ caller }) func assignCallerUserRole(user : Principal, role : AccessControl.UserRole) : async () {
    MixinAuthorization.assignCallerUserRole(accessControlState, caller, user, role);
  };

  public query ({ caller }) func isCallerAdmin() : async Bool {
    MixinAuthorization.isCallerAdmin(accessControlState, caller);
  };

  // ============================================================================
  // STATE MANAGEMENT
  // ============================================================================

  // Global game state
  var globalSeasonNumber : Nat = 1;
  var baseRetailPrice : Nat = 15; // PLN per kg
  var baseWholesalePrice : Nat = 10; // PLN per kg
  var topPlayersCache : [Types.LeaderboardEntry] = []; // Phase 6.1 Scalability Cache

  // Stable storage for upgrades (Traditional Motoko paradigm)
  stable var stablePlayerFarms : [(Principal, PlayerFarm)] = [];
  stable var stableSaturation : [(Text, (Nat, Int))] = [];
  stable var stableGlobalSeason : Nat = 1;
  stable var stableUserRoles : [(Principal, AccessControl.UserRole)] = [];
  stable var stableAdminAssigned : Bool = false;
  stable var stableTopPlayersCache : [Types.LeaderboardEntry] = [];

  // ECON-01 (plan 03-06, checkpoint option B): the fertilizer type last
  // applied to a parcel, persisted here rather than as a new field on
  // Types.CherryParcel. Follows the same shipped precedent as
  // `stableClubOwnership` (Phase 2) and `stableRunnerUpCredits` (plan 03-04):
  // a brand-new `stable var` is additive — existing canisters upgrade with an
  // empty list, and every existing parcel is treated as unfertilized (yield
  // modifier 1.0) until the player fertilizes it again. No existing record
  // shape changes, no Candid change, no `dfx generate`. Entry shape:
  // (parcelId, fertilizerType). Upserted (replace-not-append) on each
  // `fertilizeParcel` call so a parcel never carries more than one entry.
  stable var stableParcelFertilizerTypes : [(Text, Text)] = [];

  // Plan 004 PR1 (GEO-07): trees by age. Same side-table pattern as the fertilizer types above:
  // an additive `stable var`, no change to `CherryParcel`, existing canisters upgrade with an
  // empty list and every existing tree counts as a legacy tree aged by `parcel.treeAge`.
  // Entry: (parcelId, [(year planted = seasonNumber / 4, count)]); plantings in the same year merge.
  stable var stableParcelCohorts : [(Text, [(Nat, Nat)])] = [];

  // ECON-21 PR1 (additive `stable var`, existing canisters upgrade with an empty
  // array): kg each player has sold in a season, both channels. Entry:
  // (player, (seasonNumber the count belongs to, kg)). A count only applies while
  // its season number equals the farm's current one, so it resets itself when the
  // season advances and needs no hook in `_advanceSeasonInternal`.
  stable var stableSeasonSales : [(Principal, (Nat, Nat))] = [];

  // ECON-21 PR2 (additive `stable var`): the player's market scale input. Entry:
  // (player, (season number of the latest harvest, kg harvested in it)). K is the
  // largest of 5,000 kg and that total, 7,000 before the first harvest. Only harvested
  // kg count, so buying land or trees cannot inflate it.
  stable var stableMarketScale : [(Principal, (Nat, Nat))] = [];

  system func preupgrade() {
    stableMarketScale := Iter.toArray(marketScale.entries());
    stableSeasonSales := Iter.toArray(seasonSales.entries());
    stablePlayerFarms := Iter.toArray(playerFarms.entries());
    stableSaturation := Iter.toArray(regionalMarketSaturation.entries());
    stableGlobalSeason := globalSeasonNumber;
    stableUserRoles := Iter.toArray(accessControlState.userRoles.entries());
    stableAdminAssigned := accessControlState.adminAssigned;
    stableTopPlayersCache := topPlayersCache;
    stableAICompetitors := Iter.toArray(aiCompetitors.entries());
  };

  system func postupgrade() {
    marketScale := HashMap.fromIter<Principal, (Nat, Nat)>(
      stableMarketScale.vals(),
      10,
      Principal.equal,
      Principal.hash
    );
    stableMarketScale := [];
    seasonSales := HashMap.fromIter<Principal, (Nat, Nat)>(
      stableSeasonSales.vals(),
      10,
      Principal.equal,
      Principal.hash
    );
    stableSeasonSales := [];

    playerFarms := HashMap.fromIter<Principal, PlayerFarm>(
      stablePlayerFarms.vals(),
      10,
      Principal.equal,
      Principal.hash
    );
    topPlayersCache := stableTopPlayersCache;
    stablePlayerFarms := [];
    stableTopPlayersCache := [];

    regionalMarketSaturation := HashMap.fromIter<Text, (Nat, Int)>(
      stableSaturation.vals(),
      16,
      Text.equal,
      Text.hash
    );
    stableSaturation := [];

    globalSeasonNumber := stableGlobalSeason;

    accessControlState.adminAssigned := stableAdminAssigned;
    accessControlState.userRoles := HashMap.fromIter<Principal, AccessControl.UserRole>(
      stableUserRoles.vals(),
      10,
      Principal.equal,
      Principal.hash
    );
    stableUserRoles := [];
    
    let aiIter = HashMap.fromIter<Text, Types.AICompetitor>(Iter.fromArray(stableAICompetitors), 10, Text.equal, Text.hash);
    
    // Only re-seed if we have no persistent state from previous version
    if (aiIter.size() == 0) {
        let defaults = [CompetitorLogic.AI_MAREK, CompetitorLogic.AI_KASIA, CompetitorLogic.AI_HANS];
        for (d in defaults.vals()) {
            aiIter.put(d.id, d);
        };
    };
    aiCompetitors := aiIter;
    stableAICompetitors := [];
  };

  // Market Saturation (Phase 4)
  // Map: RegionName -> (TotalKilogramsSold, LastUpdateTimestamp)
  var regionalMarketSaturation = HashMap.HashMap<Text, (Nat, Int)>(
    16, Text.equal, Text.hash
  );

  // AI Competitor Map (Persistent State)
  var aiCompetitors = HashMap.HashMap<Text, Types.AICompetitor>(10, Text.equal, Text.hash);

  // Initialize AI competitors on clean install
  for (d in [CompetitorLogic.AI_MAREK, CompetitorLogic.AI_KASIA, CompetitorLogic.AI_HANS].vals()) {
    aiCompetitors.put(d.id, d);
  };

  // ECON-21 PR1: per-player kg sold this season (see stableSeasonSales).
  var seasonSales = HashMap.HashMap<Principal, (Nat, Nat)>(10, Principal.equal, Principal.hash);

  var marketScale = HashMap.HashMap<Principal, (Nat, Nat)>(10, Principal.equal, Principal.hash);

  private func marketScaleFor(player: Principal) : Nat {
    switch (marketScale.get(player)) {
      case (?(_, kg)) { if (kg < CompetitorLogic.MARKET_K_MIN) CompetitorLogic.MARKET_K_MIN else kg };
      case null { CompetitorLogic.MARKET_K_INIT };
    }
  };

  private func recordHarvest(player: Principal, seasonNumber: Nat, kg: Nat) {
    let total = switch (marketScale.get(player)) {
      case (?(season, acc)) { if (season == seasonNumber) acc + kg else kg };
      case null { kg };
    };
    marketScale.put(player, (seasonNumber, total));
  };

  private func soldThisSeasonFor(player: Principal, seasonNumber: Nat) : Nat {
    switch (seasonSales.get(player)) {
      case (?(season, kg)) { if (season == seasonNumber) kg else 0 };
      case null { 0 };
    }
  };

  // Core game data (Players and Farms)
  private var playerFarms = HashMap.HashMap<Principal, PlayerFarm>(
    10,
    Principal.equal,
    Principal.hash
  );

  // Helper: Get decayed volume based on time passed
  private func getDecayedVolume(regionName: Text) : Nat {
    let (storedVol, lastTime) = switch (regionalMarketSaturation.get(regionName)) {
      case null { (0, Time.now()) };
      case (?v) { v };
    };

    if (storedVol == 0) return 0;

    let now = Time.now();
    let elapsedNs = now - lastTime;
    // Decay rate: 5,000 kg per hour (approx 1.4 kg per second)
    // 1 hour = 3,600,000,000,000 ns
    let hoursPassed = elapsedNs / 3_600_000_000_000;
    
    // Only decay if at least 1 hour passed to avoid micro-calculations
    if (hoursPassed < 1) return storedVol;

    let decayAmount = Int.abs(hoursPassed) * 5_000;
    
    if (decayAmount >= storedVol) {
      0
    } else {
      Int.abs((storedVol : Int) - decayAmount)
    }
  };

  // Helper: Calculate saturation multiplier (1.0 -> 0.5 as volume increases)
  private func getSaturationMultiplier(regionName: Text) : Float {
    let currentVolume = getDecayedVolume(regionName);

    // Saturation threshold: 100,000 kg per region
    let threshold = 100_000.0;
    
    if (Float.fromInt(currentVolume) >= threshold) {
      0.5 // Maximum saturation penalty
    } else {
      // Linear decay from 1.0 to 0.5
      1.0 - ((Float.fromInt(currentVolume) / threshold) * 0.5)
    }
  };

  // ============================================================================
  // PLAYER MANAGEMENT
  // ============================================================================

  // Initialize a new player
  public shared({ caller }) func initializePlayer(
    playerId: Text,
    playerName: Text
  ) : async GameResult<Text, GameError> {
    
    // SEC-005: Reject anonymous callers
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };

    // SEC-008: Validate inputs
    if (Text.size(playerId) == 0 or Text.size(playerId) > 50) {
      return #Err(#InvalidOperation("playerId must be 1-50 characters"));
    };
    if (Text.size(playerName) == 0 or Text.size(playerName) > 50) {
      return #Err(#InvalidOperation("playerName must be 1-50 characters"));
    };

    // Check if player already exists - removed for stress test reset capability
    // switch (playerFarms.get(caller)) {
    //   case (?_) { return #Err(#AlreadyExists("Player already initialized")) };
    //   case null {};
    // };

    // Create starter parcel in Opole Province
    _setParcelCohorts("parcel_starter_" # playerId, []); // starter ids are deterministic: drop cohorts of a reset farm
    let starterParcel : CherryParcel = {
      id = "parcel_starter_" # playerId;
      ownerId = playerId;
      region = {
        province = #Opolskie;
        county = "Opole";
        commune = "Opole";
        communeType = #Mixed;
        population = 128000;
        marketSize = 0.8;
        laborCostMultiplier = 1.0;
      };
      soilType = #SandyClay;
      pH = 6.5;
      fertility = 0.7;
      permeability = 0.8;
      humidity = 0.6;
      size = 0.5; // 0.5 hectares
      plantedTrees = 50;
      treeAge = 5;
      isOrganic = false;
      organicConversionSeason = 0;
      organicCertified = false;
      lastHarvest = 0;
      quality = 60;
      waterLevel = 0.5;
      lastFertilized = 0;
    };

    // Create new player farm
    let newFarm : PlayerFarm = {
      owner = caller;
      playerId = playerId;
      playerName = playerName;
      cash = if (playerName == "AgentTest") 1_000_000 else 50000; // Starting cash: 50,000 PLN (Accelerated for testing)
      level = 1;
      experience = 0;
      reputation = 50;
      debt = 0;
      lastAuctionResolutionSeason = 0;
      parcels = [starterParcel];
      infrastructure = [];
      activeInsurance = null;
      inventory = {
        cherries = 0;
        organicCherries = 0;
        fertilizers = 10;
        pesticides = 5;
        organicTreatments = 10;
      };
      statistics = {
        totalHarvested = 0;
        totalSold = 0;
        totalRevenue = 0;
        totalCosts = 0;
        seasonsPlayed = 0;
        bestYearlyProfit = 0;
        averageYieldPerHa = 0.0;
        seasonalReports = [];
        yearlyReports = [];
      };
      currentSeason = #Spring;
      currentPhase = #Hiring;
      weather = null;
      seasonNumber = 1;
      lastActive = Int.abs(Time.now());
      hiredLabor = null; // Phase 5.7: Must be hired in Spring
      hasCropInsurance = false; // Phase 7.0
      inputMarket = MarketLogic.generateInputPrices(1, Int.abs(Time.now())); // Phase 5.7: Initialize market
      ownedClubs = [];
    };

    playerFarms.put(caller, newFarm);
    #Ok("Player " # playerName # " initialized successfully with starter farm")
  };

  // Phase 5.7: Hire Seasonal Labor
  public shared({ caller }) func hireLabor(
    laborChoice: Text
  ) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        
        if (farm.currentPhase != #Hiring) {
          return #Err(#SeasonalRestriction("Labor can only be hired during the Hiring phase. Current: " # debug_show(farm.currentPhase)));
        };

        if (farm.hiredLabor != null) {
          return #Err(#InvalidOperation("Labor contract already secured for this season."));
        };

        let (laborType, upfrontCost) = switch (HiringLogic.processHireLabor(laborChoice)) {
          case (#Err(e)) { return #Err(e) };
          case (#Ok(res)) { res };
        };

        if (farm.cash < upfrontCost) {
           return #Err(#InsufficientFunds { required = upfrontCost; available = farm.cash });
        };

        // ECON-17: the upfront fee is a labour cost. It used to leave the cash without touching
        // any report line, so the seasonal and yearly reports overstated profit by 500 / 1,500 / 3,000 PLN.
        let updatedStats = updateSeasonalReport(farm, func(r) {
          { r with
            laborCosts = r.laborCosts + upfrontCost;
            totalCosts = r.totalCosts + upfrontCost;
            netProfit = r.netProfit - (upfrontCost : Int);
          }
        });

        let updatedFarm = {
          farm with
          cash = Int.abs((farm.cash : Int) - (upfrontCost : Int));
          hiredLabor = ?laborType;
          statistics = { farm.statistics with
            totalCosts = farm.statistics.totalCosts + upfrontCost;
            seasonalReports = updatedStats.seasonalReports;
          };
        };

        playerFarms.put(caller, updatedFarm);
        #Ok("Successfully hired " # laborChoice # " labor for " # Nat.toText(upfrontCost) # " PLN upfront.")
      };
    }
  };

  // Phase 5.7: Bulk Supply Purchase (#Procurement phase)
  // Buys fertilizers, pesticides, or organic treatments at seasonal market prices with bulk discounts.
  // Bulk tiers: qty >= 20 → 10% off; qty >= 50 → 20% off. Max 100 units per call.
  public shared({ caller }) func purchaseSupplies(
    supplyType: Text,
    quantity: Nat
  ) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {

        if (farm.currentPhase != #Procurement) {
          return #Err(#SeasonalRestriction("Bulk supply purchases only allowed in Procurement phase. Current: " # debug_show(farm.currentPhase)));
        };

        // Validate supply type
        if (supplyType != "fertilizer" and supplyType != "pesticide" and supplyType != "organicTreatment") {
          return #Err(#InvalidOperation("Invalid supply type. Must be 'fertilizer', 'pesticide', or 'organicTreatment'"));
        };

        // Cap at 100 units per call (overflow guard)
        if (quantity == 0 or quantity > 100) {
          return #Err(#InvalidOperation("Quantity must be between 1 and 100 units"));
        };

        // Resolve base unit price from the seasonal input market
        let baseUnitPrice : Nat = switch (supplyType) {
          case ("fertilizer")       { farm.inputMarket.fertilizerPrice };
          case ("pesticide")        { farm.inputMarket.pesticidePrice };
          case ("organicTreatment") { farm.inputMarket.organicTreatmentPrice };
          case (_)                  { return #Err(#InvalidOperation("Unknown supply type")) };
        };

        // Apply bulk discount (integer math — no Float imports)
        // qty >= 50 → 20% off (price * 80 / 100)
        // qty >= 20 → 10% off (price * 90 / 100)
        let discountedUnitPrice : Nat =
          if (quantity >= 50) { (baseUnitPrice * 80) / 100 }
          else if (quantity >= 20) { (baseUnitPrice * 90) / 100 }
          else { baseUnitPrice };

        let totalCost = discountedUnitPrice * quantity;

        if (farm.cash < totalCost) {
          return #Err(#InsufficientFunds { required = totalCost; available = farm.cash });
        };

        // Update inventory
        let updatedInventory : Inventory = switch (supplyType) {
          case ("fertilizer")       { { farm.inventory with fertilizers = farm.inventory.fertilizers + quantity } };
          case ("pesticide")        { { farm.inventory with pesticides  = farm.inventory.pesticides  + quantity } };
          case ("organicTreatment") { { farm.inventory with organicTreatments = farm.inventory.organicTreatments + quantity } };
          case (_)                  { farm.inventory };
        };

        let updatedStats = updateSeasonalReport(farm, func(r) {
          { r with
            operationalCosts = r.operationalCosts + totalCost;
            totalCosts       = r.totalCosts + totalCost;
            netProfit        = r.netProfit - (totalCost : Int);
          }
        });

        let updatedFarm = {
          farm with
          cash      = Int.abs((farm.cash : Int) - (totalCost : Int));
          inventory = updatedInventory;
          statistics = { farm.statistics with
            totalCosts = farm.statistics.totalCosts + totalCost;
            seasonalReports = updatedStats.seasonalReports;
          };
        };

        playerFarms.put(caller, updatedFarm);
        let discountLabel =
          if (quantity >= 50) " (20% bulk discount applied)"
          else if (quantity >= 20) " (10% bulk discount applied)"
          else "";
        #Ok("Purchased " # Nat.toText(quantity) # " units of " # supplyType # " for " # Nat.toText(totalCost) # " PLN" # discountLabel)
      };
    }
  };

  // Get player's farm
  public shared query({ caller }) func getPlayerFarm() : async GameResult<PlayerFarm, GameError> {
    switch (playerFarms.get(caller)) {
      case (?farm) { #Ok(farm) };
      case null { #Err(#NotFound("Player not found. Please initialize first.")) };
    }
  };

  // ECON-25: storage capacity in kg, mirrored by `maxStorageCapacity` in gameLogic.ts: 10,000 kg
  // plus 10,000 per Warehouse level.
  private func _storageCapacityKg(farm: PlayerFarm) : Nat {
    var level : Nat = 0;
    for (infra in farm.infrastructure.vals()) {
      if (infra.infraType == #Warehouse and infra.level > level) { level := infra.level };
    };
    (level + 1) * 10_000
  };

  // ECON-25: what pressing Harvest on a parcel would do now, so the UI can warn before cherries are
  // lost to a full storage. `yieldKg` is what the trees produce (weather and labour applied),
  // `lostKg` the part that does not fit. Fails like harvestCherries when nothing can be harvested.
  public shared query({ caller }) func previewHarvest(parcelId: Text) : async GameResult<Types.HarvestPreview, GameError> {
    switch (playerFarms.get(caller)) {
      case null { #Err(#NotFound("Player not found")) };
      case (?farm) {
        switch (Array.find<CherryParcel>(farm.parcels, func(p) { p.id == parcelId })) {
          case null { #Err(#NotFound("Parcel not found")) };
          case (?parcel) {
            let fertilizerTypeMod = switch (_parcelFertilizerType(parcel.id)) {
              case null { 1.0 };
              case (?ft) { GameLogic.getFertilizerTypeModifier(ft) };
            };
            switch (GameLogic.calculateYieldFromTrees(parcel, farm.infrastructure, fertilizerTypeMod, _parcelCohorts(parcel.id), farm.seasonNumber)) {
              case null { #Err(#InvalidOperation("No bearing trees: young trees bear from next season, or the trees have died (over 40 years).")) };
              case (?base) {
                let weatherAdjusted = switch (farm.weather) {
                  case (null) { base };
                  case (?w) { GameLogic.applyWeatherImpact(base, w.weather, w.severity, w.mitigated) };
                };
                let produced = HiringLogic.applyHarvestLaborMultiplier(weatherAdjusted, farm.hiredLabor);
                let stored = farm.inventory.cherries + farm.inventory.organicCherries;
                let capacity = _storageCapacityKg(farm);
                let free : Nat = if (capacity > stored) { capacity - stored } else { 0 };
                #Ok({
                  yieldKg = produced;
                  storedKg = stored;
                  capacityKg = capacity;
                  freeKg = free;
                  lostKg = if (produced > free) { produced - free } else { 0 };
                })
              };
            }
          };
        }
      };
    }
  };

  // Plan 004 PR1: a parcel's trees by age (legacy trees plus cohorts), for the parcel card.
  public shared query({ caller }) func getParcelCohorts(parcelId: Text) : async GameResult<Types.ParcelCohorts, GameError> {
    switch (playerFarms.get(caller)) {
      case null { #Err(#NotFound("Player not found")) };
      case (?farm) {
        switch (Array.find<CherryParcel>(farm.parcels, func(p) { p.id == parcelId })) {
          case null { #Err(#NotFound("Parcel not found")) };
          case (?parcel) {
            let cohorts = _parcelCohorts(parcelId);
            let inCohorts = _cohortTrees(cohorts);
            #Ok({
              legacyTrees = if (parcel.plantedTrees > inCohorts) { parcel.plantedTrees - inCohorts } else { 0 };
              legacyAge = parcel.treeAge;
              cohorts = Array.map<(Nat, Nat), Types.TreeCohort>(cohorts, func((y, c)) {
                { yearPlanted = y; count = c; age = GameLogic.treeCohortAge(farm.seasonNumber, y) }
              });
            })
          };
        }
      };
    }
  };

  // Get condensed farm overview (for UI sidebar)
  public shared query({ caller }) func getFarmOverview() : async GameResult<Types.FarmOverview, GameError> {
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        
        // Calculate total trees
        var trees = 0;
        for (p in farm.parcels.vals()) {
          trees += p.plantedTrees;
        };

        let overview : Types.FarmOverview = {
            playerId = farm.playerId;
            playerName = farm.playerName;
            cash = farm.cash;
            debt = farm.debt;
            level = farm.level;
            experience = farm.experience;
            parcelCount = farm.parcels.size();
            totalTrees = trees;
            inventory = farm.inventory;
            currentSeason = farm.currentSeason;
            currentPhase = farm.currentPhase;
            weather = farm.weather;
            seasonNumber = farm.seasonNumber;
            lastAuctionResolutionSeason = farm.lastAuctionResolutionSeason;
            ownedClubs = farm.ownedClubs;
        };
        
        #Ok(overview)
      };
    }
  };

  // Get details for a specific parcel
  public shared query({ caller }) func getParcelDetails(parcelId: Text) : async GameResult<CherryParcel, GameError> {
     switch (playerFarms.get(caller)) {
       case null { #Err(#NotFound("Player not found")) };
       case (?farm) {
         let (parcelOpt, _) = findParcelIndex(farm.parcels, parcelId);
         switch (parcelOpt) {
           case null { #Err(#NotFound("Parcel not found")) };
           case (?parcel) { #Ok(parcel) };
         };
       };
     }
  };

  // DEBUG ONLY: Reset player state (SEC-003: restricted from anonymous)
  public shared({ caller }) func debugResetPlayer() : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case (?farm) { for (parcel in farm.parcels.vals()) { _setParcelCohorts(parcel.id, []) } };
      case null {};
    };
    let _ = playerFarms.remove(caller);
    seasonSales.delete(caller);
    marketScale.delete(caller);
    #Ok("Player reset successfully")
  };

  // DEBUG ONLY: Clear global auction pool
  public shared({ caller }) func debugClearMarket() : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    stableAuctionContracts := [];
    stableBids := [];
    stableSpotPrice := 10;
    lastResolutionSeason := 0;
    
    // Clear AI inventories
    let aiIds = ["ai_marek_GL02", "ai_kasia_NM01", "ai_hans_OPCITY"];
    for (aiId in aiIds.vals()) {
        switch (aiCompetitors.get(aiId)) {
            case (?ai) { aiCompetitors.put(aiId, { ai with inventoryKg = 0; totalRevenue = 0 }) };
            case null {};
        }
    };
    
    Debug.print("DEBUG: Global market state cleared");
    #Ok("Global market state cleared")
  };

  // DEBUG ONLY: Clear bids and contracts without resetting Spot Price
  public shared({ caller }) func debugClearBidsAndContracts() : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    stableAuctionContracts := [];
    stableBids := [];
    #Ok("Bids and Contracts cleared")
  };

  // DEBUG ONLY: Get all buffered bids
  public shared query({ caller }) func debugGetBids() : async GameResult<[Types.Bid], GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    #Ok(stableBids)
  };

  // DEBUG ONLY: Force set AI inventory for AI testing
  public shared({ caller }) func debugSetAIInventory(aiId: Text, amount: Nat) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (aiCompetitors.get(aiId)) {
        case (?ai) {
            aiCompetitors.put(aiId, { ai with inventoryKg = amount });
            #Ok("AI " # ai.name # " inventory forced to: " # Nat.toText(amount) # " kg")
        };
        case null { #Err(#NotFound("AI not found")) };
    }
  };

  // DEBUG ONLY: Force set weather for testing payouts/mitigation
  public shared({ caller }) func debugSetWeather(weatherType: Types.Weather, severity: Float, mitigated: Bool) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        let forcedWeather : Types.WeatherEvent = {
          weather = weatherType;
          severity = severity;
          season = farm.seasonNumber;
          impact = "DEBUG: Forced weather event";
          mitigated = mitigated;
        };
        let updatedFarm = {
          farm with
          weather = ?forcedWeather;
        };
        playerFarms.put(caller, updatedFarm);
        #Ok("Weather forced to: " # debug_show(weatherType))
      };
    };
  };

  // DEBUG ONLY: Force set player inventory for testing
  public shared({ caller }) func debugSetInventory(newCherries: Nat, newOrganic: Nat) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        let updatedFarm = {
          farm with
          inventory = {
            farm.inventory with
            cherries = newCherries;
            organicCherries = newOrganic;
          }
        };
        playerFarms.put(caller, updatedFarm);
        #Ok("Inventory forced to: " # Nat.toText(newCherries) # " kg regular, " # Nat.toText(newOrganic) # " kg organic")
      };
    };
  };

  // Get player statistics
  public shared query({ caller }) func getPlayerStats() : async GameResult<Statistics, GameError> {
    switch (playerFarms.get(caller)) {
      case (?farm) { #Ok(farm.statistics) };
      case null { #Err(#NotFound("Player not found")) };
    }
  };

  // Proactive check for bankruptcy risk (Query for UI)
  public query ({ caller }) func checkStability() : async GameResult<{ estimatedCost: Nat; available: Nat; isRisky: Bool }, GameError> {
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        // Check for organic parcels
        var hasOrganic = false;
        for (p in farm.parcels.vals()) {
          if (p.isOrganic) { hasOrganic := true };
        };

        let seasonsRemaining = GameLogic.estimateSeasonsUntilHarvest(farm.currentSeason);
        let seasonalCost = GameLogic.estimateSeasonalCosts(farm.parcels, farm.infrastructure, hasOrganic);
        let harvestCost = GameLogic.estimateHarvestCosts(farm.parcels, farm.infrastructure);
        
        let totalNeeded = (seasonsRemaining * seasonalCost) + harvestCost;
        let isRisky = farm.cash < totalNeeded;

        #Ok({
          estimatedCost = totalNeeded;
          available = farm.cash;
          isRisky = isRisky;
        })
      };
    }
  };

  // ============================================================================
  // PARCEL OPERATIONS
  // ============================================================================

  // Harvest cherries from a parcel
  public shared({ caller }) func harvestCherries(parcelId: Text) : async GameResult<Nat, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        
        // Phase 5.1: Phase gate — harvest only in Harvest phase
        if (farm.currentPhase != #Harvest) {
          return #Err(#SeasonalRestriction("Harvest only allowed in Harvest phase. Current: " # debug_show(farm.currentPhase)));
        };

        // Find the parcel
        let (_, indexOpt) = findParcelIndex(farm.parcels, parcelId);

        switch (indexOpt) {
          case null { return #Err(#NotFound("Parcel not found")) };
          case (?index) {
            let parcel = farm.parcels[index];
            
            // Check if trees are planted
            if (parcel.plantedTrees == 0) {
              return #Err(#InvalidOperation("No trees planted on this parcel"));
            };
            
            // Check if it's harvest season (Summer only for cherries)
            if (farm.currentSeason != #Summer) {
              return #Err(#SeasonalRestriction("Cherries can only be harvested in Summer"));
            };
            
            // Check if already harvested this season
            if (parcel.lastHarvest == farm.seasonNumber) {
              return #Err(#SeasonalRestriction("Parcel already harvested this season"));
            };

            // ECON-01 (plan 03-06): look up whichever fertilizer type was
            // last applied to this parcel and convert it to a yield modifier.
            // A parcel with no entry (never fertilized, or fertilized before
            // this plan shipped) falls back to 1.0 — no change to existing
            // payouts.
            let fertilizerTypeMod = switch (_parcelFertilizerType(parcel.id)) {
              case null { 1.0 };
              case (?ft) { GameLogic.getFertilizerTypeModifier(ft) };
            };

            // Plan 004 PR1: yield from the trees (mature-equivalent trees per hectare). A parcel with
            // no bearing tree (all too young, or dead) is rejected with no state change, so a 0 kg
            // harvest can never reach `recordHarvest` and reset the market scale K.
            let harvestedAmountOpt = GameLogic.calculateYieldFromTrees(
              parcel,
              farm.infrastructure,
              fertilizerTypeMod,
              _parcelCohorts(parcel.id),
              farm.seasonNumber
            );

            let baseHarvestedAmount = switch (harvestedAmountOpt) {
              case null { return #Err(#InvalidOperation("No bearing trees: young trees bear from next season, or the trees have died (over 40 years).")) };
              case (?amount) { amount };
            };

            // Phase 5.1: Apply active weather impact on yield
            let weatherAdjustedAmount = switch (farm.weather) {
              case (null) { baseHarvestedAmount };
              case (?w) { GameLogic.applyWeatherImpact(baseHarvestedAmount, w.weather, w.severity, w.mitigated) };
            };

            // Phase 5.7: Apply Labor Yield Multiplier (Int math to avoid Float module errors)
            let producedAmount : Nat = HiringLogic.applyHarvestLaborMultiplier(weatherAdjustedAmount, farm.hiredLabor);

            // ECON-25: only what fits in the storage is picked; the surplus stays on the tree and is
            // lost. A player makes room by selling first (selling is allowed in Growth and Harvest) or
            // by enlarging the warehouse. A full storage rejects the harvest with no state change.
            let storedKg = farm.inventory.cherries + farm.inventory.organicCherries;
            let capacityKg = _storageCapacityKg(farm);
            let freeKg : Nat = if (capacityKg > storedKg) { capacityKg - storedKg } else { 0 };
            if (freeKg == 0) {
              return #Err(#InvalidOperation("Storage is full (" # Nat.toText(storedKg) # " of " # Nat.toText(capacityKg) # " kg). Sell cherries or enlarge the warehouse before harvesting."));
            };
            let harvestedAmount : Nat = if (producedAmount > freeKg) { freeKg } else { producedAmount };

            // Update parcel
            let updatedParcels = Array.tabulate<CherryParcel>(
              farm.parcels.size(),
              func(i: Nat) : CherryParcel {
                if (i == index) {
                    let baseQuality = GameLogic.calculateQualityScore(parcel, farm.infrastructure);
                    let finalQuality = switch (farm.weather) {
                        case (null) { baseQuality };
                        case (?w) { GameLogic.applyWeatherQualityImpact(baseQuality, w.weather, w.severity) };
                    };
                    {
                      parcel with
                      lastHarvest = farm.seasonNumber;
                      quality = finalQuality;
                    }
                } else {
                  farm.parcels[i]
                }
              }
            );

            // Update inventory - track organic vs regular separately
            let updatedInventory = if (parcel.organicCertified) {
              {
                farm.inventory with
                organicCherries = farm.inventory.organicCherries + harvestedAmount;
              }
            } else {
              {
                farm.inventory with
                cherries = farm.inventory.cherries + harvestedAmount;
              }
            };

            // Phase 5.7: Calculate labor cost based on contract
            let laborCostPerKg : Nat = HiringLogic.calculateHarvestLaborCost(farm.hiredLabor);
            let laborCost = Int.abs(harvestedAmount) * laborCostPerKg;
            
            let updatedStats = updateSeasonalReport(farm, func(r) {
              let updatedReport = { r with
                laborCosts = r.laborCosts + laborCost;
                totalCosts = r.totalCosts + laborCost;
                totalHarvested = r.totalHarvested + harvestedAmount;
                netProfit = r.netProfit - (laborCost : Int);
              };
              updateParcelEconomics(updatedReport, parcelId, parcel.region.province, func(p) {
                { p with 
                  yield = p.yield + harvestedAmount;
                  costs = p.costs + laborCost;
                  netProfit = p.netProfit - (laborCost : Int);
                }
              })
            });

            // Add experience
            let xpGain = GameLogic.calculateExperienceGain("harvest", harvestedAmount);
            let newXp = farm.experience + xpGain;
            let newLevel = GameLogic.getLevelFromExperience(newXp);

            let updatedFarm = {
              farm with
              parcels = updatedParcels;
              inventory = updatedInventory;
              cash = if (farm.cash >= laborCost) Int.abs((farm.cash : Int) - (laborCost : Int)) else 0;
              statistics = { updatedStats with
                totalHarvested = farm.statistics.totalHarvested + harvestedAmount;
                totalCosts = farm.statistics.totalCosts + laborCost;
              };
              experience = newXp;
              level = newLevel;
            };

            playerFarms.put(caller, updatedFarm);
            // ECON-21 PR2: this harvest sets the player's market scale K (only harvested kg count)
            // (the market scale follows what the farm produced, not what the storage could take)
            recordHarvest(caller, farm.seasonNumber, producedAmount);
            #Ok(harvestedAmount)
          };
        };
      };
    }
  };

  // Water a parcel
  public shared({ caller }) func waterParcel(parcelId: Text) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        
        // Phase 5.7: Phase gate — watering allowed in Procurement, Investment, or Growth to combat early droughts
        if (farm.currentPhase != #Procurement and farm.currentPhase != #Investment and farm.currentPhase != #Growth) {
          return #Err(#SeasonalRestriction("Watering allowed in Procurement, Investment, or Growth phases. Current: " # debug_show(farm.currentPhase)));
        };

        let (_, indexOpt) = findParcelIndex(farm.parcels, parcelId);

        switch (indexOpt) {
          case null { return #Err(#NotFound("Parcel not found")) };
          case (?index) {
            let parcel = farm.parcels[index];
            
            // Cost of watering
            let waterCost = 200; // PLN
            let laborShare = 150;
            let operationalShare = 50;
            
            // Check for bankruptcy risk
            switch (checkBankruptcyRisk(farm, waterCost)) {
              case (#Err(e)) { return #Err(e) };
              case (#Ok(())) {};
            };

            // Update parcel water level
            let newWaterLevel = if (parcel.waterLevel + 0.3 > 1.0) { 1.0 } else { parcel.waterLevel + 0.3 };
            
            let updatedParcels = Array.tabulate<CherryParcel>(
              farm.parcels.size(),
              func(i: Nat) : CherryParcel {
                if (i == index) {
                  { parcel with waterLevel = newWaterLevel }
                } else {
                  farm.parcels[i]
                }
              }
            );

            let updatedStats = updateSeasonalReport(farm, func(r) {
              let updatedReport = { r with 
                laborCosts = r.laborCosts + laborShare;
                operationalCosts = r.operationalCosts + operationalShare;
                totalCosts = r.totalCosts + waterCost;
                netProfit = r.netProfit - (waterCost : Int);
              };
              updateParcelEconomics(updatedReport, parcelId, parcel.region.province, func(p) {
                { p with 
                  costs = p.costs + waterCost;
                  netProfit = p.netProfit - (waterCost : Int);
                }
              })
            });

            let updatedFarm = {
              farm with
              parcels = updatedParcels;
              cash = Int.abs((farm.cash : Int) - (waterCost : Int));
              statistics = { farm.statistics with 
                totalCosts = farm.statistics.totalCosts + waterCost;
                seasonalReports = updatedStats.seasonalReports;
              };
            };

            playerFarms.put(caller, updatedFarm);
            #Ok("Parcel watered successfully")
          };
        };
      };
    }
  };

  // Plan 004 PR1: read/upsert helpers for `stableParcelCohorts`.
  private func _parcelCohorts(parcelId: Text) : [(Nat, Nat)] {
    switch (Array.find<(Text, [(Nat, Nat)])>(stableParcelCohorts, func((id, _)) { id == parcelId })) {
      case (?(_, cohorts)) { cohorts };
      case null { [] };
    }
  };

  private func _setParcelCohorts(parcelId: Text, cohorts: [(Nat, Nat)]) {
    let others = Array.filter<(Text, [(Nat, Nat)])>(stableParcelCohorts, func((id, _)) { id != parcelId });
    stableParcelCohorts := if (cohorts.size() == 0) { others } else { Array.append<(Text, [(Nat, Nat)])>(others, [(parcelId, cohorts)]) };
  };

  private func _addCohort(parcelId: Text, yearPlanted: Nat, count: Nat) {
    let existing = _parcelCohorts(parcelId);
    let merged = switch (Array.find<(Nat, Nat)>(existing, func((y, _)) { y == yearPlanted })) {
      case (?_) { Array.map<(Nat, Nat), (Nat, Nat)>(existing, func((y, c)) { if (y == yearPlanted) { (y, c + count) } else { (y, c) } }) };
      case null { Array.append<(Nat, Nat)>(existing, [(yearPlanted, count)]) };
    };
    _setParcelCohorts(parcelId, merged);
  };

  private func _cohortTrees(cohorts: [(Nat, Nat)]) : Nat {
    var total : Nat = 0;
    for ((_, c) in cohorts.vals()) { total += c };
    total
  };

  // ECON-01 (plan 03-06): read/upsert helpers for `stableParcelFertilizerTypes`,
  // following the same shape as `_clubOwner` / `_recordClubOwnership`.
  private func _parcelFertilizerType(parcelId: Text) : ?Text {
    switch (Array.find<(Text, Text)>(stableParcelFertilizerTypes, func((id, _)) { id == parcelId })) {
      case (?(_, fertilizerType)) { ?fertilizerType };
      case null { null };
    }
  };

  private func _recordParcelFertilizerType(parcelId: Text, fertilizerType: Text) {
    let existing = Array.find<(Text, Text)>(stableParcelFertilizerTypes, func((id, _)) { id == parcelId });
    switch (existing) {
      case (?_) {
        stableParcelFertilizerTypes := Array.map<(Text, Text), (Text, Text)>(
          stableParcelFertilizerTypes,
          func((id, ft)) {
            if (id == parcelId) { (id, fertilizerType) } else { (id, ft) }
          }
        );
      };
      case null {
        stableParcelFertilizerTypes := Array.append<(Text, Text)>(
          stableParcelFertilizerTypes, [(parcelId, fertilizerType)]
        );
      };
    }
  };

  // Fertilize a parcel
  public shared({ caller }) func fertilizeParcel(
    parcelId: Text,
    fertilizerType: Text
  ) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {

        // ECON-01 (plan 03-06, V5 input validation): closed-set guard, in the
        // same shape as `purchaseSupplies`'s supply-type check. Placed before
        // any state is read or written so a rejected call mutates nothing —
        // exact, case-sensitive match against the three canonical wire
        // strings; no normalization, since the frontend picker (plan 03-07)
        // only ever sends one of these three exact values.
        if (fertilizerType != "OrganicCompatible" and fertilizerType != "SyntheticStandard" and fertilizerType != "SyntheticIntensive") {
          return #Err(#InvalidOperation("Invalid fertilizer type. Must be 'OrganicCompatible', 'SyntheticStandard', or 'SyntheticIntensive'"));
        };

        // ECON-15: OrganicCompatible consumes an organic treatment, the synthetic
        // types consume a fertilizer. Before this, `organicTreatments` was sold in
        // the market and never read, so buying it did nothing.
        if (GameLogic.consumesOrganicTreatment(fertilizerType)) {
          if (farm.inventory.organicTreatments == 0) {
            return #Err(#InvalidOperation("No organic treatments in inventory"));
          };
        } else if (farm.inventory.fertilizers == 0) {
          return #Err(#InvalidOperation("No fertilizers in inventory"));
        };

        // Seasonal Check: Fertilization effective in all seasons except for extreme dormancy if/when implemented
        // Currently allowing all seasons to match frontend phase gating
        if (farm.currentSeason != #Spring and farm.currentSeason != #Summer and farm.currentSeason != #Autumn and farm.currentSeason != #Winter) {
          return #Err(#SeasonalRestriction("Fertilization is only effective during active lifecycle phases. Current: " # debug_show(farm.currentSeason)));
        };

        let (_, indexOpt) = findParcelIndex(farm.parcels, parcelId);

        switch (indexOpt) {
          case null { return #Err(#NotFound("Parcel not found")) };
          case (?index) {
            let parcel = farm.parcels[index];

            // ECON-REBALANCE: synthetic fertilizers are refused on organic or certified
            // parcels (they were accepted, which let an organic grower fertilize chemically
            // while keeping the organic price premium).
            if (GameLogic.isSyntheticFertilizer(fertilizerType) and (parcel.isOrganic or parcel.organicCertified)) {
              return #Err(#InvalidOperation("Organic parcels accept only OrganicCompatible fertilizer"));
            };

            // ECON-REBALANCE: one application per parcel per season. `lastFertilized` was
            // written below but never read, so a parcel could be fertilized repeatedly in
            // one turn and the cost of each type meant nothing.
            if (parcel.lastFertilized == farm.seasonNumber) {
              return #Err(#InvalidOperation("This parcel was already fertilized this season"));
            };
            
            // Increase fertility slightly
            let newFertility = if (parcel.fertility + 0.1 > 1.0) { 1.0 } else { parcel.fertility + 0.1 };
            
            let updatedParcels = Array.tabulate<CherryParcel>(
              farm.parcels.size(),
              func(i: Nat) : CherryParcel {
                if (i == index) {
                  {
                    parcel with
                    fertility = newFertility;
                    lastFertilized = farm.seasonNumber;
                  }
                } else {
                  farm.parcels[i]
                }
              }
            );

            let updatedInventory = if (GameLogic.consumesOrganicTreatment(fertilizerType)) {
              {
                farm.inventory with
                organicTreatments = Int.abs((farm.inventory.organicTreatments : Int) - (1 : Int));
              }
            } else {
              {
                farm.inventory with
                fertilizers = Int.abs((farm.inventory.fertilizers : Int) - (1 : Int));
              }
            };

            // Check for bankruptcy risk (Labor + Fertilizer)
            let fertilizerCost = GameLogic.getFertilizerCost(fertilizerType);
            let laborShare = fertilizerCost.labor;
            let operationalShare = fertilizerCost.operations;
            let totalCost = laborShare + operationalShare;

            switch (checkBankruptcyRisk(farm, totalCost)) {
              case (#Err(e)) { return #Err(e) };
              case (#Ok(())) {};
            };

            let updatedStats = updateSeasonalReport(farm, func(r) {
              let updatedReport = { r with 
                laborCosts = r.laborCosts + laborShare;
                operationalCosts = r.operationalCosts + operationalShare;
                totalCosts = r.totalCosts + totalCost;
                netProfit = r.netProfit - (totalCost : Int);
              };
              updateParcelEconomics(updatedReport, parcelId, parcel.region.province, func(p) {
                { p with 
                  costs = p.costs + totalCost;
                  netProfit = p.netProfit - (totalCost : Int);
                }
              })
            });

            let updatedFarm = {
              farm with
              parcels = updatedParcels;
              inventory = updatedInventory;
              cash = if (farm.cash >= totalCost) Int.abs((farm.cash : Int) - (totalCost : Int)) else 0;
              statistics = { updatedStats with
                totalCosts = farm.statistics.totalCosts + totalCost;
              };
            };

            // ECON-01 (plan 03-06): persist which type was applied, so
            // `calculateYieldPotential` can see it at the next harvest.
            // `parcel.isOrganic` is not read, written, or branched on here
            // (D-02) — applying Synthetic-Intensive to an organic parcel is
            // permitted and does not change organic status.
            _recordParcelFertilizerType(parcelId, fertilizerType);

            playerFarms.put(caller, updatedFarm);
            #Ok("Parcel fertilized successfully")
          };
        };
      };
    }
  };

  // Start organic conversion for a parcel (Takes 2 seasons)
  public shared({ caller }) func startOrganicConversion(
    parcelId: Text
  ) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        
        // Phase 5.6: Phase gate — organic conversion only in Planning or Investment phase
        if (farm.currentPhase != #Planning and farm.currentPhase != #Investment) {
          return #Err(#SeasonalRestriction("Organic conversion only allowed in Planning or Investment phase. Current: " # debug_show(farm.currentPhase)));
        };

        let (_, indexOpt) = findParcelIndex(farm.parcels, parcelId);

        switch (indexOpt) {
          case null { return #Err(#NotFound("Parcel not found")) };
          case (?index) {
            let parcel = farm.parcels[index];
            
            if (parcel.isOrganic or parcel.organicCertified) {
              return #Err(#InvalidOperation("Parcel is already organic or in conversion"));
            };

            // Certification cost (GDD Section 5)
            let conversionCost = 5000; // PLN initial fee
            
            // Check for bankruptcy risk
            switch (checkBankruptcyRisk(farm, conversionCost)) {
              case (#Err(e)) { return #Err(e) };
              case (#Ok(())) {};
            };

            let updatedParcels = Array.tabulate<CherryParcel>(
              farm.parcels.size(),
              func(i: Nat) : CherryParcel {
                if (i == index) {
                  {
                    parcel with
                    isOrganic = true;
                    organicConversionSeason = farm.seasonNumber;
                    organicCertified = false;
                  }
                } else {
                  farm.parcels[i]
                }
              }
            );

            let updatedStats = updateSeasonalReport(farm, func(r) {
              let updatedReport = { r with 
                certificationCosts = r.certificationCosts + conversionCost;
                totalCosts = r.totalCosts + conversionCost;
                netProfit = r.netProfit - (conversionCost : Int);
              };
              updateParcelEconomics(updatedReport, parcelId, parcel.region.province, func(p) {
                { p with 
                  costs = p.costs + conversionCost;
                  netProfit = p.netProfit - (conversionCost : Int);
                }
              })
            });

            let updatedFarm = {
              farm with
              parcels = updatedParcels;
              cash = Int.abs((farm.cash : Int) - (conversionCost : Int));
              statistics = { updatedStats with 
                totalCosts = farm.statistics.totalCosts + conversionCost;
              };
            };

            playerFarms.put(caller, updatedFarm);
            #Ok("Organic conversion started successfully (Certification takes 2 years: the third harvest is the first organic one)")
          };
        };
      };
    }
  };

  // Phase 5.7: Inspect and Repair (#Maintenance phase)
  // Player pays to service all infrastructure and prevent degradation.
  // Skipping this phase causes advancePhase to silently downgrade infra levels.
  public shared({ caller }) func inspectAndRepair() : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {

        if (farm.currentPhase != #Maintenance) {
          return #Err(#SeasonalRestriction("Inspection and repair only allowed in Maintenance phase. Current: " # debug_show(farm.currentPhase)));
        };

        // Repair cost: half the accumulated wear, over the assets that have any
        // (MAINT-02 — the old flat 500/level could never pay back for any asset
        // whose spec upkeep was under ~625). Shared with the frontend mirror via
        // GameLogic.getRepairCost.
        let finalCost = GameLogic.getRepairCost(farm.infrastructure);

        // Nothing has worn: charging for this would be charging for a message.
        if (finalCost == 0) {
          return #Ok(
            "Inspection complete. Every asset is already at spec upkeep ("
            # Nat.toText(GameLogic.calculateFixedCosts(farm.infrastructure))
            # " PLN/year) — nothing to service, no charge."
          );
        };

        if (farm.cash < finalCost) {
          return #Err(#InsufficientFunds { required = finalCost; available = farm.cash });
        };

        // Service every asset back to its canonical per-type upkeep.
        //
        // This used to write `maintenanceCost = i.level * 100`, an arbitrary
        // value unrelated to the asset type, while a comment claimed it was a
        // sentinel telling a degradation check to skip. No such check existed —
        // nothing in the backend degraded anything — but `maintenanceCost` IS
        // summed by GameLogic.calculateFixedCosts and charged every season, so
        // that line silently rewrote recurring upkeep: a Shaker L1 went
        // 1200 -> 100 (a permanent 92% discount) while a Warehouse L3 went
        // 250 -> 300 (an increase). See MAINT-01.
        //
        // Wear is now real (GameLogic.degradeMaintenance, applied on each season
        // transition), so resetting to spec is a genuine repair.
        //
        // Only WORN assets are touched (MAINT-02). Assets already at spec are
        // left as-is, and so are the below-spec ones left behind by the old
        // `level * 100` bug — the player is not charged an inspection fee to
        // have a discount taken away. Those climb back through spec on their own
        // via degradeMaintenance.
        let maintainedInfra = Array.map<Infrastructure, Infrastructure>(farm.infrastructure, func(i) {
          let spec = GameLogic.getMaintenanceCost(i.infraType);
          if (i.maintenanceCost > spec) { { i with maintenanceCost = spec } } else { i }
        });

        let updatedStats = updateSeasonalReport(farm, func(r) {
          { r with
            maintenanceCosts = r.maintenanceCosts + finalCost;
            totalCosts       = r.totalCosts + finalCost;
            netProfit        = r.netProfit - (finalCost : Int);
          }
        });

        let updatedFarm = {
          farm with
          cash           = Int.abs((farm.cash : Int) - (finalCost : Int));
          infrastructure = maintainedInfra;
          statistics     = { farm.statistics with
            totalCosts = farm.statistics.totalCosts + finalCost;
            seasonalReports = updatedStats.seasonalReports;
          };
        };

        playerFarms.put(caller, updatedFarm);
        // Report what actually happened. The old message claimed "Degradation
        // prevented." while no degradation existed and the real effect was an
        // undocumented rewrite of recurring upkeep (MAINT-01). The count is the
        // number of assets actually serviced, not the size of the fleet.
        let infraCount = Array.filter<Infrastructure>(
          farm.infrastructure,
          func(i) { GameLogic.getMaintenanceExcess(i) > 0 }
        ).size();
        let upkeepBefore = GameLogic.calculateFixedCosts(farm.infrastructure);
        let upkeepAfter = GameLogic.calculateFixedCosts(maintainedInfra);
        #Ok(
          "Inspection complete. Serviced " # Nat.toText(infraCount) # " asset(s) for "
          # Nat.toText(finalCost) # " PLN. Annual upkeep restored to spec: "
          # Nat.toText(upkeepBefore) # " -> " # Nat.toText(upkeepAfter) # " PLN."
        )
      };
    }
  };

  // Phase 5.6: Cut and Prune to maintain quality
  public shared({ caller }) func cutAndPrune(
    parcelId: Text
  ) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        if (farm.currentPhase != #CutAndPrune) {
          return #Err(#SeasonalRestriction("Pruning only allowed in CutAndPrune phase. Current: " # debug_show(farm.currentPhase)));
        };

        let (_, indexOpt) = findParcelIndex(farm.parcels, parcelId);
        switch (indexOpt) {
          case null { return #Err(#NotFound("Parcel not found")) };
          case (?index) {
            let parcel = farm.parcels[index];
            
            let pruneCost = 100 * parcel.plantedTrees; // 100 PLN per tree
            if (farm.cash < pruneCost) {
               return #Err(#InsufficientFunds { required = pruneCost; available = farm.cash });
            };

            let newQuality = if (parcel.quality < 100) {
              if (parcel.quality + 10 > 100) 100 else parcel.quality + 10
            } else { parcel.quality };

            let updatedParcel = {
              parcel with
              quality = newQuality;
            };
            
            let updatedParcels = Array.tabulate<CherryParcel>(farm.parcels.size(), func(i: Nat) : CherryParcel {
                if (i == index) { updatedParcel } else { farm.parcels[i] }
            });

            let updatedFarm = {
              farm with
              cash = Int.abs((farm.cash : Int) - (pruneCost : Int));
              parcels = updatedParcels;
            };

            playerFarms.put(caller, updatedFarm);
            #Ok("Parcel pruned successfully for " # Nat.toText(pruneCost) # " PLN. Quality improved.")
          };
        };
      };
    };
  };

  // Plant trees on a parcel
  public shared({ caller }) func plantTrees(
    parcelId: Text,
    quantity: Nat
  ) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        
        // Phase 5.6: Phase gate — planting only in Investment phase
        if (farm.currentPhase != #Investment) {
          return #Err(#SeasonalRestriction("Planting only allowed in Investment phase. Current: " # debug_show(farm.currentPhase)));
        };

        let costPerTree = 150; // PLN (plan 004: was 50, which made a tree practically free)
        let totalCost = quantity * costPerTree;
        
        // Check for bankruptcy risk
        switch (checkBankruptcyRisk(farm, totalCost)) {
          case (#Err(e)) { return #Err(e) };
          case (#Ok(())) {};
        };
        
        let (_, indexOpt) = findParcelIndex(farm.parcels, parcelId);

        switch (indexOpt) {
          case null { return #Err(#NotFound("Parcel not found")) };
          case (?index) {
            let parcel = farm.parcels[index];
            
            // Check tree density limit: 400 trees per hectare (from GDD)
            let maxTrees = Int.abs(Float.toInt(parcel.size * 400.0));
            let currentTrees = parcel.plantedTrees;
            
            if (currentTrees + quantity > maxTrees) {
              return #Err(#InvalidOperation("Exceeds maximum tree density (400 trees per hectare). Max: " # Nat.toText(maxTrees) # ", Current: " # Nat.toText(currentTrees)));
            };
            
            let updatedParcels = Array.tabulate<CherryParcel>(
              farm.parcels.size(),
              func(i: Nat) : CherryParcel {
                if (i == index) {
                  {
                    parcel with
                    plantedTrees = parcel.plantedTrees + quantity;
                  }
                } else {
                  farm.parcels[i]
                }
              }
            );

            // Add experience
            let xpGain = GameLogic.calculateExperienceGain("plant", quantity);
            let newXp = farm.experience + xpGain;
            let newLevel = GameLogic.getLevelFromExperience(newXp);

            let updatedSeasonStats = updateSeasonalReport(farm, func(r) {
              let updatedReport = { r with 
                operationalCosts = r.operationalCosts + totalCost;
                totalCosts = r.totalCosts + totalCost;
                netProfit = r.netProfit - (totalCost : Int);
              };
              updateParcelEconomics(updatedReport, parcelId, parcel.region.province, func(p) {
                { p with 
                  costs = p.costs + totalCost;
                  netProfit = p.netProfit - (totalCost : Int);
                }
              })
            });

            let updatedFarm = {
              farm with
              parcels = updatedParcels;
              cash = Int.abs((farm.cash : Int) - (totalCost : Int));
              statistics = { farm.statistics with 
                totalCosts = farm.statistics.totalCosts + totalCost;
                seasonalReports = updatedSeasonStats.seasonalReports;
              };
              experience = newXp;
              level = newLevel;
            };

            playerFarms.put(caller, updatedFarm);
            // GEO-07: the new trees are a cohort of their own and mature on their own clock
            if (quantity > 0) { _addCohort(parcelId, farm.seasonNumber / 4, quantity) };
            #Ok("Planted " # Nat.toText(quantity) # " trees successfully")
          };
        };
      };
    }
  };

  // ============================================================================
  // ECONOMIC SYSTEM
  // ============================================================================

  // ECON-21 PR0: the one place a sale is priced. sellCherries pays it, quoteSale
  // reports it, so a quote can never differ from the payout. No balance change:
  // the arithmetic is the block that used to sit inside sellCherries; only the AI
  // draw is now seeded by the season instead of Time.now().
  private func computeSaleQuote(farm: PlayerFarm, quantity: Nat, saleType: Text, soldBefore: Nat, marketK: Nat) : { quote: Types.SaleQuote; regionKey: Text } {
        // Determine Region (Use first parcel's region as primary market)
        let regionName = if (farm.parcels.size() > 0) {
          farm.parcels[0].region.province
        } else {
          #Opolskie // Default fallback
        };
        // Convert variant to text for map key
        let regionKey = debug_show(regionName);

        // Calculate Saturation Multiplier
        let saturationMult = getSaturationMultiplier(regionKey);

        // ECON-21 PR2: the market scales with the player. AI supply, baseline and demand are
        // functions of the player's market scale K and of the farm's season number (the AI
        // draw is fixed for the season, ECON-21 PR0); the sale is priced along the curve
        // from what this player already sold this season (PR1). See competitor_logic.mo.
        let aiSupplyKg = CompetitorLogic.marketAISupplyKg(farm.currentSeason, farm.seasonNumber, marketK);
        let baselineKg = CompetitorLogic.marketBaselineKg(marketK);
        let seasonDemand = CompetitorLogic.marketDemandKg(farm.currentSeason, marketK);
        // marketMult in [0.5, 1.2]: floor per SECURITY_DIRECTIVE_V1 s2.5, ceiling so scarcity is paid.
        let marketMult = CompetitorLogic.integratedMarketMultiplier(soldBefore, quantity, aiSupplyKg, baselineKg, seasonDemand);

        // ECON-22: the organic premium is paid on organic stock only. Retail sells organic kg
        // first (they carry the premium); wholesale has no premium, so it sells conventional
        // kg first and keeps the organic stock for retail.
        let organicKg : Nat = if (saleType == "retail") {
          if (farm.inventory.organicCherries < quantity) farm.inventory.organicCherries else quantity
        } else { 0 };
        let organicShare : Float = if (quantity > 0) { Float.fromInt(organicKg) / Float.fromInt(quantity) } else { 0.0 };
        let hasOrganicCertified = organicKg > 0;

        // Calculate price based on sale type, saturation, and AI market competition
        // ECON-13: one quality measure for both channels. Wholesale used to be priced as if
        // every farm scored a hardcoded 60; it now uses the same average as retail, and the
        // Sell modal's preview computes it with the gameLogic.ts mirror of calculateQualityScore.
        var totalQuality = 0;
        for (p in farm.parcels.vals()) {
          totalQuality += GameLogic.calculateQualityScore(p, farm.infrastructure);
        };
        let avgQuality = if (farm.parcels.size() > 0) {
          totalQuality / farm.parcels.size()
        } else { 50 };

        var unitPriceOut : Float = 0.0;
        var hasProcessingOut = false;
        let revenue = if (saleType == "retail") {
          
          // Apply AI market multiplier on top of saturation
          let basePrice = GameLogic.calculateRetailPrice(
            baseRetailPrice,
            if (farm.parcels.size() > 0) farm.parcels[0].region.marketSize else 0.8,
            avgQuality,
            organicShare,
            saturationMult,
            GameLogic.getSeasonSaleMultiplier(farm.currentSeason)
          );
          
          // Calculate total float revenue to preserve precision across bulk sales
          unitPriceOut := basePrice * marketMult;
          let totalFloatRevenue = basePrice * marketMult * Float.fromInt(quantity);
          let computedRevenue = Int.abs(Float.toInt(totalFloatRevenue));
          if (computedRevenue < quantity) quantity else computedRevenue // Floor: 1 PLN/kg
        } else {
          // Phase 8.0: Apply Flood Factor to Wholesale
          // If selling wholesale, the base price is now influenced by the global stableSpotPrice.
          // UX-05: derived from the caller's own farm record, never from a parameter of
          // sellCherries -- a caller-supplied flag would be free money (the ECON-09 class).
          let hasProcessingFacility = switch (Array.find<Types.Infrastructure>(farm.infrastructure, func(i) { i.infraType == #ProcessingFacility })) {
            case (?_) { true };
            case null { false };
          };
          hasProcessingOut := hasProcessingFacility;
          let basePrice = GameLogic.calculateWholesalePrice(
            stableSpotPrice,
            quantity,
            avgQuality, // ECON-13: was a hardcoded 60
            saturationMult,
            GameLogic.getSeasonSaleMultiplier(farm.currentSeason),
            hasProcessingFacility
          );
          unitPriceOut := basePrice * marketMult;
          let totalFloatRevenue = basePrice * marketMult * Float.fromInt(quantity);
          let computedRevenue = Int.abs(Float.toInt(totalFloatRevenue));
          if (computedRevenue < quantity) quantity else computedRevenue // Floor: 1 PLN/kg
        };

        let seasonMult = GameLogic.getSeasonSaleMultiplier(farm.currentSeason);
        let pricePerKg = if (quantity > 0) { Float.fromInt(revenue) / Float.fromInt(quantity) } else { unitPriceOut };
        {
          regionKey = regionKey;
          quote = {
            quantity = quantity;
            saleType = saleType;
            revenue = revenue;
            pricePerKg = pricePerKg;
            marketMultiplier = marketMult;
            soldThisSeasonKg = soldBefore;
            saturationMultiplier = saturationMult;
            seasonMultiplier = seasonMult;
            aiSupplyKg = aiSupplyKg;
            seasonDemandKg = seasonDemand;
            baselineKg = baselineKg;
            marketScaleKg = marketK;
            averageQuality = avgQuality;
            hasOrganicCertified = hasOrganicCertified;
            organicKg = organicKg;
            hasProcessingFacility = hasProcessingOut;
          };
        }
  };

  // ECON-21 PR0: read-only exact quote for a prospective sale. Same function as
  // sellCherries, so it includes the regional saturation the Sell modal cannot see.
  public shared query({ caller }) func quoteSale(quantity: Nat, saleType: Text) : async GameResult<Types.SaleQuote, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    if (saleType != "retail" and saleType != "wholesale") {
      return #Err(#InvalidOperation("Invalid sale type: " # saleType # ". Must be 'retail' or 'wholesale'"));
    };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        let totalAvailable = farm.inventory.cherries + farm.inventory.organicCherries;
        if (totalAvailable < quantity) {
          return #Err(#InvalidOperation("Insufficient cherries in inventory. Total available: " # Nat.toText(totalAvailable)));
        };
        #Ok(computeSaleQuote(farm, quantity, saleType, soldThisSeasonFor(caller, farm.seasonNumber), marketScaleFor(caller)).quote)
      };
    }
  };

  // Sell cherries
  public shared({ caller }) func sellCherries(
    quantity: Nat,
    saleType: Text
  ) : async GameResult<Nat, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    // SEC-007: Validate saleType
    if (saleType != "retail" and saleType != "wholesale") {
      return #Err(#InvalidOperation("Invalid sale type: " # saleType # ". Must be 'retail' or 'wholesale'"));
    };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {

        let totalAvailable = farm.inventory.cherries + farm.inventory.organicCherries;
        if (totalAvailable < quantity) {
          return #Err(#InvalidOperation("Insufficient cherries in inventory. Total available: " # Nat.toText(totalAvailable)));
        };

        let soldBefore = soldThisSeasonFor(caller, farm.seasonNumber);
        let sq = computeSaleQuote(farm, quantity, saleType, soldBefore, marketScaleFor(caller));
        let regionKey = sq.regionKey;
        let revenue = sq.quote.revenue;

        // Update Market Saturation (add quantity sold to decayed volume)
        let decayedVol = getDecayedVolume(regionKey);
        let newVolume = decayedVol + quantity;
        regionalMarketSaturation.put(regionKey, (newVolume, Time.now()));

        // Update inventory and statistics
        var remainingToDeduct = quantity;
        var newOrganic = farm.inventory.organicCherries;
        var newRegular = farm.inventory.cherries;

        // ECON-22: take the organic kg that carried the premium first, then conventional kg; a
        // wholesale sale that outruns the conventional stock falls through to organic stock.
        let organicKgSold = sq.quote.organicKg;
        newOrganic := Int.abs((newOrganic : Int) - (organicKgSold : Int));
        remainingToDeduct := Int.abs((remainingToDeduct : Int) - (organicKgSold : Int));
        if (newRegular >= remainingToDeduct) {
          newRegular := Int.abs((newRegular : Int) - (remainingToDeduct : Int));
          remainingToDeduct := 0;
        } else {
          remainingToDeduct := Int.abs((remainingToDeduct : Int) - (newRegular : Int));
          newRegular := 0;
          newOrganic := Int.abs((newOrganic : Int) - (remainingToDeduct : Int));
        };

        let updatedInventory = {
          farm.inventory with
          cherries = newRegular;
          organicCherries = newOrganic;
        };

        let updatedStats = {
          farm.statistics with
          totalSold = farm.statistics.totalSold + quantity;
          totalRevenue = farm.statistics.totalRevenue + revenue;
        };

        // Add experience
        let xpGain = GameLogic.calculateExperienceGain("sell", revenue);
        let newXp = farm.experience + xpGain;
        let newLevel = GameLogic.getLevelFromExperience(newXp);

        let isRetail = saleType == "retail";
        let updatedSeasonStats = updateSeasonalReport(farm, func(r) {
          let newRetail = if (isRetail) r.retailRevenue + revenue else r.retailRevenue;
          let newWholesale = if (not isRetail) r.wholesaleRevenue + revenue else r.wholesaleRevenue;
          let newRetailVol = if (isRetail) r.retailVolume + quantity else r.retailVolume;
          let newWholesaleVol = if (not isRetail) r.wholesaleVolume + quantity else r.wholesaleVolume;
          { r with 
            retailRevenue = newRetail;
            wholesaleRevenue = newWholesale;
            retailVolume = newRetailVol;
            wholesaleVolume = newWholesaleVol;
            totalRevenue = r.totalRevenue + revenue;
            netProfit = r.netProfit + (revenue : Int);
          }
        });

        let updatedFarm = {
          farm with
          inventory = updatedInventory;
          statistics = { updatedStats with 
            seasonalReports = updatedSeasonStats.seasonalReports;
          };
          cash = farm.cash + revenue;
          experience = newXp;
          level = newLevel;
        };

        playerFarms.put(caller, updatedFarm);
        seasonSales.put(caller, (farm.seasonNumber, soldBefore + quantity));
        #Ok(revenue)
      };
    }
  };

  // Get cash balance
  public shared query({ caller }) func getCashBalance() : async GameResult<Nat, GameError> {
    switch (playerFarms.get(caller)) {
      case (?farm) { #Ok(farm.cash) };
      case null { #Err(#NotFound("Player not found")) };
    }
  };

  // Get inventory
  public shared query({ caller }) func getInventory() : async GameResult<Inventory, GameError> {
    switch (playerFarms.get(caller)) {
      case (?farm) { #Ok(farm.inventory) };
      case null { #Err(#NotFound("Player not found")) };
    }
  };

  // ============================================================================
  // GAME PROGRESSION
  // ============================================================================

  // Internal helper to advance to next season (Called from advancePhase)
  private func _advanceSeasonInternal(
    farm: PlayerFarm,
    caller: Principal,
    nextPhase: Types.SeasonPhase,
    nextSeason: Types.Season
  ) : GameResult<Text, GameError> { // synchronous on purpose: no inner await, see checkBankruptcyRisk
    
    // Check for organic parcels and update certification status
    var anyOrganicCount = 0;
    let updatedParcels = Array.tabulate<CherryParcel>(
      farm.parcels.size(),
      func(i: Nat) : CherryParcel {
        let p = farm.parcels[i];
        
        // Certification is complete two years (8 seasons) after the application, so the third
        // harvest is the first organic one. Checked at each season change with the season number
        // before it increments: a conversion in season N flips at the end of Winter N + 7.
        let isCertifiedNow = if (p.isOrganic and not p.organicCertified) {
          if (farm.seasonNumber >= p.organicConversionSeason + 7) { true }
          else { false };
        } else { p.organicCertified };

        if (p.isOrganic or isCertifiedNow) { anyOrganicCount += 1 };

        // Age trees by 1 year every 4 seasons (plan 004: only the legacy trees; a cohort ages by its
        // year planted, and a parcel with no legacy trees no longer ages, so buy-wait-plant gives
        // no instant yield). Dead trees (over 40) are removed at the same tick.
        let shouldAgeTrees = (farm.seasonNumber + 1) % 4 == 0;
        let cohortsNow = _parcelCohorts(p.id);
        let legacyNow : Nat = if (p.plantedTrees > _cohortTrees(cohortsNow)) { p.plantedTrees - _cohortTrees(cohortsNow) } else { 0 };
        let agedAge = if (shouldAgeTrees and legacyNow > 0) { p.treeAge + 1 } else { p.treeAge };
        let legacyDead = legacyNow > 0 and agedAge > 40;
        let newAge = if (legacyDead) { 0 } else { agedAge };
        let survivingCohorts = if (shouldAgeTrees) {
          Array.filter<(Nat, Nat)>(cohortsNow, func((y, _)) { GameLogic.treeCohortAge(farm.seasonNumber + 1, y) <= 40 })
        } else { cohortsNow };
        let survivingCohortTrees = _cohortTrees(survivingCohorts);
        let newPlanted : Nat = if (legacyDead or survivingCohortTrees < _cohortTrees(cohortsNow)) {
          survivingCohortTrees + (if (legacyDead) { 0 } else { legacyNow })
        } else { p.plantedTrees };
        if (survivingCohorts.size() != cohortsNow.size()) { _setParcelCohorts(p.id, survivingCohorts) };

        { 
          p with 
          organicCertified = isCertifiedNow;
          treeAge = newAge;
          plantedTrees = newPlanted;
          waterLevel = GameLogic.calculateNextWaterLevel(p.waterLevel, farm.weather);
        }
      }
    );

    let hasAnyOrganic = anyOrganicCount > 0;

    // Calculate costs for the season
    let fixedCosts = GameLogic.calculateFixedCosts(farm.infrastructure);
    // SEC-004: Guard against empty parcels array
    let parcelRegion = if (updatedParcels.size() > 0) {
      updatedParcels[0].region
    } else {
      { province = #Opolskie; county = "Opole"; commune = "Opole"; communeType = #Mixed : Types.CommuneType; population = 120000; marketSize = 0.8; laborCostMultiplier = 1.0 }
    };
    let variableCostsData = GameLogic.calculateVariableCosts(
      updatedParcels,
      parcelRegion,
      hasAnyOrganic,
      farm.infrastructure
    );
    let variableCosts = variableCostsData.total;
    // Total costs per season is annual / 4
    let totalCosts = (fixedCosts + variableCosts) / 4;

    if (farm.cash < totalCosts) {
      return #Err(#InsufficientFunds { required = totalCosts; available = farm.cash });
    };

    // Advance season logic handled by parameters

    // Spoilage Logic (Phase 4)
    // Check for Cold Storage / Warehouse to prevent rotting in Winter
    var spoiledCherries : Nat = 0;
    var spoiledOrganic : Nat = 0;
    
    if (farm.currentSeason == #Autumn) {
       // Check for ColdStorage or Warehouse reducing base rate
       var baseRate : Nat = 15; // default 15%
       for (infra in farm.infrastructure.vals()) {
         if (infra.infraType == #ColdStorage) { baseRate := 2 }
         else if (infra.infraType == #Warehouse and baseRate > 5) { baseRate := 8 };
       };
       let handlingQuality = HiringLogic.getHandlingQuality(farm.hiredLabor);
       let spoilageRate = StorageLogic.calculateSpoilage(baseRate, handlingQuality);
       spoiledCherries := (farm.inventory.cherries * spoilageRate) / 100;
       // ECON-12: organic cherries rot at the same rate. They carry no preservatives,
       // and exempting them gave the organic grower a 40% price premium AND free storage.
       spoiledOrganic := (farm.inventory.organicCherries * spoilageRate) / 100;
    };
    
    let newCherries = if (farm.inventory.cherries >= spoiledCherries) {
       Int.abs((farm.inventory.cherries : Int) - (spoiledCherries : Int))
    } else { 0 };
    let newOrganicCherries = if (farm.inventory.organicCherries >= spoiledOrganic) {
       Int.abs((farm.inventory.organicCherries : Int) - (spoiledOrganic : Int))
    } else { 0 };
    
    let updatedInventory = {
       farm.inventory with
       cherries = newCherries;
       organicCherries = newOrganicCherries;
    };

    let _currentSeasonName = farm.currentSeason;
    let _currentSeasonNum = farm.seasonNumber;
    
    // Divide annual costs by 4 for seasonal reporting
    let seasonalFixed = fixedCosts / 4;
    let seasonalLabor = variableCostsData.labor / 4;
    let seasonalOps = variableCostsData.operations / 4;
    let seasonalTotal = totalCosts; // already annual / 4
    
    let updatedSeasonStats = updateSeasonalReport(farm, func(r) {
      { r with 
        maintenanceCosts = r.maintenanceCosts + seasonalFixed;
        laborCosts = r.laborCosts + seasonalLabor;
        operationalCosts = r.operationalCosts + seasonalOps;
        totalCosts = r.totalCosts + seasonalTotal;
        netProfit = r.netProfit - (seasonalTotal : Int);
      }
    });

    let isNewYear = nextSeason == #Spring;

    // Generate yearly report if it's a new year to get the annual profit
    let yearlyReportOpt = if (isNewYear) {
        let yearNum = Int.abs(((farm.seasonNumber) : Int) / 4);
        ?generateYearlyReport(farm, updatedSeasonStats, yearNum)
    } else {
        null
    };
    let newBestYearlyProfit = switch (yearlyReportOpt) {
        case (?report) {
            let yearlyProfit = if (report.netProfit > 0) Int.abs(report.netProfit) else 0;
            if (yearlyProfit > farm.statistics.bestYearlyProfit) yearlyProfit else farm.statistics.bestYearlyProfit
        };
        case (null) { farm.statistics.bestYearlyProfit };
    };

    let updatedStats = {
      farm.statistics with
      totalCosts = farm.statistics.totalCosts + totalCosts;
      seasonsPlayed = farm.statistics.seasonsPlayed + 1;
      bestYearlyProfit = newBestYearlyProfit;
      seasonalReports = updatedSeasonStats.seasonalReports;
      yearlyReports = switch (yearlyReportOpt) {
        case (?report) { Array.append(farm.statistics.yearlyReports, [report]) };
        case (null) { farm.statistics.yearlyReports };
      };
    };

    // Phase 7.0: The Living World (Event System & Mitigation)
    var newWeather : ?Types.WeatherEvent = null;
    if (nextPhase == #Growth) {
        switch (farm.weather) {
            case (?w) if (w.impact == "DEBUG: Forced weather event") { 
                newWeather := ?w; 
            };
            case (_) {
                // SEC-022: Mix Time.now() with stable per-player state to reduce RNG predictability.
                // An attacker cannot control their seasonNumber or globally shift playerFarms.size(),
                // making block-time manipulation alone insufficient to control event outcomes.
                let entropy = (Int.abs(Time.now()) + farm.seasonNumber * 982451653 + playerFarms.size() * 179424673) % 1_000_000_000;
                var hasSprayer = false;
                for (infra in farm.infrastructure.vals()) {
                  if (infra.infraType == #Sprayer) { hasSprayer := true };
                };
                newWeather := EventLogic.generateEvent(nextSeason, entropy, hasSprayer);
            };
        };
    };

    // Phase 6.1 Scalability: Refresh leaderboard cache at year-end
    if (isNewYear) {
      _refreshLeaderboardCache();
    };

    // Phase 7.0: Crop Insurance Payout calculation
    var insurancePayout : Nat = 0;
    if (farm.activeInsurance != null) {
      // Check either new weather being generated or existing weather from previous phase
      let weatherToCheck = switch (newWeather) {
        case (?w) { ?w };
        case (null) { farm.weather };
      };
      
      Debug.print("DEBUG: Insurance check - weather: " # debug_show(weatherToCheck));

      switch (weatherToCheck) {
        case (?w) {
          switch (farm.activeInsurance) {
            case (?policy) { insurancePayout := RiskLogic.calculatePayout(w, policy); };
            case null {};
          };
        };
        case null {
            Debug.print("DEBUG: No weather to check for payout");
        };
      };
    };

    // MAINT-01: infrastructure wear. Applied AFTER this season's fixedCosts were
    // charged above (those were computed from `farm.infrastructure`, the
    // pre-wear values), so the player pays the current rate now and the higher
    // rate from next season onward unless they run `inspectAndRepair` during the
    // Maintenance phase. Clamped to 200% of spec by GameLogic.degradeMaintenance.
    let wornInfrastructure = Array.map<Infrastructure, Infrastructure>(
      farm.infrastructure,
      func(i) { { i with maintenanceCost = GameLogic.degradeMaintenance(i) } }
    );

    let updatedFarm = {
      farm with
      currentSeason = nextSeason;
      currentPhase = nextPhase;
      weather = newWeather;
      hiredLabor = if (isNewYear) null else farm.hiredLabor; // Reset labor only for new year
      activeInsurance = if (isNewYear) null else farm.activeInsurance; // Reset insurance annually
      seasonNumber = farm.seasonNumber + 1;
      cash = Int.abs((farm.cash : Int) - (totalCosts : Int)) + insurancePayout;
      parcels = updatedParcels;
      inventory = updatedInventory;
      infrastructure = wornInfrastructure;
      statistics = updatedStats;
    };

    playerFarms.put(caller, updatedFarm);

    #Ok("Advanced to Season " # debug_show(nextSeason) # " (Year " # Nat.toText((farm.seasonNumber + 1)/4) # ")")
  };

  public shared({ caller }) func advancePhase() : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
        case null { return #Err(#NotFound("Player not found")) };
        case (?farm) {
            
            var updatedFarm = farm;

            // Phase 5.7: Auto-assign Emergency labor if skipped
            if (farm.currentPhase == #Hiring and farm.hiredLabor == null) {
                updatedFarm := { updatedFarm with hiredLabor = ?#Emergency };
            };

            let nextPhase : Types.SeasonPhase = switch (farm.currentPhase) {
                case (#Hiring) { #Procurement };
                case (#Procurement) { #Investment };
                case (#Investment) { #Growth };
                case (#Growth) { #Harvest };
                case (#Harvest) { #Market };
                case (#Market) { #Storage };
                case (#Storage) { #CutAndPrune };
                case (#CutAndPrune) { #Maintenance };
                case (#Maintenance) { #Planning };
                case (#Planning) { #Hiring }; 
            };

            let nextSeason : Types.Season = switch (nextPhase) {
                case (#Hiring) { #Spring };
                case (#Procurement) { #Spring };
                case (#Investment) { #Spring };
                case (#Growth) { #Summer };
                case (#Harvest) { #Summer };
                case (#Market) { #Autumn };
                case (#Storage) { #Autumn };
                case (#CutAndPrune) { #Winter };
                case (#Maintenance) { #Winter };
                case (#Planning) { #Winter };
            };

            if (nextSeason != farm.currentSeason) {
                return _advanceSeasonInternal(updatedFarm, caller, nextPhase, nextSeason);
            };

            // Phase 8.0: Global Auction Resolution
            if (nextPhase == #Storage) {
                _performGlobalAuctionResolution(farm.seasonNumber);
            };

            // BUG-06: Automatic Contract Generation
            if (nextPhase == #Planning) {
                // Entering New Season: Generate Pre-Season Futures (Global Pool)
                let seasonText = "S" # Nat.toText(farm.seasonNumber + 1);
                let psfExist = Array.find<Types.AuctionContract>(stableAuctionContracts, func(c) {
                    c.isPreSeason and Text.contains(c.id, #text(seasonText))
                }) != null;

                if (not psfExist) {
                    let newPSFs = [
                      AuctionLogic.buildPreSeasonContract(0, farm.seasonNumber + 1, #Export),
                      AuctionLogic.buildPreSeasonContract(1, farm.seasonNumber + 1, #Bio),
                      AuctionLogic.buildPreSeasonContract(2, farm.seasonNumber + 1, #Industrial)
                    ];
                    stableAuctionContracts := Array.append<Types.AuctionContract>(stableAuctionContracts, newPSFs);

                    // Phase 8.0: Price Recovery (Economic Stability Fix)
                    // Recover towards 10 PLN baseline (10% recovery per season shift)
                    if (stableSpotPrice < 10) {
                        let recovery = (10 - stableSpotPrice) / 10;
                        stableSpotPrice += (if (recovery == 0) 1 else recovery);
                    } else if (stableSpotPrice > 10) {
                        let recovery = (stableSpotPrice - 10) / 10;
                        stableSpotPrice -= (if (recovery == 0) 1 else recovery);
                    };
                };
                
                // Optional: Prune very old contracts (e.g. > 3 seasons ago) to prevent memory leak
                if (farm.seasonNumber > 3) {
                  stableAuctionContracts := Array.filter<Types.AuctionContract>(stableAuctionContracts, func(c) {
                    // Keep if recently awarded or still open
                    switch (c.awardedSeason) {
                      case (?s) { s + 2 >= farm.seasonNumber }; // Keep last 2 seasons of history
                      case null { true };
                    }
                  });
                };
            } else if (nextPhase == #Harvest) {
                // Entering Harvest: Generate Post-Harvest Auctions (Global Pool)
                let seasonText = "S" # Nat.toText(farm.seasonNumber);
                let contractsExist = Array.find<Types.AuctionContract>(stableAuctionContracts, func(c) {
                    Text.contains(c.id, #text(seasonText))
                }) != null;

                if (not contractsExist) {
                    let entropy = (Int.abs(Time.now()) + farm.seasonNumber * 7919) % 1_000_000_000;
                    let newContracts = AuctionLogic.generateImperialContracts(farm.seasonNumber, entropy);
                    
                    // Inject AI Bids into the global pool immediately
                    for (c in newContracts.vals()) {
                        let mOpt = aiCompetitors.get("ai_marek_GL02");
                        let kOpt = aiCompetitors.get("ai_kasia_NM01");
                        let hOpt = aiCompetitors.get("ai_hans_OPCITY");

                        let mBid = switch (mOpt) { case (?ai) AuctionLogic.getMarekBid(ai, c, entropy, farm.seasonNumber); case null null };
                        let kBid = switch (kOpt) { case (?ai) AuctionLogic.getKasiaBid(ai, c, entropy + 1, farm.seasonNumber); case null null };
                        let hBid = switch (hOpt) { case (?ai) AuctionLogic.getHansBid(ai, c, entropy + 2, farm.seasonNumber); case null null };
                        
                        stableBids := Array.append<Types.Bid>(stableBids, Array.flatten<Types.Bid>([
                            switch (mBid) { case (?b) [b]; case null [] },
                            switch (kBid) { case (?b) [b]; case null [] },
                            switch (hBid) { case (?b) [b]; case null [] }
                        ]));
                    };

                    stableAuctionContracts := Array.append<Types.AuctionContract>(stableAuctionContracts, newContracts);
                };
            };

            // Phase 7.0: Event System Logging
            let newWeather = if (nextPhase == #Growth) {
                // SEC-022: Hardened entropy — mix block time with per-farm state using prime offsets
                let entropy = (Int.abs(Time.now()) + farm.seasonNumber * 982451653 + playerFarms.size() * 179424673) % 1_000_000_000;
                var hasSprayer = false;
                for (infra in farm.infrastructure.vals()) {
                  if (infra.infraType == #Sprayer) { hasSprayer := true };
                };
                EventLogic.generateEvent(nextSeason, entropy, hasSprayer)
            } else {
                farm.weather // Persist existing weather event until end of season
            };

            // Phase 5.7: Market Logic (triggers when entering Procurement)
            let newInputMarket = if (nextPhase == #Procurement) {
                // SEC-022: Hardened entropy for input market generation
                let entropy = (Int.abs(Time.now()) + farm.seasonNumber * 982451653 + playerFarms.size() * 179424673) % 1_000_000_000;
                MarketLogic.generateInputPrices(farm.seasonNumber / 4 + 1, entropy)
            } else {
                farm.inputMarket
            };

            // Phase 7.0: Rainy weather boosts water level during advancePhase
            let farmWithRain = switch (newWeather) {
                case (?w) {
                    if (w.weather == #Rainy) {
                        let rainBoost = 0.25 * w.severity;
                        let rainParcels = Array.tabulate<Types.CherryParcel>(updatedFarm.parcels.size(), func(i) {
                            let p = updatedFarm.parcels[i];
                            let newLvl = if (p.waterLevel + rainBoost > 1.0) 1.0 else p.waterLevel + rainBoost;
                            { p with waterLevel = newLvl }
                        });
                        { updatedFarm with parcels = rainParcels }
                    } else { updatedFarm };
                };
                case null { updatedFarm };
            };

            // Phase 7.0: Insurance Resolution
            var insurancePayout : Nat = 0;
            let finalFarm : PlayerFarm = switch (newWeather) {
                case (null) { 
                    { farmWithRain with 
                      currentPhase = nextPhase;
                      currentSeason = nextSeason;
                      weather = null;
                      inputMarket = newInputMarket;
                    }
                };
                case (?event) {
                    let eventWithSeason = { event with season = farm.seasonNumber };
                    let payout = switch (farmWithRain.activeInsurance) {
                        case (null) { 0 };
                        case (?policy) { RiskLogic.calculatePayout(eventWithSeason, policy) };
                    };
                    insurancePayout := payout;
                    
                    // Reset insurance if expired or payout occurred
                    let stillActive = switch (farmWithRain.activeInsurance) {
                        case (null) { null };
                        case (?policy) {
                            if (payout > 0 or policy.activeUntilSeason <= farm.seasonNumber) { null }
                            else { ?policy };
                        };
                    };

                    { farmWithRain with
                      currentPhase = nextPhase;
                      currentSeason = nextSeason;
                      weather = ?eventWithSeason;
                      inputMarket = newInputMarket;
                      cash = farmWithRain.cash + payout;
                      activeInsurance = stillActive;
                    }
                };
            };

            playerFarms.put(caller, finalFarm);
            
            let weatherMsg = switch (newWeather) {
                case (null) { "" };
                case (?w) { ". Weather Alert: " # w.impact };
            };

            let aiText = if (nextPhase == #Harvest) {
                let aiEntropy = (Int.abs(Time.now()) + farm.seasonNumber * 7919) % 1_000_000_000;
                let aiIds = ["ai_marek_GL02", "ai_kasia_NM01", "ai_hans_OPCITY"];
                var resultsText = " | AI Harvest Results: ";
                
                for (aiId in aiIds.vals()) {
                    switch (aiCompetitors.get(aiId)) {
                        case (?ai) {
                            let idSeed : Nat = switch (aiId) {
                                case ("ai_marek_GL02") 42;
                                case ("ai_kasia_NM01") 137;
                                case ("ai_hans_OPCITY") 999;
                                case (_) 0;
                            };
                            let harvested = CompetitorLogic.simulateAITurn(idSeed, ai.productionCapacity, #Summer, farm.seasonNumber);
                            let newInventory = (ai.inventoryKg / 2) + harvested;
                            let nextStrategy = CompetitorLogic.resolveStrategy({ ai with inventoryKg = newInventory }, #Summer);
                            
                            aiCompetitors.put(aiId, { ai with 
                                inventoryKg = newInventory; 
                                currentStrategy = nextStrategy;
                                seasonsActive = ai.seasonsActive + 1;
                                lastSeasonProduction = harvested;
                            });
                            
                            resultsText := resultsText # ai.name # "=" # Nat.toText(harvested) # "kg, ";
                        };
                        case null {};
                    };
                };
                resultsText
            } else { "" };
            
            let insuranceMsg = if (insurancePayout > 0) {
                " | Insurance Payout: " # Nat.toText(insurancePayout) # " PLN."
            } else { "" };

            #Ok("Advanced to phase: " # debug_show(nextPhase) # weatherMsg # aiText # insuranceMsg)
        };
    }
  };

  // Phase 5.7: Forward Contract Negotiation (#Market phase)
  // Lock a guaranteed price with a specific AI buyer for a fixed quantity.
  // A 5% commitment fee is charged upfront. Revenue is credited immediately (simplified).
  public shared({ caller }) func negotiateForwardContract(
    buyerName: Text,
    quantity: Nat
  ) : async GameResult<Types.ForwardContractResult, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {

        if (farm.currentPhase != #Market) {
          return #Err(#SeasonalRestriction("Forward contracts can only be negotiated in Market phase. Current: " # debug_show(farm.currentPhase)));
        };

        if (quantity == 0) {
          return #Err(#InvalidOperation("Quantity must be greater than 0"));
        };

        // Resolve buyer terms
        // Marek:  wholesale, 85% of base wholesale price (12 PLN/kg → ~10 PLN), min qty 50 kg
        // Kasia:  organic cherries only, retail premium (20 PLN/kg × 1.2 = 24 PLN), min 20 kg
        // Hans:   export contract, wholesale + 15% (12 × 1.15 = ~13 PLN), min 500 kg
        let (pricePerKg, minQty, requiresOrganic, saleCategory) : (Nat, Nat, Bool, Text) =
          switch (buyerName) {
            case ("Marek") { 
              // 85% of spot (M0155 floor 1)
              let p = (stableSpotPrice * 85) / 100;
              (if (p == 0) 1 else p, 50,  false, "wholesale") 
            };
            case ("Kasia") { 
              // Retail premium remains high but could be tied to baseRetailPrice in future
              (24, 20,  true,  "retail")    
            };
            case ("Hans")  { 
              // Spot + 15%
              let p = (stableSpotPrice * 115) / 100;
              (if (p == 0) 1 else p, 500, false, "wholesale") 
            };
            case (_) {
              return #Err(#InvalidOperation("Unknown buyer. Valid buyers: 'Marek', 'Kasia', 'Hans'"));
            };
          };

        if (quantity < minQty) {
          return #Err(#InvalidOperation("Minimum quantity for " # buyerName # " is " # Nat.toText(minQty) # " kg"));
        };

        // Check organic requirement
        if (requiresOrganic and farm.inventory.organicCherries < quantity) {
          return #Err(#InvalidOperation("Kasia requires certified organic cherries. Available: " # Nat.toText(farm.inventory.organicCherries) # " kg"));
        };

        // Check regular cherry supply for non-organic buyers
        let totalRegularAvailable = farm.inventory.cherries;
        if (not requiresOrganic and totalRegularAvailable < quantity) {
          return #Err(#InvalidOperation("Insufficient cherries for contract. Available: " # Nat.toText(totalRegularAvailable) # " kg"));
        };

        let grossRevenue  = pricePerKg * quantity;
        // 5% commitment fee is an upfront deduction from the gross revenue
        let commitmentFee = (grossRevenue * 5) / 100;
        let netRevenue    = Int.abs((grossRevenue : Int) - (commitmentFee : Int));

        // Deduct inventory (using Int.abs pattern to satisfy M0155 — guards above already validate qty <= available)
        let updatedInventory : Inventory = if (requiresOrganic) {
          { farm.inventory with organicCherries = Int.abs((farm.inventory.organicCherries : Int) - (quantity : Int)) }
        } else {
          { farm.inventory with cherries = Int.abs((farm.inventory.cherries : Int) - (quantity : Int)) }
        };

        // Update stats
        let updatedStats = updateSeasonalReport(farm, func(r) {
          let updatedReport = if (saleCategory == "wholesale") {
            { r with
              wholesaleRevenue = r.wholesaleRevenue + netRevenue;
              wholesaleVolume  = r.wholesaleVolume  + quantity;
              totalRevenue     = r.totalRevenue + netRevenue;
              netProfit        = r.netProfit + (netRevenue : Int);
            }
          } else {
            { r with
              retailRevenue = r.retailRevenue + netRevenue;
              retailVolume  = r.retailVolume  + quantity;
              totalRevenue  = r.totalRevenue + netRevenue;
              netProfit     = r.netProfit + (netRevenue : Int);
            }
          };
          updatedReport
        });

        let updatedFarm = {
          farm with
          cash      = farm.cash + netRevenue;
          inventory = updatedInventory;
          statistics = { farm.statistics with
            totalRevenue = farm.statistics.totalRevenue + netRevenue;
            totalSold    = farm.statistics.totalSold + quantity;
            seasonalReports = updatedStats.seasonalReports;
          };
        };

        playerFarms.put(caller, updatedFarm);

        let result : Types.ForwardContractResult = {
          buyerName         = buyerName;
          lockedQuantityKg  = quantity;
          pricePerKg        = pricePerKg;
          totalRevenue      = netRevenue;
          commitmentFeePaid = commitmentFee;
          saleCategory      = saleCategory;
        };
        #Ok(result)
      };
    }
  };

  // Phase 7.0: Crop Insurance (#Planning or #Procurement phases)
  // Protects against specific weather events for 1 year (4 seasons).
  public shared({ caller }) func buyInsurance(
    policyType: Types.InsuranceType
  ) : async GameResult<Types.InsurancePolicy, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        if (farm.currentPhase != #Planning and farm.currentPhase != #Procurement) {
          return #Err(#SeasonalRestriction("Insurance can only be purchased in Planning or Procurement phases. Current: " # debug_show(farm.currentPhase)));
        };

        let policy = RiskLogic.generatePolicy(policyType, farm.seasonNumber);
        
        if (farm.cash < policy.premium) {
          return #Err(#InsufficientFunds { required = policy.premium; available = farm.cash });
        };

        let updatedStats = updateSeasonalReport(farm, func(r) {
           { r with
             operationalCosts = r.operationalCosts + policy.premium;
             totalCosts       = r.totalCosts + policy.premium;
             netProfit        = r.netProfit - (policy.premium : Int);
           }
        });

        let updatedFarm = {
          farm with
          cash = farm.cash - policy.premium;
          activeInsurance = ?policy;
          statistics = { farm.statistics with
            totalCosts = farm.statistics.totalCosts + policy.premium;
            seasonalReports = updatedStats.seasonalReports;
          };
        };

        playerFarms.put(caller, updatedFarm);
        #Ok(policy)
      };
    }
  };

  // Phase 5.7: Market Forecast (#Planning phase)
  // Paid intelligence about the upcoming season's weather risk and price range.
  // Cost: 2000 PLN. Uses deterministic seed to preview next-season conditions.
  public shared({ caller }) func purchaseMarketForecast() : async GameResult<Types.ForecastReport, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {

        if (farm.currentPhase != #Planning) {
          return #Err(#SeasonalRestriction("Market forecasts only available in Planning phase. Current: " # debug_show(farm.currentPhase)));
        };

        let forecastCost : Nat = 2000;
        if (farm.cash < forecastCost) {
          return #Err(#InsufficientFunds { required = forecastCost; available = farm.cash });
        };

        // Deterministic seed: use next season number to generate a reproducible preview
        let nextSeason = farm.seasonNumber + 1;
        let seed = nextSeason % 100;

        // Weather warning (uses same probability buckets as WeatherLogic, summarised as text)
        // Spring next: seed 0-14 = Late Frost risk, 15-34 = Heavy Rain, 35-49 = Monilinia
        // Summer next: seed 0-19 = Drought, 20-34 = Heatwave, 35-39 = Hailstorm, 40-59 = Cherry Fruit Fly
        let (weatherWarning, confidence) : (Text, Text) = switch (farm.currentSeason) {
          // Currently Winter → next is Spring
          case (#Winter) {
            if      (seed < 15) { ("Late Frost risk in Spring. Consider frost protection.",          "Medium") }
            else if (seed < 35) { ("Heavy Rain expected. Drainage maintenance recommended.",         "High")   }
            else if (seed < 50) { ("Monilinia fungal pressure elevated. Stock fungicide early.",    "Medium") }
            else                { ("Conditions appear favourable. No major weather risk detected.", "Low")    }
          };
          // Currently Spring → next is Summer
          case (#Spring) {
            if      (seed < 20) { ("Drought risk in Summer. Pre-irrigate and water parcels early.", "High")   }
            else if (seed < 35) { ("Heatwave risk. Water levels will deplete faster than usual.",   "Medium") }
            else if (seed < 40) { ("Hailstorm risk. Inspect Sprayer infrastructure.",               "Low")    }
            else if (seed < 60) { ("Cherry Fruit Fly pressure. Pesticide stock advised.",           "Medium") }
            else                { ("Conditions appear favourable. Expect normal yield.",            "Low")    }
          };
          // Currently Summer → next is Autumn
          case (#Summer) {
            if      (seed < 10) { ("Early Frost risk in Autumn. Harvest windows may shorten.",      "Low")    }
            else if (seed < 25) { ("Storms forecast. Secure storage and review warehouse.",         "Medium") }
            else                { ("Stable Autumn expected. Good conditions for market activity.",  "Low")    }
          };
          // Currently Autumn → next is Winter
          case (#Autumn) {
            if (seed < 25)      { ("Deep Freeze risk in Winter. Cold Storage investment advised.",  "Medium") }
            else                { ("Mild Winter expected. Standard maintenance costs apply.",       "Low")    }
          };
        };

        // Price range prediction (based on next year's inflation + ±20% fluctuation bounds)
        // Retail base: 15 PLN/kg, Wholesale base: 12 PLN/kg
        let nextYear = (nextSeason / 4) + 1;
        let yearInflationFactor = 100 + (nextYear * 5); // matches MarketLogic formula
        let retailBase  = (15 * yearInflationFactor) / 100;
        let wholesaleBase = (12 * yearInflationFactor) / 100;
        let priceMin     = (retailBase   * 80) / 100; // -20%
        let priceMax     = (retailBase   * 120) / 100; // +20%
        let whlMin       = (wholesaleBase * 80) / 100;
        let whlMax       = (wholesaleBase * 120) / 100;

        let nextSeasonName = switch (farm.currentSeason) {
          case (#Winter)  { "Spring" };
          case (#Spring)  { "Summer" };
          case (#Summer)  { "Autumn" };
          case (#Autumn)  { "Winter" };
        };

        let updatedFarm = {
          farm with
          cash = Int.abs((farm.cash : Int) - (forecastCost : Int));
          statistics = { farm.statistics with
            totalCosts = farm.statistics.totalCosts + forecastCost;
          };
        };
        playerFarms.put(caller, updatedFarm);

        let report : Types.ForecastReport = {
          targetSeason     = nextSeasonName # " (Season " # Nat.toText(nextSeason) # ")";
          weatherWarning   = weatherWarning;
          priceRangeMin    = priceMin;
          priceRangeMax    = priceMax;
          wholesaleRangeMin = whlMin;
          wholesaleRangeMax = whlMax;
          confidence       = confidence;
          forecastCost     = forecastCost;
        };
        #Ok(report)
      };
    }
  };

  // Upgrade infrastructure
  public shared({ caller }) func upgradeInfrastructure(
    infraTypeString: Text
  ) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        
        // Phase 5.6: Phase gate — upgrades only in Investment phase
        if (farm.currentPhase != #Investment) {
          return #Err(#SeasonalRestriction("Infrastructure upgrades only in Investment phase. Current: " # debug_show(farm.currentPhase)));
        };

        // Parse infrastructure type
        let infraTypeOpt : ?InfrastructureType = switch (infraTypeString) {
          case ("SocialFacilities") { ?#SocialFacilities };
          case ("Warehouse") { ?#Warehouse };
          case ("ColdStorage") { ?#ColdStorage };
          case ("Tractor") { ?#Tractor };
          case ("GoldenHarvester") { ?#GoldenHarvester };
          case ("Shaker") { ?#Shaker };
          case ("Sprayer") { ?#Sprayer };
          case ("ProcessingFacility") { ?#ProcessingFacility };
          case ("Pruner") { ?#Pruner };
          case (_) { null };
        };

        let infraType = switch (infraTypeOpt) {
          case (?t) { t };
          case (null) { return #Err(#InvalidOperation("Invalid infrastructure type: " # infraTypeString)) };
        };

        let cost = GameLogic.getInfrastructureCost(infraType);
        
        // Check for bankruptcy risk
        switch (checkBankruptcyRisk(farm, cost)) {
          case (#Err(e)) { return #Err(e) };
          case (#Ok(())) {};
        };
        
        // Create new infrastructure
        let newInfra : Infrastructure = {
          infraType = infraType;
          level = 1;
          purchasedSeason = farm.seasonNumber;
          maintenanceCost = GameLogic.getMaintenanceCost(infraType);
        };

        let updatedInfrastructure = Array.append<Infrastructure>(
          farm.infrastructure,
          [newInfra]
        );

        // Add experience
        let xpGain = GameLogic.calculateExperienceGain("upgrade", 1);
        let newXp = farm.experience + xpGain;
        let newLevel = GameLogic.getLevelFromExperience(newXp);

        let updatedStats = updateSeasonalReport(farm, func(r) {
          { r with 
            infrastructureCosts = r.infrastructureCosts + cost;
            totalCosts = r.totalCosts + cost;
            netProfit = r.netProfit - (cost : Int);
          }
        });

        let updatedFarm = {
          farm with
          infrastructure = updatedInfrastructure;
          cash = Int.abs((farm.cash : Int) - (cost : Int));
          experience = newXp;
          level = newLevel;
          statistics = { updatedStats with totalCosts = farm.statistics.totalCosts + cost };
        };

        playerFarms.put(caller, updatedFarm);
        #Ok("Infrastructure upgraded successfully")
      };
    }
  };

  // Phase 5.7: Buy Bulk Supplies in Procurement Phase
  // Phase 5.7: Analytics Generation
  public query({ caller }) func getYearlyInsights() : async GameResult<[Text], GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        let reports = farm.statistics.yearlyReports;
        if (reports.size() == 0) {
          return #Ok(["Patience, Governor. The engines of analysis require at least one full Winter to complete their calculations. Return next year."]);
        };
        
        // Get the most recent report
        let latestReport = reports[reports.size() - 1];
        let insights = AnalyticsLogic.generateInsights(latestReport, farm);
        
        return #Ok(insights);
      };
    }
  };

  // Phase Cinematic: The Golden Harvester upgrade
  public shared({ caller }) func upgrade_golden_harvester() : async GameResult<Nat, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        
        if (farm.currentPhase != #Investment) {
          return #Err(#SeasonalRestriction("Golden Harvester upgrades only in Investment phase. Current: " # debug_show(farm.currentPhase)));
        };

        // Find existing Golden Harvester level
        var currentLevel : Nat = 0;
        var infraIndex : ?Nat = null;
        var idx : Nat = 0;
        
        for (infra in farm.infrastructure.vals()) {
          switch (infra.infraType) {
            case (#GoldenHarvester) {
              currentLevel := infra.level;
              infraIndex := ?idx;
            };
            case (_) {};
          };
          idx += 1;
        };

        // Scale cost (Playground): Cost(L) = 10_000 * (1.15^L)
        var costMultiplier = 1.0;
        for (i in Iter.range(1, currentLevel)) { costMultiplier *= 1.15 };
        let cost = Int.abs(Float.toInt(10_000.0 * costMultiplier));
        
        switch (checkBankruptcyRisk(farm, cost)) {
          case (#Err(e)) { return #Err(e) };
          case (#Ok(())) {};
        };
        
        let newLevel = currentLevel + 1;
        
        let newInfra : Infrastructure = {
          infraType = #GoldenHarvester;
          level = newLevel;
          purchasedSeason = farm.seasonNumber;
          maintenanceCost = GameLogic.getMaintenanceCost(#GoldenHarvester);
        };

        let updatedInfrastructure = switch (infraIndex) {
          case (null) {
            Array.append<Infrastructure>(farm.infrastructure, [newInfra])
          };
          case (?i) {
            Array.tabulate<Infrastructure>(
              farm.infrastructure.size(),
              func(index: Nat) : Infrastructure {
                if (index == i) { newInfra } else { farm.infrastructure[index] }
              }
            )
          };
        };

        // Add experience
        let xpGain = GameLogic.calculateExperienceGain("upgrade", 1);
        let newXp = farm.experience + xpGain;
        let newFarmLevel = GameLogic.getLevelFromExperience(newXp);

        let updatedStats = updateSeasonalReport(farm, func(r) {
          { r with 
            infrastructureCosts = r.infrastructureCosts + cost;
            totalCosts = r.totalCosts + cost;
            netProfit = r.netProfit - (cost : Int);
          }
        });

        let updatedFarm = {
          farm with
          infrastructure = updatedInfrastructure;
          cash = Int.abs((farm.cash : Int) - (cost : Int));
          experience = newXp;
          level = newFarmLevel;
          statistics = { updatedStats with totalCosts = farm.statistics.totalCosts + cost };
        };

        playerFarms.put(caller, updatedFarm);
        #Ok(newLevel)
      };
    }
  };

  // ============================================================================
  // PARCEL PURCHASE (from GDD)
  // ============================================================================

  // Helper: Check if an expenditure leads to bankruptcy risk
  // Synchronous on purpose: it is pure arithmetic. Declared `async` it created a commit point at every
  // `await`, between reading the farm and writing it back, where other calls from the same player could
  // run and have their effects overwritten. Do not make it async again (backendHygiene.test.ts).
  private func checkBankruptcyRisk(farm: PlayerFarm, expenditure: Nat) : GameResult<(), GameError> {
    if (farm.cash < expenditure) {
      return #Err(#InsufficientFunds { required = expenditure; available = farm.cash });
    };

    let remainingCash = Int.abs((farm.cash : Int) - (expenditure : Int));
    
    // Check for organic parcels
    var hasOrganic = false;
    for (p in farm.parcels.vals()) {
      if (p.isOrganic) { hasOrganic := true };
    };

    let seasonsRemaining = GameLogic.estimateSeasonsUntilHarvest(farm.currentSeason);
    let seasonalCost = GameLogic.estimateSeasonalCosts(farm.parcels, farm.infrastructure, hasOrganic);
    let harvestCost = GameLogic.estimateHarvestCosts(farm.parcels, farm.infrastructure);
    
    let totalNeeded = (seasonsRemaining * seasonalCost) + harvestCost;
    
    if (remainingCash < totalNeeded) {
      return #Err(#BankruptcyRisk { estimatedCostUntilHarvest = totalNeeded; available = remainingCash });
    };
    
    #Ok(())
  };

  // Helper: Find parcel and its index
  private func findParcelIndex(
    parcels: [CherryParcel],
    id: Text
  ) : (?CherryParcel, ?Nat) {
    var idx = 0;
    while (idx < parcels.size()) {
      if (parcels[idx].id == id) {
        return (?parcels[idx], ?idx);
      };
      idx += 1;
    };
    (null, null)
  };

  // Helper: Random soil type (TODO: Add actual randomization)
  private func getRandomSoilType() : SoilType {
    #SandyClay  // Optimal for now
  };

  // Helper: Random pH (TODO: Add actual randomization)
  private func getRandomPH() : Float {
    6.5  // Optimal for now
  };

  // Helper: Random fertility (TODO: Add actual randomization)
  private func getRandomFertility() : Float {
    0.7  // Good for now
  };

  // Purchase a new parcel
  public shared({ caller }) func purchaseParcel(
    province: Province,
    size: Float
  ) : async GameResult<Text, GameError> {
    
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        
        // Calculate cost: 60,000 PLN per hectare (from GDD)
        let cost = Int.abs(Float.toInt(size * 60000.0));
        
        // Check for bankruptcy risk
        switch (checkBankruptcyRisk(farm, cost)) {
          case (#Err(e)) { return #Err(e) };
          case (#Ok(())) {};
        };
        
        // Generate unique parcel ID
        let parcelId = "parcel_" # Int.toText(Time.now());
        
        // Create new parcel with random properties
        _setParcelCohorts(parcelId, []); // no ghost cohorts from an earlier parcel with this id
        let newParcel : CherryParcel = {
          id = parcelId;
          ownerId = farm.playerId;
          region = {
            province = province;
            county = "TBD";  // TODO: Add county selection
            commune = "TBD";
            communeType = #Mixed;
            population = 50000;
            marketSize = 0.7;
            laborCostMultiplier = 1.0;
          };
          soilType = getRandomSoilType();
          pH = getRandomPH();
          fertility = getRandomFertility();
          permeability = 0.7;
          humidity = 0.6;
          size = size;
          plantedTrees = 0;
          treeAge = 0;
          isOrganic = false;
          organicConversionSeason = 0;
          organicCertified = false;
          lastHarvest = 0;
          quality = 50;
          waterLevel = 0.5;
          lastFertilized = 0;
        };
        
        let updatedParcels = Array.append(farm.parcels, [newParcel]);
        
        let updatedStats = updateSeasonalReport(farm, func(r) {
          { r with 
            certificationCosts = r.certificationCosts + cost;
            totalCosts = r.totalCosts + cost;
            netProfit = r.netProfit - (cost : Int);
          }
        });

        let updatedFarm = {
          farm with
          parcels = updatedParcels;
          cash = Int.abs((farm.cash : Int) - (cost : Int));
          statistics = { updatedStats with 
            totalCosts = farm.statistics.totalCosts + cost;
          };
        };
        
        playerFarms.put(caller, updatedFarm);
        #Ok(parcelId)
      };
    }
  };

  // Buy a parcel (Priority 2)
  public shared({ caller }) func buyParcel(
    parcelId: Text,
    price: Nat
  ) : async GameResult<Text, GameError> {
    
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        
        // Check for bankruptcy risk
        switch (checkBankruptcyRisk(farm, price)) {
          case (#Err(e)) { return #Err(e) };
          case (#Ok(())) {};
        };
        
        // In a real scenario, we would check if the parcel belongs to another player or bank
        // For now, we simulate finding the parcel and "buying" it.
        // We'll create a new parcel with this ID if it doesn't exist, 
        // or just add it to the player's collection.
        
        // Check if player already owns it
        let (existingOpt, _) = findParcelIndex(farm.parcels, parcelId);
        switch (existingOpt) {
          case (?_) { return #Err(#AlreadyExists("You already own this parcel")) };
          case null {};
        };
        
        // Implementation note: In this simple version, we'll generate a parcel 
        // if it's not already owned, simulating a purchase from the bank.
        _setParcelCohorts(parcelId, []); // no ghost cohorts from an earlier parcel with this id
        let newParcel : CherryParcel = {
          id = parcelId;
          ownerId = farm.playerId;
          region = {
            province = #Opolskie;
            county = "Opole";
            commune = "Opole";
            communeType = #Mixed;
            population = 120000;
            marketSize = 0.8;
            laborCostMultiplier = 1.0;
          };
          soilType = #SandyClay;
          pH = 6.5;
          fertility = 0.7;
          permeability = 0.8;
          humidity = 0.6;
          size = 1.0;
          plantedTrees = 0;
          treeAge = 0;
          isOrganic = false;
          organicConversionSeason = 0;
          organicCertified = false;
          lastHarvest = 0;
          quality = 50;
          waterLevel = 0.5;
          lastFertilized = 0;
        };
        
        let updatedParcels = Array.append(farm.parcels, [newParcel]);
        
        let updatedStats = updateSeasonalReport(farm, func(r) {
          { r with 
            parcelCosts = r.parcelCosts + price;
            totalCosts = r.totalCosts + price;
            netProfit = r.netProfit - (price : Int);
          }
        });

        let updatedFarm = {
          farm with
          parcels = updatedParcels;
          cash = Int.abs((farm.cash : Int) - (price : Int));
          statistics = { updatedStats with totalCosts = farm.statistics.totalCosts + price };
        };
        
        playerFarms.put(caller, updatedFarm);
        #Ok("Successfully bought parcel " # parcelId)
      };
    }
  };
  // Financial Report Helpers
  private func getOrCreateReport(reports: [SeasonReport], seasonNumber: Nat, seasonName: Season) : ([SeasonReport], Nat) {
    var updatedReports = Buffer.fromArray<SeasonReport>(reports);
    var targetIndex : ?Nat = null;
    
    for (i in Iter.range(0, (updatedReports.size() : Int) - 1)) {
      if (updatedReports.get(i).seasonNumber == seasonNumber) {
        targetIndex := ?i;
      };
    };
    
    switch (targetIndex) {
      case (?index) { (Buffer.toArray(updatedReports), index) };
      case null {
        let newReport : SeasonReport = {
          seasonNumber = seasonNumber;
          seasonName = seasonName;
          retailRevenue = 0;
          wholesaleRevenue = 0;
          otherRevenue = 0;
          maintenanceCosts = 0;
          operationalCosts = 0;
          laborCosts = 0;
          certificationCosts = 0;
          infrastructureCosts = 0;
          parcelCosts = 0;
          retailVolume = 0;
          wholesaleVolume = 0;
          parcelData = [];
          totalRevenue = 0;
          totalCosts = 0;
          totalHarvested = 0;
          netProfit = 0;
        };
        updatedReports.add(newReport);
        (Buffer.toArray(updatedReports), updatedReports.size() - 1)
      };
    };
  };

  private func updateSeasonalReport(
    farm: PlayerFarm,
    updateFn: (SeasonReport) -> SeasonReport
  ) : Statistics {
    let (reports, index) = getOrCreateReport(farm.statistics.seasonalReports, farm.seasonNumber, farm.currentSeason);
    let updatedReport = updateFn(reports[index]);
    
    let finalReports = Array.tabulate<SeasonReport>(reports.size(), func(i) {
      if (i == index) updatedReport else reports[i]
    });
    
    { farm.statistics with seasonalReports = finalReports }
  };

  private func generateYearlyReport(farm: PlayerFarm, stats: Statistics, yearNum: Nat) : YearlyReport {
    let endSeason = yearNum * 4;
    let startSeason = if (endSeason >= 3) Int.abs((endSeason : Int) - 3) else 1;
    
    var seasonalBreakdown = Buffer.Buffer<SeasonReport>(4);
    for (r in stats.seasonalReports.vals()) {
      if (r.seasonNumber >= startSeason and r.seasonNumber <= endSeason) {
        seasonalBreakdown.add(r);
      };
    };
    
    var totalRev : Nat = 0;
    var totalCost : Nat = 0;
    var netProf : Int = 0;
    var totalHarv : Nat = 0;
    
    var retRev : Nat = 0;
    var wholRev : Nat = 0;
    var otherRev : Nat = 0;
    var retVol : Nat = 0;
    var wholVol : Nat = 0;
    
    var maintCost : Nat = 0;
    var operCost : Nat = 0;
    var laborCost : Nat = 0;
    var certCost : Nat = 0;
    var infraCost : Nat = 0;
    var parcCost : Nat = 0;
    
    // Track parcel performance across the year
    var parcelStats = HashMap.HashMap<Text, (Nat, Int)>(10, Text.equal, Text.hash);
    
    for (report in seasonalBreakdown.vals()) {
      totalRev += report.totalRevenue;
      totalCost += report.totalCosts;
      netProf += report.netProfit;
      
      retRev += report.retailRevenue;
      wholRev += report.wholesaleRevenue;
      otherRev += report.otherRevenue;
      retVol += report.retailVolume;
      wholVol += report.wholesaleVolume;
      
      maintCost += report.maintenanceCosts;
      operCost += report.operationalCosts;
      laborCost += report.laborCosts;
      certCost += report.certificationCosts;
      infraCost += report.infrastructureCosts;
      parcCost += report.parcelCosts;

      for (pData in report.parcelData.vals()) {
        totalHarv += pData.yield;
        let (harv, prof) = switch (parcelStats.get(pData.parcelId)) {
          case null { (0, 0) };
          case (?v) { v };
        };
        parcelStats.put(pData.parcelId, (harv + pData.yield, prof + pData.netProfit));
      };
    };
    
    var bestParcelId : ?Text = null;
    var bestProfit : ?Int = null;
    
    for (entry in parcelStats.entries()) {
      let (id, (_, prof)) = entry;
      switch (bestProfit) {
        case null {
          bestParcelId := ?id;
          bestProfit := ?prof;
        };
        case (?p) {
          if (prof > p) {
            bestParcelId := ?id;
            bestProfit := ?prof;
          };
        };
      };
    };
    
    {
      year = yearNum;
      totalRevenue = totalRev;
      totalCosts = totalCost;
      netProfit = netProf;
      totalHarvested = totalHarv;
      
      retailRevenue = retRev;
      wholesaleRevenue = wholRev;
      otherRevenue = otherRev;
      retailVolume = retVol;
      wholesaleVolume = wholVol;

      maintenanceCosts = maintCost;
      operationalCosts = operCost;
      laborCosts = laborCost;
      certificationCosts = certCost;
      infrastructureCosts = infraCost;
      parcelCosts = parcCost;

      seasonalBreakdown = Buffer.toArray(seasonalBreakdown);
      bestPerformingParcelId = bestParcelId;
      bestPerformingProvince = if (bestParcelId != null) {
        // Fallback for province; in a real scenario we'd track this properly
        // For now, looking up from the best parcel
        let (pOpt, _) = findParcelIndex(farm.parcels, switch (bestParcelId) { case (?id) id; case null "" });
        switch (pOpt) { case (?p) ?p.region.province; case null null };
      } else {
        null
      };
    };
  };

  private func updateParcelEconomics(
    report: SeasonReport,
    parcelId: Text,
    province: Province,
    updateFn: (ParcelEconomics) -> ParcelEconomics
  ) : SeasonReport {
    var updatedParcelData = Buffer.fromArray<ParcelEconomics>(report.parcelData);
    var targetIndex : ?Nat = null;
    
    for (i in Iter.range(0, (updatedParcelData.size() : Int) - 1)) {
      if (updatedParcelData.get(i).parcelId == parcelId) {
        targetIndex := ?i;
      };
    };
    
    let economics = switch (targetIndex) {
      case (?index) { updatedParcelData.get(index) };
      case null {
        let newEcon : ParcelEconomics = {
          parcelId = parcelId;
          province = province;
          revenue = 0;
          costs = 0;
          yield = 0;
          netProfit = 0;
        };
        newEcon
      };
    };
    
    let updatedEcon = updateFn(economics);
    
    switch (targetIndex) {
      case (?index) {
        updatedParcelData.put(index, updatedEcon);
      };
      case null {
        updatedParcelData.add(updatedEcon);
      };
    };
    
    { report with parcelData = Buffer.toArray(updatedParcelData) }
  };



  // Assign a parcel to a player (GDD Section 1)
  public shared({ caller }) func assignParcelToPlayer(
    parcelId: Text,
    recipient: Principal
  ) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    
    // 1. Get Caller Farm (Sender)
    let callerFarm = switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Caller farm not found")) };
      case (?f) { f };
    };

    // 2. Get Recipient Farm
    let recipientFarm = switch (playerFarms.get(recipient)) {
      case null { return #Err(#NotFound("Recipient farm not found")) };
      case (?f) { f };
    };

    // 3. Find Parcel in Caller Farm
    let (parcelOpt, indexOpt) = findParcelIndex(callerFarm.parcels, parcelId);
    
    switch (parcelOpt, indexOpt) {
      case (null, _) { return #Err(#NotFound("Parcel not found in caller's farm")) };
      case (?parcel, ?_) {
        
        // 4. Remove from Caller Farm
        let newCallerParcels = Iter.toArray(
          Iter.filter(
            callerFarm.parcels.vals(),
            func(p : CherryParcel) : Bool { p.id != parcelId }
          )
        );

        let updatedCallerFarm = {
          callerFarm with
          parcels = newCallerParcels;
        };
        
        // 5. Update Parcel Ownership
        let updatedParcel = {
          parcel with
          ownerId = recipientFarm.playerId;
        };
        
        // 6. Add to Recipient Farm
        let newRecipientParcels = Array.append(recipientFarm.parcels, [updatedParcel]);
        
        let updatedRecipientFarm = {
          recipientFarm with
          parcels = newRecipientParcels;
        };
        
        // 7. Commit Changes
        playerFarms.put(caller, updatedCallerFarm);
        playerFarms.put(recipient, updatedRecipientFarm);
        
        #Ok("Parcel " # parcelId # " assigned to player " # recipientFarm.playerId # " successfully")
      };
      case (?_, null) { return #Err(#NotFound("Parcel not found")) };
    };
  };

  // ============================================================================
  // ADMIN FUNCTIONS
  // ============================================================================

  // Get total number of players
  public query func getTotalPlayers() : async Nat {
    playerFarms.size()
  };

  // Get global season
  public query func getGlobalSeason() : async Nat {
    globalSeasonNumber
  };

  // Get current market prices
  // ECON-02: caller-aware so seasonMultiplier can report the calling
  // player's real season term (the same GameLogic.getSeasonSaleMultiplier
  // sellCherries actually applies). shared query({ caller }) is
  // Candid-identical to a bare query func -- the caller is implicit and the
  // method still exports as a zero-argument query; proven by candidContract.test.ts
  // staying green, not by assertion.
  public shared query({ caller }) func getMarketPrices() : async GameResult<Types.MarketPrice, GameError> {
    let seasonMult = switch (playerFarms.get(caller)) {
      case (?farm) { GameLogic.getSeasonSaleMultiplier(farm.currentSeason) };
      case null { 1.0 }; // Anonymous caller or no farm yet -- safe fallback, never traps
    };
    let prices : Types.MarketPrice = {
      retailBasePrice = baseRetailPrice;
      wholesaleBasePrice = baseWholesalePrice;
      demandMultiplier = 1.0;
      seasonMultiplier = seasonMult;
      qualityBonus = 0.3;     // Max bonus
      organicPremium = 0.4;   // Max premium
    };
    #Ok(prices)
  };

  // ============================================================================
  // PHASE 5.2: AI COMPETITORS + LEADERBOARD
  // ============================================================================

  // Get all AI competitor summaries (public — no auth required, market intel)
  public query func getCompetitorSummaries() : async [CompetitorLogic.AICompetitorSummary] {
    CompetitorLogic.getCompetitorSummaries()
  };

  // Phase 6.1: Global Leaderboards (Internal logic)
  // Scalability: Updates topPlayersCache. Guarded by SEC-021: skips refresh if playerFarms > 500
  // to avoid exceeding the ICP instruction limit (soft DOS protection).
  // TODO SEC-021: Replace with pagination or WASM-level streaming for production scale.
  let LEADERBOARD_MAX_PLAYERS : Nat = 500;
  func _refreshLeaderboardCache() {
    // SEC-021: Instruction-limit guard — do not iterate if player count is too large
    if (playerFarms.size() > LEADERBOARD_MAX_PLAYERS) {
      // Cache left stale rather than risking instruction trap.
      // topPlayersCache retains the last successful snapshot.
      return;
    };

    var entries = Buffer.Buffer<Types.LeaderboardEntry>(20);

    // 1. Add real player farms (bounded by LEADERBOARD_MAX_PLAYERS guard above)
    for ((principal, farm) in playerFarms.entries()) {
      let revenue = farm.statistics.totalRevenue;
      
      var infraTotal : Nat = 0;
      for (infra in farm.infrastructure.vals()) {
        infraTotal += infra.level;
      };

      let isOrganic = (farm.inventory.organicCherries > 0); 

      let prestige = LeaderboardLogic.calculatePrestige(
        revenue,
        infraTotal,
        farm.seasonNumber,
        isOrganic
      );

      entries.add({
        id = Principal.toText(principal);
        name = farm.playerName;
        isAI = false;
        prestige = prestige;
        seasonsCompleted = farm.seasonNumber;
        totalRevenue = revenue;
      });
    };

    // 2. Add AI competitors (Persistent State)
    for (ai in aiCompetitors.vals()) {
      entries.add({
        id = ai.id;
        name = ai.name;
        isAI = true;
        prestige = ai.prestige;
        seasonsCompleted = ai.seasonsActive;
        totalRevenue = ai.totalRevenue;
      });
    };

    let entriesArray = Buffer.toArray(entries);
    let sorted = Array.sort(entriesArray, LeaderboardLogic.compareDesc);

    let limit = if (sorted.size() > 100) 100 else sorted.size();
    topPlayersCache := Array.tabulate<Types.LeaderboardEntry>(limit, func(i) {
      sorted[i]
    });
  };

  // Public Query Wrapper - Scalability: Returns cached data O(1)
  public query func getGlobalLeaderboard() : async [Types.LeaderboardEntry] {
    topPlayersCache
  };

  // Phase 6.1: Get specific player rank
  public query func getPlayerRank(playerId : Principal) : async ?Nat {
    let leaderboard = topPlayersCache;
    let principalStr = Principal.toText(playerId);
    
    var rank : ?Nat = null;
    var i : Nat = 0;
    while (i < leaderboard.size()) {
      if (leaderboard[i].id == principalStr) {
        rank := ?(i + 1); 
        i := leaderboard.size(); 
      } else {
        i += 1;
      };
    };
    
    rank
  };

  // Phase 7.0: Crop Insurance System
  public shared({ caller }) func purchaseCropInsurance() : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
        case null { return #Err(#NotFound("Player not found")) };
        case (?farm) {
            if (farm.currentPhase != #Procurement) {
                return #Err(#SeasonalRestriction("Insurance can only be purchased during the Procurement Phase (Spring)"));
            };
            if (farm.activeInsurance != null) {
                return #Err(#AlreadyExists("You already have crop insurance for this year."));
            };

            // Cost: 2000 PLN per parcel
            let cost : Nat = farm.parcels.size() * 2000;
            
            if (farm.cash < cost) {
                return #Err(#InsufficientFunds({ required = cost; available = farm.cash }));
            };

            let policy = RiskLogic.generatePolicy(#AllIn, farm.seasonNumber);
            let updatedFarm = {
              farm with
              cash = Int.abs((farm.cash : Int) - (cost : Int));
              activeInsurance = ?policy;
            };

            playerFarms.put(caller, updatedFarm);
            #Ok("Crop insurance purchased successfully for " # Nat.toText(cost) # " PLN.")
        };
    };
  };

  // ============================================================================
  // PHASE 8.0: THE COMPETITIVE POOL — AUCTION API
  // SEC: All 4 functions guard against anonymous callers.
  // ============================================================================

  // Stable state for active auction contracts and AI surplus simulation.
  // Per-season contracts are generated on demand and persisted between calls.
  stable var stableAuctionContracts : [Types.AuctionContract] = [];
  stable var stableSpotPrice : Nat = 10; // PLN/kg — adjusted by Flood Factor
  stable var stableAICompetitors : [(Text, Types.AICompetitor)] = []; // [PHASE 11] Persistent AI State
  stable var stableBids : [Types.Bid] = []; // [NEW] Buffer for closed-bid auctions
  stable var lastResolutionSeason : Nat = 0; // [NEW] Prevents double-resolution

  // ECON-03 (player direction, plan 03-04, checkpoint option B): a player
  // runner-up's trickle credit, recorded here rather than as a new field on
  // Types.AuctionContract. `resolveSeasonAuctions` reads the caller's farm
  // into a local snapshot *before* calling `_performGlobalAuctionResolution`
  // and writes that snapshot back afterwards, so anything the global pass
  // wrote onto the caller's own farm record would be silently overwritten —
  // this side-table is read by the caller's own loop instead, after the
  // snapshot is taken. Follows the same pattern as `stableClubOwnership`
  // (Phase 2, SPORTS-01/02/03): adding this `stable var` is additive —
  // existing canisters upgrade with an empty list and pay nothing extra,
  // no existing record shape changes, no Candid change, no `dfx generate`.
  // Entry shape: (contractId, runnerUpPrincipalText, tricklePLN). An entry
  // is removed the moment it is paid (filtered out in the same write that
  // persists `stableAuctionContracts` in `resolveSeasonAuctions`), so it can
  // never be paid twice.
  stable var stableRunnerUpCredits : [(Text, Text, Nat)] = [];

  // [QUERY] Get all Imperial Contracts available in the current Market phase.
  // Generates contracts lazily if none exist for the current season.
  // Accessible by any authenticated player (no mutation — query only).
  public shared query({ caller }) func getCompetitorsDetail() : async GameResult<[Types.AICompetitor], GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    #Ok(Iter.toArray(aiCompetitors.vals()))
  };

  public shared query({ caller }) func getActiveContracts() : async GameResult<[Types.AuctionContract], GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    #Ok(stableAuctionContracts)
  };

  public shared query({ caller }) func getMarketState() : async GameResult<{ spotPrice: Nat; contracts: [Types.AuctionContract] }, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    #Ok({
      spotPrice = stableSpotPrice;
      contracts = stableAuctionContracts;
    })
  };

  // [MUTATION] Commit to a Pre-Season Future contract during #Planning phase.
  // Locks in the discounted price, deducts 5% commitment fee upfront.
  // SEC: isAnonymous guard. Phase gate: #Planning only. Nat subtraction guarded.
  public shared({ caller }) func commitPreSeasonFuture(
    contractId  : Text,
    volumeKg    : Nat
  ) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        if (farm.currentPhase != #Planning) {
          return #Err(#SeasonalRestriction("Pre-Season Futures can only be committed during the Planning phase. Current: " # debug_show(farm.currentPhase)));
        };
        if (volumeKg == 0) {
          return #Err(#InvalidOperation("Volume commitment must be greater than zero."));
        };

        // Find the target contract in current season's pool
        var contractOpt : ?Types.AuctionContract = null;
        for (c in stableAuctionContracts.vals()) {
          if (c.id == contractId and c.isPreSeason and c.status == #Open) {
            contractOpt := ?c;
          };
        };
        let contract = switch (contractOpt) {
          case null { return #Err(#NotFound("Pre-Season Future not found or already closed: " # contractId)) };
          case (?c) c;
        };

        // SEC (ECON-09): volumeKg must equal the contract's fixed delivery
        // obligation. Without this, a caller-supplied volumeKg disconnected
        // from contract.requiredVolumeKg lets any direct canister call pay a
        // commitment fee computed off an arbitrary (e.g. 1 kg) volume while
        // still locking in the full requiredVolumeKg obligation and discounted
        // price — the fee truncates to 0 PLN for every realistic locked price.
        if (volumeKg != contract.requiredVolumeKg) {
          return #Err(#InvalidOperation("volumeKg must equal the contract's required volume of " # Nat.toText(contract.requiredVolumeKg) # " kg"));
        };

        // Bio contracts require organic stock
        switch (contract.category) {
          case (#Bio) {
            let hasOrganic = farm.inventory.organicCherries > 0 or
              Array.find<Types.CherryParcel>(farm.parcels, func(p) { p.organicCertified }) != null;
            if (not hasOrganic) {
              return #Err(#InvalidOperation("Bio contracts require an organic-certified farm or organic inventory."));
            };
          };
          case (_) {};
        };

        let lockedPrice : Nat = AuctionLogic.calcLockedPrice(contract.basePricePLN);
        let fee : Nat = AuctionLogic.calcCommitmentFee(lockedPrice, contract.requiredVolumeKg);

        if (farm.cash < fee) {
          return #Err(#InsufficientFunds({ required = fee; available = farm.cash }));
        };

        // Update contract — mark as committed
        let callerText = Principal.toText(caller);
        let updatedContracts = Array.map<Types.AuctionContract, Types.AuctionContract>(
          stableAuctionContracts,
          func(c) {
            if (c.id == contractId) {
              { c with
                status           = #Awarded;
                committedByPlayer= ?callerText;
                lockedPricePLN   = ?lockedPrice;
                winnerPlayerId   = ?callerText;
                winnerBidPLN     = ?lockedPrice;
                awardedSeason    = ?farm.seasonNumber;
              }
            } else { c }
          }
        );
        stableAuctionContracts := updatedContracts;

        let updatedFarm = {
          farm with
          cash = Int.abs((farm.cash : Int) - (fee : Int));
        };
        playerFarms.put(caller, updatedFarm);

        #Ok("Pre-Season Future committed. Locked price: " # Nat.toText(lockedPrice) # " PLN/kg. Fee paid: " # Nat.toText(fee) # " PLN.")
      };
    }
  };

  // [MUTATION] Submit a closed bid for a Post-Harvest Imperial Contract (#Market phase).
  // SEC: isAnonymous guard. Phase gate: #Market only. offerPrice must be ≤ basePricePLN.
  public shared({ caller }) func submitAuctionBid(
    contractId   : Text,
    offerPricePLN: Nat
  ) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        if (farm.currentPhase != #Market) {
          return #Err(#SeasonalRestriction("Auction bids only accepted during the Market phase. Current: " # debug_show(farm.currentPhase)));
        };

        // Locate target contract
        var contractOpt : ?Types.AuctionContract = null;
        for (c in stableAuctionContracts.vals()) {
          if (c.id == contractId and (not c.isPreSeason) and c.status == #Open) {
            contractOpt := ?c;
          };
        };
        let contract = switch (contractOpt) {
          case null { return #Err(#NotFound("Imperial Contract not found or not Open: " # contractId)) };
          case (?c) c;
        };

        // Validate offer price is not above base (no loss for buyer)
        if (offerPricePLN > contract.basePricePLN) {
          return #Err(#InvalidOperation("Offer price cannot exceed base contract price of " # Nat.toText(contract.basePricePLN) # " PLN/kg."));
        };

        // Check volume availability
        let totalInventory = farm.inventory.cherries + farm.inventory.organicCherries;
        if (totalInventory < contract.requiredVolumeKg) {
          return #Err(#InvalidOperation("Insufficient inventory. Required: " # Nat.toText(contract.requiredVolumeKg) # " kg. Available: " # Nat.toText(totalInventory) # " kg."));
        };

        // Determine organic status
        let isOrganic = farm.inventory.organicCherries >= contract.requiredVolumeKg;

        // Build player bid & score it
        let playerBid : Types.Bid = {
          contractId        = contractId;
          bidderId          = Principal.toText(caller);
          isAI              = false;
          offerPricePLN     = offerPricePLN;
          volumeCommittedKg = contract.requiredVolumeKg;
          isOrganic         = isOrganic;
          globalPrestige    = farm.reputation;  // Prestige proxy until Phase 6.1 cache integration
          localReputation   = farm.reputation;
          submittedSeason   = farm.seasonNumber;
        };

        // DESIGN GAP FIX: Buffer player bid for collective resolution in Storage phase.
        // AI bids are now injected globally during the Harvest phase transition.
        stableBids := Array.append<Types.Bid>(stableBids, [playerBid]);

        #Ok("Bid submitted to the competition pool. Resolution will occur during the Storage phase. Good luck!")
      };
    }
  };

  // [MUTATION] Resolve Pre-Season Future shortfalls. Called automatically at #Storage phase advance.
  // Checks each committed Pre-Season Future against player's delivered inventory.
  // SEC: isAnonymous guard. Nat subtraction guarded throughout (via AuctionLogic.resolvePreSeasonShortfall).
  // [INTERNAL] Resolve winners for all contracts in the current season.
  // SEC-030: Optimized to O(N) by grouping bids by contractId.
  func _performGlobalAuctionResolution(season: Nat) {
    Debug.print("DEBUG: _performGlobalAuctionResolution called for season " # Nat.toText(season));
    if (lastResolutionSeason >= season) return;
    
    var totalContractedKg : Nat = 0;

    // SEC-033: Pre-calculate PSF volume to ensure correct Flood Factor pricing
    for (c in stableAuctionContracts.vals()) {
        // Resolve if it's a PSF and is already awarded (committed)
        if (c.isPreSeason and c.status == #Awarded) {
          totalContractedKg += c.requiredVolumeKg;
        };
    };

    let updatedContracts = Array.map<Types.AuctionContract, Types.AuctionContract>(
      stableAuctionContracts,
      func(c) {
        // Resolve if it's an Imperial contract that is still Open
        if (not c.isPreSeason and c.status == #Open) {
          let contractBids = Array.filter<Types.Bid>(stableBids, func(b) { b.contractId == c.id });
          if (contractBids.size() == 0) return c;

          let result = AuctionLogic.resolveContract(c, contractBids);
          switch (result.winnerId) {
            case (?(winId)) {
                // Persistent AI State Update (Prestige & Revenue)
                switch (aiCompetitors.get(winId)) {
                    case (?ai) {
                        let revenue = result.revenueEarned;
                        let delivered = if (ai.inventoryKg >= c.requiredVolumeKg) c.requiredVolumeKg else ai.inventoryKg;
                        let remainder = if (ai.inventoryKg >= delivered) ai.inventoryKg - delivered else 0;
                        aiCompetitors.put(winId, { ai with
                            totalRevenue = ai.totalRevenue + revenue;
                            inventoryKg = remainder;
                            prestige = ai.prestige + 5; // Win bonus
                        });
                    };
                    case null {}; // Player winner handled in resolveSeasonAuctions
                };
                // ECON-03: AI runner-up trickle-down (20% of required volume, at the
                // runner-up's own offer price). Mirrors the winner branch's existing
                // quirk of crediting revenue regardless of whether the bidder actually
                // held the stock — kept for symmetry between the two branches, not
                // independently re-decided here.
                switch (result.runnerUpId) {
                    case (?(runnerId)) {
                        switch (aiCompetitors.get(runnerId)) {
                            case (?runnerAi) {
                                let runnerDelivered = if (runnerAi.inventoryKg >= result.runnerUpVolumeKg) result.runnerUpVolumeKg else runnerAi.inventoryKg;
                                let runnerRemainder = if (runnerAi.inventoryKg >= runnerDelivered) runnerAi.inventoryKg - runnerDelivered else 0;
                                aiCompetitors.put(runnerId, { runnerAi with
                                    totalRevenue = runnerAi.totalRevenue + result.runnerUpTricklePLN;
                                    inventoryKg = runnerRemainder;
                                });
                            };
                            case null {
                                // ECON-03 (player direction): the runner-up is not in
                                // aiCompetitors, so it is a player. The winner/runner
                                // identity case is already guarded upstream in
                                // AuctionLogic.resolveContract (a bidderId collision
                                // makes runnerUpId null before we ever get here), so no
                                // second identity check is needed. Recorded in the
                                // side-table; consumed exactly once by the runner-up's
                                // own resolveSeasonAuctions call.
                                stableRunnerUpCredits := Array.append<(Text, Text, Nat)>(
                                    stableRunnerUpCredits,
                                    [(c.id, runnerId, result.runnerUpTricklePLN)]
                                );
                            };
                        };
                    };
                    case null {}; // No runner-up (fewer than 2 bidders) — nothing to credit.
                };
              totalContractedKg += c.requiredVolumeKg;
              { c with status = #Fulfilled; winnerPlayerId = ?winId; winnerBidPLN = result.winnerPricePLN; awardedSeason = ?season }
            };
            case null { c };
          }
        } else { c }
      }
    );
    
    // SEC-031: Integrate Flood Factor
    // Estimate uncontracted volume based on player count and avg harvest (simulated)
    // Or just use the delta of (Total Expected Market Volume - Total Contracted)
    // For now, use a simplified "Market Pressure" model:
    let marketPressure = if (totalContractedKg < 50_000) {
      Int.abs(50_000 - (totalContractedKg : Int))
    } else 0;
    stableSpotPrice := AuctionLogic.applyFloodFactor(stableSpotPrice, marketPressure);

    stableAuctionContracts := updatedContracts;
    stableBids := []; // Clear buffer AFTER resolution
    lastResolutionSeason := season;
  };

  // [MUTATION] Resolve Pre-Season Future shortfalls and Imperial wins for the caller.
  public shared({ caller }) func resolveSeasonAuctions() : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };
    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        if (farm.currentPhase != #Storage) {
          return #Err(#SeasonalRestriction("Auction resolution only runs during the Storage phase. Current: " # debug_show(farm.currentPhase)));
        };

        // SEC-028 Check: Prevent duplicate resolution
        if (farm.lastAuctionResolutionSeason >= farm.seasonNumber) {
          return #Err(#InvalidOperation("Auctions already resolved for season " # Nat.toText(farm.seasonNumber)));
        };

    // Trigger global resolution if not already done for this season
        _performGlobalAuctionResolution(farm.seasonNumber);

        let callerText = Principal.toText(caller);
        var cashDelta : Int = 0;
        var prestigeDelta : Nat = 0;
        var defaultCount : Nat = 0;
        var reputationGain : Nat = 0;
        
        // Use a local inventory copy to track depletion across all contracts
        var remCherries = farm.inventory.cherries;
        var remOrganic = farm.inventory.organicCherries;
        var resolutionSummary = "";

        // 1. Collect Winnings from Imperial Contracts
        for (c in stableAuctionContracts.vals()) {
          if (not c.isPreSeason and c.status == #Fulfilled and c.winnerPlayerId == ?callerText and c.awardedSeason == ?farm.seasonNumber) {
              let isBio = switch(c.category) { case(#Bio) true; case(_) false };
              let vol = c.requiredVolumeKg;
              let price = switch(c.winnerBidPLN) { case(?p) p; case(null) 0 };
              let rev = vol * price;

              cashDelta += (rev : Int);
              // ECON-04 / D-06: flat +5 to PlayerFarm.reputation (0-100 scale) on
              // an Imperial Contract win, matching the literal AI-winner branch's
              // `prestige = ai.prestige + 5` in _performGlobalAuctionResolution.
              // Deliberately NOT rescaled to AI's separate 0-1000 `prestige`
              // field — reputation is persisted stable state and AI's own
              // `reputation` field is the same 0-100 scale; rescaling was
              // considered and explicitly rejected (03-CONTEXT.md D-06).
              reputationGain += 5;
              resolutionSummary #= " | 🏆 WON " # c.id # " (" # Nat.toText(rev) # " PLN)";

              // Deduct from inventory
              if (isBio) {
                remOrganic := if (remOrganic >= vol) remOrganic - vol else 0;
              } else {
                remCherries := if (remCherries >= vol) remCherries - vol else 0;
              };
          };
        };

        // 1b. Collect runner-up trickle credits (ECON-03, player direction,
        // checkpoint option B). Any side-table entry matching this caller's
        // principal is paid into cashDelta here; the table is reassigned
        // below (alongside stableAuctionContracts) to drop exactly the
        // entries just paid, in the same write, so a second
        // resolveSeasonAuctions call in this or any later season cannot pay
        // the same credit twice. A player who won this same contract cannot
        // also appear here — AuctionLogic.resolveContract already nulls out
        // runnerUpId when the runner-up's bidderId equals the winner's.
        var runnerUpTrickleGained : Nat = 0;
        for ((cid, runnerPrincipalText, tricklePLN) in stableRunnerUpCredits.vals()) {
          if (runnerPrincipalText == callerText) {
            cashDelta += (tricklePLN : Int);
            runnerUpTrickleGained += tricklePLN;
            resolutionSummary #= " | 🥈 Runner-up trickle " # cid # " (" # Nat.toText(tricklePLN) # " PLN)";
          };
        };

        // 2. Resolve Pre-Season Future shortfalls (after Imperial deductions)
        let totalDelivered = remCherries + remOrganic; // Available after Imperial contracts

        // ECON-08 fix (03-REVIEW.md CR-01): a caller holding more than one
        // committed PSF in the same resolution pass must have each
        // contract's shortfall checked against what is ACTUALLY still left
        // in the pool at that point in the iteration, not the pre-loop
        // totalDelivered snapshot every contract used to re-read. Without
        // this, e.g. Export (10,000 kg) + Industrial (20,000 kg) required
        // with 12,000 kg delivered evaluated as shortfalls [0, 8_000] (sum
        // 8_000) instead of the true [0, 18_000] (sum 18_000) —
        // (10_000+20_000)-12_000. remainingForPSF starts at the same value
        // totalDelivered already held and is guarded-decremented (never a
        // bare Nat subtraction) after each contract's delivery is deducted,
        // strictly inside the caller-guarded branch below so another
        // player's contracts in the same array can never drain this
        // caller's pool.
        var remainingForPSF = totalDelivered;

        let finalContracts = Array.map<Types.AuctionContract, Types.AuctionContract>(
          stableAuctionContracts,
          func(c) {
            switch (c.committedByPlayer) {
              case (?(pid)) {
                // PSF Check: Must be committed by caller, be a PSF, and be currently Awarded
                // We resolve all currently awarded PSFs for this player.
                if (pid == callerText and c.isPreSeason and c.status == #Awarded) {
                  let shortfallResult = AuctionLogic.resolvePreSeasonShortfall(
                    c,
                    remainingForPSF,
                    stableSpotPrice,
                    farm.cash,
                    farm.reputation,
                    farm.reputation
                  );

                  if (shortfallResult.shortfallKg > 0) {
                    cashDelta := cashDelta - (shortfallResult.cashDeducted : Int);
                    prestigeDelta := prestigeDelta + shortfallResult.prestigeLost;
                    if (shortfallResult.isDefault) {
                      defaultCount := defaultCount + 1;
                      cashDelta := cashDelta - (shortfallResult.defaultPenalty : Int);
                    };
                  };

                  // Deduct delivery from inventory
                  let deliveredKg = if (remainingForPSF >= c.requiredVolumeKg) c.requiredVolumeKg else remainingForPSF;
                  if (remCherries >= deliveredKg) {
                    remCherries -= deliveredKg;
                  } else {
                    let leftover = Int.abs((deliveredKg : Int) - (remCherries : Int));
                    remCherries := 0;
                    remOrganic := if (remOrganic >= leftover) remOrganic - leftover else 0;
                  };
                  // ECON-08: deplete the running pool by exactly what this
                  // contract just consumed, guarded so it can never
                  // underflow (floors at 0, never traps). deliveredKg is
                  // always min(remainingForPSF, c.requiredVolumeKg), so the
                  // `else 0` arm is unreachable today — it is the structural
                  // invariant guard, not dead code, if that coupling ever changes.
                  remainingForPSF := if (remainingForPSF >= deliveredKg) remainingForPSF - deliveredKg else 0;

                  // IMPORTANT: Update status to prevent double-res
                  { c with status = if (shortfallResult.isDefault) #Defaulted else #Fulfilled; shortfallKg = ?shortfallResult.shortfallKg }
                } else { c };
              };
              case null { c };
            };
          }
        );
        stableAuctionContracts := finalContracts;
        // ECON-03 (player direction): drop exactly the runner-up credits just
        // paid above, so they cannot be paid again on a later call. Written
        // in the same block as stableAuctionContracts so both persisted
        // writes for this call land together.
        stableRunnerUpCredits := Array.filter<(Text, Text, Nat)>(
          stableRunnerUpCredits,
          func((_, runnerPrincipalText, _)) { runnerPrincipalText != callerText }
        );

        // Apply net changes
        let newCash : Int = (farm.cash : Int) + cashDelta;
        // ECON-04 / D-06: shortfall loss is applied first (existing floor-at-zero
        // guard, unchanged), then the flat win bonus, then the documented 0-100
        // ceiling is applied to the combined result — never to the gain alone,
        // so a player who both defaults and wins in the same season cannot use
        // the win to buy back past the cap it would otherwise be capped at.
        let reputationAfterLoss : Nat = if (prestigeDelta > farm.reputation) 0 else farm.reputation - prestigeDelta;
        let newReputation : Nat = Nat.min(100, reputationAfterLoss + reputationGain);

        let (finalCash, finalDebt) = if (newCash >= 0) {
          (Int.abs(newCash), farm.debt)
        } else {
          (0, farm.debt + Int.abs(newCash))
        };

        let updatedFarm = {
          farm with
          cash       = finalCash;
          debt       = finalDebt;
          reputation = newReputation;
          lastAuctionResolutionSeason = farm.seasonNumber; // SEC-028 Update
          inventory  = { farm.inventory with cherries = remCherries; organicCherries = remOrganic };
        };
        playerFarms.put(caller, updatedFarm);

        // ECON-04: surface the reputation gained from contract wins alongside
        // the existing default-loss reporting, using the same Nat.toText
        // formatting already used for prestigeDelta above.
        let repGainSuffix = if (reputationGain > 0) " Rep +" # Nat.toText(reputationGain) # " pts." else "";
        // ECON-03 (player direction): surface the runner-up trickle total the
        // same way, alongside the per-contract lines already appended to
        // resolutionSummary above.
        let trickleSuffix = if (runnerUpTrickleGained > 0) " Trickle +" # Nat.toText(runnerUpTrickleGained) # " PLN." else "";
        let msg = if (defaultCount > 0) {
          "⚠️ " # Nat.toText(defaultCount) # " defaulted! Rep -" # Nat.toText(prestigeDelta) # " pts. Cash: " # Int.toText(cashDelta) # " PLN." # repGainSuffix # trickleSuffix # resolutionSummary
        } else {
          "✅ All resolutions completed." # repGainSuffix # trickleSuffix # resolutionSummary
        };
        #Ok(msg)
      };
    }
  };

  // ============================================================================
  // SPORTS CENTER — Phase 2 (SPORTS-01/02/03)
  // ============================================================================
  //
  // Was two stubs: `getAvailableFootballClubs` returned a hardcoded `#Ok([])`
  // and `buyClubShares` always returned "Sports Center feature coming soon!".
  // The GDD treats the football club as the second core pillar, so a
  // permanently-empty screen was the largest gap between what the game claims
  // and what it does.
  //
  // Scope of this slice, decided with the user: real clubs, real purchases,
  // real UI. NO match simulation, NO Team Power Index, NO patron tiers, NO
  // Local Reputation feeding prestige, NO league progression. Those are the
  // rest of `docs/game-design/economy/gdd-sports-patron.md` and are tracked as
  // SPORTS-05/06 — a club is currently an asset you can own, not yet a lever
  // that changes the orchard.
  //
  // The catalogue is static data in SportsLogic; only ownership is persisted.
  // Adding this `stable var` is additive — existing farms upgrade with an empty
  // ownership list and see every club as unclaimed, which is correct.

  /// Persisted club ownership: (clubId, ownerPrincipalText, percentHeld).
  /// Single-patron model — see sports_logic.mo for why.
  stable var stableClubOwnership : [(Text, Text, Nat)] = [];

  private func _clubOwner(clubId: Text) : ?(Text, Nat) {
    switch (Array.find<(Text, Text, Nat)>(stableClubOwnership, func((id, _, _)) { id == clubId })) {
      case (?(_, ownerId, percent)) { ?(ownerId, percent) };
      case null { null };
    }
  };

  private func _recordClubOwnership(clubId: Text, ownerId: Text, percent: Nat) {
    let existing = Array.find<(Text, Text, Nat)>(stableClubOwnership, func((id, _, _)) { id == clubId });
    switch (existing) {
      case (?_) {
        stableClubOwnership := Array.map<(Text, Text, Nat), (Text, Text, Nat)>(
          stableClubOwnership,
          func((id, owner, held)) {
            if (id == clubId) { (id, ownerId, percent) } else { (id, owner, held) }
          }
        );
      };
      case null {
        stableClubOwnership := Array.append<(Text, Text, Nat)>(
          stableClubOwnership, [(clubId, ownerId, percent)]
        );
      };
    }
  };

  // [QUERY] The full club catalogue with live ownership overlaid. Open to any
  // caller including anonymous — this is public game data, the same as the
  // infrastructure price list, and gating it would only stop the login screen
  // from previewing it.
  public shared query({ caller = _ }) func getAvailableFootballClubs() : async GameResult<[Types.FootballClub], GameError> {
    #Ok(SportsLogic.applyOwnership(SportsLogic.getClubCatalogue(), stableClubOwnership))
  };

  // Buy `percent` percent of a club. Not phase-gated: the GDD ties transfers to
  // the winter break (#Planning), but that belongs with the league cycle in
  // SPORTS-06 — gating it now would mean a phase restriction with no league
  // behind it. `buyParcel` is ungated for the same reason.
  public shared({ caller }) func buyClubShares(clubId: Text, percent: Nat) : async GameResult<Text, GameError> {
    if (Principal.isAnonymous(caller)) { return #Err(#Unauthorized("Anonymous callers not allowed")) };

    switch (playerFarms.get(caller)) {
      case null { return #Err(#NotFound("Player not found")) };
      case (?farm) {
        let buyerId = Principal.toText(caller);
        let club = SportsLogic.findClub(clubId);
        let currentOwner = _clubOwner(clubId);

        switch (SportsLogic.validatePurchase(club, currentOwner, buyerId, percent, farm.cash)) {
          case (?#UnknownClub) { return #Err(#NotFound("No such club: " # clubId)) };
          case (?#InvalidAmount) {
            return #Err(#InvalidOperation("Stake must be between 1% and 100%. Got: " # Nat.toText(percent)));
          };
          case (?#ClubTakenByAnother) {
            return #Err(#InvalidOperation("Another patron already backs this club. One club, one benefactor."));
          };
          case (?#NotEnoughSharesLeft { requested; available }) {
            return #Err(#InvalidOperation(
              "Only " # Nat.toText(available) # "% of this club is unclaimed; you asked for "
              # Nat.toText(requested) # "%."
            ));
          };
          case (?#CannotAfford { required; available }) {
            return #Err(#InsufficientFunds { required = required; available = available });
          };
          case null {}; // legal
        };

        // Validation passed, so the club exists and the arithmetic below is safe.
        let found = switch (club) { case (?c) { c }; case null { return #Err(#NotFound("No such club: " # clubId)) } };
        let heldBefore = switch (currentOwner) { case (?(_, held)) { held }; case null { 0 } };
        let heldAfter = heldBefore + percent;
        let cost = SportsLogic.getSharePrice(found.marketValue, percent);

        _recordClubOwnership(clubId, buyerId, heldAfter);

        let alreadyListed = Array.find<Text>(farm.ownedClubs, func(id) { id == clubId }) != null;
        let updatedOwnedClubs = if (alreadyListed) { farm.ownedClubs }
                                else { Array.append<Text>(farm.ownedClubs, [clubId]) };

        let updatedStats = updateSeasonalReport(farm, func(r) {
          { r with
            totalCosts = r.totalCosts + cost;
            netProfit  = r.netProfit - (cost : Int);
          }
        });

        playerFarms.put(caller, {
          farm with
          cash        = Int.abs((farm.cash : Int) - (cost : Int));
          ownedClubs  = updatedOwnedClubs;
          statistics  = { farm.statistics with
            totalCosts      = farm.statistics.totalCosts + cost;
            seasonalReports = updatedStats.seasonalReports;
          };
        });

        #Ok(
          "Acquired " # Nat.toText(percent) # "% of " # found.name # " for "
          # Nat.toText(cost) # " PLN. You now hold " # Nat.toText(heldAfter) # "%"
          # (if (heldAfter == 100) { " — full ownership." } else { "." })
        )
      };
    }
  };

}
