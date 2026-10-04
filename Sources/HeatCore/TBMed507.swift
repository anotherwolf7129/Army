/// Every published number the app relies on from TB MED 507 lives in this file,
/// so a reviewer can check them against the source in one place.
///
/// Source: TB MED 507, Heat Stress Control and Heat Casualty Management
/// (12 April 2022), Table 3–2 (page 18) and its notes.
///
/// VERIFY: every value below was compared with Table 3–2 of the 12 April 2022 PDF
/// (see README.md, "Verification log"). Medical staff must confirm that check
/// before `verified` is set to true. The app shows an unverified banner until then.
public enum TBMed507 {
    public static let verified = false

    // MARK: Heat categories (WBGT, °F, lower bound inclusive)

    /// Lower bounds of heat categories 1 through 5.
    public static let categoryLowerBoundsF: [Double] = [78.0, 82.0, 85.0, 88.0, 90.0]

    // MARK: Work/rest and water table (Table 3–2)

    /// Row per heat category (index 0 is category 1), column per work intensity.
    public static let table: [[WorkIntensity: TableEntry]] = [
        // Category 1 (white): 78–81.9 °F
        [.easy: .init(.noLimit, 0.5), .moderate: .init(.noLimit, 0.75),
         .heavy: .init(.cycle(40, 20), 0.75), .veryHeavy: .init(.cycle(20, 40), 1.0)],
        // Category 2 (green): 82–84.9 °F
        [.easy: .init(.noLimit, 0.5), .moderate: .init(.noLimit, 0.75),
         .heavy: .init(.cycle(30, 30), 1.0), .veryHeavy: .init(.cycle(15, 45), 1.0)],
        // Category 3 (yellow): 85–87.9 °F
        [.easy: .init(.noLimit, 0.75), .moderate: .init(.noLimit, 0.75),
         .heavy: .init(.cycle(30, 30), 1.0), .veryHeavy: .init(.cycle(10, 50), 1.0)],
        // Category 4 (red): 88–89.9 °F
        [.easy: .init(.noLimit, 0.75), .moderate: .init(.cycle(50, 10), 0.75),
         .heavy: .init(.cycle(20, 40), 1.0), .veryHeavy: .init(.cycle(10, 50), 1.0)],
        // Category 5 (black): above 90 °F
        [.easy: .init(.noLimit, 1.0), .moderate: .init(.cycle(20, 40), 1.0),
         .heavy: .init(.cycle(15, 45), 1.0), .veryHeavy: .init(.cycle(10, 50), 1.0)],
    ]

    // MARK: Fluid limits

    /// Hourly fluid intake should not exceed 1.5 qt (about 1.4 L).
    public static let maxQuartsPerHour = 1.5
    /// Daily fluid intake should not exceed 12 qt (about 11.4 L).
    public static let maxQuartsPerDay = 12.0

    // MARK: Clothing adjustment (added to the WBGT reading, °F)

    /// Heavy protective clothing (CBRN, JSLIST), easy work. Table 3–2, note 7.
    public static let mopp4EasyAddF = 10.0
    /// Heavy protective clothing, moderate and heavy work. Table 3–2, note 7.
    /// The note does not name very heavy work. The planner applies this value
    /// to it as well and shows a warning.
    public static let mopp4ModerateHeavyAddF = 20.0
}

public struct TableEntry: Equatable, Sendable {
    public let workRest: WorkRest
    public let quartsPerHour: Double

    public init(_ workRest: WorkRest, _ quartsPerHour: Double) {
        self.workRest = workRest
        self.quartsPerHour = quartsPerHour
    }
}

/// A work/rest cycle in minutes per hour.
public enum WorkRest: Equatable, Hashable, Sendable {
    /// "NL" in the table: no limit to work time per hour.
    case noLimit
    case cycle(_ workMinutes: Int, _ restMinutes: Int)

    public var workMinutes: Int {
        switch self {
        case .noLimit: return 60
        case .cycle(let work, _): return work
        }
    }

    public var restMinutes: Int {
        switch self {
        case .noLimit: return 0
        case .cycle(_, let rest): return rest
        }
    }

    public var cycleMinutes: Int { workMinutes + restMinutes }

    public var label: String {
        switch self {
        case .noLimit: return "NL"
        case .cycle(let work, let rest): return "\(work)/\(rest)"
        }
    }
}
