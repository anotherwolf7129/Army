import SwiftUI
import HeatCore

struct AssessmentView: View {
    @State private var wbgtC = 27.0
    @State private var intensity = WorkIntensity.moderate
    @State private var mopp = MOPPLevel.none
    @State private var bodyArmor = false

    private var assessment: HeatAssessment {
        HeatPlanner().assess(HeatInput(wbgtC: wbgtC, intensity: intensity,
                                       clothing: Clothing(mopp: mopp, bodyArmor: bodyArmor)))
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                UnverifiedBanner()
                Form {
                    Section("입력") {
                        Stepper(value: $wbgtC, in: 15...40, step: 0.1) {
                            Text("온도지수 \(wbgtC, specifier: "%.1f") °C")
                        }
                        Picker("작업 강도", selection: $intensity) {
                            ForEach(WorkIntensity.allCases, id: \.self) { Text($0.koreanName).tag($0) }
                        }
                        Picker("복장", selection: $mopp) {
                            ForEach(MOPPLevel.allCases, id: \.self) { Text($0.label).tag($0) }
                        }
                        Toggle("방탄복", isOn: $bodyArmor)
                    }
                    Section("결과") {
                        let a = assessment
                        LabeledContent("보정치", value: String(format: "+%.1f °C", a.adjustmentC))
                        LabeledContent("보정 온도지수", value: String(format: "%.1f °C", a.adjustedWBGTC))
                        LabeledContent("단계", value: "\(a.unadjustedStage.koreanName) → \(a.adjustedStage.koreanName)")
                        LabeledContent("열 범주", value: a.category?.flag ?? "표 적용 범위 아래")
                        LabeledContent("작업/휴식 (분)", value: a.workRest.label)
                        LabeledContent("시간당 수분",
                                       value: a.litersPerHour.map { String(format: "%.2f L", $0) } ?? "평소대로")
                        if let hours = a.maxHoursAtTableRate {
                            LabeledContent("일일 한도까지", value: String(format: "%.0f 시간", hours))
                        }
                    }
                    if !assessment.warnings.isEmpty {
                        Section("주의") {
                            ForEach(Array(assessment.warnings.enumerated()), id: \.offset) { item in
                                Text(item.element.message)
                            }
                        }
                    }
                }
            }
            .navigationTitle("보호의 열 스트레스")
        }
    }
}

extension HeatWarning {
    var message: String {
        switch self {
        case .partialMOPPNoPublishedValue(let policy):
            return policy == .treatAsMOPP4
                ? "MOPP 1~3은 공개된 보정값이 없어 MOPP 4 기준으로 계산했습니다."
                : "MOPP 1~3은 공개된 보정값이 없어 보정하지 않았습니다."
        case .stackedAdjustments:
            return "보호의와 방탄복 보정을 합산했습니다. 과대 추정일 수 있습니다."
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
