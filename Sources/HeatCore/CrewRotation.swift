/// A station on a decon lane. Holds a generic label and counts only, never unit data.
public struct Station: Identifiable, Equatable, Codable, Sendable {
    public var id: Int
    public var label: String
    public var positions: Int
    public var intensity: WorkIntensity

    public init(id: Int, label: String, positions: Int, intensity: WorkIntensity) {
        self.id = id
        self.label = label
        self.positions = positions
        self.intensity = intensity
    }
}

public struct StationPlan: Equatable, Sendable {
    public let station: Station
    public let assessment: HeatAssessment
    /// People needed so each position is staffed for the whole cycle.
    public let crewPerPosition: Int
    public var totalCrew: Int { crewPerPosition * station.positions }
}

public struct LanePlan: Equatable, Sendable {
    public let stations: [StationPlan]
    public var totalCrew: Int { stations.reduce(0) { $0 + $1.totalCrew } }
}

public enum CrewRotation {
    /// People needed to keep one position staffed nonstop under a work/rest cycle.
    ///
    /// Each person works `work` minutes of every `work + rest`, so covering the full
    /// cycle takes `ceil((work + rest) / work)` people. For 10/50 that is 6.
    public static func crewPerPosition(for workRest: WorkRest) -> Int {
        let work = workRest.workMinutes
        let cycle = workRest.cycleMinutes
        precondition(work > 0, "work time must be positive")
        return (cycle + work - 1) / work
    }

    /// Plans every station for the given reading and clothing. Each station keeps
    /// its own work intensity, so a heavy scrub station and a light check station
    /// on the same lane get different cycles.
    public static func plan(stations: [Station], wbgtC: Double, clothing: Clothing,
                            planner: HeatPlanner = HeatPlanner()) -> LanePlan {
        let plans = stations.map { station -> StationPlan in
            let assessment = planner.assess(HeatInput(wbgtC: wbgtC, intensity: station.intensity, clothing: clothing))
            return StationPlan(station: station,
                               assessment: assessment,
                               crewPerPosition: crewPerPosition(for: assessment.workRest))
        }
        return LanePlan(stations: plans)
    }
}
