/// Work intensity categories from TB MED 507.
public enum WorkIntensity: String, CaseIterable, Codable, Sendable {
    /// About 250 W, e.g. walking on a hard surface, weapon maintenance, guard duty.
    case easy
    /// About 425 W, e.g. patrolling, digging in loose soil.
    case moderate
    /// About 600 W, e.g. heavy decon work, carrying loads, digging in hard soil.
    case hard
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
public struct Clothing: Equatable, Codable, Sendable {
    public var mopp: MOPPLevel
    public var bodyArmor: Bool
    /// The body armor adjustment in TB MED 507 applies in humid climates.
    /// Korean summers are humid, so this defaults to true.
    public var humid: Bool

    public init(mopp: MOPPLevel = .none, bodyArmor: Bool = false, humid: Bool = true) {
        self.mopp = mopp
        self.bodyArmor = bodyArmor
        self.humid = humid
    }
}
