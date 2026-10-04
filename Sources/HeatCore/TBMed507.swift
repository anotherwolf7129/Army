/// Every published number the app relies on from TB MED 507 lives in this file,
/// so a reviewer can check them against the source in one place.
///
/// Source: TB MED 507, Heat Stress Control and Heat Casualty Management (April 2022),
/// work/rest and water consumption table and its footnotes.
///
/// VERIFY: these values were entered from the widely distributed work/rest and
/// water consumption table. Before the app guides real decisions, a reviewer must
/// check every row below against the official PDF and record the result in
/// README.md ("Verification log"). `TBMed507.verified` stays false until then,
/// and the app shows an unverified banner while it is false.
public enum TBMed507 {
    public static let verified = false

    // MARK: Heat categories (WBGT, °F, lower bound inclusive)

    /// Lower bounds of heat categories 1 through 5.
    public static let categoryLowerBoundsF: [Double] = [78.0, 82.0, 85.0, 88.0, 90.0]

    // MARK: Work/rest and water table

    /// Row per heat category (index 0 is category 1), column per work intensity.
    public static let table: [[WorkIntensity: TableEntry]] = [
        // Category 1: 78–81.9 °F
        [.easy: .init(.noLimit, 0.5), .moderate: .init(.noLimit, 0.75), .hard: .init(.cycle(40, 20), 0.75)],
        // Category 2 (green): 82–84.9 °F
        [.easy: .init(.noLimit, 0.5), .moderate: .init(.cycle(50, 10), 0.75), .hard: .init(.cycle(30, 30), 1.0)],
        // Category 3 (yellow): 85–87.9 °F
        [.easy: .init(.noLimit, 0.75), .moderate: .init(.cycle(40, 20), 0.75), .hard: .init(.cycle(30, 30), 1.0)],
        // Category 4 (red): 88–89.9 °F
        [.easy: .init(.noLimit, 0.75), .moderate: .init(.cycle(30, 30), 0.75), .hard: .init(.cycle(20, 40), 1.0)],
        // Category 5 (black): 90 °F and above
        [.easy: .init(.cycle(50, 10), 1.0), .moderate: .init(.cycle(20, 40), 1.0), .hard: .init(.cycle(10, 50), 1.0)],
    ]

    // MARK: Fluid limits

    /// Hourly fluid intake should not exceed 1.5 qt (about 1.4 L).
    public static let maxQuartsPerHour = 1.5
    /// Daily fluid intake should not exceed 12 qt (about 11.4 L).
    public static let maxQuartsPerDay = 12.0

    // MARK: Clothing adjustments (added to the WBGT reading, °F)

    /// MOPP 4, easy work.
    public static let mopp4EasyAddF = 10.0
    /// MOPP 4, moderate or hard work.
    public static let mopp4ModerateHardAddF = 20.0
    /// Body armor in humid climates.
    public static let bodyArmorHumidAddF = 5.0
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
