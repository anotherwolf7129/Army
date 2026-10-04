/// Korean labels shared by the iOS app and the `heat` command line tool.

extension TBMed507 {
    /// Shown on every screen while `verified` is false.
    public static let unverifiedNotice = "검증 전 시제품입니다. 실제 판단은 국방부 지침과 의무 인원을 따르십시오."
}

extension WorkIntensity {
    public var koreanName: String {
        switch self {
        case .easy: return "가벼운 작업"
        case .moderate: return "보통 작업"
        case .heavy: return "힘든 작업"
        case .veryHeavy: return "매우 힘든 작업"
        }
    }
}

extension MOPPLevel {
    public var label: String { self == .none ? "일반 복장" : "MOPP \(rawValue)" }
}

extension HeatWarning {
    public var message: String {
        switch self {
        case .partialMOPPNoPublishedValue(let policy):
            return policy == .treatAsMOPP4
                ? "MOPP 1~3은 공개된 보정값이 없어 MOPP 4 기준으로 계산했습니다."
                : "MOPP 1~3은 공개된 보정값이 없어 보정하지 않았습니다."
        case .veryHeavyAdjustmentAssumed:
            return "매우 힘든 작업의 보호의 보정값은 공개되지 않아 힘든 작업 기준(+20 °F)을 적용했습니다."
        case .koreanStageRaised(let from, let to):
            return "복장 보정으로 단계가 \(from.koreanName)에서 \(to.koreanName)(으)로 올라갑니다."
        case .atOrAboveStopLine:
            return "보정 온도지수가 중지 기준 이상입니다."
        case .tableUnverified:
            return "표 값이 원문과 대조 검증되지 않았습니다."
        case .invalidThresholdsUsedDefault:
            return "단계 기준값이 올바르지 않아 기본값을 사용했습니다."
        }
    }
}
