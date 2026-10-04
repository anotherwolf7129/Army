/// One block in a work/rest timeline, in minutes from the start.
public struct CycleSegment: Equatable, Sendable {
    public enum Kind: Equatable, Sendable { case work, rest }

    public let kind: Kind
    public let startMinute: Int
    public let durationMinutes: Int

    public var endMinute: Int { startMinute + durationMinutes }
}

public enum CycleSchedule {
    /// Lays out work and rest blocks for `totalMinutes`, cutting the last block short
    /// if needed. Rest blocks are always kept, never skipped.
    public static func segments(for workRest: WorkRest, totalMinutes: Int) -> [CycleSegment] {
        guard totalMinutes > 0 else { return [] }
        if workRest.restMinutes == 0 {
            return [CycleSegment(kind: .work, startMinute: 0, durationMinutes: totalMinutes)]
        }

        var segments: [CycleSegment] = []
        var t = 0
        while t < totalMinutes {
            let work = min(workRest.workMinutes, totalMinutes - t)
            segments.append(CycleSegment(kind: .work, startMinute: t, durationMinutes: work))
            t += work
            guard t < totalMinutes else { break }
            let rest = min(workRest.restMinutes, totalMinutes - t)
            segments.append(CycleSegment(kind: .rest, startMinute: t, durationMinutes: rest))
            t += rest
        }
        return segments
    }

    /// Where the timeline is at `minute`. Nil when outside the timeline.
    public static func segment(at minute: Int, in segments: [CycleSegment]) -> CycleSegment? {
        segments.first { minute >= $0.startMinute && minute < $0.endMinute }
    }
}
