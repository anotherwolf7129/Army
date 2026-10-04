/// TB MED 507 heat category (1 through 5).
public enum HeatCategory: Int, CaseIterable, Comparable, Sendable {
    case one = 1, two, three, four, five

    /// Returns nil when the WBGT is below category 1 (under 78 °F), where the
    /// table does not apply.
    public init?(wbgtF: Double) {
        let bounds = TBMed507.categoryLowerBoundsF
        guard let index = bounds.lastIndex(where: { wbgtF >= $0 }) else { return nil }
        self.init(rawValue: index + 1)
    }

    public var flag: String {
        switch self {
        case .one: return "1 (white)"
        case .two: return "2 (green)"
        case .three: return "3 (yellow)"
        case .four: return "4 (red)"
        case .five: return "5 (black)"
        }
    }

    public func entry(for intensity: WorkIntensity) -> TableEntry {
        // Every row in the table has all four intensities.
        TBMed507.table[rawValue - 1][intensity]!
    }

    public static func < (lhs: HeatCategory, rhs: HeatCategory) -> Bool {
        lhs.rawValue < rhs.rawValue
    }
}
