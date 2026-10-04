/// How to treat MOPP 1 to 3, which TB MED 507 gives no adjustment for.
public enum PartialMOPPPolicy: String, CaseIterable, Codable, Sendable {
    /// Apply the MOPP 4 adjustment. The safe default.
    case treatAsMOPP4
    /// Add nothing.
    case noAdjustment
}

public enum HeatWarning: Equatable, Sendable {
    /// MOPP 1 to 3 has no published adjustment. Carries the policy that was applied.
    case partialMOPPNoPublishedValue(PartialMOPPPolicy)
    /// Body armor and MOPP adjustments were added together, which may overstate the load.
    case stackedAdjustments
    /// The clothing adjustment moved the reading into a higher Korean stage.
    case koreanStageRaised(from: KoreanStage, to: KoreanStage)
    /// The adjusted reading is at or above the 중지 line.
    case atOrAboveStopLine
    /// Table values have not been checked against the official PDF yet.
    case tableUnverified
    /// The stage thresholds do not rise from stage to stage, so defaults were used.
    case invalidThresholdsUsedDefault
}

public struct HeatInput: Equatable, Sendable {
    /// The 온도지수 reading in °C.
    public var wbgtC: Double
    public var intensity: WorkIntensity
    public var clothing: Clothing

    public init(wbgtC: Double, intensity: WorkIntensity, clothing: Clothing = Clothing()) {
        self.wbgtC = wbgtC
        self.intensity = intensity
        self.clothing = clothing
    }
}

public struct HeatAssessment: Equatable, Sendable {
    public let input: HeatInput
    public let adjustmentF: Double
    public let adjustedWBGTF: Double
    /// Nil below heat category 1, where the table does not apply.
    public let category: HeatCategory?
    public let workRest: WorkRest
    /// Nil below heat category 1. Follow normal hydration there.
    public let quartsPerHour: Double?
    public let unadjustedStage: KoreanStage
    public let adjustedStage: KoreanStage
    public let warnings: [HeatWarning]

    public var adjustmentC: Double { WBGT.celsiusDelta(fromFahrenheitDelta: adjustmentF) }
    public var adjustedWBGTC: Double { WBGT.celsius(fromFahrenheit: adjustedWBGTF) }
    public var litersPerHour: Double? { quartsPerHour.map(Volume.liters(fromQuarts:)) }

    /// How many hours a soldier can keep drinking at the table rate before reaching
    /// the daily limit. Nil when the table gives no rate.
    public var maxHoursAtTableRate: Double? {
        guard let qt = quartsPerHour, qt > 0 else { return nil }
        return TBMed507.maxQuartsPerDay / qt
    }
}

public struct HeatPlanner: Sendable {
    public var thresholds: KoreanStageThresholds
    public var partialMOPPPolicy: PartialMOPPPolicy

    public init(thresholds: KoreanStageThresholds = .default,
                partialMOPPPolicy: PartialMOPPPolicy = .treatAsMOPP4) {
        self.thresholds = thresholds
        self.partialMOPPPolicy = partialMOPPPolicy
    }

    /// Degrees °F to add to the WBGT reading for this clothing and work.
    public func adjustmentF(for clothing: Clothing, intensity: WorkIntensity) -> Double {
        var add = 0.0
        if usesMOPP4Adjustment(clothing.mopp) {
            add += intensity == .easy ? TBMed507.mopp4EasyAddF : TBMed507.mopp4ModerateHardAddF
        }
        if clothing.bodyArmor && clothing.humid {
            add += TBMed507.bodyArmorHumidAddF
        }
        return add
    }

    public func assess(_ input: HeatInput) -> HeatAssessment {
        var warnings: [HeatWarning] = []
        if !TBMed507.verified { warnings.append(.tableUnverified) }

        let stages: KoreanStageThresholds
        if thresholds.isValid {
            stages = thresholds
        } else {
            stages = .default
            warnings.append(.invalidThresholdsUsedDefault)
        }

        let clothing = input.clothing
        if [MOPPLevel.mopp1, .mopp2, .mopp3].contains(clothing.mopp) {
            warnings.append(.partialMOPPNoPublishedValue(partialMOPPPolicy))
        }
        if usesMOPP4Adjustment(clothing.mopp) && clothing.bodyArmor && clothing.humid {
            warnings.append(.stackedAdjustments)
        }

        let add = adjustmentF(for: clothing, intensity: input.intensity)
        let adjustedF = WBGT.fahrenheit(fromCelsius: input.wbgtC) + add
        let adjustedC = WBGT.celsius(fromFahrenheit: adjustedF)

        let category = HeatCategory(wbgtF: adjustedF)
        let entry = category?.entry(for: input.intensity)

        let before = stages.stage(forWBGTC: input.wbgtC)
        let after = stages.stage(forWBGTC: adjustedC)
        if after > before { warnings.append(.koreanStageRaised(from: before, to: after)) }
        if after == .stop { warnings.append(.atOrAboveStopLine) }

        return HeatAssessment(
            input: input,
            adjustmentF: add,
            adjustedWBGTF: adjustedF,
            category: category,
            workRest: entry?.workRest ?? .noLimit,
            quartsPerHour: entry.map { min($0.quartsPerHour, TBMed507.maxQuartsPerHour) },
            unadjustedStage: before,
            adjustedStage: after,
            warnings: warnings
        )
    }

    private func usesMOPP4Adjustment(_ mopp: MOPPLevel) -> Bool {
        switch mopp {
        case .mopp4: return true
        case .mopp1, .mopp2, .mopp3: return partialMOPPPolicy == .treatAsMOPP4
        case .none, .mopp0: return false
        }
    }
}
