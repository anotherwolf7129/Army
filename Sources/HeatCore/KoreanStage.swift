/// The five stages of the MND 혹서기 교육지침, based on the 온도지수 (WBGT, °C).
public enum KoreanStage: Int, CaseIterable, Comparable, Sendable {
    case observe = 0   // 관찰
    case prepare       // 대비
    case adjust        // 조정
    case restrict      // 제한
    case stop          // 중지

    public var koreanName: String {
        switch self {
        case .observe: return "관찰"
        case .prepare: return "대비"
        case .adjust: return "조정"
        case .restrict: return "제한"
        case .stop: return "중지"
        }
    }

    public static func < (lhs: KoreanStage, rhs: KoreanStage) -> Bool {
        lhs.rawValue < rhs.rawValue
    }
}

/// Lower bounds (°C, inclusive) of 대비, 조정, 제한 and 중지.
///
/// Only two of these are confirmed in public reporting on the current guideline:
/// commanders adjust training from 29.5, and only essential activity continues
/// above 32. The 26.5 and 31.0 defaults come from the earlier published four level
/// rule (주의 26.5, 부분 제한 29.5, 제한 31.0, 중지 32.0). Units must confirm all four
/// against the guideline they actually received and edit them in settings.
public struct KoreanStageThresholds: Equatable, Codable, Sendable {
    public var prepare: Double
    public var adjust: Double
    public var restrict: Double
    public var stop: Double

    public init(prepare: Double = 26.5, adjust: Double = 29.5, restrict: Double = 31.0, stop: Double = 32.0) {
        self.prepare = prepare
        self.adjust = adjust
        self.restrict = restrict
        self.stop = stop
    }

    public static let `default` = KoreanStageThresholds()

    /// Thresholds must rise strictly from one stage to the next.
    public var isValid: Bool {
        prepare < adjust && adjust < restrict && restrict < stop
    }

    public func stage(forWBGTC c: Double) -> KoreanStage {
        if c >= stop { return .stop }
        if c >= restrict { return .restrict }
        if c >= adjust { return .adjust }
        if c >= prepare { return .prepare }
        return .observe
    }
}
