/// Work intensity columns of TB MED 507 Table 3–2.
public enum WorkIntensity: String, CaseIterable, Codable, Sendable {
    /// About 250 W, e.g. weapon maintenance, marksmanship training, drill and ceremony.
    case easy
    /// About 425 W, e.g. patrolling with a 30 lb load, low and high crawl, digging a defensive position.
    case moderate
    /// About 600 W, e.g. patrolling with a 45 lb load, four person litter carry, jogging at 4 mph.
    case heavy
    /// About 800 W, e.g. two person litter carry, moving under direct fire, obstacle course.
    case veryHeavy
}

/// Mission Oriented Protective Posture level.
public enum MOPPLevel: Int, CaseIterable, Codable, Sendable {
    case none = -1
    case mopp0 = 0
    case mopp1 = 1
    case mopp2 = 2
    case mopp3 = 3
    case mopp4 = 4
}

/// What the soldier is wearing, which determines how much to add to the WBGT reading.
///
/// The 2022 edition has no body armor adjustment. Appendix B, paragraph B–3f says
/// ballistic protection adds minimally to heat strain apart from its weight.
/// The 2003 edition's +5 °F body armor rule was removed with it.
public struct Clothing: Equatable, Codable, Sendable {
    public var mopp: MOPPLevel

    public init(mopp: MOPPLevel = .none) {
        self.mopp = mopp
    }
}
